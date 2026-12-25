// A display cache read as lines, fills and text, on made-up caches laid out as Civil 3D writes them.
import { describe, expect, it } from 'vitest';
import { proxyPrims } from './proxy.js';

/** A display cache from its chunks, each [opcode, bytes], as an object the reader takes it from. */
function cache(chunks) {
  const size = 8 + chunks.reduce((n, [, b]) => n + 8 + b.length, 0);
  const out = new Uint8Array(size);
  const d = new DataView(out.buffer);
  d.setUint32(0, size, true);
  d.setUint32(4, chunks.length, true);
  let p = 8;
  for (const [op, b] of chunks) {
    d.setUint32(p, 8 + b.length, true);
    d.setUint32(p + 4, op, true);
    out.set(b, p + 8);
    p += 8 + b.length;
  }
  return { common: { graphicsBytes: size, graphicsStart: 0 }, buf: out };
}

/** Little-endian bytes of 32-bit words and doubles, in turn: [`u`, n] or [`f`, x]. */
function bytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, [k]) => n + (k === 'f' ? 8 : 4), 0));
  const d = new DataView(out.buffer);
  let p = 0;
  for (const [k, v] of parts) {
    if (k === 'f') d.setFloat64(p, v, true), (p += 8);
    else d.setUint32(p, v >>> 0, true), (p += 4);
  }
  return out;
}
const word = (n) => bytes(['u', n]);
const xyz = (x, y) => [['f', x], ['f', y], ['f', 0]];

/** A shell of triangles over the given corners. */
function shell(corners, faces) {
  return bytes(['u', corners.length], ...corners.flatMap(([x, y]) => xyz(x, y)), ['u', faces.length * 4], ...faces.flatMap((f) => [['u', 3], ...f.map((i) => ['u', i])]));
}

/** Civil 3D's label text (chunk 38): one line of words at a point, with its height. */
function text(x, y, words, height) {
  const utf16 = new Uint8Array(((words.length + 1) * 2 + 3) & ~3);
  for (let i = 0; i < words.length; i++) utf16[i * 2] = words.charCodeAt(i);
  const head = bytes(...xyz(x, y), ['f', 0], ['f', 0], ['f', 1], ['f', 1], ['f', 0], ['f', 0]);
  const tail = bytes(['u', 0], ['u', 0], ['f', height], ['f', 1], ['f', 0], ['u', 0], ['u', 0]);
  const out = new Uint8Array(head.length + utf16.length + tail.length);
  out.set(head);
  out.set(utf16, head.length);
  out.set(tail, head.length + utf16.length);
  return out;
}

// A label's box, from (100, 200) to (105, 201.1), as Civil 3D draws it: two triangles.
const BOX = [[100, 201.1], [100, 200], [105, 200], [100, 201.1], [105, 201.1], [105, 200]];
const TWO = [[0, 2, 1], [3, 4, 5]];

describe('a display cache', () => {
  it('knows a label mask in a color other than 7 by the label text that starts in it', () => {
    const prims = proxyPrims(cache([[20, word(1)], [14, word(250)], [9, shell(BOX, TWO)], [14, word(256)], [38, text(100.25, 200.25, '149.99 AS', 0.6)]]));
    const [mask, label] = prims;
    expect(mask).toMatchObject({ k: 'shell', mask: true, color: 250 });
    expect(label).toMatchObject({ k: 'text', text: '149.99 AS', height: 0.6 });
  });

  it('knows a mask turned with its label, and one of four triangles', () => {
    // The same box turned a quarter turn about (100, 200), with a corner cut in two.
    const turn = ([x, y]) => [100 - (y - 200), 200 + (x - 100)];
    const corners = [[100, 201.1], [100, 200], [105, 200], [105, 201.1], [102.5, 201.1]].map(turn);
    const prims = proxyPrims(cache([[20, word(1)], [14, word(250)], [9, shell(corners, [[0, 1, 4], [1, 2, 4], [2, 3, 4], [0, 4, 3]])], [38, text(...turn([100.25, 200.25]), 'EC', 0.6)]]));
    expect(prims[0].mask).toBe(true);
  });

  it('keeps a filled marker drawn just before a label beside it', () => {
    // A filled square marker at (90, 190), and the label's words well away from it.
    const square = [[89.5, 190.5], [89.5, 189.5], [90.5, 189.5], [89.5, 190.5], [90.5, 190.5], [90.5, 189.5]];
    const prims = proxyPrims(cache([[20, word(1)], [9, shell(square, TWO)], [38, text(91, 191, '12', 0.6)]]));
    expect(prims[0]).toMatchObject({ k: 'shell', mask: false, fill: true });
  });

  it('keeps the color 7 rule for a mask with no text after it', () => {
    const prims = proxyPrims(cache([[20, word(1)], [14, word(7)], [9, shell(BOX, TWO)]]));
    expect(prims[0].mask).toBe(true);
  });
});
