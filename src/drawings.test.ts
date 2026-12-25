import { describe, expect, it } from 'vitest';
import { bundleShapefiles, isDrawing, NotADrawing, readAnyDrawing, textOf, type Placed } from './drawings';
import { zip } from './fixtures/zip';
import { mayKeep, worthKeeping } from './open';
import { readZip } from './zip';

const bytes = (s: string) => new TextEncoder().encode(s);
const DXF = '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nEP\n10\n0\n20\n0\n11\n5\n21\n5\n0\nENDSEC\n0\nEOF';

describe('telling one drawing from another', () => {
  it('goes by what is inside, not the name', async () => {
    expect((await readAnyDrawing(bytes(DXF), 'plan.txt')).what).toBe('DXF drawing');
    expect(isDrawing(bytes('<?xml version="1.0"?><LandXML version="1.2">'))).toBe(true);
    expect(isDrawing(bytes('1,2,3,4,5'))).toBe(false);
  });

  it('reads text saved in 16-bit letters', () => {
    expect(textOf(new Uint8Array([0xff, 0xfe, 0x48, 0, 0x69, 0]))).toBe('Hi');
    expect(textOf(new Uint8Array([0xfe, 0xff, 0, 0x48, 0, 0x69]))).toBe('Hi');
    expect(textOf(bytes('Hi'))).toBe('Hi');
  });

  it('says what a file that could have been one is not', async () => {
    await expect(readAnyDrawing(bytes('<Settings/>'), 'settings.xml')).rejects.toBeInstanceOf(NotADrawing);
    await expect(readAnyDrawing(zip({ 'a.jpg': 'x' }), 'photos.zip')).rejects.toBeInstanceOf(NotADrawing);
  });

  it('keeps the last few it read', () => {
    expect(readAnyDrawing(bytes(DXF), 'same.dxf')).toBe(readAnyDrawing(bytes(DXF), 'same.dxf'));
  });
});

describe('putting shapefiles together', () => {
  const placed = (path: string, content = path): Placed => ({ file: new File([content], path.split('/').pop()!, { lastModified: 1e12 }), path });
  const inside = async (f: Placed) => readZip(new Uint8Array(await f.file.arrayBuffer())).map((e) => e.name);

  it('makes one file of a folder’s shapefiles, and leaves the rest', async () => {
    const out = await bundleShapefiles([placed('day/EP.shp'), placed('day/EP.dbf'), placed('day/EP.sbn'), placed('day/Signs.shp'), placed('day/Signs.prj'), placed('day/other.dbf'), placed('day/job.jxl')]);
    expect(out.map((f) => f.path)).toEqual(['day/EP.sbn', 'day/job.jxl', 'day/day.shp.zip']);
    expect(await inside(out[2])).toEqual(['EP.dbf', 'EP.shp', 'Signs.prj', 'Signs.shp']);
  });

  it('is the same bytes for the same files, in whatever order they come', async () => {
    const files = [placed('EP.shp'), placed('EP.dbf'), placed('EP.prj')];
    const [a] = await bundleShapefiles(files);
    const [b] = await bundleShapefiles([...files].reverse());
    expect(a.path).toBe('EP.shp.zip');
    expect(new Uint8Array(await a.file.arrayBuffer())).toEqual(new Uint8Array(await b.file.arrayBuffer()));
  });

  it('names files picked with no folder for what they are', async () => {
    const [out] = await bundleShapefiles([placed('Signs.shp'), placed('EP.shp'), placed('EP.dbf')]);
    expect(out.file.name).toBe('EP and 1 more.shp.zip');
  });

  it('leaves a .shp by itself, and parts with no .shp', async () => {
    const files = [placed('a/EP.shp'), placed('b/table.dbf')];
    expect(await bundleShapefiles(files)).toEqual(files);
  });
});

describe('sorting the files of a folder', () => {
  const file = (name: string, content: string | Uint8Array) => new File([content as BlobPart], name);

  it('looks into a file whose name could mean anything', async () => {
    const kept: [string, string | Uint8Array, boolean][] = [
      ['control.txt', '1,2050000,6100000,53.4,CP\n2,2050010,6100010,53.5,EP', true],
      ['notes.txt', 'Set up on CP1, checked CP2.\nBattery low.', false],
      ['A1.xml', '<?xml version="1.0"?><LandXML version="1.2"></LandXML>', true],
      ['settings.xml', '<?xml version="1.0"?><Settings/>', false],
      ['topo.zip', zip({ 'EP.shp': 'x', 'EP.dbf': 'x' }), true],
      ['photos.zip', zip({ 'a.jpg': 'x' }), false],
      ['limits.json', '{"type":"FeatureCollection","features":[]}', true],
      ['package.json', '{"name":"x"}', false],
      ['LEVEL.DAT', 'For M5|Adr     1|TO  LEVEL.DAT                 |', true],
      ['cache.dat', 'x', false],
      ['plan.dxf', 'x', true],
      ['report.pdf', 'x', false],
    ];
    for (const [name, content, keep] of kept) expect([name, await worthKeeping(file(name, content))]).toEqual([name, keep]);
  });

  it('passes over most of a folder by name', () => {
    for (const name of ['a.dbf', 'a.dat', 'a.txt', 'a.xlsx', 'a.zip', 'a.json']) expect(mayKeep(name)).toBe(true);
    for (const name of ['a.pdf', 'a.docx', 'Thumbs.db', 'a.lnk']) expect(mayKeep(name)).toBe(false);
  });
});
