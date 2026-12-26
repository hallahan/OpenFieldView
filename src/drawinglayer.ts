// A drawing's own linework on the map: the lines, arcs, fills, blocks and
// text of a CAD drawing's model space (.dwg, .dxf, .dgn), a shapefile's
// shapes or a road's alignments, in the drawing's colors, under the job's
// points. Each drawing is a map layer that can be hidden, zoomed to or
// removed, with its own layers switched on and off.
//
// A drawing is in grid coordinates, so it goes on the map the way the open
// job's grid does: through the job's coordinate system, or wherever the job
// was placed by hand. One that says what its coordinate system is goes
// through that. Text is drawn at its true size on the ground, so it
// reads when zoomed in and gets out of the way when zoomed out.

import maplibregl, { type ExpressionSpecification, type GeoJSONSource, type LayerSpecification } from 'maplibre-gl';
import type { Feature, FeatureCollection, Position } from 'geojson';
import { skippedSummary, type Drawing } from './c3d';
import { DRAWING_FILE } from './drawings';
import type { Model, Prim } from './dwg/draw/model.js';
import { visibleColor } from './linemap';
import { esc, sourceRows } from './util';

/** Where a grid position in meters lands on the map: [longitude, latitude]. */
export type ToMap = (north: number, east: number) => [number, number] | undefined;

/** How drawings get on the map just now, or why they can't. */
export type Placing =
  | {
      toMap: ToMap;
      /** Meters in one drawing unit. */
      meters: number;
      /** Whether a grid position plausibly belongs to the coordinate system: assumed coordinates don't. */
      fits?: (north: number, east: number) => boolean;
      /** The coordinate system's name, for saying a drawing doesn't fit it. */
      system?: string;
      /** The other way: the grid position [north, east] in meters of a place on the map, for drawing on it. */
      toGrid?: (lon: number, lat: number) => [number, number] | undefined;
    }
  | { why: string };

export interface DrawingLayerOptions {
  map: maplibregl.Map;
  placing: (drawing: Drawing) => Placing;
  /** The basemap behind the linework: CAD colors are tuned for it. */
  basemap: () => string;
  /** Layers the drawings are kept beneath (survey lines and points). */
  above: () => string[];
  /** A drawing was taken off the list. */
  removed?: () => void;
  /** When a file was uploaded to the field book, and which version it is, for the pop-up of what was tapped in it. */
  uploaded?: (fileName: string) => { day: string; version?: string } | undefined;
}

interface Layer {
  id: number;
  fileName: string;
  name: string;
  drawing: Drawing;
  model: Model;
  visible: boolean;
  /** CAD layers switched off here, by name. */
  off: Set<string>;
  /** Why it isn't on the map, when it isn't. */
  problem: string;
}

/** A capital letter's height as a share of the font's size, for Noto Sans. */
const CAP_HEIGHT = 0.714;
/** Text smaller than this many pixels is left off: it would only be specks. */
const MIN_TEXT_PX = 6.5;
const EARTH = 40075016.686;
/** What has arrowheads, which are solid. Other fills are areas, and let the map show through. */
const ARROWED = /^(DIMENSION|LEADER|MULTILEADER)/;
const INK = '#23231f';
const SOURCES = ['fill', 'line', 'text'] as const;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** What an entity is called, from its DXF name. */
export function entityName(src: string | undefined): string {
  if (!src) return 'Object';
  const plain: Record<string, string> = {
    LINE: 'Line', LWPOLYLINE: 'Polyline', POLYLINE_2D: 'Polyline', POLYLINE_3D: '3D polyline', ARC: 'Arc', CIRCLE: 'Circle', ELLIPSE: 'Ellipse',
    SPLINE: 'Spline', TEXT: 'Text', MTEXT: 'Text', INSERT: 'Block', HATCH: 'Hatch', SOLID: 'Solid fill', POINT: 'Point', '3DFACE': '3D face',
    MULTILEADER: 'Leader', DIMENSION_LINEAR: 'Dimension', DIMENSION_ALIGNED: 'Dimension',
    POLYGON: 'Area', TANGENT: 'Straight', CURVE: 'Curve', SPIRAL: 'Spiral', STATION: 'Station', PARCEL: 'Parcel', PLAN_FEATURE: 'Line',
  };
  if (plain[src]) return plain[src];
  if (src.startsWith('AECC_')) return `Civil 3D ${src.slice(5).toLowerCase().replace(/_/g, ' ')}`;
  return src.toLowerCase().replace(/_/g, ' ');
}

/** Screen width of a line from its lineweight in hundredths of a millimeter. */
const widthOf = (lw: number) => Math.min(4.5, Math.max(0.9, (lw / 25) * 1.1));

function ringArea(r: Position[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % r.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

/** Web Mercator x and y of a position, in world units of one. */
function mercator([lon, lat]: Position): [number, number] {
  return [lon / 360, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)];
}

/** A letter's width as a share of the text height, near enough for a stroke standing in for the words. */
const LETTER_WIDTH = 0.62;
/** The distance from one line of text down to the next, in text heights. */
const LINE_SPACING = 1.19 / CAP_HEIGHT;
const MAX_STROKES = 8;

/** One stroke for each line of a text, through the middle of where its letters are, in drawing coordinates. */
export function textStrokes(t: Extract<Prim, { k: 'text' }>): [number, number][][] {
  const rows = t.text.split('\n').slice(0, MAX_STROKES);
  const all = t.text.split('\n').length;
  const cos = Math.cos(t.rotation);
  const sin = Math.sin(t.rotation);
  // Up from the anchor to the middle of the first line.
  const first = t.v === 'top' ? -0.5 : t.v === 'bottom' ? (all - 1) * LINE_SPACING + 0.5 : ((all - 1) * LINE_SPACING) / 2;
  const out: [number, number][][] = [];
  rows.forEach((row, i) => {
    const width = row.trim().length * LETTER_WIDTH * t.height;
    if (!(width > 0)) return;
    const start = t.h === 'left' ? 0 : t.h === 'right' ? -width : -width / 2;
    const up = (first - i * LINE_SPACING) * t.height;
    const point = (along: number): [number, number] => [t.at[0] + along * cos - up * sin, t.at[1] + along * sin + up * cos];
    out.push([point(start), point(start + width)]);
  });
  return out;
}

/**
 * A drawing's lines, fills, points and text as map features. `off` names the
 * CAD layers left out; `basemap` tunes the colors, as for the job's linework.
 * What `toMap` can't place is left out.
 */
export function drawingFeatures(model: Model, placing: { toMap: ToMap; meters: number }, basemap: string, off: ReadonlySet<string> = new Set()) {
  const { toMap, meters } = placing;
  const at = ([x, y]: [number, number]) => toMap(y * meters, x * meters);
  const path = (pts: [number, number][], close: boolean): Position[] | undefined => {
    const out: Position[] = [];
    for (const p of pts) {
      const q = at(p);
      if (!q) return undefined;
      out.push(q);
    }
    if (close && out.length) out.push(out[0]);
    return out;
  };
  const fills: Feature[] = [];
  const lines: Feature[] = [];
  const texts: Feature[] = [];
  model.prims.forEach((p: Prim, fid) => {
    if (off.has(p.layer)) return;
    // Color 7 is white on a dark screen and black on paper.
    const color = visibleColor(p.fg ? '#ffffff' : p.color, basemap);
    const base = { fid, color, layer: p.layer, src: p.src ?? '' };
    if (p.k === 'line') {
      const coordinates = p.d.map((s) => path(s, p.closed)).filter((s): s is Position[] => !!s && s.length >= 2);
      if (coordinates.length) lines.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates }, properties: { ...base, kind: 'line', w: widthOf(p.lw), dashed: p.dashed, ...(p.src === 'HATCH' ? { bare: true } : {}) } });
    } else if (p.k === 'fill') {
      const rings = p.d.map((s) => path(s, true)).filter((s): s is Position[] => !!s && s.length >= 4);
      if (!rings.length) return;
      // A hatch's loops, or an area's, are an outline and the islands in it; anything else is separate faces.
      const coordinates = p.src === 'HATCH' || p.src === 'POLYGON' ? [[...rings].sort((a, b) => ringArea(b) - ringArea(a))] : rings.map((r) => [r]);
      fills.push({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates }, properties: { ...base, kind: 'fill', opacity: p.stroked ? 0 : p.pattern ? 0.16 : p.wide || ARROWED.test(p.src ?? '') ? 1 : 0.45 } });
    } else if (p.k === 'point') {
      const q = at(p.at);
      if (q) texts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: q }, properties: { ...base, kind: 'point' } });
    } else {
      const q = at(p.at);
      // The baseline's direction on the map, which takes in grid convergence and a job placed by hand.
      const ahead = at([p.at[0] + Math.cos(p.rotation) * p.height, p.at[1] + Math.sin(p.rotation) * p.height]);
      if (!q || !ahead) return;
      const [x0, y0] = mercator(q);
      const [x1, y1] = mercator(ahead);
      const rotate = (-Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
      // Font size in pixels at zoom 0, for a capital as tall on the ground as the drawing says.
      const size = ((p.height * meters) / CAP_HEIGHT) * (512 / (EARTH * Math.cos((q[1] * Math.PI) / 180)));
      if (!(size > 0)) return;
      const anchor = p.v === 'middle' ? (p.h === 'center' ? 'center' : p.h) : p.h === 'center' ? p.v : `${p.v}-${p.h}`;
      const minzoom = Math.ceil(Math.log2(MIN_TEXT_PX / size));
      texts.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: q },
        properties: { ...base, kind: 'text', text: p.text, size, rotate, anchor, justify: p.h, minzoom },
      });
      // Too small to read, text is a stroke where each of its lines runs, so a sheet of notes still shows as something.
      const strokes = textStrokes(p).map((s) => path(s, false)).filter((s): s is Position[] => !!s);
      if (strokes.length) texts.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: strokes }, properties: { ...base, kind: 'greek', text: p.text, minzoom } });
    }
  });
  const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
  return { fill: collection(fills), line: collection(lines), text: collection(texts) };
}

/**
 * The range of sorted values with the strays at either end dropped: a few
 * values (up to one in fifty) lying farther from all the rest than the rest
 * is wide.
 */
export function trimmedRange(sorted: ArrayLike<number>): [number, number] {
  let lo = 0;
  let hi = sorted.length - 1;
  if (sorted.length < 8) return [sorted[lo], sorted[hi]];
  const most = Math.max(2, Math.floor(sorted.length / 50));
  // Twice, since dropping a stray at one end narrows what the other end is measured against.
  for (let pass = 0; pass < 2; pass++) {
    for (let g = Math.min(most, hi - lo - 1); g >= 1; g--) {
      const rest = sorted[hi] - sorted[lo + g];
      if (rest > 0 && sorted[lo + g] - sorted[lo + g - 1] > rest) {
        lo += g;
        break;
      }
    }
    for (let g = Math.min(most, hi - lo - 1); g >= 1; g--) {
      const rest = sorted[hi - g] - sorted[lo];
      if (rest > 0 && sorted[hi - g + 1] - sorted[hi - g] > rest) {
        hi -= g;
        break;
      }
    }
  }
  return [sorted[lo], sorted[hi]];
}

/** The box around one thing in a drawing, west, south, east, north, or undefined for one with no place. */
function boxOf(p: Prim): [number, number, number, number] | undefined {
  if (p.k !== 'line' && p.k !== 'fill') return p.at.every(Number.isFinite) ? [p.at[0], p.at[1], p.at[0], p.at[1]] : undefined;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of p.d)
    for (const [x, y] of path) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    }
  return w <= e ? [w, s, e, n] : undefined;
}

const extents = new WeakMap<Model, [number, number, number, number] | undefined>();

/**
 * The part of a drawing worth framing, in its own coordinates as west, south,
 * east, north: everything but the strays, since one forgotten line a thousand
 * miles off, or a block left at 0,0, would otherwise shrink the drawing to a
 * dot.
 */
export function drawingExtent(model: Model): [number, number, number, number] | undefined {
  if (extents.has(model)) return extents.get(model);
  // Things first, one vote each: a stray hatch can have more vertices than all the lines have.
  const boxes = model.prims.map(boxOf);
  const middles = (k: 0 | 1) => trimmedRange(Float64Array.from(boxes.filter((b) => b !== undefined), (b) => (b[k] + b[k + 2]) / 2).sort());
  const [[west, east], [south, north]] = [middles(0), middles(1)];
  // A long line that passes through the rest is no stray, wherever its middle is.
  const prims = model.prims.filter((_, i) => {
    const b = boxes[i];
    return b && b[0] <= east && b[2] >= west && b[1] <= north && b[3] >= south;
  });
  let n = 0;
  for (const p of prims) n += p.k === 'line' || p.k === 'fill' ? p.d.reduce((sum, s) => sum + s.length, 0) : 1;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let i = 0;
  const add = ([x, y]: [number, number]) => {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs[i] = x;
      ys[i++] = y;
    }
  };
  for (const p of prims) {
    if (p.k === 'line' || p.k === 'fill') for (const s of p.d) s.forEach(add);
    else add(p.at);
  }
  let extent: [number, number, number, number] | undefined;
  if (i) {
    const [west, east] = trimmedRange(xs.subarray(0, i).sort());
    const [south, north] = trimmedRange(ys.subarray(0, i).sort());
    extent = [west, south, east, north];
  }
  extents.set(model, extent);
  return extent;
}

/** The map layers of one drawing, bottom first. `ids` are its source and layer names. */
export function drawingStyleLayers(id: string, basemap: string, visible: boolean): LayerSpecification[] {
  const visibility = visible ? 'visible' : 'none';
  const halo = basemap === 'satellite' ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.85)';
  const color: ExpressionSpecification = ['get', 'color'];
  // Doubling with each zoom level keeps the text one size on the ground.
  // Each zoom level needs its own stop: MapLibre cuts the size at a stop off at 255 pixels, and works out the sizes between from what is left.
  const textSize = ['interpolate', ['exponential', 2], ['zoom'], ...Array.from({ length: 25 }, (_, z) => [z, ['*', ['get', 'size'], 2 ** z]]).flat()] as unknown as ExpressionSpecification;
  const line = (name: string, dashed: boolean, casing: boolean): LayerSpecification => ({
    id: `${id}-${name}`,
    type: 'line',
    source: `${id}-line`,
    // a hatch's strokes go without the halo: thousands of them would make the pattern a smear
    filter: casing ? ['all', ['==', ['get', 'dashed'], dashed], ['!=', ['get', 'bare'], true]] : ['==', ['get', 'dashed'], dashed],
    layout: { visibility, 'line-join': 'round', 'line-cap': casing || !dashed ? 'round' : 'butt' },
    paint: casing
      ? { 'line-color': halo, 'line-width': ['+', ['get', 'w'], 1.6], 'line-opacity': 0.55 }
      : { 'line-color': color, 'line-width': ['get', 'w'], ...(dashed ? { 'line-dasharray': [5, 3] } : {}) },
  });
  return [
    { id: `${id}-fill`, type: 'fill', source: `${id}-fill`, layout: { visibility }, paint: { 'fill-color': color, 'fill-opacity': ['get', 'opacity'] } },
    line('casing', false, true),
    line('solid', false, false),
    line('dash', true, false),
    {
      id: `${id}-greek`,
      type: 'line',
      source: `${id}-text`,
      filter: ['all', ['==', ['get', 'kind'], 'greek'], ['<', ['zoom'], ['get', 'minzoom']]],
      layout: { visibility },
      paint: { 'line-color': color, 'line-width': 1.2, 'line-opacity': 0.55 },
    },
    {
      id: `${id}-point`,
      type: 'circle',
      source: `${id}-text`,
      filter: ['==', ['get', 'kind'], 'point'],
      layout: { visibility },
      paint: { 'circle-radius': 2.2, 'circle-color': color, 'circle-stroke-color': halo, 'circle-stroke-width': 0.8 },
    },
    {
      id: `${id}-text`,
      type: 'symbol',
      source: `${id}-text`,
      filter: ['all', ['==', ['get', 'kind'], 'text'], ['>=', ['zoom'], ['get', 'minzoom']]],
      layout: {
        visibility,
        'text-field': ['get', 'text'],
        'text-font': ['Noto Sans Regular'],
        'text-size': textSize,
        'text-rotate': ['get', 'rotate'],
        'text-anchor': ['get', 'anchor'],
        'text-justify': ['get', 'justify'],
        'text-rotation-alignment': 'map',
        'text-pitch-alignment': 'map',
        'text-max-width': 1000,
        'text-line-height': 1.19,
        'text-padding': 0,
        'text-keep-upright': false,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1.1 },
    },
  ];
}

export function initDrawingLayers(opts: DrawingLayerOptions) {
  const { map } = opts;
  const layers: Layer[] = [];
  let nextId = 1;
  let styleReady = false;
  let popup: maplibregl.Popup | undefined;
  let popupOf: Layer | undefined;

  const idOf = (l: Layer) => `dwg-${l.id}`;
  const layerIds = (l: Layer) => ['fill', 'casing', 'solid', 'dash', 'greek', 'point', 'text'].map((n) => `${idOf(l)}-${n}`);
  const tappable = (l: Layer) => ['text', 'greek', 'point', 'solid', 'dash', 'fill'].map((n) => `${idOf(l)}-${n}`);
  const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

  /** The drawing as map features, and a note of why not when it can't be placed. */
  function build(l: Layer) {
    const placing = opts.placing(l.drawing);
    if ('why' in placing) {
      l.problem = placing.why;
      return { fill: empty, line: empty, text: empty };
    }
    // Assumed coordinates would un-project to somewhere far out to sea: better off the map than there.
    const ext = drawingExtent(l.model);
    if (ext && placing.fits && !placing.fits(((ext[1] + ext[3]) / 2) * placing.meters, ((ext[0] + ext[2]) / 2) * placing.meters)) {
      l.problem = `its coordinates don't fall inside ${placing.system ?? 'the coordinate system in use'}. A drawing goes on the map through the open job's coordinate system, or the field book's`;
      return { fill: empty, line: empty, text: empty };
    }
    const data = drawingFeatures(l.model, placing, opts.basemap(), l.off);
    const drawn = data.fill.features.length + data.line.features.length + data.text.features.length;
    l.problem = drawn || !l.model.prims.length || l.off.size ? '' : "its coordinates don't land on the map with this coordinate system";
    return data;
  }

  function addToMap(l: Layer) {
    if (map.getSource(`${idOf(l)}-line`)) return;
    const data = build(l);
    for (const s of SOURCES) map.addSource(`${idOf(l)}-${s}`, { type: 'geojson', data: data[s], maxzoom: 24 });
    const before = opts.above().find((id) => map.getLayer(id));
    for (const spec of drawingStyleLayers(idOf(l), opts.basemap(), l.visible)) map.addLayer(spec, before);
    for (const id of tappable(l)) {
      map.on('mouseenter', id, hoverOn);
      map.on('mouseleave', id, hoverOff);
    }
  }

  const hoverOn = () => (map.getCanvas().style.cursor = 'pointer');
  const hoverOff = () => (map.getCanvas().style.cursor = '');

  function removeFromMap(l: Layer) {
    for (const id of tappable(l)) {
      map.off('mouseenter', id, hoverOn);
      map.off('mouseleave', id, hoverOff);
    }
    for (const id of layerIds(l)) if (map.getLayer(id)) map.removeLayer(id);
    for (const s of SOURCES) if (map.getSource(`${idOf(l)}-${s}`)) map.removeSource(`${idOf(l)}-${s}`);
  }

  function redraw(l: Layer) {
    if (!styleReady || !map.getSource(`${idOf(l)}-line`)) return;
    const data = build(l);
    for (const s of SOURCES) (map.getSource(`${idOf(l)}-${s}`) as GeoJSONSource | undefined)?.setData(data[s]);
    for (const id of layerIds(l)) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', l.visible ? 'visible' : 'none');
  }

  function bounds(l: Layer): maplibregl.LngLatBounds | undefined {
    const placing = opts.placing(l.drawing);
    const ext = drawingExtent(l.model);
    if ('why' in placing || !ext) return undefined;
    const b = new maplibregl.LngLatBounds();
    let any = false;
    for (const [x, y] of [[ext[0], ext[1]], [ext[2], ext[1]], [ext[2], ext[3]], [ext[0], ext[3]]]) {
      const q = placing.toMap(y * placing.meters, x * placing.meters);
      if (q) {
        b.extend(q);
        any = true;
      }
    }
    return any ? b : undefined;
  }

  function zoomTo(...of: Layer[]) {
    const b = new maplibregl.LngLatBounds();
    for (const l of of) {
      const part = !l.problem && bounds(l);
      if (part) b.extend(part);
    }
    if (b.isEmpty()) return;
    const narrow = window.matchMedia('(max-width: 700px)').matches;
    map.fitBounds(b, { padding: narrow ? 30 : 60, maxZoom: 19, duration: 600 });
  }

  /** Whether any of it is in view, and large enough there to be made out. */
  function inView(l: Layer): boolean {
    const b = bounds(l);
    if (!b) return true;
    const view = map.getBounds();
    if (!view.contains(b.getNorthEast()) && !view.contains(b.getSouthWest()) && !b.contains(view.getCenter())) return false;
    const a = map.project(b.getNorthEast());
    const c = map.project(b.getSouthWest());
    return Math.hypot(a.x - c.x, a.y - c.y) >= 80;
  }

  // ------------------------------------------------------------ adding

  /** What the drawing holds, for the status line and its row in the list. */
  function describe(l: Layer): { counts: string; missing: string; empty: boolean } {
    const n = { line: 0, fill: 0, text: 0, point: 0 };
    for (const p of l.model.prims) n[p.k]++;
    const parts = [n.line ? plural(n.line, 'line') : '', n.fill ? plural(n.fill, 'fill') : '', n.text ? plural(n.text, 'text') : '', n.point ? plural(n.point, 'point') : ''].filter(Boolean);
    const { noPicture, other } = skippedSummary(l.drawing);
    const missing = [
      noPicture
        ? `${plural(noPicture, 'Civil 3D object')} ${noPicture === 1 ? "isn't" : "aren't"} drawn: the drawing was saved without a picture of ${noPicture === 1 ? 'it' : 'them'}. In Civil 3D, set PROXYGRAPHICS to 1, save, and add the drawing again.`
        : '',
      other ? `${plural(other, 'other object')} of kinds that aren't drawn yet (3D solids, dimensions and the like).` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return { counts: parts.join(', ') || 'nothing to draw', missing, empty: !l.model.prims.length };
  }

  /**
   * Show a drawing's linework. One with the same file name takes its place,
   * unless it is the very same drawing, which stays as it is.
   * Returns what it holds and what of it couldn't be drawn, in words.
   */
  function add(fileName: string, drawing: Drawing): { counts: string; missing: string; empty: boolean } {
    const old = layers.find((x) => x.fileName === fileName);
    if (old?.drawing === drawing) return describe(old);
    if (old) remove(old);
    const l: Layer = { id: nextId++, fileName, name: fileName.replace(/\.zip$/i, '').replace(DRAWING_FILE, ''), drawing, model: drawing.model(), visible: true, off: new Set(), problem: '' };
    layers.push(l);
    if (styleReady) addToMap(l);
    else build(l);
    render();
    return describe(l);
  }

  function remove(l: Layer) {
    removeFromMap(l);
    layers.splice(layers.indexOf(l), 1);
    if (popupOf === l) popup?.remove();
    render();
    opts.removed?.();
  }

  // ------------------------------------------------------------ tapping

  /** Show what was tapped, if it was part of a drawing. Returns whether something was hit. */
  function handleClick(at: maplibregl.Point, tolerance: number): boolean {
    const ids = layers.filter((l) => l.visible).flatMap((l) => tappable(l).filter((id) => map.getLayer(id)));
    if (!ids.length) return false;
    const box: [[number, number], [number, number]] = [
      [at.x - tolerance, at.y - tolerance],
      [at.x + tolerance, at.y + tolerance],
    ];
    const rank = (kind: unknown) => ({ text: 0, greek: 0, point: 0, line: 1, fill: 2 })[String(kind)] ?? 3;
    // A fill counts only when the tap is inside it.
    const inside = new Set(map.queryRenderedFeatures(at, { layers: ids.filter((id) => id.endsWith('-fill')) }).map((f) => `${f.layer.id}:${f.properties.fid}`));
    const best = map
      .queryRenderedFeatures(box, { layers: ids })
      .filter((f) => f.properties.kind !== 'fill' || inside.has(`${f.layer.id}:${f.properties.fid}`))
      .sort((a, b) => rank(a.properties.kind) - rank(b.properties.kind))[0];
    if (!best) return false;
    const l = layers.find((x) => best.layer.id.startsWith(`${idOf(x)}-`));
    if (!l) return false;
    const p = best.properties;
    const uploaded = opts.uploaded?.(l.fileName);
    popup?.remove();
    const narrow = window.matchMedia('(max-width: 700px)').matches;
    popup = new maplibregl.Popup({ className: 'kml-popup', maxWidth: narrow ? '92vw' : '380px', focusAfterOpen: false })
      .setLngLat(map.unproject(at))
      .setHTML(
        `<div class="kml-pop"><h3>${esc(String(p.layer) || l.name)}</h3>` +
          (p.kind === 'text' || p.kind === 'greek' ? `<div class="kml-desc"><p>${esc(String(p.text)).replace(/\n/g, '<br>')}</p></div>` : '') +
          table(l.model.prims[Number(p.fid)]?.props) +
          sourceRows([
            ['File', l.fileName],
            ['Layer', String(p.layer)],
            ['Object', entityName(String(p.src))],
            ['Uploaded', uploaded?.day],
            ['Version', uploaded?.version],
          ]) +
          '</div>',
      )
      .addTo(map);
    popupOf = l;
    return true;
  }

  /** What the file says about the thing tapped. */
  const table = (props: Record<string, string> | undefined) =>
    props ? `<div class="kml-desc"><table>${Object.entries(props).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></div>` : '';

  // ------------------------------------------------------------ sidebar

  function render() {
    // A drawing with nothing to draw (COGO points only, say) has no row: there is nothing to show or hide.
    const listed = layers.filter((l) => l.model.prims.length);
    $('#overlay-row').classList.toggle('has-drawings', listed.length > 0);
    $('#drawing-list').innerHTML = listed.map(itemHtml).join('');
  }

  /** The CAD layers that have something drawn on them, with how much. */
  function cadLayers(l: Layer): { name: string; count: number; color: string }[] {
    const counts = new Map<string, number>();
    for (const p of l.model.prims) counts.set(p.layer, (counts.get(p.layer) ?? 0) + 1);
    // Color 7 is black on paper, and the list is paper.
    const colors = new Map(l.model.layers.map((x) => [x.name, x.fg ? INK : x.color]));
    return [...counts].map(([name, count]) => ({ name, count, color: colors.get(name) ?? INK })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  function itemHtml(l: Layer): string {
    const { counts, missing } = describe(l);
    const cad = cadLayers(l);
    const swatch = [...cad].sort((a, b) => b.count - a.count)[0]?.color ?? INK;
    return `<li class="overlay" data-drawing="${l.id}">
      <div class="overlay-head">
        <label class="check"><input type="checkbox" data-act="visible" ${l.visible ? 'checked' : ''} />
          <span class="swatch" style="background:${swatch}"></span><strong>${esc(l.name)}</strong></label>
        <button class="icon-btn" data-act="zoom" title="Zoom to ${esc(l.name)}" aria-label="Zoom to ${esc(l.name)}">${ZOOM_ICON}</button>
        <button class="icon-btn" data-act="remove" title="Remove ${esc(l.name)}" aria-label="Remove ${esc(l.name)}">${REMOVE_ICON}</button>
      </div>
      <div class="overlay-meta">${esc(l.drawing.what)} · ${counts}</div>
      ${l.drawing.system ? `<div class="overlay-meta">In ${esc(l.drawing.system.label)}, by its own account.</div>` : ''}
      ${l.drawing.note ? `<div class="overlay-meta">${esc(l.drawing.note)}</div>` : ''}
      ${l.problem ? `<div class="overlay-meta drawing-problem">Not on the map: ${esc(l.problem)}.</div>` : ''}
      ${missing ? `<div class="overlay-meta">${esc(missing)}</div>` : ''}
      ${
        cad.length > 1
          ? `<details class="overlay-folders"><summary>Layers (${cad.length})</summary><ul>${cad
              .map(
                (c) => `<li><label class="check"><input type="checkbox" data-act="cad" data-layer="${esc(c.name)}" ${l.off.has(c.name) ? '' : 'checked'} />
                  <span><span class="swatch cad" style="background:${c.color}"></span>${esc(c.name)} <span class="muted">${c.count}</span></span></label></li>`,
              )
              .join('')}</ul></details>`
          : ''
      }
    </li>`;
  }

  const layerOf = (el: Element) => layers.find((l) => String(l.id) === el.closest<HTMLElement>('[data-drawing]')?.dataset.drawing);

  $('#drawing-list').addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    const l = layerOf(el);
    if (!l) return;
    if (el.dataset.act === 'visible') {
      l.visible = el.checked;
      if (!l.visible && popupOf === l) popup?.remove();
    } else if (el.dataset.act === 'cad') {
      const name = el.dataset.layer ?? '';
      if (el.checked) l.off.delete(name);
      else l.off.add(name);
    }
    redraw(l);
  });

  $('#drawing-list').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    const l = btn && layerOf(btn);
    if (!l) return;
    if (btn.dataset.act === 'zoom') zoomTo(l);
    else if (btn.dataset.act === 'remove') remove(l);
  });

  render();

  // Following the job while it's dragged into place would redraw a big
  // drawing on every frame: wait until the dragging pauses.
  let pending: number | undefined;

  return {
    add,
    handleClick,
    count: () => layers.length,
    has: (fileName: string) => layers.some((l) => l.fileName === fileName),
    /** Go to a drawing unless some of it is already in view. */
    show(fileName: string) {
      const l = layers.find((x) => x.fileName === fileName);
      if (l && !inView(l)) zoomTo(l);
    },
    /** Frame every drawing on the map: where to look when there is no job to say. */
    showAll: () => zoomTo(...layers.filter((l) => l.visible)),
    /**
     * The middle, in meters north and east, of the first drawing whose
     * coordinates the coordinate system in use can't take. Undefined when all
     * of them fit, or when it's the job that keeps drawings off the map.
     */
    misfit(): { north: number; east: number } | undefined {
      for (const l of layers) {
        const placing = opts.placing(l.drawing);
        if ('why' in placing || !placing.fits) continue;
        const ext = drawingExtent(l.model);
        if (!ext) continue;
        const north = ((ext[1] + ext[3]) / 2) * placing.meters;
        const east = ((ext[0] + ext[2]) / 2) * placing.meters;
        if (!placing.fits(north, east)) return { north, east };
      }
      return undefined;
    },
    /** Why a drawing isn't on the map, or '' when it is. */
    problem: (fileName: string) => layers.find((l) => l.fileName === fileName)?.problem ?? '',
    /** Re-add every drawing after the basemap style is swapped. */
    styleLoaded() {
      styleReady = true;
      for (const l of layers) addToMap(l);
      render();
    },
    /** The basemap style is about to be swapped: its layers go with it. */
    styleGone() {
      styleReady = false;
    },
    /** The job's place on the map changed: the drawings move with it. `soon` waits for a pause, for dragging. */
    refresh(soon = false) {
      window.clearTimeout(pending);
      const run = () => {
        for (const l of layers) redraw(l);
        render();
      };
      if (soon) pending = window.setTimeout(run, 120);
      else run();
    },
    /** Take a drawing off the map by the name of the file it came from. */
    removeFile(fileName: string) {
      const l = layers.find((x) => x.fileName === fileName);
      if (l) remove(l);
    },
  };
}

const ZOOM_ICON =
  '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg>';
const REMOVE_ICON =
  '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg>';
