import { describe, expect, it } from 'vitest';
import type { BookFile } from './api';
import { planBookZip, safeName, STORED } from './bookzip';

let id = 0;
const file = (name: string, day: string, time: string, more: Partial<BookFile> = {}): BookFile => ({
  id: ++id,
  logicalId: `f${id}`,
  name,
  kind: 'survey',
  size: 1000,
  sourceSize: null,
  sha256: 'x',
  day,
  stamp: `${day}T${time}Z`.replace(/[-:]/g, ''),
  createdAt: `${day}T${time}.000Z`,
  hasPoints: false,
  ...more,
});
const options = { url: 'https://openfieldview.org/b/k3x9wq', today: '2026-12-21', kindOf: (f: BookFile) => (f.kind === 'photo' ? 'Photo' : 'Job file') };

describe('the zip of a field book', () => {
  it('puts every file in a folder for the day it was added', () => {
    const first = file('Topo.jxl', '2026-12-19', '18:00:00');
    const again = file('Topo.jxl', '2026-12-20', '17:30:00', { logicalId: first.logicalId, size: 1500 });
    const photo = file('IMG_0001.jpg', '2026-12-19', '18:05:00', { kind: 'photo', size: 250_000 });
    const plan = planBookZip({ name: 'Walnut Creek topo' }, [again, photo, first], options);
    expect(plan.name).toBe('Walnut Creek topo 2026-12-21.zip');
    expect(plan.entries.map((e) => e.path)).toEqual(['Walnut Creek topo/2026-12-19/Topo.jxl', 'Walnut Creek topo/2026-12-19/IMG_0001.jpg', 'Walnut Creek topo/2026-12-20/Topo.jxl']);
    expect(plan.bytes).toBe(252_500);
    expect(plan.about.path).toBe('Walnut Creek topo/About this field book.txt');
    const about = plan.about.text.split('\r\n');
    expect(about[0]).toBe('Walnut Creek topo');
    expect(about[1]).toBe('A field book from OpenFieldView: https://openfieldview.org/b/k3x9wq');
    expect(about[2]).toBe('Downloaded 2026-12-21.');
    expect(about[3]).toBe('3 files, 246.6 KB, added on 2 days.');
    // Each day, then its files, with which version each is.
    expect(about).toContain('  Topo.jxl  (Job file, 1000 B, added 2026-12-19 18:00:00, version 1 of 2)');
    expect(about).toContain('  IMG_0001.jpg  (Photo, 244.1 KB, added 2026-12-19 18:05:00)');
    expect(about).toContain('  Topo.jxl  (Job file, 1.5 KB, added 2026-12-20 17:30:00, version 2 of 2)');
    expect(about.indexOf('2026-12-19')).toBeLessThan(about.indexOf('2026-12-20'));
  });

  it('tells apart two files of one name added on one day', () => {
    const plan = planBookZip({ name: 'Book' }, [file('Topo.jxl', '2026-12-19', '08:00:00'), file('Topo.jxl', '2026-12-19', '15:00:00'), file('topo.JXL', '2026-12-19', '16:00:00'), file('README', '2026-12-19', '16:00:00'), file('README', '2026-12-19', '17:00:00')], options);
    // Windows takes names that differ only in case for one file.
    expect(plan.entries.map((e) => e.path)).toEqual(['Book/2026-12-19/Topo.jxl', 'Book/2026-12-19/Topo (2).jxl', 'Book/2026-12-19/README', 'Book/2026-12-19/topo (3).JXL', 'Book/2026-12-19/README (2)']);
  });

  it("holds an earlier day's page as the book stood then", () => {
    const files = [file('a.jxl', '2026-12-18', '10:00:00'), file('b.jxl', '2026-12-19', '10:00:00'), file('c.jxl', '2026-12-20', '10:00:00')];
    const plan = planBookZip({ name: 'Book' }, files, { ...options, upTo: '2026-12-19', system: 'NAD83(2011) / California zone 3' });
    expect(plan.entries.map((e) => e.file.name)).toEqual(['a.jxl', 'b.jxl']);
    expect(plan.name).toBe('Book 2026-12-19.zip');
    expect(plan.about.text).toContain('As it stood at the end of 2026-12-19. Downloaded 2026-12-21.');
    expect(plan.about.text).toContain('Coordinate system: NAD83(2011) / California zone 3');
  });

  it('makes names a file system takes', () => {
    expect(safeName('12-345: Main St / "Phase 2"?')).toBe('12-345 Main St Phase 2');
    expect(safeName('site: notes?.txt')).toBe('site notes.txt');
    expect(safeName('con.txt')).toBe('_con.txt');
    expect(safeName('Control.jxl')).toBe('Control.jxl');
    expect(safeName('  ...  ')).toBe('Field book');
    expect(safeName('a'.repeat(200)).length).toBe(80);
    const plan = planBookZip({ name: '../../evil' }, [file('..\\..\\x.jxl', '2026-12-19', '10:00:00')], options);
    expect(plan.entries[0].path).toBe('evil/2026-12-19/x.jxl');
  });

  it('knows which files are packed already', () => {
    for (const name of ['IMG_1.JPG', 'a.jpeg', 'site.kmz', 'base.dwg', 'plan.pdf']) expect(STORED.test(name)).toBe(true);
    for (const name of ['Topo.jxl', 'Topo.job', 'points.csv', 'area.kml', 'Sketch.sketch.json']) expect(STORED.test(name)).toBe(false);
  });
});
