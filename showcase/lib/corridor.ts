// A road as it is built: a centerline, a grade line along it, and the
// pavement falling away from the crown. The ground beyond the pavement is
// whatever the elevation model says is there.

import type { Grid } from './geo.ts';
import { along, lengthOf, project, resample, side, type Line } from './poly.ts';
import { profile, slopeBreaks, smoothValues, type SlopeBreak } from './terrain.ts';

export interface CorridorOptions {
  /** Ground elevation at a position. */
  ground: (p: Grid) => number;
  /** Fall of the pavement away from the crown, as a ratio. */
  crossSlope?: number;
  /** Distance along the road the grade line is smoothed over, meters. */
  smooth?: number;
  /** Stretches where the road is carried over the ground: the grade line runs straight between their ends. */
  bridges?: [number, number][];
  /** crown: an even fall from a smoothed grade line, for a coarse elevation model. dem (the default): the elevation model itself, smoothed along the road. */
  model?: 'dem' | 'crown';
}

export class Corridor {
  readonly cl: Line;
  readonly length: number;
  private grade: number[];
  private step = 1;
  private o: CorridorOptions;

  /** The centerline runs in the direction of stationing: right of it is positive. */
  constructor(centerline: Line, o: CorridorOptions) {
    this.o = o;
    this.cl = resample(centerline, this.step);
    this.length = lengthOf(this.cl);
    this.step = this.length / (this.cl.length - 1);
    const raw = this.cl.map((p) => o.ground(p));
    for (const [a, b] of o.bridges ?? []) {
      // The elevation model has the ground under a bridge: its deck is the road on either side, joined.
      const [i0, i1] = [Math.max(0, Math.floor((a - 6) / this.step)), Math.min(raw.length - 1, Math.ceil((b + 6) / this.step))];
      for (let i = i0; i <= i1; i++) raw[i] = raw[i0] + ((raw[i1] - raw[i0]) * (i - i0)) / Math.max(1, i1 - i0);
    }
    this.grade = smoothValues(raw, Math.round((o.smooth ?? 12) / this.step));
  }

  /** Position and direction at a distance along the road. */
  at(s: number): { p: Grid; az: number } {
    return along(this.cl, s);
  }
  /** A place by distance along and offset to the right. */
  pt(s: number, right: number): Grid {
    const a = this.at(s);
    return side(a.p, a.az, right);
  }
  /** Distance along and offset of a place. */
  sOf(p: Grid): { s: number; o: number } {
    return project(this.cl, p);
  }
  /** Elevation of the grade line at a distance along. */
  zc(s: number): number {
    const x = Math.min(Math.max(s / this.step, 0), this.grade.length - 1);
    const i = Math.min(Math.floor(x), this.grade.length - 2);
    return this.grade[i] + (this.grade[i + 1] - this.grade[i]) * (x - i);
  }
  /** How far past each end of a bridge the elevation model is not to be trusted for the road, meters. */
  private static readonly PAST = 5;

  /** The elevation model at an offset, averaged a little along the road: pavement is smoother than lidar. */
  private demAlong(s: number, right: number): number {
    let [lo, hi] = [0, this.length];
    for (const [a, b] of this.o.bridges ?? []) {
      if (s <= a - Corridor.PAST) hi = Math.min(hi, a - Corridor.PAST);
      if (s >= b + Corridor.PAST) lo = Math.max(lo, b + Corridor.PAST);
    }
    let [sum, n] = [0, 0];
    for (const k of [-3, -1.5, 0, 1.5, 3]) {
      const z = this.o.ground(this.pt(Math.min(hi, Math.max(lo, s + k)), right));
      if (!Number.isFinite(z)) continue;
      sum += z;
      n++;
    }
    return sum / n;
  }

  /** Elevation of a bridge deck: straight between the road at its two ends, falling away from the crown. */
  private deck(a: number, b: number, s: number, right: number): number {
    const [A, B] = [a - Corridor.PAST, b + Corridor.PAST];
    const t = Math.min(1, Math.max(0, (s - A) / (B - A)));
    const crown = this.demAlong(A, 0) * (1 - t) + this.demAlong(B, 0) * t;
    return crown - Math.abs(right) * (this.o.crossSlope ?? 0.02);
  }

  /** Whether a distance along the road is on a bridge. */
  onBridge(s: number): boolean {
    return (this.o.bridges ?? []).some(([a, b]) => s >= a && s <= b);
  }

  /** Elevation of the pavement at an offset from the centerline. */
  zPave(s: number, right: number): number {
    if (this.o.model === 'crown') return this.zc(s) - Math.abs(right) * (this.o.crossSlope ?? 0.02);
    const dem = this.demAlong(s, right);
    for (const [a, b] of this.o.bridges ?? []) {
      const [A, B] = [a - Corridor.PAST, b + Corridor.PAST];
      if (s >= A && s <= B) return this.deck(a, b, s, right);
      // The road meets the deck over a few meters, not at a step.
      if (s > A - 8 && s < A) return this.deck(a, b, A, right) + ((dem - this.deck(a, b, A, right)) * (A - s)) / 8;
      if (s > B && s < B + 8) return this.deck(a, b, B, right) + ((dem - this.deck(a, b, B, right)) * (s - B)) / 8;
    }
    return dem;
  }
  /** Pavement elevation at a grid position. */
  zAt = (p: Grid): number => {
    const { s, o } = this.sOf(p);
    return this.zPave(s, o);
  };

  /** A line along the road at an offset, which may change along it. */
  line(right: number | ((s: number) => number), from = 0, to = this.length, step = 2): Line {
    const out: Line = [];
    const n = Math.max(1, Math.round(Math.abs(to - from) / step));
    for (let i = 0; i <= n; i++) {
      const s = from + ((to - from) * i) / n;
      out.push(this.pt(s, typeof right === 'number' ? right : right(s)));
    }
    return out;
  }

  /**
   * The breaks in the ground beside the road, looking out from an offset on
   * one side: where the fill slope starts and where it meets the ground.
   * Returns runs of tops and toes that carry on from section to section. A
   * section that disagrees with its neighbors is a bush or a boulder in the
   * elevation model, and is put back in line with them.
   */
  sideBreaks(o: { from: number; to: number; start: number | ((s: number) => number); reach: number; sideSign: 1 | -1; every?: number; steep?: number }): { tops: Line[]; toes: Line[] } {
    const every = o.every ?? 4;
    type Section = { s: number; top: number; toe: number };
    const runs: Section[][] = [[]];
    for (let s = o.from; s <= o.to; s += every) {
      const a = this.at(s);
      const start = typeof o.start === 'number' ? o.start : o.start(s);
      const origin = side(a.p, a.az, start * o.sideSign);
      const breaks: SlopeBreak[] = slopeBreaks(profile(this.o.ground, origin, a.az + 90 * o.sideSign, o.reach, 0.5), { steep: o.steep ?? 0.28 });
      // The first slope out from the road is its own; what lies beyond is another feature.
      const top = breaks.find((b) => b.kind === 'top' && b.grade < 0);
      const toe = top ? breaks.find((b) => b.kind === 'toe' && b.d > top.d) : undefined;
      if (!top || !toe) {
        if (runs[runs.length - 1].length) runs.push([]);
        continue;
      }
      runs[runs.length - 1].push({ s, top: start + top.d, toe: start + toe.d });
    }
    const med = (v: number[]) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)];
    const out = { tops: [] as Line[], toes: [] as Line[] };
    for (const run of runs) {
      for (const key of ['top', 'toe'] as const) {
        const filtered = run.map((x, i) => ({ s: x.s, o: med(run.slice(Math.max(0, i - 2), i + 3).map((y) => y[key])) }));
        // A jump from one section to the next is two different slopes.
        const pieces: { s: number; o: number }[][] = [[]];
        filtered.forEach((x, i) => {
          if (i && Math.abs(x.o - filtered[i - 1].o) > 2.2) pieces.push([]);
          pieces[pieces.length - 1].push(x);
        });
        for (const piece of pieces) {
          if (piece.length < 5) continue;
          const eased = piece.map((x, i) => {
            const near = piece.slice(Math.max(0, i - 1), i + 2);
            return { s: x.s, o: near.reduce((t, y) => t + y.o, 0) / near.length };
          });
          (key === 'top' ? out.tops : out.toes).push(eased.map((x) => this.pt(x.s, x.o * o.sideSign)));
        }
      }
    }
    return out;
  }
}
