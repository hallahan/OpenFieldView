// A polyline's width and a hatch's pattern, drawn as AutoCAD draws them.
import { describe, expect, it } from 'vitest';
import { patternStrokes, wideFaces } from './model.js';

const xy = (x, y) => ({ x, y });
const square = (x0, y0, x1, y1) => [xy(x0, y0), xy(x1, y0), xy(x1, y1), xy(x0, y1)];
const close = (a, b) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};

describe('a polyline with width', () => {
  it('is nothing to fill when it has no width', () => {
    expect(wideFaces({ pts: [xy(0, 0), xy(10, 0)], bulges: [], closed: false, width: 0, widths: [] })).toBeNull();
  });

  it('is a band as wide as it, centered on its line', () => {
    const { faces, thin } = wideFaces({ pts: [xy(6151300, 1935180), xy(6151310, 1935180)], bulges: [], closed: false, width: 1, widths: [] });
    expect(thin).toEqual([]);
    expect(faces).toHaveLength(1);
    [xy(6151300, 1935180.5), xy(6151310, 1935180.5), xy(6151310, 1935179.5), xy(6151300, 1935179.5)].forEach((p, i) => close(faces[0][i], p));
  });

  it('is mitered on the outside of a bend', () => {
    // east 10, then north 10: a left turn, so the outside is the southeast corner
    const { faces } = wideFaces({ pts: [xy(0, 0), xy(10, 0), xy(10, 10)], bulges: [], closed: false, width: 2, widths: [] });
    expect(faces).toHaveLength(3);
    const wedge = faces[2];
    expect(wedge).toHaveLength(4);
    close(wedge[2], xy(11, -1));
  });

  it('narrows from one width to the next along a stretch, as an arrowhead does', () => {
    const { faces } = wideFaces({ pts: [xy(0, 0), xy(3, 0)], bulges: [], closed: false, width: 0, widths: [[1, 0]] });
    close(faces[0][0], xy(0, 0.5));
    close(faces[0][1], xy(3, 0));
    close(faces[0][3], xy(0, -0.5));
  });

  it('takes a stretch of no width as a thin line', () => {
    const { faces, thin } = wideFaces({ pts: [xy(0, 0), xy(5, 0), xy(10, 0)], bulges: [], closed: false, width: 0, widths: [[0.5, 0.5], [0, 0]] });
    expect(faces).toHaveLength(1);
    expect(thin).toHaveLength(1);
    close(thin[0][0], xy(5, 0));
    close(thin[0][1], xy(10, 0));
  });

  it('follows an arc in chords, each as wide as the arc', () => {
    // a half circle of radius 5 from (0, 0) to (10, 0)
    const { faces } = wideFaces({ pts: [xy(0, 0), xy(10, 0)], bulges: [1], closed: false, width: 1, widths: [] });
    expect(faces.length).toBeGreaterThan(8);
    // the chords stand off the arc by under a hundredth
    for (const f of faces) for (const p of f) expect(Math.hypot(p.x - 5, p.y)).toBeLessThan(5.51);
  });
});

describe("a hatch's pattern", () => {
  // ANSI31: lines at 45°, an eighth of an inch apart, here scaled to 1 apart
  const ansi31 = { angle: Math.PI / 4, base: xy(0, 0), off: xy(-Math.SQRT1_2, Math.SQRT1_2), dashes: [] };

  it('is its lines across the hatch, each cut where it leaves', () => {
    const strokes = patternStrokes([square(0, 0, 10, 10)], [ansi31]);
    // one apart across the diagonal: 15 of them cross the square
    expect(strokes.length).toBe(15);
    for (const [a, b] of strokes) {
      for (const [x, y] of [a, b]) {
        expect(x).toBeGreaterThanOrEqual(-1e-9);
        expect(x).toBeLessThanOrEqual(10 + 1e-9);
        expect(y).toBeGreaterThanOrEqual(-1e-9);
        expect(y).toBeLessThanOrEqual(10 + 1e-9);
      }
      expect(b[0] - b[1]).toBeCloseTo(a[0] - a[1], 9);
    }
  });

  it('keeps clear of an island inside the hatch', () => {
    const strokes = patternStrokes([square(0, 0, 10, 10), square(4, 4, 6, 6)], [ansi31]);
    for (const [a, b] of strokes) {
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      expect(mx > 4 && mx < 6 && my > 4 && my < 6).toBe(false);
    }
  });

  it('is dashed by its dash list, from the line’s base point', () => {
    const strokes = patternStrokes([square(0, 0.5, 10, 1.5)], [{ angle: 0, base: xy(0, 0), off: xy(0, 1), dashes: [1, -1] }]);
    // the one line at y = 1: dashes 0–1, 2–3, 4–5, 6–7, 8–9
    expect(strokes.map(([a, b]) => [a[0], b[0]])).toEqual([[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]]);
    expect(strokes.every(([a, b]) => a[1] === 1 && b[1] === 1)).toBe(true);
  });

  it('is left as a light fill when it would take too many strokes', () => {
    expect(patternStrokes([square(0, 0, 10, 10)], [ansi31], 5)).toBeNull();
  });
});
