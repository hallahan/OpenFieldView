// Saves an aerial photo of a place, to look a site over before building on it:
//   npx vite-node showcase/tools/look.ts -- <lat> <lon> <half-height m> [half-width m] [pixels wide] [naip]
// and turns places picked on that picture back into latitude and longitude:
//   npx vite-node showcase/tools/look.ts -- <lat> <lon> <half-height> <half-width> <pixels> at 512,300 640,410
// The picture goes to the work folder's look/ and is never part of a book.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WORK, cachedBytes } from '../lib/fetch.ts';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const atIndex = argv.indexOf('at');
const picks = atIndex >= 0 ? argv.slice(atIndex + 1) : [];
const nums = (atIndex >= 0 ? argv.slice(0, atIndex) : argv).filter((a) => a !== 'naip').map(Number);
const [lat, lon, halfN, halfE = halfN, width = 1400] = nums;
const naip = argv.includes('naip');

// Web Mercator, where the picture's pixels are square.
const R = 6378137;
const mx = (lo: number) => (R * lo * Math.PI) / 180;
const my = (la: number) => R * Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360));
const k = 1 / Math.cos((lat * Math.PI) / 180);
const [x0, x1] = [mx(lon) - halfE * k, mx(lon) + halfE * k];
const height = Math.round((width * halfN) / halfE);
const pixel = (x1 - x0) / width;
const [y1, y0] = [my(lat) + (height / 2) * pixel, my(lat) - (height / 2) * pixel];

if (picks.length) {
  for (const p of picks) {
    const [px, py] = p.split(',').map(Number);
    const [x, y] = [x0 + px * pixel, y1 - py * pixel];
    console.log(`${p} -> ${(((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180) / Math.PI).toFixed(7)}, ${((x / R) * 180 / Math.PI).toFixed(7)}`);
  }
} else {
  const service = naip ? 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage' : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export';
  const url = `${service}?bbox=${x0},${y0},${x1},${y1}&bboxSR=3857&imageSR=3857&size=${width},${height}&format=jpg&f=image`;
  const jpeg = await cachedBytes(url, 'jpg');
  const dir = resolve(WORK, 'look');
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${lat.toFixed(5)}_${lon.toFixed(5)}_${halfN}x${halfE}${naip ? '_naip' : ''}.jpg`);
  writeFileSync(file, jpeg);
  console.log(file, jpeg.length, `${width}x${height}`, `${((2 * halfE) / width).toFixed(3)} m/px on the ground`);
}
