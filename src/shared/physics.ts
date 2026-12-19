import { LASER, OVERCHARGE } from './constants';
import { cellAt, inBounds } from './arena';
import { AIM_VECS, AimDir, Arena, BeamEnd, BeamPoint, Cell, Vec } from './types';

/**
 * Grid laser model
 * ----------------
 * A beam travels one cell per tick (orthogonal or diagonal), carried between cell centres.
 *  - Arena walls reflect the beam (the bounced axis flips; the beam travels to the wall
 *    edge and back in one tick, so speed stays constant and ricochets look physical).
 *  - Mirrors ("/" and "\") sit at cell centres and reflect 90° (diagonals reflect too:
 *    perpendicular diagonals reverse, parallel diagonals pass straight through).
 *  - Pillars absorb the beam.
 *  - Length and bounce budgets end a beam ("fizzle").
 * Player hits and beam-vs-beam interactions are handled by the resolver, which advances
 * every beam in lock-step so timing (who gets where first) matters.
 */
export interface BeamCursor {
  origin: Vec;
  x: number;
  y: number;
  dx: number;
  dy: number;
  bounces: number;
  len: number;
  maxBounces: number;
  maxLength: number;
  overcharge: boolean;
  /** Has the beam been in a cell other than its origin? (self-hits only count after leaving) */
  leftOrigin: boolean;
  /** Snapshot of leftOrigin before the most recent step. */
  canHitShooter: boolean;
  points: BeamPoint[];
  done: boolean;
  end: BeamEnd | null;
  endTick: number;
}

export function createBeam(origin: Vec, aim: AimDir, overcharge: boolean): BeamCursor {
  const v = AIM_VECS[aim];
  const budget = overcharge ? OVERCHARGE : LASER;
  return {
    origin: { ...origin },
    x: origin.x,
    y: origin.y,
    dx: v.x,
    dy: v.y,
    bounces: 0,
    len: 0,
    maxBounces: budget.maxBounces,
    maxLength: budget.maxLength,
    overcharge,
    leftOrigin: false,
    canHitShooter: false,
    points: [{ x: origin.x + 0.5, y: origin.y + 0.5, t: 0 }],
    done: false,
    end: null,
    endTick: 0,
  };
}

export function reflectMirror(cell: Cell, dx: number, dy: number): { dx: number; dy: number } {
  if (cell === Cell.MirrorSlash) return { dx: -dy, dy: -dx };
  if (cell === Cell.MirrorBack) return { dx: dy, dy: dx };
  return { dx, dy };
}

function finish(b: BeamCursor, end: BeamEnd, t: number) {
  b.done = true;
  b.end = end;
  b.endTick = t;
}

/**
 * Advance a beam from tick t to t+1. Returns the cell the beam entered this tick,
 * or null if it ended before entering a new cell (absorbed / out of bounces at a wall).
 */
export function stepBeam(arena: Arena, b: BeamCursor, t: number): Vec | null {
  if (b.done) return null;
  b.canHitShooter = b.leftOrigin;

  let nx = b.x + b.dx;
  let ny = b.y + b.dy;
  const bounceX = nx < 0 || nx >= arena.w;
  const bounceY = ny < 0 || ny >= arena.h;
  let bounced = false;

  if (bounceX || bounceY) {
    const px = b.x + 0.5 + b.dx * 0.5;
    const py = b.y + 0.5 + b.dy * 0.5;
    b.bounces++;
    if (b.bounces > b.maxBounces) {
      b.points.push({ x: px, y: py, t: t + 0.5 });
      finish(b, 'fizzle', t + 0.5);
      return null;
    }
    b.points.push({ x: px, y: py, t: t + 0.5, bounce: true });
    if (bounceX) {
      nx = b.x;
      b.dx = -b.dx;
    }
    if (bounceY) {
      ny = b.y;
      b.dy = -b.dy;
    }
    bounced = true;
  }

  if (!inBounds(arena, nx, ny)) {
    // Degenerate 1-wide arena; treat as absorbed.
    finish(b, 'absorbed', t + 0.5);
    return null;
  }

  const cell = cellAt(arena, nx, ny);
  if (cell === Cell.Pillar) {
    if (!bounced) {
      b.points.push({ x: b.x + 0.5 + (nx - b.x) * 0.5, y: b.y + 0.5 + (ny - b.y) * 0.5, t: t + 0.5 });
    }
    finish(b, 'absorbed', t + 0.5);
    return null;
  }

  b.x = nx;
  b.y = ny;
  b.len++;
  if (nx !== b.origin.x || ny !== b.origin.y) b.leftOrigin = true;

  if (cell === Cell.MirrorSlash || cell === Cell.MirrorBack) {
    const r = reflectMirror(cell, b.dx, b.dy);
    const changed = r.dx !== b.dx || r.dy !== b.dy;
    b.points.push({ x: nx + 0.5, y: ny + 0.5, t: t + 1, bounce: changed || undefined });
    b.dx = r.dx;
    b.dy = r.dy;
    if (changed) {
      b.bounces++;
      if (b.bounces > b.maxBounces) {
        finish(b, 'fizzle', t + 1);
        return { x: nx, y: ny };
      }
    }
  } else {
    b.points.push({ x: nx + 0.5, y: ny + 0.5, t: t + 1 });
  }

  if (b.len >= b.maxLength) finish(b, 'fizzle', t + 1);
  return { x: nx, y: ny };
}

export interface TracedCell extends Vec {
  t: number;
  canHitShooter: boolean;
}

/**
 * Trace a single beam with no other beams present. Optionally stop when it reaches an
 * occupied cell (used for aim previews and bot evaluation).
 */
export function traceBeam(
  arena: Arena,
  origin: Vec,
  aim: AimDir,
  overcharge: boolean,
  stopAt?: (cell: TracedCell) => boolean,
): { beam: BeamCursor; cells: TracedCell[]; stoppedAt: TracedCell | null } {
  const beam = createBeam(origin, aim, overcharge);
  const cells: TracedCell[] = [];
  let t = 0;
  while (!beam.done && t < 500) {
    const c = stepBeam(arena, beam, t);
    t++;
    if (!c) break;
    const tc: TracedCell = { x: c.x, y: c.y, t, canHitShooter: beam.canHitShooter };
    cells.push(tc);
    if (stopAt && stopAt(tc)) {
      beam.done = true;
      beam.end = 'hit';
      beam.endTick = t;
      return { beam, cells, stoppedAt: tc };
    }
  }
  return { beam, cells, stoppedAt: null };
}
