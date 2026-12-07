// The surface (DTM) on a MapLibre map: contours, an elevation colour ramp and
// a hillshade, drawn flat or as 3D terrain you can tilt and turn. Breakline
// crossings are marked.
//
// Everything is made in the browser from the TIN: contours as lines, the
// colour ramp and hillshade as images laid over the TIN's extent, and the
// terrain from height tiles cut from a grid of the TIN on demand (a custom
// "dtm://" protocol). Outside the TIN the terrain carries on at the height of
// its nearest edge, so there's no cliff where the survey stops.

import maplibregl from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { contourInterval, contours, colorPixels, fillNearest, hillshade, rasterize, shadePixels, zRange, type Grid, type Plane, type Surface } from './surface';

export interface DtmLayers {
  contours: boolean;
  color: boolean;
  hillshade: boolean;
}

export interface DtmOptions {
  /** Metres in one display unit: 0.3048006096 for US survey feet, 1 for metres. */
  unit: number;
  unitLabel: string;
  /** Glyph font stack for contour labels, from the map style. */
  font: string[];
  /** The layer to put the DTM under, if any (points and linework stay on top). */
  before?: () => string | undefined;
}

export interface DtmInfo {
  /** Lowest and highest elevation, display units. */
  range: [number, number];
  interval: number;
  indexInterval: number;
  /** Grid cell of the images, metres. */
  cell: number;
}

/** Layer ids, in drawing order. */
export const DTM_LAYERS = ['dtm-shade', 'dtm-color', 'dtm-contour-minor', 'dtm-contour-index', 'dtm-contour-label', 'dtm-crossings'];
export const DTM_CROSSINGS = 'dtm-crossings';

const grids = new Map<string, { g: Grid; z: Float32Array; plane: Plane }>();
let protocolAdded = false;

function addProtocol() {
  if (protocolAdded) return;
  protocolAdded = true;
  maplibregl.addProtocol('dtm', async (params) => {
    const m = /^dtm:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    const entry = m && grids.get(m[1]);
    if (!m || !entry) throw new Error(`No DTM for ${params.url}`);
    const [z, x, y] = [Number(m[2]), Number(m[3]), Number(m[4])];
    return { data: await terrainTile(entry, z, x, y) };
  });
}

/** A 256 px Terrarium-encoded height tile of the grid, as PNG bytes. */
async function terrainTile(entry: { g: Grid; z: Float32Array; plane: Plane }, z: number, tx: number, ty: number): Promise<ArrayBuffer> {
  const size = 256;
  const { g, z: heights, plane } = entry;
  const px = new Uint8ClampedArray(size * size * 4);
  const n = 2 ** z;
  const sample = (col: number, row: number) => {
    const c = Math.min(g.cols - 1, Math.max(0, col));
    const r = Math.min(g.rows - 1, Math.max(0, row));
    const c0 = Math.floor(c);
    const r0 = Math.floor(r);
    const c1 = Math.min(g.cols - 1, c0 + 1);
    const r1 = Math.min(g.rows - 1, r0 + 1);
    const fc = c - c0;
    const fr = r - r0;
    const h = (rr: number, cc: number) => heights[rr * g.cols + cc];
    return (h(r0, c0) * (1 - fc) + h(r0, c1) * fc) * (1 - fr) + (h(r1, c0) * (1 - fc) + h(r1, c1) * fc) * fr;
  };
  for (let py = 0; py < size; py++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + (py + 0.5) / size)) / n))) * 180) / Math.PI;
    for (let pxx = 0; pxx < size; pxx++) {
      const lon = ((tx + (pxx + 0.5) / size) / n) * 360 - 180;
      const [x, y] = plane.toXY(lon, lat);
      const h = sample((x - g.x0) / g.cell - 0.5, (g.y0 - y) / g.cell - 0.5) + 32768;
      const i = (py * size + pxx) * 4;
      px[i] = Math.floor(h / 256);
      px[i + 1] = Math.floor(h % 256);
      px[i + 2] = Math.floor((h - Math.floor(h)) * 256);
      px[i + 3] = 255;
    }
  }
  const blob = await toPng(px, size, size);
  return blob.arrayBuffer();
}

function toPng(px: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(width, height);
    c.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    return c.convertToBlob({ type: 'image/png' });
  }
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('PNG encoding failed'))), 'image/png'));
}

let serial = 0;

export function initDtm(map: maplibregl.Map, options: DtmOptions) {
  addProtocol();
  const key = `d${++serial}`;
  let surface: Surface | undefined;
  let plane: Plane | undefined;
  let info: DtmInfo | undefined;
  let layers: DtmLayers = { contours: false, color: false, hillshade: false };
  let three = false;
  let exaggeration = 3;
  let grid: Grid | undefined;
  let corners: [[number, number], [number, number], [number, number], [number, number]] | undefined;
  let colorUrl: string | undefined;
  let shadeUrl: string | undefined;
  let contourData: FeatureCollection = { type: 'FeatureCollection', features: [] };
  let crossingData: FeatureCollection = { type: 'FeatureCollection', features: [] };
  let version = 0;

  const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });

  async function image(px: Uint8ClampedArray, g: Grid): Promise<string> {
    const blob = await toPng(px, g.cols, g.rows);
    return URL.createObjectURL(blob);
  }

  async function makeShade() {
    if (!grid || !info) return;
    const shade = hillshade(grid, 315, 45, exaggeration);
    const [lo, hi] = info.range.map((v) => v * options.unit) as [number, number];
    const old = [colorUrl, shadeUrl];
    // The colour ramp is shaded too when the hillshade is on underneath it.
    [shadeUrl, colorUrl] = await Promise.all([image(shadePixels(shade, 0.92), grid), image(colorPixels(grid, [lo, hi], 0.85, layers.hillshade ? shade : undefined), grid)]);
    old.forEach((u) => u && URL.revokeObjectURL(u));
  }

  /** Show a surface (or none). `plane` turns its x/y into longitude and latitude. */
  async function set(s: Surface | undefined, p: Plane | undefined) {
    surface = s?.triangles.length ? s : undefined;
    plane = p;
    version++;
    grids.delete(key);
    grid = undefined;
    info = undefined;
    contourData = empty();
    crossingData = empty();
    if (surface && plane) {
      const [lo, hi] = zRange(surface);
      const range: [number, number] = [lo / options.unit, hi / options.unit];
      const interval = contourInterval(range[1] - range[0]);
      const indexEvery = 5;
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const i of surface.triangles) {
        const v = surface.vertices[i];
        [x0, x1, y0, y1] = [Math.min(x0, v.x), Math.max(x1, v.x), Math.min(y0, v.y), Math.max(y1, v.y)];
      }
      const cell = Math.max(0.05, Math.max(x1 - x0, y1 - y0) / 2000);
      grid = rasterize(surface, cell, 2);
      info = { range, interval, indexInterval: interval * indexEvery, cell };
      grids.set(key, { g: grid, z: fillNearest(grid), plane });
      const ll = (x: number, y: number) => plane!.toLonLat(x, y);
      const right = grid.x0 + grid.cols * cell;
      const bottom = grid.y0 - grid.rows * cell;
      corners = [ll(grid.x0, grid.y0), ll(right, grid.y0), ll(right, bottom), ll(grid.x0, bottom)];
      const label = (v: number) => `${Number(v.toFixed(2))}`;
      contourData = {
        type: 'FeatureCollection',
        features: contours(surface, interval, options.unit, indexEvery).map((c) => ({
          type: 'Feature',
          properties: { level: c.level, index: c.index, label: label(c.level) },
          geometry: { type: 'LineString', coordinates: c.coords.map(([x, y]) => ll(x, y)) },
        })),
      };
      crossingData = {
        type: 'FeatureCollection',
        features: surface.crossings.map((c, i) => ({
          type: 'Feature',
          properties: { i, a: c.a.code, b: c.b.code, dz: c.dz / options.unit },
          geometry: { type: 'Point', coordinates: ll(c.x, c.y) },
        })),
      };
      await makeShade();
    }
    refresh();
  }

  function remove() {
    if (three) map.setTerrain(null);
    for (const id of [...DTM_LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of ['dtm-color', 'dtm-shade', 'dtm-contours', 'dtm-crossings', 'dtm-dem']) if (map.getSource(id)) map.removeSource(id);
  }

  /** (Re)add the sources and layers: after a style change, or when the surface changes. */
  function refresh() {
    if (!map.isStyleLoaded() && !map.getStyle()) return;
    remove();
    if (!grid || !corners || !info) return;
    const before = options.before?.();
    const vis = (on: boolean) => ({ visibility: on ? 'visible' : 'none' }) as const;
    map.addSource('dtm-dem', { type: 'raster-dem', tiles: [`dtm://${key}/{z}/{x}/{y}?v=${version}`], tileSize: 256, encoding: 'terrarium', maxzoom: 18 });
    if (shadeUrl) {
      map.addSource('dtm-shade', { type: 'image', url: shadeUrl, coordinates: corners });
      map.addLayer({ id: 'dtm-shade', type: 'raster', source: 'dtm-shade', layout: vis(layers.hillshade), paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, before);
    }
    if (colorUrl) {
      map.addSource('dtm-color', { type: 'image', url: colorUrl, coordinates: corners });
      map.addLayer({ id: 'dtm-color', type: 'raster', source: 'dtm-color', layout: vis(layers.color), paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, before);
    }
    map.addSource('dtm-contours', { type: 'geojson', data: contourData, maxzoom: 24 });
    const contourColor = layers.color ? '#3d2b14' : '#7a5a2e';
    map.addLayer(
      {
        id: 'dtm-contour-minor',
        type: 'line',
        source: 'dtm-contours',
        filter: ['!', ['get', 'index']],
        layout: { ...vis(layers.contours), 'line-join': 'round' },
        paint: { 'line-color': contourColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 16, 0.4, 21, 1], 'line-opacity': 0.8 },
      },
      before,
    );
    map.addLayer(
      {
        id: 'dtm-contour-index',
        type: 'line',
        source: 'dtm-contours',
        filter: ['get', 'index'],
        layout: { ...vis(layers.contours), 'line-join': 'round' },
        paint: { 'line-color': contourColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 16, 1, 21, 2.2] },
      },
      before,
    );
    map.addLayer(
      {
        id: 'dtm-contour-label',
        type: 'symbol',
        source: 'dtm-contours',
        filter: ['get', 'index'],
        minzoom: 17,
        layout: {
          ...vis(layers.contours),
          'symbol-placement': 'line',
          'symbol-spacing': 220,
          'text-field': ['get', 'label'],
          'text-font': options.font,
          'text-size': 11,
          'text-max-angle': 30,
          'text-keep-upright': true,
        },
        paint: { 'text-color': contourColor, 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
      },
      before,
    );
    map.addSource('dtm-crossings', { type: 'geojson', data: crossingData });
    map.addLayer({
      id: 'dtm-crossings',
      type: 'circle',
      source: 'dtm-crossings',
      layout: vis(layers.contours || layers.color || layers.hillshade),
      paint: { 'circle-radius': 7, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#d6336c', 'circle-stroke-width': 3 },
    });
    if (three) map.setTerrain({ source: 'dtm-dem', exaggeration });
  }

  /** Which views of the surface show. */
  async function setLayers(next: DtmLayers) {
    const reshade = next.hillshade !== layers.hillshade && next.color;
    layers = { ...next };
    if (reshade) {
      await makeShade();
      refresh();
      return;
    }
    const show = (id: string, on: boolean) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    show('dtm-shade', layers.hillshade);
    show('dtm-color', layers.color);
    for (const id of ['dtm-contour-minor', 'dtm-contour-index', 'dtm-contour-label']) show(id, layers.contours);
    show('dtm-crossings', layers.contours || layers.color || layers.hillshade);
    const color = layers.color ? '#3d2b14' : '#7a5a2e';
    for (const id of ['dtm-contour-minor', 'dtm-contour-index']) if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', color);
    if (map.getLayer('dtm-contour-label')) map.setPaintProperty('dtm-contour-label', 'text-color', color);
  }

  /** Flat and straight down (nadir), or 3D terrain you can tilt and turn. */
  function set3d(on: boolean) {
    three = on;
    if (on) {
      map.setMaxPitch(85);
      map.dragRotate.enable();
      map.touchPitch.enable();
      map.touchZoomRotate.enableRotation();
      if (map.getSource('dtm-dem')) map.setTerrain({ source: 'dtm-dem', exaggeration });
      map.easeTo({ pitch: 60, duration: 800 });
    } else {
      map.setTerrain(null);
      map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    }
  }

  /** Heights times this in 3D and in the hillshade. */
  async function setExaggeration(x: number) {
    exaggeration = x;
    if (three && map.getSource('dtm-dem')) map.setTerrain({ source: 'dtm-dem', exaggeration });
    await makeShade();
    refresh();
  }

  return {
    set,
    refresh,
    setLayers,
    set3d,
    setExaggeration,
    info: () => info,
    is3d: () => three,
    exaggeration: () => exaggeration,
    hasSurface: () => !!grid,
    surface: () => surface,
  };
}

export type Dtm = ReturnType<typeof initDtm>;
