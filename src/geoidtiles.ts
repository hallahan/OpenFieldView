// The geoid models the site serves, so a Trimble Access job (.job) gets its
// elevations without anyone finding the controller's .ggf file.
//
// public/geoid/ holds NOAA's GEOID18 and GEOID12B and Natural Resources
// Canada's CGG2013a and HTv2.0, cut into tiles of 120 by 120 grid cells by
// scripts/geoids.mjs (which documents the tile format). models.json lists the
// models. A job is read once to see which tiles its points fall in, those
// tiles are fetched (a few kilobytes each), and the job is read again with
// them: see `withTiles`.
//
// Heights come back within 0.05 mm of NOAA's grids and as NRCan publishes
// theirs (whole millimeters), interpolated the way Trimble Access does it
// (src/geoid.ts).

import { covers, interpolate, type Geoid, type GridShape } from './geoid';

export interface ServedModel extends GridShape {
  /** NOAA's or NRCan's own name for the grid: g2018u0. Also its folder under /geoid/. */
  id: string;
  /** The model a job names, whatever the region: GEOID18. */
  family: string;
  /** What Trimble Access calls it: "GEOID18 (Conus)". */
  name: string;
  /** Meters per step of the stored heights. */
  step: number;
  /** Grid cells along each side of a tile. */
  tile: number;
  /** Tile rows from the south, one character per tile from the west: 1 where there is one. Left out when every tile is there. */
  tiles?: string[];
  /** Where the grid came from, and the SHA-256 of that file. */
  source: string;
  sha256: string;
  agency: string;
  license: string;
}

/** Fetches a file under /geoid/ (models.json, g2018u0/12-30.bin); undefined if it isn't there. */
export type GeoidFetch = (path: string) => Promise<Uint8Array | undefined>;

export const fetchFromSite: GeoidFetch = async (path) => {
  const res = await fetch(`/geoid/${path}`);
  return res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
};

/**
 * Which of the served models a job's geoid stands for, from its file name
 * ("g18us", "g12bak") or model name ("GEOID18 (Conus)"); undefined for any
 * other. The region (lower 48, Alaska, Puerto Rico...) is chosen by where the
 * points are, so it doesn't matter how a name spells it. HTv2.0 is made for
 * a given NAD83(CSRS) epoch; without one in the name, 2010 is taken.
 */
export function geoidFamily(name: string): string | undefined {
  const s = name.toLowerCase();
  if (/cgg\s*2013/.test(s)) return 'CGG2013a';
  if (/(^|[^a-z])htv?\s*2/.test(s)) return s.includes('1997') ? 'HTv2.0 (1997)' : s.includes('2002') ? 'HTv2.0 (2002)' : 'HTv2.0 (2010)';
  if (/(^|[^a-z0-9])g(eoid)?\s*(20)?12b/.test(s)) return 'GEOID12B';
  if (/(^|[^a-z0-9])g(eoid)?\s*(20)?18/.test(s)) return 'GEOID18';
  return undefined;
}

export interface GeoidTile {
  rows: number;
  cols: number;
  /** Heights in meters, row by row from the south-west; NaN where the model has none. */
  heights: Float64Array;
}

const MAGIC = 'OFVG';

/** Read a tile file: gzip (unless whoever served it has unzipped it already), then the layout in scripts/geoids.mjs. */
export async function decodeTile(bytes: Uint8Array): Promise<GeoidTile> {
  const b = bytes[0] === 0x1f && bytes[1] === 0x8b ? await gunzip(bytes) : bytes;
  if (b.length < 20 || new TextDecoder().decode(b.subarray(0, 4)) !== MAGIC || b[4] !== 1) throw new Error('Not a geoid tile.');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const rows = v.getUint16(6, true);
  const cols = v.getUint16(8, true);
  const step = v.getFloat64(12, true);
  const n = rows * cols;
  let o = 20;
  let mask: Uint8Array | undefined;
  if (b[5] & 1) {
    mask = b.subarray(o, o + Math.ceil(n / 8));
    o += mask.length;
  }
  const q = new Float64Array(n);
  const heights = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let z = 0;
    let mul = 1;
    for (;;) {
      if (o >= b.length) throw new Error('This geoid tile is cut short.');
      const byte = b[o++];
      z += (byte & 0x7f) * mul;
      if (byte < 0x80) break;
      mul *= 0x80;
    }
    const r = Math.floor(k / cols);
    const c = k - r * cols;
    const predicted = r > 0 && c > 0 ? q[k - 1] + q[k - cols] - q[k - cols - 1] : c > 0 ? q[k - 1] : r > 0 ? q[k - cols] : 0;
    q[k] = predicted + (z % 2 ? -(z + 1) / 2 : z / 2);
    heights[k] = mask && !(mask[k >> 3] & (1 << (k & 7))) ? NaN : q[k] * step;
  }
  return { rows, cols, heights };
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const listed = new Map<GeoidFetch, Promise<ServedModel[]>>();

/** The models in models.json, fetched once; none if it can't be. */
export function servedModels(get: GeoidFetch = fetchFromSite): Promise<ServedModel[]> {
  let p = listed.get(get);
  if (!p) {
    p = get('models.json')
      .then((b) => (b ? ((JSON.parse(new TextDecoder().decode(b)) as { models?: ServedModel[] }).models ?? []) : []))
      .catch(() => []);
    // A failure isn't kept, so the next job tries again.
    p.then((m) => m.length || listed.delete(get));
    listed.set(get, p);
  }
  return p;
}

/** Tiles fetched so far, by path, for the next job to use; the oldest are dropped past this many (each is about 120 KB). */
const KEEP = 48;
const tiles = new Map<string, GeoidTile>();

/** The served model a job's geoid name stands for, or undefined if the site has none by that name. */
export async function servedGeoid(name: string, get: GeoidFetch = fetchFromSite): Promise<ServedGeoid | undefined> {
  const family = geoidFamily(name);
  const models = family ? (await servedModels(get)).filter((m) => m.family === family) : [];
  return models.length ? new ServedGeoid(family!, models, get) : undefined;
}

/**
 * One of the served models (every region of it). A height asked of a tile
 * that isn't here yet is undefined, and the tile goes in `wanted`, for
 * `load` to fetch.
 */
export class ServedGeoid implements Geoid {
  /** Tiles a height was asked of before they were here. */
  readonly wanted = new Set<string>();
  /** Tiles that couldn't be fetched, so aren't asked for again. */
  readonly failed = new Set<string>();
  /** The region the first height came from. */
  private used?: ServedModel;
  /** The tiles this model has used, which stay while it's in use whatever the shared cache drops. */
  private readonly mine = new Map<string, GeoidTile>();

  constructor(
    readonly family: string,
    readonly models: ServedModel[],
    private readonly get: GeoidFetch = fetchFromSite,
  ) {}

  get name(): string {
    return (this.used ?? this.models[0]).name;
  }

  height(lat: number, lon: number): number | undefined {
    const m = this.models.find((x) => covers(x, lat, lon));
    if (!m) return undefined;
    this.used ??= m;
    return interpolate(m, (r, c) => this.node(m, r, c), lat, lon);
  }

  private node(m: ServedModel, r: number, c: number): number {
    const ti = Math.min(Math.floor(r / m.tile), Math.ceil((m.rows - 1) / m.tile) - 1);
    const tj = Math.min(Math.floor(c / m.tile), Math.ceil((m.cols - 1) / m.tile) - 1);
    if (m.tiles && m.tiles[ti]?.[tj] !== '1') return NaN;
    const path = `${m.id}/${ti}-${tj}.bin`;
    let t = this.mine.get(path);
    if (!t && (t = tiles.get(path))) this.mine.set(path, t);
    if (!t) {
      if (!this.failed.has(path)) this.wanted.add(path);
      return NaN;
    }
    return t.heights[(r - ti * m.tile) * t.cols + (c - tj * m.tile)];
  }

  /** Fetch the wanted tiles. */
  async load(): Promise<void> {
    const paths = [...this.wanted];
    this.wanted.clear();
    await Promise.all(
      paths.map(async (path) => {
        try {
          const bytes = await this.get(path);
          if (!bytes) throw new Error('missing');
          const tile = await decodeTile(bytes);
          this.mine.set(path, tile);
          tiles.set(path, tile);
          while (tiles.size > KEEP) tiles.delete(tiles.keys().next().value!);
        } catch {
          this.failed.add(path);
        }
      }),
    );
  }
}

/**
 * Run `use`, which reads heights from `geoid`; when that is a served model
 * and some of its tiles weren't here yet, call `fetching`, fetch them and run
 * `use` again. Afterwards a served model's `failed` says whether any couldn't
 * be fetched.
 */
export async function withTiles<T>(geoid: Geoid | undefined, use: (geoid: Geoid | undefined) => T, fetching?: () => void): Promise<T> {
  const first = use(geoid);
  if (!(geoid instanceof ServedGeoid) || !geoid.wanted.size) return first;
  fetching?.();
  await geoid.load();
  return use(geoid);
}
