// A DXF writer: an AutoCAD 2004 (AC1018) drawing as text, with model space,
// one paper space layout, layers, linetypes, text styles and blocks. It holds
// only what a plan needs, but every table and object a CAD program expects to
// find is there, each with its handle and its owner, because AutoCAD refuses
// a drawing that is short of one.

import { textWidth } from './pdf';

export type Rgb255 = [number, number, number];

/** How an entity looks. Whatever is left out comes from its layer. */
export interface Look {
  layer: string;
  rgb?: Rgb255;
  linetype?: string;
  /** Scale of the linetype's pattern on this entity. */
  ltscale?: number;
  /** Line weight in millimeters. */
  weight?: number;
}

export interface LayerOptions {
  rgb?: Rgb255;
  linetype?: string;
  /** Switched off: there, but not shown until it is switched on. */
  off?: boolean;
  /** False keeps the layer off the plot (a viewport's outline). */
  plot?: boolean;
  /** Line weight in millimeters. */
  weight?: number;
}

/** The height of Arial's capitals, as a share of its font size. */
const CAPITALS = 0.716;

/**
 * Where text that is centered on a point, or ends at it, begins. A program
 * that opens a DXF works this out again, but one that opens a DWG draws the
 * text from the point it finds there, so both files carry it. Arial is as
 * wide as Helvetica, letter for letter.
 */
export function textStart(x: number, y: number, text: string, t: TextLook): [number, number] {
  if (!t.align || t.align === 'left') return [x, y];
  const width = textWidth(text, t.style === 'Bold' ? 'Helvetica-Bold' : 'Helvetica', t.height / CAPITALS);
  const back = t.align === 'center' ? width / 2 : width;
  const a = ((t.angle ?? 0) * Math.PI) / 180;
  return [x - back * Math.cos(a), y - back * Math.sin(a)];
}

export interface TextLook {
  /** Height of the capitals. */
  height: number;
  /** Degrees counterclockwise. */
  angle?: number;
  style?: string;
  align?: 'left' | 'center' | 'right';
}

export interface Viewport {
  /** Middle and size on the sheet, in paper units. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The model space point at its middle, and how much of the model its height shows. */
  center: [number, number];
  viewHeight: number;
  /** Degrees the model is turned counterclockwise in it. */
  twist: number;
  layer: string;
}

/** Where a plan's entities go: model space, paper space or a block. A DXF's and a DWG's are alike. */
export interface CadSpace {
  point(x: number, y: number, z: number, look: Look): void;
  line(a: readonly [number, number], b: readonly [number, number], look: Look): void;
  polyline(pts: readonly (readonly [number, number])[], closed: boolean, look: Look): void;
  circle(x: number, y: number, r: number, look: Look): void;
  arc(x: number, y: number, r: number, start: number, end: number, look: Look): void;
  text(x: number, y: number, text: string, t: TextLook, look: Look): void;
  insert(block: string, x: number, y: number, scale: number, angle: number, look: Look): void;
  /** A filled shape: its corners, in order. */
  fill(pts: readonly (readonly [number, number])[], look: Look): void;
}

/** Text or a shape set into a linetype: it is drawn from where one of the pattern's elements ends. */
export interface LinetypeInsert {
  /** Which element of the pattern it follows, counted from 0. One to an element. */
  after: number;
  /** A shape, by its number in a compiled shape file (.shx). */
  shape?: { number: number; file: string };
  /** Or text, in a text style. */
  text?: string;
  style?: string;
  /** A shape's scale, or the text's height, in the pattern's units. */
  scale: number;
  /** Along the line and to its left, from where the element ends. */
  x: number;
  y: number;
}

/** A sheet of the drawing: its paper space, and a call that puts a window onto the model in it. */
export interface CadSheet {
  paper: CadSpace;
  viewport(v: Viewport): void;
}

/** A CAD drawing being made: a DXF (this file) or a DWG (dwgout.ts). */
export interface Cad {
  readonly model: CadSpace;
  readonly paper: CadSpace;
  /** Its sheets are always measured in inches. */
  readonly paperInches?: boolean;
  layer(name: string, options?: LayerOptions): string;
  hasLayer(name: string): boolean;
  linetype(name: string, description: string, pattern: number[], inserts?: LinetypeInsert[]): string;
  linetypeName(name: string): string;
  style(name: string, font: string): string;
  styleName(name: string): string;
  block(name: string): { space: CadSpace; made: boolean };
  blockName(name: string): string;
  viewport(v: Viewport): void;
  /** Another sheet, after the one `bytes` is told of. */
  extraLayout(layout: SheetSetup): CadSheet;
  bytes(setup: DxfSetup): Uint8Array;
}

export interface SheetSetup {
  name: string;
  /** Paper size in paper units. */
  width: number;
  height: number;
  /** What the layout is measured in. */
  paperUnit: 'in' | 'mm';
  /** The plotter's name for the paper. */
  media: string;
}

export interface DxfSetup {
  /** 'sft', 'ift' or 'm': what one drawing unit is. */
  unit: string;
  /** Lower left and upper right of what is drawn in model space. */
  extents?: [number, number, number, number];
  /** How points are drawn (PDMODE) and how big (PDSIZE, in drawing units). */
  pointMode?: number;
  pointSize?: number;
  /** LTSCALE: what every linetype's pattern is multiplied by. 1 without it. */
  ltscale?: number;
  /** PSLTSCALE: 1 has a viewport scale the model's linetypes to the sheet, 0 (the default here) leaves them as they are in the model. */
  psltscale?: 0 | 1;
  /** MSLTSCALE: 1 has the model tab scale linetypes by its annotation scale, 0 (the default here) leaves them at LTSCALE alone. */
  msltscale?: 0 | 1;
  /** Saved as a drawing template, with this description. A DWG only. */
  template?: string;
  layout: SheetSetup;
}

/** Line weights a drawing can hold, in hundredths of a millimeter. */
const WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

const lineweight = (mm: number) => WEIGHTS.reduce((best, w) => (Math.abs(w - mm * 100) < Math.abs(best - mm * 100) ? w : best));

/** A number as DXF takes it: plain decimals, no exponent, no negative zero. */
export function num(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const s = String(Number(v.toFixed(6)));
  return s === '-0' ? '0' : s;
}

/** Characters Windows-1252 keeps where Latin-1 has control codes. */
const WIN_1252: Record<string, number> = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

/**
 * Text as an AC1018 file holds it. The file is in the Windows-1252 code page,
 * so each character here stands for one byte of it; a character the code
 * page doesn't have is written as \U+XXXX.
 */
export function dxfText(s: string): string {
  let out = '';
  for (const ch of s.replace(/[\r\n\t]+/g, ' ')) {
    const c = ch.codePointAt(0)!;
    if (c < 32 || (c >= 127 && c < 160)) continue;
    // A caret starts a control character unless a space follows it.
    if (ch === '^') out += '^ ';
    else if (c < 127 || (c >= 160 && c <= 255)) out += ch;
    else if (WIN_1252[ch]) out += String.fromCharCode(WIN_1252[ch]);
    else if (c <= 0xffff) out += `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += '?';
  }
  return out;
}

/** A name for a layer, block or linetype: without the characters a table refuses. */
export function tableName(name: string, fallback: string): string {
  const clean = name
    .replace(/[<>/\\":;?*|=,`\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return clean || fallback;
}

/** AutoCAD's indexed colors, near enough: 1 to 9, then 24 hues in ten shades, then grays. */
function indexedColors(): Rgb255[] {
  const table: Rgb255[] = [
    [0, 0, 0],
    [255, 0, 0],
    [255, 255, 0],
    [0, 255, 0],
    [0, 255, 255],
    [0, 0, 255],
    [255, 0, 255],
    [255, 255, 255],
    [128, 128, 128],
    [192, 192, 192],
  ];
  const values = [1, 1, 0.65, 0.65, 0.5, 0.5, 0.3, 0.3, 0.15, 0.15];
  for (let i = 10; i < 250; i++) {
    const hue = Math.floor((i - 10) / 10) * 15;
    const k = (i - 10) % 10;
    const [v, s] = [values[k], k % 2 ? 0.5 : 1];
    const f = (n: number) => {
      const t = (n + hue / 60) % 6;
      return Math.round(255 * (v - v * s * Math.max(0, Math.min(t, 4 - t, 1))));
    };
    table.push([f(5), f(3), f(1)]);
  }
  for (const g of [51, 91, 132, 173, 214, 255]) table.push([g, g, g]);
  return table;
}

let palette: Rgb255[] | undefined;

/**
 * Black and white are both color 7, which a CAD program draws white on a
 * dark screen and black on paper. As a true color either would vanish on
 * one of the two.
 */
export const isPlain = ([r, g, b]: Rgb255) => Math.max(r, g, b) < 40 || Math.min(r, g, b) > 215;

/** The indexed color nearest a color, for programs that don't read true colors. */
export function colorIndex([r, g, b]: Rgb255): number {
  if (isPlain([r, g, b])) return 7;
  palette ??= indexedColors();
  let [best, bestD] = [7, Infinity];
  for (let i = 1; i < 255; i++) {
    if (i === 7) continue;
    const [pr, pg, pb] = palette[i];
    const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
    if (d < bestD) [best, bestD] = [i, d];
  }
  return best;
}

const trueColor = ([r, g, b]: Rgb255) => (r << 16) | (g << 8) | b;

/** Group codes and their values, in order. */
class Groups {
  readonly lines: string[] = [];
  add(code: number, value: string | number): this {
    this.lines.push(String(code).padStart(3, ' '), typeof value === 'number' ? num(value) : value);
    return this;
  }
  /** A whole number, as flags and counts are written. */
  int(code: number, value: number): this {
    this.lines.push(String(code).padStart(3, ' '), String(Math.round(value)));
    return this;
  }
  xy(x: number, y: number, n = 0): this {
    return this.add(10 + n, x).add(20 + n, y);
  }
  xyz(x: number, y: number, z: number, n = 0): this {
    return this.add(10 + n, x).add(20 + n, y).add(30 + n, z);
  }
  append(other: Groups): this {
    for (const l of other.lines) this.lines.push(l);
    return this;
  }
}

/** Where entities go: model space, the sheet, or the inside of a block. */
export class Space implements CadSpace {
  readonly groups = new Groups();
  count = 0;

  constructor(
    private dxf: Dxf,
    /** Handle of the block record that owns what is drawn here. */
    private owner: string,
    private paper: boolean,
  ) {}

  private start(type: string, look: Look, subclass: string): Groups {
    this.count++;
    const g = this.groups.add(0, type).add(5, this.dxf.handle()).add(330, this.owner).add(100, 'AcDbEntity');
    if (this.paper) g.int(67, 1);
    g.add(8, this.dxf.layer(look.layer));
    if (look.linetype) g.add(6, this.dxf.linetypeName(look.linetype));
    // In the order the DXF reference lists them: color, lineweight, linetype scale, true color.
    if (look.rgb) g.int(62, colorIndex(look.rgb));
    if (look.weight !== undefined) g.int(370, lineweight(look.weight));
    if (look.ltscale !== undefined && Math.abs(look.ltscale - 1) > 1e-9) g.add(48, look.ltscale);
    if (look.rgb && !isPlain(look.rgb)) g.int(420, trueColor(look.rgb));
    return g.add(100, subclass);
  }

  point(x: number, y: number, z: number, look: Look) {
    this.start('POINT', look, 'AcDbPoint').xyz(x, y, z);
  }

  line(a: readonly [number, number], b: readonly [number, number], look: Look) {
    this.start('LINE', look, 'AcDbLine').xyz(a[0], a[1], 0).xyz(b[0], b[1], 0, 1);
  }

  /** A polyline through some points, flat at elevation zero. */
  polyline(pts: readonly (readonly [number, number])[], closed: boolean, look: Look) {
    if (pts.length < 2) return;
    if (pts.length === 2 && !closed) return this.line(pts[0], pts[1], look);
    // 128: the linetype's pattern runs on around the corners instead of starting again at each.
    const g = this.start('LWPOLYLINE', look, 'AcDbPolyline').int(90, pts.length).int(70, (closed ? 1 : 0) | 128);
    for (const [x, y] of pts) g.xy(x, y);
  }

  circle(x: number, y: number, r: number, look: Look) {
    this.start('CIRCLE', look, 'AcDbCircle').xyz(x, y, 0).add(40, r);
  }

  /** An arc counterclockwise from `start` to `end`, in degrees from east. */
  arc(x: number, y: number, r: number, start: number, end: number, look: Look) {
    const turn = (a: number) => ((a % 360) + 360) % 360;
    this.start('ARC', look, 'AcDbCircle').xyz(x, y, 0).add(40, r).add(100, 'AcDbArc').add(50, turn(start)).add(51, turn(end));
  }

  text(x: number, y: number, text: string, t: TextLook, look: Look) {
    const value = dxfText(text);
    if (!value.trim() || !(t.height > 0)) return;
    const [x0, y0] = textStart(x, y, value, t);
    const g = this.start('TEXT', look, 'AcDbText').xyz(x0, y0, 0).add(40, t.height).add(1, value);
    if (t.angle) g.add(50, ((t.angle % 360) + 360) % 360);
    if (t.style) g.add(7, this.dxf.styleName(t.style));
    const align = t.align === 'center' ? 1 : t.align === 'right' ? 2 : 0;
    // Text that isn't left aligned is placed by its second point; its first is where its letters begin.
    if (align) g.int(72, align).xyz(x, y, 0, 1);
    g.add(100, 'AcDbText');
  }

  insert(block: string, x: number, y: number, scale: number, angle: number, look: Look) {
    const g = this.start('INSERT', look, 'AcDbBlockReference').add(2, this.dxf.blockName(block)).xyz(x, y, 0);
    if (Math.abs(scale - 1) > 1e-12) g.add(41, scale).add(42, scale).add(43, scale);
    if (angle) g.add(50, ((angle % 360) + 360) % 360);
  }

  /** A filled shape, as triangles from its first corner. */
  fill(pts: readonly (readonly [number, number])[], look: Look) {
    for (let i = 1; i + 1 < pts.length; i++) this.solid([pts[0], pts[i], pts[i + 1]], look);
  }

  /** A filled triangle or four-sided shape. */
  solid(pts: readonly (readonly [number, number])[], look: Look) {
    if (pts.length < 3) return;
    // A solid's third and fourth corners are stored crossed over.
    const [a, b, c, d] = pts.length === 3 ? [pts[0], pts[1], pts[2], pts[2]] : [pts[0], pts[1], pts[3], pts[2]];
    this.start('SOLID', look, 'AcDbTrace').xyz(a[0], a[1], 0).xyz(b[0], b[1], 0, 1).xyz(c[0], c[1], 0, 2).xyz(d[0], d[1], 0, 3);
  }

  /** A window in the sheet onto model space. Returns its handle. */
  viewport(v: Viewport, id: number, main = false): string {
    const handle = this.dxf.handle();
    this.count++;
    const g = this.groups.add(0, 'VIEWPORT').add(5, handle).add(330, this.owner).add(100, 'AcDbEntity').int(67, 1).add(8, this.dxf.layer(v.layer)).add(100, 'AcDbViewport');
    const t = (v.twist * Math.PI) / 180;
    // The middle of the view is given in the view's own turned axes.
    const cx = v.center[0] * Math.cos(t) - v.center[1] * Math.sin(t);
    const cy = v.center[0] * Math.sin(t) + v.center[1] * Math.cos(t);
    g.xyz(v.x, v.y, 0).add(40, v.width).add(41, v.height).int(68, id).int(69, id);
    g.xy(cx, cy, 2).xy(0, 0, 3).xy(10, 10, 4).xy(10, 10, 5);
    g.xyz(0, 0, 1, 6).xyz(0, 0, 0, 7);
    g.add(42, 50).add(43, 0).add(44, 0).add(45, v.viewHeight).add(50, 0).add(51, v.twist).int(72, 100);
    // The sheet's own view shows the grid past its limits; a window onto the
    // model shows the axes icon and is locked, so its scale stays as plotted.
    g.int(90, main ? 557088 : 32 | 16384 | 32768)
      .add(1, '')
      .int(281, 0)
      .int(71, 0)
      .int(74, 0);
    g.xyz(0, 0, 0, 100).xyz(1, 0, 0, 101).xyz(0, 1, 0, 102).int(79, 0).add(146, 0);
    return handle;
  }
}

interface Layer extends LayerOptions {
  name: string;
  handle: string;
}

interface Block {
  name: string;
  record: string;
  space: Space;
}

export class Dxf implements Cad {
  private next = 1;
  private layers = new Map<string, Layer>();
  private linetypes = new Map<string, { name: string; handle: string; description: string; pattern: number[]; inserts: LinetypeInsert[] }>();
  private styles = new Map<string, { name: string; handle: string; font: string }>();
  /** Shape files the linetypes draw from, by file name: each is a text style without a name. */
  private shapeFiles = new Map<string, string>();
  private extras: { layout: SheetSetup; record: string; space: Space; viewports: Viewport[] }[] = [];
  private blocks = new Map<string, Block>();
  private modelRecord = this.handle();
  private paperRecord = this.handle();
  readonly model = new Space(this, this.modelRecord, false);
  readonly paper = new Space(this, this.paperRecord, true);
  /** The viewports of the sheet, other than the sheet's own view. */
  private viewports = 0;

  constructor() {
    this.layer('0');
    this.style('Standard', 'arial.ttf');
  }

  handle(): string {
    return (this.next++).toString(16).toUpperCase();
  }

  /** Make a layer, or give the name of the one already made. The first call's options stand. */
  layer(name: string, options: LayerOptions = {}): string {
    const clean = tableName(name, '0');
    const key = clean.toLowerCase();
    const had = this.layers.get(key);
    if (had) return had.name;
    this.layers.set(key, { name: clean, handle: this.handle(), ...options });
    return clean;
  }

  hasLayer(name: string): boolean {
    return this.layers.has(tableName(name, '0').toLowerCase());
  }

  /**
   * A linetype of dashes and gaps in drawing units: positive is a dash,
   * negative a gap and zero a dot. It starts with a dash or a dot.
   */
  linetype(name: string, description: string, pattern: number[], inserts: LinetypeInsert[] = []): string {
    const clean = tableName(name, 'Dashed');
    const key = clean.toLowerCase();
    const had = this.linetypes.get(key);
    if (had) return had.name;
    for (const n of inserts) if (n.shape && !this.shapeFiles.has(n.shape.file)) this.shapeFiles.set(n.shape.file, this.handle());
    this.linetypes.set(key, { name: clean, handle: this.handle(), description, pattern, inserts });
    return clean;
  }

  linetypeName(name: string): string {
    return this.linetypes.get(tableName(name, 'Dashed').toLowerCase())?.name ?? 'Continuous';
  }

  /** A text style drawn with a TrueType font, by the font's file name. */
  style(name: string, font: string): string {
    const clean = tableName(name, 'Standard');
    const key = clean.toLowerCase();
    if (!this.styles.has(key)) this.styles.set(key, { name: clean, handle: this.handle(), font });
    return clean;
  }

  styleName(name: string): string {
    return this.styles.get(tableName(name, 'Standard').toLowerCase())?.name ?? 'Standard';
  }

  /** The space inside a block, made on first asking; `made` says whether this call made it. */
  block(name: string): { space: Space; made: boolean } {
    const clean = tableName(name, 'BLOCK');
    const key = clean.toLowerCase();
    const had = this.blocks.get(key);
    if (had) return { space: had.space, made: false };
    const record = this.handle();
    const block = { name: clean, record, space: new Space(this, record, false) };
    this.blocks.set(key, block);
    return { space: block.space, made: true };
  }

  blockName(name: string): string {
    return this.blocks.get(tableName(name, 'BLOCK').toLowerCase())?.name ?? tableName(name, 'BLOCK');
  }

  /** A window in the sheet onto model space. */
  viewport(v: Viewport) {
    this.pendingViewports.push(v);
  }

  extraLayout(layout: SheetSetup): CadSheet {
    const record = this.handle();
    const extra = { layout, record, space: new Space(this, record, true), viewports: [] as Viewport[] };
    this.extras.push(extra);
    return { paper: extra.space, viewport: (v) => void extra.viewports.push(v) };
  }
  private pendingViewports: Viewport[] = [];

  /** The finished drawing as the bytes of a .dxf file. */
  bytes(setup: DxfSetup): Uint8Array {
    // Every character of the text is one byte of Windows-1252: dxfText saw to that.
    return Uint8Array.from(this.toString(setup), (ch) => ch.charCodeAt(0) & 0xff);
  }

  /** The finished drawing, each character standing for one byte of the file. */
  toString(setup: DxfSetup): string {
    const { layout } = setup;
    const metric = setup.unit === 'm';
    const [w, h] = [layout.width, layout.height];
    const mm = layout.paperUnit === 'in' ? 25.4 : 1;

    // The sheet's own view comes first among its viewports, then the windows onto the model.
    const sheetSpace = new Space(this, this.paperRecord, true);
    // A sheet's view of itself has to be on layer 0, or AutoCAD's audit calls it an error.
    const mainViewport = sheetSpace.viewport({ x: w / 2, y: h / 2, width: w * 1.1, height: h * 1.1, center: [w / 2, h / 2], viewHeight: h * 1.1, twist: 0, layer: '0' }, 1, true);
    for (const v of this.pendingViewports) sheetSpace.viewport(v, 2 + this.viewports++);
    // The other sheets, each a block of its own: its view of itself, its windows, then what is drawn on it.
    const others = this.extras.map((e, i) => {
      const views = new Space(this, e.record, true);
      const [ew, eh] = [e.layout.width, e.layout.height];
      const main = views.viewport({ x: ew / 2, y: eh / 2, width: ew * 1.1, height: eh * 1.1, center: [ew / 2, eh / 2], viewHeight: eh * 1.1, twist: 0, layer: '0' }, 1, true);
      e.viewports.forEach((v, n) => views.viewport(v, 2 + n));
      return { ...e, key: `*paper${i}`, block: `*Paper_Space${i}`, views, main, handle: this.handle() };
    });

    // Handles of the tables and objects, taken before anything refers to them.
    const tables = Object.fromEntries(['VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'UCS', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD'].map((t) => [t, this.handle()]));
    const h_ = () => this.handle();
    const [vport, byBlock, byLayer, continuous, appid, dimstyle] = [h_(), h_(), h_(), h_(), h_(), h_()];
    const [root, groups, layouts, mlines, plotSettings, plotStyles, placeholder, mlineStandard, modelLayout, paperLayout] = [h_(), h_(), h_(), h_(), h_(), h_(), h_(), h_(), h_(), h_()];
    const [variables, modelLinetypes] = [h_(), h_()];
    const blockEnds = new Map<string, [string, string]>();
    const blockHandles = (key: string) => {
      let pair = blockEnds.get(key);
      if (!pair) blockEnds.set(key, (pair = [h_(), h_()]));
      return pair;
    };
    for (const key of ['*model', '*paper', ...others.map((o) => o.key), ...this.blocks.keys()]) blockHandles(key);

    const ext = setup.extents ?? [0, 0, 1, 1];
    const out = new Groups();
    const section = (name: string) => out.add(0, 'SECTION').add(2, name);
    const end = () => out.add(0, 'ENDSEC');

    // ---- header
    section('HEADER');
    const v = (name: string) => out.add(9, name);
    v('$ACADVER').add(1, 'AC1018');
    v('$DWGCODEPAGE').add(3, 'ANSI_1252');
    v('$INSBASE').xyz(0, 0, 0);
    v('$EXTMIN').xyz(ext[0], ext[1], 0);
    v('$EXTMAX').xyz(ext[2], ext[3], 0);
    v('$LIMMIN').xy(ext[0], ext[1]);
    v('$LIMMAX').xy(ext[2], ext[3]);
    v('$LTSCALE').add(40, setup.ltscale ?? 1);
    v('$TEXTSTYLE').add(7, 'Standard');
    v('$CLAYER').add(8, '0');
    v('$CELTYPE').add(6, 'ByLayer');
    v('$CECOLOR').int(62, 256);
    v('$LUNITS').int(70, 2);
    v('$LUPREC').int(70, metric ? 3 : 2);
    v('$PDMODE').int(70, setup.pointMode ?? 0);
    v('$PDSIZE').add(40, setup.pointSize ?? 0);
    v('$HANDSEED').add(5, 'FFFFFF');
    v('$TILEMODE').int(70, 1);
    v('$MAXACTVP').int(70, 64);
    v('$PLIMMIN').xy(0, 0);
    v('$PLIMMAX').xy(w, h);
    // Linetypes are made for the plot's scale in model space, so a viewport
    // must not scale them again.
    v('$PSLTSCALE').int(70, setup.psltscale ?? 0);
    v('$MEASUREMENT').int(70, metric ? 1 : 0);
    // 21 is US survey feet, 2 international feet, 6 meters.
    v('$INSUNITS').int(70, metric ? 6 : setup.unit === 'sft' ? 21 : 2);
    end();

    // ---- classes
    section('CLASSES');
    for (const [name, cpp] of [
      ['ACDBDICTIONARYWDFLT', 'AcDbDictionaryWithDefault'],
      ['ACDBPLACEHOLDER', 'AcDbPlaceHolder'],
      ['DICTIONARYVAR', 'AcDbDictionaryVar'],
      ['LAYOUT', 'AcDbLayout'],
    ])
      out.add(0, 'CLASS').add(1, name).add(2, cpp).add(3, 'ObjectDBX Classes').int(90, 0).int(91, 0).int(280, 0).int(281, 0);
    end();

    // ---- tables
    section('TABLES');
    const table = (name: string, count: number) => out.add(0, 'TABLE').add(2, name).add(5, tables[name]).add(330, '0').add(100, 'AcDbSymbolTable').int(70, count);
    const record = (type: string, handle: string, tableName_: string, subclass: string) =>
      out.add(0, type).add(5, handle).add(330, tables[tableName_]).add(100, 'AcDbSymbolTableRecord').add(100, subclass);
    const endTable = () => out.add(0, 'ENDTAB');

    table('VPORT', 1);
    const [cx, cy] = [(ext[0] + ext[2]) / 2, (ext[1] + ext[3]) / 2];
    const viewHeight = Math.max((ext[3] - ext[1]) * 1.1, ((ext[2] - ext[0]) * 1.1) / 1.6, 1);
    record('VPORT', vport, 'VPORT', 'AcDbViewportTableRecord').add(2, '*Active').int(70, 0);
    out.xy(0, 0).xy(1, 1, 1).xy(cx, cy, 2).xy(0, 0, 3).xy(0.5, 0.5, 4).xy(0.5, 0.5, 5).xyz(0, 0, 1, 6).xyz(0, 0, 0, 7);
    out.add(40, viewHeight).add(41, 1.6).add(42, 50).add(43, 0).add(44, 0).add(50, 0).add(51, 0);
    out.int(71, 0).int(72, 1000).int(73, 1).int(74, 3).int(75, 0).int(76, 0).int(77, 0).int(78, 0).int(281, 0).int(65, 0).add(146, 0);
    endTable();

    table('LTYPE', 3 + this.linetypes.size);
    for (const [handle, name] of [
      [byBlock, 'ByBlock'],
      [byLayer, 'ByLayer'],
      [continuous, 'Continuous'],
    ])
      record('LTYPE', handle, 'LTYPE', 'AcDbLinetypeTableRecord').add(2, name).int(70, 0).add(3, name === 'Continuous' ? 'Solid line' : '').int(72, 65).int(73, 0).add(40, 0);
    for (const lt of this.linetypes.values()) {
      record('LTYPE', lt.handle, 'LTYPE', 'AcDbLinetypeTableRecord').add(2, lt.name).int(70, 0).add(3, dxfText(lt.description)).int(72, 65).int(73, lt.pattern.length);
      out.add(40, lt.pattern.reduce((s, x) => s + Math.abs(x), 0));
      lt.pattern.forEach((x, i) => {
        out.add(49, x);
        const n = lt.inserts.find((insert) => insert.after === i);
        if (!n) return void out.int(74, 0);
        // 2 is text, 4 a shape, by its number in the shape file its style names.
        const text = n.shape === undefined;
        out.int(74, text ? 2 : 4).int(75, n.shape?.number ?? 0);
        out.add(340, text ? this.styles.get(this.styleName(n.style ?? 'Standard').toLowerCase())!.handle : this.shapeFiles.get(n.shape!.file)!);
        out.add(46, n.scale).add(50, 0).add(44, n.x).add(45, n.y);
        if (text) out.add(9, dxfText(n.text ?? ''));
      });
    }
    endTable();

    table('LAYER', this.layers.size);
    for (const l of this.layers.values()) {
      record('LAYER', l.handle, 'LAYER', 'AcDbLayerTableRecord').add(2, l.name).int(70, 0);
      const index = l.rgb ? colorIndex(l.rgb) : 7;
      // A negative color is a layer that is switched off.
      out.int(62, l.off ? -index : index);
      if (l.rgb && !isPlain(l.rgb)) out.int(420, trueColor(l.rgb));
      out.add(6, l.linetype ? this.linetypeName(l.linetype) : 'Continuous');
      if (l.plot === false) out.int(290, 0);
      out.int(370, l.weight === undefined ? -3 : lineweight(l.weight)).add(390, placeholder);
    }
    endTable();

    table('STYLE', this.styles.size + this.shapeFiles.size);
    for (const s of this.styles.values())
      record('STYLE', s.handle, 'STYLE', 'AcDbTextStyleTableRecord').add(2, s.name).int(70, 0).add(40, 0).add(41, 1).add(50, 0).int(71, 0).add(42, 2.5).add(3, s.font).add(4, '');
    // A shape file is a style with no name and the flag that says so.
    for (const [file, handle] of this.shapeFiles)
      record('STYLE', handle, 'STYLE', 'AcDbTextStyleTableRecord').add(2, '').int(70, 1).add(40, 0).add(41, 1).add(50, 0).int(71, 0).add(42, 2.5).add(3, file).add(4, '');
    endTable();

    table('VIEW', 0);
    endTable();
    table('UCS', 0);
    endTable();
    table('APPID', 1);
    record('APPID', appid, 'APPID', 'AcDbRegAppTableRecord').add(2, 'ACAD').int(70, 0);
    endTable();

    table('DIMSTYLE', 1).add(100, 'AcDbDimStyleTable');
    // A dimension style's handle has a group code of its own.
    out.add(0, 'DIMSTYLE').add(105, dimstyle).add(330, tables.DIMSTYLE).add(100, 'AcDbSymbolTableRecord').add(100, 'AcDbDimStyleTableRecord').add(2, 'Standard').int(70, 0);
    endTable();

    table('BLOCK_RECORD', 2 + others.length + this.blocks.size);
    record('BLOCK_RECORD', this.modelRecord, 'BLOCK_RECORD', 'AcDbBlockTableRecord').add(2, '*Model_Space').add(340, modelLayout);
    record('BLOCK_RECORD', this.paperRecord, 'BLOCK_RECORD', 'AcDbBlockTableRecord').add(2, '*Paper_Space').add(340, paperLayout);
    for (const o of others) record('BLOCK_RECORD', o.record, 'BLOCK_RECORD', 'AcDbBlockTableRecord').add(2, o.block).add(340, o.handle);
    for (const b of this.blocks.values()) record('BLOCK_RECORD', b.record, 'BLOCK_RECORD', 'AcDbBlockTableRecord').add(2, b.name).add(340, '0');
    endTable();
    end();

    // ---- blocks
    section('BLOCKS');
    const block = (key: string, name: string, owner: string, inside?: Groups) => {
      const [begin, finish] = blockHandles(key);
      out.add(0, 'BLOCK').add(5, begin).add(330, owner).add(100, 'AcDbEntity').add(8, '0').add(100, 'AcDbBlockBegin').add(2, name).int(70, 0).xyz(0, 0, 0).add(3, name).add(1, '');
      if (inside) out.append(inside);
      out.add(0, 'ENDBLK').add(5, finish).add(330, owner).add(100, 'AcDbEntity').add(8, '0').add(100, 'AcDbBlockEnd');
    };
    block('*model', '*Model_Space', this.modelRecord);
    block('*paper', '*Paper_Space', this.paperRecord);
    // A sheet that isn't the one shown keeps what is drawn on it inside its block.
    for (const o of others) block(o.key, o.block, o.record, new Groups().append(o.views.groups).append(o.space.groups));
    for (const [key, b] of this.blocks) block(key, b.name, b.record, b.space.groups);
    end();

    // ---- entities: the model, then the sheet
    section('ENTITIES');
    out.append(this.model.groups).append(sheetSpace.groups).append(this.paper.groups);
    end();

    // ---- objects
    section('OBJECTS');
    const dictionary = (handle: string, owner: string, entries: [string, string][], type = 'DICTIONARY') => {
      out.add(0, type).add(5, handle).add(330, owner).add(100, 'AcDbDictionary').int(281, 1);
      for (const [name, to] of entries) out.add(3, name).add(350, to);
    };
    dictionary(root, '0', [
      ['ACAD_GROUP', groups],
      ['ACAD_LAYOUT', layouts],
      ['ACAD_MLINESTYLE', mlines],
      ['ACAD_PLOTSETTINGS', plotSettings],
      ['ACAD_PLOTSTYLENAME', plotStyles],
      ['AcDbVariableDictionary', variables],
    ]);
    dictionary(groups, root, []);
    dictionary(layouts, root, [['Model', modelLayout], [layout.name, paperLayout], ...others.map((o): [string, string] => [o.layout.name, o.handle])]);
    dictionary(mlines, root, [['Standard', mlineStandard]]);
    dictionary(plotSettings, root, []);
    dictionary(plotStyles, root, [['Normal', placeholder]], 'ACDBDICTIONARYWDFLT');
    out.add(100, 'AcDbDictionaryWithDefault').add(340, placeholder);
    out.add(0, 'ACDBPLACEHOLDER').add(5, placeholder).add(330, plotStyles);
    out.add(0, 'MLINESTYLE').add(5, mlineStandard).add(102, '{ACAD_REACTORS').add(330, mlines).add(102, '}').add(330, mlines).add(100, 'AcDbMlineStyle');
    out.add(2, 'Standard').int(70, 0).add(3, '').int(62, 256).add(51, 90).add(52, 90).int(71, 2).add(49, 0.5).int(62, 256).add(6, 'BYLAYER').add(49, -0.5).int(62, 256).add(6, 'BYLAYER');

    // Settings a drawing keeps by name. Without MSLTSCALE here AutoCAD takes 0 for a DXF and 1 for a DWG, so it is said outright.
    dictionary(variables, root, [['MSLTSCALE', modelLinetypes]]);
    out.add(0, 'DICTIONARYVAR').add(5, modelLinetypes).add(102, '{ACAD_REACTORS').add(330, variables).add(102, '}').add(330, variables);
    out.add(100, 'DictionaryVariables').int(280, 0).add(1, String(setup.msltscale ?? 0));

    const plot = (name: string, tab: number, model: boolean, sheet: { layout: SheetSetup; handle: string; record: string; main: string } = { layout, handle: paperLayout, record: this.paperRecord, main: mainViewport }) => {
      const [w, h] = [sheet.layout.width, sheet.layout.height];
      // The model tab has no plotter of its own, as in a new AutoCAD drawing: no device, and a letter page.
      // Left blank, AutoCAD would give it the computer's default printer.
      const [pw, ph] = model ? [215.9, 279.4] : [w * mm, h * mm];
      out.add(0, 'LAYOUT').add(5, model ? modelLayout : sheet.handle).add(330, layouts).add(100, 'AcDbPlotSettings').add(1, '');
      out.add(2, model ? 'none_device' : 'DWG To PDF.pc3');
      out.add(4, model ? 'ANSI_A_(8.50_x_11.00_Inches)' : sheet.layout.media).add(6, '');
      // No unprintable margins: the sheet's corner is the origin of the layout.
      out.add(40, 0).add(41, 0).add(42, 0).add(43, 0).add(44, pw).add(45, ph).add(46, 0).add(47, 0).add(48, 0).add(49, 0).add(140, 0).add(141, 0).add(142, 1).add(143, 1);
      // 1024: this is the model tab. Otherwise plot at a standard scale, with line weights, viewports first.
      out.int(70, model ? 1024 : 32 | 128 | 512).int(72, layout.paperUnit === 'in' ? 0 : 1).int(73, 0).int(74, model ? 0 : 5).add(7, '').int(75, 16).int(76, 0).int(77, 2).int(78, 300);
      out.add(147, 1 / mm).add(148, 0).add(149, 0).add(100, 'AcDbLayout').add(1, name).int(70, 1).int(71, tab);
      out.xy(0, 0).xy(model ? 12 : w, model ? 9 : h, 1).xyz(0, 0, 0, 2);
      if (model) out.xyz(ext[0], ext[1], 0, 4).xyz(ext[2], ext[3], 0, 5);
      else out.xyz(0, 0, 0, 4).xyz(w, h, 0, 5);
      out.add(146, 0).xyz(0, 0, 0, 3).xyz(1, 0, 0, 6).xyz(0, 1, 0, 7).int(76, 1).add(330, model ? this.modelRecord : sheet.record);
      if (!model) out.add(331, sheet.main);
    };
    plot('Model', 0, true);
    plot(layout.name, 1, false);
    others.forEach((o, i) => plot(o.layout.name, 2 + i, false, { layout: o.layout, handle: o.handle, record: o.record, main: o.main }));
    end();
    out.add(0, 'EOF');

    // The handle seed is past every handle given out, however many that was.
    const text = out.lines.join('\r\n') + '\r\n';
    return text.replace('FFFFFF', this.next.toString(16).toUpperCase());
  }
}
