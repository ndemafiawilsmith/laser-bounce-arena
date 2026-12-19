import { GRID_H, GRID_W } from './constants';
import { mulberry32 } from './rng';
import { Arena, Cell, MOVE_VECS, MoveDir, Vec } from './types';

export const idx = (a: { w: number }, x: number, y: number) => y * a.w + x;
export const inBounds = (a: { w: number; h: number }, x: number, y: number) =>
  x >= 0 && y >= 0 && x < a.w && y < a.h;
export const cellAt = (a: Arena, x: number, y: number): Cell => a.cells[idx(a, x, y)];
export const isWalkable = (a: Arena, x: number, y: number) =>
  inBounds(a, x, y) && cellAt(a, x, y) === Cell.Empty;

/** Rotate a cell 90° clockwise about the arena centre (square arenas only). */
function rot(a: { w: number }, p: Vec): Vec {
  return { x: a.w - 1 - p.y, y: p.x };
}

function rotateCell(c: Cell): Cell {
  if (c === Cell.MirrorSlash) return Cell.MirrorBack;
  if (c === Cell.MirrorBack) return Cell.MirrorSlash;
  return c;
}

/**
 * Procedurally generate a fair arena: 4-fold rotational symmetry, so every spawn
 * corner sees the same geometry. The centre is always a pillar, blocking the
 * trivial corner-to-corner diagonal shot and forcing bank shots.
 */
export function generateArena(seed: number, w = GRID_W, h = GRID_H): Arena {
  if (w !== h) throw new Error('arena must be square for rotational symmetry');
  const rand = mulberry32(seed);
  const spawns: Vec[] = [
    { x: 1, y: 1 },
    { x: w - 2, y: h - 2 },
    { x: w - 2, y: 1 },
    { x: 1, y: h - 2 },
  ];

  for (let attempt = 0; attempt < 200; attempt++) {
    const cells: Cell[] = new Array(w * h).fill(Cell.Empty);
    const arena: Arena = { w, h, cells, spawns, seed };
    const reserved = new Set<number>();
    for (const s of spawns) {
      reserved.add(idx(arena, s.x, s.y));
      for (const d of Object.values(MOVE_VECS)) {
        if (inBounds(arena, s.x + d.x, s.y + d.y)) reserved.add(idx(arena, s.x + d.x, s.y + d.y));
      }
    }
    const cx = (w - 1) / 2;
    cells[idx(arena, cx, cx)] = Cell.Pillar;
    reserved.add(idx(arena, cx, cx));

    const place = (type: Cell): boolean => {
      for (let tries = 0; tries < 50; tries++) {
        const p = { x: Math.floor(rand() * w), y: Math.floor(rand() * h) };
        const orbit: Vec[] = [p];
        for (let r = 1; r < 4; r++) orbit.push(rot(arena, orbit[r - 1]));
        const ids = orbit.map((o) => idx(arena, o.x, o.y));
        if (new Set(ids).size < 4) continue; // centre orbit
        if (ids.some((i) => reserved.has(i) || cells[i] !== Cell.Empty)) continue;
        // keep mirrors/pillars from clumping into walls: require no orthogonal neighbour object
        const crowded = orbit.some((o) =>
          Object.values(MOVE_VECS).some((d) => {
            const nx = o.x + d.x;
            const ny = o.y + d.y;
            return inBounds(arena, nx, ny) && cells[idx(arena, nx, ny)] !== Cell.Empty;
          }),
        );
        if (crowded && rand() < 0.85) continue;
        let c = type;
        for (const o of orbit) {
          cells[idx(arena, o.x, o.y)] = c;
          c = rotateCell(c);
        }
        return true;
      }
      return false;
    };

    const mirrorOrbits = 3 + Math.floor(rand() * 2); // 12–16 mirrors
    const pillarOrbits = 1 + Math.floor(rand() * 2); // 4–8 pillars (+ centre)
    let ok = true;
    for (let i = 0; i < mirrorOrbits && ok; i++) {
      ok = place(rand() < 0.5 ? Cell.MirrorSlash : Cell.MirrorBack);
    }
    for (let i = 0; i < pillarOrbits && ok; i++) ok = place(Cell.Pillar);
    if (!ok || !isConnected(arena)) continue;
    return arena;
  }
  throw new Error('failed to generate arena');
}

/** All walkable cells reachable from the first spawn. */
function isConnected(a: Arena): boolean {
  const start = a.spawns[0];
  const seen = new Set<number>([idx(a, start.x, start.y)]);
  const queue: Vec[] = [start];
  while (queue.length) {
    const p = queue.shift()!;
    for (const d of Object.values(MOVE_VECS)) {
      const nx = p.x + d.x;
      const ny = p.y + d.y;
      if (isWalkable(a, nx, ny) && !seen.has(idx(a, nx, ny))) {
        seen.add(idx(a, nx, ny));
        queue.push({ x: nx, y: ny });
      }
    }
  }
  const walkable = a.cells.filter((c) => c === Cell.Empty).length;
  return seen.size === walkable;
}

/** Spawn slots used for N players (opposite corners first). */
export function spawnOrder(count: number): number[] {
  return [0, 1, 2, 3].slice(0, count);
}

export function applyMove(pos: Vec, move: MoveDir | null): Vec {
  if (!move) return { ...pos };
  const d = MOVE_VECS[move];
  return { x: pos.x + d.x, y: pos.y + d.y };
}
