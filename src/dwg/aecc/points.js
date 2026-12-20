// COGO points. An AECC_COGO_POINT entity holds only its point number; everything else about a point lives
// in the drawing's single AECC_POINT_NODE (AeccDbPointsNode), the point database. Layout found by
// experiment on Civil 3D AC1032 files (see the specification for evidence and status of each field):
//
//   AECC_COGO_POINT data:  BS version (1214), BL point number
//   AECC_POINT_NODE data:
//     header   BS version (1214), BL 34, BL 0, BL 0, B 0, B 1, B 0, BL count, TV (empty)
//     count ×  BL 1, BD easting, BD northing, BD elevation (-1e20 = none), BL point number, BS flags
//     then sparse per-point tables, each BL n followed by n entries keyed by point number:
//       pointStyles        BL number                      + one handle (point style) in the handle stream
//       labelStyles        BL number                      + one handle (label style) in the handle stream
//       descFormats        BL number, BL id, TV format    (description-key format such as "$*")
//       (2 tables)         always empty so far
//       rawDescriptions    BL number, BL id, TV raw       (TV present only when id has bit 31 set)
//       (3 tables)         always empty so far
//       markerRotations    BL number, BD radians
//       propertyNames      BL id, BL 0, TV "<32 hex digits><name>"   (user-defined property names, Inferred)
//       (3 tables)         always empty so far
//       labelOffsets       BL number, BL 1, BL 63, BD dx, BD dy, BD dz
//                          (dragged label grip from the point, WCS units; the grip is the label's
//                          middle left, a gap of composed gap / drawing scale left of the mask)
//       (2 tables)         always empty so far
//       labelRotations     BL number, BD radians
//
// A table that is empty in every sample so far has no known entry layout: when one is not empty the
// reader stops there and reports tailComplete = false, keeping what it decoded before it.

import { dataReader, handleReader } from '../dwg.js';
import { readLabelStyle } from './styles.js';

/** Civil 3D's "no elevation" value. */
export const NO_ELEVATION = -1e20;

export function readCogoPointEntity(o, ver) {
  const r = dataReader(o, ver);
  return { handle: o.handle, version: r.BS(), number: r.BL(), extraBits: r.left(), layer: o.handles.layer?.abs };
}

const HAS_STRING = 0x80000000;
// idBits: absolute bit range of the id field, for editors.
const stringEntry = (r) => {
  const number = r.BL(), from = r.pos, id = r.BL() >>> 0, idBits = [from, r.pos];
  return { number, id: id & ~HAS_STRING >>> 0, text: id & HAS_STRING ? r.TV() : null, idBits };
};
// Tail tables in file order. `null` marks a table seen only empty.
const TAIL = [
  ['pointStyles', (r) => ({ number: r.BL() }), 'handle'],
  ['labelStyles', (r) => ({ number: r.BL() }), 'handle'],
  ['descFormats', stringEntry],
  null, null,
  ['rawDescriptions', stringEntry],
  null, null, null,
  ['markerRotations', (r) => ({ number: r.BL(), angle: r.BD() })],
  ['propertyNames', (r) => {
    const id = r.BL() >>> 0, value = r.BL(), text = id & HAS_STRING ? r.TV() : null;
    return { id: id & ~HAS_STRING >>> 0, value, text, guid: text?.slice(0, 32), name: text?.slice(32) };
  }],
  null, null, null,
  ['labelOffsets', (r) => ({ number: r.BL(), a: r.BL(), b: r.BL(), dx: r.BD(), dy: r.BD(), dz: r.BD() })],
  null, null,
  ['labelRotations', (r) => ({ number: r.BL(), angle: r.BD() })],
];

export function readPointDatabase(o, ver) {
  const r = dataReader(o, ver);
  const header = { version: r.BS(), a: r.BL(), b: r.BL(), c: r.BL(), flags: [r.B(), r.B(), r.B()] };
  header.count = r.BL();
  header.text = r.TV();
  const points = [];
  for (let i = 0; i < header.count; i++) {
    const bit = r.pos - o.bits.dataStart;
    const lead = r.BL();
    const easting = r.BD(), northing = r.BD(), elevation = r.BD();
    const number = r.BL();
    const flags = r.BS();
    points.push({ bit, lead, number, easting, northing, elevation, flags });
  }
  header.recordsEnd = r.pos - o.bits.dataStart;

  const tables = {}, h = handleReader(o, ver);
  let tailComplete = true, stoppedAt = null;
  for (let t = 0; t < TAIL.length; t++) {
    const at = r.pos - o.bits.dataStart;
    const n = r.BL();
    if (!TAIL[t]) { if (n) { tailComplete = false; stoppedAt = { table: t, bit: at, count: n }; break; } continue; }
    const [name, entry, handle] = TAIL[t];
    const rows = [];
    for (let i = 0; i < n; i++) {
      const row = entry(r);
      if (handle) row.handle = h.H(o.handle).abs;
      rows.push(row);
    }
    tables[name] = rows;
  }
  header.tailEnd = r.pos - o.bits.dataStart;
  header.trailingBits = r.left();
  return { header, points, tables, tailComplete, stoppedAt, reader: r };
}

/** Full description from a description-key format: $* whole raw text, $+ text after the code, $n nth word. */
export function expandDescription(format, raw) {
  if (format == null) return raw;
  const words = raw.split(' ');
  return format.replace(/\$(\*|\+|\$|\d)/g, (m, k) => {
    if (k === '*') return raw;
    if (k === '+') return words.slice(1).join(' ');
    if (k === '$') return '$';
    return words[+k] ?? '';
  });
}

/**
 * Name of a style or layer: the first string of its string stream. A style with no name of its own
 * is a per-object child of the style that owns it (Seen for label styles), so the owner's name is used.
 */
function styleName(dwg, handle, depth = 0) {
  const o = handle && dwg.objects.get(handle);
  if (!o || o.bits.strStart === null) return undefined;
  let n;
  try { n = dataReader(o, dwg.ver).str.TU(); } catch { return undefined; }
  const owner = o.handles.owner?.abs, parent = owner && dwg.objects.get(owner);
  if (!n && depth < 4 && parent?.type === o.type) return styleName(dwg, owner, depth + 1);
  return n;
}

/**
 * All COGO points of a drawing, with what the point database says about each:
 * { number, easting, northing, elevation (null when none), rawDescription, fullDescription,
 *   descriptionFormat, pointStyle, labelStyle (handles), pointStyleName, labelStyleName,
 *   labelOrientation ('object' | 'view' | 'world') and labelDraggedDisplay ('as composed' | 'stacked text'),
 *   both from the label style,
 *   markerRotation, labelRotation (radians), labelOffset {dx, dy, dz}, handle, layer, layerName }
 * Fields a point does not override are left undefined (Civil 3D then uses the point group's setting).
 */
export function cogoPoints(dwg) {
  const node = [...dwg.objects.values()].find((x) => x.type === 'AECC_POINT_NODE');
  if (!node) return [];
  const db = readPointDatabase(node, dwg.ver);
  const ent = new Map();
  for (const o of dwg.objects.values()) if (o.type === 'AECC_COGO_POINT') { const e = readCogoPointEntity(o, dwg.ver); ent.set(e.number, e); }
  const by = (name) => new Map((db.tables[name] || []).map((x) => [x.number, x]));
  const ps = by('pointStyles'), ls = by('labelStyles'), fm = by('descFormats'), rd = by('rawDescriptions');
  const mr = by('markerRotations'), lo = by('labelOffsets'), lr = by('labelRotations');
  const names = new Map(), labelStyles = new Map();
  const labelStyle = (h) => { if (h && !labelStyles.has(h)) labelStyles.set(h, readLabelStyle(dwg, h)); return h ? labelStyles.get(h) : undefined; };
  const name = (h) => { if (h && !names.has(h)) names.set(h, styleName(dwg, h)); return h ? names.get(h) : undefined; };
  return db.points.map((p) => {
    const raw = rd.get(p.number), fmt = fm.get(p.number);
    const rawDescription = raw?.text ?? '';
    const off = lo.get(p.number);
    return {
      ...p,
      elevation: p.elevation <= NO_ELEVATION / 10 ? null : p.elevation,
      rawDescription,
      descriptionStored: raw ? raw.text !== null : false,
      descriptionFormat: fmt?.text ?? undefined,
      fullDescription: expandDescription(fmt?.text ?? null, rawDescription),
      pointStyle: ps.get(p.number)?.handle, pointStyleName: name(ps.get(p.number)?.handle),
      labelStyle: ls.get(p.number)?.handle, labelStyleName: name(ls.get(p.number)?.handle),
      labelOrientation: labelStyle(ls.get(p.number)?.handle)?.orientationReference,
      labelDraggedDisplay: labelStyle(ls.get(p.number)?.handle)?.draggedDisplay,
      markerRotation: mr.get(p.number)?.angle,
      labelRotation: lr.get(p.number)?.angle,
      labelOffset: off ? { dx: off.dx, dy: off.dy, dz: off.dz } : undefined,
      handle: ent.get(p.number)?.handle, layer: ent.get(p.number)?.layer, layerName: name(ent.get(p.number)?.layer),
    };
  });
}
