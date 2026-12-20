// Reading and writing PNGs without a canvas. Some browsers add noise to what
// a canvas gives back (Brave does, to stop fingerprinting), which is harmless
// in a picture but not in a terrain tile, where the red channel counts 256 m:
// one red step is a 256 m spike. So heights go in and out of PNGs here, byte
// for byte. MapLibre reads the tiles it is handed safely on its own.

/** The pixels of a PNG, four bytes each (red, green, blue, alpha). */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  // Sums stay exact for 5,552 bytes before they must be reduced.
  for (let i = 0; i < bytes.length; ) {
    const end = Math.min(bytes.length, i + 5552);
    for (; i < end; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * An RGBA PNG of the pixels, stored without compression: it is only ever
 * handed from one part of the page to another, so there is nothing to gain
 * by squeezing it, and storing needs no wait.
 */
export function encodePng(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const row = width * 4 + 1;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * row + 1);
  // zlib: a header, stored blocks of at most 65,535 bytes, the Adler-32 of the data.
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let at = 2;
  for (let i = 0; i < blocks; i++) {
    const from = i * 65535;
    const len = Math.min(65535, raw.length - from);
    zlib[at++] = i === blocks - 1 ? 1 : 0;
    zlib[at++] = len & 0xff;
    zlib[at++] = len >> 8;
    zlib[at++] = ~len & 0xff;
    zlib[at++] = (~len >> 8) & 0xff;
    zlib.set(raw.subarray(from, from + len), at);
    at += len;
  }
  const sum = adler32(raw);
  zlib[at++] = sum >>> 24;
  zlib[at++] = (sum >>> 16) & 0xff;
  zlib[at++] = (sum >>> 8) & 0xff;
  zlib[at++] = sum & 0xff;

  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; // bits a sample
  ihdr[9] = 6; // RGBA
  const chunks: [string, Uint8Array][] = [
    ['IHDR', ihdr],
    ['IDAT', zlib],
    ['IEND', new Uint8Array(0)],
  ];
  const out = new Uint8Array(8 + chunks.reduce((n, [, d]) => n + 12 + d.length, 0));
  out.set(SIGNATURE);
  const ov = new DataView(out.buffer);
  let p = 8;
  for (const [type, data] of chunks) {
    ov.setUint32(p, data.length);
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    out.set(data, p + 8);
    ov.setUint32(p + 8 + data.length, crc32(out, p + 4, p + 8 + data.length));
    p += 12 + data.length;
  }
  return out;
}

async function inflate(zlib: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([zlib as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Whether this browser can read a PNG without a canvas. */
export const canDecodePng = () => typeof DecompressionStream !== 'undefined';

/**
 * The pixels of a PNG of 8 bits a sample, not interlaced: gray, gray and
 * alpha, RGB, RGBA or a palette. Others are refused.
 */
export async function decodePng(bytes: Uint8Array): Promise<Pixels> {
  if (bytes.length < 8 || SIGNATURE.some((b, i) => bytes[i] !== b)) throw new Error('Not a PNG');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let type = -1;
  let palette: Uint8Array | undefined;
  let alphas: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 8 <= bytes.length; ) {
    const len = v.getUint32(p);
    const name = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const data = bytes.subarray(p + 8, p + 8 + len);
    if (name === 'IHDR') {
      width = v.getUint32(p + 8);
      height = v.getUint32(p + 12);
      const depth = bytes[p + 16];
      type = bytes[p + 17];
      if (depth !== 8 || bytes[p + 20] !== 0 || ![0, 2, 3, 4, 6].includes(type)) throw new Error(`PNG of a kind not read here (depth ${depth}, type ${type}, interlace ${bytes[p + 20]})`);
    } else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') alphas = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    p += 12 + len;
  }
  if (!width || !height || !idat.length) throw new Error('PNG without pixels');
  const joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
  let o = 0;
  for (const d of idat) {
    joined.set(d, o);
    o += d.length;
  }
  const raw = await inflate(joined);
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]!;
  const stride = width * bpp;
  if (raw.length < (stride + 1) * height) throw new Error('PNG cut short');
  // Undo each row's filter, in place, row by row.
  const lines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const at = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? lines[at + i - bpp] : 0;
      const b = y ? lines[at - stride + i] : 0;
      const c = i >= bpp && y ? lines[at - stride + i - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`PNG row filter ${filter} unknown`);
      lines[at + i] = (raw[src + i] + add) & 0xff;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const d = i * 4;
    if (type === 6) data.set(lines.subarray(i * 4, i * 4 + 4), d);
    else if (type === 2) {
      data[d] = lines[i * 3];
      data[d + 1] = lines[i * 3 + 1];
      data[d + 2] = lines[i * 3 + 2];
      data[d + 3] = 255;
    } else if (type === 3) {
      const k = lines[i];
      if (!palette || k * 3 + 2 >= palette.length) throw new Error('PNG palette too short');
      data[d] = palette[k * 3];
      data[d + 1] = palette[k * 3 + 1];
      data[d + 2] = palette[k * 3 + 2];
      data[d + 3] = alphas && k < alphas.length ? alphas[k] : 255;
    } else {
      const g = lines[i * bpp];
      data[d] = data[d + 1] = data[d + 2] = g;
      data[d + 3] = type === 4 ? lines[i * 2 + 1] : 255;
    }
  }
  return { width, height, data };
}
