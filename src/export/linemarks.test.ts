import { describe, expect, it } from 'vitest';
import type { LineStyle, Stroke } from '../fxl';
import { markGroups, placeMarks, type PlacedMark } from './linemarks';

const line = (...points: [number, number][]): Stroke => ({ kind: 'line', points });
const style = (period: number, decorations: Stroke[]): LineStyle => ({ name: 'S', period, base: 'solid', decorations });
/** A cross in the middle of every 5 mm. */
const fence = style(5, [line([2.2, -0.4], [2.8, 0.4]), line([2.2, 0.4], [2.8, -0.4])]);
/** Two scallops end to end, the whole of every 4 mm. */
const hedge = style(4, [
  { kind: 'arc', x: 1, y: 0, radius: 1, start: 180, delta: -180 },
  { kind: 'arc', x: 3, y: 0, radius: 1, start: 180, delta: -180 },
]);

/** Where the middle of a placed mark is. */
const middle = (s: LineStyle, m: PlacedMark, scale = 1): [number, number] => {
  const at = markGroups(s)[m.group ?? 0].at * scale;
  const r = (m.angle * Math.PI) / 180;
  return [m.x + Math.cos(r) * at, m.y + Math.sin(r) * at].map((v) => Math.round(v * 1000) / 1000 + 0) as [number, number];
};

describe('the marks of a line style', () => {
  it('hang together when they cross, and not when they run on', () => {
    expect(markGroups(fence).map((g) => [g.at, g.strokes.length])).toEqual([[2.5, 2]]);
    expect(markGroups(hedge).map((g) => g.at)).toEqual([1, 3]);
  });

  it('are put down a whole repeat at a time along a straight line', () => {
    expect(placeMarks([[0, 0], [15, 0]], fence, 1)).toEqual([0, 5, 10].map((x) => ({ x, y: 0, angle: 0 })));
    expect(placeMarks([[0, 0], [0, 80]], hedge, 10)).toEqual([{ x: 0, y: 0, angle: 90 }, { x: 0, y: 40, angle: 90 }]);
  });

  it('stay on the line where it turns a corner', () => {
    // The second cross falls at 7.5 along, half a millimeter past the corner.
    const corner = placeMarks([[0, 0], [7, 0], [7, 8]], fence, 1);
    expect(corner.map((m) => middle(fence, m))).toEqual([[2.5, 0], [7, 0.5], [7, 5.5]]);
    // The corner is between two scallops: each goes with its own side.
    const scallops = placeMarks([[0, 0], [2, 0], [2, 2]], hedge, 1);
    expect(scallops.map((m) => [m.group, m.angle])).toEqual([[0, 0], [1, 90]]);
    expect(scallops.map((m) => middle(hedge, m))).toEqual([[1, 0], [2, 1]]);
  });

  it('stop at the end of the line, and a short line still has one', () => {
    expect(placeMarks([[0, 0], [6, 0]], fence, 1)).toHaveLength(1);
    const short = placeMarks([[0, 0], [2, 0]], fence, 1);
    expect(short.map((m) => middle(fence, m))).toEqual([[1, 0]]);
    expect(placeMarks([[0, 0], [0, 0]], fence, 1)).toEqual([]);
    expect(placeMarks([[0, 0], [20000, 0]], fence, 1)).toEqual([]);
  });
});
