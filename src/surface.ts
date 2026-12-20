// A surface (DTM) from survey points and breaklines: a constrained Delaunay
// triangulation (TIN), the breakline crossings that stop one being built
// cleanly, contours, a raster grid of it, hillshade and an elevation color
// ramp. Pure geometry: nothing here touches the DOM or the map.
//
// Coordinates are a local plane in meters (x east, y north) and z is in
// meters. `localPlane` makes one from longitudes and latitudes.

import Delaunator from 'delaunator';
import Constrainautor from '@kninnug/constrainautor';

export interface SurfaceVertex {
  x: number;
  y: number;
  z: number;
  /** The point's name (or any label), for reports. */
  id: string;
}

/** A line whose segments must be edges of the TIN. */
export interface BreaklineInput {
  /** The caller's id for the line, returned in reports. */
  id: number;
  /** Feature code, for reports. */
  code: string;
  /** Indices into the vertices, in order along the line. */
  nodes: number[];
  /** Join the last node back to the first. */
  closed?: boolean;
}

/** Where a breakline's segment runs between two of its points. */
export interface SegmentRef {
  line: number;
  code: string;
  from: string;
  to: string;
  /** Elevation of this segment at the crossing, meters. */
  z: number;
}

/** Two breaklines that cross: a TIN can honor only one of them. */
export interface Crossing {
  x: number;
  y: number;
  a: SegmentRef;
  b: SegmentRef;
  /** b.z − a.z, meters. Zero when the lines meet at the same elevation. */
  dz: number;
}

/** Two shots at the same spot (within a few millimeters): only the first is in the TIN. */
export interface Duplicate {
  keep: string;
  drop: string;
  /** Elevation of the dropped shot less the kept one, meters. */
  dz: number;
}

export interface Surface {
  vertices: SurfaceVertex[];
  /** Index in the input of each vertex. */
  source: number[];
  /** Triangles as vertex indices, three per triangle, counter-clockwise. */
  triangles: Uint32Array;
  /** Breakline segments that are edges of the TIN, as vertex index pairs. */
  constrained: [number, number][];
  crossings: Crossing[];
  duplicates: Duplicate[];
  /** Breakline segments left out of the TIN, and why. */
  skipped: { line: number; code: string; from: string; to: string; reason: string }[];
  /** Longest outside edge kept, meters: longer ones were trimmed off the hull. */
  maxEdge: number;
}

export interface SurfaceOptions {
  /**
   * Trim triangles off the outside of the TIN while their outside edge is
   * longer than this, in meters, so the surface doesn't bridge across gaps the
   * crew never shot. Default: four times the median edge, at least 10 m.
   */
  maxEdge?: number;
  /** Shots closer together than this are one point, meters. Default 0.005. */
  tolerance?: number;
}

/**
 * Build a TIN from points and breaklines. Crossing breaklines are reported;
 * of each crossing pair, the one listed later is left out of the TIN.
 */
export function buildSurface(input: SurfaceVertex[], lines: BreaklineInput[], options: SurfaceOptions = {}): Surface {
  const tol = options.tolerance ?? 0.005;
  // One vertex per spot.
  const vertices: SurfaceVertex[] = [];
  const source: number[] = [];
  const duplicates: Duplicate[] = [];
  const remap = new Int32Array(input.length).fill(-1);
  const cells = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / tol)},${Math.floor(y / tol)}`;
  input.forEach((v, i) => {
    if (!Number.isFinite(v.x + v.y + v.z)) return;
    const cx = Math.floor(v.x / tol);
    const cy = Math.floor(v.y / tol);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          const w = vertices[j];
          if (remap[i] < 0 && Math.hypot(w.x - v.x, w.y - v.y) < tol) {
            remap[i] = j;
            duplicates.push({ keep: w.id, drop: v.id, dz: v.z - w.z });
          }
        }
    if (remap[i] >= 0) return;
    remap[i] = vertices.length;
    const k = key(v.x, v.y);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(vertices.length);
    vertices.push(v);
    source.push(i);
  });

  const empty: Surface = { vertices, source, triangles: new Uint32Array(), constrained: [], crossings: [], duplicates, skipped: [], maxEdge: 0 };
  if (vertices.length < 3) return empty;
  const coords = new Float64Array(vertices.length * 2);
  vertices.forEach((v, i) => {
    coords[2 * i] = v.x;
    coords[2 * i + 1] = v.y;
  });
  let del: Delaunator<ArrayLike<number>>;
  try {
    del = new Delaunator(coords);
  } catch {
    return empty;
  }
  if (!del.triangles.length) return empty;

  // Breakline segments, split where they run through another shot.
  interface Seg {
    a: number;
    b: number;
    line: BreaklineInput;
    order: number;
  }
  const segs: Seg[] = [];
  const skipped: Surface['skipped'] = [];
  const index = new GridIndex(vertices, 2);
  for (const line of lines) {
    const nodes = line.nodes.map((n) => remap[n]).filter((n) => n !== undefined && n >= 0);
    if (line.closed && nodes.length > 2) nodes.push(nodes[0]);
    for (let i = 1; i < nodes.length; i++) {
      const [a, b] = [nodes[i - 1], nodes[i]];
      if (a === b) continue;
      // Shots lying on the segment become vertices of it.
      const on = index
        .near(vertices[a], vertices[b])
        .filter((k) => k !== a && k !== b && onSegment(vertices[k], vertices[a], vertices[b], tol))
        .sort((p, q) => dist2(vertices[p], vertices[a]) - dist2(vertices[q], vertices[a]));
      const chain = [a, ...on, b];
      for (let j = 1; j < chain.length; j++) segs.push({ a: chain[j - 1], b: chain[j], line, order: segs.length });
    }
  }
  // The same edge from two lines (a JP join along a string, say) is one constraint.
  const seen = new Set<string>();
  const unique = segs.filter((s) => {
    const k = s.a < s.b ? `${s.a},${s.b}` : `${s.b},${s.a}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Crossings: proper intersections between segments that share no end.
  const crossings: Crossing[] = [];
  const blocked = new Set<Seg>();
  const boxes = unique.map((s) => {
    const [p, q] = [vertices[s.a], vertices[s.b]];
    return { s, x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), y0: Math.min(p.y, q.y), y1: Math.max(p.y, q.y) };
  });
  boxes.sort((m, n) => m.x0 - n.x0);
  for (let i = 0; i < boxes.length; i++) {
    const m = boxes[i];
    for (let j = i + 1; j < boxes.length && boxes[j].x0 <= m.x1; j++) {
      const n = boxes[j];
      if (n.y0 > m.y1 || n.y1 < m.y0) continue;
      const [s, t] = m.s.order < n.s.order ? [m.s, n.s] : [n.s, m.s];
      if (s.a === t.a || s.a === t.b || s.b === t.a || s.b === t.b) continue;
      const hit = intersect(vertices[s.a], vertices[s.b], vertices[t.a], vertices[t.b]);
      if (!hit) continue;
      const ref = (g: Seg, u: number): SegmentRef => ({
        line: g.line.id,
        code: g.line.code,
        from: vertices[g.a].id,
        to: vertices[g.b].id,
        z: vertices[g.a].z + (vertices[g.b].z - vertices[g.a].z) * u,
      });
      const a = ref(s, hit.t);
      const b = ref(t, hit.u);
      crossings.push({ x: hit.x, y: hit.y, a, b, dz: b.z - a.z });
      blocked.add(t);
    }
  }

  const con = new Constrainautor(del);
  const constrained: [number, number][] = [];
  for (const s of unique) {
    const ref = { line: s.line.id, code: s.line.code, from: vertices[s.a].id, to: vertices[s.b].id };
    if (blocked.has(s)) {
      skipped.push({ ...ref, reason: 'crosses another breakline' });
      continue;
    }
    try {
      con.constrainOne(s.a, s.b);
      constrained.push([s.a, s.b]);
    } catch (e) {
      skipped.push({ ...ref, reason: e instanceof Error ? e.message : String(e) });
    }
  }

  // Trim long edges off the outside.
  const tris = del.triangles;
  const half = del.halfedges;
  const len = (e: number) => {
    const a = tris[e];
    const b = tris[e % 3 === 2 ? e - 2 : e + 1];
    return Math.hypot(vertices[a].x - vertices[b].x, vertices[a].y - vertices[b].y);
  };
  let maxEdge = options.maxEdge;
  if (maxEdge === undefined) {
    const lengths = Array.from({ length: tris.length }, (_, e) => len(e)).sort((p, q) => p - q);
    maxEdge = Math.max(10, 4 * (lengths[lengths.length >> 1] ?? 0));
  }
  const isConstrained = new Set(constrained.map(([a, b]) => (a < b ? `${a},${b}` : `${b},${a}`)));
  const edgeKey = (e: number) => {
    const a = tris[e];
    const b = tris[e % 3 === 2 ? e - 2 : e + 1];
    return a < b ? `${a},${b}` : `${b},${a}`;
  };
  const removed = new Uint8Array(tris.length / 3);
  const outside = (e: number) => half[e] < 0 || removed[Math.floor(half[e] / 3)] === 1;
  const queue: number[] = [];
  for (let e = 0; e < tris.length; e++) if (half[e] < 0) queue.push(Math.floor(e / 3));
  while (queue.length) {
    const t = queue.pop()!;
    if (removed[t]) continue;
    const trim = [3 * t, 3 * t + 1, 3 * t + 2].some((e) => outside(e) && len(e) > maxEdge! && !isConstrained.has(edgeKey(e)));
    if (!trim) continue;
    removed[t] = 1;
    for (const e of [3 * t, 3 * t + 1, 3 * t + 2]) if (half[e] >= 0) queue.push(Math.floor(half[e] / 3));
  }
  const kept: number[] = [];
  for (let t = 0; t < removed.length; t++) if (!removed[t]) kept.push(tris[3 * t], tris[3 * t + 1], tris[3 * t + 2]);
  return { vertices, source, triangles: Uint32Array.from(kept), constrained, crossings, duplicates, skipped, maxEdge };
}

const dist2 = (p: { x: number; y: number }, q: { x: number; y: number }) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2;

function onSegment(p: SurfaceVertex, a: SurfaceVertex, b: SurfaceVertex, tol: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (!l2) return false;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  if (t <= 0 || t >= 1) return false;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) < tol;
}

/** Where segments pq and rs cross, strictly inside both. t and u are the fractions along each. */
function intersect(p: SurfaceVertex, q: SurfaceVertex, r: SurfaceVertex, s: SurfaceVertex) {
  const d1x = q.x - p.x;
  const d1y = q.y - p.y;
  const d2x = s.x - r.x;
  const d2y = s.y - r.y;
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return undefined;
  const t = ((r.x - p.x) * d2y - (r.y - p.y) * d2x) / den;
  const u = ((r.x - p.x) * d1y - (r.y - p.y) * d1x) / den;
  const eps = 1e-9;
  if (t <= eps || t >= 1 - eps || u <= eps || u >= 1 - eps) return undefined;
  return { x: p.x + t * d1x, y: p.y + t * d1y, t, u };
}

/** Buckets of vertices for finding the ones near a segment. */
class GridIndex {
  private cells = new Map<string, number[]>();
  constructor(
    private vertices: SurfaceVertex[],
    private size: number,
  ) {
    vertices.forEach((v, i) => {
      const k = `${Math.floor(v.x / size)},${Math.floor(v.y / size)}`;
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k)!.push(i);
    });
  }
  near(a: SurfaceVertex, b: SurfaceVertex): number[] {
    const out: number[] = [];
    const [x0, x1] = [Math.floor(Math.min(a.x, b.x) / this.size), Math.floor(Math.max(a.x, b.x) / this.size)];
    const [y0, y1] = [Math.floor(Math.min(a.y, b.y) / this.size), Math.floor(Math.max(a.y, b.y) / this.size)];
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size) return this.vertices.map((_, i) => i);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(...(this.cells.get(`${x},${y}`) ?? []));
    return out;
  }
}

/** The surface's elevation range, meters. */
export function zRange(s: Surface): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const i of s.triangles) {
    lo = Math.min(lo, s.vertices[i].z);
    hi = Math.max(hi, s.vertices[i].z);
  }
  return [lo, hi];
}

/** Area of the TIN in square meters. */
export function surfaceArea(s: Surface): number {
  let a = 0;
  const t = s.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const [p, q, r] = [s.vertices[t[i]], s.vertices[t[i + 1]], s.vertices[t[i + 2]]];
    a += Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)) / 2;
  }
  return a;
}

/** Elevation of the surface at x, y, or undefined off it. Slow: for a handful of points. */
export function elevationAt(s: Surface, x: number, y: number): number | undefined {
  const t = s.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const [p, q, r] = [s.vertices[t[i]], s.vertices[t[i + 1]], s.vertices[t[i + 2]]];
    const w = barycentric(p, q, r, x, y);
    if (w && w[0] >= -1e-9 && w[1] >= -1e-9 && w[2] >= -1e-9) return w[0] * p.z + w[1] * q.z + w[2] * r.z;
  }
  return undefined;
}

function barycentric(p: SurfaceVertex, q: SurfaceVertex, r: SurfaceVertex, x: number, y: number): [number, number, number] | undefined {
  const den = (q.y - r.y) * (p.x - r.x) + (r.x - q.x) * (p.y - r.y);
  if (!den) return undefined;
  const a = ((q.y - r.y) * (x - r.x) + (r.x - q.x) * (y - r.y)) / den;
  const b = ((r.y - p.y) * (x - r.x) + (p.x - r.x) * (y - r.y)) / den;
  return [a, b, 1 - a - b];
}

/** A contour line: its elevation in the caller's unit, and whether it's an index contour. */
export interface Contour {
  level: number;
  index: boolean;
  coords: [number, number][];
}

/**
 * Contours of the TIN every `interval`, in the unit `unit` meters long (0.3048006 for US survey feet).
 * Every `indexEvery`th level is an index contour.
 */
export function contours(s: Surface, interval: number, unit = 1, indexEvery = 5): Contour[] {
  const t = s.triangles;
  const z = s.vertices.map((v) => v.z / unit);
  const [lo, hi] = zRange(s).map((v) => v / unit);
  if (!(hi > lo)) return [];
  const out: Contour[] = [];
  const first = Math.ceil(lo / interval);
  const last = Math.floor(hi / interval);
  if (last - first > 2000) return [];
  for (let n = first; n <= last; n++) {
    const level = round(n * interval, 6);
    // A vertex exactly on the level counts as just above it.
    const above = (i: number) => z[i] >= level;
    const point = (a: number, b: number): [number, number] => {
      const f = (level - z[a]) / (z[b] - z[a]);
      return [s.vertices[a].x + (s.vertices[b].x - s.vertices[a].x) * f, s.vertices[a].y + (s.vertices[b].y - s.vertices[a].y) * f];
    };
    const edge = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    // Segments by the TIN edges they end on.
    const segs: { k: [string, string]; p: [[number, number], [number, number]] }[] = [];
    for (let i = 0; i < t.length; i += 3) {
      const v = [t[i], t[i + 1], t[i + 2]];
      const ends: { k: string; p: [number, number] }[] = [];
      for (let e = 0; e < 3; e++) {
        const [a, b] = [v[e], v[(e + 1) % 3]];
        if (above(a) !== above(b)) ends.push({ k: edge(a, b), p: point(a, b) });
      }
      if (ends.length === 2) segs.push({ k: [ends[0].k, ends[1].k], p: [ends[0].p, ends[1].p] });
    }
    // Join segments that share an edge into lines.
    const byEdge = new Map<string, number[]>();
    segs.forEach((g, i) => g.k.forEach((k) => (byEdge.get(k) ?? byEdge.set(k, []).get(k)!).push(i)));
    const used = new Uint8Array(segs.length);
    const walk = (from: number, k: string, line: [number, number][]) => {
      let cur = from;
      let at = k;
      for (;;) {
        const next = (byEdge.get(at) ?? []).find((j) => j !== cur && !used[j]);
        if (next === undefined) return;
        used[next] = 1;
        const g = segs[next];
        const out = g.k[0] === at ? 1 : 0;
        line.push(g.p[out]);
        at = g.k[out];
        cur = next;
      }
    };
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const g = segs[i];
      const forward: [number, number][] = [g.p[0], g.p[1]];
      walk(i, g.k[1], forward);
      const back: [number, number][] = [];
      walk(i, g.k[0], back);
      out.push({ level, index: n % indexEvery === 0, coords: [...back.reverse(), ...forward] });
    }
  }
  return out;
}

/** A contour interval that gives a readable number of lines for the range (in the caller's unit). */
export function contourInterval(range: number): number {
  for (const step of [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100]) if (range / step <= 20) return step;
  return 200;
}

/** A raster of the surface: z in meters, row 0 at the top (largest y), NaN off the TIN. */
export interface Grid {
  cols: number;
  rows: number;
  /** x of the left edge and y of the top edge of the grid, meters. */
  x0: number;
  y0: number;
  cell: number;
  z: Float32Array;
}

/** Rasterize the TIN at `cell` meters, with `pad` cells of margin all around. */
export function rasterize(s: Surface, cell: number, pad = 0): Grid {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const i of s.triangles) {
    const v = s.vertices[i];
    x0 = Math.min(x0, v.x);
    x1 = Math.max(x1, v.x);
    y0 = Math.min(y0, v.y);
    y1 = Math.max(y1, v.y);
  }
  if (!Number.isFinite(x0)) return { cols: 0, rows: 0, x0: 0, y0: 0, cell, z: new Float32Array() };
  const left = x0 - pad * cell;
  const top = y1 + pad * cell;
  const cols = Math.ceil((x1 - x0) / cell) + 1 + 2 * pad;
  const rows = Math.ceil((y1 - y0) / cell) + 1 + 2 * pad;
  const z = new Float32Array(cols * rows).fill(NaN);
  const t = s.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const [p, q, r] = [s.vertices[t[i]], s.vertices[t[i + 1]], s.vertices[t[i + 2]]];
    const c0 = Math.max(0, Math.floor((Math.min(p.x, q.x, r.x) - left) / cell));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(p.x, q.x, r.x) - left) / cell));
    const r0 = Math.max(0, Math.floor((top - Math.max(p.y, q.y, r.y)) / cell));
    const r1 = Math.min(rows - 1, Math.ceil((top - Math.min(p.y, q.y, r.y)) / cell));
    for (let row = r0; row <= r1; row++) {
      const y = top - (row + 0.5) * cell;
      for (let col = c0; col <= c1; col++) {
        const x = left + (col + 0.5) * cell;
        const w = barycentric(p, q, r, x, y);
        if (!w || w[0] < -1e-9 || w[1] < -1e-9 || w[2] < -1e-9) continue;
        z[row * cols + col] = w[0] * p.z + w[1] * q.z + w[2] * r.z;
      }
    }
  }
  return { cols, rows, x0: left, y0: top, cell, z };
}

/** A copy of the grid with every NaN cell given the value of the nearest cell on the surface. */
export function fillNearest(g: Grid): Float32Array {
  return nearestFill(g).z;
}

/**
 * The grid with every empty cell given the height of the nearest cell that
 * has one, and how far that is, in cells (0 on the TIN).
 */
export function nearestFill(g: Grid): { z: Float32Array; dist: Float32Array } {
  const { cols, rows } = g;
  const src = new Int32Array(cols * rows).fill(-1);
  const d = new Float32Array(cols * rows).fill(Infinity);
  for (let i = 0; i < src.length; i++) if (!Number.isNaN(g.z[i])) {
    src[i] = i;
    d[i] = 0;
  }
  const relax = (i: number, j: number) => {
    if (src[j] < 0) return;
    const s = src[j];
    const dd = (Math.floor(s / cols) - Math.floor(i / cols)) ** 2 + ((s % cols) - (i % cols)) ** 2;
    if (dd < d[i]) {
      d[i] = dd;
      src[i] = s;
    }
  };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c > 0) relax(i, i - 1);
      if (r > 0) {
        relax(i, i - cols);
        if (c > 0) relax(i, i - cols - 1);
        if (c < cols - 1) relax(i, i - cols + 1);
      }
    }
  for (let r = rows - 1; r >= 0; r--)
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      if (c < cols - 1) relax(i, i + 1);
      if (r < rows - 1) {
        relax(i, i + cols);
        if (c < cols - 1) relax(i, i + cols + 1);
        if (c > 0) relax(i, i + cols - 1);
      }
    }
  const out = new Float32Array(cols * rows);
  const dist = new Float32Array(cols * rows);
  for (let i = 0; i < out.length; i++) {
    out[i] = src[i] >= 0 ? g.z[src[i]] : 0;
    dist[i] = Math.sqrt(d[i]);
  }
  return { z: out, dist };
}

/**
 * Hillshade 0 (dark) to 1 (lit) of each cell, NaN off the surface: Horn's
 * method, lit from `azimuth` degrees (315 = north-west) at `altitude` degrees,
 * with heights multiplied by `exaggeration`.
 */
export function hillshade(g: Grid, azimuth = 315, altitude = 45, exaggeration = 1): Float32Array {
  const { cols, rows, cell, z } = g;
  const out = new Float32Array(cols * rows).fill(NaN);
  const zen = ((90 - altitude) * Math.PI) / 180;
  const az = ((360 - azimuth + 90) * Math.PI) / 180;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const e = z[i];
      if (Number.isNaN(e)) continue;
      const at = (dr: number, dc: number) => {
        const rr = Math.min(rows - 1, Math.max(0, r + dr));
        const cc = Math.min(cols - 1, Math.max(0, c + dc));
        const v = z[rr * cols + cc];
        return Number.isNaN(v) ? e : v;
      };
      const dzdx = (at(-1, 1) + 2 * at(0, 1) + at(1, 1) - (at(-1, -1) + 2 * at(0, -1) + at(1, -1))) / (8 * cell);
      const dzdy = (at(1, -1) + 2 * at(1, 0) + at(1, 1) - (at(-1, -1) + 2 * at(-1, 0) + at(-1, 1))) / (8 * cell);
      const slope = Math.atan(exaggeration * Math.hypot(dzdx, dzdy));
      const aspect = Math.atan2(dzdy, -dzdx);
      out[i] = Math.max(0, Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(az - aspect));
    }
  return out;
}

/** Elevation colors, low to high: blue, green, yellow, orange, red. */
export const RAMP: [number, string][] = [
  [0, '#2b83ba'],
  [0.25, '#80bfab'],
  [0.5, '#c7e8ad'],
  [0.65, '#ffffbf'],
  [0.8, '#fdc980'],
  [1, '#d7191c'],
];

const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const RAMP_RGB = RAMP.map(([t, c]) => [t, ...hex(c)] as [number, number, number, number]);

/** The ramp's color at t (0 = lowest, 1 = highest), as r, g, b. */
export function rampColor(t: number): [number, number, number] {
  const u = Math.min(1, Math.max(0, t));
  for (let i = 1; i < RAMP_RGB.length; i++) {
    const [t1, ...c1] = RAMP_RGB[i];
    const [t0, ...c0] = RAMP_RGB[i - 1];
    if (u <= t1) {
      const f = (u - t0) / (t1 - t0 || 1);
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number];
    }
  }
  return RAMP_RGB[RAMP_RGB.length - 1].slice(1) as [number, number, number];
}

/** RGBA pixels of the grid in the elevation ramp, with shading mixed in when given. Transparent off the surface. */
export function colorPixels(g: Grid, range: [number, number], opacity = 1, shade?: Float32Array): Uint8ClampedArray {
  const px = new Uint8ClampedArray(g.cols * g.rows * 4);
  const span = range[1] - range[0] || 1;
  for (let i = 0; i < g.z.length; i++) {
    const v = g.z[i];
    if (Number.isNaN(v)) continue;
    const [r, gg, b] = rampColor((v - range[0]) / span);
    const k = shade ? 0.55 + 0.6 * (Number.isNaN(shade[i]) ? 0.7 : shade[i]) : 1;
    px.set([r * k, gg * k, b * k, 255 * opacity], i * 4);
  }
  return px;
}

/** RGBA pixels of a hillshade: gray, transparent off the surface. */
export function shadePixels(shade: Float32Array, opacity = 0.9): Uint8ClampedArray {
  const px = new Uint8ClampedArray(shade.length * 4);
  for (let i = 0; i < shade.length; i++) {
    const s = shade[i];
    if (Number.isNaN(s)) continue;
    const v = 40 + 205 * s;
    px.set([v, v, v, 255 * opacity], i * 4);
  }
  return px;
}

/** A flat local plane around a longitude and latitude, in meters. Good to a centimeter or so over a kilometer. */
export interface Plane {
  toXY(lon: number, lat: number): [number, number];
  toLonLat(x: number, y: number): [number, number];
}

export function localPlane(lon0: number, lat0: number): Plane {
  const ky = 111132.954 - 559.822 * Math.cos((2 * lat0 * Math.PI) / 180) + 1.175 * Math.cos((4 * lat0 * Math.PI) / 180);
  const kx = (Math.PI / 180) * 6378137 * Math.cos((lat0 * Math.PI) / 180) / Math.sqrt(1 - 0.00669438 * Math.sin((lat0 * Math.PI) / 180) ** 2);
  return {
    toXY: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLonLat: (x, y) => [lon0 + x / kx, lat0 + y / ky],
  };
}

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;
