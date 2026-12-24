// Build linework from feature-coded points, the way Trimble Access and
// Business Center do: points with the same line code are joined in the order
// they were measured, and control codes after a feature code start and end
// lines, add curves, close figures and draw rectangles and circles.
//
// A point's code is a space-separated list such as "PCC1 BL R3" or
// "BARB EL BARB1 BL": each control code applies to the feature code before it.
// Codes ending in a number (PCC1, PCC2) are separate strings of the same
// feature, so they share a definition but never join to each other.

import type { Feature, FeatureCollection, LineString, Polygon } from 'geojson';
import {
  ACTIONS_WITH_VALUE,
  lookupControl,
  lookupFeature,
  type ControlAction,
  type FeatureDef,
  type FeatureLibrary,
  type OffsetLine,
} from './fxl';
import type { JxlPoint, Linestring } from './jxl';

export interface LineProps {
  /** Index into Linework.figures (and lines.features), for selecting it. */
  fid: number;
  /** The code as coded in the field, string number included (PCC1). */
  code: string;
  /** The library code it matched (PCC), if any. */
  feature: string;
  description: string;
  kind: 'line' | 'polygon';
  /** Library color; the map picks one when there's none. */
  color?: string;
  /** Polygon fill color and opacity. */
  fill?: string;
  fillOpacity?: number;
  /** Library line style name, and its scale. */
  lineStyle: string;
  scale: number;
  /** Drawn the other way from how it was measured. */
  reversed?: boolean;
  /** The fid of the same line as another file has it, which is the one drawn: a job and the office project made from it are often shown together. */
  twin?: number;
}

export interface CodeToken {
  code: string;
  def?: FeatureDef;
  controls: { code: string; action: ControlAction; value?: string; description: string }[];
}

/** How a figure's outline is built from its points. */
export type FigureShape = 'line' | 'join' | 'rectangle' | 'circleEdge' | 'circleCenter';

/** A point along a figure, in a local plane (meters east and north). */
export interface FigureNode {
  /** The point's index in the job. */
  index: number;
  name: string;
  x: number;
  y: number;
  curveStart?: 'arc' | 'tangentArc' | 'smooth';
  curveEnd?: boolean;
  /** The segment arriving here is a smooth curve (office linework, not field codes). */
  smoothIn?: boolean;
}

/** A drawn line or polygon, and how it was built from the job's points. */
export interface LineFigure {
  /** Its index in Linework.figures and in lines.features. */
  fid: number;
  code: string;
  def?: FeatureDef;
  shape: FigureShape;
  /** Drawn as a polygon (a library polygon feature) rather than a line. */
  polygon: boolean;
  /** Closed by a close code; rectangles and circles always are. */
  closed: boolean;
  nodes: FigureNode[];
  /** Rectangle width or circle radius keyed after the control code, in meters. */
  value?: number;
  /** A line the library draws alongside another figure, such as the back of a curb. */
  offset?: { of: number; line: OffsetLine };
  /**
   * Where a line joining this one at its start (lead) or end (trail) comes
   * from, so a smooth curve at that end runs on from it.
   */
  lead?: [number, number];
  trail?: [number, number];
  /**
   * What names the figure from one build of the linework to the next, within
   * its file: its code and the point it starts at (figureKey). An offset line
   * has the key of the figure it runs beside.
   */
  key: string;
  /**
   * Drawn the other way from how its points were measured, so the marks of a
   * line style (guardrail posts, a tree line's scallops) and its offset lines
   * fall on the other side. Its nodes stay in the order they were measured.
   */
  reversed?: boolean;
}

export interface Linework {
  lines: FeatureCollection<LineString | Polygon, LineProps>;
  /** How each feature in `lines` was built, by fid. */
  figures: LineFigure[];
  /** Line codes with no library definition, so drawn with default styling. */
  undefinedCodes: string[];
  /** Indexes of the points that are vertices of the linework. */
  onLines: Set<number>;
}

/** Split a point's code into feature codes, each with the control codes that follow it. */
export function parseCode(code: string, library?: FeatureLibrary): CodeToken[] {
  const tokens = code.trim().split(/\s+/).filter(Boolean);
  const out: CodeToken[] = [];
  // Control codes written before any feature code apply to the next one.
  let pending: CodeToken['controls'] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const control = lookupControl(library, t);
    // A code defined as a feature wins over the same text as a control.
    if (control && !library?.features.has(t)) {
      const c: CodeToken['controls'][number] = { code: t, action: control.action, description: control.description };
      // Joins take a point name; sizes and offsets take a number.
      const next = tokens[i + 1];
      if (ACTIONS_WITH_VALUE.has(control.action) && next !== undefined && (control.action === 'join' || isNumber(next))) {
        c.value = next;
        i++;
      }
      (out.length ? out[out.length - 1].controls : pending).push(c);
      continue;
    }
    out.push({ code: t, def: lookupFeature(library, t), controls: pending });
    pending = [];
  }
  return out;
}

function isNumber(s: string) {
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s);
}

/** A figure still being collected. */
type Draft = Omit<LineFigure, 'fid' | 'polygon' | 'key'>;

/**
 * The name a figure keeps from one build of the linework to the next: its
 * code and the point it starts at, as measured, such as "GR1@1012". A join
 * adds the point it joins to, a rectangle or circle its shape. Points added
 * at the end of a line on a later day leave its key as it was.
 */
export function figureKey(f: Pick<LineFigure, 'code' | 'shape' | 'nodes'>): string {
  const at = `${f.code}@${f.nodes[0]?.name ?? ''}`;
  if (f.shape === 'join') return `join:${at}>${f.nodes[1]?.name ?? ''}`;
  return f.shape === 'line' ? at : `${f.shape}:${at}`;
}

/** Which of a file's figures are drawn the other way, by figureKey. */
export type Reversed = ReadonlySet<string>;

/**
 * Join the job's points into lines. `unit` is meters per job distance unit,
 * for the sizes keyed after rectangle and circle codes.
 */
export function buildLinework(points: JxlPoint[], library?: FeatureLibrary, unit = 1, shared?: Plane, reversed?: Reversed): Linework {
  const located = points.filter(isLocated);
  const plane = shared ?? localPlane(located);
  const parsed = located.map((p) => ({ p, tokens: parseCode(p.code, library) }));

  // Without a library, a code is a line if it ever carries a control code.
  const inferredLines = new Set<string>();
  for (const { tokens } of parsed) for (const t of tokens) if (t.controls.length) inferredLines.add(t.code);
  const isLine = (t: CodeToken) => (t.def ? t.def.kind !== 'point' : inferredLines.has(t.code));

  const open = new Map<string, Draft>();
  const shapes = new Map<string, Draft>();
  const byName = new Map<string, FigureNode>();
  const { figures, features, emit } = emitter(plane, reversed);
  const undefinedCodes = new Set<string>();
  const onLines = new Set<number>();

  const flush = (code: string) => {
    const f = open.get(code);
    if (!f) return;
    open.delete(code);
    emit(f);
  };

  // A shape with too few points, or in a line, is drawn through the points it has.
  const finishShape = (s: Draft, final = false) => {
    if (shapeRing(s)) emit(s);
    else if (final) emit({ ...s, shape: 'line', closed: false });
  };

  for (const { p, tokens } of parsed) {
    const [x, y] = plane.toXY(p.coords.mapLon!, p.coords.mapLat!);
    for (const t of tokens) {
      if (!isLine(t)) continue;
      if (!t.def) undefinedCodes.add(t.code);
      onLines.add(p.index);
      const node: FigureNode = { index: p.index, name: p.name, x, y };
      const actions = new Set(t.controls.map((c) => c.action));
      const value = (a: ControlAction) => t.controls.find((c) => c.action === a)?.value;

      const shape = shapes.get(t.code);
      if (shape) {
        shape.nodes.push(node);
        const need = shape.shape === 'circleCenter' ? 2 : shape.shape === 'rectangle' && shape.value !== undefined ? 2 : 3;
        if (shape.nodes.length >= need) {
          finishShape(shape);
          shapes.delete(t.code);
        }
        continue;
      }

      const shapeKind = (['rectangle', 'circleEdge', 'circleCenter'] as const).find((k) => actions.has(k));
      if (shapeKind) {
        flush(t.code);
        const v = Number(value(shapeKind));
        const s: Draft = { code: t.code, def: t.def, shape: shapeKind, nodes: [node], closed: true };
        if (Number.isFinite(v) && v > 0) s.value = v * unit;
        if (shapeKind === 'circleCenter' && s.value !== undefined) finishShape(s);
        else shapes.set(t.code, s);
        continue;
      }

      if (actions.has('start')) flush(t.code);
      if (!actions.has('noJoin')) {
        let f = open.get(t.code);
        if (!f) open.set(t.code, (f = { code: t.code, def: t.def, shape: 'line', nodes: [], closed: false }));
        if (actions.has('arcStart')) node.curveStart = 'arc';
        if (actions.has('tangentArcStart')) node.curveStart = 'tangentArc';
        if (actions.has('curveStart')) node.curveStart = 'smooth';
        if (actions.has('arcEnd') || actions.has('tangentArcEnd') || actions.has('curveEnd')) node.curveEnd = true;
        f.nodes.push(node);
      }
      const target = value('join');
      const to = target !== undefined ? byName.get(target) : undefined;
      if (to) emit({ code: t.code, def: t.def, shape: 'join', nodes: [node, to], closed: false });
      if (actions.has('close')) {
        const f = open.get(t.code);
        if (f) f.closed = true;
        flush(t.code);
      }
      if (actions.has('end')) flush(t.code);
    }
    byName.set(p.name, { index: p.index, name: p.name, x, y });
  }
  for (const code of [...open.keys()]) flush(code);
  for (const s of shapes.values()) finishShape(s, true);

  return { lines: { type: 'FeatureCollection', features }, figures, undefinedCodes: [...undefinedCodes].sort(), onLines };
}


/** Turns figures into map features, with the library's styles and offset lines, each the way it runs. */
function emitter(plane: Plane, reversed?: Reversed) {
  const figures: LineFigure[] = [];
  const features: Feature<LineString | Polygon, LineProps>[] = [];
  // Two figures with the same code starting at the same point are told apart by the order they were made in.
  const keys = new Map<string, number>();
  const emit = (draft: Draft) => {
    let key = figureKey(draft);
    const seen = (keys.get(key) ?? 0) + 1;
    keys.set(key, seen);
    if (seen > 1) key += `#${seen}`;
    const turned = !!reversed?.has(key);
    const coords = figureOutline({ ...draft, reversed: turned });
    if (coords.length < 2) return;
    const f: LineFigure = { ...draft, key, fid: figures.length, polygon: draft.def?.kind === 'polygon' && coords.length >= 3 };
    if (turned) f.reversed = true;
    figures.push(f);
    const ring = coords.map(([x, y]) => plane.toLonLat(x, y));
    const style = f.def?.style;
    const props: LineProps = {
      fid: f.fid,
      code: f.code,
      feature: f.def?.code ?? '',
      description: f.def?.description ?? '',
      kind: f.polygon ? 'polygon' : 'line',
      lineStyle: style?.lineStyle ?? '',
      scale: style?.lineStyleScale ?? 1,
    };
    if (style?.color) props.color = style.color;
    if (turned) props.reversed = true;
    if (f.polygon && style?.fill) {
      props.fill = style.fill;
      props.fillOpacity = style.fillOpacity ?? 0.5;
    }
    if (f.polygon) {
      const closed = sameXY(coords[0], coords[coords.length - 1]) ? ring : [...ring, ring[0]];
      features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [closed] }, properties: props });
    } else {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring }, properties: props });
    }
    // Parallel lines the library adds, such as the back of a curb.
    for (const o of f.def?.offsets ?? []) {
      if (!o.offset) continue;
      const parallel: LineFigure = { ...f, fid: figures.length, polygon: false, offset: { of: f.fid, line: o } };
      figures.push(parallel);
      const line = offsetPolyline(coords, o.offset).map(([x, y]) => plane.toLonLat(x, y));
      const oprops: LineProps = { ...props, fid: parallel.fid, kind: 'line', description: o.name || props.description, lineStyle: o.lineStyle ?? '' };
      delete oprops.fill;
      delete oprops.fillOpacity;
      if (o.color) oprops.color = o.color;
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: oprops });
    }
  };

  return { figures, features, emit };
}

/**
 * Lines the office drew (TBC linestrings), through the job's points by ID,
 * styled from the library by feature code. A smooth segment at either end of
 * a line carries on from a line that meets it there.
 */
export function buildLineworkFromLinestrings(points: JxlPoint[], linestrings: Linestring[], library?: FeatureLibrary, shared?: Plane, reversed?: Reversed): Linework {
  const located = points.filter(isLocated);
  const plane = shared ?? localPlane(located);
  const byId = new Map(located.map((p) => [p.id, p]));
  const { figures, features, emit } = emitter(plane, reversed);
  const undefinedCodes = new Set<string>();
  const onLines = new Set<number>();
  const nodesOf = (l: Linestring) =>
    l.vertices.flatMap((v): FigureNode[] => {
      const p = byId.get(v.id);
      if (!p) return [];
      const [x, y] = plane.toXY(p.coords.mapLon!, p.coords.mapLat!);
      return [{ index: p.index, name: p.name, x, y, ...(v.smooth && { smoothIn: true }) }];
    });
  const lines = linestrings.map((l) => ({ l, nodes: nodesOf(l) })).filter((x) => x.nodes.length >= 2);
  // Where another line ends at a point, the point before it there.
  const neighbor = (index: number, self: (typeof lines)[number]): [number, number] | undefined => {
    for (const other of lines) {
      if (other === self || other.l.closed) continue;
      const n = other.nodes;
      if (n[n.length - 1].index === index) return [n[n.length - 2].x, n[n.length - 2].y];
      if (n[0].index === index) return [n[1].x, n[1].y];
    }
    return undefined;
  };
  for (const line of lines) {
    const { l, nodes } = line;
    const def = lookupFeature(library, l.code);
    if (l.code && !def) undefinedCodes.add(l.code);
    for (const n of nodes) onLines.add(n.index);
    const draft: Draft = { code: l.code || l.name, def, shape: 'line', nodes, closed: l.closed };
    if (!l.closed) {
      const lead = neighbor(nodes[0].index, line);
      const trail = neighbor(nodes[nodes.length - 1].index, line);
      if (lead) draft.lead = lead;
      if (trail) draft.trail = trail;
    }
    emit(draft);
  }
  return { lines: { type: 'FeatureCollection', features }, figures, undefinedCodes: [...undefinedCodes].sort(), onLines };
}

/**
 * The job's linework: the office's lines when the file has them, else built
 * from the field codes. `reversed` names the figures drawn the other way.
 */
export function lineworkFor(doc: { points: JxlPoint[]; linestrings?: Linestring[] }, library?: FeatureLibrary, unit = 1, plane?: Plane, reversed?: Reversed): Linework {
  return doc.linestrings?.length
    ? buildLineworkFromLinestrings(doc.points, doc.linestrings, library, plane, reversed)
    : buildLinework(doc.points, library, unit, plane, reversed);
}

/**
 * The linework of several files shown together. Each file's lines are built
 * from its own points alone, so a line never runs on from one file into the
 * next, and a join names a point of its own file. They are built in the one
 * plane, the one a plan of all of them is drawn in, and numbered as one set.
 * `unit` is each file's own unit, in meters, for the sizes typed after a code.
 */
export function lineworkForFiles(files: { points: JxlPoint[]; linestrings?: Linestring[]; unit?: number; reversed?: Reversed }[], library?: FeatureLibrary): Linework {
  if (files.length === 1) return lineworkFor(files[0], library, files[0].unit, undefined, files[0].reversed);
  const plane = localPlane(files.flatMap((f) => f.points.filter(isLocated)));
  const lines: Linework['lines'] = { type: 'FeatureCollection', features: [] };
  const figures: LineFigure[] = [];
  const undefinedCodes = new Set<string>();
  const onLines = new Set<number>();
  const counts: number[] = [];
  for (const file of files) {
    const own = lineworkFor(file, library, file.unit, plane, file.reversed);
    counts.push(own.figures.length);
    // A figure's fid is its place in both lists, so each file's are moved up past the ones before.
    const by = figures.length;
    for (const f of own.figures) figures.push({ ...f, fid: f.fid + by, ...(f.offset && { offset: { ...f.offset, of: f.offset.of + by } }) });
    for (const feature of own.lines.features) lines.features.push({ ...feature, properties: { ...feature.properties, fid: feature.properties.fid + by } });
    for (const code of own.undefinedCodes) undefinedCodes.add(code);
    for (const i of own.onLines) onLines.add(i);
  }
  markTwins(figures, lines, counts.flatMap((n, i) => Array<number>(n).fill(i)), files.map((f) => !!f.linestrings?.length));
  return { lines, figures, undefinedCodes: [...undefinedCodes].sort(), onLines };
}

/** How far apart, in meters, a point can be in a job and in the office project after its adjustment. */
const SAME_POINT = 1;

/**
 * Draw a line once when two files hold it: the same feature through the same
 * points, whichever way round. The one a crew turned round stands, then the
 * office's, where a guardrail or a tree line has been put on its proper side;
 * drawn over the field's, its marks would show on both sides.
 */
function markTwins(figures: LineFigure[], lines: Linework['lines'], fileOf: number[], office: boolean[]) {
  const rank = (f: LineFigure) => (f.reversed ? 2 : 0) + (office[fileOf[f.fid]] ? 1 : 0);
  const kept = new Map<string, LineFigure[]>();
  for (const f of [...figures].sort((a, b) => rank(b) - rank(a) || a.fid - b.fid)) {
    if (f.offset || !f.nodes.length) continue;
    const names = f.nodes.map((n) => n.name);
    const back = [...names].reverse();
    const turned = back.join('\n') < names.join('\n');
    const nodes = turned ? [...f.nodes].reverse() : f.nodes;
    const key = [f.code.replace(/\d+$/, ''), f.shape, f.closed, ...(turned ? back : names)].join('\n');
    const same = kept.get(key);
    const twin = same?.find((g) => {
      if (fileOf[g.fid] === fileOf[f.fid]) return false;
      const other = g.nodes[0].name === nodes[0].name ? g.nodes : [...g.nodes].reverse();
      return nodes.every((n, i) => Math.hypot(n.x - other[i].x, n.y - other[i].y) <= SAME_POINT);
    });
    if (twin) lines.features[f.fid].properties.twin = twin.fid;
    else if (same) same.push(f);
    else kept.set(key, [f]);
  }
  // What the library draws beside a line goes with it.
  for (const f of figures) {
    if (f.offset && lines.features[f.offset.of]?.properties.twin !== undefined) lines.features[f.fid].properties.twin = lines.features[f.offset.of].properties.twin;
  }
}

/** A point that isn't deleted and has a place on the map. */
const isLocated = (p: JxlPoint) => !p.deleted && p.coords.mapLat !== undefined && p.coords.mapLon !== undefined;

/**
 * A figure's outline from its points' x/y, with curves densified and shapes
 * completed. `detail` multiplies the number of vertices on curves: the map
 * needs few, measuring along a curve more.
 */
export function figureOutline(f: Pick<LineFigure, 'shape' | 'nodes' | 'closed' | 'value' | 'lead' | 'trail' | 'reversed'>, detail = 1): [number, number][] {
  const coords = measuredOutline(f, detail);
  // The same shape, run the other way: curves are worked out from the points in the order they were measured.
  return f.reversed ? coords.reverse() : coords;
}

function measuredOutline(f: Pick<LineFigure, 'shape' | 'nodes' | 'closed' | 'value' | 'lead' | 'trail'>, detail: number): [number, number][] {
  const pts = f.nodes.map((n): [number, number] => [n.x, n.y]);
  if (f.shape === 'join') return pts;
  if (f.shape !== 'line') return shapeRing(f, detail) ?? pts;
  if (f.nodes.some((n) => n.smoothIn)) return smoothPath(pts, f.nodes.map((n) => !!n.smoothIn), f.closed, f.lead, f.trail, detail);
  const coords = figureCoords(f.nodes, detail, f.closed);
  if (f.closed && f.nodes.length >= 3 && !sameXY(coords[0], coords[coords.length - 1])) coords.push(coords[0]);
  return coords;
}

/** The closed outline of a rectangle or circle, or undefined until it has enough points. */
function shapeRing(f: Pick<LineFigure, 'shape' | 'nodes' | 'value'>, detail = 1): [number, number][] | undefined {
  const pts = f.nodes.map((n): [number, number] => [n.x, n.y]);
  if (f.shape === 'rectangle') return rectangle(pts, f.value);
  if (f.shape === 'circleEdge') return pts.length >= 3 ? circleThrough(pts[0], pts[1], pts[2], detail) : undefined;
  if (f.shape === 'circleCenter') {
    const r = f.value ?? (pts.length >= 2 ? Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) : 0);
    return r > 0 ? circle(pts[0], r, detail) : undefined;
  }
  return undefined;
}

/** Vertices of a figure, with its curves densified. */
function figureCoords(nodes: FigureNode[], detail: number, closed = false): [number, number][] {
  if (!nodes.length) return [];
  const xy = (n: FigureNode): [number, number] => [n.x, n.y];
  const out: [number, number][] = [xy(nodes[0])];
  let i = 0;
  while (i < nodes.length - 1) {
    const kind = nodes[i].curveStart;
    if (!kind) {
      out.push(xy(nodes[++i]));
      continue;
    }
    // The curve runs to its end code, or to the end of the line. The end of
    // one curve can start the next.
    let j = i + 1;
    const smooth = kind === 'smooth';
    while (j < nodes.length - 1 && (!nodes[j].curveEnd || (smooth && nodes[j].curveStart === 'smooth'))) j++;
    if (smooth) {
      // As Business Center draws the same codes: the curve runs on from the straight before it and into the one after.
      const lead = i > 0 ? nodes[i - 1] : closed ? nodes[nodes.length - 1] : undefined;
      const trail = j < nodes.length - 1 ? nodes[j + 1] : closed ? nodes[0] : undefined;
      const run = nodes.slice(i, j + 1).map(xy);
      out.push(...smoothPath(run, run.map(() => true), false, lead && xy(lead), trail && xy(trail), detail).slice(1));
      i = j;
      continue;
    }
    const before = i > 0 ? xy(nodes[i - 1]) : undefined;
    out.push(...curve(nodes.slice(i, j + 1).map(xy), kind, before, detail).slice(1));
    i = j;
  }
  return out;
}

function curve(pts: [number, number][], kind: 'arc' | 'tangentArc', before: [number, number] | undefined, detail: number): [number, number][] {
  if (pts.length === 2 && kind === 'tangentArc' && before) return tangentArc(before, pts[0], pts[1], detail);
  if (pts.length === 3) return arcThrough(pts[0], pts[1], pts[2], detail) ?? pts;
  if (pts.length >= 3) return catmullRom(pts, detail);
  return pts;
}

/** Circular arc from a through b to c, or undefined if they're in a line. */
export function arcThrough(a: [number, number], b: [number, number], c: [number, number], detail = 1): [number, number][] | undefined {
  const center = circumcenter(a, b, c);
  if (!center) return undefined;
  const r = Math.hypot(a[0] - center[0], a[1] - center[1]);
  const ang = (p: [number, number]) => Math.atan2(p[1] - center[1], p[0] - center[0]);
  const a0 = ang(a);
  // Sweep in the direction that passes through b.
  const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
  let sweep = ang(c) - a0;
  if (ccw && sweep < 0) sweep += 2 * Math.PI;
  if (!ccw && sweep > 0) sweep -= 2 * Math.PI;
  return arcPoints(center, r, a0, sweep, a, c, detail);
}

function tangentArc(before: [number, number], a: [number, number], b: [number, number], detail: number): [number, number][] {
  const tx = a[0] - before[0];
  const ty = a[1] - before[1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const cross = tx * dy - ty * dx;
  const tl = Math.hypot(tx, ty);
  if (!tl || Math.abs(cross) < 1e-9 * tl * Math.hypot(dx, dy)) return [a, b];
  // Center lies on the normal to the tangent at a, equidistant from a and b.
  const nx = -ty / tl;
  const ny = tx / tl;
  const t = (dx * dx + dy * dy) / (2 * (dx * nx + dy * ny));
  const center: [number, number] = [a[0] + nx * t, a[1] + ny * t];
  const r = Math.abs(t);
  const a0 = Math.atan2(a[1] - center[1], a[0] - center[0]);
  let sweep = Math.atan2(b[1] - center[1], b[0] - center[0]) - a0;
  if (cross > 0 && sweep < 0) sweep += 2 * Math.PI;
  if (cross < 0 && sweep > 0) sweep -= 2 * Math.PI;
  return arcPoints(center, r, a0, sweep, a, b, detail);
}

function arcPoints(
  center: [number, number],
  r: number,
  a0: number,
  sweep: number,
  first: [number, number],
  last: [number, number],
  detail: number,
): [number, number][] {
  // About one vertex every 3°, so curves stay smooth at any zoom.
  const steps = Math.ceil(Math.max(8, Math.abs(sweep) / (Math.PI / 60)) * detail);
  const out: [number, number][] = [first];
  for (let k = 1; k < steps; k++) {
    const t = a0 + (sweep * k) / steps;
    out.push([center[0] + r * Math.cos(t), center[1] + r * Math.sin(t)]);
  }
  out.push(last);
  return out;
}

function circumcenter(a: [number, number], b: [number, number], c: [number, number]): [number, number] | undefined {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const scale = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1])) ** 2;
  if (!scale || Math.abs(d) < 1e-9 * scale) return undefined;
  const a2 = a[0] ** 2 + a[1] ** 2;
  const b2 = b[0] ** 2 + b[1] ** 2;
  const c2 = c[0] ** 2 + c[1] ** 2;
  return [
    (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d,
    (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d,
  ];
}

export function circleThrough(a: [number, number], b: [number, number], c: [number, number], detail = 1): [number, number][] | undefined {
  const center = circumcenter(a, b, c);
  return center && circle(center, Math.hypot(a[0] - center[0], a[1] - center[1]), detail);
}

function circle(center: [number, number], r: number, detail = 1): [number, number][] {
  const out: [number, number][] = [];
  const steps = 72 * detail;
  for (let k = 0; k <= steps; k++) {
    const t = (k / steps) * 2 * Math.PI;
    out.push([center[0] + r * Math.cos(t), center[1] + r * Math.sin(t)]);
  }
  return out;
}

/**
 * Rectangle from two adjacent corners and either a point on the opposite
 * side or a width (positive to the right of the first side).
 */
export function rectangle(pts: [number, number][], width?: number): [number, number][] | undefined {
  if (pts.length < 2) return undefined;
  const [a, b] = pts;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!len) return undefined;
  // Unit normal to the left of a → b.
  const nx = -dy / len;
  const ny = dx / len;
  let w: number;
  if (pts.length >= 3) w = (pts[2][0] - a[0]) * nx + (pts[2][1] - a[1]) * ny;
  else if (width !== undefined) w = -width;
  else return undefined;
  return [a, b, [b[0] + nx * w, b[1] + ny * w], [a[0] + nx * w, a[1] + ny * w], a];
}

/**
 * A line of straights and smooth curves, as TBC draws a linestring. Each
 * smooth segment is a cubic Hermite curve. At a vertex between a straight and
 * a curve the curve runs on along the straight; between two curves it takes
 * the direction halfway between its two chords. `smooth[i]` is for the
 * segment arriving at point i.
 */
function smoothPath(
  pts: [number, number][],
  smooth: boolean[],
  closed: boolean,
  lead: [number, number] | undefined,
  trail: [number, number] | undefined,
  detail: number,
): [number, number][] {
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const at = (i: number) => pts[((i % n) + n) % n];
  const isSmooth = (seg: number) => smooth[(seg + 1) % n] === true;
  const unit = (a: [number, number], b: [number, number]): [number, number] | undefined => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return d > 1e-9 ? [(b[0] - a[0]) / d, (b[1] - a[1]) / d] : undefined;
  };
  // Direction of the line through point i.
  const tangent = (i: number): [number, number] | undefined => {
    const before = closed || i > 0 ? at(i - 1) : lead;
    const after = closed || i < n - 1 ? at(i + 1) : trail;
    const inSmooth = closed || i > 0 ? isSmooth(i - 1) : false;
    const outSmooth = closed || i < n - 1 ? isSmooth(i) : false;
    const din = before && unit(before, at(i));
    const dout = after && unit(at(i), after);
    if (din && dout) {
      if (inSmooth && !outSmooth) return dout;
      if (outSmooth && !inSmooth) return din;
      return unit([0, 0], [din[0] + dout[0], din[1] + dout[1]]) ?? dout;
    }
    return undefined;
  };
  const out: [number, number][] = [pts[0]];
  for (let s = 0; s < segs; s++) {
    const a = at(s);
    const b = at(s + 1);
    if (!isSmooth(s)) {
      out.push(b);
      continue;
    }
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const chord = unit(a, b) ?? [1, 0];
    let ta = tangent(s);
    let tb = tangent(s + 1);
    // An open end with nothing beyond it: the curve's own natural end.
    if (!ta && tb) ta = unit([0, 0], [2 * chord[0] - tb[0], 2 * chord[1] - tb[1]]) ?? chord;
    if (!tb && ta) tb = unit([0, 0], [2 * chord[0] - ta[0], 2 * chord[1] - ta[1]]) ?? chord;
    ta ??= chord;
    tb ??= chord;
    const steps = 12 * detail;
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
      const h10 = u ** 3 - 2 * u ** 2 + u;
      const h01 = -2 * u ** 3 + 3 * u ** 2;
      const h11 = u ** 3 - u ** 2;
      out.push(
        k === steps
          ? b
          : [h00 * a[0] + h10 * len * ta[0] + h01 * b[0] + h11 * len * tb[0], h00 * a[1] + h10 * len * ta[1] + h01 * b[1] + h11 * len * tb[1]],
      );
    }
  }
  return out;
}

/** Centripetal Catmull–Rom spline through every point. */
function catmullRom(pts: [number, number][], detail: number): [number, number][] {
  const out: [number, number][] = [pts[0]];
  const p = [pts[0], ...pts, pts[pts.length - 1]];
  // Mirror the end points so the curve leaves and arrives along the chords.
  p[0] = [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]];
  const n = pts.length;
  p[p.length - 1] = [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]];
  for (let i = 1; i < p.length - 2; i++) {
    const [p0, p1, p2, p3] = [p[i - 1], p[i], p[i + 1], p[i + 2]];
    const knot = (u: [number, number], v: [number, number]) => Math.max(Math.sqrt(Math.hypot(v[0] - u[0], v[1] - u[1])), 1e-6);
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const steps = 12 * detail;
    for (let k = 1; k <= steps; k++) {
      const t = t1 + ((t2 - t1) * k) / steps;
      const lerp = (u: [number, number], v: [number, number], ta: number, tb: number): [number, number] => {
        const s = (t - ta) / (tb - ta);
        return [u[0] + (v[0] - u[0]) * s, u[1] + (v[1] - u[1]) * s];
      };
      const a1 = lerp(p0, p1, 0, t1);
      const a2 = lerp(p1, p2, t1, t2);
      const a3 = lerp(p2, p3, t2, t3);
      const b1 = lerp(a1, a2, 0, t2);
      const b2 = lerp(a2, a3, t1, t3);
      out.push(k === steps ? p2 : lerp(b1, b2, t1, t2));
    }
  }
  return out;
}

/** A polyline moved sideways, positive to the right, with mitred corners. */
export function offsetPolyline(pts: [number, number][], d: number): [number, number][] {
  const normals: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy) || 1;
    normals.push([dy / len, -dx / len]);
  }
  return pts.map((p, i) => {
    const a = normals[Math.max(0, i - 1)] ?? [0, 0];
    const b = normals[Math.min(normals.length - 1, i)] ?? a;
    const nx = a[0] + b[0];
    const ny = a[1] + b[1];
    const len = Math.hypot(nx, ny);
    if (len < 1e-9) return [p[0] + a[0] * d, p[1] + a[1] * d];
    // Keep the offset distance on both segments, up to a 4× mitre.
    const cos = (nx / len) * a[0] + (ny / len) * a[1];
    const k = d / Math.max(cos, 0.25);
    return [p[0] + (nx / len) * k, p[1] + (ny / len) * k];
  });
}

function sameXY(a: [number, number], b: [number, number]) {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

/** The plane the map's linework is built in (localPlane). */
export type Plane = ReturnType<typeof localPlane>;

/**
 * A flat east/north plane in meters around the job. Over a few kilometers the
 * error is far below a millimeter in shape, and lines meet the drawn points
 * exactly because both use the map positions.
 */
export function localPlane(points: JxlPoint[]) {
  const lat0 = points.length ? points.reduce((s, p) => s + p.coords.mapLat!, 0) / points.length : 0;
  const lon0 = points.length ? points.reduce((s, p) => s + p.coords.mapLon!, 0) / points.length : 0;
  const r = Math.PI / 180;
  const my = 6371008.8 * r;
  const mx = my * Math.cos(lat0 * r);
  return {
    toXY: (lon: number, lat: number): [number, number] => [(lon - lon0) * mx, (lat - lat0) * my],
    toLonLat: (x: number, y: number): [number, number] => [lon0 + x / mx, lat0 + y / my],
  };
}
