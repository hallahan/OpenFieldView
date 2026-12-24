// AI layers on the map page: what assistants added to a field book, drawn
// with the AI mark, listed on their own tab, and never mixed with the survey
// data. An assistant adds them through the connector with the book's AI key
// (worker/aitools.ts); this page only shows them, lets anyone switch them
// off, and lets the book's owner hand out the key and take layers away.
//
// Three kinds: shapes and notes (GeoJSON), an image laid on the ground (a
// record map, an orthophoto), and an AI copy of a survey file's points with
// changes, which is how an assistant "fixes" survey data without touching it.

import maplibregl, { type ExpressionSpecification, type GeoJSONSource, type ImageSource, type LayerSpecification, type SymbolLayerSpecification } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { aboutAiLayers, AI_FOLDER, changesText, featuresKml, imageKml, planAiZip, pointsCsv, STYLE_KEYS, worldFile, worldFileExt } from './aiexport';
import { AI_COLOR, cleanColor, UNIT_WORDS, type AiLayer, type FeatureCollectionLike, type LonLat, type PointChange } from './aigeo';
import { afterOpening, ASSISTANTS, bookMessage, launch, setupLine, setupPressed, wherePressed, WHERE_CHANGED, type Where } from './aiopen';
import { aiLayerUrl, api, type AiKey } from './api';
import { decodePoints } from './pointtable';
import { draftingItems, readDraftingFile } from './export/drafting';
import { esc, formatBytes } from './util';
import type { ZipFile } from './zip';

/** The AI mark: a sparkle, for anything an assistant made. */
export const SPARKLE =
  '<svg class="ai-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3.5c.55 4.3 3.2 6.95 7.5 7.5-4.3.55-6.95 3.2-7.5 7.5-.55-4.3-3.2-6.95-7.5-7.5 4.3-.55 6.95-3.2 7.5-7.5Z"/><path d="M18.5 2c.22 1.9 1.1 2.78 3 3-1.9.22-2.78 1.1-3 3-.22-1.9-1.1-2.78-3-3 1.9-.22 2.78-1.1 3-3Z"/></svg>';

export interface AiHost {
  map: maplibregl.Map;
  /** The job's own lines and points: shapes are drawn under them. */
  before(): string | undefined;
  /** The lowest layer of the page's own: images go under it, over the basemap. */
  floor(): string | undefined;
  /** Bring the AI tab forward. */
  showPane(): void;
  /** Whether the AI tab is the one showing. */
  paneShowing(): boolean;
  readPref(key: string): string | null;
  writePref(key: string, value: string): void;
  /** Open the Draft a plan card, where the drafting shows. */
  openPlan?(): void;
}

export interface AiBook {
  id: string;
  name: string;
  owner: boolean;
  /** The book's address. */
  link: string;
  /** Its view password, when it has one that is known. */
  password?: string | null;
}

export interface AiOpen {
  book: AiBook;
  layers: AiLayer[];
  /** The days the book has uploads for, oldest first. */
  days: string[];
  /** The day shown. */
  day: string;
  /** The page shows the book as it stands now. */
  latest: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dayBefore = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const KIND: Record<AiLayer['kind'], string> = { features: 'Shapes', image: 'Image', points: 'AI copy of points', drafting: 'Plan drafting' };
/** How often the page asks whether an assistant has added anything. */
const CHECK_EVERY = 15_000;
const FONT = ['Noto Sans Regular'];

/** A sparkle as a map icon: `fill` on nothing, or on a disc of `disc`. */
function sparkIcon(fill: string, disc: string | undefined, ratio: number): ImageData {
  const size = (disc ? 18 : 14) * ratio;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  if (disc) {
    ctx.beginPath();
    ctx.arc(c, c, c - ratio, 0, Math.PI * 2);
    ctx.fillStyle = disc;
    ctx.fill();
    ctx.lineWidth = 1.5 * ratio;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  const r = (disc ? 5.6 : 6.4) * ratio;
  ctx.beginPath();
  ctx.moveTo(c, c - r);
  ctx.quadraticCurveTo(c, c, c + r, c);
  ctx.quadraticCurveTo(c, c, c, c + r);
  ctx.quadraticCurveTo(c, c, c - r, c);
  ctx.quadraticCurveTo(c, c, c, c - r);
  ctx.fillStyle = fill;
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

/** A layer's shapes as the map draws them: each with its colors worked out, since a map style can't fall back through names. */
export function styled(collection: FeatureCollectionLike, layer: string): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.map((f, i) => {
      const p = f.properties ?? {};
      const stroke = cleanColor(p.stroke) ?? cleanColor(p['marker-color']) ?? cleanColor(p.fill) ?? AI_COLOR;
      const opacity = Number(p['fill-opacity']);
      const width = Number(p['stroke-width']);
      const label = typeof p.label === 'string' ? p.label : typeof p.label === 'number' ? String(p.label) : '';
      return {
        type: 'Feature',
        geometry: f.geometry as Feature['geometry'],
        properties: {
          _layer: layer,
          _i: i,
          _c: cleanColor(p['marker-color']) ?? stroke,
          _s: stroke,
          _f: cleanColor(p.fill) ?? stroke,
          _fo: Number.isFinite(opacity) && opacity >= 0 && opacity <= 1 ? opacity : 0.18,
          _w: Number.isFinite(width) && width > 0 && width <= 20 ? width : 2.5,
          _lbl: label.slice(0, 200),
          // A ring is for a note about a survey point: the point shows inside it.
          _dot: p['marker-symbol'] === 'none' ? 0 : p['marker-symbol'] === 'ring' ? 2 : 1,
        },
      };
    }),
  };
}

/** What an AI copy changed, as things to draw: a ring at each changed point, a line from where a moved one was. */
export function changeShapes(changes: PointChange[], layer: string): FeatureCollection {
  const features: Feature[] = [];
  changes.forEach((c, i) => {
    if (c.lat === undefined || c.lon === undefined) return;
    const properties = { _layer: layer, _i: i, kind: c.kind, _lbl: c.point };
    if (c.kind === 'moved' && c.wasLat !== undefined && c.wasLon !== undefined) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[c.wasLon, c.wasLat], [c.lon, c.lat]] }, properties: { ...properties, kind: 'path' } });
    }
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] }, properties });
  });
  return { type: 'FeatureCollection', features };
}

export function initAiLayers(host: AiHost) {
  const { map } = host;
  let ctx: AiOpen | undefined;
  let keys: AiKey[] = [];
  let styleReady = false;
  /** Layers switched off on this device, and how strongly each image shows. */
  let off = new Set<string>();
  let strength: Record<string, number> = {};
  /** What is on the map: a layer's id to the version drawn and the map layers it made. */
  interface Drawn {
    version: string;
    ids: string[];
    /** Where a layer's rings are, each round a survey point, and which feature it is. */
    rings?: { at: LonLat; i: number }[];
  }
  const drawn = new Map<string, Drawn>();
  const shapes = new Map<string, Promise<FeatureCollectionLike>>();
  /** A smaller copy of an image too large for this device to draw, by the layer's address. */
  const shrunk = new Map<string, Promise<string>>();
  let popup: maplibregl.Popup | undefined;
  /** Layers that arrived while the page was open, until they have been seen. */
  const fresh = new Set<string>();
  let timer: number | undefined;
  let openNote = '';

  // ---------------------------------------------------------------- which layers

  /** The page a layer belongs to: the day of the last upload before it was made. */
  const pageDay = (l: AiLayer) => {
    const days = ctx?.days ?? [];
    return [...days].reverse().find((d) => d <= l.day) ?? days[0] ?? l.day;
  };
  /** The day the page stands for. */
  const current = () => (ctx ? (ctx.latest ? ctx.days[ctx.days.length - 1] : ctx.day) : undefined);
  /** The layers the day shown has: on an earlier day's page, those made by then. */
  const shown = () => (ctx ? ctx.layers.filter((l) => ctx!.latest || pageDay(l) <= ctx!.day) : []);
  /** Those filed under the day shown itself. */
  const ofDay = () => shown().filter((l) => current() === undefined || pageDay(l) === current());
  const isOn = (l: AiLayer) => l.ready && !off.has(l.id);

  const prefKey = (what: string) => `book.${ctx?.book.id}.ai.${what}`;
  function loadPrefs() {
    try {
      off = new Set(JSON.parse(host.readPref(prefKey('off')) || '[]') as string[]);
      strength = JSON.parse(host.readPref(prefKey('strength')) || '{}') as Record<string, number>;
    } catch {
      off = new Set();
      strength = {};
    }
  }
  const opacityOf = (l: AiLayer) => Math.min(1, Math.max(0.1, strength[l.id] ?? 0.85));

  // ---------------------------------------------------------------- the map

  const src = (id: string) => `ai-${id}`;

  function addIcons() {
    const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    if (!map.hasImage('ai-spark')) map.addImage('ai-spark', sparkIcon('#ffffff', undefined, ratio), { pixelRatio: ratio });
    if (!map.hasImage('ai-badge')) map.addImage('ai-badge', sparkIcon('#ffffff', AI_COLOR, ratio), { pixelRatio: ratio });
  }

  function takeOff(id: string) {
    const d = drawn.get(id);
    if (!d) return;
    for (const layer of d.ids) if (map.getLayer(layer)) map.removeLayer(layer);
    if (map.getSource(src(id))) map.removeSource(src(id));
    drawn.delete(id);
  }

  function put(layers: LayerSpecification[], before: string | undefined) {
    for (const layer of layers) if (!map.getLayer(layer.id)) map.addLayer(layer, before && map.getLayer(before) ? before : undefined);
    return layers.map((l) => l.id);
  }

  function drawShapes(l: AiLayer, data: FeatureCollection) {
    const s = src(l.id);
    if (map.getSource(s)) (map.getSource(s) as GeoJSONSource).setData(data);
    else map.addSource(s, { type: 'geojson', data, maxzoom: 24 });
    const isPoint: ExpressionSpecification = ['==', ['geometry-type'], 'Point'];
    const labeled: ExpressionSpecification = ['!=', ['get', '_lbl'], ''];
    const marked: ExpressionSpecification = ['all', isPoint, ['==', ['get', '_dot'], 1]];
    const ringed: ExpressionSpecification = ['all', isPoint, ['==', ['get', '_dot'], 2]];
    const text: SymbolLayerSpecification['paint'] = { 'text-color': ['get', '_s'], 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 };
    const under = put(
      [
        { id: `${s}-fill`, type: 'fill', source: s, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', '_f'], 'fill-opacity': ['get', '_fo'] } },
        { id: `${s}-casing`, type: 'line', source: s, filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['+', ['get', '_w'], 2.5], 'line-opacity': 0.75 } },
        { id: `${s}-line`, type: 'line', source: s, filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', '_s'], 'line-width': ['get', '_w'] } },
        { id: `${s}-dot`, type: 'circle', source: s, filter: marked, paint: { 'circle-radius': 9, 'circle-color': ['get', '_c'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
        { id: `${s}-mark`, type: 'symbol', source: s, filter: marked, layout: { 'icon-image': 'ai-spark', 'icon-size': 0.85, 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
        {
          id: `${s}-label`,
          type: 'symbol',
          source: s,
          filter: ['all', labeled, ['!=', ['geometry-type'], 'LineString'], ['!', ringed]],
          layout: { 'text-field': ['get', '_lbl'], 'text-font': FONT, 'text-size': 13, 'text-max-width': 14, 'text-anchor': ['case', marked, 'top', 'center'], 'text-offset': ['case', marked, ['literal', [0, 0.95]], ['literal', [0, 0]]] },
          paint: text,
        },
        {
          id: `${s}-along`,
          type: 'symbol',
          source: s,
          filter: ['all', labeled, ['==', ['geometry-type'], 'LineString']],
          layout: { 'symbol-placement': 'line-center', 'text-field': ['get', '_lbl'], 'text-font': FONT, 'text-size': 13, 'text-offset': [0, -0.8] },
          paint: text,
        },
      ],
      host.before(),
    );
    // Over the job's points, as for an AI copy's: a dot under a point couldn't be seen, nor tapped.
    const over = put(
      [
        { id: `${s}-ring`, type: 'circle', source: s, filter: ringed, paint: { 'circle-radius': 12, 'circle-color': ['get', '_c'], 'circle-opacity': 0.12, 'circle-stroke-color': ['get', '_c'], 'circle-stroke-width': 2.5 } },
        { id: `${s}-badge`, type: 'symbol', source: s, filter: ringed, layout: { 'icon-image': 'ai-badge', 'icon-offset': [...MARK_OFFSET], 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
        {
          id: `${s}-ringlabel`,
          type: 'symbol',
          source: s,
          filter: ['all', labeled, ringed],
          layout: { 'text-field': ['get', '_lbl'], 'text-font': FONT, 'text-size': 13, 'text-max-width': 14, 'text-anchor': 'top', 'text-offset': [0, 1.15] },
          paint: text,
        },
      ],
      undefined,
    );
    return [...under, ...over];
  }

  function drawCopy(l: AiLayer) {
    const s = src(l.id);
    const data = changeShapes(l.meta.copy?.changes ?? [], l.id);
    if (map.getSource(s)) (map.getSource(s) as GeoJSONSource).setData(data);
    else map.addSource(s, { type: 'geojson', data, maxzoom: 24 });
    const point: ExpressionSpecification = ['==', ['geometry-type'], 'Point'];
    // Over the job's points: the ring goes round the field point, and the mark sits off its corner, so both show.
    return put(
      [
        { id: `${s}-path`, type: 'line', source: s, filter: ['==', ['get', 'kind'], 'path'], paint: { 'line-color': AI_COLOR, 'line-width': 2, 'line-dasharray': [2, 1.5] } },
        { id: `${s}-ring`, type: 'circle', source: s, filter: point, paint: { 'circle-radius': 12, 'circle-color': AI_COLOR, 'circle-opacity': 0.12, 'circle-stroke-color': AI_COLOR, 'circle-stroke-width': 2.5 } },
        { id: `${s}-gone`, type: 'symbol', source: s, filter: ['==', ['get', 'kind'], 'deleted'], layout: { 'text-field': '\u00d7', 'text-font': FONT, 'text-size': 24, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': AI_COLOR, 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 } },
        { id: `${s}-badge`, type: 'symbol', source: s, filter: point, layout: { 'icon-image': 'ai-badge', 'icon-offset': [...MARK_OFFSET], 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
      ],
      undefined,
    );
  }

  /** The most pixels across this device draws as one picture. */
  function mostPixels(): number {
    const gl = map.getCanvas().getContext('webgl2') ?? map.getCanvas().getContext('webgl');
    const device = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 4096;
    return Math.min(device, window.matchMedia('(pointer: coarse)').matches ? 4096 : 8192);
  }

  /** Where the map gets an image from: its address, or a smaller copy made here when it is more than the device can draw. */
  function imageAddress(l: AiLayer): Promise<string> {
    const url = aiLayerUrl(ctx!.book.id, l);
    const { width = 0, height = 0 } = l.meta.image ?? {};
    const most = mostPixels();
    if (Math.max(width, height) <= most) return Promise.resolve(url);
    let p = shrunk.get(url);
    if (!p) {
      p = (async () => {
        const blob = await (await fetch(url, { credentials: 'same-origin' })).blob();
        const scale = most / Math.max(width, height);
        const bitmap = await createImageBitmap(blob, { resizeWidth: Math.round(width * scale), resizeHeight: Math.round(height * scale), resizeQuality: 'high' });
        const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
        bitmap.close();
        const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, l.meta.image?.type === 'jpeg' ? 'image/jpeg' : 'image/png', 0.9));
        return small ? URL.createObjectURL(small) : url;
      })();
      shrunk.set(url, p);
      p.catch(() => shrunk.delete(url));
    }
    return p;
  }

  async function drawImage(l: AiLayer) {
    const corners = l.meta.image?.corners;
    if (!corners) return [];
    const url = await imageAddress(l);
    // The day or the layer may have changed while a large image was made smaller.
    if (!ctx || !shown().some((x) => x.id === l.id && isOn(x))) return [];
    const s = src(l.id);
    const existing = map.getSource(s) as ImageSource | undefined;
    if (existing) existing.updateImage({ url, coordinates: corners });
    else map.addSource(s, { type: 'image', url, coordinates: corners });
    return put([{ id: `${s}-image`, type: 'raster', source: s, paint: { 'raster-opacity': opacityOf(l), 'raster-fade-duration': 0 } }], host.floor());
  }

  function loadShapes(l: AiLayer): Promise<FeatureCollectionLike> {
    const url = aiLayerUrl(ctx!.book.id, l);
    let p = shapes.get(url);
    if (!p) {
      p = fetch(url, { credentials: 'same-origin' }).then((res) => {
        if (!res.ok) throw new Error(`"${l.name}" couldn't be fetched (${res.status}).`);
        return res.json() as Promise<FeatureCollectionLike>;
      });
      shapes.set(url, p);
      p.catch(() => shapes.delete(url));
    }
    return p;
  }

  /** Bring the map in line with the list: what is switched on and made by the day shown. */
  function sync() {
    if (!styleReady || !ctx) return;
    addIcons();
    // A drafting is drawn on the plan, not on the map.
    const wanted = new Map(shown().filter((l) => isOn(l) && l.kind !== 'drafting').map((l) => [l.id, l]));
    for (const id of [...drawn.keys()]) if (!wanted.has(id) || drawn.get(id)!.version !== wanted.get(id)!.updatedAt) takeOff(id);
    for (const l of wanted.values()) {
      if (drawn.has(l.id)) continue;
      // Held at once, so a second pass while its data is on the way doesn't draw it twice.
      const entry: Drawn = { version: l.updatedAt, ids: [] };
      drawn.set(l.id, entry);
      const done = (ids: string[]) => {
        if (drawn.get(l.id) === entry) entry.ids = ids;
        else for (const id of ids) if (map.getLayer(id) && !drawn.get(l.id)?.ids.includes(id)) map.removeLayer(id);
      };
      const failed = (e: unknown) => {
        console.warn("An AI layer wasn't drawn", e);
        if (drawn.get(l.id) === entry) drawn.delete(l.id);
      };
      if (l.kind === 'points') done(drawCopy(l));
      else if (l.kind === 'image') drawImage(l).then(done, failed);
      else {
        loadShapes(l).then((data) => {
          if (drawn.get(l.id) !== entry || !styleReady) return;
          const shapes = styled(data, l.id);
          entry.rings = shapes.features.flatMap((f) => (f.geometry.type === 'Point' && f.properties?._dot === 2 ? [{ at: f.geometry.coordinates as LonLat, i: f.properties._i as number }] : []));
          done(drawShapes(l, shapes));
        }, failed);
      }
    }
  }

  function boundsOf(l: AiLayer): [number, number, number, number] | undefined {
    const spots: [number, number][] =
      l.kind === 'image'
        ? (l.meta.image?.corners ?? [])
        : l.kind === 'points'
          ? (l.meta.copy?.changes ?? []).flatMap((c) => (c.lat !== undefined && c.lon !== undefined ? [[c.lon, c.lat] as [number, number]] : []))
          : l.meta.bounds
            ? [[l.meta.bounds[0], l.meta.bounds[1]], [l.meta.bounds[2], l.meta.bounds[3]]]
            : [];
    if (!spots.length) return undefined;
    return [Math.min(...spots.map((s) => s[0])), Math.min(...spots.map((s) => s[1])), Math.max(...spots.map((s) => s[0])), Math.max(...spots.map((s) => s[1]))];
  }

  function zoomTo(l: AiLayer) {
    const b = boundsOf(l);
    if (!b) return;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 19.5, duration: 600 });
  }

  // ---------------------------------------------------------------- tapping

  const head = (l: AiLayer) => `<p class="ai-pop-head">${SPARKLE}<span>AI layer · ${esc(l.name)}</span></p>`;
  const foot = (l: AiLayer) => `<p class="ai-pop-foot">Made by ${esc(l.madeBy)}. Not field data.</p>`;

  function showPopup(at: maplibregl.LngLatLike, html: string) {
    popup?.remove();
    const narrow = window.matchMedia('(max-width: 700px)').matches;
    popup = new maplibregl.Popup({ className: 'kml-popup ai-popup', maxWidth: narrow ? '92vw' : '360px', focusAfterOpen: false }).setLngLat(at).setHTML(`<div class="ai-pop">${html}</div>`).addTo(map);
  }

  function changeHtml(l: AiLayer, c: PointChange): string {
    const unit = UNIT_WORDS[l.meta.copy?.unit ?? ''] ?? '';
    const rows = Object.entries(c.fields ?? {})
      .map(([k, [was, now]]) => `<tr><th>${esc(k)}</th><td>${esc(String(was ?? '—'))}</td><td class="ai-now">${esc(String(now ?? '—'))}</td></tr>`)
      .join('');
    const what = c.kind === 'added' ? 'A point the assistant added. It is not in the field data.' : c.kind === 'deleted' ? 'Left out of the AI copy. It is still in the field data.' : '';
    return (
      head(l) +
      `<h3>Point ${esc(c.point)}</h3>` +
      (what ? `<p>${what}</p>` : '') +
      (rows ? `<table class="ai-diff"><thead><tr><th></th><th>Field data</th><th>AI copy</th></tr></thead><tbody>${rows}</tbody></table>` : '') +
      (rows && unit && Object.keys(c.fields ?? {}).some((k) => ['north', 'east', 'elevation'].includes(k)) ? `<p class="muted">In ${esc(unit)}.</p>` : '') +
      (c.why ? `<p class="ai-why">${esc(c.why)}</p>` : '') +
      `<p class="ai-pop-foot">From ${esc(l.meta.copy?.file ?? 'the survey file')}, which is unchanged. Made by ${esc(l.madeBy)}.</p>`
    );
  }

  function featureHtml(l: AiLayer, properties: Record<string, unknown>): string {
    const p = properties;
    const title = [p.name, p.title, p.label].find((v) => typeof v === 'string' && v) as string | undefined;
    const rest = Object.entries(p).filter(([k, v]) => !STYLE_KEYS.has(k) && !['name', 'title', 'description'].includes(k) && v !== null && v !== '');
    return (
      head(l) +
      (title ? `<h3>${esc(title)}</h3>` : '') +
      (typeof p.description === 'string' && p.description ? `<p class="ai-desc">${esc(p.description)}</p>` : '') +
      (typeof p.label === 'string' && p.label && p.label !== title ? `<p class="ai-desc">${esc(p.label)}</p>` : '') +
      (rest.length ? `<table class="ai-props"><tbody>${rest.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`).join('')}</tbody></table>` : '') +
      foot(l)
    );
  }

  async function showFeature(l: AiLayer, index: number, at: maplibregl.LngLatLike) {
    if (l.kind === 'points') {
      const c = l.meta.copy?.changes[index];
      if (c) showPopup(c.lat !== undefined && c.lon !== undefined ? [c.lon, c.lat] : at, changeHtml(l, c));
      return;
    }
    const data = await loadShapes(l).catch(() => undefined);
    const f = data?.features[index];
    if (f) showPopup(at, featureHtml(l, f.properties ?? {}));
  }

  /** Where the AI mark sits from its point, in pixels: up and to the right, clear of the point itself. */
  const MARK_OFFSET = [11, -11] as const;

  /**
   * A tap on the AI mark at the corner of a survey point: what the AI copy
   * changed there, or the note a layer's ring has about it. Worked out from
   * where the mark is drawn, so a tap on the point itself stays the job's to
   * answer for.
   */
  function handleMark(point: maplibregl.Point): boolean {
    if (!ctx) return false;
    const reach = window.matchMedia('(pointer: coarse)').matches ? 14 : 10;
    for (const l of shown()) {
      const ring = drawn.get(l.id)?.rings?.find((r) => {
        const at = map.project(r.at);
        return Math.hypot(at.x + MARK_OFFSET[0] - point.x, at.y + MARK_OFFSET[1] - point.y) <= reach;
      });
      if (ring) {
        void showFeature(l, ring.i, ring.at);
        return true;
      }
      if (l.kind !== 'points' || !drawn.get(l.id)?.ids.length) continue;
      const changes = l.meta.copy?.changes ?? [];
      for (let i = 0; i < changes.length; i++) {
        const c = changes[i];
        if (c.lat === undefined || c.lon === undefined) continue;
        const at = map.project([c.lon, c.lat]);
        if (Math.hypot(at.x + MARK_OFFSET[0] - point.x, at.y + MARK_OFFSET[1] - point.y) > reach) continue;
        showPopup([c.lon, c.lat], changeHtml(l, c));
        return true;
      }
    }
    return false;
  }

  function handleClick(point: maplibregl.Point, tolerance: number): boolean {
    if (!ctx) return false;
    const ids = [...drawn.values()].flatMap((d) => d.ids).filter((id) => !id.endsWith('-image') && !id.endsWith('-casing') && map.getLayer(id));
    if (!ids.length) return false;
    const box: [[number, number], [number, number]] = [
      [point.x - tolerance, point.y - tolerance],
      [point.x + tolerance, point.y + tolerance],
    ];
    // A point or a mark before a line, a line before an area.
    const rank = (f: maplibregl.MapGeoJSONFeature) => (f.geometry.type === 'Point' ? 0 : f.geometry.type.includes('Line') ? 1 : 2);
    const hit = map.queryRenderedFeatures(box, { layers: ids }).sort((a, b) => rank(a) - rank(b))[0];
    const layer = hit && ctx.layers.find((l) => l.id === hit.properties._layer);
    if (!hit || !layer) return false;
    void showFeature(layer, Number(hit.properties._i), map.unproject(point));
    return true;
  }

  // ---------------------------------------------------------------- the tab

  const pane = () => document.querySelector<HTMLElement>('#pane-ai');

  function facts(l: AiLayer): string {
    const out: string[] = [];
    const image = l.meta.image;
    const p = image?.placement;
    if (image?.width) out.push(`${image.width} × ${image.height} pixels, ${formatBytes(l.size)}`);
    if (p?.method === 'control points' && p.rms !== undefined) {
      const unit = p.unit;
      out.push(`Placed by ${plural(p.residuals?.length ?? 0, 'control point')}${p.file ? ` on ${esc(p.file)}` : ''}. Misfit ${p.rms} ${esc(unit)} rms, ${p.worst} at worst.`);
      if (p.pixel) out.push(`One pixel is ${p.pixel} ${esc(unit)} on the ground.`);
    } else if (p?.method === 'corners') out.push('Placed by its corners.');
    if (image?.source) out.push(`From ${esc(image.source)}`);
    if (l.kind === 'features') out.push(`${plural(l.meta.features ?? 0, 'shape')}, ${formatBytes(l.size)}`);
    const copy = l.meta.copy;
    if (copy) out.push(`A copy of ${esc(copy.file)} as uploaded ${shortDay(copy.fileDay)}: ${plural(copy.points, 'point')}, ${plural(copy.changes.length, 'change')}. ${esc(copy.file)} itself is unchanged.`);
    return out.map((t) => `<li>${t}</li>`).join('');
  }

  function changeList(l: AiLayer): string {
    const changes = l.meta.copy?.changes ?? [];
    if (!changes.length) return '';
    const words: Record<PointChange['kind'], string> = { changed: 'changed', moved: 'moved', added: 'added', deleted: 'left out' };
    const most = 60;
    return `<ul class="ai-changes">${changes
      .slice(0, most)
      .map((c, i) => `<li><button type="button" class="link" data-ai-change="${i}">${esc(c.point)}</button> <span class="muted">${words[c.kind]}${c.fields ? `: ${esc(Object.keys(c.fields).join(', '))}` : ''}</span></li>`)
      .join('')}${changes.length > most ? `<li class="muted">and ${changes.length - most} more, in the zip</li>` : ''}</ul>`;
  }

  function layerHtml(l: AiLayer): string {
    if (l.kind === 'drafting') return draftingHtml(l);
    const on = isOn(l);
    const sub = `${l.kind === 'points' ? KIND.points : KIND[l.kind]} · ${esc(l.madeBy)} · ${shortDay(l.day)}`;
    if (!l.ready) {
      return `<li class="ai-layer waiting" data-id="${l.id}"><div class="ai-row"><span class="ai-name">${SPARKLE}<span>${esc(l.name)}</span></span></div><p class="ai-sub muted">Waiting for ${esc(l.madeBy)} to send the image…</p>${
        ctx?.book.owner ? `<p class="ai-actions"><button type="button" class="link danger" data-ai-delete>Delete</button></p>` : ''
      }</li>`;
    }
    const percent = Math.round(opacityOf(l) * 100);
    return `<li class="ai-layer${fresh.has(l.id) ? ' fresh' : ''}" data-id="${l.id}">
      <div class="ai-row">
        <label class="check"><input type="checkbox" data-ai-toggle ${on ? 'checked' : ''} /><span class="ai-name">${SPARKLE}<span>${esc(l.name)}</span></span></label>
        <button type="button" class="icon-btn" data-ai-zoom title="Show it on the map" aria-label="Show ${esc(l.name)} on the map"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></svg></button>
      </div>
      <p class="ai-sub muted">${sub}</p>
      ${l.kind === 'image' ? `<label class="ai-strength"><span>Opacity</span><input type="range" min="10" max="100" step="5" value="${percent}" data-ai-strength aria-label="How strongly ${esc(l.name)} shows" /><output>${percent}%</output></label>` : ''}
      <details>
        <summary>How it was made</summary>
        <p class="ai-notes">${esc(l.notes) || '<span class="muted">The assistant left no notes.</span>'}</p>
        <ul class="ai-facts">${facts(l)}</ul>
        ${changeList(l)}
        <p class="ai-actions"><a href="${aiLayerUrl(ctx!.book.id, l)}" download="${esc(fileNameOf(l))}">Download</a>${ctx?.book.owner ? `<button type="button" class="link danger" data-ai-delete>Delete</button>` : ''}</p>
      </details>
    </li>`;
  }

  const extOf = (l: AiLayer) => (l.kind === 'drafting' ? 'json' : l.kind === 'features' ? 'geojson' : l.kind === 'points' ? 'tsv' : l.meta.image?.type === 'jpeg' ? 'jpg' : (l.meta.image?.type ?? 'png'));
  const fileNameOf = (l: AiLayer) => `${l.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'AI layer'}.${extOf(l)}`;

  const message = (key?: string, where: Where = 'web') => (ctx ? bookMessage({ link: ctx.book.link, name: ctx.book.name, password: ctx.book.password, key, origin: location.origin }, where) : '');
  /** The message for the desktop app (the book in the browser beside the chat) and for the website. */
  const messages = (key?: string): Record<Where, string> => ({ app: message(key, 'app'), web: message(key, 'web') });
  const keyFor = (withKey: boolean) => (withKey ? keys[keys.length - 1]?.key : undefined);

  /** The button that opens Claude on this book: in its desktop app on a computer that has it, on the web elsewhere. `withKey`: the message carries the book's AI key. */
  function openButtons(withKey: boolean): string {
    const all = messages(keyFor(withKey));
    // A link, not a button that opens a window: a browser never blocks a link, and the press copies the message on its way.
    return `<div class="ai-open" data-with-key="${withKey ? 1 : 0}">${ASSISTANTS.map((a) => {
      const go = launch(a, all);
      return `<a class="ai-open-btn" data-ai-open="${a.id}" href="${esc(go.href)}"${go.newTab ? ' target="_blank" rel="noopener"' : ''} title="Open ${a.name} (${a.maker}) on this field book"><img class="ai-app" src="${a.icon}" alt="" width="28" height="28" decoding="async"><span>Open in ${a.name}</span></a>`;
    }).join('')}</div>`;
  }

  /** Under the button: the one-time setup that brings the book's map into the chat. */
  const setupHtml = () => `<p class="muted ai-setup" data-ai-setup>${setupLine(ASSISTANTS[0], location.origin)}</p>`;

  function connectHtml(): string {
    if (!ctx) return '';
    if (!ctx.book.owner) {
      return `<section class="layer-group ai-connect"><div class="section-label">Ask an assistant about this field book</div>${openButtons(false)}<p class="muted" data-ai-open-note role="status">${esc(openNote)}</p>${setupHtml()}<p class="muted">Only the field book’s owner can let an assistant add layers.</p></section>`;
    }
    if (!ctx.latest) return '';
    const key = keys[keys.length - 1];
    if (!key) {
      return `<section class="layer-group ai-connect">
        <div class="section-label">Let an assistant add layers</div>
        <p>Give Claude this field book’s <strong>AI key</strong> and it can add layers here: a record map placed on the ground, notes on the map, a corrected copy of the points.</p>
        <p class="muted">The key can only add and remove AI layers. It can’t change, replace or delete a field file.</p>
        <button type="button" class="primary" data-ai-key-make>Make an AI key</button>
        <p class="muted error-text" data-ai-key-note role="status"></p>
      </section>`;
    }
    return `<section class="layer-group ai-connect">
      <div class="section-label">Let an assistant add layers</div>
      <p>One press opens Claude on this field book, with the AI key that lets it add layers.</p>
      ${openButtons(true)}
      <p class="muted" data-ai-open-note role="status">${esc(openNote)}</p>
      ${setupHtml()}
      <details class="ai-key-box">
        <summary>The key and the message</summary>
        ${keys
          .map(
            (k) => `<div class="ai-key" data-key="${k.id}">
              <p class="share-link">${esc(k.key)}</p>
              <p class="muted">${k.lastUsedAt ? `Last used ${new Date(k.lastUsedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Not used yet'} · <button type="button" class="link" data-ai-copy-key>Copy key</button> · <button type="button" class="link danger" data-ai-key-off>Turn it off</button></p>
            </div>`,
          )
          .join('')}
        <pre class="ai-message">${esc(message(key.key))}</pre>
        <p class="ai-actions"><button type="button" class="link" data-ai-copy-message>Copy the message</button><button type="button" class="link" data-ai-key-make>Make another key</button></p>
        <p class="muted error-text" data-ai-key-note role="status"></p>
      </details>
      <p class="muted">The key can only add and remove AI layers. It can’t change, replace or delete a field file.</p>
    </section>`;
  }

  function render() {
    const el = pane();
    if (!el || !ctx) return;
    const list = shown();
    const mine = ofDay();
    const day = current();
    // Details left open stay open across a redraw.
    const open = new Set([...el.querySelectorAll<HTMLElement>('.ai-layer details[open]')].map((d) => d.closest<HTMLElement>('.ai-layer')!.dataset.id));
    const keyBoxOpen = !!el.querySelector('.ai-key-box[open]');
    el.innerHTML = `
      <div class="ai-head">
        <h2>${SPARKLE}<span>AI layers</span></h2>
        <p class="ai-rule">Made by an AI assistant, not measured in the field. An assistant can add to a field book, but it can never change a field file.</p>
      </div>
      ${
        list.length
          ? listHtml(list)
          : `<div class="ai-empty">
              <p><strong>No AI layers ${ctx.latest ? 'yet' : `as of ${shortDay(ctx.day)}`}.</strong></p>
              <p class="muted">An assistant can lay a record map on the ground from a PDF, mark where to search for monuments, or make a corrected copy of the points. Things to ask:</p>
              <ul class="ai-asks"><li>“Place this record map on my field book, tied to the monuments we found.”</li><li>“Mark where the deed puts each corner.”</li><li>“Check the feature codes and make a corrected copy.”</li></ul>
            </div>`
      }
      ${
        ctx.book.owner && mine.length
          ? `<div class="ai-clear"><button type="button" class="link danger" data-ai-clear>Remove ${mine.length === 1 ? 'the AI layer' : `all ${mine.length} AI layers`}${day ? ` of ${shortDay(day)}` : ''}</button><p class="muted">For when the book has to hold field data only. The field files are not touched.</p><div data-ai-confirm></div></div>`
          : ''
      }
      ${
        ctx.book.owner && list.length > mine.length
          ? `<p class="muted ai-earlier">${list.length - mine.length === 1 ? 'The AI layer from an earlier day stays' : `The ${list.length - mine.length} AI layers from earlier days stay`} until you open that day and remove ${list.length - mine.length === 1 ? 'it' : 'them'} there, or delete ${list.length - mine.length === 1 ? 'it' : 'each'} under How it was made.</p>`
          : ''
      }
      ${connectHtml()}
      <p class="muted ai-foot"><a href="/docs#ai-layers">How AI layers work</a> · <a href="/ai">Use with AI</a></p>`;
    for (const d of el.querySelectorAll<HTMLElement>('.ai-layer')) if (open.has(d.dataset.id)) d.querySelector('details')?.setAttribute('open', '');
    if (keyBoxOpen) el.querySelector('.ai-key-box')?.setAttribute('open', '');
    // The tab says how many there are, and that something is new.
    for (const tab of document.querySelectorAll<HTMLElement>('[data-pane="ai"]')) {
      tab.classList.toggle('has-new', fresh.size > 0);
      const count = tab.querySelector<HTMLElement>('.ai-count');
      if (count) count.textContent = list.length ? String(list.length) : '';
    }
  }

  /** The layers, newest day first, under the day each is filed with where there is more than one. */
  function listHtml(list: AiLayer[]): string {
    const days = [...new Set(list.map(pageDay))].sort().reverse();
    if (days.length < 2) return `<ul class="ai-list">${list.map(layerHtml).join('')}</ul>`;
    return days.map((d) => `<div class="section-label ai-day">${shortDay(d)}</div><ul class="ai-list">${list.filter((l) => pageDay(l) === d).map(layerHtml).join('')}</ul>`).join('');
  }

  const layerOf = (el: Element) => ctx?.layers.find((l) => l.id === el.closest<HTMLElement>('.ai-layer')?.dataset.id);

  /**
   * Copy at once, before the press goes on to open another tab: the page
   * loses the keyboard then, and a copy that waits its turn is refused.
   */
  function copyNow(text: string): boolean {
    const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
    box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
    document.body.append(box);
    box.select();
    box.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    box.remove();
    // The newer way as well, where the older one is gone.
    if (!ok && navigator.clipboard) void navigator.clipboard.writeText(text).catch(() => {});
    return ok || !!navigator.clipboard;
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return copyNow(text);
    }
  }

  /** A press on the link: the link opens the assistant, and this copies the message and says what to do there. */
  function assistantPressed(id: string, withKey: boolean, noteEl?: HTMLElement | null) {
    const a = ASSISTANTS.find((x) => x.id === id);
    if (!a || !ctx) return;
    const go = launch(a, messages(keyFor(withKey)));
    openNote = afterOpening(a, copyNow(go.message), go.message, go.where);
    if (noteEl) noteEl.textContent = openNote;
  }

  function confirmIn(el: HTMLElement, question: string, yes: string, run: () => void) {
    el.innerHTML = `<div class="confirm"><p>${esc(question)}</p><div class="row"><button type="button" class="danger" data-yes>${esc(yes)}</button><button type="button" data-no>Cancel</button></div></div>`;
    el.querySelector('[data-yes]')!.addEventListener('click', () => {
      el.innerHTML = '';
      run();
    });
    el.querySelector('[data-no]')!.addEventListener('click', () => (el.innerHTML = ''));
  }

  async function changed(run: () => Promise<unknown>, noteSel = '[data-ai-key-note]') {
    try {
      await run();
      await refresh(true);
    } catch (e) {
      const note = pane()?.querySelector<HTMLElement>(noteSel);
      if (note) note.textContent = (e as Error).message;
    }
  }

  function wire() {
    const el = pane();
    if (!el) return;
    // Where the chat opens was switched, here or on Share: the button's link changes.
    window.addEventListener(WHERE_CHANGED, () => render());
    el.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      const l = layerOf(t);
      if (!l) return;
      if (t.matches('[data-ai-toggle]')) {
        if (t.checked) off.delete(l.id);
        else off.add(l.id);
        host.writePref(prefKey('off'), JSON.stringify([...off]));
        sync();
      }
      if (t.matches('[data-ai-strength]')) host.writePref(prefKey('strength'), JSON.stringify(strength));
    });
    el.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      const l = t.matches('[data-ai-strength]') ? layerOf(t) : undefined;
      if (!l) return;
      strength[l.id] = Number(t.value) / 100;
      t.parentElement!.querySelector('output')!.textContent = `${t.value}%`;
      if (map.getLayer(`${src(l.id)}-image`)) map.setPaintProperty(`${src(l.id)}-image`, 'raster-opacity', opacityOf(l));
    });
    el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button, a');
      if (!t || !ctx) return;
      if (t.matches('[data-ai-connect]')) return setupPressed(t);
      if (t.matches('[data-ai-where]')) return wherePressed(t);
      if (t.matches('[data-ai-open]')) {
        const group = t.closest<HTMLElement>('.ai-open')!;
        return assistantPressed(t.dataset.aiOpen!, group.dataset.withKey === '1', group.parentElement?.querySelector<HTMLElement>('[data-ai-open-note]'));
      }
      const l = layerOf(t);
      if (l) {
        fresh.delete(l.id);
        t.closest('.ai-layer')?.classList.remove('fresh');
      }
      if (t.matches('[data-ai-plan]')) return host.openPlan?.();
      if (t.matches('[data-ai-zoom]') && l) {
        if (!isOn(l) && l.ready) {
          off.delete(l.id);
          host.writePref(prefKey('off'), JSON.stringify([...off]));
          render();
          sync();
        }
        zoomTo(l);
      } else if (t.matches('[data-ai-change]') && l) {
        const c = l.meta.copy?.changes[Number(t.dataset.aiChange)];
        if (c?.lat !== undefined && c.lon !== undefined) {
          map.easeTo({ center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 19), duration: 500 });
          showPopup([c.lon, c.lat], changeHtml(l, c));
        }
      } else if (t.matches('[data-ai-delete]') && l) {
        const box = t.closest('.ai-layer')!;
        let holder = box.querySelector<HTMLElement>('[data-ai-confirm]');
        if (!holder) {
          holder = document.createElement('div');
          holder.dataset.aiConfirm = '';
          box.append(holder);
        }
        confirmIn(holder, `Delete “${l.name}”? It can't be brought back.`, 'Delete', () => void changed(() => api.deleteAiLayer(ctx!.book.id, l.id)));
      } else if (t.matches('[data-ai-clear]')) {
        const mine = ofDay();
        const day = current();
        const next = day ? ctx.days.find((d) => d > day) : undefined;
        // The day's page stands for every day from its uploads to the next ones.
        const from = day && day !== ctx.days[0] ? day : undefined;
        const to = next ? dayBefore(next) : undefined;
        confirmIn(
          el.querySelector<HTMLElement>('.ai-clear [data-ai-confirm]')!,
          `Remove ${mine.length === 1 ? 'the AI layer' : `all ${mine.length} AI layers`}${day ? ` of ${shortDay(day)}` : ''}? Everything an assistant added that day is deleted for good. The field files stay as they are.`,
          'Remove',
          () => void changed(() => api.deleteAiLayers(ctx!.book.id, from, to)),
        );
      } else if (t.matches('[data-ai-key-make]')) {
        void changed(() => api.makeAiKey(ctx!.book.id));
      } else if (t.matches('[data-ai-key-off]')) {
        const id = Number(t.closest<HTMLElement>('.ai-key')!.dataset.key);
        void changed(() => api.deleteAiKey(ctx!.book.id, id));
      } else if (t.matches('[data-ai-copy-key]')) {
        const key = keys.find((k) => k.id === Number(t.closest<HTMLElement>('.ai-key')!.dataset.key));
        if (key) void copyText(key.key).then((ok) => (t.textContent = ok ? 'Copied' : 'Select it and copy'));
      } else if (t.matches('[data-ai-copy-message]')) {
        void copyText(message(keys[keys.length - 1]?.key)).then((ok) => (t.textContent = ok ? 'Copied' : 'Select it and copy'));
      }
    });
    document.addEventListener('visibilitychange', () => !document.hidden && void refresh(false));
  }

  // ---------------------------------------------------------------- keeping up

  /** Ask the server what the book's AI layers are now. `mine`: this page changed them, so nothing is new. */
  async function refresh(mine: boolean) {
    if (!ctx) return;
    const had = new Map(ctx.layers.map((l) => [l.id, l.updatedAt + l.ready]));
    let got;
    try {
      got = await api.aiLayers(ctx.book.id);
    } catch {
      return;
    }
    if (!ctx) return;
    const before = JSON.stringify([ctx.layers, keys]);
    ctx.layers = got.layers;
    keys = got.keys ?? [];
    if (JSON.stringify([ctx.layers, keys]) === before) return;
    if (!mine) {
      for (const l of got.layers) if (l.ready && had.get(l.id) !== l.updatedAt + l.ready) fresh.add(l.id);
      // What an assistant just added is brought into view, once, where the person is watching.
      const newest = got.layers.filter((l) => fresh.has(l.id) && !had.has(l.id)).pop();
      if (newest && !document.hidden) zoomTo(newest);
    }
    if (host.paneShowing()) setTimeout(() => fresh.clear(), 8000);
    render();
    sync();
    listeners.forEach((f) => f());
  }

  const listeners: (() => void)[] = [];

  function watch() {
    window.clearInterval(timer);
    // The owner may have an assistant at work in another window; anyone else sees what is new when they come back to the page.
    timer = window.setInterval(() => {
      if (!document.hidden && ctx && (ctx.book.owner || host.paneShowing())) void refresh(false);
    }, CHECK_EVERY);
  }

  /** The plan's drafting: not a layer of the map, so it opens Draft a plan instead. */
  function draftingHtml(l: AiLayer): string {
    const d = l.meta.drafting;
    return `<li class="ai-layer${fresh.has(l.id) ? ' fresh' : ''}" data-id="${l.id}">
      <div class="ai-row"><span class="ai-name">${SPARKLE}<span>${esc(l.name)}</span></span><button type="button" class="link" data-ai-plan>Open in Draft a plan</button></div>
      <p class="ai-sub muted">${KIND.drafting} · ${esc(l.madeBy)} · ${shortDay(l.day)}${d ? ` · ${plural(d.items, 'item')}` : ''}${d?.editedByOwner ? ' · edited by you' : ''}</p>
      <details>
        <summary>How it was made</summary>
        <p class="ai-notes">${esc(l.notes) || '<span class="muted">The assistant left no notes.</span>'}</p>
        <ul class="ai-facts"><li>How the plan is drawn: line weights, symbols, labels, notes and leaders. The survey data is unchanged.</li></ul>
        <p class="ai-actions"><a href="${aiLayerUrl(ctx!.book.id, l)}" download="${esc(fileNameOf(l))}">Download</a>${ctx?.book.owner ? `<button type="button" class="link danger" data-ai-delete>Delete</button>` : ''}</p>
      </details>
    </li>`;
  }

  // ---------------------------------------------------------------- the zip

  /** The AI layers of the day shown as files for the book's zip, in their own folder. */
  async function zipFiles(bookFolder: string, safeName: (name: string, fallback?: string) => string): Promise<ZipFile[]> {
    if (!ctx) return [];
    const entries = planAiZip(bookFolder, shown(), safeName);
    if (!entries.length) return [];
    const out: ZipFile[] = [{ name: `${bookFolder}/${AI_FOLDER}/About these AI layers.txt`, data: new Blob([aboutAiLayers(ctx.book.name, entries, bookFolder)], { type: 'text/plain' }) }];
    for (const { layer, folder } of entries) {
      const res = await fetch(aiLayerUrl(ctx.book.id, layer), { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`The AI layer “${layer.name}” couldn't be downloaded (${res.status}).`);
      const blob = await res.blob();
      const base = `${folder}/${safeName(layer.name, 'AI layer')}`;
      const modified = new Date(layer.updatedAt);
      const textFile = (name: string, text: string) => out.push({ name, data: new Blob([text], { type: 'text/plain' }), modified });
      if (layer.kind === 'features') {
        out.push({ name: `${base}.geojson`, data: blob, modified });
        textFile(`${base}.kml`, featuresKml(layer, JSON.parse(await blob.text()) as FeatureCollectionLike, AI_COLOR));
      } else if (layer.kind === 'drafting') {
        out.push({ name: `${base}.json`, data: blob, modified });
        const file = readDraftingFile(await blob.text());
        textFile(`${base}.txt`, [`How the plan of ${ctx.book.name} is drafted, by ${layer.madeBy}:`, '', ...draftingItems(file.drafting).map((i) => `- ${i.text}`), '', 'Draft a plan on the field book\'s page draws it. The survey data is unchanged.'].join('\r\n'));
      } else if (layer.kind === 'image') {
        const ext = extOf(layer);
        out.push({ name: `${base}.${ext}`, data: blob, modified });
        const image = layer.meta.image!;
        if (image.corners) textFile(`${base}.kml`, imageKml(layer, `${safeName(layer.name, 'AI layer')}.${ext}`, image.corners));
        if (image.placement?.grid) textFile(`${base}.${worldFileExt(ext)}`, worldFile(image.placement.grid));
        textFile(`${base} placement.json`, JSON.stringify({ name: layer.name, madeBy: layer.madeBy, corners_lon_lat: image.corners, width: image.width, height: image.height, placement: image.placement }, null, 2));
      } else {
        textFile(`${base}.csv`, pointsCsv(decodePoints(await blob.text())));
        textFile(`${folder}/Changes.txt`, changesText(layer));
      }
    }
    return out;
  }

  wire();

  return {
    /** A field book has been opened, or its day changed: show its AI layers. */
    async open(next: AiOpen) {
      const first = ctx?.book.id !== next.book.id;
      ctx = next;
      if (first) {
        loadPrefs();
        for (const id of [...drawn.keys()]) takeOff(id);
      }
      document.body.classList.add('has-ai-tab');
      render();
      sync();
      listeners.forEach((f) => f());
      watch();
      if (next.book.owner) void refresh(true);
      // A link from an assistant's answer opens on the layer it made.
      const asked = new URLSearchParams(location.search).get('ai');
      const layer = asked ? next.layers.find((l) => l.id === asked) : undefined;
      if (first && layer) {
        off.delete(layer.id);
        fresh.add(layer.id);
        host.showPane();
        render();
        sync();
        zoomTo(layer);
      }
    },
    styleLoaded() {
      styleReady = true;
      // A new basemap style takes every layer and icon with it.
      drawn.clear();
      sync();
    },
    handleClick,
    /** The AI layers the day shown has, for the zip's count. */
    shown,
    /** The field book open, and all its AI layers whatever their day. */
    book: () => ctx?.book,
    all: () => ctx?.layers ?? [],
    /** The owner's newest AI key, if there is one. */
    key: () => keys[keys.length - 1]?.key,
    /** Make an AI key (the owner only), and say it. */
    async makeKey(label?: string): Promise<string> {
      if (!ctx) throw new Error('No field book is open.');
      const made = await api.makeAiKey(ctx.book.id, label);
      keys = made.keys;
      render();
      return made.key;
    },
    /** Ask again now what the book has. */
    refresh: () => refresh(false),
    zipFiles,
    /** Called when the layers change, so the page can say how many the zip holds. */
    onChange(f: () => void) {
      listeners.push(f);
    },
    /** The button that opens Claude on the book without a key, for Share. */
    shareButtons: () => openButtons(false),
    assistantPressed,
    handleMark,
    /** The AI tab came forward: what was new has been seen. */
    seen() {
      if (fresh.size) setTimeout(() => (fresh.clear(), render()), 6000);
    },
  };
}
