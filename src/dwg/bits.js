// DWG bit-stream reader (ODA spec ch. 2): bit codes B BB 3B BS BL BLL BD DD RC RS RL RD MC MS H TV, OT (2.12).

const f64 = new Float64Array(1);
const f64b = new Uint8Array(f64.buffer);

export class BitReader {
  constructor(buf, { start = 0, end = buf.length * 8, version = 32 } = {}) {
    this.buf = buf; this.pos = start; this.end = end; this.version = version;
    this.str = null; // R2007+: reader on the object's string stream
  }
  left() { return this.end - this.pos; }
  check(n) { if (this.pos + n > this.end) throw new RangeError(`read past end (${this.pos}+${n} > ${this.end})`); }
  B() { this.check(1); const p = this.pos++; return (this.buf[p >> 3] >> (7 - (p & 7))) & 1; }
  bits(n) { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + this.B(); return v; }
  BB() { return this.bits(2); }
  B3() { let v = 0; for (let i = 0; i < 3; i++) { const b = this.B(); v = (v << 1) | b; if (!b) break; } return v; }
  RC() {
    this.check(8);
    const p = this.pos, i = p >> 3, s = p & 7;
    this.pos += 8;
    return s ? ((this.buf[i] << s) | (this.buf[i + 1] >> (8 - s))) & 0xFF : this.buf[i];
  }
  RS() { const a = this.RC(); return (((this.RC() << 8) | a) << 16) >> 16; }
  RSu() { const a = this.RC(); return (this.RC() << 8) | a; }
  RL() { const a = this.RC(), b = this.RC(), c = this.RC(), d = this.RC(); return (a | (b << 8) | (c << 16) | (d << 24)) >>> 0; }
  RLs() { return this.RL() | 0; }
  RD() { for (let i = 0; i < 8; i++) f64b[i] = this.RC(); return f64[0]; }
  bytes(n) { const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = this.RC(); return out; }
  BS() { switch (this.BB()) { case 0: return this.RS(); case 1: return this.RC(); case 2: return 0; default: return 256; } }
  BL() { switch (this.BB()) { case 0: return this.RLs(); case 1: return this.RC(); case 2: return 0; default: throw new RangeError('BL code 3'); } }
  BLL() { const n = this.bits(3); let v = 0, m = 1; for (let i = 0; i < n; i++) { v += this.RC() * m; m *= 256; } return v; }
  BD() { switch (this.BB()) { case 0: return this.RD(); case 1: return 1; case 2: return 0; default: throw new RangeError('BD code 3'); } }
  DD(def) {
    switch (this.BB()) {
      case 0: return def;
      case 1: f64[0] = def; for (let i = 0; i < 4; i++) f64b[i] = this.RC(); return f64[0];
      case 2: f64[0] = def; f64b[4] = this.RC(); f64b[5] = this.RC(); for (let i = 0; i < 4; i++) f64b[i] = this.RC(); return f64[0];
      default: return this.RD();
    }
  }
  BD3() { return { x: this.BD(), y: this.BD(), z: this.BD() }; }
  RD3() { return { x: this.RD(), y: this.RD(), z: this.RD() }; }
  BE() { if (this.B()) return { x: 0, y: 0, z: 1 }; return this.BD3(); }
  BT() { return this.B() ? 0 : this.BD(); }
  OT() { switch (this.BB()) { case 0: return this.RC(); case 1: return this.RC() + 0x1F0; default: return this.RSu(); } }
  /** Handle reference: returns { code, value, abs } where abs resolves relative codes against `ref`. */
  H(ref = 0) {
    const b = this.RC(), code = b >> 4, n = b & 15;
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + this.RC();
    let abs = v;
    if (code === 6) abs = ref + 1; else if (code === 8) abs = ref - 1;
    else if (code === 0xA) abs = ref + v; else if (code === 0xC) abs = ref - v;
    return { code, value: v, abs, n };
  }
  TU() {
    const n = this.BS() & 0xFFFF;
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.RSu());
    return s.replace(/\0+$/, '');
  }
  T() { const n = this.BS(); if (n <= 0) return ''; return String.fromCharCode(...this.bytes(n)).replace(/\0+$/, ''); }
  TV() { return this.version >= 21 ? (this.str || this).TU() : this.T(); }
  /** CMC colour (R2004+): BS index, BL rgb word, RC flags, optional names. */
  CMC() {
    const index = this.BS(), rgb = this.BL() >>> 0, flags = this.RC();
    const c = { index, rgb };
    if (flags & 1) c.name = this.TV();
    if (flags & 2) c.book = this.TV();
    return c;
  }
  ENC() {
    const v = this.BS() & 0xFFFF;
    const c = { index: v & 0x1FF };
    if (v & 0x8000) { c.rgb = this.BL() >>> 0; if (v & 0x4000) c.hasBook = true; }
    if (v & 0x2000) c.transparency = this.BL() >>> 0;
    return c;
  }
}

/** Byte-level modular numbers (2.6, 2.7). Each returns [value, nextPos]. */
export function readMC(b, pos) {
  let v = 0, shift = 0;
  for (;;) {
    const byte = b[pos++];
    if (byte & 0x80) { v += (byte & 0x7F) * 2 ** shift; shift += 7; continue; }
    v += (byte & 0x3F) * 2 ** shift;
    return [byte & 0x40 ? -v : v, pos];
  }
}
export function readMCu(b, pos) {
  let v = 0, shift = 0, byte;
  do { byte = b[pos++]; v += (byte & 0x7F) * 2 ** shift; shift += 7; } while (byte & 0x80);
  return [v, pos];
}
export function readMS(b, pos) {
  let v = 0, shift = 0, w;
  do { w = b[pos] | (b[pos + 1] << 8); pos += 2; v += (w & 0x7FFF) * 2 ** shift; shift += 15; } while (w & 0x8000);
  return [v, pos];
}

/** R2007+ string stream that ends at `endbit` (ODA spec 20.1). Returns {start,end} in bits or null. */
export function stringStream(buf, endbit, minBit = 0) {
  const t = new BitReader(buf, { start: endbit - 1, end: endbit });
  if (!t.B()) return null;
  let p = endbit - 1 - 16;
  if (p < minBit) return null;
  t.pos = p; t.end = p + 16;
  let size = t.RSu();
  if (size & 0x8000) {
    p -= 16; t.pos = p; t.end = p + 16;
    size = (size & 0x7FFF) | (t.RSu() << 15);
  }
  if (p - size < minBit) return null;
  return { start: p - size, end: p };
}
