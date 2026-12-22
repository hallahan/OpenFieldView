// The sketch on the map: drawing it, changing it and keeping it.
//
// Draw opens a bar of tools in the left panel's place (under the map on a
// phone), so the whole map is clear to draw on. A tool takes taps on the map and
// lines typed at the command box alike (see sketchtool.ts). A tap on a survey
// point uses the point's own coordinates, so a line drawn from point to point
// is exact. Something already drawn is changed by tapping it: its corners
// become handles to drag, and the bar offers a name, a color, Reverse
// direction and Delete.
//
// A pin marks a place to go to, such as where to park: it is drawn as a map
// pin with its label beside it, and a tap on it offers to open the place in
// Google Maps, Apple Maps or Organic Maps.
//
// The sketch being drawn is kept on the device as it changes. In a field
// book its owner saves it into the book, as a file like any other, so the
// crew sees it and each day's version is kept.

import maplibregl, { type GeoJSONSource, type LayerSpecification, type MapMouseEvent, type MapTouchEvent } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import type { Placing } from './drawinglayer';
import type { Unit } from './properties';
import {
  addFeature,
  BOOK_SKETCH,
  canReverse,
  DEFAULT_COLOR,
  distance,
  History,
  insertVertex,
  isClosed,
  KIND_NAMES,
  moveFeature,
  moveVertex,
  newId,
  offset,
  outline,
  parseSketch,
  removeFeature,
  removeVertex,
  replaceFeature,
  reverse,
  serializeSketch,
  sketchGeoJson,
  SKETCH_COLORS,
  LEAST,
  MAX_LABEL,
  type Frame,
  type PlaceOnMap,
  type Pos,
  type Sketch,
  type SketchFeature,
} from './sketch';
import { mapLinks } from './maplinks';
import { COMMAND_HELP, describeFeature, parseCommand, runInline, Tool, type ToolName, type ToolResult } from './sketchtool';
import { esc } from './util';

export interface SketchHost {
  map: maplibregl.Map;
  /** How grid positions get on the map just now, or why they can't. */
  placing: () => Placing;
  /** There is a grid to draw on: a job is open, or the field book has a coordinate system. */
  hasGrid: () => boolean;
  /** The map is the plain grid of assumed coordinates: latitude and longitude mean nothing on it. */
  plain: () => boolean;
  /** The unit lengths are typed and shown in. */
  unit: () => Unit;
  /** The grid's coordinate system by name, for the file. */
  system: () => string | undefined;
  /** The survey point at a place on screen, if one is within reach of a tap. */
  pointAt: (at: maplibregl.Point) => { name: string; north: number; east: number } | undefined;
  /** A survey point by name: grid position in meters, and where it is on the map. */
  pointNamed: (name: string) => { north?: number; east?: number; lon?: number; lat?: number } | undefined;
  /** Layers the sketch is kept beneath. */
  above: () => string[];
  /** Another tool has the map: placing a job, lining up the imagery. */
  busy: () => boolean;
  isSheet: () => boolean;
  setSheet: (expanded: boolean) => void;
  readPref: (key: string) => string | null;
  writePref: (key: string, value: string) => void;
  /** Called when drawing starts and stops, for the page to put its own tools away. */
  changed?: (active: boolean) => void;
  /** What is drawn on the map changed, for a list of what is there. */
  drawnChanged?: () => void;
}

/** Where the sketch being drawn is kept. */
export interface SketchKeeping {
  /** Whether it can be drawn on here: not on a field book's earlier day. */
  editable: boolean;
  /** Saves the sketch into the field book; missing when it stays on the device. */
  save?: (file: File) => Promise<void>;
}

const SOURCE = 'sketch';
const DRAFT = 'sketch-draft';
const ARROW = 'sketch-arrow';
/** A pin's picture is named for its color: sketch-pin-d6336c. */
const PIN = 'sketch-pin-';
/** Layers a tap is tried against: a shape is picked by its outline, so a big working area doesn't take every tap inside it. */
const HIT_LAYERS = ['sketch-pin-label', 'sketch-pin', 'sketch-label', 'sketch-dot', 'sketch-line'];
/** Layers of a tool in use, kept over the pins: the shape being drawn, a measurement. */
const TOOL_LAYER = /^(sketch-draft-|measure-)/;
const TAP = 12;
/** How far from a pin's picture or label a tap still lands on it, ahead of what is under it. */
const PIN_REACH = 3;

const TOOLS: { name: ToolName | 'select'; label: string; title: string; icon: string }[] = [
  { name: 'select', label: 'Select', title: 'Tap something drawn to change it', icon: '<path d="M4 2l10 6.5-4.4 1L12 15l-2 1-2.4-5.4L4 13z"/>' },
  { name: 'point', label: 'Point', title: 'POINT: tap where each point goes', icon: '<circle cx="9" cy="9" r="3.5"/>' },
  {
    name: 'pin',
    label: 'Pin',
    title: 'PIN: tap a place to go to, such as where to park, and give it a label',
    icon: '<path fill-rule="evenodd" d="M9 1.3A5.6 5.6 0 0 0 3.4 6.9c0 4.2 5.6 9.8 5.6 9.8s5.6-5.6 5.6-9.8A5.6 5.6 0 0 0 9 1.3zm0 3.4a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4z"/>',
  },
  { name: 'line', label: 'Line', title: 'LINE: tap point after point, then Done', icon: '<path d="M3 14l5-8 4 5 3-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' },
  { name: 'polygon', label: 'Polygon', title: 'POLYGON: tap each corner, then Done', icon: '<path d="M3 7l6-4.5L15.5 7 13 15H5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' },
  { name: 'rectangle', label: 'Rectangle', title: 'RECTANGLE: tap two opposite corners', icon: '<rect x="2.5" y="4.5" width="13" height="9" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
  { name: 'circle', label: 'Circle', title: 'CIRCLE: tap the center, then a point on it or type the radius', icon: '<circle cx="9" cy="9" r="6" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
  { name: 'text', label: 'Note', title: 'TEXT: tap where a note goes and type it', icon: '<path d="M4 4h10v2.4h-3.6V15H7.6V6.4H4z"/>' },
];

/** The sketch's map layers, bottom first. */
export function sketchStyleLayers(): LayerSpecification[] {
  const outlineOnly: maplibregl.FilterSpecification = ['in', ['get', 'draw'], ['literal', ['line', 'area']]];
  const none: maplibregl.FilterSpecification = ['==', ['get', 'id'], ''];
  const pin: maplibregl.ExpressionSpecification = ['==', ['get', 'kind'], 'pin'];
  return [
    { id: 'sketch-fill', type: 'fill', source: SOURCE, filter: ['==', ['get', 'draw'], 'area'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.12 } },
    // What is being changed glows.
    { id: 'sketch-glow', type: 'line', source: SOURCE, filter: none, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 13, 'line-opacity': 0.28 } },
    { id: 'sketch-casing', type: 'line', source: SOURCE, filter: outlineOnly, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 5.5, 'line-opacity': 0.8 } },
    { id: 'sketch-line', type: 'line', source: SOURCE, filter: outlineOnly, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3 } },
    // Which way a line runs, while it is being changed.
    {
      id: 'sketch-arrows',
      type: 'symbol',
      source: SOURCE,
      filter: none,
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': ARROW, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-padding': 0 },
    },
    {
      id: 'sketch-dot',
      type: 'circle',
      source: SOURCE,
      filter: ['==', ['get', 'draw'], 'dot'],
      paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
    },
    {
      id: 'sketch-label',
      type: 'symbol',
      source: SOURCE,
      filter: ['all', ['==', ['get', 'draw'], 'label'], ['!', pin]],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['case', ['==', ['get', 'kind'], 'text'], 15, 13],
        'text-max-width': 14,
        'text-anchor': ['case', ['==', ['get', 'kind'], 'point'], 'top', 'center'],
        'text-offset': ['case', ['==', ['get', 'kind'], 'point'], ['literal', [0, 0.7]], ['literal', [0, 0]]],
        // A note for the crew is never dropped to make room for a street name.
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': ['get', 'color'], 'text-halo-color': '#fff', 'text-halo-width': 2 },
    },
  ];
}

/**
 * The pins and their labels: over everything else on the map, the job's
 * points and lines and every file's layers included, so where to park is
 * never hidden. Only a tool in use (a shape being drawn, a measurement) goes
 * over them.
 */
export function pinStyleLayers(): LayerSpecification[] {
  const pin: maplibregl.ExpressionSpecification = ['==', ['get', 'kind'], 'pin'];
  return [
    // A pin stands on its place, its tip on the spot. Its picture is made in its color when the map first asks for it.
    {
      id: 'sketch-pin',
      type: 'symbol',
      source: SOURCE,
      filter: ['==', ['get', 'draw'], 'pin'],
      layout: {
        'icon-image': ['concat', PIN, ['slice', ['get', 'color'], 1]],
        'icon-anchor': 'bottom',
        'icon-offset': [0, PIN_SHAPE.below],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
    // Its label in bold beside its head, where it reads like a place on a maps app.
    {
      id: 'sketch-pin-label',
      type: 'symbol',
      source: SOURCE,
      filter: ['all', ['==', ['get', 'draw'], 'label'], pin],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': ['Noto Sans Bold'],
        'text-size': PIN_LABEL_SIZE,
        'text-max-width': 14,
        'text-anchor': 'left',
        'text-justify': 'left',
        'text-offset': PIN_LABEL_OFFSET,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': ['get', 'color'], 'text-halo-color': '#fff', 'text-halo-width': 2 },
    },
  ];
}

/**
 * The layers of a shape as it is being drawn, kept above everything else on
 * the map so a corner tapped on a survey point isn't hidden under it. Each
 * corner is a dot, the first one filled, and the one just tapped has a ring
 * around it: on a touch screen there is no pointer to follow, so the dots are
 * how a tap is seen to land. A pin being placed is shown as the pin.
 */
export function draftStyleLayers(): LayerSpecification[] {
  const pin: maplibregl.ExpressionSpecification = ['==', ['get', 'pin'], true];
  const corner: maplibregl.FilterSpecification = ['all', ['==', ['geometry-type'], 'Point'], ['!', pin]];
  const first: maplibregl.ExpressionSpecification = ['==', ['get', 'at'], 'first'];
  return [
    { id: 'sketch-draft-fill', type: 'fill', source: DRAFT, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.1 } },
    { id: 'sketch-draft-casing', type: 'line', source: DRAFT, filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#fff', 'line-width': 4.5, 'line-opacity': 0.8 } },
    { id: 'sketch-draft-line', type: 'line', source: DRAFT, filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-dasharray': [2, 1.5] } },
    { id: 'sketch-draft-ring', type: 'circle', source: DRAFT, filter: ['all', corner, ['==', ['get', 'last'], true]], paint: { 'circle-radius': 16, 'circle-color': ['get', 'color'], 'circle-opacity': 0.22, 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 1.5, 'circle-stroke-opacity': 0.6 } },
    {
      id: 'sketch-draft-point',
      type: 'circle',
      source: DRAFT,
      filter: corner,
      paint: { 'circle-radius': ['case', first, 7, 6], 'circle-color': ['case', first, ['get', 'color'], '#fff'], 'circle-stroke-color': ['case', first, '#fff', ['get', 'color']], 'circle-stroke-width': 3 },
    },
    {
      id: 'sketch-draft-pin',
      type: 'symbol',
      source: DRAFT,
      filter: ['all', ['==', ['geometry-type'], 'Point'], pin],
      layout: { 'icon-image': ['concat', PIN, ['slice', ['get', 'color'], 1]], 'icon-anchor': 'bottom', 'icon-offset': [0, PIN_SHAPE.below], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    },
  ];
}

/** A small arrowhead pointing along a line (to the right, as a line runs), dark with a light edge so it shows on any color. */
function arrowImage(ratio: number): ImageData | undefined {
  const size = 14 * ratio;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.scale(ratio, ratio);
  ctx.beginPath();
  ctx.moveTo(3.5, 2.5);
  ctx.lineTo(11, 7);
  ctx.lineTo(3.5, 11.5);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#23231f';
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

/**
 * A pin's shape in CSS pixels: a round head on a point, with room around it
 * for its shadow. The tip is `below` pixels above the picture's foot.
 */
const PIN_SHAPE = { width: 24, height: 32, pad: 3, radius: 10.5, below: 3 + 1 };
const PIN_HEAD_Y = PIN_SHAPE.pad + 1.5 + PIN_SHAPE.radius;
const PIN_TIP_Y = PIN_SHAPE.pad + PIN_SHAPE.height - 1;
const PIN_LABEL_SIZE = 14;
/** The label's left end, in ems: just right of the head, level with its middle. */
const PIN_LABEL_OFFSET: [number, number] = [(PIN_SHAPE.radius + 6) / PIN_LABEL_SIZE, -(PIN_TIP_Y - PIN_HEAD_Y) / PIN_LABEL_SIZE];

/** A map pin in a color, with a white edge, a white dot in its head and a soft shadow. */
function pinImage(color: string, ratio: number): ImageData | undefined {
  const { width, height, pad, radius: r } = PIN_SHAPE;
  const canvas = document.createElement('canvas');
  canvas.width = (width + 2 * pad) * ratio;
  canvas.height = (height + 2 * pad) * ratio;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.scale(ratio, ratio);
  const cx = pad + width / 2;
  const cy = PIN_HEAD_Y;
  const tip = PIN_TIP_Y;
  ctx.beginPath();
  ctx.moveTo(cx, tip);
  ctx.bezierCurveTo(cx - r * 0.3, tip - (tip - cy) * 0.4, cx - r, cy + r * 0.8, cx - r, cy);
  ctx.arc(cx, cy, r, Math.PI, 0);
  ctx.bezierCurveTo(cx + r, cy + r * 0.8, cx + r * 0.3, tip - (tip - cy) * 0.4, cx, tip);
  ctx.closePath();
  // The shadow isn't scaled with the drawing.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 3 * ratio;
  ctx.shadowOffsetY = 1 * ratio;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.38, 0, 2 * Math.PI);
  ctx.fillStyle = '#fff';
  ctx.fill();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Where a pin's pop-up hangs from it: under its tip, or over its head. */
const PIN_POPUP_OFFSET: Record<maplibregl.PositionAnchor, [number, number]> = (() => {
  const below: [number, number] = [0, 2];
  const above: [number, number] = [0, -(PIN_SHAPE.height + 2)];
  const side = PIN_SHAPE.width / 2 + 2;
  const middle = -PIN_SHAPE.height / 2;
  return { top: below, 'top-left': below, 'top-right': below, bottom: above, 'bottom-left': above, 'bottom-right': above, left: [side, middle], right: [-side, middle], center: [0, middle] };
})();

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function initSketch(host: SketchHost) {
  const { map } = host;
  const bar = $('#draw-bar');
  const toggle = $<HTMLButtonElement>('#draw-toggle');

  /** The sketch being drawn. */
  let own: Sketch = { features: [] };
  /** The field book's saved sketch, to go back to. */
  let base: Sketch | undefined;
  /** Other sketch files shown with it, by file name: looked at, not changed. */
  const layers = new Map<string, Sketch>();
  /** The book's own sketch file is switched off in the book's list. */
  let ownHidden = false;
  const history = new History();
  /** Changed since it was last saved into the field book. */
  let dirty = false;
  let scope = '';
  let keeping: SketchKeeping = { editable: false };
  let saving = false;

  let active = false;
  let tool: Tool | undefined;
  let toolFrame: Frame = 'map';
  /** The survey point the last tap took, to say so. */
  let snapped: string | undefined;
  let hover: Pos | undefined;
  let selected: string | undefined;
  let vertex: number | undefined;
  let handles: maplibregl.Marker[] = [];
  let draggedAt = 0;
  /** Ends the drag in hand, when there is one. */
  let endDrag: (() => void) | undefined;
  let popup: maplibregl.Popup | undefined;
  let styleReady = false;
  let unplaced = 0;
  let color = SKETCH_COLORS.includes(host.readPref('sketch.color') as (typeof SKETCH_COLORS)[number]) ? host.readPref('sketch.color')! : DEFAULT_COLOR;
  /** The name being typed has had its step back recorded. */
  let labelRecorded = false;

  // ------------------------------------------------------------ where things go

  /** The frame new things are drawn in, or undefined when nothing can be drawn here. */
  function frame(): Frame | undefined {
    const p = host.placing();
    if (host.hasGrid() && 'toMap' in p && p.toGrid) return 'grid';
    return host.plain() ? undefined : 'map';
  }

  const place: PlaceOnMap = (f, pos) => {
    if (f === 'map') return host.plain() ? undefined : pos;
    const p = host.placing();
    return host.hasGrid() && 'toMap' in p ? p.toMap(pos[1], pos[0]) : undefined;
  };

  function unplace(at: { lng: number; lat: number }, f: Frame): Pos | undefined {
    if (f === 'map') return [at.lng, at.lat];
    const p = host.placing();
    const g = 'toMap' in p ? p.toGrid?.(at.lng, at.lat) : undefined;
    return g ? [g[1], g[0]] : undefined;
  }

  /** A place on screen as a position to draw at: the survey point there (and its name), else the spot itself. */
  function pickNamed(point: maplibregl.Point, at: { lng: number; lat: number }, f: Frame): { pos?: Pos; name?: string } {
    if (f === 'grid') {
      const p = host.pointAt(point);
      if (p) return { pos: [p.east, p.north], name: p.name };
    }
    return { pos: unplace(at, f) };
  }
  const pick = (point: maplibregl.Point, at: { lng: number; lat: number }, f: Frame) => pickNamed(point, at, f).pos;

  function named(name: string, f: Frame): Pos | undefined {
    const p = host.pointNamed(name);
    if (!p) return undefined;
    if (f === 'grid') return p.north !== undefined && p.east !== undefined ? [p.east, p.north] : undefined;
    return p.lon !== undefined && p.lat !== undefined ? [p.lon, p.lat] : undefined;
  }

  const current = () => own.features.find((f) => f.id === selected);

  /** Where a pin is, [longitude, latitude], for a maps app: nothing on the plain grid of assumed coordinates, where latitude and longitude mean nothing. */
  function whereOnMap(f: SketchFeature): [number, number] | undefined {
    return host.plain() ? undefined : place(f.frame, f.coords[0]);
  }

  /**
   * Links that open a pin in Google Maps, Apple Maps and Organic Maps: three
   * buttons side by side, each name on two lines, so they fit a pop-up on a
   * phone and stay big enough for a finger.
   */
  function openIn(f: SketchFeature): string {
    const at = f.kind === 'pin' ? whereOnMap(f) : undefined;
    if (!at) return '';
    const apps = mapLinks(at[1], at[0], f.label ?? 'Pin').map(
      (l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${l.app
        .split(' ')
        .map((word) => `<span>${esc(word)}</span>`)
        .join(' ')}</a>`,
    );
    return `<span class="open-in-label">Open in</span><span class="open-in-apps">${apps.join('')}</span>`;
  }

  // ------------------------------------------------------------ drawing it on the map

  function ensureLayers(): boolean {
    if (!styleReady) return false;
    if (map.getSource(SOURCE)) return true;
    map.addSource(SOURCE, { type: 'geojson', data: EMPTY, maxzoom: 24 });
    map.addSource(DRAFT, { type: 'geojson', data: EMPTY, maxzoom: 24 });
    const before = host.above().find((id) => map.getLayer(id));
    for (const layer of sketchStyleLayers()) map.addLayer(layer, before);
    for (const layer of pinStyleLayers()) map.addLayer(layer);
    for (const layer of draftStyleLayers()) map.addLayer(layer);
    return true;
  }

  let raising = false;
  /**
   * Keep the pins on top: layers added since (a job opened, a file of the
   * book shown, a surface made) go over them, so they are moved back up,
   * under only the layers of a tool in use.
   */
  function raisePins() {
    if (raising || !map.getLayer('sketch-pin') || !map.getLayer('sketch-pin-label')) return;
    const order = map.getLayersOrder();
    const rest = order.filter((id) => !TOOL_LAYER.test(id));
    if (rest[rest.length - 2] === 'sketch-pin' && rest[rest.length - 1] === 'sketch-pin-label') return;
    raising = true;
    try {
      map.moveLayer('sketch-pin');
      map.moveLayer('sketch-pin-label');
      // The layers of a tool in use go back over them, in the order they were in.
      for (const id of order) if (TOOL_LAYER.test(id)) map.moveLayer(id);
    } finally {
      raising = false;
    }
  }
  // Every change of the map's layers is a chance something went over them. Moving them changes the layers too, once.
  map.on('styledata', () => {
    if (styleReady) raisePins();
  });

  /** The shape being drawn goes over everything, whatever was added to the map since. */
  function raiseDraft() {
    for (const layer of draftStyleLayers()) if (map.getLayer(layer.id)) map.moveLayer(layer.id);
  }

  function addArrow() {
    if (map.hasImage(ARROW)) return;
    const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    const image = arrowImage(ratio);
    if (image) map.addImage(ARROW, image, { pixelRatio: ratio });
  }
  /** A pin's picture, made the first time the map wants one in its color. */
  function addPin(id: string) {
    const color = `#${id.slice(PIN.length)}`;
    if (map.hasImage(id) || !/^#[0-9a-f]{6}$/i.test(color)) return;
    const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    const image = pinImage(color, ratio);
    if (image) map.addImage(id, image, { pixelRatio: ratio });
  }
  map.on('styleimagemissing', (e) => {
    if (e.id === ARROW) addArrow();
    else if (e.id.startsWith(PIN)) addPin(e.id);
  });

  function redraw() {
    const features: Feature[] = [];
    unplaced = 0;
    const add = (s: Sketch, layer: string) => {
      const r = sketchGeoJson(s, place, layer);
      features.push(...r.data.features);
      unplaced += r.unplaced;
    };
    for (const [name, s] of layers) add(s, name);
    if (!ownHidden || active) add(own, 'own');
    host.drawnChanged?.();
    if (!features.length && !active && !map.getSource(SOURCE)) return;
    if (!ensureLayers()) return;
    (map.getSource(SOURCE) as GeoJSONSource).setData({ type: 'FeatureCollection', features });
    const picked: maplibregl.FilterSpecification = ['all', ['==', ['get', 'id'], active && selected ? selected : ''], ['==', ['get', 'layer'], 'own'], ['!=', ['get', 'draw'], 'label']];
    map.setFilter('sketch-glow', picked);
    map.setFilter('sketch-arrows', picked);
    // A picked pin stands taller: it is dragged by itself, with no handle at its tip.
    map.setLayoutProperty('sketch-pin', 'icon-size', ['case', picked, 1.25, 1]);
    redrawDraft();
  }

  function redrawDraft() {
    // The first shape on an empty sketch is shown as it grows too.
    if (tool) ensureLayers();
    const source = map.getSource(DRAFT) as GeoJSONSource | undefined;
    if (!source) return;
    const features: Feature[] = [];
    if (tool) {
      const shape = tool.preview(hover);
      const on = (ps: Pos[]) => ps.map((p) => place(toolFrame, p)).filter((p): p is [number, number] => !!p);
      const ring = on(shape.ring);
      const line = on(shape.line);
      if (ring.length >= 3) features.push({ type: 'Feature', properties: { color }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
      if (line.length >= 2) features.push({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: line } });
      const corners = on(shape.points);
      const pin = tool.name === 'pin';
      corners.forEach((p, i) => features.push({ type: 'Feature', properties: { color, at: i === 0 && corners.length > 1 ? 'first' : 'corner', last: i === corners.length - 1, pin }, geometry: { type: 'Point', coordinates: p } }));
    }
    source.setData({ type: 'FeatureCollection', features });
  }

  // ------------------------------------------------------------ handles

  function clearHandles() {
    for (const h of handles) h.remove();
    handles = [];
  }

  function handle(cls: string, f: SketchFeature, pos: Pos, title: string): maplibregl.Marker | undefined {
    const at = place(f.frame, pos);
    if (!at) return undefined;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `sk-handle ${cls}`;
    el.title = title;
    el.setAttribute('aria-label', title);
    el.style.setProperty('--sk', f.color ?? DEFAULT_COLOR);
    // A tap on a handle is for the handle, not the map under it.
    el.addEventListener('click', (e) => e.stopPropagation());
    const m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(at).addTo(map);
    handles.push(m);
    return m;
  }

  function dragStart() {
    history.record(own);
    endDrag = dragEnd;
  }

  /** Change the feature being dragged without recording a step back for every pixel. */
  function live(next: SketchFeature) {
    own = replaceFeature(own, next);
    dirty = true;
    redraw();
    const measure = document.getElementById('draw-measure');
    if (measure) measure.textContent = describeFeature(next, host.unit());
    refreshOpenIn(next);
  }

  /** A picked pin's links follow it as it is dragged or renamed. */
  function refreshOpenIn(f: SketchFeature) {
    const el = document.getElementById('draw-open');
    if (el) el.innerHTML = openIn(f);
  }

  function dragEnd() {
    endDrag = undefined;
    draggedAt = Date.now();
    persist();
    renderKeep();
    // Not in the middle of the map handing out this mouse-up: other handles are still listening for it.
    setTimeout(refreshHandles, 0);
  }
  // A drag let go over the bar or off the map never tells the map: end it here.
  const letGo = (e: Event) => {
    if (!endDrag || map.getCanvasContainer().contains(e.target as Node)) return;
    endDrag();
  };
  window.addEventListener('mouseup', letGo);
  window.addEventListener('touchend', letGo);
  window.addEventListener('touchcancel', letGo);

  function refreshHandles() {
    clearHandles();
    const f = active && !tool ? current() : undefined;
    if (!f) return;
    const at = (m: maplibregl.Marker) => pick(map.project(m.getLngLat()), m.getLngLat(), f.frame);

    if (f.kind === 'circle') {
      const center = handle('vertex', f, f.coords[0], 'Drag to move the circle');
      center?.on('dragstart', () => dragStart());
      center?.on('drag', () => {
        const pos = at(center);
        const cur = current();
        if (pos && cur) live(moveVertex(cur, 0, pos));
      });
      center?.on('dragend', dragEnd);
      const rim = handle('mid', f, offset(f.frame, f.coords[0], f.radius ?? 0, 0), 'Drag to change the radius');
      rim?.on('dragstart', () => dragStart());
      rim?.on('drag', () => {
        const pos = at(rim);
        const cur = current();
        if (pos && cur && distance(cur.frame, cur.coords[0], pos) > 1e-3) live({ ...cur, radius: distance(cur.frame, cur.coords[0], pos) });
      });
      rim?.on('dragend', dragEnd);
      return;
    }

    // A pin is moved by dragging the pin itself: a handle at its tip would look like a second pin.
    if (f.kind === 'pin') return;

    f.coords.forEach((c, i) => {
      const first = i === 0 && canReverse(f);
      const m = handle(`vertex${first ? ' start' : ''}${vertex === i ? ' on' : ''}`, f, c, first ? 'The start. Drag to move it; tap to pick it' : f.coords.length > 1 ? 'Drag to move this corner; tap to pick it' : 'Drag to move it');
      if (!m) return;
      m.on('dragstart', () => dragStart());
      m.on('drag', () => {
        const pos = at(m);
        const cur = current();
        if (pos && cur) live(moveVertex(cur, i, pos));
      });
      m.on('dragend', dragEnd);
      m.getElement().addEventListener('click', () => {
        if (Date.now() - draggedAt < 350 || f.coords.length < 2) return;
        vertex = vertex === i ? undefined : i;
        refreshHandles();
        renderContext();
      });
    });

    // Between each pair of corners, a handle that makes a new one. Too many to be useful on a long traced line.
    if (!canReverse(f) || f.coords.length > 150) return;
    const segments = f.kind === 'polygon' ? f.coords.length : f.coords.length - 1;
    for (let i = 0; i < segments; i++) {
      const a = f.coords[i];
      const b = f.coords[(i + 1) % f.coords.length];
      const m = handle('mid', f, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'Drag to add a corner here');
      if (!m) continue;
      m.on('dragstart', () => {
        dragStart();
        const cur = current();
        const pos = at(m);
        if (cur && pos) live(insertVertex(cur, i + 1, pos));
      });
      m.on('drag', () => {
        const pos = at(m);
        const cur = current();
        if (pos && cur) live(moveVertex(cur, i + 1, pos));
      });
      m.on('dragend', dragEnd);
    }
  }

  // Dragging the thing itself moves all of it.
  function bodyDown(e: MapMouseEvent | MapTouchEvent) {
    if (!active || tool || !selected) return;
    if ('points' in e && e.points.length !== 1) return;
    // A handle moves its own corner.
    if ((e.originalEvent.target as HTMLElement | null)?.closest?.('.sk-handle')) return;
    const f = current();
    if (!f) return;
    const hit = map.queryRenderedFeatures([[e.point.x - TAP, e.point.y - TAP], [e.point.x + TAP, e.point.y + TAP]], { layers: HIT_LAYERS.filter((id) => map.getLayer(id)) });
    if (!hit.some((h) => h.properties.id === f.id && h.properties.layer === 'own')) return;
    const from = unplace(e.lngLat, f.frame);
    if (!from) return;
    // Keeps the map from panning under the drag.
    e.preventDefault();
    let moved = false;
    const move = (ev: MapMouseEvent | MapTouchEvent) => {
      const to = unplace(ev.lngLat, f.frame);
      if (!to) return;
      if (!moved) {
        if (ev.point.dist(e.point) < 4) return;
        history.record(own);
        moved = true;
        clearHandles();
      }
      live(moveFeature(f, from, to));
    };
    const up = () => {
      map.off('mousemove', move);
      map.off('touchmove', move);
      map.off('mouseup', up);
      map.off('touchend', up);
      endDrag = undefined;
      if (moved) dragEnd();
      moved = false;
    };
    endDrag = up;
    map.on('mousemove', move);
    map.on('touchmove', move);
    map.once('mouseup', up);
    map.once('touchend', up);
  }
  map.on('mousedown', bodyDown);
  map.on('touchstart', bodyDown);

  // ------------------------------------------------------------ changing it

  function change(next: Sketch) {
    history.record(own);
    own = next;
    dirty = true;
    persist();
    redraw();
  }

  /** Keep what is being drawn on the device, so a closed tab doesn't lose it. */
  function persist() {
    if (!scope) return;
    // In a field book the owner's copy on the device is only what isn't saved yet.
    const keep = keeping.save ? dirty : own.features.length > 0;
    host.writePref(`sketch.${scope}`, keep ? serializeSketch(own, { system: host.system() }) : '');
  }

  function say(text: string, error = false) {
    const el = document.querySelector<HTMLElement>('#draw-note');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error-text', error);
    el.hidden = !text;
  }

  function startTool(name: ToolName): boolean {
    const f = frame();
    if (!f) {
      say("There's nothing to draw on here yet: open a job, or switch to a map.", true);
      return false;
    }
    toolFrame = f;
    // The color is read when the shape is made, so one picked while drawing it counts.
    tool = new Tool(name, {
      frame: f,
      unit: host.unit(),
      pointNamed: (n) => named(n, f),
      get color() {
        return color;
      },
    });
    selected = undefined;
    vertex = undefined;
    hover = undefined;
    snapped = undefined;
    popup?.remove();
    say('');
    ensureLayers();
    raiseDraft();
    map.getCanvas().style.cursor = 'crosshair';
    map.doubleClickZoom.disable();
    refreshHandles();
    redraw();
    renderBar();
    return true;
  }

  function stopTool() {
    if (!tool) return;
    tool = undefined;
    hover = undefined;
    map.getCanvas().style.cursor = '';
    map.doubleClickZoom.enable();
    redrawDraft();
  }

  /** Take what a step of the tool gave back. */
  function took(r: ToolResult) {
    say(r.error ?? '', !!r.error);
    if (r.made.length) {
      let next = own;
      for (const f of r.made) next = addFeature(next, f);
      change(next);
    }
    if (r.done) {
      stopTool();
      const last = r.made[r.made.length - 1];
      if (last) select(last.id);
      else {
        refreshHandles();
        renderBar();
      }
      return;
    }
    redrawDraft();
    renderBar();
  }

  function select(id: string | undefined) {
    selected = id;
    vertex = undefined;
    labelRecorded = false;
    redraw();
    refreshHandles();
    renderBar();
  }

  function undo() {
    const back = history.undo(own);
    if (!back) return say('Nothing to undo.');
    own = back;
    afterStep();
  }
  function redo() {
    const forward = history.redo(own);
    if (!forward) return say('Nothing to redo.');
    own = forward;
    afterStep();
  }
  function afterStep() {
    dirty = true;
    if (selected && !current()) selected = undefined;
    vertex = undefined;
    persist();
    redraw();
    refreshHandles();
    renderBar();
  }

  function erase() {
    const f = current();
    if (!f) return say('Tap what to delete first.');
    selected = undefined;
    change(removeFeature(own, f.id));
    refreshHandles();
    renderBar();
  }

  function reverseSelected() {
    const f = current();
    if (!f) return say('Tap a line or a polygon first, then Reverse.');
    if (!canReverse(f)) return say(`A ${KIND_NAMES[f.kind].toLowerCase()} has no direction to reverse.`);
    vertex = undefined;
    change(replaceFeature(own, reverse(f)));
    refreshHandles();
    renderBar();
  }

  function removeCorner() {
    const f = current();
    if (!f || vertex === undefined) return;
    const next = removeVertex(f, vertex);
    if (!next) return say(`A ${KIND_NAMES[f.kind].toLowerCase()} needs at least ${LEAST[f.kind]} points.`);
    vertex = undefined;
    change(replaceFeature(own, next));
    refreshHandles();
    renderBar();
  }

  function bounds(s: Sketch): maplibregl.LngLatBounds | undefined {
    let b: maplibregl.LngLatBounds | undefined;
    for (const f of s.features) {
      for (const c of outline(f)) {
        const at = place(f.frame, c);
        if (at) b = b ? b.extend(at) : new maplibregl.LngLatBounds(at, at);
      }
    }
    return b;
  }

  function zoomTo(s: Sketch = own) {
    const b = bounds(s);
    if (!b) return say('Nothing drawn is on this map.');
    // The bar is beside the map or under it, never over it: only the map's own buttons are in the way.
    map.fitBounds(b, { padding: { top: host.isSheet() ? 116 : 60, bottom: 64, left: 50, right: 50 }, maxZoom: 20, duration: 600 });
  }

  /** A line typed at the command box. */
  function command(line: string) {
    say('');
    snapped = undefined;
    if (tool) return took(tool.typed(line));
    const c = parseCommand(line);
    if ('error' in c) return say(c.error, !!c.error);
    switch (c.run) {
      case 'tool': {
        if (!startTool(c.tool)) return;
        if (c.args.length) took(runInline(tool!, c.args));
        return;
      }
      case 'erase':
        return erase();
      case 'reverse':
        return reverseSelected();
      case 'undo':
        return undo();
      case 'redo':
        return redo();
      case 'zoom':
        return zoomTo();
      case 'help':
        return say(COMMAND_HELP);
      case 'save':
        return void saveNow();
      case 'quit':
        return setActive(false);
    }
  }

  // ------------------------------------------------------------ keeping it

  function asFile(): File {
    // The time makes each save its own version, even of a sketch put back the way it was.
    return new File([serializeSketch(own, { system: host.system(), saved: new Date().toISOString() })], BOOK_SKETCH, { type: 'application/json' });
  }

  async function saveNow() {
    if (!keeping.save) return download();
    if (saving) return;
    const problem = await saveToBook();
    if (problem) say(problem, true);
    else say('');
  }

  /** Save the sketch into the field book; why it wasn't, if it wasn't. One save at a time, each with the sketch as it is when its turn comes. */
  let saves: Promise<unknown> = Promise.resolve();
  function saveToBook(): Promise<string | undefined> {
    const next = saves.then(saveOnce);
    saves = next;
    return next;
  }
  async function saveOnce(): Promise<string | undefined> {
    if (!keeping.save) return undefined;
    saving = true;
    renderKeep();
    try {
      await keeping.save(asFile());
      base = own;
      dirty = false;
      ownHidden = false;
      persist();
      return undefined;
    } catch (e) {
      return `It wasn't saved: ${(e as Error).message} It is still kept on this device.`;
    } finally {
      saving = false;
      renderKeep();
    }
  }

  function download() {
    const url = URL.createObjectURL(asFile());
    const a = document.createElement('a');
    a.href = url;
    a.download = BOOK_SKETCH;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function discard() {
    if (!base) return;
    history.record(own);
    own = base;
    dirty = false;
    selected = undefined;
    vertex = undefined;
    persist();
    redraw();
    refreshHandles();
    renderBar();
    say('Back to the sketch saved in the field book. Undo brings your changes back.');
  }

  // ------------------------------------------------------------ the bar

  function renderBar() {
    if (!active) return;
    bar.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => b.classList.toggle('active', (tool?.name ?? 'select') === b.dataset.tool));
    bar.querySelector<HTMLButtonElement>('[data-act="undo"]')!.disabled = !history.canUndo;
    bar.querySelector<HTMLButtonElement>('[data-act="redo"]')!.disabled = !history.canRedo;
    renderContext();
    renderKeep();
    const cmd = $<HTMLInputElement>('#draw-cmd');
    const step = tool?.step();
    // Short enough for the box in the left panel and on a phone; the prompt above says more.
    cmd.placeholder = !step
      ? 'Command, or ? for the list'
      : step.expects === 'text'
        ? tool!.name === 'pin'
          ? 'Its label'
          : 'The note'
        : step.expects === 'radius'
          ? `Radius in ${host.unit().label}, or a point`
          : toolFrame === 'grid'
            ? 'N,E · point name · @dist<az'
            : 'lat,long · @dist<az';
    // Words and a radius are typed: put the cursor where they go.
    if (step && step.expects !== 'point' && document.activeElement !== cmd) cmd.focus();
  }

  const swatches = (chosen: string) =>
    `<span class="draw-colors" role="group" aria-label="Color">${SKETCH_COLORS.map((c) => `<button type="button" data-color="${c}" class="${c === chosen ? 'on' : ''}" style="--sk:${c}" title="Color" aria-label="Color ${c}" aria-pressed="${c === chosen}"></button>`).join('')}</span>`;

  function renderContext() {
    const el = $('#draw-context');
    const step = tool?.step();
    const picked = !step ? current() : undefined;
    $('#draw-swatches').innerHTML = swatches(picked ? (picked.color ?? DEFAULT_COLOR) : color);
    if (tool && step) {
      // How far it has got, and the survey point the last tap took, so each tap is seen to land.
      const progress = [tool.progress(host.unit()), snapped && tool.picked.length ? `snapped to point ${snapped}` : ''].filter(Boolean).join(' · ');
      el.innerHTML = `${progress ? `<p class="draw-progress">${esc(progress[0].toUpperCase() + progress.slice(1))}</p>` : ''}<p class="draw-prompt">${esc(step.prompt)}</p>
        <div class="draw-actions">
          ${step.canFinish ? '<button type="button" data-act="finish" class="primary">Done</button>' : ''}
          ${step.canClose && tool.name === 'line' ? '<button type="button" data-act="closeshape" title="Join the last point back to the first">Close shape</button>' : ''}
          ${step.canUndo ? '<button type="button" data-act="unpick" title="Take back the last point">Undo point</button>' : ''}
          <button type="button" data-act="cancel">Cancel</button>
        </div>`;
      return;
    }
    const f = current();
    if (f) {
      const corner = vertex !== undefined && f.coords.length > 1;
      const named = f.kind === 'text' ? 'The note' : f.kind === 'pin' ? 'Label, such as Park here' : 'Name or note';
      const links = openIn(f);
      el.innerHTML = `<p class="draw-what" id="draw-measure">${esc(describeFeature(f, host.unit()))}</p>
        <div class="draw-edit">
          <input id="draw-label" type="text" maxlength="500" autocomplete="off" placeholder="${named}" aria-label="${named}" value="${esc(f.label ?? '')}" />
        </div>
        ${links ? `<div class="open-in" id="draw-open">${links}</div>` : ''}
        <div class="draw-actions">
          ${canReverse(f) ? '<button type="button" data-act="reverse" title="Run the line the other way (REVERSE)">Reverse direction</button>' : ''}
          ${corner ? `<button type="button" data-act="corner" ${f.coords.length <= LEAST[f.kind] ? 'disabled' : ''}>Remove corner ${vertex! + 1}</button>` : ''}
          <button type="button" data-act="erase" class="danger">Delete</button>
        </div>
        ${canReverse(f) ? `<p class="draw-hint muted">Arrows show its direction${isClosed(f) ? '' : ', from the filled handle'}. Drag a handle to move a corner, a small one to add one.</p>` : ''}
        ${f.kind === 'pin' ? '<p class="draw-hint muted">Drag the pin to move it.</p>' : ''}`;
      return;
    }
    el.innerHTML = `<p class="draw-prompt muted">${own.features.length ? 'Pick a tool, or tap something you drew to change it.' : 'Pick a tool and tap the map. A tap on a survey point uses its exact position.'}</p>`;
  }

  function renderKeep() {
    if (!active) return;
    const el = $('#draw-keep');
    const parts: string[] = [];
    if (unplaced) parts.push(`<p class="muted">${unplaced} ${unplaced === 1 ? 'thing drawn here has' : 'things drawn here have'} no place on this map as it is shown now.</p>`);
    if (keeping.save) {
      if (dirty)
        parts.push(
          `<p><span class="draw-unsaved">Not saved yet.</span> <button type="button" data-act="save" class="primary" ${saving ? 'disabled' : ''}>${saving ? 'Saving…' : 'Save to the field book'}</button>${base ? ' <button type="button" data-act="discard" class="link">Discard changes</button>' : ''}</p>`,
        );
    } else if (own.features.length) parts.push('<p class="muted">Kept on this device only. <button type="button" data-act="download" class="link">Download</button></p>');
    el.innerHTML = parts.join('');
  }

  function buildBar() {
    bar.innerHTML = `
      <h2 class="draw-title">Draw</h2>
      <div class="draw-tools" role="toolbar" aria-label="Drawing tools">
        ${TOOLS.map((t) => `<button type="button" data-tool="${t.name}" title="${esc(t.title)}"><svg viewBox="0 0 18 18" width="18" height="18" fill="currentColor" aria-hidden="true">${t.icon}</svg><span>${t.label}</span></button>`).join('')}
      </div>
      <div class="draw-row">
        <span id="draw-swatches"></span>
        <span class="draw-gap"></span>
        <button type="button" data-act="undo" title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
        <button type="button" data-act="redo" title="Redo (Ctrl+Y)" aria-label="Redo">↷</button>
        <button type="button" data-act="quit" title="Stop drawing" aria-label="Stop drawing">✕</button>
      </div>
      <div id="draw-context"></div>
      <form id="draw-command" autocomplete="off">
        <input id="draw-cmd" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-label="Command" />
      </form>
      <p id="draw-note" role="status" hidden></p>
      <div id="draw-keep"></div>`;

    bar.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b || b.disabled) return;
      if (b.dataset.tool) {
        stopTool();
        say('');
        if (b.dataset.tool === 'select') {
          refreshHandles();
          renderBar();
        } else startTool(b.dataset.tool as ToolName);
        return;
      }
      if (b.dataset.color) {
        color = b.dataset.color;
        host.writePref('sketch.color', color);
        const f = current();
        if (f && !tool) change(replaceFeature(own, { ...f, color }));
        refreshHandles();
        renderBar();
        return;
      }
      switch (b.dataset.act) {
        case 'finish': {
          // A pin's label typed in the box counts, whether Done or the keyboard's Go finishes it.
          const cmd = $<HTMLInputElement>('#draw-cmd');
          if (tool?.step().expects === 'text' && cmd.value.trim()) {
            const line = cmd.value;
            cmd.value = '';
            return command(line);
          }
          return tool && took(tool.finish());
        }
        case 'closeshape':
          return tool && took(tool.close());
        case 'unpick':
          tool?.undo();
          snapped = undefined;
          redrawDraft();
          return renderBar();
        case 'cancel':
          stopTool();
          say('');
          refreshHandles();
          return renderBar();
        case 'undo':
          return undo();
        case 'redo':
          return redo();
        case 'erase':
          return erase();
        case 'reverse':
          return reverseSelected();
        case 'corner':
          return removeCorner();
        case 'save':
          return void saveNow();
        case 'discard':
          return discard();
        case 'download':
          return download();
        case 'quit':
          return setActive(false);
      }
    });

    // The name or note of what is picked, as it is typed.
    bar.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.id !== 'draw-label') return;
      const f = current();
      if (!f) return;
      if (!labelRecorded) {
        history.record(own);
        labelRecorded = true;
      }
      const label = input.value.trim();
      // A note is its words: it keeps the last ones rather than become nothing.
      if (f.kind === 'text' && !label) return;
      const next = { ...f, label: label || undefined };
      own = replaceFeature(own, next);
      dirty = true;
      persist();
      redraw();
      renderKeep();
      refreshOpenIn(next);
    });

    $('#draw-command').addEventListener('submit', (e) => {
      e.preventDefault();
      const cmd = $<HTMLInputElement>('#draw-cmd');
      const line = cmd.value;
      cmd.value = '';
      command(line);
    });
  }

  // ------------------------------------------------------------ the map's taps and keys

  function featureAt(point: maplibregl.Point, ownOnly: boolean, pinsOnly = false) {
    const ids = (pinsOnly ? ['sketch-pin', 'sketch-pin-label'] : HIT_LAYERS).filter((id) => map.getLayer(id));
    if (!ids.length) return undefined;
    const rank: Record<string, number> = { pin: 0, dot: 0, label: 0, line: 1, area: 1 };
    // A pin on top of everything takes a tap on itself, not one beside it that may be meant for what is there.
    const reach = pinsOnly ? PIN_REACH : TAP;
    return map
      .queryRenderedFeatures([[point.x - reach, point.y - reach], [point.x + reach, point.y + reach]], { layers: ids })
      .filter((f) => !ownOnly || f.properties.layer === 'own')
      .sort((a, b) => rank[a.properties.draw] - rank[b.properties.draw])[0];
  }

  /**
   * A tap on the map. True when the sketch took it. With `pinsOnly`, only a
   * tap on a pin or its label is taken: pins are drawn over everything, so a
   * tap on one is for the pin, whatever is under it.
   */
  function handleClick(e: { point: maplibregl.Point; lngLat: maplibregl.LngLat }, pinsOnly = false): boolean {
    if (pinsOnly && active) return false;
    if (active) {
      if (tool) {
        const at = pickNamed(e.point, e.lngLat, toolFrame);
        snapped = at.name;
        if (at.pos) took(tool.point(at.pos));
        else say("That spot can't be turned into a position here.", true);
        return true;
      }
      const hit = featureAt(e.point, true);
      select(hit ? String(hit.properties.id) : undefined);
      return true;
    }
    const hit = featureAt(e.point, false, pinsOnly);
    if (!hit) return false;
    const layer = String(hit.properties.layer);
    const id = String(hit.properties.id);
    const f = (layer === 'own' ? own : layers.get(layer))?.features.find((x) => x.id === id);
    if (!f) return false;
    openPopup(f, layer, e.lngLat, e.point);
    return true;
  }

  /** The pop-up of a thing drawn, at a place on it: what it is, the way to a pin, and Delete for one's own. */
  function openPopup(f: SketchFeature, layer: string, at: maplibregl.LngLat, onScreen: maplibregl.Point) {
    const el = document.createElement('div');
    el.className = 'context-popup';
    // What is drawn here can be deleted without opening Draw: not another sketch file's, nor on an earlier day's page.
    const mine = layer === 'own' && keeping.editable;
    const from = layer === 'own' ? '' : ` · ${esc(layer)}`;
    // A pin is a place to go to: the way there comes first.
    const links = openIn(f);
    const about =
      f.kind === 'pin'
        ? `${links ? `<div class="open-in">${links}</div>` : ''}<div class="muted">Pin drawn on the map${from}</div>`
        : `<div>${esc(describeFeature(f, host.unit()))}</div><div class="muted">Drawn on the map${from}</div>`;
    el.innerHTML = `${f.label ? `<strong>${esc(f.label)}</strong>` : ''}${about}${mine ? '<div class="popup-actions"><button type="button" class="danger" data-act="delete">Delete</button></div>' : ''}`;
    el.querySelector('[data-act="delete"]')?.addEventListener('click', () => void deleteOnMap(f, el));
    popup?.remove();
    // A pin's pop-up hangs from the pin, above its head or below its tip, so the pin stays in sight.
    const pinAt = f.kind === 'pin' ? place(f.frame, f.coords[0]) : undefined;
    const anchor = anchorFor(pinAt ? map.project(pinAt) : onScreen);
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: '280px', focusAfterOpen: false, anchor, ...(pinAt ? { offset: PIN_POPUP_OFFSET } : {}) })
      .setLngLat(pinAt ?? at)
      .setDOMContent(el)
      .addTo(map);
    keepInView(popup);
  }

  /** Everything drawn that is showing, the field book's own sketch first: for a list of what is on the map. */
  function listed(): { layer: string; feature: SketchFeature }[] {
    const out: { layer: string; feature: SketchFeature }[] = [];
    if (!ownHidden || active) for (const f of own.features) out.push({ layer: 'own', feature: f });
    for (const [name, s] of layers) for (const f of s.features) out.push({ layer: name, feature: f });
    return out;
  }

  /** Go to a thing drawn and open its pop-up, as a tap on it would; while drawing, pick it instead. */
  function show(layer: string, id: string) {
    const f = (layer === 'own' ? own : layers.get(layer))?.features.find((x) => x.id === id);
    const b = f && bounds({ features: [f] });
    if (!f || !b) return;
    const narrow = host.isSheet();
    map.fitBounds(b, { padding: narrow ? 30 : 60, maxZoom: Math.max(map.getZoom(), 18), duration: 0 });
    if (active) {
      if (layer === 'own') select(id);
      return;
    }
    const at = b.getCenter();
    openPopup(f, layer, at, map.project(at));
  }

  /**
   * Move the map, when it must, so a pop-up isn't cut off at its edge. On a
   * phone with the menu open the map can be shorter than a pin's pop-up is
   * tall: then the pop-up's top is shown.
   */
  function keepInView(p: maplibregl.Popup) {
    const box = p.getElement().getBoundingClientRect();
    const edge = map.getContainer().getBoundingClientRect();
    const gap = 8;
    const shift = (start: number, end: number, from: number, to: number) =>
      end - start + 2 * gap > to - from || start < from + gap ? start - from - gap : end > to - gap ? end - to + gap : 0;
    const dx = shift(box.left, box.right, edge.left, edge.right);
    const dy = shift(box.top, box.bottom, edge.top, edge.bottom);
    if (dx || dy) map.panBy([dx, dy], { duration: 250 });
  }

  /** Where a pop-up hangs from a tap: toward the middle of the map, clear of the buttons over its top. */
  function anchorFor(p: maplibregl.Point): maplibregl.PositionAnchor {
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const side = p.x < 150 ? '-left' : p.x > w - 150 ? '-right' : '';
    return `${p.y < h / 2 ? 'top' : 'bottom'}${side}` as maplibregl.PositionAnchor;
  }

  /**
   * Delete a thing tapped on the map with Draw closed, from its pop-up. In a
   * field book the owner's sketch is saved at once, there being no Save button
   * in sight; the book keeps the version before, and Undo puts it back.
   */
  async function deleteOnMap(f: SketchFeature, el: HTMLElement) {
    if (!own.features.some((x) => x.id === f.id)) return;
    const what = f.label ? `“${esc(f.label)}”` : `The ${KIND_NAMES[f.kind].toLowerCase()}`;
    change(removeFeature(own, f.id));
    showToggle();
    el.innerHTML = `<div>${what} was deleted.</div><div class="popup-actions"><button type="button" data-act="undo">Undo</button></div><p class="popup-note muted" role="status"></p>`;
    el.querySelector('[data-act="undo"]')!.addEventListener('click', () => {
      if (own.features.some((x) => x.id === f.id)) return;
      change(addFeature(own, f));
      showToggle();
      el.innerHTML = `<div>${what} is back.</div><p class="popup-note muted" role="status"></p>`;
      void keepInBook(el);
    });
    await keepInBook(el);
  }

  /** In a field book, save a change made from a pop-up, and say how that went in it. */
  async function keepInBook(el: HTMLElement) {
    const note = el.querySelector<HTMLElement>('.popup-note');
    if (!keeping.save || !note) return;
    note.textContent = 'Saving to the field book…';
    const problem = await saveToBook();
    note.textContent = problem ?? 'Saved to the field book.';
    note.classList.toggle('error-text', !!problem);
  }

  let frameRequest = 0;
  map.on('mousemove', (e) => {
    if (!tool) return;
    hover = pick(e.point, e.lngLat, toolFrame);
    if (!frameRequest)
      frameRequest = requestAnimationFrame(() => {
        frameRequest = 0;
        redrawDraft();
      });
  });
  map.on('mouseout', () => {
    if (!tool || !hover) return;
    hover = undefined;
    redrawDraft();
  });
  map.on('dblclick', (e) => {
    if (!tool || (tool.name !== 'line' && tool.name !== 'polygon')) return;
    e.preventDefault();
    if (tool.step().canFinish) took(tool.finish());
  });

  document.addEventListener('keydown', (e) => {
    if (!active) return;
    const inCommand = (e.target as HTMLElement | null)?.id === 'draw-cmd';
    if (e.key === 'Escape') {
      if (tool) {
        stopTool();
        say('');
        refreshHandles();
        renderBar();
      } else if (selected) select(undefined);
      else if (inCommand) (e.target as HTMLInputElement).blur();
      return;
    }
    if (typing(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      return redo();
    }
    if (mod || e.altKey) return;
    if (e.key === 'Enter' && tool) {
      e.preventDefault();
      return took(tool.finish());
    }
    if (e.key === 'Backspace' && tool) {
      e.preventDefault();
      tool.undo();
      snapped = undefined;
      redrawDraft();
      return renderBar();
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault();
      return vertex !== undefined ? removeCorner() : erase();
    }
    // A letter starts a command, the way it does in CAD.
    if (e.key.length === 1 && /[a-z?@\d]/i.test(e.key)) $<HTMLInputElement>('#draw-cmd').focus();
  });

  // ------------------------------------------------------------ on and off

  // On a phone the bar sits under the map and is only as tall as what it holds,
  // so the map's height changes with it; the page keeps the top of the map
  // still meanwhile (main.ts, keepMapTop), for drawing and measuring alike.

  function setActive(on: boolean) {
    if (on === active) return;
    if (on && (!keeping.editable || host.busy())) return;
    active = on;
    toggle.classList.toggle('active', on);
    toggle.setAttribute('aria-pressed', String(on));
    bar.hidden = !on;
    document.body.classList.toggle('drawing', on);
    popup?.remove();
    if (on) {
      if (!bar.firstElementChild) buildBar();
      if (host.isSheet()) host.setSheet(false);
      say(frame() ? '' : "There's nothing to draw on here yet: open a job, or switch to a map.", !frame());
    } else {
      stopTool();
      selected = undefined;
      vertex = undefined;
    }
    redraw();
    refreshHandles();
    renderBar();
    host.changed?.(on);
  }
  toggle.addEventListener('click', () => setActive(!active));

  function showToggle() {
    toggle.hidden = !keeping.editable;
    toggle.classList.toggle('has', own.features.length > 0);
  }

  return {
    /** Say where the sketch drawn here is kept, and bring back what was being drawn. */
    open(to: string, how: SketchKeeping) {
      keeping = how;
      if (to !== scope) {
        scope = to;
        stopTool();
        own = { features: [] };
        base = undefined;
        dirty = false;
        selected = undefined;
        vertex = undefined;
        // A page that can't be drawn on (an earlier day of a field book) shows what the book held, not this device's unsaved copy.
        const kept = how.editable ? host.readPref(`sketch.${scope}`) : null;
        if (kept) {
          try {
            own = parseSketch(kept);
            // In a field book, a copy on the device is one that was never saved.
            dirty = !!how.save;
          } catch {
            // A copy that can't be read is as good as none.
          }
        }
        history.clear();
      }
      showToggle();
      if (!how.editable) setActive(false);
      redraw();
      refreshHandles();
      renderBar();
    },
    /**
     * Show a sketch file. The field book's own sketch, where it can be drawn
     * on, becomes the sketch being drawn unless there are changes that were
     * never saved; any other is a layer to look at.
     */
    async addFile(file: File, asOwn = false): Promise<{ features: number }> {
      const sketch = parseSketch(await file.text());
      if (asOwn && keeping.editable && keeping.save) {
        base = sketch;
        ownHidden = false;
        if (!dirty) {
          own = sketch;
          history.clear();
        }
      } else layers.set(file.name, sketch);
      showToggle();
      redraw();
      refreshHandles();
      renderBar();
      return { features: sketch.features.length };
    },
    removeFile(name: string) {
      if (!layers.delete(name) && name === BOOK_SKETCH) ownHidden = true;
      redraw();
    },
    /** Add a sketch file's features to the sketch being drawn: a file dropped on the map. */
    async importFile(file: File): Promise<number> {
      const added = parseSketch(await file.text());
      const ids = new Set(own.features.map((f) => f.id));
      let next = own;
      for (const f of added.features) next = addFeature(next, ids.has(f.id) ? { ...f, id: newId() } : f);
      if (added.features.length) change(next);
      showToggle();
      refreshHandles();
      renderBar();
      if (bounds(added)) zoomTo(added);
      return added.features.length;
    },
    handleClick,
    /** Drawing is on: taps on the map are for the sketch. */
    active: () => active,
    setActive,
    /** The sketch can be drawn on here (not an earlier day of a field book). */
    editable: () => keeping.editable,
    /** What is drawn in the sketch being drawn on, without the field book's other sketch files. */
    own: (): SketchFeature[] => own.features,
    /**
     * A command line that didn't come from the bar's box, such as one from an
     * AI working with the page: what it made or took away, and what the bar
     * said. The bar opens, so the person sees what was done and can undo it.
     */
    run(line: string): { made: SketchFeature[]; removed: number; note: string; error: boolean } {
      if (!keeping.editable) return { made: [], removed: 0, note: "This page's sketch can't be drawn on.", error: true };
      if (!active) setActive(true);
      if (!active) return { made: [], removed: 0, note: 'The map is being lined up or placed just now, so nothing can be drawn.', error: true };
      const before = new Set(own.features.map((f) => f.id));
      command(line);
      const now = new Set(own.features.map((f) => f.id));
      const note = document.querySelector<HTMLElement>('#draw-note');
      return {
        made: own.features.filter((f) => !before.has(f.id)),
        removed: [...before].filter((id) => !now.has(id)).length,
        note: note?.textContent ?? '',
        error: !!note?.classList.contains('error-text'),
      };
    },
    /** Give things in the sketch a name or a color; the ones it found are returned. */
    restyle(ids: string[], style: { label?: string; color?: string }): SketchFeature[] {
      if (!keeping.editable) return [];
      let next = own;
      const done: SketchFeature[] = [];
      for (const f of own.features.filter((x) => ids.includes(x.id))) {
        const g: SketchFeature = { ...f };
        if (style.label !== undefined) {
          const label = style.label.trim().slice(0, MAX_LABEL);
          if (label) g.label = label;
          else if (f.kind !== 'text') delete g.label;
        }
        if (style.color && (SKETCH_COLORS as readonly string[]).includes(style.color)) g.color = style.color;
        next = replaceFeature(next, g);
        done.push(g);
      }
      if (done.length) change(next);
      refreshHandles();
      renderBar();
      return done;
    },
    /** Take things out of the sketch by id; how many went. One step back with Undo. */
    remove(ids: string[]): number {
      if (!keeping.editable) return 0;
      const going = own.features.filter((f) => ids.includes(f.id));
      if (!going.length) return 0;
      let next = own;
      for (const f of going) next = removeFeature(next, f.id);
      if (selected && ids.includes(selected)) selected = undefined;
      change(next);
      refreshHandles();
      renderBar();
      return going.length;
    },
    /** Move the map to hold everything drawn. */
    zoomToDrawn: () => zoomTo(),
    /** Where a pin or point is on the map, [longitude, latitude], when latitude and longitude mean something here. */
    whereOnMap,
    /** What a tool that is part way through a shape is asking for next. */
    waiting: (): string | undefined => tool?.step().prompt,
    /** Put away a shape that is part way drawn. */
    cancel() {
      if (!tool) return;
      stopTool();
      redraw();
      refreshHandles();
      renderBar();
    },
    listed,
    show,
    /** Everything drawn that is showing, the field book's other sketch files included: for a plan. */
    drawn: (): SketchFeature[] => [...[...layers.values()].flatMap((s) => s.features), ...(ownHidden && !active ? [] : own.features)],
    /** The basemap style is on the map: put the sketch's layers back. */
    styleLoaded() {
      styleReady = true;
      addArrow();
      redraw();
    },
    styleGone() {
      styleReady = false;
    },
    /** Where things go has changed: a job opened, was placed, or its units changed. */
    refresh() {
      if (tool && frame() !== toolFrame) {
        stopTool();
        say('The map changed, so the shape being drawn was put away.');
      }
      showToggle();
      redraw();
      refreshHandles();
      renderBar();
    },
  };
}
