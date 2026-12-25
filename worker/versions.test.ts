import { describe, expect, it } from 'vitest';
import { decide, kindOf, overlap, packSignature, safeFileName, slugify, unpackSignature, type Existing } from './versions';

const job: Existing = { logicalId: 'job', name: 'Main St.job', kind: 'survey', sha256: 'a'.repeat(64), signature: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
const layer: Existing = { logicalId: 'layer', name: 'limits.kml', kind: 'overlay', sha256: 'b'.repeat(64) };

describe('what an uploaded file is', () => {
  it('knows the kinds of file a field book keeps', () => {
    expect(kindOf('TOPO.JXL')).toBe('survey');
    expect(kindOf('a.b.job')).toBe('survey');
    expect(kindOf('limits.kmz')).toBe('overlay');
    expect(kindOf('IMG_0042.JPG')).toBe('photo');
    expect(kindOf('base.dwg')).toBe('drawing');
    expect(kindOf('codes.fxl')).toBe('library');
    expect(kindOf('g18us.ggf')).toBe('geoid');
    for (const name of ['p.vcl', 'p.vce~', 'net.asc', 'marks.ds', 'control.txt', 'control.xlsx']) expect(kindOf(name)).toBe('survey');
    for (const name of ['a.dxf', 'a.dgn', 'topo.shp', 'topo.shp.zip', 'A1.rxl', 'A1.xml']) expect(kindOf(name)).toBe('drawing');
    expect(kindOf('limits.geojson')).toBe('overlay');
    expect(kindOf('notes.docx')).toBe('other');
    expect(kindOf('no extension')).toBe('other');
  });

  it('skips bytes the book already has, whatever they are called', () => {
    expect(decide([job, layer], { name: 'renamed.kml', sha256: 'b'.repeat(64) })).toEqual({ action: 'duplicate', logicalId: 'layer', of: 'limits.kml' });
  });

  it('takes the same name as a newer version', () => {
    expect(decide([job, layer], { name: 'LIMITS.kml', sha256: 'c'.repeat(64) })).toEqual({ action: 'version', logicalId: 'layer', reason: 'name', of: 'limits.kml' });
  });

  it('takes a renamed job with mostly the same points as a newer version', () => {
    const more = [...job.signature!, 11, 12, 13, 14];
    expect(decide([job, layer], { name: 'Main St 12-19.jxl', sha256: 'c'.repeat(64), signature: more })).toMatchObject({ action: 'version', logicalId: 'job', reason: 'content' });
    // A job on the same control with different shots is its own file.
    expect(decide([job, layer], { name: 'Other.jxl', sha256: 'c'.repeat(64), signature: [1, 2, 3, 20, 21, 22, 23, 24, 25, 26] })).toEqual({ action: 'new' });
    // Two tiny files that happen to share a point aren't enough to go on.
    expect(decide([{ ...job, signature: [1, 2] }], { name: 'Other.jxl', sha256: 'c'.repeat(64), signature: [1, 2] })).toEqual({ action: 'new' });
    // Points only say something about survey files.
    expect(decide([job], { name: 'Main St.kml', sha256: 'c'.repeat(64), signature: job.signature })).toEqual({ action: 'new' });
  });

  it('matches a list of points by its name alone', () => {
    // The job's own points exported as a CSV are a file of their own, not the job saved again.
    expect(decide([job, layer], { name: 'Main St.csv', sha256: 'c'.repeat(64), signature: job.signature })).toEqual({ action: 'new' });
    // And a job is never a new version of a list of its points.
    const list = { ...job, logicalId: 'list', name: 'control.csv', sha256: 'd'.repeat(64) };
    expect(decide([list], { name: 'Main St.jxl', sha256: 'c'.repeat(64), signature: job.signature })).toEqual({ action: 'new' });
    expect(decide([list], { name: 'all points.csv', sha256: 'c'.repeat(64), signature: [...job.signature!, 11, 12] })).toEqual({ action: 'new' });
    expect(decide([list], { name: 'Control.CSV', sha256: 'c'.repeat(64) })).toEqual({ action: 'version', logicalId: 'list', reason: 'name', of: 'control.csv' });
  });

  it('matches an office project by its name alone', () => {
    // The project holds the points of the job imported into it, and isn't the job saved again, or the other way around.
    const project = { ...job, logicalId: 'project', name: 'Main St.vce', sha256: 'd'.repeat(64) };
    expect(decide([job], { name: 'Main St.vce', sha256: 'c'.repeat(64), signature: job.signature })).toEqual({ action: 'new' });
    expect(decide([project], { name: 'Main St day 2.jxl', sha256: 'c'.repeat(64), signature: job.signature })).toEqual({ action: 'new' });
    expect(decide([project], { name: 'Side St.vce', sha256: 'c'.repeat(64), signature: job.signature })).toEqual({ action: 'new' });
    expect(decide([project], { name: 'main st.VCE', sha256: 'c'.repeat(64) })).toEqual({ action: 'version', logicalId: 'project', reason: 'name', of: 'Main St.vce' });
  });

  it('measures shared points against the smaller file', () => {
    expect(overlap([1, 2, 3, 4], [3, 4])).toBe(1);
    expect(overlap([1, 2, 3, 4], [4, 5, 6, 7])).toBe(0.25);
    expect(overlap([], [1])).toBe(0);
  });

  it('packs point hashes for the trip to the server', () => {
    const hashes = [0, 1, 0x7fffffff, 0xffffffff, 123456789];
    expect(unpackSignature(packSignature(hashes))).toEqual(hashes);
    expect(unpackSignature(packSignature(Array.from({ length: 4000 }, (_, i) => i * 1000)))).toHaveLength(4000);
    expect(unpackSignature('')).toBeUndefined();
    expect(unpackSignature('not base64 !!')).toBeUndefined();
  });

  it('makes names safe for addresses and storage', () => {
    expect(slugify('12-345 Main Street — Topo!')).toBe('12-345-main-street-topo');
    expect(slugify('Ñandú Café')).toBe('nandu-cafe');
    expect(slugify('???')).toBe('book');
    expect(safeFileName('Photos/IMG 0042.jpg')).toBe('Photos_IMG 0042.jpg');
    expect(safeFileName('..\\..\\secret')).toBe('__.._secret');
    expect(safeFileName('  ')).toBe('file');
  });
});
