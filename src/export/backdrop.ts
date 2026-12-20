// Satellite imagery under a plan. The plan is drawn in the job's grid, turned
// and scaled to its sheet; the imagery comes as Web Mercator tiles. Over the
// ground one sheet covers the two differ by a shift, a turn and a scale, so
// that is worked out from the job's own points (where each is on the plan,
// and where the map has it) and the tiles are drawn through it into one
// picture the size of the plan's drawing area.

import { IMAGERY_TILES } from '../imagery';
import type { PdfImage } from './pdf';
import { similarity } from './plan';

export const BACKDROP_CREDIT = 'Imagery © Esri, Maxar, Earthstar Geographics';
const TILE = 256;

/** A place on the plan, in the plan's coordinates, with where the map has it. */
export interface Tie {
  x: number;
  y: number;
  lon: number;
  lat: number;
}

/** Web Mercator as fractions of the world: x east from the antimeridian, y south from the top. */
export function mercator(lon: number, lat: number): [number, number] {
  const r = Math.PI / 180;
  return [(lon + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * r) / 2)) / Math.PI) / 2];
}

/**
 * From the plan's coordinates to the world's, fitted to the points that are
 * on both. Undefined when fewer than two different places are: one point
 * says where the imagery goes but not which way up or how large.
 */
export function planToWorld(ties: Tie[]): ((x: number, y: number) => [number, number]) | undefined {
  // North is up on the plan and down in the tiles, so the fit is made to the world turned over.
  const fit = similarity(
    ties.map((t) => [t.x, t.y]),
    ties.map((t) => {
      const [u, v] = mercator(t.lon, t.lat);
      return [u, -v];
    }),
  );
  if (!fit) return undefined;
  return (x, y) => {
    const [u, v] = fit(x, y);
    return [u, -v];
  };
}

export interface BackdropLayout {
  /** The zoom level of the tiles. */
  zoom: number;
  /** The picture's size in pixels. */
  width: number;
  height: number;
  /** The block of tiles the picture is made from: its first column and row, and how many of each. */
  tiles: { x: number; y: number; cols: number; rows: number };
  /** Takes a pixel of that block to a pixel of the picture, as a canvas transform (a, b, c, d, e, f). */
  transform: [number, number, number, number, number, number];
  /** Pixels of imagery to one pixel of the picture: under a half, the imagery is being enlarged. */
  detail: number;
}

export interface BackdropOptions {
  /** The finest zoom to ask for. */
  maxZoom?: number;
  /** Dots to the inch of the picture on the sheet, where the imagery is that fine. */
  dpi?: number;
  /** The most pixels the picture may have. */
  maxPixels?: number;
  /** The most pixels the block of tiles may have: phones refuse a canvas much over 16 million. */
  maxBlock?: number;
  /** How far the imagery has been moved to line up with the survey, as fractions of the world. */
  shift?: [number, number];
}

type Area = { x: number; y: number; w: number; h: number };

/**
 * Lay out the picture for a plan's drawing area: how many pixels, which
 * tiles at which zoom, and how they sit in it.
 */
export function layoutBackdrop(
  area: Area,
  toPlan: (x: number, y: number) => [number, number],
  toWorld: (x: number, y: number) => [number, number],
  options: BackdropOptions = {},
): BackdropLayout {
  const { maxZoom = 19, dpi = 200, maxPixels = 8_000_000, maxBlock = 12_000_000, shift = [0, 0] } = options;
  // Where a corner of the drawing area is in the imagery, as fractions of the world.
  const at = (sx: number, sy: number): [number, number] => {
    const [u, v] = toWorld(...toPlan(sx, sy));
    return [u - shift[0], v - shift[1]];
  };
  // The picture's top left, top right and bottom left.
  const [o, right, down] = [at(area.x, area.y + area.h), at(area.x + area.w, area.y + area.h), at(area.x, area.y)];
  const across = Math.hypot(right[0] - o[0], right[1] - o[1]);

  let perMm = dpi / 25.4;
  if (area.w * area.h * perMm * perMm > maxPixels) perMm = Math.sqrt(maxPixels / (area.w * area.h));
  /** Pixels of imagery at a zoom to one pixel of the picture. */
  const detailAt = (z: number, k: number) => (across * TILE * 2 ** z) / (area.w * k);
  // Tiles about as fine as the picture: finer ones only cost downloads.
  let zoom = Math.max(0, Math.min(maxZoom, Math.ceil(Math.log2(0.75 / detailAt(0, perMm)))));

  const block = (z: number) => {
    const world = TILE * 2 ** z;
    const corners = [o, right, down, [right[0] + down[0] - o[0], right[1] + down[1] - o[1]]];
    const xs = corners.map((c) => c[0] * world);
    const ys = corners.map((c) => c[1] * world);
    const x = Math.floor(Math.min(...xs) / TILE);
    const y = Math.max(0, Math.floor(Math.min(...ys) / TILE));
    const cols = Math.floor(Math.max(...xs) / TILE) - x + 1;
    const rows = Math.min(2 ** z - 1, Math.floor(Math.max(...ys) / TILE)) - y + 1;
    return { x, y, cols, rows: Math.max(1, rows) };
  };
  let tiles = block(zoom);
  while (zoom > 0 && tiles.cols * tiles.rows * TILE * TILE > maxBlock) tiles = block(--zoom);

  // Where the imagery is coarser than the sheet, a larger picture would only be a larger file.
  const detail = detailAt(zoom, perMm);
  if (detail < 0.5) perMm *= detail / 0.5;
  const width = Math.max(1, Math.round(area.w * perMm));
  const height = Math.max(1, Math.round(area.h * perMm));

  // A pixel of the picture to a pixel of the world: p = o + m·(u, v). The block's pixels go the other way.
  const world = TILE * 2 ** zoom;
  const m = [((right[0] - o[0]) * world) / width, ((right[1] - o[1]) * world) / width, ((down[0] - o[0]) * world) / height, ((down[1] - o[1]) * world) / height];
  const det = m[0] * m[3] - m[2] * m[1];
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  const [dx, dy] = [tiles.x * TILE - o[0] * world, tiles.y * TILE - o[1] * world];
  return { zoom, width, height, tiles, transform: [a, b, c, d, a * dx + c * dy, b * dx + d * dy], detail: detailAt(zoom, width / area.w) };
}

/** Why there is no picture, worded to follow "The imagery is left out:". */
const NOT_ARRIVED = "it didn't arrive. Check the connection and save again to have it.";

/** A tile as it is to be drawn: all of one picture, or the part of a coarser one that covers it. */
interface Piece {
  bitmap: ImageBitmap;
  sx: number;
  sy: number;
  size: number;
}

/** How one tile came back: a picture, nothing there at that zoom, or no answer. */
type Fetched = ImageBitmap | 'none' | 'failed';

/** Fetches tiles, each once, and falls back to a coarser tile where there is none as fine. */
class Tiles {
  private got = new Map<string, Promise<Fetched>>();
  failed = 0;

  constructor(private load: (z: number, x: number, y: number) => Promise<Fetched>) {}

  get(z: number, x: number, y: number): Promise<Fetched> {
    const n = 2 ** z;
    const key = `${z}/${((x % n) + n) % n}/${y}`;
    let hit = this.got.get(key);
    if (!hit) {
      // One more try for a tile that didn't arrive: a controller's connection drops requests.
      hit = this.load(z, ((x % n) + n) % n, y).then((r) => (r === 'failed' ? this.load(z, ((x % n) + n) % n, y) : r));
      this.got.set(key, hit);
    }
    return hit;
  }

  /** The tile, or the piece of the nearest coarser tile there is, up to four levels up. */
  async piece(z: number, x: number, y: number): Promise<Piece | undefined> {
    for (let up = 0; up <= 4 && z - up >= 0; up++) {
      const got = await this.get(z - up, x >> up, y >> up);
      if (got === 'failed') {
        this.failed++;
        return undefined;
      }
      if (got === 'none') continue;
      const size = TILE / 2 ** up;
      return { bitmap: got, sx: (x - ((x >> up) << up)) * size, sy: (y - ((y >> up) << up)) * size, size };
    }
    return undefined;
  }

  close() {
    for (const p of this.got.values()) void p.then((b) => typeof b === 'object' && b.close());
  }
}

/** Asks the imagery server for a tile. It answers 404 where it has nothing that fine. */
async function loadTile(z: number, x: number, y: number): Promise<Fetched> {
  const url = `${IMAGERY_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))}?blankTile=false`;
  try {
    const res = await fetch(url);
    if (res.status === 404) return 'none';
    if (!res.ok) return 'failed';
    return await createImageBitmap(await res.blob());
  } catch {
    return 'failed';
  }
}

export interface Backdrop {
  image: PdfImage;
  credit: string;
  /** Tiles that didn't arrive: their part of the picture is blank. */
  missing: number;
  zoom: number;
}

/**
 * Make the picture: the imagery under a plan's drawing area, at `strength`
 * (0 to 1) against white paper. Throws when no imagery arrives at all, with
 * the reason worded to follow "The imagery is left out:".
 */
export async function renderBackdrop(
  area: Area,
  toPlan: (x: number, y: number) => [number, number],
  toWorld: (x: number, y: number) => [number, number],
  strength: number,
  options: BackdropOptions = {},
): Promise<Backdrop> {
  const tiles = new Tiles(loadTile);
  try {
    // The finest imagery there is at the middle of the sheet sets the zoom for all of it.
    let layout = layoutBackdrop(area, toPlan, toWorld, { maxZoom: 21, ...options });
    const middle = (l: BackdropLayout) => [l.zoom, l.tiles.x + Math.floor(l.tiles.cols / 2), l.tiles.y + Math.floor(l.tiles.rows / 2)] as const;
    for (let tries = 0; tries < 6 && layout.zoom > 0; tries++) {
      const got = await tiles.get(...middle(layout));
      if (got === 'failed') throw new Error(NOT_ARRIVED);
      if (got !== 'none') break;
      layout = layoutBackdrop(area, toPlan, toWorld, { ...options, maxZoom: layout.zoom - 1 });
    }

    const { x, y, cols, rows } = layout.tiles;
    const block = canvas(cols * TILE, rows * TILE);
    const into = block.getContext('2d')!;
    const wanted: [number, number][] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) wanted.push([i, j]);
    let drawn = 0;
    // A few at a time, as a browser would fetch them for a map.
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let next = wanted.pop(); next; next = wanted.pop()) {
          const [i, j] = next;
          const piece = await tiles.piece(layout.zoom, x + i, y + j);
          if (!piece) continue;
          into.drawImage(piece.bitmap, piece.sx, piece.sy, piece.size, piece.size, i * TILE, j * TILE, TILE, TILE);
          drawn++;
        }
      }),
    );
    if (!drawn) throw new Error(tiles.failed ? NOT_ARRIVED : 'there is none of this place.');

    const picture = canvas(layout.width, layout.height);
    const ctx = picture.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, layout.width, layout.height);
    ctx.globalAlpha = Math.min(1, Math.max(0, strength));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.setTransform(...layout.transform);
    ctx.drawImage(block, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => picture.toBlob(resolve, 'image/jpeg', 0.86));
    if (!blob) throw new Error("this browser couldn't make the picture of it.");
    return {
      image: { jpeg: new Uint8Array(await blob.arrayBuffer()), width: layout.width, height: layout.height },
      credit: BACKDROP_CREDIT,
      missing: tiles.failed,
      zoom: layout.zoom,
    };
  } finally {
    tiles.close();
  }
}

function canvas(width: number, height: number): HTMLCanvasElement {
  return Object.assign(document.createElement('canvas'), { width, height });
}
