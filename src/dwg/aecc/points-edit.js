// Editing COGO points in place: coordinates and raw descriptions in AECC_POINT_NODE, plus the entity's
// display cache moved by the same offset so the drawing looks right before Civil 3D regenerates it.

import { BitWriter } from '../bitwriter.js';
import { rebuildObject, objectStrings } from '../edit.js';
import { readPointDatabase, readCogoPointEntity, NO_ELEVATION } from './points.js';
import { graphicsBytes } from '../graphics.js';
import { BitReader } from '../bits.js';
import { objectBytes } from '../write.js';

/**
 * editPoints(dwg, edits) → Map(handle → stored bytes) for writeDwg({ replace }).
 * edits: [{ number, easting?, northing?, elevation? (null = none), rawDescription? }]
 *
 * A raw description can be changed only where the point database stores the point's own string
 * (rawDescriptions entry with bit 31 of its id set). Strings carry a string id shared by points with
 * the same text; an edited string gets a fresh id (one above the highest id in the point database)
 * unless it matches another point's text, whose id it then reuses. Inferred: needs a Civil 3D check.
 */
export function editPoints(dwg, edits) {
  const node = [...dwg.objects.values()].find((x) => x.type === 'AECC_POINT_NODE');
  const db = readPointDatabase(node, dwg.ver);
  if (!db.tables.rawDescriptions && edits.some((e) => e.rawDescription !== undefined)) throw new Error('point database descriptions not decoded; cannot edit them');
  const byNum = new Map(db.points.map((p) => [p.number, p]));
  const splices = [];
  let strings = null;
  const out = new Map();
  // string-stream order: header string, then descFormats strings, then rawDescriptions strings
  const inline = (rows) => rows.filter((x) => x.text !== null);
  const fmts = inline(db.tables.descFormats || []), raws = db.tables.rawDescriptions || [];
  const rawIndex = new Map(); let k = 1 + fmts.length;
  for (const x of raws) if (x.text !== null) rawIndex.set(x.number, k++);
  const idOf = new Map(raws.filter((x) => x.text !== null).map((x) => [x.text, x.id]));
  let nextId = Math.max(0, ...[...fmts, ...raws].map((x) => x.id)) + 1;
  for (const e of edits) {
    const p = byNum.get(e.number);
    if (!p) throw new Error(`no point ${e.number}`);
    const r = new BitReader(node.buf, { start: node.bits.dataStart + p.bit, end: node.bits.dataEnd });
    r.BL();
    const from = r.pos;
    r.BD(); r.BD(); r.BD();
    const to = r.pos;
    const w = new BitWriter(32);
    const E = e.easting ?? p.easting, N = e.northing ?? p.northing;
    const Z = e.elevation === null ? NO_ELEVATION : e.elevation ?? p.elevation;
    w.BD(E); w.BD(N); w.BD(Z);
    splices.push({ from, to, bits: w });
    if (e.rawDescription !== undefined) {
      const row = raws.find((x) => x.number === e.number);
      if (!row || row.text === null) throw new Error(`point ${e.number} has no stored description to replace`);
      strings ??= objectStrings(node);
      strings[rawIndex.get(e.number)] = e.rawDescription;
      let id = idOf.get(e.rawDescription);
      if (id === undefined) { id = nextId++; idOf.set(e.rawDescription, id); }
      if (id !== row.id) { const iw = new BitWriter(8); iw.BL((id | 0x80000000) | 0); splices.push({ from: row.idBits[0], to: row.idBits[1], bits: iw }); }
    }
    const ent = [...dwg.objects.values()].find((o) => o.type === 'AECC_COGO_POINT' && readCogoPointEntity(o, dwg.ver).number === e.number);
    const dz = (Z === NO_ELEVATION || p.elevation === NO_ELEVATION) ? 0 : Z - p.elevation;
    if (ent) out.set(ent.handle, moveGraphics(ent, E - p.easting, N - p.northing, dz));
  }
  out.set(node.handle, rebuildObject(node, { splices, strings: strings || undefined }));
  return out;
}

/** Shift every coordinate in an entity's display cache (extents, circles, polylines, text positions). */
export function moveGraphics(o, dx, dy, dz) {
  const bytes = objectBytes(o);
  if (!o.common.graphicsBytes || (!dx && !dy && !dz)) return bytes;
  const g = graphicsBytes(o);
  const d = new DataView(g.buffer);
  const shift = (at) => { d.setFloat64(at, d.getFloat64(at, true) + dx, true); d.setFloat64(at + 8, d.getFloat64(at + 8, true) + dy, true); d.setFloat64(at + 16, d.getFloat64(at + 16, true) + dz, true); };
  const count = d.getUint32(4, true);
  let p = 8;
  for (let i = 0; i < count && p + 8 <= g.length; i++) {
    const size = d.getUint32(p, true), op = d.getUint32(p + 4, true), b = p + 8;
    if (op === 1) { shift(b); shift(b + 24); }
    else if (op === 2) shift(b);
    else if (op === 6 || op === 7 || op === 9) { const n = d.getUint32(b, true); for (let k = 0; k < n; k++) shift(b + 4 + k * 24); }
    else if (op === 8) { const n = d.getUint32(b, true) * d.getUint32(b + 4, true); for (let k = 0; k < n; k++) shift(b + 8 + k * 24); }
    else if (op === 10 || op === 11 || op === 36 || op === 37 || op === 38) shift(b);
    if (size < 8) break;
    p += size;
  }
  // write the shifted cache back over the same bits (its length is unchanged)
  const out = bytes.slice();
  const base = (o.common.graphicsStart - o.offset * 8);
  for (let i = 0; i < g.length; i++) for (let k = 0; k < 8; k++) {
    const bit = base + i * 8 + k, v = (g[i] >> (7 - k)) & 1;
    if (v) out[bit >> 3] |= 0x80 >> (bit & 7); else out[bit >> 3] &= ~(0x80 >> (bit & 7));
  }
  // the CRC covers size fields and data
  return recrc(out);
}

import { crc8 } from '../crc.js';
function recrc(a) {
  const c = crc8(0xC0C1, a, 0, a.length - 2);
  a[a.length - 2] = c & 0xFF; a[a.length - 1] = c >> 8;
  return a;
}
