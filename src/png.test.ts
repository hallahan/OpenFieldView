import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { decodePng, encodePng } from './png';
import { putTerrarium, terrariumHeights } from './worldheight';

/** A PNG made the way an image library makes one: compressed, each row with the filter asked for. */
function pngOf(width: number, height: number, type: number, lines: Uint8Array, filters: number[], extra: [string, Uint8Array][] = [], interlace = 0, depth = 8): Uint8Array {
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]!;
  const stride = width * bpp;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length];
    raw[y * (stride + 1)] = f;
    for (let i = 0; i < stride; i++) {
      const x = lines[y * stride + i];
      const a = i >= bpp ? lines[y * stride + i - bpp] : 0;
      const b = y ? lines[(y - 1) * stride + i] : 0;
      const c = i >= bpp && y ? lines[(y - 1) * stride + i - bpp] : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][f];
      raw[y * (stride + 1) + 1 + i] = (x - pred) & 0xff;
    }
  }
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = type;
  ihdr[12] = interlace;
  const chunks: [string, Uint8Array][] = [['IHDR', ihdr], ...extra, ['IDAT', new Uint8Array(deflateSync(raw))], ['IEND', new Uint8Array(0)]];
  const parts: number[] = [137, 80, 78, 71, 13, 10, 26, 10];
  for (const [name, data] of chunks) {
    const len = data.length;
    parts.push(len >>> 24, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...[...name].map((ch) => ch.charCodeAt(0)), ...data, 0, 0, 0, 0);
  }
  return new Uint8Array(parts);
}

const noise = (n: number, seed = 7) => {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
};

describe('decodePng', () => {
  it('reads RGB rows written with every filter, as an image library writes them', async () => {
    const w = 37;
    const h = 11;
    const rgb = noise(w * h * 3);
    for (const filters of [[0], [1], [2], [3], [4], [0, 1, 2, 3, 4]]) {
      const got = await decodePng(pngOf(w, h, 2, rgb, filters));
      expect([got.width, got.height]).toEqual([w, h]);
      for (let i = 0; i < w * h; i++) {
        expect([...got.data.subarray(i * 4, i * 4 + 4)]).toEqual([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 255]);
      }
    }
  });

  it('reads RGBA, gray, gray with alpha and palettes', async () => {
    const rgba = noise(5 * 4 * 4, 3);
    expect([...(await decodePng(pngOf(5, 4, 6, rgba, [4, 3]))).data]).toEqual([...rgba]);
    const gray = await decodePng(pngOf(3, 1, 0, new Uint8Array([0, 128, 255]), [1]));
    expect([...gray.data]).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
    const ga = await decodePng(pngOf(2, 1, 4, new Uint8Array([10, 20, 30, 40]), [0]));
    expect([...ga.data]).toEqual([10, 10, 10, 20, 30, 30, 30, 40]);
    const pal = await decodePng(
      pngOf(2, 2, 3, new Uint8Array([0, 1, 1, 0]), [2], [
        ['PLTE', new Uint8Array([255, 0, 0, 0, 0, 255])],
        ['tRNS', new Uint8Array([128])],
      ]),
    );
    expect([...pal.data]).toEqual([255, 0, 0, 128, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 128]);
  });

  it('refuses what it cannot read rather than guess', async () => {
    await expect(decodePng(new Uint8Array([1, 2, 3]))).rejects.toThrow(/Not a PNG/);
    await expect(decodePng(pngOf(2, 2, 2, noise(12), [0], [], 1))).rejects.toThrow(/not read here/);
    await expect(decodePng(pngOf(2, 2, 2, noise(12), [0], [], 0, 16))).rejects.toThrow(/not read here/);
  });
});

describe('encodePng', () => {
  it('writes what decodePng reads back, byte for byte, across several stored blocks', async () => {
    // 300 × 300 RGBA is 360,300 bytes of rows: six stored blocks.
    const rgba = noise(300 * 300 * 4, 11);
    const png = encodePng(rgba, 300, 300);
    const back = await decodePng(png);
    expect([back.width, back.height]).toEqual([300, 300]);
    expect(Buffer.from(back.data).equals(Buffer.from(rgba))).toBe(true);
  });

  it('keeps terrain heights to the 1/256 m a Terrarium tile holds', async () => {
    const heights = [-12.5, 0, 38.2, 1173.4, 4421.0039, 8848.86];
    const px = new Uint8ClampedArray(heights.length * 4);
    heights.forEach((h, i) => putTerrarium(px, i, h));
    const back = terrariumHeights((await decodePng(encodePng(px, heights.length, 1))).data);
    heights.forEach((h, i) => expect(Math.abs(back[i] - h)).toBeLessThan(1 / 256));
  });
});
