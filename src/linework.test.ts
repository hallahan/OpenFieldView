// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LineString, Polygon, Position } from 'geojson';
import { parseFxl } from './fxl';
import type { JxlPoint } from './jxl';
import { buildLinework, figureKey, lineworkFor, lineworkForFiles, offsetPolyline, parseCode, rectangle } from './linework';

const lib = parseFxl(readFileSync(resolve(__dirname, 'fixtures/library.fxl'), 'utf8'), 'library.fxl');

// Meters east/north of a spot in Sacramento, as map positions.
const LAT0 = 38.5;
const LON0 = -121.5;
const M_LAT = 1 / 111195;
const M_LON = M_LAT / Math.cos((LAT0 * Math.PI) / 180);

// Only the fields linework reads, so the helper keeps compiling as JxlPoint
// gains fields.
type LineworkInput = Pick<JxlPoint, 'index' | 'name' | 'code' | 'coords' | 'deleted'>;

function points(rows: [string, string, number, number][]): JxlPoint[] {
  return rows.map(
    ([name, code, e, n], index): LineworkInput => ({
      index,
      name,
      code,
      coords: { lat: LAT0 + n * M_LAT, lon: LON0 + e * M_LON, mapLat: LAT0 + n * M_LAT, mapLon: LON0 + e * M_LON },
      deleted: false,
    }),
  ) as JxlPoint[];
}

/** Back to local meters, rounded to the millimeter. */
const local = (c: Position) => [Math.round(((c[0] - LON0) / M_LON) * 1000) / 1000, Math.round(((c[1] - LAT0) / M_LAT) * 1000) / 1000];
const coordsOf = (g: LineString | Polygon) => (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates).map(local);

describe('parseCode', () => {
  it('attaches control codes to the feature code before them', () => {
    expect(parseCode('BARB EL BARB1 BL', lib).map((t) => [t.code, t.controls.map((c) => c.action)])).toEqual([
      ['BARB', ['end']],
      ['BARB1', ['start']],
    ]);
    expect(parseCode('DIKB1 PCC1 BL R3', lib).map((t) => [t.code, t.def?.code, t.controls.length])).toEqual([
      ['DIKB1', undefined, 0],
      ['PCC1', 'PCC', 2],
    ]);
  });

  it('reads the value after a join or a radius', () => {
    expect(parseCode('PCC JP 1001', lib)[0].controls[0]).toMatchObject({ action: 'join', value: '1001' });
    expect(parseCode('TREE C2 1.5', lib)[0].controls[0]).toMatchObject({ action: 'circleCenter', value: '1.5' });
    // A code after a rectangle isn't its width.
    expect(parseCode('PCC BL R3 EGL', lib).map((t) => t.code)).toEqual(['PCC', 'EGL']);
  });
});

describe('buildLinework', () => {
  it('joins points by code in order, with string numbers kept apart', () => {
    const lw = buildLinework(
      points([
        ['1', 'PCC1 BL', 0, 0],
        ['2', 'PCC2 BL', 0, 5],
        ['3', 'PCC1', 10, 0],
        ['4', 'PCC2', 10, 5],
        ['5', 'PCC1 EL', 20, 0],
        ['6', 'PCC1', 30, 0],
        ['7', 'PCC1', 40, 0],
      ]),
      lib,
    );
    const byCode = lw.lines.features.map((f) => [f.properties.code, coordsOf(f.geometry)]);
    expect(byCode).toEqual([
      ['PCC1', [[0, 0], [10, 0], [20, 0]]],
      ['PCC2', [[0, 5], [10, 5]]],
      // After an end, the next point with the code starts a new line.
      ['PCC1', [[30, 0], [40, 0]]],
    ]);
    expect(lw.lines.features[0].properties).toMatchObject({ feature: 'PCC', color: '#ffffff', lineStyle: 'Dashed 3-1', scale: 2.35 });
    expect([...lw.onLines].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('starts a new line when a start code repeats', () => {
    const lw = buildLinework(
      points([
        ['1', 'EGL BL', 0, 0],
        ['2', 'EGL', 10, 0],
        ['3', 'EGL BL', 0, 10],
        ['4', 'EGL', 10, 10],
      ]),
      lib,
    );
    expect(lw.lines.features).toHaveLength(2);
  });

  it('draws a rectangle from two corners and a point on the opposite side', () => {
    const lw = buildLinework(
      points([
        ['1', 'PCC BL R3', 0, 0],
        ['2', 'PCC', 4, 0],
        ['3', 'PCC', 2, 3],
        ['4', 'PCC', 50, 50],
      ]),
      lib,
    );
    expect(coordsOf(lw.lines.features[0].geometry)).toEqual([
      [0, 0],
      [4, 0],
      [4, 3],
      [0, 3],
      [0, 0],
    ]);
    // The rectangle doesn't join on to the next point.
    expect(lw.lines.features).toHaveLength(1);
  });

  it('draws circles through three points and from a center and radius', () => {
    const lw = buildLinework(
      points([
        ['1', 'PCC BL C3', 2, 0],
        ['2', 'PCC', 0, 2],
        ['3', 'PCC', -2, 0],
        ['4', 'EGL C2 1.5', 10, 10],
      ]),
      lib,
    );
    const [three, center] = lw.lines.features.map((f) => coordsOf(f.geometry));
    for (const [x, y] of three) expect(Math.hypot(x, y)).toBeCloseTo(2, 2);
    for (const [x, y] of center) expect(Math.hypot(x - 10, y - 10)).toBeCloseTo(1.5, 2);
  });

  it('draws a smooth curve through every point between BC and EC', () => {
    const lw = buildLinework(
      points([
        ['1', 'PCC BL', -10, 0],
        ['2', 'PCC BC', 0, 0],
        ['3', 'PCC', 7.071, 2.929],
        ['4', 'PCC', 10, 10],
        ['5', 'PCC EC', 7.071, 17.071],
        ['6', 'PCC EL', -10, 20],
      ]),
      lib,
    );
    const c = coordsOf(lw.lines.features[0].geometry);
    expect(c.length).toBeGreaterThan(30);
    for (const p of [[0, 0], [7.071, 2.929], [10, 10], [7.071, 17.071]]) expect(c).toContainEqual(p);
    expect(c[0]).toEqual([-10, 0]);
    expect(c[c.length - 1]).toEqual([-10, 20]);
  });

  it('joins to a named point and closes figures', () => {
    const lw = buildLinework(
      points([
        ['A', 'EGL BL', 0, 0],
        ['B', 'EGL', 10, 0],
        ['C', 'EGL CL', 10, 10],
        ['D', 'PCC JP B', 20, 20],
      ]),
      lib,
    );
    const [closed, join] = lw.lines.features.map((f) => coordsOf(f.geometry));
    expect(closed).toEqual([[0, 0], [10, 0], [10, 10], [0, 0]]);
    expect(join).toEqual([[20, 20], [10, 0]]);
  });

  it('fills polygon features and adds offset lines', () => {
    const lw = buildLinework(
      points([
        ['1', 'BLDG', 0, 0],
        ['2', 'BLDG', 10, 0],
        ['3', 'BLDG', 10, 10],
        ['4', 'GUT BL', 0, 20],
        ['5', 'GUT', 10, 20],
      ]),
      lib,
    );
    const [bldg, gut, back] = lw.lines.features;
    expect(bldg.geometry.type).toBe('Polygon');
    expect(bldg.properties).toMatchObject({ kind: 'polygon', fill: '#a52a2a', fillOpacity: 0.5 });
    expect(gut.properties.description).toBe('Gutter');
    // Negative offsets are to the left: north of an eastbound line.
    expect(back.properties.description).toBe('Back of Curb');
    expect(coordsOf(back.geometry)).toEqual([[0, 20.5], [10, 20.5]]);
  });

  it('without a library, treats codes that ever carry a control code as lines', () => {
    const lw = buildLinework(
      points([
        ['1', 'EP BL', 0, 0],
        ['2', 'TREE', 5, 5],
        ['3', 'EP', 10, 0],
        ['4', 'TREE', 6, 6],
      ]),
    );
    expect(lw.lines.features.map((f) => f.properties.code)).toEqual(['EP']);
    expect(lw.undefinedCodes).toEqual(['EP']);
  });

  it('records how each figure was built, by the id on its map feature', () => {
    const lw = buildLinework(
      points([
        ['A', 'GUT BL', 0, 0],
        ['B', 'GUT', 10, 0],
        ['C', 'PCC JP A', 5, 5],
        ['D', 'PCC C2 2', 20, 20],
      ]),
      lib,
      0.3048,
    );
    expect(lw.lines.features.map((f) => f.properties.fid)).toEqual([0, 1, 2, 3]);
    expect(lw.figures.map((f) => [f.fid, f.code, f.shape, f.nodes.map((n) => n.index), f.offset?.of])).toEqual([
      [0, 'PCC', 'join', [2, 0], undefined],
      [1, 'PCC', 'circleCenter', [3], undefined],
      [2, 'GUT', 'line', [0, 1], undefined],
      // The back of curb the library adds alongside.
      [3, 'GUT', 'line', [0, 1], 2],
    ]);
    // The radius after C2 is in the job's units, here feet.
    expect(lw.figures[1].value).toBeCloseTo(0.6096, 9);
    for (const [x, y] of coordsOf(lw.lines.features[1].geometry)) expect(Math.hypot(x - 20, y - 20)).toBeCloseTo(0.6096, 3);
  });

  it('skips deleted points', () => {
    const pts = points([
      ['1', 'EGL BL', 0, 0],
      ['2', 'EGL', 5, 5],
      ['3', 'EGL', 10, 0],
    ]);
    pts[1].deleted = true;
    expect(coordsOf(buildLinework(pts, lib).lines.features[0].geometry)).toEqual([[0, 0], [10, 0]]);
  });
});

describe('lines drawn the other way', () => {
  const guardrail = () =>
    points([
      ['1', 'GUT BL', 0, 0],
      ['2', 'GUT', 10, 0],
      ['3', 'GUT EL', 20, 5],
      ['4', 'PCC1 BL', 0, 30],
      ['5', 'PCC1 BC', 10, 30],
      ['6', 'PCC1', 15, 33],
      ['7', 'PCC1 EC', 20, 40],
      ['8', 'BLDG', 0, 50],
      ['9', 'BLDG', 10, 50],
      ['10', 'BLDG', 10, 60],
      ['11', 'PCC JP 1', 30, 0],
    ]);

  it('names each figure by its code and the point it starts at, the same from one build to the next', () => {
    const lw = buildLinework(guardrail(), lib);
    expect(lw.figures.map((f) => [f.key, !!f.offset])).toEqual([
      ['GUT@1', false],
      ['GUT@1', true],
      ['join:PCC@11>1', false],
      ['PCC1@4', false],
      ['BLDG@8', false],
    ]);
    // Points added at the end of a line later on leave its name as it was.
    const more = guardrail();
    more.splice(3, 0, { ...more[2], index: 3, name: '3a', code: 'GUT', coords: { ...more[2].coords, mapLon: more[2].coords.mapLon! + 5 * M_LON } });
    more.forEach((p, i) => (p.index = i));
    expect(buildLinework(more, lib).figures[0].key).toBe('GUT@1');
  });

  it('tells apart two figures of a code that start at the same point', () => {
    const pts = points([
      ['1', 'EGL BL', 0, 0],
      ['2', 'EGL EL', 10, 0],
      ['1', 'EGL BL', 0, 0],
      ['3', 'EGL EL', 0, 10],
    ]);
    expect(buildLinework(pts, lib).figures.map((f) => f.key)).toEqual(['EGL@1', 'EGL@1#2']);
    expect(figureKey({ code: 'TREE', shape: 'circleCenter', nodes: [{ index: 0, name: 'T1', x: 0, y: 0 }] })).toBe('circleCenter:TREE@T1');
  });

  it('runs a reversed line from its last point to its first, curves and all, with its offset line on the other side', () => {
    const plain = buildLinework(guardrail(), lib);
    const lw = buildLinework(guardrail(), lib, 1, undefined, new Set(['GUT@1', 'PCC1@4']));
    const [gut, back, , pcc, bldg] = lw.lines.features;
    expect(coordsOf(gut.geometry)).toEqual([[20, 5], [10, 0], [0, 0]]);
    expect(gut.properties.reversed).toBe(true);
    expect(lw.figures[0].reversed).toBe(true);
    // The nodes stay in the order they were measured: attributes along it and stepping through its points follow the crew.
    expect(lw.figures[0].nodes.map((n) => n.name)).toEqual(['1', '2', '3']);
    // The same curve, the other way round.
    expect(coordsOf(pcc.geometry)).toEqual(coordsOf(plain.lines.features[3].geometry).reverse());
    // The back of curb is half a meter to the left of the line as it runs: south of it, now it runs west.
    expect(back.properties.reversed).toBe(true);
    expect(coordsOf(back.geometry)[coordsOf(back.geometry).length - 1]).toEqual([0, -0.5]);
    expect(coordsOf(plain.lines.features[1].geometry)[0]).toEqual([0, 0.5]);
    // Lines not named are as measured.
    expect(bldg.properties.reversed).toBeUndefined();
    expect(coordsOf(bldg.geometry)).toEqual(coordsOf(plain.lines.features[4].geometry));
  });

  it('turns round each file of several by its own names', () => {
    const a = guardrail();
    const b = guardrail();
    const lw = lineworkForFiles([{ points: a }, { points: b, reversed: new Set(['GUT@1']) }], lib);
    const guts = lw.figures.filter((f) => f.code === 'GUT' && !f.offset);
    expect(guts.map((f) => !!f.reversed)).toEqual([false, true]);
    expect(lineworkForFiles([{ points: a, reversed: new Set(['BLDG@8']) }], lib).figures.find((f) => f.code === 'BLDG')!.reversed).toBe(true);
  });
});

describe('a line two files hold', () => {
  const v = (id: string, smooth = false) => ({ id, smooth });
  const field = () => points([
    ['1', 'GUT BL', 0, 0],
    ['2', 'GUT', 10, 0],
    ['3', 'GUT EL', 20, 5],
    ['4', 'GUT BL', 0, 30],
    ['5', 'GUT EL', 20, 30],
  ]).map((p) => ({ ...p, id: p.name }));
  const twins = (lw: ReturnType<typeof lineworkForFiles>) => lw.lines.features.map((f) => f.properties.twin);
  const guts = (lw: ReturnType<typeof lineworkForFiles>) => lw.figures.filter((f) => !f.offset);

  it('is drawn once, as the office has it, whichever way it runs there', () => {
    // The office turned the first line round and left the second line as it was coded, with a vertex less.
    const office = { points: field(), linestrings: [{ name: 'GUT1', code: 'GUT1', closed: false, vertices: [v('3'), v('2'), v('1')] }] };
    const lw = lineworkForFiles([{ points: field() }, office], lib);
    const [first, second, turned] = guts(lw);
    expect(turned.nodes.map((n) => n.name)).toEqual(['3', '2', '1']);
    expect(lw.lines.features[first.fid].properties.twin).toBe(turned.fid);
    expect(lw.lines.features[second.fid].properties.twin).toBeUndefined();
    expect(lw.lines.features[turned.fid].properties.twin).toBeUndefined();
    // What is drawn beside a line goes with it.
    for (const f of lw.figures) if (f.offset) expect(twins(lw)[f.fid]).toBe(twins(lw)[f.offset.of]);
  });

  it('is the one somebody turned round by hand, before the office one', () => {
    const office = { points: field(), linestrings: [{ name: 'GUT', code: 'GUT', closed: false, vertices: [v('1'), v('2'), v('3')] }] };
    const lw = lineworkForFiles([{ points: field(), reversed: new Set(['GUT@1']) }, office], lib);
    const [first, , drawn] = guts(lw);
    expect(lw.lines.features[drawn.fid].properties.twin).toBe(first.fid);
  });

  it('is two lines when the points only share their names, or are in one file', () => {
    const elsewhere = field().map((p) => ({ ...p, coords: { ...p.coords, mapLat: p.coords.mapLat! + 500 * M_LAT } }));
    expect(twins(lineworkForFiles([{ points: field() }, { points: elsewhere }], lib)).every((t) => t === undefined)).toBe(true);
    expect(twins(lineworkForFiles([{ points: field() }], lib)).every((t) => t === undefined)).toBe(true);
  });

  it('curves the same way from field codes as from the office project', () => {
    const coded = points([
      ['1', 'GUT BL', 0, 0],
      ['2', 'GUT BC', 10, 0],
      ['3', 'GUT', 13, 2],
      ['4', 'GUT', 13, 5],
      ['5', 'GUT EC', 10, 7],
      ['6', 'GUT EL', 0, 7],
    ]).map((p) => ({ ...p, id: p.name }));
    const linestrings = [{ name: 'GUT', code: 'GUT', closed: false, vertices: [v('1'), v('2'), v('3', true), v('4', true), v('5', true), v('6')] }];
    const path = (lw: ReturnType<typeof lineworkFor>) => coordsOf(lw.lines.features[0].geometry as LineString);
    expect(path(lineworkFor({ points: coded }, lib))).toEqual(path(lineworkFor({ points: coded, linestrings }, lib)));
  });
});

describe('geometry', () => {
  it('builds a rectangle from a width', () => {
    expect(rectangle([[0, 0], [4, 0]], 3)).toEqual([[0, 0], [4, 0], [4, -3], [0, -3], [0, 0]]);
  });

  it('offsets a polyline with mitred corners', () => {
    const out = offsetPolyline([[0, 0], [10, 0], [10, 10]], 1);
    expect(out.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000])).toEqual([[0, -1], [11, -1], [11, 10]]);
  });
});

describe("TBC's linestrings", () => {
  // A curb nose: straight in, around the end with smooth segments, straight out.
  const pts = points([
    ['A', 'EGL BL', 0, 0],
    ['B', 'EGL', 10, 0],
    ['C', 'EGL', 13, 2],
    ['D', 'EGL', 13, 5],
    ['E', 'EGL', 10, 7],
    ['F', 'EGL', 0, 7],
  ]).map((p) => ({ ...p, id: p.name }));
  const v = (id: string, smooth = false) => ({ id, smooth });
  const nose = { name: 'TOC1', code: 'TOC', closed: false, vertices: [v('A'), v('B'), v('C', true), v('D', true), v('E', true), v('F')] };

  it('are drawn in place of lines from the codes, curving smoothly where TBC does', () => {
    const lw = lineworkFor({ points: pts, linestrings: [nose] }, lib);
    expect(lw.figures).toHaveLength(1);
    const c = coordsOf(lw.lines.features[0].geometry);
    // Every vertex is on the line, the straights stay straight…
    for (const p of [[0, 0], [10, 0], [13, 2], [13, 5], [10, 7], [0, 7]]) expect(c).toContainEqual(p);
    expect(c[0]).toEqual([0, 0]);
    expect(c[1]).toEqual([10, 0]);
    expect(c[c.length - 1]).toEqual([0, 7]);
    // …and the curve is as deep as TBC makes it: a quarter of the chord by the sine of its angle to the circle through B, C and D.
    const depth = (a: number[], b: number[]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const between = c.slice(c.findIndex((p) => p[0] === a[0] && p[1] === a[1]), c.findIndex((p) => p[0] === b[0] && p[1] === b[1]) + 1);
      return Math.max(...between.map((p) => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / len));
    };
    expect(depth([10, 0], [13, 2])).toBeCloseTo(0.464, 2);
    expect(depth([13, 5], [10, 7])).toBeCloseTo(0.464, 2);
    expect(c.length).toBeGreaterThan(20);
  });

  it('take a curve through three points as an arc, and one smooth segment as straight', () => {
    const line = (...smooth: string[]) => coordsOf(lineworkFor({ points: pts, linestrings: [{ ...nose, vertices: nose.vertices.map((x) => v(x.id, smooth.includes(x.id))) }] }, lib).lines.features[0].geometry);
    const c = line('C', 'D');
    const on = c.slice(1, c.findIndex((p) => p[0] === 13 && p[1] === 5) + 1);
    // The center of the circle through B, C and D.
    const x = 10 - 1 / 6;
    for (const p of on) expect(Math.hypot(p[0] - x, p[1] - 3.5)).toBeCloseTo(Math.hypot(13 - x, 1.5), 2);
    expect(on.length).toBeGreaterThan(8);
    expect(line('D')).toEqual([[0, 0], [10, 0], [13, 2], [13, 5], [10, 7], [0, 7]]);
  });

  it('fall back to the codes when the file has none', () => {
    const lw = lineworkFor({ points: pts }, lib);
    expect(lw.figures.length).toBeGreaterThan(0);
    expect(lw.figures[0].nodes.some((n) => n.smoothIn)).toBe(false);
  });
});
