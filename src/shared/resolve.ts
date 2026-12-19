import { ANIM, MAX_HP, MAX_TURNS, SUDDEN_DEATH_TURN } from './constants';
import { applyMove, isWalkable } from './arena';
import { BeamCursor, createBeam, stepBeam } from './physics';
import {
  Arena,
  BeamResult,
  EndReason,
  HitResult,
  MoveResult,
  Plan,
  TurnResolution,
  Vec,
} from './types';

export interface ResolverPlayer {
  id: string;
  pos: Vec;
  hp: number;
  alive: boolean;
  overchargeUsed: boolean;
}

export interface ResolveInput {
  arena: Arena;
  turn: number;
  players: ResolverPlayer[];
  plans: Record<string, Plan | undefined>;
}

const key = (x: number, y: number) => `${x},${y}`;
const same = (a: Vec, b: Vec) => a.x === b.x && a.y === b.y;

/**
 * Simultaneous movement: everyone moves at once. Conflicts bounce players back:
 *  - two players targeting the same tile
 *  - two players swapping tiles
 *  - moving into a tile whose occupant ends up staying
 * Iterates to a fixed point so chains resolve consistently.
 */
export function resolveMoves(
  arena: Arena,
  players: ResolverPlayer[],
  plans: Record<string, Plan | undefined>,
): MoveResult[] {
  const alive = players.filter((p) => p.alive);
  const dest = new Map<string, Vec>();
  const tried = new Set<string>();
  for (const p of alive) {
    const move = plans[p.id]?.move ?? null;
    if (!move) {
      dest.set(p.id, { ...p.pos });
      continue;
    }
    tried.add(p.id);
    const to = applyMove(p.pos, move);
    dest.set(p.id, isWalkable(arena, to.x, to.y) ? to : { ...p.pos });
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const p of alive) {
      const d = dest.get(p.id)!;
      if (same(d, p.pos)) continue;
      for (const q of alive) {
        if (q.id === p.id) continue;
        const dq = dest.get(q.id)!;
        const contested = same(d, dq);
        const swap = same(d, q.pos) && same(dq, p.pos);
        const intoStayer = same(d, q.pos) && same(dq, q.pos);
        if (contested || swap || intoStayer) {
          dest.set(p.id, { ...p.pos });
          if (contested || swap) dest.set(q.id, { ...q.pos });
          changed = true;
          break;
        }
      }
    }
  }

  return alive.map((p) => {
    const to = dest.get(p.id)!;
    return {
      id: p.id,
      from: { ...p.pos },
      to,
      bumped: tried.has(p.id) && same(to, p.pos),
      attempt: plans[p.id]?.move ?? null,
    };
  });
}

interface LiveBeam {
  cursor: BeamCursor;
  shooterId: string;
  index: number;
  end?: BeamResult['end'];
  endTick?: number;
  hitPlayerId?: string;
}

/**
 * Resolve a full turn: moves first, then every laser fires at tick 0 from the post-move
 * positions and advances in lock-step.
 *
 * Beam interaction rules (per tick, all beams simultaneously):
 *  1. Entering a tile with a player → hit (beam stops). Shooters are immune to their own
 *     beam until it has left their tile.
 *  2. Entering a tile an *opponent's* beam already passed through on an earlier tick →
 *     blocked by that laser trail. (Origin tiles don't count as trail.)
 *  3. Two different players' beams entering the same tile on the same tick → clash, both stop.
 *  Overcharge beams ignore rules 2 and 3: they slice straight through laser trails and
 *  opposing beams, and any hit is an instant knockout.
 */
export function resolveTurn(input: ResolveInput): TurnResolution {
  const { arena, turn, players, plans } = input;
  const suddenDeath = turn >= SUDDEN_DEATH_TURN;
  const moves = resolveMoves(arena, players, plans);
  const posById = new Map(moves.map((m) => [m.id, m.to]));
  const occupant = new Map<string, string>();
  for (const m of moves) occupant.set(key(m.to.x, m.to.y), m.id);

  const beams: LiveBeam[] = [];
  for (const p of players) {
    if (!p.alive) continue;
    const plan = plans[p.id];
    if (!plan?.aim) continue;
    const overcharge = !!plan.overcharge && !p.overchargeUsed;
    beams.push({
      cursor: createBeam(posById.get(p.id)!, plan.aim, overcharge),
      shooterId: p.id,
      index: beams.length,
    });
  }

  // trail: tile -> list of {owner, tick}
  const trail = new Map<string, { owner: string; tick: number }[]>();
  const hitsRaw: Omit<HitResult, 'damage' | 'ko'>[] = [];

  for (let t = 0; t < 500 && beams.some((b) => !b.cursor.done); t++) {
    const entered: { b: LiveBeam; x: number; y: number }[] = [];
    for (const b of beams) {
      if (b.cursor.done) continue;
      const c = stepBeam(arena, b.cursor, t);
      if (c) entered.push({ b, x: c.x, y: c.y });
    }
    const tick = t + 1;
    const survivors: { b: LiveBeam; x: number; y: number }[] = [];

    for (const e of entered) {
      const { b } = e;
      const target = occupant.get(key(e.x, e.y));
      if (target && (target !== b.shooterId || b.cursor.canHitShooter)) {
        b.cursor.done = true;
        b.end = 'hit';
        b.endTick = tick;
        b.hitPlayerId = target;
        hitsRaw.push({ shooterId: b.shooterId, targetId: target, tick, overcharge: b.cursor.overcharge, beamIndex: b.index });
        continue;
      }
      if (!b.cursor.overcharge) {
        const marks = trail.get(key(e.x, e.y));
        if (marks?.some((m) => m.owner !== b.shooterId && m.tick < tick)) {
          b.cursor.done = true;
          b.end = 'blocked';
          b.endTick = tick;
          continue;
        }
      }
      survivors.push(e);
    }

    // same-tick clashes
    const byTile = new Map<string, { b: LiveBeam; x: number; y: number }[]>();
    for (const s of survivors) {
      const k = key(s.x, s.y);
      if (!byTile.has(k)) byTile.set(k, []);
      byTile.get(k)!.push(s);
    }
    for (const [k, group] of byTile) {
      const owners = new Set(group.map((g) => g.b.shooterId));
      for (const g of group) {
        if (owners.size > 1 && !g.b.cursor.overcharge) {
          g.b.cursor.done = true;
          g.b.end = 'clash';
          g.b.endTick = tick;
        }
        if (!trail.has(k)) trail.set(k, []);
        trail.get(k)!.push({ owner: g.b.shooterId, tick });
      }
    }
  }

  const beamResults: BeamResult[] = beams.map((b) => {
    const c = b.cursor;
    const end = b.end ?? c.end ?? 'fizzle';
    const endTick = b.endTick ?? c.endTick;
    return {
      shooterId: b.shooterId,
      overcharge: c.overcharge,
      points: c.points,
      end,
      endTick,
      bounces: c.points.filter((p) => p.bounce).length,
      hitPlayerId: b.hitPlayerId,
    };
  });

  // Damage is applied in the order hits land.
  hitsRaw.sort((a, b) => a.tick - b.tick || a.beamIndex - b.beamIndex);
  const hp: Record<string, number> = {};
  for (const p of players) hp[p.id] = p.alive ? p.hp : 0;
  const koTick = new Map<string, number>();
  const hits: HitResult[] = hitsRaw.map((h) => {
    if (hp[h.targetId] <= 0) return { ...h, damage: 0, ko: false };
    const dmg = h.overcharge || suddenDeath ? MAX_HP : 1;
    const before = hp[h.targetId];
    hp[h.targetId] = Math.max(0, before - dmg);
    const ko = hp[h.targetId] === 0;
    if (ko) koTick.set(h.targetId, h.tick);
    return { ...h, damage: before - hp[h.targetId], ko };
  });

  const eliminated = [...koTick.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const maxTick = Math.ceil(Math.max(0, ...beamResults.map((b) => b.endTick)));
  const hasLasers = beamResults.length > 0;
  const animMs = ANIM.moveMs + (hasLasers ? (maxTick + 1) * ANIM.tickMs + ANIM.tailMs : 400);

  return { turn, moves, beams: beamResults, hits, hp, eliminated, suddenDeath, maxTick, animMs };
}

export interface Outcome {
  over: boolean;
  winnerId: string | null;
  reason: EndReason | null;
}

/**
 * Decide whether the match is over after a resolved turn.
 *  - One player left → knockout.
 *  - Everyone left was knocked out on the same turn → "photo finish": whoever fell last wins
 *    (their beam was still in flight). Exact tie → draw.
 *  - Turn limit → most HP, then most damage dealt, else draw.
 */
export function decideOutcome(
  res: TurnResolution,
  aliveBefore: string[],
  damageDealt: Record<string, number>,
): Outcome {
  const aliveAfter = aliveBefore.filter((id) => (res.hp[id] ?? 0) > 0);
  if (aliveAfter.length === 1) return { over: true, winnerId: aliveAfter[0], reason: 'knockout' };
  if (aliveAfter.length === 0) {
    const koTicks = new Map<string, number>();
    for (const h of res.hits) if (h.ko) koTicks.set(h.targetId, h.tick);
    const last = Math.max(...aliveBefore.map((id) => koTicks.get(id) ?? 0));
    const lastOnes = aliveBefore.filter((id) => (koTicks.get(id) ?? 0) === last);
    if (lastOnes.length === 1) return { over: true, winnerId: lastOnes[0], reason: 'photo-finish' };
    return { over: true, winnerId: null, reason: 'draw' };
  }
  if (res.turn >= MAX_TURNS) {
    const ranked = [...aliveAfter].sort(
      (a, b) => res.hp[b] - res.hp[a] || (damageDealt[b] ?? 0) - (damageDealt[a] ?? 0),
    );
    const [a, b] = ranked;
    const tie = res.hp[a] === res.hp[b] && (damageDealt[a] ?? 0) === (damageDealt[b] ?? 0);
    return tie ? { over: true, winnerId: null, reason: 'draw' } : { over: true, winnerId: a, reason: 'timeout' };
  }
  return { over: false, winnerId: null, reason: null };
}
