// Public reference data for building a site: elevation, OpenStreetMap and
// layers of public ArcGIS services. Each answer is kept in a cache folder
// outside the repo, so a book builds the same way again without the network.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const WORK = process.env.SHOWCASE_DIR ?? 'C:/code/OpenFieldView-showcase';
export const CACHE = resolve(WORK, 'cache');
export const OUT = resolve(WORK, 'out');
const AGENT = 'field-book-scout/1.0';

mkdirSync(CACHE, { recursive: true });

function cachePath(key: string, ext: string): string {
  return resolve(CACHE, `${createHash('sha1').update(key).digest('hex').slice(0, 20)}.${ext}`);
}

async function get(url: string, init?: RequestInit, tries = 4): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'user-agent': AGENT, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(180_000) });
      if (res.ok) return res;
      last = new Error(`${res.status} ${res.statusText} for ${url.slice(0, 160)}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
  }
  throw last;
}

/** Bytes of a URL, from the cache when it has them. `check` throws on an answer that is no good, which is then not kept. */
export async function cachedBytes(url: string, ext = 'bin', init?: RequestInit, check?: (bytes: Uint8Array) => void): Promise<Uint8Array> {
  const path = cachePath(url + (init?.body ?? ''), ext);
  if (existsSync(path)) return new Uint8Array(readFileSync(path));
  const bytes = new Uint8Array(await (await get(url, init)).arrayBuffer());
  check?.(bytes);
  writeFileSync(path, bytes);
  return bytes;
}

export async function cachedJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await cachedBytes(url, 'json', init))) as T;
}

// ---------------------------------------------------------------- elevation

export interface Bbox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Dem {
  bbox: Bbox;
  cols: number;
  rows: number;
  /** Elevations in meters (NAVD88), row by row from the north-west. */
  z: Float32Array;
  /** Elevation at a latitude and longitude, bilinear; NaN outside or where there is none. */
  at(lat: number, lon: number): number;
}

/** A float32 TIFF without compression, in strips or tiles, as ArcGIS image services write it. */
function readTiff(b: Uint8Array): { cols: number; rows: number; z: Float32Array } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = b[0] === 0x49;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  let ifd = u32(4);
  const tags = new Map<number, { type: number; count: number; at: number }>();
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const o = ifd + 2 + i * 12;
    tags.set(u16(o), { type: u16(o + 2), count: u32(o + 4), at: o + 8 });
  }
  const size = (type: number) => (type === 3 ? 2 : type === 4 ? 4 : type === 16 ? 8 : 1);
  const values = (tag: number): number[] => {
    const t = tags.get(tag);
    if (!t) return [];
    const s = size(t.type);
    const at = t.count * s > 4 ? u32(t.at) : t.at;
    return Array.from({ length: t.count }, (_, i) => (s === 2 ? u16(at + i * 2) : s === 4 ? u32(at + i * 4) : b[at + i]));
  };
  const cols = values(256)[0];
  const rows = values(257)[0];
  if ((values(259)[0] ?? 1) !== 1) throw new Error('Compressed TIFF: ask the service for compression=None');
  if (values(258)[0] !== 32) throw new Error('Expected 32-bit float elevations');
  const z = new Float32Array(cols * rows);
  const f32 = (o: number) => v.getFloat32(o, le);
  if (tags.has(322)) {
    const [tw, th] = [values(322)[0], values(323)[0]];
    const offsets = values(324);
    const across = Math.ceil(cols / tw);
    offsets.forEach((off, t) => {
      const [tx, ty] = [(t % across) * tw, Math.floor(t / across) * th];
      for (let r = 0; r < th && ty + r < rows; r++) for (let c = 0; c < tw && tx + c < cols; c++) z[(ty + r) * cols + tx + c] = f32(off + (r * tw + c) * 4);
    });
  } else {
    const per = values(278)[0] ?? rows;
    values(273).forEach((off, s) => {
      for (let r = 0; r < per && s * per + r < rows; r++) for (let c = 0; c < cols; c++) z[(s * per + r) * cols + c] = f32(off + (r * cols + c) * 4);
    });
  }
  return { cols, rows, z };
}

const NODATA = -9999;
const USGS_ELEVATION = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
/** NOAA's elevation models of the coast, land and sea bottom together. NAVD88 on the coast of the lower 48. */
export const NOAA_COAST = 'https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer';

/**
 * USGS 3DEP elevations over a box, at about `pixel` meters. The service
 * gives the best there is: 1 m lidar where it has been flown, else 1/3
 * arc-second, or 5 m radar in Alaska. Positions are NAD83, elevations NAVD88.
 * NOAA_COAST as the service gives the sea bottom as well.
 */
export async function fetchDem(want: Bbox, pixel = 1, service = USGS_ELEVATION): Promise<Dem> {
  // Square pixels in degrees, and a box that is a whole number of them: the
  // service stretches a box whose shape does not match the picture asked for.
  const step = pixel / 110950;
  const scale = Math.max(1, ((want.north - want.south) / step) / 2600, ((want.east - want.west) / step) / 2600);
  const d = step * scale;
  const cols = Math.max(8, Math.ceil((want.east - want.west) / d));
  const rows = Math.max(8, Math.ceil((want.north - want.south) / d));
  const bbox: Bbox = { south: want.south, west: want.west, north: want.south + rows * d, east: want.west + cols * d };
  const url =
    `${service}/exportImage` +
    `?bbox=${bbox.west},${bbox.south},${bbox.east},${bbox.north}&bboxSR=4326&imageSR=4326&size=${cols},${rows}` +
    `&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&noData=${NODATA}&compression=None&f=image`;
  const tiff = readTiff(await cachedBytes(url, 'tif'));
  if (tiff.cols !== cols || tiff.rows !== rows) throw new Error(`The elevation service sent ${tiff.cols} x ${tiff.rows}, not the ${cols} x ${rows} asked for`);
  const { z } = tiff;
  const dLon = (bbox.east - bbox.west) / tiff.cols;
  const dLat = (bbox.north - bbox.south) / tiff.rows;
  const cell = (r: number, c: number) => {
    const val = z[Math.min(tiff.rows - 1, Math.max(0, r)) * tiff.cols + Math.min(tiff.cols - 1, Math.max(0, c))];
    return val <= NODATA + 1 || val < -1000 ? NaN : val;
  };
  return {
    bbox,
    cols: tiff.cols,
    rows: tiff.rows,
    z,
    at(lat, lon) {
      // Pixel centers: the first is half a pixel in from the north-west corner.
      const x = (lon - bbox.west) / dLon - 0.5;
      const y = (bbox.north - lat) / dLat - 0.5;
      if (x < -0.5 || y < -0.5 || x > tiff.cols - 0.5 || y > tiff.rows - 0.5) return NaN;
      const [c, r] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - c, y - r];
      return cell(r, c) * (1 - fx) * (1 - fy) + cell(r, c + 1) * fx * (1 - fy) + cell(r + 1, c) * (1 - fx) * fy + cell(r + 1, c + 1) * fx * fy;
    },
  };
}

// ---------------------------------------------------------------- imagery, to look at a site

/** A NAIP aerial photo of a box as a JPEG, for checking a site by eye. Not kept in any book. */
export async function fetchNaip(bbox: Bbox, widthPx = 1200): Promise<{ jpeg: Uint8Array; width: number; height: number }> {
  const midLat = (bbox.south + bbox.north) / 2;
  const aspect = ((bbox.north - bbox.south) * 110950) / ((bbox.east - bbox.west) * 111320 * Math.cos((midLat * Math.PI) / 180));
  const height = Math.round(widthPx * aspect);
  const url =
    'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage' +
    `?bbox=${bbox.west},${bbox.south},${bbox.east},${bbox.north}&bboxSR=4326&imageSR=4326&size=${widthPx},${height}&format=jpg&f=image`;
  return { jpeg: await cachedBytes(url, 'jpg'), width: widthPx, height };
}

// ---------------------------------------------------------------- OpenStreetMap

export interface OsmNode {
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}
export interface OsmWay {
  id: number;
  nodes: OsmNode[];
  tags: Record<string, string>;
  closed: boolean;
}
export interface Osm {
  nodes: OsmNode[];
  ways: OsmWay[];
}

/** Everything OpenStreetMap has in a box. © OpenStreetMap contributors, ODbL. */
export async function fetchOsm(bbox: Bbox): Promise<Osm> {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const query = `[out:json][timeout:120];(way(${box});node(${box});relation(${box}););out body;>;out skel qt;`;
  type El = { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string> };
  const body = `data=${encodeURIComponent(query)}`;
  const json = await cachedJson<{ elements: El[] }>('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  const nodes = new Map<number, OsmNode>();
  for (const e of json.elements) {
    if (e.type !== 'node' || e.lat === undefined || e.lon === undefined) continue;
    const known = nodes.get(e.id);
    nodes.set(e.id, { id: e.id, lat: e.lat, lon: e.lon, tags: e.tags ?? known?.tags });
  }
  const ways: OsmWay[] = [];
  const seen = new Set<number>();
  for (const e of json.elements) {
    if (e.type !== 'way' || !e.nodes || seen.has(e.id)) continue;
    seen.add(e.id);
    const ns = e.nodes.map((id) => nodes.get(id)).filter((n): n is OsmNode => !!n);
    if (ns.length < 2) continue;
    ways.push({ id: e.id, nodes: ns, tags: e.tags ?? {}, closed: e.nodes.length > 2 && e.nodes[0] === e.nodes[e.nodes.length - 1] });
  }
  return { nodes: [...nodes.values()].filter((n) => n.tags), ways };
}

// ---------------------------------------------------------------- ArcGIS services

export interface ArcFeature {
  attributes: Record<string, string | number | null>;
  /** Rings or paths of [lon, lat], or one point. */
  rings?: number[][][];
  paths?: number[][][];
  point?: [number, number];
}

/** Features of a public ArcGIS layer inside a box, in NAD83 latitude and longitude. */
export async function fetchArcgis(layerUrl: string, bbox: Bbox, where = '1=1', outFields = '*'): Promise<ArcFeature[]> {
  const out: ArcFeature[] = [];
  for (let offset = 0; ; ) {
    const url =
      `${layerUrl}/query?where=${encodeURIComponent(where)}&geometry=${bbox.west},${bbox.south},${bbox.east},${bbox.north}` +
      `&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=${encodeURIComponent(outFields)}` +
      `&returnGeometry=true&outSR=4326&f=json&resultOffset=${offset}&resultRecordCount=1000`;
    type G = { rings?: number[][][]; paths?: number[][][]; x?: number; y?: number };
    const json = await cachedJson<{ features?: { attributes: ArcFeature['attributes']; geometry?: G }[]; exceededTransferLimit?: boolean; error?: { message: string } }>(url);
    if (json.error) throw new Error(`${layerUrl}: ${json.error.message}`);
    const features = json.features ?? [];
    for (const f of features) {
      const g = f.geometry;
      out.push({ attributes: f.attributes, rings: g?.rings, paths: g?.paths, point: g?.x !== undefined && g?.y !== undefined ? [g.x, g.y] : undefined });
    }
    if (!json.exceededTransferLimit || !features.length) break;
    offset += features.length;
  }
  return out;
}

/** A box of a given half-size in meters around a point. */
export function boxAround(lat: number, lon: number, halfNorth: number, halfEast = halfNorth): Bbox {
  const dLat = halfNorth / 110950;
  const dLon = halfEast / (111320 * Math.cos((lat * Math.PI) / 180));
  return { south: lat - dLat, north: lat + dLat, west: lon - dLon, east: lon + dLon };
}

// ---------------------------------------------------------------- NGS datasheets

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

/**
 * The National Geodetic Survey's datasheets for some marks, as one text file
 * the way its retrieval page gives them. They are works of the United States
 * government and in the public domain. `retrieved` (2026-10-05) is the day the
 * file says it was retrieved: the day the simulated crew got ready.
 */
export async function fetchDatasheets(pids: string[], retrieved: string): Promise<string> {
  const down = (bytes: Uint8Array) => {
    if (/unable to connect/i.test(new TextDecoder().decode(bytes))) throw new Error('NGS cannot reach its database just now: try again later');
  };
  const sheets: string[] = [];
  for (const pid of pids) {
    const html = new TextDecoder().decode(await cachedBytes(`https://www.ngs.noaa.gov/cgi-bin/ds_mark.prl?PidBox=${pid}`, 'html', undefined, down));
    const text = html
      .replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&nbsp;/g, ' ')
      .replace(/\r/g, '');
    const lines = text.split('\n').filter((l) => l.startsWith(` ${pid}`));
    if (lines.length < 10) throw new Error(`NGS has no datasheet for ${pid}`);
    sheets.push(lines.map((l) => l.trimEnd()).join('\n'));
  }
  const [y, m, d] = retrieved.split('-').map(Number);
  const head = [`1        National Geodetic Survey,   Retrieval Date = ${MONTHS[m - 1]} ${String(d).padStart(2, ' ')}, ${y}`];
  return `${head.join('\n')}\n${sheets.join('\n')}\n*** retrieval complete.\n`;
}
