// Heuristics for studying undocumented records: find doubles, strings and handles in raw bit ranges.

import { BitReader } from './bits.js';

const f64 = new Float64Array(1), u8 = new Uint8Array(f64.buffer);

/** Every raw double (RD, 64 bits little-endian) at any bit offset in [from, to) that passes `accept`. */
export function scanDoubles(buf, from, to, accept = plausible) {
  const out = [];
  const r = new BitReader(buf, { start: from, end: to });
  for (let p = from; p + 64 <= to; p++) {
    r.pos = p;
    for (let i = 0; i < 8; i++) u8[i] = r.RC();
    const v = f64[0];
    if (accept(v)) out.push({ bit: p, rel: p - from, v });
  }
  return out;
}
/** "Nice" values a person would type: finite, not tiny, few significant digits. */
export function plausible(v) {
  if (!Number.isFinite(v) || v === 0) return false;
  const a = Math.abs(v);
  if (a < 1e-6 || a > 1e9) return false;
  return Math.abs(v * 1e4 - Math.round(v * 1e4)) < 1e-6 * Math.max(1, a * 1e4);
}
/** All bit offsets where `target` is stored as RD (exact match, or within tol). */
export function findDouble(buf, from, to, target, tol = 0) {
  return scanDoubles(buf, from, to, (v) => Math.abs(v - target) <= tol);
}
/** Find BD-encoded doubles too (2-bit code 00 + RD). */
export function findBD(buf, from, to, target, tol = 0) {
  return findDouble(buf, from, to, target, tol).filter((h) => {
    const r = new BitReader(buf, { start: h.bit - 2, end: h.bit });
    return h.bit - 2 >= from && r.BB() === 0;
  }).map((h) => ({ ...h, bit: h.bit - 2, rel: h.rel - 2 }));
}
/** Walk a string stream as a sequence of TU strings (works when the stream holds only strings). */
export function stringsOf(buf, from, to) {
  const r = new BitReader(buf, { start: from, end: to }), out = [];
  while (r.left() >= 2) {
    const at = r.pos;
    try { const s = r.TU(); out.push({ bit: at - from, s }); } catch { break; }
  }
  return out;
}
/** Find UTF-16LE text anywhere (byte-aligned or not) in a bit range. */
export function findText(buf, from, to, text) {
  const out = [];
  const r = new BitReader(buf, { start: from, end: to });
  outer: for (let p = from; p + text.length * 16 <= to; p++) {
    r.pos = p;
    for (let i = 0; i < text.length; i++) if (r.RSu() !== text.charCodeAt(i)) continue outer;
    out.push(p - from);
  }
  return out;
}
