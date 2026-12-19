import { GRID_H, GRID_W } from './constants';
import { Arena, Cell, Vec } from './types';

/**
 * Hand-built maps
 * ---------------
 * Every arena is one of these. Each is laid out on purpose and checked by the map
 * analyser (shared/mapCheck.ts, enforced in tests/maps.test.ts): 4-fold rotational
 * symmetry, no straight shot between spawns, several narrow bank-shot windows between
 * every pair of spawns, and every mirror part of at least one shot that can land.
 *
 * Grid legend (cells separated by spaces):
 *   .  empty floor      #  pillar (blocks moves, absorbs lasers)
 *   /  mirror  ↗        \  mirror  ↘
 *   1-4  spawn (players 1–4; 1 and 2 face each other across the board)
 */
export interface MapDef {
  id: string;
  name: string;
  /** One line on how the map plays. */
  blurb: string;
  grid: string;
}

const CELL_CHARS: Record<string, Cell> = {
  '.': Cell.Empty,
  '1': Cell.Empty,
  '2': Cell.Empty,
  '3': Cell.Empty,
  '4': Cell.Empty,
  '#': Cell.Pillar,
  '/': Cell.MirrorSlash,
  '\\': Cell.MirrorBack,
};

export function parseMap(def: MapDef): Arena {
  const rows = def.grid
    .split('\n')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => r.split(/\s+/));
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  if (w !== GRID_W || h !== GRID_H) throw new Error(`map ${def.id}: expected ${GRID_W}x${GRID_H}, got ${w}x${h}`);
  const cells: Cell[] = [];
  const spawns: (Vec | undefined)[] = [];
  rows.forEach((row, y) => {
    if (row.length !== w) throw new Error(`map ${def.id}: row ${y} has ${row.length} cells`);
    row.forEach((ch, x) => {
      const c = CELL_CHARS[ch];
      if (c === undefined) throw new Error(`map ${def.id}: unknown cell "${ch}" at ${x},${y}`);
      cells.push(c);
      if (/[1-4]/.test(ch)) spawns[Number(ch) - 1] = { x, y };
    });
  });
  if (spawns.length !== 4 || spawns.some((s) => !s)) throw new Error(`map ${def.id}: needs spawns 1-4`);
  return { w, h, cells, spawns: spawns as Vec[], seed: 0, mapId: def.id, mapName: def.name };
}

export const MAPS: MapDef[] = [
  {
    id: 'crossroads',
    name: 'Crossroads',
    blurb: 'Pillars cut the side lanes, four mirrors guard the middle. Learn the bank shot here.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . . . # . . . 3 .
    . . . . . \ . . . . .
    . . . \ . . . / . . .
    . . . . . . . . . . .
    . # / . . # . . / # .
    . . . . . . . . . . .
    . . . / . . . \ . . .
    . . . . . \ . . . . .
    . 4 . . . # . . . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'diamond',
    name: 'Diamond',
    blurb: 'A ring of mirrors turns the core into a reflector. Shots through the middle come back changed.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . . . # . . . 3 .
    . . \ . . . . . / . .
    . . . . \ . / . . . .
    . . . \ . . . / . . .
    . # . . . # . . . # .
    . . . / . . . \ . . .
    . . . . / . \ . . . .
    . . / . . . . . \ . .
    . 4 . . . # . . . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'prism',
    name: 'Prism',
    blurb: 'Eight mirror facets circle the core. Pick a facet, pick a target.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . # . . . . . 3 .
    . . . . \ . / . . . .
    . . . . . . . . . # .
    . . \ . . . . . / . .
    . . . . . # . . . . .
    . . / . . . . . \ . .
    . # . . . . . . . . .
    . . . . / . \ . . . .
    . 4 . . . . . # . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'rim',
    name: 'Rim',
    blurb: 'An open floor with every mirror set into the wall. Long, clean rebounds.',
    grid: String.raw`
    . . . / . \ . / . . .
    . 1 . . . # . . . 3 .
    . . . . . . . . . . .
    \ . . . . \ . . . . \
    . . . . . . . . . . .
    / # . / . # . / . # /
    . . . . . . . . . . .
    \ . . . . \ . . . . \
    . . . . . . . . . . .
    . 4 . . . # . . . 2 .
    . . . / . \ . / . . .
`,
  },
  {
    id: 'hall',
    name: 'Hall of Mirrors',
    blurb: 'A mirror grid around every corner. Each move opens a new set of angles.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . . . # . . . 3 .
    . . \ . \ . / . / . .
    . . . . . . . . . . .
    . . \ . \ . / . / . .
    . # . . . # . . . # .
    . . / . / . \ . \ . .
    . . . . . . . . . . .
    . . / . / . \ . \ . .
    . 4 . . . # . . . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'fortress',
    name: 'Fortress',
    blurb: 'Every corner sits behind a wall with one mirror window. Find the way in.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . # . . . # . 3 .
    . . . \ . . . . . . .
    . # . / . . . \ / # .
    . . . . / . \ . . . .
    . . . . . # . . . . .
    . . . . \ . / . . . .
    . # / \ . . . / . # .
    . . . . . . . \ . . .
    . 4 . # . . . # . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'bastion',
    name: 'Bastion',
    blurb: 'A keep in the centre with mirrored corners. Bank off the keep or go around it.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . # . / . . . 3 .
    . . \ . . . . . / . .
    . . . . . . . . . # .
    . . . . / # \ . . . .
    . \ . . # # # . . \ .
    . . . . \ # / . . . .
    . # . . . . . . . . .
    . . / . . . . . \ . .
    . 4 . . . / . # . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'pinwheel',
    name: 'Pinwheel',
    blurb: 'Mirror blades spin off the core. Every blade turns a shot a quarter turn.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . # . . . . . 3 .
    . . . . . . . \ . . .
    . . / / . . \ \ . # .
    . . . / . # . . . . .
    . . . . # # # . . . .
    . . . . . # . / . . .
    . # . \ \ . . / / . .
    . . . \ . . . . . . .
    . 4 . . . . . # . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'gauntlet',
    name: 'Gauntlet',
    blurb: 'A wall in front of every side and lanes along the rim. Mirrors hold the gaps.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . . . / . . . 3 .
    . . . . # # # . . . .
    . . . . . . . . . . .
    . . # . / . \ . # . .
    . \ # . . # . . # \ .
    . . # . \ . / . # . .
    . . . . . . . . . . .
    . . . . # # # . . . .
    . 4 . . . / . . . 2 .
    . . . . . . . . . . .
`,
  },
  {
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    blurb: 'Sixteen mirrors and nowhere to hide. For players who can see three bounces ahead.',
    grid: String.raw`
    . . . . . . . . . . .
    . 1 . . # . . . . 3 .
    . . . \ . / . \ . . .
    . . / . . . . . / . .
    . . . . / . \ . . # .
    . . \ . . # . . \ . .
    . # . . \ . / . . . .
    . . / . . . . . / . .
    . . . \ . / . \ . . .
    . 4 . . . . # . . 2 .
    . . . . . . . . . . .
`,
  },
];

/** Shuffled rotation so consecutive matches on one server rarely repeat a map. */
let deck: number[] = [];
export function drawMap(rand: () => number = Math.random): Arena {
  if (!deck.length) {
    deck = MAPS.map((_, i) => i);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
  }
  return parseMap(MAPS[deck.pop()!]);
}

export function mapById(id: string): Arena | null {
  const def = MAPS.find((m) => m.id === id);
  return def ? parseMap(def) : null;
}
