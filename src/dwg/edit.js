// Re-encoding one stored object after edits (R2010+ layout: MS size, MCu handle-stream bits, data,
// string stream + size + flag bit, handle stream, CRC). Unchanged bit ranges are copied verbatim.

import { BitWriter } from './bitwriter.js';
import { frameBytes } from './write.js';
import { stringsOf } from './probe.js';

/**
 * rebuildObject(o, { splices: [{ from, to, bits: BitWriter }], strings: string[] | undefined })
 * `from`/`to` are absolute bit positions within the object's data part; splices must not overlap.
 * `strings` replaces the whole string stream (only valid where the stream is a plain run of TU strings).
 */
export function rebuildObject(o, { splices = [], strings } = {}) {
  const b = o.bits, w = new BitWriter(o.size + 64);
  let at = b.objStart;
  for (const s of [...splices].sort((x, y) => x.from - y.from)) {
    w.copyBits(o.buf, at, s.from - at);
    w.copyBits(s.bits.buf, 0, s.bits.pos);
    at = s.to;
  }
  w.copyBits(o.buf, at, b.dataEnd - at);
  if (strings) {
    const sw = new BitWriter(256);
    for (const t of strings) sw.TU(t);
    w.copyBits(sw.buf, 0, sw.pos);
    const n = sw.pos;
    // read backwards from the flag bit: [strings][hi RS, only when size >= 0x8000][lo RS][flag 1]
    if (n < 0x8000) w.RS(n); else { w.RS(n >>> 15); w.RS((n & 0x7FFF) | 0x8000); }
    w.B(1);
  } else {
    w.copyBits(o.buf, b.dataEnd, b.handleStart - b.dataEnd); // string stream (if any), its size and the flag bit
  }
  const dataBits = w.pos;
  w.copyBits(o.buf, b.handleStart, b.objEnd - b.handleStart);
  const body = w.result();
  const hsize = body.length * 8 - dataBits;
  return frameBytes(body, hsize);
}

/** The TU strings of an object's string stream, in order. */
export function objectStrings(o) {
  if (o.bits.strStart === null) return [];
  return stringsOf(o.buf, o.bits.strStart, o.bits.strEnd).map((s) => s.s);
}
