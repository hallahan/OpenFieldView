// Static GNSS logs of receivers that never stood there.
//
// A log made up from nothing would be placed badly or suspiciously well: the
// satellites' real clocks, orbits and air of the day are in every reading, and
// an app that measures a log from a real station takes them out by the
// station's own readings. So a made-up log starts from a real one: the public
// day file of a station of the NOAA CORS Network not far away. Each reading is
// moved by what the change of place does to it: the distance to the satellite,
// the air above, and the start of each phase count. Then it gets the noise,
// clock and slips of a receiver of its own. GPS only, as crews make RINEX for
// NOAA's online processing.

import { currentEpoch, nad83ToWgs84, toEcef, toGeodetic } from '../../src/datum.ts';
import { carried, dayFile, orbitsFile, parseStations } from '../../src/cors.ts';
import { compactEpochs } from '../../src/hatanaka.ts';
import { type Ecef, gpsSeconds, gpsToDate, type Orbit } from '../../src/gnss.ts';
import { type OrbitTable, orbitTable, satelliteAt } from '../../src/gnsspos.ts';
import { readRinexOrbits } from '../../src/rinex.ts';
import { gunzipSync } from 'node:zlib';
import { cachedBytes } from './fetch.ts';
import type { Rng } from './rng.ts';

const C = 299_792_458;
const F1 = 1_575_420_000;
const F2 = 1_227_600_000;
const NOAA = 'https://noaa-cors-pds.s3.amazonaws.com';

interface SourceEpoch {
  t: number;
  sats: { sat: string; l1: number; l2?: number; c1: number; p2?: number; c2?: number; s1?: number; s2?: number; slip: boolean }[];
}

/** A real station's day: its readings of GPS, and where it was. */
export interface StationDay {
  id: string;
  /** The antenna's reference point at that day, in WGS84 / ITRF2020. */
  at: Ecef;
  epochs: SourceEpoch[];
  orbits: Orbit[];
  table: OrbitTable;
}

const text = async (path: string) => gunzipSync(await cachedBytes(`${NOAA}/${path}`, 'gz')).toString('latin1');

/** Fetch a station's day, by any time in it (UTC). */
export async function stationDay(id: string, day: string): Promise<StationDay> {
  const t = gpsSeconds(...(day.split('-').map(Number) as [number, number, number]), 12, 0, 0);
  const lists = await Promise.all(['comp', 'htdp'].map(async (k) => new TextDecoder().decode(await cachedBytes(`${NOAA}/coord/coord_20/itrf2020_xyz.${k}.txt`, 'txt'))));
  const station = lists.flatMap(parseStations).find((s) => s.id === id);
  if (!station) throw new Error(`No station ${id}`);
  const years = currentEpoch(gpsToDate(t)) - 2020;
  const [obs, nav] = [dayFile(id, t), orbitsFile(t)];
  const lines = (await text(`${obs.folder}/${obs.name}`)).split(/\r?\n/).slice(2);
  const types: string[] = [];
  let i = 1;
  for (; !lines[i - 1].includes('END OF HEADER'); i++) if (lines[i].slice(60).startsWith('# / TYPES OF OBSERV')) for (let o = 6; o < 60; o += 6) if (lines[i].slice(o, o + 6).trim()) types.push(lines[i].slice(o, o + 6).trim());
  const k = (type: string) => types.indexOf(type);
  const epochs: SourceEpoch[] = [];
  for (const e of compactEpochs(lines, i, false, () => types.length)) {
    const l = e.line;
    const when = gpsSeconds(2000 + Number(l.slice(1, 3)), Number(l.slice(4, 6)), Number(l.slice(7, 9)), Number(l.slice(10, 12)), Number(l.slice(13, 15)), Number(l.slice(15, 26)));
    const sats = e.sats.flatMap((s) => {
      if (s.name[0] !== 'G') return [];
      const v = (type: string) => s.values[k(type)] || undefined;
      const [l1, c1] = [v('L1'), v('C1')];
      if (l1 === undefined || c1 === undefined) return [];
      return [{ sat: s.name.replace(' ', '0'), l1, c1, l2: v('L2'), p2: v('P2'), c2: v('C2'), s1: v('S1'), s2: v('S2'), slip: !!(Number(s.flags[k('L1') * 2]) & 1 || Number(s.flags[k('L2') * 2]) & 1) }];
    });
    epochs.push({ t: when, sats });
  }
  const orbits = readRinexOrbits(await text(`${nav.folder}/${nav.name}`));
  return { id, at: carried(station.at, station.v, years), epochs, orbits, table: orbitTable(orbits) };
}

export interface StaticLog {
  marker: string;
  /** The mark in NAD83(2011), with its height above the ellipsoid. */
  at: { lat: number; lon: number; height: number };
  /** From the mark straight up to the antenna's reference point, meters. */
  antennaHeight: number;
  /** UTC: 2026-09-22T15:40:00Z. */
  start: string;
  stop: string;
  receiver: { type: string; serial: string; version: string };
  antenna: { type: string; serial: string };
  /** Below this the sky is taken to be hidden, degrees. */
  mask?: number;
  comments: string[];
}

/** What air does to a signal, straight up and at a slant. Dry by the pressure at a height, wet as on a usual dry day. */
const zenith = (h: number) => 0.0022768 * 1013.25 * (1 - 2.2557e-5 * h) ** 5.2568 + 0.12 * Math.exp(-h / 2000);
const slant = (sin: number) => 1.001 / Math.sqrt(0.002001 + sin * sin);

function upAt(at: Ecef): Ecef {
  const g = toGeodetic(...at);
  const [lat, lon] = [(g.lat * Math.PI) / 180, (g.lon * Math.PI) / 180];
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

/** Distance to a satellite whose signal comes in at `t`, with the earth's turn on the way, and the sine of its elevation. */
function reach(o: Orbit, sent: number, at: Ecef, up: Ecef): { range: number; sin: number } {
  const s = satelliteAt(o, sent);
  const turn = (7.2921151467e-5 * Math.hypot(s.at[0] - at[0], s.at[1] - at[1], s.at[2] - at[2])) / C;
  const d = [s.at[0] + turn * s.at[1] - at[0], s.at[1] - turn * s.at[0] - at[1], s.at[2] - at[2]];
  const range = Math.hypot(d[0], d[1], d[2]);
  return { range, sin: (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / range };
}

const near = (table: OrbitTable, sat: string, t: number) => (table.get(sat) ?? []).filter((o) => o.healthy && Math.abs(o.toe - t) < 7500).sort((a, b) => Math.abs(a.toe - t) - Math.abs(b.toe - t))[0];

/** Write the log of a receiver on a mark as RINEX 2.11. `sky` is shared by the logs of one place and time: what the air above it differs from the station's. */
export function staticLog(from: StationDay, o: StaticLog, rng: Rng, sky: Rng): string {
  const w = nad83ToWgs84(o.at.lat, o.at.lon, o.at.height, currentEpoch(new Date(o.start)));
  const height = w.height + o.antennaHeight;
  const at = toEcef(w.lat, w.lon, height);
  const [up, stationUp] = [upAt(at), upAt(from.at)];
  const [zMark, zStation] = [zenith(height) + sky.fork('air').normal(0, 0.006), zenith(toGeodetic(...from.at).height)];
  const gps = (iso: string) => {
    const d = new Date(iso);
    return gpsSeconds(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) + 18;
  };
  const [start, stop] = [gps(o.start), gps(o.stop)];
  const mask = Math.sin(((o.mask ?? 10) * Math.PI) / 180);
  const kept: { t: number; sats: string[]; rows: string[] }[] = [];
  const counts = new Map<string, { n1: number; n2: number; t: number; m1: number; m2: number; echo: number }>();
  let clock = rng.uniform(-150, 150);
  const reading = (v: number | undefined, flag = ' ', strength = ' ') => (v === undefined ? ' '.repeat(16) : v.toFixed(3).padStart(14) + flag + strength);
  const level = (s: number | undefined) => (s === undefined ? ' ' : String(Math.max(1, Math.min(9, Math.floor(s / 6)))));
  for (const e of from.epochs) {
    if (e.t < start || e.t > stop) continue;
    clock += rng.normal(0, 0.4);
    const sats: string[] = [];
    const rows: string[] = [];
    for (const s of e.sats) {
      const orbit = near(from.table, s.sat, e.t);
      if (!orbit) continue;
      const sent = e.t - s.c1 / C;
      const there = reach(orbit, sent, from.at, stationUp);
      const first = reach(orbit, sent, at, up);
      const here = reach(orbit, sent - (first.range - there.range) / C, at, up);
      if (here.sin < mask) continue;
      const moved = here.range - there.range + zMark * slant(here.sin) - zStation * slant(there.sin) + clock;
      // The ionosphere is not quite the same some miles away. Code comes late by it, and phase early.
      const wave = sky.fork(s.sat);
      const [size, phase, turn] = [wave.normal(0, 0.018), wave.uniform(0, 6.28), wave.uniform(3000, 7000)];
      const iono = (size * Math.sin(phase + (e.t % 86_400) / turn)) / Math.max(0.3, here.sin);
      const iono2 = iono * (F1 / F2) ** 2;
      let c = counts.get(s.sat);
      const slip = s.slip || (c && rng.chance(0.0006 / here.sin ** 2));
      if (!c || e.t - c.t > 45 || slip) {
        c = { n1: rng.int(-900_000, 900_000), n2: rng.int(-700_000, 700_000), t: e.t, m1: c?.m1 ?? 0, m2: c?.m2 ?? 0, echo: c?.echo ?? rng.normal(0, 0.2) };
        counts.set(s.sat, c);
      }
      c.t = e.t;
      // Echoes off the ground come and go over minutes: decimeters on code, millimeters on phase.
      c.echo = 0.93 * c.echo + rng.normal(0, 0.08 / here.sin);
      c.m1 = 0.9 * c.m1 + rng.normal(0, 0.0011 / here.sin);
      c.m2 = 0.9 * c.m2 + rng.normal(0, 0.0013 / here.sin);
      const code = (v: number | undefined, extra: number, sd: number) => (v === undefined ? undefined : v + moved + extra + c.echo + rng.normal(0, sd / Math.sqrt(here.sin)));
      const fewer = rng.normal(-0.6, 0.5);
      const [s1, s2] = [s.s1, s.s2].map((v) => (v === undefined ? undefined : Math.round((v + fewer) * 10) / 10));
      const flag = slip ? '1' : ' ';
      const l1 = s.l1 + ((moved - iono + c.m1) * F1) / C + c.n1;
      const l2 = s.l2 === undefined ? undefined : s.l2 + ((moved - iono2 + c.m2) * F2) / C + c.n2;
      sats.push(s.sat);
      rows.push(
        `${reading(l1, flag, level(s1))}${reading(l2, flag, level(s2))}${reading(code(s.c1, iono, 0.12))}${reading(code(s.p2, iono2, 0.16))}${reading(code(s.c2, iono2, 0.14))}`.trimEnd(),
        `${reading(s1)}${reading(s2)}`.trimEnd(),
      );
    }
    if (sats.length) kept.push({ t: e.t, sats, rows });
  }
  if (!kept.length) throw new Error(`No readings of ${from.id} between ${o.start} and ${o.stop}`);

  const head = (value: string, label: string) => value.padEnd(60).slice(0, 60) + label;
  const f = (v: number, w: number, d: number) => v.toFixed(d).padStart(w);
  const parts = (t: number) => {
    const d = new Date(Date.UTC(1980, 0, 6) + Math.round(t) * 1000);
    return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()];
  };
  const stamp = (t: number) => {
    const [y, m, d, h, n, s] = parts(t);
    return `${String(y).padStart(6)}${[m, d, h, n].map((v) => String(v).padStart(6)).join('')}${f(s, 13, 7)}     GPS`;
  };
  // What a receiver first makes of its own place: good to a yard or two.
  const about: Ecef = [at[0] + rng.normal(0, 0.7), at[1] + rng.normal(0, 0.9), at[2] + rng.normal(0, 0.9)];
  const [y, m, d] = parts(kept[0].t);
  const lines = [
    head('     2.11           OBSERVATION DATA    G (GPS)', 'RINEX VERSION / TYPE'),
    head(`${'cnvtToRINEX 3.14.0'.padEnd(40)}${`${String(d).padStart(2, '0')}-${'JanFebMarAprMayJunJulAugSepOctNovDec'.slice(m * 3 - 3, m * 3)}-${String(y).slice(2)} 18:40`}`, 'PGM / RUN BY / DATE'),
    ...o.comments.map((c) => head(c, 'COMMENT')),
    head(o.marker, 'MARKER NAME'),
    head(`${''.padEnd(20)}`, 'OBSERVER / AGENCY'),
    head(o.receiver.serial.padEnd(20) + o.receiver.type.padEnd(20) + o.receiver.version, 'REC # / TYPE / VERS'),
    head(o.antenna.serial.padEnd(20) + o.antenna.type, 'ANT # / TYPE'),
    head(about.map((v) => f(v, 14, 4)).join(''), 'APPROX POSITION XYZ'),
    head(f(o.antennaHeight, 14, 4) + f(0, 14, 4) + f(0, 14, 4), 'ANTENNA: DELTA H/E/N'),
    head('     1     1', 'WAVELENGTH FACT L1/2'),
    head(`     7${['L1', 'L2', 'C1', 'P2', 'C2', 'S1', 'S2'].map((x) => x.padStart(6)).join('')}`, '# / TYPES OF OBSERV'),
    head(f(30, 10, 3), 'INTERVAL'),
    head('    18', 'LEAP SECONDS'),
    head(stamp(kept[0].t), 'TIME OF FIRST OBS'),
    head(stamp(kept[kept.length - 1].t), 'TIME OF LAST OBS'),
    head('', 'END OF HEADER'),
  ];
  for (const e of kept) {
    const [yy, mo, da, h, n, s] = parts(e.t);
    const first = ` ${String(yy % 100).padStart(2, '0')}${[mo, da, h, n].map((v) => String(v).padStart(3)).join('')}${f(s, 11, 7)}  0${String(e.sats.length).padStart(3)}`;
    for (let k = 0; k < e.sats.length; k += 12) lines.push((k ? ' '.repeat(32) : first) + e.sats.slice(k, k + 12).join(''));
    lines.push(...e.rows);
  }
  return `${lines.map((l) => l.trimEnd()).join('\r\n')}\r\n`;
}
