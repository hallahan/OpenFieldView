import { describe, expect, it } from 'vitest';
import { drawingFrom, drawingToDocument, isDwg, readDrawing, skippedSummary } from './c3d';
import { madeUpDrawing } from './dwg/fixture.js';
import type { Model } from './dwg/draw/model.js';

const bytes = (text: string, length = 64) => {
  const b = new Uint8Array(length);
  b.set(new TextEncoder().encode(text));
  return b;
};

const drawing = () =>
  drawingFrom(
    madeUpDrawing({
      layers: [{ name: 'V-NODE', color: 3 }],
      points: [
        { number: 129, easting: 6001234.567, northing: 2109876.543, elevation: 101.25, rawDescription: 'CP MAG', layer: 'V-NODE', pointStyle: 'Control' },
        { number: 1, easting: 6001300, northing: 2109900.5, elevation: null, rawDescription: 'TREE 16', format: '$1"', layer: 'V-NODE', markerRotation: Math.PI / 6 },
        { number: 2, easting: 6001310.25, northing: 2109910, elevation: 98.4 },
      ],
      entities: [{ type: 'line', layer: 'V-NODE', a: [6001234, 2109876], b: [6001300, 2109900] }],
    }),
  );

describe('telling a drawing from other files', () => {
  it('knows a .dwg by how it starts, whatever its age', () => {
    expect(isDwg(bytes('AC1032'))).toBe(true);
    expect(isDwg(bytes('AC1015'))).toBe(true);
    expect(isDwg(bytes('AC2.10'))).toBe(true);
    expect(isDwg(bytes('<?xml '))).toBe(false);
    expect(isDwg(bytes('AC10', 4))).toBe(false);
    expect(isDwg(new Uint8Array(0))).toBe(false);
  });

  it('says how to save a drawing that is in a format it cannot read', () => {
    expect(() => readDrawing(bytes('AC1015'))).toThrow(/AutoCAD 2000 format.*Save As.*AutoCAD 2018/);
    expect(() => readDrawing(bytes('AC1021'))).toThrow(/AutoCAD 2007 format/);
    expect(() => readDrawing(bytes('AC1009'))).toThrow(/an older AutoCAD format/);
    expect(() => readDrawing(bytes('PK\u0003\u0004 not a drawing'))).toThrow(/doesn't start the way a \.dwg does/);
  });

  it('says so when a drawing in a readable format is damaged', () => {
    expect(() => readDrawing(bytes('AC1032', 200))).toThrow(/couldn't be read/);
  });
});

describe("a drawing's COGO points as a job's points", () => {
  it('reads each point with its number, position and description, in meters', () => {
    const doc = drawingToDocument(drawing(), { units: 'usft' });
    expect(doc.format).toBe('dwg');
    expect(doc.points.map((p) => p.name)).toEqual(['129', '1', '2']);
    const cp = doc.points[0];
    const ft = 1200 / 3937;
    expect(cp.coords.north).toBeCloseTo(2109876.543 * ft, 6);
    expect(cp.coords.east).toBeCloseTo(6001234.567 * ft, 6);
    expect(cp.coords.elevation).toBeCloseTo(101.25 * ft, 6);
    expect(cp).toMatchObject({ code: 'CP MAG', method: 'COGO point', deleted: false });
    expect(doc.gridOnlyCount).toBe(3);
  });

  it('leaves a point with no elevation without one', () => {
    const tree = drawingToDocument(drawing()).points[1];
    expect(tree.coords.elevation).toBeUndefined();
    expect('elevation' in tree.coords).toBe(false);
  });

  it('uses the units it is told: a metric drawing is not scaled', () => {
    const doc = drawingToDocument(drawing(), { units: 'm' });
    expect(doc.points[0].coords.north).toBe(2109876.543);
    expect(doc.crs.distanceUnits).toMatch(/meter/i);
  });

  it('defaults to California zone 3 in US survey feet, and says the drawing did not say', () => {
    const doc = drawingToDocument(drawing());
    expect(doc.crs.projection?.label).toMatch(/California zone 3/);
    expect(doc.crs.entries[0][1]).toMatch(/isn't read from the drawing/);
    expect(doc.crs.nad83).toBe(true);
  });

  it("codes a point by its raw description and keeps the full one, with Civil 3D's own details", () => {
    const tree = drawingToDocument(drawing()).points[1];
    expect(tree.code).toBe('TREE 16');
    const props = tree.observation?.[0];
    expect(props?.title).toBe('In the drawing');
    const byLabel = new Map(props?.props.map((p) => [p.label, p.value]));
    expect(byLabel.get('Raw description')).toBe('TREE 16');
    expect(byLabel.get('Full description')).toBe('16"');
    expect(byLabel.get('Description format')).toBe('$1"');
    expect(byLabel.get('Layer')).toBe('V-NODE');
    expect(byLabel.get('Marker rotation')).toBe('30°');
  });

  it('says when the drawing holds no text for a description', () => {
    const p = drawingToDocument(drawing()).points[2];
    expect(p.code).toBe('');
    expect(p.observation?.[0].props.find((x) => x.label === 'Description')?.value).toMatch(/Not in the drawing/);
  });

  it('describes the drawing in the metadata', () => {
    const doc = drawingToDocument(drawing());
    const section = doc.metadata.find((s) => s.title === 'Drawing');
    expect(section?.entries).toContainEqual(['COGO points', '3']);
    expect(section?.entries).toContainEqual(['With an elevation', '2']);
    expect(section?.entries.find(([k]) => k === 'Saved as')?.[1]).toMatch(/AutoCAD 2018 format \(AC1032\), with Civil 3D objects/);
  });

  it('refuses a drawing with no COGO points, and says its linework can still be shown', () => {
    const plain = drawingFrom(madeUpDrawing({ entities: [{ type: 'line', a: [0, 0], b: [1, 1] }] }));
    expect(plain.points).toEqual([]);
    expect(plain.civil3d).toBe(false);
    expect(() => drawingToDocument(plain)).toThrow(/no COGO points.*map layer/);
  });

  it('works out the model space once', () => {
    const d = drawing();
    expect(d.model()).toBe(d.model());
    expect(d.model().prims).toHaveLength(1);
  });
});

describe('what of a drawing could not be drawn', () => {
  const model = (skipped: Record<string, number>): Model => ({ layers: [], prims: [], stats: { drawn: {}, skipped, hiddenLayer: 0 } });
  const skipped = {
    'AECC_COGO_POINT (saved without its picture)': 2405,
    'AECC_ALIGNMENT (saved without its picture)': 2,
    'AECC_PARCEL (saved without its picture)': 1,
    '3DSOLID': 40,
    DIMENSION_LINEAR: 5,
    invisible: 9,
  };

  it('counts Civil 3D objects with no picture apart from kinds that are not drawn', () => {
    expect(skippedSummary({ points: [], model: () => model(skipped) })).toEqual({ noPicture: 2408, other: 45 });
  });

  it('does not count COGO points as missing when they were read as points', () => {
    const points = drawing().points;
    expect(skippedSummary({ points, model: () => model(skipped) })).toEqual({ noPicture: 3, other: 45 });
  });
});
