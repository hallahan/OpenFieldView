// Where the marks of a line style go along a line of a plan: a fence's
// crosses, guardrail posts, the scallops of vegetation. A repeat that runs
// along one straight stretch is put down whole. Where the line bends or ends
// inside a repeat, each mark goes where it falls on the line, so none sticks
// out past a corner or past the end of the line.

import type { LineStyle, Stroke } from '../fxl';
import type { XY } from './layout';

/** Marks that hang together, such as the two strokes of a cross. */
export interface MarkGroup {
  /** Its middle, along the line from the start of the repeat, in the style's millimeters. */
  at: number;
  strokes: Stroke[];
}

export interface PlacedMark {
  /** Where the start of the repeat goes, so the strokes are drawn as the style has them. */
  x: number;
  y: number;
  /** Degrees counterclockwise that the line runs there. */
  angle: number;
  /** Which group of `markGroups` to draw. Left out: all of them. */
  group?: number;
}

/** A line with more repeats than this is far too long for its marks to be seen. */
const MOST_REPEATS = 3000;
/** Strokes that overlap are one mark up to this share of a repeat; scallops that run on along the line are not. */
const ONE_MARK = 0.4;

/** How far along the line a stroke runs, in the style's millimeters. */
function reach(s: Stroke): [number, number] {
  switch (s.kind) {
    case 'line': {
      const xs = s.points.map(([x]) => x);
      return [Math.min(...xs), Math.max(...xs)];
    }
    case 'arc': {
      const steps = 24;
      const xs = Array.from({ length: steps + 1 }, (_, i) => s.x + s.radius * Math.cos(((s.start + (s.delta * i) / steps) * Math.PI) / 180));
      return [Math.min(...xs), Math.max(...xs)];
    }
    case 'text':
      return [s.x, s.x + s.height * 0.7 * s.text.length];
    case 'symbol':
      return [s.x, s.x];
  }
}

export function markGroups(style: LineStyle): MarkGroup[] {
  const groups: { from: number; to: number; strokes: Stroke[] }[] = [];
  for (const stroke of style.decorations) {
    const [from, to] = reach(stroke);
    const near = groups.find((g) => from <= g.to + 1e-6 && to >= g.from - 1e-6 && Math.max(to, g.to) - Math.min(from, g.from) <= style.period * ONE_MARK);
    if (near) {
      near.from = Math.min(near.from, from);
      near.to = Math.max(near.to, to);
      near.strokes.push(stroke);
    } else groups.push({ from, to, strokes: [stroke] });
  }
  return groups.map((g) => ({ at: (g.from + g.to) / 2, strokes: g.strokes }));
}

/** The style's marks along a line; `scale` is the line's units to a millimeter of the style. */
export function placeMarks(pts: XY[], style: LineStyle, scale: number): PlacedMark[] {
  const period = style.period * scale;
  const groups = markGroups(style);
  if (!(period > 0) || !groups.length) return [];
  const runs: { a: XY; along: XY; angle: number; from: number; to: number }[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) continue;
    const along: XY = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    runs.push({ a, along, angle: (Math.atan2(along[1], along[0]) * 180) / Math.PI, from: total, to: total + length });
    total += length;
  }
  if (!runs.length || total / period > MOST_REPEATS) return [];

  const ends = style.decorations.map(reach);
  const first = Math.min(0, ...ends.map(([from]) => from)) * scale;
  const last = Math.max(...ends.map(([, to]) => to)) * scale;
  const slack = period * 1e-6;
  const out: PlacedMark[] = [];
  /** Put the start of a repeat `start` along the line, as the stretch `run` has it. */
  const put = (run: (typeof runs)[number], start: number, group?: number) =>
    out.push({ x: run.a[0] + run.along[0] * (start - run.from), y: run.a[1] + run.along[1] * (start - run.from), angle: run.angle, ...(group === undefined ? {} : { group }) });
  let r = 0;
  for (let start = 0; start + first <= total + slack; start += period) {
    while (r < runs.length - 1 && start + first > runs[r].to + slack) r++;
    if (start + first >= runs[r].from - slack && start + last <= runs[r].to + slack) {
      put(runs[r], start);
      continue;
    }
    groups.forEach((g, i) => {
      const at = start + g.at * scale;
      if (at < -slack || at > total + slack) return;
      let k = r;
      while (k < runs.length - 1 && at > runs[k].to + slack) k++;
      put(runs[k], start, i);
    });
  }
  // A line too short for any of its marks has one in its middle, so it still says what it is.
  if (!out.length) {
    const run = runs.find((x) => x.to >= total / 2)!;
    put(run, total / 2 - groups[0].at * scale, 0);
  }
  return out;
}
