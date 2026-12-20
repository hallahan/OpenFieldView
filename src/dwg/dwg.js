// DWG reader: classes (ch. 10), object map (ch. 23), object framing and common data (ch. 20).
// Objects are kept as raw bit ranges so undecoded custom classes (all of AECC) survive a round trip.

import { readContainer } from './container.js';
import { BitReader, readMC, readMCu, readMS, stringStream } from './bits.js';
import { crc8 } from './crc.js';

export const FIXED_TYPES = {
  1: 'TEXT', 2: 'ATTRIB', 3: 'ATTDEF', 4: 'BLOCK', 5: 'ENDBLK', 6: 'SEQEND', 7: 'INSERT', 8: 'MINSERT',
  10: 'VERTEX_2D', 11: 'VERTEX_3D', 12: 'VERTEX_MESH', 13: 'VERTEX_PFACE', 14: 'VERTEX_PFACE_FACE',
  15: 'POLYLINE_2D', 16: 'POLYLINE_3D', 17: 'ARC', 18: 'CIRCLE', 19: 'LINE', 20: 'DIMENSION_ORDINATE',
  21: 'DIMENSION_LINEAR', 22: 'DIMENSION_ALIGNED', 23: 'DIMENSION_ANG3PT', 24: 'DIMENSION_ANG2LN',
  25: 'DIMENSION_RADIUS', 26: 'DIMENSION_DIAMETER', 27: 'POINT', 28: '3DFACE', 29: 'POLYLINE_PFACE',
  30: 'POLYLINE_MESH', 31: 'SOLID', 32: 'TRACE', 33: 'SHAPE', 34: 'VIEWPORT', 35: 'ELLIPSE', 36: 'SPLINE',
  37: 'REGION', 38: '3DSOLID', 39: 'BODY', 40: 'RAY', 41: 'XLINE', 42: 'DICTIONARY', 43: 'OLEFRAME',
  44: 'MTEXT', 45: 'LEADER', 46: 'TOLERANCE', 47: 'MLINE', 48: 'BLOCK_CONTROL', 49: 'BLOCK_HEADER',
  50: 'LAYER_CONTROL', 51: 'LAYER', 52: 'STYLE_CONTROL', 53: 'STYLE', 56: 'LTYPE_CONTROL', 57: 'LTYPE',
  60: 'VIEW_CONTROL', 61: 'VIEW', 62: 'UCS_CONTROL', 63: 'UCS', 64: 'VPORT_CONTROL', 65: 'VPORT',
  66: 'APPID_CONTROL', 67: 'APPID', 68: 'DIMSTYLE_CONTROL', 69: 'DIMSTYLE', 70: 'VPENT_CONTROL',
  71: 'VPENT_HEADER', 72: 'GROUP', 73: 'MLINESTYLE', 74: 'OLE2FRAME', 75: 'DUMMY', 76: 'LONG_TRANSACTION',
  77: 'LWPOLYLINE', 78: 'HATCH', 79: 'XRECORD', 80: 'ACDBPLACEHOLDER', 81: 'VBA_PROJECT', 82: 'LAYOUT',
  0x1F2: 'ACAD_PROXY_ENTITY', 0x1F3: 'ACAD_PROXY_OBJECT',
};
const ENTITY_FIXED = new Set([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
  28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 43, 44, 45, 46, 47, 74, 77, 78, 0x1F2]);

export const hex = (n) => n.toString(16).toUpperCase();

/** Open a DWG. Returns { version, ver, container, classes, classByNum, map, objects: Map(handle → obj) }. */
export function openDwg(bytes, { decodeAll = true } = {}) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  const container = readContainer(bytes);
  const ver = container.ver;
  const dwg = { version: container.version, ver, container, notes: container.notes, classes: [], classByNum: new Map(), map: new Map(), objects: new Map() };
  dwg.classes = readClasses(container.sections['AcDb:Classes'], dwg);
  for (const k of dwg.classes) dwg.classByNum.set(k.num, k);
  dwg.map = readObjectMap(container.sections['AcDb:Handles'], dwg);
  const objs = container.sections['AcDb:AcDbObjects'];
  if (decodeAll) {
    for (const [handle, off] of dwg.map) {
      try {
        const o = frameObject(objs, off, dwg);
        if (o.handle !== handle) dwg.notes.push(`map entry ${hex(handle)} points at object ${hex(o.handle)}`);
        dwg.objects.set(handle, o);
      } catch (e) { dwg.notes.push(`object ${hex(handle)}: ${e.message}`); }
    }
  }
  return dwg;
}

function sectionDataStart(sec, dwg) {
  const d = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
  const size = d.getUint32(16, true);
  const ok = (p) => p + size + 2 <= sec.length && crc8(0xC0C1, sec, 16, p + size) === d.getUint16(p + size, true);
  const rule = dwg.ver >= 32 || (dwg.ver >= 24 && dwg.container.fileHeader.maintenance > 3) ? 24 : 20;
  if (ok(rule)) return { p: rule, size };
  const other = rule === 24 ? 20 : 24;
  if (ok(other)) return { p: other, size };
  dwg.notes.push('section CRC mismatch');
  return { p: rule, size };
}

/** ch. 10 classes. R2007+: data begins with an RL bit size, strings live in the string stream. */
export function readClasses(sec, dwg) {
  const ver = dwg.ver;
  const { p, size } = sectionDataStart(sec, dwg);
  const dataEnd = p + size;
  let r;
  if (ver >= 21) {
    const bits = new DataView(sec.buffer, sec.byteOffset).getUint32(p, true);
    const endbit = p * 8 + bits;
    r = new BitReader(sec, { start: (p + 4) * 8, end: endbit, version: ver });
    const ss = stringStream(sec, endbit, (p + 4) * 8);
    if (ss) { r.str = new BitReader(sec, { start: ss.start, end: ss.end, version: ver }); r.end = ss.start; }
  } else r = new BitReader(sec, { start: p * 8, end: dataEnd * 8, version: ver });
  const maxNum = r.BS(); r.RC(); r.RC(); r.B();
  const out = [];
  while (r.left() > 40) {
    const at = r.pos;
    try {
    const k = { num: r.BS(), proxyFlags: r.BS(), appName: r.TV(), cppName: r.TV(), dxfName: r.TV(), wasZombie: !!r.B(), itemClass: r.BS() };
    k.isEntity = k.itemClass === 0x1F2;
    k.instanceCount = r.BL(); k.dwgVersion = r.BL(); k.maintVersion = r.BL(); k.u1 = r.BL(); k.u2 = r.BL();
    out.push(k);
    if (k.num >= maxNum) break;
    } catch (e) { dwg.notes.push(`classes: stopped at bit ${at} after ${out.length} classes (last ${out.at(-1)?.dxfName}): ${e.message}`); break; }
  }
  dwg.classMax = maxNum;
  return out;
}

/** ch. 23 object map: pages of (MCu handle delta, MC offset delta), big-endian size and CRC. */
export function readObjectMap(sec, dwg) {
  const map = new Map();
  let p = 0;
  while (p + 2 <= sec.length) {
    const size = (sec[p] << 8) | sec[p + 1];
    if (size <= 2) break;
    const end = p + size;
    if (crc8(0xC0C1, sec, p, end) !== ((sec[end] << 8) | sec[end + 1])) dwg.notes.push('object map page CRC mismatch');
    let q = p + 2, h = 0, loc = 0, v;
    while (q < end) {
      [v, q] = readMCu(sec, q); h += v;
      [v, q] = readMC(sec, q); loc += v;
      map.set(h, loc);
    }
    p = end + 2;
  }
  return map;
}

/**
 * Frame one object (20.1) and decode its common part. Bit positions are absolute within the
 * AcDbObjects section buffer. Fields:
 *   handle, typeNum, type (DXF name), className, isEntity, size, hsize,
 *   bits: { objStart, dataStart (after common data), dataEnd (start of string stream or handle stream),
 *           strStart, strEnd, handleStart (= endbit), objEnd },
 *   common: { eed, nreact, noXdic, ... }, handles: { owner, reactors, xdic, ... }, handleStreamPos
 */
export function frameObject(buf, offset, dwg) {
  const ver = dwg.ver;
  let [size, p] = readMS(buf, offset);
  let hsize = 0;
  if (ver >= 24) [hsize, p] = readMCu(buf, p);
  const objStart = p * 8, objEnd = (p + size) * 8;
  if (p + size > buf.length) throw new RangeError('object runs past section end');
  const r = new BitReader(buf, { start: objStart, end: objEnd, version: ver });
  const typeNum = r.OT();
  let endbit = ver >= 24 ? objEnd - hsize : objStart + r.RL();
  const h0 = r.H();
  const o = { offset, handle: h0.value, typeNum, size, hsize, isEntity: false, common: {}, handles: {} };
  o.crcOk = crc8(0xC0C1, buf, offset, p + size) === (buf[p + size] | (buf[p + size + 1] << 8));
  o.common.eed = readEED(r, ver);
  let cls = null;
  if (typeNum >= 500) {
    cls = dwg.classByNum.get(typeNum);
    o.type = cls ? cls.dxfName : `CLASS_${typeNum}`;
    o.className = cls ? cls.cppName : '';
    o.isEntity = cls ? cls.isEntity : false;
  } else { o.type = FIXED_TYPES[typeNum] || `TYPE_${typeNum}`; o.isEntity = ENTITY_FIXED.has(typeNum); }
  const c = o.common;
  if (o.isEntity) {
    if (r.B()) { const n = ver >= 24 ? r.BLL() : r.RL(); c.graphicsStart = r.pos; c.graphicsBytes = n; r.pos += n * 8; }
    c.entmode = r.BB(); c.nreact = r.BL(); c.noXdic = r.B();
    if (ver >= 27) c.hasDs = r.B();
    c.color = r.ENC(); c.ltscale = r.BD(); c.ltflags = r.BB(); c.psflags = r.BB();
    if (ver >= 21) { c.matflags = r.BB(); c.shadow = r.RC(); }
    if (ver >= 24) { c.vsFull = r.B(); c.vsFace = r.B(); c.vsEdge = r.B(); }
    c.invisible = r.BS(); c.lineweight = r.RC();
  } else {
    c.nreact = r.BL(); c.noXdic = r.B();
    if (ver >= 27) c.hasDs = r.B();
  }
  const dataStart = r.pos;
  let dataEnd = endbit, strStart = null, strEnd = null;
  if (ver >= 21) {
    const ss = stringStream(buf, endbit, objStart);
    if (ss) { strStart = ss.start; strEnd = ss.end; dataEnd = ss.start; }
    else dataEnd = endbit - 1; // the "has strings" bit is still there
  }
  o.bits = { objStart, dataStart, dataEnd, strStart, strEnd, handleStart: endbit, objEnd };
  const h = new BitReader(buf, { start: endbit, end: objEnd, version: ver });
  const ref = o.handle, H = o.handles;
  try {
    if (o.isEntity) {
      if (c.entmode === 0) H.owner = h.H(ref);
      if (c.nreact) { H.reactors = []; for (let i = 0; i < c.nreact; i++) H.reactors.push(h.H(ref)); }
      if (!c.noXdic) H.xdic = h.H(ref);
      if (c.color.hasBook) H.colorBook = h.H(ref);
      H.layer = h.H(ref);
      if (c.ltflags === 3) H.ltype = h.H(ref);
      if (ver >= 21 && c.matflags === 3) H.material = h.H(ref);
      if (c.psflags === 3) H.plotstyle = h.H(ref);
      if (ver >= 24) { if (c.vsFull) H.vsFull = h.H(ref); if (c.vsFace) H.vsFace = h.H(ref); if (c.vsEdge) H.vsEdge = h.H(ref); }
    } else {
      H.owner = h.H(ref);
      if (c.nreact) { H.reactors = []; for (let i = 0; i < c.nreact; i++) H.reactors.push(h.H(ref)); }
      if (!c.noXdic) H.xdic = h.H(ref);
    }
  } catch (e) { o.handleError = e.message; }
  o.handleStreamPos = h.pos;
  o.buf = buf;
  return o;
}

function readEED(r, ver) {
  const out = [];
  for (;;) {
    const size = r.BS();
    if (!size) break;
    const app = r.H();
    const start = r.pos;
    r.pos += size * 8;
    out.push({ app: app.value, start, size });
    if (out.length > 10000) break;
  }
  return out;
}

/** A reader positioned at an object's own data (after the common part), with its string stream attached. */
export function dataReader(o, ver) {
  const r = new BitReader(o.buf, { start: o.bits.dataStart, end: o.bits.dataEnd, version: ver });
  if (o.bits.strStart !== null) r.str = new BitReader(o.buf, { start: o.bits.strStart, end: o.bits.strEnd, version: ver });
  return r;
}
/** A reader on an object's handle stream after the common handles. */
export function handleReader(o, ver) {
  return new BitReader(o.buf, { start: o.handleStreamPos, end: o.bits.objEnd, version: ver });
}
/** All handle references remaining in the handle stream (stops at padding). */
export function restHandles(o, ver) {
  const h = handleReader(o, ver), out = [];
  while (h.left() >= 8) { try { out.push(h.H(o.handle)); } catch { break; } }
  return out;
}
/** Copy an arbitrary bit range into a byte-aligned buffer (for diffing and hexdumps). */
export function sliceBits(buf, from, to) {
  const n = to - from, out = new Uint8Array(Math.ceil(n / 8));
  const r = new BitReader(buf, { start: from, end: to });
  for (let i = 0; i < n; i++) if (r.B()) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}
