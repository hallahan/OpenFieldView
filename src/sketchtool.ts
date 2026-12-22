// Drawing a sketch, one step at a time.
//
// A tool takes positions and typed lines and turns them into features. A tap
// on the map and a line typed at the command box are the same thing to it:
// the Line button and the word LINE start the same tool, the way AutoCAD and
// Trimble Business Center take a pick or a typed coordinate at any prompt.
//
// What can be typed where a point is wanted:
//
//   5000,5100        northing,easting in the job's unit (latitude,longitude
//                    on a map with no job)
//   101              the point called 101 in the open job
//   @10,-5           10 north and 5 west of the last point
//   @50<45           50 at an azimuth of 45 degrees from the last point;
//                    the angle can be 45-30-15 or a bearing such as N45-30E

import { parseAngle } from './placement';
import { formatArea, formatLength, type Unit } from './properties';
import { areaOf, azimuth, circleRing, delta, distance, KIND_NAMES, lengthOf, newId, offset, rectangle, type Frame, type Pos, type SketchFeature } from './sketch';

export type ToolName = 'point' | 'pin' | 'line' | 'polygon' | 'rectangle' | 'circle' | 'text';

export interface ToolContext {
  /** The frame new features are drawn in. */
  frame: Frame;
  /** The unit typed coordinates and distances are in. */
  unit: Unit;
  /** A survey point's position in that frame, by name. */
  pointNamed(name: string): Pos | undefined;
  color?: string;
}

export interface ToolResult {
  /** Features finished by this step. */
  made: SketchFeature[];
  /** The tool has done what it does and is put away. */
  done: boolean;
  /** Why what was typed or picked was no use, in words for the person. */
  error?: string;
}

export interface ToolStep {
  /** What to do next. */
  prompt: string;
  /** What a typed line is read as. */
  expects: 'point' | 'radius' | 'text';
  canFinish: boolean;
  canClose: boolean;
  canUndo: boolean;
}

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
const PAIR = new RegExp(`^(${NUMBER})\\s*(?:,|\\s)\\s*(${NUMBER})$`);
const POLAR = new RegExp(`^(${NUMBER})\\s*<\\s*(.+)$`);

/**
 * An azimuth in degrees clockwise from north, from an angle ("45", "45.5",
 * "45-30-15", "45°30'15\"") or a quadrant bearing ("N45-30E", "s 10 w").
 */
export function parseAzimuth(text: string): number | undefined {
  const t = text.trim();
  const quadrant = /^([NS])\s*(.*?)\s*([EW])$/i.exec(t);
  if (quadrant) {
    const a = quadrant[2] === '' ? 45 : parseAngle(quadrant[2].replace(/-/g, ' '));
    if (a === undefined || a < 0 || a > 90) return undefined;
    const north = quadrant[1].toUpperCase() === 'N';
    const east = quadrant[3].toUpperCase() === 'E';
    return north ? (east ? a : (360 - a) % 360) : east ? 180 - a : 180 + a;
  }
  // 45-30-15 is degrees-minutes-seconds, not a negative.
  const a = parseAngle(/^\d/.test(t) ? t.replace(/-/g, ' ') : t);
  return a === undefined ? undefined : ((a % 360) + 360) % 360;
}

const coordHelp = (ctx: ToolContext) => (ctx.frame === 'grid' ? 'northing,easting' : 'latitude,longitude');

/** A position from what was typed, or the reason it couldn't be read. */
export function parsePosition(text: string, ctx: ToolContext, last?: Pos): Pos | { error: string } {
  const t = text.trim();
  if (!t) return { error: 'Nothing was typed.' };
  if (t.startsWith('@')) {
    if (!last) return { error: 'There is no last point to measure from yet. Give the first point by tapping, by name or by coordinates.' };
    const rest = t.slice(1).trim();
    const polar = POLAR.exec(rest);
    if (polar) {
      const az = parseAzimuth(polar[2]);
      if (az === undefined) return { error: `“${polar[2]}” isn't an angle. Try 45, 45-30-15 or N45-30E.` };
      const d = Number(polar[1]) * ctx.unit.meters;
      const rad = (az * Math.PI) / 180;
      return offset(ctx.frame, last, d * Math.sin(rad), d * Math.cos(rad));
    }
    const pair = PAIR.exec(rest);
    if (pair) return offset(ctx.frame, last, Number(pair[2]) * ctx.unit.meters, Number(pair[1]) * ctx.unit.meters);
    return { error: `“${t}” isn't a step from the last point. Try @north,east or @distance<azimuth.` };
  }
  const pair = PAIR.exec(t);
  // A name comes first only when it's typed exactly: a point called 5000 doesn't hide the coordinates 5000,5100.
  const named = ctx.pointNamed(t);
  if (named) return named;
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    if (ctx.frame === 'grid') return [b * ctx.unit.meters, a * ctx.unit.meters];
    if (Math.abs(a) > 90 || Math.abs(b) > 180) return { error: 'On this map a position is latitude,longitude in degrees, such as 37.9021,-122.0611.' };
    return [b, a];
  }
  return { error: `There's no point called “${t}” in the open job. Type ${coordHelp(ctx)}, a point's name, or @distance<azimuth from the last point.` };
}

export class Tool {
  readonly picked: Pos[] = [];

  constructor(
    readonly name: ToolName,
    private ctx: ToolContext,
  ) {}

  private feature(kind: SketchFeature['kind'], coords: Pos[], extra: Partial<SketchFeature> = {}): SketchFeature {
    return { id: newId(), kind, frame: this.ctx.frame, coords, ...(this.ctx.color ? { color: this.ctx.color } : {}), ...extra };
  }

  step(): ToolStep {
    const n = this.picked.length;
    const how = `or type ${coordHelp(this.ctx)} or a point's name`;
    const base = { expects: 'point' as const, canFinish: false, canClose: false, canUndo: n > 0 };
    switch (this.name) {
      case 'point':
        return { ...base, prompt: `Tap where each point goes, ${how}.`, canFinish: true, canUndo: false };
      case 'pin':
        // A tap moves it while its label is typed, so there is no point to take back.
        return n === 0
          ? { ...base, prompt: `Tap where the pin goes, ${how}.` }
          : { ...base, expects: 'text', prompt: 'Type its label, such as Park here, then Done. A tap moves the pin.', canFinish: true, canUndo: false };
      case 'text':
        return n === 0 ? { ...base, prompt: `Tap where the note goes, ${how}.` } : { ...base, expects: 'text', prompt: 'Type the note.' };
      case 'rectangle':
        return n === 0 ? { ...base, prompt: `Tap one corner, ${how}.` } : { ...base, prompt: 'Tap the opposite corner, or type @north,east for its size.' };
      case 'circle':
        return n === 0 ? { ...base, prompt: `Tap the center, ${how}.` } : { ...base, expects: 'radius', prompt: `Tap a point on the circle, or type its radius in ${this.ctx.unit.label}.` };
      case 'line':
        return n === 0
          ? { ...base, prompt: `Tap the first point, ${how}.` }
          : { ...base, prompt: n === 1 ? 'Tap the next point, or type @distance<azimuth.' : 'Tap the next point. Done ends the line.', canFinish: n >= 2, canClose: n >= 3 };
      case 'polygon':
        return n === 0 ? { ...base, prompt: `Tap the first corner, ${how}.` } : { ...base, prompt: n < 3 ? 'Tap the next corner.' : 'Tap the next corner. Done closes the shape.', canFinish: n >= 3, canClose: n >= 3 };
    }
  }

  /** A position picked on the map, or worked out from what was typed. */
  point(at: Pos): ToolResult {
    const last = this.picked[this.picked.length - 1];
    const same = last && distance(this.ctx.frame, last, at) < 1e-4;
    switch (this.name) {
      case 'point':
        return { made: [this.feature('point', [at])], done: false };
      case 'pin':
        // Another tap while the label is being typed puts the pin there instead.
        this.picked.splice(0, this.picked.length, at);
        return { made: [], done: false };
      case 'text':
        if (this.picked.length) return { made: [], done: false, error: 'Type the note for the place you picked.' };
        this.picked.push(at);
        return { made: [], done: false };
      case 'rectangle':
        if (!last) {
          this.picked.push(at);
          return { made: [], done: false };
        }
        if (delta(this.ctx.frame, last, at).some((d) => Math.abs(d) < 1e-4)) return { made: [], done: false, error: 'The opposite corner has to be away from the first, both north-south and east-west.' };
        return { made: [this.feature('polygon', rectangle(last, at))], done: true };
      case 'circle':
        if (!last) {
          this.picked.push(at);
          return { made: [], done: false };
        }
        return this.radius(distance(this.ctx.frame, last, at));
      case 'line':
      case 'polygon':
        // The second tap of a double tap lands on the first.
        if (!same) this.picked.push(at);
        return { made: [], done: false };
    }
  }

  private radius(meters: number): ToolResult {
    if (!(meters > 1e-4)) return { made: [], done: false, error: 'The radius has to be more than nothing.' };
    return { made: [this.feature('circle', [this.picked[0]], { radius: meters })], done: true };
  }

  /** A line typed at the tool's prompt. */
  typed(text: string): ToolResult {
    const t = text.trim();
    const step = this.step();
    if (step.expects === 'text') {
      // A pin can go without a label; Done with nothing typed leaves it unnamed.
      if (this.name === 'pin') return t ? { made: [this.feature('pin', [this.picked[0]], { label: t.slice(0, 500) })], done: true } : this.finish();
      if (!t) return { made: [], done: false, error: 'Type the note, or Cancel.' };
      return { made: [this.feature('text', [this.picked[0]], { label: t.slice(0, 500) })], done: true };
    }
    if (!t) return this.finish();
    if (/^(c|close)$/i.test(t) && step.canClose) return this.close();
    if (/^(u|undo)$/i.test(t) && step.canUndo) {
      this.undo();
      return { made: [], done: false };
    }
    if (step.expects === 'radius' && new RegExp(`^${NUMBER}$`).test(t)) return this.radius(Number(t) * this.ctx.unit.meters);
    const at = parsePosition(t, this.ctx, this.picked[this.picked.length - 1]);
    if ('error' in at) return { made: [], done: false, error: at.error };
    return this.point(at);
  }

  /** Done: end the line where it is, close the polygon, stop adding points. */
  finish(): ToolResult {
    const n = this.picked.length;
    if (this.name === 'point') return { made: [], done: true };
    if (this.name === 'pin') return n ? { made: [this.feature('pin', [this.picked[0]])], done: true } : { made: [], done: false, error: this.step().prompt };
    if (this.name === 'line') return n >= 2 ? { made: [this.feature('line', [...this.picked])], done: true } : { made: [], done: false, error: 'A line needs two points.' };
    if (this.name === 'polygon') return n >= 3 ? { made: [this.feature('polygon', [...this.picked])], done: true } : { made: [], done: false, error: 'A polygon needs three corners.' };
    return { made: [], done: false, error: this.step().prompt };
  }

  /** Join the last point back to the first: a line becomes a polygon. */
  close(): ToolResult {
    if ((this.name === 'line' || this.name === 'polygon') && this.picked.length >= 3) return { made: [this.feature('polygon', [...this.picked])], done: true };
    return { made: [], done: false, error: 'Closing a shape needs three points.' };
  }

  /** Take back the last point picked. */
  undo() {
    this.picked.pop();
  }

  /**
   * How far a line or polygon has got, so each tap is seen to land: "3 points
   * · 152.400 sft", "4 corners · 12,500.00 sq ft". Nothing for the other tools,
   * whose prompt moves on at their first tap.
   */
  progress(unit: Unit): string | undefined {
    const n = this.picked.length;
    if (!n || (this.name !== 'line' && this.name !== 'polygon')) return undefined;
    const so: SketchFeature = { id: '', kind: this.name, frame: this.ctx.frame, coords: this.picked };
    if (this.name === 'line') return n === 1 ? '1 point' : `${n} points · ${formatLength(lengthOf(so), unit)}`;
    return n < 3 ? `${n} ${n === 1 ? 'corner' : 'corners'}` : `${n} corners · ${formatArea(areaOf(so), unit)}`;
  }

  /** What is drawn so far, with the pointer at `hover`: for showing the shape as it grows. */
  preview(hover?: Pos): { line: Pos[]; ring: Pos[]; points: Pos[] } {
    const pts = [...this.picked];
    const all = hover ? [...pts, hover] : pts;
    if (!pts.length) return { line: [], ring: [], points: [] };
    if (this.name === 'rectangle') return { line: [], ring: hover ? rectangle(pts[0], hover) : [], points: pts };
    if (this.name === 'circle') return { line: hover ? [pts[0], hover] : [], ring: hover ? circleRing(this.ctx.frame, pts[0], distance(this.ctx.frame, pts[0], hover)) : [], points: pts };
    if (this.name === 'polygon') return { line: all.length === 2 ? all : [], ring: all.length >= 3 ? all : [], points: pts };
    if (this.name === 'line') return { line: all.length >= 2 ? all : [], ring: [], points: pts };
    return { line: [], ring: [], points: pts };
  }
}

// ---------------------------------------------------------------- the command box

export type Command =
  | { run: 'tool'; tool: ToolName; args: string[] }
  | { run: 'erase' | 'reverse' | 'undo' | 'redo' | 'zoom' | 'help' | 'save' | 'quit' }
  | { error: string };

const TOOL_WORDS: Record<string, ToolName> = {
  l: 'line', line: 'line', pl: 'line', pline: 'line', polyline: 'line',
  pol: 'polygon', polygon: 'polygon', pg: 'polygon', boundary: 'polygon', area: 'polygon',
  rec: 'rectangle', rect: 'rectangle', rectang: 'rectangle', rectangle: 'rectangle', box: 'rectangle',
  c: 'circle', circle: 'circle',
  po: 'point', point: 'point', pt: 'point',
  pin: 'pin',
  t: 'text', text: 'text', dt: 'text', mtext: 'text', note: 'text',
};
const OTHER_WORDS: Record<string, Exclude<Command, { error: string } | { run: 'tool' }>['run']> = {
  e: 'erase', erase: 'erase', del: 'erase', delete: 'erase',
  rev: 'reverse', reverse: 'reverse',
  u: 'undo', undo: 'undo', redo: 'redo',
  z: 'zoom', zoom: 'zoom', ze: 'zoom',
  help: 'help', '?': 'help',
  save: 'save', qsave: 'save',
  q: 'quit', quit: 'quit', exit: 'quit',
};

/** What to show for "?" and for a word that isn't a command. */
export const COMMAND_HELP =
  'LINE (L), POLYGON (POL), RECTANGLE (REC), CIRCLE (C), POINT (PO), PIN, TEXT (T), REVERSE (REV), ERASE (E), UNDO (U), REDO, ZOOM (Z). ' +
  "A whole shape can go on one line: L 101 102 103, REC 5000,5000 @100,50, C 101 25, PIN 101 Park here, T 101 Stay off the fresh concrete. " +
  'Where a point is wanted: northing,easting, a point’s name, @north,east or @distance<azimuth from the last point.';

/** Read a line typed at the command box when no tool is running. */
export function parseCommand(line: string): Command {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return { error: '' };
  const word = tokens[0].toLowerCase();
  const tool = TOOL_WORDS[word];
  if (tool) return { run: 'tool', tool, args: tokens.slice(1) };
  const other = OTHER_WORDS[word];
  if (other) return { run: other };
  return { error: `“${tokens[0]}” isn't a command. ${COMMAND_HELP}` };
}

/**
 * Run a tool on what followed its name on one line: `L 101 102 103` is a
 * finished line. Nothing is made unless the whole line makes sense.
 */
export function runInline(tool: Tool, args: string[]): ToolResult {
  const made: SketchFeature[] = [];
  for (let i = 0; i < args.length; i++) {
    // A note is everything after the place it goes.
    const text = tool.step().expects === 'text' ? args.slice(i).join(' ') : args[i];
    const r = tool.typed(text);
    if (r.error) return { made: [], done: true, error: r.error };
    made.push(...r.made);
    if (r.done) return { made, done: true };
  }
  // A line or polygon given whole is finished; anything else waits for the rest.
  if ((tool.name === 'line' || tool.name === 'polygon') && tool.step().canFinish) {
    const r = tool.finish();
    return { made: [...made, ...r.made], done: true, error: r.error };
  }
  if (tool.name === 'point' && made.length) return { made, done: true };
  // A pin given a place and no label is a pin with no label.
  if (tool.name === 'pin' && tool.step().canFinish) return tool.finish();
  return { made, done: false };
}

// ---------------------------------------------------------------- saying what a feature is

/** "Line · 152.400 sft", "Polygon · 4 corners · 12,500.00 sq ft · 450.000 sft round". */
export function describeFeature(f: SketchFeature, unit: Unit): string {
  const name = KIND_NAMES[f.kind];
  if (f.kind === 'line') {
    const parts = [name, formatLength(lengthOf(f), unit)];
    if (f.coords.length === 2) parts.push(`azimuth ${azimuth(f.frame, f.coords[0], f.coords[1]).toFixed(4)}°`);
    else parts.push(`${f.coords.length} points`);
    return parts.join(' · ');
  }
  if (f.kind === 'polygon') return `${name} · ${f.coords.length} corners · ${formatArea(areaOf(f), unit)} · ${formatLength(lengthOf(f), unit)} round`;
  if (f.kind === 'circle') return `${name} · radius ${formatLength(f.radius ?? 0, unit)} · ${formatArea(areaOf(f), unit)}`;
  return name;
}
