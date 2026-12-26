// Lines and outlines on the job's grid: the plain geometry a scene is
// drawn with before anyone measures it.

import { RAD, dist, type Grid } from './geo.ts';
import type { Rng } from './rng.ts';

export type Line = Grid[];

export const lengthOf = (line: Line) => line.reduce((s, p, i) => (i ? s + Math.hypot(p.n - line[i - 1].n, p.e - line[i - 1].e) : 0), 0);

/** Distance along the line at each of its points. */
export function stationsOf(line: Line): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + Math.hypot(line[i].n - line[i - 1].n, line[i].e - line[i - 1].e));
  return out;
}

const azOf = (a: Grid, b: Grid) => ((Math.atan2(b.e - a.e, b.n - a.n) / RAD) % 360 + 360) % 360;

/** The position and direction at a distance along the line. */
export function along(line: Line, s: number): { p: Grid; az: number } {
  const st = stationsOf(line);
  const total = st[st.length - 1];
  const d = Math.min(Math.max(s, 0), total);
  let i = 1;
  while (i < line.length - 1 && st[i] < d) i++;
  const [a, b] = [line[i - 1], line[i]];
  const seg = st[i] - st[i - 1] || 1;
  const t = (d - st[i - 1]) / seg;
  // Past either end the line carries straight on.
  const over = s - d;
  const az = azOf(a, b);
  return { p: { n: a.n + (b.n - a.n) * t + over * Math.cos(az * RAD), e: a.e + (b.e - a.e) * t + over * Math.sin(az * RAD) }, az };
}

/** A point to the side of a position: right of the direction is positive. */
export const side = (p: Grid, az: number, right: number, ahead = 0): Grid => ({
  n: p.n + ahead * Math.cos(az * RAD) - right * Math.sin(az * RAD),
  e: p.e + ahead * Math.sin(az * RAD) + right * Math.cos(az * RAD),
});

/** The part of a line between two distances along it. */
export function part(line: Line, from: number, to: number): Line {
  const st = stationsOf(line);
  const total = st[st.length - 1];
  const [a, b] = [Math.max(0, Math.min(from, to)), Math.min(total, Math.max(from, to))];
  const out: Line = [along(line, a).p];
  for (let i = 0; i < line.length; i++) if (st[i] > a + 1e-6 && st[i] < b - 1e-6) out.push(line[i]);
  out.push(along(line, b).p);
  return from > to ? out.reverse() : out;
}

/** Points at an even spacing along a line, both ends kept. */
export function resample(line: Line, spacing: number): Line {
  const total = lengthOf(line);
  const n = Math.max(1, Math.round(total / spacing));
  return Array.from({ length: n + 1 }, (_, i) => along(line, (total * i) / n).p);
}

/** Round the corners of a coarse line, as a road or a bank really runs. */
export function smooth(line: Line, passes = 2, closed = false): Line {
  let out = line;
  for (let k = 0; k < passes; k++) {
    const next: Line = closed ? [] : [out[0]];
    const n = out.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b] = [out[i], out[(i + 1) % n]];
      next.push({ n: a.n * 0.75 + b.n * 0.25, e: a.e * 0.75 + b.e * 0.25 }, { n: a.n * 0.25 + b.n * 0.75, e: a.e * 0.25 + b.e * 0.75 });
    }
    if (!closed) next.push(out[n - 1]);
    out = next;
  }
  return out;
}

/** A smooth curve through every point of a line (Catmull-Rom), at about `spacing`. */
export function spline(line: Line, spacing = 1): Line {
  if (line.length < 3) return resample(line, spacing);
  const out: Line = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [p0, p1, p2, p3] = [line[Math.max(0, i - 1)], line[i], line[i + 1], line[Math.min(line.length - 1, i + 2)]];
    const steps = Math.max(1, Math.round(Math.hypot(p2.n - p1.n, p2.e - p1.e) / spacing));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
      out.push({ n: f(p0.n, p1.n, p2.n, p3.n), e: f(p0.e, p1.e, p2.e, p3.e) });
    }
  }
  out.push(line[line.length - 1]);
  return out;
}

/** A copy of the line to one side: right of its direction is positive. */
export function offset(line: Line, right: number | ((s: number) => number), closed = false): Line {
  const st = stationsOf(line);
  const n = line.length;
  const out: Line = [];
  for (let i = 0; i < n; i++) {
    const prev = closed ? line[(i - 1 + n) % n] : line[Math.max(0, i - 1)];
    const next = closed ? line[(i + 1) % n] : line[Math.min(n - 1, i + 1)];
    const here = line[i];
    const a1 = prev === here ? azOf(here, next) : azOf(prev, here);
    const a2 = next === here ? a1 : azOf(here, next);
    let turn = a2 - a1;
    if (turn > 180) turn -= 360;
    if (turn < -180) turn += 360;
    const az = a1 + turn / 2;
    const d = typeof right === 'number' ? right : right(st[i]);
    // Keep the width on both legs of a corner, without a spike on a sharp one.
    const miter = Math.min(3, 1 / Math.max(0.2, Math.cos((turn / 2) * RAD)));
    out.push(side(here, az, d * miter));
  }
  return out;
}

/** The nearest place on a line to a point: distance along, and offset (right positive). */
export function project(line: Line, p: Grid): { s: number; o: number; i: number } {
  let best = { s: 0, o: Infinity, i: 0 };
  let run = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const [dn, de] = [b.n - a.n, b.e - a.e];
    const len2 = dn * dn + de * de;
    const len = Math.sqrt(len2);
    const t = len2 ? Math.max(0, Math.min(1, ((p.n - a.n) * dn + (p.e - a.e) * de) / len2)) : 0;
    const [qn, qe] = [a.n + dn * t, a.e + de * t];
    const d = Math.hypot(p.n - qn, p.e - qe);
    if (d < Math.abs(best.o)) {
      const cross = dn * (p.e - a.e) - de * (p.n - a.n);
      best = { s: run + len * t, o: cross >= 0 ? d : -d, i };
    }
    run += len;
  }
  return best;
}

/** Where two lines cross. */
export function crossings(a: Line, b: Line): { p: Grid; sa: number; sb: number }[] {
  const out: { p: Grid; sa: number; sb: number }[] = [];
  const [sa, sb] = [stationsOf(a), stationsOf(b)];
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      const [p, r] = [a[i - 1], { n: a[i].n - a[i - 1].n, e: a[i].e - a[i - 1].e }];
      const [q, s] = [b[j - 1], { n: b[j].n - b[j - 1].n, e: b[j].e - b[j - 1].e }];
      const den = r.n * s.e - r.e * s.n;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((q.n - p.n) * s.e - (q.e - p.e) * s.n) / den;
      const u = ((q.n - p.n) * r.e - (q.e - p.e) * r.n) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      out.push({ p: { n: p.n + r.n * t, e: p.e + r.e * t }, sa: sa[i - 1] + (sa[i] - sa[i - 1]) * t, sb: sb[j - 1] + (sb[j] - sb[j - 1]) * u });
    }
  }
  return out;
}

/** Signed area of an outline, square meters: positive when it runs clockwise (north up, east right). */
export function areaOf(ring: Line): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    a += p.e * q.n - q.e * p.n;
  }
  return -a / 2;
}

export function centroid(ring: Line): Grid {
  let [n, e, a] = [0, 0, 0];
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    const w = p.e * q.n - q.e * p.n;
    a += w;
    n += (p.n + q.n) * w;
    e += (p.e + q.e) * w;
  }
  return a ? { n: n / (3 * a), e: e / (3 * a) } : ring[0];
}

export function insideRing(ring: Line, p: Grid): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if (a.n > p.n !== b.n > p.n && p.e < ((b.e - a.e) * (p.n - a.n)) / (b.n - a.n) + a.e) inside = !inside;
  }
  return inside;
}

/** An outline without its repeated closing point, and without points that add nothing. */
export function cleanRing(ring: Line, tolerance = 0.05): Line {
  let pts = ring.slice();
  if (pts.length > 1 && Math.hypot(pts[0].n - pts[pts.length - 1].n, pts[0].e - pts[pts.length - 1].e) < 0.01) pts = pts.slice(0, -1);
  return pts.filter((p, i) => {
    const [a, b] = [pts[(i - 1 + pts.length) % pts.length], pts[(i + 1) % pts.length]];
    const len = Math.hypot(b.n - a.n, b.e - a.e);
    if (!len) return true;
    return Math.abs((b.n - a.n) * (p.e - a.e) - (b.e - a.e) * (p.n - a.n)) / len > tolerance;
  });
}

/** A rectangle about a center, `length` along the azimuth and `width` across it. */
export function rectangle(center: Grid, az: number, length: number, width: number): Line {
  return [side(center, az, -width / 2, -length / 2), side(center, az, -width / 2, length / 2), side(center, az, width / 2, length / 2), side(center, az, width / 2, -length / 2)];
}

/** Points on a circular arc, from one azimuth round to another the short way or the stated way. */
export function arc(center: Grid, radius: number, fromAz: number, toAz: number, step = 1, clockwise?: boolean): Line {
  let sweep = (((toAz - fromAz) % 360) + 360) % 360;
  if (clockwise === false || (clockwise === undefined && sweep > 180)) sweep -= 360;
  const n = Math.max(1, Math.ceil((Math.abs(sweep) * RAD * radius) / step));
  return Array.from({ length: n + 1 }, (_, i) => {
    const az = fromAz + (sweep * i) / n;
    return { n: center.n + radius * Math.cos(az * RAD), e: center.e + radius * Math.sin(az * RAD) };
  });
}

/**
 * Where someone walking a line with a rod would take shots: at a steady
 * spacing on the straights, closer round bends, and at every real corner.
 */
export function shotStations(line: Line, o: { spacing: number; bend?: number; corner?: number; min?: number; rng?: Rng }): number[] {
  const st = stationsOf(line);
  const total = st[st.length - 1];
  const out = [0];
  const bend = o.bend ?? 7;
  const corner = o.corner ?? 25;
  const min = o.min ?? Math.min(1.5, o.spacing / 4);
  let turned = 0;
  let nextGap = o.spacing * (o.rng ? o.rng.uniform(0.8, 1.2) : 1);
  for (let i = 1; i < line.length - 1; i++) {
    let turn = azOf(line[i], line[i + 1]) - azOf(line[i - 1], line[i]);
    if (turn > 180) turn -= 360;
    if (turn < -180) turn += 360;
    const since = st[i] - out[out.length - 1];
    if (Math.abs(turn) >= corner) {
      // A corner is always shot, even right after another shot.
      if (since < 0.3) out.pop();
      out.push(st[i]);
      turned = 0;
      nextGap = o.spacing * (o.rng ? o.rng.uniform(0.8, 1.2) : 1);
      continue;
    }
    turned += turn;
    while (st[i] - out[out.length - 1] >= nextGap) {
      out.push(out[out.length - 1] + nextGap);
      turned = 0;
      nextGap = o.spacing * (o.rng ? o.rng.uniform(0.8, 1.2) : 1);
    }
    if (Math.abs(turned) >= bend && st[i] - out[out.length - 1] >= min) {
      out.push(st[i]);
      turned = 0;
    }
  }
  while (total - out[out.length - 1] >= nextGap * 1.4) {
    out.push(out[out.length - 1] + nextGap);
    nextGap = o.spacing * (o.rng ? o.rng.uniform(0.8, 1.2) : 1);
  }
  if (total - out[out.length - 1] < min && out.length > 1) out.pop();
  out.push(total);
  return out;
}

/**
 * Cut a line to the part inside a box or outline. Returns its pieces. With
 * `meet`, a piece runs on to the first place outside, so that two crews who
 * split a line between them both shoot the place where they meet.
 */
export function clip(line: Line, inside: (p: Grid) => boolean, step = 0.5, meet = false): Line[] {
  const dense = resample(line, step);
  const out: Line[] = [];
  let cur: Line = [];
  for (const [i, p] of dense.entries()) {
    if (inside(p)) cur.push(...(meet && !cur.length && i ? [dense[i - 1], p] : [p]));
    else if (cur.length) {
      if (meet) cur.push(p);
      if (cur.length > 1) out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Thin a dense line to the points that carry its shape. */
export function thin(line: Line, tolerance: number): Line {
  if (line.length < 3) return line.slice();
  const keep = new Array<boolean>(line.length).fill(false);
  keep[0] = keep[line.length - 1] = true;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [p, q] = [line[a], line[b]];
    const len = Math.hypot(q.n - p.n, q.e - p.e);
    let [worst, at] = [0, -1];
    for (let i = a + 1; i < b; i++) {
      // A loop ends where it starts: there is no line between its ends to be off from, only the place.
      const d = len < 1e-6 ? dist(line[i], p) : Math.abs((q.n - p.n) * (line[i].e - p.e) - (q.e - p.e) * (line[i].n - p.n)) / len;
      if (d > worst) [worst, at] = [d, i];
    }
    if (worst > tolerance && at > 0) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}
