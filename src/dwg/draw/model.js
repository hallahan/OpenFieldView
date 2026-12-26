// Model space as a flat list of lines, fills, text and points in the drawing's own coordinates, for
// drawing on a map. Every entity is taken through block nesting, layer visibility and ByLayer/ByBlock
// colors. This is the model-space part of dwg-plot's build.mjs (which lays a sheet out for plotting),
// without the viewport: nothing is turned, scaled or re-oriented for a view.
//
// Civil 3D objects (surfaces, alignments, parcels, labels) are drawn from their display cache: what
// Civil 3D last drew for them. A COGO point's cache holds its marker and then its label, drawn as in
// Civil 3D: its words where Civil 3D put them, and not the box of its background mask. The label is
// left out when asked (cogoLabels: false).

import { openDwg } from '../dwg.js';
import * as D from './decode.js';
import { proxyPrims } from './proxy.js';

/** Lineweights by their stored index, in hundredths of a millimeter. */
const LW = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const DEFAULT_LW = 25;

/** The tables of a drawing that drawing its entities needs. */
export function loadDrawing(source) {
  const dwg = source instanceof Uint8Array || source instanceof ArrayBuffer ? openDwg(source) : source;
  const ver = dwg.ver;
  const all = [...dwg.objects.values()];
  const of = (t) => all.filter((o) => o.type === t);
  const safe = (f, o) => { try { return f(o, ver); } catch { return undefined; } };
  const layers = new Map(), ltypes = new Map(), styles = new Map(), blocks = new Map(), byName = new Map();
  for (const o of of('LAYER')) { const l = safe(D.decodeLayer, o); if (l) layers.set(o.handle, { ...l, h: o.handle }); }
  for (const o of of('LTYPE')) { const l = safe(D.decodeLtype, o); if (l) ltypes.set(o.handle, l); }
  for (const o of of('STYLE')) { const s = safe(D.decodeStyle, o); if (s) styles.set(o.handle, s); }
  for (const o of of('BLOCK_HEADER')) { const b = safe(D.decodeBlockHeader, o); if (b) { b.handle = o.handle; blocks.set(o.handle, b); byName.set(b.name, b); } }
  const control = (t) => { const o = of(t)[0]; return (o && safe(D.decodeControl, o)) || []; };
  return { dwg, ver, layers, ltypes, styles, blocks, byName, layerOrder: control('LAYER_CONTROL'), ltypeOrder: control('LTYPE_CONTROL') };
}

// 2D affine [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const T = (x, y) => [1, 0, 0, 1, x, y];
const R = (a) => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
const S = (x, y = x) => [x, 0, 0, y, 0, 0];
const ap = (m, p) => [m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]];
const det = (m) => m[0] * m[3] - m[1] * m[2];
const pt = (m, p) => { const [x, y] = ap(m, p); return { x, y }; };
// OCS → WCS (2D part) for extrusion normals; only ±Z normals occur in plan drawings.
const ocs = (n) => (n && n.z < 0 ? [-1, 0, 0, 1, 0, 0] : I);

// An arc is drawn as chords that stay within TOLERANCE drawing units of it, so a road curve of a thousand
// feet radius gets finer steps than a manhole lid; never coarser than 64 chords to a circle, nor more than
// MAX_CHORDS to an arc. The radius is the entity's own: a block inserted much enlarged is coarser by as much.
const TOLERANCE = 0.01;
const MAX_CHORDS = 2000;
const chords = (sweep, r, least) => {
  const step = Math.min(Math.PI / 32, 2 * Math.acos(Math.max(-1, 1 - TOLERANCE / Math.max(Math.abs(r), 1e-9))));
  return Math.min(MAX_CHORDS, Math.max(least, Math.ceil(Math.abs(sweep) / step)));
};

export function arcPts(cx, cy, r, sa, ea, ccw = true) {
  if (!ccw) [sa, ea] = [ea, sa];
  while (ea <= sa) ea += 2 * Math.PI;
  if (ea - sa > 2 * Math.PI + 1e-9) ea = sa + 2 * Math.PI;
  const n = chords(ea - sa, r, 4);
  const out = [];
  for (let i = 0; i <= n; i++) { const a = sa + ((ea - sa) * i) / n; out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }); }
  return ccw ? out : out.reverse();
}
function bulgePts(a, b, bulge) {
  if (!bulge) return [b];
  const th = 4 * Math.atan(bulge), dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
  if (L < 1e-12) return [b];
  const r = L / (2 * Math.sin(th / 2));
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, h = r * Math.cos(th / 2);
  const cx = mx - (h * dy) / L, cy = my + (h * dx) / L;
  const sa = Math.atan2(a.y - cy, a.x - cx);
  const n = chords(th, r, 2);
  const out = [];
  for (let i = 1; i <= n; i++) { const t = sa + (th * i) / n; out.push({ x: cx + Math.abs(r) * Math.cos(t), y: cy + Math.abs(r) * Math.sin(t) }); }
  out[out.length - 1] = b;
  return out;
}
/**
 * A polyline with width as AutoCAD fills it, in the polyline's own plane: a four-sided face for each
 * stretch between two of its points (each chord of an arc), as wide as the polyline is at either end,
 * and a wedge on the outside of each bend. A stretch of no width is a thin line, as AutoCAD draws it.
 * Null for a polyline with no width anywhere. A width at a vertex is taken before the constant width, as
 * in AutoCAD.
 */
export function wideFaces(e) {
  const n = e.pts.length, segs = n - (e.closed ? 0 : 1);
  const widthsAt = (i) => { const w = e.widths?.[i]; return w && (w[0] || w[1]) ? w : [e.width || 0, e.width || 0]; };
  const parts = [];
  for (let i = 0; i < segs; i++) {
    const a = e.pts[i], b = e.pts[(i + 1) % n], [w0, w1] = widthsAt(i);
    const chord = bulgePts(a, b, e.bulges?.[i] || 0);
    let p = a;
    chord.forEach((q, j) => { parts.push({ a: p, b: q, wa: w0 + ((w1 - w0) * j) / chord.length, wb: w0 + ((w1 - w0) * (j + 1)) / chord.length }); p = q; });
  }
  if (!parts.some((s) => s.wa > 0 || s.wb > 0)) return null;
  const off = (p, nrm, w) => ({ x: p.x + (nrm.x * w) / 2, y: p.y + (nrm.y * w) / 2 });
  const cross = (u, v) => u.x * v.y - u.y * v.x;
  const faces = [], thin = [];
  const kept = [];
  for (const s of parts) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, L = Math.hypot(dx, dy);
    if (!(L > 0)) continue;
    if (!(s.wa > 0 || s.wb > 0)) { thin.push([s.a, s.b]); continue; }
    s.d = { x: dx / L, y: dy / L };
    s.nrm = { x: -s.d.y, y: s.d.x };
    faces.push([off(s.a, s.nrm, s.wa), off(s.b, s.nrm, s.wb), off(s.b, s.nrm, -s.wb), off(s.a, s.nrm, -s.wa)]);
    kept.push(s);
  }
  // the outside of each bend between two wide stretches: mitered, or cut off where the miter would run long
  const pairs = kept.map((s, i) => [s, kept[i + 1] ?? (e.closed ? kept[0] : null)]);
  for (const [s, t] of pairs) {
    if (!t || t === s || s.b !== t.a || !(s.wb > 0) || !(t.wa > 0)) continue;
    const turn = cross(s.d, t.d);
    if (Math.abs(turn) < 1e-9) continue;
    const out = turn > 0 ? -1 : 1, v = s.b;
    const c1 = off(v, s.nrm, out * s.wb), c2 = off(v, t.nrm, out * t.wa);
    const u = cross({ x: c2.x - c1.x, y: c2.y - c1.y }, t.d) / turn;
    const m = { x: c1.x + s.d.x * u, y: c1.y + s.d.y * u };
    faces.push(Math.hypot(m.x - v.x, m.y - v.y) <= 2 * Math.max(s.wb, t.wa) ? [v, c1, m, c2] : [v, c1, c2]);
  }
  return { faces, thin };
}

/** Most strokes a hatch's pattern is drawn with: a denser one is a light fill, as before. */
export const MAX_PATTERN_STROKES = 40000;

/**
 * A hatch's pattern as strokes inside its loops (even-odd, so islands stay clear). Each of the pattern's
 * lines is a family of parallel lines through its base point, one offset apart, dashed by its dash list:
 * positive a dash, negative a gap, zero a dot. A hatch keeps its pattern already scaled and turned, in
 * its own plane, as AutoCAD drew it. Null when the pattern would take more than `max` strokes.
 */
export function patternStrokes(loops, lines, max = MAX_PATTERN_STROKES) {
  const edges = [];
  for (const l of loops) for (let i = 0; i < l.length; i++) edges.push([l[i], l[(i + 1) % l.length]]);
  if (!edges.length || !lines?.length) return null;
  const out = [];
  for (const L of lines) {
    const u = { x: Math.cos(L.angle), y: Math.sin(L.angle) }, n = { x: -u.y, y: u.x };
    // the offset also slides each next line along itself, which moves where its dashes fall
    const step = L.off.x * n.x + L.off.y * n.y;
    if (!(Math.abs(step) > 1e-9)) continue;
    // which of the family's lines cross the loops: from where the loops reach across it
    let lo = Infinity, hi = -Infinity;
    for (const [a] of edges) { const d = (a.x - L.base.x) * n.x + (a.y - L.base.y) * n.y; lo = Math.min(lo, d); hi = Math.max(hi, d); }
    const k0 = Math.ceil(Math.min(lo / step, hi / step)), k1 = Math.floor(Math.max(lo / step, hi / step));
    if (k1 - k0 > max) return null;
    const dashes = L.dashes ?? [], period = dashes.reduce((s, d) => s + Math.abs(d), 0);
    const dot = Math.abs(step) / 50;
    for (let k = k0; k <= k1; k++) {
      // this line: o + t u, where its dashes start at t = 0
      const o = { x: L.base.x + L.off.x * k, y: L.base.y + L.off.y * k };
      const ts = [];
      for (const [a, b] of edges) {
        const da = (a.x - o.x) * n.x + (a.y - o.y) * n.y, db = (b.x - o.x) * n.x + (b.y - o.y) * n.y;
        if (da > 0 === db > 0) continue;
        const ta = (a.x - o.x) * u.x + (a.y - o.y) * u.y, tb = (b.x - o.x) * u.x + (b.y - o.y) * u.y;
        ts.push(ta + ((tb - ta) * da) / (da - db));
      }
      ts.sort((p, q) => p - q);
      const at = (t) => [o.x + u.x * t, o.y + u.y * t];
      for (let i = 0; i + 1 < ts.length; i += 2) {
        const t0 = ts[i], t1 = ts[i + 1];
        if (!(t1 > t0)) continue;
        if (!(period > 0)) { out.push([at(t0), at(t1)]); continue; }
        if ((t1 - t0) / period > max) return null;
        for (let c = Math.floor(t0 / period) * period; c < t1; c += period) {
          let s = c;
          for (const d of dashes) {
            const len = Math.abs(d), a = Math.max(s, t0), b = Math.min(d === 0 ? s + dot : s + len, t1);
            if (d >= 0 && b > a) out.push([at(a), at(b)]);
            s += len;
          }
          if (out.length > max) return null;
        }
      }
      if (out.length > max) return null;
    }
  }
  return out;
}

export function ellPts(c, maj, ratio, sa, ea) {
  const ang = Math.atan2(maj.y, maj.x), a = Math.hypot(maj.x, maj.y), b = a * ratio;
  while (ea <= sa) ea += 2 * Math.PI;
  const n = chords(ea - sa, a, 8);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = sa + ((ea - sa) * i) / n, x = a * Math.cos(t), y = b * Math.sin(t);
    out.push({ x: c.x + x * Math.cos(ang) - y * Math.sin(ang), y: c.y + x * Math.sin(ang) + y * Math.cos(ang) });
  }
  return out;
}
export function deBoor(deg, knots, ctrl, weights, n = 64) {
  const out = [];
  const lo = knots[deg], hi = knots[knots.length - deg - 1];
  const segs = Math.max(n, ctrl.length * 8);
  for (let s = 0; s <= segs; s++) {
    const t = lo + ((hi - lo) * s) / segs;
    let k = deg;
    while (k < knots.length - deg - 2 && t >= knots[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= deg; j++) { const c = ctrl[k - deg + j], w = weights[k - deg + j] ?? 1; d.push([c.x * w, c.y * w, w]); }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = k - deg + j, den = knots[i + deg - r + 1] - knots[i];
      const al = den ? (t - knots[i]) / den : 0;
      d[j] = [0, 1, 2].map((q) => (1 - al) * d[j - 1][q] + al * d[j][q]);
    }
    out.push({ x: d[deg][0] / d[deg][2], y: d[deg][1] / d[deg][2] });
  }
  return out;
}
function catmull(pts, n = 8) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 1; s <= n; s++) {
      const t = s / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return out;
}

/** Hatch boundary loops (OCS) as point lists. */
function hatchLoops(e) {
  const loops = [];
  for (const p of e.paths) {
    let pts = [];
    if (p.pts) {
      pts.push(p.pts[0]);
      const n = p.pts.length;
      for (let i = 0; i < n - (p.closed ? 0 : 1); i++) pts.push(...bulgePts(p.pts[i], p.pts[(i + 1) % n], p.bulges[i]));
    } else {
      for (const s of p.segs) {
        let q;
        if (s.k === 'line') q = [s.a, s.b];
        else if (s.k === 'arc') q = s.ccw ? arcPts(s.c.x, s.c.y, s.rad, s.sa, s.ea) : arcPts(s.c.x, s.c.y, s.rad, -s.ea, -s.sa).reverse();
        else if (s.k === 'ell') q = s.ccw ? ellPts(s.c, s.maj, s.ratio, s.sa, s.ea) : ellPts(s.c, s.maj, s.ratio, -s.ea, -s.sa).reverse();
        else q = deBoor(s.degree, s.knots, s.ctrl, s.weights);
        if (pts.length && q.length && Math.hypot(pts[pts.length - 1].x - q[0].x, pts[pts.length - 1].y - q[0].y) < 1e-9) q = q.slice(1);
        pts.push(...q);
      }
    }
    loops.push(pts);
  }
  return loops;
}

// AutoCAD's color index as RGB.
const BASE = { 1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0], 4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255], 7: [0, 0, 0], 8: [128, 128, 128], 9: [192, 192, 192] };
export function aci(i) {
  if (BASE[i]) return BASE[i];
  if (i >= 250 && i <= 255) { const v = [51, 80, 105, 130, 190, 255][i - 250]; return [v, v, v]; }
  if (!(i >= 10 && i <= 249)) return [0, 0, 0];
  const h = Math.floor((i - 10) / 10) * 15, sub = (i - 10) % 10;
  const v = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3][sub], s = sub % 2 ? 0.5 : 1;
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [5, 3, 1].map((n) => Math.round(f(n) * 255));
}
const hex2 = (n) => n.toString(16).padStart(2, '0');
/** A resolved color as { color: '#rrggbb', fg }: fg marks color 7, which is black on paper and white on a dark screen. */
function paint(c) {
  if (!c) return { color: '#000000', fg: true };
  if (c.rgb != null) return { color: '#' + c.rgb.toString(16).padStart(6, '0'), fg: false };
  const i = c.aci ?? 7;
  return { color: '#' + aci(i).map(hex2).join(''), fg: i === 7 || i === 0 };
}

/** MTEXT with its formatting codes taken out: what the text says, with line breaks. */
export function plainText(s) {
  return String(s ?? '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[cC]/g, '⌀').replace(/%%[uUoO]/g, '')
    .replace(/\\S([^;]*?)[#^/]([^;]*?);/g, '$1/$2')
    .replace(/\\[PX]/g, '\n')
    .replace(/\\~/g, ' ')
    .replace(/\\[ACFHQTWfpacqtw][^;\\]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\([\\{}])/g, '\u0001$1')
    .replace(/[{}]/g, '')
    .replace(/\u0001/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * modelSpace(drawing, { cogoLabels = true }) →
 *   { layers: [{ name, color, off }],
 *     prims:  [{ k: 'line', d: [[[x, y], ...], ...], closed, dashed, lw }
 *              | { k: 'fill', d: [ring, ...], pattern }
 *              | { k: 'text', at: [x, y], height, rotation, text, h, v }
 *              | { k: 'point', at: [x, y] }],
 *     stats:  { drawn: { TYPE: n }, skipped: { TYPE: n }, hiddenLayer: n } }
 * Every prim also has color ('#rrggbb'), fg (true for color 7), layer (a name) and src (the entity type),
 * and props, what a .dxf says about the entity beyond its shape: { label: value }.
 * lw is in hundredths of a millimeter. A text's h and v say where its `at` sits on it: 'left', 'center'
 * or 'right', and 'bottom', 'middle' or 'top'; rotation is in radians, counterclockwise from east.
 * `drawing` is the bytes of a file, an opened drawing, or what loadDrawing() returned.
 */
export function modelSpace(drawing, opts = {}) {
  const Dw = drawing && drawing.layerOrder ? drawing : loadDrawing(drawing);
  const { dwg, ver, layers, ltypes, blocks, byName, layerOrder, ltypeOrder } = Dw;
  // A .dxf comes with its entities already in the shapes decode.js gives (src/dxf.ts).
  const decode = Dw.decode ?? ((o) => D.decodeEntity(o, ver));
  const stats = { drawn: {}, skipped: {}, hiddenLayer: 0 };
  const bump = (k, t) => { stats[k][t] = (stats[k][t] || 0) + 1; };

  const layerOf = (h) => layers.get(h) || { name: '?', color: { rgb: 0xC3000007 }, lw: 31, plot: true };
  const layerAci = (ly) => { const v = ly.color.rgb >>> 0, m = v >>> 24; if (m === 0xC3) return { aci: v & 0xFF }; if (m === 0xC2) return { rgb: v & 0xFFFFFF }; return { aci: Math.abs(ly.color.index) || 7 }; };
  const hidden = (l) => l.off || l.frozen || !l.plot;

  const out = [];
  let cur = null;
  // ctx: { m (to world), layer (inherited by layer 0 inside a block), color, lw, ltype }
  function resolve(o, ctx) {
    const c = o.common;
    const ly = layerOf(o.handles.layer?.abs);
    const effLy = ly.name === '0' && ctx.layer ? ctx.layer : ly;
    // visibility: own layer and (for layer 0 inside blocks) the insert's layer
    for (const l of [ly, effLy]) if (hidden(l)) return null;
    let color;
    const enc = c.color || { index: 256 };
    if (enc.rgb !== undefined && (enc.rgb >>> 24) === 0xC2) color = { rgb: enc.rgb & 0xFFFFFF };
    else if (enc.index === 256 || enc.index === undefined) color = layerAci(effLy);
    else if (enc.index === 0) color = ctx.color || { aci: 7 };
    else color = { aci: enc.index };
    let lw = c.lineweight;
    if (lw === 29) lw = effLy.lw; else if (lw === 30) lw = ctx.lw ?? 31;
    lw = lw >= 0 && lw < LW.length ? LW[lw] : (ctx.lw ?? DEFAULT_LW);
    let lt;
    if (c.ltflags === 0) lt = effLy.ltype; else if (c.ltflags === 1) lt = ctx.ltype; else if (c.ltflags === 2) lt = null; else lt = o.handles.ltype?.abs;
    return { layer: effLy, color, lw, lt };
  }
  const dashed = (lt) => { const t = lt && ltypes.get(lt); return !!t && t.dashes.some((d) => d.len < 0); };
  const common = (P) => ({ ...paint(P.color), layer: P.layer.name, src: cur?.type, ...(cur?.props ? { props: cur.props } : {}) });

  function emitPath(subpaths, closed, P, ctx, fill = false, pattern = false, wide = false, stroked = false) {
    const d = subpaths.map((pts) => pts.map((p) => ap(ctx.m, p))).filter((s) => s.length >= (fill ? 3 : 2));
    if (!d.length) return;
    if (fill) out.push({ k: 'fill', d, pattern, ...(wide ? { wide: true } : {}), ...(stroked ? { stroked: true } : {}), ...common(P) });
    else out.push({ k: 'line', d, closed, dashed: dashed(P.lt), lw: P.lw, ...common(P) });
  }
  function emitText(at, rotation, height, text, h, v, P, ctx) {
    const m = mul(ctx.m, mul(T(at.x, at.y), R(rotation)));
    const scale = Math.sqrt(Math.abs(det(ctx.m)));
    if (!text || !(height * scale > 0)) return;
    out.push({ k: 'text', at: [m[4], m[5]], height: height * scale, rotation: Math.atan2(m[1], m[0]), text, h, v, ...common(P) });
  }

  function drawEntity(o, ctx, depth = 0) {
    if (!o || !o.isEntity) return;
    if (o.common.invisible & 1) { bump('skipped', 'invisible'); return; }
    if (['BLOCK', 'ENDBLK', 'SEQEND', 'ATTDEF', 'VERTEX_2D', 'VERTEX_3D', 'VIEWPORT'].includes(o.type)) return;
    const P = resolve(o, ctx);
    if (!P) { stats.hiddenLayer++; return; }
    let e = null;
    try { e = decode(o); } catch { bump('skipped', o.type + ':decode'); return; }
    if (!e) {
      let prims = null;
      try { prims = proxyPrims(o); } catch { /* an unreadable display cache: skipped below */ }
      if (prims && standIn(o, prims)) { bump('skipped', o.type + ' (saved without its picture)'); return; }
      if (prims) { drawProxy(o, prims, P, ctx); bump('drawn', o.type + ' (as last drawn)'); return; }
      bump('skipped', o.type); return;
    }
    bump('drawn', o.type);
    const N = ocs(e.normal);
    switch (e.t) {
      case 'line': emitPath([[e.a, e.b]], false, P, ctx); break;
      case 'circle': emitPath([arcPts(e.c.x, e.c.y, e.rad, 0, 2 * Math.PI).map((p) => pt(N, p))], true, P, ctx); break;
      case 'arc': emitPath([arcPts(e.c.x, e.c.y, e.rad, e.sa, e.ea).map((p) => pt(N, p))], false, P, ctx); break;
      case 'ellipse': emitPath([ellPts(e.c, e.maj, e.ratio, e.sa, e.ea)], false, P, ctx); break;
      case 'pline': {
        if (!e.pts.length) break;
        const pts = [e.pts[0]], n = e.pts.length;
        for (let i = 0; i < n - (e.closed ? 0 : 1); i++) pts.push(...bulgePts(e.pts[i], e.pts[(i + 1) % n], e.bulges[i] || 0));
        // a polyline with width is filled, as AutoCAD draws it
        const wide = wideFaces(e);
        if (wide) {
          emitPath(wide.faces.map((f) => f.map((p) => pt(N, p))), true, P, ctx, true, false, true);
          if (wide.thin.length) emitPath(wide.thin.map((s) => s.map((p) => pt(N, p))), false, P, ctx);
          break;
        }
        emitPath([pts.map((p) => pt(N, p))], e.closed, P, ctx);
        break;
      }
      case 'poly2d': case 'poly3d': {
        const vs = e.verts.map((h) => { try { return decode(dwg.objects.get(h)); } catch { return null; } }).filter(Boolean);
        if (!vs.length) break;
        const pts = [vs[0].p];
        for (let i = 0; i < vs.length - (e.closed ? 0 : 1); i++) pts.push(...bulgePts(vs[i].p, vs[(i + 1) % vs.length].p, vs[i].bulge));
        emitPath([pts.map((p) => pt(N, p))], e.closed, P, ctx);
        break;
      }
      case 'spline': {
        const pts = e.ctrl.length ? deBoor(e.degree, e.knots, e.ctrl, e.weights) : catmull(e.fit);
        emitPath([pts], !!e.closed, P, ctx);
        break;
      }
      case 'solid': { const [a, b, c, d] = e.pts.map((p) => pt(N, p)); emitPath([[a, b, d, c]], true, P, ctx, true); break; }
      case '3dface': emitPath([e.pts], true, P, ctx); break;
      case 'point': { const [x, y] = ap(ctx.m, e.p); out.push({ k: 'point', at: [x, y], ...common(P) }); break; }
      case 'hatch': {
        const own = hatchLoops(e).filter((l) => l.length > 2);
        const pattern = !(e.solid || e.gradient);
        // a pattern is drawn in its strokes, as AutoCAD draws it; one too dense for that is a light fill
        const strokes = pattern ? patternStrokes(own, e.lines) : null;
        emitPath(own.map((l) => l.map((p) => pt(N, p))), true, P, ctx, true, pattern, false, !!strokes);
        if (strokes?.length) emitPath(strokes.map((s) => s.map(([x, y]) => pt(N, { x, y }))), false, { ...P, lt: null }, ctx);
        break;
      }
      // A wipeout hides what is under it and an image is a picture file beside the drawing: neither is drawn.
      case 'wipeout': case 'image': break;
      case 'text': {
        if (e.atype && e.atype !== 1) break;
        if (e.aflags & 1) break; // invisible attribute
        const N2 = ocs(e.normal);
        if ((e.halign === 3 || e.halign === 5) && e.align) {
          // aligned or fit: along the baseline from the insertion point to the alignment point
          const a = pt(N2, e.ins), b = pt(N2, e.align);
          emitText(a, Math.atan2(b.y - a.y, b.x - a.x), e.height, e.text, 'left', 'bottom', P, ctx);
          break;
        }
        const q = pt(N2, (e.halign || e.valign) && e.align ? e.align : e.ins);
        const h = e.halign === 1 || e.halign === 4 ? 'center' : e.halign === 2 ? 'right' : 'left';
        const v = e.halign === 4 || e.valign === 2 ? 'middle' : e.valign === 3 ? 'top' : 'bottom';
        emitText(q, N2 === I ? e.rot : Math.PI - e.rot, e.height, plainText(e.text), h, v, P, ctx);
        break;
      }
      case 'mtext': {
        const col = (e.attach - 1) % 3, row = Math.floor((e.attach - 1) / 3);
        emitText(e.ins, Math.atan2(e.xdir.y, e.xdir.x), e.height, plainText(e.text), ['left', 'center', 'right'][col] ?? 'left', ['top', 'middle', 'bottom'][row] ?? 'top', P, ctx);
        break;
      }
      case 'insert': {
        const b = blocks.get(e.block);
        if (!b || depth > 12) break;
        const N2 = ocs(e.normal);
        const ip = pt(N2, e.ins);
        const m = mul(ctx.m, mul(T(ip.x, ip.y), mul(N2, mul(R(e.rot), mul(S(e.sx, e.sy), T(-b.base.x, -b.base.y))))));
        const sub = { m, layer: P.layer, color: P.color, lw: P.lw, ltype: P.lt };
        for (const h of b.ents) drawEntity(dwg.objects.get(h), sub, depth + 1);
        for (const h of e.attribs) drawEntity(dwg.objects.get(h), ctx, depth + 1);
        break;
      }
    }
  }

  // A drawing saved with proxy graphics turned off keeps no picture of its Civil 3D objects: each has
  // only a box around it and its class name as text, such as "AeccDbAlignment (AeccLand130)".
  const standIn = (o, prims) => !!o.className && prims.some((q) => q.k === 'text' && q.text.startsWith(o.className + ' ('));

  function drawProxy(o, prims, P, ctx) {
    if (o.type === 'AECC_COGO_POINT' && opts.cogoLabels === false) {
      // the marker is everything drawn before the label's mask or first text
      const mask = prims.findIndex((q) => q.mask), text = prims.findIndex((q) => q.k === 'text');
      const start = mask >= 0 ? mask : text;
      if (start >= 0) prims = prims.slice(0, start);
    }
    for (const q of prims) {
      let Q = P;
      if (q.layer !== null && q.layer !== undefined && layerOrder[q.layer]) {
        const ly = layerOf(layerOrder[q.layer]);
        if (hidden(ly)) continue;
        Q = { ...P, layer: ly, color: layerAci(ly), lw: ly.lw < LW.length ? LW[ly.lw] : P.lw, lt: ly.ltype };
      }
      if (q.rgb !== null && q.rgb !== undefined) Q = { ...Q, color: { rgb: q.rgb } };
      else if (q.color !== 256 && q.color !== undefined) Q = { ...Q, color: q.color === 0 ? P.color : { aci: q.color } };
      if (q.lw >= 0) Q = { ...Q, lw: q.lw };
      if (q.ltype !== null && q.ltype !== undefined && q.ltype !== 32767 && ltypeOrder[q.ltype]) Q = { ...Q, lt: ltypeOrder[q.ltype] };
      switch (q.k) {
        case 'poly': emitPath([q.pts], q.closed, Q, ctx, q.fill); break;
        case 'circle': emitPath([arcPts(q.c.x, q.c.y, q.r, 0, 2 * Math.PI)], true, Q, ctx, q.fill); break;
        case 'arc': {
          const ea = q.sa + q.sweep;
          const pts = q.sweep >= 0 ? arcPts(q.c.x, q.c.y, q.r, q.sa, ea) : arcPts(q.c.x, q.c.y, q.r, ea, q.sa).reverse();
          if (q.closed) pts.push(q.c);
          emitPath([pts], q.closed, Q, ctx, q.fill);
          break;
        }
        case 'shell':
          // a label's mask hides what is under it: not drawn
          if (!q.fill || q.mask) break;
          emitPath(q.faces.filter((f) => !f.hole).map((f) => f.f.map((i) => q.v[i])), true, Q, ctx, true);
          break;
        case 'text':
          if (q.text.trim()) emitText(q.at, q.rot, q.height, q.text, 'left', 'bottom', Q, ctx);
          break;
      }
    }
  }

  const ms = byName.get('*Model_Space') ?? byName.get('*MODEL_SPACE');
  for (const h of ms?.ents ?? []) { cur = dwg.objects.get(h); drawEntity(cur, { m: I }); }
  const shown = [...layers.values()].map((l) => ({ name: l.name, ...paint(layerAci(l)), off: hidden(l) }));
  return { layers: shown, prims: out, stats };
}
