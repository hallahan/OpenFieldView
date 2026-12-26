// Saves the aerial photo of a part of a site squared up to the job's grid,
// with a labeled grid of meters east and north of the site's origin, to pick
// the positions of curbs, walks, trees and poles from:
//   npx vite-node showcase/tools/grid.ts -- <zone> <lat> <lon> <east> <north> <wide> <high> [grid step] [pixels a meter] [overlay.json]
// <lat> <lon> is the origin, <east> <north> the lower left corner of the part
// in meters from it. An overlay file draws lines and points already picked,
// to check them: { lines: [{ pts: [[e, n], ...], color? }], points: [{ at: [e, n], label?, color? }] }.
// With SHOWCASE_TILES=<address of a tile cache MapServer> the picture comes from that cache instead: a county's own
// aerial photo, kept in the zone's state plane grid in US survey feet and often sharper. SHOWCASE_SHIFT=<east>,<north>
// moves it by that many meters, to lay it on the photo the site's map draws before picking from it.
// The picture goes to the work folder's look/ and is never part of a book.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { nad83ToWgs84, wgs84ToNad83 } from '../../src/datum';
import { WORK, boxAround, cachedBytes, cachedJson } from '../lib/fetch.ts';
import { ZONES, toGeo, toGrid } from '../lib/geo.ts';
import { fetchPicture } from '../lib/image.ts';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const zone = ZONES[argv[0] as keyof typeof ZONES];
const [lat, lon, east, north, wide, high] = argv.slice(1, 7).map(Number);
const step = Number(argv[7] ?? 5);
const scale = Number(argv[8] ?? 20);
const overlayFile = argv[9];
const EPOCH = 2026.5;
const o0 = wgs84ToNad83(lat, lon, 0, EPOCH);
const origin = toGrid(zone, o0.lat, o0.lon);
const toWgs = (e: number, n: number) => {
  const g = toGeo(zone, origin.n + n, origin.e + e);
  return nad83ToWgs84(g.lat, g.lon, 0, EPOCH);
};
const reach = Math.hypot(Math.max(Math.abs(east), Math.abs(east + wide)), Math.max(Math.abs(north), Math.abs(north + high))) + 20;
const tileCache = process.env.SHOWCASE_TILES;
const [shiftE, shiftN] = (process.env.SHOWCASE_SHIFT ?? '0,0').split(',').map(Number);
let sample: (e: number, n: number) => [number, number, number];
if (tileCache) {
  const FTUS = 1200 / 3937;
  const info = await cachedJson<{ tileInfo: { rows: number; origin: { x: number; y: number }; lods: { level: number; resolution: number }[] } }>(`${tileCache}?f=json`);
  const lod = info.tileInfo.lods.at(Number(process.env.SHOWCASE_LOD ?? -1))!;
  const size = info.tileInfo.rows;
  const span = size * lod.resolution;
  const { x: ox, y: oy } = info.tileInfo.origin;
  const place = (e: number, n: number) => {
    const [x, y] = [(origin.e + e - shiftE) / FTUS, (origin.n + n - shiftN) / FTUS];
    const [col, row] = [Math.floor((x - ox) / span), Math.floor((oy - y) / span)];
    return { col, row, px: Math.min(size - 1, Math.floor((x - ox - col * span) / lod.resolution)), py: Math.min(size - 1, Math.floor((oy - y - row * span) / lod.resolution)) };
  };
  const [a, b] = [place(east, north), place(east + wide, north + high)];
  const tiles = new Map<string, Buffer>();
  for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++)
    for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col++) {
      const png = await cachedBytes(`${tileCache}/tile/${lod.level}/${row}/${col}`, 'png');
      tiles.set(`${row},${col}`, await sharp(png).removeAlpha().raw().toBuffer());
    }
  console.log(`${tiles.size} tiles at level ${lod.level}, ${(lod.resolution * FTUS).toFixed(3)} m a pixel`);
  sample = (e, n) => {
    const t = place(e, n);
    const tile = tiles.get(`${t.row},${t.col}`);
    const o = (t.py * size + t.px) * 3;
    return tile ? [tile[o], tile[o + 1], tile[o + 2]] : [0, 0, 0];
  };
} else {
  // SHOWCASE_GROUND=<meters a pixel> asks for a coarser picture where the service has nothing finer and fails.
  const pic = await fetchPicture(boxAround(lat, lon, reach, reach), Number(process.env.SHOWCASE_GROUND ?? 0.12));
  sample = (e, n) => {
    const g = toWgs(e, n);
    return pic.rgb(g.lat, g.lon) ?? [0, 0, 0];
  };
}
const [w, h] = [Math.round(wide * scale), Math.round(high * scale)];
const rgb = new Uint8Array(w * h * 3);
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    rgb.set(sample(east + (x + 0.5) / scale, north + high - (y + 0.5) / scale), (y * w + x) * 3);
  }
const X = (e: number) => ((e - east) * scale).toFixed(1);
const Y = (n: number) => ((north + high - n) * scale).toFixed(1);
const svg: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Arial" font-size="13">`];
const halo = (x: string | number, y: string | number, t: string, anchor = 'start', fill = '#ffef5e') => `<text x="${x}" y="${y}" text-anchor="${anchor}" stroke="#000" stroke-width="3" paint-order="stroke" fill="${fill}">${t}</text>`;
for (let e = Math.ceil(east / step) * step; e <= east + wide; e += step) {
  svg.push(`<line x1="${X(e)}" y1="0" x2="${X(e)}" y2="${h}" stroke="#ffef5e" stroke-width="1" opacity="0.55"/>`);
  svg.push(halo(Number(X(e)) + 3, 14, String(e)), halo(Number(X(e)) + 3, h - 5, String(e)));
}
for (let n = Math.ceil(north / step) * step; n <= north + high; n += step) {
  svg.push(`<line x1="0" y1="${Y(n)}" x2="${w}" y2="${Y(n)}" stroke="#ffef5e" stroke-width="1" opacity="0.55"/>`);
  svg.push(halo(3, Number(Y(n)) - 3, String(n)), halo(w - 3, Number(Y(n)) - 3, String(n), 'end'));
}
// A tick every meter along each grid line.
for (let e = Math.ceil(east / step) * step; e <= east + wide; e += step) for (let n = Math.ceil(north); n <= north + high; n++) if (n % step) svg.push(`<line x1="${Number(X(e)) - 3}" y1="${Y(n)}" x2="${Number(X(e)) + 3}" y2="${Y(n)}" stroke="#ffef5e" stroke-width="1" opacity="0.8"/>`);
for (let n = Math.ceil(north / step) * step; n <= north + high; n += step) for (let e = Math.ceil(east); e <= east + wide; e++) if (e % step) svg.push(`<line x1="${X(e)}" y1="${Number(Y(n)) - 3}" x2="${X(e)}" y2="${Number(Y(n)) + 3}" stroke="#ffef5e" stroke-width="1" opacity="0.8"/>`);
if (overlayFile && existsSync(overlayFile)) {
  const overlay = JSON.parse(readFileSync(overlayFile, 'utf8')) as { lines?: { pts: [number, number][]; color?: string }[]; points?: { at: [number, number]; label?: string; color?: string }[] };
  for (const l of overlay.lines ?? []) svg.push(`<polyline fill="none" stroke="${l.color ?? '#00e5ff'}" stroke-width="1.5" points="${l.pts.map(([e, n]) => `${X(e)},${Y(n)}`).join(' ')}"/>`);
  for (const p of overlay.points ?? []) {
    svg.push(`<circle cx="${X(p.at[0])}" cy="${Y(p.at[1])}" r="4" fill="none" stroke="${p.color ?? '#ff3df2'}" stroke-width="1.5"/>`);
    if (p.label) svg.push(halo(Number(X(p.at[0])) + 6, Number(Y(p.at[1])) - 5, p.label, 'start', p.color ?? '#ff9ff8'));
  }
}
svg.push('</svg>');
const dir = resolve(WORK, 'look');
mkdirSync(dir, { recursive: true });
const out = resolve(dir, `${tileCache ? 'tiles' : 'grid'}_${lat.toFixed(4)}_${lon.toFixed(4)}_${east}_${north}_${wide}x${high}.jpg`);
await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
  .composite([{ input: Buffer.from(svg.join('')), top: 0, left: 0 }])
  .jpeg({ quality: 88 })
  .toFile(out);
console.log(out, `${w}x${h}`, `origin N ${origin.n.toFixed(3)} E ${origin.e.toFixed(3)} m`);
