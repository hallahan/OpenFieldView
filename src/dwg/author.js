// Author new DWG content: layers, linetypes, text styles, blocks with attributes, entities in model and
// paper space, and layouts with viewports. It starts from a seed drawing (a blank AutoCAD 2018-format
// file, seed/blank-2018.dwg), keeps every seed object, edits the few it must (symbol table controls, the
// block records that own new entities, the layout dictionary, the header) and adds the new ones.
//
//   const d = new Drawing(seedBytes);
//   d.layer({ name: 'V-BNDY', color: 1, lineweight: 0.6 });
//   d.model.line([0, 0], [100, 0], { layer: 'V-BNDY' });
//   const bytes = d.save();
//
// From c3d-dwg (C3DExtractor's survey-template branch, November 2026), by the same author, under the same
// Apache-2.0 license. Here it takes the seed's bytes instead of reading a file, so it runs in a browser.

import { openDwg } from './dwg.js';
import { writeDwg } from './write.js';
import { decodeObject, encodeObject } from './objcodec.js';
import { readHeader, writeHeader } from './header.js';
import { color as colorOf } from './schema.js';

/** DWG lineweight index table (mm x 100); entity lineweight is stored as an index, 29 ByLayer, 30 ByBlock, 31 Default. */
const LW = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
export function lineweightIndex(mm) {
  if (mm === undefined || mm === null || mm === 'bylayer') return 29;
  if (mm === 'byblock') return 30;
  if (mm === 'default') return 31;
  const v = Math.round(mm * 100);
  let best = 0; for (let i = 0; i < LW.length; i++) if (Math.abs(LW[i] - v) < Math.abs(LW[best] - v)) best = i;
  return best;
}

const H = (code, value) => ({ code, value });
const pt2 = (p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y });
const pt3 = (p) => (Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] ?? 0 } : { x: p.x, y: p.y, z: p.z ?? 0 });
const Z = { x: 0, y: 0, z: 1 };

// EED values (R2007+ binary form): strings are code 0 + RS length + UTF-16LE, longs code 71 + RL.
function eedBytes(items) {
  const out = [];
  for (const it of items) {
    if (typeof it === 'string') { out.push(0, it.length & 0xFF, it.length >> 8); for (const ch of it) { const c = ch.charCodeAt(0); out.push(c & 0xFF, c >> 8); } }
    else if (it.long !== undefined) { const v = it.long >>> 0; out.push(71, v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24); }
    else if (it.short !== undefined) { const v = it.short & 0xFFFF; out.push(70, v & 0xFF, v >> 8); }
    else if (it.control !== undefined) out.push(2, it.control);
  }
  return Uint8Array.from(out);
}

export class Drawing {
  constructor(seedBytes) {
    this.dwg = openDwg(seedBytes);
    if (this.dwg.ver < 27) throw new Error('author: seed must be AC1027 or AC1032');
    this.ver = this.dwg.ver;
    this.hdr = readHeader(this.dwg.container.sections['AcDb:Header'], this.ver);
    this.vars = this.hdr.vars;
    this.next = this.vars.HANDSEED;
    this.vars._seedHandseed = this.vars.HANDSEED;
    this.edited = new Map();
    this.added = [];
    this.addedMap = new Map();
    this.removed = new Set();
    this.index = { LAYER: new Map(), STYLE: new Map(), LTYPE: new Map(), APPID: new Map(), BLOCK: new Map() };
    for (const o of this.dwg.objects.values()) {
      const kind = { LAYER: 'LAYER', STYLE: 'STYLE', LTYPE: 'LTYPE', APPID: 'APPID' }[o.type];
      if (kind) this.index[kind].set(this.rec(o.handle).data.name.toUpperCase(), o.handle);
      if (o.type === 'BLOCK') {
        const r = this.rec(o.handle);
        const owner = r.owner?.code === 4 || r.owner?.code === 3 || r.owner?.code === 5 ? r.owner.value : null;
        this.index.BLOCK.set(r.data.name.toUpperCase(), owner);
      }
    }
    // block records by their BLOCK entity (anonymous and paper-space records store only a prefix)
    for (const o of this.dwg.objects.values()) if (o.type === 'BLOCK_HEADER') {
      const r = this.rec(o.handle);
      const blk = this.rec(r.data.blockEntity.value);
      this.index.BLOCK.set(blk.data.name.toUpperCase(), o.handle);
    }
    this.layer0 = this.index.LAYER.get('0');
    const l0 = this.rec(this.layer0).data;
    this.layerDefaults = { plotStyle: l0.plotStyle, material: l0.material };
    this.model = new Space(this, this.vars.MODEL_SPACE.value, 2);
    this.layouts = new Map();
    const dict = this.rec(this.vars.DICT_LAYOUTS.value);
    dict.data.items.forEach((it, i) => {
      const lh = dict.data.itemHandles[i].h.value;
      const lay = this.rec(lh);
      this.layouts.set(it.name, { handle: lh, block: lay.data.block.value });
    });
    this.annoAppId = this.index.APPID.get('ACAD_MLEADERVER') ?? this.index.APPID.get('ACAD');
  }

  alloc() { return this.next++; }
  /** Decoded record of an existing object (cached; not marked edited). */
  rec(h) {
    if (this.edited.has(h)) return this.edited.get(h);
    const n = this.addedMap.get(h);
    if (n) return n;
    const o = this.dwg.objects.get(h);
    if (!o) throw new Error(`no object ${h.toString(16)}`);
    if (!this._cache) this._cache = new Map();
    if (!this._cache.has(h)) { const r = decodeObject(o, this.dwg); if (!r) throw new Error(`no schema for ${o.type}`); this._cache.set(h, r); }
    return this._cache.get(h);
  }
  /** Record of an existing object, marked for rewriting. */
  edit(h) {
    if (this.edited.has(h)) return this.edited.get(h);
    const n = this.addedMap.get(h);
    if (n) return n;
    const r = this.rec(h);
    this.edited.set(h, r);
    return r;
  }
  add(rec) { this.added.push(rec); this.addedMap.set(rec.handle, rec); return rec; }

  setVars(v) { Object.assign(this.vars, v); return this; }

  /** What a setting in the drawing's variable dictionary is set to, or undefined when the drawing does not say. */
  variableValue(name) {
    const root = this.rec(this.vars.DICT_NAMED_OBJECTS.value);
    const at = root.data.items.findIndex((it) => it.name === 'AcDbVariableDictionary');
    if (at < 0) return undefined;
    const held = this.rec(root.data.itemHandles[at].h.value).data;
    const i = held.items.findIndex((it) => it.name === name);
    return i < 0 ? undefined : this.rec(held.itemHandles[i].h.value).data.value;
  }

  /**
   * A setting kept by name in the drawing's variable dictionary (AcDbVariableDictionary), such as MSLTSCALE: its
   * value is a string. The drawing must hold that dictionary with a setting in it already, whose class number the
   * new one takes. Returns whether it was set.
   */
  variable(name, value) {
    const root = this.rec(this.vars.DICT_NAMED_OBJECTS.value);
    const at = root.data.items.findIndex((it) => it.name === 'AcDbVariableDictionary');
    if (at < 0) return false;
    const dictH = root.data.itemHandles[at].h.value;
    const held = this.rec(dictH).data;
    const i = held.items.findIndex((it) => it.name === name);
    if (i >= 0) { this.edit(held.itemHandles[i].h.value).data.value = String(value); return true; }
    if (!held.count) return false;
    const like = this.rec(held.itemHandles[0].h.value);
    const h = this.alloc();
    this.add({ type: 'DICTIONARYVAR', typeNum: like.typeNum, handle: h, eed: [], owner: H(4, dictH), reactors: [H(4, dictH)], noXdic: 1, hasDs: 0, data: { schema: 0, value: String(value) } });
    // The names are kept in order, as AutoCAD writes them.
    const dict = this.edit(dictH).data;
    const before = dict.items.findIndex((it) => it.name > name);
    const k = before < 0 ? dict.items.length : before;
    dict.items.splice(k, 0, { name }); dict.itemHandles.splice(k, 0, { h: H(2, h) }); dict.count = dict.items.length;
    return true;
  }

  layerHandle(name = '0') {
    const h = this.index.LAYER.get(String(name).toUpperCase());
    if (h === undefined) throw new Error(`unknown layer ${name}`);
    return h;
  }
  ltypeHandle(name) {
    const h = this.index.LTYPE.get(String(name).toUpperCase());
    if (h === undefined) throw new Error(`unknown linetype ${name}`);
    return h;
  }
  styleHandle(name = 'Standard') {
    const h = this.index.STYLE.get(String(name).toUpperCase());
    if (h === undefined) throw new Error(`unknown text style ${name}`);
    return h;
  }
  blockHandle(name) {
    const h = this.index.BLOCK.get(String(name).toUpperCase());
    if (h === undefined) throw new Error(`unknown block ${name}`);
    return h;
  }
  hasLayer(n) { return this.index.LAYER.has(String(n).toUpperCase()); }
  hasStyle(n) { return this.index.STYLE.has(String(n).toUpperCase()); }
  hasBlock(n) { return this.index.BLOCK.has(String(n).toUpperCase()); }

  tableEntry(controlVar, type, data, extra = {}) {
    const ctl = this.vars[controlVar].value;
    const h = this.alloc();
    const c = this.edit(ctl);
    c.data.entries.push(H(2, h)); c.data.count = c.data.entries.length;
    this.add({ type, handle: h, eed: [], owner: H(4, ctl), reactors: [], noXdic: 1, hasDs: 0, data, ...extra });
    return h;
  }

  appId(name) {
    const k = name.toUpperCase();
    if (this.index.APPID.has(k)) return this.index.APPID.get(k);
    const h = this.tableEntry('APPID_CONTROL', 'APPID', { name, flags: 0, unknown: 0, xrefBlock: H(5, 0) });
    this.index.APPID.set(k, h);
    return h;
  }

  /**
   * layer({ name, color (ACI 1-255 or {r,g,b}), ltype, lineweight (mm), plot, off, frozen, locked, description, transparency })
   */
  layer({ name, color = 7, ltype = 'Continuous', lineweight = 'default', plot = true, off = false, frozen = false, locked = false, description }) {
    if (this.hasLayer(name)) throw new Error(`layer ${name} exists`);
    const lw = lineweightIndex(lineweight);
    const values = (frozen ? 1 : 0) | (off ? 2 : 0) | (locked ? 8 : 0) | (plot ? 16 : 0) | (lw << 5);
    const cmc = typeof color === 'number'
      ? { index: 0, rgb: (0xC3000000 | color) >>> 0, flags: 0 }
      : { index: 0, rgb: (0xC2000000 | (color.r << 16) | (color.g << 8) | color.b) >>> 0, flags: 0 };
    const eed = [];
    if (description) eed.push({ app: H(5, this.appId('AcAecLayerStandard')), bytes: eedBytes(['', description]) });
    const h = this.tableEntry('LAYER_CONTROL', 'LAYER', {
      name, flags: 0, values, color: cmc, xrefBlock: H(5, 0), plotStyle: this.layerDefaults.plotStyle,
      material: this.layerDefaults.material, ltype: H(5, this.ltypeHandle(ltype)), unknownH: H(5, 0),
    }, { eed });
    this.index.LAYER.set(name.toUpperCase(), h);
    return h;
  }

  /**
   * linetype({ name, description, elements: [number | { text, style, scale, rotation, x, y, upright }
   *   | { shape: number, file: 'marks.shx', scale, rotation, x, y }] })
   * Numbers are dash (+), gap (-) or dot (0) lengths in drawing units at LTSCALE 1. A text or shape element
   * belongs to the number that follows it here, and is drawn from where that dash or gap ends (in a .lin file
   * it is written after that number). A shape is a shape number in a compiled shape file.
   */
  linetype({ name, description = '', elements }) {
    if (this.index.LTYPE.has(name.toUpperCase())) throw new Error(`linetype ${name} exists`);
    const dashes = [], styles = [];
    const area = new Uint8Array(512);
    let at = 0;
    elements.forEach((e, i) => {
      if (typeof e !== 'number' && e.shape === undefined && !(elements[i + 1] <= 0)) throw new Error(`linetype ${name}: text must be followed by a gap`);
      if (typeof e !== 'number' && typeof elements[i + 1] !== 'number') throw new Error(`linetype ${name}: a shape or text must be followed by a length`);
    });
    let pendingText = null;
    for (const e of elements) {
      if (typeof e !== 'number') { pendingText = e; continue; }
      const d = { length: e, shapeCode: 0, xOffset: 0, yOffset: 0, scale: 1, rotation: 0, shapeFlag: 0 };
      let st = H(5, 0);
      if (pendingText && pendingText.shape !== undefined) {
        // a shape: flag 4, its number in the shape file, and the shape file's style
        const t = pendingText; pendingText = null;
        d.shapeFlag = 4 | (t.absolute ? 1 : 0);
        d.shapeCode = t.shape;
        d.scale = t.scale ?? 1; d.rotation = t.rotation ?? 0; d.xOffset = t.x ?? 0; d.yOffset = t.y ?? 0;
        st = H(5, this.shapeFile(t.file));
      } else if (pendingText) {
        const t = pendingText; pendingText = null;
        d.shapeFlag = 2 | (t.absolute ? 1 : 0) | (t.upright ? 8 : 0);
        d.shapeCode = at;
        for (const ch of t.text) { const c = ch.charCodeAt(0); area[at++] = c & 0xFF; area[at++] = c >> 8; }
        at += 2;
        d.scale = t.scale ?? 0.1; d.rotation = t.rotation ?? 0; d.xOffset = t.x ?? 0; d.yOffset = t.y ?? -(d.scale / 2);
        st = H(5, this.styleHandle(t.style || 'Standard'));
      }
      dashes.push(d); styles.push({ style: st });
    }
    const data = {
      name, flags: 0, description, patternLength: dashes.reduce((s, d) => s + Math.abs(d.length), 0), alignment: 65,
      numDashes: dashes.length, dashes, xrefBlock: H(5, 0), dashStyles: styles,
    };
    if (dashes.some((d) => d.shapeFlag & 2)) data.stringsArea = area;
    const h = this.tableEntry('LTYPE_CONTROL', 'LTYPE', data);
    this.index.LTYPE.set(name.toUpperCase(), h);
    return h;
  }

  /** The STYLE record of a compiled shape file (.shx): a text style with no name and the shape-file flag. */
  shapeFile(file) {
    this._shapeFiles ||= new Map();
    const k = file.toUpperCase();
    if (this._shapeFiles.has(k)) return this._shapeFiles.get(k);
    const h = this.tableEntry('STYLE_CONTROL', 'STYLE', {
      name: '', flags: 0, vertical: 0, isShape: 1, fixedHeight: 0, widthFactor: 1, oblique: 0,
      generation: 0, lastHeight: 0.2, font: file, bigFont: '', xrefBlock: H(5, 0),
    });
    this._shapeFiles.set(k, h);
    return h;
  }

  /**
   * textStyle({ name, font: 'Merriweather-Regular.ttf' | 'romans.shx', family, bold, italic, pitchFamily,
   *             height (0 = set per text), width, oblique (degrees) })
   */
  textStyle({ name, font, family, bold = false, italic = false, pitchFamily = 0x22, height = 0, width = 1, oblique = 0 }) {
    if (this.hasStyle(name)) throw new Error(`text style ${name} exists`);
    const eed = [];
    if (family) eed.push({ app: H(5, this.appId('ACAD')), bytes: eedBytes([family, { long: (pitchFamily | (italic ? 0x1000000 : 0) | (bold ? 0x2000000 : 0)) >>> 0 }]) });
    const h = this.tableEntry('STYLE_CONTROL', 'STYLE', {
      name, flags: 0, vertical: 0, isShape: 0, fixedHeight: height, widthFactor: width, oblique: oblique * Math.PI / 180,
      generation: 0, lastHeight: height || 0.1, font, bigFont: '', xrefBlock: H(5, 0),
    }, { eed });
    this.index.STYLE.set(name.toUpperCase(), h);
    return h;
  }

  /** block(name, { base, description, units (INSUNITS code, 0 unitless) }, (space) => { ...draw... }) */
  block(name, opts = {}, draw) {
    if (typeof opts === 'function') { draw = opts; opts = {}; }
    if (this.hasBlock(name)) throw new Error(`block ${name} exists`);
    const bh = this.tableEntry('BLOCK_CONTROL', 'BLOCK_HEADER', null);
    const blk = this.alloc(), end = this.alloc();
    const rec = this.added.at(-1);
    rec.data = {
      name, flags: 0, anonymous: 0, hasAttribs: 0, isXref: 0, isOverlaid: 0, loaded: 0, ownedCount: 0,
      base: pt3(opts.base || [0, 0, 0]), xrefPath: '', insertCount: 0, description: opts.description || '',
      previewSize: 0, preview: new Uint8Array(0), insertUnits: opts.units ?? 0, explodable: 1, blockScaling: opts.uniform ? 1 : 0,
      nullH: H(5, 0), blockEntity: H(3, blk), owned: [], endblk: H(3, end), inserts: [], layout: H(5, 0),
    };
    const entity = (type, handle, data) => ({ type, handle, eed: [], entmode: 0, owner: H(4, bh), reactors: [], noXdic: 1, hasDs: 0,
      color: { index: 256 }, ltscale: 1, ltflags: 0, psflags: 0, matflags: 0, shadow: 0, vsFull: 0, vsFace: 0, vsEdge: 0, invisible: 0,
      lineweight: 29, layer: H(5, this.layer0), data });
    this.add(entity('BLOCK', blk, { name }));
    this.index.BLOCK.set(name.toUpperCase(), bh);
    const sp = new Space(this, bh, 0);
    if (draw) draw(sp);
    this.add(entity('ENDBLK', end, {}));
    return sp;
  }

  /**
   * layout(name, { paper: [w, h] inches, plotter, media: { name, w, h, rot }, ctb, margins: [l, b, r, t] mm, tabOrder })
   * Returns a paper-space Space with .viewport({ center, size, viewCenter, scale (paper in per model unit), twist (deg) }).
   * The seed's first two layouts are reused (renamed) before new ones are created.
   */
  layout(name, opts = {}) {
    const [pw, ph] = opts.paper || [26, 18];
    let entry = [...this.layouts.entries()].find(([n]) => n !== 'Model' && !this._usedLayouts?.has(n) && /^Layout\d$/.test(n));
    this._usedLayouts ||= new Set();
    let layoutH, blockH;
    if (entry) {
      const [old, v] = entry; layoutH = v.handle; blockH = v.block;
      this.layouts.delete(old);
      const dict = this.edit(this.vars.DICT_LAYOUTS.value);
      const i = dict.data.items.findIndex((it) => it.name === old);
      dict.data.items[i] = { ...dict.data.items[i], name };
    } else {
      ({ layoutH, blockH } = this.newLayout(name));
    }
    this._usedLayouts.add(name);
    this.layouts.set(name, { handle: layoutH, block: blockH });
    const L = this.edit(layoutH);
    const mm = 25.4;
    const [ml, mb, mr, mt] = opts.margins || [0, 0, 0, 0];
    const media = opts.media || mediaFor(pw, ph);
    Object.assign(L.data, {
      pageSetupName: '', printerConfig: opts.plotter || 'DWG To PDF.pc3', plotFlags: 688 | 0x80,
      marginLeft: ml, marginBottom: mb, marginRight: mr, marginTop: mt,
      paperWidth: media.w * mm, paperHeight: media.h * mm, paperSize: media.name,
      plotOrigin: { x: 0, y: 0 }, paperUnits: 0, plotRotation: media.rot, plotType: 5,
      windowMin: { x: 0, y: 0 }, windowMax: { x: 0, y: 0 }, realWorldUnits: 1, drawingUnits: 1,
      styleSheet: opts.ctb || 'monochrome.ctb', scaleType: 16, scaleFactor: 1, paperImageOrigin: { x: 0, y: 0 },
      layoutName: name, tabOrder: opts.tabOrder ?? L.data.tabOrder,
      limMin: { x: 0, y: 0 }, limMax: { x: pw, y: ph }, extMin: { x: 0, y: 0, z: 0 }, extMax: { x: pw, y: ph, z: 0 },
    });
    const paperSpaceH = this.vars.PAPER_SPACE.value;
    const sp = new Space(this, blockH, blockH === paperSpaceH ? 1 : 0);
    sp.layoutHandle = layoutH; sp.paper = [pw, ph];
    // overall paper-space viewport (id 1), required before floating viewports
    const vp = sp.viewportEntity({ center: [pw / 2, ph / 2], size: [pw * 1.1, ph * 1.1], viewCenter: [pw / 2, ph / 2], viewHeight: ph * 1.1, status: 819232, layer: '0' });
    L.data.viewports = [H(4, vp)]; L.data.viewportCount = 1; L.data.lastViewport = H(4, vp);
    return sp;
  }

  newLayout(name) {
    const n = this._psCount = (this._psCount ?? this.layouts.size);
    const bh = this.tableEntry('BLOCK_CONTROL', 'BLOCK_HEADER', null);
    const rec = this.added.at(-1);
    const blk = this.alloc(), end = this.alloc(), layoutH = this.alloc();
    this._psCount++;
    rec.data = {
      name: '*Paper_Space', flags: 0, anonymous: 0, hasAttribs: 0, isXref: 0, isOverlaid: 0, loaded: 0, ownedCount: 0,
      base: { x: 0, y: 0, z: 0 }, xrefPath: '', insertCount: 0, description: '', previewSize: 0, preview: new Uint8Array(0),
      insertUnits: 0, explodable: 1, blockScaling: 0, nullH: H(5, 0), blockEntity: H(3, blk), owned: [], endblk: H(3, end),
      inserts: [], layout: H(5, layoutH),
    };
    const ent = (type, handle, data) => ({ type, handle, eed: [], entmode: 0, owner: H(4, bh), reactors: [], noXdic: 1, hasDs: 0,
      color: { index: 256 }, ltscale: 1, ltflags: 0, psflags: 0, matflags: 0, shadow: 0, vsFull: 0, vsFace: 0, vsEdge: 0, invisible: 0,
      lineweight: 29, layer: H(5, this.layer0), data });
    this.add(ent('BLOCK', blk, { name: `*Paper_Space${n}` }));
    this.add(ent('ENDBLK', end, {}));
    // layout object: a copy of a seed paper layout
    const seedLayout = [...this.layouts.values()].map((v) => this.rec(v.handle)).find((r) => r.data.layoutName !== 'Model');
    const dictH = this.vars.DICT_LAYOUTS.value;
    const data = JSON.parse(JSON.stringify(seedLayout.data));
    Object.assign(data, { layoutName: name, tabOrder: this.layouts.size, block: H(4, bh), viewports: [], viewportCount: 0, lastViewport: H(4, 0) });
    this.add({ type: 'LAYOUT', handle: layoutH, eed: [], owner: H(4, dictH), reactors: [H(4, dictH)], noXdic: 1, hasDs: 0, data });
    const dict = this.edit(dictH);
    dict.data.items.push({ name }); dict.data.itemHandles.push({ h: H(2, layoutH) }); dict.data.count = dict.data.items.length;
    this.index.BLOCK.set(`*PAPER_SPACE${n}`, bh);
    return { layoutH, blockH: bh };
  }

  /** A Space for an existing layout (to add entities to a template's sheet). */
  layoutSpace(name) {
    const v = this.layouts.get(name);
    if (!v) throw new Error(`no layout ${name}`);
    this._usedLayouts ||= new Set(); this._usedLayouts.add(name);
    const sp = new Space(this, v.block, v.block === this.vars.PAPER_SPACE.value ? 1 : 0);
    sp.layoutHandle = v.handle;
    const L = this.rec(v.handle).data;
    sp.paper = [L.limMax.x, L.limMax.y];
    return sp;
  }

  /** Entities owned by a block record (model space, a layout's block or a block definition), decoded. */
  ownedBy(blockH) { return this.rec(blockH).data.owned.map((x) => this.rec(x.value)); }

  /** INSERTs of a named block in a layout or model space ('Model'). */
  insertsOf(space, blockName) {
    const bh = space === 'Model' ? this.vars.MODEL_SPACE.value : this.layouts.get(space).block;
    const target = this.blockHandle(blockName);
    return this.ownedBy(bh).filter((r) => r.type === 'INSERT' && r.data.block.value === target).map((r) => r.handle);
  }

  /** Set attribute values on an existing INSERT: { TAG: value }. Unknown tags are ignored. */
  setAttribs(insertH, values) {
    const ins = this.rec(insertH);
    for (const a of ins.data.attribs || []) {
      const r = this.edit(a.value);
      if (values[r.data.tag] !== undefined) r.data.text = String(values[r.data.tag]);
    }
  }

  /** Floating viewports of a layout (handles), excluding the overall paper-space viewport. */
  viewportsOf(name) {
    const L = this.rec(this.layouts.get(name).handle).data;
    return L.viewports.slice(1).map((h) => h.value);
  }

  /** Re-aim an existing floating viewport: { viewCenter (model), scale (model units per paper inch), twist (deg, positive turns the model counter-clockwise) }. */
  setView(vpH, { viewCenter, scale, twist = 0 }) {
    const r = this.edit(vpH).data;
    const t = twist * Math.PI / 180, vc = Array.isArray(viewCenter) ? { x: viewCenter[0], y: viewCenter[1] } : viewCenter;
    r.viewCenter = { x: vc.x * Math.cos(t) - vc.y * Math.sin(t), y: vc.x * Math.sin(t) + vc.y * Math.cos(t) };
    r.viewHeight = r.height * scale;
    r.twist = t;
  }

  /**
   * Delete an entity: it leaves its owner's list, an INSERT takes its ATTRIBs and SEQEND with it and leaves its
   * block's insert list, a VIEWPORT leaves its layout's viewport list.
   */
  removeEntity(h) {
    if (this.removed.has(h)) return;
    const r = this.rec(h);
    this.removed.add(h);
    const ownerH = r.entmode === 2 ? this.vars.MODEL_SPACE.value : r.entmode === 1 ? this.vars.PAPER_SPACE.value : r.owner?.value;
    if (ownerH !== undefined && !this.removed.has(ownerH)) {
      const o = this.rec(ownerH);
      if (o.type === 'BLOCK_HEADER' && o.data.owned?.some((x) => x.value === h)) {
        const ob = this.edit(ownerH);
        ob.data.owned = ob.data.owned.filter((x) => x.value !== h); ob.data.ownedCount = ob.data.owned.length;
      }
    }
    if (r.type === 'INSERT') {
      for (const a of r.data.attribs || []) this.removed.add(a.value);
      if (r.data.seqend) this.removed.add(r.data.seqend.value);
      const bh = r.data.block.value;
      if (!this.removed.has(bh)) {
        const b = this.edit(bh);
        b.data.inserts = b.data.inserts.filter((x) => x.value !== h); b.data.insertCount = b.data.inserts.length;
      }
    }
    if (r.type === 'VIEWPORT') {
      for (const v of this.layouts.values()) {
        const L = this.rec(v.handle).data;
        if (L.viewports?.some((x) => x.value === h)) {
          const e = this.edit(v.handle).data;
          e.viewports = e.viewports.filter((x) => x.value !== h); e.viewportCount = e.viewports.length;
          if (e.lastViewport?.value === h) e.lastViewport = e.viewports.at(-1) || { code: 4, value: 0 };
        }
      }
    }
  }

  /** Delete everything on a layout except its overall paper-space viewport (keepViewports keeps the floating ones too). */
  clearLayout(name, { keepViewports = false } = {}) {
    const v = this.layouts.get(name);
    if (!v) throw new Error(`no layout ${name}`);
    const overall = this.rec(v.handle).data.viewports?.[0]?.value;
    for (const r of this.ownedBy(v.block)) {
      if (r.handle === overall || (keepViewports && r.type === 'VIEWPORT')) continue;
      this.removeEntity(r.handle);
    }
    return this.layoutSpace(name);
  }

  /** Rename a layout tab. */
  renameLayout(oldName, newName) {
    const v = this.layouts.get(oldName);
    if (!v) throw new Error(`no layout ${oldName}`);
    if (this.layouts.has(newName)) throw new Error(`layout ${newName} exists`);
    const dict = this.edit(this.vars.DICT_LAYOUTS.value);
    const i = dict.data.items.findIndex((it) => it.name === oldName);
    dict.data.items[i] = { ...dict.data.items[i], name: newName };
    this.edit(v.handle).data.layoutName = newName;
    this.layouts.delete(oldName); this.layouts.set(newName, v);
    if (this._usedLayouts?.delete(oldName)) this._usedLayouts.add(newName);
  }

  /** Delete a layout with everything on it. The active paper-space layout (the first tab) can't be removed. */
  removeLayout(name) {
    const v = this.layouts.get(name);
    if (!v) throw new Error(`no layout ${name}`);
    if (v.block === this.vars.PAPER_SPACE.value) throw new Error(`layout ${name} holds the active paper space and can't be removed; rename or clear it`);
    for (const r of this.ownedBy(v.block)) this.removeEntity(r.handle);
    const dict = this.edit(this.vars.DICT_LAYOUTS.value);
    const i = dict.data.items.findIndex((it) => it.name === name);
    dict.data.items.splice(i, 1); dict.data.itemHandles.splice(i, 1); dict.data.count = dict.data.items.length;
    this.removed.add(v.handle);
    const ctl = this.edit(this.vars.BLOCK_CONTROL.value);
    ctl.data.entries = ctl.data.entries.filter((e) => e.value !== v.block); ctl.data.count = ctl.data.entries.length;
    const bh = this.rec(v.block);
    this.removed.add(v.block); this.removed.add(bh.data.blockEntity.value); this.removed.add(bh.data.endblk.value);
    this.layouts.delete(name);
    this._usedLayouts?.delete(name);
  }

  /** When some layouts were used (layout() or layoutSpace()), drop the others, except the active paper space. */
  finishLayouts() {
    if (!this._usedLayouts?.size) return;
    for (const [n, v] of [...this.layouts.entries()]) {
      if (n === 'Model' || this._usedLayouts.has(n) || v.block === this.vars.PAPER_SPACE.value) continue;
      this.removeLayout(n);
    }
    // keep tab order contiguous
    const tabs = [...this.layouts.entries()].filter(([n]) => n !== 'Model').map(([n, v]) => [n, v, this.rec(v.handle).data.tabOrder]).sort((a, b) => a[2] - b[2]);
    tabs.forEach(([, v, t], i) => { if (t !== i + 1) this.edit(v.handle).data.tabOrder = i + 1; });
  }

  /** Encode everything; returns the DWG bytes. */
  save({ template, measurement = 0 } = {}) {
    this.finishLayouts();
    // header: handle seed, plus whatever setVars changed
    this.vars.HANDSEED = this.next;
    const sections = { 'AcDb:Header': writeHeader(this.vars, this.ver, this.hdr) };
    // AcDb:AuxHeader repeats the handle seed (RL at byte 85, Seen in AutoCAD 2021 and 2024 files)
    const aux = this.dwg.container.sections['AcDb:AuxHeader'];
    if (aux && aux.length > 89 && new DataView(aux.buffer, aux.byteOffset).getUint32(85, true) === this.hdr.vars._seedHandseed) {
      const a = aux.slice(); new DataView(a.buffer).setUint32(85, this.next, true); sections['AcDb:AuxHeader'] = a;
    }
    const info = this.dwg.container.sections['AcDb:AppInfo'];
    if (info) sections['AcDb:AppInfo'] = ownAppInfo(info);
    const summary = this.dwg.container.sections['AcDb:SummaryInfo'];
    if (summary) sections['AcDb:SummaryInfo'] = ownSummaryInfo(summary);
    if (template !== undefined) {
      // RS length (with the terminating null), UTF-16 text, null, RS MEASUREMENT (0 = English, 1 = metric)
      const t = [], n = template.length + 1;
      t.push(n & 0xFF, n >> 8);
      for (const ch of template) { const c = ch.charCodeAt(0); t.push(c & 0xFF, c >> 8); }
      t.push(0, 0, measurement & 0xFF, measurement >> 8);
      sections['AcDb:Template'] = Uint8Array.from(t);
    }
    const replace = new Map();
    for (const [h, r] of this.edited) if (!this.removed.has(h)) replace.set(h, encodeObject(r, this.ver));
    const add = this.added.filter((r) => !this.removed.has(r.handle)).map((r) => ({ handle: r.handle, bytes: encodeObject(r, this.ver) }));
    return writeDwg(this.dwg, { replace, add, remove: this.removed, sections });
  }
}

/** A place entities go: model space, a paper-space layout, or a block definition. */
export class Space {
  constructor(d, blockH, entmode) { this.d = d; this.blockH = blockH; this.entmode = entmode; }

  base(type, props = {}, data = {}) {
    const d = this.d, h = d.alloc();
    const rec = {
      type, handle: h, eed: [], entmode: this.entmode, reactors: [], noXdic: 1, hasDs: 0,
      color: colorOf(props.color), ltscale: props.ltscale ?? 1, ltflags: 0, psflags: 0, matflags: 0, shadow: 0,
      vsFull: 0, vsFace: 0, vsEdge: 0, invisible: props.invisible ? 1 : 0, lineweight: lineweightIndex(props.lineweight),
      layer: H(5, d.layerHandle(props.layer ?? '0')), data,
    };
    if (props.transparency !== undefined) rec.color.transparency = (0x02000000 | Math.round(255 * (1 - props.transparency))) >>> 0;
    if (this.entmode === 0) rec.owner = H(4, this.blockH);
    if (props.ltype) {
      const n = String(props.ltype).toUpperCase();
      if (n === 'BYLAYER') rec.ltflags = 0; else if (n === 'BYBLOCK') rec.ltflags = 1; else if (n === 'CONTINUOUS') rec.ltflags = 2;
      else { rec.ltflags = 3; rec.ltype = H(5, d.ltypeHandle(props.ltype)); }
    }
    d.add(rec);
    if (!props.$noOwn) {
      const bh = d.edit(this.blockH);
      bh.data.owned.push(H(3, h)); bh.data.ownedCount = bh.data.owned.length;
    }
    return rec;
  }

  line(a, b, props) {
    const p = pt3(a), q = pt3(b);
    const z = p.z === 0 && q.z === 0;
    const data = { zIsZero: z ? 1 : 0, x1: p.x, x2: q.x, y1: p.y, y2: q.y, thickness: 0, extrusion: Z };
    if (!z) { data.z1 = p.z; data.z2 = q.z; }
    return this.base('LINE', props, data).handle;
  }
  circle(c, r, props) { return this.base('CIRCLE', props, { center: pt3(c), radius: r, thickness: 0, extrusion: Z }).handle; }
  /** arc(center, radius, startDeg, endDeg) counter-clockwise from start to end. */
  arc(c, r, a0, a1, props) {
    const rad = Math.PI / 180;
    return this.base('ARC', props, { center: pt3(c), radius: r, thickness: 0, extrusion: Z, start: a0 * rad, end: a1 * rad }).handle;
  }
  point(p, props) { const q = pt3(p); return this.base('POINT', props, { x: q.x, y: q.y, z: q.z, thickness: 0, extrusion: Z, xAxisAngle: 0 }).handle; }

  /** polyline(points, { closed, bulges: [per vertex], width (constant), widths: [[s,e]], elevation, plinegen }) */
  polyline(points, props = {}) {
    const pts = points.map(pt2);
    let flag = 0;
    const data = { points: pts, numPoints: pts.length, bulges: [], ids: [], widths: [] };
    if (props.closed) flag |= 512;
    if (props.plinegen) flag |= 256;
    if (props.width) { flag |= 4; data.constWidth = props.width; }
    if (props.elevation) { flag |= 8; data.elevation = props.elevation; }
    if (props.bulges && props.bulges.some((b) => b)) { flag |= 16; data.bulges = pts.map((_, i) => ({ v: props.bulges[i] || 0 })); data.numBulges = pts.length; }
    if (props.widths) { flag |= 32; data.widths = props.widths.map(([s, e]) => ({ start: s, end: e })); data.numWidths = data.widths.length; }
    data.flag = flag;
    return this.base('LWPOLYLINE', props, data).handle;
  }

  /**
   * text(str, at, { height, style, rotation (deg), width, oblique (deg), align: 'left'|'center'|'right'|'middle'|'fit'|'aligned'
   *       valign: 'baseline'|'bottom'|'middle'|'top', or just: 'L'|'C'|'R'|'TL'|'TC'|'TR'|'ML'|'MC'|'MR'|'BL'|'BC'|'BR' })
   */
  text(str, at, props = {}) { return this.base('TEXT', props, this.textData(str, at, props)).handle; }

  textData(str, at, props = {}) {
    const d = this.d;
    let H_ = { left: 0, center: 1, right: 2, aligned: 3, middle: 4, fit: 5 }[props.align || 'left'];
    let V_ = { baseline: 0, bottom: 1, middle: 2, top: 3 }[props.valign || 'baseline'];
    if (props.just) { // AutoCAD justification: L C R (baseline), or TL TC TR ML MC MR BL BC BR
      const j = String(props.just).toUpperCase();
      const m = /^([TMB]?)([LCR])$/.exec(j);
      if (!m) throw new Error(`text: unknown justification ${props.just}`);
      H_ = { L: 0, C: 1, R: 2 }[m[2]]; V_ = { '': 0, B: 1, M: 2, T: 3 }[m[1]];
    }
    if (H_ === undefined || V_ === undefined) throw new Error(`text: bad align ${props.align}/${props.valign}`);
    const p = pt2(at);
    const rot = (props.rotation || 0) * Math.PI / 180, obl = (props.oblique || 0) * Math.PI / 180, wf = props.width ?? 1;
    let flags = 0;
    const data = { insert: p, extrusion: Z, thickness: 0, height: props.height ?? 0.1, text: String(str), style: H(5, d.styleHandle(props.style)) };
    flags |= 1; // elevation 0
    if (H_ === 0 && V_ === 0) flags |= 2; else data.align = props.alignTo ? pt2(props.alignTo) : p;
    if (obl === 0) flags |= 4; else data.oblique = obl;
    if (rot === 0) flags |= 8; else data.rotation = rot;
    if (wf === 1) flags |= 0x10; else data.widthFactor = wf;
    flags |= 0x20;
    if (H_ === 0) flags |= 0x40; else data.halign = H_;
    if (V_ === 0) flags |= 0x80; else data.valign = V_;
    data.dataFlags = flags;
    return data;
  }

  /**
   * mtext(str, at, { height, style, width (box), attachment: 'TL'|'TC'|'TR'|'ML'|'MC'|'MR'|'BL'|'BC'|'BR',
   *        rotation (deg), lineSpacing, mask: true (background mask with the drawing color, 1.5 border) })
   * str uses MTEXT codes: \P new paragraph, {\fFamily|b1|i0;...}, \L underline, etc.
   */
  mtext(str, at, props = {}) {
    const d = this.d;
    const att = { TL: 1, TC: 2, TR: 3, ML: 4, MC: 5, MR: 6, BL: 7, BC: 8, BR: 9 }[props.attachment || 'TL'];
    const rot = (props.rotation || 0) * Math.PI / 180;
    const xDir = { x: Math.cos(rot), y: Math.sin(rot), z: 0 };
    const height = props.height ?? 0.1;
    const lines = String(str).split('\\P');
    const extH = height * (lines.length * 1.6667 - 0.6667);
    const extW = Math.min(props.width || 1e9, Math.max(...lines.map((l) => l.replace(/\{\\[^;]*;|[{}]|\\[A-Za-z][^;\\]*;/g, '').length)) * height * 0.6);
    const ins = pt3(at);
    const data = {
      insert: ins, extrusion: Z, xDir, rectWidth: props.width || 0, rectHeight: 0, height, attachment: att, drawingDir: 5,
      extHeight: extH, extWidth: extW, text: String(str), lineSpacingStyle: 1, lineSpacing: props.lineSpacing ?? 1, unknownBit: 0,
      bgFlags: props.mask ? 3 : props.fill ? 1 : 0,
      notAnnotative: 1, ctxVersion: 4, ctxDefault: 1, appId: H(5, 0), ctxAttachment: att, ctxXDir: xDir, ctxInsert: ins,
      ctxRectWidth: props.width || 0, ctxRectHeight: 0, ctxExtWidth: extW, ctxExtHeight: extH, columnType: 0,
      style: H(5, d.styleHandle(props.style)),
    };
    if (data.bgFlags) { data.bgScale = props.maskScale ?? 1.25; data.bgColor = props.fill ? { index: 0, rgb: colorRgbWord(props.fill), flags: 0 } : { index: 0, rgb: 0xC3000007 >>> 0, flags: 0 }; data.bgTransparency = 0; }
    return this.base('MTEXT', props, data).handle;
  }

  /** hatch(loops: [[pts...]], { layer, color, transparency }) solid fill with polyline loops (outer first). */
  hatch(loops, props = {}) {
    const paths = loops.map((pts, i) => {
      const bul = props.bulges?.[i];
      const verts = pts.map((p, k) => (bul ? { p: pt2(p), bulge: bul[k] || 0 } : { p: pt2(p) }));
      return { flag: 3, hasBulges: bul ? 1 : 0, closed: 1, numVerts: verts.length, verts, numBoundary: 0, boundary: [] };
    });
    const data = {
      gradient: 0, reserved: 0, gradAngle: 0, gradShift: 0, gradSingle: 0, gradTint: 0, numGradColors: 0, gradColors: [], gradName: '',
      z: 0, extrusion: Z, name: 'SOLID', solid: 1, associative: 0, numPaths: paths.length, paths, style: 0, patternType: 1,
      numSeeds: 1, seeds: [{ p: pt2(loops[0][0]) }],
    };
    return this.base('HATCH', props, data).handle;
  }

  /** attdef(tag, at, { prompt, default, height, style, align, valign, rotation, invisible, constant, preset, lock }) in a block. */
  attdef(tag, at, props = {}) {
    const data = this.textData(props.default ?? '', at, props);
    Object.assign(data, { version: 0, attType: 1, tag, fieldLength: 0,
      flags: (props.hidden ? 1 : 0) | (props.constant ? 2 : 0) | (props.verify ? 4 : 0) | (props.preset ? 8 : 0),
      lockPosition: props.lock === false ? 0 : 1, defVersion: 0, prompt: props.prompt ?? tag });
    const bh = this.d.edit(this.blockH);
    bh.data.hasAttribs = 1;
    const rec = this.base('ATTDEF', props, data);
    (this.attdefs ||= []).push({ tag, rec });
    return rec.handle;
  }

  /**
   * insert(blockName, at, { scale (number or [x,y,z]), rotation (deg), attribs: { TAG: value }, layer, color })
   * Attribute values are placed where the block's ATTDEFs are, transformed by the insert.
   */
  insert(name, at, props = {}) {
    const d = this.d;
    const bhH = d.blockHandle(name);
    const bh = d.edit(bhH);
    const s = Array.isArray(props.scale) ? props.scale : [props.scale ?? 1, props.scale ?? 1, props.scale ?? 1];
    const rot = (props.rotation || 0) * Math.PI / 180;
    const data = { insert: pt3(at), rotation: rot, extrusion: Z, hasAttribs: 0, block: H(5, bhH) };
    if (s[0] === 1 && s[1] === 1 && s[2] === 1) data.scaleFlags = 3;
    else if (s[0] === s[1] && s[1] === s[2]) { data.scaleFlags = 2; data.sx = s[0]; }
    else if (s[0] === 1) { data.scaleFlags = 1; data.sy = s[1]; data.sz = s[2]; }
    else { data.scaleFlags = 0; data.sx = s[0]; data.sy = s[1]; data.sz = s[2]; }
    const ins = this.base('INSERT', props, data);
    bh.data.inserts.push(H(4, ins.handle)); bh.data.insertCount = bh.data.inserts.length;
    // attributes from the block's ATTDEFs
    const defs = bh.data.owned.map((x) => d.rec(x.value)).filter((r) => r.type === 'ATTDEF');
    if (defs.length) {
      const base = bh.data.base;
      const tf = (p) => {
        const x = (p.x - base.x) * s[0], y = (p.y - base.y) * s[1];
        return { x: data.insert.x + x * Math.cos(rot) - y * Math.sin(rot), y: data.insert.y + x * Math.sin(rot) + y * Math.cos(rot) };
      };
      const vals = props.attribs || {};
      const owned = [];
      const sub = new Space(d, null, 0);
      for (const def of defs) {
        const a = JSON.parse(JSON.stringify(def.data, (k, v) => (v instanceof Uint8Array ? [...v] : v)));
        const val = vals[def.data.tag] ?? vals[def.data.tag.toUpperCase()] ?? def.data.text;
        a.text = String(val);
        a.insert = tf(def.data.insert);
        if (def.data.align) a.align = tf(def.data.align);
        a.height = def.data.height * s[1];
        const r0 = def.data.dataFlags & 8 ? 0 : def.data.rotation;
        const rr = r0 + rot;
        if (rr === 0) { a.dataFlags |= 8; delete a.rotation; } else { a.dataFlags &= ~8; a.rotation = rr; }
        if (s[0] !== s[1]) { const wf = (def.data.dataFlags & 0x10 ? 1 : def.data.widthFactor) * s[0] / s[1]; a.dataFlags &= ~0x10; a.widthFactor = wf; }
        delete a.defVersion; delete a.prompt;
        const ar = sub.base('ATTRIB', { layer: '0', $noOwn: true }, a);
        ar.layer = def.layer.value === d.layer0 ? ins.layer : def.layer;
        ar.color = def.color; ar.lineweight = def.lineweight;
        ar.entmode = 0; ar.owner = H(4, ins.handle);
        owned.push(H(3, ar.handle));
      }
      const seq = sub.base('SEQEND', { layer: '0', $noOwn: true }, {});
      seq.layer = ins.layer; seq.entmode = 0; seq.owner = H(4, ins.handle);
      Object.assign(data, { hasAttribs: 1, ownedCount: owned.length, attribs: owned, seqend: H(3, seq.handle) });
    }
    return ins.handle;
  }

  viewportEntity({ center, size, viewCenter, viewHeight, twist = 0, status, layer = '0', frozen = [] }) {
    const d = this.d;
    const c = pt2(center);
    const data = {
      center: { x: c.x, y: c.y, z: 0 }, width: size[0], height: size[1], target: { x: 0, y: 0, z: 0 }, direction: Z,
      twist: twist * Math.PI / 180, viewHeight, lens: 50, frontClip: 0, backClip: 0, snapAngle: 0, viewCenter: pt2(viewCenter),
      snapBase: { x: 0, y: 0 }, snapSpacing: { x: 0.5, y: 0.5 }, gridSpacing: { x: 0.5, y: 0.5 }, circleZoom: 1000, gridMajor: 5,
      frozenCount: frozen.length, status, styleSheet: '', renderMode: 0, ucsAtOrigin: 0, ucsPerViewport: 1,
      ucsOrigin: { x: 0, y: 0, z: 0 }, ucsX: { x: 1, y: 0, z: 0 }, ucsY: { x: 0, y: 1, z: 0 }, ucsElevation: 0, ucsOrtho: 0,
      shadePlotMode: 0, defaultLights: 1, lightingType: 1, brightness: 0, contrast: 0, ambient: { index: 0, rgb: 3258135347, flags: 0 },
      frozen: frozen.map((n) => H(5, d.layerHandle(n))), clipBoundary: H(5, 0), namedUcs: H(5, 0), baseUcs: H(5, 0),
      background: H(4, 0), visualStyle: H(5, this.d.vars.DICT_VISUALSTYLE ? visualStyle2d(d) : 0), shadePlot: H(4, 0), sun: H(3, 0),
    };
    return this.base('VIEWPORT', { layer }, data).handle;
  }

  /**
   * Floating viewport in a layout. center/size in paper inches; viewCenter in model units (the model point at the
   * viewport center before twist); scale = model units per paper inch (e.g. 100 for 1" = 100'); twist in degrees
   * (positive turns the model counter-clockwise on the sheet, AutoCAD's VIEWTWIST). locked by default.
   */
  viewport({ center, size, viewCenter, scale, twist = 0, layer = '0', locked = true, frozen = [] }) {
    const L = this.d.edit(this.layoutHandle);
    const status = 819808 | (locked ? 0x4000 : 0);
    const vh = size[1] * scale;
    // AutoCAD stores the twist as is and the view center in the twisted display frame (DCS): the model point turned
    // counter-clockwise by the twist
    const t = twist * Math.PI / 180, vc = pt2(viewCenter);
    const dcs = { x: vc.x * Math.cos(t) - vc.y * Math.sin(t), y: vc.x * Math.sin(t) + vc.y * Math.cos(t) };
    const h = this.viewportEntity({ center, size, viewCenter: dcs, viewHeight: vh, twist, status, layer, frozen });
    L.data.viewports.push(H(4, h)); L.data.viewportCount = L.data.viewports.length;
    return h;
  }
}

/**
 * AcDb:AppInfo naming this writer as the last application to save the file, so a drawing it changed doesn't
 * keep the seed's "last saved by an Autodesk application" statement. Layout (Seen in AutoCAD 2021-2025 files):
 * RL 3, string "AppInfoDataList", RL 2, 16 bytes, string comment, 16 bytes, string product XML; strings are
 * RS length (with the null) + UTF-16LE. The two 16-byte values are the same in every file seen and are kept.
 */
export const APP_NAME = 'c3d-dwg';
export function ownAppInfo(src) {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let p = 4;
  const skipStr = () => { p += 2 + dv.getUint16(p, true) * 2; };
  skipStr(); p += 4; const g1 = src.slice(p, p + 16); p += 16; skipStr(); const g2 = src.slice(p, p + 16);
  const out = [];
  const rl = (v) => out.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, v >>> 24);
  const str = (t) => { const n = t.length + 1; out.push(n & 0xFF, n >> 8); for (const ch of t) { const c = ch.charCodeAt(0); out.push(c & 0xFF, c >> 8); } out.push(0, 0); };
  rl(3); str('AppInfoDataList'); rl(2); out.push(...g1);
  str(`This file was last saved by ${APP_NAME}, not by an Autodesk application.`);
  out.push(...g2);
  str(`<ProductInformation name ="${APP_NAME}" build_version="0.1.0" registry_version="24.2" install_id_string="" registry_localeID="1033" git_commit_id=""`);
  return Uint8Array.from(out);
}

/**
 * AcDb:SummaryInfo without the name of whoever last saved the seed, which DWGPROPS would show as this drawing's
 * "Last saved by". Layout (Inferred from the seed's 80 bytes, where the only text is that name): eight strings,
 * each RS length (with the null) + UTF-16LE, of which the sixth is the name; then the editing time and the dates
 * the drawing was made and last saved, which are kept.
 */
export function ownSummaryInfo(src) {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let p = 0;
  for (let i = 0; i < 5; i++) p += 2 + dv.getUint16(p, true) * 2;
  const end = p + 2 + dv.getUint16(p, true) * 2;
  if (end > src.length) return src;
  return Uint8Array.from([...src.slice(0, p), 1, 0, 0, 0, ...src.slice(end)]);
}

/**
 * DWG To PDF.pc3 media for a sheet pw x ph inches (as it lies on the screen). Stock full-bleed sizes where one
 * exists, else a custom "UserDefinedImperial" size, which the plotter's PC3 must define (Plotter Configuration
 * Editor > Custom Paper Sizes). Width/height are the media's own; rotation 1 turns it 90 degrees, as AutoCAD
 * stores them (Seen: ARCH D 24 x 36 media at rotation 1 for a 36 x 24 sheet; a 26 x 18 custom size at rotation 0).
 */
export function mediaFor(pw, ph) {
  const stock = [[24, 36, 'ARCH_full_bleed_D_(24.00_x_36.00_Inches)'], [8.5, 11, 'ANSI_full_bleed_A_(8.50_x_11.00_Inches)'],
    [11, 17, 'ANSI_full_bleed_B_(11.00_x_17.00_Inches)'], [18, 24, 'ARCH_full_bleed_C_(18.00_x_24.00_Inches)'],
    [17, 22, 'ANSI_full_bleed_C_(17.00_x_22.00_Inches)'], [22, 34, 'ANSI_full_bleed_D_(22.00_x_34.00_Inches)'],
    [34, 44, 'ANSI_full_bleed_E_(34.00_x_44.00_Inches)'], [30, 42, 'ARCH_full_bleed_E1_(30.00_x_42.00_Inches)'],
    [36, 48, 'ARCH_full_bleed_E_(36.00_x_48.00_Inches)']];
  for (const [w, h, name] of stock) {
    if (pw === w && ph === h) return { name, w, h, rot: 0 };
    if (pw === h && ph === w) return { name, w, h, rot: 1 };
  }
  return { name: `UserDefinedImperial (${pw.toFixed(2)} x ${ph.toFixed(2)}Inches)`, w: pw, h: ph, rot: 0 };
}

function visualStyle2d(d) {
  if (d._vs2d !== undefined) return d._vs2d;
  const dict = d.rec(d.vars.DICT_VISUALSTYLE.value);
  const i = dict.data.items.findIndex((it) => it.name === '2dWireframe');
  d._vs2d = i >= 0 ? dict.data.itemHandles[i].h.value : 0;
  return d._vs2d;
}

function colorRgbWord(c) {
  if (typeof c === 'number') return (0xC3000000 | c) >>> 0;
  return (0xC2000000 | (c.r << 16) | (c.g << 8) | c.b) >>> 0;
}
