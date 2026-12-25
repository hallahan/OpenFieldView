// Where a GNSS log's antenna was, worked out from the log's own readings.
//
// One log alone (pointPosition): ionosphere-free code and phase of GPS,
// Galileo and BeiDou against the broadcast orbits, every epoch of the session
// in one least-squares adjustment: one position, the wet delay of the air, a
// clock for each epoch and a constant for each unbroken run of phase.
//
// Two logs of the same time (baseline): the same adjustment on the
// differences between the receivers, which take the errors of orbits and
// satellite clocks away, then with the phase counts as whole numbers when the
// data says which. Relative to the known antenna that is good to a centimeter
// or two.

import { toGeodetic } from './datum';
import type { Ecef, GnssLog, Orbit, SatReadings } from './gnss';

const C = 299_792_458;
const GM: Record<string, number> = { G: 3.986005e14, E: 3.986004418e14, C: 3.986004418e14 };
const SPIN: Record<string, number> = { G: 7.2921151467e-5, E: 7.2921151467e-5, C: 7.292115e-5 };
const RELATIVITY = -4.442807633e-10;

/** Satellite position (earth-fixed at time t) and clock error in seconds from a broadcast orbit. */
export function satelliteAt(o: Orbit, t: number): { at: Ecef; clock: number } {
  const sys = o.sat[0];
  const mu = GM[sys];
  const spin = SPIN[sys];
  const a = o.sqrtA * o.sqrtA;
  const tk = t - o.toe;
  const m = o.m0 + (Math.sqrt(mu / (a * a * a)) + o.dn) * tk;
  let e = m;
  for (let i = 0; i < 12; i++) {
    const next = m + o.e * Math.sin(e);
    if (Math.abs(next - e) < 1e-13) {
      e = next;
      break;
    }
    e = next;
  }
  const v = Math.atan2(Math.sqrt(1 - o.e * o.e) * Math.sin(e), Math.cos(e) - o.e);
  const u0 = v + o.omega;
  const s2 = Math.sin(2 * u0);
  const c2 = Math.cos(2 * u0);
  const u = u0 + o.cus * s2 + o.cuc * c2;
  const r = a * (1 - o.e * Math.cos(e)) + o.crs * s2 + o.crc * c2;
  const i = o.i0 + o.idot * tk + o.cis * s2 + o.cic * c2;
  const toe = ((o.toe - (sys === 'C' ? 14 : 0)) % 604_800 + 604_800) % 604_800;
  const node = o.omega0 + (o.omegaDot - spin) * tk - spin * toe;
  const x = r * Math.cos(u);
  const y = r * Math.sin(u);
  const dt = t - o.toc;
  return {
    at: [x * Math.cos(node) - y * Math.cos(i) * Math.sin(node), x * Math.sin(node) + y * Math.cos(i) * Math.cos(node), y * Math.sin(i)],
    clock: o.af0 + dt * (o.af1 + dt * o.af2) + RELATIVITY * o.e * o.sqrtA * Math.sin(e),
  };
}

/** The pairs of signals to use, best first: names in RINEX terms and frequencies in Hz. */
interface Pair {
  a: string[];
  b: string[];
  fa: number;
  fb: number;
  /** The Galileo clock the pair goes with. */
  clock?: '5' | '7';
}
const PAIRS: Record<string, Pair[]> = {
  G: [
    { a: ['1C', '1W'], b: ['2W'], fa: 1575.42e6, fb: 1227.6e6 },
    { a: ['1C', '1W'], b: ['2X', '2L', '2S', '2C'], fa: 1575.42e6, fb: 1227.6e6 },
  ],
  E: [
    // Both halves of E5 as one signal: the least noisy there is. Its clock is between the two broadcast ones, a decimeter from either.
    { a: ['1X', '1C'], b: ['8X', '8Q', '8I'], fa: 1575.42e6, fb: 1191.795e6, clock: '5' },
    { a: ['1X', '1C'], b: ['8X', '8Q', '8I'], fa: 1575.42e6, fb: 1191.795e6, clock: '7' },
    { a: ['1X', '1C'], b: ['5X', '5Q', '5I'], fa: 1575.42e6, fb: 1176.45e6, clock: '5' },
    { a: ['1X', '1C'], b: ['7X', '7Q', '7I'], fa: 1575.42e6, fb: 1207.14e6, clock: '7' },
  ],
  C: [{ a: ['2I'], b: ['6I'], fa: 1561.098e6, fb: 1268.52e6 }],
};

export type OrbitTable = Map<string, Orbit[]>;

export function orbitTable(orbits: Orbit[]): OrbitTable {
  const table: OrbitTable = new Map();
  for (const o of orbits) {
    // Now and then a receiver logs an orbit it hasn't got yet, as zeros.
    if (!(o.sqrtA > 4500 && o.sqrtA < 7000 && o.e >= 0 && o.e < 0.5 && Number.isFinite(o.af0 + o.toe + o.toc))) continue;
    const key = o.sat + (o.pair ?? '');
    const list = table.get(key);
    if (list) list.push(o);
    else table.set(key, [o]);
  }
  return table;
}

function orbitFor(table: OrbitTable, key: string, t: number): Orbit | undefined {
  let best: Orbit | undefined;
  let gap = key[0] === 'E' ? 4 * 3600 : 2.1 * 3600;
  for (const o of table.get(key) ?? []) {
    const d = Math.abs(t - o.toe);
    if (d >= gap) continue;
    gap = d;
    best = o;
  }
  return best?.healthy ? best : undefined;
}

/** Both signals of a pair, in meters and cycles. */
interface Reading {
  pair: Pair;
  names: string;
  pa: number;
  pb: number;
  la?: number;
  lb?: number;
  slip: boolean;
}

function readingOf(s: SatReadings, pair: Pair): Reading | undefined {
  const a = pair.a.find((n) => s.signals[n]?.code !== undefined && s.signals[n]?.phase !== undefined) ?? pair.a.find((n) => s.signals[n]?.code !== undefined);
  const b = pair.b.find((n) => s.signals[n]?.code !== undefined);
  if (!a || !b) return undefined;
  const [x, y] = [s.signals[a], s.signals[b]];
  // Version 2 files give one L2 phase for the civil and the encrypted code.
  const lb = y.phase ?? s.signals['2W']?.phase;
  return { pair, names: a + b, pa: x.code!, pb: y.code!, la: x.phase, lb, slip: !!(x.slip || y.slip) };
}

const free = (p: Pair, x: number, y: number) => (p.fa * p.fa * x - p.fb * p.fb * y) / (p.fa * p.fa - p.fb * p.fb);
/** Ionosphere-free phase, meters. */
const phaseFree = (r: Reading) => free(r.pair, (C / r.pair.fa) * r.la!, (C / r.pair.fb) * r.lb!);
/** Phase of the ionosphere alone, meters: it only jumps when a count slips. */
const phaseIono = (r: Reading) => (C / r.pair.fa) * r.la! - (C / r.pair.fb) * r.lb!;
/** The wide-lane count, cycles: whole for a pair of receivers and satellites. */
function wideLane(r: Reading): number {
  const { fa, fb } = r.pair;
  return r.la! - r.lb! - (((fa - fb) / (fa + fb)) * (fa * r.pa + fb * r.pb)) / C;
}

// ------------------------------------------------------------- the air

const NIELL = {
  lat: [15, 30, 45, 60, 75],
  dry: [
    [1.2769934e-3, 2.9153695e-3, 62.610505e-3],
    [1.268323e-3, 2.9152299e-3, 62.837393e-3],
    [1.2465397e-3, 2.9288445e-3, 63.721774e-3],
    [1.2196049e-3, 2.9022565e-3, 63.824265e-3],
    [1.2045996e-3, 2.9024912e-3, 64.258455e-3],
  ],
  season: [
    [0, 0, 0],
    [1.2709626e-5, 2.1414979e-5, 9.01284e-5],
    [2.6523662e-5, 3.0160779e-5, 4.3497037e-5],
    [3.4000452e-5, 7.2562722e-5, 84.795348e-5],
    [4.1202191e-5, 11.723375e-5, 170.37206e-5],
  ],
  wet: [
    [5.8021897e-4, 1.4275268e-3, 4.3472961e-2],
    [5.6794847e-4, 1.5138625e-3, 4.672951e-2],
    [5.8118019e-4, 1.4572752e-3, 4.3908931e-2],
    [5.9727542e-4, 1.5007428e-3, 4.4626982e-2],
    [6.1641693e-4, 1.7599082e-3, 5.4736038e-2],
  ],
};

const fraction = (s: number, [a, b, c]: number[]) => (1 + a / (1 + b / (1 + c))) / (s + a / (s + b / (s + c)));

/** Delay of the dry air straight up (meters), and how both parts grow toward the horizon (Niell 1996). */
function air(latitude: number, height: number, t: number) {
  const lat = Math.abs(latitude);
  const k = Math.max(0, Math.min(3, Math.floor((lat - 15) / 15)));
  const f = Math.max(0, Math.min(1, (lat - 15) / 15 - k));
  const between = (rows: number[][]) => rows[k].map((v, i) => v + (rows[k + 1][i] - v) * f);
  const day = (t / 86_400 + 6) % 365.25;
  const season = Math.cos((2 * Math.PI * (day - 28)) / 365.25) * (latitude < 0 ? -1 : 1);
  const dry = between(NIELL.dry).map((v, i) => v - between(NIELL.season)[i] * season);
  const wet = between(NIELL.wet);
  const h = Math.max(-500, Math.min(9000, height));
  const pressure = 1013.25 * (1 - 2.2557e-5 * h) ** 5.2568;
  return {
    zenith: (0.0022768 * pressure) / (1 - 0.00266 * Math.cos((2 * latitude * Math.PI) / 180) - 2.8e-7 * h),
    /** A usual wet delay, less the higher one is. */
    wet: 0.12 * Math.exp(-h / 2000),
    dryAt: (s: number) => fraction(s, dry) + (1 / s - fraction(s, [2.53e-5, 5.49e-3, 1.14e-3])) * (h / 1000),
    wetAt: (s: number) => fraction(s, wet),
  };
}

// ------------------------------------------------------------- least squares

/** One satellite at one epoch, ready to adjust. Lengths in meters. */
interface Row {
  sat: string;
  /** Unit vector from the satellite to the antenna. */
  u: Ecef;
  sinE: number;
  wet: number;
  /** Observed less computed. */
  code: number;
  /** How noisy its code is next to the others'. */
  noise: number;
  phase?: number;
  /** Number of its unbroken run of phase. */
  run: number;
  /** Which of the clocks it is on. */
  clock: number;
}

interface Adjusted {
  dx: Ecef;
  wet: number;
  runs: Float64Array;
  /** Covariance of position and runs, unscaled. */
  q: Float64Array;
  n: number;
  codeRms: number;
  phaseRms: number;
  used: number;
}

interface Weights {
  code: number;
  phase: number;
  wet: number;
}

interface Tie {
  run: number;
  to: number;
  value: number;
}

const FIRST = 4;

/** Solve A x = b for a symmetric positive A, in place; returns the inverse. */
function invert(a: Float64Array, n: number): Float64Array | undefined {
  // Cholesky, then the inverse from its factor.
  for (let j = 0; j < n; j++) {
    let d = a[j * n + j];
    for (let k = 0; k < j; k++) d -= a[j * n + k] ** 2;
    if (!(d > 1e-14)) return undefined;
    const r = Math.sqrt(d);
    a[j * n + j] = r;
    for (let i = j + 1; i < n; i++) {
      let s = a[i * n + j];
      for (let k = 0; k < j; k++) s -= a[i * n + k] * a[j * n + k];
      a[i * n + j] = s / r;
    }
  }
  const l = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    l[j * n + j] = 1 / a[j * n + j];
    for (let i = j + 1; i < n; i++) {
      let s = 0;
      for (let k = j; k < i; k++) s -= a[i * n + k] * l[k * n + j];
      l[i * n + j] = s / a[i * n + i];
    }
  }
  const q = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = i; k < n; k++) s += l[k * n + i] * l[k * n + j];
      q[i * n + j] = q[j * n + i] = s;
    }
  }
  return q;
}

/**
 * Adjust all epochs at once: position, wet delay, clocks between systems, and
 * a constant for each run of phase. Each epoch's receiver clock is taken out
 * as it goes. Readings that don't fit the rest are given less say each round.
 */
function adjust(epochs: Row[][], runs: number, clocks: number, w: Weights, ties: Tie[] = [], rounds = 5): Adjusted | undefined {
  const n = FIRST + clocks - 1 + runs;
  const R = FIRST + clocks - 1;
  let x = new Float64Array(n);
  let q: Float64Array | undefined;
  let codeRms = 0;
  let phaseRms = 0;
  let used = 0;
  const say = epochs.map((rows) => rows.map(() => [1, 1]));
  for (let round = 0; round < rounds; round++) {
    const a = new Float64Array(n * n);
    const b = new Float64Array(n);
    // Loose ties to what is usual keep it solvable when the data is thin.
    a[3 * n + 3] = 1 / w.wet ** 2;
    for (let i = 0; i < 3; i++) a[i * n + i] = 1e-8;
    for (let i = FIRST; i < n; i++) a[i * n + i] = 1e-10;
    for (const t of ties) {
      const k = 1e8;
      const [i, j] = [R + t.run, R + t.to];
      a[i * n + i] += k;
      a[j * n + j] += k;
      a[i * n + j] -= k;
      a[j * n + i] -= k;
      b[i] += k * t.value;
      b[j] -= k * t.value;
    }
    const at: number[] = [];
    const v: number[] = [];
    epochs.forEach((rows, e) => {
      if (rows.length < 2) return;
      const sum = new Map<number, number>();
      let sw = 0;
      let sl = 0;
      const each = (r: Row, l: number, weight: number, run: number) => {
        at.length = v.length = 0;
        at.push(0, 1, 2, 3);
        v.push(r.u[0], r.u[1], r.u[2], r.wet);
        if (r.clock) {
          at.push(FIRST + r.clock - 1);
          v.push(1);
        }
        if (run >= 0) {
          at.push(R + run);
          v.push(1);
        }
        for (let i = 0; i < at.length; i++) {
          const k = weight * v[i];
          b[at[i]] += k * l;
          for (let j = 0; j < at.length; j++) a[at[i] * n + at[j]] += k * v[j];
          sum.set(at[i], (sum.get(at[i]) ?? 0) + k);
        }
        sw += weight;
        sl += weight * l;
      };
      rows.forEach((r, i) => {
        const s2 = r.sinE * r.sinE;
        each(r, r.code, (say[e][i][0] * s2) / (w.code * r.noise) ** 2, -1);
        if (r.phase !== undefined && r.run >= 0) each(r, r.phase, (say[e][i][1] * s2) / w.phase ** 2, r.run);
      });
      if (!sw) return;
      for (const [i, p] of sum) {
        b[i] -= (p * sl) / sw;
        for (const [j, r] of sum) a[i * n + j] -= (p * r) / sw;
      }
    });
    q = invert(a, n);
    if (!q) return undefined;
    x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += q[i * n + j] * b[j];
      x[i] = s;
    }

    // What is left over, with the epoch's clock taken as the weighted middle.
    let [cs, cn, ps, pn] = [0, 0, 0, 0];
    used = 0;
    epochs.forEach((rows, e) => {
      if (rows.length < 2) return;
      const left = rows.map((r) => {
        const model = r.u[0] * x[0] + r.u[1] * x[1] + r.u[2] * x[2] + r.wet * x[3] + (r.clock ? x[FIRST + r.clock - 1] : 0);
        return [r.code - model, r.phase !== undefined && r.run >= 0 ? r.phase - model - x[R + r.run] : undefined] as const;
      });
      let sw = 0;
      let sl = 0;
      rows.forEach((r, i) => {
        const s2 = r.sinE * r.sinE;
        const wc = (say[e][i][0] * s2) / (w.code * r.noise) ** 2;
        sw += wc;
        sl += wc * left[i][0];
        if (left[i][1] !== undefined) {
          const wp = (say[e][i][1] * s2) / w.phase ** 2;
          sw += wp;
          sl += wp * left[i][1]!;
        }
      });
      if (!sw) return;
      const clock = sl / sw;
      used++;
      rows.forEach((r, i) => {
        const vc = ((left[i][0] - clock) * r.sinE) / (w.code * r.noise);
        cs += say[e][i][0] * (left[i][0] - clock) ** 2 * r.sinE ** 2;
        cn += say[e][i][0];
        say[e][i][0] = weigh(vc);
        if (left[i][1] === undefined) return;
        const vp = ((left[i][1]! - clock) * r.sinE) / w.phase;
        ps += say[e][i][1] * (left[i][1]! - clock) ** 2 * r.sinE ** 2;
        pn += say[e][i][1];
        say[e][i][1] = weigh(vp);
      });
    });
    codeRms = Math.sqrt(cs / Math.max(1, cn));
    phaseRms = Math.sqrt(ps / Math.max(1, pn));
  }
  return { dx: [x[0], x[1], x[2]], wet: x[3], runs: x.slice(R), q: q!, n, codeRms, phaseRms, used };
}

/** How much say a reading gets, by how many of its usual errors it is off. */
function weigh(v: number): number {
  const a = Math.abs(v);
  return a < 2 ? 1 : a < 6 ? (2 / a) * ((6 - a) / 4) ** 2 : 0;
}

// ------------------------------------------------------------- one log alone

const MIN_ELEVATION = Math.sin((10 * Math.PI) / 180);
/** Runs of phase shorter than this many epochs say nothing the code doesn't. */
const MIN_RUN = 8;

function unit(from: Ecef, to: Ecef): { u: Ecef; range: number } {
  const d: Ecef = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const range = Math.hypot(...d);
  return { u: [d[0] / range, d[1] / range, d[2] / range], range };
}

function upAt(at: Ecef): Ecef {
  const g = toGeodetic(...at);
  const [lat, lon] = [(g.lat * Math.PI) / 180, (g.lon * Math.PI) / 180];
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

/** Computed distance from the satellite, as the signal left it, to the antenna: with the earth's turn, clock and air. */
function modelled(o: Orbit, t: number, code: number, at: Ecef, up: Ecef, sky: ReturnType<typeof air>) {
  let sent = t - code / C;
  sent -= satelliteAt(o, sent).clock;
  const s = satelliteAt(o, sent);
  // The earth turns while the signal is on its way.
  const turn = (SPIN.G * Math.hypot(s.at[0] - at[0], s.at[1] - at[1], s.at[2] - at[2])) / C;
  const from: Ecef = [s.at[0] + turn * s.at[1], s.at[1] - turn * s.at[0], s.at[2]];
  const { u, range } = unit(from, at);
  const sinE = -(u[0] * up[0] + u[1] * up[1] + u[2] * up[2]);
  const e = Math.max(sinE, 0.05);
  return { u, sinE, wet: sky.wetAt(e), length: range - C * s.clock + sky.zenith * sky.dryAt(e) + sky.wet * sky.wetAt(e) };
}

/**
 * GPS's broadcast clocks are for the encrypted codes, and receivers measure
 * the civil code on L1. The two are off from each other by an amount of each
 * satellite's own, constant for years, that grows 2.5 times when the
 * ionosphere is taken out. In meters, as measured from 40 two-hour sessions on
 * surveyed marks in 2025 and 2026; two halves of the sessions agree to 0.1 m.
 */
export const CIVIL_CODE: Record<string, number> = {
  G01: 0.13, G03: -1.71, G04: 0.48, G05: -0.64, G06: -0.46, G07: -0.00, G08: 0.74, G09: 0.76, G10: 0.46, G11: 0.24,
  G12: -1.02, G13: 0.08, G14: 0.43, G15: -0.56, G16: 1.18, G17: -0.59, G18: 0.12, G19: 1.86, G20: -0.06, G21: 0.43,
  G22: 0.74, G23: 0.31, G24: -1.13, G25: -0.15, G26: 0.10, G27: -0.60, G28: 0.29, G29: -0.66, G30: -0.14, G32: -0.62,
};

/** How noisy each system's code is next to Galileo's, with its broadcast orbits counted in. */
const NOISE: Record<string, number> = { G: 1.5, E: 1, C: 3 };

/** What a satellite's code is off from its clock for a pair of signals, meters. */
function codeOffset(o: Orbit, r: Reading): number {
  // BeiDou's clock is for the second signal; the first has a delay of its own.
  if (o.sat[0] === 'C') return C * free(r.pair, o.tgd, 0);
  return o.sat[0] === 'G' && r.names.startsWith('1C') ? (CIVIL_CODE[o.sat] ?? 0) : 0;
}

/**
 * Numbers the unbroken runs of phase of each satellite as the epochs go by. A
 * receiver flags far more slips than there are, most of them mended, so a flag
 * only makes the check of the two signals against each other stricter.
 */
class Runs {
  count = 0;
  private held = new Map<string, { run: number; t: number; iono: number; wide: number; n: number }>();
  of(key: string, t: number, slip: boolean, iono: number, wide: number, gap: number): number {
    const h = this.held.get(key);
    const jump = slip ? 0.025 : 0.045;
    if (h && t - h.t <= gap && Math.abs(iono - h.iono) < jump + 0.0005 * (t - h.t) && Math.abs(wide - h.wide) < (slip ? 1.5 : 4)) {
      h.t = t;
      h.iono = iono;
      h.wide += (wide - h.wide) / ++h.n;
      return h.run;
    }
    this.held.set(key, { run: this.count, t, iono, wide, n: 1 });
    return this.count++;
  }
}

/** Take out what is far off the rest of its epoch, such as a satellite with a bad orbit, before it spoils the adjustment. */
function dropWild(rows: Row[], limit: number) {
  if (rows.length < 3) return;
  const sorted = rows.map((r) => r.code).sort((a, b) => a - b);
  const middle = sorted[sorted.length >> 1];
  for (let i = rows.length - 1; i >= 0; i--) if (!(Math.abs(rows[i].code - middle) < limit)) rows.splice(i, 1);
}

/** Drop runs that are too short and number the rest from zero. */
function tidyRuns(epochs: Row[][], count: number, least: number): { runs: number; from: number[] } {
  const length = new Int32Array(count);
  for (const rows of epochs) for (const r of rows) if (r.run >= 0) length[r.run]++;
  const number = new Int32Array(count).fill(-1);
  const from: number[] = [];
  length.forEach((n, i) => {
    if (n < least) return;
    number[i] = from.length;
    from.push(i);
  });
  for (const rows of epochs) for (const r of rows) if (r.run >= 0) r.run = number[r.run];
  return { runs: from.length, from };
}

export interface Position {
  /** The antenna's phase center. */
  at: Ecef;
  /** Epochs used, out of how many there were orbits for, and satellites seen in them. */
  epochs: number;
  offered: number;
  satellites: number;
  /** What the readings leave over, meters. */
  codeRms: number;
  phaseRms: number;
  /** How well the satellites pin it down, across and in height, meters: the adjustment's own figures, which are too sure of themselves. */
  formal: { across: number; height: number };
  /** For a baseline: phase counts settled as whole numbers, out of how many. */
  fixed?: number;
  runs?: number;
}

/** The adjustment's own standard errors, across and up. */
function formalOf(a: Adjusted, up: Ecef): { across: number; height: number } {
  let height = 0;
  let all = 0;
  for (let i = 0; i < 3; i++) {
    all += a.q[i * a.n + i];
    for (let j = 0; j < 3; j++) height += up[i] * up[j] * a.q[i * a.n + j];
  }
  return { across: Math.sqrt(Math.max(0, all - height)), height: Math.sqrt(Math.max(0, height)) };
}

/** The antenna's position from one log and the broadcast orbits, in the orbits' own frame (WGS84 at the time of the log). */
export function pointPosition(log: GnssLog, orbits: Orbit[]): Position | undefined {
  const table = orbitTable(orbits);
  let at = log.approx?.at ?? roughPosition(log, table);
  if (!at) return undefined;
  const weights: Weights = { code: 0.6, phase: 0.1, wet: 0.1 };
  let done: Position | undefined;
  for (let pass = 0; pass < 4; pass++) {
    const up = upAt(at);
    const g = toGeodetic(...at);
    const sky = air(g.lat, g.height, log.epochs[0].t);
    const runs = new Runs();
    const seen = new Set<string>();
    const clocks = new Map<string, number>([['G', 0]]);
    const epochs = log.epochs.map(({ t, sats }) => {
      const rows: Row[] = [];
      for (const s of sats) {
        const sys = s.sat[0];
        for (const pair of PAIRS[sys] ?? []) {
          const o = orbitFor(table, s.sat + (pair.clock ?? ''), t);
          const r = o && readingOf(s, pair);
          if (!r) continue;
          const m = modelled(o, t, r.pa, at!, up, sky);
          if (m.sinE < MIN_ELEVATION) break;
          const clock = clocks.get(sys + (pair.clock ?? '')) ?? clocks.size;
          clocks.set(sys + (pair.clock ?? ''), clock);
          const row: Row = { sat: s.sat, u: m.u, sinE: m.sinE, wet: m.wet, code: free(pair, r.pa, r.pb) - m.length - codeOffset(o, r), run: -1, clock, noise: NOISE[sys] };
          if (r.la && r.lb) {
            row.phase = phaseFree(r) - m.length;
            row.run = runs.of(s.sat + r.names, t, r.slip, phaseIono(r), wideLane(r), 90);
          }
          rows.push(row);
          seen.add(s.sat);
          break;
        }
      }
      return rows;
    });
    const offered = epochs.filter((rows) => rows.length > 3).length;
    for (const rows of epochs) dropWild(rows, pass ? 15 : 150);
    const { runs: n } = tidyRuns(epochs, runs.count, MIN_RUN);
    const a = adjust(epochs, n, clocks.size, weights);
    if (!a) return undefined;
    at = [at[0] + a.dx[0], at[1] + a.dx[1], at[2] + a.dx[2]];
    done = { at, epochs: a.used, offered, satellites: seen.size, codeRms: a.codeRms, phaseRms: a.phaseRms, formal: formalOf(a, up) };
    if (Math.hypot(...a.dx) < 0.001) break;
  }
  return done;
}

// ------------------------------------------------------------- two logs together

/**
 * A pair of signals both receivers have, without the clock it goes with:
 * differences don't need one. GPS sends its second signal two ways, and a
 * receiver may log only the one or the other. They can be a part of a wave
 * apart, so between two such receivers the phase is as good, and its count
 * isn't a whole number.
 */
function shared(a: SatReadings, b: SatReadings): { pair: Pair; a: Reading; b: Reading; mixed?: boolean } | undefined {
  const pairs = PAIRS[a.sat[0]] ?? [];
  const whole = (r: Reading | undefined): r is Reading => !!r?.la && !!r.lb;
  for (const pair of pairs) {
    const [x, y] = [readingOf(a, pair), readingOf(b, pair)];
    if (whole(x) && whole(y)) return { pair, a: x, b: y };
  }
  if (a.sat[0] !== 'G') return undefined;
  const [x, y] = [a, b].map((s) => pairs.map((p) => readingOf(s, p)).find(whole));
  return x && y ? { pair: pairs[0], a: x, b: y, mixed: true } : undefined;
}

/** A satellite's unbroken run of readings in two logs, with the wide-lane counts seen in it. */
interface Fact {
  sat: string;
  pair: Pair;
  mixed?: boolean;
  sum: number;
  sq: number;
  n: number;
}

/** Epochs two logs have in common. */
export function commonEpochs(a: GnssLog, b: GnssLog): number {
  const times = new Set(b.epochs.map((e) => Math.round(e.t * 10)));
  return a.epochs.reduce((n, e) => n + (times.has(Math.round(e.t * 10)) ? 1 : 0), 0);
}

/** The antenna of `log` from another log of the same time whose antenna is at `base`. */
export function baseline(log: GnssLog, other: GnssLog, base: Ecef, orbits: Orbit[]): Position | undefined {
  const table = orbitTable(orbits);
  let at = log.approx?.at ?? roughPosition(log, table);
  if (!at) return undefined;
  const weights: Weights = { code: 0.8, phase: 0.015, wet: 0.01 };
  const others = new Map(other.epochs.map((e) => [Math.round(e.t * 10), e]));
  const bg = toGeodetic(...base);
  const baseUp = upAt(base);
  const baseSky = air(bg.lat, bg.height, log.epochs[0].t);
  let done: Position | undefined;
  for (let pass = 0; pass < 3; pass++) {
    const up = upAt(at);
    const g = toGeodetic(...at);
    const sky = air(g.lat, g.height, log.epochs[0].t);
    const runs = new Runs();
    const clocks = new Map<string, number>();
    const seen = new Set<string>();
    /** For each run: its satellite, pair, and the wide-lane counts seen. */
    const facts: Fact[] = [];
    const epochs: Row[][] = [];
    for (const { t, sats } of log.epochs) {
      const there = others.get(Math.round(t * 10));
      if (!there) continue;
      const rows: Row[] = [];
      for (const s of sats) {
        const o = orbitFor(table, s.sat, t) ?? orbitFor(table, s.sat + '5', t) ?? orbitFor(table, s.sat + '7', t);
        const match = o && there.sats.find((x) => x.sat === s.sat);
        const both = match && shared(s, match);
        if (!both) continue;
        const m = modelled(o, t, both.a.pa, at!, up, sky);
        const b = modelled(o, there.t, both.b.pa, base, baseUp, baseSky);
        if (m.sinE < MIN_ELEVATION || b.sinE < MIN_ELEVATION) continue;
        const [ra, rb] = [both.a, both.b];
        const wide = wideLane(ra) - wideLane(rb);
        const run = runs.of(s.sat + ra.names + rb.names, t, ra.slip || rb.slip, phaseIono(ra) - phaseIono(rb), wide, 90);
        const f = (facts[run] ??= { sat: s.sat, pair: both.pair, mixed: both.mixed, sum: 0, sq: 0, n: 0 });
        f.sum += wide;
        f.sq += wide * wide;
        f.n++;
        const system = s.sat[0];
        const clock = clocks.get(system) ?? clocks.size;
        clocks.set(system, clock);
        rows.push({
          sat: s.sat,
          u: m.u,
          sinE: m.sinE,
          wet: m.wet,
          code: free(both.pair, ra.pa, ra.pb) - m.length - (free(both.pair, rb.pa, rb.pb) - b.length),
          phase: phaseFree(ra) - m.length - (phaseFree(rb) - b.length),
          noise: 1,
          run,
          clock,
        });
        seen.add(s.sat);
      }
      epochs.push(rows);
    }
    if (epochs.length < MIN_RUN) return undefined;
    const offered = epochs.filter((rows) => rows.length > 3).length;
    for (const rows of epochs) dropWild(rows, pass ? 15 : 150);
    const { runs: n, from } = tidyRuns(epochs, runs.count, MIN_RUN);
    let a = adjust(epochs, n, clocks.size, weights);
    if (!a) return undefined;
    let fixed = 0;
    if (pass) {
      const ties = settle(a, from.map((i) => facts[i]), epochs, n, clocks.size, weights);
      if (ties) {
        a = ties.adjusted;
        fixed = ties.count;
      }
    }
    at = [at[0] + a.dx[0], at[1] + a.dx[1], at[2] + a.dx[2]];
    done = { at, epochs: a.used, offered, satellites: seen.size, codeRms: a.codeRms, phaseRms: a.phaseRms, formal: formalOf(a, up), fixed, runs: n };
  }
  return done;
}

/**
 * Settle the phase counts as whole numbers. Between two satellites and two
 * receivers the count of each signal is whole. The wide-lane count comes from
 * code and phase averaged over the run; with it, the adjustment's constants
 * must be a whole number of 10.7 cm steps apart. The surest is fixed first,
 * and each one sharpens the rest, until what is left can't be told.
 */
function settle(a: Adjusted, facts: Fact[], epochs: Row[][], runs: number, clocks: number, weights: Weights): { adjusted: Adjusted; count: number } | undefined {
  const at = a.n - runs;
  const open = new Set<number>();
  // A reference for each system: its longest run.
  const lead = new Map<string, number>();
  facts.forEach((f, i) => {
    if (f.mixed) return;
    const k = f.sat[0];
    if (!lead.has(k) || f.n > facts[lead.get(k)!].n) lead.set(k, i);
  });
  const wide = new Map<number, number>();
  facts.forEach((f, i) => {
    const r = lead.get(f.sat[0])!;
    if (i === r || f.mixed) return;
    const ref = facts[r];
    const w = f.sum / f.n - ref.sum / ref.n;
    if (Math.abs(w - Math.round(w)) > 0.25 || f.n < 20) return;
    wide.set(i, Math.round(w));
    open.add(i);
  });
  const ties: Tie[] = [];
  let best = a;
  for (let round = 0; round < 12 && open.size; round++) {
    const sure: { i: number; value: number; size: number }[] = [];
    for (const i of open) {
      const r = lead.get(facts[i].sat[0])!;
      const { fa, fb } = facts[i].pair;
      const step = C / (fa + fb);
      const w = (C * fb * wide.get(i)!) / (fa * fa - fb * fb);
      const x = (best.runs[i] - best.runs[r] - w) / step;
      const n = best.n;
      const q = best.q;
      const s = Math.sqrt(Math.max(0, q[(at + i) * n + at + i] + q[(at + r) * n + at + r] - 2 * q[(at + i) * n + at + r])) / step;
      // The formal error is too sure of itself: what is left in the phase is not all noise.
      const size = 4 * s;
      const whole = Math.round(x);
      if (size < 0.2 && Math.abs(x - whole) < 0.25) sure.push({ i, value: whole * step + w, size });
    }
    if (!sure.length) break;
    sure.sort((x, y) => x.size - y.size);
    for (const s of sure.slice(0, Math.max(1, sure.length >> 1))) {
      ties.push({ run: s.i, to: lead.get(facts[s.i].sat[0])!, value: s.value });
      open.delete(s.i);
    }
    const next = adjust(epochs, runs, clocks, weights, ties);
    if (!next) break;
    best = next;
  }
  // Wrong counts would bend the phase: then the free solution is the better one.
  if (ties.length < 3 || best.phaseRms > a.phaseRms * 1.5 + 0.002) return undefined;
  return { adjusted: best, count: ties.length };
}

/** A first position from nothing: the code of the first good epoch, starting from the earth's center. */
export function roughPosition(log: GnssLog, table: OrbitTable): Ecef | undefined {
  for (const { t, sats } of log.epochs) {
    const list: { at: Ecef; range: number }[] = [];
    for (const s of sats) {
      if (s.sat[0] !== 'G') continue;
      const o = orbitFor(table, s.sat, t);
      const code = s.signals['1C']?.code ?? s.signals['1W']?.code;
      if (!o || !code) continue;
      const sent = t - code / C;
      const p = satelliteAt(o, sent - satelliteAt(o, sent).clock);
      list.push({ at: p.at, range: code + C * (p.clock - o.tgd) });
    }
    if (list.length < 5) continue;
    let x = [0, 0, 0, 0];
    for (let i = 0; i < 12; i++) {
      const a = new Float64Array(16);
      const b = new Float64Array(4);
      for (const s of list) {
        const turn = (SPIN.G * Math.hypot(s.at[0] - x[0], s.at[1] - x[1], s.at[2] - x[2])) / C;
        const { u, range } = unit([s.at[0] + turn * s.at[1], s.at[1] - turn * s.at[0], s.at[2]], [x[0], x[1], x[2]]);
        const row = [...u, 1];
        const l = s.range - range - x[3];
        for (let j = 0; j < 4; j++) {
          b[j] += row[j] * l;
          for (let k = 0; k < 4; k++) a[j * 4 + k] += row[j] * row[k];
        }
      }
      const q = invert(a, 4);
      if (!q) break;
      const d = [0, 1, 2, 3].map((j) => q[j * 4] * b[0] + q[j * 4 + 1] * b[1] + q[j * 4 + 2] * b[2] + q[j * 4 + 3] * b[3]);
      x = x.map((v, j) => v + d[j]);
      if (Math.hypot(d[0], d[1], d[2]) < 1) return Math.abs(toGeodetic(x[0], x[1], x[2]).height) < 20_000 ? [x[0], x[1], x[2]] : undefined;
    }
  }
  return undefined;
}
