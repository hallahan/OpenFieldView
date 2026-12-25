// OpenFeatureLibrary as CAD standards: its layers, its line styles as
// linetypes, the marks of those line styles as shapes, and its point symbols
// as blocks. One source (src/ofl) makes the data collector's .fxl, the map,
// the PDF plan and these, so a drawing drafted in CAD looks like the plan.
//
// Sizes here are what a CAD template wants: linetypes are in inches on paper
// (a drawing sets LTSCALE to its plot scale), blocks are one unit across.

import { OPEN_FEATURE_LIBRARY } from '../ofl/index.ts';
import type { FeatureSrc, LibrarySrc, LineStyleSrc, Prim } from '../ofl/model.ts';
import { cadColor } from '../export/drawing';
import { compileShx, shapeBytes, shpSource, type Shape } from './shx.ts';

/** The shape file the linetypes draw their marks from. It goes beside the drawing or on the CAD program's support path. */
export const SHAPE_FILE = 'OpenFeatureLibrary.shx';
export const INCH = 25.4;

/** Text or a shape set into a linetype, drawn from the end of one of its dashes or gaps. */
export interface LineInsert {
  /** Which of the pattern's elements it follows, counted from 0. */
  after: number;
  shape?: { name: string; number: number };
  text?: string;
  /** A shape's scale, or the height of the text's capitals, in inches on paper. */
  scale: number;
  /** Along the line and to its left, from where that element ends, in inches on paper. */
  x: number;
  y: number;
}

export interface CadLinetype {
  /** The library's line style, such as "Chain link fence". */
  style: string;
  /** Its name in CAD, such as OFL_CHAIN_LINK_FENCE. */
  name: string;
  description: string;
  /** Dashes (positive) and gaps (negative), in inches on paper. */
  pattern: number[];
  inserts: LineInsert[];
  /** The line style's scale that is already in the pattern: the codes that use it all draw it this much larger. */
  scale: number;
}

export interface CadLayer {
  name: string;
  rgb: [number, number, number];
  category: string;
}

export interface CadBlock {
  /** The library's symbol, such as "Iron pipe". */
  symbol: string;
  /** Its name in CAD, such as OFL_IRON_PIPE. */
  name: string;
  /** One unit across, centered on the point. */
  prims: Prim[];
}

export interface CadStandards {
  library: string;
  version: string;
  layers: CadLayer[];
  linetypes: CadLinetype[];
  shapes: Shape[];
  blocks: CadBlock[];
}

/** A name a CAD table takes anywhere: capitals, digits and underscores. */
export const cadName = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

export const linetypeName = (style: string) => `OFL_${cadName(style)}`;
export const blockName = (symbol: string) => `OFL_${cadName(symbol)}`;

const round = (v: number, places = 4) => Number(v.toFixed(places));

/** A dash this short stands where a pattern has marks and no line: a linetype has to begin with a dash. */
const HAIR = 0.0001 * INCH;

/** Where, along one repeat, a mark first meets the line it is drawn along: 0 where none does. */
function crossing(marks: Prim[], period: number): number {
  const found: number[] = [];
  const on = (x: number, y: number) => {
    if (Math.abs(y) < 1e-6 && x > -1e-9 && x < period - 1e-9) found.push(Math.max(0, x));
  };
  for (const m of marks) {
    if (m.kind === 'line') {
      on(m.x1, m.y1);
      on(m.x2, m.y2);
      // A stroke from one side of the line to the other.
      if (m.y1 * m.y2 < 0) on(m.x1 + ((m.x2 - m.x1) * -m.y1) / (m.y2 - m.y1), 0);
    } else if (m.kind === 'arc') {
      for (const deg of [m.start, m.start + m.delta]) on(m.x + m.radius * Math.cos((deg * Math.PI) / 180), m.y + m.radius * Math.sin((deg * Math.PI) / 180));
    }
  }
  return found.length ? round(Math.min(...found), 6) : 0;
}

/**
 * A line style as a linetype. `scale` is how much larger than drawn the
 * library's codes use the style. Returns nothing for a plain solid line,
 * which is CAD's own Continuous.
 */
export function linetypeOf(style: LineStyleSrc, scale: number, shape: Shape | undefined): CadLinetype | undefined {
  const marks = style.marks.filter((m) => m.kind !== 'text');
  const texts = style.marks.filter((m) => m.kind === 'text');
  if (style.dashes === 'solid' && !style.marks.length) return undefined;
  const period = style.period;
  // Halved, a solid line has two dashes for its marks to sit between.
  const dashes: [number, number][] = style.dashes === 'solid' ? [[0, period / 2], [period / 2, period]] : style.dashes;
  // The pattern starts where its first dash does; the marks keep their places. With no dashes, the
  // dot a linetype has to begin with goes where a mark crosses the line, so it does not show.
  const shift = dashes.length ? dashes[0][0] : crossing(marks, period);
  /** Each element's length, signed, and where it starts, in the style's millimeters. */
  const els: { length: number; from: number }[] = [];
  let at = 0;
  const add = (length: number) => {
    if (Math.abs(length) < 1e-9) return;
    els.push({ length, from: at });
    at += Math.abs(length);
  };
  if (!dashes.length) add(HAIR);
  for (const [a, b] of dashes) {
    add(-(a - shift - at));
    add(b - a);
  }
  add(-(period - at));

  const inserts: LineInsert[] = [];
  const toPaper = (mm: number) => round((mm * scale) / INCH);
  if (marks.length && shape) {
    // The shape is the whole repeat's marks, drawn from where the repeat begins.
    inserts.push({ after: 0, shape: { name: shape.name, number: shape.number }, scale: round(scale / INCH, 5), x: toPaper(-Math.abs(els[0].length) - shift), y: 0 });
  }
  for (const t of texts) {
    if (t.kind !== 'text') continue;
    const x = (((t.x - shift) % period) + period) % period;
    // The gap the letters sit in is cut in two where they begin.
    const i = els.findIndex((e) => e.length < 0 && x > e.from + 1e-9 && x < e.from + Math.abs(e.length) - 1e-9);
    if (i < 0) throw new Error(`${style.name}: its letters do not begin inside a gap.`);
    const gap = els[i];
    const first = x - gap.from;
    els.splice(i, 1, { length: -first, from: gap.from }, { length: -(Math.abs(gap.length) - first), from: x });
    for (const other of inserts) if (other.after > i) other.after++;
    inserts.push({ after: i, text: t.text, scale: toPaper(t.height), x: 0, y: toPaper(t.y) });
  }
  if (new Set(inserts.map((n) => n.after)).size !== inserts.length) throw new Error(`${style.name}: two marks follow the same element.`);
  if (els.length > 12) throw new Error(`${style.name}: a linetype holds 12 dashes and gaps at most.`);
  return {
    style: style.name,
    name: linetypeName(style.name),
    description: style.name,
    pattern: els.map((e) => round((e.length * scale) / INCH, Math.abs(e.length) === HAIR ? 6 : 4)),
    inserts: inserts.sort((a, b) => a.after - b.after),
    scale,
  };
}

/** The scale the library's codes draw a line style at: the one they all share, or 1. */
function styleScales(features: FeatureSrc[]): Map<string, number> {
  const seen = new Map<string, Set<number>>();
  for (const f of features) if (f.kind !== 'point') seen.set(f.style, (seen.get(f.style) ?? new Set()).add(f.scale));
  return new Map([...seen].map(([style, scales]) => [style, scales.size === 1 ? [...scales][0] : 1]));
}

let made: CadStandards | undefined;

/** The library's CAD standards. */
export function cadStandards(lib: LibrarySrc = OPEN_FEATURE_LIBRARY): CadStandards {
  if (lib === OPEN_FEATURE_LIBRARY && made) return made;
  const scales = styleScales(lib.features);
  const shapes: Shape[] = [];
  const linetypes: CadLinetype[] = [];
  for (const style of lib.lineStyles) {
    const marks = style.marks.filter((m) => m.kind !== 'text');
    let shape: Shape | undefined;
    if (marks.length) {
      shape = { number: shapes.length + 1, name: cadName(style.name), bytes: shapeBytes(marks) };
      if (shape.number > 255) throw new Error('A shape file numbers its shapes 1 to 255.');
      shapes.push(shape);
    }
    const lt = linetypeOf(style, scales.get(style.name) ?? 1, shape);
    if (lt) linetypes.push(lt);
  }
  // A layer's color as a drafted plan carries it: the library's, darkened where it is too light to read on white paper.
  const hex = (c: string) => cadColor(`#${c}`);
  const standards: CadStandards = {
    library: lib.name,
    version: lib.version,
    layers: lib.layers.map((l) => ({ name: l.name, rgb: hex(l.color), category: l.category })),
    linetypes,
    shapes,
    blocks: lib.symbols.map((s) => ({ symbol: s.name, name: blockName(s.name), prims: s.prims })),
  };
  if (lib === OPEN_FEATURE_LIBRARY) made = standards;
  return standards;
}

const about = (s: CadStandards, what: string) => [`${s.library} ${s.version}: ${what}`, 'https://openfieldview.org/docs/feature-library', 'Apache License 2.0. Made by OpenFieldView from the library itself; change the library, not this file.'];

/** A number as a linetype file writes it: no zero before the point. */
const lin = (v: number) => String(v).replace(/^(-?)0\./, '$1.');

/** The linetypes as a .lin file, which a CAD program loads with LINETYPE. */
export function linFile(s: CadStandards): string {
  const lines = [
    ...about(s, 'linetypes').map((l) => `;; ${l}`),
    `;; Lengths are inches on paper: set LTSCALE to the plot scale (20 for 1 in = 20 ft), or leave it at 1 with PSLTSCALE and MSLTSCALE on.`,
    `;; The marks come from ${SHAPE_FILE}, which has to be beside the drawing or on the support path.`,
    '',
  ];
  for (const lt of s.linetypes) {
    lines.push(`*${lt.name},${lt.description}`);
    const parts: string[] = ['A'];
    lt.pattern.forEach((v, i) => {
      parts.push(lin(v));
      const n = lt.inserts.find((x) => x.after === i);
      if (!n) return;
      // Left out, an offset is none.
      const place = [`S=${lin(n.scale)}`, ...(n.text === undefined ? [] : ['U=0']), ...(n.x ? [`X=${lin(n.x)}`] : []), ...(n.y ? [`Y=${lin(n.y)}`] : [])].join(',');
      parts.push(n.shape ? `[${n.shape.name},${SHAPE_FILE},${place}]` : `["${n.text}",STANDARD,${place}]`);
    });
    lines.push(parts.join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The shape file, as its source (.shp) and compiled (.shx). */
export function shapeFiles(s: CadStandards): { shp: string; shx: Uint8Array } {
  return { shp: shpSource(s.shapes, about(s, 'the marks of its line styles, for its linetypes')), shx: compileShx(s.shapes) };
}

const csv = (cells: (string | number)[]) => cells.map((c) => (/[",\r\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',');

/** A code with what draws it in CAD. */
export interface CodeRow {
  code: string;
  name: string;
  kind: 'point' | 'line' | 'area';
  category: string;
  layer: string;
  /** The template's layer color, as RRGGBB. */
  color: string;
  /** A line's or an area's linetype, `Continuous` for a solid line; empty for a point. */
  linetype: string;
  /** How much larger than the linetype is drawn this code draws it. */
  linetypeScale: number;
  /** A point's symbol block; empty for a line or an area. */
  block: string;
  /** A point symbol's size on paper, in inches; 0 for a line or an area. */
  size: number;
  surface: string;
}

/** Every code with what draws it in CAD: its layer and color, its linetype or its block. */
export function codeRows(lib: LibrarySrc = OPEN_FEATURE_LIBRARY, s: CadStandards = cadStandards(lib)): CodeRow[] {
  const layers = new Map(lib.layers.map((l) => [l.name, l]));
  const linetypes = new Map(s.linetypes.map((l) => [l.style, l]));
  // The color the template's layer has, which is the library's unless that is too light for paper.
  const colors = new Map(s.layers.map((l) => [l.name, l.rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()]));
  return lib.features.map((f) => {
    const lt = f.kind === 'point' ? undefined : linetypes.get(f.style);
    return {
      code: f.code,
      name: f.name,
      kind: f.kind,
      category: layers.get(f.layer)?.category ?? '',
      layer: f.layer,
      color: colors.get(f.layer) ?? '',
      linetype: f.kind === 'point' ? '' : (lt?.name ?? 'Continuous'),
      linetypeScale: f.kind === 'point' ? 1 : round(lt ? f.scale / lt.scale : 1),
      block: f.kind === 'point' ? blockName(f.style) : '',
      size: f.kind === 'point' ? f.size : 0,
      surface: f.surface,
    };
  });
}

/**
 * The codes as a table, to build description keys, figure prefixes or a
 * field to finish code table from, in any program.
 */
export function codeTable(lib: LibrarySrc = OPEN_FEATURE_LIBRARY, s: CadStandards = cadStandards(lib)): string {
  const rows = [csv(['Code', 'Name', 'Kind', 'Category', 'Layer', 'Color', 'Linetype', 'Linetype scale', 'Block', 'Symbol size (in)', 'Surface'])];
  for (const r of codeRows(lib, s)) {
    const point = r.kind === 'point';
    rows.push(csv([r.code, r.name, r.kind, r.category, r.layer, r.color, r.linetype, point ? '' : r.linetypeScale, r.block, point ? r.size : '', r.surface]));
  }
  return `${rows.join('\r\n')}\r\n`;
}
