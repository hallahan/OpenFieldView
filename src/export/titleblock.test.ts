import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CORNER_SKETCH, customSheet, INCH, layoutSheet, margins, paperName, SHEETS, type SheetOptions, type StockSheet } from './layout';
import type { Plan } from './plantypes';
import { drawSheet } from './sheet';
import { recordForm, recordOfSurveyStatements, wrap } from './titleblock';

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

/** Millimeters as inches, clear of the last bits of the arithmetic. */
const inches = (mm: number) => Math.round((mm / INCH) * 1e6) / 1e6;

describe('sheets with a title block', () => {
  it('leaves the drawing clear of the title block on every sheet', () => {
    for (const name of Object.keys(SHEETS) as StockSheet[]) {
      const sheet = SHEETS[name];
      const { area } = layoutSheet(lot(), { ...OPTIONS, sheet: name });
      expect(area.x).toBeCloseTo(sheet.left ?? sheet.margin, 6);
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

  it("keeps a Nevada record of survey to the size and the margins of NRS 625.350, with what the surveyor's certificate must say", async () => {
    const nv = SHEETS.rosnv;
    expect([inches(nv.height), inches(nv.width)]).toEqual([24, 32]);
    // An inch at the top, bottom and right, and two at the left, along the 24-inch side.
    expect(Object.values(margins(nv)).map(inches)).toEqual([2, 1, 1, 1]);
    const { pdf, layout } = drawSheet(lot(), { ...OPTIONS, sheet: 'rosnv' });
    expect(layout.area.x / INCH).toBeCloseTo(2, 6);
    expect((layout.area.x + layout.area.w + nv.side) / INCH).toBeCloseTo(31, 6);
    const bytes = await pdf.bytes();
    save('titleblock-rosnv', bytes);
    expect(Buffer.from(bytes).toString('latin1')).toContain('/MediaBox [0 0 2304 1728]');
    const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
    for (const words of ['RECORD OF SURVEY', 'COUNTY OF YOLO, STATE OF NEVADA', "SURVEYOR'S CERTIFICATE", 'Survey performed for: Elm Court HOA', 'General vicinity of the property:', 'Date the survey was completed:', 'Monuments found or set:', 'Other pertinent information:', 'Pat Example', 'Professional Land Surveyor No. 1234', 'COUNTY RECORDER', 'SHEET 1 OF 2']) expect(page).toContain(words);
    expect(page).not.toContain('STATEMENT');
    // The marginal line, in millimeters: 29 by 22 inches, from 2 inches in and 1 inch up.
    expect(page).toContain('50.8 25.4 736.6 558.8 re');
  });

  it("draws an Alaska record of survey on a sheet the recorder takes, with the land's section and the recording district to fill in", async () => {
    const ak = SHEETS.rosak;
    expect(inches(ak.height)).toBeLessThanOrEqual(32);
    expect(inches(ak.width)).toBeLessThanOrEqual(36);
    const bytes = await drawSheet(lot(), { ...OPTIONS, sheet: 'rosak' }).pdf.bytes();
    save('titleblock-rosak', bytes);
    const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
    for (const words of ['RECORD OF SURVEY', 'MERIDIAN, ALASKA', 'RECORDING DISTRICT', 'SURVEYOR', 'RECORDER', 'Professional Land Surveyor No. 1234']) expect(page).toContain(words);
    expect(page.replace(/_+/g, '_')).toContain('SECTION _, TOWNSHIP _, RANGE _,');
  });

  it("gives a Maine plan its register's block and the title block Title 33, section 652 asks for", async () => {
    const me = SHEETS.rosme;
    // From 11 by 17 to 24 by 36 inches.
    expect([inches(me.height), inches(me.width)]).toEqual([24, 36]);
    const form = recordForm('ME', {}, { date: 'December 24, 2026' });
    expect(inches(form.register!.size)).toBe(3);
    expect(form.register!.lines.map((l) => l.replace(/[:_ ]+/g, ' ').trim())).toEqual(['County', 'Date', 'Time', 'Plan book Page', 'File number', 'Attest', 'Register']);
    // Maine has no map called a record of survey: the plan goes by its own name.
    expect(form.heading).toBeUndefined();
    const bytes = await drawSheet(lot(), { ...OPTIONS, sheet: 'rosme' }).pdf.bytes();
    save('titleblock-rosme', bytes);
    const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
    for (const words of ['12-345 Elm Court', 'Record owner:', "Owner's address:", 'Location (street and town):', 'Date of plan: December 24, 2026', 'PREPARED BY', 'Elm Court Surveying', '12 Main Street', '(Signature and seal)', 'Attest:', 'Plan book:']) expect(page).toContain(words);
    // With no firm's address given, there is a line to write the preparer's on.
    expect(recordForm('ME', {}, {}).parts[0].lines.join()).toContain('Address:');
    expect(page).not.toContain('RECORD OF SURVEY');
    // The register's block, in millimeters: three inches square, in the top right corner inside the border.
    expect(page).toContain('825.5 520.7 76.2 76.2 re');
  });

  it('lays out a sheet of a size typed in: a title block on a large one, a title strip on a small one', async () => {
    const large = customSheet(42, 30);
    expect([inches(large.width), inches(large.height), large.frame, large.label, large.short]).toEqual([42, 30, 'block', 'Custom, 42 × 30 in', 'Custom 42x30']);
    const small = customSheet(8.5, 14);
    expect([inches(small.width), inches(small.height), small.frame, small.side]).toEqual([8.5, 14, 'strip', 0]);
    // A size out of range is brought into it, and no size at all is a sheet all the same.
    expect([inches(customSheet(2, 500).width), inches(customSheet(2, 500).height)]).toEqual([5, 120]);
    expect(customSheet(NaN, NaN).width).toBeGreaterThan(0);
    const { pdf, layout } = drawSheet(lot(), { ...OPTIONS, sheet: 'custom', size: { width: 42, height: 30 } });
    expect(layout.sheet.name).toBe('custom');
    expect(layout.fits).toBe(true);
    const bytes = await pdf.bytes();
    save('titleblock-custom', bytes);
    expect(Buffer.from(bytes).toString('latin1')).toContain(`/MediaBox [0 0 ${42 * 72} ${30 * 72}]`);
    const page = (await content(bytes)).replace(/\\([()\\])/g, '$1');
    for (const words of ['Elm Court Surveying', 'SEAL AND SIGNATURE', '1 of 2']) expect(page).toContain(words);
    const strip = await drawSheet(lot(), { ...OPTIONS, sheet: 'custom', size: { width: 8.5, height: 14 } }).pdf.bytes();
    save('titleblock-custom-small', strip);
    expect(Buffer.from(strip).toString('latin1')).toContain(`/MediaBox [0 0 ${8.5 * 72} ${14 * 72}]`);
  });

  it("names a sheet's paper as AutoCAD's PDF plotter does, and a size it does not list as a custom size there", () => {
    expect(paperName(36, 24)).toBe('ARCH_full_bleed_D_(36.00_x_24.00_Inches)');
    expect(paperName(8.5, 11)).toBe('ANSI_full_bleed_A_(8.50_x_11.00_Inches)');
    expect(paperName(42, 30)).toBe('ARCH_full_bleed_E1_(42.00_x_30.00_Inches)');
    // Seen in AutoCAD 2027: what a layout stores for a custom size added to DWG To PDF.pc3.
    expect(SHEETS.ros.media).toBe('UserDefinedImperial (26.00 x 18.00Inches)');
    expect(SHEETS.rosnv.media).toBe('UserDefinedImperial (32.00 x 24.00Inches)');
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
