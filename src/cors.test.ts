// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { carried, type CorsSource, dayFile, orbitsFile, parseStations } from './cors';
import { currentEpoch, toEcef, wgs84ToNad83 } from './datum';
import { apart, logOf, sky, START, toCompact, toGzip, toRinex, toRinexOrbits, toT04 } from './fixtures/gnss';
import { type Ecef, gpsSeconds, gpsToDate } from './gnss';
import { logJob, logsToJxl, placeLog } from './gnssjxl';
import { CHOKE_RING, type Kept, solveLogs, solveMore, waiting } from './gnsslogs';
import { parseJxl } from './jxl';

// Made-up marks in the Sacramento Valley, and made-up stations around them.
const orbits = sky();
const MARK = { lat: 38.61, lon: -121.74, height: 14 };
const NEAR = { lat: 38.68, lon: -121.69, height: 35 };
const NEXT = { lat: 38.52, lon: -121.9, height: 20 };
const antenna = (m: typeof MARK, up: number): Ecef => toEcef(m.lat, m.lon, m.height + up);
const log = logOf({ mark: MARK, antennaHeight: 2, minutes: 60, marker: 'TEST 1' }, orbits);
const day = (mark: typeof MARK, marker: string, seed: number) => logOf({ mark, antennaHeight: 0, start: START - 2 * 3600, minutes: 300, every: 30, seed, marker }, orbits);
const file = (name: string, bytes: Uint8Array) => ({ id: name, name, bytes: async () => bytes });
const text = (s: string) => new TextEncoder().encode(s);
const rover = file('one.T04', toT04(log, orbits, { antennaHeight: 2, phaseCenter: 0 }));

/** NOAA's storage, made up: stations whose antennas are at these marks on the day of the log. */
async function pretend(marks: Record<string, typeof MARK>, missing: string[] = []) {
  const v: Ecef = [-0.03, 0.02, 0.01];
  const years = currentEpoch(gpsToDate(START)) - 2020;
  const files = new Map<string, Uint8Array>([['brdc1240.26n.gz', await toGzip(toRinexOrbits(orbits, 2))]]);
  let seed = 5;
  for (const [id, m] of Object.entries(marks)) if (!missing.includes(id)) files.set(`${id.toLowerCase()}1240.26d.gz`, await toGzip(toCompact(toRinex(day(m, id, seed++), 3, antenna(m, 0)))));
  const asked: string[] = [];
  const source: CorsSource = {
    stations: async () => Object.entries(marks).map(([id, m]) => ({ id, at: carried(antenna(m, -CHOKE_RING), v, -years), v, running: true })),
    file: async (f) => (asked.push(`${f.folder}/${f.name}`), files.get(f.name)?.slice()),
  };
  return { source, asked };
}

describe("NOAA's storage", () => {
  it('has lists of stations', () => {
    const list = parseStations(
      [
        'December 24, 2026',
        '',
        'ITRF2020 Cartesian CORS Pos. Ant. Ref. Point (ARP) Computed Vels.',
        '____________________________________________________',
        ' SITE   EPOCH        x             y             z          Vx      Vy      Vz    Ctry.  State      Site ',
        '                   meters        meters        meters     mm/yr   mm/yr   mm/yr   code    code     Status',
        'TSTA  2020.00  -2620900.399  -4238436.582   3967227.805   -12.6    10.1    -3.6    US      CA      Operational',
        'TSTB  2020.00  -2620000.000  -4238000.000   3967000.000   -13.6    12.0    -3.4    US      CA  Non-Operational',
      ].join('\n'),
    );
    expect(list.map((s) => [s.id, s.running])).toEqual([['TSTA', true], ['TSTB', false]]);
    expect(list[0].at).toEqual([-2620900.399, -4238436.582, 3967227.805]);
    expect(list[0].v.map((n) => Number(n.toFixed(5)))).toEqual([-0.0126, 0.0101, -0.0036]);
  });

  it('has a folder for each day, counted from the start of the year', () => {
    expect(dayFile('TSTA', gpsSeconds(2026, 1, 1, 0, 0, 0))).toEqual({ folder: 'rinex/2026/001/tsta', name: 'tsta0010.26d.gz' });
    expect(dayFile('TSTA', gpsSeconds(2028, 12, 31, 23, 59, 59))).toEqual({ folder: 'rinex/2028/366/tsta', name: 'tsta3660.28d.gz' });
    expect(orbitsFile(gpsSeconds(2026, 5, 4, 18, 0, 0))).toEqual({ folder: 'rinex/2026/124', name: 'brdc1240.26n.gz' });
  });
});

describe('a log placed from CORS stations', () => {
  it('is measured from the nearest two, at the coordinates NOAA has for them', async () => {
    const { source, asked } = await pretend({ FARR: { lat: 40.5, lon: -121.7, height: 90 }, TSTB: NEXT, TSTA: NEAR });
    const [one] = await solveLogs([rover], undefined, undefined, source);
    expect(asked).toEqual(['rinex/2026/124/tsta/tsta1240.26d.gz', 'rinex/2026/124/tstb/tstb1240.26d.gz']);
    expect(one.ties.map((t) => t.cors?.id)).toEqual(['TSTA', 'TSTB']);
    const p = placeLog(one, [one])!;
    expect(p.how).toMatch(/^measured from CORS station TST[AB], at NOAA's coordinates$/);
    const [n, e, h] = apart(p.at, { ...MARK, height: MARK.height + 2 });
    expect(Math.hypot(n, e)).toBeLessThan(0.03);
    expect(Math.abs(h)).toBeLessThan(0.12);
    expect(p.expected.across).toBeLessThan(0.07);
    const doc = parseJxl(logsToJxl([one], { jobName: 'x' }), {});
    expect(doc.points[0].features[0].attributes).toMatchObject({ Station: expect.stringMatching(/km away \(tst[ab]1240\.26d\.gz, from NOAA\)$/), 'Coordinates are for': '2026.34, the day of the log' });
  });

  it('goes on to the next station when one has no file of that day', async () => {
    const { source } = await pretend({ TSTA: NEAR, TSTB: NEXT }, ['TSTA']);
    const [one] = await solveLogs([rover], undefined, undefined, source);
    expect(one.ties.map((t) => t.cors?.id)).toEqual(['TSTB']);
    expect(one.askAgain).toBeUndefined();
  });

  it('looks past stations that have stopped', async () => {
    // Nearer than the one that runs, and more of them than days are read.
    const gone = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`OLD${i}`, { ...MARK, lat: MARK.lat + 0.005 * (i + 1) }]));
    const { source, asked } = await pretend({ ...gone, TSTA: NEAR }, Object.keys(gone));
    const [one] = await solveLogs([rover], undefined, undefined, source);
    expect(asked).toHaveLength(7);
    expect(one.ties.map((x) => x.cors?.id)).toEqual(['TSTA']);
  });

  it("gets the satellites' orbits there when a RINEX file came without them", async () => {
    const { source, asked } = await pretend({ TSTA: NEAR });
    const [one] = await solveLogs([file('a.26o', text(toRinex(log, 3)))], undefined, undefined, source);
    expect(asked[0]).toBe('rinex/2026/124/brdc1240.26n.gz');
    expect(one.noOrbits).toBeUndefined();
    expect(one.ties).toHaveLength(1);
  });

  it('asks for no station when one is among the files, and gives that one NOAA\'s coordinates', async () => {
    const { source, asked } = await pretend({ TSTA: NEAR, TSTB: NEXT });
    const solved = await solveLogs([rover, file('tsta1240.26o', text(toRinex(day(NEAR, 'TSTA', 5), 3, antenna(NEAR, 0))))], undefined, undefined, source);
    expect(asked).toEqual([]);
    const [one, base] = solved;
    expect(placeLog(base, solved)!.how).toBe("at NOAA's coordinates for this CORS station");
    const p = placeLog(one, solved)!;
    expect(p.how).toBe("measured from station TSTA, at NOAA's coordinates for this CORS station");
    const [n, e] = apart(p.at, { ...MARK, height: MARK.height + 2 });
    expect(Math.hypot(n, e)).toBeLessThan(0.03);
  });

  it("stays with the field book's own coordinates where it has them", async () => {
    const { source } = await pretend({ TSTA: NEAR });
    const solved = await solveLogs([rover, file('tsta1240.26o', text(toRinex(day(NEAR, 'TSTA', 5), 3, antenna(NEAR, 0))))], undefined, undefined, source);
    // On another epoch: 0.3 m from NOAA's.
    const at = wgs84ToNad83(NEAR.lat + 0.3 / 111_000, NEAR.lon, NEAR.height, 2026.34);
    const control = parseJxl(logsToJxl([solved[1]], { jobName: 'x' }), {});
    Object.assign(control.points[0].coords, { lat: at.lat, lon: at.lon, height: at.height });
    const doc = parseJxl(await logJob(solved, { jobName: 'x', others: [{ name: 'control.vce', doc: control }] }), {});
    const facts = doc.points[0].features[0].attributes;
    expect(facts.Position).toBe('Measured from station TSTA, at its coordinates in control.vce');
    expect(facts['Coordinates are for']).toBe('the epoch of control.vce');
    // Also for a station whose file came from NOAA.
    const [one] = await solveLogs([rover], undefined, undefined, source);
    const far = parseJxl(await logJob([one], { jobName: 'x', others: [{ name: 'control.vce', doc: control }] }), {});
    expect(far.points[0].features[0].attributes.Position).toBe('Measured from CORS station TSTA, at its coordinates in control.vce');
    expect(Math.hypot((far.points[0].coords.lat! - doc.points[0].coords.lat!) * 111_000, (far.points[0].coords.lon! - doc.points[0].coords.lon!) * 87_000)).toBeLessThan(0.02);
    expect(Math.abs(far.points[0].coords.height! - doc.points[0].coords.height!)).toBeLessThan(0.08);
  });

  it("is moved to the field book's coordinates by a station that has both", async () => {
    // The book has a station's file of another day, and coordinates 0.3 m from NOAA's for it.
    const { source } = await pretend({ TSTA: NEAR });
    const [one, base] = await solveLogs([rover, file('tstc1240.26o', text(toRinex(day(NEXT, 'TSTC', 8), 3, antenna(NEXT, 0))))], undefined, undefined, source);
    one.ties = one.ties.filter((x) => x.cors);
    expect(base.cors).toBeUndefined();
    const control = parseJxl(logsToJxl([base], { jobName: 'x' }), {});
    const at = wgs84ToNad83(NEXT.lat + 0.3 / 111_000, NEXT.lon, NEXT.height, 2026.34);
    Object.assign(control.points[0].coords, { lat: at.lat, lon: at.lon, height: at.height });
    const doc = parseJxl(await logJob([one, base], { jobName: 'x', others: [{ name: 'control.vce', doc: control }] }), {});
    expect(doc.points[0].features[0].attributes.Position).toMatch(/^Measured from CORS station TSTA, and moved [\d.]+ ft \(0\.3 m\) to agree with station TSTC in control\.vce$/);
    const want = wgs84ToNad83(MARK.lat + 0.3 / 111_000, MARK.lon, MARK.height, 2026.34);
    const c = doc.points[0].coords;
    expect(Math.hypot((c.lat! - want.lat) * 111_000, (c.lon! - want.lon) * 87_000)).toBeLessThan(0.04);
    expect(Math.abs(c.height! - want.height)).toBeLessThan(0.15);
  });

  it('has the position it gives by itself first, without waiting for a slow download', async () => {
    const { source } = await pretend({ TSTA: NEAR, TSTB: NEXT });
    let arrive = () => {};
    const slow = new Promise<void>((resolve) => (arrive = resolve));
    const late: CorsSource = { stations: () => slow.then(source.stations), file: source.file };
    const early = await new Promise<Kept>((resolve) => {
      void solveMore([rover], { files: [], logs: [] }, (some, first) => solveLogs(some, undefined, undefined, late, first), undefined, resolve);
    });
    expect(early.files).toEqual([rover.id]);
    expect(early.logs[0].ties).toEqual([]);
    const [n, e] = apart(placeLog(early.logs[0], early.logs)!.at, { ...MARK, height: MARK.height + 2 });
    expect(Math.hypot(n, e)).toBeLessThan(1);
    // What was shown stays as it was when the stations are in.
    const told: Kept[] = [];
    arrive();
    const settled = await solveMore([rover], { files: [], logs: [] }, (some, first) => solveLogs(some, undefined, undefined, source, first), undefined, (k) => told.push(k));
    expect(told).toHaveLength(1);
    expect(told[0].logs[0].ties).toEqual([]);
    expect(settled.logs[0].ties).toHaveLength(2);
  });

  it('is placed without them where NOAA can\'t be reached, and asked about again later', async () => {
    const down: CorsSource = { stations: () => Promise.reject(new Error('offline')), file: () => Promise.reject(new Error('offline')) };
    const [one] = await solveLogs([rover], undefined, undefined, down);
    expect(one.alone).toBeDefined();
    expect(one.ties).toEqual([]);
    const kept: Kept = { files: [rover.id, 'brdc.26n', 'b.T04'], logs: [one, { id: 'b.T04', name: 'b.T04', ties: [] }] };
    expect([...waiting(kept)]).toEqual([rover.id]);
    expect([...waiting(kept, one.askAgain! - 1)]).toEqual([]);
    const { source } = await pretend({ TSTA: NEAR });
    const calls: string[][] = [];
    const files = [rover, file('brdc.26n', text(toRinexOrbits(orbits, 2))), file('b.T04', new Uint8Array())];
    const more = await solveMore(files, kept, (some) => (calls.push(some.map((f) => f.id)), solveLogs(some, undefined, undefined, source)), waiting(kept));
    // With the orbits beside it, and without the log that needs nothing.
    expect(calls).toEqual([[rover.id, 'brdc.26n']]);
    expect(more.logs.find((l) => l.id === rover.id)!.ties).toHaveLength(1);
    expect(waiting(more).size).toBe(0);
  });
});
