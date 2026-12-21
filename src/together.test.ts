// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LineString, Polygon } from 'geojson';
import { parseFxl } from './fxl';
import type { JxlDocument, JxlPoint } from './jxl';
import { lineworkFor, lineworkForFiles } from './linework';
import { readSurvey } from './open';
import { partOf, partPoints, showTogether } from './together';

const lib = parseFxl(readFileSync(resolve(__dirname, 'fixtures/library.fxl'), 'utf8'), 'library.fxl');
const LAT0 = 38.5;
const LON0 = -121.5;
const M_LAT = 1 / 111195;
const M_LON = M_LAT / Math.cos((LAT0 * Math.PI) / 180);

/** A made-up job: its points at so many meters east and north of a spot in Sacramento. */
function job(name: string, rows: [string, string, number, number][]): JxlDocument {
  const points = rows.map(([id, code, e, n], index) => ({
    index,
    id,
    name: id,
    code,
    deleted: false,
    coords: { lat: LAT0 + n * M_LAT, lon: LON0 + e * M_LON, mapLat: LAT0 + n * M_LAT, mapLon: LON0 + e * M_LON },
  })) as unknown as JxlPoint[];
  return {
    points,
    metadata: [{ title: 'Job', entries: [['Job name', name]] }],
    gridOnlyCount: 0,
    crs: { distanceUnits: 'Metres' },
    job: { jobName: name },
  } as unknown as JxlDocument;
}

describe('showing several files together', () => {
  it('is the lead itself when it is the only file', () => {
    const lead = job('A', [['1', 'CP', 0, 0]]);
    const { doc, parts } = showTogether({ name: 'a.jxl', size: 10, doc: lead }, []);
    expect(doc).toBe(lead);
    expect(parts).toEqual([{ name: 'a.jxl', source: lead, first: 0, count: 1 }]);
  });

  it("numbers the other files' points on from the lead's, and leaves the files as read", () => {
    const lead = job('A', [
      ['1', 'CP', 0, 0],
      ['2', 'TREE', 5, 5],
    ]);
    const other = job('B', [
      ['1', 'CP', 0, 0],
      ['50', 'TREE', 9, 9],
      ['51', 'TREE', 10, 9],
    ]);
    const { doc, parts } = showTogether({ name: 'a.jxl', size: 10, doc: lead }, [{ name: 'b.jxl', size: 2048, doc: other }]);
    expect(doc.points.map((p) => [p.index, p.name])).toEqual([
      [0, '1'],
      [1, '2'],
      [2, '1'],
      [3, '50'],
      [4, '51'],
    ]);
    // The lead's own points, so placing it moves them on the map at once.
    expect(doc.points[0]).toBe(lead.points[0]);
    // A copy of the other's: the field book's copy, which comparing days reads, is untouched.
    doc.points[3].coords.mapLat = 0;
    expect(other.points[1].coords.mapLat).toBeCloseTo(LAT0 + 9 * M_LAT, 12);
    expect(other.points[1].index).toBe(1);
    expect(parts.map((p) => [p.name, p.first, p.count])).toEqual([
      ['a.jxl', 0, 2],
      ['b.jxl', 2, 3],
    ]);
    expect(partOf(parts, 1)?.name).toBe('a.jxl');
    expect(partOf(parts, 2)?.name).toBe('b.jxl');
    expect(partOf(parts, 5)).toBeUndefined();
    expect(partPoints(doc, parts[1]).map((p) => p.name)).toEqual(['1', '50', '51']);
    // Each file's details, after a heading that names it.
    expect(doc.metadata.map((s) => s.title)).toEqual(['Job', 'File', 'Job']);
    expect(doc.metadata[1].entries).toEqual([
      ['Name', 'b.jxl'],
      ['Size', '2.0 KB'],
    ]);
    // The lead's coordinate system and job stand for all of them.
    expect(doc.job.jobName).toBe('A');
    expect(doc.crs).toBe(lead.crs);
  });

  it('shows two days of the sample job, each file with its own points on the map', async () => {
    const jxl = new Uint8Array(readFileSync(resolve(__dirname, '../public/sample.jxl')));
    const csv = new Uint8Array(readFileSync(resolve(__dirname, '../public/sample.csv')));
    const a = await readSurvey(jxl, 'sample.jxl', { align: true, epoch: 2026.9 });
    const b = await readSurvey(csv, 'sample.csv', { align: true, epoch: 2026.9 });
    const { doc, parts } = showTogether({ name: 'sample.jxl', size: jxl.length, doc: a }, [{ name: 'sample.csv', size: csv.length, doc: b }]);
    expect(doc.points).toHaveLength(a.points.length + b.points.length);
    expect(partPoints(doc, parts[1]).every((p) => p.coords.mapLat !== undefined)).toBe(true);
    expect(doc.points.every((p, i) => p.index === i)).toBe(true);
  });
});

describe('linework of several files', () => {
  const a = job('A', [
    ['1', 'FENCL BL', 0, 0],
    ['2', 'FENCL', 10, 0],
  ]);
  // The next day picks the fence up where it left off, in a file of its own.
  const b = job('B', [
    ['3', 'FENCL', 20, 0],
    ['4', 'FENCL EL', 30, 0],
    ['5', 'BLDG BL', 0, 10],
    ['6', 'BLDG', 5, 10],
    ['7', 'BLDG CL', 5, 15],
  ]);
  const { doc, parts } = showTogether({ name: 'a.jxl', size: 1, doc: a }, [{ name: 'b.jxl', size: 1, doc: b }]);
  const files = parts.map((part) => ({ points: partPoints(doc, part), unit: 1 }));

  it('never runs a line from one file into the next', () => {
    const together = lineworkForFiles(files, lib);
    const fences = together.figures.filter((f) => f.code === 'FENCL' && !f.offset);
    expect(fences.map((f) => f.nodes.map((n) => n.index))).toEqual([
      [0, 1],
      [2, 3],
    ]);
    // Read as one job, the fence would have been one line through all four.
    expect(lineworkFor(doc, lib).figures.filter((f) => f.code === 'FENCL' && !f.offset)[0].nodes).toHaveLength(4);
  });

  it('numbers the figures as one set, each in its place in both lists', () => {
    const together = lineworkForFiles(files, lib);
    expect(together.figures.length).toBe(together.lines.features.length);
    together.figures.forEach((f, i) => {
      expect(f.fid).toBe(i);
      expect(together.lines.features[i].properties.fid).toBe(i);
      if (f.offset) expect(together.figures[f.offset.of].offset).toBeUndefined();
    });
    expect([...together.onLines].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('draws each line where the file alone would', () => {
    const alone = lineworkFor({ points: partPoints(doc, parts[1]) }, lib);
    const together = lineworkForFiles(files, lib);
    const by = together.figures.length - alone.figures.length;
    const flat = (g: LineString | Polygon) => (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates).flat();
    expect(alone.lines.features.length).toBeGreaterThan(1);
    alone.lines.features.forEach((f, i) => {
      const here = flat(together.lines.features[i + by].geometry);
      // A different middle for the plane moves nothing by more than a hair.
      flat(f.geometry).forEach((v, k) => expect(here[k]).toBeCloseTo(v, 9));
    });
  });
});
