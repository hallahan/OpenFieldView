import { describe, expect, it } from 'vitest';
import {
  buildSurface,
  colorPixels,
  contourInterval,
  contours,
  elevationAt,
  fillNearest,
  hillshade,
  localPlane,
  rasterize,
  surfaceArea,
  zRange,
  type BreaklineInput,
  type SurfaceVertex,
} from './surface';

/** A grid of shots on the plane z = 10 + 0.1x + 0.05y, `step` metres apart. */
function plane(n: number, step = 5): SurfaceVertex[] {
  const out: SurfaceVertex[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push({ x: i * step, y: j * step, z: 10 + 0.1 * i * step + 0.05 * j * step, id: `${i}-${j}` });
  return out;
}

describe('buildSurface', () => {
  it('triangulates a plane and interpolates on it', () => {
    const s = buildSurface(plane(5), []);
    expect(s.triangles.length / 3).toBe(32);
    expect(surfaceArea(s)).toBeCloseTo(400, 6);
    expect(zRange(s)).toEqual([10, 13]);
    expect(elevationAt(s, 7.3, 12.1)).toBeCloseTo(10 + 0.73 + 0.605, 9);
    expect(elevationAt(s, -1, 5)).toBeUndefined();
  });

  it('merges shots within the tolerance and reports them', () => {
    const pts = plane(3);
    pts.push({ x: 5.002, y: 5.001, z: 11.0, id: 'dup' });
    const s = buildSurface(pts, []);
    expect(s.vertices.length).toBe(9);
    expect(s.duplicates).toEqual([{ keep: '1-1', drop: 'dup', dz: expect.closeTo(11 - 10.75, 9) }]);
    // Each vertex knows which input shot it is.
    expect(s.source).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('keeps a breakline as TIN edges', () => {
    // A ridge along x = 5 that plain Delaunay would cut across.
    const v: SurfaceVertex[] = [
      { x: 0, y: 0, z: 0, id: 'a' },
      { x: 10, y: 0, z: 0, id: 'b' },
      { x: 10, y: 10, z: 0, id: 'c' },
      { x: 0, y: 10, z: 0, id: 'd' },
      { x: 5, y: 1, z: 2, id: 'r1' },
      { x: 5, y: 9, z: 2, id: 'r2' },
    ];
    const s = buildSurface(v, [{ id: 0, code: 'RIDGE', nodes: [4, 5] }], { maxEdge: 100 });
    expect(s.constrained).toEqual([[4, 5]]);
    // On the ridge the surface is at its height all along.
    expect(elevationAt(s, 5, 5)).toBeCloseTo(2, 9);
  });

  it('finds breaklines that cross and keeps the first', () => {
    const v: SurfaceVertex[] = [
      { x: 0, y: 0, z: 1, id: '1' },
      { x: 10, y: 10, z: 3, id: '2' },
      { x: 0, y: 10, z: 5, id: '3' },
      { x: 10, y: 0, z: 5, id: '4' },
    ];
    const lines: BreaklineInput[] = [
      { id: 7, code: 'EP', nodes: [0, 1] },
      { id: 8, code: 'DITCH', nodes: [2, 3] },
    ];
    const s = buildSurface(v, lines, { maxEdge: 100 });
    expect(s.crossings).toHaveLength(1);
    const c = s.crossings[0];
    expect([c.x, c.y]).toEqual([expect.closeTo(5, 9), expect.closeTo(5, 9)]);
    expect(c.a).toMatchObject({ line: 7, code: 'EP', from: '1', to: '2', z: expect.closeTo(2, 9) });
    expect(c.b).toMatchObject({ line: 8, code: 'DITCH', from: '3', to: '4', z: expect.closeTo(5, 9) });
    expect(c.dz).toBeCloseTo(3, 9);
    expect(s.constrained).toEqual([[0, 1]]);
    expect(s.skipped.map((k) => k.line)).toEqual([8]);
  });

  it('trims long edges off the outside rather than bridging a gap', () => {
    // Two patches of shots 60 m apart.
    const a = plane(3, 2);
    const b = plane(3, 2).map((p) => ({ ...p, x: p.x + 64, id: `b${p.id}` }));
    const s = buildSurface([...a, ...b], []);
    expect(surfaceArea(s)).toBeCloseTo(32, 6);
    expect(elevationAt(s, 30, 2)).toBeUndefined();
  });
});

describe('contours', () => {
  it('draws one line per level across a plane', () => {
    const s = buildSurface(plane(5), []);
    const c = contours(s, 0.5, 1, 5);
    // The lowest and highest levels only touch a corner shot.
    const inside = c.filter((l) => l.level > 10 && l.level < 13);
    expect(inside.map((l) => l.level)).toEqual([10.5, 11, 11.5, 12, 12.5]);
    expect(inside.filter((l) => l.index).map((l) => l.level)).toEqual([12.5]);
    // Every vertex of the 11 m contour is at 11 m on the surface.
    for (const [x, y] of c.find((l) => l.level === 11)!.coords) expect(10 + 0.1 * x + 0.05 * y).toBeCloseTo(11, 9);
  });

  it('works in feet', () => {
    const s = buildSurface(plane(5), []);
    const ft = 1200 / 3937;
    const c = contours(s, 1, ft);
    // 10 m to 13 m is 32.8 to 42.65 ft.
    expect(c[0].level).toBe(33);
    expect(c[c.length - 1].level).toBe(42);
  });

  it('picks an interval that gives at most 20 lines', () => {
    expect(contourInterval(1.5)).toBe(0.1);
    expect(contourInterval(7)).toBe(0.5);
    expect(contourInterval(6.95)).toBe(0.5);
    expect(contourInterval(150)).toBe(10);
  });
});

describe('rasters', () => {
  it('rasterizes the TIN and fills the margin from the nearest cell', () => {
    const s = buildSurface(plane(5), []);
    const g = rasterize(s, 1, 2);
    expect([g.cols, g.rows]).toEqual([25, 25]);
    const at = (row: number, col: number) => g.z[row * g.cols + col];
    expect(at(2 + 10, 2 + 10)).toBeCloseTo(10 + 0.1 * 10.5 + 0.05 * (20 - 10.5), 5);
    expect(at(0, 0)).toBeNaN();
    const filled = fillNearest(g);
    expect(filled.some((z) => Number.isNaN(z))).toBe(false);
    expect(filled[0]).toBeCloseTo(at(2, 2), 6);
  });

  it('shades and colours it', () => {
    const s = buildSurface(plane(5), []);
    const g = rasterize(s, 1);
    const shade = hillshade(g);
    expect(shade.length).toBe(g.cols * g.rows);
    expect(shade.every((v) => Number.isNaN(v) || (v >= 0 && v <= 1))).toBe(true);
    const px = colorPixels(g, [10, 13]);
    expect(px.length).toBe(g.cols * g.rows * 4);
    // Low ground is blue, high ground red.
    const low = ((g.rows - 2) * g.cols + 1) * 4;
    const high = (g.cols + g.cols - 2) * 4;
    expect(px[low + 2]).toBeGreaterThan(px[low]);
    expect(px[high]).toBeGreaterThan(px[high + 2]);
  });
});

describe('localPlane', () => {
  it('goes to metres and back', () => {
    const p = localPlane(-122.27, 37.58);
    const [x, y] = p.toXY(-122.2699, 37.5801);
    expect(x).toBeCloseTo(8.83, 1);
    expect(y).toBeCloseTo(11.1, 1);
    const [lon, lat] = p.toLonLat(x, y);
    expect(lon).toBeCloseTo(-122.2699, 10);
    expect(lat).toBeCloseTo(37.5801, 10);
  });
});
