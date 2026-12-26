// Takes the scanned sheet out of a recorded map's PDF and saves it, or a part
// of it, as a picture to read dimensions from:
//   npx vite-node showcase/tools/mapscan.ts -- <file.pdf> <name>             the whole sheet, small
//   npx vite-node showcase/tools/mapscan.ts -- <file.pdf> <name> x y w h     a part, as fractions of the sheet
// Pictures go to the work folder's look/ and are never part of a book.
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { WORK } from '../lib/fetch.ts';

/** PDF's LZW: codes of 9 to 12 bits, most significant bit first, widening one code early. */
function lzw(data: Uint8Array, expect: number): Uint8Array {
  const out = new Uint8Array(expect);
  let n = 0;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const lengths = new Int32Array(4096);
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    lengths[i] = 1;
  }
  let next = 258;
  let bits = 9;
  let prev = -1;
  let buffer = 0;
  let have = 0;
  let pos = 0;
  const stack = new Uint8Array(4096);
  while (pos < data.length) {
    while (have < bits && pos < data.length) {
      buffer = ((buffer << 8) | data[pos++]) >>> 0;
      have += 8;
    }
    if (have < bits) break;
    const code = (buffer >>> (have - bits)) & ((1 << bits) - 1);
    have -= bits;
    buffer &= (1 << have) - 1;
    if (code === 256) {
      next = 258;
      bits = 9;
      prev = -1;
      continue;
    }
    if (code === 257) break;
    let entry = code;
    let first: number;
    if (code >= next) {
      if (prev < 0) throw new Error('Bad LZW data');
      entry = prev;
    }
    let top = 0;
    for (let c = entry; c >= 0; c = prefix[c]) stack[top++] = suffix[c];
    first = stack[top - 1];
    while (top && n < expect) out[n++] = stack[--top];
    if (code >= next && n < expect) out[n++] = first;
    if (prev >= 0 && next < 4096) {
      prefix[next] = prev;
      suffix[next] = first;
      lengths[next] = lengths[prev] + 1;
      next++;
    }
    prev = code;
    if (next + 1 >= 1 << bits && bits < 12) bits++;
  }
  return out;
}

const [file, name, ...part] = process.argv.slice(2).filter((a) => a !== '--');
const pdf = readFileSync(file);
const text = pdf.toString('latin1');
const dict = /<<[^>]*\/Subtype\s*\/Image[^>]*>>/.exec(text);
if (!dict) throw new Error('No scanned sheet in this PDF');
const get = (key: string) => Number(new RegExp(`/${key}\\s+(\\d+)`).exec(dict[0])?.[1]);
const [width, height, depth] = [get('Width'), get('Height'), get('BitsPerComponent')];
const start = text.indexOf('stream', dict.index + dict[0].length) + (text[text.indexOf('stream', dict.index + dict[0].length) + 6] === '\r' ? 8 : 7);
const end = text.indexOf('endstream', start);
const raw = pdf.subarray(start, end);
const rowBytes = Math.ceil((width * depth * (/DeviceRGB/.test(dict[0]) ? 3 : 1)) / 8);
let pixels: Uint8Array;
if (/LZWDecode/.test(dict[0])) pixels = lzw(raw, rowBytes * height);
else if (/FlateDecode/.test(dict[0])) pixels = inflateSync(raw);
else throw new Error(`Cannot read ${/\/Filter\s*\/?\[?\s*\/(\w+)/.exec(dict[0])?.[1]}`);
const invert = /\/Decode\s*\[\s*1\s+0\s*\]/.test(dict[0]);
// One byte a pixel, white paper.
const gray = new Uint8Array(width * height);
if (depth === 1) {
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const bit = (pixels[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
      gray[y * width + x] = (bit ? 255 : 0) ^ (invert ? 255 : 0);
    }
} else gray.set(pixels.subarray(0, width * height));
const dir = resolve(WORK, 'look');
mkdirSync(dir, { recursive: true });
let img = sharp(gray, { raw: { width, height, channels: 1 } });
let out = resolve(dir, `${name}.png`);
if (part.length === 4) {
  const [x, y, w, h] = part.map(Number);
  img = img.extract({ left: Math.round(x * width), top: Math.round(y * height), width: Math.round(w * width), height: Math.round(h * height) });
  out = resolve(dir, `${name}_${part.join('_')}.png`);
  if (w * width > 1800) img = img.resize({ width: 1800 });
} else img = img.resize({ width: 1800 });
await img.png().toFile(out);
console.log(out, `${width}x${height}`);
