// Reader for RINEX, the receiver-independent text format for GNSS logs:
// observation files (versions 2 and 3, plain or compact: hatanaka.ts) and the navigation files with the
// satellites' broadcast orbits that go with them. Only what a position needs
// is kept: code and phase of GPS, Galileo and BeiDou.

import { type Ecef, type GnssLog, gpsSeconds, keepEpoch, type Orbit, type SatReadings, type Signal, THIN, WEEK } from './gnss';
import { compactEpochs } from './hatanaka';

export class RinexParseError extends Error {}

const LABEL = 60;
const label = (line: string) => line.slice(LABEL).trim();

/** What kind of RINEX the text is, by its first line; undefined for anything else. */
export function rinexKind(text: string): 'observations' | 'orbits' | 'compact' | undefined {
  const line = text.slice(0, 400).split(/\r?\n/, 1)[0];
  if (label(line) === 'CRINEX VERS   / TYPE' || /CRINEX VERS/.test(label(line))) return 'compact';
  if (label(line) !== 'RINEX VERSION / TYPE') return undefined;
  const type = line[20];
  const major = Number(line.slice(0, 9)) | 0;
  if (type === 'O') return 'observations';
  // Version 2 had a kind of file for each system: N is GPS, G GLONASS, H geostationary.
  if (type === 'N' || (major < 3 && 'GHLE'.includes(type))) return 'orbits';
  return undefined;
}

const number = (s: string | undefined): number | undefined => {
  const t = s?.trim();
  if (!t) return undefined;
  const v = Number(t.replace(/[Dd]/, 'E'));
  return Number.isFinite(v) ? v : undefined;
};

const year4 = (y: number) => (y >= 100 ? y : y < 80 ? 2000 + y : 1900 + y);

const SYSTEMS = 'GEC';

/**
 * The signal a reading belongs to, by RINEX 3's band and attribute. Version 2
 * names only the band: P2 is the encrypted code, whose phase it calls L2, and
 * C2 the civil one, given here without a phase of its own.
 */
function signalOf(type: string, system: string, version: number): { name: string; what: 'code' | 'phase' } | undefined {
  const kind = type[0];
  if (kind !== 'C' && kind !== 'L' && kind !== 'P') return undefined;
  if (version >= 3) {
    if (kind === 'P') return undefined;
    let name = type.slice(1);
    // 3.02 calls BeiDou's B1 band 1, not 2.
    if (system === 'C' && version < 3.03 && name[0] === '1') name = `2${name.slice(1)}`;
    return { name, what: kind === 'C' ? 'code' : 'phase' };
  }
  const v2: Record<string, string> = { C1: '1C', L1: '1C', P1: '1W', P2: '2W', L2: '2W', C2: '2X', C5: '5X', L5: '5X', C7: '7X', L7: '7X' };
  const name = v2[type];
  return name ? { name, what: kind === 'L' ? 'phase' : 'code' } : undefined;
}

/** When an epoch was, by its line. */
const timeOf = (line: string, v3: boolean): number =>
  v3
    ? gpsSeconds(Number(line.slice(2, 6)), Number(line.slice(7, 9)), Number(line.slice(10, 12)), Number(line.slice(13, 15)), Number(line.slice(16, 18)), Number(line.slice(18, 29)))
    : gpsSeconds(year4(Number(line.slice(1, 3))), Number(line.slice(4, 6)), Number(line.slice(7, 9)), Number(line.slice(10, 12)), Number(line.slice(13, 15)), Number(line.slice(15, 26)));

/** Read an observation file, plain or compact. */
export function readRinex(text: string): GnssLog {
  const lines = text.split(/\r?\n/);
  const compact = rinexKind(text) === 'compact';
  // Two lines about the compacting come before the header of the file itself.
  if (compact) lines.splice(0, 2);
  if (rinexKind(lines[0] ?? '') !== 'observations') throw new RinexParseError("This isn't a RINEX observation file.");
  const version = Number(lines[0].slice(0, 9));
  const system = lines[0][40]?.trim() || 'G';
  const log: GnssLog = { format: 'RINEX', count: 0, epochs: [], orbits: [] };

  // ------------------------------------------------------------- header
  const types: Record<string, string[]> = {};
  let current = '';
  let i = 1;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const value = line.slice(0, LABEL);
    switch (label(line)) {
      case 'MARKER NAME':
        log.marker = value.trim() || undefined;
        break;
      case 'REC # / TYPE / VERS':
        log.serial = value.slice(0, 20).trim() || undefined;
        log.receiver = value.slice(20, 40).trim().replace(/^TRIMBLE /, 'Trimble ') || undefined;
        break;
      case 'ANT # / TYPE':
        log.antenna = value.slice(20, 40).trim().replace(/\s+/g, ' ') || undefined;
        break;
      case 'APPROX POSITION XYZ': {
        const at = [0, 14, 28].map((o) => number(value.slice(o, o + 14)) ?? 0) as Ecef;
        // Some converters write zeros.
        if (Math.hypot(...at) > 6.2e6) log.approx = { at, of: 'mark', from: "the file's header" };
        break;
      }
      case 'ANTENNA: DELTA H/E/N':
        log.antennaHeight = number(value.slice(0, 14));
        break;
      case 'INTERVAL':
        log.interval = number(value.slice(0, 10));
        break;
      case '# / TYPES OF OBSERV': {
        const list = (types.all ??= []);
        for (let o = 6; o < LABEL; o += 6) {
          const t = value.slice(o, o + 6).trim();
          if (t) list.push(t);
        }
        break;
      }
      case 'SYS / # / OBS TYPES': {
        if (value[0] !== ' ') current = value[0];
        const list = (types[current] ??= []);
        for (let o = 7; o < 59; o += 4) {
          const t = value.slice(o, o + 3).trim();
          if (t) list.push(t);
        }
        break;
      }
    }
    if (label(line) === 'END OF HEADER') break;
  }
  if (i >= lines.length || !Object.keys(types).length) throw new RinexParseError('This RINEX file has no readable header.');
  i++;

  // ------------------------------------------------------------- readings
  const known = new Map<string, { name: string; what: 'code' | 'phase' }[]>();
  const signalsOf = (sys: string) => {
    let list = known.get(sys);
    if (!list) known.set(sys, (list = (types[sys] ?? types.all ?? []).map((t) => signalOf(t, sys, version)!)));
    return list;
  };
  // A slip between two kept epochs counts at the later one.
  const slipped = new Set<string>();
  const steps: number[] = [];

  const add = (t: number, sats: SatReadings[]) => {
    if (log.count++) steps.push(t - log.end!);
    log.start ??= t;
    log.end = t;
    for (const s of sats) for (const [name, sig] of Object.entries(s.signals)) if (sig.slip) slipped.add(s.sat + name);
    if (log.epochs.length && !keepEpoch(t) && t - log.epochs[log.epochs.length - 1].t < THIN) return;
    for (const s of sats) for (const [name, sig] of Object.entries(s.signals)) sig.slip = slipped.delete(s.sat + name);
    log.epochs.push({ t, sats });
  };

  const read = (sat: string, value: (k: number) => number | undefined, flag: (k: number) => number): SatReadings | undefined => {
    if (!SYSTEMS.includes(sat[0])) return undefined;
    const list = signalsOf(sat[0]);
    const signals: Record<string, Signal> = {};
    for (let k = 0; k < list.length; k++) {
      const known = list[k];
      if (!known) continue;
      const v = value(k);
      if (!v) continue;
      const signal = (signals[known.name] ??= {});
      signal[known.what] = v;
      if (known.what === 'phase' && flag(k) & 1) signal.slip = true;
    }
    return Object.keys(signals).length ? { sat, signals } : undefined;
  };
  /** The readings in a line of plain RINEX: 14 columns for a number, one for each of its two flags. */
  const plain = (sat: string, row: string) => read(sat, (k) => number(row.slice(k * 16, k * 16 + 14)), (k) => Number(row[k * 16 + 14]));
  const nameOf = (s: string) => (s[0] === ' ' || !s[0] ? (system === 'M' ? 'G' : system) : s[0]) + s.slice(1, 3).replace(' ', '0');

  if (compact) {
    const v3 = version >= 3;
    const count = (sys: string) => (v3 ? types[sys] : types.all)?.length ?? 0;
    for (const epoch of compactEpochs(lines, i, v3, count)) {
      const t = timeOf(epoch.line, v3);
      const sats = epoch.sats.flatMap((s) => read(nameOf(s.name), (k) => s.values[k], (k) => Number(s.flags[k * 2])) ?? []);
      if (Number.isFinite(t)) add(t, sats);
    }
    i = lines.length;
  }

  while (i < lines.length) {
    const line = lines[i++];
    if (!line.trim()) continue;
    if (version >= 3) {
      if (line[0] !== '>') continue;
      const flag = Number(line[31]);
      const n = Number(line.slice(32, 35));
      if (flag > 1) {
        i += n;
        continue;
      }
      const t = timeOf(line, true);
      const sats: SatReadings[] = [];
      for (let k = 0; k < n; k++) {
        const l = lines[i++] ?? '';
        const s = plain(l.slice(0, 3).replace(' ', '0'), l.slice(3));
        if (s) sats.push(s);
      }
      if (Number.isFinite(t)) add(t, sats);
      continue;
    }
    const flag = Number(line[28]);
    const n = Number(line.slice(29, 32));
    if (flag > 1) {
      i += n;
      continue;
    }
    const t = timeOf(line, false);
    const names: string[] = [];
    let l = line;
    for (let k = 0; k < n; k++) {
      if (k && k % 12 === 0) l = lines[i++] ?? '';
      const o = 32 + (k % 12) * 3;
      names.push(nameOf(l.slice(o, o + 3)));
    }
    const rows = Math.ceil((types.all?.length ?? 0) / 5);
    const sats: SatReadings[] = [];
    for (const name of names) {
      // Five readings to a line of 80, and lines can end early.
      let row = '';
      for (let k = 0; k < rows; k++) row += (lines[i++] ?? '').padEnd(80).slice(0, 80);
      const s = plain(name, row);
      if (s) sats.push(s);
    }
    if (Number.isFinite(t)) add(t, sats);
  }
  if (!log.count) throw new RinexParseError('This RINEX file has no measurements.');
  steps.sort((a, b) => a - b);
  log.interval ||= steps[steps.length >> 1];
  return log;
}

/** BeiDou time is 14 seconds behind GPS time, and its weeks start in 2006. */
const BDT = 14;
const BDT_WEEKS = 1356;

/** Read a navigation file's GPS, Galileo and BeiDou orbits. */
export function readRinexOrbits(text: string): Orbit[] {
  const lines = text.split(/\r?\n/);
  if (rinexKind(text) !== 'orbits') throw new RinexParseError("This isn't a RINEX navigation file.");
  const version = Number(lines[0].slice(0, 9));
  const v3 = version >= 3;
  const only = { N: 'G', G: 'R', H: 'S', L: 'E', E: 'E' }[lines[0][20]] ?? 'G';
  let i = lines.findIndex((l) => label(l) === 'END OF HEADER') + 1;
  const orbits = new Map<string, Orbit>();
  const first = v3 ? 23 : 22;
  const next = v3 ? 4 : 3;
  while (i < lines.length) {
    const line = lines[i++];
    if (v3 ? !/^[A-Z][ \d]\d /.test(line) : !/^[ \d]\d /.test(line)) continue;
    const sat = v3 ? line.slice(0, 3).replace(' ', '0') : only + line.slice(0, 2).replace(' ', '0');
    const time = (v3 ? line.slice(4, 23) : line.slice(3, 22)).trim().split(/\s+/).map(Number);
    const v: number[] = [];
    for (let o = first; o < first + 57; o += 19) v.push(number(line.slice(o, o + 19)) ?? 0);
    while (i < lines.length && lines[i].slice(0, next).trim() === '' && lines[i].trim()) {
      for (let o = next; o < next + 76; o += 19) v.push(number(lines[i].slice(o, o + 19)) ?? 0);
      i++;
    }
    if (!SYSTEMS.includes(sat[0]) || v.length < 27 || time.length < 6) continue;
    const beidou = sat[0] === 'C';
    const [af0, af1, af2, , crs, dn, m0, cuc, e, cus, sqrtA, toe, cic, omega0, cis, i0, crc, omega, omegaDot, idot, source, week] = v;
    const orbit: Orbit = {
      sat,
      toc: gpsSeconds(year4(time[0]), time[1], time[2], time[3], time[4], time[5]) + (beidou ? BDT : 0),
      af0, af1, af2, crs, dn, m0, cuc, e, cus, sqrtA, cic, omega0, cis, i0, crc, omega, omegaDot, idot,
      toe: (week + (beidou ? BDT_WEEKS : 0)) * WEEK + toe + (beidou ? BDT : 0),
      tgd: sat[0] === 'E' ? 0 : v[25],
      healthy: v[24] === 0,
    };
    if (sat[0] === 'E') orbit.pair = source & 256 ? '5' : '7';
    orbits.set(`${sat}${orbit.pair ?? ''}@${orbit.toe}`, orbit);
  }
  return [...orbits.values()];
}
