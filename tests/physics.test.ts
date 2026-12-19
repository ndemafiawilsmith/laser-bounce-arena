import { describe, expect, it } from 'vitest';
import { idx } from '../src/shared/arena';
import { aimVector, normalizeAim, traceRay } from '../src/shared/physics';
import { decideOutcome, resolveMoves, resolveTurn, ResolverPlayer } from '../src/shared/resolve';
import { Arena, Cell, Plan } from '../src/shared/types';
import { LASER, MAX_HP, SUDDEN_DEATH_TURN } from '../src/shared/constants';

function emptyArena(w = 11, h = 11): Arena {
  return { w, h, cells: new Array(w * h).fill(Cell.Empty), spawns: [], seed: 0 };
}

function player(id: string, x: number, y: number, hp = MAX_HP): ResolverPlayer {
  return { id, pos: { x, y }, hp, alive: true, overchargeUsed: false };
}

const plan = (p: Partial<Plan>): Plan => ({ move: null, aim: null, overcharge: false, ...p });

describe('laser physics (free aim)', () => {
  it('normalises aims to 0.5° steps in [0, 360)', () => {
    expect(normalizeAim(-90)).toBe(270);
    expect(normalizeAim(359.9)).toBe(0);
    expect(normalizeAim(12.26)).toBe(12.5);
    expect(normalizeAim(720 + 45)).toBe(45);
  });

  it('ricochets straight back off a wall at constant speed', () => {
    const a = emptyArena();
    const me = { id: 'me', x: 1.5, y: 5.5 };
    const path = traceRay(a, { x: 1, y: 5 }, 0, false, { targets: [me], shooterId: 'me' });
    expect(path.points[1]).toMatchObject({ x: 11, y: 5.5, t: 9.5, bounce: true });
    // comes all the way back and hits the shooter (immune only before the first ricochet)
    expect(path.end).toBe('hit');
    expect(path.hitId).toBe('me');
    expect(path.endT).toBeCloseTo(9.5 + 9.5 - 0.36, 6);
  });

  it('reflects any angle off a wall: angle in equals angle out', () => {
    const a = emptyArena();
    const path = traceRay(a, { x: 5, y: 5 }, 30, false);
    const [p0, p1, p2] = path.points;
    expect(p1.bounce).toBe(true);
    expect(p1.x).toBeCloseTo(11, 9); // east wall
    const inSlope = (p1.y - p0.y) / (p1.x - p0.x);
    const outSlope = (p2.y - p1.y) / (p2.x - p1.x);
    expect(outSlope).toBeCloseTo(-inSlope, 9);
    expect(Math.sign(p2.y - p1.y)).toBe(Math.sign(p1.y - p0.y));
    expect(Math.sign(p2.x - p1.x)).toBe(-Math.sign(p1.x - p0.x));
  });

  it('reflects off "/" and "\\" mirrors', () => {
    const a = emptyArena();
    a.cells[idx(a, 5, 5)] = Cell.MirrorSlash;
    a.cells[idx(a, 5, 2)] = Cell.MirrorBack;
    const path = traceRay(a, { x: 1, y: 5 }, 0, false);
    // hits "/" at (5,5) → turns north → hits "\" at (5,2) → turns west
    expect(path.points[1]).toMatchObject({ x: 5.5, y: 5.5, bounce: true });
    expect(path.points[2].x).toBeCloseTo(5.5, 9);
    expect(path.points[2].y).toBeCloseTo(2.5, 9);
    expect(path.points[3].x).toBe(0);
  });

  it('mirrors reflect off-axis shots by the true mirror angle', () => {
    const a = emptyArena();
    a.cells[idx(a, 5, 5)] = Cell.MirrorSlash;
    const path = traceRay(a, { x: 1, y: 5 }, 3, false);
    const [, p1, p2] = path.points;
    const d = aimVector(3);
    // "/" maps (dx, dy) → (-dy, -dx)
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    expect((p2.x - p1.x) / len).toBeCloseTo(-d.y, 9);
    expect((p2.y - p1.y) / len).toBeCloseTo(-d.x, 9);
  });

  it('can slip past a mirror end it only grazes', () => {
    const a = emptyArena();
    a.cells[idx(a, 5, 5)] = Cell.MirrorBack;
    // crosses the mirror's line at x≈5.06, just short of where the bar starts (5.13)
    const path = traceRay(a, { x: 1, y: 5 }, 353, false);
    expect(path.points[1].x).toBeCloseTo(11, 9);
    // two degrees flatter and it catches the end of the bar
    const caught = traceRay(a, { x: 1, y: 5 }, 355, false);
    expect(caught.points[1].x).toBeLessThan(6);
  });

  it('is absorbed by pillars', () => {
    const a = emptyArena();
    a.cells[idx(a, 4, 5)] = Cell.Pillar;
    const path = traceRay(a, { x: 1, y: 5 }, 0, false);
    expect(path.end).toBe('absorbed');
    expect(path.points[1].x).toBeCloseTo(4.1, 9);
  });

  it('fizzles after its bounce budget', () => {
    const a = emptyArena();
    const path = traceRay(a, { x: 5, y: 5 }, 17.5, false);
    expect(path.end).toBe('fizzle');
    expect(path.bounces).toBeLessThanOrEqual(LASER.maxBounces);
  });
});

describe('simultaneous movement', () => {
  it('bumps both players contesting a tile', () => {
    const a = emptyArena();
    const moves = resolveMoves(a, [player('a', 2, 2), player('b', 4, 2)], {
      a: plan({ move: 'E' }),
      b: plan({ move: 'W' }),
    });
    expect(moves.every((m) => m.bumped)).toBe(true);
  });

  it('bumps players who try to swap', () => {
    const a = emptyArena();
    const moves = resolveMoves(a, [player('a', 2, 2), player('b', 3, 2)], {
      a: plan({ move: 'E' }),
      b: plan({ move: 'W' }),
    });
    expect(moves.map((m) => m.to)).toEqual([{ x: 2, y: 2 }, { x: 3, y: 2 }]);
  });

  it('allows following into a vacated tile', () => {
    const a = emptyArena();
    const moves = resolveMoves(a, [player('a', 2, 2), player('b', 3, 2)], {
      a: plan({ move: 'E' }),
      b: plan({ move: 'E' }),
    });
    expect(moves.map((m) => m.to)).toEqual([{ x: 3, y: 2 }, { x: 4, y: 2 }]);
  });
});

describe('turn resolution', () => {
  it('lands a direct hit for 1 damage', () => {
    const a = emptyArena();
    const res = resolveTurn({
      arena: a,
      turn: 1,
      players: [player('a', 1, 5), player('b', 8, 5)],
      plans: { a: plan({ aim: 0 }) },
    });
    expect(res.hits).toHaveLength(1);
    expect(res.hp.b).toBe(MAX_HP - 1);
    expect(res.beams[0].end).toBe('hit');
  });

  it('opponent laser trails block normal beams', () => {
    const a = emptyArena();
    // b fires north along column 5 first; a's eastward beam reaches column 5 later and is blocked
    const res = resolveTurn({
      arena: a,
      turn: 1,
      players: [player('a', 0, 3), player('b', 5, 6), player('c', 9, 3)],
      plans: { a: plan({ aim: 0 }), b: plan({ aim: 270 }) },
    });
    expect(res.beams[0].end).toBe('blocked');
    expect(res.hits.filter((h) => h.targetId === 'c')).toHaveLength(0);
  });

  it('overcharge slices through laser trails for an instant KO', () => {
    const a = emptyArena();
    const res = resolveTurn({
      arena: a,
      turn: 1,
      players: [player('a', 0, 3), player('b', 5, 6), player('c', 9, 3)],
      plans: { a: plan({ aim: 0, overcharge: true }), b: plan({ aim: 270 }) },
    });
    const hit = res.hits.find((h) => h.targetId === 'c')!;
    expect(hit.overcharge).toBe(true);
    expect(hit.ko).toBe(true);
    expect(res.hp.c).toBe(0);
  });

  it('head-on beams clash', () => {
    const a = emptyArena();
    const res = resolveTurn({
      arena: a,
      turn: 1,
      players: [player('a', 1, 5), player('b', 9, 5)],
      plans: { a: plan({ aim: 0 }), b: plan({ aim: 180 }) },
    });
    expect(res.hits).toHaveLength(0);
    expect(res.beams.map((b) => b.end).sort()).toEqual(['clash', 'clash']);
  });

  it('sudden death makes every hit a knockout', () => {
    const a = emptyArena();
    const res = resolveTurn({
      arena: a,
      turn: SUDDEN_DEATH_TURN,
      players: [player('a', 1, 5), player('b', 8, 5)],
      plans: { a: plan({ aim: 0 }) },
    });
    expect(res.hp.b).toBe(0);
    expect(decideOutcome(res, ['a', 'b'], {})).toEqual({ over: true, winnerId: 'a', reason: 'knockout' });
  });

  it('photo finish: last player standing longest wins a mutual KO', () => {
    const a = emptyArena();
    // a shoots straight at b (lands t≈7.6). b banks a 2-mirror shot around the arena (lands t≈15.6).
    a.cells[idx(a, 9, 1)] = Cell.MirrorBack;
    a.cells[idx(a, 1, 1)] = Cell.MirrorSlash;
    const res = resolveTurn({
      arena: a,
      turn: SUDDEN_DEATH_TURN,
      players: [player('a', 1, 5), player('b', 9, 5)],
      plans: { a: plan({ aim: 0 }), b: plan({ aim: 270 }) },
    });
    expect(res.hits.map((h) => h.targetId)).toEqual(['b', 'a']);
    expect(res.hits[0].tick).toBeCloseTo(7.64, 6);
    expect(res.hits[1].tick).toBeCloseTo(15.64, 6);
    expect(res.beams[1].bounces).toBe(2);
    expect(decideOutcome(res, ['a', 'b'], {})).toEqual({ over: true, winnerId: 'a', reason: 'photo-finish' });
  });
});

describe('beam meeting rules', () => {
  it('beams crossing at the same moment clash', () => {
    const a = emptyArena();
    // a reaches (5.5, 3.5) at t=5, b reaches it at t=4.5: close enough to meet
    const res = resolveTurn({
      arena: a,
      turn: 1,
      players: [player('a', 0, 3), player('b', 5, 8), player('c', 9, 3), player('d', 5, 0)],
      plans: { a: plan({ aim: 0 }), b: plan({ aim: 270 }) },
    });
    expect(res.beams.map((b) => b.end)).toEqual(['clash', 'clash']);
    expect(res.hits).toHaveLength(0);
  });

  it('a stopped beam never reaches its target', () => {
    const a = emptyArena();
    const res = resolveTurn({
      arena: a,
      turn: 1,
      players: [player('a', 0, 3), player('b', 5, 6), player('c', 9, 3)],
      plans: { a: plan({ aim: 0 }), b: plan({ aim: 270 }) },
    });
    const beam = res.beams[0];
    expect(beam.end).toBe('blocked');
    expect(beam.points[beam.points.length - 1].x).toBeCloseTo(5.5, 6);
  });
});
