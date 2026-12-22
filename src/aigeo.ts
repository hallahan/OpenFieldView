// What an AI assistant adds to a field book: its AI layers. They are kept
// apart from the survey data (their own table and folder, never a file of the
// book), so an assistant can add to a book but never change what the crew
// measured. When it is asked to fix survey data, it makes an AI copy instead.
//
// This file is the arithmetic and the checking, with nothing of the Worker's
// or the page's own: placing an image by tying spots on it to the job's
// points, carrying the job's northings and eastings onto the map, reading an
// image's size from its first bytes, checking GeoJSON, and applying edits to
// a copy of a file's points. Both worker/aitools.ts and the map page use it.

import proj4 from 'proj4';
import { ToolError, type PointRow, type PointTable } from './pointtable';

export type AiKind = 'features' | 'image' | 'points' | 'drafting';

/** [longitude, latitude] in degrees, where it is drawn on the map. */
export type LonLat = [number, number];

/** x = a·u + b·v + c, y = d·u + e·v + f. */
export type Affine = [number, number, number, number, number, number];

/** One spot on an image tied to where it is on the ground. */
export interface ControlPoint {
  /** Pixels from the image's left edge. */
  x: number;
  /** Pixels down from the image's top edge. */
  y: number;
  /** The name of a point in the field book at that spot. */
  point?: string;
  north?: number;
  east?: number;
  lat?: number;
  lon?: number;
}

/** How far one control point is from where the placed image puts it. */
export interface Residual {
  x: number;
  y: number;
  /** What the spot was tied to: a point's name, or the coordinates. */
  to: string;
  /** In `unit`. */
  off: number;
}

/** How an image was placed on the ground, kept with it to show the person and write a world file. */
export interface Placement {
  method: 'corners' | 'control points';
  fit?: 'similarity' | 'affine';
  /** The unit `residuals`, `rms`, `worst` and `pixel` are in: sft, ift or m. */
  unit: string;
  /** The survey file whose grid it was placed on, and that grid's name. */
  file?: string;
  system?: string;
  /** Pixel to [east, north] on that grid, in `unit`, when it was placed on a grid. */
  grid?: Affine;
  residuals?: Residual[];
  rms?: number;
  worst?: number;
  /** The ground width of one pixel. */
  pixel?: number;
  /** Degrees clockwise from north to the image's up. */
  turned?: number;
  controlPoints?: ControlPoint[];
  /** Corners as the assistant gave them, before the image's size was known. */
  corners?: CornerInput;
  /** For an image whose size wasn't known when it was placed: pixel to map, by way of the bridge. */
  pending?: { toPlane: Affine; plane: Plane };
}

export interface CornerInput {
  top_left: Spot;
  top_right: Spot;
  bottom_right: Spot;
  bottom_left?: Spot;
}

export interface Spot {
  lat?: number;
  lon?: number;
  north?: number;
  east?: number;
}

/** A change an AI copy makes to the points it copied. */
export interface PointChange {
  point: string;
  kind: 'changed' | 'moved' | 'added' | 'deleted';
  /** Each field changed: [what the field data says, what the copy says]. */
  fields?: Record<string, [string | number | null, string | number | null]>;
  /** Why, in the assistant's words. */
  why?: string;
  /** Where the copy has it, on the map. */
  lat?: number;
  lon?: number;
  /** Where the field data has it, on the map, when that differs. */
  wasLat?: number;
  wasLon?: number;
}

export interface AiMeta {
  /** features: how many, and the box around them [west, south, east, north]. */
  features?: number;
  bounds?: [number, number, number, number];
  /** image */
  image?: { type: ImageType; width?: number; height?: number; corners?: [LonLat, LonLat, LonLat, LonLat]; placement?: Placement; source?: string };
  /** points: an AI copy of a survey file's points with edits. */
  copy?: { file: string; fileId: number; fileDay: string; unit: string; system?: string; points: number; changes: PointChange[] };
  /** drafting: how the book's plan is drafted (src/export/drafting.ts). How many items it has, how many changes Undo can take back, and when its owner last took something off. */
  drafting?: { items: number; undo: number; editedByOwner?: string };
}

/** An AI layer as the API sends it. */
export interface AiLayer {
  id: string;
  name: string;
  kind: AiKind;
  /** What the assistant did and from what, in its own words. */
  notes: string;
  /** The assistant that made it, as it named itself or the key's label. */
  madeBy: string;
  /** The day it is filed under, YYYY-MM-DD, in the owner's time zone. */
  day: string;
  createdAt: string;
  updatedAt: string;
  size: number;
  /** False while an image is still on its way. */
  ready: boolean;
  meta: AiMeta;
}

/** The color everything an assistant makes is drawn in, unless it says otherwise. */
export const AI_COLOR = '#7c3aed';

export const UNIT_METERS: Record<string, number> = { sft: 1200 / 3937, ift: 0.3048, m: 1 };
export const UNIT_WORDS: Record<string, string> = { sft: 'US survey feet', ift: 'international feet', m: 'meters' };

// ------------------------------------------------------------------ fitting

const apply = (t: Affine, u: number, v: number): [number, number] => [t[0] * u + t[1] * v + t[2], t[3] * u + t[4] * v + t[5]];
export { apply as applyAffine };

export function invertAffine(t: Affine): Affine {
  const det = t[0] * t[4] - t[1] * t[3];
  if (!det) throw new ToolError('That placement folds the image flat, so it has no inverse.');
  const [a, b, d, e] = [t[4] / det, -t[1] / det, -t[3] / det, t[0] / det];
  return [a, b, -(a * t[2] + b * t[5]), d, e, -(d * t[2] + e * t[5])];
}

/** t2 after t1. */
export const composeAffine = (t2: Affine, t1: Affine): Affine => [
  t2[0] * t1[0] + t2[1] * t1[3],
  t2[0] * t1[1] + t2[1] * t1[4],
  t2[0] * t1[2] + t2[1] * t1[5] + t2[2],
  t2[3] * t1[0] + t2[4] * t1[3],
  t2[3] * t1[1] + t2[4] * t1[4],
  t2[3] * t1[2] + t2[4] * t1[5] + t2[5],
];

/**
 * The turn, scale and shift taking `from` to `to` as nearly as they can, by
 * least squares. With `mirror`, `from` is image pixels (y down) and `to` is
 * the ground (y up), so the image is read the right way round.
 */
export function fitSimilarity(from: [number, number][], to: [number, number][], mirror = false): Affine {
  const n = from.length;
  if (n < 2) throw new ToolError('Placing by turning and scaling needs at least two spots.');
  const s = mirror ? -1 : 1;
  let [mu, mv, mx, my] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    mu += from[i][0] / n;
    mv += (s * from[i][1]) / n;
    mx += to[i][0] / n;
    my += to[i][1] / n;
  }
  let [sa, sb, ss] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [u, v] = [from[i][0] - mu, s * from[i][1] - mv];
    const [x, y] = [to[i][0] - mx, to[i][1] - my];
    sa += u * x + v * y;
    sb += u * y - v * x;
    ss += u * u + v * v;
  }
  if (ss < 1e-9) throw new ToolError('Those spots are all in one place, so they say nothing about the turn or the scale. Use spots far apart.');
  const [a, b] = [sa / ss, sb / ss];
  // x = a·u − b·v' + c, y = b·u + a·v' + f, with v' = s·v.
  return [a, -b * s, mx - a * mu + b * mv, b, a * s, my - b * mu - a * mv];
}

/** Any straight-line mapping from `from` to `to` (turn, scale and skew each way), by least squares. Three spots or more. */
export function fitAffine(from: [number, number][], to: [number, number][]): Affine {
  if (from.length < 3) throw new ToolError('An affine fit needs at least three spots, not all in a line.');
  // Normal equations, centered for accuracy with large coordinates.
  const n = from.length;
  let [mu, mv, mx, my] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) [mu, mv, mx, my] = [mu + from[i][0] / n, mv + from[i][1] / n, mx + to[i][0] / n, my + to[i][1] / n];
  let [suu, suv, svv, sux, svx, suy, svy] = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [u, v, x, y] = [from[i][0] - mu, from[i][1] - mv, to[i][0] - mx, to[i][1] - my];
    suu += u * u;
    suv += u * v;
    svv += v * v;
    sux += u * x;
    svx += v * x;
    suy += u * y;
    svy += v * y;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9 * Math.max(1, suu * svv)) throw new ToolError('Those spots are in a line, so an affine fit can\'t tell the image\'s width from its height. Use three or more spots spread out, or fit "similarity".');
  const a = (sux * svv - svx * suv) / det;
  const b = (svx * suu - sux * suv) / det;
  const d = (suy * svv - svy * suv) / det;
  const e = (svy * suu - suy * suv) / det;
  return [a, b, mx - a * mu - b * mv, d, e, my - d * mu - e * mv];
}

// ------------------------------------------------------------------ the job's grid onto the map

/**
 * A plane around the job, in meters, that keeps shapes as the job's grid
 * does: a transverse Mercator centered on it. Over a job's few miles its
 * scale changes by a few parts in ten million, so the job's grid (a
 * conformal map projection too) goes onto it by a turn, a scale and a shift.
 */
export interface Plane {
  lat0: number;
  lon0: number;
}

const planeDef = (p: Plane) => `+proj=tmerc +lat_0=${p.lat0} +lon_0=${p.lon0} +k=1 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs`;
const converters = new Map<string, proj4.Converter>();
function onPlane(p: Plane): proj4.Converter {
  const def = planeDef(p);
  let c = converters.get(def);
  if (!c) {
    c = proj4('EPSG:4326', def);
    converters.set(def, c);
  }
  return c;
}
export const toPlane = (p: Plane, lon: number, lat: number) => onPlane(p).forward([lon, lat]) as [number, number];
export const fromPlane = (p: Plane, x: number, y: number) => onPlane(p).inverse([x, y]) as LonLat;

/**
 * How a survey file's northings and eastings land on the map, worked out
 * from its own points (each has both): whatever coordinate system, datum
 * shift, calibration or hand placing put them where they are drawn.
 */
export interface Bridge {
  unit: string;
  system?: string;
  plane: Plane;
  /** [east, north] in `unit` to the plane, in meters. */
  toPlane: Affine;
  /** How far the job's own points are from where this puts them, at most, in meters. */
  worst: number;
  points: number;
}

/** Points used to work a bridge out: plenty for a turn and a scale. */
const BRIDGE_SAMPLE = 3000;

export function makeBridge(table: PointTable): Bridge {
  const both = table.rows.filter((r) => r.north !== undefined && r.east !== undefined && r.lat !== undefined && r.lon !== undefined && !r.deleted);
  if (both.length < 2) throw new ToolError("This file's points aren't on the map (no latitude and longitude), so its northings and eastings can't be carried onto the map. Give latitude and longitude instead.");
  const step = Math.max(1, Math.floor(both.length / BRIDGE_SAMPLE));
  const used = both.filter((_, i) => i % step === 0);
  const plane = { lat0: used.reduce((s, r) => s + r.lat!, 0) / used.length, lon0: used.reduce((s, r) => s + r.lon!, 0) / used.length };
  const grid = used.map((r): [number, number] => [r.east!, r.north!]);
  const meters = used.map((r) => toPlane(plane, r.lon!, r.lat!));
  // The points have to be spread out for the turn to mean anything.
  let span = 0;
  for (const m of meters) span = Math.max(span, Math.hypot(m[0] - meters[0][0], m[1] - meters[0][1]));
  if (span < 3) throw new ToolError("This file's points are all within a few meters of each other, too close to tell how its grid is turned on the map. Give latitude and longitude instead.");
  const t = fitSimilarity(grid, meters);
  let worst = 0;
  for (let i = 0; i < used.length; i++) {
    const [x, y] = apply(t, grid[i][0], grid[i][1]);
    worst = Math.max(worst, Math.hypot(x - meters[i][0], y - meters[i][1]));
  }
  return { unit: table.unit, system: table.system, plane, toPlane: t, worst, points: both.length };
}

export function gridToMap(bridge: Bridge, east: number, north: number): LonLat {
  const [x, y] = apply(bridge.toPlane, east, north);
  return fromPlane(bridge.plane, x, y);
}

export function mapToGrid(bridge: Bridge, lon: number, lat: number): [number, number] {
  const [x, y] = toPlane(bridge.plane, lon, lat);
  return apply(invertAffine(bridge.toPlane), x, y);
}

// ------------------------------------------------------------------ placing an image

/** Find a point by name: exactly, then without regard to case. */
export function findRow(table: PointTable, name: string): PointRow | undefined {
  const n = name.trim();
  return table.rows.find((r) => r.name === n) ?? table.rows.find((r) => r.name.toLowerCase() === n.toLowerCase());
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const unitOf = (bridge: Bridge | undefined) => bridge?.unit ?? 'm';

/**
 * Place an image by spots on it tied to points, northings and eastings, or
 * latitudes and longitudes. On a grid when every spot is on one (the misfits
 * then come back in the job's unit); otherwise on a plane around the spots.
 */
export function placeByControl(
  points: ControlPoint[],
  fit: 'similarity' | 'affine',
  table: PointTable | undefined,
  bridge: Bridge | undefined,
): { placement: Placement; toGround: Affine; frame: 'grid' | 'plane'; plane: Plane } {
  if (points.length < 2) throw new ToolError('Give at least two control points: spots on the image, each tied to a point, a northing and easting, or a latitude and longitude.');
  if (points.length > 200) throw new ToolError('Give at most 200 control points.');
  const targets = points.map((c, i) => {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) throw new ToolError(`Control point ${i + 1} needs x and y: pixels from the image's left edge and down from its top.`);
    if (c.point !== undefined) {
      if (!table) throw new ToolError('Control points tied to point names need a survey file whose points are listed: give `file`, or use latitude and longitude.');
      const row = findRow(table, String(c.point));
      if (!row) throw new ToolError(`There is no point named "${c.point}" in the file. list_points finds points by part of a name or code.`);
      if (row.north === undefined || row.east === undefined) throw new ToolError(`Point "${row.name}" has no northing and easting.`);
      return { grid: [row.east, row.north] as [number, number], to: row.name };
    }
    if (c.north !== undefined && c.east !== undefined) return { grid: [c.east, c.north] as [number, number], to: `N ${c.north}, E ${c.east}` };
    if (c.lat !== undefined && c.lon !== undefined) {
      checkLonLat(c.lon, c.lat, `Control point ${i + 1}`);
      return { lonlat: [c.lon, c.lat] as LonLat, to: `${c.lat}, ${c.lon}` };
    }
    throw new ToolError(`Control point ${i + 1} needs one of: point (a name), north and east, or lat and lon.`);
  });
  const pixels = points.map((c): [number, number] => [c.x, c.y]);
  const onGrid = targets.every((t) => t.grid);
  if (onGrid && !bridge) throw new ToolError('Control points on northings and eastings need a survey file to carry them onto the map: give `file`, or use latitude and longitude.');
  let plane: Plane;
  let ground: [number, number][];
  if (onGrid) {
    plane = bridge!.plane;
    ground = targets.map((t) => t.grid!);
  } else {
    // On a plane: the grid ones carried there by the bridge.
    const lonlats = targets.map((t) => t.lonlat ?? (bridge ? gridToMap(bridge, t.grid![0], t.grid![1]) : undefined));
    if (lonlats.some((l) => !l)) throw new ToolError('Some control points are on northings and eastings and some on latitude and longitude, and there is no survey file to tie the two together. Use one kind.');
    plane = bridge?.plane ?? { lat0: lonlats.reduce((s, l) => s + l![1], 0) / lonlats.length, lon0: lonlats.reduce((s, l) => s + l![0], 0) / lonlats.length };
    ground = lonlats.map((l) => toPlane(plane, l![0], l![1]));
  }
  if (fit === 'affine' && points.length < 3) throw new ToolError('An affine fit needs at least three control points. Use "similarity" with two.');
  const t = fit === 'affine' ? fitAffine(pixels, ground) : fitSimilarity(pixels, ground, true);
  // Misfits, in the job's unit on a grid, else in meters turned into it.
  const unit = onGrid ? unitOf(bridge) : (bridge?.unit ?? 'm');
  const scale = onGrid ? 1 : 1 / (UNIT_METERS[unit] ?? 1);
  const residuals = pixels.map((p, i) => {
    const [x, y] = apply(t, p[0], p[1]);
    return { x: p[0], y: p[1], to: targets[i].to, off: round(Math.hypot(x - ground[i][0], y - ground[i][1]) * scale, 3) };
  });
  const rms = round(Math.sqrt(residuals.reduce((s, r) => s + r.off * r.off, 0) / residuals.length), 3);
  const pixel = round(Math.sqrt(Math.abs(t[0] * t[4] - t[1] * t[3])) * scale, 4);
  // Up the image, (0, -1) in pixels, turned onto the ground.
  const turned = round(((Math.atan2(-t[1], -t[4]) * 180) / Math.PI + 360) % 360, 2);
  return {
    toGround: t,
    frame: onGrid ? 'grid' : 'plane',
    plane,
    placement: {
      method: 'control points',
      fit,
      unit,
      ...(onGrid ? { system: bridge!.system, grid: t } : {}),
      residuals,
      rms,
      worst: Math.max(...residuals.map((r) => r.off)),
      pixel,
      turned,
      controlPoints: points,
    },
  };
}

/** The four corners of an image of this size on the map: top left, top right, bottom right, bottom left. */
export function cornersOf(width: number, height: number, toPlaneAffine: Affine, plane: Plane): [LonLat, LonLat, LonLat, LonLat] {
  const at = (u: number, v: number) => {
    const [x, y] = apply(toPlaneAffine, u, v);
    const [lon, lat] = fromPlane(plane, x, y);
    return [round(lon, 8), round(lat, 8)] as LonLat;
  };
  return [at(0, 0), at(width, 0), at(width, height), at(0, height)];
}

/** Pixel to plane meters, from a placement made on a grid or a plane. */
export function pixelToPlane(toGround: Affine, frame: 'grid' | 'plane', bridge: Bridge | undefined): Affine {
  return frame === 'grid' ? composeAffine(bridge!.toPlane, toGround) : toGround;
}

/** A spot given as a corner, on the map. */
function spotToMap(s: Spot | undefined, what: string, bridge: Bridge | undefined): LonLat {
  if (!s) throw new ToolError(`Give the ${what} corner.`);
  if (s.lat !== undefined && s.lon !== undefined) {
    checkLonLat(s.lon, s.lat, `The ${what} corner`);
    return [s.lon, s.lat];
  }
  if (s.north !== undefined && s.east !== undefined) {
    if (!bridge) throw new ToolError('Corners on northings and eastings need a survey file to carry them onto the map: give `file`, or give latitude and longitude.');
    return gridToMap(bridge, s.east, s.north);
  }
  throw new ToolError(`The ${what} corner needs lat and lon, or north and east.`);
}

/**
 * Corners as an assistant gave them. Without the bottom left, it is the one
 * that makes a parallelogram, which is what the map can draw truly.
 */
export function cornersFrom(c: CornerInput, bridge: Bridge | undefined): { corners: [LonLat, LonLat, LonLat, LonLat]; grid: boolean } {
  const names = ['top left', 'top right', 'bottom right', 'bottom left'] as const;
  const given = [c.top_left, c.top_right, c.bottom_right, c.bottom_left];
  const ll = given.slice(0, 3).map((s, i) => spotToMap(s, names[i], bridge));
  if (given[3]) ll.push(spotToMap(given[3], names[3], bridge));
  else {
    const plane = { lat0: ll[0][1], lon0: ll[0][0] };
    const [a, b, d] = [toPlane(plane, ...ll[0]), toPlane(plane, ...ll[1]), toPlane(plane, ...ll[2])];
    ll.push(fromPlane(plane, a[0] + d[0] - b[0], a[1] + d[1] - b[1]));
  }
  return { corners: ll.map(([lon, lat]) => [round(lon, 8), round(lat, 8)]) as [LonLat, LonLat, LonLat, LonLat], grid: given.every((s) => !s || (s.north !== undefined && s.east !== undefined)) };
}

/** Pixel to grid, from corners given on the grid, once the image's size is known: for its world file. */
export function gridFromCorners(c: CornerInput, width: number, height: number): Affine | undefined {
  const s = [c.top_left, c.top_right, c.bottom_right, c.bottom_left];
  if (!s.slice(0, 3).every((p) => p && p.north !== undefined && p.east !== undefined)) return undefined;
  const pixels: [number, number][] = [[0, 0], [width, 0], [width, height], [0, height]];
  const used = s.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
  return fitAffine(
    used.map((i) => pixels[i]),
    used.map((i) => [s[i]!.east!, s[i]!.north!]),
  );
}

/**
 * What can be worked out once an image's size is known: corners from a
 * placement made before it arrived, and a world file from corners given on
 * the grid.
 */
export function finishImage(image: NonNullable<AiMeta['image']>): void {
  const p = image.placement;
  if (!p || !image.width || !image.height) return;
  if (p.pending) {
    image.corners = cornersOf(image.width, image.height, p.pending.toPlane, p.pending.plane);
    delete p.pending;
  }
  if (p.method === 'corners' && p.corners && !p.grid) {
    const g = gridFromCorners(p.corners, image.width, image.height);
    if (g) {
      p.grid = g;
      p.pixel = round(Math.sqrt(Math.abs(g[0] * g[4] - g[1] * g[3])), 4);
      p.turned = round(((Math.atan2(-g[1], -g[4]) * 180) / Math.PI + 360) % 360, 2);
    }
  }
}

/** A layer's name as a file name: what Windows and the bucket both take. */
export const cleanName = (name: string) =>
  name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 60)
    .trim() || 'AI layer';

export function checkLonLat(lon: number, lat: number, what: string) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new ToolError(`${what} isn't a latitude and longitude on Earth: lat ${lat}, lon ${lon}.`);
}

// ------------------------------------------------------------------ images

export type ImageType = 'png' | 'jpeg' | 'webp';
export const IMAGE_MIME: Record<ImageType, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
export const IMAGE_EXT: Record<ImageType, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

/** An image's kind and size, from its first bytes (64 KB covers a JPEG's header in practice). */
export function imageInfo(bytes: Uint8Array): { type: ImageType; width: number; height: number } | undefined {
  const b = bytes;
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const u32 = (i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: 'png', width: u32(16), height: u32(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      // Start of frame: every SOFn but DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpeg', width: u16(i + 7), height: u16(i + 5) };
      i += 2 + u16(i + 2);
    }
    return undefined;
  }
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8X') return { type: 'webp', width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (chunk === 'VP8 ') return { type: 'webp', width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    if (chunk === 'VP8L') {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return undefined;
}

// ------------------------------------------------------------------ features (GeoJSON)

export interface FeatureCollectionLike {
  type: 'FeatureCollection';
  features: { type: 'Feature'; geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> }[];
}

const GEOMETRY_DEPTH: Record<string, number> = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
export const MAX_FEATURES = 5000;
const MAX_POSITIONS = 200_000;
const MAX_PROPERTIES = 40;
const MAX_TEXT = 2000;

/**
 * GeoJSON from an assistant, checked and made plain: a FeatureCollection in
 * longitude and latitude. `onGrid` takes positions given as [east, north] on
 * the job's grid there. `near` is the field book's box on the map, to catch
 * latitude and longitude given the wrong way round.
 */
export function cleanFeatures(input: unknown, onGrid: ((east: number, north: number) => LonLat) | undefined, near?: [number, number, number, number]): { collection: FeatureCollectionLike; bounds: [number, number, number, number] } {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch (e) {
      throw new ToolError(`That GeoJSON doesn't parse: ${(e as Error).message}`);
    }
  }
  const list: unknown[] = Array.isArray(value)
    ? value
    : isObj(value) && value.type === 'FeatureCollection' && Array.isArray(value.features)
      ? value.features
      : isObj(value) && value.type === 'Feature'
        ? [value]
        : isObj(value) && typeof value.type === 'string' && value.type in GEOMETRY_DEPTH
          ? [{ type: 'Feature', geometry: value, properties: {} }]
          : (() => {
              throw new ToolError('Give GeoJSON: a FeatureCollection, a Feature, a list of Features or a geometry.');
            })();
  if (!list.length) throw new ToolError('That GeoJSON has no features.');
  if (list.length > MAX_FEATURES) throw new ToolError(`A layer holds at most ${MAX_FEATURES} features. Split it into more than one layer.`);
  let positions = 0;
  const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const features = list.map((f, i) => {
    if (!isObj(f) || f.type !== 'Feature' || !isObj(f.geometry)) throw new ToolError(`Feature ${i + 1} isn't a GeoJSON Feature with a geometry.`);
    const g = f.geometry;
    const depth = GEOMETRY_DEPTH[String(g.type)];
    if (depth === undefined) throw new ToolError(`Feature ${i + 1} is a ${String(g.type)}: use Point, MultiPoint, LineString, MultiLineString, Polygon or MultiPolygon.`);
    const walk = (c: unknown, d: number): unknown => {
      if (!Array.isArray(c)) throw new ToolError(`Feature ${i + 1}'s coordinates aren't nested as a ${String(g.type)}'s are.`);
      if (d > 0) {
        if (!c.length) throw new ToolError(`Feature ${i + 1} has an empty list of coordinates.`);
        return c.map((x) => walk(x, d - 1));
      }
      if (c.length < 2 || !c.every((v) => typeof v === 'number' && Number.isFinite(v))) throw new ToolError(`Feature ${i + 1} has a position that isn't two or three numbers.`);
      if (++positions > MAX_POSITIONS) throw new ToolError(`A layer holds at most ${MAX_POSITIONS} positions.`);
      let [lon, lat] = onGrid ? onGrid(c[0] as number, c[1] as number) : [c[0] as number, c[1] as number];
      if (!onGrid && Math.abs(lat) > 90 && Math.abs(lon) <= 90 && Math.abs(lat) <= 180) {
        throw new ToolError(`Feature ${i + 1} has [${lon}, ${lat}]: GeoJSON positions are [longitude, latitude], longitude first.`);
      }
      if (!onGrid) checkLonLat(lon, lat, `A position in feature ${i + 1}`);
      [lon, lat] = [round(lon, 8), round(lat, 8)];
      bounds[0] = Math.min(bounds[0], lon);
      bounds[1] = Math.min(bounds[1], lat);
      bounds[2] = Math.max(bounds[2], lon);
      bounds[3] = Math.max(bounds[3], lat);
      return c.length > 2 ? [lon, lat, c[2]] : [lon, lat];
    };
    const coordinates = walk(g.coordinates, depth);
    if (g.type === 'LineString' && (coordinates as unknown[]).length < 2) throw new ToolError(`Feature ${i + 1} is a line of one position.`);
    return { type: 'Feature' as const, geometry: { type: String(g.type), coordinates }, properties: cleanProperties(f.properties) };
  });
  if (!onGrid && near) {
    const far = (b: number[]) => b[2] < near[0] - 0.5 || b[0] > near[2] + 0.5 || b[3] < near[1] - 0.5 || b[1] > near[3] + 0.5;
    const swapped = [bounds[1], bounds[0], bounds[3], bounds[2]];
    if (far(bounds) && !far(swapped)) {
      throw new ToolError('Those positions are far from the field book, but would be on it read the other way round. GeoJSON positions are [longitude, latitude], longitude first.');
    }
  }
  return { collection: { type: 'FeatureCollection', features }, bounds };
}

function cleanProperties(p: unknown): Record<string, unknown> {
  if (!isObj(p)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p).slice(0, MAX_PROPERTIES)) {
    const key = k.slice(0, 60);
    if (typeof v === 'string') out[key] = v.slice(0, MAX_TEXT);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[key] = v;
    else out[key] = JSON.stringify(v).slice(0, MAX_TEXT);
  }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A color an assistant named, if it is one: #rgb or #rrggbb. */
export const cleanColor = (v: unknown): string | undefined => (typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim() : undefined);

// ------------------------------------------------------------------ an AI copy of a file's points

export interface PointEdit {
  /** The point to change, by name. */
  point: string;
  code?: string;
  north?: number;
  east?: number;
  elevation?: number;
  /** A new name for it. */
  rename?: string;
  /** Leave it out of the copy. */
  delete?: boolean;
  why?: string;
}

export interface PointAdd {
  name: string;
  north: number;
  east: number;
  elevation?: number;
  code?: string;
  why?: string;
}

export const MAX_EDITS = 2000;

/**
 * Copy a file's points and make the changes to the copy. The field data is
 * never touched: this is how an assistant "fixes" survey data.
 */
export function editedCopy(table: PointTable, edits: PointEdit[], adds: PointAdd[], bridge: Bridge | undefined): { table: PointTable; changes: PointChange[] } {
  if (!edits.length && !adds.length) throw new ToolError('Give at least one edit or one point to add.');
  if (edits.length + adds.length > MAX_EDITS) throw new ToolError(`At most ${MAX_EDITS} edits and added points in one copy.`);
  const rows = table.rows.filter((r) => !r.deleted).map((r) => ({ ...r }));
  const changes: PointChange[] = [];
  const at = (east: number, north: number) => (bridge ? gridToMap(bridge, east, north) : undefined);
  for (const e of edits) {
    const name = String(e.point ?? '').trim();
    const i = rows.findIndex((r) => r.name === name);
    const j = i >= 0 ? i : rows.findIndex((r) => r.name.toLowerCase() === name.toLowerCase());
    if (j < 0) throw new ToolError(`There is no point named "${name}" in the file. list_points finds points by part of a name or code.`);
    const row = rows[j];
    const was = { ...row };
    const why = e.why ? String(e.why).slice(0, 500) : undefined;
    if (e.delete) {
      rows.splice(j, 1);
      changes.push({ point: row.name, kind: 'deleted', ...(why ? { why } : {}), ...(row.lat !== undefined ? { lat: row.lat, lon: row.lon } : {}) });
      continue;
    }
    const fields: Record<string, [string | number | null, string | number | null]> = {};
    if (e.rename !== undefined && String(e.rename) !== row.name) {
      fields.name = [row.name, String(e.rename)];
      row.name = String(e.rename).slice(0, 60);
    }
    if (e.code !== undefined && String(e.code) !== row.code) {
      fields.code = [row.code, String(e.code)];
      row.code = String(e.code).slice(0, 200);
    }
    if (e.elevation !== undefined && e.elevation !== row.elevation) {
      fields.elevation = [row.elevation ?? null, e.elevation];
      row.elevation = e.elevation;
    }
    let moved = false;
    for (const k of ['north', 'east'] as const) {
      if (e[k] !== undefined && e[k] !== row[k]) {
        fields[k] = [row[k] ?? null, e[k]!];
        row[k] = e[k];
        moved = true;
      }
    }
    if (!Object.keys(fields).length) continue;
    if (moved && row.north !== undefined && row.east !== undefined) {
      const ll = at(row.east, row.north);
      if (ll) [row.lon, row.lat] = [round(ll[0], 9), round(ll[1], 9)];
      else {
        delete row.lat;
        delete row.lon;
      }
    }
    row.type = 'AI copy';
    changes.push({
      point: row.name,
      kind: moved ? 'moved' : 'changed',
      fields,
      ...(why ? { why } : {}),
      ...(row.lat !== undefined ? { lat: row.lat, lon: row.lon } : {}),
      ...(moved && was.lat !== undefined ? { wasLat: was.lat, wasLon: was.lon } : {}),
    });
  }
  for (const a of adds) {
    if (!a.name || !Number.isFinite(a.north) || !Number.isFinite(a.east)) throw new ToolError('Each added point needs a name, north and east.');
    const ll = at(a.east, a.north);
    const row: PointRow = { name: String(a.name).slice(0, 60), code: String(a.code ?? '').slice(0, 200), north: a.north, east: a.east, type: 'AI copy', ...(a.elevation !== undefined ? { elevation: a.elevation } : {}), ...(ll ? { lon: round(ll[0], 9), lat: round(ll[1], 9) } : {}) };
    rows.push(row);
    changes.push({ point: row.name, kind: 'added', ...(a.why ? { why: String(a.why).slice(0, 500) } : {}), ...(ll ? { lat: row.lat, lon: row.lon } : {}) });
  }
  if (!changes.length) throw new ToolError("None of those edits changes anything: every value given is what the field data already says.");
  return { table: { unit: table.unit, ...(table.system ? { system: table.system } : {}), note: `An AI copy: ${changes.length} change${changes.length === 1 ? '' : 's'} from the field data`, rows }, changes };
}

// ------------------------------------------------------------------ the owner's day

/** Today's date where the owner is, YYYY-MM-DD; UTC when their time zone isn't known. */
export function dayIn(timeZone: string | undefined, now = new Date()): string {
  if (timeZone) {
    try {
      // en-CA writes dates as YYYY-MM-DD.
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    } catch {
      // Not a time zone this runtime knows.
    }
  }
  return now.toISOString().slice(0, 10);
}
