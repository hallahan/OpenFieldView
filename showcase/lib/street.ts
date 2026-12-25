// Curbs, gutters and walks. They are too small for an elevation model to
// show, so a street is built up from what the model does have: the pavement
// a couple of meters out from the curb. The gutter is put where the pavement
// runs down to it, the curb's top is a curb's height above that, and the walk
// behind falls gently to the curb. Where the curb is cut down, for a ramp or
// a driveway, the walk comes down to it.

import { RAD, azimuth, dist, polar, type Grid } from './geo.ts';
import { along, arc, lengthOf, project, resample, side, stationsOf, type Line } from './poly.ts';
import { smoothValues } from './terrain.ts';

/** A place where the curb is cut down. */
export interface CurbCut {
  /** A place at or near the middle of it. */
  at: Grid;
  /** Half the length of the part cut all the way down, meters. */
  half: number;
  /** How long the curb takes to come back up at each end, meters: one length, or one for each end in the line's direction. */
  taper?: number | [number, number];
  /** What is left of the curb's height where it is cut down, meters. */
  lip?: number;
  /** How far back the walk takes to come up to its own level, meters. */
  run?: number;
}

export interface CurbOptions {
  /** Which side of the line the street is on: 1 right, -1 left. */
  street: 1 | -1;
  /** How wide the walk behind it is, meters, by distance along the curb. */
  walk: number | ((s: number) => number);
  /** Sets where along the curb its height is a little more or less. */
  phase?: number;
  /** The curb's usual height, meters. */
  height?: number;
  cuts?: CurbCut[];
  /** How far out from the curb the elevation model is taken as the pavement, meters. */
  out?: number;
  /** How much the walk falls toward the curb: 0.015 is 1.5 percent. */
  fall?: number;
}

export interface Curb {
  /** The face of the curb at its top. */
  tc: Line;
  street: 1 | -1;
  length: number;
  out: number;
  walk(s: number): number;
  /** The gutter's flowline. */
  flow(s: number): number;
  /** The walk's level right behind the curb, were the curb not cut down. */
  base(s: number): number;
  /** The top of the curb as it is. */
  top(s: number): number;
  /** How far back the walk takes to come up from a cut, here. */
  run(s: number): number;
  /** How much the walk falls toward the curb. */
  fall: number;
  /** Where along the curb its top changes grade: the ends of each cut and of its tapers. */
  breaks: number[];
}

/** Two straight curbs joined by a curb return: `a`, the round, `b`. The straights meet at `pi`. */
export function curbReturn(a: Grid, pi: Grid, b: Grid, radius: number, step = 0.6): Line {
  const [azIn, azOut] = [azimuth(a, pi), azimuth(pi, b)];
  let turn = azOut - azIn;
  while (turn > 180) turn -= 360;
  while (turn <= -180) turn += 360;
  const tangent = radius * Math.tan((Math.abs(turn) / 2) * RAD);
  const right = turn > 0;
  const begin = polar(pi, azIn + 180, tangent);
  const center = polar(begin, azIn + (right ? 90 : -90), radius);
  const round = arc(center, radius, azimuth(center, begin), azimuth(center, polar(pi, azOut, tangent)), step, right);
  return [a, ...round, b];
}

export function makeCurb(tc: Line, dem: (p: Grid) => number, o: CurbOptions): Curb {
  const out = o.out ?? 2.2;
  const pts = resample(tc, 1);
  const st = stationsOf(pts);
  const zs = smoothValues(
    pts.map((_, i) => {
      const a = along(pts, st[i]);
      // Down the pavement's cross fall to the lip, and down the gutter pan to the flowline.
      return dem(side(a.p, a.az, o.street * out)) - 0.03 - 0.02 * (out - 0.61);
    }),
    9,
  );
  const flow = (s: number) => {
    let i = 0;
    while (i < st.length - 2 && st[i + 1] < s) i++;
    const f = Math.max(0, Math.min(1, (s - st[i]) / (st[i + 1] - st[i])));
    return zs[i] * (1 - f) + zs[i + 1] * f;
  };
  const usual = o.height ?? 0.15;
  const height = (s: number) => usual - 0.002 + 0.011 * Math.sin(s / 13 + (o.phase ?? 0));
  const cuts = (o.cuts ?? []).map((c) => {
    const taper = c.taper ?? 1.5;
    return { s: project(tc, c.at).s, half: c.half, taper: typeof taper === 'number' ? ([taper, taper] as [number, number]) : taper, lip: c.lip ?? 0.012, run: c.run ?? 1.5 };
  });
  /** How much of the curb is left here: 1 where it stands whole, and the cut it is nearest. */
  const left = (s: number) => {
    let best = { keep: 1, lip: 0, run: 1.5 };
    for (const c of cuts) {
      const keep = Math.max(0, Math.min(1, (Math.abs(s - c.s) - c.half) / c.taper[s < c.s ? 0 : 1]));
      if (keep < best.keep) best = { keep, lip: c.lip, run: c.run };
    }
    return best;
  };
  const walk = typeof o.walk === 'number' ? () => o.walk as number : o.walk;
  return {
    tc,
    street: o.street,
    length: lengthOf(tc),
    out,
    walk,
    fall: o.fall ?? 0.015,
    breaks: cuts.flatMap((c) => [c.s - c.half - c.taper[0], c.s - c.half, c.s + c.half, c.s + c.half + c.taper[1]]).filter((s) => s > 0 && s < lengthOf(tc)),
    flow,
    base: (s) => flow(s) + height(s),
    top: (s) => {
      const l = left(s);
      return flow(s) + l.lip + (height(s) - l.lip) * l.keep;
    },
    run: (s) => left(s).run,
  };
}

const mix = (a: number, b: number, w: number) => a + (b - a) * Math.max(0, Math.min(1, w));

/**
 * The ground of a street with these curbs: gutter, curb and walk beside each
 * curb, and the elevation model everywhere else.
 */
export function streetGround(curbs: Curb[], dem: (p: Grid) => number): (p: Grid) => number {
  return (p) => {
    const model = dem(p);
    let best: { d: number; z: number } | undefined;
    for (const c of curbs) {
      const q = project(c.tc, p);
      const d = q.o * c.street;
      if ((q.s < 0.05 || q.s > c.length - 0.05) && Math.abs(d) > 1) continue;
      const wide = c.walk(q.s);
      if (d > c.out + 1.5 || d < -wide - 1) continue;
      const f = c.flow(q.s);
      let z: number;
      if (d >= 0.15) z = mix(d <= 0.61 ? f + (0.03 * (d - 0.15)) / 0.46 : f + 0.03 + 0.02 * (d - 0.61), model, (d - c.out) / 1.5);
      else if (d >= 0) z = f;
      else {
        // The walk rises from a cut-down curb to its own level, and falls a little toward the street.
        const level = c.top(q.s) + (c.base(q.s) - c.top(q.s)) * Math.min(1, -d / c.run(q.s)) + c.fall * -d;
        z = mix(level, model, -d - wide);
      }
      if (!best || Math.abs(d) < best.d) best = { d: Math.abs(d), z };
    }
    return best ? best.z : model;
  };
}

/** How far a place is behind a curb, and where along it: negative in the street. */
export function behind(c: Curb, p: Grid): { s: number; back: number } {
  const q = project(c.tc, p);
  return { s: q.s, back: -q.o * c.street };
}

/** A place by its distance along a curb and its distance behind the curb's face. */
export function fromCurb(c: Curb, s: number, back: number): Grid {
  const a = along(c.tc, Math.max(0, Math.min(c.length, s)));
  const ahead = s < 0 ? s : s > c.length ? s - c.length : 0;
  return side(a.p, a.az, -c.street * back, ahead);
}

/** Straight distance between two places, for a report. */
export const apart = (a: Grid, b: Grid) => dist(a, b);
