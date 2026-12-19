import { ANIM, MAX_HP, MAX_TURNS, SUDDEN_DEATH_TURN } from './constants';
import { applyMove, isWalkable } from './arena';
import { BeamPath, normalizeAim, RayTarget, traceRay, truncatePath } from './physics';
import {
  Arena,
  BeamPoint,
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

/** Two beams within this many ticks of each other at a crossing meet head-on and both stop. */
export const CLASH_TICKS = 0.5;

interface Crossing {
  a: number;
  b: number;
  tA: number;
  tB: number;
}

/**
 * Where two timed segments meet. Returns the times each beam is at the shared point.
 * Collinear overlaps are handled too: opposite directions meet where their times agree
 * (a head-on clash); otherwise the later beam runs into the earlier one's trail at the
 * first overlapping point it reaches.
 */
function segmentCrossing(
  a0: BeamPoint,
  a1: BeamPoint,
  b0: BeamPoint,
  b1: BeamPoint,
): { tA: number; tB: number } | null {
  const rx = a1.x - a0.x;
  const ry = a1.y - a0.y;
  const sx = b1.x - b0.x;
  const sy = b1.y - b0.y;
  const den = rx * sy - ry * sx;
  const qx = b0.x - a0.x;
  const qy = b0.y - a0.y;
  const lenA = Math.hypot(rx, ry);
  const lenB = Math.hypot(sx, sy);
  if (lenA < 1e-9 || lenB < 1e-9) return null;
  if (Math.abs(den) > 1e-9 * lenA * lenB) {
    const u = (qx * sy - qy * sx) / den;
    const v = (qx * ry - qy * rx) / den;
    if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
    return { tA: a0.t + u * (a1.t - a0.t), tB: b0.t + v * (b1.t - b0.t) };
  }
  // parallel: collinear?
  if (Math.abs(qx * ry - qy * rx) > 1e-6 * lenA) return null;
  const ux = rx / lenA;
  const uy = ry / lenA;
  const sB0 = qx * ux + qy * uy;
  const sB1 = (b1.x - a0.x) * ux + (b1.y - a0.y) * uy;
  const lo = Math.max(0, Math.min(sB0, sB1));
  const hi = Math.min(lenA, Math.max(sB0, sB1));
  if (lo > hi + 1e-9) return null;
  const tAat = (s: number) => a0.t + (s / lenA) * (a1.t - a0.t);
  const tBat = (s: number) => b0.t + ((s - sB0) / (sB1 - sB0)) * (b1.t - b0.t);
  const fLo = tAat(lo) - tBat(lo);
  const fHi = tAat(hi) - tBat(hi);
  if (fLo === 0 || fHi === 0 || Math.sign(fLo) !== Math.sign(fHi)) {
    const s = Math.abs(fHi - fLo) < 1e-12 ? lo : lo + ((hi - lo) * fLo) / (fLo - fHi);
    return { tA: tAat(s), tB: tBat(s) };
  }
  if (fLo > 0) return { tA: tAat(lo), tB: tBat(lo) }; // A is later: it enters B's trail at lo
  const s = sB1 > sB0 ? lo : hi; // B is later: first overlap point B reaches
  return { tA: tAat(s), tB: tBat(s) };
}

/**
 * Resolve a full turn: moves first, then every laser fires at tick 0 from the post-move
 * positions.
 *
 * Each beam is traced on its own first (walls, mirrors, pillars, players). Then the
 * crossings between different players' beams are replayed in time order:
 *  1. Two beams reaching the same point within CLASH_TICKS of each other → clash, both stop.
 *  2. A beam reaching a point an opponent's beam already passed through → blocked by that
 *     laser trail.
 *  Overcharge beams ignore both: they slice straight through trails and opposing beams,
 *  and any hit is an instant knockout. A beam that is stopped never reaches its target.
 */
export function resolveTurn(input: ResolveInput): TurnResolution {
  const { arena, turn, players, plans } = input;
  const suddenDeath = turn >= SUDDEN_DEATH_TURN;
  const moves = resolveMoves(arena, players, plans);
  const targets: RayTarget[] = moves.map((m) => ({ id: m.id, x: m.to.x + 0.5, y: m.to.y + 0.5 }));
  const posById = new Map(moves.map((m) => [m.id, m.to]));

  const beams: { path: BeamPath; shooterId: string }[] = [];
  for (const p of players) {
    if (!p.alive) continue;
    const plan = plans[p.id];
    if (plan?.aim == null || !Number.isFinite(plan.aim)) continue;
    const overcharge = !!plan.overcharge && !p.overchargeUsed;
    beams.push({
      path: traceRay(arena, posById.get(p.id)!, normalizeAim(plan.aim), overcharge, { targets, shooterId: p.id }),
      shooterId: p.id,
    });
  }

  const crossings: Crossing[] = [];
  for (let a = 0; a < beams.length; a++) {
    for (let b = a + 1; b < beams.length; b++) {
      if (beams[a].shooterId === beams[b].shooterId) continue;
      const pa = beams[a].path.points;
      const pb = beams[b].path.points;
      for (let i = 0; i < pa.length - 1; i++) {
        for (let j = 0; j < pb.length - 1; j++) {
          const c = segmentCrossing(pa[i], pa[i + 1], pb[j], pb[j + 1]);
          if (c) crossings.push({ a, b, ...c });
        }
      }
    }
  }
  crossings.sort((x, y) => Math.max(x.tA, x.tB) - Math.max(y.tA, y.tB) || Math.min(x.tA, x.tB) - Math.min(y.tA, y.tB));

  for (const c of crossings) {
    const A = beams[c.a].path;
    const B = beams[c.b].path;
    if (Math.abs(c.tA - c.tB) <= CLASH_TICKS) {
      if (c.tA > A.endT + 1e-9 || c.tB > B.endT + 1e-9) continue;
      if (c.tA >= A.endT - 1e-9 && A.end === 'hit') continue; // already landed
      if (c.tB >= B.endT - 1e-9 && B.end === 'hit') continue;
      if (!A.overcharge) truncatePath(A, c.tA, 'clash');
      if (!B.overcharge) truncatePath(B, c.tB, 'clash');
      continue;
    }
    const [early, late, tE, tL] = c.tA < c.tB ? [A, B, c.tA, c.tB] : [B, A, c.tB, c.tA];
    if (tE > early.endT + 1e-9) continue; // never got there
    if (tL >= late.endT - 1e-9) continue; // already stopped before (or exactly at) this point
    if (late.overcharge) continue;
    truncatePath(late, tL, 'blocked');
  }

  const beamResults: BeamResult[] = beams.map((b) => ({
    shooterId: b.shooterId,
    overcharge: b.path.overcharge,
    points: b.path.points,
    end: b.path.end,
    endTick: b.path.endT,
    bounces: b.path.bounces,
    hitPlayerId: b.path.end === 'hit' ? b.path.hitId : undefined,
  }));

  const hitsRaw: Omit<HitResult, 'damage' | 'ko'>[] = [];
  beamResults.forEach((b, i) => {
    if (b.end === 'hit' && b.hitPlayerId) {
      hitsRaw.push({ shooterId: b.shooterId, targetId: b.hitPlayerId, tick: b.endTick, overcharge: b.overcharge, beamIndex: i });
    }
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
