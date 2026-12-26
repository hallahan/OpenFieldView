// AutoCAD's exchange format (.dxf), as text: what Business Center, Civil 3D
// and most other drafting programs write for each other.
//
// A .dxf says the same things a .dwg does, one group code and one value to a
// line. Its entities are put in the shapes the .dwg reader decodes to, so
// blocks, layers, colors and hatches are drawn by the same code
// (src/dwg/draw/model.js). Group codes are from Autodesk's DXF reference.

import type { Drawing } from './c3d';
import { modelSpace, type LoadedDrawing, type Model } from './dwg/draw/model.js';

/** Meters in one of the units $INSUNITS can name. */
const UNITS: Record<number, number> = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 10: 0.9144, 21: 1200 / 3937 };
/** Lineweights in hundredths of a millimeter, by the index a .dwg stores. */
const LW = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const VERSIONS: Record<string, string> = {
  AC1009: 'AutoCAD R12', AC1012: 'AutoCAD R13', AC1014: 'AutoCAD R14', AC1015: 'AutoCAD 2000', AC1018: 'AutoCAD 2004',
  AC1021: 'AutoCAD 2007', AC1024: 'AutoCAD 2010', AC1027: 'AutoCAD 2013', AC1032: 'AutoCAD 2018',
};
const BINARY = 'AutoCAD Binary DXF';

interface P3 { x: number; y: number; z: number }
/** One entity as its group codes, in order. */
interface Raw { type: string; codes: number[]; values: string[]; from: number; to: number }
interface Entity {
  type: string;
  isEntity: true;
  common: { invisible: number; color: { index?: number; rgb?: number }; lineweight: number; ltflags: number };
  handles: { layer: { abs: string }; ltype: { abs: string } };
  shape: unknown;
  props?: Record<string, string>;
}
interface Block { base: P3; ents: Entity[] }

/** True for the first bytes of a .dxf, in text or binary form. */
export function isDxf(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  return head.startsWith(BINARY) || /^(\uFEFF|\u00EF\u00BB\u00BF)?(\s*999\s*\r?\n[^\n]*\n)*\s*0\s*\r?\n\s*SECTION\s*\r?\n/.test(head);
}

/** The text, in the code page the file names: UTF-8 since AutoCAD 2007. */
function decodeText(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8192));
  const version = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] ?? '';
  const page = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*ANSI_(\d+)/i.exec(head)?.[1];
  if (version >= 'AC1021') return new TextDecoder().decode(bytes);
  const name = ({ 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5' } as Record<string, string>)[page ?? ''] ?? `windows-${page ?? '1252'}`;
  try {
    return new TextDecoder(name).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Read a .dxf. Throws with a message for the person who opened it when it can't be read. */
export function readDxf(bytes: Uint8Array): Drawing {
  if (new TextDecoder('latin1').decode(bytes.subarray(0, BINARY.length)) === BINARY)
    throw new Error("This is a binary DXF, which OpenFieldView can't read. Save it again as a DXF without choosing Binary, or as a DWG.");
  const { codes, values } = pairs(decodeText(bytes));

  let version = '';
  let insunits = 0;
  const layers = new Map<string, { name: string; color: { rgb: number; index: number }; lw: number; ltype: string; off: boolean; frozen: boolean; plot: boolean }>();
  const ltypes = new Map<string, { dashes: { len: number }[] }>();
  const blocks = new Map<string, Block>();
  let entities: Entity[] = [];

  const layerKey = (name: string) => {
    const key = name.toLowerCase();
    // Some writers leave a layer out of the table: it is drawn like any other.
    if (!layers.has(key)) layers.set(key, { name, color: { rgb: 0xc3000007, index: 7 }, lw: 31, ltype: 'continuous', off: false, frozen: false, plot: true });
    return key;
  };

  // First the tables and blocks, wherever they are, then what is drawn.
  let i = 0;
  const upTo = (end: string) => {
    const from = i;
    while (i < codes.length && !(codes[i] === 0 && values[i] === end)) i++;
    return [from, i] as const;
  };
  while (i < codes.length) {
    if (codes[i] !== 0 || values[i] !== 'SECTION') {
      i++;
      continue;
    }
    const name = codes[i + 1] === 2 ? values[i + 1] : '';
    i += 2;
    const [from, to] = upTo('ENDSEC');
    if (name === 'HEADER') {
      for (let k = from; k < to; k++) {
        if (codes[k] !== 9) continue;
        if (values[k] === '$ACADVER') version = values[k + 1].trim();
        else if (values[k] === '$INSUNITS') insunits = Number(values[k + 1]);
      }
    } else if (name === 'TABLES') {
      for (const r of records(codes, values, from, to)) {
        const g = groups(r);
        if (r.type === 'LAYER' && g.has(2)) {
          const color = g.num(62, 7);
          const rgb = g.has(420) ? 0xc2000000 + (g.num(420) & 0xffffff) : 0xc3000000 + (Math.abs(color) & 0xff);
          layers.set(g.text(2).toLowerCase(), {
            name: g.text(2),
            color: { rgb, index: color },
            lw: weight(g.num(370, -3)),
            ltype: g.text(6, 'continuous').toLowerCase(),
            off: color < 0,
            frozen: !!(g.num(70) & 1),
            plot: g.num(290, 1) !== 0,
          });
        } else if (r.type === 'LTYPE' && g.has(2)) ltypes.set(g.text(2).toLowerCase(), { dashes: g.all(49).map((len) => ({ len: Number(len) })) });
      }
    } else if (name === 'BLOCKS') {
      let open: { name: string; base: P3; raw: Raw[] } | undefined;
      for (const r of records(codes, values, from, to)) {
        if (r.type === 'BLOCK') {
          const g = groups(r);
          open = { name: g.text(2).toLowerCase(), base: g.point(10), raw: [] };
        } else if (r.type === 'ENDBLK') {
          if (open) blocks.set(open.name, { base: open.base, ents: toEntities(open.raw, layerKey, true) });
          open = undefined;
        } else open?.raw.push(r);
      }
    } else if (name === 'ENTITIES') entities = entities.concat(toEntities(records(codes, values, from, to), layerKey));
  }

  const loaded: LoadedDrawing = {
    dwg: { objects: { get: (o) => o } },
    ver: 0,
    layers,
    ltypes,
    blocks,
    byName: new Map([['*Model_Space', { base: { x: 0, y: 0, z: 0 }, ents: entities }]]),
    layerOrder: [...layers.keys()],
    ltypeOrder: [...ltypes.keys()],
    decode: (o) => (o as Entity).shape,
  };
  let model: Model | undefined;
  const meters = UNITS[insunits];
  return {
    what: 'DXF drawing',
    version: version || 'unknown',
    format: VERSIONS[version] ?? (version || 'an old AutoCAD'),
    civil3d: false,
    points: [],
    // "Feet" is what Civil 3D writes for a survey drawing whichever foot it is in.
    ...(meters ? { unit: { meters, loose: insunits === 2 } } : {}),
    model: () => (model ??= modelSpace(loaded)),
  };
}

function pairs(text: string): { codes: number[]; values: string[] } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const codes: number[] = [];
  const values: string[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]);
    if (!Number.isInteger(code)) throw new Error(`This DXF is damaged: line ${i + 1} should be a group code and reads “${lines[i].slice(0, 40)}”.`);
    // 999 is a comment.
    if (code === 999) continue;
    codes.push(code);
    // Text keeps its spaces; a name, number or keyword doesn't have any that matter.
    values.push(code === 1 || code === 3 ? lines[i + 1] : lines[i + 1].trim());
  }
  return { codes, values };
}

function records(codes: number[], values: string[], from: number, to: number): Raw[] {
  const out: Raw[] = [];
  for (let i = from; i < to; i++) {
    if (codes[i] !== 0) continue;
    if (out.length) out[out.length - 1].to = i;
    out.push({ type: values[i], codes, values, from: i + 1, to });
  }
  return out;
}

/** Looking a record's groups up by their codes. Extended data (1000 and up) is apart: it uses codes of its own. */
function groups(r: Raw) {
  const first = new Map<number, string>();
  for (let i = r.from; i < r.to; i++) if (r.codes[i] < 1000 && !first.has(r.codes[i])) first.set(r.codes[i], r.values[i]);
  const num = (code: number, otherwise = 0) => {
    const v = first.get(code);
    return v === undefined || v === '' ? otherwise : Number(v);
  };
  return {
    has: (code: number) => first.has(code),
    num,
    text: (code: number, otherwise = '') => first.get(code) ?? otherwise,
    all: (code: number) => {
      const out: string[] = [];
      for (let i = r.from; i < r.to; i++) if (r.codes[i] === code) out.push(r.values[i]);
      return out;
    },
    /** A point from its x's code; y and z are 10 and 20 above it. */
    point: (x: number): P3 => ({ x: num(x), y: num(x + 10), z: num(x + 20) }),
    /** Every point with this x code, in order. */
    points: (x: number): P3[] => {
      const out: P3[] = [];
      for (let i = r.from; i < r.to; i++) {
        if (r.codes[i] === x) out.push({ x: Number(r.values[i]), y: 0, z: 0 });
        else if (r.codes[i] === x + 10 && out.length) out[out.length - 1].y = Number(r.values[i]);
        else if (r.codes[i] === x + 20 && out.length) out[out.length - 1].z = Number(r.values[i]);
      }
      return out;
    },
    normal: () => (first.has(210) ? { x: num(210), y: num(220), z: num(230, 1) } : { x: 0, y: 0, z: 1 }),
  };
}

const rad = (degrees: number) => (degrees * Math.PI) / 180;
/** A lineweight in hundredths of a millimeter as a .dwg stores it: 29 by layer, 30 by block, 31 the default. */
const weight = (lw: number) => (lw === -1 ? 29 : lw === -2 ? 30 : lw < 0 ? 31 : LW.indexOf(lw) >= 0 ? LW.indexOf(lw) : 31);
/** Caret codes and Unicode escapes in a string. */
/** The codes a drawing writes for characters its text can't hold: %%d is the degree sign of a bearing. */
const SPECIAL: Record<string, string> = { d: '°', p: '±', c: '⌀', '%': '%' };
const plain = (s: string) =>
  s
    .replace(/\^J/g, '\n')
    .replace(/\^I/g, '\t')
    .replace(/\^ /g, '^')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%(\d{3})/g, (_, d) => String.fromCharCode(Number(d)))
    // Underline, overline and strike-through are switched on and off by codes of their own: dropped.
    .replace(/%%([dpc%uok])/gi, (_, c: string) => SPECIAL[c.toLowerCase()] ?? '');

/** Records as entities. A polyline takes in the vertices that follow it, and an insert its attributes. */
function toEntities(raw: Raw[], layerKey: (name: string) => string, inBlock = false): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const g = groups(r);
    const followers: Raw[] = [];
    if (r.type === 'POLYLINE' || (r.type === 'INSERT' && g.num(66) === 1)) {
      while (i + 1 < raw.length && (raw[i + 1].type === 'VERTEX' || raw[i + 1].type === 'ATTRIB')) followers.push(raw[++i]);
      if (raw[i + 1]?.type === 'SEQEND') i++;
    }
    // Paper space is the sheet around the drawing, not the drawing.
    if (g.num(67) === 1 && !inBlock) continue;
    if (r.type === 'VIEWPORT' || r.type === 'ATTDEF' || r.type === 'SEQEND') continue;
    out.push(...entity(r, g, followers, layerKey));
  }
  return out;
}

function entity(r: Raw, g: ReturnType<typeof groups>, followers: Raw[], layerKey: (name: string) => string): Entity[] {
  const lt = g.text(6, 'BYLAYER').toLowerCase();
  const props = propsOf(r);
  const base = {
    isEntity: true as const,
    common: {
      invisible: g.num(60) & 1,
      color: g.has(420) ? { rgb: 0xc2000000 + (g.num(420) & 0xffffff) } : { index: g.num(62, 256) },
      lineweight: weight(g.num(370, -1)),
      ltflags: lt === 'bylayer' ? 0 : lt === 'byblock' ? 1 : lt === 'continuous' ? 2 : 3,
    },
    handles: { layer: { abs: layerKey(g.text(8, '0')) }, ltype: { abs: lt } },
  };
  const one = (type: string, shape: unknown, more?: Record<string, string>): Entity[] => {
    const all = { ...props, ...more };
    return [{ ...base, type, shape, ...(Object.keys(all).length ? { props: all } : {}) }];
  };
  const normal = g.normal();
  switch (r.type) {
    case 'LINE':
      return one('LINE', { t: 'line', a: g.point(10), b: g.point(11) });
    case 'CIRCLE':
      return one('CIRCLE', { t: 'circle', c: g.point(10), rad: g.num(40), normal });
    case 'ARC':
      return one('ARC', { t: 'arc', c: g.point(10), rad: g.num(40), sa: rad(g.num(50)), ea: rad(g.num(51)), normal });
    case 'ELLIPSE':
      return one('ELLIPSE', { t: 'ellipse', c: g.point(10), maj: g.point(11), ratio: g.num(40, 1), sa: g.num(41), ea: g.num(42, 2 * Math.PI), normal });
    case 'POINT': {
      const p = g.point(10);
      return one('POINT', { t: 'point', p }, p.z ? { Elevation: p.z.toFixed(3) } : undefined);
    }
    case 'LWPOLYLINE': {
      const pts: P3[] = [];
      const bulges: number[] = [];
      // the width at each vertex: where the stretch to the next one starts and ends
      const widths: [number, number][] = [];
      for (let i = r.from; i < r.to; i++) {
        const [code, value] = [r.codes[i], Number(r.values[i])];
        if (code === 10) {
          pts.push({ x: value, y: 0, z: 0 });
          bulges.push(0);
          widths.push([0, 0]);
        } else if (code === 20 && pts.length) pts[pts.length - 1].y = value;
        else if (code === 42 && pts.length) bulges[pts.length - 1] = value;
        else if ((code === 40 || code === 41) && pts.length) widths[pts.length - 1][code - 40] = value;
      }
      return one('LWPOLYLINE', { t: 'pline', pts, bulges, closed: !!(g.num(70) & 1), normal, width: g.num(43), widths });
    }
    case 'POLYLINE': {
      const flags = g.num(70);
      const type = flags & 8 ? 'POLYLINE_3D' : 'POLYLINE_2D';
      // 16 and 64: a mesh, whose vertices are corners of faces rather than places along a line.
      if (flags & 80) return one('POLYLINE_MESH', null);
      // A vertex marked 16 holds a fitted curve's frame; the curve's own points are there beside it.
      const vs = followers.map(groups).filter((v) => !(v.num(70) & 16));
      return one(type, { t: 'pline', pts: vs.map((v) => v.point(10)), bulges: vs.map((v) => v.num(42)), closed: !!(flags & 1), normal: flags & 8 ? undefined : normal });
    }
    case 'SPLINE': {
      const ctrl = g.points(10);
      const weights = g.all(41).map(Number);
      return one('SPLINE', { t: 'spline', degree: g.num(71, 3), knots: g.all(40).map(Number), ctrl, weights: ctrl.map((_, i) => weights[i] ?? 1), fit: g.points(11), closed: !!(g.num(70) & 1) });
    }
    case 'SOLID':
    case 'TRACE':
      return one('SOLID', { t: 'solid', pts: [g.point(10), g.point(11), g.point(12), g.has(13) ? g.point(13) : g.point(12)], normal });
    case '3DFACE':
      return one('3DFACE', { t: '3dface', pts: [g.point(10), g.point(11), g.point(12), g.has(13) ? g.point(13) : g.point(12)] });
    case 'TEXT':
      return one('TEXT', textShape(g, 73));
    case 'MTEXT': {
      const xdir = g.has(11) ? g.point(11) : { x: Math.cos(rad(g.num(50))), y: Math.sin(rad(g.num(50))), z: 0 };
      return one('MTEXT', { t: 'mtext', ins: g.point(10), xdir, height: g.num(40), attach: g.num(71, 1), text: plain([...g.all(3), ...g.all(1)].join('')) });
    }
    case 'INSERT': {
      const ins = g.point(10);
      const at = (dx: number, dy: number) => {
        const a = rad(g.num(50));
        return { x: ins.x + dx * Math.cos(a) - dy * Math.sin(a), y: ins.y + dx * Math.sin(a) + dy * Math.cos(a), z: ins.z };
      };
      const attribs: Entity[] = [];
      const said: Record<string, string> = {};
      for (const a of followers) {
        const ag = groups(a);
        if (ag.text(1).trim()) said[ag.text(2)] = plain(ag.text(1)).trim();
        attribs.push(...entity({ ...a, type: 'TEXT' }, ag, [], layerKey).map((e) => ({ ...e, type: 'ATTRIB', shape: { ...textShape(ag, 74), aflags: ag.num(70) } })));
      }
      const name = g.text(2);
      const more = { ...(name.startsWith('*') ? {} : { Block: name }), ...said };
      const out: Entity[] = [];
      for (let row = 0; row < Math.max(1, g.num(71)); row++)
        for (let col = 0; col < Math.max(1, g.num(70)); col++) {
          const shape = { t: 'insert', ins: at(col * g.num(44), row * g.num(45)), sx: g.num(41, 1), sy: g.num(42, 1), sz: g.num(43, 1), rot: rad(g.num(50)), normal, block: name.toLowerCase(), attribs: row || col ? [] : attribs };
          out.push(...one('INSERT', shape, more));
        }
      return out;
    }
    // A dimension is drawn from the block the program made of it.
    case 'DIMENSION':
      if (!g.has(2)) return one('DIMENSION', null);
      return one('DIMENSION', { t: 'insert', ins: g.point(12), sx: 1, sy: 1, sz: 1, rot: 0, block: g.text(2).toLowerCase(), attribs: [] });
    case 'LEADER':
      return one('LEADER', { t: 'pline', pts: g.points(10), bulges: [], closed: false });
    case 'HATCH':
      return one('HATCH', hatchShape(r, normal));
    // A picture is a file beside the drawing, and a wipeout only hides what is under it.
    case 'IMAGE':
    case 'WIPEOUT':
      return one(r.type, { t: 'image' });
    default:
      return one(r.type, null);
  }
}

function textShape(g: ReturnType<typeof groups>, vertical: number) {
  const [halign, valign] = [g.num(72), g.num(vertical)];
  return {
    t: 'text',
    ins: g.point(10),
    align: g.has(11) ? g.point(11) : null,
    normal: g.normal(),
    rot: rad(g.num(50)),
    height: g.num(40),
    text: plain(g.text(1)),
    halign,
    valign,
  };
}

/** A hatch's edges are read in order: its codes mean different things from one to the next. */
function hatchShape(r: Raw, normal: P3) {
  let i = r.from;
  const next = (code: number): number => {
    while (i < r.to && r.codes[i] !== code) i++;
    return i < r.to ? Number(r.values[i++]) : NaN;
  };
  /** The next group's value when it is this code, else a stand-in. */
  const maybe = (code: number, otherwise: number) => (i < r.to && r.codes[i] === code ? Number(r.values[i++]) : otherwise);
  const xy = (x = 10) => ({ x: next(x), y: next(x + 10) });
  const g = groups(r);
  const paths: unknown[] = [];
  const count = next(91);
  for (let p = 0; p < count && i < r.to; p++) {
    const flag = next(92);
    if (flag & 2) {
      const bulged = next(72);
      const closed = !!next(73);
      const n = next(93);
      const pts = [];
      const bulges = [];
      for (let k = 0; k < n && i < r.to; k++) {
        pts.push(xy());
        bulges.push(bulged ? maybe(42, 0) : 0);
      }
      paths.push({ pts, bulges, closed, segs: [] });
      continue;
    }
    const n = next(93);
    const segs = [];
    for (let k = 0; k < n && i < r.to; k++) {
      const kind = next(72);
      if (kind === 1) segs.push({ k: 'line', a: xy(), b: xy(11) });
      else if (kind === 2) segs.push({ k: 'arc', c: xy(), rad: next(40), sa: rad(next(50)), ea: rad(next(51)), ccw: next(73) });
      else if (kind === 3) segs.push({ k: 'ell', c: xy(), maj: xy(11), ratio: next(40), sa: rad(next(50)), ea: rad(next(51)), ccw: next(73) });
      else if (kind === 4) {
        const degree = next(94);
        const [nk, nc] = [next(95), next(96)];
        const knots = Array.from({ length: nk }, () => next(40));
        const ctrl = [];
        const weights = [];
        for (let c = 0; c < nc && i < r.to; c++) {
          ctrl.push(xy());
          weights.push(maybe(42, 1));
        }
        segs.push({ k: 'spline', degree, knots, ctrl, weights });
      } else break;
    }
    paths.push({ segs });
  }
  // A pattern's lines come after the edges, already scaled and turned: angle, base point, offset to the
  // next line, and the dashes.
  const lines = [];
  const count78 = next(78);
  for (let k = 0; k < count78 && i < r.to; k++) {
    const angle = rad(next(53));
    const base = { x: next(43), y: next(44) };
    const off = { x: next(45), y: next(46) };
    const dashes = Array.from({ length: next(79) || 0 }, () => next(49));
    lines.push({ angle, base, off, dashes });
  }
  return { t: 'hatch', paths, normal, solid: g.num(70) === 1, gradient: g.num(450), ...(lines.length ? { lines } : {}) };
}

/** What the program that wrote the file attached to an entity that says something to a person: Business Center's own name for a line. */
function propsOf(r: Raw): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = r.from; i + 1 < r.to; i++) if (r.codes[i] === 1001 && /^TrimbleName$/i.test(r.values[i]) && r.codes[i + 1] === 1000) out.Name = r.values[i + 1];
  return out;
}
