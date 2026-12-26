import { describe, expect, it } from 'vitest';
import { encodePoints, type PointRow } from '../src/pointtable';
import { bookText, partOfTable, tablesToRead, type BookTextInput, type TextBook, type TextTable } from './booktext';
import type { McpFile } from './mcp';

const ORIGIN = 'https://openfieldview.org';

const row = (name: string, north: number, east: number, code: string, elevation?: number): PointRow => ({
  name,
  code,
  north,
  east,
  ...(elevation === undefined ? {} : { elevation }),
  lat: 37.5 + north / 1e7,
  lon: -122.3 + east / 1e7,
  type: 'GNSS',
});
const DAY_ONE = [row('1', 5000, 5000, 'CP', 100), row('2', 5000, 5100, 'EP1', 101)];
const DAY_TWO = [...DAY_ONE.map((p) => (p.name === '2' ? { ...p, east: 5100.5 } : p)), row('3', 5100, 5100, 'EP1', 102)];
const tableText = (rows: PointRow[]) => encodePoints({ unit: 'sft', system: 'California Zone 3', rows });

const file = (id: number, logicalId: string, name: string, kind: string, day: string, pointsSize: number | null = null): McpFile => ({
  id,
  logicalId,
  name,
  kind,
  day,
  stamp: `${day}T20-00-0${id}Z`,
  size: 2048,
  pointsSize,
});

const FILES = [
  file(1, 'job', '12-345 Main St.job', 'survey', '2026-12-18', tableText(DAY_ONE).length),
  file(2, 'csv', 'control.csv', 'survey', '2026-12-18'),
  file(3, 'photo', 'IMG_0001.jpg', 'photo', '2026-12-18'),
  file(4, 'job', '12-345 Main St.job', 'survey', '2026-12-19', tableText(DAY_TWO).length),
];

const book = (extra: Partial<TextBook> = {}): TextBook => ({
  id: 'k7m2xq',
  name: '12-345 Main St',
  summary: { points: 3, crs: 'California Zone 3 · NAD83(2011)', bounds: [-122.3, 37.5, -122.2, 37.6] },
  hasPassword: false,
  files: FILES,
  ...extra,
});

const whole = (f: McpFile, rows: PointRow[]): TextTable => partOfTable(f, tableText(rows), tableText(rows).length, tableText(rows).length, 2000)!;
const input = (extra: Partial<BookTextInput> = {}): BookTextInput => ({ origin: ORIGIN, book: book(), open: true, tables: [whole(FILES[3], DAY_TWO)], ...extra });

/** The text a reader that drops the tags would get. */
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c))).replace(/\s+/g, ' ');

describe('a field book as text in its page', () => {
  it('says that a showcase book is simulated before anything it holds', () => {
    const text = words(bookText(input({ book: book({ simulated: 'A made-up road job.' }) })));
    expect(text).toContain('The field data in this book is simulated.');
    expect(text).toContain('A made-up road job.');
    expect(text.indexOf('simulated')).toBeLessThan(text.indexOf('Coordinate system'));
    expect(words(bookText(input()))).not.toContain('simulated');
  });

  it('says what the book is, where, and what it holds', () => {
    const html = bookText(input());
    expect(html).toMatch(/^<section id="book-text" class="book-text" aria-label="This field book as text">/);
    const text = words(html);
    expect(text).toContain('12-345 Main St');
    expect(text).toContain('Anyone with this link can see the field book');
    expect(text).toContain('Coordinate system: California Zone 3 · NAD83(2011)');
    expect(text).toContain('around latitude 37.55000, longitude -122.25000');
    expect(text).toContain('Dec 18, 2026 (3 uploads), Dec 19, 2026 (1 upload)');
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/2026-12-18"`);
    // The newest version of each file, with a download link while there's no password.
    expect(text).toContain('12-345 Main St.job');
    expect(text).toMatch(/2 \(2026-12-18, 2026-12-19\)/);
    expect(html).toContain(`href="${ORIGIN}/api/books/k7m2xq/files/4"`);
    expect(html).not.toContain(`href="${ORIGIN}/api/books/k7m2xq/files/1"`);
  });

  it('lists the points with their coordinates and codes', () => {
    const html = bookText(input());
    const text = words(html);
    expect(text).toContain('3 points, uploaded Dec 19, 2026. Northing, easting and elevation are in US survey feet on California Zone 3.');
    expect(html).toContain('<tr><td>2</td><td>5000</td><td>5100.5</td><td>101</td><td>EP1</td><td>37.5005</td>');
    expect(html).toContain('<td>GNSS</td></tr><tr><td>3</td>');
    expect(text).toContain('Feature codes: EP1 (2), CP (1).');
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/list_points?code=EP1"`);
  });

  it('links each later day of a survey file to what changed, and to the tools', () => {
    const html = bookText(input());
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/what_changed?day=2026-12-19"`);
    expect(words(html)).toContain('What changed in 12-345 Main St.job on Dec 19, 2026 , since Dec 18, 2026');
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/2026-12-19?since=2026-12-18"`);
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/get_field_book"`);
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/measure?points=1,2"`);
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/list_points?near.point=1&#38;near.radius=100"`);
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools"`);
    // A survey file whose points haven't been tabled yet says why, and offers the file as text.
    expect(words(html)).toContain("control.csv: its points haven't been listed for assistants yet");
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/read_file?file=control.csv"`);
  });

  it('shows one day of the book as it stood', () => {
    const html = bookText(input({ day: '2026-12-18', tables: [whole(FILES[0], DAY_ONE)] }));
    const text = words(html);
    expect(text).toContain('12-345 Main St, as it stood on Dec 18, 2026');
    expect(text).toContain('2 points, uploaded Dec 18, 2026');
    expect(html).toContain(`href="${ORIGIN}/api/books/k7m2xq/files/1"`);
    expect(html).not.toContain('what_changed');
    expect(words(bookText(input({ day: '2026-12-01', tables: [] })))).toContain('Nothing had been uploaded by Dec 1, 2026.');
  });

  it('keeps the files and points of a book with a password to those who have it', () => {
    const locked = bookText(input({ book: book({ hasPassword: true }), open: false, tables: [] }));
    const text = words(locked);
    expect(text).toContain('12-345 Main St');
    expect(text).toContain('This field book has a view password.');
    expect(text).toContain('2 days, the last Dec 19, 2026');
    expect(text).not.toContain('control.csv');
    expect(locked).not.toContain('/api/books/');
    expect(locked).not.toContain('<table>');
    // A browser that has unlocked it sees the lot, but no download links: those need the password, and so do the tools.
    const unlocked = bookText(input({ book: book({ hasPassword: true }) }));
    expect(words(unlocked)).toContain('which this browser has given');
    expect(unlocked).toContain('<table>');
    expect(unlocked).not.toContain('/api/books/');
    expect(words(unlocked)).toContain('each of these links needs password=... added');
  });

  it('names what assistants added apart from the files, each with a link to read it', () => {
    const aiLayers = [
      { id: 'a1', name: 'Record map <sheet 1>', kind: 'image', madeBy: 'Claude', day: '2026-12-18' },
      { id: 'a2', name: 'Codes checked', kind: 'points', madeBy: 'Gemini', day: '2026-12-19' },
    ];
    const html = bookText(input({ aiLayers }));
    const text = words(html);
    expect(text).toContain('AI layers 2 layers added by AI assistants. They were not measured in the field');
    expect(text).toContain('it can never change a field file');
    expect(text).toContain('Record map <sheet 1> : an image placed on the ground, made by Claude on Dec 18, 2026.');
    expect(text).toContain('Codes checked : a copy of survey points with changes, made by Gemini on Dec 19, 2026.');
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/get_ai_layer?layer=a2"`);
    expect(html).not.toContain('<sheet');
    // After the files and points, never among them.
    expect(html.indexOf('<h3>AI layers</h3>')).toBeGreaterThan(html.lastIndexOf('</table>'));
    // A day's page leaves out what was added after it; a book with none says nothing; a locked page names none.
    const dayOne = words(bookText(input({ aiLayers, day: '2026-12-18', tables: [whole(FILES[0], DAY_ONE)] })));
    expect(dayOne).toContain('1 layer added by AI assistants');
    expect(dayOne).not.toContain('Codes checked');
    expect(bookText(input())).not.toContain('AI layers');
    expect(bookText(input({ aiLayers, book: book({ hasPassword: true }), open: false, tables: [] }))).not.toContain('Record map');
  });

  it("keeps what was typed in the field from breaking out of the page", () => {
    const sly = [row('<script>alert(1)</script>', 5000, 5000, '"><img src=x onerror=alert(1)>', 100)];
    const f = { ...FILES[3], name: '</section><b>job</b>.job' };
    const html = bookText(input({ book: book({ name: 'A <b>bold</b> & "quoted" book', files: [f] }), tables: [whole(f, sly)] }));
    expect(html).not.toMatch(/<script|<img|<b>|<\/section><b>/);
    expect(html.match(/<\/section>/g)).toHaveLength(1);
    expect(words(html)).toContain('A <b>bold</b> & "quoted" book');
  });

  it('reads the newest survey files first, and only so much of each', () => {
    expect(tablesToRead(book(), undefined).map((f) => f.id)).toEqual([4]);
    expect(tablesToRead(book(), '2026-12-18').map((f) => f.id)).toEqual([1]);

    const many = Array.from({ length: 500 }, (_, i) => row(`P${i}`, 5000 + i, 5000, 'EP', 100));
    const text = tableText(many);
    // A table cut short at a byte count: the part line at the end is dropped, and the total guessed.
    const read = Math.floor(text.length / 4);
    const part = partOfTable(FILES[3], text.slice(0, read), read, text.length, 2000)!;
    expect(part.whole).toBe(false);
    expect(part.count).toBeGreaterThan(100);
    // Whole lines only: the last one kept is a whole point.
    expect(part.lines.trimEnd().split('\n')).toHaveLength(part.count);
    expect(part.lines.trimEnd().split('\n').at(-1)!.split('\t')).toHaveLength(8);
    expect(part.firstTwo).toEqual(['P0', 'P1']);
    expect(part.codes).toBeUndefined();
    expect(part.about).toBeGreaterThan(400);
    expect(part.about).toBeLessThan(600);
    // Read whole but more points than there's room for.
    const capped = partOfTable(FILES[3], text, text.length, text.length, 120)!;
    expect(capped).toMatchObject({ whole: false, about: 500 });
    expect(capped.count).toBe(120);
    const html = bookText(input({ tables: [capped] }));
    expect(words(html)).toContain('The first 120 points of about 500');
    expect(html).toContain(`href="${ORIGIN}/b/k7m2xq/tools/list_points?limit=1000&#38;offset=120"`);
    expect(html).toContain(`href="${ORIGIN}/api/books/k7m2xq/files/4/points"`);
    expect(partOfTable(FILES[3], 'not a table', 11, 11, 10)).toBeUndefined();
  });
});
