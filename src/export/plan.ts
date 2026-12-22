// A job as a drawing in its own coordinates: eastings and northings in the
// job's unit, the way it would be drafted. The map draws everything from
// latitude and longitude; exports (PDF, DXF, DWG) are made from this instead,
// so a point sits exactly at the coordinates the crew stored.

import { lookupFeature, type FeatureLibrary, type LineStyle } from '../fxl';
import type { JxlDocument, JxlPoint } from '../jxl';
import { figureOutline, localPlane, offsetPolyline, type LineFigure, type LineProps, type Linework } from '../linework';
import { unitOf, type Unit } from '../properties';
import { DEFAULT_COLOR, isClosed, KIND_NAMES, outline as sketchOutline, type SketchFeature } from '../sketch';

export interface PlanPoint {
  /** Its index in the job. */
  index: number;
  name: string;
  code: string;
  x: number;
  y: number;
  z?: number;
  color: string;
  /** Name of the library's symbol for the point's first code, if it has one. */
  symbol?: string;
  /** The layer a CAD drawing puts it on. */
  layer: string;
  /** A vertex of the linework, so the line already shows where it is. */
  onLine: boolean;
}

export interface PlanLine {
  code: string;
  description: string;
  color: string;
  polygon: boolean;
  fill?: string;
  fillOpacity?: number;
  /** The library's line style, with its pattern in millimeters on paper. */
  style?: LineStyle;
  styleScale: number;
  /** The layer a CAD drawing puts it on. */
  layer: string;
  pts: [number, number][];
}

export interface Plan {
  /** x is east and y is north, in this unit. */
  unit: Unit;
  /**
   * `grid`: the job's own grid coordinates. `plane`: the job has none, so a
   * flat plane around it, measured from its middle.
   */
  frame: 'grid' | 'plane';
  points: PlanPoint[];
  lines: PlanLine[];
  /**
   * Points that had only a latitude and longitude, placed on the grid from
   * the points that have both. `worst` is how far that fit misses the points
   * it was made from, in the plan's unit.
   */
  fitted: { count: number; worst: number };
}

export interface PlanColors {
  point: (p: JxlPoint) => string;
  /** The color for a line, from its code and the library's color for it if any. */
  line: (code: string, libraryColor?: string) => string;
}

/**
 * The CAD layer for a code: the library's layer for it, else the code without
 * its string number (EP1 and EP2 share EP), else `fallback`.
 */
function layerOf(code: string, library: FeatureLibrary | undefined, fallback: string): string {
  return lookupFeature(library, code)?.layer || code.replace(/\d+$/, '') || code || fallback;
}

/** A least-squares shift, turn and scale from one plane to another. */
export function similarity(from: [number, number][], to: [number, number][]): ((x: number, y: number) => [number, number]) | undefined {
  const n = from.length;
  if (n < 2) return undefined;
  const mean = (pts: [number, number][], i: 0 | 1) => pts.reduce((s, p) => s + p[i], 0) / n;
  const [fx, fy, tx, ty] = [mean(from, 0), mean(from, 1), mean(to, 0), mean(to, 1)];
  let [a, b, d] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [x, y, u, v] = [from[i][0] - fx, from[i][1] - fy, to[i][0] - tx, to[i][1] - ty];
    a += x * u + y * v;
    b += x * v - y * u;
    d += x * x + y * y;
  }
  if (d < 1e-12) return undefined;
  a /= d;
  b /= d;
  return (x, y) => [tx + a * (x - fx) - b * (y - fy), ty + b * (x - fx) + a * (y - fy)];
}

export function buildPlan(doc: JxlDocument, linework: Linework | undefined, library: FeatureLibrary | undefined, colors: PlanColors): Plan {
  const unit = unitOf(doc.crs.distanceUnits);
  const located = doc.points.filter((p) => !p.deleted && p.coords.mapLat !== undefined && p.coords.mapLon !== undefined);
  // Latitude and longitude are flattened onto a plane that is true to the
  // ellipsoid in both directions. The map's own plane, which the linework is
  // built in, treats the earth as a ball: that is a quarter of a percent out
  // east to west, too much for a drawing made to scale.
  const plane = groundPlane(located);
  const linePlane = localPlane(located);
  const onPlane = (p: JxlPoint) => plane(p.coords.mapLon!, p.coords.mapLat!);
  const hasGrid = (p: JxlPoint) => p.coords.north !== undefined && p.coords.east !== undefined;

  // The fit from the map's plane to the grid is made from the points in the
  // thick of the job. A base station or control keyed in miles away would
  // bend it: a flat plane and a map projection part ways over that distance.
  const gridded = nearest(located.filter(hasGrid), onPlane);
  const toGrid = similarity(
    gridded.map(onPlane),
    gridded.map((p) => [p.coords.east!, p.coords.north!]),
  );
  // A job with grid coordinates is drawn in them, also when nothing has put
  // it on the map (assumed coordinates nobody has placed).
  const frame = doc.points.some((p) => !p.deleted && hasGrid(p)) ? 'grid' : 'plane';
  let worst = 0;
  if (toGrid) {
    for (const p of gridded) {
      const [e, n] = toGrid(...onPlane(p));
      worst = Math.max(worst, Math.hypot(e - p.coords.east!, n - p.coords.north!));
    }
  }

  /** Where a point goes on the plan, in meters. */
  const place = (p: JxlPoint): [number, number] | undefined => {
    if (p.deleted) return undefined;
    if (frame === 'grid' && hasGrid(p)) return [p.coords.east!, p.coords.north!];
    if (p.coords.mapLat === undefined || p.coords.mapLon === undefined) return undefined;
    // A point with no grid coordinates goes on the grid by the fit, or is left out.
    return frame === 'plane' ? onPlane(p) : toGrid?.(...onPlane(p));
  };
  /** A spot the linework gives in its own plane, such as where a curve is heading. */
  const fromPlane = (at: [number, number] | undefined): [number, number] | undefined => {
    if (!at) return undefined;
    const xy = plane(...linePlane.toLonLat(at[0], at[1]));
    return frame === 'plane' ? xy : toGrid?.(xy[0], xy[1]);
  };
  const scaled = ([x, y]: [number, number]): [number, number] => [x / unit.meters, y / unit.meters];

  const onLines = linework?.onLines ?? new Set<number>();
  const points: PlanPoint[] = [];
  let fittedCount = 0;
  for (const p of doc.points) {
    const at = place(p);
    if (!at) continue;
    if (frame === 'grid' && !hasGrid(p)) fittedCount++;
    const [x, y] = scaled(at);
    const first = p.code.split(/\s+/)[0];
    const symbol = lookupFeature(library, first)?.style.symbol;
    points.push({
      index: p.index,
      name: p.name,
      code: p.code,
      x,
      y,
      z: p.coords.elevation === undefined ? undefined : p.coords.elevation / unit.meters,
      color: colors.point(p),
      symbol: symbol && library?.symbols.get(symbol)?.strokes.length ? symbol : undefined,
      layer: layerOf(first, library, 'POINTS'),
      onLine: onLines.has(p.index),
    });
  }

  const lines: PlanLine[] = [];
  for (const f of linework?.figures ?? []) {
    const props: LineProps | undefined = linework!.lines.features[f.fid]?.properties;
    const pts = outline(f, (i) => place(doc.points[i]), fromPlane);
    if (!props || !pts || pts.length < 2) continue;
    const polygon = props.kind === 'polygon';
    if (polygon && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) pts.push(pts[0]);
    lines.push({
      code: props.code,
      description: props.description,
      color: colors.line(props.feature || props.code, props.color),
      polygon,
      fill: props.fill,
      fillOpacity: props.fillOpacity,
      style: props.lineStyle ? library?.lineStyles.get(props.lineStyle) : undefined,
      styleScale: props.scale,
      layer: layerOf(props.feature || props.code, library, 'LINES'),
      pts: pts.map(scaled),
    });
  }

  return { unit, frame, points, lines, fitted: { count: fittedCount, worst: fittedCount ? worst / unit.meters : 0 } };
}

/** The layer a CAD drawing puts what was drawn on the map by hand on. */
export const SKETCH_LAYER = 'SKETCH';

/**
 * What was drawn on the map by hand, as lines of the plan: lines, polygons
 * and circles drawn on the job's grid. Notes, pins and single points aren't lines,
 * and something drawn in latitude and longitude has no place on a grid plan.
 */
export function sketchLines(features: SketchFeature[], plan: Pick<Plan, 'unit' | 'frame'>): PlanLine[] {
  if (plan.frame !== 'grid') return [];
  const lines: PlanLine[] = [];
  for (const f of features) {
    if (f.frame !== 'grid' || (f.kind !== 'line' && !isClosed(f))) continue;
    const pts = sketchOutline(f).map(([e, n]): [number, number] => [e / plan.unit.meters, n / plan.unit.meters]);
    if (pts.length < 2) continue;
    if (isClosed(f)) pts.push(pts[0]);
    lines.push({ code: '', description: f.label ?? KIND_NAMES[f.kind], color: f.color ?? DEFAULT_COLOR, polygon: isClosed(f), styleScale: 1, layer: SKETCH_LAYER, pts });
  }
  return lines;
}

/** Meters east and north of the middle of some points, on the GRS80 ellipsoid. */
function groundPlane(points: JxlPoint[]): (lon: number, lat: number) => [number, number] {
  const n = points.length || 1;
  const lat0 = points.reduce((s, p) => s + p.coords.mapLat!, 0) / n;
  const lon0 = points.reduce((s, p) => s + p.coords.mapLon!, 0) / n;
  const r = Math.PI / 180;
  const [a, f] = [6378137, 1 / 298.257222101];
  const e2 = f * (2 - f);
  const w = Math.sqrt(1 - e2 * Math.sin(lat0 * r) ** 2);
  // Radii of curvature along the meridian and across it.
  const [meridian, across] = [(a * (1 - e2)) / w ** 3, a / w];
  return (lon, lat) => [(lon - lon0) * r * across * Math.cos(lat0 * r), (lat - lat0) * r * meridian];
}

/** The four fifths of some points nearest their middle (all of them when there are few). */
function nearest(points: JxlPoint[], at: (p: JxlPoint) => [number, number]): JxlPoint[] {
  if (points.length < 5) return points;
  const xy = points.map(at);
  const median = (i: 0 | 1) => xy.map((c) => c[i]).sort((a, b) => a - b)[Math.floor(xy.length / 2)];
  const [mx, my] = [median(0), median(1)];
  return points
    .map((p, i) => ({ p, d: Math.hypot(xy[i][0] - mx, xy[i][1] - my) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, Math.ceil(points.length * 0.8))
    .map(({ p }) => p);
}

/** A figure's outline through its points as the plan places them, in meters. */
function outline(
  f: LineFigure,
  place: (index: number) => [number, number] | undefined,
  fromPlane: (xy: [number, number] | undefined) => [number, number] | undefined,
): [number, number][] | undefined {
  const nodes = [];
  for (const n of f.nodes) {
    const at = place(n.index);
    if (!at) return undefined;
    nodes.push({ ...n, x: at[0], y: at[1] });
  }
  // Four times the vertices the map uses on curves: paper shows the corners.
  const pts = figureOutline({ ...f, nodes, lead: fromPlane(f.lead), trail: fromPlane(f.trail) }, 4);
  return f.offset ? offsetPolyline(pts, f.offset.line.offset) : pts;
}
