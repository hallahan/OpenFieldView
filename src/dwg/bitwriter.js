// DWG bit-stream writer, the mirror of bits.js.

const f64 = new Float64Array(1), f64b = new Uint8Array(f64.buffer);

export class BitWriter {
  constructor(cap = 256) { this.buf = new Uint8Array(cap); this.pos = 0; }
  grow(n) { if (((this.pos + n + 7) >> 3) >= this.buf.length) { const b = new Uint8Array(Math.max(this.buf.length * 2, ((this.pos + n) >> 3) + 64)); b.set(this.buf); this.buf = b; } }
  B(v) { this.grow(1); if (v) this.buf[this.pos >> 3] |= 0x80 >> (this.pos & 7); this.pos++; }
  bits(v, n) { for (let i = n - 1; i >= 0; i--) this.B(Math.floor(v / 2 ** i) & 1); }
  BB(v) { this.bits(v, 2); }
  RC(v) { this.bits(v & 0xFF, 8); }
  RS(v) { this.RC(v); this.RC(v >> 8); }
  RL(v) { v >>>= 0; this.RC(v); this.RC(v >>> 8); this.RC(v >>> 16); this.RC(v >>> 24); }
  RD(v) { f64[0] = v; for (let i = 0; i < 8; i++) this.RC(f64b[i]); }
  bytes(a) { for (const x of a) this.RC(x); }
  BS(v) { if (v === 0) this.BB(2); else if (v === 256) this.BB(3); else if (v > 0 && v < 256) { this.BB(1); this.RC(v); } else { this.BB(0); this.RS(v); } }
  BL(v) { if (v === 0) this.BB(2); else if (v > 0 && v < 256) { this.BB(1); this.RC(v); } else { this.BB(0); this.RL(v); } }
  BLL(v) { const b = []; while (v > 0) { b.push(v % 256); v = Math.floor(v / 256); } this.bits(b.length, 3); for (const x of b) this.RC(x); }
  BD(v) { if (v === 0 && !Object.is(v, -0)) this.BB(2); else if (v === 1) this.BB(1); else { this.BB(0); this.RD(v); } }
  BD3(p) { this.BD(p.x); this.BD(p.y); this.BD(p.z); }
  OT(t) { if (t < 256) { this.BB(0); this.RC(t); } else if (t >= 0x1F0 && t < 0x1F0 + 256) { this.BB(1); this.RC(t - 0x1F0); } else { this.BB(2); this.RS(t); } }
  /** Handle reference with an explicit code and value. */
  H(code, value) {
    const b = [];
    for (let v = value; v > 0; v = Math.floor(v / 256)) b.unshift(v % 256);
    this.RC((code << 4) | b.length);
    for (const x of b) this.RC(x);
  }
  TU(s) { this.BS(s.length ? s.length + 1 : 0); for (let i = 0; i < s.length; i++) this.RS(s.charCodeAt(i)); if (s.length) this.RS(0); }
  /** Append `n` bits from `src` starting at bit `from`. */
  copyBits(src, from, n) {
    this.grow(n);
    for (let i = 0; i < n; i++) { const p = from + i; if ((src[p >> 3] >> (7 - (p & 7))) & 1) this.buf[this.pos >> 3] |= 0x80 >> (this.pos & 7); this.pos++; }
  }
  result() { return this.buf.slice(0, (this.pos + 7) >> 3); }
}

export function MS(v) { const out = []; do { let w = v & 0x7FFF; v = Math.floor(v / 0x8000); if (v) w |= 0x8000; out.push(w & 0xFF, w >> 8); } while (v); return out; }
export function MCu(v) { const out = []; do { let b = v & 0x7F; v = Math.floor(v / 128); if (v) b |= 0x80; out.push(b); } while (v); return out; }
export function MC(v) {
  const neg = v < 0; let a = Math.abs(v); const out = [];
  for (;;) { if (a < 0x40) { out.push(a | (neg ? 0x40 : 0)); return out; } out.push((a & 0x7F) | 0x80); a = Math.floor(a / 128); }
}
