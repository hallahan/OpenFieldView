// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { parseJxl } from '../../src/jxl.ts';
import { ZONES, dist, type Grid3 } from './geo.ts';
import { INSTRUMENTS, Job, type Target } from './job.ts';
import { Rng } from './rng.ts';

test('rounds on both faces are written as shots and a mean turned angle for each point', () => {
  const zone = ZONES.meEast;
  const at = (n: number, e: number, z: number): Grid3 => ({ n: 95900 + n, e: 321250 + e, z: 3 + z });
  const [p1, p2] = [at(0, 0, 0), at(80, 20, 4)];
  const job = new Job({ name: 'TEST', zone, project: 'x', created: '2026-06-18T08:00:00', controllerSerial: '1', projectHeight: -20, geoidN: () => -24.2, rng: new Rng('rounds') });
  job.keyIn({ name: '1', code: 'CP', pos: p1 });
  job.keyIn({ name: '2', code: 'CP', pos: p2 });
  job.connect(INSTRUMENTS.s7one('37910001', 'S7'));
  const tripod: Target = { name: 'Tripod', prism: 'SSeriesTraversePrism', constant: 0, height: 1.6 };
  const mini: Target = { name: 'Mini', prism: 'CustomPrism', constant: 0.0175, height: 0.1 };
  job.stationSetup({ station: '1', hi: 1.58, backsight: '2', target: tripod });
  const marks = [at(-60, -40, 0.1), at(-65, -10, 0.2)];
  const got = job.turnSets({ backsight: { target: tripod }, to: marks.map((pos, i) => ({ name: `M${i + 1}`, code: 'CP', pos, target: mini })), sets: 4 });
  marks.forEach((m, i) => expect(dist(got[i], m)).toBeLessThan(0.003));

  const xml = job.toJxl();
  expect(xml.match(/<Classification>MTA<\/Classification>/g)!.length).toBeGreaterThanOrEqual(2);
  expect(xml.match(/<Face>Face2<\/Face>/g)).toHaveLength(12);
  const face2 = Number(/<Face2HorizontalCircle>([\d.]+)</.exec(xml)![1]);
  const face1 = Number(/<Face1HorizontalCircle>([\d.]+)</.exec(xml)![1]);
  expect(Math.abs(Math.abs(face2 - face1) - 180)).toBeLessThan(0.002);

  // The app takes the mean, not the eight pointings behind it.
  const m1 = parseJxl(xml).points.filter((p) => p.name === 'M1');
  expect(m1.map((p) => [p.method, p.classification])).toEqual([['Mean turned angle', 'MTA']]);
  expect(dist({ n: m1[0].coords.north!, e: m1[0].coords.east! }, got[0])).toBeLessThan(0.0002);
  expect(m1[0].observation[0].props).toContainEqual({ label: 'Mean of', value: '4 horizontal angles, 4 vertical angles, 8 distances' });
});
