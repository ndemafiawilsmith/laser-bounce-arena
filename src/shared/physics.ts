import { LASER, OVERCHARGE } from './constants';
import { Arena, BeamEnd, BeamPoint, Cell, Vec } from './types';

/**
 * Free-aim laser model
 * --------------------
 * Aim is an angle in degrees (0 = east, 90 = south: clockwise on screen, y grows down),
 * quantised to AIM_STEP so a plan is a small, exact number on the wire.
 *
 * Beams are rays in continuous board space (one unit = one cell, origin at the board's
 * top-left corner). A beam starts at the centre of its shooter's cell and travels at
 * BEAM_SPEED units per tick:
 *  - the arena boundary reflects it (a corner flips both axes, counted as one bounce)
 *  - mirrors are double-sided segments along a cell's diagonal and reflect it about
 *    their normal, so any angle in gives a true mirror angle out
 *  - pillars are solid squares that absorb it
 *  - players are discs of PLAYER_RADIUS; the shooter is immune until the beam's first
 *    ricochet (it starts inside their disc)
 *  - length and bounce budgets end it ("fizzle")
 * Beam-versus-beam rules live in the resolver, which works on the traced paths.
 */
export const AIM_STEP = 0.5;
export const BEAM_SPEED = 1;
export const GEOM = {
  /** Gap left at each end of a mirror, along both axes (matches the drawn bar). */
  mirrorInset: 0.13,
  pillarInset: 0.1,
  playerRadius: 0.36,
} as const;

const EPS = 1e-7;

export function normalizeAim(deg: number): number {
  let d = ((deg % 360) + 360) % 360;
  d = Math.round(d / AIM_STEP) * AIM_STEP;
  return d >= 360 ? d - 360 : d;
}

export function aimVector(deg: number): Vec {
  const r = (deg * Math.PI) / 180;
  let x = Math.cos(r);
  let y = Math.sin(r);
  if (Math.abs(x) < 1e-12) x = 0;
  if (Math.abs(y) < 1e-12) y = 0;
  return { x, y };
}

/** Angle from one board point to another, normalised to the aim grid. */
export function aimBetween(from: Vec, to: Vec): number {
  return normalizeAim((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI);
}

/** Centre of a cell in board space. */
export const centre = (c: Vec): Vec => ({ x: c.x + 0.5, y: c.y + 0.5 });

// ---------- static geometry (cached per arena) ----------

export interface MirrorSeg {
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  nx: number;
  ny: number;
}

export interface PillarBox {
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ArenaGeometry {
  mirrors: MirrorSeg[];
  pillars: PillarBox[];
}

const geomCache = new WeakMap<Arena, ArenaGeometry>();

export function arenaGeometry(arena: Arena): ArenaGeometry {
  const hit = geomCache.get(arena);
  if (hit) return hit;
  const mirrors: MirrorSeg[] = [];
  const pillars: PillarBox[] = [];
  const m = GEOM.mirrorInset;
  const p = GEOM.pillarInset;
  const s = Math.SQRT1_2;
  for (let y = 0; y < arena.h; y++) {
    for (let x = 0; x < arena.w; x++) {
      const c = arena.cells[y * arena.w + x];
      if (c === Cell.Pillar) {
        pillars.push({ cx: x, cy: y, x0: x + p, y0: y + p, x1: x + 1 - p, y1: y + 1 - p });
      } else if (c === Cell.MirrorSlash) {
        // "/" runs bottom-left → top-right
        mirrors.push({ cx: x, cy: y, x0: x + m, y0: y + 1 - m, x1: x + 1 - m, y1: y + m, nx: s, ny: s });
      } else if (c === Cell.MirrorBack) {
        // "\" runs top-left → bottom-right
        mirrors.push({ cx: x, cy: y, x0: x + m, y0: y + m, x1: x + 1 - m, y1: y + 1 - m, nx: s, ny: -s });
      }
    }
  }
  const g = { mirrors, pillars };
  geomCache.set(arena, g);
  return g;
}

// ---------- ray primitives ----------

/** Distance along the ray to a segment, or Infinity. */
function raySegment(px: number, py: number, dx: number, dy: number, s: MirrorSeg): number {
  const ex = s.x1 - s.x0;
  const ey = s.y1 - s.y0;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-12) return Infinity;
  const qx = s.x0 - px;
  const qy = s.y0 - py;
  const t = (qx * ey - qy * ex) / den;
  const u = (qx * dy - qy * dx) / den;
  if (t <= EPS || u < -1e-9 || u > 1 + 1e-9) return Infinity;
  return t;
}

function rayBox(px: number, py: number, dx: number, dy: number, b: PillarBox): number {
  let tmin = -Infinity;
  let tmax = Infinity;
  if (dx === 0) {
    if (px < b.x0 || px > b.x1) return Infinity;
  } else {
    let t1 = (b.x0 - px) / dx;
    let t2 = (b.x1 - px) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
  }
  if (dy === 0) {
    if (py < b.y0 || py > b.y1) return Infinity;
  } else {
    let t1 = (b.y0 - py) / dy;
    let t2 = (b.y1 - py) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
  }
  if (tmax < tmin || tmin <= EPS) return Infinity;
  return tmin;
}

/** Entry distance into a disc, or Infinity (rays starting inside are ignored). */
export function rayCircle(px: number, py: number, dx: number, dy: number, cx: number, cy: number, r: number): number {
  const fx = px - cx;
  const fy = py - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return Infinity;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t > EPS ? t : Infinity;
}

// ---------- tracing ----------

export interface RayTarget {
  id: string;
  /** Board-space centre. */
  x: number;
  y: number;
}

export interface BeamPath {
  points: BeamPoint[];
  end: BeamEnd;
  endT: number;
  bounces: number;
  hitId?: string;
  overcharge: boolean;
}

export interface TraceOptions {
  targets?: RayTarget[];
  /** Id of the shooter among targets: immune until the first ricochet. */
  shooterId?: string;
  /** Override the budget (bot threat maps use shorter traces). */
  maxBounces?: number;
  maxLength?: number;
}

/**
 * Trace one beam with no other beams present. Stops at the first target it enters
 * (aim previews, bots, and the resolver's free paths all use this).
 */
export function traceRay(arena: Arena, origin: Vec, aimDeg: number, overcharge: boolean, opts: TraceOptions = {}): BeamPath {
  const geom = arenaGeometry(arena);
  const budget = overcharge ? OVERCHARGE : LASER;
  const maxBounces = opts.maxBounces ?? budget.maxBounces;
  const maxLength = opts.maxLength ?? budget.maxLength;
  const targets = opts.targets ?? [];
  const R = GEOM.playerRadius;
  const W = arena.w;
  const H = arena.h;

  let px = origin.x + 0.5;
  let py = origin.y + 0.5;
  let { x: dx, y: dy } = aimVector(aimDeg);
  let len = 0;
  let bounces = 0;
  let segment = 0;
  let lastMirror = -1;
  const points: BeamPoint[] = [{ x: px, y: py, t: 0 }];

  const done = (end: BeamEnd, hitId?: string): BeamPath => ({
    points,
    end,
    endT: len / BEAM_SPEED,
    bounces,
    hitId,
    overcharge,
  });

  for (let guard = 0; guard < 64; guard++) {
    let best = maxLength - len;
    let kind: 'length' | 'wall' | 'mirror' | 'pillar' | 'target' = 'length';
    let which = -1;

    // walls
    let tx = Infinity;
    let ty = Infinity;
    if (dx > 0) tx = (W - px) / dx;
    else if (dx < 0) tx = -px / dx;
    if (dy > 0) ty = (H - py) / dy;
    else if (dy < 0) ty = -py / dy;
    const tw = Math.min(tx, ty);
    if (tw < best) {
      best = tw;
      kind = 'wall';
    }

    for (let i = 0; i < geom.mirrors.length; i++) {
      if (i === lastMirror) continue;
      const t = raySegment(px, py, dx, dy, geom.mirrors[i]);
      if (t < best) {
        best = t;
        kind = 'mirror';
        which = i;
      }
    }
    for (let i = 0; i < geom.pillars.length; i++) {
      const t = rayBox(px, py, dx, dy, geom.pillars[i]);
      if (t < best) {
        best = t;
        kind = 'pillar';
        which = i;
      }
    }
    for (let i = 0; i < targets.length; i++) {
      const tg = targets[i];
      if (segment === 0 && tg.id === opts.shooterId) continue;
      const t = rayCircle(px, py, dx, dy, tg.x, tg.y, R);
      if (t < best) {
        best = t;
        kind = 'target';
        which = i;
      }
    }

    px += dx * best;
    py += dy * best;
    len += best;
    const t = len / BEAM_SPEED;

    if (kind === 'length') {
      points.push({ x: px, y: py, t });
      return done('fizzle');
    }
    if (kind === 'pillar') {
      points.push({ x: px, y: py, t });
      return done('absorbed');
    }
    if (kind === 'target') {
      points.push({ x: px, y: py, t });
      return done('hit', targets[which].id);
    }

    bounces++;
    if (bounces > maxBounces) {
      points.push({ x: px, y: py, t });
      bounces--;
      return done('fizzle');
    }
    points.push({ x: px, y: py, t, bounce: true });
    segment++;
    if (kind === 'wall') {
      lastMirror = -1;
      if (Math.abs(tx - tw) < 1e-6) dx = -dx;
      if (Math.abs(ty - tw) < 1e-6) dy = -dy;
      // keep exactly on the boundary to avoid drift
      px = Math.min(W, Math.max(0, px));
      py = Math.min(H, Math.max(0, py));
    } else {
      const m = geom.mirrors[which];
      const dot = dx * m.nx + dy * m.ny;
      dx -= 2 * dot * m.nx;
      dy -= 2 * dot * m.ny;
      lastMirror = which;
    }
  }
  return done('fizzle');
}

/** Cut a path at time tau (used when another beam stops it). */
export function truncatePath(path: BeamPath, tau: number, end: BeamEnd) {
  const pts: BeamPoint[] = [];
  for (let i = 0; i < path.points.length; i++) {
    const p = path.points[i];
    if (p.t <= tau + 1e-9) {
      pts.push(p);
      continue;
    }
    const prev = path.points[i - 1];
    const k = (tau - prev.t) / (p.t - prev.t || 1);
    pts.push({ x: prev.x + (p.x - prev.x) * k, y: prev.y + (p.y - prev.y) * k, t: tau });
    break;
  }
  // a cut exactly on a bounce point keeps the bounce flag off: the beam died there
  const last = pts[pts.length - 1];
  if (last.bounce) pts[pts.length - 1] = { x: last.x, y: last.y, t: last.t };
  path.points = pts;
  path.end = end;
  path.endT = tau;
  path.hitId = undefined;
  path.bounces = pts.filter((p) => p.bounce).length;
}

/**
 * First time a path enters a disc (board-space centre), or Infinity. The first segment is
 * skipped when `skipFirst` (the shooter's own disc).
 */
export function pathEntersCircle(points: BeamPoint[], cx: number, cy: number, r: number, skipFirst = false): number {
  for (let i = skipFirst ? 1 : 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const sx = b.x - a.x;
    const sy = b.y - a.y;
    const l = Math.hypot(sx, sy);
    if (l < 1e-9) continue;
    const t = rayCircle(a.x, a.y, sx / l, sy / l, cx, cy, r);
    if (t <= l) return a.t + ((b.t - a.t) * t) / l;
  }
  return Infinity;
}
