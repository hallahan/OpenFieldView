import { expect, test } from 'vitest';
import { parseRw5 } from '../../src/rw5.ts';
import { FT, ZONES, dist, type Grid3 } from './geo.ts';
import { Job } from './job.ts';
import { Rng } from './rng.ts';
import { CARLSON, packed, toRw5 } from './rw5.ts';

test('packs an angle as degrees, minutes and seconds', () => {
  expect(packed(7 + 32 / 60 + 44 / 3600, 1)).toBe('7.32440');
  expect(packed(-(149 + 58 / 60 + 5.25 / 3600), 2)).toBe('-149.580525');
  // 59.96 seconds round up through the minute and the degree.
  expect(packed(12 + 59 / 60 + 59.96 / 3600, 1)).toBe('13.00000');
});

test('a job written as a Carlson raw file reads back where it was measured', () => {
  const zone = ZONES.ak4;
  const at = (n: number, e: number, z: number): Grid3 => ({ n: 841550 + n, e: 501490 + e, z: 49 + z });
  const marks: Record<string, Grid3> = { '1': at(0, 0, 0), '2': at(120, 15, 0.4), '3': at(40, -160, 1.2) };
  const job = new Job({ name: 'TEST', zone, project: 'x', created: '2026-09-14T08:12:40', controllerSerial: '1', projectHeight: 57, geoidN: () => 8.2, rng: new Rng('rw5') });
  job.keyIn({ name: '1', code: 'CP', pos: marks['1'] });
  job.startBaseRtk({ rover: CARLSON.brx7('R1'), base: CARLSON.brx7('B1'), basePoint: '1', baseHeight: 1.6, short: true });
  for (const n of ['2', '3']) job.rtk({ name: n, code: 'CP', pos: marks[n], kind: 'observed' });
  const seen = at(60, 70, 0.8);
  const shot = job.rtk({ name: '1001', code: 'TRC', pos: seen, note: 'Spruce 9 in.' });
  job.rtk({ name: '2', code: 'CP', pos: marks['2'], kind: 'check' });
  job.connect(CARLSON.crx2('T1'));
  const prism = { name: 'Prism', prism: 'SSeriesTraversePrism' as const, constant: -0.03, height: 1.7 };
  job.stationSetup({ station: '2', hi: 1.62, backsight: '3', target: prism, truth: { station: marks['2'], backsight: marks['3'] } });
  const ahead = at(180, -90, 3.1);
  const [t1] = job.turnSets({ backsight: { target: prism, truth: marks['3'] }, to: [{ name: 'T1', code: 'CP', pos: ahead, target: prism }] });
  const side = at(150, -40, 2.2);
  job.ts({ name: '1002', code: 'BRT', pos: side, target: prism });

  const doc = parseRw5(toRw5(job, { system: 'USA/NAD83(2011)/Alaska Zone 4', at: at(60, -40, 1), geoid: 'g12bak.gsf' }), { projection: { label: 'Alaska zone 4', proj4: zone.proj4 } });
  const find = (name: string) => {
    const c = doc.points.findLast((p) => p.name === name && p.coords.north !== undefined)?.coords;
    if (!c) throw new Error(`no ${name}`);
    return { n: c.north!, e: c.east!, z: c.elevation! };
  };
  expect(dist(find('1001'), shot)).toBeLessThan(0.0002);
  expect(dist(find('2CK1'), marks['2'])).toBeLessThan(0.04);
  // The sets as the app averages them, and as the job did.
  expect(dist(find('T1'), t1)).toBeLessThan(0.002);
  expect(Math.abs(find('T1').z - t1.z)).toBeLessThan(0.003);
  expect(dist(find('T1'), ahead)).toBeLessThan(0.03);
  expect(dist(find('1002'), side)).toBeLessThan(0.03);
  expect(doc.points.find((p) => p.name === '1001')?.coords.lat).toBeCloseTo(shot.geo!.lat, 9);
  expect(doc.points.find((p) => p.name === '1001')?.coords.height).toBeCloseTo(shot.geo!.h, 4);
  expect(doc.metadata.flatMap((s) => s.entries).find(([k]) => k === 'Distance units')?.[1]).toBe('US survey feet');
  expect(FT).toBeCloseTo(0.3048006, 7);
});
