// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LineString, Point } from 'geojson';
import { describe, expect, it } from 'vitest';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { changeFeatures, changeStyleLayers, changeSummary, countChanges, describeChange, diffPoints, diffPointsOf, inUnit, pointOf, zoomToSee, type Change, type DiffPoint } from './bookdiff';
import { parseJxl } from './jxl';
import { METERS, US_SURVEY_FEET } from './properties';

const FT = US_SURVEY_FEET.meters;
/** A point in a job in feet, given in feet. */
const pt = (name: string, north: number, east: number, elevation: number | undefined, code = '', more: Partial<DiffPoint> = {}): DiffPoint => ({
  file: 'job',
  name,
  code,
  north: north * FT,
  east: east * FT,
  elevation: elevation === undefined ? undefined : elevation * FT,
  lon: -121 + east / 1e7,
  lat: 38 + north / 1e7,
  unit: US_SURVEY_FEET,
  ...more,
});
const kinds = (changes: Change[]) => changes.map((c) => `${c.kind}:${pointOf(c).name}`).sort();

describe('what changed between two days', () => {
  const monday = [pt('1', 5000, 5000, 100, 'CP'), pt('2', 5100, 5000, 101, 'EP'), pt('3', 5200, 5000, 102, 'EP'), pt('4', 5300, 5000, 103, 'TREE')];

  it('finds nothing when nothing changed', () => {
    expect(diffPoints(monday, monday.map((p) => ({ ...p })))).toEqual([]);
  });

  it('finds the points added, moved, re-coded and removed', () => {
    const tuesday = [
      pt('1', 5000, 5000, 100, 'CP'),
      pt('2', 5100.12, 5000, 101.03, 'EP'), // shot again
      pt('3', 5200, 5000, 102, 'EC'), // code fixed
      pt('5', 5400, 5000, 104, 'EP'), // new
    ];
    const changes = diffPoints(monday, tuesday);
    expect(kinds(changes)).toEqual(['added:5', 'moved:2', 'recoded:3', 'removed:4']);
    const moved = changes.find((c) => c.kind === 'moved');
    expect(moved).toMatchObject({ recoded: false });
    if (moved?.kind !== 'moved') throw new Error('no move');
    expect(moved.horizontal / FT).toBeCloseTo(0.12, 6);
    expect(moved.vertical! / FT).toBeCloseTo(0.03, 6);
    expect(countChanges(changes)).toEqual({ added: 1, moved: 1, recoded: 1, removed: 1 });
  });

  it('takes a position written out again with a hair of difference as the same', () => {
    const again = monday.map((p) => ({ ...p, north: p.north! + 0.0002, elevation: p.elevation! - 0.0003 }));
    expect(diffPoints(monday, again)).toEqual([]);
  });

  it('counts a change of elevation alone as a move, and says which way', () => {
    const changes = diffPoints([pt('1', 5000, 5000, 100)], [pt('1', 5000, 5000, 99.5)]);
    expect(changes).toHaveLength(1);
    expect(describeChange(changes[0])).toBe('Elevation 0.50 sft down');
  });

  it('counts an elevation gained or lost as a move', () => {
    const gained = diffPoints([pt('1', 5000, 5000, undefined)], [pt('1', 5000, 5000, 100)]);
    expect(describeChange(gained[0])).toBe('Now has an elevation');
    const lost = diffPoints([pt('1', 5000, 5000, 100)], [pt('1', 5000, 5000, undefined)]);
    expect(describeChange(lost[0])).toBe('Has no elevation now');
  });

  it('says both when a point moved and its code changed', () => {
    const [c] = diffPoints([pt('7', 5000, 5000, 100, 'EP')], [pt('7', 5003, 5004, 100, 'EC')]);
    expect(c).toMatchObject({ kind: 'moved', recoded: true });
    expect(describeChange(c)).toBe('Moved 5.00 sft, code changed from EP to EC');
  });

  it('keeps points of different files apart, whatever their names', () => {
    const before = [pt('1', 5000, 5000, 100, 'CP', { file: 'a' })];
    const now = [pt('1', 5000, 5000, 100, 'CP', { file: 'a' }), pt('1', 9000, 9000, 50, 'CP', { file: 'b' })];
    const changes = diffPoints(before, now);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'added', now: { file: 'b' } });
  });

  it('matches a name used twice in the order the file gives them', () => {
    const before = [pt('CHK', 5000, 5000, 100), pt('CHK', 5000.02, 5000, 100)];
    const same = diffPoints(before, [pt('CHK', 5000, 5000, 100), pt('CHK', 5000.02, 5000, 100)]);
    expect(same).toEqual([]);
    const third = diffPoints(before, [pt('CHK', 5000, 5000, 100), pt('CHK', 5000.02, 5000, 100), pt('CHK', 5000.01, 5000, 100)]);
    expect(kinds(third)).toEqual(['added:CHK']);
  });

  it('compares points that have no grid position by latitude and longitude', () => {
    const gnss = (lat: number): DiffPoint => ({ file: 'job', name: 'B1', code: '', lat, lon: -121, unit: METERS });
    expect(diffPoints([gnss(38)], [gnss(38)])).toEqual([]);
    const [c] = diffPoints([gnss(38)], [gnss(38 + 1 / 111_195)]);
    if (c.kind !== 'moved') throw new Error('not a move');
    expect(c.horizontal).toBeCloseTo(1, 2);
    expect(describeChange(c)).toBe('Moved 1.000 m');
  });

  it('treats a point with no position on either day as unmoved, and one that gains a position as moved', () => {
    const bare = (code = ''): DiffPoint => ({ file: 'job', name: 'X', code, unit: METERS });
    expect(diffPoints([bare()], [bare()])).toEqual([]);
    expect(kinds(diffPoints([bare('A')], [bare('B')]))).toEqual(['recoded:X']);
    const [c] = diffPoints([bare()], [{ ...bare(), north: 10, east: 10 }]);
    expect(describeChange(c)).toBe('Now has a position');
  });

  it('sums the changes up in words', () => {
    const tuesday = [...monday.slice(0, 3), pt('5', 1, 1, 1), pt('6', 2, 2, 2)];
    expect(changeSummary(diffPoints(monday, tuesday))).toBe('2 points added, 1 removed');
    expect(changeSummary(diffPoints(monday, [...monday, pt('5', 1, 1, 1)]))).toBe('1 point added');
    expect(changeSummary(diffPoints(monday, monday.slice(1)))).toBe('1 point removed');
    expect(changeSummary([])).toBe('No points changed');
    const many = Array.from({ length: 1234 }, (_, i) => pt(`n${i}`, i, i, 0));
    expect(changeSummary(diffPoints([], many))).toBe('1,234 points added');
  });

  it('describes a re-coded point, with or without a code', () => {
    const [a] = diffPoints([pt('1', 0, 0, 0, '')], [pt('1', 0, 0, 0, 'EP')]);
    expect(describeChange(a)).toBe('Code changed from (none) to EP');
    expect(describeChange({ kind: 'added', now: pt('1', 0, 0, 0) })).toBe('Added');
    expect(describeChange({ kind: 'removed', before: pt('1', 0, 0, 0) })).toBe('Removed');
  });

  it('writes lengths in the file\'s unit', () => {
    expect(inUnit(FT * 12.345, US_SURVEY_FEET)).toBe('12.35 sft');
    expect(inUnit(0.0124, METERS)).toBe('0.012 m');
  });
});

describe('the changes on the map', () => {
  const before = [pt('2', 5100, 5000, 101, 'EP'), pt('4', 5300, 5000, 103, 'TREE'), pt('3', 5200, 5000, 102, 'EP')];
  const now = [pt('2', 5110, 5000, 101, 'EP'), pt('5', 5400, 5000, 104, 'EP'), pt('3', 5200, 5000, 102, 'EC')];
  const changes = diffPoints(before, now);
  const { features } = changeFeatures(changes);
  const of = (change: string) => features.filter((f) => f.properties?.change === change);

  it('marks each change where the point is, and a removed point where it was', () => {
    expect(of('added')).toHaveLength(1);
    expect(of('recoded')).toHaveLength(1);
    expect((of('added')[0].geometry as Point).coordinates).toEqual([now[1].lon, now[1].lat]);
    expect((of('removed')[0].geometry as Point).coordinates).toEqual([before[1].lon, before[1].lat]);
    expect(of('removed')[0].properties).toMatchObject({ name: '4', code: 'TREE', file: 'job' });
  });

  it('draws a moved point where it is now, with a line back to where it was', () => {
    expect((of('moved')[0].geometry as Point).coordinates).toEqual([now[0].lon, now[0].lat]);
    expect((of('track')[0].geometry as LineString).coordinates).toEqual([[before[0].lon, before[0].lat], [now[0].lon, now[0].lat]]);
    expect((of('was')[0].geometry as Point).coordinates).toEqual([before[0].lon, before[0].lat]);
  });

  it('numbers each feature by its change, so a tap can find it', () => {
    for (const f of features) expect(pointOf(changes[f.properties?.index]).name).toBe(f.properties?.name);
  });

  it('leaves out what has no place on the map, and draws no line for a change of elevation alone', () => {
    const unplaced: DiffPoint = { file: 'job', name: 'X', code: '', north: 5, east: 5, unit: METERS };
    expect(changeFeatures([{ kind: 'added', now: unplaced }]).features).toEqual([]);
    const up = diffPoints([pt('1', 5000, 5000, 100)], [pt('1', 5000, 5000, 101)]);
    expect(changeFeatures(up).features.map((f) => f.properties?.change)).toEqual(['moved']);
  });
});

describe("a job's points for comparing", () => {
  const doc = parseJxl(readFileSync(resolve(__dirname, '../public/sample.jxl'), 'utf8'), {});

  it('takes every point that is not deleted, with its grid position in meters and its unit', () => {
    const points = diffPointsOf(doc, 'job-1');
    expect(points).toHaveLength(doc.points.filter((p) => !p.deleted).length);
    expect(points.every((p) => p.file === 'job-1')).toBe(true);
    const first = doc.points.find((p) => !p.deleted)!;
    expect(points[0]).toMatchObject({ name: first.name, code: first.code, north: first.coords.north, east: first.coords.east });
    expect(points[0].unit.meters).toBeGreaterThan(0);
  });

  it('uses the position the map draws a point at, and the open job\'s grid for one with none', () => {
    const copy = structuredClone(doc);
    const [a, b] = copy.points.filter((p) => !p.deleted && p.coords.north !== undefined);
    a.coords.mapLon = -121.5;
    a.coords.mapLat = 38.5;
    b.coords.mapLon = undefined;
    b.coords.mapLat = undefined;
    const points = diffPointsOf(copy, 'f', (north, east) => [east / 1e6, north / 1e6]);
    expect(points.find((p) => p.name === a.name)).toMatchObject({ lon: -121.5, lat: 38.5 });
    const placed = points.find((p) => p.name === b.name)!;
    expect(placed.lon).toBeCloseTo(b.coords.east! / 1e6, 12);
    expect(placed.lat).toBeCloseTo(b.coords.north! / 1e6, 12);
    const none = diffPointsOf(copy, 'f').find((p) => p.name === b.name)!;
    expect(none.lon).toBeUndefined();
  });

  it('a job set against itself has no changes, and against nothing is all new', () => {
    const points = diffPointsOf(doc, 'job-1');
    expect(diffPoints(points, diffPointsOf(doc, 'job-1'))).toEqual([]);
    expect(countChanges(diffPoints([], points)).added).toBe(points.length);
  });
});

describe('marking the changes on the map', () => {
  it('the layers are ones MapLibre accepts, and every kind of mark has a layer that draws it', () => {
    const layers = changeStyleLayers('book-changes');
    const style = {
      version: 8 as const,
      glyphs: 'https://example.test/{fontstack}/{range}.pbf',
      sources: { 'book-changes': { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } } },
      layers,
    };
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
    expect(layers.map((l) => l.id)).toEqual(['book-changes-halo', 'book-changes-track', 'book-changes-was', 'book-changes-removed']);
    const filters = JSON.stringify(layers.map((l) => ('filter' in l ? l.filter : null)));
    for (const mark of ['added', 'moved', 'recoded', 'removed', 'track', 'was']) expect(filters).toContain(`"${mark}"`);
  });

  it('zooms in until a small move can be seen, and out for a big one', () => {
    // 512 px tiles: at zoom z the world is 512 * 2^z px around the equator.
    const metersPerPixel = (zoom: number, lat: number) => (2 * Math.PI * 6378137 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    for (const [meters, lat] of [[0.03, 38], [0.16, 38], [50, 38], [2, 0], [2, 64]]) {
      const zoom = zoomToSee(meters, lat);
      expect(meters / metersPerPixel(zoom, lat)).toBeCloseTo(120, 6);
    }
    expect(zoomToSee(0.03, 38)).toBeGreaterThan(zoomToSee(0.16, 38));
    expect(zoomToSee(50, 38)).toBeLessThan(19);
    expect(zoomToSee(0.5, 38, 60)).toBeCloseTo(zoomToSee(0.5, 38, 120) - 1, 9);
    expect(Number.isFinite(zoomToSee(0, 38))).toBe(true);
  });
});
