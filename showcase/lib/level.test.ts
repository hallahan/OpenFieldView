import { describe, expect, it } from 'vitest';
import { isLevelRun, readLevelRun } from '../../src/level';
import { levelRun } from './level.ts';
import { Rng } from './rng.ts';

describe('a simulated level run', () => {
  const stops = [
    { name: '1', at: { n: 0, e: 0 }, z: 150.2 },
    { name: '2', at: { n: 40, e: 5 }, z: 150.61 },
    { name: '900', at: { n: 150, e: 20 }, z: 149.87 },
    { name: '3', at: { n: 60, e: -30 }, z: 151.02 },
  ];
  const run = levelRun({ name: 'TEST LEVELS', stops, given: 150.2, rng: new Rng('level test') });
  const read = readLevelRun(run.text);

  it('is read by the app as one closed line in feet', () => {
    expect(isLevelRun(run.text)).toBe(true);
    expect(read).toMatchObject({ name: 'TEST LEVELS', unit: 'ft' });
    expect(read.lines).toHaveLength(1);
    expect(read.lines[0]).toMatchObject({ method: 'BFFB', ended: true, setups: run.setups });
  });

  it('carries every mark, close to where it is', () => {
    const marks = read.lines[0].points.filter((p) => !p.name.startsWith('TP'));
    expect(marks.map((p) => p.name)).toEqual(['1', '2', '900', '3', '1']);
    for (const s of stops) expect(marks.find((p) => p.name === s.name)!.elevation).toBeCloseTo(run.leveled.get(s.name)!, 4);
    for (const s of stops) expect(Math.abs(run.leveled.get(s.name)! - s.z)).toBeLessThan(0.002);
  });

  it('closes within a millimeter or so, and says by how much', () => {
    expect(Math.abs(run.misclosure)).toBeLessThan(0.002);
    expect(read.lines[0].misclosure).toBeCloseTo(run.misclosure, 4);
    expect(read.lines[0].back + read.lines[0].fore).toBeCloseTo(run.length, 1);
  });
});
