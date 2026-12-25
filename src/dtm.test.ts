// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dtmInput, groundCode, jobSurface } from './dtm';
import { parseFxl } from './fxl';
import type { JxlPoint, ObservationType } from './jxl';
import { buildLinework } from './linework';

// In the test library PCC has a DTM_Type list (Ground or None, Ground by
// default); EGL and TREE have none, so the library says nothing about them.
const lib = parseFxl(readFileSync(resolve(__dirname, 'fixtures/library.fxl'), 'utf8'), 'library.fxl');

const LAT0 = 38.5;
const LON0 = -121.5;
const M_LAT = 1 / 111195;
const M_LON = M_LAT / Math.cos((LAT0 * Math.PI) / 180);

interface Shot {
  name: string;
  code: string;
  e: number;
  n: number;
  z: number;
  type?: ObservationType;
  classification?: string;
  dtm?: string;
  ignore?: boolean;
}

// Only the fields the surface reads.
type DtmPoint = Pick<JxlPoint, 'index' | 'name' | 'code' | 'coords' | 'deleted' | 'type' | 'classification' | 'features'>;

function points(shots: Shot[]): JxlPoint[] {
  return shots.map(
    (s, index): DtmPoint => ({
      index,
      name: s.name,
      code: s.code,
      coords: { mapLat: LAT0 + s.n * M_LAT, mapLon: LON0 + s.e * M_LON, lat: LAT0 + s.n * M_LAT, lon: LON0 + s.e * M_LON, elevation: s.z },
      deleted: false,
      type: s.type ?? 'Total station',
      classification: s.classification ?? 'Normal',
      features: [
        {
          name: s.code.split(/\s+/)[0],
          attributes: { ...(s.dtm ? { DTM_Type: s.dtm } : {}), ...(s.ignore ? { IgnoreElev: 'Yes' } : {}) },
        },
      ],
    }),
  ) as JxlPoint[];
}

const one = (shot: Shot) => points([shot])[0];

describe('groundCode', () => {
  it('goes by what the crew recorded, then the library', () => {
    expect(groundCode(one({ name: '1', code: 'PCC', e: 0, n: 0, z: 0, dtm: 'Ground' }), 'PCC', lib)).toBe(true);
    expect(groundCode(one({ name: '1', code: 'PCC', e: 0, n: 0, z: 0, dtm: 'None' }), 'PCC', lib)).toBe(false);
    expect(groundCode(one({ name: '1', code: 'PCC', e: 0, n: 0, z: 0, dtm: 'Bridge deck' }), 'PCC', lib)).toBe(false);
    // Nothing recorded: the library's default item.
    expect(groundCode(one({ name: '1', code: 'PCC', e: 0, n: 0, z: 0 }), 'PCC', lib)).toBe(true);
    // Ground recorded, but the crew said to ignore its elevation.
    expect(groundCode(one({ name: '1', code: 'PCC', e: 0, n: 0, z: 0, dtm: 'Ground', ignore: true }), 'PCC', lib)).toBe(false);
    // Neither the shot nor the library says.
    expect(groundCode(one({ name: '1', code: 'TREE', e: 0, n: 0, z: 0 }), 'TREE', lib)).toBeUndefined();
  });
});

describe('groundCode with OpenFeatureLibrary', () => {
  // It stores Surface and Use elevation where Caltrans libraries store DTM_Type and IgnoreElev.
  const open = parseFxl(readFileSync(resolve(__dirname, '../public/libraries/OpenFeatureLibrary.fxl'), 'utf8'), 'OpenFeatureLibrary.fxl');
  const shot = (code: string, attributes: Record<string, string>) => ({ ...one({ name: '1', code, e: 0, n: 0, z: 0 }), features: [{ name: code, attributes }] }) as JxlPoint;

  it('reads Surface and Use elevation', () => {
    expect(groundCode(shot('AC', { Surface: 'Ground' }), 'AC', open)).toBe(true);
    expect(groundCode(shot('AC', { Surface: 'Deck' }), 'AC', open)).toBe(false);
    expect(groundCode(shot('AC', { Surface: 'Ground under' }), 'AC', open)).toBe(false);
    expect(groundCode(shot('AC', { Surface: 'Ground', 'Use elevation': 'No' }), 'AC', open)).toBe(false);
    expect(groundCode(shot('AC', { Surface: 'Ground', 'Use elevation': 'Yes' }), 'AC', open)).toBe(true);
    // The odd shot: a manhole rim the crew wants in the model.
    expect(groundCode(shot('SMH', { Surface: 'Ground' }), 'SMH', open)).toBe(true);
  });

  it('falls back on what the library picks for each code', () => {
    // Nobody is asked: a shot with no Surface takes the one its code normally sits on.
    for (const code of ['AC', 'AC12', 'PCC', 'ACB', 'PCB', 'TC', 'GND', 'TOE', 'GR', 'CBR', 'WLB']) expect(groundCode(shot(code, {}), code, open), code).toBe(true);
    // Monuments, hydrants, fences, trees, manholes and valves stand above or below the ground; a deck and its rail are on the bridge.
    for (const code of ['FND', 'FH', 'FNC', 'TRD', 'SMH', 'WV', 'INL', 'WLT', 'BDK', 'BRL']) expect(groundCode(shot(code, {}), code, open), code).toBe(false);
  });

  it('builds a surface from a job coded with it', () => {
    const pts = points([
      { name: '1', code: 'TOE BL', e: 0, n: 0, z: 10 },
      { name: '2', code: 'TOE', e: 10, n: 0, z: 10.2 },
      { name: '3', code: 'TOE EL', e: 20, n: 0, z: 10.4 },
      { name: '4', code: 'GND', e: 10, n: 10, z: 11 },
      { name: '5', code: 'FH', e: 12, n: 8, z: 13 },
      { name: '6', code: 'CP', e: 5, n: 5, z: 10.5 },
    ]);
    const input = dtmInput(pts, buildLinework(pts, open).figures, open);
    expect(input.basis).toBe('library');
    expect(input.pointOf.map((i) => pts[i].name)).toEqual(['1', '2', '3', '4']);
    expect(input.lines.map((l) => l.nodes)).toEqual([[0, 1, 2]]);
  });
});

describe('dtmInput', () => {
  const site: Shot[] = [
    { name: '1', code: 'PCC BL', e: 0, n: 0, z: 10 },
    { name: '2', code: 'PCC', e: 10, n: 0, z: 10.2 },
    { name: '3', code: 'PCC', e: 20, n: 0, z: 10.4 },
    { name: '4', code: 'PCC', e: 30, n: 0, z: 10.6 },
    { name: '5', code: 'PCC EL', e: 40, n: 0, z: 10.8 },
    { name: '6', code: 'PCC', e: 20, n: 10, z: 11 },
    { name: '7', code: 'TREE', e: 25, n: 5, z: 14 },
    { name: '8', code: 'PCC', e: 20, n: 5, z: 11, classification: 'Check' },
    { name: '9', code: 'PCC', e: 22, n: 5, z: 11, classification: 'BackSight' },
    { name: 'CP1', code: 'CP', e: 15, n: 15, z: 12, type: 'Keyed in' },
  ];

  it('takes the ground shots and leaves out checks, backsights and keyed-in control', () => {
    const pts = points(site);
    const lw = buildLinework(pts, lib);
    const input = dtmInput(pts, lw.figures, lib);
    expect(input.basis).toBe('library');
    expect(input.pointOf.map((i) => pts[i].name)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(input.lines).toHaveLength(1);
    expect(input.lines[0].nodes).toEqual([0, 1, 2, 3, 4]);
    // Positions are meters on a local plane (on the ellipsoid; this test's spherical meters differ by 0.25%).
    const [x, y] = [input.vertices[4].x - input.vertices[0].x, input.vertices[4].y - input.vertices[0].y];
    expect(x).toBeCloseTo(40, 0);
    expect(y).toBeCloseTo(0, 2);
  });

  it('splits a breakline where a shot on it is not ground', () => {
    const pts = points(site.map((s) => (s.name === '3' ? { ...s, dtm: 'None' } : s)));
    const input = dtmInput(pts, buildLinework(pts, lib).figures, lib);
    expect(input.basis).toBe('attributes');
    expect(input.pointOf.map((i) => pts[i].name)).toEqual(['1', '2', '4', '5', '6']);
    expect(input.lines.map((l) => l.nodes)).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('uses every coded shot when there is no library', () => {
    const pts = points(site);
    const input = dtmInput(pts, buildLinework(pts).figures);
    expect(input.basis).toBe('all');
    expect(input.pointOf.map((i) => pts[i].name)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  });

  it('builds the surface', () => {
    const pts = points(site);
    const { surface, input } = jobSurface(pts, buildLinework(pts, lib).figures, lib);
    expect(input.vertices).toHaveLength(6);
    expect(surface.triangles.length / 3).toBe(4);
    expect(surface.constrained).toHaveLength(4);
  });
});
