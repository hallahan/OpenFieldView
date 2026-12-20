import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import type { JxlDocument, JxlPoint } from '../jxl';
import type { SketchFeature } from '../sketch';
import { buildPlan, SKETCH_LAYER, sketchLines, similarity } from './plan';
import { fileBase } from './ui';

// NAD83(2011) / California zone 3, in metres.
const ZONE3 = '+proj=lcc +lat_0=36.5 +lon_0=-120.5 +lat_1=38.4333333333333 +lat_2=37.0666666666667 +x_0=2000000 +y_0=500000 +ellps=GRS80 +units=m +no_defs';
const FOOT = 1200 / 3937;
const colors = { point: () => '#c2410c', line: (_code: string, color?: string) => color ?? '#1d4ed8' };

/** A point at metres east and north of a spot in the zone, with the grid coordinates the projection gives it. */
function shot(index: number, name: string, e: number, n: number, parts: { grid?: boolean; map?: boolean } = {}): JxlPoint {
  const [east0, north0] = [1860000, 620000];
  const [east, north] = [east0 + e, north0 + n];
  const [lon, lat] = proj4(ZONE3, 'WGS84', [east, north]);
  return {
    index,
    name,
    code: '',
    deleted: false,
    type: 'GNSS',
    coords: {
      ...(parts.grid === false ? {} : { north, east, elevation: 30 + index }),
      ...(parts.map === false ? {} : { lat, lon, mapLat: lat, mapLon: lon }),
    },
  } as unknown as JxlPoint;
}

const job = (points: JxlPoint[], distanceUnits = 'USSurveyFeet') => ({ points, crs: { distanceUnits }, job: {} }) as unknown as JxlDocument;

describe('similarity', () => {
  it('finds the shift, turn and scale between two planes', () => {
    const from: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 5],
      [0, 5],
    ];
    // Turned 30 degrees, 1.5 times the size, moved to (100, 200).
    const [c, s] = [Math.cos(Math.PI / 6) * 1.5, Math.sin(Math.PI / 6) * 1.5];
    const to = from.map(([x, y]) => [100 + c * x - s * y, 200 + s * x + c * y] as [number, number]);
    const fit = similarity(from, to)!;
    const [x, y] = fit(4, 3);
    expect(x).toBeCloseTo(100 + c * 4 - s * 3, 9);
    expect(y).toBeCloseTo(200 + s * 4 + c * 3, 9);
    expect(similarity([[1, 1]], [[2, 2]])).toBeUndefined();
  });
});

describe('a job as a plan', () => {
  it('puts points at the grid coordinates the job stores, in its own unit', () => {
    const plan = buildPlan(job([shot(0, 'A', 0, 0), shot(1, 'B', 30.48006096, 15.24003048)]), undefined, undefined, colors);
    expect(plan.frame).toBe('grid');
    expect(plan.unit.label).toBe('sft');
    expect(plan.points.map((p) => p.name)).toEqual(['A', 'B']);
    // 30.48006096 m is 100 US survey feet.
    expect(plan.points[1].x - plan.points[0].x).toBeCloseTo(100, 6);
    expect(plan.points[1].y - plan.points[0].y).toBeCloseTo(50, 6);
    expect(plan.points[0].x).toBeCloseTo(1860000 / FOOT, 4);
    expect(plan.points[0].z).toBeCloseTo(30 / FOOT, 6);
    expect(plan.fitted).toEqual({ count: 0, worst: 0 });
  });

  it('draws a job in assumed coordinates that nobody has put on the map', () => {
    const points = [shot(0, '1', 0, 0, { map: false }), shot(1, '2', 50, 20, { map: false })];
    const plan = buildPlan(job(points, 'Metres'), undefined, undefined, colors);
    expect(plan.frame).toBe('grid');
    expect(plan.points).toHaveLength(2);
    expect(plan.points[1].x - plan.points[0].x).toBeCloseTo(50, 9);
  });

  it('uses a flat plane about the middle when the job has no grid coordinates', () => {
    const points = [shot(0, '1', 0, 0, { grid: false }), shot(1, '2', 100, 0, { grid: false })];
    const plan = buildPlan(job(points, 'Metres'), undefined, undefined, colors);
    expect(plan.frame).toBe('plane');
    expect(plan.points[0].x).toBeCloseTo(-plan.points[1].x, 6);
    // 100 m along the grid is 100 m on the ground to within the grid scale factor.
    expect(Math.hypot(plan.points[1].x - plan.points[0].x, plan.points[1].y - plan.points[0].y)).toBeCloseTo(100, 1);
  });

  it('leaves out deleted points and points with no position at all', () => {
    const gone = { ...shot(1, 'gone', 5, 5), deleted: true } as JxlPoint;
    const nowhere = shot(2, 'nowhere', 9, 9, { grid: false, map: false });
    const plan = buildPlan(job([shot(0, 'A', 0, 0), gone, nowhere, shot(3, 'B', 40, 0)]), undefined, undefined, colors);
    expect(plan.points.map((p) => p.name)).toEqual(['A', 'B']);
  });

  // A site 300 m across, and one shot on it that has a latitude and longitude but no grid coordinates.
  const site = () => {
    const points: JxlPoint[] = [];
    for (let i = 0; i < 20; i++) points.push(shot(i, String(100 + i), (i % 5) * 75, Math.floor(i / 5) * 100));
    points.push(shot(20, 'LL', 140, 170, { grid: false }));
    return points;
  };
  const truth = [1860140 / FOOT, 620170 / FOOT];

  it('places a point that has only a latitude and longitude from the points that have both', () => {
    const plan = buildPlan(job(site()), undefined, undefined, colors);
    const ll = plan.points.find((p) => p.name === 'LL')!;
    expect(plan.fitted.count).toBe(1);
    // Within a hundredth of a foot of where the projection puts it.
    expect(Math.hypot(ll.x - truth[0], ll.y - truth[1])).toBeLessThan(0.01);
    expect(plan.fitted.worst).toBeLessThan(0.01);
  });

  it('is not thrown off by a base station miles away', () => {
    const points = site();
    points.push(shot(21, 'BASE', 14000, 19000));
    const plan = buildPlan(job(points), undefined, undefined, colors);
    const ll = plan.points.find((p) => p.name === 'LL')!;
    expect(Math.hypot(ll.x - truth[0], ll.y - truth[1])).toBeLessThan(0.02);
    // The base itself is still at its stored coordinates.
    const base = plan.points.find((p) => p.name === 'BASE')!;
    expect(base.x).toBeCloseTo(1874000 / FOOT, 4);
  });
});

describe('what was drawn on the map, on a plan', () => {
  const feet: Parameters<typeof sketchLines>[1] = { unit: { label: 'sft', metres: FOOT }, frame: 'grid' };
  const drawn = (f: Partial<SketchFeature>): SketchFeature => ({ id: 'a', kind: 'line', frame: 'grid', coords: [], ...f }) as SketchFeature;

  it('draws a line in the plan\'s unit on its own layer, in its colour and under its name', () => {
    const [line] = sketchLines([drawn({ coords: [[1860000, 620000], [1860030.48, 620000]], label: 'Fence to stay', color: '#2f9e44' })], feet);
    expect(line.layer).toBe(SKETCH_LAYER);
    expect(line.description).toBe('Fence to stay');
    expect(line.color).toBe('#2f9e44');
    expect(line.polygon).toBe(false);
    expect(line.pts).toHaveLength(2);
    expect(line.pts[0][0]).toBeCloseTo(1860000 / FOOT, 6);
    expect(line.pts[1][0] - line.pts[0][0]).toBeCloseTo(30.48 / FOOT, 6);
  });

  it('closes a polygon and draws a circle as a ring of its radius', () => {
    const [area, circle] = sketchLines(
      [
        drawn({ kind: 'polygon', coords: [[0, 0], [10, 0], [10, 10]] }),
        drawn({ id: 'b', kind: 'circle', coords: [[100, 200]], radius: 5 }),
      ],
      { ...feet, unit: { label: 'm', metres: 1 } },
    );
    expect(area.polygon).toBe(true);
    expect(area.pts[area.pts.length - 1]).toEqual(area.pts[0]);
    expect(circle.polygon).toBe(true);
    expect(circle.pts.length).toBeGreaterThan(32);
    for (const [x, y] of circle.pts) expect(Math.hypot(x - 100, y - 200)).toBeCloseTo(5, 6);
  });

  it('leaves out notes, single points, and anything drawn in latitude and longitude', () => {
    const things = [
      drawn({ kind: 'point', coords: [[5, 5]] }),
      drawn({ kind: 'text', coords: [[5, 5]], label: 'Park here' }),
      drawn({ frame: 'map', coords: [[-121.5, 38.5], [-121.4, 38.5]] }),
    ];
    expect(sketchLines(things, feet)).toEqual([]);
  });

  it('draws nothing on a plan that has no grid to put it on', () => {
    const line = drawn({ coords: [[0, 0], [10, 0]] });
    expect(sketchLines([line], { ...feet, frame: 'plane' })).toEqual([]);
  });
});

describe('naming the file', () => {
  it("uses the job's file name without its extension or characters a file system refuses", () => {
    expect(fileBase('Guardrail topo.job')).toBe('Guardrail topo');
    expect(fileBase('12-345 A/B: day 2?.jxl')).toBe('12-345 A B day 2');
    expect(fileBase('.jxl')).toBe('plan');
    expect(fileBase('Control 12-19.CSV')).toBe('Control 12-19');
  });
});
