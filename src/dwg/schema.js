// A small schema interpreter: one field list both decodes and encodes a record, so the writer is the
// exact mirror of the reader. Values go to three streams the way R2007+ DWG stores them:
// main data (numbers), string stream (TV) and handle stream (H). Before R2007 strings are inline.
//
// A schema is an array of steps:
//   ['BD', 'name']                 one value (codes: B BB B3 BS BL BLL BD RC RS RL RD 2RD 3RD 2BD 3BD BE BT TV CMC ENC H DD 2DD)
//   ['DD', 'name', (o) => default] DD with its default taken from earlier fields
//   ['H', 'name']                  one handle {code, value} (handle stream)
//   ['H*', 'name', (o) => count]   an array of handles
//   ['RC*', 'name', (o) => count]  raw bytes
//   { if: (o, ctx) => bool, then: [...], else: [...] }
//   { loop: (o) => count, as: 'name', fields: [...] }   an array of records
//   { custom: { read(ctx, o), write(ctx, o) } }

import { BitReader } from './bits.js';
import { BitWriter } from './bitwriter.js';

const f64 = new Float64Array(1), f64b = new Uint8Array(f64.buffer);

/** Read streams: { r, s (string reader or null), h (handle reader), ver, ref (own handle) }. */
export function readSchema(schema, ctx, o = {}) {
  for (const st of schema) {
    if (Array.isArray(st)) {
      const [code, name, arg] = st;
      o[name] = readValue(code, ctx, o, arg);
    } else if (st.if) {
      const branch = st.if(o, ctx) ? st.then : st.else;
      if (branch) readSchema(branch, ctx, o);
    } else if (st.loop) {
      const n = st.loop(o, ctx), arr = [];
      for (let i = 0; i < n; i++) { const it = { $parent: o, $i: i }; readSchema(st.fields, ctx, it); delete it.$parent; delete it.$i; arr.push(it); }
      o[st.as] = arr;
    } else if (st.custom) st.custom.read(ctx, o);
  }
  return o;
}

/** Write streams: { w, sw (string writer or null before R2007), hw, ver }. */
export function writeSchema(schema, ctx, o) {
  for (const st of schema) {
    if (Array.isArray(st)) {
      const [code, name, arg] = st;
      writeValue(code, ctx, o, name, arg);
    } else if (st.if) {
      const branch = st.if(o, ctx) ? st.then : st.else;
      if (branch) writeSchema(branch, ctx, o);
    } else if (st.loop) {
      const arr = o[st.as] || [];
      const n = st.loop(o, ctx);
      if (n !== arr.length) throw new Error(`loop ${st.as}: count ${n} but ${arr.length} items`);
      for (const it of arr) { const v = Object.create(it); v.$parent = o; writeSchema(st.fields, ctx, v); }
    } else if (st.custom) st.custom.write(ctx, o);
  }
}

function readValue(code, ctx, o, arg) {
  const { r } = ctx;
  switch (code) {
    case 'B': return r.B();
    case 'BB': return r.BB();
    case 'B3': return r.B3();
    case 'BS': return r.BS();
    case 'BL': return r.BL();
    case 'BLL': return r.BLL();
    case 'BD': return r.BD();
    case 'RC': return r.RC();
    case 'RS': return r.RS();
    case 'RL': return r.RL();
    case 'RD': return r.RD();
    case '2RD': return { x: r.RD(), y: r.RD() };
    case '3RD': return { x: r.RD(), y: r.RD(), z: r.RD() };
    case '2BD': return { x: r.BD(), y: r.BD() };
    case '3BD': return r.BD3();
    case 'BE': return r.BE();
    case 'BT': return r.BT();
    case 'DD': return r.DD(arg(o));
    case '2DD': { const d = arg(o); const x = r.DD(d.x); return { x, y: r.DD(d.y) }; }
    case 'TV': {
      if (ctx.ver < 21) return r.T();
      const n = ctx.s.BS() & 0xFFFF; let t = '';
      for (let i = 0; i < n; i++) t += String.fromCharCode(ctx.s.RSu());
      if (t.endsWith('\0')) { o['$z_' + name] = true; t = t.replace(/\0+$/, ''); }
      return t;
    }
    case 'TU': return r.TU();
    case 'CMC': return readCMC(ctx);
    case 'ENC': return r.ENC();
    case 'H': { const h = ctx.h.H(ctx.ref); return { code: h.code, value: h.value }; }
    case 'H*': { const n = arg(o), a = []; for (let i = 0; i < n; i++) { const h = ctx.h.H(ctx.ref); a.push({ code: h.code, value: h.value }); } return a; }
    case 'RC*': return r.bytes(arg(o));
    default: throw new Error(`schema: unknown code ${code}`);
  }
}

function writeValue(code, ctx, o, name, arg) {
  const { w } = ctx;
  const v = o[name];
  const need = () => { if (v === undefined) throw new Error(`schema: missing field ${name}`); return v; };
  switch (code) {
    case 'B': return w.B(need() ? 1 : 0);
    case 'BB': return w.BB(need());
    case 'B3': { const x = need(); if (x === 0) w.B(0); else if (x === 2) { w.B(1); w.B(0); } else if (x === 6) { w.B(1); w.B(1); w.B(0); } else { w.B(1); w.B(1); w.B(1); } return; }
    case 'BS': return w.BS(need());
    case 'BL': return w.BL(need());
    case 'BLL': return w.BLL(need());
    case 'BD': return w.BD(need());
    case 'RC': return w.RC(need());
    case 'RS': return w.RS(need());
    case 'RL': return w.RL(need());
    case 'RD': return w.RD(need());
    case '2RD': { const p = need(); w.RD(p.x); w.RD(p.y); return; }
    case '3RD': { const p = need(); w.RD(p.x); w.RD(p.y); w.RD(p.z); return; }
    case '2BD': { const p = need(); w.BD(p.x); w.BD(p.y); return; }
    case '3BD': { const p = need(); w.BD(p.x); w.BD(p.y); w.BD(p.z); return; }
    case 'BE': { const p = need(); if (p.x === 0 && p.y === 0 && p.z === 1) w.B(1); else { w.B(0); w.BD(p.x); w.BD(p.y); w.BD(p.z); } return; }
    case 'BT': { const t = need(); if (t === 0) w.B(1); else { w.B(0); w.BD(t); } return; }
    case 'DD': return writeDD(w, need(), arg(o));
    case '2DD': { const p = need(), d = arg(o); writeDD(w, p.x, d.x); writeDD(w, p.y, d.y); return; }
    case 'TV': {
      const s = need();
      if (ctx.ver < 21) { writeT(w, s); return; }
      const t = o['$z_' + name] ? s + '\0' : s;
      ctx.sw.BS(t.length); for (let i = 0; i < t.length; i++) ctx.sw.RS(t.charCodeAt(i));
      return;
    }
    case 'TU': return w.TU(need());
    case 'CMC': return writeCMC(ctx, need());
    case 'ENC': return writeENC(w, need());
    case 'H': { const h = need(); ctx.hw.H(h.code, h.value); return; }
    case 'H*': { const a = need(); if (a.length !== arg(o)) throw new Error(`schema: ${name} has ${a.length} handles, count says ${arg(o)}`); for (const h of a) ctx.hw.H(h.code, h.value); return; }
    case 'RC*': { const a = need(); if (a.length !== arg(o)) throw new Error(`schema: ${name} length`); for (const b of a) w.RC(b); return; }
    default: throw new Error(`schema: unknown code ${code}`);
  }
}

function writeT(w, s) { if (!s.length) { w.BS(0); return; } w.BS(s.length + 1); for (let i = 0; i < s.length; i++) w.RC(s.charCodeAt(i)); w.RC(0); }

/** DD (2.9): code 0 = default, 1 = 4 low bytes replaced, 2 = bytes 4,5 and 0-3 replaced, 3 = full RD. */
export function writeDD(w, v, def) {
  f64[0] = def; const d = f64b.slice();
  f64[0] = v; const b = f64b.slice();
  let same = true; for (let i = 0; i < 8; i++) if (b[i] !== d[i]) same = false;
  if (same) { w.BB(0); return; }
  if (b[4] === d[4] && b[5] === d[5] && b[6] === d[6] && b[7] === d[7]) { w.BB(1); for (let i = 0; i < 4; i++) w.RC(b[i]); return; }
  if (b[6] === d[6] && b[7] === d[7]) { w.BB(2); w.RC(b[4]); w.RC(b[5]); for (let i = 0; i < 4; i++) w.RC(b[i]); return; }
  w.BB(3); for (let i = 0; i < 8; i++) w.RC(b[i]);
}

function readCMC(ctx) {
  const { r } = ctx;
  if (ctx.ver < 18) return { index: r.BS() };
  const index = r.BS(), rgb = r.BL() >>> 0, flags = r.RC();
  const c = { index, rgb, flags };
  if (flags & 1) c.name = ctx.ver >= 21 ? ctx.s.TU() : r.T();
  if (flags & 2) c.book = ctx.ver >= 21 ? ctx.s.TU() : r.T();
  return c;
}
function writeCMC(ctx, c) {
  const { w } = ctx;
  if (ctx.ver < 18) { w.BS(c.index); return; }
  w.BS(c.index ?? 0); w.BL(c.rgb ?? 0); const flags = c.flags ?? ((c.name ? 1 : 0) | (c.book ? 2 : 0)); w.RC(flags);
  const tv = (s) => (ctx.ver >= 21 ? ctx.sw.TU(s) : writeT(w, s));
  if (flags & 1) tv(c.name || ''); if (flags & 2) tv(c.book || '');
}
/** ENC (R2004+ entity color): BS index | flags, then rgb BL if 0x8000, transparency BL if 0x2000. */
export function writeENC(w, c) {
  let v = c.index & 0x1FF;
  if (c.rgb !== undefined) v |= 0x8000;
  if (c.hasBook) v |= 0x4000;
  if (c.transparency !== undefined) v |= 0x2000;
  w.BS(v);
  if (v & 0x8000) w.BL(c.rgb);
  if (v & 0x2000) w.BL(c.transparency);
}

/** A color by ACI index (1-255, 0 = ByBlock, 256 = ByLayer) or true color {r,g,b}. */
export function color(c) {
  if (c === undefined || c === null || c === 'bylayer') return { index: 256 };
  if (c === 'byblock') return { index: 0 };
  if (typeof c === 'number') return { index: c };
  return { index: 0, rgb: (0xC2000000 | (c.r << 16) | (c.g << 8) | c.b) >>> 0 };
}

export { BitReader, BitWriter };
