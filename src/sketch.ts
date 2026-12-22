// Things drawn on the map by hand: the bounds of the working area, a line to
// stake, a note for the crew.
//
// A sketch is a short list of features. Each keeps its positions in one of
// two frames:
//
//   grid  [east, north] in meters on the job's grid. Drawn with a job open,
//         it goes wherever the job's points go: a coordinate system, the
//         job's own assumed coordinates, or a placement made by hand.
//   map   [longitude, latitude]. Drawn on the bare map, before there is a
//         job to give it a grid.
//
// Everything here is plain data and arithmetic: no map, no page.

import type { Feature, FeatureCollection, LineString, Point, Polygon } from 'geojson';

export type Frame = 'grid' | 'map';
/** grid: [east, north] in meters. map: [longitude, latitude]. */
export type Pos = [number, number];
export type SketchKind = 'point' | 'pin' | 'line' | 'polygon' | 'circle' | 'text';

export interface SketchFeature {
  id: string;
  kind: SketchKind;
  frame: Frame;
  /** point, pin, text and circle: one position (a circle's center). line: two or more. polygon: three or more, not closed. */
  coords: Pos[];
  /** A circle's radius in meters. */
  radius?: number;
  /** A name or note drawn beside it. For text it is the whole feature. */
  label?: string;
  color?: string;
}

export interface Sketch {
  features: SketchFeature[];
}

/** Colors that stand out on streets and on imagery, and from the job's own linework. */
export const SKETCH_COLORS = ['#d6336c', '#e8590c', '#f08c00', '#2f9e44', '#1c7ed6', '#7048e8', '#212529'] as const;
export const DEFAULT_COLOR: string = SKETCH_COLORS[0];
export const KIND_NAMES: Record<SketchKind, string> = { point: 'Point', pin: 'Pin', line: 'Line', polygon: 'Polygon', circle: 'Circle', text: 'Note' };

export const MAX_FEATURES = 5000;
export const MAX_VERTICES = 50000;
export const MAX_LABEL = 500;
/** Fewest positions a feature of each kind can have. */
export const LEAST: Record<SketchKind, number> = { point: 1, pin: 1, text: 1, circle: 1, line: 2, polygon: 3 };

const RAD = Math.PI / 180;
const A = 6378137;
const E2 = 0.00669437999014;

/** Meters in a degree of longitude and of latitude at a latitude, on WGS84. */
export function metersPerDegree(lat: number): [number, number] {
  const s = Math.sin(lat * RAD);
  const w = 1 - E2 * s * s;
  return [(A / Math.sqrt(w)) * Math.cos(lat * RAD) * RAD, ((A * (1 - E2)) / w ** 1.5) * RAD];
}

/** Meters [east, north] from one position to another. */
export function delta(frame: Frame, from: Pos, to: Pos): [number, number] {
  if (frame === 'grid') return [to[0] - from[0], to[1] - from[1]];
  const [me, mn] = metersPerDegree((from[1] + to[1]) / 2);
  return [(to[0] - from[0]) * me, (to[1] - from[1]) * mn];
}

/** The position this many meters east and north of another. */
export function offset(frame: Frame, from: Pos, east: number, north: number): Pos {
  if (frame === 'grid') return [from[0] + east, from[1] + north];
  const [me, mn] = metersPerDegree(from[1]);
  return [from[0] + east / me, from[1] + north / mn];
}

export function distance(frame: Frame, a: Pos, b: Pos): number {
  const [e, n] = delta(frame, a, b);
  return Math.hypot(e, n);
}

/** Degrees clockwise from north, 0 to 360, from one position to another. */
export function azimuth(frame: Frame, from: Pos, to: Pos): number {
  const [e, n] = delta(frame, from, to);
  return (Math.atan2(e, n) / RAD + 360) % 360;
}

/** A circle as a ring of positions, first one due north, going clockwise; not closed. */
export function circleRing(frame: Frame, center: Pos, radius: number, segments = 96): Pos[] {
  const ring: Pos[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * 2 * Math.PI;
    ring.push(offset(frame, center, radius * Math.sin(a), radius * Math.cos(a)));
  }
  return ring;
}

/** The four corners of a rectangle square to the frame's north, from two opposite corners. */
export function rectangle(a: Pos, b: Pos): Pos[] {
  return [
    [a[0], a[1]],
    [b[0], a[1]],
    [b[0], b[1]],
    [a[0], b[1]],
  ];
}

/** The outline as it is drawn: a polygon's or circle's ring (not closed), a line's vertices. */
export function outline(f: SketchFeature): Pos[] {
  return f.kind === 'circle' ? circleRing(f.frame, f.coords[0], f.radius ?? 0) : f.coords;
}

export const isClosed = (f: SketchFeature) => f.kind === 'polygon' || f.kind === 'circle';

/** Meters along a line, or around a polygon or circle. */
export function lengthOf(f: SketchFeature): number {
  if (f.kind === 'circle') return 2 * Math.PI * (f.radius ?? 0);
  if (f.kind !== 'line' && f.kind !== 'polygon') return 0;
  let sum = 0;
  for (let i = 1; i < f.coords.length; i++) sum += distance(f.frame, f.coords[i - 1], f.coords[i]);
  if (f.kind === 'polygon' && f.coords.length > 2) sum += distance(f.frame, f.coords[f.coords.length - 1], f.coords[0]);
  return sum;
}

/** Square meters inside a polygon or circle. */
export function areaOf(f: SketchFeature): number {
  if (f.kind === 'circle') return Math.PI * (f.radius ?? 0) ** 2;
  if (f.kind !== 'polygon' || f.coords.length < 3) return 0;
  // Meters from the first corner, so a polygon in latitude and longitude is measured on the ground.
  const flat = f.coords.map((c) => delta(f.frame, f.coords[0], c));
  let twice = 0;
  for (let i = 0; i < flat.length; i++) {
    const [x1, y1] = flat[i];
    const [x2, y2] = flat[(i + 1) % flat.length];
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2;
}

/** Where a feature's label goes: the middle of a line, the middle of a shape, the point itself. */
export function labelPos(f: SketchFeature): Pos {
  if (f.kind === 'line') return alongLine(f, lengthOf(f) / 2);
  if (f.kind === 'polygon') {
    const flat = f.coords.map((c) => delta(f.frame, f.coords[0], c));
    const e = flat.reduce((s, c) => s + c[0], 0) / flat.length;
    const n = flat.reduce((s, c) => s + c[1], 0) / flat.length;
    return offset(f.frame, f.coords[0], e, n);
  }
  return f.coords[0];
}

/** The position this many meters along a line from its start. */
export function alongLine(f: SketchFeature, meters: number): Pos {
  let left = meters;
  for (let i = 1; i < f.coords.length; i++) {
    const d = distance(f.frame, f.coords[i - 1], f.coords[i]);
    if (left <= d && d > 0) {
      const t = left / d;
      return [f.coords[i - 1][0] + (f.coords[i][0] - f.coords[i - 1][0]) * t, f.coords[i - 1][1] + (f.coords[i][1] - f.coords[i - 1][1]) * t];
    }
    left -= d;
  }
  return f.coords[f.coords.length - 1];
}

// ---------------------------------------------------------------- changes
// Each returns a new sketch or feature and leaves the one given alone, so a
// step back is the sketch as it was.

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

export function addFeature(s: Sketch, f: SketchFeature): Sketch {
  return { features: [...s.features, f] };
}

export function removeFeature(s: Sketch, id: string): Sketch {
  return { features: s.features.filter((f) => f.id !== id) };
}

export function replaceFeature(s: Sketch, f: SketchFeature): Sketch {
  return { features: s.features.map((x) => (x.id === f.id ? f : x)) };
}

export const canReverse = (f: SketchFeature) => f.kind === 'line' || f.kind === 'polygon';

/**
 * The same line the other way around. A polygon keeps its first corner and
 * goes around the other way, so its start doesn't jump.
 */
export function reverse(f: SketchFeature): SketchFeature {
  if (f.kind === 'line') return { ...f, coords: [...f.coords].reverse() };
  if (f.kind === 'polygon') return { ...f, coords: [f.coords[0], ...f.coords.slice(1).reverse()] };
  return f;
}

export function moveVertex(f: SketchFeature, index: number, to: Pos): SketchFeature {
  return { ...f, coords: f.coords.map((c, i) => (i === index ? to : c)) };
}

/** A new vertex before the one at `index` (at the end when index is the length). */
export function insertVertex(f: SketchFeature, index: number, at: Pos): SketchFeature {
  return { ...f, coords: [...f.coords.slice(0, index), at, ...f.coords.slice(index)] };
}

/** Without one vertex, or undefined if that would leave too few to be the shape it is. */
export function removeVertex(f: SketchFeature, index: number): SketchFeature | undefined {
  if (f.coords.length <= LEAST[f.kind]) return undefined;
  return { ...f, coords: f.coords.filter((_, i) => i !== index) };
}

/** The whole feature moved so that the position `from` lands on `to`. */
export function moveFeature(f: SketchFeature, from: Pos, to: Pos): SketchFeature {
  const de = to[0] - from[0];
  const dn = to[1] - from[1];
  return { ...f, coords: f.coords.map((c) => [c[0] + de, c[1] + dn] as Pos) };
}

/** Steps back and forward through the sketch as it was. */
export class History {
  private past: Sketch[] = [];
  private future: Sketch[] = [];
  constructor(private limit = 100) {}
  /** Call with the sketch as it is, before changing it. */
  record(before: Sketch) {
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: Sketch): Sketch | undefined {
    const back = this.past.pop();
    if (back) this.future.push(current);
    return back;
  }
  redo(current: Sketch): Sketch | undefined {
    const forward = this.future.pop();
    if (forward) this.past.push(current);
    return forward;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}

// ---------------------------------------------------------------- the file

/** A sketch's file name ends like this. */
export const SKETCH_FILE = /\.sketch\.json$/i;
export const isSketchFile = (name: string) => SKETCH_FILE.test(name);
/** The name a field book's own sketch is saved under. */
export const BOOK_SKETCH = 'Sketch.sketch.json';

export interface SketchMeta {
  /** The coordinate system the grid positions are in, by name, for whoever reads the file. */
  system?: string;
  /** When it was saved, as an ISO time. */
  saved?: string;
}

/** The sketch as the text of its file. */
export function serializeSketch(s: Sketch, meta: SketchMeta = {}): string {
  const round = (frame: Frame, v: number) => (frame === 'grid' ? Math.round(v * 1e4) / 1e4 : Math.round(v * 1e9) / 1e9);
  return (
    JSON.stringify(
      {
        openfieldview: 'sketch',
        version: 1,
        about: 'Drawn on the map in OpenFieldView. grid positions are [east, north] in meters on the job grid; map positions are [longitude, latitude].',
        ...(meta.system ? { system: meta.system } : {}),
        ...(meta.saved ? { saved: meta.saved } : {}),
        features: s.features.map((f) => ({
          id: f.id,
          kind: f.kind,
          frame: f.frame,
          coords: f.coords.map((c) => [round(f.frame, c[0]), round(f.frame, c[1])]),
          ...(f.kind === 'circle' ? { radius: Math.round((f.radius ?? 0) * 1e4) / 1e4 } : {}),
          ...(f.label ? { label: f.label } : {}),
          ...(f.color ? { color: f.color } : {}),
        })),
      },
      null,
      1,
    ) + '\n'
  );
}

const KINDS: SketchKind[] = ['point', 'pin', 'line', 'polygon', 'circle', 'text'];

/** Read a sketch file. Throws, in words for the person, if it isn't one. Anything it doesn't know is dropped. */
export function parseSketch(text: string): Sketch {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This isn't a sketch saved by OpenFieldView: it can't be read as JSON.");
  }
  const d = data as { openfieldview?: unknown; version?: unknown; features?: unknown };
  if (!d || typeof d !== 'object' || d.openfieldview !== 'sketch' || !Array.isArray(d.features)) throw new Error("This isn't a sketch saved by OpenFieldView.");
  if (typeof d.version === 'number' && d.version > 1) throw new Error('This sketch was saved by a newer OpenFieldView. Reload the page to get the latest.');
  const features: SketchFeature[] = [];
  const ids = new Set<string>();
  let vertices = 0;
  for (const raw of d.features.slice(0, MAX_FEATURES) as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object') continue;
    const kind = raw.kind as SketchKind;
    const frame = raw.frame as Frame;
    if (!KINDS.includes(kind) || (frame !== 'grid' && frame !== 'map') || !Array.isArray(raw.coords)) continue;
    const coords: Pos[] = [];
    for (const c of raw.coords as unknown[]) {
      if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
      if (frame === 'map' && (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90)) continue;
      coords.push([Number(c[0]), Number(c[1])]);
    }
    if (coords.length < LEAST[kind]) continue;
    if (kind === 'point' || kind === 'pin' || kind === 'text' || kind === 'circle') coords.length = 1;
    vertices += coords.length;
    if (vertices > MAX_VERTICES) break;
    const f: SketchFeature = { id: typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) && !ids.has(raw.id) ? raw.id : newId(), kind, frame, coords };
    if (kind === 'circle') {
      const r = Number(raw.radius);
      if (!Number.isFinite(r) || r <= 0) continue;
      f.radius = r;
    }
    if (typeof raw.label === 'string' && raw.label.trim()) f.label = raw.label.trim().slice(0, MAX_LABEL);
    if (kind === 'text' && !f.label) continue;
    if (typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)) f.color = raw.color.toLowerCase();
    ids.add(f.id);
    features.push(f);
  }
  return { features };
}

// ---------------------------------------------------------------- on the map

/** Where a position goes on the map, [longitude, latitude], or undefined when it can't be placed just now. */
export type PlaceOnMap = (frame: Frame, pos: Pos) => [number, number] | undefined;

export interface SketchMapProps {
  id: string;
  /** What is drawn: a line, a filled shape, a dot, a pin, or the words of a label. */
  draw: 'line' | 'area' | 'dot' | 'pin' | 'label';
  kind: SketchKind;
  color: string;
  label?: string;
  /** The layer it belongs to: the sketch being drawn, or a file's name. */
  layer: string;
}

/**
 * A sketch as map features. A feature any part of which can't be placed is
 * left out and counted, so half a polygon is never drawn.
 */
export function sketchGeoJson(s: Sketch, place: PlaceOnMap, layer = ''): { data: FeatureCollection; unplaced: number } {
  const features: Feature[] = [];
  let unplaced = 0;
  for (const f of s.features) {
    const ring = outline(f).map((c) => place(f.frame, c));
    const at = place(f.frame, labelPos(f));
    if (!at || ring.some((c) => !c)) {
      unplaced++;
      continue;
    }
    const color = f.color ?? DEFAULT_COLOR;
    const props = (draw: SketchMapProps['draw']): SketchMapProps => ({ id: f.id, draw, kind: f.kind, color, layer, ...(f.label ? { label: f.label } : {}) });
    const placed = ring as [number, number][];
    if (f.kind === 'line') features.push({ type: 'Feature', properties: props('line'), geometry: { type: 'LineString', coordinates: placed } satisfies LineString });
    else if (isClosed(f)) features.push({ type: 'Feature', properties: props('area'), geometry: { type: 'Polygon', coordinates: [[...placed, placed[0]]] } satisfies Polygon });
    else if (f.kind === 'point') features.push({ type: 'Feature', properties: props('dot'), geometry: { type: 'Point', coordinates: placed[0] } satisfies Point });
    else if (f.kind === 'pin') features.push({ type: 'Feature', properties: props('pin'), geometry: { type: 'Point', coordinates: placed[0] } satisfies Point });
    if (f.label) features.push({ type: 'Feature', properties: props('label'), geometry: { type: 'Point', coordinates: at } satisfies Point });
  }
  return { data: { type: 'FeatureCollection', features }, unplaced };
}
