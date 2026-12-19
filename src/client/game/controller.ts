import { isWalkable } from '../../shared/arena';
import { ANIM, MAX_HP } from '../../shared/constants';
import { aimBetween, centre, normalizeAim, traceRay } from '../../shared/physics';
import {
  Arena,
  BotDifficulty,
  LeaderboardEntry,
  LobbyStats,
  MatchMode,
  MatchSummary,
  MatchSyncPayload,
  MOVE_VECS,
  MoveDir,
  Plan,
  PlayerPublic,
  RoomState,
  TurnResolution,
  Vec,
} from '../../shared/types';
import { createSocket, GameSocket, getSessionId, loadProfile, Profile, saveProfile } from '../net/socket';
import { sfx } from './sfx';

export interface BasePlayer {
  id: string;
  pos: Vec;
  hp: number;
  alive: boolean;
}

/** A turn being animated (live or as an instant replay). Mutated per frame by the renderer. */
export interface AnimState {
  id: number;
  res: TurnResolution;
  base: BasePlayer[];
  simMs: number;
  replay: boolean;
  /** Beam index + tick of the decisive hit (replay slow-mo + camera focus). */
  focusBeam: number | null;
  focusTick: number | null;
  fired: Set<string>;
}

export interface MatchState {
  matchId: string;
  mode: MatchMode;
  arena: Arena;
  youId: string;
  players: PlayerPublic[];
  turn: number;
  phase: 'intro' | 'planning' | 'resolving' | 'ended';
  phaseStartedAt: number;
  deadline: number;
  totalMs: number;
  suddenDeath: boolean;
  plan: Plan;
  locked: boolean;
  lockedIds: string[];
  history: TurnResolution[];
  summary: MatchSummary | null;
  showResults: boolean;
  anim: AnimState | null;
}

export interface QueueState {
  mode: MatchMode | null;
  waiting: number;
  startsAt: number | null;
  since: number;
}

export interface AppState {
  connected: boolean;
  playerId: string | null;
  profile: Profile;
  stats: LobbyStats;
  leaderboard: LeaderboardEntry[];
  queue: QueueState;
  room: RoomState | null;
  match: MatchState | null;
  notice: { text: string; at: number } | null;
  ping: number | null;
  muted: boolean;
  cleanMode: boolean;
}

const INTRO_MS = 2600;
let animSeq = 0;

export class GameController {
  state: AppState;
  private socket: GameSocket;
  private listeners = new Set<() => void>();
  private lastAim: number | null = null;
  private lastBotConfig: { bots: number; difficulty: BotDifficulty } = { bots: 1, difficulty: 'normal' };
  private pendingRoomJoin: string | null = null;

  constructor() {
    const muted = localStorage.getItem('lba.muted') === '1';
    sfx.setMuted(muted);
    this.state = {
      connected: false,
      playerId: null,
      profile: loadProfile(),
      stats: { online: 0, inQueue: 0, liveMatches: 0 },
      leaderboard: [],
      queue: { mode: null, waiting: 0, startsAt: null, since: 0 },
      room: null,
      match: null,
      notice: null,
      ping: null,
      muted,
      cleanMode: false,
    };
    const roomParam = new URLSearchParams(location.search).get('room');
    if (roomParam) this.pendingRoomJoin = roomParam.toUpperCase();
    this.socket = createSocket();
    this.bind();
    setInterval(() => this.measurePing(), 4000);
  }

  // ---------- store plumbing (useSyncExternalStore) ----------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;

  private set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  private setMatch(patch: Partial<MatchState>) {
    if (!this.state.match) return;
    this.set({ match: { ...this.state.match, ...patch } });
  }

  notify(text: string) {
    this.set({ notice: { text, at: Date.now() } });
  }

  // ---------- socket ----------

  private bind() {
    const s = this.socket;
    s.on('connect', () => {
      this.set({ connected: true });
      this.hello();
    });
    s.on('disconnect', () => this.set({ connected: false }));
    s.on('lobby:stats', (stats) => this.set({ stats }));
    s.on('leaderboard', (leaderboard) => this.set({ leaderboard }));
    s.on('notice', (text) => this.notify(text));
    s.on('queue:status', (q) =>
      this.set({
        queue: {
          mode: q.mode,
          waiting: q.waiting,
          startsAt: q.startsInMs != null ? performance.now() + q.startsInMs : null,
          since: q.mode === this.state.queue.mode ? this.state.queue.since : Date.now(),
        },
      }),
    );
    s.on('room:update', (room) => this.set({ room }));

    s.on('match:start', (p) => {
      sfx.play('start');
      this.set({
        queue: { mode: null, waiting: 0, startsAt: null, since: 0 },
        room: null,
        match: {
          matchId: p.matchId,
          mode: p.mode,
          arena: p.arena,
          youId: p.youId,
          players: p.players,
          turn: 0,
          phase: 'intro',
          phaseStartedAt: performance.now(),
          deadline: performance.now() + INTRO_MS,
          totalMs: INTRO_MS,
          suddenDeath: false,
          plan: { move: null, aim: null, overcharge: false },
          locked: false,
          lockedIds: [],
          history: [],
          summary: null,
          showResults: false,
          anim: null,
        },
      });
      this.lastAim = null;
    });

    s.on('match:sync', (p) => this.applySync(p));

    s.on('turn:start', (p) => {
      const m = this.state.match;
      if (!m) return;
      const players = m.anim && !m.anim.replay ? this.committed(m) : m.players;
      const me = players.find((x) => x.id === m.youId);
      const plan: Plan = { move: null, aim: this.lastAim ?? defaultAim(m.arena, me?.pos), overcharge: false };
      this.set({
        match: {
          ...m,
          players,
          anim: null,
          turn: p.turn,
          phase: 'planning',
          phaseStartedAt: performance.now(),
          deadline: performance.now() + p.remainingMs,
          totalMs: p.totalMs,
          suddenDeath: p.suddenDeath,
          plan,
          locked: false,
          lockedIds: [],
          showResults: false,
        },
      });
      if (me?.alive) this.sendPlan(false);
      sfx.play('turn');
    });

    s.on('turn:locked', (p) => {
      const m = this.state.match;
      if (!m || p.turn !== m.turn) return;
      if (p.lockedIds.length > m.lockedIds.length) sfx.play('lock');
      this.setMatch({ lockedIds: p.lockedIds });
    });

    s.on('turn:resolve', (res) => {
      const m = this.state.match;
      if (!m) return;
      if (m.plan.aim != null) this.lastAim = m.plan.aim;
      this.setMatch({
        phase: 'resolving',
        phaseStartedAt: performance.now(),
        history: [...m.history, res],
        anim: {
          id: ++animSeq,
          res,
          base: m.players.map((p) => ({ id: p.id, pos: { ...p.pos }, hp: p.hp, alive: p.alive })),
          simMs: 0,
          replay: false,
          focusBeam: null,
          focusTick: null,
          fired: new Set(),
        },
      });
    });

    s.on('match:end', (summary) => {
      const m = this.state.match;
      if (!m) return;
      const animating = !!m.anim;
      this.setMatch({
        phase: 'ended',
        summary,
        showResults: !animating,
        players: animating ? m.players : summary.players,
      });
      if (!animating) this.playEndSfx(summary);
    });

    s.on('player:status', ({ id, connected }) => {
      const m = this.state.match;
      if (!m) return;
      this.setMatch({ players: m.players.map((p) => (p.id === id ? { ...p, connected } : p)) });
    });
  }

  private hello() {
    const { profile } = this.state;
    this.socket.emit(
      'hello',
      { sessionId: getSessionId(), name: profile.name, country: profile.country },
      (r) => {
        this.set({ playerId: r.playerId });
        if (!r.inMatch && this.state.match && this.state.match.phase !== 'ended') {
          // match vanished while we were away
          this.set({ match: null });
        }
        if (this.pendingRoomJoin && !r.inMatch) {
          const code = this.pendingRoomJoin;
          this.pendingRoomJoin = null;
          this.joinRoom(code);
        }
      },
    );
  }

  private applySync(p: MatchSyncPayload) {
    const phase = p.phase;
    const me = p.players.find((x) => x.id === p.youId);
    const existing = this.state.match;
    const keepPlan = existing && existing.matchId === p.matchId && existing.turn === p.turn;
    this.set({
      match: {
        matchId: p.matchId,
        mode: p.mode,
        arena: p.arena,
        youId: p.youId,
        players: p.players,
        turn: p.turn,
        phase,
        phaseStartedAt: performance.now(),
        deadline: performance.now() + p.remainingMs,
        totalMs: Math.max(p.remainingMs, 1),
        suddenDeath: p.history.at(-1)?.suddenDeath ?? false,
        plan: keepPlan ? existing!.plan : { move: null, aim: this.lastAim ?? defaultAim(p.arena, me?.pos), overcharge: false },
        locked: keepPlan ? existing!.locked : false,
        lockedIds: [],
        history: p.history,
        summary: p.summary,
        showResults: phase === 'ended',
        anim: null,
      },
    });
    if (phase === 'planning' && me?.alive && !(keepPlan && existing!.locked)) this.sendPlan(false);
  }

  private measurePing() {
    if (!this.socket.connected) return;
    const t = performance.now();
    this.socket.emit('ping', () => this.set({ ping: Math.round(performance.now() - t) }));
  }

  // ---------- lobby actions ----------

  setProfile(profile: Profile) {
    saveProfile(profile);
    this.set({ profile });
    if (this.socket.connected && !this.state.match) this.hello();
  }

  quickMatch() {
    sfx.unlock();
    this.socket.emit('queue:quick');
  }

  botMatch(bots: number, difficulty: BotDifficulty) {
    sfx.unlock();
    this.lastBotConfig = { bots, difficulty };
    this.socket.emit('queue:bots', { bots, difficulty });
  }

  leaveQueue() {
    this.socket.emit('queue:leave');
    this.set({ queue: { mode: null, waiting: 0, startsAt: null, since: 0 }, room: null });
  }

  createRoom() {
    sfx.unlock();
    this.socket.emit('room:create', () => {});
  }

  joinRoom(code: string) {
    sfx.unlock();
    this.socket.emit('room:join', { code }, (r) => {
      if (!r.ok) this.notify(r.error ?? 'Could not join room');
    });
  }

  startRoom() {
    this.socket.emit('room:start');
  }

  // ---------- match actions ----------

  private me(): PlayerPublic | undefined {
    const m = this.state.match;
    return m?.players.find((p) => p.id === m.youId);
  }

  canPlan(): boolean {
    const m = this.state.match;
    const me = this.me();
    return !!m && m.phase === 'planning' && !m.locked && !!me?.alive;
  }

  /** Valid orthogonal moves for the local player this turn. */
  validMoves(): MoveDir[] {
    const m = this.state.match;
    const me = this.me();
    if (!m || !me) return [];
    const occupied = new Set(m.players.filter((p) => p.alive && p.id !== me.id).map((p) => `${p.pos.x},${p.pos.y}`));
    return (Object.keys(MOVE_VECS) as MoveDir[]).filter((d) => {
      const v = MOVE_VECS[d];
      const x = me.pos.x + v.x;
      const y = me.pos.y + v.y;
      return isWalkable(m.arena, x, y) && !occupied.has(`${x},${y}`);
    });
  }

  setMove(move: MoveDir | null) {
    if (!this.canPlan()) return;
    if (move && !this.validMoves().includes(move)) return;
    this.updatePlan({ move });
    sfx.play('tick');
  }

  private lastTickSfx = 0;
  /** When the player last changed their aim (the renderer shows the aim ring while fresh). */
  aimTouchedAt = -1e9;

  setAim(aim: number) {
    if (!this.canPlan()) return;
    const next = normalizeAim(aim);
    this.aimTouchedAt = performance.now();
    if (this.state.match!.plan.aim === next) return;
    this.updatePlan({ aim: next });
    // a soft tick while sweeping, not one per degree
    const now = performance.now();
    if (now - this.lastTickSfx > 70) {
      this.lastTickSfx = now;
      sfx.play('tick');
    }
  }

  /** Fine-tune the aim by a number of degrees (positive = clockwise). */
  rotateAim(delta: number) {
    const m = this.state.match;
    if (!m) return;
    const me = this.me();
    const base = m.plan.aim ?? defaultAim(m.arena, me ? applyPlanMove(me.pos, m.plan.move) : undefined);
    this.setAim(base + delta);
  }

  toggleOvercharge() {
    if (!this.canPlan() || this.me()?.overchargeUsed) return;
    const next = !this.state.match!.plan.overcharge;
    this.updatePlan({ overcharge: next });
    sfx.play(next ? 'charge' : 'tick');
  }

  lockIn() {
    if (!this.canPlan()) return;
    this.setMatch({ locked: true });
    this.sendPlan(true);
  }

  private updatePlan(patch: Partial<Plan>) {
    const m = this.state.match!;
    this.setMatch({ plan: { ...m.plan, ...patch } });
    this.sendPlan(false);
  }

  private sendPlan(locked: boolean) {
    const m = this.state.match;
    if (!m) return;
    this.socket.emit('plan', { turn: m.turn, ...m.plan, locked });
  }

  /** Tap on the board: adjacent tile / own tile = move, anything else = aim toward it. */
  tapCell(cell: Vec) {
    const m = this.state.match;
    const me = this.me();
    if (!m || !me || !this.canPlan()) return;
    const dx = cell.x - me.pos.x;
    const dy = cell.y - me.pos.y;
    if (dx === 0 && dy === 0) return this.setMove(null);
    if (Math.abs(dx) + Math.abs(dy) === 1) {
      const dir = (Object.keys(MOVE_VECS) as MoveDir[]).find((d) => MOVE_VECS[d].x === dx && MOVE_VECS[d].y === dy)!;
      if (this.validMoves().includes(dir)) return this.setMove(m.plan.move === dir ? null : dir);
    }
    this.aimToward(cell.x + 0.5, cell.y + 0.5);
  }

  /** Aim at a point in board space (free aim, 0.5° steps). */
  aimToward(px: number, py: number) {
    const m = this.state.match;
    const me = this.me();
    if (!m || !me) return;
    const from = centre(applyPlanMove(me.pos, m.plan.move));
    if (Math.hypot(px - from.x, py - from.y) < 0.25) return;
    this.setAim(aimBetween(from, { x: px, y: py }));
  }

  leaveMatch() {
    const m = this.state.match;
    if (m && m.phase !== 'ended') this.socket.emit('match:leave');
    this.set({ match: null, cleanMode: false });
  }

  rematch() {
    const mode = this.state.match?.mode;
    this.set({ match: null, cleanMode: false });
    if (mode === 'bots') this.botMatch(this.lastBotConfig.bots, this.lastBotConfig.difficulty);
    else if (mode === 'quick') this.quickMatch();
    else this.createRoom();
  }

  toggleMute() {
    const muted = !this.state.muted;
    localStorage.setItem('lba.muted', muted ? '1' : '0');
    sfx.setMuted(muted);
    this.set({ muted });
  }

  setCleanMode(cleanMode: boolean) {
    this.set({ cleanMode });
    const m = this.state.match;
    if (!cleanMode && m?.phase === 'ended' && !m.anim) this.setMatch({ showResults: true });
  }

  // ---------- animation ----------

  /** Player state after the current animation completes. */
  private committed(m: MatchState): PlayerPublic[] {
    if (!m.anim) return m.players;
    const res = m.anim.res;
    const usedOc = new Set(res.beams.filter((b) => b.overcharge).map((b) => b.shooterId));
    return m.players.map((p) => {
      const mv = res.moves.find((x) => x.id === p.id);
      const hp = res.hp[p.id] ?? p.hp;
      return {
        ...p,
        pos: mv ? { ...mv.to } : p.pos,
        hp,
        alive: p.alive && hp > 0,
        overchargeUsed: p.overchargeUsed || usedOc.has(p.id),
      };
    });
  }

  /** Called every frame by the renderer with real elapsed ms. */
  advance(dtMs: number) {
    const m = this.state.match;
    const a = m?.anim;
    if (!m || !a) return;
    a.simMs += dtMs * this.animSpeed(a);
    const end = a.res.animMs + (a.replay ? 900 : 0);
    if (a.simMs < end) return;

    if (a.replay) {
      this.setMatch({ anim: null, showResults: !this.state.cleanMode });
      if (this.state.cleanMode) setTimeout(() => this.startReplay(), 900);
      return;
    }
    const players = m.summary ? m.summary.players : this.committed(m);
    const showResults = !!m.summary;
    this.setMatch({ anim: null, players, showResults });
    if (m.summary) this.playEndSfx(m.summary);
  }

  /** Replays slow down overall, and dramatically around the decisive hit. */
  private animSpeed(a: AnimState): number {
    if (!a.replay) return 1;
    if (a.focusTick == null) return 0.5;
    const tick = (a.simMs - ANIM.moveMs) / ANIM.tickMs;
    const d = a.focusTick - tick;
    if (d < -2) return 0.6;
    if (d < 3) return 0.14;
    if (d < 8) return 0.3;
    return 0.55;
  }

  startReplay() {
    const m = this.state.match;
    if (!m?.summary || m.summary.winningTurn == null) return;
    const idx = m.history.findIndex((r) => r.turn === m.summary!.winningTurn);
    if (idx < 0) return;
    const res = m.history[idx];
    const prev = m.history[idx - 1];
    const movers = new Set(res.moves.map((mv) => mv.id));
    const base: BasePlayer[] = m.players.map((p) => {
      const mv = res.moves.find((x) => x.id === p.id);
      return {
        id: p.id,
        pos: mv ? { ...mv.from } : { ...p.pos },
        hp: prev ? (prev.hp[p.id] ?? 0) : MAX_HP,
        alive: movers.has(p.id),
      };
    });
    const beam = m.summary.winningBeam;
    const hit = beam != null ? res.hits.find((h) => h.beamIndex === beam) : undefined;
    this.setMatch({
      showResults: false,
      anim: {
        id: ++animSeq,
        res,
        base,
        simMs: 0,
        replay: true,
        focusBeam: beam,
        focusTick: hit?.tick ?? (beam != null ? res.beams[beam]?.endTick : null) ?? null,
        fired: new Set(),
      },
    });
  }

  private playEndSfx(summary: MatchSummary) {
    sfx.play(summary.winnerId === this.state.match?.youId ? 'win' : 'lose');
  }
}

export function applyPlanMove(pos: Vec, move: MoveDir | null): Vec {
  if (!move) return pos;
  return { x: pos.x + MOVE_VECS[move].x, y: pos.y + MOVE_VECS[move].y };
}

/** Default aim: toward the arena centre, turned until the ricochet path won't hit you. */
function defaultAim(arena: Arena, pos?: Vec): number {
  if (!pos) return 0;
  const toCentre = aimBetween(centre(pos), { x: arena.w / 2, y: arena.h / 2 });
  const me = { id: 'me', ...centre(pos) };
  for (let k = 0; k < 72; k++) {
    const aim = normalizeAim(toCentre + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 5 + 2.5);
    const path = traceRay(arena, pos, aim, false, { targets: [me], shooterId: 'me' });
    if (path.end !== 'hit') return aim;
  }
  return toCentre;
}

export const controller = new GameController();
