import { expect, test } from 'vitest';
import { currentEpoch, nad83ToWgs84, toEcef } from '../../src/datum.ts';
import { apart, logOf, sky, START } from '../../src/fixtures/gnss.ts';
import { gpsToDate } from '../../src/gnss.ts';
import { baseline, orbitTable } from '../../src/gnsspos.ts';
import { readRinex } from '../../src/rinex.ts';
import { Rng } from './rng.ts';
import { staticLog, type StationDay } from './static.ts';

test("a made-up log measured from the station it was made from lands on its mark", () => {
  const orbits = sky();
  const STATION = { lat: 38.68, lon: -121.69, height: 35 };
  // The station's own day, as the app's tests make one up: no network here.
  const day = logOf({ mark: STATION, minutes: 70, every: 30, seed: 5 }, orbits);
  const from: StationDay = {
    id: 'TEST',
    at: toEcef(STATION.lat, STATION.lon, STATION.height),
    orbits,
    table: orbitTable(orbits),
    epochs: day.epochs.map((e) => ({
      t: e.t,
      sats: e.sats.filter((s) => s.sat[0] === 'G').map((s) => ({ sat: s.sat, l1: s.signals['1C'].phase!, c1: s.signals['1C'].code!, l2: s.signals['2W'].phase!, p2: s.signals['2W'].code!, s1: 45, s2: 38, slip: false })),
    })),
  };
  const mark = { lat: 38.41, lon: -121.92, height: 14 };
  const iso = (t: number) => gpsToDate(t).toISOString().slice(0, 19) + 'Z';
  const text = staticLog(from, {
    marker: 'TM 1', at: mark, antennaHeight: 2, start: iso(START + 120), stop: iso(START + 3720),
    receiver: { type: 'TRIMBLE NETR9', serial: '1', version: '5.45' }, antenna: { type: 'TRM57971.00     NONE', serial: '1' }, comments: ['SIMULATED DATA'],
  }, new Rng('log'), new Rng('sky'));
  expect(text.split('\r\n').every((l) => l.length <= 80)).toBe(true);
  expect(text).toContain('SIMULATED DATA');

  const log = readRinex(text);
  expect([log.marker, log.antennaHeight, log.interval]).toEqual(['TM 1', 2, 30]);
  const p = baseline(log, gpsOnly(day), from.at, orbits)!;
  const want = nad83ToWgs84(mark.lat, mark.lon, mark.height, currentEpoch(gpsToDate(START)));
  const [n, e, up] = apart(p.at, { ...want, height: want.height + 2 });
  expect(Math.hypot(n, e)).toBeLessThan(0.04);
  expect(Math.abs(up)).toBeLessThan(0.06);
});

/** The station's log with GPS only, as the made-up one is. */
const gpsOnly = (day: ReturnType<typeof logOf>) => ({ ...day, epochs: day.epochs.map((e) => ({ ...e, sats: e.sats.filter((s) => s.sat[0] === 'G') })) });
