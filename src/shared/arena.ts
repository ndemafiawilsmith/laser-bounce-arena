import { Arena, Cell, MOVE_VECS, MoveDir, Vec } from './types';

export const idx = (a: { w: number }, x: number, y: number) => y * a.w + x;
export const inBounds = (a: { w: number; h: number }, x: number, y: number) =>
  x >= 0 && y >= 0 && x < a.w && y < a.h;
export const cellAt = (a: Arena, x: number, y: number): Cell => a.cells[idx(a, x, y)];
export const isWalkable = (a: Arena, x: number, y: number) =>
  inBounds(a, x, y) && cellAt(a, x, y) === Cell.Empty;

/** All walkable cells reachable from the first spawn. */
export function isConnected(a: Arena): boolean {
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
