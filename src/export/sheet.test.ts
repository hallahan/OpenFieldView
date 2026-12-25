// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseFxl } from '../fxl';
import { codedJob, FOOT } from '../fixtures/coded-job';
import { parseJxl } from '../jxl';
import { lineworkFor } from '../linework';
import { METERS, US_SURVEY_FEET, type Unit } from '../properties';
import { buildPlan, type Plan } from './plan';
import type { StockSheet } from './layout';
import { daySpan, drawSheet, fieldDays, ink, layoutSheet, plotScale, SHEETS, standardScales, surveyedOn } from './sheet';

/** A plan of bare points, for laying out. */
function planOf(pts: [number, number][], unit: Unit = US_SURVEY_FEET): Plan {
  return {
    unit,
    frame: 'grid',
    points: pts.map(([x, y], index) => ({ index, name: String(100 + index), code: '', x, y, z: 10 + index, color: '#c2410c', onLine: false, layer: 'POINTS' })),
    lines: [],
    fitted: { count: 0, worst: 0 },
  };
}

/** The page's drawing instructions, unpacked. */
function content(bytes: Uint8Array): string {
  const s = Buffer.from(bytes).toString('latin1');
  const start = s.indexOf('stream\n') + 7;
  const length = Number(/\/Length (\d+)/.exec(s)![1]);
  const body = Buffer.from(bytes.subarray(start, start + length));
  return s.includes('/FlateDecode') ? inflateSync(body).toString('latin1') : body.toString('latin1');
}

const save = (name: string, bytes: Uint8Array) => {
  if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}/${name}.pdf`, bytes);
};

describe('plot scales', () => {
  it("are engineer's scales in feet and round ratios in meters", () => {
    const feet = standardScales(US_SURVEY_FEET).map((s) => s.text);
    expect(feet.slice(0, 9)).toEqual(['1 in = 1 ft', '1 in = 2 ft', '1 in = 3 ft', '1 in = 4 ft', '1 in = 5 ft', '1 in = 6 ft', '1 in = 8 ft', '1 in = 10 ft', '1 in = 20 ft']);
    expect(feet).toContain('1 in = 40 ft');
    const meters = standardScales(METERS).map((s) => s.text);
    expect(meters.slice(0, 5)).toEqual(['1:10', '1:20', '1:25', '1:50', '1:100']);
    // 40 feet to the inch: a foot is 25.4 / 40 mm of paper. At 1:500 a meter is 2 mm.
    expect(plotScale(US_SURVEY_FEET, 40).mmPerUnit).toBeCloseTo(0.635, 9);
    expect(plotScale(METERS, 500).mmPerUnit).toBeCloseTo(2, 9);
  });
});

describe('laying a plan out on a sheet', () => {
  const box: [number, number][] = [
    [6000000, 2000000],
    [6000300, 2000000],
    [6000300, 2000200],
    [6000000, 2000200],
  ];

  it('picks the largest standard scale the job fits at, north up', () => {
    const layout = layoutSheet(planOf(box), { sheet: 'letter', title: 'Box' });
    // Letter leaves 254 by 175.5 mm inside the border and above the title
    // strip, less room for labels: 300 by 200 ft needs more than 32 ft to the inch.
    expect(layout.scale.text).toBe('1 in = 40 ft');
    expect(layout.rotation).toBe(0);
    expect(layout.fits).toBe(true);
    expect(layout.grid).toBe(100);
    // The middle of the job is the middle of the drawing area.
    const [x, y] = layout.toSheet(6000150, 2000100);
    expect(x).toBeCloseTo(layout.area.x + layout.area.w / 2, 6);
    expect(y).toBeCloseTo(layout.area.y + layout.area.h / 2, 6);
    // East is to the right and north is up, at 0.635 mm to the foot.
    const [x1, y1] = layout.toSheet(6000250, 2000100);
    expect(x1 - x).toBeCloseTo(63.5, 6);
    expect(y1).toBeCloseTo(y, 6);
    const back = layout.toPlan(x1, y1);
    expect(back[0]).toBeCloseTo(6000250, 6);
    expect(back[1]).toBeCloseTo(2000100, 6);
  });

  it('uses a larger sheet for a larger scale', () => {
    expect(layoutSheet(planOf(box), { sheet: 'tabloid', title: 'Box' }).scale.text).toBe('1 in = 30 ft');
    const ros = layoutSheet(planOf(box), { sheet: 'ros', title: 'Box' });
    expect(ros.scale.text).toBe('1 in = 20 ft');
    // 18 by 26 inches with an inch of margin all around, and the statements in a column 5 inches wide down the right side.
    expect(ros.area.w).toBeCloseTo((24 - 5) * 25.4, 6);
    expect(ros.area.h).toBeCloseTo(16 * 25.4, 6);
    expect(SHEETS.ros.height).toBeCloseTo(18 * 25.4, 6);
  });

  // A strip of road 900 ft long and 50 ft wide, running north-east.
  const d = Math.SQRT1_2;
  const strip: [number, number][] = [
    [0, 0],
    [900 * d, 900 * d],
    [900 * d - 50 * d, 900 * d + 50 * d],
    [-50 * d, 50 * d],
  ];

  it('turns a job that plots larger turned, and keeps north in the upper half', () => {
    const north = layoutSheet(planOf(strip), { sheet: 'letter', title: 'Strip', rotation: 'north' });
    expect(north.rotation).toBe(0);
    expect(north.scale.text).toBe('1 in = 200 ft');
    const fit = layoutSheet(planOf(strip), { sheet: 'letter', title: 'Strip' });
    expect(fit.scale.text).toBe('1 in = 100 ft');
    // Turned 45 degrees clockwise, so the road lies along the sheet.
    expect(fit.rotation).toBeCloseTo(-45, 6);
    const [a, b] = [fit.toSheet(0, 0), fit.toSheet(900 * d, 900 * d)];
    expect(b[1]).toBeCloseTo(a[1], 6);
    expect(b[0] - a[0]).toBeCloseTo(900 * 0.254, 6);
    const back = fit.toPlan(...b);
    expect(back[0]).toBeCloseTo(900 * d, 6);
    expect(back[1]).toBeCloseTo(900 * d, 6);
  });

  it('leaves a job north up when turning it gains nothing', () => {
    // Tilted a little, but it fits at the same scale either way.
    const tilted = box.map(([x, y]) => [x + (y - 2000000) * 0.05, y] as [number, number]);
    expect(layoutSheet(planOf(tilted), { sheet: 'letter', title: 'Tilted' }).rotation).toBe(0);
  });

  it('takes a scale it is given, and says when the job is too large for it', () => {
    const layout = layoutSheet(planOf(box), { sheet: 'letter', title: 'Box', scale: 10 });
    expect(layout.scale.text).toBe('1 in = 10 ft');
    expect(layout.fits).toBe(false);
  });

  it('frames the points it is told to, so far-off control does not shrink the job', () => {
    const far = planOf([...box, [6050000, 2050000]]);
    expect(layoutSheet(far, { sheet: 'letter', title: 'Far' }).scale.value).toBeGreaterThan(1000);
    expect(layoutSheet(far, { sheet: 'letter', title: 'Far', focus: new Set([0, 1, 2, 3]) }).scale.text).toBe('1 in = 40 ft');
  });

  it('makes room for what it is told to hold, such as a working area drawn around the job', () => {
    const far = planOf([...box, [6050000, 2050000]]);
    const focus = new Set([0, 1, 2, 3]);
    const tight = layoutSheet(far, { sheet: 'letter', title: 'Far', focus });
    const wide = layoutSheet(far, { sheet: 'letter', title: 'Far', focus, hold: [[6000000 - 2000, 2000000 - 2000], [6000000 + 2000, 2000000 + 2000]] });
    expect(wide.scale.value).toBeGreaterThan(tight.scale.value);
    // Still not the control miles away.
    expect(wide.scale.value).toBeLessThan(layoutSheet(far, { sheet: 'letter', title: 'Far' }).scale.value);
  });

  it('works in meters', () => {
    const layout = layoutSheet(planOf([[500000, 4000000], [500100, 4000060]], METERS), { sheet: 'tabloid', title: 'Metric' });
    expect(layout.scale.text).toBe('1:500');
    expect(layout.grid).toBe(50);
  });
});

describe('ink', () => {
  it('darkens colors too pale for white paper and reads short and long hex', () => {
    expect(ink('#000')).toEqual([0, 0, 0]);
    expect(ink('#c2410c')[0]).toBeCloseTo(0xc2 / 255, 6);
    const yellow = ink('#ffff00');
    expect(0.2126 * yellow[0] + 0.7152 * yellow[1] + 0.0722 * yellow[2]).toBeCloseTo(0.6, 6);
    expect(ink('not a color')).toEqual([0, 0, 0]);
  });
});

describe('the dates of the field data', () => {
  const at = (stored: string, type = 'GNSS') => ({ stored, type });

  it('are the days the data collector stored the points on, by its own clock', () => {
    // JobXML and .job times, a Carlson date, a time late in the evening, and what holds no date.
    expect(fieldDays([at('2026-03-16T08:01:10'), at('2026-03-14T23:59:59'), at('03-15-2026'), at('2026-03-14T07:00:00'), at(''), at('soon')])).toEqual(['2026-03-14', '2026-03-15', '2026-03-16']);
    // A clock that was never set.
    expect(fieldDays([at('1980-01-06T00:00:00')])).toEqual([]);
    expect(fieldDays([])).toEqual([]);
  });

  it('read as one day, or the first to the last', () => {
    expect(daySpan([], 'en-US')).toBe('');
    expect(daySpan(['2026-03-14'], 'en-US')).toBe('March 14, 2026');
    expect(daySpan(['2026-03-14', '2026-03-15', '2026-03-16'], 'en-US')).toBe('March 14 – 16, 2026');
    expect(daySpan(['2026-03-30', '2026-03-31', '2026-04-01'], 'en-US')).toBe('March 30 – April 1, 2026');
    expect(daySpan(['2025-12-31', '2026-01-01'], 'en-US')).toBe('December 31, 2025 – January 1, 2026');
    // Days that don't run on say how many there were.
    expect(daySpan(['2026-03-14', '2026-03-18', '2026-04-02'], 'en-US')).toBe('March 14 – April 2, 2026 (3 days)');
    expect(daySpan(['2026-03-14', '2026-03-16'], 'en-GB')).toBe('14 – 16 March 2026 (2 days)');
    // Nothing the plan's fonts can't draw.
    expect(daySpan(['2025-12-31', '2026-01-01'], 'en-US')).toMatch(/^[\x20-\x7e–]+$/);
  });

  it('leave out the day control was keyed in, unless that is all there is', () => {
    const keyed = at('2026-03-02T16:20:00', 'Keyed in');
    expect(surveyedOn([keyed, at('2026-03-14T09:00:00'), at('2026-03-15T09:00:00', 'Total station')], 'en-US')).toBe('March 14 – 15, 2026');
    expect(surveyedOn([keyed], 'en-US')).toBe('March 2, 2026');
    expect(surveyedOn([at(''), at('', 'Keyed in')], 'en-US')).toBe('not dated in the file');
  });
});

describe('drawing a sheet', () => {
  const now = new Date('2026-12-20T06:00:00Z');

  it('draws the grid, points, labels, border, title, scale bar and north arrow on layers', async () => {
    const { pdf, layout, labels } = drawSheet(planOf([[6000000, 2000000], [6000300, 2000000], [6000300, 2000200], [6000000, 2000200]]), {
      sheet: 'letter',
      title: 'Guardrail topo',
      system: 'NAD83(2011) / California zone 3',
      date: '19 December 2026',
      surveyed: '14 – 16 December 2026',
      labels: { name: true, elevation: true },
      now,
    });
    const bytes = await pdf.bytes();
    save('box-letter', bytes);
    const file = Buffer.from(bytes).toString('latin1');
    for (const layer of ['Grid', 'Linework', 'Points', 'Point labels', 'Border and title']) expect(file).toContain(`/Name (${layer})`);
    expect(file).toContain('/Title (Guardrail topo)');
    const page = content(bytes);
    expect(page).toContain('(Scale 1 in = 40 ft)');
    expect(page).toContain('(Guardrail topo)');
    expect(page).toContain('(NAD83\\(2011\\) / California zone 3. Grid coordinates in US survey feet.)');
    // Both dates, each saying which it is.
    expect(page).toContain('(Prepared: 19 December 2026)');
    expect(page).toContain('(Field data: 14 \x96 16 December 2026)');
    // Grid lines are named where they meet the edge.
    expect(page).toContain('(N 2,000,100)');
    expect(page).toContain('(E 6,000,200)');
    // Every point has room for its name and elevation here.
    expect(labels).toEqual({ shown: 4, wanted: 4 });
    expect(page).toContain('(100)');
    expect(page).toContain('(10.00)');
    // The scale bar is a round length that fits: 100 ft halved.
    expect(page).toContain('(50)');
    expect(page).toContain('(ft)');
    expect(layout.fits).toBe(true);
  });

  it('drops labels that have no room and says so', async () => {
    // A hundred points in a tight cluster beside two that set the scale.
    const pts: [number, number][] = [[0, 0], [400, 250]];
    for (let i = 0; i < 100; i++) pts.push([200 + (i % 10) * 0.8, 120 + Math.floor(i / 10) * 0.8]);
    const { pdf, labels } = drawSheet(planOf(pts), { sheet: 'letter', title: 'Crowded', now });
    expect(labels.wanted).toBe(102);
    expect(labels.shown).toBeGreaterThan(2);
    expect(labels.shown).toBeLessThan(60);
    const bytes = await pdf.bytes();
    save('crowded-letter', bytes);
    expect(content(bytes)).toContain(`(${labels.shown} of 102 point labels shown: the rest had no room at this scale.)`);
  });

  it('labels the points of two copies of a job once', () => {
    const corners: [number, number][] = [[0, 0], [300, 0], [300, 200]];
    const plan = planOf([...corners, ...corners.map(([x, y]): [number, number] => [x + 0.01, y])]);
    // The second three are the first three from another controller; the last was shot at another height.
    plan.points.forEach((p, i) => Object.assign(p, { name: String(i % 3), z: i === 5 ? 51.2 : 50 }));
    expect(drawSheet(plan, { sheet: 'letter', title: 'Twice', labels: { name: true }, now }).labels).toEqual({ shown: 3, wanted: 3 });
    expect(drawSheet(plan, { sheet: 'letter', title: 'Twice', labels: { name: true, elevation: true }, now }).labels.wanted).toBe(4);
  });

  it('draws in black alone when asked', async () => {
    const { pdf } = drawSheet(planOf([[0, 0], [300, 200]]), { sheet: 'letter', title: 'Black', color: false, now });
    const page = content(await pdf.bytes());
    for (const m of page.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) (?:rg|RG)/g)) expect(m[1] === m[2] && m[2] === m[3]).toBe(true);
  });

  it('lays imagery under the plan, says whose it is, and outlines the labels over it', async () => {
    const image = { jpeg: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), width: 400, height: 250 };
    const pts: [number, number][] = [[0, 0], [300, 0], [300, 200], [0, 200]];
    const { pdf, layout } = drawSheet(planOf(pts), { sheet: 'letter', title: 'Over imagery', imagery: { image, credit: 'Imagery © Somebody' }, now });
    const bytes = await pdf.bytes();
    const page = content(bytes);
    const { area } = layout;
    // The picture fills the drawing area, on a layer of its own, before anything else is drawn.
    const trim = (v: number) => String(Number(v.toFixed(3)));
    const placed = `q ${trim(area.w)} 0 0 ${trim(area.h)} ${trim(area.x)} ${trim(area.y)} cm /Im0 Do Q`;
    expect(page).toContain(placed);
    expect(page.indexOf(placed)).toBeLessThan(page.indexOf('(100) Tj'));
    expect(Buffer.from(bytes).toString('latin1')).toMatch(/\/Type \/OCG \/Name \(Imagery\)/);
    expect(page).toContain('(Imagery \xa9 Somebody) Tj');
    // Point names are outlined; the title strip, on white paper, is not.
    expect(page).toMatch(/1 Tr [^\n]*\(100\) Tj/);
    expect(page).not.toMatch(/1 Tr [^\n]*\(Over imagery\) Tj/);
    // Without imagery nothing is outlined and there is no picture.
    const bare = content(await drawSheet(planOf(pts), { sheet: 'letter', title: 'Bare', now }).pdf.bytes());
    expect(bare).not.toContain('1 Tr');
    expect(bare).not.toContain('Do Q');
  });

  it('draws coded linework: dashes, a fence, a filled building, a curve and symbols', async () => {
    const doc = codedJob();
    const library = parseFxl(readFileSync('src/fixtures/library.fxl', 'utf8'), 'library.fxl');
    const linework = lineworkFor(doc, library, FOOT);
    const plan = buildPlan(doc, linework, library, { point: () => '#c2410c', line: (_code, color) => color ?? '#1d4ed8' });
    expect(plan.frame).toBe('grid');
    expect(plan.unit.label).toBe('sft');
    expect(plan.lines.map((l) => l.code).sort()).toEqual(['BLDG', 'FENCL', 'PCC']);
    // Points sit at the coordinates the job stores, in its own unit.
    expect(plan.points[0].x).toBeCloseTo(6000020, 6);
    expect(plan.points[0].y).toBeCloseTo(2000020, 6);
    for (const [sheet, color] of [
      ['letter', true],
      ['letter', false],
      ['tabloid', true],
    ] as const) {
      const { pdf, layout, labels } = drawSheet(plan, { sheet, title: 'Coded job', system: 'NAD83(2011) / California zone 3', date: '19 December 2026', labels: { name: true, elevation: true, code: true }, color, library, now });
      const bytes = await pdf.bytes();
      save(`coded-${sheet}${color ? '' : '-black'}`, bytes);
      const page = content(bytes);
      expect(layout.scale.text).toBe(sheet === 'letter' ? '1 in = 40 ft' : '1 in = 30 ft');
      expect(labels.shown).toBe(labels.wanted);
      // The concrete edge is dashed, the building is filled and see-through,
      // and the fence's crosses are placed along it.
      expect(page).toMatch(/\[[\d. ]+\] 0 d/);
      expect(page).toContain('gs');
      expect(page.match(/ cm\n/g)!.length).toBeGreaterThan(10);
      expect(page).toContain('(CP1)');
      expect(page).toContain('(100.00)');
      expect(page).toContain('(PCC BL)');
    }
  });

  it('draws the sample job with its linework and library on each sheet', async () => {
    const doc = parseJxl(readFileSync('public/sample.jxl', 'utf8'));
    const library = parseFxl(readFileSync('src/fixtures/library.fxl', 'utf8'), 'library.fxl');
    // The map places points by latitude and longitude; a plan needs those too.
    for (const p of doc.points) {
      p.coords.mapLat ??= p.coords.lat;
      p.coords.mapLon ??= p.coords.lon;
    }
    const linework = lineworkFor(doc, library, 1);
    const plan = buildPlan(doc, linework, library, { point: () => '#c2410c', line: (_code, color) => color ?? '#1d4ed8' });
    expect(plan.points.length).toBeGreaterThan(10);
    for (const sheet of Object.keys(SHEETS) as StockSheet[]) {
      const { pdf, layout } = drawSheet(plan, { sheet, title: 'Sample job', system: doc.crs.projection?.label, labels: { name: true, code: true }, library, now });
      const bytes = await pdf.bytes();
      save(`sample-${sheet}`, bytes);
      expect(layout.fits).toBe(true);
      expect(Buffer.from(bytes).toString('latin1')).toContain(`/MediaBox [0 0 ${Number((SHEETS[sheet].width * 72 / 25.4).toFixed(3))} ${Number((SHEETS[sheet].height * 72 / 25.4).toFixed(3))}]`);
    }
  });
});
