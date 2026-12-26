// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { parseJxl } from '../../src/jxl.ts';
import { ZONES, dist, type Grid3 } from './geo.ts';
import { INSTRUMENTS, Job, type Target } from './job.ts';
import { Rng } from './rng.ts';

test('a resection finds the setup from its sights, and shots from it land where they should', () => {
  const zone = ZONES.nvEast;
  const at = (n: number, e: number, z: number): Grid3 => ({ n: 8_716_900 + n, e: 261_400 + e, z: 1857 + z });
  const marks: Record<string, Grid3> = { '4': at(-60, -50, 0), '5': at(55, 48, 0.6), '3': at(120, 118, 1.4) };
  const job = new Job({ name: 'TEST', zone, project: 'x', created: '2026-09-24T08:00:00', controllerSerial: '1', projectHeight: 1840, geoidN: () => -16.8, rng: new Rng('resection') });
  for (const [name, pos] of Object.entries(marks)) job.keyIn({ name, code: 'CP', pos });
  job.connect(INSTRUMENTS.s7('37910001', 'S7'), { pressure: 812, temperature: 9 });
  const prism: Target = { name: 'Target 2', prism: 'SSeriesTraversePrism', constant: -0.035, height: 1.6 };
  const here = at(-4, 2, 0.2);
  const got = job.resection({ station: 'RS1', code: 'CP', at: here, hi: 1.55, to: Object.keys(marks).map((name) => ({ name, target: prism })), sets: 2 });
  expect(dist(got, here)).toBeLessThan(0.004);
  expect(Math.abs(got.z - here.z)).toBeLessThan(0.004);
  const far = [at(-30, -44, 5), at(31, 12, 4), at(-6, 30, 0.1)];
  const shots = far.map((pos, i) => job.ts({ name: String(500 + i), code: 'GND', pos, target: { name: 'Rod', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: 2 } }));
  shots.forEach((s, i) => expect(dist(s, far[i])).toBeLessThan(0.02));

  const xml = job.toJxl();
  expect(xml).toContain('<StationType>StandardResection</StationType>');
  expect(xml.match(/<ResidualsRecord /g)).toHaveLength(12);
  // What is left over is a few millimeters, and adds up to about nothing.
  const left = [...xml.matchAll(/<DeltaNorth>(-?[\d.e-]+)<\/DeltaNorth>/g)].map((m) => Number(m[1]));
  expect(Math.max(...left.map(Math.abs))).toBeLessThan(0.01);
  expect(Math.abs(left.reduce((a, b) => a + b, 0) / left.length)).toBeLessThan(0.002);

  const doc = parseJxl(xml);
  const setup = doc.points.find((p) => p.name === 'RS1')!;
  expect(dist({ n: setup.coords.north!, e: setup.coords.east! }, got)).toBeLessThan(0.0001);
  const shot = doc.points.find((p) => p.name === '501')!;
  expect(dist({ n: shot.coords.north!, e: shot.coords.east! }, shots[1])).toBeLessThan(0.0002);
});
