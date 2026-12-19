import type { Server } from 'socket.io';
import { BOT_COUNTRIES, isValidCountry } from '../../shared/countries';
import { MAX_PLAYERS } from '../../shared/constants';
import { BotDifficulty, ClientToServer, LeaderboardEntry, ServerToClient } from '../../shared/types';
import { Match, MatchEntrant } from '../../server/match';

/**
 * Offline mode for static hosting (GitHub Pages, itch.io, …): runs the *same* authoritative
 * Match engine and bot AI as the Node server, inside the browser, behind a socket-shaped
 * interface. The controller can't tell the difference, so bot matches, replays and victory
 * cards all work with no backend. Online matchmaking, private rooms and the global
 * leaderboard still need the real server.
 */
type Handler = (...args: any[]) => void;

const LS_LOCAL_LB = 'lba.localLeaderboard';
const BOT_NAMES = ['Ricochet', 'Prism', 'Bankshot', 'Glint', 'Vector', 'Lumen', 'Refract', 'Strobe', 'Halo', 'Arc'];

export class LocalSocket {
  connected = false;
  private handlers = new Map<string, Handler[]>();
  private playerId = 'p_local';
  private name = 'Player';
  private country = 'US';
  private match: Match | null = null;

  constructor() {
    setTimeout(() => {
      this.connected = true;
      this.deliver('connect');
    }, 0);
  }

  on(event: string, fn: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event)!.push(fn);
    return this;
  }

  /** Server → client, asynchronously and deep-copied, like a real network hop. */
  private deliver(event: string, payload?: unknown) {
    const copy = payload === undefined ? undefined : structuredClone(payload);
    setTimeout(() => {
      for (const fn of this.handlers.get(event) ?? []) fn(copy);
    }, 0);
  }

  /** Client → "server". */
  emit(event: keyof ClientToServer, ...args: any[]) {
    const ack = typeof args[args.length - 1] === 'function' ? (args[args.length - 1] as Handler) : null;
    const p = args[0];
    switch (event) {
      case 'hello':
        this.name = (typeof p?.name === 'string' && p.name.trim().slice(0, 16)) || 'Player';
        this.country = isValidCountry(p?.country) ? p.country : 'US';
        ack?.({ ok: true, playerId: this.playerId, inMatch: !!this.match && this.match.phase !== 'ended' });
        this.deliver('leaderboard', this.localLeaderboard());
        this.sendStats();
        break;
      case 'ping':
        ack?.(Date.now());
        break;
      case 'queue:bots':
        this.startBotMatch(Number(p?.bots) || 1, p?.difficulty ?? 'normal');
        break;
      case 'queue:quick':
        this.deliver('notice', 'Offline demo: online matchmaking needs the game server — starting a bot match.');
        this.startBotMatch(1, 'normal');
        break;
      case 'queue:leave':
        this.deliver('queue:status', { mode: null, waiting: 0, startsInMs: null });
        break;
      case 'room:create':
        this.deliver('notice', 'Private rooms need the game server (this is the offline demo build).');
        break;
      case 'room:join':
        ack?.({ ok: false, error: 'Private rooms need the game server (offline demo build).' });
        break;
      case 'room:start':
        break;
      case 'plan':
        this.match?.submitPlan(this.playerId, p);
        break;
      case 'match:leave':
        if (this.match && this.match.phase !== 'ended') this.match.forfeit(this.playerId);
        this.match = null;
        break;
    }
  }

  private sendStats() {
    const live = this.match && this.match.phase !== 'ended' ? 1 : 0;
    this.deliver('lobby:stats', { online: 1, inQueue: 0, liveMatches: live });
  }

  private startBotMatch(bots: number, difficulty: BotDifficulty) {
    if (this.match && this.match.phase !== 'ended') return;
    const n = Math.max(1, Math.min(MAX_PLAYERS - 1, bots | 0));
    const entrants: MatchEntrant[] = [{ playerId: this.playerId, name: this.name, country: this.country, isBot: false }];
    const used = new Set([this.country]);
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    for (let i = 0; i < n; i++) {
      const pool = BOT_COUNTRIES.filter((c) => !used.has(c));
      const country = pool[Math.floor(Math.random() * pool.length)] ?? 'US';
      used.add(country);
      entrants.push({ playerId: `bot_${i}_${Math.random().toString(36).slice(2, 6)}`, name: `${names[i]} (CPU)`, country, isBot: true, difficulty });
    }
    entrants.sort(() => Math.random() - 0.5);

    // Every "room" is this one client.
    const io = { to: () => ({ emit: (ev: string, payload: unknown) => this.deliver(ev, payload) }) } as unknown as Server<
      ClientToServer,
      ServerToClient
    >;
    this.match = new Match(io, 'bots', entrants, (m, summary) => {
      const me = m.players.find((pl) => pl.id === this.playerId);
      const winner = m.players.find((pl) => pl.id === summary.winnerId);
      this.recordLocal(me?.country ?? this.country, winner && !winner.isBot ? winner.country : null);
      setTimeout(() => m.dispose(), 30_000);
    });
    this.match.start();
    this.sendStats();
  }

  private localLeaderboard(): LeaderboardEntry[] {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_LOCAL_LB) ?? '[]') as LeaderboardEntry[];
      return raw.sort((a, b) => b.wins - a.wins);
    } catch {
      return [];
    }
  }

  private recordLocal(playedAs: string, winner: string | null) {
    const lb = this.localLeaderboard();
    const get = (c: string) => {
      let e = lb.find((x) => x.country === c);
      if (!e) lb.push((e = { country: c, wins: 0, matches: 0 }));
      return e;
    };
    get(playedAs).matches++;
    if (winner) get(winner).wins++;
    localStorage.setItem(LS_LOCAL_LB, JSON.stringify(lb));
    this.deliver('leaderboard', this.localLeaderboard());
  }
}
