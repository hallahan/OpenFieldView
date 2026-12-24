// MicroStation design files (.dgn) in the V8 format, which is every one saved
// since 2001. Bentley doesn't publish it; what is used here was worked out
// from files whose lines are also in the Business Center project they were
// made from, and is written down in docs/dgn-format.md.
//
// A V8 file is a compound file (ole.ts). Each model's graphics are streams of
// elements, compressed. An element is much what it was in the published V7
// format, with 64-bit numbers: a header, the box around it, then the shape.

import type { Drawing } from './c3d';
import { arcPts, deBoor, ellPts, type Model, type Prim } from './dwg/draw/model.js';
import { isOle, readOle, type OleStream } from './ole';

/** Element types, by what they're called here. */
const NAMES: Record<number, string> = {
  2: 'CELL', 3: 'LINE', 4: 'LWPOLYLINE', 6: 'POLYGON', 7: 'TEXT_NODE', 11: 'SPLINE', 12: 'CHAIN', 14: 'COMPLEX_SHAPE', 15: 'ELLIPSE', 16: 'ARC', 17: 'TEXT', 18: 'SURFACE', 19: 'SOLID_3D',
  21: 'SPLINE', 22: 'POINT_STRING', 24: 'B_SPLINE_SURFACE', 27: 'SPLINE', 33: 'DIMENSION', 34: 'SHARED_CELL_DEFINITION', 35: 'SHARED_CELL', 36: 'MULTILINE', 94: 'RASTER', 100: 'REFERENCE', 105: 'MESH', 106: 'EXTENDED',
};
/** Headers of things whose parts follow them, and are drawn; pictures and references, which are other files. */
const NOT_DRAWN = new Set([2, 7, 12, 14, 18, 19, 26, 27, 28, 94, 100]);

/** An element that is part of the complex one before it. */
const COMPONENT = 0x4000;
const BY_LEVEL = 0xffffffff;
/** MicroStation's first colors, for a file with no color table of its own. */
const COLORS = [0xffffff, 0x0000ff, 0x00ff00, 0xff0000, 0xffff00, 0xff00ff, 0xff8000, 0x00ffff];

interface Element {
  type: number;
  flags: number;
  /** Where its attributes start, in bytes from its own start. */
  attributes: number;
  level: number;
  bytes: Uint8Array;
  view: DataView;
}
interface Level { name: string; color: number; weight: number; style: number }

/** True for the bytes of a V8 .dgn: a compound file with a design in it. */
export function isDgn(bytes: Uint8Array): boolean {
  if (!isOle(bytes)) return false;
  try {
    return readOle(bytes).some((s) => s.path === '/Dgn~H');
  } catch {
    return false;
  }
}

/** True for a V7 .dgn, whose first element is a cell library's or a design file's header. */
export const isOldDgn = (b: Uint8Array): boolean => b.length > 4 && (b[0] === 0x08 || b[0] === 0xc8) && b[1] === 0x09 && b[2] === 0xfe && b[3] === 0x02;

/** Read a V8 .dgn. Throws with a message for the person who opened it when it can't be read. */
export async function readDgn(bytes: Uint8Array): Promise<Drawing> {
  if (isOldDgn(bytes)) throw new Error("This design file is in MicroStation's V7 format, which OpenFieldView can't read. In MicroStation, use Save As, choose V8 DGN, and open that file here.");
  const streams = readOle(bytes);
  if (!streams.some((s) => s.path === '/Dgn~H')) throw new Error("This isn't a design file OpenFieldView can read: it has no model in it.");
  const numbered = (s: OleStream) => Number(/\$(\d+)$/.exec(s.path)?.[1] ?? 0);
  const within = (folder: string) => streams.filter((s) => s.path.startsWith(`${folder}/$`)).sort((a, b) => numbered(a) - numbered(b));

  const levels = new Map<number, Level>();
  const styles = new Map<number, string>();
  let palette: number[] | undefined;
  // The file's tables. One that belongs to a reference says which; the file's own says none.
  let table = 0;
  let own = false;
  for (const s of within('/Dgn^Nm')) {
    for (const e of elements(await unpacked(s))) {
      const { view: v, bytes: b } = e;
      if (e.type === 96) {
        table = e.level;
        own = b.length < 48 || (v.getUint32(40, true) === 0 && v.getUint32(44, true) === 0);
      } else if (e.type === 95 && table === 1 && own && b.length >= 64) {
        levels.set(v.getUint32(32, true), { name: linkedText(e, 1) ?? `Level ${v.getUint32(32, true)}`, style: v.getUint32(48, true), weight: v.getUint32(52, true), color: v.getUint32(56, true) });
      } else if (e.type === 95 && table === 7 && b.length > 98) styles.set(v.getUint32(92, true), wide(b.subarray(96, e.attributes)));
      else if (e.type === 5 && e.level === 1 && b.length >= 36 + 768) palette ??= Array.from({ length: 256 }, (_, i) => (b[36 + i * 3] << 16) | (b[37 + i * 3] << 8) | b[38 + i * 3]);
    }
  }

  const folders = [...new Set(streams.map((s) => /^\/Dgn-Md\/#[0-9a-f]+/i.exec(s.path)?.[0]).filter((f): f is string => !!f))].sort();
  const first = folders[0];
  if (!first) throw new Error('This design file has no model in it.');
  const header = streams.find((s) => s.path === `${first}/Dgn~Mh`);
  const scale = header && modelScale(await unpacked(header));
  if (!scale) throw new Error("This design file's units couldn't be read. If it opens in MicroStation, export it as a DXF or DWG and open that here.");
  const all: Element[] = [];
  for (const s of within(`${first}/Dgn^G`)) all.push(...elements(await unpacked(s)));
  let others = 0;
  for (const f of folders.slice(1)) for (const s of within(`${f}/Dgn^G`)) others += (await unpacked(s)).length > 16 ? 1 : 0;

  let model: Model | undefined;
  return {
    what: 'MicroStation design',
    version: 'V8',
    format: 'MicroStation V8',
    civil3d: false,
    points: [],
    unit: { meters: scale.meters },
    ...(others ? { note: 'Its first model is drawn. It has others, such as sheets, that are not.' } : {}),
    model: () => (model ??= draw(all, scale, levels, styles, palette)),
  };
}

/** A stream's elements, uncompressed: a 16-byte header comes before the compressed ones. */
async function unpacked(s: OleStream): Promise<Uint8Array> {
  const b = s.bytes();
  for (const o of [16, 0]) {
    if (b[o] !== 0x78 || (b[o] * 256 + b[o + 1]) % 31) continue;
    const source = new Blob([b.subarray(o) as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
    return new Uint8Array(await new Response(source).arrayBuffer());
  }
  return b.subarray(Math.min(16, b.length));
}

/** The elements of a stream, each with four bytes before it. Sizes are in 16-bit words. */
function* elements(b: Uint8Array): Generator<Element> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 4;
  while (p + 32 <= b.length) {
    const size = v.getUint32(p + 4, true) * 2;
    if (size < 32 || p + size > b.length) return;
    const bytes = b.subarray(p, p + size);
    yield { type: v.getUint16(p, true) & 0xff, flags: v.getUint16(p + 2, true), attributes: Math.min(size, v.getUint32(p + 8, true) * 2), level: v.getUint32(p + 12, true), bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
    p += size + 4;
  }
}

const latin = new TextDecoder('windows-1252');
function wide(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) {
    const c = b[i] | (b[i + 1] << 8);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
}
/** A string as MicroStation stores one: FF FE and a word that says how, or plain bytes. */
function text(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return b[2] === 1 ? latin.decode(b.subarray(4)).replace(/\0.*$/s, '') : wide(b.subarray(4));
  return latin.decode(b).replace(/\0.*$/s, '');
}

/** The string attached to an element under `key`: 1 is its name. */
function linkedText(e: Element, key: number): string | undefined {
  let p = e.attributes;
  while (p + 4 <= e.bytes.length) {
    const words = e.bytes[p];
    const size = (words + 1) * 2;
    if (size < 4) return undefined;
    if (e.view.getUint16(p + 2, true) === 0x56d2 && p + 12 <= e.bytes.length && e.view.getUint32(p + 4, true) === key) {
      const length = e.view.getUint32(p + 8, true);
      const s = text(e.bytes.subarray(p + 12, p + 12 + length));
      return s || undefined;
    }
    p += size;
  }
  return undefined;
}

interface Scale {
  /** Whole-number design units in one master unit. */
  perUnit: number;
  /** Meters in one master unit. */
  meters: number;
  origin: [number, number, number];
  flat: boolean;
}

/** The model's units and global origin, from the second element of its header stream. */
function modelScale(b: Uint8Array): Scale | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // The stream is laid out in pages of 4096; the header is at the start of the second.
  const p = 4100;
  if (b.length < p + 248 || (v.getUint16(p, true) & 0xff) !== 66) return undefined;
  const f = (o: number) => v.getFloat64(p + o, true);
  const [units, per] = [f(80), f(88)];
  const [resolution, storage, storagePer] = [f(224), f(232), f(240)];
  if (!(units > 0 && per > 0 && resolution > 0 && storage > 0 && storagePer > 0)) return undefined;
  const meters = per / units;
  return { perUnit: resolution * (storage / storagePer) * meters, meters, origin: [f(112), f(120), f(128)], flat: !!(v.getUint32(p + 52, true) & 0x40) };
}

function draw(all: Element[], scale: Scale, levels: Map<number, Level>, styles: Map<number, string>, palette?: number[]): Model {
  const model: Model = { layers: [], prims: [], stats: { drawn: {}, skipped: {}, hiddenLayer: 0 } };
  const used = new Set<number>();
  const colorOf = (i: number) => (palette ?? COLORS)[i & 0xff] ?? 0x808080;
  const paint = (i: number) => {
    const rgb = colorOf(i);
    // White on MicroStation's dark screen is black on paper.
    return { color: `#${rgb.toString(16).padStart(6, '0')}`, fg: rgb === 0xffffff };
  };
  const layerName = (id: number) => levels.get(id)?.name ?? (id ? `Level ${id}` : 'No level');
  const place = (x: number, y: number) => ({ x: (x - scale.origin[0]) / scale.perUnit, y: (y - scale.origin[1]) / scale.perUnit });
  const height = (z: number) => (z - scale.origin[2]) / scale.perUnit;
  const step = scale.flat ? 16 : 24;

  let cell: string | undefined;
  let poles: { x: number; y: number }[] | undefined;
  let knots: number[] = [];
  const notes = new Set<string>();

  for (const e of all) {
    const v = e.view;
    const name = NAMES[e.type] ?? `TYPE_${e.type}`;
    if (e.bytes.length < 104) continue;
    if (!(e.flags & COMPONENT)) cell = e.type === 2 ? linkedText(e, 1) : undefined;
    if (e.type === 26) {
      // A curve's knots come before its poles.
      knots = [];
      for (let o = 32; o + 8 <= e.attributes; o += 8) knots.push(v.getFloat64(o, true));
      continue;
    }
    if (NOT_DRAWN.has(e.type)) continue;
    // A part of a cell can be on no level of its own.
    const level = levels.get(e.level);
    const layer = layerName(e.level);
    const own = v.getUint32(52, true);
    const weight = v.getUint32(48, true) === BY_LEVEL ? (level?.weight ?? 0) : v.getUint32(48, true);
    const said = v.getUint32(44, true);
    const style = said === 0x7fffffff ? (level?.style ?? 0) : said;
    const props: Record<string, string> = {};
    if (cell) props.Cell = cell;
    if (styles.has(style)) props['Line style'] = styles.get(style)!;
    const line = (pts: { x: number; y: number }[], closed: boolean, more?: Record<string, string>) => {
      if (pts.length < 2 || pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return false;
      return push({ ...base(more), k: 'line', d: [pts.map((p) => [p.x, p.y])], closed, dashed: style > 0 && style < 8, lw: Math.min(200, 13 + 13 * weight) });
    };
    const base = (more?: Record<string, string>) => {
      const p = { ...props, ...more };
      return { ...paint(own === BY_LEVEL ? (level?.color ?? 0) : own), layer, src: name, ...(Object.keys(p).length ? { props: p } : {}) };
    };
    const push = (p: Prim) => {
      model.prims.push(p);
      used.add(e.level);
      return true;
    };
    const vertices = (from: number, n: number) => Array.from({ length: Math.min(n, Math.floor((e.attributes - from) / step)) }, (_, i) => from + i * step);
    const at = (o: number) => place(v.getFloat64(o, true), v.getFloat64(o + 8, true));
    const elevations = (offsets: number[]) => {
      if (scale.flat || !offsets.length) return undefined;
      const zs = offsets.map((o) => height(v.getFloat64(o + 16, true)));
      const [lo, hi] = [zs.reduce((a, b) => Math.min(a, b)), zs.reduce((a, b) => Math.max(a, b))];
      return lo || hi ? { Elevation: hi - lo < 5e-4 ? lo.toFixed(3) : `${lo.toFixed(3)} to ${hi.toFixed(3)}` } : undefined;
    };

    let drawn = false;
    if (e.type === 3) {
      const o = vertices(104, 2);
      const [a, b] = o.map(at);
      // A line with no length is how a point is placed.
      if (a && b) drawn = Math.hypot(a.x - b.x, a.y - b.y) < 1e-6 ? push({ ...base(elevations(o)), src: 'POINT', k: 'point', at: [a.x, a.y] }) : line([a, b], false, elevations(o));
    } else if (e.type === 4 || e.type === 6 || e.type === 11 || e.type === 22) {
      const o = vertices(112, v.getUint32(104, true));
      const pts = o.map(at);
      if (e.type === 22) drawn = pts.map((p) => push({ ...base(elevations(o)), src: 'POINT', k: 'point', at: [p.x, p.y] })).length > 0;
      // A curve's first and last two points only steer its ends.
      else if (e.type === 11) drawn = line(akima(pts), false);
      else drawn = line(pts, e.type === 6, elevations(o));
    } else if (e.type === 21) {
      const o = vertices(112, v.getUint32(104, true));
      poles = o.map(at);
      const degree = knots.length - poles.length - 1;
      if (poles.length > 1) drawn = line(degree >= 1 && degree < poles.length ? deBoor(degree, knots, poles, poles.map(() => 1)) : poles, false);
      knots = [];
    } else if (e.type === 15 || e.type === 16) {
      const arc = e.type === 16;
      let o = 104;
      const start = arc ? v.getFloat64(o, true) : 0;
      const sweep = arc ? v.getFloat64(o + 8, true) : 2 * Math.PI;
      if (arc) o += 16;
      const [major, minor] = [v.getFloat64(o, true) / scale.perUnit, v.getFloat64(o + 8, true) / scale.perUnit];
      const turn = scale.flat ? v.getFloat64(o + 16, true) : yaw(v, o + 16);
      const c = at(o + 16 + (scale.flat ? 8 : 32));
      if (major > 0 && minor > 0 && sweep) {
        const [from, to] = sweep > 0 ? [start, start + sweep] : [start + sweep, start];
        const round = Math.abs(major - minor) < 1e-6 * major;
        const pts = round ? arcPts(c.x, c.y, major, turn + from, turn + to) : ellPts(c, { x: major * Math.cos(turn), y: major * Math.sin(turn) }, minor / major, from, to);
        drawn = line(pts, !arc, round ? { Radius: major.toFixed(3) } : undefined);
      }
    } else if (e.type === 17) {
      const size = v.getFloat64(136, true) / scale.perUnit;
      const turn = scale.flat ? v.getFloat64(144, true) : yaw(v, 144);
      const o = scale.flat ? 152 : 176;
      const where = at(o);
      const words = text(e.bytes.subarray(o + step + 2, Math.min(e.attributes, o + step + 2 + v.getUint16(110, true))));
      if (!words.trim()) continue;
      if (size > 0) drawn = push({ ...base(), k: 'text', at: [where.x, where.y], height: size, rotation: turn, text: words, h: 'left', v: 'bottom' });
    } else if (e.type === 33 && scale.flat && e.attributes >= 304) {
      const d = dimension(e, at, scale.perUnit);
      if (d === 'nothing') continue;
      if (d) {
        // A note's arrow is kept twice: in the note, and by itself.
        const key = d.text ? undefined : d.lines[0].flatMap((p) => [p.x.toFixed(3), p.y.toFixed(3)]).join();
        if (key && notes.has(key)) continue;
        if (key) notes.add(key);
        for (const l of d.lines) drawn = line(l, false, d.props);
        for (const h of d.heads) push({ ...base(d.props), k: 'fill', d: [h.map((p) => [p.x, p.y])], pattern: false });
        if (d.text) push({ ...base(d.props), k: 'text', at: [d.text.at.x, d.text.at.y], height: d.text.height, rotation: d.text.rotation, text: d.text.words, h: 'center', v: 'bottom' });
      }
    }
    const count = drawn ? model.stats.drawn : model.stats.skipped;
    count[name] = (count[name] ?? 0) + 1;
  }
  for (const id of used) {
    const l = levels.get(id);
    model.layers.push({ name: layerName(id), ...paint(l?.color ?? 0), off: false });
  }
  return model;
}

/** Kinds of dimension, and two bits of their style: arrows and text always between the points, and a line there when they aren't. */
const [STRAIGHT, ALONG_ARC, NOTE] = [1, 8, 53];
const [INSIDE, JOINED] = [0x8000, 1];

interface XY { x: number; y: number }
interface Dimension {
  lines: XY[][];
  heads: XY[][];
  text?: { at: XY; height: number; rotation: number; words: string };
  props?: Record<string, string>;
}

/**
 * A dimension of a 2D model as MicroStation draws it. Its lines aren't in the
 * file: they follow from the points it measures and its style. 'nothing' is one
 * that was never finished, and undefined a kind that isn't known.
 */
function dimension(e: Element, at: (o: number) => XY, perUnit: number): Dimension | 'nothing' | undefined {
  const v = e.view;
  const f = (o: number) => v.getFloat64(o, true);
  const kind = e.bytes[133];
  const n = Math.min(e.bytes[135], Math.floor((e.attributes - 304) / 48));
  const p = Array.from({ length: n }, (_, i) => at(304 + i * 48));
  const [arrow, broad] = [f(232) / perUnit, f(240) / perUnit];
  const go = (a: XY, d: XY, by: number): XY => ({ x: a.x + d.x * by, y: a.y + d.y * by });
  /** An arrowhead at a, with its body the way of d. */
  const head = (a: XY, d: XY): XY[] => {
    const back = go(a, d, arrow);
    const side = { x: -d.y, y: d.x };
    return [a, go(back, side, broad / 2), go(a, d, 0.84 * arrow), go(back, side, -broad / 2)];
  };
  const way = (a: XY, b: XY): XY => {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  };
  if (kind === NOTE) return n < 2 ? 'nothing' : { lines: [p], heads: [head(p[0], way(p[0], p[1]))] };
  if (kind !== STRAIGHT && kind !== ALONG_ARC) return n < 3 && kind >= 5 && kind <= 7 ? 'nothing' : undefined;
  if (n < (kind === STRAIGHT ? 2 : 3)) return 'nothing';

  const height = f(160) / perUnit;
  // Clear of a line under text, clear of a point, past the line, and the shortest tail of an arrow from outside.
  const [clear, gap, over, tail] = [192, 200, 208, 224].map((o) => f(o) / perUnit);
  const style = v.getUint32(264, true);
  const say = (length: number) => length.toFixed(e.bytes[185] & 0xf) + (linkedText(e, 19) ?? '');
  /** Text along d with its foot on the line, the way up that reads on a map with north at the top. */
  const words = (on: XY, d: XY, text: string) => {
    let rotation = Math.atan2(d.y, d.x);
    if (rotation > Math.PI / 2 + 1e-9) rotation -= Math.PI;
    else if (rotation <= -Math.PI / 2 + 1e-9) rotation += Math.PI;
    return { at: go(on, { x: -Math.sin(rotation), y: Math.cos(rotation) }, clear), height, rotation, words: text };
  };

  if (kind === STRAIGHT) {
    const [x, y] = [{ x: f(272), y: f(288) }, { x: f(280), y: f(296) }];
    const length = (p[1].x - p[0].x) * x.x + (p[1].y - p[0].y) * x.y;
    const a = go(p[0], y, f(328) / perUnit);
    const b = go(a, x, length);
    const text = say(Math.abs(length));
    const wide = 0.85 * height * text.length;
    const props = { Length: Math.abs(length).toFixed(3) };
    const lines: XY[][] = [];
    const out = Math.sign(length) || 1;
    const back = { x: -x.x * out, y: -x.y * out };
    const on = { x: x.x * out, y: x.y * out };
    let heads: XY[][];
    let label: Dimension['text'];
    if (style & INSIDE || Math.abs(length) >= wide + 2 * arrow) {
      lines.push([a, b]);
      heads = [head(a, on), head(b, back)];
      label = words({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, x, text);
    } else {
      // Too short for its text: that goes beyond the first point, and the arrows point in from outside.
      const near = tail + clear;
      lines.push([a, go(a, back, near + wide)], [b, go(b, on, tail)]);
      if (style & JOINED) lines.push([a, b]);
      heads = [head(a, back), head(b, on)];
      label = words(go(a, back, near + wide / 2), x, text);
    }
    // From just off each point to just past the line.
    for (const [from, to] of [[p[0], a], [p[1], b]]) {
      const far = Math.hypot(to.x - from.x, to.y - from.y);
      if (far > gap) lines.push([go(from, way(from, to), gap), go(to, way(from, to), over)]);
    }
    return { lines, heads, text: label, props };
  }

  const c = p[0];
  const angle = (q: XY) => Math.atan2(q.y - c.y, q.x - c.x);
  const from = angle(p[1]);
  let sweep = angle(p[2]) - from;
  const clockwise = !!(e.bytes[138] & 0x10);
  if (clockwise && sweep > 0) sweep -= 2 * Math.PI;
  else if (!clockwise && sweep < 0) sweep += 2 * Math.PI;
  const measured = Math.hypot(p[1].x - c.x, p[1].y - c.y);
  const r = measured + f(376) / perUnit;
  if (!(r > 0) || !sweep) return 'nothing';
  const on = (t: number, radius = r): XY => ({ x: c.x + radius * Math.cos(t), y: c.y + radius * Math.sin(t) });
  const along = (t: number, s: number): XY => ({ x: -Math.sin(t) * s, y: Math.cos(t) * s });
  const s = Math.sign(sweep);
  const pts = arcPts(c.x, c.y, r, Math.min(from, from + sweep), Math.max(from, from + sweep));
  const lines: XY[][] = [pts];
  for (const [q, t] of [[p[1], from], [p[2], from + sweep]] as const) {
    const own = Math.hypot(q.x - c.x, q.y - c.y);
    const to = Math.sign(r - own);
    if (Math.abs(r - own) > gap) lines.push([on(t, own + to * gap), on(t, r + to * over)]);
  }
  const middle = from + sweep / 2;
  const length = measured * Math.abs(sweep);
  return { lines, heads: [head(on(from), along(from, s)), head(on(from + sweep), along(from + sweep, -s))], text: words(on(middle), along(middle, 1), say(length)), props: { Length: length.toFixed(3) } };
}

/** The turn about the vertical in a quaternion (w, x, y, z). */
function yaw(v: DataView, o: number): number {
  const [w, x, y, z] = [0, 8, 16, 24].map((k) => v.getFloat64(o + k, true));
  return -Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

/** MicroStation's point curve: Akima's, with the first and last two points only steering the ends. */
function akima(p: { x: number; y: number }[]): { x: number; y: number }[] {
  const n = p.length;
  if (n < 6) return p;
  const chord = p.map((q, i) => (i ? Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y) : 0));
  const slope = (i: number, k: 'x' | 'y') => (chord[i + 1] ? (p[i + 1][k] - p[i][k]) / chord[i + 1] : 0);
  const tangent = (i: number, k: 'x' | 'y') => {
    // How much the way changes after it and before it.
    const [a, b] = [i, i - 2].map((s) => Math.hypot(slope(s + 1, 'x') - slope(s, 'x'), slope(s + 1, 'y') - slope(s, 'y')));
    return a + b ? (a * slope(i - 1, k) + b * slope(i, k)) / (a + b) : (slope(i - 1, k) + slope(i, k)) / 2;
  };
  const out = [p[2]];
  for (let i = 2; i < n - 3; i++) {
    const h = chord[i + 1];
    for (let s = 1; s <= 12; s++) {
      const t = s / 12;
      const f = (k: 'x' | 'y') => {
        const [a, b, d0, d1] = [p[i][k], p[i + 1][k], tangent(i, k) * h, tangent(i + 1, k) * h];
        return a * (2 * t ** 3 - 3 * t ** 2 + 1) + d0 * (t ** 3 - 2 * t ** 2 + t) + b * (3 * t ** 2 - 2 * t ** 3) + d1 * (t ** 3 - t ** 2);
      };
      out.push({ x: f('x'), y: f('y') });
    }
  }
  return out;
}
