import { describe, expect, it } from 'vitest';
import { analyzeMap, mapProblems } from '../src/shared/mapCheck';
import { drawMap, MAPS, parseMap } from '../src/shared/maps';
import { planBot } from '../src/server/bot';
import { PlayerPublic } from '../src/shared/types';

describe('hand-built maps', () => {
  it('ships ten maps with unique ids and names', () => {
    expect(MAPS).toHaveLength(10);
    expect(new Set(MAPS.map((m) => m.id)).size).toBe(10);
    expect(new Set(MAPS.map((m) => m.name)).size).toBe(10);
  });

  for (const def of MAPS) {
    it(`${def.name} passes every fairness and design check`, () => {
      const a = parseMap(def);
      expect(a.spawns).toEqual([
        { x: 1, y: 1 },
        { x: 9, y: 9 },
        { x: 9, y: 1 },
        { x: 1, y: 9 },
      ]);
      const report = analyzeMap(a);
      expect(mapProblems(report)).toEqual([]);
    });
  }

  it('deals every map before repeating one', () => {
    const seen = new Set<string>();
    for (let i = 0; i < MAPS.length; i++) seen.add(drawMap().mapId!);
    expect(seen.size).toBe(MAPS.length);
  });
});

describe('bot with free aim', () => {
  const mk = (id: string, x: number, y: number, slot: number): PlayerPublic => ({
    id,
    name: id,
    country: 'NG',
    color: '#fff',
    slot,
    isBot: true,
    pos: { x, y },
    hp: 2,
    alive: true,
    overchargeUsed: false,
    connected: true,
  });

  it('returns a valid plan quickly on every map', () => {
    for (const def of MAPS) {
      const a = parseMap(def);
      const players = a.spawns.slice(0, 2).map((s, i) => mk(`p${i}`, s.x, s.y, i));
      const t = performance.now();
      const plan = planBot(a, players[0], players, 1, 'hard', () => 0.5);
      expect(performance.now() - t).toBeLessThan(1500);
      expect(typeof plan.aim).toBe('number');
      expect(plan.aim!).toBeGreaterThanOrEqual(0);
      expect(plan.aim!).toBeLessThan(360);
    }
  });
});
