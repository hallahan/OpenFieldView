// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bookPath, formatDay, localDay, parseBookPath } from './api';
import { contextFeatures, readSurvey, signatureOf, SURVEY_FILE } from './open';
import { decide, overlap, SAME_JOB } from '../worker/versions';

const bytes = (path: string) => new Uint8Array(readFileSync(resolve(__dirname, path)));
const jxl = bytes('../public/sample.jxl');
const rw5 = bytes('../public/sample.rw5');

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
    const features = contextFeatures(doc, 'file-1').features;
    expect(features).toHaveLength(29);
    for (const f of features) {
      const [lon, lat] = f.geometry.coordinates;
      expect(lon).toBeGreaterThan(-122.07);
      expect(lon).toBeLessThan(-122.06);
      expect(lat).toBeGreaterThan(37.9);
      expect(lat).toBeLessThan(37.91);
      expect(f.properties).toMatchObject({ file: 'file-1' });
    }
  });

  it('reads an RW5 with the coordinate system it is given', async () => {
    const doc = await readSurvey(rw5, 'sample.rw5', {});
    expect(doc.format).toBe('rw5');
    expect(doc.points.length).toBeGreaterThan(10);
  });

  it('knows which files it can draw', () => {
    for (const name of ['a.jxl', 'A.JOB', 'b.rw5', 'c.vce']) expect(SURVEY_FILE.test(name)).toBe(true);
    for (const name of ['a.csv', 'a.kml', 'a.jpg', 'jxl']) expect(SURVEY_FILE.test(name)).toBe(false);
  });
});

describe("recognising a job that's been saved again", () => {
  it('fingerprints a job by its points', async () => {
    const a = signatureOf(await readSurvey(jxl, 'sample.jxl'));
    expect(a).toHaveLength(29);
    expect(a).toEqual([...a].sort((x, y) => x - y));
    // Reading it again, or with the imagery shift on, gives the same fingerprint.
    expect(signatureOf(await readSurvey(jxl, 'other name.jxl', { align: true, epoch: 2026.9 }))).toEqual(a);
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
