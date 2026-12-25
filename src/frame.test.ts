import { describe, expect, it } from 'vitest';
import { pointsToFrame } from './frame';
import type { JxlPoint, ObservationType } from './jxl';

const at = (name: string, mapLat: number, mapLon: number, type: ObservationType = 'GNSS') => ({ name, type, coords: { mapLat, mapLon } }) as unknown as JxlPoint;
const names = (points: JxlPoint[]) => points.map((p) => p.name);
/** A site a hundred meters across. */
const site = (n: number, mapLat = 37, mapLon = -121) => Array.from({ length: n }, (_, i) => at(`${mapLat}:${i}`, mapLat + (i % 10) * 0.0001, mapLon + Math.floor(i / 10) * 0.0001));

describe('what the map shows when a job opens', () => {
  it('is what was measured, not the control', () => {
    const job = [...site(20), at('BASE', 37.4, -121.5, 'Keyed in')];
    expect(names(pointsToFrame([job]))).toEqual(names(site(20)));
  });

  it('leaves out a few test shots far from the site', () => {
    const test = at('TEST', 37.2, -121.2);
    expect(names(pointsToFrame([[test, ...site(60)]]))).not.toContain('TEST');
    // With only a handful of points, none of them is a stray.
    expect(names(pointsToFrame([[test, ...site(5)]]))).toContain('TEST');
    // Two sites are both the work.
    expect(pointsToFrame([[...site(50), ...site(20, 37.3)]])).toHaveLength(70);
  });

  it('shows a points file beside a job only when it is near the work', () => {
    const near = [at('A', 37.0015, -121, 'Keyed in')];
    const county = [at('X', 37, -121, 'Keyed in'), at('Y', 38, -122, 'Keyed in')];
    expect(names(pointsToFrame([site(20), near, county]))).toEqual([...names(site(20)), 'A']);
    // On its own, all of it.
    expect(names(pointsToFrame([county]))).toEqual(['X', 'Y']);
  });

  it('has nothing to show for points without a place', () => {
    expect(pointsToFrame([[{ name: '1', type: 'GNSS', coords: {} } as unknown as JxlPoint]])).toEqual([]);
  });
});
