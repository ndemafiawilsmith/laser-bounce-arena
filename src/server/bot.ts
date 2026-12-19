import { applyMove, isWalkable } from '../shared/arena';
import { MAX_HP, SUDDEN_DEATH_TURN } from '../shared/constants';
import { aimBetween, centre, GEOM, normalizeAim, pathEntersCircle, traceRay } from '../shared/physics';
import { Arena, BotDifficulty, MoveDir, Plan, PlayerPublic, Vec } from '../shared/types';

const MOVES: (MoveDir | null)[] = [null, 'N', 'E', 'S', 'W'];
const key = (p: Vec) => `${p.x},${p.y}`;
const R = GEOM.playerRadius;

interface Profile {
  /** Random jitter added to every option's score. */
  noise: number;
  /** How much the bot cares about standing where opponents can hit. */
  danger: number;
  /** Chance of firing at a random angle instead. */
  wild: number;
  /** Spread (degrees) of the bot's hand when it fires. */
  aimError: number;
  /** Angle sampling step (degrees) when searching shots. */
  step: number;
  /** Does it anticipate where opponents might move, or shoot where they stand? */
  predict: boolean;
  /** Chance of a near miss: the right idea, 5–14° off. */
  slip: number;
}

const PROFILE: Record<BotDifficulty, Profile> = {
  easy: { noise: 0.6, danger: 0.3, wild: 0.2, aimError: 8, step: 2, predict: false, slip: 0.6 },
  normal: { noise: 0.25, danger: 0.8, wild: 0.04, aimError: 3, step: 1, predict: true, slip: 0.5 },
  hard: { noise: 0.05, danger: 1.25, wild: 0, aimError: 1.5, step: 1, predict: true, slip: 0.35 },
};

interface Candidate {
  pos: Vec;
  weight: number;
}

/** Where might this player end up after moving? (stay is most likely) */
function predictPositions(arena: Arena, p: PlayerPublic, blocked: Set<string>): Candidate[] {
  const opts: Vec[] = [];
  for (const m of MOVES) {
    if (!m) continue;
    const to = applyMove(p.pos, m);
    if (isWalkable(arena, to.x, to.y) && !blocked.has(key(to))) opts.push(to);
  }
  const stayW = opts.length ? 0.32 : 1;
  return [{ pos: p.pos, weight: stayW }, ...opts.map((pos) => ({ pos, weight: (1 - stayW) / opts.length }))];
}

/** Roughly normal noise in [-1, 1]. */
const jitter = (rand: () => number) => (rand() + rand() + rand() - 1.5) / 1.5;

/**
 * Heuristic bot with free aim. For every move it sweeps the full circle of angles, traces
 * each ricochet path and scores the expected damage against every opponent's likely
 * positions, minus the danger of its destination (how many opponent shots could reach it).
 * Scores are smoothed across neighbouring angles so it aims at the middle of a hitting
 * window rather than its edge, then fires with difficulty-scaled hand error.
 */
export function planBot(
  arena: Arena,
  me: PlayerPublic,
  players: PlayerPublic[],
  turn: number,
  difficulty: BotDifficulty,
  rand: () => number = Math.random,
): Plan {
  const prof = PROFILE[difficulty];
  const opponents = players.filter((p) => p.alive && p.id !== me.id);
  if (!opponents.length) return { move: null, aim: null, overcharge: false };
  const suddenDeath = turn >= SUDDEN_DEATH_TURN;

  const occupied = new Set(opponents.map((o) => key(o.pos)));
  const oppCandidates = opponents.map((o) => ({
    o,
    cands: prof.predict ? predictPositions(arena, o, new Set([key(me.pos)])) : [{ pos: o.pos, weight: 1 }],
  }));

  const dests: { move: MoveDir | null; pos: Vec }[] = [];
  for (const move of MOVES) {
    const pos = applyMove(me.pos, move);
    if (move && (!isWalkable(arena, pos.x, pos.y) || occupied.has(key(pos)))) continue;
    dests.push({ move, pos });
  }

  // Threat: weighted share of opponent shots that would reach each of my destinations.
  const threat = new Map<string, number>();
  if (prof.danger > 0) {
    const step = 2;
    const n = 360 / step;
    for (const { cands } of oppCandidates) {
      for (const c of cands) {
        for (let k = 0; k < n; k++) {
          const { points } = traceRay(arena, c.pos, k * step, false);
          for (const d of dests) {
            if (d.pos.x === c.pos.x && d.pos.y === c.pos.y) continue;
            const ctr = centre(d.pos);
            const t = pathEntersCircle(points, ctr.x, ctr.y, R);
            if (t === Infinity) continue;
            // earlier arrivals are more dangerous (less likely to be blocked first)
            threat.set(key(d.pos), (threat.get(key(d.pos)) ?? 0) + (c.weight / n) * 12 * (1 - Math.min(t, 30) / 45));
          }
        }
      }
    }
  }

  const canOvercharge = !me.overchargeUsed;
  const desperate = me.hp < MAX_HP || suddenDeath || turn >= 5;
  let best: { plan: Plan; score: number } | null = null;

  for (const d of dests) {
    const danger = (threat.get(key(d.pos)) ?? 0) * prof.danger;
    const me0 = centre(d.pos);
    for (const overcharge of canOvercharge && desperate ? [false, true] : [false]) {
      const n = Math.round(360 / prof.step);
      const raw = new Float64Array(n);
      const self = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const { points } = traceRay(arena, d.pos, k * prof.step, overcharge);
        const selfT = pathEntersCircle(points, me0.x, me0.y, R, true);
        let expected = 0;
        let firstHit = Infinity;
        for (const { o, cands } of oppCandidates) {
          let p = 0;
          for (const c of cands) {
            const ctr = centre(c.pos);
            const t = pathEntersCircle(points, ctr.x, ctr.y, R);
            if (t < selfT) {
              p += c.weight * (1 - t / 120);
              firstHit = Math.min(firstHit, t);
            }
          }
          const lethal = overcharge || suddenDeath || o.hp <= 1;
          expected += p * (lethal ? 1.7 : 1);
        }
        raw[k] = expected;
        if (selfT < firstHit) self[k] = 1;
      }
      for (let k = 0; k < n; k++) {
        // aim for the middle of a window: a shot whose neighbours also land survives hand error
        const smooth = raw[k] * 0.5 + (raw[(k + n - 1) % n] + raw[(k + 1) % n]) * 0.25;
        let score = smooth - danger;
        if (self[k]) score -= 1.2;
        if (overcharge) score -= smooth > 0.45 ? 0.15 : 1; // save it for a real shot
        score += (rand() - 0.5) * prof.noise;
        if (!best || score > best.score) best = { plan: { move: d.move, aim: k * prof.step, overcharge }, score };
      }
    }
  }

  const fallback = aimBetween(centre(me.pos), { x: arena.w / 2, y: arena.h / 2 });
  const plan = best?.plan ?? { move: null, aim: fallback, overcharge: false };
  if (rand() < prof.wild) plan.aim = rand() * 360;
  else {
    plan.aim = (plan.aim ?? fallback) + jitter(rand) * prof.aimError;
    if (rand() < prof.slip) plan.aim += (rand() < 0.5 ? -1 : 1) * (5 + rand() * 9);
  }
  plan.aim = normalizeAim(plan.aim);
  return plan;
}
