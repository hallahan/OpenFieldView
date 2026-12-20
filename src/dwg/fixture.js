// A made-up drawing for the tests, built object by object in the 2018 format's bit layout and framed
// the way a file stores it, then read back by the reader's own frameObject(). There is no drawing file
// in this repository: real drawings belong to the people who made them.
//
// It covers what the app reads: layers, Civil 3D's point database and COGO point entities, and
// AutoCAD's own lines, polylines, circles, arcs, text and blocks. It is not a file AutoCAD could open.

import { BitWriter } from './bitwriter.js';
import { frameBytes } from './write.js';
import { frameObject } from './dwg.js';

const VER = 32;
const T = { TEXT: 1, INSERT: 7, ARC: 17, CIRCLE: 18, LINE: 19, MTEXT: 44, BLOCK_HEADER: 49, LAYER_CONTROL: 50, LAYER: 51, STYLE: 53, LTYPE_CONTROL: 56, LWPOLYLINE: 77 };
const CLASSES = [
  { num: 500, dxfName: 'AECC_POINT_NODE', cppName: 'AeccDbPointsNode', appName: 'AeccLand130', isEntity: false },
  { num: 501, dxfName: 'AECC_COGO_POINT', cppName: 'AeccDbCogoPoint', appName: 'AeccLand130', isEntity: true },
  { num: 502, dxfName: 'AECC_POINT_STYLE', cppName: 'AeccDbPointStyle', appName: 'AeccLand130', isEntity: false },
];
const HAS_STRING = 0x80000000;
const NO_ELEVATION = -1e20;

/** One stored object: type, handle, common data, its own data, string stream, handle stream, CRC. */
function stored({ type, handle, entity = false, owner, layer, write, strings = [], handles = [] }) {
  const w = new BitWriter(256);
  w.OT(type);
  w.H(0, handle);
  w.BS(0); // no extended data
  if (entity) {
    w.B(0); // no display cache
    w.BB(owner ? 0 : 2); // owned by a block, or by model space
    w.BL(0); w.B(1); w.B(0); // no reactors, no extension dictionary, no data store
    w.BS(256); // colour ByLayer
    w.BD(1); // linetype scale
    w.BB(0); w.BB(0); // linetype and plot style ByLayer
    w.BB(0); w.RC(0); // material ByLayer, shadows
    w.B(0); w.B(0); w.B(0); // no visual styles
    w.BS(0); w.RC(29); // visible, lineweight ByLayer
  } else {
    w.BL(0); w.B(1); w.B(0);
  }
  write?.(w);
  if (strings.length) {
    const s = new BitWriter(256);
    for (const t of strings) s.TU(t);
    w.copyBits(s.buf, 0, s.pos);
    w.RS(s.pos);
    w.B(1);
  } else w.B(0);
  const dataBits = w.pos;
  if (!entity) w.H(4, owner ?? 0);
  else if (owner) w.H(4, owner);
  if (entity) w.H(5, layer);
  for (const h of handles) w.H(4, h);
  const body = w.result();
  return frameBytes(body, body.length * 8 - dataBits);
}

const dd = (w, v) => { w.BB(3); w.RD(v); };
const entry = (w) => { w.B(0); w.B(0); };

/**
 * madeUpDrawing({ layers, points, entities, blocks }) → an opened drawing, as openDwg() returns one.
 *   layers:   [{ name, color (AutoCAD colour index), off, frozen }]; layer "0" is always there
 *   points:   [{ number, easting, northing, elevation (null = none), rawDescription, format, layer,
 *                pointStyle (a name), markerRotation }]; a point whose rawDescription is undefined is
 *                one the drawing holds no description text for
 *   entities: model space, each { type, layer, ... }:
 *               line { a, b }, polyline { points, bulges, closed }, circle { c, r }, arc { c, r, start, end },
 *               text { at, height, rotation, text }, mtext { at, height, text }, insert { block, at, rotation }
 *   blocks:   [{ name, base, entities }]
 */
export function madeUpDrawing({ layers = [], points = [], entities = [], blocks = [] } = {}) {
  let next = 0x20;
  const handle = () => next++;
  const records = [];
  const add = (o) => { records.push(stored(o)); return o.handle; };

  const layerNames = ['0', ...layers.map((l) => l.name)];
  for (const p of points) if (p.layer && !layerNames.includes(p.layer)) layerNames.push(p.layer);
  for (const e of [...entities, ...blocks.flatMap((b) => b.entities)]) if (e.layer && !layerNames.includes(e.layer)) layerNames.push(e.layer);
  const layerHandle = new Map();
  for (const name of layerNames) {
    const l = layers.find((x) => x.name === name) ?? {};
    const h = handle();
    layerHandle.set(name, h);
    add({
      type: T.LAYER, handle: h, strings: [name], handles: [0, 0, 0, 0],
      write: (w) => { entry(w); w.BS((l.frozen ? 1 : 0) | (l.off ? 2 : 0) | 16 | (29 << 5)); w.BS(0); w.BL((0xC3000000 | (l.color ?? 7)) >>> 0); w.RC(0); },
    });
  }
  add({ type: T.LAYER_CONTROL, handle: handle(), handles: [...layerHandle.values()], write: (w) => w.BL(layerHandle.size) });
  add({ type: T.LTYPE_CONTROL, handle: handle(), write: (w) => w.BL(0) });
  const style = add({
    type: T.STYLE, handle: handle(), strings: ['Standard', 'simplex.shx', ''],
    write: (w) => { entry(w); w.B(0); w.B(0); w.BD(0); w.BD(1); w.BD(0); w.RC(0); w.BD(0.2); },
  });

  const blockHandle = new Map(blocks.map((b) => [b.name, handle()]));
  const layerOf = (e) => layerHandle.get(e.layer ?? '0');
  function entity(e, owner) {
    const h = handle();
    const base = { handle: h, entity: true, owner, layer: layerOf(e) };
    switch (e.type) {
      case 'line':
        return add({ ...base, type: T.LINE, write: (w) => { w.B(1); w.RD(e.a[0]); dd(w, e.b[0]); w.RD(e.a[1]); dd(w, e.b[1]); w.B(1); w.B(1); } });
      case 'polyline': {
        const bulges = e.bulges ?? [];
        return add({
          ...base, type: T.LWPOLYLINE,
          write: (w) => {
            w.BS((e.closed ? 512 : 0) | (bulges.length ? 16 : 0));
            w.BL(e.points.length);
            if (bulges.length) w.BL(bulges.length);
            e.points.forEach(([x, y], i) => { if (i) { dd(w, x); dd(w, y); } else { w.RD(x); w.RD(y); } });
            for (const b of bulges) w.BD(b);
          },
        });
      }
      case 'circle':
        return add({ ...base, type: T.CIRCLE, write: (w) => { w.BD3({ x: e.c[0], y: e.c[1], z: 0 }); w.BD(e.r); w.B(1); w.B(1); } });
      case 'arc':
        return add({ ...base, type: T.ARC, write: (w) => { w.BD3({ x: e.c[0], y: e.c[1], z: 0 }); w.BD(e.r); w.B(1); w.B(1); w.BD(e.start); w.BD(e.end); } });
      case 'text':
        return add({
          ...base, type: T.TEXT, strings: [e.text], handles: [style],
          // no elevation, alignment point, oblique angle, width factor, generation or justification
          write: (w) => { w.RC(0xF7); w.RD(e.at[0]); w.RD(e.at[1]); w.B(1); w.B(1); w.RD(e.rotation ?? 0); w.RD(e.height); },
        });
      case 'mtext':
        return add({
          ...base, type: T.MTEXT, strings: [e.text], handles: [style],
          write: (w) => {
            w.BD3({ x: e.at[0], y: e.at[1], z: 0 }); w.BD3({ x: 0, y: 0, z: 1 }); w.BD3({ x: Math.cos(e.rotation ?? 0), y: Math.sin(e.rotation ?? 0), z: 0 });
            w.BD(e.width ?? 0); w.BD(0); w.BD(e.height); w.BS(e.attach ?? 1); w.BS(1); w.BD(0); w.BD(0);
            w.BS(1); w.BD(1); w.B(0); w.BL(0);
          },
        });
      case 'insert':
        return add({
          ...base, type: T.INSERT, handles: [blockHandle.get(e.block)],
          write: (w) => { w.BD3({ x: e.at[0], y: e.at[1], z: 0 }); w.BB(e.scale ? 2 : 3); if (e.scale) w.RD(e.scale); w.BD(e.rotation ?? 0); w.BD3({ x: 0, y: 0, z: 1 }); w.B(0); },
        });
      default:
        throw new Error(`fixture: no entity type ${e.type}`);
    }
  }
  /** A block's header: its name, base point and the entities it owns. */
  function header(name, h, base, ents) {
    add({
      type: T.BLOCK_HEADER, handle: h, strings: [name, ''], handles: [0, 0, ...ents, 0, 0],
      write: (w) => { entry(w); w.B(0); w.B(0); w.B(0); w.B(0); w.B(0); w.BL(ents.length); w.BD3({ x: base[0], y: base[1], z: 0 }); w.RC(0); },
    });
  }
  for (const b of blocks) {
    const h = blockHandle.get(b.name);
    header(b.name, h, b.base ?? [0, 0], b.entities.map((e) => entity(e, h)));
  }

  // Civil 3D: the point entities hold a number each, the point database everything else.
  const model = [];
  const styleHandle = new Map();
  for (const p of points) {
    if (p.pointStyle && !styleHandle.has(p.pointStyle)) styleHandle.set(p.pointStyle, add({ type: 502, handle: handle(), strings: [p.pointStyle], write: (w) => w.BS(1214) }));
  }
  for (const p of points) model.push(add({ type: 501, handle: handle(), entity: true, layer: layerOf(p), write: (w) => { w.BS(1214); w.BL(p.number); } }));
  if (points.length) {
    const styled = points.filter((p) => p.pointStyle);
    const formatted = points.filter((p) => p.format !== undefined);
    const turned = points.filter((p) => p.markerRotation !== undefined);
    add({
      type: 500, handle: handle(),
      strings: ['', ...formatted.map((p) => p.format), ...points.filter((p) => p.rawDescription !== undefined).map((p) => p.rawDescription)],
      handles: styled.map((p) => styleHandle.get(p.pointStyle)),
      write: (w) => {
        w.BS(1214); w.BL(34); w.BL(0); w.BL(0); w.B(0); w.B(1); w.B(0); w.BL(points.length);
        for (const p of points) { w.BL(1); w.BD(p.easting); w.BD(p.northing); w.BD(p.elevation ?? NO_ELEVATION); w.BL(p.number); w.BS(0x0420); }
        const table = (rows, row) => { w.BL(rows.length); rows.forEach(row); };
        const none = (n) => { for (let i = 0; i < n; i++) w.BL(0); };
        table(styled, (p) => w.BL(p.number));
        none(1); // label styles
        table(formatted, (p, i) => { w.BL(p.number); w.BL((HAS_STRING | (0x100 + i)) >>> 0); });
        none(2);
        // A description the drawing holds no text for has an id without the "text follows" bit.
        table(points, (p, i) => { w.BL(p.number); w.BL(p.rawDescription === undefined ? 0x900 + i : (HAS_STRING | (0x200 + i)) >>> 0); });
        none(3);
        table(turned, (p) => { w.BL(p.number); w.BD(p.markerRotation); });
        none(8); // property names, 3 unknown, label offsets, 2 unknown, label rotations
      },
    });
  }

  for (const e of entities) model.push(entity(e));
  header('*Model_Space', handle(), [0, 0], model);

  // Civil 3D's classes are in the drawing only when it has Civil 3D's points: without them it is plain AutoCAD.
  const classes = points.length ? CLASSES : [];
  const dwg = { version: 'AC1032', ver: VER, notes: [], classes, classByNum: new Map(classes.map((k) => [k.num, k])), map: new Map(), objects: new Map() };
  for (const bytes of records) {
    const o = frameObject(bytes, 0, dwg);
    dwg.objects.set(o.handle, o);
  }
  return dwg;
}
