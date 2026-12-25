// Finding painted lines and the edges of things on the aerial photo, along
// a rough line someone picked: the centerline stripe, the edge lines, a
// concrete deck. What comes back is on the job's grid.

import type { Grid } from './geo.ts';
import type { Picture } from './image.ts';
import { along, lengthOf, side, spline, thin, type Line } from './poly.ts';
import type { Site } from './site.ts';

export type Paint = 'yellow' | 'white';
type Rgb = [number, number, number];

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const mean = (c: Rgb) => (c[0] + c[1] + c[2]) / 3;
const chroma = (c: Rgb) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);

/** Colors across a line at a distance along it, from left to right. */
export function across(site: Site, pic: Picture, line: Line, s: number, from: number, to: number, step = 0.1): { o: number; rgb: Rgb }[] {
  const a = along(line, s);
  const out: { o: number; rgb: Rgb }[] = [];
  for (let o = from; o <= to + 1e-9; o += step) {
    const w = site.toWgs(side(a.p, a.az, o));
    const rgb = pic.rgb(w.lat, w.lon);
    if (rgb) out.push({ o, rgb });
  }
  return out;
}

const score = (paint: Paint, c: Rgb, pavement: number) => (paint === 'yellow' ? Math.min(c[0], c[1]) - c[2] - 12 : Math.min(c[0], c[1], c[2]) - pavement - 22 - 2 * chroma(c));

/**
 * Where a painted stripe is, as offsets from a line: at each step along it
 * the strongest paint within `window` of where the stripe is expected, that
 * has pavement beside it. Stretches without paint (a broken line, a worn
 * one, a car on it) are filled from their neighbors. The expected place
 * follows what was found.
 */
export function stripeOffsets(site: Site, pic: Picture, line: Line, o: { paint: Paint; near: number; window: number; every?: number; from?: number; to?: number; follow?: boolean }): (s: number) => number {
  const every = o.every ?? 1;
  const [from, to] = [o.from ?? 0, o.to ?? lengthOf(line)];
  const found: { s: number; o: number }[] = [];
  let expect = o.near;
  const step = 0.06;
  const reach = (d: number) => Math.round(d / step);
  for (let s = from; s <= to; s += every) {
    const row = across(site, pic, line, s, expect - o.window - 1.5, expect + o.window + 1.5, step);
    if (row.length < 20) continue;
    const gray = row.filter((x) => chroma(x.rgb) < 26).map((x) => mean(x.rgb));
    if (gray.length < row.length * 0.25) continue;
    const pavement = median(gray);
    const v = row.map((x) => Math.max(0, score(o.paint, x.rgb, pavement)));
    const isPavement = (i: number) => !!row[i] && chroma(row[i].rgb) < 30 && Math.abs(mean(row[i].rgb) - pavement) < 38;
    const taken = new Set<number>();
    let at: number | undefined;
    for (let attempt = 0; attempt < 3 && at === undefined; attempt++) {
      let [best, bi] = [0, -1];
      for (let i = 2; i < row.length - 2; i++) {
        if (taken.has(i) || Math.abs(row[i].o - expect) > o.window) continue;
        const m = (v[i - 2] + v[i - 1] + v[i] + v[i + 1] + v[i + 2]) / 5;
        if (m > best) [best, bi] = [m, i];
      }
      if (bi < 0 || best < (o.paint === 'yellow' ? 9 : 10)) break;
      const sides = [-1, 1].map((sign) => {
        let n = 0;
        for (let k = reach(0.6); k <= reach(1.3); k++) if (isPavement(bi + sign * k)) n++;
        return n / (reach(1.3) - reach(0.6) + 1);
      });
      // A centerline has pavement on both sides; an edge line may have gravel outside it.
      if (Math.max(...sides) >= 0.6 && (o.paint === 'white' || Math.min(...sides) >= 0.6)) {
        let [sum, weight] = [0, 0];
        for (let i = Math.max(0, bi - reach(0.35)); i <= Math.min(row.length - 1, bi + reach(0.35)); i++) {
          sum += v[i] * row[i].o;
          weight += v[i];
        }
        at = sum / weight;
      } else for (let i = bi - reach(0.5); i <= bi + reach(0.5); i++) taken.add(i);
    }
    if (at === undefined) continue;
    found.push({ s, o: at });
    if (o.follow !== false) expect += 0.5 * (at - expect);
  }
  if (found.length < 3) throw new Error(`No ${o.paint} stripe found near offset ${o.near}`);
  // Drop what stands away from its neighbors, then smooth.
  const kept = found.filter((f, i) => Math.abs(f.o - median(found.slice(Math.max(0, i - 6), i + 7).map((x) => x.o))) < 0.3);
  const smoothed = kept.map((f, i) => {
    const near = kept.slice(Math.max(0, i - 4), i + 5).filter((x) => Math.abs(x.s - f.s) <= 8);
    return { s: f.s, o: near.reduce((t, x) => t + x.o, 0) / near.length };
  });
  return (s: number) => {
    if (s <= smoothed[0].s) return smoothed[0].o;
    const last = smoothed[smoothed.length - 1];
    if (s >= last.s) return last.o;
    let i = 0;
    while (smoothed[i + 1].s < s) i++;
    const [a, b] = [smoothed[i], smoothed[i + 1]];
    return a.o + ((b.o - a.o) * (s - a.s)) / (b.s - a.s);
  };
}

/**
 * Where the paved or graveled surface ends, as offsets from a line: going
 * outward from a place on the pavement, the first stretch that is neither
 * pavement nor the lighter gray of an old shoulder or a gravel lot. A parked
 * car or a shadow ends the surface early at one place and never late, so
 * along the road the answer is taken from the places that reach furthest.
 */
export function pavementEdge(site: Site, pic: Picture, line: Line, o: { start: (s: number) => number; dir: 1 | -1; max: number; from?: number; to?: number; every?: number; share?: number }): (s: number) => number {
  const every = o.every ?? 1;
  const [from, to] = [o.from ?? 0, o.to ?? lengthOf(line)];
  const step = 0.06;
  const found: { s: number; o: number }[] = [];
  for (let s = from; s <= to; s += every) {
    const start = o.start(s);
    const row = o.dir > 0 ? across(site, pic, line, s, start, start + o.max, step) : across(site, pic, line, s, start - o.max, start, step).reverse();
    if (row.length < 12) continue;
    const ref = median(row.slice(2, 10).map((x) => mean(x.rgb)));
    const off = (x: { rgb: Rgb }) => chroma(x.rgb) > 24 || mean(x.rgb) < ref - 28 || mean(x.rgb) > Math.max(186, ref + 62);
    const need = Math.round(0.6 / step);
    let run = 0;
    let edge: number | undefined;
    for (let i = 4; i < row.length; i++) {
      run = off(row[i]) ? run + 1 : 0;
      if (run >= need) {
        edge = row[i - need + 1].o;
        break;
      }
    }
    found.push({ s, o: edge ?? row[row.length - 1].o });
  }
  if (found.length < 3) throw new Error('No pavement edge found');
  const share = o.share ?? 0.72;
  const far = (v: number[]) => {
    const sorted = [...v].sort((a, b) => (a - b) * o.dir);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
  };
  const taken = found.map((f, i) => ({ s: f.s, o: far(found.slice(Math.max(0, i - 9), i + 10).map((x) => x.o)) }));
  const eased = taken.map((f, i) => {
    const near = taken.slice(Math.max(0, i - 5), i + 6);
    return { s: f.s, o: near.reduce((t, x) => t + x.o, 0) / near.length };
  });
  return (s: number) => {
    if (s <= eased[0].s) return eased[0].o;
    const last = eased[eased.length - 1];
    if (s >= last.s) return last.o;
    let i = 0;
    while (eased[i + 1].s < s) i++;
    const [a, b] = [eased[i], eased[i + 1]];
    return a.o + ((b.o - a.o) * (s - a.s)) / (b.s - a.s);
  };
}

/** A rough line moved onto the stripe it follows, and made smooth. */
export function onStripe(site: Site, pic: Picture, rough: Line, o: { paint?: Paint; window?: number; passes?: number } = {}): Line {
  let line = spline(rough, 1);
  for (let pass = 0; pass < (o.passes ?? 2); pass++) {
    const off = stripeOffsets(site, pic, line, { paint: o.paint ?? 'yellow', near: 0, window: pass ? 1.2 : (o.window ?? 6) });
    const moved: Grid[] = [];
    for (let s = 0; s <= lengthOf(line); s += 2) {
      const a = along(line, s);
      moved.push(side(a.p, a.az, off(s)));
    }
    line = spline(thin(moved, 0.05), 1);
  }
  return line;
}

/** Stretches along a line where the photo is as bright as bare concrete: a bridge deck in an asphalt road. */
export function brightRuns(site: Site, pic: Picture, line: Line, o: { offsets?: number[]; level?: number; min?: number } = {}): [number, number][] {
  const offsets = o.offsets ?? [-2.4, -1.8, -1.2, 1.2, 1.8, 2.4];
  const runs: [number, number][] = [];
  let start: number | undefined;
  const total = lengthOf(line);
  for (let s = 0; s <= total; s += 0.25) {
    const a = along(line, s);
    const v = median(
      offsets.map((off) => {
        const w = site.toWgs(side(a.p, a.az, off));
        const c = pic.rgb(w.lat, w.lon);
        return c ? mean(c) : NaN;
      }),
    );
    const bright = v > (o.level ?? 150);
    if (bright && start === undefined) start = s;
    if ((!bright || s + 0.25 > total) && start !== undefined) {
      if (s - start >= (o.min ?? 8)) runs.push([start, s]);
      start = undefined;
    }
  }
  return runs;
}
