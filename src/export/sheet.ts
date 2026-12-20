// A plan laid out on a sheet of paper and drawn as a PDF: the job at a
// standard scale inside a border, turned to fit when that lets it plot
// larger, with grid ticks, a title strip, a scale bar and a north arrow.

import type { FeatureLibrary, LineStyle, Stroke } from '../fxl';
import type { Unit } from '../properties';
import { Pdf, textWidth, type Font, type PdfImage, type Rgb, type TextOptions } from './pdf';
import type { Plan, PlanLine, PlanPoint } from './plan';

export type SheetName = 'ros' | 'tabloid' | 'letter';

export interface Sheet {
  name: SheetName;
  label: string;
  /** Millimeters, landscape. */
  width: number;
  height: number;
  /** Blank margin outside the border. */
  margin: number;
  /** Height of the title strip along the bottom. */
  strip: number;
}

const INCH = 25.4;

export const SHEETS: Record<SheetName, Sheet> = {
  // A California record of survey sheet: 18 by 26 inches with a one inch
  // blank margin (Business and Professions Code section 8763).
  ros: { name: 'ros', label: 'Record of survey, 18 × 26 in', width: 26 * INCH, height: 18 * INCH, margin: INCH, strip: 24 },
  tabloid: { name: 'tabloid', label: '11 × 17 in', width: 17 * INCH, height: 11 * INCH, margin: INCH / 2, strip: 19 },
  letter: { name: 'letter', label: 'Letter, 8.5 × 11 in', width: 11 * INCH, height: 8.5 * INCH, margin: INCH / 2, strip: 16 },
};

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

/** A scale a plan is plotted at. */
export interface PlotScale {
  /** What the scale is called by: feet to an inch, or the N of 1:N. */
  value: number;
  /** Millimeters of paper for one of the plan's units. */
  mmPerUnit: number;
  text: string;
}

const isFeet = (unit: Unit) => unit.label !== 'm';
const unitName = (unit: Unit) => (unit.label === 'm' ? 'meters' : unit.label === 'sft' ? 'US survey feet' : 'feet');
const unitShort = (unit: Unit) => (unit.label === 'm' ? 'm' : 'ft');

export function plotScale(unit: Unit, value: number): PlotScale {
  return isFeet(unit)
    ? { value, mmPerUnit: INCH / value, text: `1 in = ${trim(value)} ft` }
    : { value, mmPerUnit: 1000 / value, text: `1:${trim(value)}` };
}

/** The scales plans are drawn at, largest first: engineer's scales in feet, round ratios in meters. */
export function standardScales(unit: Unit): PlotScale[] {
  const out: PlotScale[] = [];
  const mantissas = isFeet(unit) ? [1, 2, 3, 4, 5, 6, 8] : [1, 2, 2.5, 5];
  for (let e = isFeet(unit) ? 0 : 1; e <= 6; e++) for (const m of mantissas) out.push(plotScale(unit, m * 10 ** e));
  return out;
}

export interface SheetOptions {
  sheet: SheetName;
  /** Feet to an inch, or the N of 1:N. Left out: the largest standard scale that fits. */
  scale?: number;
  /** `fit` turns the plan when that lets it plot at a larger scale. */
  rotation?: 'fit' | 'north';
  labels?: { name?: boolean; elevation?: boolean; code?: boolean };
  /** False draws everything in black. */
  color?: boolean;
  title: string;
  /** The coordinate system, for the title strip. */
  system?: string;
  /** More lines for the title strip. */
  notes?: string[];
  /** When the plan was made, as it is to read in the title strip. */
  date?: string;
  /** When the field data on the plan was measured (`daySpan`), as it is to read in the title strip. */
  surveyed?: string;
  library?: FeatureLibrary;
  /** The points to frame, by their index in the job. Left out: all of them. */
  focus?: Set<number>;
  /** More places the sheet must hold, whatever the focus: what was drawn around the job by hand. */
  hold?: XY[];
  /**
   * A picture of the ground for under the plan, made to fill the drawing
   * area of this plan on this sheet (export/backdrop.ts), with whose it is.
   * A PDF only: a CAD drawing holds no pictures.
   */
  imagery?: { image: PdfImage; credit: string };
  now?: Date;
}

export interface SheetLayout {
  sheet: Sheet;
  /** Where the plan is drawn, in millimeters from the sheet's bottom left. */
  area: { x: number; y: number; w: number; h: number };
  scale: PlotScale;
  /** Degrees the plan is turned counterclockwise: north points this far left of up. */
  rotation: number;
  /** Whether everything framed is inside the drawing area at this scale. */
  fits: boolean;
  /** Spacing of the grid ticks, in the plan's units. */
  grid: number;
  toSheet: (x: number, y: number) => [number, number];
  toPlan: (x: number, y: number) => [number, number];
}

/** Room kept between the framed points and the edge of the drawing area, for labels. */
const PAD = 9;

type XY = [number, number];

/** The outline of a set of points, counterclockwise. */
function hull(pts: XY[]): XY[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: XY[]) => {
    const out: XY[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

function turned(pts: XY[], degrees: number) {
  const r = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    const [u, v] = [x * c - y * s, x * s + y * c];
    x0 = Math.min(x0, u);
    x1 = Math.max(x1, u);
    y0 = Math.min(y0, v);
    y1 = Math.max(y1, v);
  }
  return { c, s, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** Work out the scale and the turn of a plan on a sheet. */
export function layoutSheet(plan: Plan, options: SheetOptions): SheetLayout {
  const sheet = SHEETS[options.sheet];
  const area = { x: sheet.margin, y: sheet.margin + sheet.strip, w: sheet.width - 2 * sheet.margin, h: sheet.height - 2 * sheet.margin - sheet.strip };
  const framed: XY[] = [];
  for (const p of plan.points) if (!options.focus || options.focus.has(p.index)) framed.push([p.x, p.y]);
  // Lines belong to the frame only when it is the whole plan: a line can run
  // well outside the points that were asked for.
  if (!options.focus) for (const l of plan.lines) for (const q of l.pts) framed.push(q);
  for (const q of options.hold ?? []) framed.push(q);
  if (!framed.length) for (const p of plan.points) framed.push([p.x, p.y]);
  if (!framed.length) framed.push([0, 0]);
  const outline = hull(framed);

  const scales = standardScales(plan.unit);
  const [roomW, roomH] = [area.w - 2 * PAD, area.h - 2 * PAD];
  /** The largest standard scale a box of this size fits at. */
  const largest = (w: number, h: number) => scales.find((s) => w * s.mmPerUnit <= roomW && h * s.mmPerUnit <= roomH) ?? scales[scales.length - 1];

  let rotation = 0;
  let box = turned(outline, 0);
  let scale = largest(box.w, box.h);
  if ((options.rotation ?? 'fit') === 'fit' && outline.length >= 2) {
    // The tightest box around an outline lies along one of its edges, so
    // those are the turns worth trying, with the edge level or upright.
    for (let i = 0; i < outline.length; i++) {
      const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
      const edge = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      for (const turn of [-edge, 90 - edge]) {
        // North stays in the upper half of the sheet.
        const t = ((((turn + 90) % 180) + 180) % 180) - 90;
        const candidate = turned(outline, t);
        const s = largest(candidate.w, candidate.h);
        const better = s.mmPerUnit > scale.mmPerUnit * 1.0001;
        const same = Math.abs(s.mmPerUnit - scale.mmPerUnit) <= scale.mmPerUnit * 0.0001;
        // Only a turn that plots larger is worth losing north-up for, and
        // of those the smallest turn.
        if (better || (same && rotation !== 0 && Math.abs(t) < Math.abs(rotation))) {
          rotation = t;
          box = candidate;
          scale = s;
        }
      }
    }
  }
  if (options.scale) scale = plotScale(plan.unit, options.scale);
  const k = scale.mmPerUnit;
  const fits = box.w * k <= roomW + 1e-6 && box.h * k <= roomH + 1e-6;
  const [mx, my] = [area.x + area.w / 2, area.y + area.h / 2];
  const { c, s, cx, cy } = box;
  const toSheet = (x: number, y: number): XY => [mx + (x * c - y * s - cx) * k, my + (x * s + y * c - cy) * k];
  const toPlan = (x: number, y: number): XY => {
    const [u, v] = [(x - mx) / k + cx, (y - my) / k + cy];
    return [u * c + v * s, -u * s + v * c];
  };
  // Grid ticks about two inches apart on paper, at a round interval.
  const grid = roundUp(45 / k);
  return { sheet, area, scale, rotation, fits, grid, toSheet, toPlan };
}

/** The smallest of 1, 2 or 5 times a power of ten that is at least `v`. */
function roundUp(v: number): number {
  const e = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * e).find((r) => r >= v * (1 - 1e-9))!;
}

/** The largest of 1, 2 or 5 times a power of ten that is at most `v`. */
function roundDown(v: number): number {
  const e = 10 ** Math.floor(Math.log10(v));
  return [5, 2, 1].map((m) => m * e).find((r) => r <= v * (1 + 1e-9))!;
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

function trim(v: number, decimals = 3): string {
  return Number(v.toFixed(decimals)).toString();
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
}

/** Draw a plan on a sheet. */
export function drawSheet(plan: Plan, options: SheetOptions): SheetResult {
  const layout = layoutSheet(plan, options);
  const { sheet, area, toSheet } = layout;
  const color = options.color !== false;
  const pdf = new Pdf(sheet.width, sheet.height, { title: options.title, subject: `Plan at ${layout.scale.text}`, now: options.now });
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
      for (const line of plan.lines) {
        const pts = line.pts.map(([x, y]) => toSheet(x, y));
        drawLine(pdf, line, pts, color, options.library);
        for (let i = 1; i < pts.length && budget > 0; i++) {
          if (!inArea(pts[i][0], pts[i][1]) && !inArea(pts[i - 1][0], pts[i - 1][1])) continue;
          budget -= Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          linework.addLine(pts[i - 1], pts[i]);
        }
      }
    }),
  );

  const placed = plan.points.map((p) => ({ p, at: toSheet(p.x, p.y), reach: 0 })).filter(({ at }) => inArea(at[0], at[1]));
  pdf.layer('Points', () => {
    for (const point of placed) {
      const { p, at } = point;
      const reach = (point.reach = drawPoint(pdf, p, at, color, options.library));
      taken.add({ x0: at[0] - reach, y0: at[1] - reach, x1: at[0] + reach, y1: at[1] + reach });
    }
  });

  const want = options.labels ?? { name: true };
  const labels = { shown: 0, wanted: 0 };
  if (want.name || want.elevation || want.code) {
    const decimals = isFeet(plan.unit) ? 2 : 3;
    pdf.layer('Point labels', () => {
      for (const { p, at, reach } of placed) {
        const lines: { text: string; font: Font }[] = [];
        if (want.name && p.name) lines.push({ text: p.name, font: 'Helvetica-Bold' });
        if (want.elevation && p.z !== undefined) lines.push({ text: p.z.toFixed(decimals), font: 'Helvetica' });
        if (want.code && p.code) lines.push({ text: p.code, font: 'Helvetica-Oblique' });
        if (!lines.length) continue;
        labels.wanted++;
        if (labelPoint(pdf, at, reach, lines, taken, linework, area)) labels.shown++;
      }
    });
  }

  if (imagery) {
    pdf.layer('Imagery', () => pdf.text(area.x + area.w - 1.2, area.y + 1.2, imagery.credit, { size: CREDIT, align: 'right', color: [0.25, 0.25, 0.25] }));
    pdf.textHalo = 0;
  }
  pdf.layer('Border and title', () => drawFrame(pdf, plan, layout, options, labels));
  return { pdf, layout, labels };
}

/** Text height of point labels and grid values, in millimeters (the size of the type, not of its capitals). */
const LABEL = 2.1;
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

function drawLine(pdf: Pdf, line: PlanLine, pts: XY[], color: boolean, library: FeatureLibrary | undefined) {
  const stroke = color ? ink(line.color) : BLACK;
  if (line.polygon && line.fill) {
    pdf.save();
    pdf.fill(color ? ink(line.fill) : GRAY);
    pdf.fillOpacity(Math.round(50 * (line.fillOpacity ?? 1) * (color ? 1 : 0.4)) / 100);
    pdf.path(pts, true).paint('fill');
    pdf.restore();
  }
  const style = line.style;
  const k = line.styleScale || 1;
  const base = style?.base ?? 'solid';
  if (base !== 'none') {
    // A dot in a line style is a dash of no length: the round ends draw it.
    pdf.stroke(stroke, LINE, Array.isArray(base) ? base.map((v) => Math.max(v * k, 0.01)) : undefined);
    pdf.line(pts);
  }
  if (style?.decorations.length) decorate(pdf, style, k, pts, stroke, library);
}

/** Repeat a line style's ticks, crosses and text along a line. */
function decorate(pdf: Pdf, style: LineStyle, k: number, pts: XY[], color: Rgb, library: FeatureLibrary | undefined) {
  const period = style.period * k;
  if (period < 0.5) return;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (total / period > 3000) return;
  let next = 0;
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) continue;
    const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    for (; next <= walked + length; next += period) {
      const t = (next - walked) / length;
      pdf.placed(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, angle, k, () => {
        for (const s of style.decorations) drawStroke(pdf, s, color, LINE / k, library);
      });
    }
    walked += length;
  }
}

/** Draw one stroke of a line style or a symbol, in its own units. */
function drawStroke(pdf: Pdf, s: Stroke, color: Rgb, width: number, library: FeatureLibrary | undefined, depth = 0) {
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
      return Math.hypot(s.x, s.y) + s.radius;
    case 'text':
      return Math.hypot(s.x, s.y) + s.height * Math.max(1, s.text.length * 0.7);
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
function drawPoint(pdf: Pdf, p: PlanPoint, at: XY, color: boolean, library: FeatureLibrary | undefined): number {
  const c = color ? ink(p.color) : BLACK;
  const symbol = p.symbol ? library?.symbols.get(p.symbol) : undefined;
  const reach = symbol ? Math.max(...symbol.strokes.map((s) => reachOf(s, library))) : 0;
  if (symbol && reach > 0) {
    const k = SYMBOL / reach;
    pdf.placed(at[0], at[1], 0, k, () => {
      for (const s of symbol.strokes) drawStroke(pdf, s, c, 0.2 / k, library);
    });
    return SYMBOL;
  }
  // A vertex of a line is a small dot, so the line stays the thing you see.
  const r = p.onLine ? 0.3 : 0.5;
  pdf.fill(c);
  pdf.arc(at[0], at[1], r).paint('fill');
  return r;
}

/** Put a point's label where there is room beside it. False when there is none. */
function labelPoint(pdf: Pdf, at: XY, reach: number, lines: { text: string; font: Font }[], taken: Taken, linework: Taken, area: SheetLayout['area']): boolean {
  const lead = LABEL * 1.18;
  const w = Math.max(...lines.map((l) => textWidth(l.text, l.font, LABEL)));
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
        const baseline = y0 + h - (i + 1) * lead + LABEL * 0.28;
        pdf.text(right ? x0 + w : x0, baseline, l.text, { size: LABEL, font: l.font, align: right ? 'right' : 'left' });
      });
      return true;
    }
  }
  return false;
}

/** The border, the title strip, the scale bar and the north arrow. */
export function drawFrame(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }) {
  const { sheet, area, scale, rotation } = layout;
  const [x0, y0, w] = [sheet.margin, sheet.margin, area.w];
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
