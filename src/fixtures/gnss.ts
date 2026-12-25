// A made-up sky and made-up receivers under it, for the GNSS tests: what they
// would have logged, and that log written as RINEX and as T04. The delays of
// the air and the ionosphere are put in with formulas of their own, not the
// ones the reader takes them out with.

import { toEcef, toGeodetic } from '../datum';
import { type Ecef, type GnssEpoch, type GnssLog, gpsSeconds, type Orbit, type Signal, WEEK } from '../gnss';
import { CIVIL_CODE, satelliteAt } from '../gnsspos';

const C = 299_792_458;
const DEG = Math.PI / 180;
export const START = gpsSeconds(2026, 5, 4, 18, 0, 0);

/** The same numbers every time. */
function dice(seed: number) {
  let s = seed;
  const one = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  return () => one() + one() + one() + one() - 2;
}

const HZ: Record<string, number> = { '1C': 1575.42e6, '2W': 1227.6e6, '1X': 1575.42e6, '5X': 1176.45e6 };
/** The civil code leaves each GPS satellite a little off from the clock it broadcasts, as the real ones do. */
const civil = (sat: string) => (CIVIL_CODE[sat] ?? 0) * (1 - (HZ['2W'] / HZ['1C']) ** 2);

export function sky(): Orbit[] {
  const roll = dice(7);
  const orbits: Orbit[] = [];
  const add = (sat: string, sqrtA: number, incline: number, node: number, along: number, pair?: '5') =>
    orbits.push({
      sat,
      toc: START + 3600,
      toe: START + 3600,
      af0: roll() * 1e-4,
      af1: roll() * 1e-11,
      af2: 0,
      sqrtA,
      e: 0.008 + 0.004 * roll(),
      i0: incline * DEG,
      omega0: node * DEG,
      omega: 40 * DEG,
      m0: (along - 40) * DEG,
      dn: 4e-9,
      omegaDot: -8e-9,
      idot: 1e-10,
      crs: 40,
      crc: 200,
      cus: 5e-6,
      cuc: 2e-6,
      cis: 1e-7,
      cic: -1e-7,
      tgd: 0,
      pair,
      healthy: true,
    });
  for (let i = 0; i < 30; i++) add(`G${String(i + 1).padStart(2, '0')}`, 5153.6, 55, 60 * (i % 6) + 10, 72 * Math.floor(i / 6) + 15 * (i % 6));
  for (let i = 0; i < 24; i++) add(`E${String(i + 1).padStart(2, '0')}`, 5440.6, 56, 120 * (i % 3) + 25, 45 * Math.floor(i / 3) + 15 * (i % 3), '5');
  return orbits;
}

export interface Session {
  /** Where the mark is, WGS84. */
  mark: { lat: number; lon: number; height: number };
  antennaHeight?: number;
  start?: number;
  minutes: number;
  every?: number;
  seed?: number;
  marker?: string;
  /** Meters north the receiver is carried each epoch, from this minute on. */
  carried?: { from: number; by: number };
  /** Code noise, meters. */
  noise?: number;
}

/** What a receiver on the mark would have logged. */
export function logOf(s: Session, orbits = sky()): GnssLog {
  const roll = dice(s.seed ?? 11);
  const every = s.every ?? 15;
  const start = s.start ?? START;
  const up = s.antennaHeight ?? 0;
  const counts = new Map<string, number>();
  const epochs: GnssEpoch[] = [];
  for (let k = 0; k * every <= s.minutes * 60; k++) {
    const t = start + k * every;
    const away = s.carried ? Math.max(0, k * every - s.carried.from * 60) / every : 0;
    const g = { ...s.mark, lat: s.mark.lat + (away * (s.carried?.by ?? 0)) / 111_000, height: s.mark.height + up };
    const at = toEcef(g.lat, g.lon, g.height);
    const top = [Math.cos(g.lat * DEG) * Math.cos(g.lon * DEG), Math.cos(g.lat * DEG) * Math.sin(g.lon * DEG), Math.sin(g.lat * DEG)];
    const clock = 2e-5 + 3e-9 * k + 1e-9 * roll();
    const epoch: GnssEpoch = { t, sats: [] };
    for (const o of orbits) {
      // The receiver's clock is ahead: it was a little earlier than it says.
      const now = t - clock;
      let sent = now - 0.07;
      let from: Ecef = [0, 0, 0];
      let far = 0;
      for (let i = 0; i < 4; i++) {
        const p = satelliteAt(o, sent).at;
        const turn = 7.2921151467e-5 * (now - sent);
        from = [p[0] * Math.cos(turn) + p[1] * Math.sin(turn), p[1] * Math.cos(turn) - p[0] * Math.sin(turn), p[2]];
        far = Math.hypot(from[0] - at[0], from[1] - at[1], from[2] - at[2]);
        sent = now - far / C;
      }
      const sinE = from.reduce((n, v, i) => n + ((v - at[i]) / far) * top[i], 0);
      if (sinE < 0.12) continue;
      // Zenith delay by height, and Black and Eisner's mapping.
      const air = (2.31 * (1 - 2.26e-5 * g.height) ** 5.225 + 0.1) * (1.001 / Math.sqrt(0.002001 + sinE * sinE));
      const length = far + C * (clock - satelliteAt(o, sent).clock) + air;
      const signals: Record<string, Signal> = {};
      for (const name of o.sat[0] === 'G' ? ['1C', '2W'] : ['1X', '5X']) {
        const wave = C / HZ[name];
        const ions = (3 / Math.sqrt(sinE * sinE + 0.1)) * (1575.42e6 / HZ[name]) ** 2;
        const key = o.sat + name;
        if (!counts.has(key)) counts.set(key, Math.round(roll() * 1e5));
        signals[name] = {
          code: length + ions + (name === '1C' ? civil(o.sat) : 0) + (roll() * (s.noise ?? 0.3)) / Math.max(sinE, 0.2),
          phase: (length - ions + roll() * 0.002) / wave + counts.get(key)!,
        };
      }
      epoch.sats.push({ sat: o.sat, signals });
    }
    epochs.push(epoch);
  }
  return {
    format: 'RINEX',
    marker: s.marker,
    receiver: 'MADE UP R1',
    serial: '12345',
    antennaHeight: s.antennaHeight,
    interval: every,
    count: epochs.length,
    start,
    end: epochs.at(-1)!.t,
    epochs,
    orbits: [],
  };
}

/** Meters north, east and up of a place from another. */
export function apart(at: Ecef, from: { lat: number; lon: number; height: number }): [number, number, number] {
  const g = toGeodetic(...at);
  return [(g.lat - from.lat) * 111_000, (g.lon - from.lon) * 111_320 * Math.cos(from.lat * DEG), g.height - from.height];
}

// ------------------------------------------------------------- RINEX

const head = (text: string, label: string) => text.padEnd(60) + label;
const at = (t: number) => new Date(Date.UTC(1980, 0, 6) + t * 1000);
const two = (n: number) => String(n).padStart(2, ' ');

/** GPS only in version 2, whose names for the signals are its own. */
export function toRinex(log: GnssLog, version: 2 | 3, approx?: Ecef): string {
  const out = [
    head(`${version === 2 ? '     2.11' : '     3.04'}           OBSERVATION DATA    ${version === 2 ? 'G (GPS)' : 'M (MIXED)'}`, 'RINEX VERSION / TYPE'),
    head(log.marker ?? '', 'MARKER NAME'),
    head(`${(log.serial ?? '').padEnd(20)}${(log.receiver ?? '').padEnd(20)}1.0`, 'REC # / TYPE / VERS'),
    head(`${''.padEnd(20)}MADEUP99       NONE`, 'ANT # / TYPE'),
    head((approx ?? [0, 0, 0]).map((v) => v.toFixed(4).padStart(14)).join(''), 'APPROX POSITION XYZ'),
    head([log.antennaHeight ?? 0, 0, 0].map((v) => v.toFixed(4).padStart(14)).join(''), 'ANTENNA: DELTA H/E/N'),
    ...(version === 2
      ? [head('     4    C1    L1    L2    P2', '# / TYPES OF OBSERV')]
      : [head('G    4 C1C L1C C2W L2W', 'SYS / # / OBS TYPES'), head('E    4 C1X L1X C5X L5X', 'SYS / # / OBS TYPES')]),
    head(log.interval!.toFixed(3).padStart(10), 'INTERVAL'),
    head('', 'END OF HEADER'),
  ];
  const field = (v: number | undefined, slip = false) => (v === undefined ? ' '.repeat(16) : `${v.toFixed(3).padStart(14)}${slip ? '1' : ' '} `);
  for (const { t, sats: all } of log.epochs) {
    const d = at(t);
    const sats = version === 2 ? all.filter((s) => s.sat[0] === 'G') : all;
    const seconds = d.getUTCSeconds().toFixed(7).padStart(11);
    if (version === 2) {
      const names = sats.map((s) => s.sat);
      let line = ` ${String(d.getUTCFullYear() % 100).padStart(2, '0')} ${two(d.getUTCMonth() + 1)} ${two(d.getUTCDate())} ${two(d.getUTCHours())} ${two(d.getUTCMinutes())}${seconds}  0${String(names.length).padStart(3)}${names.slice(0, 12).join('')}`;
      for (let i = 12; i < names.length; i += 12) line += `\n${' '.repeat(32)}${names.slice(i, i + 12).join('')}`;
      out.push(line);
      for (const s of sats) out.push((field(s.signals['1C'].code) + field(s.signals['1C'].phase, s.signals['1C'].slip) + field(s.signals['2W'].phase) + field(s.signals['2W'].code)).trimEnd());
    } else {
      out.push(`> ${d.getUTCFullYear()} ${String(d.getUTCMonth() + 1).padStart(2, '0')} ${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')} ${String(d.getUTCMinutes()).padStart(2, '0')}${seconds}  0${String(sats.length).padStart(3)}`);
      for (const s of sats) out.push(s.sat + Object.values(s.signals).map((v) => field(v.code) + field(v.phase, v.slip)).join('').trimEnd());
    }
  }
  return out.join('\n') + '\n';
}

/** An observation file in its compact form, as RNX2CRX makes it: third differences of the numbers, changed letters of the text. */
export function toCompact(rinex: string): string {
  const lines = rinex.trimEnd().split('\n').map((l) => l.trimEnd());
  const v3 = Number(lines[0].slice(0, 9)) >= 3;
  const end = lines.findIndex((l) => l.slice(60) === 'END OF HEADER');
  const counts = new Map(lines.slice(0, end).flatMap((l) => (l.slice(60) === 'SYS / # / OBS TYPES' ? l[0] === ' ' ? [] : [[l[0], Number(l.slice(3, 6))] as const] : l.slice(60) === '# / TYPES OF OBSERV' ? Number(l.slice(0, 6)) ? [['', Number(l.slice(0, 6))] as const] : [] : [])));
  const out = [head(`${v3 ? '3.0' : '1.0'}${' '.repeat(17)}COMPACT RINEX FORMAT`, 'CRINEX VERS   / TYPE'), head('MADE UP', 'CRINEX PROG / DATE'), ...lines.slice(0, end + 1)];
  const letters = (was: string, now: string) => [...now.padEnd(was.length)].map((c, i) => (c === (was[i] ?? ' ') ? ' ' : c === ' ' ? '&' : c)).join('').trimEnd();
  let was = new Map<string, { d: (number[] | undefined)[]; flags: string }>();
  let before = '';
  for (let i = end + 1; i < lines.length; ) {
    let line = lines[i++];
    const n = Number(v3 ? line.slice(32, 35) : line.slice(29, 32));
    const names: string[] = [];
    if (v3) for (let k = 0; k < n; k++) names.push(lines[i + k].slice(0, 3));
    else {
      for (let k = 12; k < n; k += 12) line += lines[i++].slice(32);
      for (let k = 0; k < n; k++) names.push(line.slice(32 + k * 3, 35 + k * 3));
    }
    const all = v3 ? line.padEnd(41) + names.join('') : line;
    out.push(before ? letters(before, all) : v3 ? all : `&${all.slice(1)}`, '');
    before = all;
    const now: typeof was = new Map();
    for (const name of names) {
      // Version 2 has five readings to a line.
      let row = v3 ? lines[i++].slice(3) : '';
      if (!v3) for (let k = 0; k < counts.get('')!; k += 5) row += (lines[i++] ?? '').padEnd(80);
      const old = was.get(name);
      let flags = '';
      let text = '';
      const d = Array.from({ length: counts.get(v3 ? name[0] : '')! }, (_, k) => {
        flags += row.slice(k * 16 + 14, k * 16 + 16).padEnd(2);
        const v = row.slice(k * 16, k * 16 + 14).trim();
        const last = old?.d[k];
        // New differences from the bottom up; the highest is what is written.
        const next = v ? [Math.round(Number(v) * 1000)] : undefined;
        if (next && last) for (let j = 0; j < Math.min(last.length, 3); j++) next.push(next[j] - last[j]);
        text += `${next ? (last ? next[next.length - 1] : `3&${next[0]}`) : ''} `;
        return next;
      });
      now.set(name, { d, flags });
      out.push((text + letters(old?.flags ?? '', flags)).trimEnd());
    }
    was = now;
  }
  return out.join('\n') + '\n';
}

/** Packed as archives hand their files out. */
export const toGzip = async (body: string): Promise<Uint8Array> => new Uint8Array(await new Response(new Response(body).body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

/** A navigation file: version 2 holds GPS alone. */
export function toRinexOrbits(orbits: Orbit[], version: 2 | 3): string {
  const n = (v: number) => {
    const [m, e] = v.toExponential(12).split('e');
    return `${m}D${e[0]}${e.slice(1).padStart(2, '0')}`.padStart(19);
  };
  const out = [head(version === 2 ? '     2.11           N: GPS NAV DATA' : '     3.04           N: GNSS NAV DATA    M: MIXED', 'RINEX VERSION / TYPE'), head('', 'END OF HEADER')];
  for (const o of orbits) {
    if (version === 2 && o.sat[0] !== 'G') continue;
    const d = at(o.toc);
    const parts = [d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()];
    const first =
      version === 2
        ? `${two(Number(o.sat.slice(1)))} ${String(d.getUTCFullYear() % 100).padStart(2, '0')} ${parts.map(two).join(' ')} ${d.getUTCSeconds().toFixed(1).padStart(4)}`
        : `${o.sat} ${d.getUTCFullYear()} ${[...parts, d.getUTCSeconds()].map((v) => String(v).padStart(2, '0')).join(' ')}`;
    const week = Math.floor(o.toe / WEEK);
    const v = [
      [0, o.crs, o.dn, o.m0],
      [o.cuc, o.e, o.cus, o.sqrtA],
      [o.toe - week * WEEK, o.cic, o.omega0, o.cis],
      [o.i0, o.crc, o.omega, o.omegaDot],
      [o.idot, o.sat[0] === 'E' ? 258 : 1, week, 0],
      [2, 0, o.tgd, 0],
      [0, 4],
    ];
    out.push(first + n(o.af0) + n(o.af1) + n(o.af2));
    for (const row of v) out.push(' '.repeat(version === 2 ? 3 : 4) + row.map(n).join(''));
  }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------- T04

/** A zstd frame that holds its bytes as they are. */
function zstdStored(data: Uint8Array): Uint8Array {
  const out: number[] = [0x28, 0xb5, 0x2f, 0xfd, 0xa0, ...new Uint8Array(new Uint32Array([data.length]).buffer)];
  for (let o = 0; o < data.length || !o; o += 100_000) {
    const part = data.subarray(o, o + 100_000);
    const h = (o + 100_000 >= data.length ? 1 : 0) | (part.length << 3);
    out.push(h & 255, (h >> 8) & 255, h >> 16);
    for (const b of part) out.push(b);
  }
  return Uint8Array.from(out);
}

function avroLong(v: number, out: number[]) {
  let z = v < 0 ? -v * 2 - 1 : v * 2;
  while (z > 127) {
    out.push((z % 128) | 128);
    z = Math.floor(z / 128);
  }
  out.push(z);
}

const T04_SIGNAL: Record<string, [system: number, block: number, track: number]> = { G1C: [0, 0, 0], G2W: [0, 1, 2], E1X: [3, 0, 23], E5X: [3, 2, 11] };
const FIELDS: [name: string, list: boolean][] = [
  ['epoch__weekNum', false],
  ['epoch__receiveTime', false],
  ['_Nb', false],
  ['_Nb_Na', true],
  ['sv__svId', true],
  ['sv__rt_sattype', true],
  ['sv__meas__blockType', true],
  ['sv__meas__trackType', true],
  ['sv__meas__slipCount', true],
  ['sv__meas__range', true],
  ['sv__meas__phase', true],
];
const STEADY = ['epoch__receiveTime', 'sv__meas__phase'];

/** One Avro record in the T04's own wrapping, in parts when it is long. */
function wrapped(id: number, isData: boolean, body: Uint8Array): number[] {
  const out: number[] = [];
  const most = 4000;
  const parts = Math.max(1, Math.ceil(body.length / most));
  for (let i = 0; i < parts; i++) {
    const part = body.subarray(i * most, (i + 1) * most);
    const size = part.length + 5;
    const flag = parts === 1 ? 0 : i === 0 ? 1 : i === parts - 1 ? 3 : 2;
    out.push(size & 255, 0x23, (size >> 8) | (flag << 4), id, isData ? 1 : 0, ...part);
  }
  return out;
}

export interface T04Settings {
  antennaHeight?: number;
  phaseCenter?: number;
  /** Where the receiver says it was. */
  place?: { lat: number; lon: number; height: number };
}

/** The log as a T04, orbits and all. */
export function toT04(log: GnssLog, orbits: Orbit[], s: T04Settings = {}): Uint8Array {
  const out: number[] = [];
  const setting = (text: string) => out.push(text.length + 3, 0x10, 0xc7, ...new TextEncoder().encode(text));
  setting('ReceiverId:173,TRIMBLE R1,12345');
  setting(`AntennaArpHeight:${(s.antennaHeight ?? -(s.phaseCenter ?? 0)).toFixed(6)}`);
  setting(`AntennaApcHeight:${s.antennaHeight === undefined ? '0.000000' : (s.antennaHeight + (s.phaseCenter ?? 0)).toFixed(6)}`);
  const record = (size: number, fill: (v: DataView) => void) => {
    const b = new Uint8Array(size);
    fill(new DataView(b.buffer));
    b[0] = size;
    out.push(...b);
  };
  const kepler = (v: DataView, o: Orbit, p: number) =>
    [o.crs, o.dn / Math.PI, o.m0 / Math.PI, o.cuc / Math.PI, o.e, o.cus / Math.PI, o.sqrtA, o.cic / Math.PI, o.omega0 / Math.PI, o.cis / Math.PI, o.i0 / Math.PI, o.crc, o.omega / Math.PI, o.omegaDot / Math.PI, o.idot / Math.PI].forEach((x, i) =>
      v.setFloat64(p + 8 * i, x),
    );
  for (const o of orbits) {
    const week = Math.floor(o.toe / WEEK);
    const [toe, toc] = [o.toe - week * WEEK, o.toc - week * WEEK];
    if (o.sat[0] === 'G')
      record(187, (v) => {
        v.setUint8(1, 0x15);
        v.setUint8(2, Number(o.sat.slice(1)));
        v.setUint16(3, week);
        v.setInt32(9, toe - 3600);
        v.setInt32(13, toc);
        v.setInt32(17, toe);
        [o.tgd, o.af2, o.af1, o.af0].forEach((x, i) => v.setFloat64(21 + 8 * i, x));
        kepler(v, o, 53);
      });
    else
      record(186, (v) => {
        v.setUint8(1, 0x1c);
        v.setUint8(2, 0x04);
        v.setUint8(3, Number(o.sat.slice(1)));
        v.setUint16(5, week);
        v.setInt32(7, toe - 3600);
        v.setInt32(13, toe);
        kepler(v, o, 17);
        v.setInt32(140, toc);
        [o.af0, o.af1, o.af2].forEach((x, i) => v.setFloat64(144 + 8 * i, x));
        v.setUint8(176, o.pair === '5' ? 2 : 1);
      });
  }
  if (s.place)
    record(27, (v) => {
      v.setUint8(1, 0x21);
      v.setUint8(2, 0x1f);
      [s.place!.lat, s.place!.lon, s.place!.height].forEach((x, i) => v.setFloat64(3 + 8 * i, x));
    });

  const schema = { type: 'record', name: 'meas', fields: FIELDS.map(([name, list]) => ({ name, type: list ? { type: 'array', items: 'long' } : 'long' })) };
  out.push(...wrapped(1, false, new Uint8Array(0)));
  out.push(...wrapped(19, false, new TextEncoder().encode(`${JSON.stringify(schema)}\0`)));
  type Values = Record<string, number | number[]>;
  let [last, last2]: Values[] = [{}, {}];
  const slips = new Map<string, number>();
  log.epochs.forEach(({ t, sats }, n) => {
    const now: Values = { epoch__weekNum: Math.floor(t / WEEK), epoch__receiveTime: Math.round((t % WEEK) * 1000), _Nb: sats.length };
    const lists: Record<string, number[]> = Object.fromEntries(FIELDS.filter(([, list]) => list).map(([name]) => [name, []]));
    for (const { sat, signals } of sats) {
      lists._Nb_Na.push(Object.keys(signals).length);
      lists.sv__svId.push(Number(sat.slice(1)));
      lists.sv__rt_sattype.push(sat[0] === 'G' ? 0 : 3);
      for (const [name, sig] of Object.entries(signals)) {
        const [, block, track] = T04_SIGNAL[sat[0] + name];
        const raw = Math.round(-sig.phase! * 32768);
        lists.sv__meas__blockType.push(block);
        lists.sv__meas__trackType.push(track);
        if (sig.slip) slips.set(sat + name, (slips.get(sat + name) ?? 0) + 1);
        lists.sv__meas__slipCount.push(slips.get(sat + name) ?? 0);
        lists.sv__meas__range.push(Math.round((sig.code! + (C / HZ[name]) * (raw / 32768)) * 128));
        lists.sv__meas__phase.push(raw);
      }
    }
    Object.assign(now, lists);
    const body: number[] = [];
    for (const [name, list] of FIELDS) {
      const steady = n > 1 && STEADY.includes(name);
      const step = (v: number, a = 0, b = 0) => v - a - (steady ? a - b : 0);
      if (!list) {
        avroLong(step(now[name] as number, last[name] as number, last2[name] as number), body);
        continue;
      }
      const d = (now[name] as number[]).map((v, i) => step(v, (last[name] as number[])?.[i], (last2[name] as number[])?.[i]));
      // A list where nothing changed is left out.
      if (d.some(Boolean)) {
        avroLong(d.length, body);
        for (const v of d) avroLong(v, body);
      }
      body.push(0);
    }
    out.push(...wrapped(19, true, Uint8Array.from(body)));
    [last2, last] = [last, now];
  });

  const block = zstdStored(Uint8Array.from(out));
  const file = new Uint8Array(4 + 13 + 4 + block.length);
  const v = new DataView(file.buffer);
  v.setUint32(0, 13);
  v.setUint32(17, block.length);
  file[17] = 8;
  file.set(block, 21);
  return file;
}
