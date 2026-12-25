// A plan laid out on a sheet: which sheet, what scale, how far turned, and
// where the plan's coordinates fall on the paper. sheet.ts draws it; the
// Worker lays a sheet out too, to check a drafting (drafting.ts), so nothing
// here needs a browser.

import type { FeatureLibrary } from '../fxltypes';
import type { Drafting } from './drafting';
import type { PdfImage } from './pdf';
import type { Plan } from './plantypes';

type Unit = Plan['unit'];

export type SheetName = 'corner' | 'rosme' | 'rosak' | 'rosnv' | 'ros' | 'archd' | 'ansid' | 'tabloid' | 'letter' | 'custom';
/** A sheet of a set size. `custom` is the one whose size a person types. */
export type StockSheet = Exclude<SheetName, 'custom'>;

/**
 * How a sheet is framed: a title strip along the bottom, a title block down
 * the right side, a California record of survey with its statements down the
 * right side, another state's record sheet with what that state asks for
 * there, or nothing but the sketch itself (a corner record's sketch area).
 */
export type SheetFrame = 'strip' | 'block' | 'ros' | 'record' | 'sketch';

export interface Sheet {
  name: SheetName;
  label: string;
  /** Millimeters. Landscape, but for the corner record sketch and a sheet typed in taller than it is wide. */
  width: number;
  height: number;
  /** Blank margin outside the border. */
  margin: number;
  /** The blank margin on the left, where it is wider than the others for binding. */
  left?: number;
  /** Height of the title strip along the bottom. */
  strip: number;
  /** Width of the title block down the right side, on a sheet that has one. */
  side: number;
  frame: SheetFrame;
  /** A record sheet of a state other than California: whose rules it follows. */
  state?: 'NV' | 'AK' | 'ME';
  /** What CAD layouts and file names call it. */
  short: string;
  /** The plotter's name for the paper. */
  media: string;
  /** In a CAD drawing, the paper the sheet is put on when that is larger than the sheet, and where on it the sheet's corner is. */
  paper?: { width: number; height: number; x: number; y: number; media: string };
}

export const INCH = 25.4;

/**
 * The sketch area on page 2 of California's Corner Record form (BPELSG-2016),
 * in inches, measured from the Board's form: its size, and where its lower
 * left corner sits on the letter page. The Board does not allow the form to
 * be redrawn; its instructions have the sketch plotted from CAD at 1 = 1 and
 * placed in this box.
 */
export const CORNER_SKETCH = { width: 7.076, height: 9.895, left: 0.724, bottom: 0.678 };

/** The papers AutoCAD's PDF plotter lists, short side then long side in inches, by its name for each. */
const STOCK_PAPER: [number, number, string][] = [
  [8.5, 11, 'ANSI_full_bleed_A'],
  [11, 17, 'ANSI_full_bleed_B'],
  [17, 22, 'ANSI_full_bleed_C'],
  [22, 34, 'ANSI_full_bleed_D'],
  [34, 44, 'ANSI_full_bleed_E'],
  [18, 24, 'ARCH_full_bleed_C'],
  [24, 36, 'ARCH_full_bleed_D'],
  [30, 42, 'ARCH_full_bleed_E1'],
  [36, 48, 'ARCH_full_bleed_E'],
];

/**
 * What AutoCAD's PDF plotter (DWG To PDF.pc3) calls a paper this wide and
 * high, in inches. A size it does not list gets the name AutoCAD gives one
 * added to the plotter as a custom paper size, and plots once that is done.
 */
export function paperName(width: number, height: number): string {
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  const stock = STOCK_PAPER.find(([a, b]) => Math.abs(a - short) < 0.005 && Math.abs(b - long) < 0.005);
  return stock ? `${stock[2]}_(${width.toFixed(2)}_x_${height.toFixed(2)}_Inches)` : `UserDefinedImperial (${width.toFixed(2)} x ${height.toFixed(2)}Inches)`;
}

// Listed last to first, as the sheet picker shows them.
export const SHEETS: Record<StockSheet, Sheet> = {
  corner: { name: 'corner', label: 'Corner record sketch, 7.08 × 9.90 in', width: CORNER_SKETCH.width * INCH, height: CORNER_SKETCH.height * INCH, margin: 0, strip: 13, side: 0, frame: 'sketch', short: 'Corner record', media: 'Corner_record_sketch_(7.08_x_9.90_Inches)', paper: { width: 8.5 * INCH, height: 11 * INCH, x: CORNER_SKETCH.left * INCH, y: CORNER_SKETCH.bottom * INCH, media: paperName(8.5, 11) } },
  // Maine has no record of survey by that name: a survey plan is recorded at
  // the registry of deeds, on a sheet from 11 by 17 to 24 by 36 inches with a
  // register's block at least 3 inches square and a title block naming the
  // plan, the record owner, the location and the date (Title 33, section 652).
  // The section sets no margin.
  rosme: { name: 'rosme', label: 'Record of survey, Maine, 24 × 36 in', width: 36 * INCH, height: 24 * INCH, margin: INCH / 2, strip: 0, side: 5 * INCH, frame: 'record', state: 'ME', short: 'Record of survey ME', media: paperName(36, 24) },
  // Alaska's recorder takes a plat of 32 by 36 inches or smaller (AS
  // 40.17.030, 11 AAC 06.040) and sets no one size or margin. 24 by 36 is
  // one of the two sizes the state takes for subdivision plats in the
  // unorganized borough (11 AAC 53.690), and a paper every plotter has.
  rosak: { name: 'rosak', label: 'Record of survey, Alaska, 24 × 36 in', width: 36 * INCH, height: 24 * INCH, margin: INCH / 2, strip: 0, side: 5 * INCH, frame: 'record', state: 'AK', short: 'Record of survey AK', media: paperName(36, 24) },
  // A Nevada record of survey sheet: 24 by 32 inches, with a marginal line
  // that leaves a blank margin of 1 inch at the top, bottom and right and of
  // 2 inches at the left, along the 24-inch side (NRS 625.350).
  rosnv: { name: 'rosnv', label: 'Record of survey, Nevada, 24 × 32 in', width: 32 * INCH, height: 24 * INCH, margin: INCH, left: 2 * INCH, strip: 0, side: 5 * INCH, frame: 'record', state: 'NV', short: 'Record of survey NV', media: paperName(32, 24) },
  // A California record of survey sheet: 18 by 26 inches with a marginal line
  // one inch in and the margin left blank (Business and Professions Code
  // section 8763), and the statements of section 8764.5 down the right side.
  ros: { name: 'ros', label: 'Record of survey, California, 18 × 26 in', width: 26 * INCH, height: 18 * INCH, margin: INCH, strip: 0, side: 5 * INCH, frame: 'ros', short: 'Record of survey CA', media: paperName(26, 18) },
  archd: { name: 'archd', label: '24 × 36 in', width: 36 * INCH, height: 24 * INCH, margin: INCH / 2, strip: 0, side: 3.5 * INCH, frame: 'block', short: '24x36', media: paperName(36, 24) },
  ansid: { name: 'ansid', label: '22 × 34 in', width: 34 * INCH, height: 22 * INCH, margin: INCH / 2, strip: 0, side: 3.5 * INCH, frame: 'block', short: '22x34', media: paperName(34, 22) },
  tabloid: { name: 'tabloid', label: '11 × 17 in', width: 17 * INCH, height: 11 * INCH, margin: INCH / 2, strip: 19, side: 0, frame: 'strip', short: '11x17', media: paperName(17, 11) },
  letter: { name: 'letter', label: 'Letter, 8.5 × 11 in', width: 11 * INCH, height: 8.5 * INCH, margin: INCH / 2, strip: 16, side: 0, frame: 'strip', short: 'Letter', media: paperName(11, 8.5) },
};

/** The smallest and largest side of a sheet a person may type, in inches. */
export const CUSTOM_SIZE = { least: 5, most: 120, width: 42, height: 30 };

/**
 * A sheet of a size a person typed, in inches: how wide, then how high. A
 * large one has the title block down its right side, a small one the title
 * strip along its bottom. A size out of range is brought into it.
 */
export function customSheet(width: number, height: number): Sheet {
  const inches = (v: number, standard: number) => (Number.isFinite(v) && v > 0 ? Math.round(Math.min(CUSTOM_SIZE.most, Math.max(CUSTOM_SIZE.least, v)) * 1000) / 1000 : standard);
  const [w, h] = [inches(width, CUSTOM_SIZE.width), inches(height, CUSTOM_SIZE.height)];
  const large = w >= 22 && h >= 17;
  return {
    name: 'custom',
    label: `Custom, ${trim(w)} × ${trim(h)} in`,
    width: w * INCH,
    height: h * INCH,
    margin: INCH / 2,
    strip: large ? 0 : h >= 11 ? 19 : 16,
    side: large ? 3.5 * INCH : 0,
    frame: large ? 'block' : 'strip',
    short: `Custom ${trim(w)}x${trim(h)}`,
    media: paperName(w, h),
  };
}

/** The sheet the options ask for. */
export function sheetOf(options: Pick<SheetOptions, 'sheet' | 'size'>): Sheet {
  return options.sheet === 'custom' ? customSheet(options.size?.width ?? NaN, options.size?.height ?? NaN) : SHEETS[options.sheet];
}

/** The blank margins of a sheet, in millimeters. */
export function margins(sheet: Sheet): { left: number; right: number; top: number; bottom: number } {
  return { left: sheet.left ?? sheet.margin, right: sheet.margin, top: sheet.margin, bottom: sheet.margin };
}

/** What a title block says beyond the title: who made the sheet and for whom. All of it may be left blank, to fill in by hand. */
export interface TitleBlock {
  /** Who prepared the sheet: the firm's name, then its address and phone, a line each. */
  firm?: string[];
  /** Who it was prepared for. On a record of survey, the person who asked for the survey. */
  client?: string;
  /** The job number. */
  job?: string;
  drawn?: string;
  checked?: string;
  /** This sheet among the set, such as "1 of 3". */
  sheet?: string;
  /** A record of survey or a state's record sheet: the surveyor's name and license, such as "L.S. 5432", and the county. */
  surveyor?: string;
  license?: string;
  county?: string;
}

export function trim(v: number, decimals = 3): string {
  return Number(v.toFixed(decimals)).toString();
}

/** A scale a plan is plotted at. */
export interface PlotScale {
  /** What the scale is called by: feet to an inch, or the N of 1:N. */
  value: number;
  /** Millimeters of paper for one of the plan's units. */
  mmPerUnit: number;
  text: string;
}

export const isFeet = (unit: Unit) => unit.label !== 'm';
export const unitName = (unit: Unit) => (unit.label === 'm' ? 'meters' : unit.label === 'sft' ? 'US survey feet' : 'feet');
export const unitShort = (unit: Unit) => (unit.label === 'm' ? 'm' : 'ft');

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
  /** The size of a `custom` sheet, in inches. */
  size?: { width: number; height: number };
  /** Feet to an inch, or the N of 1:N. Left out: the largest standard scale that fits. */
  scale?: number;
  /** `fit` turns the plan when that lets it plot at a larger scale. */
  rotation?: 'fit' | 'north';
  /** Turn the plan this many degrees counterclockwise instead (north this far left of up). */
  angle?: number;
  /** The spot on the plan, in its own coordinates, at the middle of the drawing area. */
  center?: XY;
  labels?: { name?: boolean; elevation?: boolean; code?: boolean };
  /** Height of the capitals of point labels, in millimeters on paper. */
  labelCap?: number;
  /** False draws everything in black. */
  color?: boolean;
  title: string;
  /** Lines under the title: the client, the address, the job number. */
  subtitle?: string[];
  /** What the title block says about who made the sheet. Used by the sheets that have a title block or statements. */
  block?: TitleBlock;
  /** How the plan is drafted (drafting.ts): its marks are drawn on the sheet, its styles are already on the plan. */
  drafting?: Drafting;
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
export const PAD = 9;

export type XY = [number, number];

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
  const sheet = sheetOf(options);
  const edge = margins(sheet);
  const area = { x: edge.left, y: edge.bottom + sheet.strip, w: sheet.width - edge.left - edge.right - sheet.side, h: sheet.height - edge.top - edge.bottom - sheet.strip };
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
  if (options.angle !== undefined && Number.isFinite(options.angle)) {
    rotation = options.angle;
    box = turned(outline, rotation);
    scale = largest(box.w, box.h);
  } else if ((options.rotation ?? 'fit') === 'fit' && outline.length >= 2) {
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
  let { c, s, cx, cy, w: boxW, h: boxH } = box;
  if (options.center) {
    // Centered on a spot: what is framed has to fit both ways from it.
    const [x, y] = options.center;
    [cx, cy] = [x * c - y * s, x * s + y * c];
    boxW = 2 * Math.max(0, ...outline.map(([u, v]) => Math.abs(u * c - v * s - cx)));
    boxH = 2 * Math.max(0, ...outline.map(([u, v]) => Math.abs(u * s + v * c - cy)));
    scale = largest(boxW, boxH);
  }
  if (options.scale) scale = plotScale(plan.unit, options.scale);
  const k = scale.mmPerUnit;
  const fits = boxW * k <= roomW + 1e-6 && boxH * k <= roomH + 1e-6;
  const [mx, my] = [area.x + area.w / 2, area.y + area.h / 2];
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
export function roundUp(v: number): number {
  const e = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * e).find((r) => r >= v * (1 - 1e-9))!;
}

/** The largest of 1, 2 or 5 times a power of ten that is at most `v`. */
export function roundDown(v: number): number {
  const e = 10 ** Math.floor(Math.log10(v));
  return [5, 2, 1].map((m) => m * e).find((r) => r <= v * (1 + 1e-9))!;
}

