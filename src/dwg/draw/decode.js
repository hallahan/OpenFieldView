// Decoders for standard AutoCAD entities and tables (R2004+ layouts from the ODA public DWG spec),
// built on the c3d-dwg clean-room container/object reader. Civil 3D custom entities are rendered
// from their proxy graphics (display cache) in proxy.js.

import { dataReader, handleReader } from '../dwg.js';

const P2 = (r) => ({ x: r.RD(), y: r.RD() });
const B2 = (r) => ({ x: r.BD(), y: r.BD() });

function entryCommon(r) {
  const name = r.TV(); r.B(); r.B(); // R2007+: 64-flag, xref-dependent (no xref index BS)
  return name;
}

export function decodeLayer(o, ver) {
  const r = dataReader(o, ver);
  const name = entryCommon(r);
  const flags = r.BS();
  const color = r.CMC();
  const h = handleReader(o, ver);
  h.H(o.handle); // xref block
  const plotstyle = h.H(o.handle);
  if (ver >= 21) h.H(o.handle); // material
  const ltype = h.H(o.handle);
  return {
    name, frozen: !!(flags & 1), off: !!(flags & 2) || color.index < 0, locked: !!(flags & 8), plot: !!(flags & 16),
    lw: (flags & 0x03E0) >> 5, color, ltype: ltype.abs,
  };
}

export function decodeStyle(o, ver) {
  const r = dataReader(o, ver);
  const name = entryCommon(r);
  const shape = r.B(), vertical = r.B();
  const fixedHeight = r.BD(), widthFactor = r.BD(), oblique = r.BD(), gen = r.RC(), lastHeight = r.BD();
  const font = r.TV(), bigfont = r.TV();
  return { name, shape: !!shape, fixedHeight, widthFactor, oblique, gen, font, bigfont };
}

export function decodeLtype(o, ver) {
  const r = dataReader(o, ver);
  const name = entryCommon(r);
  const description = r.TV();
  const patternLen = r.BD(); r.RC();
  const n = r.RC();
  const dashes = [];
  for (let i = 0; i < n; i++) {
    const d = { len: r.BD(), shape: r.BS(), xo: r.RD(), yo: r.RD(), scale: r.BD(), rot: r.BD(), flags: r.BS() };
    dashes.push(d);
  }
  if (dashes.some((d) => d.flags & 2)) {
    // R2007+: 512-byte UTF-16 strings area; a text dash's shape number is its byte offset
    const area = r.bytes(ver >= 21 ? 512 : 256);
    for (const d of dashes) if (d.flags & 2) {
      let t = '';
      for (let i = d.shape; i + 1 < area.length; i += ver >= 21 ? 2 : 1) { const c = ver >= 21 ? area[i] | (area[i + 1] << 8) : area[i]; if (!c) break; t += String.fromCharCode(c); }
      d.text = t;
    }
  }
  return { name, description, patternLen, dashes };
}

export function decodeControl(o, ver) {
  const r = dataReader(o, ver);
  const n = r.BL();
  const h = handleReader(o, ver);
  const out = [];
  for (let i = 0; i < n; i++) out.push(h.H(o.handle).abs);
  return out;
}

export function decodeBlockHeader(o, ver) {
  const r = dataReader(o, ver);
  const name = entryCommon(r);
  const anonymous = r.B(), hasAttrs = r.B(), isXref = r.B(), overlaid = r.B(), loaded = r.B();
  let owned = 0;
  if (!isXref && !overlaid) owned = r.BL();
  const base = r.BD3();
  const xrefPath = r.TV();
  let inserts = 0;
  while (r.RC()) inserts++;
  const h = handleReader(o, ver);
  h.H(o.handle); // null handle precedes the BLOCK entity in R2004+ files (seen in samples)
  const blockEnt = h.H(o.handle).abs;
  const ents = [];
  for (let i = 0; i < owned; i++) ents.push(h.H(o.handle).abs);
  const endblk = h.H(o.handle).abs;
  for (let i = 0; i < inserts; i++) h.H(o.handle);
  const layout = h.H(o.handle).abs;
  return { name, anonymous: !!anonymous, isXref: !!isXref, base, xrefPath, blockEnt, ents, endblk, layout };
}

export function decodeLayout(o, ver) {
  const r = dataReader(o, ver);
  const ps = {
    pageSetup: r.TV(), printer: r.TV(), flags: r.BS(),
    margins: { left: r.BD(), bottom: r.BD(), right: r.BD(), top: r.BD() },
    paperW: r.BD(), paperH: r.BD(), paperSize: r.TV(), origin: B2(r), units: r.BS(), rotation: r.BS(), plotType: r.BS(),
    winMin: B2(r), winMax: B2(r), num: r.BD(), den: r.BD(), styleSheet: r.TV(), scaleType: r.BS(), scaleFactor: r.BD(), imgOrigin: B2(r),
  };
  r.BS(); r.BS(); r.BS(); // shade plot
  const name = r.TV(), tab = r.BS(), flag = r.BS();
  const ucsOrigin = r.BD3(), limMin = P2(r), limMax = P2(r), ins = r.BD3(); r.BD3(); r.BD3(); r.BD(); r.BS();
  const extMin = r.BD3(), extMax = r.BD3();
  const nvp = r.BL();
  const h = handleReader(o, ver);
  h.H(o.handle); // plot view
  if (ver >= 21) h.H(o.handle); // visual style
  const block = h.H(o.handle).abs;
  const lastVp = h.H(o.handle).abs;
  h.H(o.handle); h.H(o.handle);
  const vps = [];
  for (let i = 0; i < nvp; i++) vps.push(h.H(o.handle).abs);
  return { name, tab, plot: ps, limMin, limMax, extMin, extMax, block, lastVp, vps };
}

export function decodeViewport(o, ver) {
  const r = dataReader(o, ver);
  const v = { center: r.BD3(), width: r.BD(), height: r.BD() };
  v.target = r.BD3(); v.dir = r.BD3(); v.twist = r.BD(); v.viewHeight = r.BD(); v.lens = r.BD();
  v.front = r.BD(); v.back = r.BD(); v.snapAng = r.BD(); v.viewCenter = P2(r);
  P2(r); P2(r); P2(r); r.BS(); if (ver >= 21) r.BS();
  const nfrozen = r.BL(); v.status = r.BL(); v.styleSheet = r.TV();
  const h = handleReader(o, ver);
  if (ver < 18) h.H(o.handle);
  v.frozen = [];
  for (let i = 0; i < nfrozen; i++) v.frozen.push(h.H(o.handle).abs);
  v.clip = h.H(o.handle).abs;
  return v;
}

// ---------- entities ----------

function lineE(r) {
  const zz = r.B();
  const sx = r.RD(), ex = r.DD(sx), sy = r.RD(), ey = r.DD(sy);
  let sz = 0, ez = 0;
  if (!zz) { sz = r.RD(); ez = r.DD(sz); }
  return { t: 'line', a: { x: sx, y: sy, z: sz }, b: { x: ex, y: ey, z: ez } };
}

function lwpoly(r, ver) {
  const flag = r.BS();
  let width = 0, elev = 0, normal = { x: 0, y: 0, z: 1 };
  if (flag & 4) width = r.BD();
  if (flag & 8) elev = r.BD();
  if (flag & 2) r.BD();
  if (flag & 1) normal = r.BD3();
  const n = r.BL();
  const nb = flag & 16 ? r.BL() : 0;
  const nid = ver >= 24 && flag & 1024 ? r.BL() : 0;
  const nw = flag & 32 ? r.BL() : 0;
  const pts = [];
  let px = 0, py = 0;
  for (let i = 0; i < n; i++) {
    if (i === 0) { px = r.RD(); py = r.RD(); } else { px = r.DD(px); py = r.DD(py); }
    pts.push({ x: px, y: py });
  }
  const bulges = []; for (let i = 0; i < nb; i++) bulges.push(r.BD());
  for (let i = 0; i < nid; i++) r.BL();
  const widths = []; for (let i = 0; i < nw; i++) widths.push([r.BD(), r.BD()]);
  return { t: 'pline', pts, bulges, closed: !!(flag & 512), width, widths, elev, normal };
}

function textE(r, ver, isAttrib) {
  const df = r.RC();
  const elev = df & 1 ? 0 : r.RD();
  const ins = P2(r);
  let align = null;
  if (!(df & 2)) align = { x: r.DD(ins.x), y: r.DD(ins.y) };
  const normal = r.BE(); r.BT();
  const oblique = df & 4 ? 0 : r.RD();
  const rot = df & 8 ? 0 : r.RD();
  const height = r.RD();
  const wf = df & 0x10 ? 1 : r.RD();
  const text = r.TV();
  const gen = df & 0x20 ? 0 : r.BS();
  const halign = df & 0x40 ? 0 : r.BS();
  const valign = df & 0x80 ? 0 : r.BS();
  const e = { t: 'text', ins, align, normal, oblique, rot, height, wf, text, gen, halign, valign };
  if (isAttrib) {
    if (ver >= 24) r.RC();
    let type = 1;
    if (ver >= 32) type = r.RC();
    e.atype = type;
    if (type === 1) { e.tag = r.TV(); r.BS(); e.aflags = r.RC(); }
  }
  return e;
}

function mtextE(r, ver) {
  const ins = r.BD3(), normal = r.BD3(), xdir = r.BD3();
  const rectW = r.BD();
  if (ver >= 21) r.BD();
  const height = r.BD(), attach = r.BS(), drawDir = r.BS();
  r.BD(); r.BD();
  const text = r.TV();
  const lsStyle = r.BS(), lsFactor = r.BD(); r.B();
  let bg = 0;
  if (ver >= 18) { bg = r.BL(); if (bg & 1 || (ver >= 32 && bg & 0x10)) { r.BD(); r.CMC(); r.BL(); } }
  return { t: 'mtext', ins, normal, xdir, rectW, height, attach, drawDir, text, lsStyle, lsFactor, bg };
}

function insertE(r, ver, o) {
  const ins = r.BD3();
  const f = r.BB();
  let sx = 1, sy = 1, sz = 1;
  if (f === 3) {} else if (f === 1) { sy = r.DD(1); sz = r.DD(1); }
  else if (f === 2) { sx = sy = sz = r.RD(); }
  else { sx = r.RD(); sy = r.DD(sx); sz = r.DD(sx); }
  const rot = r.BD(), normal = r.BD3();
  const hasAttr = r.B();
  const nattr = hasAttr && ver >= 18 ? r.BL() : 0;
  const h = handleReader(o, ver);
  const block = h.H(o.handle).abs;
  const attribs = [];
  for (let i = 0; i < nattr; i++) attribs.push(h.H(o.handle).abs);
  return { t: 'insert', ins, sx, sy, sz, rot, normal, block, attribs };
}

function splineE(r, ver) {
  let scenario = r.BL();
  if (ver >= 27) {
    const f1 = r.BL(), kp = r.BL();
    if (f1 & 1) scenario = 2;
    if (kp === 15) scenario = 1;
  }
  const degree = r.BL();
  const e = { t: 'spline', degree, knots: [], ctrl: [], weights: [], fit: [] };
  let nk = 0, nc = 0, nf = 0, weighted = false;
  if (scenario & 2) { r.BD(); r.BD3(); r.BD3(); nf = r.BL(); }
  if (scenario & 1) {
    r.B(); e.closed = !!r.B(); r.B(); r.BD(); r.BD(); nk = r.BL(); nc = r.BL(); weighted = !!r.B();
  }
  for (let i = 0; i < nk; i++) e.knots.push(r.BD());
  for (let i = 0; i < nc; i++) { e.ctrl.push(r.BD3()); e.weights.push(weighted ? r.BD() : 1); }
  for (let i = 0; i < nf; i++) e.fit.push(r.BD3());
  return e;
}

function hatchE(r, ver) {
  const e = { t: 'hatch', paths: [] };
  if (ver >= 18) {
    e.gradient = r.BL(); r.BL(); r.BD(); r.BD(); r.BL(); r.BD();
    const nc = r.BL();
    for (let i = 0; i < nc; i++) { r.BD(); r.CMC(); }
    r.TV();
  }
  e.elev = r.BD(); e.normal = r.BD3(); e.name = r.TV(); e.solid = !!r.B(); r.B();
  const np = r.BL();
  let derived = false;
  for (let p = 0; p < np; p++) {
    const flag = r.BL();
    if (flag & 4) derived = true;
    const path = { flag, segs: [] };
    if (!(flag & 2)) {
      const ns = r.BL();
      for (let s = 0; s < ns; s++) {
        const type = r.RC();
        if (type === 1) path.segs.push({ k: 'line', a: P2(r), b: P2(r) });
        else if (type === 2) path.segs.push({ k: 'arc', c: P2(r), rad: r.BD(), sa: r.BD(), ea: r.BD(), ccw: r.B() });
        else if (type === 3) path.segs.push({ k: 'ell', c: P2(r), maj: P2(r), ratio: r.BD(), sa: r.BD(), ea: r.BD(), ccw: r.B() });
        else if (type === 4) {
          const deg = r.BL(), rat = r.B(); r.B();
          const nk = r.BL(), nc = r.BL();
          const knots = [], ctrl = [], weights = [];
          for (let i = 0; i < nk; i++) knots.push(r.BD());
          for (let i = 0; i < nc; i++) { ctrl.push(P2(r)); weights.push(rat ? r.BD() : 1); }
          if (ver >= 24) { const nf = r.BL(); if (nf) { for (let i = 0; i < nf; i++) P2(r); P2(r); P2(r); } }
          path.segs.push({ k: 'spline', degree: deg, knots, ctrl, weights });
        } else throw new Error('hatch seg type ' + type);
      }
    } else {
      const hasB = r.B(); path.closed = !!r.B();
      const n = r.BL();
      path.pts = []; path.bulges = [];
      for (let i = 0; i < n; i++) { path.pts.push(P2(r)); path.bulges.push(hasB ? r.BD() : 0); }
    }
    r.BL(); // boundary handles count
    e.paths.push(path);
  }
  e.style = r.BS(); e.ptype = r.BS();
  if (!e.solid) {
    e.angle = r.BD(); e.scale = r.BD(); r.B();
    const nl = r.BS();
    e.lines = [];
    for (let i = 0; i < nl; i++) {
      const L = { angle: r.BD(), base: B2(r), off: B2(r), dashes: [] };
      const nd = r.BS();
      for (let j = 0; j < nd; j++) L.dashes.push(r.BD());
      e.lines.push(L);
    }
  }
  return e;
}

function imageLike(r, t) {
  r.BL();
  const p0 = r.BD3(), u = r.BD3(), v = r.BD3(), size = P2(r);
  const disp = r.BS(), clipping = r.B(); r.RC(); r.RC(); r.RC();
  r.B(); // clip mode (R2010+)
  const ctype = r.BS();
  let clip = [];
  if (ctype === 1) clip = [P2(r), P2(r)];
  else { const n = r.BL(); for (let i = 0; i < n; i++) clip.push(P2(r)); }
  return { t, p0, u, v, size, disp, clipping: !!clipping, ctype, clip };
}

export function decodeEntity(o, ver) {
  const r = dataReader(o, ver);
  switch (o.type) {
    case 'LINE': return lineE(r);
    case 'CIRCLE': return { t: 'circle', c: r.BD3(), rad: r.BD(), th: r.BT(), normal: r.BE() };
    case 'ARC': { const c = r.BD3(), rad = r.BD(); r.BT(); const normal = r.BE(); return { t: 'arc', c, rad, normal, sa: r.BD(), ea: r.BD() }; }
    case 'POINT': return { t: 'point', p: { x: r.BD(), y: r.BD(), z: r.BD() } };
    case 'LWPOLYLINE': return lwpoly(r, ver);
    case 'TEXT': return textE(r, ver, false);
    case 'ATTRIB': return textE(r, ver, true);
    case 'MTEXT': return mtextE(r, ver);
    case 'INSERT': return insertE(r, ver, o);
    case 'ELLIPSE': return { t: 'ellipse', c: r.BD3(), maj: r.BD3(), normal: r.BD3(), ratio: r.BD(), sa: r.BD(), ea: r.BD() };
    case 'SPLINE': return splineE(r, ver);
    case 'HATCH': return hatchE(r, ver);
    case 'SOLID': { r.BT(); const z = r.BD(); return { t: 'solid', pts: [P2(r), P2(r), P2(r), P2(r)], normal: r.BE() }; }
    case '3DFACE': {
      const noFlags = r.B(), zz = r.B();
      const a = { x: r.RD(), y: r.RD(), z: zz ? 0 : r.RD() };
      const b = { x: r.DD(a.x), y: r.DD(a.y), z: r.DD(a.z) };
      const c = { x: r.DD(b.x), y: r.DD(b.y), z: r.DD(b.z) };
      const d = { x: r.DD(c.x), y: r.DD(c.y), z: r.DD(c.z) };
      const inv = noFlags ? 0 : r.BS();
      return { t: '3dface', pts: [a, b, c, d], inv };
    }
    case 'POLYLINE_2D': {
      const flags = r.BS(), curve = r.BS(); r.BD(); r.BD(); r.BT(); const elev = r.BD(); const normal = r.BE();
      const n = r.BL(); const h = handleReader(o, ver); const verts = [];
      for (let i = 0; i < n; i++) verts.push(h.H(o.handle).abs);
      return { t: 'poly2d', flags, closed: !!(flags & 1), elev, normal, verts };
    }
    case 'POLYLINE_3D': {
      r.RC(); const flags = r.RC(); const n = r.BL(); const h = handleReader(o, ver); const verts = [];
      for (let i = 0; i < n; i++) verts.push(h.H(o.handle).abs);
      return { t: 'poly3d', closed: !!(flags & 1), verts };
    }
    case 'VERTEX_2D': { const flags = r.RC(); const p = r.BD3(); let sw = r.BD(); if (sw >= 0) r.BD(); const bulge = r.BD(); return { t: 'vertex', flags, p, bulge }; }
    case 'VERTEX_3D': { const flags = r.RC(); return { t: 'vertex', flags, p: r.BD3(), bulge: 0 }; }
    case 'WIPEOUT': return imageLike(r, 'wipeout');
    case 'IMAGE': { const e = imageLike(r, 'image'); const h = handleReader(o, ver); e.def = h.H(o.handle).abs; return e; }
    case 'LEADER': return null;
    default: return null;
  }
}

export function decodeImageDef(o, ver) {
  const r = dataReader(o, ver);
  r.BL(); const size = P2(r); const path = r.TV(); const loaded = r.B(); r.RC(); const pix = P2(r);
  return { size, path, loaded, pix };
}

/** handle of an entity's text style (TEXT/ATTRIB/MTEXT): first handle after common handles. */
export function styleHandle(o, ver) {
  try { return handleReader(o, ver).H(o.handle).abs; } catch { return 0; }
}
