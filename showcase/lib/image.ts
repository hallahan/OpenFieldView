// The aerial photo the site draws under a survey, as pixels to measure on:
// where the stripes and the edges of things are, so that what a simulated
// crew measures falls where it shows on the map.

import { cachedBytes, type Bbox } from './fetch.ts';

const R = 6378137;
const mx = (lon: number) => (R * lon * Math.PI) / 180;
const my = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

export interface Picture {
  cols: number;
  rows: number;
  /** Red, green and blue at a latitude and longitude as web maps have them, 0 to 255, or undefined outside. */
  rgb(lat: number, lon: number): [number, number, number] | undefined;
}

/** A 32 or 24 bit BMP as the ArcGIS services write it. */
function readBmp(b: Uint8Array): { cols: number; rows: number; at(r: number, c: number): [number, number, number] } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const start = v.getUint32(10, true);
  const cols = v.getInt32(18, true);
  const h = v.getInt32(22, true);
  const bits = v.getUint16(28, true);
  if (bits !== 24 && bits !== 32) throw new Error(`A ${bits}-bit picture: expected 24 or 32`);
  const rows = Math.abs(h);
  const stride = Math.ceil((cols * bits) / 32) * 4;
  const bytes = bits / 8;
  return {
    cols,
    rows,
    at(r, c) {
      const o = start + (h < 0 ? r : rows - 1 - r) * stride + c * bytes;
      return [b[o + 2], b[o + 1], b[o]];
    },
  };
}

/**
 * Esri World Imagery over a box, at about `ground` meters a pixel: the same
 * picture the site's map draws. It is fetched in pieces and kept in the cache.
 */
export async function fetchPicture(bbox: Bbox, ground = 0.12): Promise<Picture> {
  const lat = (bbox.south + bbox.north) / 2;
  const res = ground / Math.cos((lat * Math.PI) / 180);
  const [x0, y1] = [Math.floor(mx(bbox.west) / res) * res, Math.ceil(my(bbox.north) / res) * res];
  const cols = Math.ceil((mx(bbox.east) - x0) / res);
  const rows = Math.ceil((y1 - my(bbox.south)) / res);
  const TILE = 1024;
  const tiles = new Map<string, ReturnType<typeof readBmp>>();
  for (let tr = 0; tr * TILE < rows; tr++) {
    for (let tc = 0; tc * TILE < cols; tc++) {
      const [w, h] = [Math.min(TILE, cols - tc * TILE), Math.min(TILE, rows - tr * TILE)];
      const [bx0, by1] = [x0 + tc * TILE * res, y1 - tr * TILE * res];
      const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${bx0},${by1 - h * res},${bx0 + w * res},${by1}&bboxSR=3857&imageSR=3857&size=${w},${h}&format=bmp&f=image`;
      const bmp = readBmp(await cachedBytes(url, 'bmp'));
      if (bmp.cols !== w || bmp.rows !== h) throw new Error(`The imagery service sent ${bmp.cols} x ${bmp.rows}, not ${w} x ${h}`);
      tiles.set(`${tr},${tc}`, bmp);
    }
  }
  const pixel = (r: number, c: number): [number, number, number] | undefined => {
    if (r < 0 || c < 0 || r >= rows || c >= cols) return undefined;
    return tiles.get(`${Math.floor(r / TILE)},${Math.floor(c / TILE)}`)!.at(r % TILE, c % TILE);
  };
  return {
    cols,
    rows,
    rgb(la, lo) {
      const x = (mx(lo) - x0) / res - 0.5;
      const y = (y1 - my(la)) / res - 0.5;
      const [c, r] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - c, y - r];
      const [a, b, d, e] = [pixel(r, c), pixel(r, c + 1), pixel(r + 1, c), pixel(r + 1, c + 1)];
      if (!a || !b || !d || !e) return undefined;
      return [0, 1, 2].map((i) => a[i] * (1 - fx) * (1 - fy) + b[i] * fx * (1 - fy) + d[i] * (1 - fx) * fy + e[i] * fx * fy) as [number, number, number];
    },
  };
}

/**
 * Places read off a picture that tools/look.ts saved, by pixel: the
 * picture's center, its half height and half width in meters and its width
 * in pixels say where each pixel is.
 */
export function lookFrame(lat: number, lon: number, halfN: number, halfE: number, width: number): (x: number, y: number) => { lat: number; lon: number } {
  const k = 1 / Math.cos((lat * Math.PI) / 180);
  const height = Math.round((width * halfN) / halfE);
  const pixel = (2 * halfE * k) / width;
  const x0 = mx(lon) - halfE * k;
  const y1 = my(lat) + (height / 2) * pixel;
  return (x, y) => {
    const [mxAt, myAt] = [x0 + x * pixel, y1 - y * pixel];
    return { lat: (2 * Math.atan(Math.exp(myAt / R)) - Math.PI / 2) * (180 / Math.PI), lon: (mxAt / R) * (180 / Math.PI) };
  };
}
