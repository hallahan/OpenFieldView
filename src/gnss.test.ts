// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { bunzip2 } from './bunzip2';
import { nad83ToWgs84, toEcef, wgs84ToNad83 } from './datum';
import { apart, logOf, type Session, sky, START, toCompact, toGzip, toRinex, toRinexOrbits, toT04 } from './fixtures/gnss';
import { type Ecef, gpsToDate } from './gnss';
import { knownMarks, logJob, logsToJxl, placeLog, saysOf, why } from './gnssjxl';
import { BOOK_POSITIONS, isGnssFile, type Kept, LOG_FILE, moved, ORBIT_FILE, parsePositions, readLog, serializePositions, solveLogs, solveMore, type SolvedLog } from './gnsslogs';
import { baseline, pointPosition } from './gnsspos';
import { parseJxl } from './jxl';
import { isGnss, mayKeep, readSurvey, SURVEY_FILE, worthKeeping } from './open';
import { readRinex, readRinexOrbits, rinexKind, RinexParseError } from './rinex';
import { isT04, readT04, T04ParseError } from './t04';
import { byNameOnly, kindOf } from '../worker/versions';

const orbits = sky();
/** A mark in a made-up place in the Sacramento Valley, and a station 9 km off. */
const MARK = { lat: 38.61, lon: -121.74, height: 14 };
const STATION = { lat: 38.68, lon: -121.69, height: 35 };
const rover: Session = { mark: MARK, antennaHeight: 2, minutes: 60, marker: 'TEST 1' };
const log = logOf(rover, orbits);
const text = (s: string) => new TextEncoder().encode(s);
const file = (name: string, bytes: Uint8Array) => ({ id: name, name, bytes: async () => bytes });
const antenna = (m: typeof MARK, up: number): Ecef => toEcef(m.lat, m.lon, m.height + up);

describe('bunzip2', () => {
  it('unpacks what bzip2 packed', () => {
    const from = (b64: string) => new TextDecoder().decode(bunzip2(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
    expect(from('QlpoOTFBWSZTWUc1a9AAAAIRgEAEAkSbICAAIgAPUIBppoap4vENCvF3JFOFCQRzVr0A')).toBe('hello, survey');
    let lines = '';
    for (let i = 0; i < 400; i++) lines += `N ${657200 + i * 8} E ${1862320 + i * 6} EP\n`;
    expect(from('QlpoOTFBWSZTWW4x2mwAD7pfiMAQQAB/4CIBQAAGQQQAAACACGAKPAAAnzAz3PKHnnOeNvPOdPQ95h6CQbb9VNPfqqoGgAMUep5FVAA0Dp70/JCqAA0xE1N/qiNVExpACg0aNBkBoMUeKZUqZDAPd31ERGojX1ERGojXqIiNRGlfF+4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB0KAAAAAAAAAAAAAAAAAAAAAAUFAAAAAAAEt7AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFBQAAAAAA/KK2oAAAAAAAAAAVrWtVV29tevPfrvnuAAAAAAAAAAAGm7Kpttvu82b7c5drIiPEG50xCIiSRmIvd9t3xxCZtZER4hJOmIREcz1xttttlub5edzd32QSFMvLvF9qkgnJu6ABu/MrOZu+5QJCK8rKzHO1wBMV2sAA5u75eX1dSAF3WZ3Od3eEg5PboADN3fLzu7vsgkKZeXeL7VPUREaiNeVVUmedywAAAAAAAAAqqqqqqceU3mAAAAAAAAAAAAb1kAAADtvNmzc5N1VV6VXsU67pd5ckkkmAVA8QGd5Y2222287t25nbssBqA4jbazUBUDbbYBUeJ7vt9T5Ab7NngYgOIySMxARA8yzG22223He2bk120DEDxASSTwMQHEZJGYgL7cy3zQLuWwCoHiAttsBqA4jvOWNttttvzndm5vZtw6gKj1G22+AqNR6gLbb41HkdcmtgVG5czxqAqPUbbb4Co1HqAWZdbbbbbb3uTZnZnp46jUB1G22+NQFR6jbbfAVHid27XDUBszb41GzEbnXOc5ytcmI5OtzrzzxuwAAAAAAAAAAAVWcZdbzAAAAAAAAAABmZmZmcOddVVVVZ3Lly47QMR8j1AW2s1GoDqNtrNQHpuZvvNHEZ7awKjUeoC21mo1AdRXNs1tttttidsyXnvQ1AYj1GSRgRGI9QEkjMR57a5NbAqNy1mICI9Rkkkrqo4AAAGc2bMzk2bKVVpVepybNsvG1aVVqrjYAAAQ3mzMmkyUqrSqw272aY3sWlVarqNgAADjvdu5vbcnJJJMIB6iAbbWQDUQDybXJrZANRANy1kAxEAxEA9RAMkj1EaudRGrnURrc6iNZ23QAAAAAAAAAAAFbs3nLoAAAAAAAAAAADjOddVVVVZ3LlztysgHUQDe22yckkivbt3z8wTi9OEACIgARAgDqIAEUnCABECAIiAB1EABczutttttt3slmzHOAgDEQAKiAB1AERSSckk+AEA1Agkn0+Znz3x4CAdufPWckkk4vlnxtttttje+uXM7bjSqtKr0ec2TS7yRaVVrqrcAAbbed27czt3DqFREkjMRHEJJGQr2ubrZ8hl90xCIiSRmIjiHFH5ttttt+e925l11kRHiEk6YhERJIzEXu+2744hM2siI8QknTEIiH7OTG2222222AAAG972AAABVVVvt1rrl0AAAAAAAAAAABvWbqqm23r3u3c3ttOIjiEkjIiPEJJ0xCzfb73miLkjMRHEJJGREeIJR6222223e7du9uYdQqIkkZiI4hJIyFe1zdbPmCeIggAJEEADL5sAElCoVEW2M+RHEHy53W33vett52zJkxxkeR4g/e6YhEQ5IzEXu+2744hM2siI8QknTEIiEo9bbbbbY92313O204iOISSMiI8QknTELN9vveaIuSMxEcQkkZER4hzPXG22223O7duZ27h1CoiSRmIjiEkjIV7XN1s+Qy+6YhERJIzERxD+Ej7fcAgfUAAEA/vpJIAP6AAIB+Pj39/f+0A/8XckU4UJBuMdpsA')).toBe(`${lines}${'A'.repeat(3000)}the end`);
  });
});

describe('where the antenna was', () => {
  it('comes from one log and the broadcast orbits to half a meter', () => {
    const p = pointPosition(log, orbits)!;
    const [n, e, h] = apart(p.at, { ...MARK, height: MARK.height + 2 });
    expect(Math.hypot(n, e)).toBeLessThan(0.3);
    expect(Math.abs(h)).toBeLessThan(0.5);
    expect(p.epochs).toBe(log.epochs.length);
    expect(p.satellites).toBeGreaterThan(12);
    expect(p.phaseRms).toBeLessThan(0.02);
  });

  it('comes from another log of the same time to a couple of centimeters, with the counts settled', () => {
    const station = logOf({ mark: STATION, antennaHeight: 0, minutes: 60, seed: 5 }, orbits);
    const p = baseline(log, station, antenna(STATION, 0), orbits)!;
    const [n, e, h] = apart(p.at, { ...MARK, height: MARK.height + 2 });
    expect(p.fixed).toBeGreaterThan(6);
    expect(Math.hypot(n, e)).toBeLessThan(0.02);
    expect(Math.abs(h)).toBeLessThan(0.05);
  });

  it('gets over lost counts and a satellite with a bad orbit', () => {
    const worse = structuredClone(log);
    // From halfway on, one satellite's phase has lost count without a word, and another's says so.
    worse.epochs.slice(120).forEach((e, i) => {
      for (const s of e.sats) {
        if (s.sat === e.sats[0].sat) s.signals[Object.keys(s.signals)[0]].phase! += 7;
        if (s.sat === e.sats[1].sat) for (const g of Object.values(s.signals)) Object.assign(g, { phase: g.phase! - 1234, slip: i === 0 });
      }
    });
    const bad = orbits.map((o) => (o.sat === log.epochs[0].sats[2].sat ? { ...o, m0: o.m0 + 0.001 } : o));
    const [n, e, h] = apart(pointPosition(worse, bad)!.at, { ...MARK, height: MARK.height + 2 });
    expect(Math.hypot(n, e)).toBeLessThan(0.4);
    expect(Math.abs(h)).toBeLessThan(0.7);
  });

  it("isn't made up when there is nothing to work it out from", () => {
    expect(pointPosition(log, [])).toBeUndefined();
  });
});

describe('RINEX', () => {
  it('reads versions 2 and 3 to the readings that were written', () => {
    for (const version of [2, 3] as const) {
      const back = readRinex(toRinex(log, version, antenna(MARK, 0)));
      expect(back).toMatchObject({ format: 'RINEX', marker: 'TEST 1', receiver: 'MADE UP R1', serial: '12345', antennaHeight: 2, interval: 15, count: log.count, start: START, end: log.end });
      expect(back.approx?.of).toBe('mark');
      expect(back.epochs).toHaveLength(log.epochs.length);
      for (const [i, epoch] of back.epochs.entries()) {
        const sats = log.epochs[i].sats.filter((s) => version === 3 || s.sat[0] === 'G');
        expect(epoch.sats.map((s) => s.sat)).toEqual(sats.map((s) => s.sat));
        for (const [j, s] of epoch.sats.entries()) {
          for (const [name, sig] of Object.entries(sats[j].signals)) {
            expect(s.signals[name].code).toBeCloseTo(sig.code!, 2);
            expect(s.signals[name].phase).toBeCloseTo(sig.phase!, 2);
          }
        }
      }
    }
  });

  it('keeps an epoch every 15 seconds, with the slips of the ones between', () => {
    const often = logOf({ ...rover, minutes: 2, every: 1 }, orbits);
    often.epochs[20].sats[0].signals['1C'].slip = true;
    const back = readRinex(toRinex(often, 2));
    expect(back.count).toBe(121);
    expect(back.interval).toBe(1);
    expect(back.epochs.map((e) => e.t - START)).toEqual([0, 15, 30, 45, 60, 75, 90, 105, 120]);
    const slips = back.epochs.map((e) => e.sats.filter((s) => s.signals['1C'].slip).length);
    expect(slips).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
  });

  it('reads the compact form to the same readings', () => {
    const gaps = structuredClone(log);
    // A satellite goes for a while, one loses a reading, and a slip is flagged and then isn't.
    gaps.epochs.slice(10, 14).forEach((e) => e.sats.splice(1, 1));
    gaps.epochs.slice(20, 22).forEach((e) => delete e.sats[2].signals['2W']);
    gaps.epochs[30].sats[0].signals['1C'].slip = true;
    const fill = (l: typeof log) => l.epochs.forEach((e) => e.sats.forEach((s) => s.sat[0] === 'G' && (s.signals['2W'] ??= {})));
    fill(gaps);
    for (const version of [2, 3] as const) {
      const plain = toRinex(gaps, version, antenna(MARK, 0));
      const compact = toCompact(plain);
      expect(compact.length).toBeLessThan(plain.length / 2);
      expect(rinexKind(compact)).toBe('compact');
      expect(readRinex(compact)).toEqual(readRinex(plain));
    }
  });

  it('takes third differences of numbers, and changes of letters, as worked by hand', () => {
    const line = (body: string, label: string) => body.padEnd(60) + label;
    const back = readRinex(
      [
        line('1.0                 COMPACT RINEX FORMAT', 'CRINEX VERS   / TYPE'),
        line('MADE UP', 'CRINEX PROG / DATE'),
        line('     2.11           OBSERVATION DATA    G (GPS)', 'RINEX VERSION / TYPE'),
        line('     2    C1    L1', '# / TYPES OF OBSERV'),
        line('', 'END OF HEADER'),
        '&26  3  2 10 15  0.0000000  0  2G05G12',
        '',
        '3&20000000000 3&105000000250  414',
        '3&21000000000',
        '                3',
        '',
        '100000 525500   &',
        '-7000 3&110000000000',
        // An event, with a line of its own.
        '&                           4  1',
        line('A NOTE', 'COMMENT'),
        '&26  3  2 10 16  0.0000000  0  2G05G12',
        '',
        '3&20000210000 3&105001100750',
        '3&20999985000',
        '                3              1   &&&',
        '',
        '125000 550000',
        '                45',
        '',
        '5000 -500',
        '              7 &0',
        '',
        '7000 500',
      ].join('\n'),
    );
    const g05 = back.epochs.map((e) => e.sats.find((s) => s.sat === 'G05')!.signals['1C']);
    expect(back.epochs.map((e) => e.t - back.start!)).toEqual([0, 30, 60, 90, 105, 120]);
    expect(g05.map((s) => s.code)).toEqual([20000000, 20000100, 20000210, 20000335, 20000465, 20000607]);
    expect(g05.map((s) => s.phase)).toEqual([105000000.25, 105000525.75, 105001100.75, 105001650.75, 105002200.25, 105002749.75]);
    expect(g05.map((s) => !!s.slip)).toEqual([true, false, false, false, false, false]);
    expect(back.epochs.map((e) => e.sats.length)).toEqual([2, 2, 2, 1, 1, 1]);
    expect(back.epochs[1].sats[1].signals['1C']).toMatchObject({ code: 20999993, phase: 110000000 });
  });

  it('reads the orbits', () => {
    for (const version of [2, 3] as const) {
      const back = readRinexOrbits(toRinexOrbits(orbits, version));
      const wanted = orbits.filter((o) => version === 3 || o.sat[0] === 'G');
      expect(back.map((o) => o.sat)).toEqual(wanted.map((o) => o.sat));
      for (const [i, o] of back.entries()) {
        expect(o.toe).toBe(wanted[i].toe);
        expect(o.toc).toBe(wanted[i].toc);
        expect(o.pair).toBe(wanted[i].pair);
        expect(o.healthy).toBe(true);
        for (const k of ['af0', 'e', 'm0', 'sqrtA', 'omega0', 'i0', 'crc', 'idot'] as const) expect(o[k]).toBeCloseTo(wanted[i][k], 9);
      }
    }
  });

  it('tells one kind from another, and other text from all of them', () => {
    expect(rinexKind(toRinex(log, 2))).toBe('observations');
    expect(rinexKind(toRinexOrbits(orbits, 3))).toBe('orbits');
    expect(rinexKind(`${'1.0                 COMPACT RINEX FORMAT'.padEnd(60)}CRINEX VERS   / TYPE\n`)).toBe('compact');
    expect(rinexKind('1,657200.1,1862320.2,41.3,EP\n')).toBeUndefined();
    expect(() => readRinex(toRinexOrbits(orbits, 3))).toThrow(RinexParseError);
  });
});

describe('T04', () => {
  const t04 = toT04(log, orbits, { antennaHeight: 2, phaseCenter: 0.13, place: { ...MARK, lat: MARK.lat + 2e-5, height: 18 } });

  it('reads the measurements back out of their differences', () => {
    expect(isT04(t04)).toBe(true);
    const back = readT04(t04);
    expect(back).toMatchObject({ format: 'T04', receiver: 'Trimble R1', serial: '12345', antennaHeight: 2, count: log.count, start: START, interval: 15, cut: false });
    expect(back.phaseCenter).toBeCloseTo(0.13, 6);
    expect(back.approx?.of).toBe('antenna');
    expect(back.epochs.map((e) => e.t)).toEqual(log.epochs.map((e) => e.t));
    for (const [i, epoch] of back.epochs.entries()) {
      expect(epoch.sats.map((s) => s.sat)).toEqual(log.epochs[i].sats.map((s) => s.sat));
      for (const [j, s] of epoch.sats.entries()) {
        for (const [name, sig] of Object.entries(log.epochs[i].sats[j].signals)) {
          expect(Math.abs(s.signals[name].code! - sig.code!)).toBeLessThan(0.005);
          expect(Math.abs(s.signals[name].phase! - sig.phase!)).toBeLessThan(0.0001);
        }
      }
    }
  });

  it('reads the orbits', () => {
    const back = new Map(readT04(t04).orbits.map((o) => [o.sat, o]));
    expect(back.size).toBe(orbits.length);
    for (const o of orbits) {
      const b = back.get(o.sat)!;
      expect(b).toMatchObject({ toe: o.toe, toc: o.toc, healthy: true });
      expect(b.pair).toBe(o.pair);
      for (const k of ['af0', 'af1', 'crs', 'dn', 'm0', 'cuc', 'e', 'cus', 'sqrtA', 'cic', 'omega0', 'cis', 'i0', 'crc', 'omega', 'omegaDot', 'idot'] as const) expect(b[k]).toBeCloseTo(o[k], 12);
    }
  });

  it('says when no antenna height was entered', () => {
    expect(readT04(toT04(log, orbits, { phaseCenter: 0.13 })).antennaHeight).toBeUndefined();
  });

  it("says what is wrong with one it can't read", async () => {
    expect(isT04(text('anything else, long enough to look at twice'))).toBe(false);
    expect(() => readT04(new Uint8Array(100))).toThrow(T04ParseError);
    expect(() => readT04(toT04({ ...log, epochs: [] }, orbits))).toThrow(/no satellite measurements/);
    expect((await readLog('a.T04', new Uint8Array(100))).problem).toMatch(/Convert it to RINEX/);
    expect((await readLog('a.26d', text(`${'1.0                 COMPACT RINEX FORMAT'.padEnd(60)}CRINEX VERS   / TYPE\n`))).problem).toMatch(/isn't a RINEX observation file/);
  });
});

describe('logs taken together', () => {
  const station = logOf({ mark: STATION, antennaHeight: 0, start: START - 2 * 3600, minutes: 300, every: 30, seed: 5, marker: 'TSTA' }, orbits);
  const files = [
    file('one.T04', toT04(log, orbits, { antennaHeight: 2, phaseCenter: 0 })),
    file('tsta1240.26o', text(toRinex(station, 3, antenna(STATION, 0)))),
    file('brdc1240.26n', text(toRinexOrbits(orbits, 2))),
  ];
  const epoch = 2026 + 123 / 365;
  /** The mark in the datum the job gives it in. */
  const nad = (m: typeof MARK) => wgs84ToNad83(m.lat, m.lon, m.height, epoch);

  it('are placed from the station beside them, and better with its known coordinates', async () => {
    const heard: number[] = [];
    const solved = await solveLogs(files, undefined, (done, of) => heard.push(done / of));
    expect(solved.map((s) => s.name)).toEqual(['one.T04', 'tsta1240.26o']);
    expect(heard.at(-1)).toBe(1);
    const [one, base] = solved;
    expect(one.ties).toHaveLength(1);
    expect(base.ties).toHaveLength(0);

    const p = placeLog(one, solved)!;
    expect(p.how).toBe('measured from station TSTA, placed by its own data');
    const [n, e] = apart(p.at, MARK);
    expect(Math.hypot(n, e)).toBeLessThan(p.expected.across);

    const at = nad(STATION);
    const list = (file: string, more: object = {}) => ({ file, marks: new Map([['TSTA', { ...at, nad83: true, ...more }]]) });
    const known = [list('control.vce')];
    const best = placeLog(one, solved, known)!;
    expect(best.how).toBe('measured from station TSTA, at its coordinates in control.vce');
    expect(best.expected.across).toBeLessThan(p.expected.across / 2);
    const [bn, be, bh] = apart(best.at, { ...MARK, height: MARK.height + 2 });
    expect(Math.hypot(bn, be)).toBeLessThan(0.03);
    expect(Math.abs(bh)).toBeLessThan(0.12);

    // The station's own log goes there too.
    expect(placeLog(base, solved, known)!.how).toBe('at its coordinates in control.vce');
    // A mark of the same name somewhere else isn't this station.
    const elsewhere = list('other.csv', { lat: at.lat + 0.01 });
    expect(placeLog(one, solved, [elsewhere])!.how).toBe(p.how);
    expect(placeLog(one, solved, [elsewhere, ...known])!.how).toBe(best.how);
  });

  it('become a job with a point for each', async () => {
    const solved = await solveLogs(files);
    const flat = { name: 'Flat', height: () => -30 };
    const doc = parseJxl(await logJob(solved, { jobName: 'logs', projection: { input: 'EPSG:6417', proj4: '' }, geoid: async () => flat }), {});
    expect(doc.points.map((q) => [q.name, q.code, q.type])).toEqual([['TEST 1', 'GNSS log', 'GNSS'], ['TSTA', 'GNSS log', 'GNSS']].map((r) => (r[0] === 'TEST 1' ? ['one', ...r.slice(1)] : r)));
    expect(doc.crs.nad83).toBe(true);
    expect(doc.crs.projection?.id).toBe('EPSG:6417');
    const c = doc.points[0].coords;
    const want = nad(MARK);
    expect(Math.abs(c.lat! - want.lat) * 111_000).toBeLessThan(0.5);
    expect(c.height! - want.height).toBeLessThan(0.7);
    expect(c.elevation! - c.height!).toBeCloseTo(30, 6);
    expect(c.north).toBeGreaterThan(500_000);
    const facts = doc.points[0].features[0].attributes;
    expect(facts.Station).toMatch(/^TSTA, 8\.\d km away \(tsta1240\.26o\)$|^TSTA, 9\.\d km away \(tsta1240\.26o\)$/);
    expect(facts['Usually within']).toMatch(/^[\d.]+ ft \([\d.]+ m\) across, [\d.]+ ft \([\d.]+ m\) in height$/);
    expect(facts['Height is of']).toBe('the mark');
    expect(facts['Logged for']).toBe('1 h 0 min, every 15 s');
    expect(doc.points[0].stored).toBe('2026-05-04T17:59:42Z');
    expect(saysOf(doc)).toMatch(/^Measured from station TSTA.* Usually within/);
  });

  it('find the station among other files by its name', async () => {
    const solved = await solveLogs(files);
    const other = parseJxl(logsToJxl([solved[1]], { jobName: 'x' }), {});
    const known = knownMarks(new Set(['TSTA']), [{ name: 'control.jxl', doc: other }]);
    expect(known.map((k) => k.file)).toEqual(['control.jxl']);
    expect(known[0].marks.get('TSTA')).toMatchObject({ nad83: true });
    expect(knownMarks(new Set(['NOPE']), [{ name: 'control.jxl', doc: other }])).toEqual([]);
    // All stations from one file: the one with the most of them, and then the first given, which is the newest.
    const both = { ...other, points: [...other.points, { ...other.points[0], name: 'tstb ' }] };
    const lists = [{ name: 'newest.csv', doc: other }, { name: 'new.vce', doc: both }, { name: 'old.csv', doc: both }];
    expect(knownMarks(new Set(['TSTA', 'TSTB']), lists).map((k) => k.file)).toEqual(['new.vce', 'old.csv', 'newest.csv']);
  });

  it('say so when the receiver was carried, or stood still too briefly', async () => {
    const [walk] = await solveLogs([file('walk.T04', toT04(logOf({ ...rover, carried: { from: 5, by: 15 } }, orbits), orbits, { antennaHeight: 2 }))]);
    expect(moved(walk)).toBe(true);
    expect(logsToJxl([walk], { jobName: 'x' })).toContain('this is where it stood longest');
    const [still] = await solveLogs([files[0]]);
    expect(moved(still)).toBe(false);
  });

  it('fall back on what the file says, or say what is missing', async () => {
    const at = antenna(MARK, 0);
    const [only] = await solveLogs([file('a.26o', text(toRinex(log, 2, at)))]);
    expect(only.noOrbits).toBe(true);
    expect(why(only)).toBeUndefined();
    const doc = parseJxl(logsToJxl([only], { jobName: 'x' }), {});
    expect(doc.points[0].coords.height! - nad(MARK).height).toBeCloseTo(0, 2);
    expect(doc.points[0].features[0].attributes.Position).toBe("As given by the file's header");
    expect(doc.points[0].features[0].attributes.Orbits).toMatch(/navigation file/);

    const [none] = await solveLogs([file('b.26o', text(toRinex(log, 2)))]);
    expect(() => logsToJxl([none], { jobName: 'x' })).toThrow(/no satellite orbits.*\.26n/s);
    // With its orbits beside it, the same file is placed.
    const [placed] = await solveLogs([file('b.26o', text(toRinex(log, 2))), files[2]]);
    expect(placed.alone).toBeDefined();
    expect(() => logsToJxl([], { jobName: 'x' })).toThrow(/orbits and no log/);
  });
});

describe("a field book's positions", () => {
  const solvedLog = (id: string, hours: number, start = START): SolvedLog => ({ id, name: `${id}.T04`, ties: [], facts: { format: 'T04', count: 1, start, end: start + hours * 3600 } });
  const asked = (names: string[]) => names.map((n) => file(n, new Uint8Array(0)));
  /** Answers with a log of each, and remembers what it was asked. */
  const teller = (hours: Record<string, number>) => {
    const calls: string[][] = [];
    return { calls, solve: async (files: { id: string; name: string }[]) => (calls.push(files.map((f) => f.id)), files.filter((f) => LOG_FILE.test(f.name)).map((f) => solvedLog(f.id, hours[f.id] ?? 1))) };
  };

  it('are kept in a file, and worked out again when the arithmetic changes', () => {
    const kept: Kept = { files: ['a.T04'], logs: [solvedLog('a.T04', 1)] };
    expect(parsePositions(serializePositions(kept))).toEqual(kept);
    expect(parsePositions(serializePositions(kept).replace(/"version":\d+/, '"version":0'))).toEqual({ files: [], logs: [] });
    expect(parsePositions('not json')).toEqual({ files: [], logs: [] });
    expect(kindOf(BOOK_POSITIONS)).toBe('other');
  });

  it('are only worked out for what is new', async () => {
    const kept: Kept = { files: ['a.T04', 'base.26o', 'gone.T04'], logs: [solvedLog('a.T04', 1), solvedLog('base.26o', 24), solvedLog('gone.T04', 1)] };
    const nothing = teller({});
    expect((await solveMore(asked(['a.T04', 'base.26o']), kept, nothing.solve)).logs.map((l) => l.id)).toEqual(['a.T04', 'base.26o']);
    expect(nothing.calls).toEqual([]);
    // A new log is taken with the station that ran beside it.
    const one = teller({ 'base.26o': 24 });
    const more = await solveMore(asked(['a.T04', 'base.26o', 'b.T04']), kept, one.solve);
    expect(one.calls).toEqual([['b.T04'], ['b.T04', 'base.26o']]);
    expect(more.logs.map((l) => l.id)).toEqual(['a.T04', 'base.26o', 'b.T04']);
    // A new station, or orbits, can place every log better.
    const all = teller({ 'base2.26o': 24 });
    await solveMore(asked(['a.T04', 'base.26o', 'base2.26o']), kept, all.solve);
    expect(all.calls).toEqual([['base2.26o'], ['a.T04', 'base.26o', 'base2.26o']]);
    const nav = teller({});
    await solveMore(asked(['a.T04', 'base.26o', 'brdc.26n']), kept, nav.solve);
    expect(nav.calls.at(-1)).toEqual(['a.T04', 'base.26o', 'brdc.26n']);
  });
});

describe('GNSS files in the app', () => {
  it('are known by name', async () => {
    for (const name of ['a.T04', 'p1231180.26o', 'SITE00USA_R_20261180000_01D_30S_MO.rnx', 'a.obs', 'p1231180.26d', 'p1231180.26d.gz', 'p1231180.26o.gz', 'SITE00USA_R_20261180000_01D_30S_MO.crx.gz']) {
      expect([name, LOG_FILE.test(name), SURVEY_FILE.test(name), kindOf(name), byNameOnly(name)]).toEqual([name, true, true, 'survey', true]);
    }
    for (const name of ['brdc1180.26n', 'p123.26l', 'BRDC00IGS_R_20261180000_01D_MN.rnx', 'brdc1180.26n.gz', 'BRDC00IGS_R_20261180000_01D_MN.rnx.gz']) {
      expect([name, ORBIT_FILE.test(name), LOG_FILE.test(name), SURVEY_FILE.test(name), kindOf(name)]).toEqual([name, true, false, false, 'other']);
      expect(mayKeep(name)).toBe(true);
    }
    expect(isGnssFile('a.jxl')).toBe(false);
    // jsdom's files can't be read a part at a time; Node's can.
    const made = (body: string, name: string) => Object.assign(new NodeBlob([body]), { name }) as unknown as File;
    expect(await worthKeeping(made(toRinexOrbits(orbits, 2), 'brdc1180.26n'))).toBe(true);
    expect(await worthKeeping(made('something else', 'a.26n'))).toBe(false);
    const compact = await toGzip(toCompact(toRinex(log, 2)));
    expect(await isGnss(compact)).toBe(true);
    // Only the start of a file, as it is looked at in a folder.
    expect(await isGnss(compact.subarray(0, 3000))).toBe(true);
    expect(await isGnss(await toGzip('something else'))).toBe(false);
    expect((await readLog('p1231180.26d.gz', compact)).log?.epochs).toHaveLength(log.epochs.length);
  });

  it('are read like any other survey file, dropped on their own', async () => {
    const t04 = toT04(log, orbits, { antennaHeight: 2, phaseCenter: 0 });
    expect(await isGnss(t04)).toBe(true);
    const doc = await readSurvey(t04, 'one.T04', { align: true, epoch: 2026.34 });
    // Shifted to the map's datum for the day it was logged, it is back where it was.
    expect(Math.abs(doc.points[0].coords.mapLat! - MARK.lat) * 111_000).toBeLessThan(0.4);
    // Reading it left the file's bytes alone.
    expect(isT04(t04)).toBe(true);
    await expect(readSurvey(text(toRinexOrbits(orbits, 2)), 'brdc.26n')).rejects.toThrow(/orbits and no log/);
  });
});

describe('dates and datums', () => {
  it('count leap seconds', () => {
    expect(gpsToDate(START).toISOString()).toBe('2026-05-04T17:59:42.000Z');
  });
  it('go from WGS84 to NAD83 and back', () => {
    const g = wgs84ToNad83(MARK.lat, MARK.lon, MARK.height, 2026.3);
    const w = nad83ToWgs84(g.lat, g.lon, g.height, 2026.3);
    expect(w.lat).toBeCloseTo(MARK.lat, 10);
    expect(w.lon).toBeCloseTo(MARK.lon, 10);
    expect(w.height).toBeCloseTo(MARK.height, 4);
    // The two have drifted more than a meter apart in the west.
    const [n, e] = apart(toEcef(g.lat, g.lon, g.height), MARK);
    expect(Math.hypot(n, e)).toBeGreaterThan(1);
    expect(Math.hypot(n, e)).toBeLessThan(2);
  });
});
