// Builds the geoid models the site serves, public/geoid/, from the agencies'
// own grid files.
//
//   node scripts/geoids.mjs           download what isn't cached and rebuild public/geoid/
//   node scripts/geoids.mjs --check   rebuild in memory and compare with public/geoid/
//
// A Trimble Access job (.job) stores ellipsoid heights and only names the
// geoid model that turns them into elevations. The models are public grids,
// tens of megabytes each, so they are cut into tiles of 120 by 120 grid cells
// and a job's map page fetches the one or two tiles around it
// (src/geoidtiles.ts). The tiles are committed, so a copy of OpenFieldView
// deployed anywhere has them without a setup step; this script is how they
// were made and how to check them or add a model.
//
// Tile file (gzip, then little-endian):
//   0  4  "OFVG"
//   4  1  version, 1
//   5  1  flags: 1 = a mask of which nodes have a value follows the header
//   6  2  u16 rows, south to north
//   8  2  u16 columns, west to east
//   10 2  zero
//   12 8  f64 meters per step
//   20 …  the mask (one bit per node, row by row from the south-west, low bit
//         first) when flagged, then one LEB128 varint per node: the height in
//         steps less its prediction from the nodes south, west and south-west
//         of it (a + b - c), zigzag coded. A node with no value is given its
//         prediction, so its varint is 0.
//
// Downloads are cached in .cache/geoids/ and checked against the SHA-256 each
// was built from. NOAA's GEOID18 and GEOID12B are US government work in the
// public domain. Canada's CGG2013a and HTv2.0 are Natural Resources Canada's,
// under the Open Government Licence - Canada; NRCan's own download page needs
// a sign-in, so they come from the PROJ project's copy on GitHub (converted
// from NRCan's files, lossless at NRCan's millimeter).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync, inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(root, '.cache', 'geoids');
const OUT = join(root, 'public', 'geoid');
const TILE = 120;

const NGS = 'https://geodesy.noaa.gov/PC_PROD';
const PROJ_DATA = 'https://raw.githubusercontent.com/OSGeo/PROJ-data/master/ca_nrc';
const NOAA = { agency: 'NOAA National Geodetic Survey', license: 'Public domain (US government work)' };
const NRCAN = {
  agency: 'Natural Resources Canada, Canadian Geodetic Survey',
  license: 'Open Government Licence - Canada (https://open.canada.ca/en/open-government-licence-canada)',
};

// Order matters where models of one family overlap: the first that covers a
// place is used there.
//
// NOAA's big-endian ("unix") files are the ones NGS says were never affected
// by the 2019 bad grid cells. Its little-endian files are the same heights
// rounded to 0.1 mm, which is the step used here: half of it, 0.05 mm, is the
// most any height moves, well under the millimeter elevations are shown in.
// NRCan's grids are in whole millimeters already.
export const MODELS = [
  {
    id: 'g2018u0',
    family: 'GEOID18',
    name: 'GEOID18 (Conus)',
    ...NOAA,
    url: `${NGS}/GEOID18/Format_unix/g2018u0.bin`,
    sha256: 'c41654f1c3cc485f302e3bc8e6837fefb1db02b923fb3b6e4ded850c18caeabe',
    step: 1e-4,
  },
  {
    id: 'g2018p0',
    family: 'GEOID18',
    name: 'GEOID18 (Puerto Rico and Virgin Islands)',
    ...NOAA,
    url: `${NGS}/GEOID18/Format_unix/g2018p0.bin`,
    sha256: 'e9c5b82348bedd1e3aecf9887e830e6da92f8452cdd42848ff0cb98efee39362',
    step: 1e-4,
  },
  {
    id: 'g2012bu0',
    family: 'GEOID12B',
    name: 'GEOID12B (Conus)',
    ...NOAA,
    url: `${NGS}/GEOID12B/Format_unix/g2012bu0.bin`,
    sha256: '06d3a210aa4b13a6f29232f166911d542b8b04ed30fc9b635e9a93068c98193d',
    step: 1e-4,
  },
  {
    id: 'g2012ba0',
    family: 'GEOID12B',
    name: 'GEOID12B (Alaska)',
    ...NOAA,
    url: `${NGS}/GEOID12B/Format_unix/g2012ba0.bin`,
    sha256: '62c6fe4a63e55437a37074bc66ff55f21245b996cbf7bfeb5b4f0f4cde4bbb90',
    step: 1e-4,
  },
  {
    id: 'g2012bh0',
    family: 'GEOID12B',
    name: 'GEOID12B (Hawaii)',
    ...NOAA,
    url: `${NGS}/GEOID12B/Format_unix/g2012bh0.bin`,
    sha256: '47aa223b3c205215058b5dec2428113bd282fb8e0e0bb15068aa4b617c8f86d8',
    step: 1e-4,
  },
  {
    id: 'g2012bg0',
    family: 'GEOID12B',
    name: 'GEOID12B (Guam and Northern Mariana Islands)',
    ...NOAA,
    url: `${NGS}/GEOID12B/Format_unix/g2012bg0.bin`,
    sha256: '7a607dde9d65e07db5e01f1e971c116e020486f715689d66109511490e5b72a6',
    step: 1e-4,
  },
  {
    id: 'g2012bs0',
    family: 'GEOID12B',
    name: 'GEOID12B (American Samoa)',
    ...NOAA,
    url: `${NGS}/GEOID12B/Format_unix/g2012bs0.bin`,
    sha256: 'c2f830e1ee1a6554f54643193ea5ffae359d109d221f0500ddccbdcf1418a467',
    step: 1e-4,
  },
  {
    id: 'g2012bp0',
    family: 'GEOID12B',
    name: 'GEOID12B (Puerto Rico and Virgin Islands)',
    ...NOAA,
    url: `${NGS}/GEOID12B/Format_unix/g2012bp0.bin`,
    sha256: 'd826662e1b4dda39fea657f40e37cde1655644e6321d0830628394dafde830e0',
    step: 1e-4,
  },
  {
    id: 'cgg2013an83',
    family: 'CGG2013a',
    name: 'CGG2013a (NAD83(CSRS))',
    ...NRCAN,
    url: `${PROJ_DATA}/ca_nrc_CGG2013an83.tif`,
    sha256: 'a129e9e9b023bb5c7133b3a91e41f1d528892fc28e99dcecb251cd71292968cb',
    step: 1e-3,
  },
  {
    id: 'ht2_2010',
    family: 'HTv2.0 (2010)',
    name: 'HTv2.0 (epoch 2010)',
    ...NRCAN,
    url: `${PROJ_DATA}/ca_nrc_HT2_2010v70.tif`,
    sha256: '5033fa377cb734a99a849b11bf6f8e99ec998b131224969f00f22f966456b773',
    step: 1e-3,
  },
  {
    id: 'ht2_2002',
    family: 'HTv2.0 (2002)',
    name: 'HTv2.0 (epoch 2002)',
    ...NRCAN,
    url: `${PROJ_DATA}/ca_nrc_HT2_2002v70.tif`,
    sha256: 'eeabc319fcf50b2ad36194f47f45640759b0b9f5c32096a8cedc4c07448f5206',
    step: 1e-3,
  },
  {
    id: 'ht2_1997',
    family: 'HTv2.0 (1997)',
    name: 'HTv2.0 (epoch 1997)',
    ...NRCAN,
    url: `${PROJ_DATA}/ca_nrc_HT2_1997.tif`,
    sha256: 'a82ca1aa105323350d165cda46ba69804c1b0cbd43461faaa28b8e38df373fac',
    step: 1e-3,
  },
];

// ------------------------------------------------------------- source files

async function download(m) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, m.url.split('/').pop());
  if (!existsSync(file)) {
    process.stdout.write(`Downloading ${m.url}\n`);
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`${m.url}: ${res.status} ${res.statusText}`);
    writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
  }
  const bytes = readFileSync(file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (m.sha256 && sha256 !== m.sha256) {
    throw new Error(`${file} isn't the file these tiles were made from (SHA-256 ${sha256}, expected ${m.sha256}). ` + 'If the agency has reissued it, check what changed, then update the hash here.');
  }
  return { bytes, sha256 };
}

/**
 * NGS geoid grid (.bin): f64 south latitude, west longitude (0 to 360 east),
 * latitude and longitude spacing; i32 rows, columns, kind (1 = f32); then the
 * heights row by row from the south-west. Either byte order; NGS writes
 * big-endian.
 */
function readNgs(bytes) {
  for (const le of [false, true]) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rows = v.getInt32(32, le);
    const cols = v.getInt32(36, le);
    const kind = v.getInt32(40, le);
    if (kind !== 1 || rows <= 0 || cols <= 0 || 44 + rows * cols * 4 !== bytes.length) continue;
    const heights = new Float64Array(rows * cols);
    for (let i = 0; i < heights.length; i++) heights[i] = v.getFloat32(44 + 4 * i, le);
    return {
      south: v.getFloat64(0, le),
      west: v.getFloat64(8, le),
      // Stored as 0.01666666666666572 and the like: the spacing is whole arc seconds.
      dLat: Math.round(v.getFloat64(16, le) * 3600) / 3600,
      dLon: Math.round(v.getFloat64(24, le) * 3600) / 3600,
      rows,
      cols,
      heights,
    };
  }
  throw new Error('Not an NGS geoid grid (.bin) of 4-byte heights.');
}

/**
 * The GeoTIFF grids PROJ publishes: one band of 16- or 32-bit integers or
 * floats, tiled or in strips, deflate or none, with or without a predictor,
 * GDAL's scale, offset and nodata, and a pixel-is-point tie point.
 */
function readGeoTiff(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = bytes[0] === 0x49;
  const u16 = (o) => v.getUint16(o, le);
  const u32 = (o) => v.getUint32(o, le);
  if (u16(2) !== 42) throw new Error('Not a classic TIFF.');
  const ifd = u32(4);
  const tags = new Map();
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 11: 4, 12: 8, 16: 8 };
  for (let i = 0; i < u16(ifd); i++) {
    const e = ifd + 2 + 12 * i;
    const tag = u16(e);
    const type = u16(e + 2);
    const count = u32(e + 4);
    const at = count * size[type] > 4 ? u32(e + 8) : e + 8;
    const read = (j) => (type === 3 ? u16(at + 2 * j) : type === 4 ? u32(at + 4 * j) : type === 12 ? v.getFloat64(at + 8 * j, le) : type === 11 ? v.getFloat32(at + 4 * j, le) : bytes[at + j]);
    tags.set(tag, type === 2 ? new TextDecoder().decode(bytes.subarray(at, at + count)).replace(/\0+$/, '') : Array.from({ length: count }, (_, j) => read(j)));
  }
  const one = (t, fallback) => tags.get(t)?.[0] ?? fallback;
  const width = one(256);
  const height = one(257);
  const bits = one(258);
  const compression = one(259, 1);
  const predictor = one(317, 1);
  const format = one(339, 1);
  if (one(277, 1) !== 1) throw new Error('Only one band is read.');
  if (![1, 8, 32946].includes(compression)) throw new Error(`TIFF compression ${compression} isn't read.`);
  const keys = tags.get(34735) ?? [];
  let pixelIsPoint = false;
  for (let k = 4; k + 3 < keys.length; k += 4) if (keys[k] === 1025) pixelIsPoint = keys[k + 3] === 2;
  const meta = tags.get(42112) ?? '';
  const item = (name) => Number(new RegExp(`name="${name}"[^>]*>([^<]*)<`).exec(meta)?.[1] ?? NaN);
  const scale = Number.isFinite(item('SCALE')) ? item('SCALE') : 1;
  const offset = Number.isFinite(item('OFFSET')) ? item('OFFSET') : 0;
  const nodata = tags.has(42113) ? Number(tags.get(42113)) : undefined;

  const tiled = tags.has(322);
  const bw = tiled ? one(322) : width;
  const bh = tiled ? one(323) : one(278, height);
  const offsets = tags.get(tiled ? 324 : 273);
  const counts = tags.get(tiled ? 325 : 279);
  const across = Math.ceil(width / bw);
  const raw = new Float64Array(width * height);
  const bytesPer = bits / 8;
  offsets.forEach((off, b) => {
    let block = bytes.subarray(off, off + counts[b]);
    if (compression !== 1) block = inflateSync(block);
    block = new Uint8Array(block);
    const bv = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const rowsIn = Math.min(bh, Math.floor(block.length / (bw * bytesPer)));
    const x0 = (b % across) * bw;
    const y0 = Math.floor(b / across) * bh;
    if (predictor === 3) {
      // Floating point: bytes differenced along the row, then split into planes, most significant first.
      for (let r = 0; r < rowsIn; r++) {
        const row = block.subarray(r * bw * bytesPer, (r + 1) * bw * bytesPer);
        for (let i = 1; i < row.length; i++) row[i] = (row[i] + row[i - 1]) & 0xff;
        const plane = Uint8Array.from(row);
        for (let i = 0; i < bw; i++) for (let k = 0; k < bytesPer; k++) row[i * bytesPer + (le ? bytesPer - 1 - k : k)] = plane[k * bw + i];
      }
    }
    for (let r = 0; r < rowsIn; r++) {
      let last = 0;
      for (let c = 0; c < bw; c++) {
        const o = (r * bw + c) * bytesPer;
        let value =
          format === 3 ? (bits === 32 ? bv.getFloat32(o, le) : bv.getFloat64(o, le))
          : format === 2 ? (bits === 16 ? bv.getInt16(o, le) : bv.getInt32(o, le))
          : bits === 16 ? bv.getUint16(o, le) : bv.getUint32(o, le);
        if (predictor === 2) {
          value = c === 0 ? value : last + value;
          // Integer differences wrap at the sample's width.
          const span = 2 ** bits;
          if (format === 2) value = ((((value + span / 2) % span) + span) % span) - span / 2;
          else value = ((value % span) + span) % span;
          last = value;
        }
        const x = x0 + c;
        const y = y0 + r;
        if (x < width && y < height) raw[y * width + x] = value;
      }
    }
  });

  const [sx, sy] = tags.get(33550);
  const [i, j, , x, y] = tags.get(33922);
  // The tie point is a node with pixel-is-point; otherwise the corner of a cell, half a cell from its node.
  const west = x - i * sx + (pixelIsPoint ? 0 : sx / 2);
  const north = y + j * sy - (pixelIsPoint ? 0 : sy / 2);
  const heights = new Float64Array(width * height);
  // TIFF rows run north to south; the grid's run south to north.
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const value = raw[(height - 1 - r) * width + c];
      heights[r * width + c] = value === nodata || !Number.isFinite(value) ? NaN : value * scale + offset;
    }
  }
  const dLat = Math.round(sy * 3600) / 3600;
  const dLon = Math.round(sx * 3600) / 3600;
  return { south: north - (height - 1) * dLat, west, dLat, dLon, rows: height, cols: width, heights };
}

// -------------------------------------------------------------------- tiles

function varints(values) {
  const out = [];
  for (let z of values) {
    while (z >= 0x80) {
      out.push((z % 0x80) | 0x80);
      z = Math.floor(z / 0x80);
    }
    out.push(z);
  }
  return Uint8Array.from(out);
}

/** A node from the ones south, west and south-west of it; along the tile's south and west edges, from the one before it. */
function predict(q, k, r, c, cols) {
  if (r > 0 && c > 0) return q[k - 1] + q[k - cols] - q[k - cols - 1];
  return c > 0 ? q[k - 1] : r > 0 ? q[k - cols] : 0;
}

/** One tile: rows r0..r0+rows-1 and columns c0..c0+cols-1 of the grid. Undefined if it has no values. */
export function encodeTile(grid, r0, c0, rows, cols, step) {
  const q = new Array(rows * cols);
  const has = new Uint8Array(Math.ceil((rows * cols) / 8));
  let any = false;
  let all = true;
  const residuals = new Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const h = grid.heights[(r0 + r) * grid.cols + c0 + c];
      const predicted = predict(q, k, r, c, cols);
      if (Number.isNaN(h)) {
        all = false;
        q[k] = predicted;
      } else {
        any = true;
        has[k >> 3] |= 1 << (k & 7);
        q[k] = Math.round(h / step);
      }
      const e = q[k] - predicted;
      residuals[k] = e >= 0 ? 2 * e : -2 * e - 1;
    }
  }
  if (!any) return undefined;
  const header = new Uint8Array(20);
  const hv = new DataView(header.buffer);
  header.set(new TextEncoder().encode('OFVG'));
  header[4] = 1;
  header[5] = all ? 0 : 1;
  hv.setUint16(6, rows, true);
  hv.setUint16(8, cols, true);
  hv.setFloat64(12, step, true);
  const body = varints(residuals);
  const parts = all ? [header, body] : [header, has, body];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  // mtime 0 and a fixed OS byte, so the same grid always makes the same file.
  const gz = gzipSync(out, { level: 9 });
  gz.writeUInt32LE(0, 4);
  gz[9] = 255;
  return gz;
}

/** Tiles across the grid: each holds TILE cells (TILE + 1 nodes, sharing its edges with its neighbors). */
const tileCount = (nodes) => Math.max(1, Math.ceil((nodes - 1) / TILE));

function buildModel(m, grid) {
  const files = new Map();
  const tileRows = tileCount(grid.rows);
  const tileCols = tileCount(grid.cols);
  const present = [];
  for (let ti = 0; ti < tileRows; ti++) {
    let line = '';
    for (let tj = 0; tj < tileCols; tj++) {
      const r0 = ti * TILE;
      const c0 = tj * TILE;
      const tile = encodeTile(grid, r0, c0, Math.min(TILE, grid.rows - 1 - r0) + 1, Math.min(TILE, grid.cols - 1 - c0) + 1, m.step);
      line += tile ? '1' : '0';
      if (tile) files.set(`${ti}-${tj}.bin`, tile);
    }
    present.push(line);
  }
  const west = ((((grid.west + 180) % 360) + 360) % 360) - 180;
  const entry = {
    id: m.id,
    family: m.family,
    name: m.name,
    south: round(grid.south),
    west: round(west),
    dLat: grid.dLat,
    dLon: grid.dLon,
    rows: grid.rows,
    cols: grid.cols,
    step: m.step,
    tile: TILE,
    // Tile rows from the south, one character per tile from the west: 1 where there is one.
    ...(present.every((l) => !l.includes('0')) ? {} : { tiles: present }),
    source: m.url,
    sha256: m.sha256,
    agency: m.agency,
    license: m.license,
  };
  return { entry, files };
}

const round = (x) => Math.round(x * 1e9) / 1e9;

/** Decode a tile the way the app does (src/geoidtiles.ts), for the check. */
function decodeTile(gz) {
  const b = gunzipSync(gz);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const rows = v.getUint16(6, true);
  const cols = v.getUint16(8, true);
  const step = v.getFloat64(12, true);
  let o = 20;
  let mask;
  if (b[5] & 1) {
    mask = b.subarray(o, o + Math.ceil((rows * cols) / 8));
    o += mask.length;
  }
  const q = new Float64Array(rows * cols);
  const out = new Float64Array(rows * cols);
  for (let k = 0; k < rows * cols; k++) {
    let z = 0;
    let mul = 1;
    for (;;) {
      const byte = b[o++];
      z += (byte & 0x7f) * mul;
      if (byte < 0x80) break;
      mul *= 0x80;
    }
    const e = z % 2 ? -(z + 1) / 2 : z / 2;
    q[k] = predict(q, k, Math.floor(k / cols), k % cols, cols) + e;
    out[k] = mask && !(mask[k >> 3] & (1 << (k & 7))) ? NaN : q[k] * step;
  }
  return { rows, cols, heights: out };
}

// --------------------------------------------------------------------- main

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

async function main() {
  const check = process.argv.includes('--check');
  const manifest = { format: 1, models: [] };
  const allFiles = new Map();
  let worst = 0;
  for (const m of MODELS) {
    const { bytes, sha256 } = await download(m);
    const grid = m.url.endsWith('.tif') ? readGeoTiff(bytes) : readNgs(bytes);
    const { entry, files } = buildModel(m, grid);
    manifest.models.push(entry);
    let size = 0;
    for (const [name, gz] of files) {
      allFiles.set(`${m.id}/${name}`, gz);
      size += gz.length;
      // Every height comes back within half a step of the agency's.
      const [ti, tj] = name.replace('.bin', '').split('-').map(Number);
      const t = decodeTile(gz);
      for (let r = 0; r < t.rows; r++) {
        for (let c = 0; c < t.cols; c++) {
          const want = grid.heights[(ti * TILE + r) * grid.cols + tj * TILE + c];
          const got = t.heights[r * t.cols + c];
          if (Number.isNaN(want) !== Number.isNaN(got)) throw new Error(`${m.id} ${name}: a node's value went missing or appeared`);
          if (!Number.isNaN(want)) worst = Math.max(worst, Math.abs(want - got) / m.step);
        }
      }
    }
    process.stdout.write(`${m.name}: ${grid.rows} x ${grid.cols} nodes, ${files.size} tiles, ${(size / 1e6).toFixed(2)} MB, SHA-256 ${sha256}\n`);
  }
  if (worst > 0.5 + 1e-6) throw new Error(`A height moved ${worst.toFixed(3)} steps: more than rounding.`);

  const json = JSON.stringify(manifest, null, 1) + '\n';
  if (check) {
    let wrong = 0;
    for (const [name, gz] of allFiles) {
      const file = join(OUT, name);
      if (!existsSync(file) || !readFileSync(file).equals(gz)) {
        wrong++;
        if (wrong <= 5) process.stdout.write(`Differs: public/geoid/${name}\n`);
      }
    }
    if (readFileSync(join(OUT, 'models.json'), 'utf8') !== json) {
      wrong++;
      process.stdout.write('Differs: public/geoid/models.json\n');
    }
    if (wrong) process.exit(1);
    process.stdout.write(`public/geoid/ matches the agencies' grids (${allFiles.size} tiles).\n`);
  } else {
    rmSync(OUT, { recursive: true, force: true });
    for (const [name, gz] of allFiles) {
      mkdirSync(dirname(join(OUT, name)), { recursive: true });
      writeFileSync(join(OUT, name), gz);
    }
    writeFileSync(join(OUT, 'models.json'), json);
    const total = [...allFiles.values()].reduce((n, gz) => n + gz.length, 0);
    process.stdout.write(`Wrote ${allFiles.size} tiles, ${(total / 1e6).toFixed(1)} MB, to public/geoid/.\n`);
  }
}
