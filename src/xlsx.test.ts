import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';
import { writeOle } from './fixtures/ole';
import { zip } from './fixtures/zip';
import { isXls, readXls } from './xls';
import { isXlsx, pointsSheet, readXlsx } from './xlsx';

const cell = (at: string, v: string | number) => (typeof v === 'number' ? `<c r="${at}"><v>${v}</v></c>` : `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`);
const sheet = (rows: (string | number | undefined)[][]) =>
  `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, k) => (v === undefined ? '' : cell(`${String.fromCharCode(65 + k)}${i + 1}`, v))).join('')}</row>`).join('')}</sheetData></worksheet>`;
const workbook = (sheets: Record<string, string>, strings = '') =>
  zip({
    'xl/workbook.xml': `<workbook><sheets>${Object.keys(sheets).map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${Object.keys(sheets).map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    ...(strings ? { 'xl/sharedStrings.xml': strings } : {}),
    ...Object.fromEntries(Object.values(sheets).map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x])),
  });

describe('Excel workbooks', () => {
  it('finds the sheet that is a list of points, under a title and beside others', async () => {
    const book = workbook({ Notes: sheet([['Crew', 'Hours', 'Miles'], ['Two', 8, 41]]), Control: sheet([['CONTROL, 2026'], ['Point', 'Northing', 'Easting', 'Elev', 'Description'], [101, 2050000.125, 6100000.5, 53.4, 'REBAR, CAP'], ['CP2', 2050100, 6100100, 54.1, undefined]]) });
    expect(isXlsx(['xl/workbook.xml'])).toBe(true);
    const doc = parseCsv(await pointsSheet(book), { units: 'usft' });
    expect(doc.points.map((p) => [p.name, p.code])).toEqual([['101', 'REBAR, CAP'], ['CP2', '']]);
    expect(doc.points[0].coords.north).toBeCloseTo((2050000.125 * 1200) / 3937, 6);
  });

  it('reads shared strings, and numbers without the dust Excel leaves on them', async () => {
    const x = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="C1"><v>53.399999999999999</v></c></row></sheetData></worksheet>';
    const [s] = await readXlsx(workbook({ One: x }, '<sst><si><t>no</t></si><si><r><t>Tom &amp; </t></r><r><t xml:space="preserve">Co</t></r></si></sst>'));
    expect(s.rows).toEqual([['Tom & Co', '', '53.4']]);
  });

  it('refuses a workbook with no list of points in it, and columns that can only be something else', async () => {
    await expect(pointsSheet(workbook({ Hours: sheet([['Crew', 'Hours', 'Miles'], ['Two', 8, 41]]) }))).rejects.toThrow(/no sheet that is a list of points/);
    // Feet and meters side by side with no heading: the third number isn't an elevation.
    await expect(pointsSheet(workbook({ Both: sheet([['A', 1940000.1, 591313.2, 6149000.3], ['B', 1940100.1, 591343.7, 6149100.3]]) }))).rejects.toThrow(/no sheet/);
  });
});

/** A record of an old workbook. */
const record = (type: number, body: number[]) => [type & 255, type >> 8, body.length & 255, body.length >> 8, ...body];
const u16 = (n: number) => [n & 255, (n >> 8) & 255];
const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const f64 = (n: number) => [...new Uint8Array(new Float64Array([n]).buffer)];
const letters = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('workbooks from before 2007', () => {
  const start = (kind: number) => record(0x809, [...u16(0x600), ...u16(kind), ...new Array(12).fill(0)]);
  // The strings run over from one record into the next, which starts by saying again how wide its letters are.
  const strings = [...record(0xfc, [...u32(2), ...u32(2), ...u16(5), 0, ...letters('POINT'), ...u16(8), 0, ...letters('IRON')]), ...record(0x3c, [0, ...letters('PIPE')])];
  const globals = (at: number) => [...start(5), ...record(0x85, [...u32(at), 0, 0, 4, 0, ...letters('Ctrl')]), ...strings, ...record(0x0a, [])];
  const cells = [
    ...start(0x10),
    ...record(0xfd, [...u16(0), ...u16(0), ...u16(0), ...u32(0)]),
    ...record(0xfd, [...u16(0), ...u16(4), ...u16(0), ...u32(1)]),
    ...record(0x203, [...u16(0), ...u16(1), ...u16(0), ...f64(2050000.125)]),
    // 6100000.25 as a formula, and 5125 hundredths as a packed whole number.
    ...record(0x06, [...u16(0), ...u16(2), ...u16(0), ...f64(6100000.25), ...new Array(8).fill(0)]),
    ...record(0x27e, [...u16(0), ...u16(3), ...u16(0), ...u32((5125 << 2) | 3)]),
    ...record(0x0a, []),
  ];
  const head = globals(globals(0).length);
  const file = writeOle({ '/Workbook': Uint8Array.from([...head, ...cells]) });

  it('reads the cells, whichever way each is kept', () => {
    expect(isXls(file)).toBe(true);
    expect(readXls(file)).toEqual([{ name: 'Ctrl', rows: [['POINT', '2050000.125', '6100000.25', '51.25', 'IRONPIPE']] }]);
  });

  it('gives its list of points', async () => {
    expect(parseCsv(await pointsSheet(file)).points[0]).toMatchObject({ name: 'POINT', code: 'IRONPIPE' });
  });
});
