import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CORNER_SKETCH, INCH, layoutSheet, SHEETS, type SheetName, type SheetOptions } from './layout';
import type { Plan } from './plantypes';
import { drawSheet } from './sheet';
import { recordOfSurveyStatements, wrap } from './titleblock';

const OUT = process.env.PDF_OUT;
function save(name: string, bytes: Uint8Array) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${name}.pdf`, bytes);
}

/** A made-up lot: four corners, a building and a fence, in US survey feet. */
function lot(): Plan {
  const at = (name: string, x: number, y: number, code = ''): Plan['points'][number] => ({ name, code, x: 6000000 + x, y: 2000000 + y, z: 100, color: '#c2410c', index: 0, stored: '2026-12-01T10:00:00', type: 'Measured', layer: 'Points', onLine: false }) as unknown as Plan['points'][number];
  const points = [at('1', 0, 0, 'MON'), at('2', 180, 0, 'MON'), at('3', 180, 120, 'MON'), at('4', 0, 120, 'MON'), at('5', 60, 40, 'BLDG'), at('6', 130, 40, 'BLDG'), at('7', 130, 90, 'BLDG'), at('8', 60, 90, 'BLDG')];
  const line = (code: string, names: string[], closed: boolean): Plan['lines'][number] =>
    ({ code, color: '#1d4ed8', closed, layer: 'Lines', description: code, polygon: false, styleScale: 1, pts: [...names, ...(closed ? [names[0]] : [])].map((n) => [points.find((p) => p.name === n)!.x, points.find((p) => p.name === n)!.y]) }) as unknown as Plan['lines'][number];
  return { frame: 'grid', unit: { label: 'sft', factor: 1200 / 3937 }, points, lines: [line('BNDY', ['1', '2', '3', '4'], true), line('BLDG', ['5', '6', '7', '8'], true)], fitted: { count: 0 } } as unknown as Plan;
}

const OPTIONS: Omit<SheetOptions, 'sheet'> = {
  title: '12-345 Elm Court',
  subtitle: ['Lot 7, Elm Court Tract', 'Book 12 of Maps, page 34'],
  system: 'NAD83(2011) / California zone 3',
  date: 'December 24, 2026',
  surveyed: 'December 1 – 3, 2026 (3 days)',
  labels: { name: true },
  notes: ['Basis of bearings: the line between points 1 and 2, taken as grid north 89°12\'30" east.'],
  block: { firm: ['Elm Court Surveying', '12 Main Street', 'Davis, CA 95616', '(530) 555-0100'], client: 'Elm Court HOA', job: '12-345', drawn: 'AB', checked: 'CD', sheet: '1 of 2', surveyor: 'Pat Example', license: 'L.S. 1234', county: 'Yolo' },
  now: new Date('2026-12-24T12:00:00Z'),
};

/** The page's drawing commands, as text. */
async function content(bytes: Uint8Array): Promise<string> {
  const raw = Buffer.from(bytes).toString('latin1');
  const at = raw.indexOf('stream\n', raw.indexOf('/FlateDecode'));
  if (at < 0) return raw;
  const end = raw.indexOf('\nendstream', at);
  return inflateSync(Buffer.from(raw.slice(at + 7, end), 'latin1')).toString('latin1');
}

describe('sheets with a title block', () => {
  it('leaves the drawing clear of the title block on every sheet', () => {
    for (const name of Object.keys(SHEETS) as SheetName[]) {
      const sheet = SHEETS[name];
      const { area } = layoutSheet(lot(), { ...OPTIONS, sheet: name });
      expect(area.x).toBeCloseTo(sheet.margin, 6);
      expect(area.x + area.w).toBeCloseTo(sheet.width - sheet.margin - sheet.side, 6);
      expect(area.y + area.h).toBeCloseTo(sheet.height - sheet.margin, 6);
      expect(sheet.frame === 'strip' ? sheet.side : sheet.frame === 'sketch' ? sheet.margin : 0).toBe(0);
    }
  });

  it('keeps a record of survey to the size and the blank inch the law asks for', () => {
    const { ros } = SHEETS;
    expect([ros.height / INCH, ros.width / INCH, ros.margin / INCH]).toEqual([18, 26, 1]);
  });

  it('writes the three statements of a record of survey in the words of section 8764.5, and nothing of its own', async () => {
    const { pdf } = drawSheet(lot(), { ...OPTIONS, sheet: 'ros' });
    const bytes = await pdf.bytes();
    save('titleblock-ros', bytes);
    const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
    for (const words of ['RECORD OF SURVEY', "SURVEYOR'S STATEMENT", "COUNTY SURVEYOR'S STATEMENT", "RECORDER'S STATEMENT", 'COUNTY OF YOLO, STATE OF CALIFORNIA', 'Pat Example', 'L.S. (or R.C.E.) No. 1234', 'County Surveyor', 'County Recorder', 'SHEET 1 OF 2']) expect(page).toContain(words);
    expect(page).not.toContain('OpenFieldView');
    const [surveyor, county, recorder] = recordOfSurveyStatements({}).map((s) => s.text.replace(/_+/g, '_'));
    expect(surveyor).toBe("This map correctly represents a survey made by me or under my direction in conformance with the requirements of the Professional Land Surveyors' Act at the request of _ in _, 20_.");
    expect(county).toBe("This map has been examined in accordance with Section 8766 of the Professional Land Surveyors' Act this _ day of _, 20_.");
    expect(recorder).toBe('Filed this _ day of _, 20_, at _ .m. in Book _ of _ at page _, at the request of _.');
    // The person who asked for the survey is named when the drafting gives one.
    expect(recordOfSurveyStatements({ client: 'Elm Court HOA' })[0].text).toContain('at the request of Elm Court HOA in');
  });

  it('draws a title block down the right side of the large sheets, with what it was given and blanks for the rest', async () => {
    for (const sheet of ['ansid', 'archd'] as const) {
      const { pdf, layout } = drawSheet(lot(), { ...OPTIONS, sheet });
      const bytes = await pdf.bytes();
      save(`titleblock-${sheet}`, bytes);
      const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
      for (const words of ['Elm Court Surveying', '12 Main Street', '12-345 Elm Court', 'Lot 7, Elm Court Tract', 'Elm Court HOA', 'JOB NUMBER', '(12-345)', '(AB)', '(CD)', '(December 24, 2026)', '1 of 2', 'SEAL AND SIGNATURE', 'REVISION', `Scale ${layout.scale.text}`]) expect(page).toContain(words);
    }
    const blank = (await content(await drawSheet(lot(), { title: 'Untitled', sheet: 'ansid', now: OPTIONS.now }).pdf.bytes())).replace(/\\([()\\])/g, '$1');
    expect(blank).toContain('PREPARED BY');
    expect(blank).toContain('(1 of 1)');
  });

  it("makes a corner record's sketch the size of the box on the Board's form, with no border of its own", async () => {
    const { pdf, layout } = drawSheet(lot(), { ...OPTIONS, sheet: 'corner' });
    const bytes = await pdf.bytes();
    save('titleblock-corner', bytes);
    expect(Buffer.from(bytes).toString('latin1')).toContain(`/MediaBox [0 0 ${Number((CORNER_SKETCH.width * 72).toFixed(3))} ${Number((CORNER_SKETCH.height * 72).toFixed(3))}]`);
    expect(layout.sheet.height).toBeGreaterThan(layout.sheet.width);
    // The sketch box sits inside a letter page.
    expect(CORNER_SKETCH.left + CORNER_SKETCH.width).toBeLessThan(8.5);
    expect(CORNER_SKETCH.bottom + CORNER_SKETCH.height).toBeLessThan(11);
    const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
    expect(page).toContain(`Scale ${layout.scale.text}`);
    expect(page).not.toContain('OpenFieldView');
  });

  it('wraps a paragraph to a width', () => {
    const lines = wrap('This map correctly represents a survey made by me or under my direction', 'Helvetica', 2.5, 40);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('This map correctly represents a survey made by me or under my direction');
  });
});
