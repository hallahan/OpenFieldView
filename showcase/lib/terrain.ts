// Reading the ground: contour lines, profiles and the breaks in slope a
// crew would walk, taken from the elevation model of a site.

import { RAD, type Grid } from './geo.ts';
import { lengthOf, type Line } from './poly.ts';

type Z = (p: Grid) => number;

/**
 * Contour lines of a surface at one elevation inside a box, longest first.
 * The surface is sampled on a grid of `step` meters.
 */
export function contours(z: Z, level: number, box: { n0: number; n1: number; e0: number; e1: number }, step = 1): Line[] {
  const cols = Math.max(2, Math.round((box.e1 - box.e0) / step) + 1);
  const rows = Math.max(2, Math.round((box.n1 - box.n0) / step) + 1);
  const v = new Float64Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) v[r * cols + c] = z({ n: box.n0 + r * step, e: box.e0 + c * step }) - level;
  // Each grid edge the contour crosses gets one point; cells join them in pairs.
  const key = (r: number, c: number, horizontal: boolean) => `${r},${c},${horizontal ? 'h' : 'v'}`;
  const crossing = (r: number, c: number, horizontal: boolean): Grid | undefined => {
    const a = v[r * cols + c];
    const b = horizontal ? v[r * cols + c + 1] : v[(r + 1) * cols + c];
    if (!Number.isFinite(a) || !Number.isFinite(b) || a >= 0 === b >= 0) return undefined;
    const t = a / (a - b);
    return horizontal ? { n: box.n0 + r * step, e: box.e0 + (c + t) * step } : { n: box.n0 + (r + t) * step, e: box.e0 + c * step };
  };
  const links = new Map<string, string[]>();
  const pts = new Map<string, Grid>();
  const link = (a: string, b: string) => {
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  };
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const edges: [number, number, boolean][] = [
        [r, c, true],
        [r, c + 1, false],
        [r + 1, c, true],
        [r, c, false],
      ];
      const hit = edges.filter(([er, ec, h]) => {
        const p = crossing(er, ec, h);
        if (p) pts.set(key(er, ec, h), p);
        return !!p;
      });
      if (hit.length === 2) link(key(...hit[0]), key(...hit[1]));
      else if (hit.length === 4) {
        // A saddle: pair the crossings by which side the cell's middle is on.
        const mid = (v[r * cols + c] + v[r * cols + c + 1] + v[(r + 1) * cols + c] + v[(r + 1) * cols + c + 1]) / 4;
        const flip = mid >= 0 === v[r * cols + c] >= 0;
        if (flip) {
          link(key(...hit[0]), key(...hit[1]));
          link(key(...hit[2]), key(...hit[3]));
        } else {
          link(key(...hit[0]), key(...hit[3]));
          link(key(...hit[1]), key(...hit[2]));
        }
      }
    }
  }
  const used = new Set<string>();
  const lines: Line[] = [];
  const walk = (start: string): Line => {
    const line: Line = [];
    let at: string | undefined = start;
    while (at && !used.has(at)) {
      used.add(at);
      line.push(pts.get(at)!);
      at = (links.get(at) ?? []).find((n) => !used.has(n));
    }
    return line;
  };
  // Open lines start at an end; what is left after those are closed loops.
  for (const [k, ns] of links) if (ns.length === 1 && !used.has(k)) lines.push(walk(k));
  for (const k of links.keys()) {
    if (used.has(k)) continue;
    const loop = walk(k);
    if (loop.length > 2) loop.push(loop[0]);
    lines.push(loop);
  }
  return lines.filter((l) => l.length > 1).sort((a, b) => lengthOf(b) - lengthOf(a));
}

/** Ground elevations along a straight line from a point, every `step` meters. */
export function profile(z: Z, from: Grid, az: number, length: number, step = 0.5): { d: number; p: Grid; z: number }[] {
  const out: { d: number; p: Grid; z: number }[] = [];
  for (let d = 0; d <= length + 1e-9; d += step) {
    const p = { n: from.n + d * Math.cos(az * RAD), e: from.e + d * Math.sin(az * RAD) };
    out.push({ d, p, z: z(p) });
  }
  return out;
}

export interface SlopeBreak {
  d: number;
  p: Grid;
  z: number;
  /** top: the ground starts to fall or rise steeply past here. toe: the steep ground ends here. */
  kind: 'top' | 'toe';
  /** Grade of the steep ground beyond a top or before a toe: negative is falling away. */
  grade: number;
}

/**
 * The places along a profile where the ground changes between gentle and
 * steep: the hinge and the toe of a fill, the top and bottom of a bank.
 */
export function slopeBreaks(prof: { d: number; p: Grid; z: number }[], o: { steep?: number; run?: number } = {}): SlopeBreak[] {
  const steep = o.steep ?? 0.3;
  const run = o.run ?? 2;
  if (prof.length < 4) return [];
  const step = prof[1].d - prof[0].d;
  const w = Math.max(1, Math.round(run / step / 2));
  const grade = (i: number) => {
    const [a, b] = [prof[Math.max(0, i - w)], prof[Math.min(prof.length - 1, i + w)]];
    return (b.z - a.z) / (b.d - a.d);
  };
  const out: SlopeBreak[] = [];
  let inSteep = false;
  let start = 0;
  for (let i = 0; i < prof.length; i++) {
    const g = grade(i);
    const isSteep = Math.abs(g) >= steep;
    if (isSteep && !inSteep) {
      inSteep = true;
      start = i;
    } else if (!isSteep && inSteep) {
      inSteep = false;
      const length = prof[i].d - prof[start].d;
      const rise = prof[i].z - prof[start].z;
      // A step in the ground under half a meter is not a slope anyone would shoot.
      if (length >= run && Math.abs(rise) >= 0.6) {
        // The break itself is where the gentle ground meets the steep: half a window back.
        const a = prof[Math.max(0, start - Math.round(w / 2))];
        const b = prof[Math.min(prof.length - 1, i + Math.round(w / 2) - 1)];
        out.push({ ...a, kind: rise < 0 ? 'top' : 'toe', grade: rise / length }, { ...b, kind: rise < 0 ? 'toe' : 'top', grade: rise / length });
      }
    }
  }
  return out;
}

/** A running average of a list of numbers over `window` values each side. */
export function smoothValues(values: number[], window: number): number[] {
  return values.map((_, i) => {
    let [sum, n] = [0, 0];
    for (let k = Math.max(0, i - window); k <= Math.min(values.length - 1, i + window); k++) {
      if (!Number.isFinite(values[k])) continue;
      sum += values[k];
      n++;
    }
    return n ? sum / n : NaN;
  });
}

/**
 * Lidar does not see through water: the elevation model has a lake or a
 * lagoon as a flat sheet. This makes a bed under it, deeper away from the
 * shore and never quite even, as a change to the ground for Site.patch.
 */
export function waterBed(o: { z: Z; level: number; box: { n0: number; n1: number; e0: number; e1: number }; depth: number; scale: number; seed: number; cell?: number }): (p: Grid, z: number) => number {
  const cell = o.cell ?? 1;
  const cols = Math.ceil((o.box.e1 - o.box.e0) / cell) + 1;
  const rows = Math.ceil((o.box.n1 - o.box.n0) / cell) + 1;
  const d = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const z = o.z({ n: o.box.n0 + r * cell, e: o.box.e0 + c * cell });
      d[r * cols + c] = Number.isFinite(z) && z <= o.level ? 1e6 : 0;
    }
  }
  // Distance to the shore, by two passes over the grid.
  const at = (r: number, c: number) => (r < 0 || c < 0 || r >= rows || c >= cols ? 1e6 : d[r * cols + c]);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) d[r * cols + c] = Math.min(d[r * cols + c], at(r - 1, c) + 1, at(r, c - 1) + 1, at(r - 1, c - 1) + 1.414, at(r - 1, c + 1) + 1.414);
  for (let r = rows - 1; r >= 0; r--) for (let c = cols - 1; c >= 0; c--) d[r * cols + c] = Math.min(d[r * cols + c], at(r + 1, c) + 1, at(r, c + 1) + 1, at(r + 1, c + 1) + 1.414, at(r + 1, c - 1) + 1.414);
  const waves = Array.from({ length: 5 }, (_, i) => {
    const k = Math.sin(o.seed * (i + 1) * 12.9898) * 43758.5453;
    const f = k - Math.floor(k);
    return { az: f * Math.PI * 2, len: 7 + 9 * ((f * 7) % 1), phase: f * 40 };
  });
  return (p, z) => {
    if (!(z <= o.level)) return z;
    const x = (p.e - o.box.e0) / cell;
    const y = (p.n - o.box.n0) / cell;
    if (x < 0 || y < 0 || x > cols - 1 || y > rows - 1) return z;
    const [c, r] = [Math.min(cols - 2, Math.floor(x)), Math.min(rows - 2, Math.floor(y))];
    const [fx, fy] = [x - c, y - r];
    const dist = (d[r * cols + c] * (1 - fx) * (1 - fy) + d[r * cols + c + 1] * fx * (1 - fy) + d[(r + 1) * cols + c] * (1 - fx) * fy + d[(r + 1) * cols + c + 1] * fx * fy) * cell;
    const rough = waves.reduce((t, w) => t + Math.sin(((p.n * Math.cos(w.az) + p.e * Math.sin(w.az)) / w.len) * 2 * Math.PI + w.phase), 0) / waves.length;
    const depth = o.depth * (1 - Math.exp(-dist / o.scale)) * (1 + 0.22 * rough);
    return o.level - Math.max(0, depth);
  };
}

// ---------------------------------------------------------------- a surface kept on a grid

export interface Box {
  n0: number;
  n1: number;
  e0: number;
  e1: number;
}

/** A surface sampled once on a square grid, to work on as a whole and read back anywhere. */
export class Raster {
  readonly cols: number;
  readonly rows: number;
  readonly v: Float64Array;

  constructor(
    readonly box: Box,
    readonly cell: number,
    z?: Z,
  ) {
    this.cols = Math.max(2, Math.round((box.e1 - box.e0) / cell) + 1);
    this.rows = Math.max(2, Math.round((box.n1 - box.n0) / cell) + 1);
    this.v = new Float64Array(this.cols * this.rows);
    if (z) for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) this.v[r * this.cols + c] = z(this.place(r, c));
  }

  place(r: number, c: number): Grid {
    return { n: this.box.n0 + r * this.cell, e: this.box.e0 + c * this.cell };
  }

  holds(p: Grid, margin = 0): boolean {
    return p.n >= this.box.n0 + margin && p.n <= this.box.n1 - margin && p.e >= this.box.e0 + margin && p.e <= this.box.e1 - margin;
  }

  /** The surface at a place, between the four samples around it. */
  at(p: Grid): number {
    const x = Math.min(this.cols - 1.000001, Math.max(0, (p.e - this.box.e0) / this.cell));
    const y = Math.min(this.rows - 1.000001, Math.max(0, (p.n - this.box.n0) / this.cell));
    const [c, r] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - c, y - r];
    const i = r * this.cols + c;
    return this.v[i] * (1 - fx) * (1 - fy) + this.v[i + 1] * fx * (1 - fy) + this.v[i + this.cols] * (1 - fx) * fy + this.v[i + this.cols + 1] * fx * fy;
  }

  private filtered(radius: number, pick: (a: number, b: number) => number): Raster {
    const w = Math.max(1, Math.round(radius / this.cell));
    const pass = (src: Float64Array, across: boolean) => {
      const out = new Float64Array(src.length);
      const [outer, inner] = across ? [this.rows, this.cols] : [this.cols, this.rows];
      for (let a = 0; a < outer; a++)
        for (let b = 0; b < inner; b++) {
          let best = NaN;
          for (let k = Math.max(0, b - w); k <= Math.min(inner - 1, b + w); k++) {
            const val = across ? src[a * this.cols + k] : src[k * this.cols + a];
            best = Number.isNaN(best) ? val : pick(best, val);
          }
          out[across ? a * this.cols + b : b * this.cols + a] = best;
        }
      return out;
    };
    const out = new Raster(this.box, this.cell);
    out.v.set(pass(pass(this.v, true), false));
    return out;
  }

  /**
   * The surface with everything narrower than twice `radius` taken off its
   * top: piles, berms and parked machines go, and benches, walls and the
   * floor between them stay where they are.
   */
  opened(radius: number): Raster {
    return this.filtered(radius, Math.min).filtered(radius, Math.max);
  }

  /** How steep the surface is at each sample, rise over run. */
  steepness(reach = 1): Raster {
    const w = Math.max(1, Math.round(reach / this.cell));
    const out = new Raster(this.box, this.cell);
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const [r0, r1, c0, c1] = [Math.max(0, r - w), Math.min(this.rows - 1, r + w), Math.max(0, c - w), Math.min(this.cols - 1, c + w)];
        const dn = (this.v[r1 * this.cols + c] - this.v[r0 * this.cols + c]) / ((r1 - r0) * this.cell);
        const de = (this.v[r * this.cols + c1] - this.v[r * this.cols + c0]) / ((c1 - c0) * this.cell);
        out.v[r * this.cols + c] = Math.hypot(dn, de);
      }
    return out;
  }
}

/**
 * The crests and toes of the banks in a surface: the lines where ground
 * steeper than `steep` (rise over run) begins and ends, each walked along
 * the bank and cut where the bank dies out. Banks lower than `height` are
 * left out.
 */
export function breaklines(surface: Raster, o: { steep?: number; height?: number; minLength?: number; inside?: (p: Grid) => boolean } = {}): { crests: Line[]; toes: Line[] } {
  const steep = o.steep ?? 0.45;
  const height = o.height ?? 1;
  const minLength = o.minLength ?? 12;
  const slope = surface.steepness(surface.cell);
  const crests: Line[] = [];
  const toes: Line[] = [];
  const reach = 2 * surface.cell;
  for (const loop of contours((p) => slope.at(p), steep, surface.box, surface.cell)) {
    if (lengthOf(loop) < 2 * minLength) continue;
    // Which side of the bank each point of its outline is on: the bank is toward steeper ground.
    const kinds = loop.map((p) => {
      if (!surface.holds(p, 3 * reach) || (o.inside && !o.inside(p))) return 'out';
      const dn = slope.at({ n: p.n + reach, e: p.e }) - slope.at({ n: p.n - reach, e: p.e });
      const de = slope.at({ n: p.n, e: p.e + reach }) - slope.at({ n: p.n, e: p.e - reach });
      const d = Math.hypot(dn, de);
      if (d < 1e-9) return 'out';
      // Across the bank from here, to its other side.
      let far = p;
      let rise = 0;
      for (let t = surface.cell; t <= 40; t += surface.cell) {
        const q = { n: p.n + (dn / d) * t, e: p.e + (de / d) * t };
        if (!surface.holds(q)) break;
        far = q;
        rise = surface.at(q) - surface.at(p);
        if (t > 2 * surface.cell && slope.at(q) < steep) break;
      }
      void far;
      if (Math.abs(rise) < height) return 'out';
      return rise < 0 ? 'crest' : 'toe';
    });
    let run: Line = [];
    let kind = 'out';
    const close = () => {
      if (run.length > 1 && lengthOf(run) >= minLength) (kind === 'crest' ? crests : toes).push(run);
      run = [];
    };
    for (let i = 0; i < loop.length; i++) {
      if (kinds[i] !== kind) {
        close();
        kind = kinds[i];
      }
      if (kind !== 'out') run.push(loop[i]);
    }
    close();
  }
  const byLength = (a: Line, b: Line) => lengthOf(b) - lengthOf(a);
  return { crests: crests.sort(byLength), toes: toes.sort(byLength) };
}
