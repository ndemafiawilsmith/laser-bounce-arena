import { idx, isConnected, isWalkable } from './arena';
import { arenaGeometry, normalizeAim, traceRay } from './physics';
import { Arena, Cell, MOVE_VECS, Vec } from './types';

/**
 * Map analysis: the numbers every shipped map is checked against (tests/maps.test.ts).
 *
 * A map is only fair and interesting if:
 *  - it is 4-fold rotationally symmetric, so every corner plays the same geometry
 *  - every walkable cell is reachable and every spawn has room to move
 *  - no spawn can hit another spawn with a straight shot: the opening turn is a bank shot
 *  - every spawn CAN reach every other spawn through bank shots, in several distinct
 *    angle windows, but those windows are narrow (aiming is a skill, not a gimme)
 *  - every mirror on the board is part of at least one shot that can land: no decoration
 *  - firing from a spawn does not hit yourself for most angles
 */
export const ANGLE_SAMPLES = 720;

export interface PairStats {
  from: number;
  to: number;
  /** Share of all angles that land on the target. */
  coverage: number;
  /** Separate contiguous angle windows that land. */
  windows: number;
  /** Angles that land with no ricochet. */
  direct: number;
  /** Fewest ricochets among landing shots. */
  minBounces: number;
  /** Landing angles whose path uses at least one mirror. */
  viaMirror: number;
}

export interface MapReport {
  symmetric: boolean;
  connected: boolean;
  spawnRoom: boolean;
  pairs: PairStats[];
  /** Per spawn: share of angles that come back and hit the shooter. */
  selfHit: number[];
  mirrors: number;
  pillars: number;
  /** Mirror cells that no landing shot between spawn areas ever touches. */
  unusedMirrors: Vec[];
}

const rotate = (w: number, p: Vec): Vec => ({ x: w - 1 - p.y, y: p.x });
const rotateCell = (c: Cell): Cell =>
  c === Cell.MirrorSlash ? Cell.MirrorBack : c === Cell.MirrorBack ? Cell.MirrorSlash : c;

export function isSymmetric(a: Arena): boolean {
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const r = rotate(a.w, { x, y });
      if (a.cells[idx(a, r.x, r.y)] !== rotateCell(a.cells[idx(a, x, y)])) return false;
    }
  }
  return true;
}

/** A spawn plus the cells one move away: where that player can be on any turn. */
export function spawnArea(a: Arena, s: Vec): Vec[] {
  const out = [s];
  for (const d of Object.values(MOVE_VECS)) if (isWalkable(a, s.x + d.x, s.y + d.y)) out.push({ x: s.x + d.x, y: s.y + d.y });
  return out;
}

function mirrorAt(a: Arena, x: number, y: number): number {
  const c = a.cells[idx(a, x, y)];
  return c === Cell.MirrorSlash || c === Cell.MirrorBack ? idx(a, x, y) : -1;
}

/** Which mirror cells does a traced path bounce off? */
function mirrorsTouched(a: Arena, pts: { x: number; y: number; bounce?: boolean }[]): number[] {
  const out: number[] = [];
  for (const p of pts) {
    if (!p.bounce) continue;
    const onWall = p.x <= 1e-6 || p.y <= 1e-6 || p.x >= a.w - 1e-6 || p.y >= a.h - 1e-6;
    if (onWall) continue;
    const m = mirrorAt(a, Math.floor(p.x), Math.floor(p.y));
    if (m >= 0) out.push(m);
  }
  return out;
}

export function analyzeMap(a: Arena): MapReport {
  const spawns = a.spawns;
  const targets = spawns.map((s, i) => ({ id: String(i), x: s.x + 0.5, y: s.y + 0.5 }));
  const pairs: PairStats[] = [];
  const selfHit: number[] = [];

  for (let i = 0; i < spawns.length; i++) {
    const hitsByTarget = spawns.map(() => new Array<boolean>(ANGLE_SAMPLES).fill(false));
    const stats = spawns.map(() => ({ direct: 0, minBounces: Infinity, viaMirror: 0 }));
    let self = 0;
    for (let k = 0; k < ANGLE_SAMPLES; k++) {
      const aim = normalizeAim((k * 360) / ANGLE_SAMPLES);
      const path = traceRay(a, spawns[i], aim, false, { targets, shooterId: String(i) });
      if (path.end !== 'hit' || path.hitId == null) continue;
      const j = Number(path.hitId);
      if (j === i) {
        self++;
        continue;
      }
      hitsByTarget[j][k] = true;
      if (path.bounces === 0) stats[j].direct++;
      stats[j].minBounces = Math.min(stats[j].minBounces, path.bounces);
      if (mirrorsTouched(a, path.points).length) stats[j].viaMirror++;
    }
    selfHit.push(self / ANGLE_SAMPLES);
    for (let j = 0; j < spawns.length; j++) {
      if (j === i) continue;
      const h = hitsByTarget[j];
      let windows = 0;
      for (let k = 0; k < ANGLE_SAMPLES; k++) if (h[k] && !h[(k + ANGLE_SAMPLES - 1) % ANGLE_SAMPLES]) windows++;
      if (windows === 0 && h.every(Boolean)) windows = 1;
      pairs.push({
        from: i,
        to: j,
        coverage: h.filter(Boolean).length / ANGLE_SAMPLES,
        windows,
        direct: stats[j].direct,
        minBounces: stats[j].minBounces,
        viaMirror: stats[j].viaMirror,
      });
    }
  }

  // Mirror usage: shots between spawn AREAS (players move), one target at a time.
  const geom = arenaGeometry(a);
  const used = new Set<number>();
  const areas = spawns.map((s) => spawnArea(a, s));
  for (let i = 0; i < spawns.length && used.size < geom.mirrors.length; i++) {
    for (const from of areas[i]) {
      for (let j = 0; j < spawns.length; j++) {
        if (j === i) continue;
        const tg = areas[j].map((p, n) => ({ id: `t${n}`, x: p.x + 0.5, y: p.y + 0.5 }));
        for (let k = 0; k < ANGLE_SAMPLES; k += 2) {
          const path = traceRay(a, from, normalizeAim((k * 360) / ANGLE_SAMPLES), false, { targets: tg });
          if (path.end === 'hit') for (const m of mirrorsTouched(a, path.points)) used.add(m);
        }
      }
    }
  }
  const unusedMirrors = geom.mirrors.filter((m) => !used.has(idx(a, m.cx, m.cy))).map((m) => ({ x: m.cx, y: m.cy }));

  const spawnRoom = spawns.every((s) => isWalkable(a, s.x, s.y) && spawnArea(a, s).length >= 3);

  return {
    symmetric: isSymmetric(a),
    connected: isConnected(a),
    spawnRoom,
    pairs,
    selfHit,
    mirrors: geom.mirrors.length,
    pillars: geom.pillars.length,
    unusedMirrors,
  };
}

/** Thresholds a shipped map must meet. */
export const MAP_RULES = {
  maxDirect: 0,
  minWindows: 3,
  minCoverage: 0.012,
  maxCoverage: 0.09,
  maxSelfHit: 0.2,
  minViaMirror: 1,
} as const;

export function mapProblems(r: MapReport): string[] {
  const out: string[] = [];
  if (!r.symmetric) out.push('not 4-fold symmetric');
  if (!r.connected) out.push('walkable cells are not all connected');
  if (!r.spawnRoom) out.push('a spawn has fewer than two free moves');
  for (const p of r.pairs) {
    const tag = `${p.from}->${p.to}`;
    if (p.direct > MAP_RULES.maxDirect) out.push(`${tag}: ${p.direct} straight-shot angles`);
    if (p.windows < MAP_RULES.minWindows) out.push(`${tag}: only ${p.windows} shot windows`);
    if (p.coverage < MAP_RULES.minCoverage) out.push(`${tag}: coverage ${(p.coverage * 100).toFixed(1)}% too low`);
    if (p.coverage > MAP_RULES.maxCoverage) out.push(`${tag}: coverage ${(p.coverage * 100).toFixed(1)}% too high`);
    if (p.viaMirror < MAP_RULES.minViaMirror) out.push(`${tag}: no landing shot uses a mirror`);
  }
  r.selfHit.forEach((s, i) => {
    if (s > MAP_RULES.maxSelfHit) out.push(`spawn ${i}: ${(s * 100).toFixed(0)}% of angles hit yourself`);
  });
  if (r.unusedMirrors.length) out.push(`unused mirrors: ${r.unusedMirrors.map((m) => `(${m.x},${m.y})`).join(' ')}`);
  return out;
}

