import type { Server, Socket } from 'socket.io';
import { BOT_COUNTRIES, isValidCountry } from '../shared/countries';
import { MAX_PLAYERS, QUICK_BOT_FALLBACK_MS, QUICK_FILL_MS } from '../shared/constants';
import { BotDifficulty, ClientToServer, MatchMode, RoomState, ServerToClient } from '../shared/types';
import { Leaderboard } from './leaderboard';
import { Match, MatchEntrant } from './match';

type IO = Server<ClientToServer, ServerToClient>;
type Sock = Socket<ClientToServer, ServerToClient>;

interface Session {
  sessionId: string;
  playerId: string;
  name: string;
  country: string;
  socket: Sock | null;
  matchId: string | null;
  queue: MatchMode | null;
  roomCode: string | null;
  lastSeen: number;
}

interface Room {
  code: string;
  hostId: string;
  members: Session[];
}

const BOT_NAMES = ['Ricochet', 'Prism', 'Bankshot', 'Glint', 'Vector', 'Lumen', 'Refract', 'Strobe', 'Halo', 'Arc'];
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function cleanName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : '';
  const cleaned = s.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
  return cleaned || `Player${Math.floor(Math.random() * 900 + 100)}`;
}

export class Lobby {
  private sessions = new Map<string, Session>(); // by sessionId
  private byPlayer = new Map<string, Session>(); // by playerId
  private matches = new Map<string, Match>();
  private quickQueue: Session[] = [];
  private quickFillAt: number | null = null;
  private quickFillTimer: NodeJS.Timeout | null = null;
  private quickBotTimer: NodeJS.Timeout | null = null;
  private rooms = new Map<string, Room>();

  constructor(
    private io: IO,
    private leaderboard: Leaderboard,
  ) {
    setInterval(() => this.broadcastStats(), 3000).unref();
    setInterval(() => this.gcSessions(), 60_000).unref();
  }

  // ---------- connection ----------

  attach(socket: Sock) {
    let session: Session | null = null;
    const limiter = rateLimiter(40, 1000);

    const guard =
      <A extends unknown[]>(fn: (s: Session, ...args: A) => void) =>
      (...args: A) => {
        if (!limiter()) return;
        if (!session) return;
        try {
          fn(session, ...args);
        } catch (err) {
          console.error('[lobby] handler error', err);
        }
      };

    socket.on('hello', (p, ack) => {
      if (typeof ack !== 'function' || !p || typeof p.sessionId !== 'string' || p.sessionId.length < 8) return;
      const sid = p.sessionId.slice(0, 64);
      let s = this.sessions.get(sid);
      if (!s) {
        s = {
          sessionId: sid,
          playerId: `p_${Math.random().toString(36).slice(2, 10)}`,
          name: '',
          country: 'US',
          socket: null,
          matchId: null,
          queue: null,
          roomCode: null,
          lastSeen: Date.now(),
        };
        this.sessions.set(sid, s);
        this.byPlayer.set(s.playerId, s);
      }
      // a newer tab/connection takes over the session
      if (s.socket && s.socket.id !== socket.id) {
        s.socket.emit('notice', 'You connected from another tab.');
        s.socket.disconnect(true);
      }
      s.socket = socket;
      s.lastSeen = Date.now();
      if (!s.matchId) {
        s.name = cleanName(p.name);
        s.country = isValidCountry(p.country) ? p.country : s.country;
      }
      session = s;
      socket.join(`player:${s.playerId}`);
      socket.join('lobby');

      const match = s.matchId ? this.matches.get(s.matchId) : undefined;
      ack({ ok: true, playerId: s.playerId, inMatch: !!match });
      socket.emit('leaderboard', this.leaderboard.top());
      this.sendStats(socket);
      if (match) {
        socket.join(match.room);
        match.setConnected(s.playerId, true);
        socket.emit('match:sync', match.syncPayload(s.playerId));
      } else if (s.roomCode) {
        this.broadcastRoom(s.roomCode);
      }
    });

    socket.on('ping', (ack) => typeof ack === 'function' && ack(Date.now()));

    socket.on('queue:quick', guard((s) => this.joinQuick(s)));
    socket.on('queue:bots', guard((s, p) => this.startBotMatch(s, p?.bots, p?.difficulty)));
    socket.on('queue:leave', guard((s) => this.leaveQueues(s)));
    socket.on('room:create', guard((s, ack) => typeof ack === 'function' && ack({ code: this.createRoom(s) })));
    socket.on('room:join', guard((s, p, ack) => typeof ack === 'function' && ack(this.joinRoom(s, p?.code))));
    socket.on('room:start', guard((s) => this.startRoom(s)));
    socket.on('plan', guard((s, p) => s.matchId && p && this.matches.get(s.matchId)?.submitPlan(s.playerId, p)));
    socket.on('match:leave', guard((s) => this.leaveMatch(s)));

    socket.on('disconnect', () => {
      if (!session || session.socket !== socket) return;
      const s = session;
      s.socket = null;
      s.lastSeen = Date.now();
      this.removeFromQuick(s);
      if (s.roomCode) this.leaveRoom(s);
      const match = s.matchId ? this.matches.get(s.matchId) : undefined;
      match?.setConnected(s.playerId, false);
    });
  }

  // ---------- quick match ----------

  private joinQuick(s: Session) {
    if (s.matchId) return;
    this.leaveQueues(s);
    s.queue = 'quick';
    this.quickQueue.push(s);
    this.evaluateQuick();
  }

  private removeFromQuick(s: Session) {
    const before = this.quickQueue.length;
    this.quickQueue = this.quickQueue.filter((x) => x !== s);
    if (s.queue === 'quick') s.queue = null;
    if (before !== this.quickQueue.length) this.evaluateQuick();
  }

  private evaluateQuick() {
    const q = this.quickQueue;
    if (q.length >= MAX_PLAYERS) {
      this.launchQuick();
      return;
    }
    if (q.length >= 2 && !this.quickFillTimer) {
      this.quickFillAt = Date.now() + QUICK_FILL_MS;
      this.quickFillTimer = setTimeout(() => this.launchQuick(), QUICK_FILL_MS);
    }
    if (q.length < 2 && this.quickFillTimer) {
      clearTimeout(this.quickFillTimer);
      this.quickFillTimer = null;
      this.quickFillAt = null;
    }
    if (q.length === 1 && !this.quickBotTimer) {
      const lonely = q[0];
      this.quickBotTimer = setTimeout(() => {
        this.quickBotTimer = null;
        if (this.quickQueue.length === 1 && this.quickQueue[0] === lonely) {
          lonely.socket?.emit('notice', 'No rivals online right now — matched you with a bot.');
          this.quickQueue = [];
          lonely.queue = null;
          this.createMatch('quick', [lonely], 1, 'normal');
        }
      }, QUICK_BOT_FALLBACK_MS);
    }
    if (q.length !== 1 && this.quickBotTimer) {
      clearTimeout(this.quickBotTimer);
      this.quickBotTimer = null;
    }
    for (const s of q) {
      s.socket?.emit('queue:status', {
        mode: 'quick',
        waiting: q.length,
        startsInMs: this.quickFillAt ? Math.max(0, this.quickFillAt - Date.now()) : null,
      });
    }
  }

  private launchQuick() {
    if (this.quickFillTimer) clearTimeout(this.quickFillTimer);
    this.quickFillTimer = null;
    this.quickFillAt = null;
    const group = this.quickQueue.splice(0, MAX_PLAYERS).filter((s) => s.socket);
    for (const s of group) s.queue = null;
    if (group.length >= 2) this.createMatch('quick', group, 0, 'normal');
    else this.quickQueue.unshift(...group);
    this.evaluateQuick();
  }

  // ---------- bot matches ----------

  private startBotMatch(s: Session, bots: unknown, difficulty: unknown) {
    if (s.matchId) return;
    this.leaveQueues(s);
    const n = Math.max(1, Math.min(MAX_PLAYERS - 1, Number(bots) | 0 || 1));
    const d: BotDifficulty = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'normal';
    this.createMatch('bots', [s], n, d);
  }

  // ---------- private rooms ----------

  private createRoom(s: Session): string {
    this.leaveQueues(s);
    let code = '';
    do {
      code = Array.from({ length: 4 }, () => ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    this.rooms.set(code, { code, hostId: s.playerId, members: [s] });
    s.roomCode = code;
    this.broadcastRoom(code);
    return code;
  }

  private joinRoom(s: Session, raw: unknown): { ok: boolean; error?: string } {
    const code = String(raw ?? '').toUpperCase().trim();
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: 'Room not found' };
    if (s.roomCode === code) return { ok: true };
    if (room.members.length >= MAX_PLAYERS) return { ok: false, error: 'Room is full' };
    this.leaveQueues(s);
    room.members.push(s);
    s.roomCode = code;
    this.broadcastRoom(code);
    return { ok: true };
  }

  private startRoom(s: Session) {
    const room = s.roomCode ? this.rooms.get(s.roomCode) : undefined;
    if (!room || room.hostId !== s.playerId) return;
    const members = room.members.filter((m) => m.socket && !m.matchId);
    this.rooms.delete(room.code);
    for (const m of room.members) {
      m.roomCode = null;
      m.socket?.emit('room:update', null);
    }
    // Solo host? fill with a bot so the room can still be tested.
    this.createMatch('private', members, members.length < 2 ? 1 : 0, 'normal');
  }

  private leaveRoom(s: Session) {
    const room = s.roomCode ? this.rooms.get(s.roomCode) : undefined;
    s.roomCode = null;
    if (!room) return;
    room.members = room.members.filter((m) => m !== s);
    s.socket?.emit('room:update', null);
    if (!room.members.length) {
      this.rooms.delete(room.code);
      return;
    }
    if (room.hostId === s.playerId) room.hostId = room.members[0].playerId;
    this.broadcastRoom(room.code);
  }

  private broadcastRoom(code: string) {
    const room = this.rooms.get(code);
    if (!room) return;
    const state: RoomState = {
      code,
      hostId: room.hostId,
      players: room.members.map((m) => ({ id: m.playerId, name: m.name, country: m.country })),
    };
    for (const m of room.members) m.socket?.emit('room:update', state);
  }

  private leaveQueues(s: Session) {
    this.removeFromQuick(s);
    if (s.roomCode) this.leaveRoom(s);
    s.socket?.emit('queue:status', { mode: null, waiting: 0, startsInMs: null });
  }

  // ---------- matches ----------

  private createMatch(mode: MatchMode, humans: Session[], bots: number, difficulty: BotDifficulty) {
    const entrants: MatchEntrant[] = humans.map((h) => ({
      playerId: h.playerId,
      name: h.name,
      country: h.country,
      isBot: false,
    }));
    const usedCountries = new Set(humans.map((h) => h.country));
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    for (let i = 0; i < bots; i++) {
      const pool = BOT_COUNTRIES.filter((c) => !usedCountries.has(c));
      const country = pool[Math.floor(Math.random() * pool.length)] ?? 'US';
      usedCountries.add(country);
      entrants.push({
        playerId: `bot_${Math.random().toString(36).slice(2, 8)}`,
        name: `${names[i]} (CPU)`,
        country,
        isBot: true,
        difficulty,
      });
    }
    // shuffle spawn slots so humans don't always take the same corner
    entrants.sort(() => Math.random() - 0.5);

    const match = new Match(this.io, mode, entrants, (m, summary) => {
      if (summary.ranked) {
        const winner = m.players.find((p) => p.id === summary.winnerId);
        const humanCountries = m.players.filter((p) => !p.isBot).map((p) => p.country);
        const countWinner = winner && (!winner.isBot || process.env.COUNT_BOT_MATCHES === '1');
        this.leaderboard.recordMatch(humanCountries, countWinner ? winner.country : null);
      }
      for (const id of m.humanIds) {
        const s = this.byPlayer.get(id);
        if (s && s.matchId === m.id) s.matchId = null;
        s?.socket?.leave(m.room);
      }
      // keep finished matches briefly so late reconnects can still see the result
      setTimeout(() => {
        m.dispose();
        this.matches.delete(m.id);
      }, 30_000).unref();
    });
    this.matches.set(match.id, match);
    for (const h of humans) {
      h.matchId = match.id;
      h.queue = null;
      h.socket?.join(match.room);
    }
    match.start();
    console.log(`[match] ${match.id} ${mode} humans=${humans.length} bots=${bots}`);
  }

  private leaveMatch(s: Session) {
    const match = s.matchId ? this.matches.get(s.matchId) : undefined;
    s.matchId = null;
    if (!match) return;
    s.socket?.leave(match.room);
    if (match.phase !== 'ended') match.forfeit(s.playerId);
  }

  // ---------- stats ----------

  private stats() {
    let live = 0;
    for (const m of this.matches.values()) if (m.phase !== 'ended') live++;
    return { online: this.io.of('/').sockets.size, inQueue: this.quickQueue.length, liveMatches: live };
  }

  private sendStats(socket: Sock) {
    socket.emit('lobby:stats', this.stats());
  }

  private broadcastStats() {
    this.io.to('lobby').emit('lobby:stats', this.stats());
  }

  private gcSessions() {
    const cutoff = Date.now() - 30 * 60_000;
    for (const [sid, s] of this.sessions) {
      if (!s.socket && !s.matchId && s.lastSeen < cutoff) {
        this.sessions.delete(sid);
        this.byPlayer.delete(s.playerId);
      }
    }
  }
}

function rateLimiter(max: number, windowMs: number) {
  let count = 0;
  let windowStart = Date.now();
  return () => {
    const now = Date.now();
    if (now - windowStart > windowMs) {
      windowStart = now;
      count = 0;
    }
    return ++count <= max;
  };
}
