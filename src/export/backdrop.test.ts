import { describe, expect, it } from 'vitest';
import { US_SURVEY_FEET } from '../properties';
import { layoutBackdrop, mercator, planToWorld, type Tie } from './backdrop';
import { layoutSheet } from './sheet';

const RAD = Math.PI / 180;
const EARTH = 6378137;
const [LON, LAT] = [-122.065, 37.906];

/**
 * A made-up job: places on the ground about a middle, with plan coordinates
 * as a state plane grid has them: in feet, far from zero, turned a little
 * off true north and not quite at ground scale.
 */
function tie(east: number, north: number): Tie {
  const lat = LAT + north / EARTH / RAD;
  const lon = LON + east / (EARTH * Math.cos(LAT * RAD)) / RAD;
  const [turn, k, foot] = [1.2 * RAD, 0.99994, 0.3048006096];
  const x = 6_100_000 + (k * (east * Math.cos(turn) - north * Math.sin(turn))) / foot;
  const y = 2_150_000 + (k * (east * Math.sin(turn) + north * Math.cos(turn))) / foot;
  return { x, y, lon, lat };
}

/** Metres on the ground between two places given as fractions of the world. */
const apart = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) * 2 * Math.PI * EARTH * Math.cos(LAT * RAD);

describe('where the imagery goes under a plan', () => {
  it('has the world as fractions, from its top left', () => {
    expect(mercator(0, 0)).toEqual([0.5, 0.5]);
    const [x, y] = mercator(-180, 85.0511287798);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(0, 9);
    // South is down.
    expect(mercator(0, -10)[1]).toBeGreaterThan(0.5);
  });

  it('is fitted from points that are on the plan and on the map', () => {
    const ties = [tie(-120, -80), tie(150, -60), tie(140, 110), tie(-90, 95), tie(10, 5)];
    const toWorld = planToWorld(ties)!;
    // A place that wasn't in the fit lands where the map has it, to a few centimetres.
    const other = tie(60, -40);
    expect(apart(toWorld(other.x, other.y), mercator(other.lon, other.lat))).toBeLessThan(0.05);
    // Also for a job strung along a road, where there is next to nothing across it to fit to.
    const road = planToWorld([tie(-400, 0), tie(-200, 1), tie(0, -1), tie(200, 0), tie(400, 1)])!;
    const beside = tie(0, 30);
    expect(apart(road(beside.x, beside.y), mercator(beside.lon, beside.lat))).toBeLessThan(0.1);
  });

  it('needs two places apart from each other', () => {
    expect(planToWorld([])).toBeUndefined();
    expect(planToWorld([tie(5, 5)])).toBeUndefined();
    expect(planToWorld([tie(5, 5), tie(5, 5)])).toBeUndefined();
    expect(planToWorld([tie(5, 5), tie(50, 5)])).toBeDefined();
  });
});

describe('the picture of the imagery', () => {
  // A letter sheet's drawing area, with the plan at 1 in = 40 ft and turned 25° left.
  const area = { x: 12.7, y: 40, w: 254, h: 160 };
  const middle = tie(0, 0);
  const k = 25.4 / 40;
  const [c, s] = [Math.cos(25 * RAD), Math.sin(25 * RAD)];
  const toSheet = (x: number, y: number): [number, number] => {
    const [dx, dy] = [x - middle.x, y - middle.y];
    return [area.x + area.w / 2 + (dx * c - dy * s) * k, area.y + area.h / 2 + (dx * s + dy * c) * k];
  };
  const toPlan = (x: number, y: number): [number, number] => {
    const [u, v] = [(x - area.x - area.w / 2) / k, (y - area.y - area.h / 2) / k];
    return [middle.x + u * c + v * s, middle.y - u * s + v * c];
  };
  const toWorld = planToWorld([tie(-100, -100), tie(100, -100), tie(100, 100), tie(-100, 100)])!;

  /** Where a place on the ground falls in the picture, going by the tiles and going by the sheet. */
  function bothWays(layout: ReturnType<typeof layoutBackdrop>, t: Tie, shift: [number, number] = [0, 0]) {
    const world = 256 * 2 ** layout.zoom;
    const [wx, wy] = mercator(t.lon, t.lat);
    // The place's pixel in the block of tiles, then through the transform.
    const [bx, by] = [(wx - shift[0]) * world - layout.tiles.x * 256, (wy - shift[1]) * world - layout.tiles.y * 256];
    const [a, b, cc, d, e, f] = layout.transform;
    const byTiles = [a * bx + cc * by + e, b * bx + d * by + f];
    const [sx, sy] = toSheet(t.x, t.y);
    const bySheet = [((sx - area.x) / area.w) * layout.width, ((area.y + area.h - sy) / area.h) * layout.height];
    return { byTiles, bySheet, block: [bx, by] };
  }

  it('puts every place where the plan draws it', () => {
    const layout = layoutBackdrop(area, toPlan, toWorld, { maxZoom: 21 });
    // 200 dots to the inch across a ten inch drawing area, where the imagery is that fine.
    expect(layout.width).toBe(2000);
    expect(layout.height).toBe(1260);
    for (const t of [tie(0, 0), tie(40, 25), tie(-55, 10), tie(20, -30)]) {
      const { byTiles, bySheet, block } = bothWays(layout, t);
      expect(Math.hypot(byTiles[0] - bySheet[0], byTiles[1] - bySheet[1])).toBeLessThan(0.3);
      // And the place is inside the tiles that are fetched.
      expect(block[0]).toBeGreaterThanOrEqual(0);
      expect(block[0]).toBeLessThan(layout.tiles.cols * 256);
      expect(block[1]).toBeGreaterThanOrEqual(0);
      expect(block[1]).toBeLessThan(layout.tiles.rows * 256);
    }
    // North is up the sheet, turned 25° left: a place to the north is higher in the picture and to the left.
    const [from, to] = [bothWays(layout, tie(0, 0)).byTiles, bothWays(layout, tie(0, 30)).byTiles];
    expect(to[1]).toBeLessThan(from[1]);
    expect(to[0]).toBeLessThan(from[0]);
  });

  it('turns with a plan that the sheet turned to fit', () => {
    // A job strung out to the north-north-east plots larger laid along the sheet.
    const ties = [tie(-122, -211), tie(-61, -106), tie(0, 0), tie(61, 106), tie(122, 211), tie(10, -5)];
    const plan = { unit: US_SURVEY_FEET, frame: 'grid' as const, lines: [], fitted: { count: 0, worst: 0 }, points: ties.map((t, index) => ({ index, name: String(index), code: '', x: t.x, y: t.y, color: '#000', onLine: false, layer: 'POINTS' })) };
    const sheet = layoutSheet(plan, { sheet: 'letter', title: 'Turned' });
    expect(Math.abs(sheet.rotation)).toBeGreaterThan(20);
    const world = planToWorld(ties)!;
    const layout = layoutBackdrop(sheet.area, sheet.toPlan, world, { maxZoom: 21 });
    const size = 256 * 2 ** layout.zoom;
    for (const t of ties) {
      const [wx, wy] = mercator(t.lon, t.lat);
      const [bx, by] = [wx * size - layout.tiles.x * 256, wy * size - layout.tiles.y * 256];
      const [a, b, c, d, e, f] = layout.transform;
      const [sx, sy] = sheet.toSheet(t.x, t.y);
      const want = [((sx - sheet.area.x) / sheet.area.w) * layout.width, ((sheet.area.y + sheet.area.h - sy) / sheet.area.h) * layout.height];
      expect(Math.hypot(a * bx + c * by + e - want[0], b * bx + d * by + f - want[1])).toBeLessThan(0.5);
    }
  });

  it('takes tiles about as fine as the sheet, and no finer than there are', () => {
    // At 1 in = 40 ft and 200 dots to the inch a dot is 6 cm of ground: finer than imagery comes.
    const fine = layoutBackdrop(area, toPlan, toWorld, { maxZoom: 21 });
    expect(fine.zoom).toBe(21);
    expect(fine.detail).toBeGreaterThanOrEqual(0.5);
    // With imagery only to zoom 17 the picture is made smaller, not blown up into a large file.
    const coarse = layoutBackdrop(area, toPlan, toWorld, { maxZoom: 17 });
    expect(coarse.zoom).toBe(17);
    expect(coarse.width).toBeLessThan(fine.width);
    expect(coarse.detail).toBeCloseTo(0.5, 1);
    const { byTiles, bySheet } = bothWays(coarse, tie(30, 30));
    expect(Math.hypot(byTiles[0] - bySheet[0], byTiles[1] - bySheet[1])).toBeLessThan(0.3);
  });

  it('keeps within what a phone can draw', () => {
    // A record of survey sheet's drawing area.
    const large = { x: 25.4, y: 60, w: 610, h: 370 };
    const layout = layoutBackdrop(large, toPlan, toWorld, { maxZoom: 21 });
    expect(layout.width * layout.height).toBeLessThanOrEqual(8_000_000 * 1.01);
    expect(layout.tiles.cols * layout.tiles.rows * 256 * 256).toBeLessThanOrEqual(12_000_000);
    expect(layout.width / layout.height).toBeCloseTo(610 / 370, 2);
  });

  it('moves with imagery that was dragged into line with the survey', () => {
    // Moved 3 m east: what is drawn at a place is the imagery from 3 m west of it.
    const shift: [number, number] = [3 / (2 * Math.PI * EARTH * Math.cos(LAT * RAD)), 0];
    const plain = layoutBackdrop(area, toPlan, toWorld);
    const moved = layoutBackdrop(area, toPlan, toWorld, { shift });
    const t = tie(10, 10);
    const { byTiles, bySheet } = bothWays(moved, t, shift);
    expect(Math.hypot(byTiles[0] - bySheet[0], byTiles[1] - bySheet[1])).toBeLessThan(0.3);
    // Without knowing of the move, the same place would be drawn somewhere else.
    const unaware = bothWays(plain, t, shift);
    expect(Math.hypot(unaware.byTiles[0] - unaware.bySheet[0], unaware.byTiles[1] - unaware.bySheet[1])).toBeGreaterThan(10);
  });
});
