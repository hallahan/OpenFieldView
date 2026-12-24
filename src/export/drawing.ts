// A plan as a CAD drawing (DXF, or DWG through dwgout.ts). Model space
// holds the job in its own coordinates and units, the way it would be
// drafted: points with their elevations, their names, elevations and codes
// as text, the linework, and the library's symbols as blocks. The sheet is a
// paper space layout: a viewport onto the model at the plot scale, turned as
// the PDF plan is turned, inside the same border and title strip.

import { arcPoints, textCorners, type FeatureLibrary, type LineStyle, type Stroke } from '../fxl';
import { draftMarks, isShape, LINETYPES, shapeParts, type LineLook, type Mark, type PointLook } from './drafting';
import { Dxf, type Cad, type CadSpace, type Look, type Rgb255 } from './dxf';
import type { Font, Rgb, TextOptions } from './pdf';
import type { Plan, PlanLine, PlanPoint } from './plan';
import { drawFrame, drawTicks, layoutSheet, type Canvas, type SheetLayout, type SheetOptions } from './sheet';

/** Layers of the drawing that aren't named after a code. */
export const LAYERS = {
  names: 'PT_NAME',
  elevations: 'PT_ELEV',
  codes: 'PT_DESC',
  sheet: 'SHEET',
  ticks: 'SHEET_GRID',
  viewport: 'VIEWPORT',
} as const;

/** Height of the capitals of a point's text on paper, in millimeters: 0.08 inch, or 2 mm on a metric sheet. */
const capHeight = (feet: boolean) => (feet ? 0.08 * 25.4 : 2);
/** Half the size of a library symbol on paper, in millimeters, as on the PDF. */
const SYMBOL = 1.5;
/** The capitals of Helvetica and Arial are this much of the type size. */
const CAPS = 0.716;

export interface DrawingResult {
  /** The .dxf or .dwg file. */
  bytes: Uint8Array;
  layout: SheetLayout;
  /** Name of the layout that holds the sheet. */
  sheet: string;
  layers: string[];
  /** What the drafting asked for that couldn't be drawn, and why. */
  problems: string[];
}

function rgb255(css: string | undefined): Rgb255 {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css?.trim() ?? '');
  if (!m) return [0, 0, 0];
  const hex = m[1].length === 3 ? [...m[1]].map((ch) => ch + ch).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb255;
}

const same = (a: Rgb255, b: Rgb255) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** Draw a plan as a DXF drawing, with the sheet the options ask for as its layout. */
export function planDxf(plan: Plan, options: SheetOptions): DrawingResult {
  return planCad(new Dxf(), plan, options);
}

/** Draw a plan into a CAD drawing: a DXF, or a DWG (planDwg in dwgout.ts, loaded only when one is saved). */
export function planCad(dxf: Cad, plan: Plan, options: SheetOptions): DrawingResult {
  const layout = layoutSheet(plan, options);
  const feet = plan.unit.label !== 'm';
  const color = options.color !== false;
  // Drawing units to a millimeter of paper at the plot scale.
  const k = 1 / layout.scale.mmPerUnit;
  // Text and symbols are turned back, to stand upright on the turned sheet.
  const level = -layout.rotation;
  const r = (level * Math.PI) / 180;
  const along = (dx: number, dy: number): [number, number] => [dx * Math.cos(r) - dy * Math.sin(r), dx * Math.sin(r) + dy * Math.cos(r)];

  dxf.style('Bold', 'arialbd.ttf');
  dxf.style('Italic', 'ariali.ttf');

  // A layer takes the color of the first thing drawn on it; anything of
  // another color on the same layer carries its own.
  const layerColors = new Map<string, Rgb255>();
  const look = (layer: string, css: string): Look => {
    const rgb: Rgb255 = color ? rgb255(css) : [0, 0, 0];
    const name = dxf.layer(layer, { rgb });
    const of = layerColors.get(name) ?? (layerColors.set(name, rgb), rgb);
    return same(of, rgb) ? { layer: name } : { layer: name, rgb };
  };

  // ---- linework, under the points
  for (const line of plan.lines as (PlanLine & { look?: LineLook })[]) {
    const d = line.look;
    if (d?.hidden) continue;
    const closed = line.polygon && line.pts.length > 2;
    const pts = closed ? line.pts.slice(0, -1) : line.pts;
    const style = line.style;
    const base = style?.base ?? 'solid';
    // The style's ticks, posts and crosses, along the line the way it runs, as on the PDF.
    const marks = d?.dash === undefined && !!style?.decorations.length && !!options.library;
    if (base === 'none' && d?.dash === undefined && !marks) continue;
    const l = look(d?.cadLayer ?? line.layer, d?.color ?? line.color);
    if (marks) decorate(dxf, style!, options.library!, line.pts, (line.styleScale || 1) * k, l);
    // A style that is all marks (a tree line's scallops) has no line under them.
    if (base === 'none' && d?.dash === undefined) continue;
    if (d?.weight) l.weight = d.weight;
    if (d?.dash !== undefined) {
      // The drafting's line type, in drawing units at the plot's scale.
      if (d.dash && d.linetype) l.linetype = dxf.linetype(`OFV_${d.linetype.toUpperCase()}`, `${d.linetype.replace('_', ' ')}, drawn for ${layout.scale.text}`, d.dash.map((v, i) => (i % 2 ? -1 : 1) * v * k));
    } else if (Array.isArray(base) && base.length >= 2) {
      // The pattern is millimeters on paper: here it is lengths in the model
      // at the plot's scale, alternately dash and gap.
      l.linetype = dxf.linetype(
        style!.name,
        `${style!.name}, drawn for ${layout.scale.text}`,
        base.map((v, i) => (i % 2 ? -1 : 1) * v * k),
      );
      l.ltscale = line.styleScale || 1;
    }
    dxf.model.polyline(pts, closed, l);
  }

  // ---- points, their symbols and their text
  const want = options.labels ?? { name: true };
  const labelLayers = [
    [LAYERS.names, want.name],
    [LAYERS.elevations, want.elevation],
    [LAYERS.codes, want.code],
  ] as const;
  // Every point's text is in the drawing. The kinds not asked for are on
  // layers that are switched off, so they are one click away.
  for (const [name, on] of labelLayers) dxf.layer(name, { off: !on });
  const decimals = feet ? 2 : 3;
  for (const p of plan.points as (PlanPoint & { look?: PointLook })[]) {
    const d = p.look;
    if (d?.hidden) continue;
    const h = (d?.textMm ?? options.labelCap ?? capHeight(feet)) * k;
    const l = look(d?.cadLayer ?? p.layer, d?.color ?? p.color);
    dxf.model.point(p.x, p.y, p.z ?? 0, l);
    let reach = 0.5;
    const half = d?.symbolMm ? d.symbolMm / 2 : SYMBOL;
    if (isShape(d?.symbol)) {
      const block = shapeBlock(dxf, d.symbol, d.weight);
      if (block) dxf.model.insert(block, p.x, p.y, half * 2 * k, level, l);
      reach = d.symbol === 'none' ? 0.5 : half;
    } else if ((d?.symbol ?? p.symbol) && options.library) {
      const block = symbolBlock(dxf, (d?.symbol ?? p.symbol)!, options.library);
      if (block) {
        dxf.model.insert(block.name, p.x, p.y, (half * k) / block.reach, level, l);
        reach = half;
      }
    }
    // To the right of the point: its name above, its elevation beside it and
    // its code below. Each number is where that text's baseline sits, in text heights.
    const dx = reach * k + h * 0.6;
    const rows: [string, string, number][] = [
      [LAYERS.names, p.name, 0.9],
      [LAYERS.elevations, p.z === undefined ? '' : p.z.toFixed(decimals), -0.5],
      [LAYERS.codes, p.code, -1.9],
    ];
    const wanted = [want.name, want.elevation, want.code];
    const mine = [d?.labels?.name ?? want.name, d?.labels?.elevation ?? want.elevation, d?.labels?.code ?? want.code];
    rows.forEach(([layer, text, row], i) => {
      if (!text) return;
      const [ox, oy] = along(dx, row * h);
      // The drafting can show a label the sheet doesn't, or hide one it does: it goes on a layer of its own that is on or off to match.
      const own = !!mine[i] === !!wanted[i] ? layer : dxf.layer(`${layer}-${mine[i] ? 'SHOWN' : 'HIDDEN'}`, { off: !mine[i] });
      dxf.model.text(p.x + ox, p.y + oy, text, { height: h, angle: level }, { layer: own });
    });
  }

  // ---- the drafting's own marks: notes, leaders, lines and bearings in the model, the notes block and legend on the sheet
  const drafted = options.drafting ? draftMarks(options.drafting, plan, layout) : { marks: [], problems: [] };
  const toModel = (q: readonly [number, number]): [number, number] => layout.toPlan(q[0], q[1]);

  // ---- the sheet
  // A metric sheet is in millimeters, but a DWG's layouts are always in inches.
  const paperUnit = feet || dxf.paperInches ? 'in' : 'mm';
  const mm = paperUnit === 'in' ? 25.4 : 1;
  const { sheet, area } = layout;
  dxf.layer(LAYERS.sheet);
  dxf.layer(LAYERS.ticks, { rgb: [115, 115, 115] });
  dxf.layer(LAYERS.viewport, { rgb: [0, 160, 200], plot: false });
  const canvas = new PaperCanvas(dxf.paper, mm);
  canvas.layer = LAYERS.ticks;
  drawTicks(canvas, plan, layout);
  canvas.layer = LAYERS.sheet;
  const count = plan.points.length;
  drawFrame(canvas, plan, layout, options, { shown: count, wanted: count });
  for (const m of drafted.marks) {
    if (m.space === 'model') drawMark(dxf, dxf.model, m, { at: toModel, size: k, turn: -layout.rotation, color, scaleText: layout.scale.text });
    else drawMark(dxf, dxf.paper, m, { at: (q) => [q[0] / mm, q[1] / mm], size: 1 / mm, turn: 0, color, scaleText: layout.scale.text });
  }
  dxf.viewport({
    x: (area.x + area.w / 2) / mm,
    y: (area.y + area.h / 2) / mm,
    width: area.w / mm,
    height: area.h / mm,
    center: layout.toPlan(area.x + area.w / 2, area.y + area.h / 2),
    viewHeight: area.h * k,
    twist: layout.rotation,
    layer: LAYERS.viewport,
  });

  const xs = [...plan.points.map((p) => p.x), ...plan.lines.flatMap((l) => l.pts.map((q) => q[0]))];
  const ys = [...plan.points.map((p) => p.y), ...plan.lines.flatMap((l) => l.pts.map((q) => q[1]))];
  const extent = (v: number[]): [number, number] => (v.length ? [v.reduce((a, b) => Math.min(a, b)), v.reduce((a, b) => Math.max(a, b))] : [0, 1]);
  const [[x0, x1], [y0, y1]] = [extent(xs), extent(ys)];
  const name = sheet.name === 'ros' ? '18x26' : sheet.name === 'tabloid' ? '11x17' : 'Letter';
  const media =
    sheet.name === 'tabloid'
      ? 'ANSI_full_bleed_B_(17.00_x_11.00_Inches)'
      : sheet.name === 'letter'
        ? 'ANSI_full_bleed_A_(11.00_x_8.50_Inches)'
        : 'Record_of_survey_(26.00_x_18.00_Inches)';
  const bytes = dxf.bytes({
    unit: plan.unit.label,
    extents: [x0, y0, x1, y1],
    // A point is a small cross, a twentieth of an inch on paper at the plot's scale.
    pointMode: 2,
    pointSize: 1.3 * k,
    layout: { name, width: sheet.width / mm, height: sheet.height / mm, paperUnit, media },
  });
  return { bytes, layout, sheet: name, layers: [...layerColors.keys()], problems: drafted.problems };
}

/** How a mark worked out on the sheet goes into a space of the drawing. */
interface Into {
  /** Sheet millimeters to the space's own units. */
  at: (q: readonly [number, number]) => [number, number];
  /** Space units to a millimeter of sheet. */
  size: number;
  /** Degrees to add to an angle on the sheet. */
  turn: number;
  color: boolean;
  scaleText: string;
}

/** One of the drafting's marks, drawn into model or paper space. */
function drawMark(dxf: Cad, space: CadSpace, m: Mark, into: Into) {
  const layer = dxf.layer(m.layer, { rgb: into.color ? rgb255(m.color) : [0, 0, 0] });
  const look = (more: Partial<Look> = {}): Look => ({ layer, ...more });
  for (const part of m.parts) {
    switch (part.kind) {
      case 'line': {
        const l = look({ weight: part.weight || undefined });
        if (part.dash) {
          const name = Object.entries(LINETYPES).find(([, v]) => v && v.join() === part.dash!.join())?.[0] ?? 'dashed';
          l.linetype = dxf.linetype(`OFV_${name.toUpperCase()}`, `${name.replace('_', ' ')}, drawn for ${into.scaleText}`, part.dash.map((v, i) => (i % 2 ? -1 : 1) * v * into.size));
        }
        space.polyline(part.pts.map(into.at), !!part.closed, l);
        break;
      }
      case 'fill':
        space.fill(part.pts.map(into.at), look());
        break;
      case 'mask':
        // A CAD drawing has no white paint: masking is left to the CAD program.
        break;
      case 'circle': {
        const [x, y] = into.at([part.x, part.y]);
        const r = part.r * into.size;
        if (part.fill) space.fill(Array.from({ length: 16 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 8), y + r * Math.sin((i * Math.PI) / 8)] as [number, number]), look());
        space.circle(x, y, r, look({ weight: part.weight || undefined }));
        break;
      }
      case 'text': {
        const [x, y] = into.at([part.x, part.y]);
        space.text(x, y, part.text, { height: part.cap * into.size, angle: part.angle + into.turn, style: STYLES[part.font], align: part.align }, look());
        break;
      }
    }
  }
}

/** One of the drafting's point shapes as a block one unit across, on layer 0 so it takes the color of where it is inserted. */
function shapeBlock(dxf: Cad, shape: string, weight?: number): string | undefined {
  if (shape === 'none') return undefined;
  const name = dxf.blockName(`OFV_${shape.toUpperCase()}`);
  const { space, made } = dxf.block(name);
  if (!made) return name;
  // Weights in the block are millimeters on paper, as the drafting gives them; none leaves the layer's own.
  drawMark(dxf, space, { id: shape, space: 'model', layer: '0', color: '#000000', parts: shapeParts(shape, [0, 0], 1, weight ?? 0) }, { at: (q) => [q[0], q[1]], size: 1, turn: 0, color: false, scaleText: '' });
  return name;
}

/**
 * A library symbol as a block, in the symbol's own units, with the symbols
 * it is made of as blocks inside it. `reach` is how far it extends from its
 * insertion point.
 */
function symbolBlock(dxf: Cad, name: string, library: FeatureLibrary, depth = 0): { name: string; reach: number } | undefined {
  const symbol = library.symbols.get(name);
  if (!symbol?.strokes.length || depth > 2) return undefined;
  const blockName = dxf.blockName(`SYM_${name}`);
  const reach = Math.max(...symbol.strokes.map((s) => reachOf(s, library)));
  if (!(reach > 0)) return undefined;
  const { space, made } = dxf.block(blockName);
  if (!made) return { name: blockName, reach };
  // Everything in a block is on layer 0, so it takes on the layer it is inserted on.
  const l: Look = { layer: '0' };
  for (const s of symbol.strokes) drawStroke(dxf, space, s, l, reach, library, depth);
  return { name: blockName, reach };
}

/**
 * A line style's marks off the line (guardrail posts, fence crosses, a tree
 * line's scallops) repeated along it, as the PDF plan draws them: one repeat
 * is a block, in paper millimeters, put down every period and turned to run
 * with the line. A line run the other way has them on its other side.
 * `scale` is drawing units to a millimeter of the style.
 */
function decorate(dxf: Cad, style: LineStyle, library: FeatureLibrary, pts: [number, number][], scale: number, l: Look) {
  const period = style.period * scale;
  if (!(period > 0)) return;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  // As on the PDF: a line far too long for its marks to be seen gets none.
  if (total / period > 3000) return;
  const block = decorationBlock(dxf, style, library);
  if (!block) return;
  let next = 0;
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) continue;
    const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    for (; next <= walked + length; next += period) {
      const t = (next - walked) / length;
      dxf.model.insert(block, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, scale, angle, l);
    }
    walked += length;
  }
}

/** One repeat of a line style's marks, as a block on layer 0, in the style's millimeters. */
function decorationBlock(dxf: Cad, style: LineStyle, library: FeatureLibrary): string | undefined {
  const reach = Math.max(0, ...style.decorations.map((s) => reachOf(s, library)));
  if (!(reach > 0)) return undefined;
  const name = dxf.blockName(`LS_${style.name}`);
  const { space, made } = dxf.block(name);
  if (made) for (const s of style.decorations) drawStroke(dxf, space, s, { layer: '0' }, reach, library, 0);
  return name;
}

function drawStroke(dxf: Cad, space: CadSpace, s: Stroke, l: Look, size: number, library: FeatureLibrary, depth: number) {
  switch (s.kind) {
    case 'line': {
      const [a, b] = [s.points[0], s.points[s.points.length - 1]];
      // A line of no length is a dot.
      if (s.points.length === 2 && Math.hypot(b[0] - a[0], b[1] - a[1]) < size * 0.01) space.circle(a[0], a[1], size * 0.03, l);
      else space.polyline(s.points, false, l);
      break;
    }
    case 'arc':
      if (Math.abs(s.delta) >= 360) space.circle(s.x, s.y, s.radius, l);
      else if (s.delta >= 0) space.arc(s.x, s.y, s.radius, s.start, s.start + s.delta, l);
      else space.arc(s.x, s.y, s.radius, s.start + s.delta, s.start, l);
      break;
    case 'text':
      space.text(s.x, s.y, s.text, { height: s.height, angle: s.angle }, l);
      break;
    case 'symbol': {
      const inner = s.scale ? symbolBlock(dxf, s.name, library, depth + 1) : undefined;
      if (inner) space.insert(inner.name, s.x, s.y, s.scale, s.angle, l);
      break;
    }
  }
}

/** How far a stroke reaches from its origin. */
function reachOf(s: Stroke, library: FeatureLibrary, depth = 0): number {
  switch (s.kind) {
    case 'line':
      return Math.max(0, ...s.points.map(([x, y]) => Math.hypot(x, y)));
    case 'arc':
      // Only as far as the part of the circle that is drawn.
      return Math.max(...arcPoints(s).map(([x, y]) => Math.hypot(x, y)));
    case 'text':
      return Math.max(...textCorners(s).map(([x, y]) => Math.hypot(x, y)));
    case 'symbol': {
      const symbol = library.symbols.get(s.name);
      if (!symbol || depth > 2) return Math.hypot(s.x, s.y);
      return Math.hypot(s.x, s.y) + s.scale * Math.max(0, ...symbol.strokes.map((c) => reachOf(c, library, depth + 1)));
    }
  }
}

const STYLES: Record<Font, string> = { Helvetica: 'Standard', 'Helvetica-Bold': 'Bold', 'Helvetica-Oblique': 'Italic' };

/**
 * The sheet's ticks, border and title strip, drawn into paper space with the
 * calls that draw them on a PDF page. Sheet millimeters become paper units.
 */
class PaperCanvas implements Canvas {
  layer: string = LAYERS.sheet;
  /** x' = a·x + c·y + e, y' = b·x + d·y + f */
  private m: [number, number, number, number, number, number];
  private strokeLook: { rgb?: Rgb255; weight: number } = { weight: 0.25 };
  private fillRgb: Rgb255 = [0, 0, 0];
  private pending?: { pts: [number, number][]; closed: boolean };

  constructor(
    private space: CadSpace,
    mmPerUnit: number,
  ) {
    this.m = [1 / mmPerUnit, 0, 0, 1 / mmPerUnit, 0, 0];
  }

  private at = ([x, y]: readonly [number, number]): [number, number] => [this.m[0] * x + this.m[2] * y + this.m[4], this.m[1] * x + this.m[3] * y + this.m[5]];
  private get scale() {
    return Math.hypot(this.m[0], this.m[1]);
  }
  private get angle() {
    return (Math.atan2(this.m[1], this.m[0]) * 180) / Math.PI;
  }
  private rgb(c: Rgb): Rgb255 | undefined {
    const rgb = c.map((v) => Math.round(v * 255)) as Rgb255;
    // Black is the layer's own color.
    return Math.max(...rgb) < 40 ? undefined : rgb;
  }
  private get outline(): Look {
    return { layer: this.layer, rgb: this.strokeLook.rgb, weight: this.strokeLook.weight };
  }

  stroke(color: Rgb, width: number) {
    this.strokeLook = { rgb: this.rgb(color), weight: width };
  }
  fill(color: Rgb) {
    this.fillRgb = color.map((v) => Math.round(v * 255)) as Rgb255;
  }
  line(pts: readonly (readonly [number, number])[], close = false) {
    this.space.polyline(pts.map(this.at), close, this.outline);
  }
  path(pts: readonly (readonly [number, number])[], close = false) {
    this.pending = { pts: pts.map(this.at), closed: close };
    return this;
  }
  rect(x: number, y: number, w: number, h: number) {
    return this.path(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      true,
    );
  }
  paint(how: 'stroke' | 'fill' | 'both') {
    const path = this.pending;
    this.pending = undefined;
    if (!path) return;
    // White fill is the paper showing through.
    if (how !== 'stroke' && Math.min(...this.fillRgb) < 250) {
      const look: Look = { layer: this.layer, rgb: Math.max(...this.fillRgb) < 40 ? undefined : this.fillRgb };
      this.space.fill(path.pts, look);
    }
    if (how !== 'fill') this.space.polyline(path.pts, path.closed, this.outline);
  }
  text(x: number, y: number, text: string, o: TextOptions) {
    const [px, py] = this.at([x, y]);
    this.space.text(
      px,
      py,
      text,
      { height: o.size * CAPS * this.scale, angle: (o.angle ?? 0) + this.angle, style: STYLES[o.font ?? 'Helvetica'], align: o.align },
      { layer: this.layer, rgb: o.color ? this.rgb(o.color) : undefined },
    );
  }
  placed(x: number, y: number, angle: number, scale: number, draw: () => void) {
    const saved = this.m;
    const r = (angle * Math.PI) / 180;
    const [c, s] = [Math.cos(r) * scale, Math.sin(r) * scale];
    const [a, b, cc, d, e, f] = saved;
    this.m = [a * c + cc * s, b * c + d * s, -a * s + cc * c, -b * s + d * c, a * x + cc * y + e, b * x + d * y + f];
    draw();
    this.m = saved;
  }
}
