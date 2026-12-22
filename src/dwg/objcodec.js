// Whole-object codec for R2010+ (AC1024, AC1027, AC1032): common object/entity data, type data
// (from a schema in types.js), string stream and handle stream. decodeObject followed by
// encodeObject gives the stored bytes back bit for bit; tests check that on AutoCAD-saved files.

import { BitReader, stringStream } from './bits.js';
import { BitWriter } from './bitwriter.js';
import { frameBytes } from './write.js';
import { readSchema, writeSchema, writeENC } from './schema.js';
import { SCHEMAS, TYPE_NUMS } from './types.js';

/** Decode an object framed by dwg.js (o from dwg.objects). Returns a plain record or null if its type has no schema. */
export function decodeObject(o, dwg, { schemaFor = SCHEMAS } = {}) {
  const ver = dwg.ver;
  if (ver < 24) throw new Error('decodeObject: R2010+ only');
  const schema = schemaFor[o.type];
  if (!schema) return null;
  const b = o.bits;
  const r = new BitReader(o.buf, { start: b.objStart, end: b.dataEnd, version: ver });
  r.OT(); r.H();
  const rec = { type: o.type, typeNum: o.typeNum, handle: o.handle, eed: [] };
  for (;;) {
    const size = r.BS();
    if (!size) break;
    const h = r.H();
    rec.eed.push({ app: { code: h.code, value: h.value }, bytes: r.bytes(size) });
  }
  if (o.isEntity) {
    rec.graphics = r.B() ? r.bytes(r.BLL()) : null;
    rec.entmode = r.BB(); rec.nreact = r.BL(); rec.noXdic = r.B();
    if (ver >= 27) rec.hasDs = r.B();
    rec.color = r.ENC(); rec.ltscale = r.BD(); rec.ltflags = r.BB(); rec.psflags = r.BB();
    rec.matflags = r.BB(); rec.shadow = r.RC();
    rec.vsFull = r.B(); rec.vsFace = r.B(); rec.vsEdge = r.B();
    rec.invisible = r.BS(); rec.lineweight = r.RC();
  } else {
    rec.nreact = r.BL(); rec.noXdic = r.B();
    if (ver >= 27) rec.hasDs = r.B();
  }
  const s = b.strStart !== null ? new BitReader(o.buf, { start: b.strStart, end: b.strEnd, version: ver }) : new BitReader(o.buf, { start: 0, end: 0, version: ver });
  const h = new BitReader(o.buf, { start: b.handleStart, end: b.objEnd, version: ver });
  const ctx = { r, s, h, ver, ref: o.handle };
  // common handles
  const H = () => { const x = h.H(o.handle); return { code: x.code, value: x.value }; };
  if (o.isEntity) {
    if (rec.entmode === 0) rec.owner = H();
    rec.reactors = []; for (let i = 0; i < rec.nreact; i++) rec.reactors.push(H());
    if (!rec.noXdic) rec.xdic = H();
    if (rec.color.hasBook) rec.colorBook = H();
    rec.layer = H();
    if (rec.ltflags === 3) rec.ltype = H();
    if (rec.matflags === 3) rec.material = H();
    if (rec.psflags === 3) rec.plotstyle = H();
    if (rec.vsFull) rec.vsFullH = H(); if (rec.vsFace) rec.vsFaceH = H(); if (rec.vsEdge) rec.vsEdgeH = H();
  } else {
    rec.owner = H();
    rec.reactors = []; for (let i = 0; i < rec.nreact; i++) rec.reactors.push(H());
    if (!rec.noXdic) rec.xdic = H();
  }
  rec.data = readSchema(schema, ctx, {});
  rec.left = { main: r.left(), str: s.left(), handles: h.left() };
  if (h.left() > 0 && h.left() < 8) { rec.hpad = []; while (h.left()) rec.hpad.push(h.B()); }
  return rec;
}

/** Encode a record (as from decodeObject, or built by hand) into stored object bytes. */
export function encodeObject(rec, ver = 32, { schemaFor = SCHEMAS } = {}) {
  const schema = schemaFor[rec.type];
  if (!schema) throw new Error(`encodeObject: no schema for ${rec.type}`);
  const typeNum = rec.typeNum ?? TYPE_NUMS[rec.type];
  if (typeNum === undefined) throw new Error(`encodeObject: no type number for ${rec.type}`);
  const w = new BitWriter(512), sw = new BitWriter(128), hw = new BitWriter(128);
  const isEntity = rec.isEntity ?? ENTITY_TYPES.has(rec.type);
  w.OT(typeNum); w.H(0, rec.handle);
  for (const e of rec.eed || []) { w.BS(e.bytes.length); w.H(e.app.code, e.app.value); for (const x of e.bytes) w.RC(x); }
  w.BS(0);
  const reactors = rec.reactors || [];
  const noXdic = rec.noXdic ?? (rec.xdic ? 0 : 1);
  if (isEntity) {
    if (rec.graphics) { w.B(1); w.BLL(rec.graphics.length); for (const x of rec.graphics) w.RC(x); } else w.B(0);
    w.BB(rec.entmode ?? 0); w.BL(reactors.length); w.B(noXdic);
    if (ver >= 27) w.B(rec.hasDs ?? 0);
    writeENC(w, rec.color || { index: 256 }); w.BD(rec.ltscale ?? 1); w.BB(rec.ltflags ?? 0); w.BB(rec.psflags ?? 0);
    w.BB(rec.matflags ?? 0); w.RC(rec.shadow ?? 0);
    w.B(rec.vsFull ?? 0); w.B(rec.vsFace ?? 0); w.B(rec.vsEdge ?? 0);
    w.BS(rec.invisible ?? 0); w.RC(rec.lineweight ?? 29);
    const H = (x) => hw.H(x.code, x.value);
    if ((rec.entmode ?? 0) === 0) H(rec.owner);
    for (const x of reactors) H(x);
    if (!noXdic) H(rec.xdic);
    if (rec.color?.hasBook) H(rec.colorBook);
    H(rec.layer);
    if (rec.ltflags === 3) H(rec.ltype);
    if (rec.matflags === 3) H(rec.material);
    if (rec.psflags === 3) H(rec.plotstyle);
    if (rec.vsFull) H(rec.vsFullH); if (rec.vsFace) H(rec.vsFaceH); if (rec.vsEdge) H(rec.vsEdgeH);
  } else {
    w.BL(reactors.length); w.B(noXdic);
    if (ver >= 27) w.B(rec.hasDs ?? 0);
    hw.H(rec.owner.code, rec.owner.value);
    for (const x of reactors) hw.H(x.code, x.value);
    if (!noXdic) hw.H(rec.xdic.code, rec.xdic.value);
  }
  writeSchema(schema, { w, sw, hw, ver }, rec.data);
  if (rec.pad) for (const bit of rec.pad) w.B(bit); // unread bits kept from a decode (rare)
  if (sw.pos > 0 || rec.forceStrings) {
    w.copyBits(sw.buf, 0, sw.pos);
    const n = sw.pos;
    if (n < 0x8000) w.RS(n); else { w.RS(n >>> 15); w.RS((n & 0x7FFF) | 0x8000); }
    w.B(1);
  } else w.B(0);
  const dataBits = w.pos;
  w.copyBits(hw.buf, 0, hw.pos);
  if (rec.hpad) for (const bit of rec.hpad) w.B(bit);
  const body = w.result();
  return frameBytes(body, body.length * 8 - dataBits);
}

export const ENTITY_TYPES = new Set(['TEXT', 'ATTRIB', 'ATTDEF', 'BLOCK', 'ENDBLK', 'SEQEND', 'INSERT', 'ARC', 'CIRCLE', 'LINE',
  'POINT', 'VIEWPORT', 'ELLIPSE', 'MTEXT', 'LWPOLYLINE', 'HATCH', 'SOLID']);
