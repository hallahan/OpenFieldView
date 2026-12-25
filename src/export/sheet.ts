// A plan laid out on a sheet of paper and drawn as a PDF: the job at a
// standard scale inside a border, turned to fit when that lets it plot
// larger, with grid ticks, a title strip, a scale bar and a north arrow.

import { arcPoints, textCorners, type FeatureLibrary, type LineStyle, type Stroke } from '../fxl';
import { isFeet, layoutSheet, roundDown, trim, unitName, unitShort, type PlotScale, type SheetLayout, type SheetOptions, type XY } from './layout';
import { CAPS, colorOf, draftMarks, isShape, shapeParts, type LineLook, type Mark, type MarkPart, type PointLook } from './drafting';
import { markGroups, placeMarks } from './linemarks';
import { Pdf, textWidth, type Font, type Page, type Rgb, type TextOptions } from './pdf';
import type { Plan, PlanLine, PlanPoint } from './plantypes';
import { drawTitleBlock } from './titleblock';

export { INCH, layoutSheet, plotScale, SHEETS, standardScales, type PlotScale, type Sheet, type SheetLayout, type SheetName, type SheetOptions } from './layout';

/**
 * The days some points were measured on, oldest first, as YYYY-MM-DD: the day
 * the data collector stored each, by the collector's own clock, so no time
 * zone is applied. A points file or a drawing holds no times and gives none.
 */
export function fieldDays(points: { stored: string }[]): string[] {
  const days = new Set<string>();
  for (const p of points) {
    // JobXML, .job and TBC write the year first; Carlson writes month-day-year.
    const iso = p.stored.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const us = iso ? null : p.stored.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    const [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : us ? [+us[3], +us[1], +us[2]] : [0, 0, 0];
    // A clock that was never set reads 1980, the start of GPS time.
    if (y < 1990 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) continue;
    days.add(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return [...days].sort();
}

/**
 * Days of field work in words: one day, or the first to the last, with how
 * many days there were when they don't run on. Empty when there are none.
 */
export function daySpan(days: string[], locale?: string): string {
  if (!days.length) return '';
  const at = (day: string) => new Date(`${day}T00:00:00Z`);
  const format = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const [first, last] = [days[0], days[days.length - 1]];
  if (first === last) return format.format(at(first));
  // The spaces a range is written with are ones the plan's fonts don't have.
  const range = format.formatRange(at(first), at(last)).replace(/[\u2009\u202f\u00a0]/g, ' ');
  const whole = Math.round((at(last).getTime() - at(first).getTime()) / 86_400_000) + 1;
  return days.length < whole ? `${range} (${days.length} days)` : range;
}

/**
 * When the points on a plan were measured, for its title strip. A point keyed
 * in carries the day it was typed, which is not field work, so those count
 * only when nothing else on the plan has a date.
 */
export function surveyedOn(points: { stored: string; type: string }[], locale?: string): string {
  const measured = fieldDays(points.filter((p) => p.type !== 'Keyed in'));
  return daySpan(measured.length ? measured : fieldDays(points), locale) || 'not dated in the file';
}

// ---------------------------------------------------------------- drawing

const BLACK: Rgb = [0, 0, 0];
const GRAY: Rgb = [0.45, 0.45, 0.45];
const LINE = 0.3;

/** A CSS color as ink: dark enough to read on white paper. */
export function ink(css: string | undefined): Rgb {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css?.trim() ?? '');
  if (!m) return BLACK;
  const hex = m[1].length === 3 ? [...m[1]].map((ch) => ch + ch).join('') : m[1];
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
  const light = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return light > 0.6 ? (rgb.map((v) => (v * 0.6) / light) as Rgb) : rgb;
}


function grouped(v: number, decimals: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What is already on the sheet, so labels can keep clear of it. */
class Taken {
  private cells = new Map<string, Box[]>();
  private *keys(b: Box) {
    for (let i = Math.floor(b.x0 / 10); i <= Math.floor(b.x1 / 10); i++) for (let j = Math.floor(b.y0 / 10); j <= Math.floor(b.y1 / 10); j++) yield `${i},${j}`;
  }
  hit(b: Box): boolean {
    for (const key of this.keys(b)) for (const o of this.cells.get(key) ?? []) if (b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0) return true;
    return false;
  }
  add(b: Box) {
    for (const key of this.keys(b)) {
      const list = this.cells.get(key);
      if (list) list.push(b);
      else this.cells.set(key, [b]);
    }
  }
  /** A line from a to b, as a run of small boxes. */
  addLine(a: XY, b: XY, half = 0.35) {
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.2));
    for (let i = 0; i <= steps; i++) {
      const [x, y] = [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps];
      this.add({ x0: x - half, y0: y - half, x1: x + half, y1: y + half });
    }
  }
}

/**
 * What the sheet's ticks, border and title strip are drawn with: a PDF page,
 * or the paper space of a CAD drawing. Millimeters from the sheet's bottom left.
 */
export interface Canvas {
  stroke(color: Rgb, width: number, dash?: number[]): void;
  fill(color: Rgb): void;
  line(pts: readonly (readonly [number, number])[], close?: boolean): void;
  path(pts: readonly (readonly [number, number])[], close?: boolean): { paint(how: 'stroke' | 'fill' | 'both'): void };
  rect(x: number, y: number, w: number, h: number): { paint(how: 'stroke' | 'fill' | 'both'): void };
  text(x: number, y: number, text: string, o: TextOptions): void;
  placed(x: number, y: number, angle: number, scale: number, draw: () => void): void;
}

export interface SheetResult {
  pdf: Pdf;
  layout: SheetLayout;
  /** Point labels drawn, of the points on the sheet: the rest had no room. */
  labels: { shown: number; wanted: number };
  /** What the drafting asked for that couldn't be drawn, and why. */
  problems: string[];
  /** The drafting's own marks, as drawn. */
  marks: Mark[];
}

/** Draw a plan on a sheet, as a PDF. */
export function drawSheet(plan: Plan, options: SheetOptions): SheetResult {
  const layout = layoutSheet(plan, options);
  const pdf = new Pdf(layout.sheet.width, layout.sheet.height, { title: options.title, subject: `Plan at ${layout.scale.text}`, now: options.now });
  return { pdf, ...drawSheetOn(pdf, plan, options, layout) };
}

/** Draw a plan on a sheet: a PDF page, or the preview's canvas. */
export function drawSheetOn(pdf: Page, plan: Plan, options: SheetOptions, layout = layoutSheet(plan, options)): Omit<SheetResult, 'pdf'> {
  const { area, toSheet } = layout;
  const color = options.color !== false;
  // Labels keep clear of other labels and of points. They keep clear of
  // linework too where they can, but a label over a line beats no label.
  const taken = new Taken();
  const linework = new Taken();
  const inArea = (x: number, y: number, pad = 0) => x >= area.x + pad && x <= area.x + area.w - pad && y >= area.y + pad && y <= area.y + area.h - pad;

  const imagery = options.imagery;
  if (imagery) {
    pdf.layer('Imagery', () => pdf.image(area.x, area.y, area.w, area.h, imagery.image));
    // Whose the imagery is goes in the corner, and labels keep off it.
    const w = textWidth(imagery.credit, 'Helvetica', CREDIT);
    taken.add({ x0: area.x + area.w - w - 2.4, y0: area.y, x1: area.x + area.w, y1: area.y + CREDIT + 2 });
    // Over a picture, text is outlined in white so it can be read.
    pdf.textHalo = 0.5;
  }

  pdf.layer('Grid', () => pdf.clipped(area.x, area.y, area.w, area.h, () => drawGrid(pdf, plan, layout, taken)));

  pdf.layer('Linework', () =>
    pdf.clipped(area.x, area.y, area.w, area.h, () => {
      let budget = 60000;
      for (const line of plan.lines as (PlanLine & { look?: LineLook })[]) {
        if (line.look?.hidden) continue;
        const pts = line.pts.map(([x, y]) => toSheet(x, y));
        drawLine(pdf, line, pts, color, options.library, line.look);
        for (let i = 1; i < pts.length && budget > 0; i++) {
          if (!inArea(pts[i][0], pts[i][1]) && !inArea(pts[i - 1][0], pts[i - 1][1])) continue;
          budget -= Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          linework.addLine(pts[i - 1], pts[i]);
        }
      }
    }),
  );

  const placed = (plan.points as (PlanPoint & { look?: PointLook })[])
    .filter((p) => !p.look?.hidden)
    .map((p) => ({ p, at: toSheet(p.x, p.y), reach: 0 }))
    .filter(({ at }) => inArea(at[0], at[1]));
  pdf.layer('Points', () => {
    for (const point of placed) {
      const { p, at } = point;
      const reach = (point.reach = drawPoint(pdf, p, at, color, options.library));
      taken.add({ x0: at[0] - reach, y0: at[1] - reach, x1: at[0] + reach, y1: at[1] + reach });
    }
  });

  // The drafting's own marks: notes, leaders, lines, bearings, the notes block and the legend. Labels keep clear of them.
  const drafted = options.drafting ? draftMarks(options.drafting, plan, layout) : { marks: [], problems: [] };
  if (drafted.marks.length) {
    pdf.layer('Drafting', () => pdf.clipped(area.x, area.y, area.w, area.h, () => drawMarks(pdf, drafted.marks, color)));
    for (const m of drafted.marks) if (m.box) taken.add(m.box);
    for (const m of drafted.marks) for (const part of m.parts) if (part.kind === 'line') for (let i = 1; i < part.pts.length; i++) linework.addLine(part.pts[i - 1], part.pts[i]);
  }

  const want = options.labels ?? { name: true };
  const labels = { shown: 0, wanted: 0 };
  const decimals = isFeet(plan.unit) ? 2 : 3;
  // Two copies of a job, from two controllers, hold the same points: a label is said once.
  const said = new Map<string, XY[]>();
  pdf.layer('Point labels', () => {
    for (const { p, at, reach } of placed) {
      const look = (p as { look?: PointLook }).look;
      const these = { ...want, ...look?.labels };
      const lines: { text: string; font: Font }[] = [];
      if (these.name && p.name) lines.push({ text: p.name, font: 'Helvetica-Bold' });
      if (these.elevation && p.z !== undefined) lines.push({ text: p.z.toFixed(decimals), font: 'Helvetica' });
      if (these.code && p.code) lines.push({ text: p.code, font: 'Helvetica-Oblique' });
      if (!lines.length) continue;
      const key = lines.map((l) => l.text).join('\n');
      const same = said.get(key);
      if (same?.some(([x, y]) => Math.hypot(x - at[0], y - at[1]) < SAME_SPOT)) continue;
      if (same) same.push(at);
      else said.set(key, [at]);
      labels.wanted++;
      const cap = look?.textMm ?? options.labelCap;
      if (labelPoint(pdf, at, reach, lines, taken, linework, area, cap ? cap / CAPS : LABEL)) labels.shown++;
    }
  });

  if (imagery) {
    pdf.layer('Imagery', () => pdf.text(area.x + area.w - 1.2, area.y + 1.2, imagery.credit, { size: CREDIT, align: 'right', color: [0.25, 0.25, 0.25] }));
    pdf.textHalo = 0;
  }
  pdf.layer('Border and title', () => drawFrame(pdf, plan, layout, options, labels));
  return { layout, labels, problems: drafted.problems, marks: drafted.marks };
}

/** A CSS color as a PDF color. */
function rgbOf(css: string): Rgb {
  const hex = colorOf(css) ?? '#000000';
  return [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255) as Rgb;
}

/** Draw the drafting's marks, in millimeters on the sheet. */
export function drawMarks(pdf: Page, marks: Mark[], color: boolean) {
  for (const m of marks) {
    const ink = color ? rgbOf(m.color) : BLACK;
    for (const part of m.parts) drawPart(pdf, part, ink);
  }
}

function drawPart(pdf: Page, part: MarkPart, ink: Rgb) {
  switch (part.kind) {
    case 'mask':
      pdf.fill([1, 1, 1]);
      pdf.path(part.pts, true).paint('fill');
      break;
    case 'fill':
      pdf.fill(ink);
      pdf.path(part.pts, true).paint('fill');
      break;
    case 'line':
      pdf.stroke(ink, part.weight, part.dash ? part.dash.map((v) => Math.max(v, 0.01)) : undefined);
      pdf.line(part.pts, part.closed);
      break;
    case 'circle':
      if (part.fill) {
        pdf.fill(ink);
        pdf.arc(part.x, part.y, part.r).paint('fill');
      } else {
        pdf.stroke(ink, part.weight);
        pdf.arc(part.x, part.y, part.r).paint('stroke');
      }
      break;
    case 'text':
      pdf.text(part.x, part.y, part.text, { size: part.cap / CAPS, font: part.font, angle: part.angle, align: part.align, color: ink });
      break;
  }
}

/** Text height of point labels and grid values, in millimeters (the size of the type, not of its capitals). */
const LABEL = 2.1;
/** Points this near each other on the sheet, in millimeters, are drawn on one spot. */
const SAME_SPOT = 0.5;
const GRID_LABEL = 1.9;
/** Text height of the line that says whose the imagery is. */
const CREDIT = 1.6;

/** The grid ticks and the names of the grid lines, for a drawing that has no labels to keep them clear of. */
export function drawTicks(canvas: Canvas, plan: Plan, layout: SheetLayout) {
  drawGrid(canvas, plan, layout, new Taken());
}

function drawGrid(pdf: Canvas, plan: Plan, layout: SheetLayout, taken: Taken) {
  const { area, grid, toSheet, toPlan, rotation } = layout;
  const corners = [toPlan(area.x, area.y), toPlan(area.x + area.w, area.y), toPlan(area.x, area.y + area.h), toPlan(area.x + area.w, area.y + area.h)];
  const range = (i: 0 | 1) => {
    const v = corners.map((c) => c[i]);
    return [Math.ceil(Math.min(...v) / grid), Math.floor(Math.max(...v) / grid)];
  };
  const [e0, e1] = range(0);
  const [n0, n1] = range(1);
  if ((e1 - e0 + 1) * (n1 - n0 + 1) > 4000) return;
  const r = (rotation * Math.PI) / 180;
  const east: XY = [Math.cos(r), Math.sin(r)];
  const north: XY = [-Math.sin(r), Math.cos(r)];
  const decimals = grid >= 1 ? 0 : Math.ceil(-Math.log10(grid) - 1e-9);

  // Each grid line is named where it comes in at the edge of the drawing.
  const edge = (through: XY, along: XY, text: string) => {
    // Read left to right: follow the line in the direction that does.
    const d: XY = along[0] < -1e-9 || (Math.abs(along[0]) <= 1e-9 && along[1] < 0) ? [-along[0], -along[1]] : along;
    const span = clipLine(through, d, area);
    if (!span) return;
    const [t0, t1] = span;
    const at = (t: number): XY => [through[0] + d[0] * t, through[1] + d[1] * t];
    pdf.stroke(GRAY, 0.13);
    pdf.line([at(t0), at(Math.min(t1, t0 + 3))]);
    pdf.line([at(Math.max(t0, t1 - 3)), at(t1)]);
    const w = textWidth(text, 'Helvetica', GRID_LABEL);
    if (t1 - t0 < w + 8) return;
    const start = at(t0 + 4);
    const up: XY = [-d[1], d[0]];
    const anchor: XY = [start[0] + up[0] * 0.6, start[1] + up[1] * 0.6];
    const far: XY = [anchor[0] + d[0] * w + up[0] * GRID_LABEL, anchor[1] + d[1] * w + up[1] * GRID_LABEL];
    const box = { x0: Math.min(anchor[0], far[0]) - 0.5, y0: Math.min(anchor[1], far[1]) - 0.5, x1: Math.max(anchor[0], far[0]) + 0.5, y1: Math.max(anchor[1], far[1]) + 0.5 };
    if (box.x0 < area.x || box.x1 > area.x + area.w || box.y0 < area.y || box.y1 > area.y + area.h || taken.hit(box)) return;
    taken.add(box);
    pdf.text(anchor[0], anchor[1], text, { size: GRID_LABEL, angle: (Math.atan2(d[1], d[0]) * 180) / Math.PI, color: GRAY });
  };
  const letters = plan.frame === 'grid' ? ['N', 'E'] : ['Y', 'X'];
  for (let j = n0; j <= n1; j++) edge(toSheet(e0 * grid, j * grid), east, `${letters[0]} ${grouped(j * grid, decimals)}`);
  for (let i = e0; i <= e1; i++) edge(toSheet(i * grid, n0 * grid), north, `${letters[1]} ${grouped(i * grid, decimals)}`);

  pdf.stroke(GRAY, 0.13);
  const arm = 1.6;
  for (let i = e0; i <= e1; i++) {
    for (let j = n0; j <= n1; j++) {
      const [x, y] = toSheet(i * grid, j * grid);
      if (x < area.x || x > area.x + area.w || y < area.y || y > area.y + area.h) continue;
      // Not through the name of a grid line.
      if (taken.hit({ x0: x - arm, y0: y - arm, x1: x + arm, y1: y + arm })) continue;
      pdf.line([
        [x - east[0] * arm, y - east[1] * arm],
        [x + east[0] * arm, y + east[1] * arm],
      ]);
      pdf.line([
        [x - north[0] * arm, y - north[1] * arm],
        [x + north[0] * arm, y + north[1] * arm],
      ]);
    }
  }
}

/** The stretch of a line (a point and a direction) inside a rectangle, as distances along it. */
function clipLine(p: XY, d: XY, r: { x: number; y: number; w: number; h: number }): [number, number] | undefined {
  let [t0, t1] = [-Infinity, Infinity];
  for (const [o, v, lo, hi] of [
    [p[0], d[0], r.x, r.x + r.w],
    [p[1], d[1], r.y, r.y + r.h],
  ]) {
    if (Math.abs(v) < 1e-12) {
      if (o < lo || o > hi) return undefined;
      continue;
    }
    const [a, b] = [(lo - o) / v, (hi - o) / v];
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t1 > t0 && Number.isFinite(t0) && Number.isFinite(t1) ? [t0, t1] : undefined;
}

function drawLine(pdf: Page, line: PlanLine, pts: XY[], color: boolean, library: FeatureLibrary | undefined, look?: LineLook) {
  const stroke = color ? ink(look?.color ?? line.color) : BLACK;
  if (line.polygon && line.fill) {
    pdf.save();
    pdf.fill(color ? ink(line.fill) : GRAY);
    pdf.fillOpacity(Math.round(50 * (line.fillOpacity ?? 1) * (color ? 1 : 0.4)) / 100);
    pdf.path(pts, true).paint('fill');
    pdf.restore();
  }
  const style = line.style;
  const k = line.styleScale || 1;
  const weight = look?.weight ?? LINE;
  // A line type from the drafting stands in for the library's dashes, and its ticks and text go with them.
  if (look?.dash !== undefined) {
    pdf.stroke(stroke, weight, look.dash ? look.dash.map((v) => Math.max(v, 0.01)) : undefined);
    pdf.line(pts);
    return;
  }
  const base = style?.base ?? 'solid';
  if (base !== 'none') {
    // A dot in a line style is a dash of no length: the round ends draw it.
    pdf.stroke(stroke, weight, Array.isArray(base) ? base.map((v) => Math.max(v * k, 0.01)) : undefined);
    pdf.line(pts);
  }
  if (style?.decorations.length) decorate(pdf, style, k, pts, stroke, library);
}

/** Whether a stroke of a line style runs beside the line: the second line of a wall or an abutment. */
const runsBeside = (s: Stroke): s is Extract<Stroke, { kind: 'line' }> =>
  s.kind === 'line' && s.points.length === 2 && Math.abs(s.points[0][0] - s.points[1][0]) > 1e-6 && Math.abs(s.points[0][1] - s.points[1][1]) < 1e-6;

/**
 * Repeat a line style's ticks, crosses and text along a line, where
 * `placeMarks` puts them: none sticks out past a corner or the line's end.
 *
 * A stroke that runs beside the line (the second line of a wall) is not a
 * mark to put down here and there: it follows the line around its bends and
 * stops where the line stops.
 */
function decorate(pdf: Page, style: LineStyle, k: number, pts: XY[], color: Rgb, library: FeatureLibrary | undefined) {
  const period = style.period * k;
  if (period < 0.5) return;
  const width = LINE / k;
  const beside = style.decorations.filter(runsBeside);
  const marks: LineStyle = beside.length ? { ...style, decorations: style.decorations.filter((s) => !runsBeside(s)) } : style;
  const groups = markGroups(marks);
  for (const m of placeMarks(pts, marks, k)) {
    pdf.placed(m.x, m.y, m.angle, k, () => {
      for (const s of m.group === undefined ? marks.decorations : groups[m.group].strokes) drawStroke(pdf, s, color, width, library);
    });
  }
  if (!beside.length) return;
  const segments: { a: XY; angle: number; from: number; length: number }[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) continue;
    segments.push({ a, angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, from: total, length });
    total += length;
  }
  // As for the marks: a line far too long for its style to be seen gets none of it.
  if (!segments.length || total / period > 3000) return;
  const slack = 1e-6 * total;
  for (let next = 0; next <= total; next += period) {
    for (const s of beside) {
      const xs = s.points.map(([x]) => x);
      const [from, to] = [next + Math.min(...xs) * k, next + Math.max(...xs) * k];
      const y = s.points[0][1];
      for (const seg of segments) {
        const [a, b] = [Math.max(from, seg.from, 0), Math.min(to, seg.from + seg.length)];
        if (b - a <= slack) continue;
        const piece: Stroke = { kind: 'line', points: [[(a - seg.from) / k, y], [(b - seg.from) / k, y]] };
        pdf.placed(seg.a[0], seg.a[1], seg.angle, k, () => drawStroke(pdf, piece, color, width, library));
      }
    }
  }
}

/** Draw one stroke of a line style or a symbol, in its own units. */
function drawStroke(pdf: Page, s: Stroke, color: Rgb, width: number, library: FeatureLibrary | undefined, depth = 0) {
  switch (s.kind) {
    case 'line': {
      const [a, b] = [s.points[0], s.points[s.points.length - 1]];
      if (s.points.length === 2 && Math.hypot(b[0] - a[0], b[1] - a[1]) < width) {
        pdf.fill(color);
        pdf.arc(a[0], a[1], width * 0.9).paint('fill');
      } else {
        pdf.stroke(color, width);
        pdf.line(s.points);
      }
      break;
    }
    case 'arc':
      pdf.stroke(color, width);
      pdf.arc(s.x, s.y, s.radius, s.start, s.delta).paint('stroke');
      break;
    case 'text':
      pdf.text(s.x, s.y, s.text, { size: s.height * 1.35, angle: s.angle, color });
      break;
    case 'symbol': {
      const symbol = library?.symbols.get(s.name);
      if (!symbol || depth > 2 || !s.scale) break;
      pdf.placed(s.x, s.y, s.angle, s.scale, () => {
        for (const c of symbol.strokes) drawStroke(pdf, c, color, width / s.scale, library, depth + 1);
      });
      break;
    }
  }
}

/** How far a stroke reaches from its origin. */
function reachOf(s: Stroke, library: FeatureLibrary | undefined, depth = 0): number {
  switch (s.kind) {
    case 'line':
      return Math.max(0, ...s.points.map(([x, y]) => Math.hypot(x, y)));
    case 'arc':
      // Only as far as the part of the circle that is drawn.
      return Math.max(...arcPoints(s).map(([x, y]) => Math.hypot(x, y)));
    case 'text':
      return Math.max(...textCorners(s).map(([x, y]) => Math.hypot(x, y)));
    case 'symbol': {
      const symbol = library?.symbols.get(s.name);
      if (!symbol || depth > 2) return Math.hypot(s.x, s.y);
      return Math.hypot(s.x, s.y) + s.scale * Math.max(0, ...symbol.strokes.map((c) => reachOf(c, library, depth + 1)));
    }
  }
}

/** Half the size of a library symbol on paper, in millimeters. */
const SYMBOL = 1.5;

/** Draw a point and say how far its mark reaches. */
function drawPoint(pdf: Page, p: PlanPoint & { look?: PointLook }, at: XY, color: boolean, library: FeatureLibrary | undefined): number {
  const look = p.look;
  const c = color ? ink(look?.color ?? p.color) : BLACK;
  const half = look?.symbolMm ? look.symbolMm / 2 : SYMBOL;
  // A shape the drafting names, drawn as the drafting's own marks are.
  if (isShape(look?.symbol)) {
    for (const part of shapeParts(look.symbol, at, half * 2, look.weight ?? 0.2)) drawPart(pdf, part, c);
    return look.symbol === 'none' ? 0 : half;
  }
  const name = look?.symbol ?? p.symbol;
  const symbol = name ? library?.symbols.get(name) : undefined;
  const reach = symbol ? Math.max(...symbol.strokes.map((s) => reachOf(s, library))) : 0;
  if (symbol && reach > 0) {
    const k = half / reach;
    pdf.placed(at[0], at[1], 0, k, () => {
      for (const s of symbol.strokes) drawStroke(pdf, s, c, (look?.weight ?? 0.2) / k, library);
    });
    return half;
  }
  // A vertex of a line is a small dot, so the line stays the thing you see.
  const r = p.onLine ? 0.3 : 0.5;
  pdf.fill(c);
  pdf.arc(at[0], at[1], r).paint('fill');
  return r;
}

/** Put a point's label where there is room beside it. False when there is none. */
function labelPoint(pdf: Page, at: XY, reach: number, lines: { text: string; font: Font }[], taken: Taken, linework: Taken, area: SheetLayout['area'], size = LABEL): boolean {
  const lead = size * 1.18;
  const w = Math.max(...lines.map((l) => textWidth(l.text, l.font, size)));
  const h = lines.length * lead;
  // Clear of the point's own mark.
  const d = reach + 0.4;
  const [x, y] = at;
  // Above right first, as a drafter would, then around the point.
  const spots: [number, number, boolean][] = [
    [x + d, y + d, false],
    [x + d, y - d - h, false],
    [x - d - w, y + d, true],
    [x - d - w, y - d - h, true],
    [x + d + 0.4, y - h / 2, false],
    [x - d - 0.4 - w, y - h / 2, true],
  ];
  // First a spot clear of everything, then one that only crosses linework.
  for (const clearOfLines of [true, false]) {
    for (const [x0, y0, right] of spots) {
      const box = { x0: x0 - 0.3, y0: y0 - 0.2, x1: x0 + w + 0.3, y1: y0 + h + 0.2 };
      if (box.x0 < area.x + 0.5 || box.x1 > area.x + area.w - 0.5 || box.y0 < area.y + 0.5 || box.y1 > area.y + area.h - 0.5) continue;
      if (taken.hit(box) || (clearOfLines && linework.hit(box))) continue;
      taken.add(box);
      lines.forEach((l, i) => {
        const baseline = y0 + h - (i + 1) * lead + size * 0.28;
        pdf.text(right ? x0 + w : x0, baseline, l.text, { size, font: l.font, align: right ? 'right' : 'left' });
      });
      return true;
    }
  }
  return false;
}

/** The border, the title strip or title block, the scale bar and the north arrow. */
export function drawFrame(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }) {
  const { sheet, area, scale, rotation } = layout;
  if (sheet.frame !== 'strip') return drawTitleBlock(pdf, plan, layout, options, labels, { north: drawNorth, bar: drawScaleBar });
  const [x0, y0, w] = [area.x, sheet.margin, area.w];
  const strip = sheet.strip;
  pdf.stroke(BLACK, 0.5);
  pdf.rect(x0, y0, w, strip + area.h).paint('stroke');
  pdf.stroke(BLACK, 0.25);
  pdf.line([
    [x0, y0 + strip],
    [x0 + w, y0 + strip],
  ]);

  const t = strip / 8;
  const pad = strip * 0.16;

  // Right: the north arrow in a box of its own, then the dates and the sheet.
  const arrowBox = strip;
  const ax = x0 + w - arrowBox / 2;
  const ay = y0 + strip / 2;
  pdf.line([
    [x0 + w - arrowBox, y0],
    [x0 + w - arrowBox, y0 + strip],
  ]);
  drawNorth(pdf, ax, ay, strip * 0.36, rotation);

  // Middle: the scale and its bar.
  const barRoom = Math.min(70, w * 0.26);
  // Two dates, and which is which: when the data was measured, and when this sheet was made from it.
  const rightText = [options.surveyed ? `Field data: ${options.surveyed}` : '', options.date ? `Prepared: ${options.date}` : '', sheet.label, 'OpenFieldView'].filter(Boolean);
  const rightW = Math.max(...rightText.map((s) => textWidth(s, 'Helvetica', t * 1.1))) + pad;
  const rightX = x0 + w - arrowBox - pad;
  const rightTop = strip - pad - t * 0.9;
  // Three lines sit as they always have; a fourth draws them closer, down to just above the border.
  const rightStep = Math.min(t * 1.75, (rightTop - t * 0.95) / Math.max(1, rightText.length - 1));
  rightText.forEach((s, i) => pdf.text(rightX, y0 + rightTop - i * rightStep, s, { size: t * 1.1, align: 'right', color: s === 'OpenFieldView' ? GRAY : BLACK }));
  const midX = rightX - rightW - barRoom;
  pdf.line([
    [midX - pad, y0],
    [midX - pad, y0 + strip],
  ]);
  pdf.text(midX, y0 + strip - pad - t * 1.2, `Scale ${scale.text}`, { size: t * 1.5, font: 'Helvetica-Bold' });
  drawScaleBar(pdf, midX + t, y0 + pad + t * 1.5, barRoom - 14, scale, unitShort(plan.unit), t);

  // Left: the title and what the coordinates are.
  const leftW = midX - pad - x0 - 2 * pad;
  const fitText = (s: string, font: Font, size: number) => {
    let out = s;
    while (out.length > 4 && textWidth(out, font, size) > leftW) out = `${out.slice(0, -2).trimEnd()}…`;
    return out;
  };
  const titleAt = y0 + strip - pad - t * 1.55;
  pdf.text(x0 + pad, titleAt, fitText(options.title, 'Helvetica-Bold', t * 2.1), { size: t * 2.1, font: 'Helvetica-Bold' });
  const what =
    plan.frame === 'grid'
      ? `${options.system ? `${options.system}. ` : ''}Grid coordinates in ${unitName(plan.unit)}.`
      : `No grid coordinates in the job: a flat plane about its middle, in ${unitName(plan.unit)}.`;
  // What a reader must know first: the strip only has room for a few lines.
  const more = [
    ...(options.subtitle ?? []),
    what,
    ...(layout.fits ? [] : ['The job is larger than the sheet at this scale.']),
    ...(labels.shown < labels.wanted ? [`${labels.shown} of ${labels.wanted} point labels shown: the rest had no room at this scale.`] : []),
    ...(options.notes ?? []),
    ...(plan.fitted.count ? [`${plan.fitted.count} points had only a latitude and longitude and were placed on the grid from the others.`] : []),
  ];
  const lead = t * 1.3;
  const room = Math.max(1, Math.floor((titleAt - y0 - t * 0.6) / lead));
  more.slice(0, room).forEach((s, i) => pdf.text(x0 + pad, titleAt - t * 0.35 - (i + 1) * lead, fitText(s, 'Helvetica', t * 0.95), { size: t * 0.95 }));
}

function drawNorth(pdf: Canvas, cx: number, cy: number, half: number, rotation: number) {
  pdf.placed(cx, cy, rotation, 1, () => {
    pdf.stroke(BLACK, 0.3);
    pdf.line([
      [0, -half],
      [0, half * 0.55],
    ]);
    pdf.fill(BLACK);
    pdf
      .path(
        [
          [0, half * 0.62],
          [-half * 0.2, half * 0.05],
          [0, half * 0.2],
          [half * 0.2, half * 0.05],
        ],
        true,
      )
      .paint('fill');
    pdf.text(0, half * 0.72, 'N', { size: half * 0.62, font: 'Helvetica-Bold', align: 'center' });
  });
}

/** A bar of round divisions, as long as fits in `room` millimeters. */
function drawScaleBar(pdf: Canvas, x: number, y: number, room: number, scale: PlotScale, unit: string, t: number) {
  const total = roundDown(room / scale.mmPerUnit);
  // 100 is halved, 200 is quartered and 500 is cut in five.
  const lead = Math.round(total / 10 ** Math.floor(Math.log10(total) + 1e-9));
  const count = lead === 5 ? 5 : lead === 2 ? 4 : 2;
  const step = total / count;
  const seg = step * scale.mmPerUnit;
  const h = t * 0.6;
  pdf.stroke(BLACK, 0.18);
  for (let i = 0; i < count; i++) {
    pdf.fill(i % 2 ? [1, 1, 1] : BLACK);
    pdf.rect(x + i * seg, y, seg, h).paint('both');
  }
  for (let i = 0; i <= count; i++) {
    const label = trim(i * step);
    pdf.text(x + i * seg, y - t * 1.15, label, { size: t, align: 'center' });
    if (i === count) pdf.text(x + i * seg + textWidth(label, 'Helvetica', t) / 2 + t * 0.4, y - t * 1.15, unit, { size: t });
  }
}
