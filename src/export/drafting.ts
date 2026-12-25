// Drafting: how a plan is drafted, written down as instructions an AI
// assistant (or a person) can read, change and hand back. It never touches
// the survey data: it says how the plan draws it. Line weights, line types,
// colors and symbols by code, CAD layer or point; which labels and how big;
// the sheet, the scale and the turn; and the drafter's own marks: notes,
// leaders, lines, bearing and distance labels, a general notes block and a
// legend.
//
// A field book keeps its drafting as an AI layer (worker/aitools.ts,
// `draft_plan`), so it carries the AI mark and the owner can take it away.
// The PDF (sheet.ts), the DXF (drawing.ts) and the preview on the Draft a plan
// card (preview.ts) all draw it the same way: the marks are worked out here
// once, in millimeters on the sheet.
//
// Nothing here needs a browser: the connector checks a drafting with it too.

import { ToolError } from '../pointtable';
import { textWidth, type Font } from './pdf';
import { CUSTOM_SIZE, trim, type SheetLayout, type SheetName, type SheetOptions, type TitleBlock } from './layout';
import type { Plan, PlanLine, PlanPoint } from './plantypes';

type XY = [number, number];

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export const CORNERS: Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** Line types, as patterns of dashes and gaps in millimeters on paper. A dash of 0 is a dot. */
export const LINETYPES: Record<string, number[] | null> = {
  solid: null,
  dashed: [3, 1.5],
  hidden: [1.5, 0.9],
  center: [8, 1.5, 1.5, 1.5],
  phantom: [10, 1.5, 1.5, 1.5, 1.5, 1.5],
  dotted: [0, 1],
  dashdot: [4, 1.5, 0, 1.5],
  long_dash: [8, 2],
};
export type Linetype = keyof typeof LINETYPES;

/** Point symbols the drafting can ask for by name, besides the feature library's own. */
export const SHAPES = ['dot', 'circle', 'filled_circle', 'circle_dot', 'circle_cross', 'square', 'filled_square', 'triangle', 'filled_triangle', 'cross', 'x', 'none'] as const;
export type Shape = (typeof SHAPES)[number];

export const COLOR_NAMES: Record<string, string> = {
  black: '#000000',
  gray: '#6b7280',
  grey: '#6b7280',
  red: '#d62728',
  orange: '#e8710a',
  yellow: '#c9a400',
  brown: '#8c564b',
  green: '#2ca02c',
  teal: '#0f8b8d',
  cyan: '#17becf',
  blue: '#1f5fd6',
  navy: '#1f2d6b',
  purple: '#7b3fb5',
  magenta: '#c2178a',
  pink: '#e377c2',
};

/** Where something goes: a point, a northing and easting, or a corner of the sheet, and a step from there in millimeters on paper. */
export interface Place {
  point?: string;
  north?: number;
  east?: number;
  /** Millimeters on paper to the right (and up, for dy) on the sheet as printed. */
  dx?: number;
  dy?: number;
  corner?: Corner;
}

export interface LabelSet {
  name?: boolean;
  elevation?: boolean;
  code?: boolean;
}

export interface StyleRule {
  /** Codes it applies to: EP, EP*, MON?. A pattern without a star also takes the code with a string number (EP takes EP1). */
  codes?: string[];
  /** CAD layers the feature library puts codes on. */
  layers?: string[];
  /** Points, by name. */
  points?: string[];
  applies_to?: 'points' | 'lines' | 'both';
  hide?: boolean;
  color?: string;
  weight_mm?: number;
  linetype?: Linetype;
  symbol?: string;
  symbol_mm?: number;
  labels?: LabelSet;
  text_mm?: number;
  cad_layer?: string;
  legend?: string;
}

export type AnnotationKind = 'note' | 'leader' | 'line' | 'bearing_distance';

export interface Annotation {
  kind: AnnotationKind;
  text?: string;
  at?: Place;
  to?: Place;
  from?: Place;
  through?: Place[];
  closed?: boolean;
  text_mm?: number;
  angle?: number;
  align?: 'left' | 'center' | 'right';
  box?: boolean;
  bold?: boolean;
  color?: string;
  weight_mm?: number;
  linetype?: Linetype;
  arrow?: 'arrow' | 'dot' | 'none';
  side?: 'left' | 'right';
  show?: 'both' | 'bearing' | 'distance';
  cad_layer?: string;
}

export const DRAFT_SHEETS = ['letter', '11x17', '22x34', '24x36', '18x26', 'ros-nv', 'ros-ak', 'ros-me', 'corner', 'custom'] as const;
export type DraftSheet = (typeof DRAFT_SHEETS)[number];
export const SHEET_OF: Record<DraftSheet, SheetName> = { letter: 'letter', '11x17': 'tabloid', '22x34': 'ansid', '24x36': 'archd', '18x26': 'ros', 'ros-nv': 'rosnv', 'ros-ak': 'rosak', 'ros-me': 'rosme', corner: 'corner', custom: 'custom' };
export const DRAFT_SHEET_OF: Record<SheetName, DraftSheet> = { letter: 'letter', tabloid: '11x17', ansid: '22x34', archd: '24x36', ros: '18x26', rosnv: 'ros-nv', rosak: 'ros-ak', rosme: 'ros-me', corner: 'corner', custom: 'custom' };
/** A sheet as a person reads it in a list. */
export const SHEET_WORDS: Record<DraftSheet, string> = {
  letter: 'letter',
  '11x17': '11 × 17 in',
  '22x34': '22 × 34 in',
  '24x36': '24 × 36 in',
  '18x26': '18 × 26 in (California record of survey)',
  'ros-nv': '24 × 32 in (Nevada record of survey)',
  'ros-ak': '24 × 36 in (Alaska record of survey)',
  'ros-me': '24 × 36 in (Maine plan for recording)',
  corner: 'corner record sketch',
  custom: 'of a size typed in',
};

export interface Drafting {
  sheet?: DraftSheet;
  /** The size of a `custom` sheet, in inches. */
  sheet_size?: { width_in: number; height_in: number };
  scale?: number;
  turn?: 'fit' | 'north' | 'angle' | 'align';
  angle?: number;
  align?: { from: string; to: string };
  center?: Place;
  color?: boolean;
  title?: string;
  subtitle?: string[];
  /** Who made the sheet and for whom: the title block of a large sheet, the statements of a record of survey. */
  title_block?: TitleBlock;
  labels?: LabelSet & { text_mm?: number };
  styles?: StyleRule[];
  annotations?: Annotation[];
  notes?: string[];
  notes_title?: string;
  notes_corner?: Corner;
  legend?: boolean;
  legend_corner?: Corner;
}

/** The file a field book keeps its drafting in: the drafting, and the ones before it for Undo. */
export interface DraftingFile {
  openfieldview: 'drafting';
  version: 1;
  drafting: Drafting;
  /** Earlier draftings, oldest first. */
  history: Drafting[];
}

/** How many earlier draftings are kept for Undo. */
export const HISTORY = 12;

// ------------------------------------------------------------------ reading one

const LIMITS = { styles: 200, annotations: 300, text: 600, lines: 40, list: 400, through: 500 };

/** Text sizes, line weights and symbols are kept to what can be printed and read. */
const RANGE = { text: [0.8, 25], weight: [0.05, 5], symbol: [0.5, 30], dxy: [-1500, 1500], scale: [1, 1_000_000] } as const;

type Problems = string[];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function only(o: Record<string, unknown>, keys: string[], where: string, problems: Problems) {
  for (const k of Object.keys(o)) if (!keys.includes(k)) problems.push(`${where} has no "${k}". It takes: ${keys.join(', ')}.`);
}

function str(v: unknown, where: string, problems: Problems, most = LIMITS.text): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') return void problems.push(`${where} should be text.`);
  const s = v.replace(/\r\n?/g, '\n').trim();
  if (s.length > most) return void problems.push(`${where} is too long: ${most} characters at most.`);
  return s;
}

function num(v: unknown, where: string, problems: Problems, range?: readonly [number, number]): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) return void problems.push(`${where} should be a number.`);
  if (range && (v < range[0] || v > range[1])) return void problems.push(`${where} should be from ${range[0]} to ${range[1]}.`);
  return v;
}

function bool(v: unknown, where: string, problems: Problems): boolean | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') return void problems.push(`${where} should be true or false.`);
  return v;
}

function oneOf<T extends string>(v: unknown, choices: readonly T[], where: string, problems: Problems): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !choices.includes(v as T)) return void problems.push(`${where} is one of: ${choices.join(', ')}.`);
  return v as T;
}

function list<T>(v: unknown, where: string, problems: Problems, each: (item: unknown, where: string) => T | undefined, most = LIMITS.list): T[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) return void problems.push(`${where} should be a list.`);
  if (v.length > most) return void problems.push(`${where} has ${v.length} items: ${most} at most.`);
  const out: T[] = [];
  v.forEach((item, i) => {
    const got = each(item, `${where}[${i}]`);
    if (got !== undefined) out.push(got);
  });
  return out;
}

/** A color: #rrggbb, #rgb, or one of COLOR_NAMES. */
export function colorOf(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const s = v.trim().toLowerCase();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s.length === 4 ? `#${[...s.slice(1)].map((c) => c + c).join('')}` : s;
  return COLOR_NAMES[s];
}

function color(v: unknown, where: string, problems: Problems): string | undefined {
  const s = str(v, where, problems, 30);
  if (s === undefined) return undefined;
  if (!colorOf(s)) return void problems.push(`${where} should be a color like #8c564b, or one of: ${Object.keys(COLOR_NAMES).join(', ')}.`);
  return s;
}

function readPlace(v: unknown, where: string, problems: Problems): Place | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') return { point: v.trim() };
  if (!isObj(v)) return void problems.push(`${where} should be an object such as {"point": "104"} or {"north": 2051234.5, "east": 6012345.6}.`);
  only(v, ['point', 'north', 'east', 'dx', 'dy', 'corner'], where, problems);
  const p: Place = {
    point: str(v.point, `${where}.point`, problems, 80),
    north: num(v.north, `${where}.north`, problems),
    east: num(v.east, `${where}.east`, problems),
    dx: num(v.dx, `${where}.dx`, problems, RANGE.dxy),
    dy: num(v.dy, `${where}.dy`, problems, RANGE.dxy),
    corner: oneOf(v.corner, CORNERS, `${where}.corner`, problems),
  };
  if ((p.north === undefined) !== (p.east === undefined)) problems.push(`${where} needs both north and east, or neither.`);
  const anchors = [p.point !== undefined, p.north !== undefined, p.corner !== undefined].filter(Boolean).length;
  if (anchors > 1) problems.push(`${where} should name one of point, north and east, or corner.`);
  return clean(p);
}

function readTitleBlock(v: unknown, where: string, problems: Problems): TitleBlock | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) return void problems.push(`${where} should be an object such as {"firm": ["Elm Court Surveying", "12 Main Street, Davis, CA"], "job": "12-345"}.`);
  only(v, TITLE_BLOCK_KEYS, where, problems);
  const line = (key: string, most = 80) => str(v[key], `${where}.${key}`, problems, most);
  return clean({
    firm: list(v.firm, `${where}.firm`, problems, (s, w) => str(s, w, problems, 80) || undefined, 6),
    client: line('client', 120),
    job: line('job', 40),
    drawn: line('drawn', 20),
    checked: line('checked', 20),
    sheet: line('sheet', 20),
    surveyor: line('surveyor'),
    license: line('license', 30),
    county: line('county', 60),
  });
}

function readLabels(v: unknown, where: string, problems: Problems, withSize: boolean): (LabelSet & { text_mm?: number }) | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) return void problems.push(`${where} should be an object such as {"name": true, "elevation": true}.`);
  only(v, withSize ? ['name', 'elevation', 'code', 'text_mm'] : ['name', 'elevation', 'code'], where, problems);
  return clean({
    name: bool(v.name, `${where}.name`, problems),
    elevation: bool(v.elevation, `${where}.elevation`, problems),
    code: bool(v.code, `${where}.code`, problems),
    ...(withSize ? { text_mm: num(v.text_mm, `${where}.text_mm`, problems, RANGE.text) } : {}),
  });
}

const STYLE_KEYS = ['codes', 'layers', 'points', 'applies_to', 'hide', 'color', 'weight_mm', 'linetype', 'symbol', 'symbol_mm', 'labels', 'text_mm', 'cad_layer', 'legend'];
const ANNOTATION_KEYS = ['kind', 'text', 'at', 'to', 'from', 'through', 'closed', 'text_mm', 'angle', 'align', 'box', 'bold', 'color', 'weight_mm', 'linetype', 'arrow', 'side', 'show', 'cad_layer'];
const TITLE_BLOCK_KEYS = ['firm', 'client', 'job', 'drawn', 'checked', 'sheet', 'surveyor', 'license', 'county'];
const DRAFTING_KEYS = ['sheet', 'sheet_size', 'scale', 'turn', 'angle', 'align', 'center', 'color', 'title', 'subtitle', 'title_block', 'labels', 'styles', 'annotations', 'notes', 'notes_title', 'notes_corner', 'legend', 'legend_corner'];

const words = (v: unknown, where: string, problems: Problems, most = 80) => list(v, where, problems, (s, w) => str(s, w, problems, most) || undefined);

function cadLayer(v: unknown, where: string, problems: Problems): string | undefined {
  const s = str(v, where, problems, 60);
  if (s && /[<>/\\":;?*|=`]/.test(s)) return void problems.push(`${where} can't hold any of < > / \\ " : ; ? * | = \``);
  return s || undefined;
}

function readStyle(v: unknown, where: string, problems: Problems): StyleRule | undefined {
  if (!isObj(v)) return void problems.push(`${where} should be an object such as {"codes": ["EP*"], "weight_mm": 0.5}.`);
  only(v, STYLE_KEYS, where, problems);
  const rule: StyleRule = clean({
    codes: words(v.codes, `${where}.codes`, problems),
    layers: words(v.layers, `${where}.layers`, problems),
    points: words(v.points, `${where}.points`, problems),
    applies_to: oneOf(v.applies_to, ['points', 'lines', 'both'] as const, `${where}.applies_to`, problems),
    hide: bool(v.hide, `${where}.hide`, problems),
    color: color(v.color, `${where}.color`, problems),
    weight_mm: num(v.weight_mm, `${where}.weight_mm`, problems, RANGE.weight),
    linetype: oneOf(v.linetype, Object.keys(LINETYPES) as Linetype[], `${where}.linetype`, problems),
    symbol: str(v.symbol, `${where}.symbol`, problems, 80),
    symbol_mm: num(v.symbol_mm, `${where}.symbol_mm`, problems, RANGE.symbol),
    labels: readLabels(v.labels, `${where}.labels`, problems, false),
    text_mm: num(v.text_mm, `${where}.text_mm`, problems, RANGE.text),
    cad_layer: cadLayer(v.cad_layer, `${where}.cad_layer`, problems),
    legend: str(v.legend, `${where}.legend`, problems, 120),
  });
  if (!rule.codes?.length && !rule.layers?.length && !rule.points?.length) problems.push(`${where} says what it applies to: codes, layers or points.`);
  return rule;
}

function readAnnotation(v: unknown, where: string, problems: Problems): Annotation | undefined {
  if (!isObj(v)) return void problems.push(`${where} should be an object such as {"kind": "leader", "text": "FD 3/4\\" IP", "to": {"point": "104"}}.`);
  only(v, ANNOTATION_KEYS, where, problems);
  const kind = oneOf(v.kind, ['note', 'leader', 'line', 'bearing_distance'] as const, `${where}.kind`, problems);
  if (!kind) {
    if (v.kind === undefined) problems.push(`${where} needs a kind: note, leader, line or bearing_distance.`);
    return undefined;
  }
  const a: Annotation = clean({
    kind,
    text: str(v.text, `${where}.text`, problems),
    at: readPlace(v.at, `${where}.at`, problems),
    to: readPlace(v.to, `${where}.to`, problems),
    from: readPlace(v.from, `${where}.from`, problems),
    through: list(v.through, `${where}.through`, problems, (p, w) => readPlace(p, w, problems), LIMITS.through),
    closed: bool(v.closed, `${where}.closed`, problems),
    text_mm: num(v.text_mm, `${where}.text_mm`, problems, RANGE.text),
    angle: num(v.angle, `${where}.angle`, problems, [-360, 360]),
    align: oneOf(v.align, ['left', 'center', 'right'] as const, `${where}.align`, problems),
    box: bool(v.box, `${where}.box`, problems),
    bold: bool(v.bold, `${where}.bold`, problems),
    color: color(v.color, `${where}.color`, problems),
    weight_mm: num(v.weight_mm, `${where}.weight_mm`, problems, RANGE.weight),
    linetype: oneOf(v.linetype, Object.keys(LINETYPES) as Linetype[], `${where}.linetype`, problems),
    arrow: oneOf(v.arrow, ['arrow', 'dot', 'none'] as const, `${where}.arrow`, problems),
    side: oneOf(v.side, ['left', 'right'] as const, `${where}.side`, problems),
    show: oneOf(v.show, ['both', 'bearing', 'distance'] as const, `${where}.show`, problems),
    cad_layer: cadLayer(v.cad_layer, `${where}.cad_layer`, problems),
  });
  const need = (key: keyof Annotation, what: string) => {
    if (a[key] === undefined) problems.push(`${where}: a ${kind.replace('_', ' and ')} needs ${what}.`);
  };
  if (kind === 'note') {
    need('text', '"text"');
    need('at', '"at": where the note goes');
  }
  if (kind === 'leader') {
    need('text', '"text"');
    need('to', '"to": the point or spot the arrow points at');
  }
  if (kind === 'line' && (a.through?.length ?? 0) < 2) problems.push(`${where}: a line needs "through": two or more places.`);
  if (kind === 'bearing_distance') {
    need('from', '"from": the point the line starts at');
    need('to', '"to": the point it ends at');
  }
  return a;
}

/** Drop what is undefined, so a drafting reads cleanly when it is written back. */
function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/**
 * A drafting as an assistant or the page sent it, checked through. Throws a
 * ToolError that lists everything to fix, so an assistant can fix it all in
 * one go.
 */
export function readDrafting(input: unknown): Drafting {
  let v = input;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      throw new ToolError('The drafting should be a JSON object.');
    }
  }
  if (!isObj(v)) throw new ToolError('The drafting should be an object, such as {"styles": [{"codes": ["EP*"], "weight_mm": 0.5}]}.');
  const problems: Problems = [];
  only(v, DRAFTING_KEYS, 'The drafting', problems);
  const align = v.align;
  let alignPair: Drafting['align'];
  if (align !== undefined && align !== null) {
    if (!isObj(align) || typeof align.from !== 'string' || typeof align.to !== 'string') problems.push('align should be {"from": "<point>", "to": "<point>"}: the sheet is turned so that line runs level, left to right.');
    else alignPair = { from: align.from.trim(), to: align.to.trim() };
  }
  // A size typed in is a custom sheet: saying `custom` as well is allowed, any other sheet with it is not.
  let sheetSize: Drafting['sheet_size'];
  let sheet = oneOf(v.sheet, DRAFT_SHEETS, 'sheet', problems);
  if (v.sheet_size !== undefined && v.sheet_size !== null) {
    const size = v.sheet_size;
    const range = [CUSTOM_SIZE.least, CUSTOM_SIZE.most] as const;
    if (!isObj(size)) problems.push('sheet_size should be {"width_in": 42, "height_in": 30}: the sheet\'s width and height in inches.');
    else {
      only(size, ['width_in', 'height_in'], 'sheet_size', problems);
      const [w, h] = [num(size.width_in, 'sheet_size.width_in', problems, range), num(size.height_in, 'sheet_size.height_in', problems, range)];
      if (w === undefined || h === undefined) {
        if (size.width_in === undefined || size.height_in === undefined) problems.push('sheet_size needs both width_in and height_in.');
      } else if (sheet !== undefined && sheet !== 'custom') problems.push(`sheet_size goes with sheet "custom", not "${sheet}". Leave one of them out.`);
      else {
        sheetSize = { width_in: w, height_in: h };
        sheet = 'custom';
      }
    }
  } else if (sheet === 'custom') problems.push('sheet "custom" needs sheet_size, such as {"width_in": 42, "height_in": 30}.');
  const d: Drafting = clean({
    sheet,
    sheet_size: sheetSize,
    scale: num(v.scale, 'scale', problems, RANGE.scale),
    turn: oneOf(v.turn, ['fit', 'north', 'angle', 'align'] as const, 'turn', problems),
    angle: num(v.angle, 'angle', problems, [-360, 360]),
    align: alignPair,
    center: readPlace(v.center, 'center', problems),
    color: bool(v.color, 'color', problems),
    title: str(v.title, 'title', problems, 120),
    subtitle: list(v.subtitle, 'subtitle', problems, (s, w) => str(s, w, problems, 160), 6),
    title_block: readTitleBlock(v.title_block, 'title_block', problems),
    labels: readLabels(v.labels, 'labels', problems, true),
    styles: list(v.styles, 'styles', problems, (s, w) => readStyle(s, w, problems), LIMITS.styles),
    annotations: list(v.annotations, 'annotations', problems, (s, w) => readAnnotation(s, w, problems), LIMITS.annotations),
    notes: list(v.notes, 'notes', problems, (s, w) => str(s, w, problems, 400), LIMITS.lines),
    notes_title: str(v.notes_title, 'notes_title', problems, 60),
    notes_corner: oneOf(v.notes_corner, CORNERS, 'notes_corner', problems),
    legend: bool(v.legend, 'legend', problems),
    legend_corner: oneOf(v.legend_corner, CORNERS, 'legend_corner', problems),
  });
  if (d.turn === 'angle' && d.angle === undefined) problems.push('turn "angle" needs "angle": degrees counterclockwise, north this far left of straight up.');
  if (d.angle !== undefined && d.turn === undefined) d.turn = 'angle';
  if (d.turn === 'align' && !d.align) problems.push('turn "align" needs "align": {"from": "<point>", "to": "<point>"}.');
  if (d.align && d.turn === undefined) d.turn = 'align';
  if (d.center?.corner) problems.push('center is a point or a northing and easting, not a corner.');
  if (problems.length) {
    const shown = problems.slice(0, 12);
    throw new ToolError(`The drafting has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}: ${shown.join(' ')}${problems.length > shown.length ? ` And ${problems.length - shown.length} more.` : ''}`);
  }
  return d;
}

/** A drafting file as stored, or a fresh one. */
export function readDraftingFile(text: string | undefined): DraftingFile {
  if (!text) return { openfieldview: 'drafting', version: 1, drafting: {}, history: [] };
  const raw = JSON.parse(text) as Partial<DraftingFile>;
  return { openfieldview: 'drafting', version: 1, drafting: raw.drafting ?? {}, history: Array.isArray(raw.history) ? raw.history.slice(-HISTORY) : [] };
}

/** The file after a new drafting: the one it replaces goes on the history. */
export function nextDraftingFile(file: DraftingFile, drafting: Drafting): DraftingFile {
  const same = JSON.stringify(file.drafting) === JSON.stringify(drafting);
  const history = same || isEmpty(file.drafting) ? file.history : [...file.history, file.drafting].slice(-HISTORY);
  return { openfieldview: 'drafting', version: 1, drafting, history };
}

/** The file with its last change undone, or undefined when there is nothing to go back to. */
export function undoDraftingFile(file: DraftingFile): DraftingFile | undefined {
  if (!file.history.length) return undefined;
  return { openfieldview: 'drafting', version: 1, drafting: file.history[file.history.length - 1], history: file.history.slice(0, -1) };
}

export const isEmpty = (d: Drafting) => Object.keys(d).length === 0;

// ------------------------------------------------------------------ in words

const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
const quote = (s: string) => `“${s.length > 50 ? `${s.slice(0, 48).trimEnd()}…` : s}”`;

function placeWords(p: Place | undefined): string {
  if (!p) return '';
  const at = p.point !== undefined ? `point ${p.point}` : p.north !== undefined ? `N ${p.north}, E ${p.east}` : p.corner ? `the ${p.corner.replace('-', ' ')} corner` : '';
  const step = p.dx || p.dy ? `${at ? ', ' : ''}${[p.dx ? `${Math.abs(p.dx)} mm ${p.dx > 0 ? 'right' : 'left'}` : '', p.dy ? `${Math.abs(p.dy)} mm ${p.dy > 0 ? 'up' : 'down'}` : ''].filter(Boolean).join(' and ')}` : '';
  return at + step;
}

const labelWords = (l: LabelSet) =>
  (['name', 'elevation', 'code'] as const)
    .filter((k) => l[k] !== undefined)
    .map((k) => `${l[k] ? '' : 'no '}${k === 'name' ? 'names' : k === 'elevation' ? 'elevations' : 'codes'}`)
    .join(', ');

/** One rule in words, as the Draft a plan card lists it. */
export function styleWords(r: StyleRule): string {
  const what = [r.codes?.length ? `${r.codes.join(', ')}` : '', r.layers?.length ? `layer ${r.layers.join(', ')}` : '', r.points?.length ? `point${r.points.length > 1 ? 's' : ''} ${r.points.slice(0, 6).join(', ')}${r.points.length > 6 ? '…' : ''}` : '']
    .filter(Boolean)
    .join('; ');
  const on = r.applies_to && r.applies_to !== 'both' ? ` ${r.applies_to}` : '';
  if (r.hide) return `${what}${on}: left off the plan`;
  const how = [
    r.weight_mm !== undefined ? `${mm(r.weight_mm)} lines` : '',
    r.linetype ? r.linetype.replace('_', ' ') : '',
    r.color ? r.color : '',
    r.symbol ? `${r.symbol.replace('_', ' ')} symbol${r.symbol_mm ? ` ${mm(r.symbol_mm)}` : ''}` : r.symbol_mm ? `symbols ${mm(r.symbol_mm)}` : '',
    r.labels ? labelWords(r.labels) : '',
    r.text_mm !== undefined ? `text ${mm(r.text_mm)}` : '',
    r.cad_layer ? `on CAD layer ${r.cad_layer}` : '',
    r.legend ? `legend ${quote(r.legend)}` : '',
  ].filter(Boolean);
  return `${what}${on}: ${how.join(', ') || 'as it was'}`;
}

/** One annotation in words. */
export function annotationWords(a: Annotation): string {
  switch (a.kind) {
    case 'note':
      return `Note ${quote(a.text ?? '')} at ${placeWords(a.at)}`;
    case 'leader':
      return `Leader ${quote(a.text ?? '')} to ${placeWords(a.to)}`;
    case 'line':
      return `Line through ${(a.through ?? []).map((p) => (p.point !== undefined ? p.point : placeWords(p))).join(', ')}${a.closed ? ', closed' : ''}${a.text ? `, ${quote(a.text)}` : ''}`;
    case 'bearing_distance':
      return `${a.show === 'bearing' ? 'Bearing' : a.show === 'distance' ? 'Distance' : 'Bearing and distance'} from ${placeWords(a.from)} to ${placeWords(a.to)}`;
  }
}

export interface DraftItem {
  /** What removing it takes out: `sheet`, `styles.3`, `annotations.0`... */
  id: string;
  text: string;
}

function titleBlockWords(b: TitleBlock): string {
  return [
    b.firm?.length ? `prepared by ${quote(b.firm[0])}` : '',
    b.client ? `for ${quote(b.client)}` : '',
    b.job ? `job ${b.job}` : '',
    b.surveyor ? `surveyor ${[b.surveyor, b.license].filter(Boolean).join(', ')}` : b.license ? `license ${b.license}` : '',
    b.county ? `${b.county} County` : '',
    b.drawn ? `drawn ${b.drawn}` : '',
    b.checked ? `checked ${b.checked}` : '',
    b.sheet ? `sheet ${b.sheet}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** The drafting as a list a person can read, and take items off. */
export function draftingItems(d: Drafting, scaleText?: (v: number) => string): DraftItem[] {
  const out: DraftItem[] = [];
  if (d.sheet) out.push({ id: 'sheet', text: d.sheet === 'custom' && d.sheet_size ? `Sheet ${trim(d.sheet_size.width_in)} × ${trim(d.sheet_size.height_in)} in, wide by high` : `Sheet ${SHEET_WORDS[d.sheet]}` });
  if (d.scale) out.push({ id: 'scale', text: `Scale ${scaleText ? scaleText(d.scale) : d.scale}` });
  if (d.turn === 'north') out.push({ id: 'turn', text: 'North straight up' });
  if (d.turn === 'fit') out.push({ id: 'turn', text: 'Turned to fit the sheet' });
  if (d.turn === 'angle') out.push({ id: 'turn', text: `Turned ${Math.abs(d.angle ?? 0)}° ${(d.angle ?? 0) >= 0 ? 'left' : 'right'}` });
  if (d.turn === 'align' && d.align) out.push({ id: 'turn', text: `Turned so ${d.align.from} to ${d.align.to} runs across the sheet` });
  if (d.center) out.push({ id: 'center', text: `Centered on ${placeWords(d.center)}` });
  if (d.color !== undefined) out.push({ id: 'color', text: d.color ? 'In color' : 'In black' });
  if (d.title) out.push({ id: 'title', text: `Title ${quote(d.title)}` });
  if (d.subtitle?.length) out.push({ id: 'subtitle', text: `Under the title: ${d.subtitle.map(quote).join(', ')}` });
  if (d.title_block && Object.keys(d.title_block).length) out.push({ id: 'title_block', text: `Title block: ${titleBlockWords(d.title_block)}` });
  if (d.labels) out.push({ id: 'labels', text: `Point labels: ${[labelWords(d.labels), d.labels.text_mm ? `text ${mm(d.labels.text_mm)}` : ''].filter(Boolean).join(', ')}` });
  d.styles?.forEach((r, i) => out.push({ id: `styles.${i}`, text: styleWords(r) }));
  d.annotations?.forEach((a, i) => out.push({ id: `annotations.${i}`, text: annotationWords(a) }));
  if (d.notes?.length) out.push({ id: 'notes', text: `${d.notes_title || 'Notes'}: ${d.notes.length === 1 ? 'one note' : `${d.notes.length} notes`}${d.notes_corner ? `, ${d.notes_corner.replace('-', ' ')}` : ''}` });
  if (d.legend) out.push({ id: 'legend', text: `A legend${d.legend_corner ? `, ${d.legend_corner.replace('-', ' ')}` : ''}` });
  return out;
}

/** The drafting without one of its items. */
export function withoutItem(d: Drafting, id: string): Drafting {
  const next: Drafting = structuredClone(d);
  const [group, index] = id.split('.');
  if (group === 'styles' || group === 'annotations') {
    next[group]?.splice(Number(index), 1);
    if (!next[group]?.length) delete next[group];
  } else if (group === 'turn') {
    delete next.turn;
    delete next.angle;
    delete next.align;
  } else if (group === 'notes') {
    delete next.notes;
    delete next.notes_title;
    delete next.notes_corner;
  } else if (group === 'legend') {
    delete next.legend;
    delete next.legend_corner;
  } else if (group === 'sheet') {
    delete next.sheet;
    delete next.sheet_size;
  } else delete next[group as keyof Drafting];
  return next;
}

// ------------------------------------------------------------------ styling the plan

/** How a point looks once the drafting has had its say. */
export interface PointLook {
  hidden?: boolean;
  color?: string;
  /** A shape from SHAPES or a library symbol's name. */
  symbol?: string;
  /** Across, in millimeters on paper. */
  symbolMm?: number;
  labels?: LabelSet;
  /** Height of the capitals of its labels, in millimeters on paper. */
  textMm?: number;
  cadLayer?: string;
  weight?: number;
}

/** How a line looks once the drafting has had its say. */
export interface LineLook {
  hidden?: boolean;
  color?: string;
  weight?: number;
  /** Dashes and gaps in millimeters on paper; null is solid. */
  dash?: number[] | null;
  /** The line type's name, for a CAD drawing. */
  linetype?: Linetype;
  cadLayer?: string;
}

/** `EP*` and `MON?` are wildcards; `EP` also takes EP1, as codes go. */
export function codeMatches(pattern: string, code: string): boolean {
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  const words = code.toLowerCase().split(/\s+/).filter(Boolean);
  if (/[*?]/.test(p)) {
    const re = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    return words.some((w) => re.test(w));
  }
  return words.some((w) => w === p || (w.startsWith(p) && /^\d+$/.test(w.slice(p.length))));
}

const layerMatches = (patterns: string[] | undefined, layer: string) => !!patterns?.some((p) => codeMatches(p.replace(/\s+/g, '_'), layer.replace(/\s+/g, '_')));

function ruleTakesPoint(r: StyleRule, p: PlanPoint): boolean {
  if (r.applies_to === 'lines') return false;
  if (r.points?.some((n) => n.toLowerCase() === p.name.toLowerCase())) return true;
  if (r.codes?.some((c) => codeMatches(c, p.code))) return true;
  return layerMatches(r.layers, p.layer);
}

function ruleTakesLine(r: StyleRule, l: PlanLine): boolean {
  if (r.applies_to === 'points') return false;
  if (r.codes?.some((c) => codeMatches(c, l.code))) return true;
  return layerMatches(r.layers, l.layer);
}

export interface StyledPlan extends Plan {
  points: (PlanPoint & { look?: PointLook })[];
  lines: (PlanLine & { look?: LineLook })[];
}

/** The plan with the drafting's styles on its points and lines, and the rules that took nothing. */
export function stylePlan(plan: Plan, d: Drafting): { plan: StyledPlan; unmatched: number[] } {
  const rules = d.styles ?? [];
  const used = new Set<number>();
  const points = plan.points.map((p) => {
    let look: PointLook | undefined;
    rules.forEach((r, i) => {
      if (!ruleTakesPoint(r, p)) return;
      used.add(i);
      look = { ...look };
      if (r.hide !== undefined) look.hidden = r.hide;
      if (r.color) look.color = colorOf(r.color);
      if (r.symbol) look.symbol = r.symbol;
      if (r.symbol_mm) look.symbolMm = r.symbol_mm;
      if (r.labels) look.labels = { ...look.labels, ...r.labels };
      if (r.text_mm) look.textMm = r.text_mm;
      if (r.cad_layer) look.cadLayer = r.cad_layer;
      if (r.weight_mm) look.weight = r.weight_mm;
    });
    return look ? { ...p, look } : p;
  });
  const lines = plan.lines.map((l) => {
    let look: LineLook | undefined;
    rules.forEach((r, i) => {
      if (!ruleTakesLine(r, l)) return;
      used.add(i);
      look = { ...look };
      if (r.hide !== undefined) look.hidden = r.hide;
      if (r.color) look.color = colorOf(r.color);
      if (r.weight_mm) look.weight = r.weight_mm;
      if (r.linetype) {
        look.dash = LINETYPES[r.linetype];
        look.linetype = r.linetype;
      }
      if (r.cad_layer) look.cadLayer = r.cad_layer;
    });
    return look ? { ...l, look } : l;
  });
  return { plan: { ...plan, points, lines }, unmatched: rules.map((_, i) => i).filter((i) => !used.has(i)) };
}

// ------------------------------------------------------------------ a plan from a table of points

const UNIT_OF: Record<string, number> = { sft: 1200 / 3937, ift: 0.3048, m: 1 };

/**
 * A plan of points only, from the tables the connector reads (pointtable.ts):
 * enough for the Worker to lay a sheet out and check where a drafting's marks
 * land. Its linework is drawn on the page, which reads the files themselves.
 */
export function planFromRows(unit: string, rows: { name: string; code: string; north?: number; east?: number; elevation?: number; type: string; deleted?: true }[]): Plan & { measured: Set<number> } {
  const points: PlanPoint[] = [];
  const measured = new Set<number>();
  rows.forEach((r, index) => {
    if (r.deleted || r.north === undefined || r.east === undefined) return;
    const first = r.code.split(/\s+/)[0] ?? '';
    points.push({ index, name: r.name, code: r.code, x: r.east, y: r.north, z: r.elevation, color: '#000000', layer: first.replace(/\d+$/, '') || first || 'POINTS', onLine: false });
    if (r.type !== 'Keyed in') measured.add(index);
  });
  return { unit: { label: unit, meters: UNIT_OF[unit] ?? 1200 / 3937 }, frame: 'grid', points, lines: [], fitted: { count: 0, worst: 0 }, measured };
}

/** What a drafting does on a sheet, in words for an assistant: the sheet, scale and turn it comes to, where its marks land, and what it couldn't do. */
export function draftingReport(plan: Plan, base: SheetOptions, d: Drafting, layoutOf: (plan: Plan, options: SheetOptions) => SheetLayout) {
  const drafted = draftedSheet(plan, base, d);
  const layout = layoutOf(drafted.plan, drafted.options);
  const marks = draftMarks(d, drafted.plan, layout);
  const check = checkMarks(d, drafted.plan, layout, marks);
  const turned = Math.round(layout.rotation * 100) / 100;
  return {
    sheet: layout.sheet.label,
    scale: layout.scale.text,
    turned: turned ? `${Math.abs(turned)}° ${turned > 0 ? 'counterclockwise (north points left of up)' : 'clockwise (north points right of up)'}` : 'not turned: north is straight up',
    everything_fits: layout.fits,
    marks: check.marks,
    problems: [...drafted.problems, ...check.problems],
  };
}

// ------------------------------------------------------------------ a drafted sheet

/**
 * A plan and its sheet as the drafting has them: the styles on the plan's
 * points and lines, and the sheet, scale, turn, title and labels it asks for
 * over the choices on the card. What it couldn't do is in `problems`.
 */
export function draftedSheet(plan: Plan, base: SheetOptions, d: Drafting | undefined): { plan: Plan; options: SheetOptions; problems: string[] } {
  if (!d || isEmpty(d)) return { plan, options: base, problems: [] };
  const problems: string[] = [];
  const styled = stylePlan(plan, d);
  for (const i of styled.unmatched) problems.push(`styles[${i}] (${styleWords(d.styles![i])}) matches nothing on this plan.`);
  const options: SheetOptions = { ...base, drafting: d };
  if (d.sheet) {
    options.sheet = SHEET_OF[d.sheet];
    if (d.sheet_size) options.size = { width: d.sheet_size.width_in, height: d.sheet_size.height_in };
  }
  if (d.scale) options.scale = d.scale;
  if (d.turn === 'fit' || d.turn === 'north') {
    options.rotation = d.turn;
    delete options.angle;
  }
  if (d.turn === 'angle' && d.angle !== undefined) options.angle = d.angle;
  if (d.turn === 'align' && d.align) {
    const angle = alignAngle(plan, d.align.from, d.align.to);
    if (angle === undefined) problems.push(`The sheet isn't turned to ${d.align.from} to ${d.align.to}: ${!pointNamed(plan, d.align.from) ? `there is no point ${d.align.from}` : !pointNamed(plan, d.align.to) ? `there is no point ${d.align.to}` : 'the two are the same spot'}.`);
    else options.angle = angle;
  }
  if (d.center) {
    const at = planPlace(plan, d.center);
    if (at) options.center = at;
    else problems.push(`The sheet isn't centered as asked: ${d.center.point !== undefined ? `there is no point ${d.center.point}` : 'the plan has no grid coordinates'}.`);
  }
  if (d.color !== undefined) options.color = d.color;
  if (d.title) options.title = d.title;
  if (d.subtitle?.length) options.subtitle = d.subtitle;
  if (d.title_block) options.block = d.title_block;
  if (d.labels) {
    const { text_mm, ...which } = d.labels;
    options.labels = { ...base.labels, ...which };
    if (text_mm) options.labelCap = text_mm;
  }
  return { plan: styled.plan, options, problems };
}

// ------------------------------------------------------------------ places

/** Where a named point is on the plan. */
export function pointNamed(plan: Pick<Plan, 'points'>, name: string): PlanPoint | undefined {
  const wanted = name.trim();
  return plan.points.find((p) => p.name === wanted) ?? plan.points.find((p) => p.name.toLowerCase() === wanted.toLowerCase());
}

/** A place on the plan, in its own coordinates, before any step on paper. Undefined when it names no point. */
export function planPlace(plan: Pick<Plan, 'points' | 'frame'>, p: Place | undefined): XY | undefined {
  if (!p) return undefined;
  if (p.point !== undefined) {
    const found = pointNamed(plan, p.point);
    return found ? [found.x, found.y] : undefined;
  }
  if (p.north !== undefined && p.east !== undefined && plan.frame === 'grid') return [p.east, p.north];
  return undefined;
}

/** The turn of the sheet that runs the line from one point to another level, left to right, keeping north in the upper half. */
export function alignAngle(plan: Pick<Plan, 'points'>, from: string, to: string): number | undefined {
  const [a, b] = [pointNamed(plan, from), pointNamed(plan, to)];
  if (!a || !b || (a.x === b.x && a.y === b.y)) return undefined;
  let r = (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  // North stays in the upper half: a line that would read right to left is turned half way round, and reads the other way.
  if (r > 90) r -= 180;
  if (r <= -90) r += 180;
  return Math.round(r * 1e6) / 1e6;
}

// ------------------------------------------------------------------ bearings

/** A grid azimuth as a quadrant bearing: N 12°34'56" E. */
export function bearingText(azimuth: number): string {
  const az = ((azimuth % 360) + 360) % 360;
  const [ns, ew, angle] = az <= 90 ? ['N', 'E', az] : az <= 180 ? ['S', 'E', 180 - az] : az <= 270 ? ['S', 'W', az - 180] : ['N', 'W', 360 - az];
  let seconds = Math.round(angle * 3600);
  const d = Math.floor(seconds / 3600);
  seconds -= d * 3600;
  const m = Math.floor(seconds / 60);
  seconds -= m * 60;
  if (d === 0 && m === 0 && seconds === 0) return ns === 'N' ? 'NORTH' : 'SOUTH';
  if (d === 90 && m === 0 && seconds === 0) return ew === 'E' ? 'EAST' : 'WEST';
  return `${ns} ${String(d).padStart(2, '0')}°${String(m).padStart(2, '0')}'${String(seconds).padStart(2, '0')}" ${ew}`;
}

/** A distance on the plan as a surveyor writes it: 123.45' or 37.628 m. */
export function distanceText(v: number, unitLabel: string): string {
  return unitLabel === 'm' ? `${v.toFixed(3)} m` : `${v.toFixed(2)}'`;
}

/** The grid azimuth from one place to another, in degrees clockwise from north. */
export const azimuthOf = (a: XY, b: XY) => ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;

// ------------------------------------------------------------------ marks on the sheet

/** A piece of what the drafting draws, in millimeters on the sheet. */
export type MarkPart =
  | { kind: 'line'; pts: XY[]; closed?: boolean; weight: number; dash?: number[] | null }
  | { kind: 'fill'; pts: XY[] }
  | { kind: 'mask'; pts: XY[] }
  | { kind: 'circle'; x: number; y: number; r: number; fill: boolean; weight: number }
  | { kind: 'text'; x: number; y: number; text: string; cap: number; angle: number; align: 'left' | 'center' | 'right'; font: Font };

export interface Mark {
  /** What it is, for a check of the drafting: `annotations.2`, `notes`, `legend`. */
  id: string;
  /** In the drawing (model space, so it moves with the view), or on the sheet itself (paper space). */
  space: 'model' | 'paper';
  /** The CAD layer it goes on. */
  layer: string;
  color: string;
  parts: MarkPart[];
  /** Around its text, for keeping labels clear of it and checking it is on the sheet. */
  box?: { x0: number; y0: number; x1: number; y1: number };
}

/** CAD layers of the drafting's own marks. */
export const MARK_LAYERS = { note: 'ANNO-NOTE', leader: 'ANNO-LEADER', line: 'ANNO-LINE', bearing_distance: 'ANNO-BRG-DIST', notes: 'SHEET-NOTES', legend: 'SHEET-LEGEND' } as const;

/** Capitals of Helvetica are this much of the type size. */
export const CAPS = 0.716;
const NOTE_TEXT = 2.0;
const ARROW = { length: 2.6, half: 0.75 };
const MARK_LINE = 0.25;

const fontOf = (bold: boolean | undefined): Font => (bold ? 'Helvetica-Bold' : 'Helvetica');
const widthOf = (text: string, font: Font, cap: number) => textWidth(text, font, cap / CAPS);

/** A block of text lines laid out about an anchor: `at` is the middle of its left, center or right side. */
function textBlock(lines: string[], at: XY, cap: number, angle: number, align: 'left' | 'center' | 'right', font: Font, pad = 0) {
  const lead = cap * 1.6;
  const w = Math.max(0, ...lines.map((l) => widthOf(l, font, cap)));
  const h = cap + (lines.length - 1) * lead;
  const r = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  const turn = (u: number, v: number): XY => [at[0] + u * c - v * s, at[1] + u * s + v * c];
  const left = align === 'left' ? 0 : align === 'center' ? -w / 2 : -w;
  const parts: MarkPart[] = lines.map((text, i) => {
    const [x, y] = turn(align === 'left' ? 0 : align === 'center' ? 0 : 0, h / 2 - cap - i * lead);
    return { kind: 'text', x, y, text, cap, angle, align, font };
  });
  const corners = [turn(left - pad, -h / 2 - pad), turn(left + w + pad, -h / 2 - pad), turn(left + w + pad, h / 2 + pad), turn(left - pad, h / 2 + pad)];
  return { parts, corners, w, h };
}

const boxOf = (pts: XY[]) => ({ x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) });

/** A readable angle for text along a line: never upside down. */
export function readable(angle: number): number {
  let a = ((angle % 360) + 360) % 360;
  if (a > 90 && a <= 270) a -= 180;
  if (a > 270) a -= 360;
  return a;
}

function arrowhead(tip: XY, from: XY, kind: 'arrow' | 'dot' | 'none', weight: number): MarkPart[] {
  if (kind === 'none') return [];
  if (kind === 'dot') return [{ kind: 'circle', x: tip[0], y: tip[1], r: 0.6, fill: true, weight }];
  const d = Math.hypot(from[0] - tip[0], from[1] - tip[1]) || 1;
  const [ux, uy] = [(from[0] - tip[0]) / d, (from[1] - tip[1]) / d];
  const base: XY = [tip[0] + ux * ARROW.length, tip[1] + uy * ARROW.length];
  return [{ kind: 'fill', pts: [tip, [base[0] - uy * ARROW.half, base[1] + ux * ARROW.half], [base[0] + uy * ARROW.half, base[1] - ux * ARROW.half]] }];
}

/** A point symbol drawn as parts, `size` across, at a spot on the sheet. */
export function shapeParts(shape: string, at: XY, size: number, weight: number): MarkPart[] {
  const [x, y] = at;
  const h = size / 2;
  const square: XY[] = [
    [x - h, y - h],
    [x + h, y - h],
    [x + h, y + h],
    [x - h, y + h],
  ];
  const tri: XY[] = [
    [x, y + h],
    [x - h * 0.94, y - h * 0.62],
    [x + h * 0.94, y - h * 0.62],
  ];
  switch (shape as Shape) {
    case 'none':
      return [];
    case 'dot':
      return [{ kind: 'circle', x, y, r: Math.max(h * 0.4, 0.25), fill: true, weight }];
    case 'circle':
      return [{ kind: 'circle', x, y, r: h, fill: false, weight }];
    case 'filled_circle':
      return [{ kind: 'circle', x, y, r: h, fill: true, weight }];
    case 'circle_dot':
      return [
        { kind: 'circle', x, y, r: h, fill: false, weight },
        { kind: 'circle', x, y, r: Math.max(h * 0.25, 0.2), fill: true, weight },
      ];
    case 'circle_cross':
      return [
        { kind: 'circle', x, y, r: h * 0.7, fill: false, weight },
        { kind: 'line', pts: [[x - h, y], [x + h, y]], weight },
        { kind: 'line', pts: [[x, y - h], [x, y + h]], weight },
      ];
    case 'square':
      return [{ kind: 'line', pts: square, closed: true, weight }];
    case 'filled_square':
      return [{ kind: 'fill', pts: square }];
    case 'triangle':
      return [{ kind: 'line', pts: tri, closed: true, weight }];
    case 'filled_triangle':
      return [{ kind: 'fill', pts: tri }];
    case 'cross':
      return [
        { kind: 'line', pts: [[x - h, y], [x + h, y]], weight },
        { kind: 'line', pts: [[x, y - h], [x, y + h]], weight },
      ];
    case 'x':
      return [
        { kind: 'line', pts: [[x - h * 0.75, y - h * 0.75], [x + h * 0.75, y + h * 0.75]], weight },
        { kind: 'line', pts: [[x - h * 0.75, y + h * 0.75], [x + h * 0.75, y - h * 0.75]], weight },
      ];
    default:
      return [];
  }
}

export const isShape = (s: string | undefined): s is Shape => !!s && (SHAPES as readonly string[]).includes(s);

export interface MarkResult {
  marks: Mark[];
  /** What couldn't be drawn, and why. */
  problems: string[];
}

/**
 * The drafting's own marks on a sheet laid out for a plan: its annotations,
 * its notes block and its legend, in millimeters on the sheet.
 */
export function draftMarks(d: Drafting, plan: Plan, layout: SheetLayout): MarkResult {
  const marks: Mark[] = [];
  const problems: string[] = [];
  const { area, toSheet } = layout;
  const inset = 4;
  const cornerAt = (c: Corner): XY => [c.endsWith('left') ? area.x + inset : area.x + area.w - inset, c.startsWith('top') ? area.y + area.h - inset : area.y + inset];

  /** A place on the sheet, and whether it is tied to the drawing or to the paper. */
  const where = (p: Place | undefined, base?: XY): { at: XY; space: 'model' | 'paper' } | undefined => {
    if (!p) return base ? { at: base, space: 'model' } : undefined;
    let at: XY | undefined;
    let space: 'model' | 'paper' = 'model';
    if (p.corner) {
      at = cornerAt(p.corner);
      space = 'paper';
    } else if (p.point !== undefined || p.north !== undefined) {
      const xy = planPlace(plan, p);
      at = xy ? toSheet(xy[0], xy[1]) : undefined;
    } else at = base;
    if (!at) return undefined;
    return { at: [at[0] + (p.dx ?? 0), at[1] + (p.dy ?? 0)], space };
  };
  const missing = (p: Place | undefined) =>
    p?.point !== undefined ? `there is no point named "${p.point}" on the plan` : p?.north !== undefined && plan.frame !== 'grid' ? 'the plan has no grid coordinates to place a northing and easting on' : 'its place is missing';

  d.annotations?.forEach((a, i) => {
    const id = `annotations.${i}`;
    const color = colorOf(a.color) ?? '#000000';
    const weight = a.weight_mm ?? MARK_LINE;
    const dash = a.linetype ? LINETYPES[a.linetype] : null;
    const cap = a.text_mm ?? NOTE_TEXT;
    const font = fontOf(a.bold);
    const layer = a.cad_layer || MARK_LAYERS[a.kind];
    const lines = (a.text ?? '').split('\n').filter((l, _j, all) => l || all.length === 1);
    switch (a.kind) {
      case 'note': {
        const at = where(a.at);
        if (!at) return void problems.push(`${id} (note ${quote(a.text ?? '')}) was left off: ${missing(a.at)}.`);
        const align = a.align ?? (a.at?.corner?.endsWith('right') ? 'right' : 'left');
        // A note in a corner hangs from it.
        const anchor: XY = a.at?.corner ? [at.at[0], at.at[1] + (a.at.corner.startsWith('top') ? -1 : 1) * ((lines.length - 1) * cap * 1.6 + cap) * 0.5] : at.at;
        const block = textBlock(lines, anchor, cap, a.angle ?? 0, align, font, 1);
        const parts: MarkPart[] = [];
        if (a.box) parts.push({ kind: 'mask', pts: block.corners }, { kind: 'line', pts: block.corners, closed: true, weight });
        parts.push(...block.parts);
        marks.push({ id, space: at.space, layer, color, parts, box: boxOf(block.corners) });
        return;
      }
      case 'leader': {
        const to = where(a.to);
        if (!to) return void problems.push(`${id} (leader ${quote(a.text ?? '')}) was left off: ${missing(a.to)}.`);
        const tip = to.at;
        // Where the text goes: its own place, a step from the tip, or up and to the right of it.
        const at = a.at ? where(a.at, tip) : { at: [tip[0] + 9, tip[1] + 7] as XY, space: to.space };
        if (!at) return void problems.push(`${id} (leader ${quote(a.text ?? '')}) was left off: ${missing(a.at)}.`);
        const align = a.align ?? (at.at[0] >= tip[0] ? 'left' : 'right');
        const block = textBlock(lines, at.at, cap, 0, align, font, 0.8);
        // The leader lands on the side of the text that faces the tip, with a short shoulder.
        const side = align === 'right' ? 1 : align === 'left' ? -1 : at.at[0] >= tip[0] ? -1 : 1;
        const land: XY = align === 'center' ? [at.at[0] + (side * block.w) / 2 + side * 0.8, at.at[1]] : [at.at[0] + side * 0.8, at.at[1]];
        const shoulder: XY = [land[0] + side * 2, land[1]];
        const parts: MarkPart[] = [];
        if (a.box) parts.push({ kind: 'mask', pts: block.corners }, { kind: 'line', pts: block.corners, closed: true, weight });
        parts.push({ kind: 'line', pts: [land, shoulder, tip], weight, dash }, ...arrowhead(tip, shoulder, a.arrow ?? 'arrow', weight), ...block.parts);
        marks.push({ id, space: to.space === 'paper' && at.space === 'paper' ? 'paper' : 'model', layer, color, parts, box: boxOf(block.corners) });
        return;
      }
      case 'line': {
        const pts: XY[] = [];
        for (const p of a.through ?? []) {
          const at = where(p);
          if (!at) return void problems.push(`${id} (line) was left off: ${missing(p)}.`);
          pts.push(at.at);
        }
        const parts: MarkPart[] = [{ kind: 'line', pts, closed: a.closed, weight, dash }];
        let box;
        if (a.text) {
          // Along the longest leg, above it.
          let best = 0;
          for (let j = 1; j < pts.length; j++) if (Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]) > Math.hypot(pts[best + 1]?.[0] - pts[best]?.[0], pts[best + 1]?.[1] - pts[best]?.[1])) best = j - 1;
          const [p, q] = [pts[best], pts[best + 1]];
          const angle = readable((Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI);
          const r = (angle * Math.PI) / 180;
          const mid: XY = [(p[0] + q[0]) / 2 - Math.sin(r) * (cap * 0.5 + 1.2), (p[1] + q[1]) / 2 + Math.cos(r) * (cap * 0.5 + 1.2)];
          const block = textBlock(lines, mid, cap, angle, 'center', font);
          parts.push(...block.parts);
          box = boxOf(block.corners);
        }
        marks.push({ id, space: 'model', layer, color, parts, box });
        return;
      }
      case 'bearing_distance': {
        const [from, to] = [planPlace(plan, a.from), planPlace(plan, a.to)];
        if (!from || !to) return void problems.push(`${id} (bearing and distance) was left off: ${missing(from ? a.to : a.from)}.`);
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (!length) return void problems.push(`${id} (bearing and distance) was left off: its two ends are the same spot.`);
        const [p, q] = [toSheet(from[0], from[1]), toSheet(to[0], to[1])];
        const lineAngle = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
        const angle = readable(lineAngle);
        const r = (angle * Math.PI) / 180;
        const normal: XY = [-Math.sin(r), Math.cos(r)];
        const mid: XY = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const bearing = a.text ?? bearingText(azimuthOf(from, to));
        const distance = distanceText(length, plan.unit.label);
        // Looking along the line from its start, left is the side the bearing goes on unless asked otherwise.
        const flipped = Math.abs(readable(lineAngle) - lineAngle) > 1e-6 && Math.abs(readable(lineAngle) - lineAngle) < 359;
        const leftIsUp = !flipped;
        const up = (a.side ?? 'left') === 'left' ? leftIsUp : !leftIsUp;
        const gap = cap * 0.5 + 1.0;
        const parts: MarkPart[] = [];
        const corners: XY[] = [];
        const put = (text: string, above: boolean) => {
          const k = above ? 1 : -1;
          const at: XY = [mid[0] + normal[0] * gap * k, mid[1] + normal[1] * gap * k];
          const block = textBlock([text], at, cap, angle, 'center', font);
          parts.push(...block.parts);
          corners.push(...block.corners);
        };
        const show = a.show ?? 'both';
        if (show === 'both') {
          put(bearing, up);
          put(distance, !up);
        } else put(show === 'bearing' ? bearing : distance, up);
        marks.push({ id, space: 'model', layer, color, parts, box: boxOf(corners) });
        return;
      }
    }
  });

  // A wider block on a wider sheet: 80 mm on letter, 110 on 11 × 17, 150 on the largest.
  const blockWidth = Math.min(area.w * 0.34, Math.max(80, Math.min(150, Math.round(layout.sheet.width / 40) * 10)));

  if (d.notes?.length) {
    const cap = 1.9;
    const lead = cap * 1.55;
    const title = (d.notes_title || 'NOTES').toUpperCase();
    const rows: { text: string; indent: number; font: Font }[] = [{ text: title, indent: 0, font: 'Helvetica-Bold' }];
    d.notes.forEach((n, i) => {
      const number = d.notes!.length > 1 ? `${i + 1}.` : '';
      const indent = number ? widthOf('00. ', 'Helvetica', cap) : 0;
      wrap(n, 'Helvetica', cap, blockWidth - indent - 4).forEach((line, j) => rows.push({ text: j === 0 && number ? `${number} ${line}` : line, indent: j === 0 ? 0 : indent, font: 'Helvetica' }));
    });
    marks.push(cornerBlock('notes', d.notes_corner ?? 'top-left', rows, cap, lead, blockWidth, MARK_LAYERS.notes));
  }

  if (d.legend) {
    const entries = (d.styles ?? []).filter((r) => r.legend && !r.hide);
    if (!entries.length) problems.push('The legend was left off: none of the styles has a "legend" text to show.');
    else {
      const cap = 1.8;
      const lead = Math.max(cap * 2.2, 4.4);
      const sample = 9;
      const rows = [{ text: 'LEGEND', indent: 0, font: 'Helvetica-Bold' as Font }, ...entries.map((r) => ({ text: r.legend!, indent: sample + 3, font: 'Helvetica' as Font }))];
      const width = Math.min(blockWidth, Math.max(...rows.map((row) => row.indent + widthOf(row.text, row.font, cap))) + 6);
      const mark = cornerBlock('legend', d.legend_corner ?? 'bottom-left', rows, cap, lead, width, MARK_LAYERS.legend);
      marks.push(mark);
      // The samples: each rule's line or symbol, left of its words.
      const top = mark.box!.y1 - 2.5;
      entries.forEach((r, i) => {
        const y = top - cap - (i + 1) * lead + cap / 2;
        const x = mark.box!.x0 + 2.5;
        const rgb = colorOf(r.color);
        const parts: MarkPart[] =
          r.symbol || r.applies_to === 'points'
            ? isShape(r.symbol)
              ? shapeParts(r.symbol, [x + sample / 2, y], Math.min(r.symbol_mm ?? 2.4, 3.6), 0.2)
              : [{ kind: 'circle', x: x + sample / 2, y, r: 0.6, fill: true, weight: 0.2 }]
            : [{ kind: 'line', pts: [[x, y], [x + sample, y]], weight: r.weight_mm ?? 0.3, dash: r.linetype ? LINETYPES[r.linetype] : null }];
        marks.push({ id: 'legend', space: 'paper', layer: MARK_LAYERS.legend, color: rgb ?? '#000000', parts });
      });
    }
  }
  return { marks, problems };

  function cornerBlock(id: string, corner: Corner, rows: { text: string; indent: number; font: Font }[], cap: number, lead: number, width: number, layer: string): Mark {
    const pad = 2.5;
    const h = cap + (rows.length - 1) * lead + 2 * pad;
    const [cx, cy] = cornerAt(corner);
    const x0 = corner.endsWith('left') ? cx : cx - width;
    const y1 = corner.startsWith('top') ? cy : cy + h;
    const frame: XY[] = [
      [x0, y1 - h],
      [x0 + width, y1 - h],
      [x0 + width, y1],
      [x0, y1],
    ];
    const parts: MarkPart[] = [
      { kind: 'mask', pts: frame },
      { kind: 'line', pts: frame, closed: true, weight: MARK_LINE },
      ...rows.map((row, i): MarkPart => ({ kind: 'text', x: x0 + pad + row.indent, y: y1 - pad - cap - i * lead, text: row.text, cap, angle: 0, align: 'left', font: row.font })),
    ];
    return { id, space: 'paper', layer, color: '#000000', parts, box: { x0, y0: y1 - h, x1: x0 + width, y1 } };
  }
}

/** Words cut into lines no wider than `width` millimeters. */
export function wrap(text: string, font: Font, cap: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && widthOf(next, font, cap) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

// ------------------------------------------------------------------ a check, in words

export interface DraftCheck {
  /** Where each mark landed and what it runs into. */
  marks: { item: string; what: string; on_sheet: boolean; overlaps?: string[] }[];
  problems: string[];
}

/** What a drafting's marks do on a sheet: off the paper, over each other, over points. */
export function checkMarks(d: Drafting, plan: Plan, layout: SheetLayout, result: MarkResult): DraftCheck {
  const { area, toSheet } = layout;
  const out: DraftCheck['marks'] = [];
  const boxed = result.marks.filter((m) => m.box);
  const words = (id: string) => (id.startsWith('annotations.') ? annotationWords(d.annotations![Number(id.split('.')[1])]) : id === 'notes' ? 'The notes block' : 'The legend');
  const hit = (a: NonNullable<Mark['box']>, b: NonNullable<Mark['box']>) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  for (const m of boxed) {
    const b = m.box!;
    const on = b.x0 >= area.x && b.x1 <= area.x + area.w && b.y0 >= area.y && b.y1 <= area.y + area.h;
    const overlaps = boxed.filter((o) => o !== m && o.id !== m.id && hit(b, o.box!)).map((o) => words(o.id));
    if (m.space === 'paper' && (m.id === 'notes' || m.id === 'legend')) {
      const under = plan.points.filter((p) => {
        const [x, y] = toSheet(p.x, p.y);
        return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
      });
      if (under.length) overlaps.push(`${under.length} point${under.length === 1 ? '' : 's'} (${under.slice(0, 5).map((p) => p.name).join(', ')}${under.length > 5 ? '…' : ''}): try another corner`);
    }
    out.push({ item: m.id, what: words(m.id), on_sheet: on, ...(overlaps.length ? { overlaps } : {}) });
  }
  return { marks: out, problems: result.problems };
}
