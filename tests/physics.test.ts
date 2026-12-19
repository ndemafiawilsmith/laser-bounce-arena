import { describe, expect, it } from 'vitest';
import { generateArena, idx } from '../src/shared/arena';
import { traceBeam } from '../src/shared/physics';
import { decideOutcome, resolveMoves, resolveTurn, ResolverPlayer } from '../src/shared/resolve';
import { Arena, Cell, Plan } from '../src/shared/types';
import { MAX_HP, SUDDEN_DEATH_TURN } from '../src/shared/constants';

function emptyArena(w = 11, h = 11): Arena {
  return { w, h, cells: new Array(w * h).fill(Cell.Empty), spawns: [], seed: 0 };
}

function player(id: string, x: number, y: number, hp = MAX_HP): ResolverPlayer {
  return { id, pos: { x, y }, hp, alive: true, overchargeUsed: false };
}

const plan = (p: Partial<Plan>): Plan => ({ move: null, aim: null, overcharge: false, ...p });

describe('laser physics', () => {
  it('ricochets off walls at constant speed', () => {
    const a = emptyArena();
    const { beam, cells } = traceBeam(a, { x: 1, y: 5 }, 'E', false);
    // reaches the east wall column at tick 9, bounces, comes back into the same cell at tick 10
    expect(cells[8]).toMatchObject({ x: 10, y: 5, t: 9 });
    expect(cells[9]).toMatchObject({ x: 10, y: 5, t: 10 });
    expect(cells[10]).toMatchObject({ x: 9, y: 5, t: 11 });
    const bouncePt = beam.points.find((p) => p.bounce)!;
    expect(bouncePt).toMatchObject({ x: 11, y: 5.5, t: 9.5 });
  });

  it('reflects diagonals off walls on one axis only', () => {
    const a = emptyArena();
    const { cells } = traceBeam(a, { x: 9, y: 5 }, 'NE', false);
    expect(cells[0]).toMatchObject({ x: 10, y: 4 });
    expect(cells[1]).toMatchObject({ x: 10, y: 3 }); // dx flipped at wall, dy continues
    expect(cells[2]).toMatchObject({ x: 9, y: 2 });
  });

  it('reflects off "/" and "\\" mirrors', () => {
    const a = emptyArena();
    a.cells[idx(a, 5, 5)] = Cell.MirrorSlash;
    a.cells[idx(a, 5, 2)] = Cell.MirrorBack;
    const { cells } = traceBeam(a, { x: 1, y: 5 }, 'E', false);
    // hits "/" at (5,5) → turns north → hits "\" at (5,2) → turns west
    expect(cells[3]).toMatchObject({ x: 5, y: 5 });
    expect(cells[4]).toMatchObject({ x: 5, y: 4 });
    expect(cells[6]).toMatchObject({ x: 5, y: 2 });
    expect(cells[7]).toMatchObject({ x: 4, y: 2 });
  });

  it('is absorbed by pillars', () => {
    const a = emptyArena();
    a.cells[idx(a, 4, 5)] = Cell.Pillar;
    const { beam, cells } = traceBeam(a, { x: 1, y: 5 }, 'E', false);
    expect(cells.length).toBe(2);
    expect(beam.end).toBe('absorbed');
  });

  it('does not self-hit on an immediate wall bounce, but can after leaving', () => {
    const a = emptyArena();
    const r1 = traceBeam(a, { x: 10, y: 5 }, 'E', false, (c) => c.x === 10 && c.y === 5 && c.canHitShooter);
    // no self-hit on the tick-1 wall bounce; only after a full lap of the arena
    expect(r1.stoppedAt?.t).toBe(22);
    const r2 = traceBeam(a, { x: 9, y: 5 }, 'E', false, (c) => c.x === 9 && c.y === 5 && c.canHitShooter);
    expect(r2.stoppedAt).toMatchObject({ t: 3 });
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
      plans: { a: plan({ aim: 'E' }) },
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
      plans: { a: plan({ aim: 'E' }), b: plan({ aim: 'N' }) },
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
      plans: { a: plan({ aim: 'E', overcharge: true }), b: plan({ aim: 'N' }) },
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
      plans: { a: plan({ aim: 'E' }), b: plan({ aim: 'W' }) },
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
      plans: { a: plan({ aim: 'E' }) },
    });
    expect(res.hp.b).toBe(0);
    expect(decideOutcome(res, ['a', 'b'], {})).toEqual({ over: true, winnerId: 'a', reason: 'knockout' });
  });

  it('photo finish: last player standing longest wins a mutual KO', () => {
    const a = emptyArena();
    // a shoots straight at b (lands tick 8). b banks a 2-mirror shot around the arena (lands tick 16).
    a.cells[idx(a, 9, 1)] = Cell.MirrorBack;
    a.cells[idx(a, 1, 1)] = Cell.MirrorSlash;
    const res = resolveTurn({
      arena: a,
      turn: SUDDEN_DEATH_TURN,
      players: [player('a', 1, 5), player('b', 9, 5)],
      plans: { a: plan({ aim: 'E' }), b: plan({ aim: 'N' }) },
    });
    expect(res.hits.map((h) => [h.targetId, h.tick])).toEqual([
      ['b', 8],
      ['a', 16],
    ]);
    expect(res.beams[1].bounces).toBe(2);
    expect(decideOutcome(res, ['a', 'b'], {})).toEqual({ over: true, winnerId: 'a', reason: 'photo-finish' });
  });
});

describe('arena generation', () => {
  it('is deterministic, symmetric and keeps spawns open', () => {
    for (let seed = 1; seed < 60; seed++) {
      const a = generateArena(seed);
      const b = generateArena(seed);
      expect(a.cells).toEqual(b.cells);
      for (const s of a.spawns) expect(a.cells[idx(a, s.x, s.y)]).toBe(Cell.Empty);
      const mirrors = a.cells.filter((c) => c === Cell.MirrorSlash || c === Cell.MirrorBack).length;
      expect(mirrors % 4).toBe(0);
      expect(a.cells[idx(a, 5, 5)]).toBe(Cell.Pillar);
    }
  });
});
