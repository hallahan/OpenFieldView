// Heights of the ground anywhere on the earth, from the open terrain tiles
// the topo basemap already uses (Terrarium PNGs on AWS). The 3D view raises
// the land around a job's surface with them, so the hills don't go flat
// where the survey stops.

import { canDecodePng, decodePng } from './png';
import { TERRAIN_MAXZOOM, TERRAIN_TILES } from './topo';

/** Pixels on a side of a terrain tile. */
export const TILE = 256;

/** Heights in meters from a Terrarium tile's RGBA pixels: red × 256 + green + blue / 256 − 32768. */
export function terrariumHeights(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
  return out;
}

/** Write a height in meters into RGBA pixel `i` the Terrarium way. */
export function putTerrarium(px: Uint8ClampedArray, i: number, meters: number) {
  const h = meters + 32768;
  px[i * 4] = Math.floor(h / 256);
  px[i * 4 + 1] = Math.floor(h % 256);
  px[i * 4 + 2] = Math.floor((h - Math.floor(h)) * 256);
  px[i * 4 + 3] = 255;
}

/** Bilinear height at fractional pixel (x, y) of a tile, clamped to its edge. */
export function sampleTile(heights: Float32Array, x: number, y: number): number {
  const cx = Math.min(TILE - 1, Math.max(0, x));
  const cy = Math.min(TILE - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(TILE - 1, x0 + 1);
  const y1 = Math.min(TILE - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const h = (yy: number, xx: number) => heights[yy * TILE + xx];
  return (h(y0, x0) * (1 - fx) + h(y0, x1) * fx) * (1 - fy) + (h(y1, x0) * (1 - fx) + h(y1, x1) * fx) * fy;
}

/** The tile at `zoom` holding a longitude and latitude, and the place within it in pixels. */
export function tileAt(lon: number, lat: number, zoom: number): { x: number; y: number; px: number; py: number } {
  const n = 2 ** zoom;
  const fx = ((lon + 180) / 360) * n;
  const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(fx)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(fy)));
  return { x, y, px: (fx - x) * TILE - 0.5, py: (fy - y) * TILE - 0.5 };
}

/** The median of some numbers, or undefined for none. */
export function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Decoded tiles, newest last. A tile is 256 KB of heights; a 3D view of a
// site and the hills around it uses a few dozen.
const cache = new Map<string, Promise<Float32Array | undefined>>();
const MOST_KEPT = 96;

/** The heights of one terrain tile, or undefined when it can't be had (offline, say). Zoom is capped at the finest there is. */
export function worldTile(z: number, x: number, y: number): Promise<Float32Array | undefined> {
  if (z > TERRAIN_MAXZOOM) {
    const up = z - TERRAIN_MAXZOOM;
    return worldTile(TERRAIN_MAXZOOM, x >> up, y >> up);
  }
  const key = `${z}/${x}/${y}`;
  const kept = cache.get(key);
  if (kept) {
    cache.delete(key);
    cache.set(key, kept);
    return kept;
  }
  const loading = load(TERRAIN_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))).catch(() => {
    // Try again next time rather than keep the failure.
    cache.delete(key);
    return undefined;
  });
  cache.set(key, loading);
  while (cache.size > MOST_KEPT) cache.delete(cache.keys().next().value!);
  return loading;
}

// The PNG is read byte for byte, never through a canvas: Brave puts noise in
// what a canvas gives back, and one step of red is 256 m, so the land around
// a site came up in spikes (Nick, 2026-12-20). A browser too old to read it
// so gets no land around the survey, as before 3D raised it.
async function load(url: string): Promise<Float32Array> {
  if (!canDecodePng()) throw new Error('This browser cannot read terrain tiles safely');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const png = await decodePng(new Uint8Array(await res.arrayBuffer()));
  if (png.width !== TILE || png.height !== TILE) throw new Error(`A terrain tile ${png.width} by ${png.height} pixels`);
  return terrariumHeights(png.data);
}

/** The ground's height at some places, at the finest zoom there is; NaN where a tile couldn't be had. */
export async function worldHeights(places: [number, number][]): Promise<number[]> {
  const at = places.map(([lon, lat]) => ({ ...tileAt(lon, lat, TERRAIN_MAXZOOM) }));
  const tiles = new Map<string, Promise<Float32Array | undefined>>();
  for (const t of at) {
    const key = `${t.x}/${t.y}`;
    if (!tiles.has(key)) tiles.set(key, worldTile(TERRAIN_MAXZOOM, t.x, t.y));
  }
  const loaded = new Map<string, Float32Array | undefined>();
  await Promise.all([...tiles].map(async ([key, p]) => loaded.set(key, await p)));
  return at.map((t) => {
    const heights = loaded.get(`${t.x}/${t.y}`);
    return heights ? sampleTile(heights, t.px, t.py) : NaN;
  });
}
