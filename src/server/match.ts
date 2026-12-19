import type { Server } from 'socket.io';
import { drawMap } from '../shared/maps';
import { normalizeAim } from '../shared/physics';
import {
  ANIM,
  FIRST_TURN_PLAN_MS,
  MAX_HP,
  NETWORK_GRACE_MS,
  PLAN_MS,
  PLAYER_COLORS,
  RECONNECT_WINDOW_MS,
  SUDDEN_DEATH_TURN,
} from '../shared/constants';
import { mulberry32, randomSeed } from '../shared/rng';
import { decideOutcome, resolveTurn } from '../shared/resolve';
import {
  Arena,
  BotDifficulty,
  ClientToServer,
  MatchMode,
  MatchSummary,
  MatchSyncPayload,
  MOVE_VECS,
  MoveDir,
  Plan,
  PlanPayload,
  PlayerPublic,
  ServerToClient,
  TurnResolution,
} from '../shared/types';
import { planBot } from './bot';

type IO = Server<ClientToServer, ServerToClient>;

export interface MatchEntrant {
  playerId: string;
  name: string;
  country: string;
  isBot: boolean;
  difficulty?: BotDifficulty;
}

interface MatchPlayer extends PlayerPublic {
  difficulty: BotDifficulty;
  forfeitTimer: NodeJS.Timeout | null;
}

const INTRO_MS = 2600;

function sanitizePlan(p: PlanPayload): Plan {
  const move = p.move && p.move in MOVE_VECS ? (p.move as MoveDir) : null;
  const aim = typeof p.aim === 'number' && Number.isFinite(p.aim) ? normalizeAim(p.aim) : null;
  return { move, aim, overcharge: p.overcharge === true };
}

/**
 * Authoritative match: owns the arena, hidden plans, timers and resolution.
 * Clients only ever see other players' plans after the server resolves the turn.
 */
export class Match {
  readonly id: string;
  readonly room: string;
  readonly arena: Arena;
  readonly players: MatchPlayer[];
  turn = 0;
  phase: 'intro' | 'planning' | 'resolving' | 'ended' = 'intro';
  private plans = new Map<string, { plan: Plan; locked: boolean }>();
  private deadline = 0;
  private planTotalMs = PLAN_MS;
  private timers = new Set<NodeJS.Timeout>();
  private turnTimer: NodeJS.Timeout | null = null;
  private history: TurnResolution[] = [];
  private damageDealt: Record<string, number> = {};
  private koOrder: string[] = [];
  private startedAt = Date.now();
  private rand: () => number;
  summary: MatchSummary | null = null;

  constructor(
    private io: IO,
    readonly mode: MatchMode,
    entrants: MatchEntrant[],
    private onEnd: (m: Match, summary: MatchSummary) => void,
  ) {
    const seed = randomSeed();
    this.id = `m_${seed.toString(36)}${Date.now().toString(36).slice(-4)}`;
    this.room = `match:${this.id}`;
    this.rand = mulberry32(seed ^ 0x9e3779b9);
    this.arena = { ...drawMap(this.rand), seed };
    this.players = entrants.map((e, slot) => ({
      id: e.playerId,
      name: e.name,
      country: e.country,
      color: PLAYER_COLORS[slot],
      slot,
      isBot: e.isBot,
      pos: { ...this.arena.spawns[slot] },
      hp: MAX_HP,
      alive: true,
      overchargeUsed: false,
      connected: true,
      difficulty: e.difficulty ?? 'normal',
      forfeitTimer: null,
    }));
  }

  get humanIds() {
    return this.players.filter((p) => !p.isBot).map((p) => p.id);
  }

  get ranked() {
    const countBots = typeof process !== 'undefined' && process.env?.COUNT_BOT_MATCHES === '1';
    return this.humanIds.length >= 2 || countBots;
  }

  publicPlayers(): PlayerPublic[] {
    return this.players.map(({ forfeitTimer: _f, difficulty: _d, ...pub }) => ({ ...pub, pos: { ...pub.pos } }));
  }

  private later(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  start() {
    const players = this.publicPlayers();
    for (const p of this.players) {
      if (p.isBot) continue;
      this.io.to(`player:${p.id}`).emit('match:start', {
        matchId: this.id,
        mode: this.mode,
        arena: this.arena,
        players,
        youId: p.id,
      });
    }
    this.later(INTRO_MS, () => this.beginTurn());
  }

  syncPayload(youId: string): MatchSyncPayload {
    return {
      matchId: this.id,
      mode: this.mode,
      arena: this.arena,
      players: this.publicPlayers(),
      youId,
      turn: this.turn,
      phase: this.phase === 'intro' ? 'resolving' : this.phase,
      remainingMs: Math.max(0, this.deadline - Date.now()),
      history: this.history,
      summary: this.summary,
    };
  }

  private beginTurn() {
    if (this.phase === 'ended') return;
    this.turn++;
    this.phase = 'planning';
    this.plans.clear();
    this.planTotalMs = this.turn === 1 ? FIRST_TURN_PLAN_MS : PLAN_MS;
    this.deadline = Date.now() + this.planTotalMs;

    this.io.to(this.room).emit('turn:start', {
      turn: this.turn,
      remainingMs: this.planTotalMs,
      totalMs: this.planTotalMs,
      suddenDeath: this.turn >= SUDDEN_DEATH_TURN,
    });

    // Bots (and autopiloted disconnected players) think, then lock in after a human-ish delay.
    for (const p of this.players) {
      if (!p.alive || (!p.isBot && p.connected)) continue;
      const turn = this.turn;
      const delay = p.isBot ? 900 + this.rand() * Math.min(3800, this.planTotalMs - 2000) : 400;
      this.later(delay, () => {
        if (this.phase !== 'planning' || this.turn !== turn || !p.alive) return;
        if (!p.isBot && p.connected) return; // reconnected meanwhile
        const plan = planBot(this.arena, p, this.publicPlayers(), turn, p.isBot ? p.difficulty : 'easy', this.rand);
        this.plans.set(p.id, { plan, locked: true });
        this.broadcastLocks();
        this.maybeResolveEarly();
      });
    }

    this.turnTimer = this.later(this.planTotalMs + NETWORK_GRACE_MS, () => this.resolve());
  }

  submitPlan(playerId: string, payload: PlanPayload) {
    if (this.phase !== 'planning' || payload.turn !== this.turn) return;
    const p = this.players.find((x) => x.id === playerId);
    if (!p || !p.alive || p.isBot) return;
    const existing = this.plans.get(playerId);
    if (existing?.locked) return; // locked plans are final
    const plan = sanitizePlan(payload);
    if (p.overchargeUsed) plan.overcharge = false;
    this.plans.set(playerId, { plan, locked: !!payload.locked });
    if (payload.locked) {
      this.broadcastLocks();
      this.maybeResolveEarly();
    }
  }

  private broadcastLocks() {
    const lockedIds = [...this.plans.entries()].filter(([, v]) => v.locked).map(([id]) => id);
    this.io.to(this.room).emit('turn:locked', { turn: this.turn, lockedIds });
  }

  private maybeResolveEarly() {
    const alive = this.players.filter((p) => p.alive);
    if (alive.every((p) => this.plans.get(p.id)?.locked)) {
      // brief beat so the last "LOCKED" indicator is visible to everyone
      this.later(350, () => this.resolve());
    }
  }

  private resolve() {
    if (this.phase !== 'planning') return;
    this.phase = 'resolving';
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.timers.delete(this.turnTimer);
      this.turnTimer = null;
    }

    const plans: Record<string, Plan> = {};
    for (const p of this.players) {
      if (!p.alive) continue;
      // Unlocked players use their latest draft (sent live as they plan), else stand still.
      plans[p.id] = this.plans.get(p.id)?.plan ?? { move: null, aim: null, overcharge: false };
    }

    const aliveBefore = this.players.filter((p) => p.alive).map((p) => p.id);
    const res = resolveTurn({ arena: this.arena, turn: this.turn, players: this.players, plans });

    // apply authoritative state
    for (const m of res.moves) {
      const p = this.players.find((x) => x.id === m.id)!;
      p.pos = { ...m.to };
    }
    for (const b of res.beams) {
      if (b.overcharge) this.players.find((x) => x.id === b.shooterId)!.overchargeUsed = true;
    }
    for (const h of res.hits) this.damageDealt[h.shooterId] = (this.damageDealt[h.shooterId] ?? 0) + h.damage;
    for (const p of this.players) {
      p.hp = res.hp[p.id] ?? 0;
      if (p.alive && p.hp <= 0) {
        p.alive = false;
        this.koOrder.push(p.id);
      }
    }

    this.history.push(res);
    this.io.to(this.room).emit('turn:resolve', res);

    let outcome = decideOutcome(res, aliveBefore, this.damageDealt);
    // Every human is out and only bots remain: don't make people watch CPUs finish it.
    const aliveNow = this.players.filter((p) => p.alive);
    if (!outcome.over && aliveNow.every((p) => p.isBot)) {
      const best = [...aliveNow].sort(
        (a, b) => b.hp - a.hp || (this.damageDealt[b.id] ?? 0) - (this.damageDealt[a.id] ?? 0),
      )[0];
      outcome = { over: true, winnerId: best.id, reason: 'knockout' };
    }
    const wait = res.animMs + ANIM.interTurnMs;
    if (outcome.over) {
      // A photo-finish winner survives on the scoreboard.
      if (outcome.reason === 'photo-finish' && outcome.winnerId) {
        const w = this.players.find((p) => p.id === outcome.winnerId)!;
        this.koOrder = this.koOrder.filter((id) => id !== w.id);
        w.alive = true;
        w.hp = 1;
      }
      this.later(wait, () => this.end(outcome.winnerId, outcome.reason ?? 'draw'));
    } else {
      this.later(wait, () => this.beginTurn());
    }
  }

  /** Locate the decisive shot: the winner's knockout on the final turn, else the final KO. */
  private findWinningShot(winnerId: string | null): { turn: number | null; beam: number | null } {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const res = this.history[i];
      const kos = res.hits.filter((h) => h.ko);
      if (!kos.length) continue;
      const mine = kos.filter((h) => h.shooterId === winnerId);
      const pick = (mine.length ? mine : kos).at(-1)!;
      return { turn: res.turn, beam: pick.beamIndex };
    }
    // no knockouts at all (timeout): best hit by the winner
    for (let i = this.history.length - 1; i >= 0; i--) {
      const h = this.history[i].hits.find((x) => x.shooterId === winnerId);
      if (h) return { turn: this.history[i].turn, beam: h.beamIndex };
    }
    return { turn: null, beam: null };
  }

  private end(winnerId: string | null, reason: MatchSummary['reason']) {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const p of this.players) if (p.forfeitTimer) clearTimeout(p.forfeitTimer);

    const shot = reason === 'forfeit' ? { turn: null, beam: null } : this.findWinningShot(winnerId);
    this.summary = {
      matchId: this.id,
      mode: this.mode,
      winnerId,
      reason,
      turns: this.turn,
      durationMs: Date.now() - this.startedAt,
      winningTurn: shot.turn,
      winningBeam: shot.beam,
      players: this.publicPlayers(),
      koOrder: [...this.koOrder],
      ranked: this.ranked,
    };
    this.io.to(this.room).emit('match:end', this.summary);
    this.onEnd(this, this.summary);
  }

  // ---------- connection lifecycle ----------

  setConnected(playerId: string, connected: boolean) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.isBot || this.phase === 'ended') return;
    p.connected = connected;
    this.io.to(this.room).emit('player:status', { id: playerId, connected });
    if (p.forfeitTimer) {
      clearTimeout(p.forfeitTimer);
      p.forfeitTimer = null;
    }
    if (!connected) {
      // Autopilot this turn if they hadn't locked in yet; forfeit if they stay away.
      if (this.phase === 'planning' && p.alive && !this.plans.get(p.id)?.locked) {
        const plan = planBot(this.arena, p, this.publicPlayers(), this.turn, 'easy', this.rand);
        this.plans.set(p.id, { plan, locked: true });
        this.broadcastLocks();
        this.maybeResolveEarly();
      }
      p.forfeitTimer = setTimeout(() => this.forfeit(playerId), RECONNECT_WINDOW_MS);
    }
  }

  forfeit(playerId: string) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || this.phase === 'ended') return;
    if (p.alive) {
      p.alive = false;
      p.hp = 0;
      this.koOrder.push(p.id);
    }
    p.connected = false;
    this.io.to(this.room).emit('player:status', { id: playerId, connected: false });
    const alive = this.players.filter((x) => x.alive);
    const humansLeft = alive.filter((x) => !x.isBot && x.connected);
    if (alive.length <= 1) {
      this.end(alive[0]?.id ?? null, alive.length ? 'forfeit' : 'draw');
    } else if (humansLeft.length === 0) {
      // only bots remain — no point continuing
      this.end(null, 'draw');
    } else if (this.phase === 'planning') {
      this.maybeResolveEarly();
    }
  }

  dispose() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const p of this.players) if (p.forfeitTimer) clearTimeout(p.forfeitTimer);
  }
}
