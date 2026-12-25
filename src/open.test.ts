// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bookPath, formatDay, localDay, parseBookPath } from './api';
import { zip } from './fixtures/zip';
import { isPointsList, isUnknownText, readSurvey, signatureOf, SURVEY_FILE, surveyText, unknownFile } from './open';
import { decide, overlap, SAME_JOB } from '../worker/versions';

const bytes = (path: string) => new Uint8Array(readFileSync(resolve(__dirname, path)));
const jxl = bytes('../public/sample.jxl');
const rw5 = bytes('../public/sample.rw5');
const csv = bytes('../public/sample.csv');

/** The sample job a day later: every point it had, and three more shots. */
function nextDay(): Uint8Array {
  const text = new TextDecoder().decode(jxl);
  const shots = [1, 2, 3]
    .map((i) => `<Point><ID>0000009${i}</ID><Name>30${i}</Name><Code>CURB</Code><Grid><North>${657200 + i * 8}</North><East>${1862320 + i * 6}</East><Elevation>42.1</Elevation></Grid></Point>`)
    .join('');
  return new TextEncoder().encode(text.replace('</Reductions>', `${shots}</Reductions>`));
}

describe('reading a field book file on its own', () => {
  it('places a job on the map, grid-only points included', async () => {
    const doc = await readSurvey(jxl, 'sample.jxl', { align: true, epoch: 2026.9 });
    expect(doc.points).toHaveLength(29);
    for (const p of doc.points) {
      const [lon, lat] = [p.coords.mapLon!, p.coords.mapLat!];
      expect(lon).toBeGreaterThan(-122.07);
      expect(lon).toBeLessThan(-122.06);
      expect(lat).toBeGreaterThan(37.9);
      expect(lat).toBeLessThan(37.91);
    }
  });

  it('reads an RW5 with the coordinate system it is given', async () => {
    const doc = await readSurvey(rw5, 'sample.rw5', {});
    expect(doc.format).toBe('rw5');
    expect(doc.points.length).toBeGreaterThan(10);
  });

  it('places a points file where the job it came from is', async () => {
    const doc = await readSurvey(csv, 'sample.csv', { align: true, epoch: 2026.9 });
    expect(doc.format).toBe('csv');
    const job = await readSurvey(jxl, 'sample.jxl', { align: true, epoch: 2026.9 });
    expect(doc.points.filter((p) => p.coords.mapLat !== undefined)).toHaveLength(29);
    for (const p of doc.points) {
      const same = job.points.find((q) => q.name === p.name)!;
      // A thousandth of a foot of rounding is a few millionths of a second of arc.
      expect(Math.abs(p.coords.mapLat! - same.coords.mapLat!)).toBeLessThan(1e-8);
      expect(Math.abs(p.coords.mapLon! - same.coords.mapLon!)).toBeLessThan(1e-8);
    }
  });

  it("reads a points file in the field book's units and column order", async () => {
    const text = new TextEncoder().encode('1,5000,6000,100,CP\n2,5100,6200,101,EP');
    const book = { input: 'EPSG:6419', proj4: '+proj=lcc +lat_0=36.5 +lon_0=-120.5 +lat_1=38.4333333333333 +lat_2=37.0666666666667 +x_0=2000000 +y_0=500000 +ellps=GRS80 +units=m +no_defs' };
    const plain = await readSurvey(text, 'control.csv', { projection: book });
    expect(plain.points[0].coords.north).toBeCloseTo((5000 * 1200) / 3937, 9);
    const meters = await readSurvey(text, 'control.csv', { projection: { ...book, units: 'm', order: 'PENZD' } });
    expect(meters.points[0].coords).toMatchObject({ east: 5000, north: 6000, elevation: 100 });
    // Assumed coordinates: read, but not put on the map.
    expect(meters.points.filter((p) => p.coords.mapLat !== undefined)).toHaveLength(0);
  });

  it('says so when a .csv is not a list of points', async () => {
    await expect(readSurvey(new TextEncoder().encode('Date,Crew,Hours\n2026-12-19,Two,8'), 'hours.csv')).rejects.toThrow(/No points found/);
  });

  it('knows which files it can draw', () => {
    for (const name of ['a.jxl', 'A.JOB', 'b.rw5', 'c.vce', 'a.csv', 'topo.dwg', 'TOPO.DWG']) expect(SURVEY_FILE.test(name)).toBe(true);
    for (const name of ['p.vcl', 'p.vce~', 'net.asc', 'marks.ds', 'control.txt', 'control.xlsx', 'control.xls', 'site.xml']) expect(SURVEY_FILE.test(name)).toBe(true);
    // These are drawn, and never hold points to list.
    for (const name of ['a.kml', 'a.jpg', 'jxl', 'a.dxf', 'a.dgn', 'a.shp', 'a.rxl', 'a.dat']) expect(SURVEY_FILE.test(name)).toBe(false);
  });

  it('knows a list of points from a job: a points file, and a drawing with its COGO points', () => {
    for (const name of ['control.csv', 'control.txt', 'control.xlsx', 'marks.ds', 'net.asc', 'topo.dwg', 'TOPO.DWG']) expect(isPointsList(name)).toBe(true);
    for (const name of ['a.jxl', 'a.job', 'a.rw5', 'a.vce', 'a.vcl']) expect(isPointsList(name)).toBe(false);
  });

  it('reads a drawing by what it is, and says how to save one it cannot read', async () => {
    const old = new Uint8Array(128);
    old.set(new TextEncoder().encode('AC1015'));
    await expect(readSurvey(old, 'topo.dwg')).rejects.toThrow(/AutoCAD 2000 format.*Save As/);
    // Whatever it's called.
    await expect(readSurvey(old, 'topo.csv')).rejects.toThrow(/AutoCAD 2000 format/);
  });
});

describe('a file that is none of them', () => {
  it('says which kinds it reads when it can’t read one', async () => {
    await expect(surveyText(new Uint8Array(200), 'thing.bin')).rejects.toThrow(/Trimble Access jobs/);
    await expect(surveyText(zip({ 'a.txt': 'x' }), 'a.zip')).rejects.toThrow(/no shapefile in it/);
  });
});

describe("recognizing a job that's been saved again", () => {
  it('fingerprints a job by its points', async () => {
    const a = signatureOf(await readSurvey(jxl, 'sample.jxl'));
    expect(a).toHaveLength(29);
    expect(a).toEqual([...a].sort((x, y) => x - y));
    // Reading it again, or with the imagery shift on, gives the same fingerprint.
    expect(signatureOf(await readSurvey(jxl, 'other name.jxl', { align: true, epoch: 2026.9 }))).toEqual(a);
  });

  it('leaves out keyed-in points, which every job on a project starts from', async () => {
    const doc = await readSurvey(jxl, 'sample.jxl');
    const typed = { ...doc, points: doc.points.map((p, i) => (i < 5 ? { ...p, type: 'Keyed in' as const } : p)) };
    const all = signatureOf(doc);
    const some = signatureOf(typed);
    expect(some.length).toBeLessThan(all.length);
    expect(some.every((h) => all.includes(h))).toBe(true);
    expect(signatureOf({ ...doc, points: doc.points.map((p) => ({ ...p, type: 'Keyed in' as const })) })).toEqual([]);
  });

  it('matches the next day’s job to the first, and not to a different job', async () => {
    const day1 = signatureOf(await readSurvey(jxl, 'sample.jxl'));
    const day2 = signatureOf(await readSurvey(nextDay(), '12-345 day 2.jxl'));
    const other = signatureOf(await readSurvey(rw5, 'sample.rw5'));
    expect(day2).toHaveLength(32);
    expect(overlap(day1, day2)).toBe(1);
    expect(overlap(day1, other)).toBeLessThan(SAME_JOB);
    const existing = [{ logicalId: 'x', name: 'sample.jxl', kind: 'survey' as const, sha256: 'a'.repeat(64), signature: day1 }];
    expect(decide(existing, { name: '12-345 day 2.jxl', sha256: 'b'.repeat(64), signature: day2 })).toMatchObject({ action: 'version', reason: 'content' });
    expect(decide(existing, { name: 'control.rw5', sha256: 'c'.repeat(64), signature: other })).toEqual({ action: 'new' });
  });
});

describe('field book addresses', () => {
  it('is the book’s code, then the day', () => {
    expect(bookPath({ id: 'k7m2xq' })).toBe('/b/k7m2xq');
    expect(bookPath({ id: 'k7m2xq' }, '2026-12-19')).toBe('/b/k7m2xq/2026-12-19');
    expect(parseBookPath('/b/k7m2xq')).toEqual({ id: 'k7m2xq', day: undefined });
    expect(parseBookPath('/b/K7M2XQ/2026-12-19/')).toEqual({ id: 'k7m2xq', day: '2026-12-19' });
    expect(parseBookPath('/viewer')).toBeUndefined();
    expect(parseBookPath('/b/k7m2xq/yesterday')).toBeUndefined();
    expect(parseBookPath('/b/')).toBeUndefined();
  });

  it('files uploads under the day where the person is', () => {
    expect(localDay(new Date(2026, 11, 9, 23, 59))).toBe('2026-12-09');
    expect(localDay(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
    expect(formatDay('2026-12-19', { year: 'numeric', month: '2-digit', day: '2-digit' })).toContain('19');
  });
});

describe('a file of a kind the app does not read', () => {
  const GSI = '*110001+0000000000000101 81..10+0000000006000000 82..10+0000000002000000\n';

  it('is told from JobXML, and from a job file that is merely broken', () => {
    expect(isUnknownText('traverse.gsi', GSI)).toBe(true);
    expect(isUnknownText('notes', 'Set 2 nails.')).toBe(true);
    // XML goes to the JobXML reader, whatever it is called, and so does anything named for one.
    expect(isUnknownText('export.dat', '\uFEFF  <?xml version="1.0"?><JOBFile/>')).toBe(false);
    expect(isUnknownText('broken.jxl', 'not xml at all')).toBe(false);
  });

  it('is named for what it is, with what the app does read and what to do', async () => {
    expect(unknownFile('Traverse.GSI')).toContain("doesn't read .gsi files yet");
    expect(unknownFile('notes')).toContain("doesn't read this kind of file yet");
    expect(unknownFile('a.gsi')).toContain('Report it');
    await expect(readSurvey(new TextEncoder().encode(GSI), 'traverse.gsi')).rejects.toThrow("doesn't read .gsi files yet");
    // A broken job still gets the reader's own account of what is wrong with it.
    await expect(readSurvey(new TextEncoder().encode('not xml at all'), 'broken.jxl')).rejects.toThrow('Not valid XML');
  });
});
