import { applyMove, isWalkable } from '../shared/arena';
import { MAX_HP, SUDDEN_DEATH_TURN } from '../shared/constants';
import { traceBeam } from '../shared/physics';
import { AIM_DIRS, AimDir, Arena, BotDifficulty, MoveDir, Plan, PlayerPublic, Vec } from '../shared/types';

const MOVES: (MoveDir | null)[] = [null, 'N', 'E', 'S', 'W'];
const key = (p: Vec) => `${p.x},${p.y}`;

const PROFILE: Record<BotDifficulty, { noise: number; danger: number; wild: number; lookahead: boolean }> = {
  easy: { noise: 0.7, danger: 0.25, wild: 0.3, lookahead: false },
  normal: { noise: 0.25, danger: 0.8, wild: 0.08, lookahead: true },
  hard: { noise: 0.06, danger: 1.25, wild: 0, lookahead: true },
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

/**
 * Heuristic bot: for every (move, aim[, overcharge]) it traces the ricochet path and scores
 * expected damage against each opponent's likely positions, minus the danger of its own
 * destination tile (how many opponent shots could reach it), with difficulty-scaled noise.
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
  const oppCandidates = opponents.map((o) => ({ o, cands: predictPositions(arena, o, new Set([key(me.pos)])) }));

  // Threat map: weighted count of opponent shots passing through each tile.
  const threat = new Map<string, number>();
  if (prof.lookahead || prof.danger > 0) {
    for (const { cands } of oppCandidates) {
      for (const c of cands) {
        for (const aim of AIM_DIRS) {
          const { cells } = traceBeam(arena, c.pos, aim, false);
          const seen = new Set<string>();
          for (const cell of cells) {
            const k = key(cell);
            if (seen.has(k)) continue;
            seen.add(k);
            // earlier arrivals are more dangerous (less likely to be blocked first)
            threat.set(k, (threat.get(k) ?? 0) + (c.weight / AIM_DIRS.length) * (1 - Math.min(cell.t, 30) / 45));
          }
        }
      }
    }
  }

  let best: { plan: Plan; score: number } | null = null;
  const canOvercharge = !me.overchargeUsed;
  const desperate = me.hp < MAX_HP || suddenDeath || turn >= 5;

  for (const move of MOVES) {
    const dest = applyMove(me.pos, move);
    if (move && (!isWalkable(arena, dest.x, dest.y) || occupied.has(key(dest)))) continue;
    const danger = (threat.get(key(dest)) ?? 0) * prof.danger;

    for (const aim of AIM_DIRS) {
      const { cells } = traceBeam(arena, dest, aim, false);
      const { cells: ocCells } = canOvercharge ? traceBeam(arena, dest, aim, true) : { cells: [] };
      for (const overcharge of canOvercharge && desperate ? [false, true] : [false]) {
        const path = overcharge ? ocCells : cells;
        const firstIdx = new Map<string, number>();
        let selfIdx = Infinity;
        path.forEach((c, i) => {
          const k = key(c);
          if (!firstIdx.has(k)) firstIdx.set(k, i);
          if (c.x === dest.x && c.y === dest.y && c.canHitShooter && selfIdx === Infinity) selfIdx = i;
        });

        let expected = 0;
        for (const { o, cands } of oppCandidates) {
          let p = 0;
          for (const c of cands) {
            const i = firstIdx.get(key(c.pos));
            if (i !== undefined && i < selfIdx) p += c.weight * (1 - i / 120);
          }
          const lethal = overcharge || suddenDeath || o.hp <= 1;
          expected += p * (lethal ? 1.7 : 1);
        }
        let score = expected - danger;
        if (selfIdx !== Infinity) score -= 1.2;
        if (overcharge) score -= expected > 0.45 ? 0.15 : 1; // save it for a real shot
        score += (rand() - 0.5) * prof.noise;
        if (!best || score > best.score) best = { plan: { move, aim, overcharge }, score };
      }
    }
  }

  const plan = best?.plan ?? { move: null, aim: 'N' as AimDir, overcharge: false };
  if (rand() < prof.wild) plan.aim = AIM_DIRS[Math.floor(rand() * AIM_DIRS.length)];
  return plan;
}
