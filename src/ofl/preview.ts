// Pictures of the library's symbols and line styles as SVG, for the
// reference page. Drawings are y up; SVG is y down, so y is negated here.

import { TEXT_ADVANCE } from './draw.ts';
import type { LineStyleSrc, Prim, SymbolSrc } from './model.ts';

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Lettering {
  x: number;
  y: number;
  /** The font size that makes capital letters as tall as the text height the library gives. */
  size: number;
  /** How wide Trimble draws the text, whatever the font here would make it. */
  width: number;
  text: string;
}

export interface Drawing {
  /** SVG path data for every line and arc. */
  path: string;
  letters: Lettering[];
}

/** Capital letters are about this share of a monospace font's size. */
const CAP_HEIGHT = 0.7;

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Points along a stroke, enough to find how far it reaches. */
function reach(p: Prim): [number, number][] {
  if (p.kind === 'line') return [[p.x1, p.y1], [p.x2, p.y2]];
  if (p.kind === 'text') return [[p.x, p.y], [p.x + TEXT_ADVANCE * p.height * p.text.length, p.y + p.height]];
  const steps = Math.max(2, Math.ceil(Math.abs(p.delta) / 6));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = rad(p.start + (p.delta * i) / steps);
    return [p.x + p.radius * Math.cos(a), p.y + p.radius * Math.sin(a)];
  });
}

/** The box that holds some strokes, y up as drawn. */
export function boxOf(prims: Prim[]): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const [x, y] of prims.flatMap(reach)) {
    box.minX = Math.min(box.minX, x);
    box.minY = Math.min(box.minY, y);
    box.maxX = Math.max(box.maxX, x);
    box.maxY = Math.max(box.maxY, y);
  }
  return box;
}

function stroke(p: Prim, dx: number): string {
  if (p.kind === 'line') return `M${n(p.x1 + dx)} ${n(-p.y1)}L${n(p.x2 + dx)} ${n(-p.y2)}`;
  if (p.kind === 'text') return '';
  const at = (deg: number) => `${n(p.x + dx + p.radius * Math.cos(rad(deg)))} ${n(-(p.y + p.radius * Math.sin(rad(deg))))}`;
  const r = n(p.radius);
  // Counterclockwise on paper is sweep 0 once y points down.
  const sweep = p.delta > 0 ? 0 : 1;
  if (Math.abs(p.delta) >= 359.99) return `M${at(p.start)}A${r} ${r} 0 1 ${sweep} ${at(p.start + 180)}A${r} ${r} 0 1 ${sweep} ${at(p.start)}`;
  return `M${at(p.start)}A${r} ${r} 0 ${Math.abs(p.delta) > 180 ? 1 : 0} ${sweep} ${at(p.start + p.delta)}`;
}

function drawing(prims: Prim[], dx = 0): Drawing {
  return {
    path: prims.map((p) => stroke(p, dx)).join(''),
    letters: prims.flatMap((p) => (p.kind === 'text' ? [{ x: p.x + dx, y: -p.y, size: p.height / CAP_HEIGHT, width: TEXT_ADVANCE * p.height * p.text.length, text: p.text }] : [])),
  };
}

/** A symbol, centered on its point. It fits a box one unit wide. */
export function drawSymbol(symbol: SymbolSrc): Drawing {
  return drawing(symbol.prims);
}

/** A line style from 0 to `length` along x, repeated as often as it takes. */
export function drawLineStyle(style: LineStyleSrc, length: number): Drawing {
  if (style.dashes === 'solid' && !style.marks.length) return { path: `M0 0L${n(length)} 0`, letters: [] };
  const out: Drawing = { path: '', letters: [] };
  const dashes: Prim[] = (style.dashes === 'solid' ? [[0, style.period] as [number, number]] : style.dashes).map(([from, to]) => ({ kind: 'line', x1: from, y1: 0, x2: to, y2: 0 }));
  // One repeat before the start, so a mark that hangs back over the seam is whole.
  for (let x = -style.period; x < length; x += style.period) {
    const one = drawing([...dashes, ...style.marks], x);
    out.path += one.path;
    out.letters.push(...one.letters);
  }
  return out;
}
