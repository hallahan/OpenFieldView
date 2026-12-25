// What a drawing's model space comes to as lines, fills, text and points, on a made-up drawing.
import { describe, expect, it } from 'vitest';
import { madeUpDrawing } from '../fixture.js';
import { aci, modelSpace, plainText } from './model.js';

const lines = (m) => m.prims.filter((p) => p.k === 'line');
const texts = (m) => m.prims.filter((p) => p.k === 'text');
const near = (a, b, digits = 6) => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};

describe("a drawing's model space", () => {
  it('gives a line in its own coordinates, in its layer\'s color', () => {
    const m = modelSpace(madeUpDrawing({ layers: [{ name: 'C-ROAD', color: 1 }], entities: [{ type: 'line', layer: 'C-ROAD', a: [6001000, 2109000], b: [6001100, 2109050.5] }] }));
    expect(m.prims).toHaveLength(1);
    const [l] = lines(m);
    expect(l.d).toEqual([[[6001000, 2109000], [6001100, 2109050.5]]]);
    expect(l).toMatchObject({ layer: 'C-ROAD', color: '#ff0000', fg: false, src: 'LINE', closed: false });
    expect(m.stats.drawn).toEqual({ LINE: 1 });
    expect(m.layers.find((x) => x.name === 'C-ROAD')).toMatchObject({ color: '#ff0000', off: false });
  });

  it('marks color 7 as the one that is black on paper and white on a dark screen', () => {
    const m = modelSpace(madeUpDrawing({ layers: [{ name: 'NOTES', color: 7 }], entities: [{ type: 'line', layer: 'NOTES', a: [0, 0], b: [1, 1] }] }));
    expect(lines(m)[0].fg).toBe(true);
    expect(m.layers.find((x) => x.name === 'NOTES').fg).toBe(true);
  });

  it('leaves out what is on a layer that is off or frozen, and counts it', () => {
    const m = modelSpace(
      madeUpDrawing({
        layers: [{ name: 'ON', color: 3 }, { name: 'OFF', color: 3, off: true }, { name: 'FROZEN', color: 3, frozen: true }],
        entities: [
          { type: 'line', layer: 'ON', a: [0, 0], b: [1, 0] },
          { type: 'line', layer: 'OFF', a: [0, 1], b: [1, 1] },
          { type: 'line', layer: 'FROZEN', a: [0, 2], b: [1, 2] },
        ],
      }),
    );
    expect(lines(m).map((l) => l.layer)).toEqual(['ON']);
    expect(m.stats.hiddenLayer).toBe(2);
    expect(m.layers.filter((x) => x.off).map((x) => x.name).sort()).toEqual(['FROZEN', 'OFF']);
  });

  it('closes a closed polyline and keeps an open one open', () => {
    const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const m = modelSpace(madeUpDrawing({ entities: [{ type: 'polyline', points: square, closed: true }, { type: 'polyline', points: square }] }));
    const [closed, open] = lines(m);
    expect(closed.closed).toBe(true);
    expect(open.closed).toBe(false);
    expect(open.d[0]).toEqual(square);
    expect(closed.src).toBe('LWPOLYLINE');
  });

  it('follows a polyline\'s bulge around the arc', () => {
    // A half circle from (0,0) to (10,0), bulging to the right of the direction of travel: through (5,-5).
    const m = modelSpace(madeUpDrawing({ entities: [{ type: 'polyline', points: [[0, 0], [10, 0]], bulges: [1, 0] }] }));
    const pts = lines(m)[0].d[0];
    expect(pts.length).toBeGreaterThan(20);
    near(pts[0], [0, 0]);
    near(pts[pts.length - 1], [10, 0]);
    for (const [x, y] of pts) expect(Math.hypot(x - 5, y)).toBeCloseTo(5, 6);
    const middle = pts[Math.floor(pts.length / 2)];
    expect(Math.abs(middle[1])).toBeCloseTo(5, 1);
  });

  it('draws a circle and an arc as chords that stay close to them', () => {
    const m = modelSpace(
      madeUpDrawing({
        entities: [
          { type: 'circle', c: [100, 200], r: 2 },
          { type: 'arc', c: [0, 0], r: 1000, start: 0, end: Math.PI / 6 },
        ],
      }),
    );
    const [circle, arc] = lines(m);
    expect(circle.closed).toBe(true);
    expect(circle.d[0].length).toBeGreaterThanOrEqual(64);
    for (const [x, y] of circle.d[0]) expect(Math.hypot(x - 100, y - 200)).toBeCloseTo(2, 9);
    // A road curve of a thousand feet radius: the chords' middles are within a hundredth of a foot of it.
    const pts = arc.d[0];
    near(pts[0], [1000, 0]);
    near(pts[pts.length - 1], [1000 * Math.cos(Math.PI / 6), 500]);
    for (let i = 1; i < pts.length; i++) {
      const mid = [(pts[i][0] + pts[i - 1][0]) / 2, (pts[i][1] + pts[i - 1][1]) / 2];
      expect(1000 - Math.hypot(mid[0], mid[1])).toBeLessThan(0.0101);
    }
    expect(pts.length).toBeLessThan(200);
  });

  it('gives text its place, height, turn and words', () => {
    const m = modelSpace(
      madeUpDrawing({
        entities: [
          { type: 'text', at: [50, 60], height: 2.5, rotation: Math.PI / 2, text: 'EP' },
          { type: 'mtext', at: [10, 20], height: 0.5, attach: 5, text: '{\\fArial|b1;TOP OF CURB}\\PFL 101.25' },
        ],
      }),
    );
    const [t, mt] = texts(m);
    expect(t).toMatchObject({ text: 'EP', height: 2.5, h: 'left', v: 'bottom', src: 'TEXT' });
    near(t.at, [50, 60]);
    expect(t.rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(mt).toMatchObject({ text: 'TOP OF CURB\nFL 101.25', height: 0.5, h: 'center', v: 'middle', src: 'MTEXT' });
    near(mt.at, [10, 20]);
  });

  it('takes the formatting codes out of MTEXT', () => {
    expect(plainText('{\\fArial|b0|i0;N 12\\U+00B034\'}')).toBe("N 12°34'");
    expect(plainText('A\\PB')).toBe('A\nB');
    expect(plainText('\\A1;\\H0.8x;R=250.00')).toBe('R=250.00');
    expect(plainText('100%%d')).toBe('100°');
  });

  it('draws a block where it is inserted, turned and scaled, on the insert\'s layer for layer 0 parts', () => {
    const m = modelSpace(
      madeUpDrawing({
        layers: [{ name: 'V-TREE', color: 3 }],
        blocks: [{ name: 'TREE', entities: [{ type: 'line', layer: '0', a: [0, 0], b: [1, 0] }, { type: 'circle', layer: '0', c: [0, 0], r: 0.5 }] }],
        entities: [{ type: 'insert', layer: 'V-TREE', block: 'TREE', at: [100, 100], rotation: Math.PI / 2, scale: 4 }],
      }),
    );
    const [stem, crown] = lines(m);
    near(stem.d[0][0], [100, 100]);
    near(stem.d[0][1], [100, 104]);
    for (const [x, y] of crown.d[0]) expect(Math.hypot(x - 100, y - 100)).toBeCloseTo(2, 6);
    expect(stem).toMatchObject({ layer: 'V-TREE', color: '#00ff00', src: 'INSERT' });
    expect(m.stats.drawn.INSERT).toBe(1);
  });

  it('draws nothing for a COGO point with no picture of it in the drawing: the app draws the points', () => {
    const m = modelSpace(madeUpDrawing({ points: [{ number: 1, easting: 10, northing: 20, elevation: 5, rawDescription: 'CP' }], entities: [{ type: 'line', a: [0, 0], b: [1, 1] }] }));
    expect(m.prims.map((p) => p.src)).toEqual(['LINE']);
  });

  it('has nothing for an empty model space', () => {
    const m = modelSpace(madeUpDrawing({}));
    expect(m.prims).toEqual([]);
    expect(m.stats.hiddenLayer).toBe(0);
  });

  it('knows AutoCAD\'s color numbers', () => {
    expect(aci(1)).toEqual([255, 0, 0]);
    expect(aci(5)).toEqual([0, 0, 255]);
    // Color 7 as on paper; a primitive's `fg` says it is the one that turns white on a dark screen.
    expect(aci(7)).toEqual([0, 0, 0]);
  });
});
