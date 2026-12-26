// Proxy graphics (display cache) decoder for custom entities: Civil 3D COGO points, surfaces,
// labels, parcels, feature lines, and multileaders. Output is a flat list of primitives in the
// entity's world coordinates, each carrying the current subentity traits (layer index, color, ...).

import { graphicsBytes } from '../graphics.js';

const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const pt = (d, at) => ({ x: d.getFloat64(at, true), y: d.getFloat64(at + 8, true), z: d.getFloat64(at + 16, true) });

function ustr(d, at) {
  let s = '', p = at;
  for (; p + 1 < d.byteLength; p += 2) { const c = d.getUint16(p, true); if (!c) { p += 2; break; } s += String.fromCharCode(c); }
  p = (p + 3) & ~3;
  return [s, p];
}

export function proxyPrims(o) {
  const g = graphicsBytes(o);
  if (!g || g.length < 8) return null;
  const d = dv(g);
  const count = d.getUint32(4, true);
  const out = [];
  const st = { layer: null, color: 256, ltype: null, lw: -1, fill: false, rgb: null };
  const mats = [];
  let p = 8;
  const tr = (q) => {
    if (!mats.length) return q;
    const m = mats[mats.length - 1];
    return { x: m[0] * q.x + m[1] * q.y + m[2] * q.z + m[3], y: m[4] * q.x + m[5] * q.y + m[6] * q.z + m[7], z: m[8] * q.x + m[9] * q.y + m[10] * q.z + m[11] };
  };
  const trv = (q) => { const a = tr({ x: 0, y: 0, z: 0 }), b = tr(q); return { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }; };
  const traits = () => ({ layer: st.layer, color: st.color, rgb: st.rgb, ltype: st.ltype, lw: st.lw });
  for (let i = 0; i < count && p + 8 <= g.length; i++) {
    const size = d.getUint32(p, true), op = d.getUint32(p + 4, true);
    if (size < 8) break;
    const b = p + 8;
    try {
      switch (op) {
        case 2: out.push({ k: 'circle', c: tr(pt(d, b)), r: d.getFloat64(b + 24, true), fill: st.fill, ...traits() }); break;
        case 4: {
          const c = tr(pt(d, b)), r = d.getFloat64(b + 24, true), n = pt(d, b + 32), sv = trv(pt(d, b + 56)), sweep = d.getFloat64(b + 80, true);
          const type = d.getUint32(b + 88, true);
          let sa = Math.atan2(sv.y, sv.x); let sw = n.z < 0 ? -sweep : sweep;
          out.push({ k: 'arc', c, r, sa, sweep: sw, closed: type !== 0, fill: st.fill && type !== 0, ...traits() });
          break;
        }
        case 6: case 7: case 32: {
          const n = d.getUint32(b, true), pts = [];
          for (let j = 0; j < n; j++) pts.push(tr(pt(d, b + 4 + j * 24)));
          out.push({ k: 'poly', pts, closed: op === 7, fill: op === 7 && st.fill, ...traits() });
          break;
        }
        case 9: {
          const nv = d.getUint32(b, true), v = [];
          for (let j = 0; j < nv; j++) v.push(tr(pt(d, b + 4 + j * 24)));
          let q = b + 4 + nv * 24;
          const ne = d.getUint32(q, true); q += 4;
          const faces = [];
          let read = 0;
          while (read < ne) {
            const c = d.getInt32(q, true); q += 4; read++;
            const f = [];
            for (let j = 0; j < Math.abs(c); j++) { f.push(d.getUint32(q, true)); q += 4; read++; }
            faces.push({ hole: c < 0, f });
          }
          // a two-triangle shell drawn just before label text is Civil 3D's text mask (background fill);
          // one in another color is found by where it is, below (labelMasks)
          const mask = faces.length <= 8 && st.color === 7 && st.fill;
          out.push({ k: 'shell', v, faces, fill: st.fill || mask, mask, ...traits() });
          break;
        }
        case 10: case 11: case 36: case 38: {
          const at = tr(pt(d, b)), nrm = pt(d, b + 24), dir = trv(pt(d, b + 48));
          let text, q, height, wf, obl, font = '', typeface = '';
          if (op === 38) {
            [text, q] = ustr(d, b + 72);
            q += 8; height = d.getFloat64(q, true); wf = d.getFloat64(q + 8, true); obl = d.getFloat64(q + 16, true);
            // then flags and the text style: typeface (often empty) and font file, as UTF-16 strings
            const strs = [];
            for (let j = q + 32; j + 1 < p + size; j += 2) {
              if (d.getUint16(j, true) >= 32) { const [str, nq] = ustr(d, j); strs.push(str); j = nq - 2; }
            }
            const ff = strs.map((x) => x.match(/[\w\- .]+\.(shx|ttf|ttc|otf)$/i)).find(Boolean);
            font = ff ? ff[0].trim() : '';
            typeface = strs.find((x) => x !== font) || '';
          } else if (op === 36) {
            // Unicode text: height, width factor and oblique angle come before the text, as in the
            // one-byte text chunk (Seen: every one of the 5,383 such chunks in five public Civil 3D samples).
            height = d.getFloat64(b + 72, true); wf = d.getFloat64(b + 80, true); obl = d.getFloat64(b + 88, true);
            [text] = ustr(d, b + 96);
          } else {
            height = d.getFloat64(b + 72, true); wf = d.getFloat64(b + 80, true); obl = d.getFloat64(b + 88, true);
            text = ''; for (let j = b + 96; j < p + size && g[j]; j++) text += String.fromCharCode(g[j]);
          }
          const scale = Math.hypot(dir.x, dir.y) || 1;
          out.push({ k: 'text', at, mirror: nrm.z < 0, rot: Math.atan2(dir.y, dir.x), height: height * (mats.length ? scale : 1), wf, obl, text, font, typeface, ...traits() });
          break;
        }
        case 14: st.color = d.getUint32(b, true); st.rgb = null; break;
        case 16: st.layer = d.getUint32(b, true); break;
        case 18: st.ltype = d.getUint32(b, true); break;
        case 20: st.fill = d.getUint32(b, true) === 1; break;
        case 22: {
          const v = d.getUint32(b, true), m = v >>> 24;
          if (m === 0xC2) st.rgb = v & 0xFFFFFF; else if (m === 0xC3) { st.color = v & 0xFF; st.rgb = null; }
          else if (m === 0xC0) { st.color = 256; st.rgb = null; } else if (m === 0xC1) { st.color = 0; st.rgb = null; }
          break;
        }
        case 23: st.lw = d.getInt32(b, true); break;
        case 29: case 30: {
          const m = []; for (let j = 0; j < 16; j++) m.push(d.getFloat64(b + j * 8, true));
          if (mats.length) { const a = mats[mats.length - 1]; mats.push(mul(a, m)); } else mats.push(m);
          break;
        }
        case 31: mats.pop(); break;
        default: break;
      }
    } catch (e) { /* skip malformed chunk */ }
    p += size;
  }
  labelMasks(out);
  return out;
}

/** Most triangles a label's mask is made of: two for its box in most labels, four in some. */
const MASK_FACES = 8;

/**
 * Marks each label mask: a box of a few triangles drawn just before the label's text, with that text
 * starting inside it. Its color is no sign of one: the five public Civil 3D samples paint it in
 * color 7, another drawing in color 250. Drawn as a fill, it is a gray box where the label's words
 * should be.
 */
function labelMasks(prims) {
  for (let i = 0; i + 1 < prims.length; i++) {
    const q = prims[i], t = prims[i + 1];
    if (q.k !== 'shell' || q.mask || t.k !== 'text' || !q.faces.length || q.faces.length > MASK_FACES) continue;
    if (q.faces.some((f) => f.f.length !== 3 || f.hole)) continue;
    if (q.faces.some((f) => inTriangle(t.at, ...f.f.map((j) => q.v[j])))) q.mask = true;
  }
}

/** Whether a point is in a triangle or on its edge, in plan. Worked out from a corner: squared, state plane coordinates would lose their last digits. */
function inTriangle(p, a, b, c) {
  if (!a || !b || !c) return false;
  const P = { x: p.x - a.x, y: p.y - a.y }, B = { x: b.x - a.x, y: b.y - a.y }, C = { x: c.x - a.x, y: c.y - a.y };
  const side = (u, v) => (v.x - u.x) * (P.y - u.y) - (v.y - u.y) * (P.x - u.x);
  const d1 = side({ x: 0, y: 0 }, B), d2 = side(B, C), d3 = side(C, { x: 0, y: 0 });
  const tol = 1e-9 * Math.max(B.x * B.x + B.y * B.y, C.x * C.x + C.y * C.y);
  return !((d1 < -tol || d2 < -tol || d3 < -tol) && (d1 > tol || d2 > tol || d3 > tol));
}

function mul(a, b) {
  const r = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return r;
}
