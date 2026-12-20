import { describe, expect, it } from 'vitest';
import { buildSurface, nearestFill, rasterize } from './surface';
import { median, putTerrarium, sampleTile, terrariumHeights, tileAt, TILE } from './worldheight';

describe('heights from the open terrain tiles', () => {
  it('reads and writes Terrarium pixels', () => {
    const px = new Uint8ClampedArray(3 * 4);
    putTerrarium(px, 0, 0);
    putTerrarium(px, 1, 571.25);
    putTerrarium(px, 2, -4210.5);
    expect([...px.slice(0, 4)]).toEqual([128, 0, 0, 255]);
    const h = terrariumHeights(px);
    expect(h[0]).toBe(0);
    expect(h[1]).toBeCloseTo(571.25, 3);
    expect(h[2]).toBeCloseTo(-4210.5, 3);
  });

  it('samples between pixels and stops at the edge', () => {
    const heights = new Float32Array(TILE * TILE);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) heights[y * TILE + x] = x + 1000 * y;
    expect(sampleTile(heights, 10, 20)).toBe(20010);
    expect(sampleTile(heights, 10.5, 20.25)).toBeCloseTo(20260.5, 6);
    expect(sampleTile(heights, -3, 300)).toBe(255000);
  });

  it('finds the tile and pixel of a place', () => {
    // Null Island is the corner of four tiles.
    const t = tileAt(0.0001, -0.0001, 1);
    expect([t.x, t.y]).toEqual([1, 1]);
    expect(t.px).toBeCloseTo(-0.5, 1);
    // Walnut Creek, California, at the finest zoom: the usual tile formula
    // (x from longitude, y from ln(tan φ + sec φ)) gives 2636.686 / 6325.187.
    const w = tileAt(-122.065, 37.9063, 14);
    expect([w.x, w.y]).toEqual([2636, 6325]);
    expect(w.px).toBeCloseTo(0.686222 * TILE - 0.5, 2);
    expect(w.py).toBeCloseTo(0.186522 * TILE - 0.5, 2);
  });

  it('takes the median', () => {
    expect(median([])).toBeUndefined();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 100])).toBe(3.5);
  });
});

describe('how far the margin is from the surface', () => {
  it('is 0 on the TIN and counts cells beyond it', () => {
    const pts = [
      { x: 0, y: 0, z: 10, id: 'a' },
      { x: 10, y: 0, z: 10, id: 'b' },
      { x: 10, y: 10, z: 10, id: 'c' },
      { x: 0, y: 10, z: 10, id: 'd' },
    ];
    const g = rasterize(buildSurface(pts, []), 1, 3);
    const { z, dist } = nearestFill(g);
    const at = (row: number, col: number) => dist[row * g.cols + col];
    expect(at(8, 8)).toBe(0);
    expect(at(0, 8)).toBe(3);
    expect(at(0, 0)).toBeCloseTo(Math.hypot(3, 3), 6);
    expect(z.every((v) => v === 10)).toBe(true);
  });
});
