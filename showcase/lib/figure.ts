// Figures made of straight lines and true circular arcs: right-of-way lines,
// curbs and lots as a map has them, where a curve is a radius, a delta and a
// length and not a row of short chords.

import { FT, RAD, angleDiff, azimuth, dist, polar, wrap360, type Grid } from './geo.ts';
import type { Alignment } from './alignment.ts';
import { arc as arcLine, type Line } from './poly.ts';

export type Piece = { kind: 'line'; a: Grid; b: Grid } | { kind: 'arc'; a: Grid; b: Grid; center: Grid; radius: number; /** Turning right on the way from a to b. */ cw: boolean };
export type Figure = Piece[];

export const straight = (a: Grid, b: Grid): Piece => ({ kind: 'line', a, b });
export const round = (a: Grid, b: Grid, center: Grid, cw: boolean): Piece => ({ kind: 'arc', a, b, center, radius: dist(center, a), cw });

/** The angle an arc turns through, degrees. */
export function delta(p: Piece): number {
  if (p.kind === 'line') return 0;
  const turn = angleDiff(azimuth(p.center, p.b), azimuth(p.center, p.a)) * (p.cw ? 1 : -1);
  return turn < -1e-9 ? turn + 360 : turn;
}
export const pieceLength = (p: Piece) => (p.kind === 'line' ? dist(p.a, p.b) : p.radius * delta(p) * RAD);
export const figureLength = (f: Figure) => f.reduce((s, p) => s + pieceLength(p), 0);

/** The place and direction a distance along one piece. */
function onPiece(p: Piece, d: number): { p: Grid; az: number } {
  if (p.kind === 'line') {
    const az = azimuth(p.a, p.b);
    return { p: polar(p.a, az, d), az };
  }
  const turn = (d / p.radius / RAD) * (p.cw ? 1 : -1);
  const from = azimuth(p.center, p.a) + turn;
  return { p: polar(p.center, from, p.radius), az: wrap360(from + (p.cw ? 90 : -90)) };
}
/** The place and direction a distance along a figure. */
export function onFigure(f: Figure, s: number): { p: Grid; az: number } {
  let left = s;
  for (const [i, p] of f.entries()) {
    const l = pieceLength(p);
    if (left <= l + 1e-9 || i === f.length - 1) return onPiece(p, left);
    left -= l;
  }
  throw new Error('An empty figure');
}
/** The part of a figure between two distances along it. */
export function partOf(f: Figure, from: number, to: number): Figure {
  const out: Figure = [];
  let s = 0;
  for (const p of f) {
    const l = pieceLength(p);
    const [a, b] = [Math.max(from - s, 0), Math.min(to - s, l)];
    if (b - a > 1e-6) out.push({ ...p, a: a < 1e-9 ? p.a : onPiece(p, a).p, b: l - b < 1e-9 ? p.b : onPiece(p, b).p });
    s += l;
  }
  return out;
}
export const reversed = (f: Figure): Figure => [...f].reverse().map((p) => (p.kind === 'line' ? straight(p.b, p.a) : { ...p, a: p.b, b: p.a, cw: !p.cw }));

/** The nearest place on a figure: how far along, and how far to the side (right positive). */
export function nearest(f: Figure, q: Grid): { s: number; o: number } {
  let best = { s: 0, o: Infinity };
  let s = 0;
  for (const p of f) {
    const l = pieceLength(p);
    let d: number;
    if (p.kind === 'line') {
      const az = azimuth(p.a, p.b) * RAD;
      d = (q.n - p.a.n) * Math.cos(az) + (q.e - p.a.e) * Math.sin(az);
    } else {
      const turn = angleDiff(azimuth(p.center, q), azimuth(p.center, p.a)) * (p.cw ? 1 : -1);
      // Past the end by less than half of what the arc leaves open is past its end; more is before its beginning.
      const t = turn < 0 && turn + 360 <= (delta(p) + 360) / 2 ? turn + 360 : turn;
      d = t * RAD * p.radius;
    }
    const on = onPiece(p, Math.max(0, Math.min(l, d)));
    const away = dist(on.p, q);
    if (away < Math.abs(best.o) - 1e-9) {
      const right = (q.e - on.p.e) * Math.cos(on.az * RAD) - (q.n - on.p.n) * Math.sin(on.az * RAD);
      best = { s: s + Math.max(0, Math.min(l, d)), o: right >= 0 ? away : -away };
    }
    s += l;
  }
  return best;
}

/** Where a straight line from a place in a direction first meets a figure, beyond the place itself. */
export function meets(f: Figure, from: Grid, az: number): { p: Grid; s: number; d: number } | undefined {
  const [un, ue] = [Math.cos(az * RAD), Math.sin(az * RAD)];
  let best: { p: Grid; s: number; d: number } | undefined;
  let s = 0;
  const offer = (d: number, along: number) => {
    if (d > 1e-6 && (!best || d < best.d)) best = { p: { n: from.n + un * d, e: from.e + ue * d }, s: along, d };
  };
  for (const p of f) {
    const l = pieceLength(p);
    if (p.kind === 'line') {
      const pz = azimuth(p.a, p.b) * RAD;
      const [vn, ve] = [Math.cos(pz), Math.sin(pz)];
      const cross = un * ve - ue * vn;
      if (Math.abs(cross) > 1e-9) {
        const [wn, we] = [p.a.n - from.n, p.a.e - from.e];
        const d = (wn * ve - we * vn) / cross;
        const t = (wn * ue - we * un) / cross;
        if (t >= -1e-6 && t <= l + 1e-6) offer(d, s + t);
      }
    } else {
      const [wn, we] = [from.n - p.center.n, from.e - p.center.e];
      const b = wn * un + we * ue;
      const disc = b * b - (wn * wn + we * we - p.radius * p.radius);
      if (disc >= 0)
        for (const d of [-b - Math.sqrt(disc), -b + Math.sqrt(disc)]) {
          const q = { n: from.n + un * d, e: from.e + ue * d };
          let turn = angleDiff(azimuth(p.center, q), azimuth(p.center, p.a)) * (p.cw ? 1 : -1);
          if (turn < -1e-7) turn += 360;
          if (turn <= delta(p) + 1e-7) offer(d, s + turn * RAD * p.radius);
        }
    }
    s += l;
  }
  return best;
}

/** An alignment's line moved to one side: right is positive. */
export function beside(al: Alignment, right: number, from = 0, to = al.length): Figure {
  const whole: Figure = al.pieces.map((p) => {
    if (p.kind === 'line') return straight(polar(p.start, p.az0 + 90, right), polar(p.end, p.az0 + 90, right));
    const radius = p.radius! + (p.cw ? -right : right);
    return { kind: 'arc', center: p.center!, radius, cw: !!p.cw, a: polar(p.center!, azimuth(p.center!, p.start), radius), b: polar(p.center!, azimuth(p.center!, p.end), radius) };
  });
  // Distances are along the alignment: each piece is cut in the same proportion.
  const out: Figure = [];
  al.pieces.forEach((p, i) => {
    const [a, b] = [Math.max(from - p.s0, 0) / p.length, Math.min(to - p.s0, p.length) / p.length];
    if (b - a > 1e-9) out.push(...partOf([whole[i]], a * pieceLength(whole[i]), b * pieceLength(whole[i])));
  });
  return out;
}

/** A figure as points close enough together to draw. */
export function drawn(f: Figure, step = 0.6): Line {
  const out: Line = [];
  for (const p of f) {
    const pts = p.kind === 'line' ? [p.a, p.b] : arcLine(p.center, p.radius, azimuth(p.center, p.a), azimuth(p.center, p.b), step, p.cw);
    out.push(...(out.length ? pts.slice(1) : pts));
  }
  return out;
}

/** The area inside a closed figure, square meters. */
export function areaIn(f: Figure): number {
  let twice = 0;
  for (const p of f) {
    twice += p.a.e * p.b.n - p.b.e * p.a.n;
    if (p.kind === 'arc') {
      const d = delta(p) * RAD;
      twice += (p.cw ? -1 : 1) * p.radius * p.radius * (d - Math.sin(d));
    }
  }
  return Math.abs(twice) / 2;
}

/** A closed figure's corners, in order. */
export const cornersOf = (f: Figure): Grid[] => f.map((p) => p.a);

/** Lots as a LandXML file has them, in US survey feet. */
export function parcelsXml(name: string, parcels: { name: string; figure: Figure; desc?: string }[]): string[] {
  const f = (m: number, places = 4) => (m / FT).toFixed(places);
  const ne = (p: Grid) => `${f(p.n)} ${f(p.e)}`;
  const piece = (p: Piece) =>
    p.kind === 'line'
      ? `          <Line dir="${azimuth(p.a, p.b).toFixed(6)}" length="${f(dist(p.a, p.b))}"><Start>${ne(p.a)}</Start><End>${ne(p.b)}</End></Line>`
      : `          <Curve rot="${p.cw ? 'cw' : 'ccw'}" crvType="arc" radius="${f(p.radius)}" length="${f(pieceLength(p))}" delta="${delta(p).toFixed(6)}"><Start>${ne(p.a)}</Start><Center>${ne(p.center)}</Center><End>${ne(p.b)}</End></Curve>`;
  return [
    `  <Parcels name="${name}">`,
    ...parcels.flatMap((l) => [`    <Parcel name="${l.name}" area="${(areaIn(l.figure) / FT / FT).toFixed(1)}"${l.desc ? ` desc="${l.desc}"` : ''}>`, '      <CoordGeom>', ...l.figure.map(piece), '      </CoordGeom>', '    </Parcel>']),
    '  </Parcels>',
  ];
}
