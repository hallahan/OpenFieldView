// Measuring on the map. Tap a place, then another: the bar gives the bearing
// between them the way a surveyor writes it, the distance on the grid and the
// distance on the ground. Each tap after that adds a leg.
//
// A tap takes hold of what is under it, nearest first:
//   - one of the job's points: its own grid coordinates, elevation and height;
//   - a corner or end of anything else drawn on the map (linework, a drawing,
//     a KML layer, a sketch, another file's points), as exactly as the layer
//     holds it;
//   - else the place tapped, which is only as good as the tap.
//
// The sums are in measure.ts: ground is grid ÷ the combined scale factor,
// worked out along the line from the projection and the best heights there
// are. With no grid (no job, no coordinate system) the distance is on the
// ellipsoid between the two places on the map, from true north.

import type maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import type { Placing } from './drawinglayer';
import { factor, lineScale, measureLeg, placeHeightNote, quadrantBearing, scaleNote, type Leg, type MeasureOptions, type Place } from './measure';
import type { Unit } from './properties';
import { UNIT_CHOICES, type UnitChoice } from './unitpref';
import { esc } from './util';

export interface MeasureHost {
  map: maplibregl.Map;
  /** How grid positions get on the map just now, or why they can't. */
  placing: () => Placing;
  /** There is a grid to measure on: a job is open, or the field book has a coordinate system. */
  hasGrid: () => boolean;
  /** The map is the plain grid of assumed coordinates: latitude and longitude mean nothing on it. */
  plain: () => boolean;
  /** The unit lengths are shown in, and the choice behind it. */
  unit: () => Unit;
  units: () => UnitChoice;
  setUnits: (choice: UnitChoice) => void;
  /** The survey point at a place on screen, with what the job knows of it. */
  pointAt: (at: maplibregl.Point) => Place | undefined;
  /** What ground distances are worked out from just now: the projection and heights, the job's own factor, a ground system. */
  scaling: () => MeasureOptions;
  /** Another tool has the map: placing a job, lining up the imagery. */
  busy: () => boolean;
  isSheet: () => boolean;
  setSheet: (expanded: boolean) => void;
  /** Settings kept on this device: here, how tall the bar is on a phone. */
  readPref: (key: string) => string | null;
  writePref: (key: string, value: string) => void;
  /** Called when measuring starts and stops, for the page to put its other tools away. */
  changed?: (active: boolean) => void;
}

const SOURCE = 'measure';
const DRAFT = 'measure-draft';
const INK = '#14181f';
/** How near a tap has to be to a point or a corner, in pixels, to take hold of it. */
const REACH = 12;
/** A leg shorter than this on screen has no room for its label, which the bar gives anyway. */
const LABEL_ROOM = 150;
/** The least of the map, in pixels, a phone keeps in sight over the bar (main.ts SHEET_LEAST). */
const MAP_LEAST = 96;
/** The least of what is measured, in pixels, a phone keeps in sight between the bar's heading and its buttons. */
const BODY_LEAST = 48;
/** How much of the screen the bar takes on a phone until it is dragged (style.css: --measure-height). */
const DEFAULT_SHARE = 0.5;
/** A tap on an arrow key, with the handle in focus, as a share of the screen. */
const KEY_STEP = 0.1;
/** Layers of the page that aren't things to measure to, or that the job's points answer for exactly. */
const NOT_CORNERS = new Set([SOURCE, DRAFT, 'points', 'observations', 'dtm-contours', 'dtm-crossings', 'book-changes', 'sketch-draft', 'local-grid']);

type Kind = 'point' | 'corner' | 'place';
interface Mark {
  place: Place;
  kind: Kind;
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

/** The measurement's map layers, bottom first. */
export function measureStyleLayers(): LayerSpecification[] {
  const is = (kind: string): maplibregl.FilterSpecification => ['==', ['get', 'kind'], kind];
  const text = (field: string, offset: number): LayerSpecification => ({
    id: `measure-${field}`,
    type: 'symbol',
    source: SOURCE,
    filter: is('label'),
    layout: {
      'text-field': ['get', field],
      'text-font': ['Noto Sans Regular'],
      'text-size': 13,
      'text-rotate': ['get', 'turn'],
      'text-rotation-alignment': 'map',
      'text-pitch-alignment': 'map',
      'text-offset': [0, offset],
      // One line each, however long.
      'text-max-width': 100,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: { 'text-color': INK, 'text-halo-color': '#fff', 'text-halo-width': 2.2 },
  });
  return [
    { id: 'measure-casing', type: 'line', source: SOURCE, filter: is('leg'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 6, 'line-opacity': 0.9 } },
    { id: 'measure-line', type: 'line', source: SOURCE, filter: is('leg'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': INK, 'line-width': 2.5 } },
    { id: 'measure-draft-casing', type: 'line', source: DRAFT, paint: { 'line-color': '#fff', 'line-width': 5, 'line-opacity': 0.7 } },
    { id: 'measure-draft-line', type: 'line', source: DRAFT, paint: { 'line-color': INK, 'line-width': 2, 'line-dasharray': [2, 2] } },
    { id: 'measure-dot', type: 'circle', source: SOURCE, filter: is('dot'), paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': INK, 'circle-stroke-width': 2.5 } },
    // The bearing above the line and the distances below it, as on a plan.
    text('bearing', -0.95),
    text('distance', 0.95),
  ];
}

/** Every position of a geometry, with the path to it left out: corners and ends are all a tap wants. */
function positions(g: Geometry, out: Position[] = []): Position[] {
  if (g.type === 'Point') out.push(g.coordinates);
  else if (g.type === 'MultiPoint' || g.type === 'LineString') out.push(...g.coordinates);
  else if (g.type === 'MultiLineString' || g.type === 'Polygon') for (const ring of g.coordinates) out.push(...ring);
  else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) for (const ring of poly) out.push(...ring);
  else if (g.type === 'GeometryCollection') for (const part of g.geometries) positions(part, out);
  return out;
}

export function initMeasure(host: MeasureHost) {
  const { map } = host;
  const bar = $('#measure-bar');
  const toggle = $<HTMLButtonElement>('#measure-toggle');

  let active = false;
  let styleReady = false;
  let marks: Mark[] = [];
  let legs: Leg[] = [];
  /** The leg the bar gives in full: the last one, until another is picked from the list. */
  let picked: number | undefined;
  /** Where the pointer is, for the line to it. */
  let hover: Mark | undefined;
  /** Taps being looked up are dropped if the measurement changed meanwhile. */
  let generation = 0;

  // ------------------------------------------------------------ places

  /** A place on the map as a place on the grid, where there is a grid. */
  function onGrid(lon: number, lat: number): { north: number; east: number } | undefined {
    const p = host.placing();
    if (!host.hasGrid() || !('toMap' in p) || !p.toGrid) return undefined;
    const g = p.toGrid(lon, lat);
    return g && Number.isFinite(g[0]) && Number.isFinite(g[1]) ? { north: g[0], east: g[1] } : undefined;
  }

  /** Whether anything can be measured here: not on the plain grid of a drawing nothing places. */
  const possible = () => !host.plain() || !!onGrid(0, 0);

  /** The job's point under a tap, if one is within reach. */
  function pointMark(at: maplibregl.Point): Mark | undefined {
    const p = host.pointAt(at);
    if (!p) return undefined;
    // A point with a position and no grid coordinates (GNSS, in a job that didn't reduce it) is put on the grid like any place.
    if (p.north === undefined || p.east === undefined) Object.assign(p, onGrid(p.lon, p.lat));
    return { place: p, kind: 'point' };
  }

  function placeMark(at: { lng: number; lat: number }): Mark {
    return { place: { lon: at.lng, lat: at.lat, ...onGrid(at.lng, at.lat) }, kind: 'place' };
  }

  /**
   * The corner or end of something drawn on the map nearest a tap, within
   * reach. What is drawn is cut into tiles and rounded for drawing, so the
   * corner found on screen is looked up in the layer's own data, which holds
   * it as exactly as the page worked it out.
   */
  async function cornerMark(at: maplibregl.Point): Promise<Mark | undefined> {
    const box: [[number, number], [number, number]] = [
      [at.x - REACH, at.y - REACH],
      [at.x + REACH, at.y + REACH],
    ];
    let best: { pos: Position; d: number; source: string; name?: string } | undefined;
    for (const f of map.queryRenderedFeatures(box)) {
      if (NOT_CORNERS.has(f.source) || map.getSource(f.source)?.type !== 'geojson') continue;
      for (const pos of positions(f.geometry)) {
        const d = map.project(pos as [number, number]).dist(at);
        if (d <= REACH && (!best || d < best.d)) {
          const name = f.geometry.type === 'Point' && typeof f.properties?.name === 'string' ? f.properties.name : undefined;
          best = { pos, d, source: f.source, name };
        }
      }
    }
    if (!best) return undefined;
    let [lon, lat] = best.pos;
    try {
      const data = await (map.getSource(best.source) as GeoJSONSource).getData();
      const features = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : [];
      const cos = Math.cos((lat * Math.PI) / 180);
      let least = Infinity;
      let exact: Position | undefined;
      for (const f of features) {
        if (!f.geometry) continue;
        for (const pos of positions(f.geometry)) {
          const d = ((pos[0] - lon) * cos) ** 2 + (pos[1] - lat) ** 2;
          if (d < least) [least, exact] = [d, pos];
        }
      }
      // The same corner, not a neighbor: within two pixels of where it was drawn.
      if (exact && map.project(exact as [number, number]).dist(map.project([lon, lat])) <= 2) [lon, lat] = exact;
    } catch {
      // The layer went while it was being asked: the corner as drawn will do.
    }
    return { place: { lon, lat, ...onGrid(lon, lat), ...(best.name ? { name: best.name } : {}) }, kind: 'corner' };
  }

  const title = (m: Mark) => (m.place.name ? m.place.name : m.kind === 'corner' ? 'a corner' : 'a place on the map');
  const titleHtml = (m: Mark) => (m.place.name ? `<strong>${esc(m.place.name)}</strong>` : m.kind === 'corner' ? 'a corner' : 'a place on the map');

  // ------------------------------------------------------------ the sums

  function compute() {
    const options = host.scaling();
    legs = marks.slice(1).map((m, i) => measureLeg(marks[i].place, m.place, options));
    if (picked !== undefined && picked >= legs.length) picked = undefined;
  }

  const length = (meters: number, places = 3) => `${(meters / host.unit().meters).toFixed(places)} ${host.unit().label}`;
  const number = (meters: number, places = 3) => (meters / host.unit().meters).toFixed(places);
  const signed = (meters: number) => `${meters < 0 ? '−' : '+'}${length(Math.abs(meters))}`;

  // ------------------------------------------------------------ on the map

  function ensureLayers(): boolean {
    if (!styleReady) return false;
    if (map.getSource(SOURCE)) return true;
    map.addSource(SOURCE, { type: 'geojson', data: EMPTY, maxzoom: 24 });
    map.addSource(DRAFT, { type: 'geojson', data: EMPTY, maxzoom: 24 });
    // Over everything else: it is what is being looked at.
    for (const layer of measureStyleLayers()) map.addLayer(layer);
    return true;
  }

  /**
   * How far to turn a label so it runs along its leg and reads the right way
   * up, as the map is turned just now: the leg's direction on the map's own
   * plane (Web Mercator), so it holds on a tilted map too.
   */
  function turnOf(a: Place, b: Place): number {
    const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    const azimuth = (Math.atan2(((b.lon - a.lon) * Math.PI) / 180, y(b.lat) - y(a.lat)) * 180) / Math.PI;
    // Text runs east at no turn; on screen the map's own bearing comes off.
    let onScreen = (((azimuth - 90 - map.getBearing()) % 360) + 360) % 360;
    if (onScreen > 270) onScreen -= 360;
    else if (onScreen > 90) onScreen -= 180;
    return onScreen + map.getBearing();
  }

  function distanceLabel(leg: Leg): string {
    if (leg.on === 'ellipsoid') return length(leg.distance);
    if (leg.ground === undefined) return `${length(leg.distance)} grid`;
    return `Grid ${number(leg.distance)} · Ground ${length(leg.ground)}`;
  }

  function redraw() {
    if (!ensureLayers()) return;
    const features: Feature[] = [];
    const shown = active ? marks : [];
    shown.forEach((m, i) => {
      if (i) {
        const [a, leg] = [shown[i - 1].place, legs[i - 1]];
        features.push({ type: 'Feature', properties: { kind: 'leg', leg: i - 1 }, geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [m.place.lon, m.place.lat]] } });
        const room = map.project([a.lon, a.lat]).dist(map.project([m.place.lon, m.place.lat]));
        if (leg && leg.distance > 0 && room >= LABEL_ROOM) {
          features.push({
            type: 'Feature',
            properties: { kind: 'label', bearing: leg.azimuth === undefined ? '' : quadrantBearing(leg.azimuth), distance: distanceLabel(leg), turn: turnOf(a, m.place) },
            geometry: { type: 'Point', coordinates: [(a.lon + m.place.lon) / 2, (a.lat + m.place.lat) / 2] },
          });
        }
      }
      features.push({ type: 'Feature', properties: { kind: 'dot' }, geometry: { type: 'Point', coordinates: [m.place.lon, m.place.lat] } });
    });
    (map.getSource(SOURCE) as GeoJSONSource).setData({ type: 'FeatureCollection', features });
    redrawDraft();
  }

  function redrawDraft() {
    if (!ensureLayers()) return;
    const last = marks[marks.length - 1];
    const features: Feature[] =
      active && last && hover ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[last.place.lon, last.place.lat], [hover.place.lon, hover.place.lat]] } }] : [];
    (map.getSource(DRAFT) as GeoJSONSource).setData({ type: 'FeatureCollection', features });
    const live = document.getElementById('measure-live');
    if (!live) return;
    if (!last || !hover) {
      live.textContent = '';
      return;
    }
    const leg = measureLeg(last.place, hover.place, host.scaling());
    live.textContent =
      leg.azimuth === undefined
        ? ''
        : `To ${title(hover)}: ${quadrantBearing(leg.azimuth)} · ${leg.on === 'ellipsoid' ? length(leg.distance) : leg.ground === undefined ? `${length(leg.distance)} grid` : `grid ${length(leg.distance)} · ground ${length(leg.ground)}`}`;
  }

  // ------------------------------------------------------------ the bar

  /** Why there is no grid to measure on, when there isn't one. */
  function noGridNote(): string {
    const p = host.placing();
    const why = !host.hasGrid() ? 'no job is open and no coordinate system is set' : 'why' in p ? p.why : "this place can't be put on the grid";
    return `Measured on the ellipsoid between the two places on the map, from true north: ${why}, so there is no grid or ground distance.`;
  }

  /** One place alone: where it is, and the scale factor there. */
  function placeHtml(m: Mark): string {
    const o = host.scaling();
    const p = m.place;
    const parts = [`<p class="ms-ends">From ${titleHtml(m)}. Tap where to measure to.</p>`];
    if (p.north !== undefined && p.east !== undefined) {
      const s = o.ground ? undefined : o.system && lineScale(p, p, o.system, o.heights);
      if (s?.elevation !== undefined && s.height !== undefined) {
        parts.push(
          `<p class="ms-scale">Combined scale factor here <strong>${factor(s.combined)}</strong> = grid ${factor(s.grid!)} × elevation ${factor(s.elevation)}, at ${length(s.height)} above the ellipsoid (${esc(placeHeightNote(s.ends?.[0]))}).</p>`,
        );
      } else if (s) parts.push(`<p class="ms-scale">Grid scale factor here <strong>${factor(s.combined)}</strong>. There are no heights here for the elevation factor.</p>`);
    }
    return parts.join('');
  }

  function legHtml(i: number): string {
    const leg = legs[i];
    const [a, b] = [marks[i], marks[i + 1]];
    const parts = [`<p class="ms-ends">${titleHtml(a)} <span class="muted">to</span> ${titleHtml(b)}</p>`];
    if (leg.azimuth === undefined) return `${parts[0]}<p class="muted">The same place twice.</p>`;
    parts.push(`<p class="ms-bearing" title="${leg.on === 'grid' ? 'Bearing on the grid' : 'Bearing from true north'}">${esc(quadrantBearing(leg.azimuth))}</p>`);
    if (leg.on === 'ellipsoid') {
      parts.push(`<dl class="ms-dist"><div><dt>Distance</dt><dd>${esc(length(leg.distance))}</dd></div></dl>`, `<p class="ms-scale">${esc(noGridNote())}</p>`);
      return parts.join('');
    }
    parts.push(
      `<dl class="ms-dist"><div><dt>Grid</dt><dd>${esc(length(leg.distance))}</dd></div><div><dt>Ground</dt><dd>${leg.ground === undefined ? '<span class="muted">not known</span>' : esc(length(leg.ground))}</dd></div></dl>`,
      `<p class="ms-scale">${esc(scaleNote(leg, (m) => length(m)))}</p>`,
    );
    const more = [`ΔN ${signed(leg.dNorth!)}`, `ΔE ${signed(leg.dEast!)}`];
    if (leg.dElevation !== undefined) more.push(`elevation ${signed(leg.dElevation)}`, `slope distance ${length(leg.slope!)}`);
    parts.push(`<p class="ms-more muted">${esc(more.join(' · '))}</p>`);
    if (a.kind !== 'point' || b.kind !== 'point') parts.push(`<p class="ms-more muted">${a.kind === 'place' || b.kind === 'place' ? 'A place tapped on the map is only as good as the tap.' : "A corner is where its layer has it, which isn't a measured point."}</p>`);
    return parts.join('');
  }

  function legsHtml(): string {
    if (legs.length < 2) return '';
    const at = picked ?? legs.length - 1;
    const total = (pick: (l: Leg) => number | undefined) => (legs.every((l) => pick(l) !== undefined) ? number(legs.reduce((sum, l) => sum + pick(l)!, 0)) : '');
    const grid = legs.every((l) => l.on === 'grid');
    const rows = legs
      .map(
        (l, i) => `<tr data-leg="${i}" class="${i === at ? 'on' : ''}">
          <td>${esc(title(marks[i]))} to ${esc(title(marks[i + 1]))}</td>
          <td>${l.azimuth === undefined ? '' : esc(quadrantBearing(l.azimuth))}</td>
          <td>${number(l.distance)}</td>
          ${grid ? `<td>${l.ground === undefined ? '' : number(l.ground)}</td>` : ''}
        </tr>`,
      )
      .join('');
    return `<table class="ms-legs">
      <thead><tr><th>Leg</th><th>Bearing</th><th>${grid ? 'Grid' : 'Distance'}</th>${grid ? '<th>Ground</th>' : ''}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="2">Total, ${esc(host.unit().label)}</th><td>${total((l) => l.distance)}</td>${grid ? `<td>${total((l) => l.ground)}</td>` : ''}</tr></tfoot>
    </table>`;
  }

  function renderBar() {
    if (!active || !bar.firstElementChild) return;
    const body = $('#measure-body');
    if (!possible()) body.innerHTML = '<p class="ms-prompt">There\'s nothing to measure on here yet: open a job, or switch to a map.</p>';
    else if (!marks.length) body.innerHTML = '<p class="ms-prompt">Tap a point, a corner of anything drawn, or any place on the map. Then tap where to measure to.</p>';
    else if (marks.length === 1) body.innerHTML = placeHtml(marks[0]);
    else body.innerHTML = legHtml(picked ?? legs.length - 1) + legsHtml();
    body.insertAdjacentHTML('beforeend', '<p id="measure-live" class="muted" role="status"></p>');
    bar.querySelectorAll<HTMLButtonElement>('[data-units]').forEach((b) => {
      b.classList.toggle('active', b.dataset.units === host.units());
      b.setAttribute('aria-pressed', String(b.dataset.units === host.units()));
    });
    $<HTMLButtonElement>('#measure-undo').disabled = !marks.length;
    $<HTMLButtonElement>('#measure-clear').disabled = !marks.length;
  }

  function buildBar() {
    bar.innerHTML = `
      <div class="ms-grab" role="separator" aria-orientation="horizontal" tabindex="0" aria-valuemin="0" aria-valuemax="100"
        aria-label="Height of the Measure panel" title="Drag to make the panel taller or shorter"></div>
      <div class="ms-head">
        <strong>Measure</strong>
        <div class="segmented" role="group" aria-label="Show lengths in">
          ${UNIT_CHOICES.map((u) => `<button type="button" data-units="${u.value}" title="${esc(u.name)}">${esc(u.short)}</button>`).join('')}
        </div>
        <button type="button" data-act="quit" class="ms-quit" title="Stop measuring (Esc)" aria-label="Stop measuring">✕</button>
      </div>
      <div id="measure-body"></div>
      <div class="draw-actions">
        <button type="button" id="measure-undo" data-act="undo" title="Take the last place back (Backspace)">Undo</button>
        <button type="button" id="measure-clear" data-act="clear">Clear</button>
        <button type="button" data-act="quit" class="primary">Done</button>
      </div>`;
    showShare();
    bar.addEventListener('click', (e) => {
      // A drag of the bar that ends on one of its buttons doesn't press it.
      if (justDragged()) return;
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>('tr[data-leg]');
      if (row) {
        picked = Number(row.dataset.leg);
        return renderBar();
      }
      const b = target.closest<HTMLButtonElement>('button');
      if (!b || b.disabled) return;
      if (b.dataset.units) host.setUnits(b.dataset.units as UnitChoice);
      else if (b.dataset.act === 'undo') undo();
      else if (b.dataset.act === 'clear') clear();
      else if (b.dataset.act === 'quit') setActive(false);
    });
  }

  // ------------------------------------------------------------ taps and keys

  function changed() {
    generation++;
    picked = undefined;
    compute();
    redraw();
    renderBar();
  }

  function undo() {
    if (!marks.length) return;
    marks.pop();
    changed();
  }

  function clear() {
    marks = [];
    hover = undefined;
    changed();
  }

  async function handleClick(e: { point: maplibregl.Point; lngLat: maplibregl.LngLat }) {
    // Nor does a drag of the bar that ends over the map take a place.
    if (!active || !possible() || justDragged()) return;
    const asked = generation;
    const mark = pointMark(e.point) ?? (await cornerMark(e.point)) ?? placeMark(e.lngLat);
    if (!active || asked !== generation) return;
    // The same place again, as the second tap of a double tap is.
    const last = marks[marks.length - 1];
    if (last && last.place.lon === mark.place.lon && last.place.lat === mark.place.lat) return;
    if (last && map.project([last.place.lon, last.place.lat]).dist(map.project([mark.place.lon, mark.place.lat])) < 1) return;
    marks.push(mark);
    hover = undefined;
    changed();
  }

  let frameRequest = 0;
  map.on('mousemove', (e) => {
    if (!active || !marks.length) return;
    hover = pointMark(e.point) ?? placeMark(e.lngLat);
    if (!frameRequest)
      frameRequest = requestAnimationFrame(() => {
        frameRequest = 0;
        redrawDraft();
      });
  });
  map.on('mouseout', () => {
    if (!active || !hover) return;
    hover = undefined;
    redrawDraft();
  });
  // A double tap is two taps on one place, not a zoom, while measuring.
  map.on('dblclick', (e) => {
    if (active) e.preventDefault();
  });
  // Labels are turned to read the right way up as the map is turned, and come and go with the room there is for them.
  for (const moved of ['rotateend', 'zoomend', 'pitchend'] as const) {
    map.on(moved, () => {
      if (active && legs.length) redraw();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (!active) return;
    const el = e.target as HTMLElement | null;
    if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
    if (e.key === 'Escape') setActive(false);
    else if (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) {
      e.preventDefault();
      undo();
    }
  });

  // ------------------------------------------------------------ its height, on a phone

  // On a phone the bar takes the menu's place under the map, and is as tall as
  // the person makes it: drag the handle at its top, or its heading, up for
  // more of what is measured and down for more of the map. It never takes the
  // whole map, nor hides its own buttons. The height is kept on the device as a
  // share of the screen, apart from the menu's, so that a menu kept short
  // doesn't make the bar too short to read. The page keeps the top of the map
  // still meanwhile (main.ts). Wider screens float the bar over the map, only
  // as tall as what it holds, and have no handle.
  const phone = matchMedia('(max-width: 760px)');
  const SHARE_PREF = 'measureShare';
  const keptShare = () => {
    const v = Number(host.readPref(SHARE_PREF));
    return v > 0.1 && v < 0.95 ? v : undefined;
  };

  function setShare(share: number | undefined) {
    if (share === undefined) bar.style.removeProperty('--measure-height');
    else bar.style.setProperty('--measure-height', `${(share * 100).toFixed(2)}dvh`);
    showShare();
  }
  setShare(keptShare());

  /** Tell the handle's readers how much of the screen the bar takes. */
  function showShare() {
    bar.querySelector('.ms-grab')?.setAttribute('aria-valuenow', String(Math.round((keptShare() ?? DEFAULT_SHARE) * 100)));
  }

  /** The heights the bar may take just now, in pixels, and where its foot is. */
  function heights() {
    const box = bar.getBoundingClientRect();
    const body = bar.querySelector<HTMLElement>('#measure-body');
    const least = box.height - (body?.clientHeight ?? 0) + BODY_LEAST;
    const most = box.bottom - map.getContainer().getBoundingClientRect().top - MAP_LEAST;
    return { least, most: Math.max(least, most), foot: box.bottom };
  }

  /** Keep the height the person chose, as a share of the screen. */
  function keep(height: number) {
    const share = height / window.innerHeight;
    host.writePref(SHARE_PREF, share.toFixed(4));
    setShare(share);
  }

  // As with the menu's bar (main.ts): the pointer is only taken once the
  // finger moves, so a tap still reaches the button it was on, and the click a
  // phone sends after a drag, to whatever is under the finger by then, is let go.
  let drag: { id: number; from: number; grip: number; moved: boolean } | undefined;
  let draggedAt = -Infinity;
  const justDragged = () => performance.now() - draggedAt < 400;
  bar.addEventListener('pointerdown', (e) => {
    const on = e.target as HTMLElement;
    if (!phone.matches || !on.closest('.ms-grab, .ms-head') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    // From the finger to the top of the bar.
    drag = { id: e.pointerId, from: e.clientY, grip: e.clientY - bar.getBoundingClientRect().top, moved: false };
    // With a mouse, a press that starts selecting text would take the pointer away.
    if (!on.closest('button')) e.preventDefault();
  });
  bar.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientY - drag.from) < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      bar.setPointerCapture(e.pointerId);
      document.body.classList.add('measure-dragging');
    }
    const { least, most, foot } = heights();
    const height = Math.min(most, Math.max(least, foot - (e.clientY - drag.grip)));
    bar.style.setProperty('--measure-height', `${height}px`);
  });
  const letGo = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved } = drag;
    drag = undefined;
    document.body.classList.remove('measure-dragging');
    if (!moved) return;
    draggedAt = performance.now();
    if (e.type === 'pointercancel') setShare(keptShare());
    else keep(bar.getBoundingClientRect().height);
  };
  bar.addEventListener('pointerup', letGo);
  bar.addEventListener('pointercancel', letGo);
  bar.addEventListener('dragstart', (e) => e.preventDefault());
  // From the keyboard: the arrow keys, with the handle in focus.
  bar.addEventListener('keydown', (e) => {
    if (!(e.target as HTMLElement).classList.contains('ms-grab') || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const { least, most } = heights();
    const step = (e.key === 'ArrowUp' ? 1 : -1) * KEY_STEP * window.innerHeight;
    keep(Math.min(most, Math.max(least, bar.getBoundingClientRect().height + step)));
  });

  // ------------------------------------------------------------ on and off

  function setActive(on: boolean) {
    if (on === active) return;
    if (on && host.busy()) return;
    active = on;
    toggle.classList.toggle('active', on);
    toggle.setAttribute('aria-pressed', String(on));
    bar.hidden = !on;
    document.body.classList.toggle('measuring', on);
    if (on) {
      if (!bar.firstElementChild) buildBar();
      if (host.isSheet()) host.setSheet(false);
    } else {
      marks = [];
      hover = undefined;
    }
    host.changed?.(on);
    changed();
  }
  toggle.addEventListener('click', () => setActive(!active));

  return {
    active: () => active,
    setActive,
    handleClick,
    styleLoaded() {
      styleReady = true;
      redraw();
    },
    styleGone() {
      styleReady = false;
    },
    /** Lengths are shown in another unit, or the job's heights or projection changed: the same places, worked out again. */
    refresh() {
      compute();
      redraw();
      renderBar();
    },
    /** The grid under the places has changed (another job, or the job moved on the map): the places measured mean nothing now. */
    reset() {
      if (!marks.length && !hover) return;
      marks = [];
      hover = undefined;
      changed();
    },
    /** What is measured, for a test or an assistant to read. */
    state: () => ({ active, places: marks.map((m) => ({ ...m.place, kind: m.kind })), legs }),
  };
}
