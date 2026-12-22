import type { LineString, Point, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  addFeature,
  alongLine,
  areaOf,
  azimuth,
  circleRing,
  distance,
  History,
  insertVertex,
  isSketchFile,
  labelPos,
  lengthOf,
  metersPerDegree,
  moveFeature,
  moveVertex,
  offset,
  outline,
  parseSketch,
  rectangle,
  removeFeature,
  removeVertex,
  replaceFeature,
  reverse,
  serializeSketch,
  sketchGeoJson,
  type Pos,
  type Sketch,
  type SketchFeature,
} from './sketch';

const line = (coords: Pos[], extra: Partial<SketchFeature> = {}): SketchFeature => ({ id: 'l1', kind: 'line', frame: 'grid', coords, ...extra });
const polygon = (coords: Pos[], extra: Partial<SketchFeature> = {}): SketchFeature => ({ id: 'p1', kind: 'polygon', frame: 'grid', coords, ...extra });

describe('measuring a sketch', () => {
  it('measures on the grid in meters', () => {
    expect(distance('grid', [100, 200], [103, 204])).toBeCloseTo(5, 12);
    expect(azimuth('grid', [0, 0], [10, 10])).toBeCloseTo(45, 10);
    expect(azimuth('grid', [0, 0], [-10, 0])).toBeCloseTo(270, 10);
    expect(lengthOf(line([[0, 0], [30, 0], [30, 40]]))).toBeCloseTo(70, 12);
    const square = polygon(rectangle([10, 10], [110, 60]));
    expect(lengthOf(square)).toBeCloseTo(300, 12);
    expect(areaOf(square)).toBeCloseTo(5000, 9);
    // The same square the other way around is the same size.
    expect(areaOf(reverse(square))).toBeCloseTo(5000, 9);
  });

  it('measures on the bare map in meters on the ground', () => {
    const [east, north] = metersPerDegree(38);
    // A degree of latitude is about 111 km anywhere; a degree of longitude shrinks with latitude.
    expect(north).toBeGreaterThan(110900);
    expect(north).toBeLessThan(111100);
    expect(east).toBeCloseTo(111320 * Math.cos((38 * Math.PI) / 180), -3);
    const a: Pos = [-122.06, 37.9];
    const b = offset('map', a, 300, 400);
    expect(distance('map', a, b)).toBeCloseTo(500, 2);
    expect(azimuth('map', a, b)).toBeCloseTo(36.87, 1);
    const lot: SketchFeature = { id: 'm', kind: 'polygon', frame: 'map', coords: [a, offset('map', a, 100, 0), offset('map', a, 100, 50), offset('map', a, 0, 50)] };
    expect(areaOf(lot)).toBeCloseTo(5000, 0);
    expect(lengthOf(lot)).toBeCloseTo(300, 1);
  });

  it('a circle is its radius: round, area and a ring that starts due north and goes clockwise', () => {
    const c: SketchFeature = { id: 'c', kind: 'circle', frame: 'grid', coords: [[1000, 2000]], radius: 25 };
    expect(lengthOf(c)).toBeCloseTo(2 * Math.PI * 25, 12);
    expect(areaOf(c)).toBeCloseTo(Math.PI * 625, 9);
    const ring = circleRing('grid', [1000, 2000], 25, 8);
    expect(ring).toHaveLength(8);
    expect(ring[0][0]).toBeCloseTo(1000, 9);
    expect(ring[0][1]).toBeCloseTo(2025, 9);
    expect(ring[2][0]).toBeCloseTo(1025, 9);
    expect(ring[2][1]).toBeCloseTo(2000, 9);
    for (const p of outline(c)) expect(distance('grid', [1000, 2000], p)).toBeCloseTo(25, 9);
  });

  it('puts a label in the middle of a line and of a shape', () => {
    expect(labelPos(line([[0, 0], [100, 0], [100, 100]]))).toEqual([100, 0]);
    expect(alongLine(line([[0, 0], [100, 0]]), 25)).toEqual([25, 0]);
    expect(alongLine(line([[0, 0], [100, 0]]), 500)).toEqual([100, 0]);
    const mid = labelPos(polygon(rectangle([0, 0], [40, 20])));
    expect(mid[0]).toBeCloseTo(20, 12);
    expect(mid[1]).toBeCloseTo(10, 12);
  });
});

describe('changing a sketch', () => {
  const l = line([[0, 0], [10, 0], [10, 10]]);

  it('reverses a line end for end, and a polygon about its first corner', () => {
    expect(reverse(l).coords).toEqual([[10, 10], [10, 0], [0, 0]]);
    expect(l.coords[0]).toEqual([0, 0]);
    const p = polygon([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(reverse(p).coords).toEqual([[0, 0], [0, 10], [10, 10], [10, 0]]);
    expect(reverse(reverse(p)).coords).toEqual(p.coords);
    const point: SketchFeature = { id: 'x', kind: 'point', frame: 'grid', coords: [[1, 2]] };
    expect(reverse(point)).toBe(point);
  });

  it('moves, adds and takes out vertices without touching the feature it was given', () => {
    expect(moveVertex(l, 1, [20, 5]).coords).toEqual([[0, 0], [20, 5], [10, 10]]);
    expect(insertVertex(l, 1, [5, 0]).coords).toEqual([[0, 0], [5, 0], [10, 0], [10, 10]]);
    expect(insertVertex(l, 3, [10, 20]).coords).toEqual([[0, 0], [10, 0], [10, 10], [10, 20]]);
    expect(removeVertex(l, 1)!.coords).toEqual([[0, 0], [10, 10]]);
    expect(l.coords).toHaveLength(3);
  });

  it("won't take a vertex from a line of two points or a polygon of three corners", () => {
    expect(removeVertex(line([[0, 0], [1, 1]]), 0)).toBeUndefined();
    expect(removeVertex(polygon([[0, 0], [1, 0], [1, 1]]), 2)).toBeUndefined();
  });

  it('moves a whole feature by the step from one position to another', () => {
    expect(moveFeature(l, [10, 0], [15, -5]).coords).toEqual([[5, -5], [15, -5], [15, 5]]);
  });

  it('adds, replaces and removes features', () => {
    let s: Sketch = { features: [] };
    s = addFeature(s, l);
    s = addFeature(s, polygon([[0, 0], [1, 0], [1, 1]]));
    expect(s.features.map((f) => f.id)).toEqual(['l1', 'p1']);
    s = replaceFeature(s, { ...l, label: 'Fence' });
    expect(s.features[0].label).toBe('Fence');
    s = removeFeature(s, 'l1');
    expect(s.features.map((f) => f.id)).toEqual(['p1']);
  });

  it('steps back and forward', () => {
    const h = new History();
    const a: Sketch = { features: [] };
    const b = addFeature(a, l);
    h.record(a);
    const c = removeFeature(b, 'l1');
    h.record(b);
    expect(h.canUndo).toBe(true);
    expect(h.undo(c)).toBe(b);
    expect(h.undo(b)).toBe(a);
    expect(h.undo(a)).toBeUndefined();
    expect(h.redo(a)).toBe(b);
    expect(h.redo(b)).toBe(c);
    expect(h.canRedo).toBe(false);
    // A new change after stepping back drops the steps forward.
    h.undo(c);
    h.record(b);
    expect(h.canRedo).toBe(false);
  });
});

describe('the sketch file', () => {
  const sketch: Sketch = {
    features: [
      line([[1830000.12345678, 650000.5], [1830100, 650050]], { label: 'Limit of work', color: '#1c7ed6' }),
      polygon(rectangle([0, 0], [10, 10])),
      { id: 'c1', kind: 'circle', frame: 'grid', coords: [[5, 5]], radius: 2.5 },
      { id: 't1', kind: 'text', frame: 'map', coords: [[-122.061234567891, 37.901234567891]], label: 'Gate code 4411' },
      { id: 'pt', kind: 'point', frame: 'map', coords: [[-122.06, 37.9]] },
      { id: 'pin', kind: 'pin', frame: 'grid', coords: [[1830050, 650020]], label: 'Park here', color: '#1c7ed6' },
    ],
  };

  it('goes to a file and back', () => {
    const text = serializeSketch(sketch, { system: 'NAD83(2011) / California zone 3' });
    expect(JSON.parse(text)).toMatchObject({ openfieldview: 'sketch', version: 1, system: 'NAD83(2011) / California zone 3' });
    const back = parseSketch(text);
    expect(back.features.map((f) => [f.id, f.kind, f.frame])).toEqual(sketch.features.map((f) => [f.id, f.kind, f.frame]));
    // Grid positions keep a tenth of a millimeter, map positions about that on the ground.
    expect(back.features[0].coords[0][0]).toBeCloseTo(1830000.1235, 4);
    expect(back.features[0]).toMatchObject({ label: 'Limit of work', color: '#1c7ed6' });
    expect(back.features[2].radius).toBe(2.5);
    expect(back.features[3].coords[0][0]).toBeCloseTo(-122.061234568, 9);
    expect(back.features[5]).toEqual(sketch.features[5]);
  });

  it('is known by its name', () => {
    expect(isSketchFile('Sketch.sketch.json')).toBe(true);
    expect(isSketchFile('LIMITS.SKETCH.JSON')).toBe(true);
    expect(isSketchFile('package.json')).toBe(false);
    expect(isSketchFile('sketch.json.txt')).toBe(false);
  });

  it("says so when a file isn't a sketch", () => {
    expect(() => parseSketch('not json')).toThrow(/isn't a sketch/);
    expect(() => parseSketch('{"type":"FeatureCollection","features":[]}')).toThrow(/isn't a sketch/);
    expect(() => parseSketch('{"openfieldview":"sketch","version":2,"features":[]}')).toThrow(/newer/);
  });

  it('drops what makes no sense and keeps the rest', () => {
    const text = JSON.stringify({
      openfieldview: 'sketch',
      version: 1,
      features: [
        { id: 'ok', kind: 'line', frame: 'grid', coords: [[0, 0], [1, 1]], color: 'red', label: '   ' },
        { id: 'ok', kind: 'line', frame: 'grid', coords: [[0, 0], [2, 2]] },
        { id: 'short', kind: 'line', frame: 'grid', coords: [[0, 0]] },
        { id: 'nan', kind: 'polygon', frame: 'grid', coords: [[0, 0], [1, 'x'], [1, 1]] },
        { id: 'far', kind: 'point', frame: 'map', coords: [[500, 0]] },
        { id: 'r0', kind: 'circle', frame: 'grid', coords: [[0, 0]], radius: 0 },
        { id: 'silent', kind: 'text', frame: 'grid', coords: [[0, 0]] },
        { id: 'odd', kind: 'spline', frame: 'grid', coords: [[0, 0], [1, 1]] },
        { id: 'where', kind: 'point', frame: 'moon', coords: [[0, 0]] },
        { id: '<script>', kind: 'point', frame: 'grid', coords: [[3, 4], [5, 6]], label: 'x'.repeat(900) },
        { id: 'pin2', kind: 'pin', frame: 'map', coords: [[-122.06, 37.9], [-122.07, 37.9]] },
        null,
      ],
    });
    const s = parseSketch(text);
    expect(s.features).toHaveLength(4);
    expect(s.features[0]).toEqual({ id: 'ok', kind: 'line', frame: 'grid', coords: [[0, 0], [1, 1]] });
    // The same id twice: the second gets one of its own.
    expect(s.features[1].id).not.toBe('ok');
    expect(s.features[2].id).toMatch(/^[\w-]+$/);
    expect(s.features[2].coords).toEqual([[3, 4]]);
    expect(s.features[2].label).toHaveLength(500);
    // A pin with no label is still a pin, at one place.
    expect(s.features[3]).toEqual({ id: 'pin2', kind: 'pin', frame: 'map', coords: [[-122.06, 37.9]] });
  });
});

describe('a sketch on the map', () => {
  // Grid meters to a made-up map: a hundred-thousandth of a degree a meter.
  const place = (frame: 'grid' | 'map', [x, y]: Pos): [number, number] | undefined => (frame === 'map' ? [x, y] : x < 0 ? undefined : [x / 1e5, y / 1e5]);

  it('draws lines, shapes, dots, pins and labels', () => {
    const sketch: Sketch = {
      features: [
        line([[0, 0], [100, 0]], { label: 'Limit of work' }),
        polygon(rectangle([0, 0], [10, 10]), { color: '#2f9e44' }),
        { id: 'c1', kind: 'circle', frame: 'grid', coords: [[50, 50]], radius: 5 },
        { id: 'pt', kind: 'point', frame: 'map', coords: [[-122.06, 37.9]], label: 'Gate' },
        { id: 't1', kind: 'text', frame: 'map', coords: [[-122.07, 37.91]], label: 'Gate code 4411' },
        { id: 'pin', kind: 'pin', frame: 'grid', coords: [[200, 300]], label: 'Park here', color: '#1c7ed6' },
      ],
    };
    const { data, unplaced } = sketchGeoJson(sketch, place, 'own');
    expect(unplaced).toBe(0);
    const of = (id: string, draw: string) => data.features.find((f) => f.properties!.id === id && f.properties!.draw === draw);
    expect((of('l1', 'line')!.geometry as LineString).coordinates).toEqual([[0, 0], [0.001, 0]]);
    expect((of('l1', 'label')!.geometry as Point).coordinates).toEqual([0.0005, 0]);
    expect(of('l1', 'label')!.properties).toMatchObject({ label: 'Limit of work', color: '#d6336c', layer: 'own' });
    const ring = (of('p1', 'area')!.geometry as Polygon).coordinates[0];
    expect(ring).toHaveLength(5);
    expect(ring[4]).toEqual(ring[0]);
    expect(of('p1', 'area')!.properties!.color).toBe('#2f9e44');
    expect((of('c1', 'area')!.geometry as Polygon).coordinates[0].length).toBeGreaterThan(60);
    expect(of('pt', 'dot')).toBeTruthy();
    expect(of('pt', 'label')).toBeTruthy();
    // A note is its words and nothing else.
    expect(of('t1', 'dot')).toBeUndefined();
    expect(of('t1', 'label')!.properties!.label).toBe('Gate code 4411');
    // A pin stands on its place, its label beside it.
    expect((of('pin', 'pin')!.geometry as Point).coordinates).toEqual([0.002, 0.003]);
    expect(of('pin', 'pin')!.properties).toMatchObject({ kind: 'pin', color: '#1c7ed6' });
    expect(of('pin', 'label')!.properties).toMatchObject({ kind: 'pin', label: 'Park here' });
    expect(of('pin', 'dot')).toBeUndefined();
  });

  it('leaves out and counts a feature that has no place on the map', () => {
    const sketch: Sketch = { features: [line([[0, 0], [-5, 0]]), line([[0, 0], [5, 0]], { id: 'l2' })] };
    const { data, unplaced } = sketchGeoJson(sketch, place);
    expect(unplaced).toBe(1);
    expect(data.features.map((f) => f.properties!.id)).toEqual(['l2']);
  });
});
