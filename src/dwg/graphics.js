// Proxy graphics ("display cache") walker. Each entity's cache is RL total size, RL count, then
// chunks of RL size, RL opcode, data (ODA spec, proxy entity graphics). Text chunks give an oracle for
// what Civil 3D drew: point numbers, elevations, descriptions, parcel names and areas.

const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function graphicsBytes(o) {
  const c = o.common;
  if (!c.graphicsBytes) return null;
  const out = new Uint8Array(c.graphicsBytes);
  const start = c.graphicsStart;
  for (let i = 0; i < out.length; i++) {
    const p = start + i * 8, k = p >> 3, s = p & 7;
    out[i] = s ? ((o.buf[k] << s) | (o.buf[k + 1] >> (8 - s))) & 0xFF : o.buf[k];
  }
  return out;
}

const OPS = { 1: 'extents', 2: 'circle', 3: 'circle3p', 4: 'arc', 5: 'arc3p', 6: 'polyline', 7: 'polygon', 8: 'mesh', 9: 'shell',
  10: 'text', 11: 'text2', 12: 'xline', 13: 'ray', 14: 'color', 16: 'layer', 18: 'linetype', 20: 'marker', 22: 'fill', 23: 'truecolor',
  25: 'lineweight', 26: 'ltscale', 27: 'thickness', 28: 'plotstyle', 29: 'pushclip', 30: 'popclip', 31: 'pushmatrix', 32: 'pushmatrix2',
  33: 'popmatrix', 34: 'polyline_normal', 36: 'unicodetext', 37: 'unicodetext2', 38: 'unicodetext3' };

export function walkGraphics(g) {
  const d = dv(g), out = [];
  const total = d.getUint32(0, true), count = d.getUint32(4, true);
  let p = 8;
  for (let i = 0; i < count && p + 8 <= g.length; i++) {
    const size = d.getUint32(p, true), op = d.getUint32(p + 4, true);
    const body = g.subarray(p + 8, p + size);
    out.push({ op, name: OPS[op] || `op${op}`, size, body, ...decodeChunk(op, body) });
    if (size < 8) break;
    p += size;
  }
  return { total, count, chunks: out };
}

function pt(d, at) { return { x: d.getFloat64(at, true), y: d.getFloat64(at + 8, true), z: d.getFloat64(at + 16, true) }; }

function decodeChunk(op, b) {
  const d = dv(b);
  try {
    switch (op) {
      case 1: return { min: pt(d, 0), max: pt(d, 24) };
      case 2: return { center: pt(d, 0), radius: d.getFloat64(24, true) };
      case 6: case 7: { const n = d.getUint32(0, true); const pts = []; for (let i = 0; i < n; i++) pts.push(pt(d, 4 + i * 24)); return { pts }; }
      case 14: case 16: case 18: case 22: case 23: case 25: return { value: d.getUint32(0, true) };
      case 10: case 11: {
        const at = pt(d, 0); let q = op === 10 ? 72 : 72;
        return { at, text: latin(b, q) };
      }
      case 36: case 37: {
        // unicode text: insertion point, normal, direction, height, width factor, oblique, then the
        // UTF-16 text null-terminated
        const at = pt(d, 0), dir = pt(d, 48);
        return { at, dir, height: d.getFloat64(72, true), text: utf16(d, 96, Infinity) };
      }
      case 38: {
        // unicode text 3 (Civil 3D labels): insertion point, normal, direction, then the UTF-16 text
        // null-terminated and padded to 4 bytes, then RL length, RL raw and style data
        const at = pt(d, 0), dir = pt(d, 48);
        return { at, dir, text: utf16(d, 72, Infinity) };
      }
      default: return {};
    }
  } catch { return {}; }
}
function utf16(d, from, n) { let s = ''; for (let i = 0; i < n && from + i * 2 + 1 < d.byteLength; i++) { const c = d.getUint16(from + i * 2, true); if (!c) break; s += String.fromCharCode(c); } return s; }
function latin(b, from) { let s = ''; for (let i = from; i < b.length && b[i]; i++) s += String.fromCharCode(b[i]); return s; }
