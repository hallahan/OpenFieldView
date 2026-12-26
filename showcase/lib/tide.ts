// Tides: the real record of a NOAA gauge, the level behind a narrows that
// holds the tide back, and tidal datums from a month of levels compared with
// a gauge that has a long record.

import { cachedJson } from './fetch.ts';

/** A water level: local time as the gauge gives it (2026-06-10 09:06), and feet. */
export interface Level {
  t: string;
  z: number;
}

const minutesOf = (t: string) => Date.parse(`${t.replace(' ', 'T').slice(0, 16)}Z`) / 60_000;

/** Six-minute water levels of a NOAA station, feet above its mean lower low water, local time. Dates are 20260610, at most a month apart. */
export async function noaaLevels(station: string, from: string, to: string): Promise<Level[]> {
  const q = new URLSearchParams({ station, product: 'water_level', datum: 'MLLW', units: 'english', time_zone: 'lst_ldt', begin_date: from, end_date: to, format: 'json', application: 'field-book-scout' });
  const got = await cachedJson<{ data?: { t: string; v: string }[]; error?: { message: string } }>(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?${q}`);
  if (!got.data) throw new Error(`Station ${station}: ${got.error?.message ?? 'no data'}`);
  return got.data.filter((d) => d.v !== '').map((d) => ({ t: d.t, z: Number(d.v) }));
}

/** The level at a time, between the readings on either side. */
export function levelAt(series: Level[], t: string): number {
  const at = minutesOf(t) + (t.length > 16 ? Number(t.slice(17, 19)) / 60 : 0);
  const first = minutesOf(series[0].t);
  let i = Math.min(series.length - 2, Math.max(0, Math.floor((at - first) / 6)));
  while (i > 0 && minutesOf(series[i].t) > at) i--;
  while (i < series.length - 2 && minutesOf(series[i + 1].t) < at) i++;
  const [a, b] = [minutesOf(series[i].t), minutesOf(series[i + 1].t)];
  const f = Math.min(1, Math.max(0, (at - a) / (b - a)));
  return series[i].z + (series[i + 1].z - series[i].z) * f;
}

/**
 * The level behind a narrows. Water runs through it with the square root of
 * the difference in level, and faster when it is deep: `rate` is feet an hour
 * for a foot of difference at `middle`, and `deep` how much more of that there
 * is for each foot the water stands higher. High and low water come later
 * inside than outside, and the range is smaller.
 */
export function behindNarrows(outside: Level[], o: { rate: number; deep: number; middle: number }): Level[] {
  let z = outside[0].z;
  return outside.map((now, i) => {
    if (i) {
      const before = outside[i - 1];
      const hours = (minutesOf(now.t) - minutesOf(before.t)) / 60;
      const steps = Math.max(1, Math.round(hours * 100));
      for (let k = 0; k < steps; k++) {
        const out = before.z + ((now.z - before.z) * k) / steps;
        const head = out - z;
        const flow = o.rate * Math.max(0.05, 1 + o.deep * (Math.max(out, z) - o.middle)) * Math.sign(head) * Math.sqrt(Math.abs(head));
        z += (flow * hours) / steps;
      }
    }
    return { t: now.t, z };
  });
}

export interface Turn extends Level {
  high: boolean;
}

/** High and low waters: each the top or bottom of a curve through the readings near it. */
export function turnsOf(series: Level[]): Turn[] {
  const near = 25;
  const out: Turn[] = [];
  for (let i = near; i < series.length - near; i++) {
    const around = series.slice(i - near, i + near + 1).map((l) => l.z);
    const high = series[i].z === Math.max(...around);
    if (!high && series[i].z !== Math.min(...around)) continue;
    if (out.length && minutesOf(series[i].t) - minutesOf(out[out.length - 1].t) < 150) continue;
    // A parabola through the hour around it takes the ripple out.
    let [s0, s2, s4, y0, y1, y2] = [0, 0, 0, 0, 0, 0];
    for (let k = -6; k <= 6; k++) {
      const z = series[i + k].z;
      s0 += 1;
      s2 += k * k;
      s4 += k ** 4;
      y0 += z;
      y1 += z * k;
      y2 += z * k * k;
    }
    const c = (y2 * s0 - y0 * s2) / (s4 * s0 - s2 * s2);
    const a = (y0 - c * s2) / s0;
    const b = y1 / s2;
    const top = Math.max(-6, Math.min(6, -b / (2 * c)));
    const at = new Date((minutesOf(series[i].t) + top * 6) * 60_000).toISOString();
    out.push({ t: `${at.slice(0, 10)} ${at.slice(11, 16)}`, z: a + b * top + c * top * top, high });
  }
  return out;
}

export interface Datums {
  mhhw: number;
  mhw: number;
  mtl: number;
  mlw: number;
  mllw: number;
  highs: number;
  lows: number;
}

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/** The means of a stretch of record. The higher of each two highs in a row makes the higher high water, and the same for the lows. */
export function meansOf(turns: Turn[]): Datums {
  const [highs, lows] = [turns.filter((x) => x.high).map((x) => x.z), turns.filter((x) => !x.high).map((x) => x.z)];
  const pairs = (list: number[], pick: (a: number, b: number) => number) => mean(Array.from({ length: Math.floor(list.length / 2) }, (_, i) => pick(list[2 * i], list[2 * i + 1])));
  const [mhw, mlw] = [mean(highs), mean(lows)];
  return { mhhw: pairs(highs, Math.max), mhw, mtl: (mhw + mlw) / 2, mlw, mllw: pairs(lows, Math.min), highs: highs.length, lows: lows.length };
}

/**
 * Datums of a gauge with a month of record, by simultaneous comparison with
 * one whose datums are known: the modified range ratio method, used on the
 * East Coast, where the two tides of a day are much alike.
 */
export function compared(short: Datums, control: Datums, accepted: Omit<Datums, 'highs' | 'lows'>): Omit<Datums, 'highs' | 'lows'> {
  const mtl = short.mtl + (accepted.mtl - control.mtl);
  const range = ((short.mhw - short.mlw) * (accepted.mhw - accepted.mlw)) / (control.mhw - control.mlw);
  const daily = (d: Pick<Datums, 'mhhw' | 'mllw'>) => (d.mhhw + d.mllw) / 2;
  const dtl = daily(short) + (daily(accepted) - daily(control));
  const great = ((short.mhhw - short.mllw) * (accepted.mhhw - accepted.mllw)) / (control.mhhw - control.mllw);
  return { mhhw: dtl + great / 2, mhw: mtl + range / 2, mtl, mlw: mtl - range / 2, mllw: dtl - great / 2 };
}
