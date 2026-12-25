// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codedJob, FOOT } from '../fixtures/coded-job';
import { readDxf } from '../fixtures/read-dxf';
import { parseFxl } from '../fxl';
import { lineworkFor } from '../linework';
import {
  alignAngle,
  bearingText,
  codeMatches,
  draftedSheet,
  draftingItems,
  draftMarks,
  checkMarks,
  nextDraftingFile,
  readDrafting,
  readDraftingFile,
  readable,
  undoDraftingFile,
  withoutItem,
  type Drafting,
} from './drafting';
import { draftingReference, EXAMPLE_DRAFTING } from './draftschema';
import { planDxf } from './drawing';
import { planDwg } from './dwgout';
import { openDwg } from '../dwg/index.js';
import { modelSpace } from '../dwg/draw/model.js';
import { buildPlan, type Plan } from './plan';
import { drawSheet, layoutSheet, type SheetOptions } from './sheet';

const library = parseFxl(readFileSync('src/fixtures/library.fxl', 'utf8'), 'library.fxl');
const colors = { point: () => '#c2410c', line: (_code: string, color?: string) => color ?? '#1d4ed8' };
const plan = (): Plan => {
  const doc = codedJob();
  return buildPlan(doc, lineworkFor(doc, library, FOOT), library, colors);
};
const base: SheetOptions = { sheet: 'letter', title: 'Coded job', system: 'NAD83(2011) / California zone 3', date: 'December 21, 2026', surveyed: 'December 14 – 16, 2026', labels: { name: true }, library, rotation: 'fit', now: new Date('2026-12-21T12:00:00Z') };

/** The drafting an assistant might write for the made-up job. */
const sample: Drafting = {
  sheet: '11x17',
  scale: 30,
  turn: 'align',
  align: { from: '100', to: '102' },
  title: '12-345 Elm Court Topographic Survey',
  subtitle: ['Prepared for Elm Court HOA', '123 Elm Court, Sacramento'],
  labels: { name: true, elevation: true, text_mm: 1.8 },
  styles: [
    { codes: ['PCC'], weight_mm: 0.6, color: 'brown', legend: 'Edge of concrete' },
    { codes: ['FENCL'], linetype: 'dashed', weight_mm: 0.35, color: 'black', legend: 'Fence' },
    { codes: ['CP'], symbol: 'circle_cross', symbol_mm: 3.5, color: 'red', labels: { elevation: false }, text_mm: 2.4, legend: 'Control point' },
    { codes: ['TREE'], labels: { name: false, elevation: false } },
  ],
  annotations: [
    { kind: 'leader', text: 'FD 3/4" IP\nLS 4567', to: { point: 'CP1' }, at: { dx: 14, dy: 10 }, bold: true },
    { kind: 'bearing_distance', from: { point: '120' }, to: { point: '121' } },
    { kind: 'note', text: 'BUILDING', at: { point: '120', dx: 6, dy: 8 }, text_mm: 2.5, box: true },
    { kind: 'line', through: [{ point: 'CP1' }, { point: 'CP2' }], linetype: 'phantom', text: 'TIE LINE', color: 'gray' },
  ],
  notes: ['Basis of bearings: California Coordinate System of 1983, Zone 3, between CP1 and CP2.', 'Elevations are NAVD88, in US survey feet.', 'Field work December 14 to 16, 2026.'],
  notes_corner: 'top-left',
  legend: true,
  legend_corner: 'bottom-right',
};

describe('reading a drafting', () => {
  it('takes a drafting written as an object or as JSON text', () => {
    expect(readDrafting(sample)).toEqual(sample);
    expect(readDrafting(JSON.stringify(sample))).toEqual(sample);
    // turn is filled in from what was given.
    expect(readDrafting({ angle: 30 })).toEqual({ angle: 30, turn: 'angle' });
    expect(readDrafting({ align: { from: '1', to: '2' } }).turn).toBe('align');
    // A bare point name stands for {"point": name}.
    expect(readDrafting({ annotations: [{ kind: 'leader', text: 'X', to: '104' }] }).annotations![0].to).toEqual({ point: '104' });
  });

  it('lists everything that is wrong at once, in words an assistant can act on', () => {
    let message = '';
    try {
      readDrafting({ sheet: 'A4', styles: [{ codes: ['EP'], weight_mm: 9, colour: 'red' }, { weight_mm: 0.5 }], annotations: [{ kind: 'leader' }, { kind: 'arrow' }], margin: 2 });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('8 problems');
    expect(message).toContain('The drafting has no "margin"');
    expect(message).toContain('sheet is one of: letter, 11x17, 22x34, 24x36, 18x26, ros-nv, ros-ak, ros-me, corner, custom');
    expect(message).toContain('styles[0].weight_mm should be from 0.05 to 5');
    expect(message).toContain('styles[0] has no "colour"');
    expect(message).toContain('styles[1] says what it applies to');
    expect(message).toContain('a leader needs "text"');
    expect(message).toContain('annotations[1].kind is one of: note, leader, line, bearing_distance');
  });

  it('lists itself in words, and an item can be taken off', () => {
    const items = draftingItems(sample, (v) => `1 in = ${v} ft`);
    expect(items.map((i) => i.text)).toEqual([
      'Sheet 11 × 17 in',
      'Scale 1 in = 30 ft',
      'Turned so 100 to 102 runs across the sheet',
      'Title “12-345 Elm Court Topographic Survey”',
      'Under the title: “Prepared for Elm Court HOA”, “123 Elm Court, Sacramento”',
      'Point labels: names, elevations, text 1.8 mm',
      'PCC: 0.6 mm lines, brown, legend “Edge of concrete”',
      'FENCL: 0.35 mm lines, dashed, black, legend “Fence”',
      'CP: red, circle cross symbol 3.5 mm, no elevations, text 2.4 mm, legend “Control point”',
      'TREE: no names, no elevations',
      'Leader “FD 3/4" IP\nLS 4567” to point CP1',
      'Bearing and distance from point 120 to point 121',
      'Note “BUILDING” at point 120, 6 mm right and 8 mm up',
      'Line through CP1, CP2, “TIE LINE”',
      'Notes: 3 notes, top left',
      'A legend, bottom right',
    ]);
    const less = withoutItem(sample, 'styles.1');
    expect(less.styles!.map((s) => s.codes![0])).toEqual(['PCC', 'CP', 'TREE']);
    expect(withoutItem(sample, 'turn')).not.toHaveProperty('align');
    expect(sample.styles).toHaveLength(4);
  });

  it('takes a sheet of a typed-in size, and one of the state record sheets', () => {
    // A size alone is a custom sheet.
    expect(readDrafting({ sheet_size: { width_in: 42, height_in: 30 } })).toEqual({ sheet: 'custom', sheet_size: { width_in: 42, height_in: 30 } });
    expect(readDrafting({ sheet: 'ros-nv' })).toEqual({ sheet: 'ros-nv' });
    const said = (input: unknown) => {
      try {
        readDrafting(input);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };
    expect(said({ sheet: 'custom' })).toContain('sheet "custom" needs sheet_size');
    expect(said({ sheet: '24x36', sheet_size: { width_in: 42, height_in: 30 } })).toContain('sheet_size goes with sheet "custom", not "24x36"');
    expect(said({ sheet_size: { width_in: 2, height_in: 30 } })).toContain('sheet_size.width_in should be from 5 to 120');
    expect(said({ sheet_size: { width_in: 42 } })).toContain('sheet_size needs both width_in and height_in');
    const d = readDrafting({ sheet: 'custom', sheet_size: { width_in: 30, height_in: 42 } });
    expect(draftingItems(d)[0]).toEqual({ id: 'sheet', text: 'Sheet 30 × 42 in, wide by high' });
    // Taking the sheet off takes its size with it.
    expect(withoutItem(d, 'sheet')).toEqual({});
    const { options } = draftedSheet(plan(), { sheet: 'letter', title: 'Job' }, d);
    expect([options.sheet, options.size]).toEqual(['custom', { width: 30, height: 42 }]);
    const layout = layoutSheet(plan(), options);
    expect([Math.round(layout.sheet.width / 25.4), Math.round(layout.sheet.height / 25.4), layout.sheet.frame]).toEqual([30, 42, 'block']);
  });

  it('keeps earlier draftings so the last change can be undone', () => {
    let file = readDraftingFile(undefined);
    file = nextDraftingFile(file, { scale: 20 });
    file = nextDraftingFile(file, { scale: 30 });
    file = nextDraftingFile(file, { scale: 30 });
    expect(file.drafting).toEqual({ scale: 30 });
    expect(file.history).toEqual([{ scale: 20 }]);
    file = undoDraftingFile(file)!;
    expect(file.drafting).toEqual({ scale: 20 });
    expect(undoDraftingFile(file)).toBeUndefined();
    expect(readDraftingFile(JSON.stringify(file))).toEqual(file);
  });
});

describe('what a drafting means on the plan', () => {
  it('matches codes the way a crew writes them', () => {
    expect(codeMatches('EP', 'EP1 B')).toBe(true);
    expect(codeMatches('EP', 'EPX')).toBe(false);
    expect(codeMatches('EP*', 'EPX')).toBe(true);
    expect(codeMatches('mon?', 'TREE MONX')).toBe(true);
    expect(codeMatches('CP', 'cp')).toBe(true);
  });

  it('writes bearings as a surveyor does', () => {
    expect(bearingText(45.5)).toBe(`N 45°30'00" E`);
    expect(bearingText(135)).toBe(`S 45°00'00" E`);
    expect(bearingText(200.25)).toBe(`S 20°15'00" W`);
    expect(bearingText(359.99999)).toBe('NORTH');
    expect(bearingText(270)).toBe('WEST');
    // Rounded to the second without a 60.
    expect(bearingText(10 + 59 / 60 + 59.9996 / 3600)).toBe(`N 11°00'00" E`);
    expect(readable(170)).toBe(-10);
    expect(readable(-100)).toBe(80);
  });

  it('turns the sheet so a line runs across it, north kept up', () => {
    const p = plan();
    // 100 to 102 runs east and a little north: a small turn to the right.
    const angle = alignAngle(p, '100', '102')!;
    expect(angle).toBeCloseTo((-Math.atan2(10, 160) * 180) / Math.PI, 6);
    // From the other end it reads the same way.
    expect(alignAngle(p, '102', '100')).toBeCloseTo(angle, 6);
    expect(alignAngle(p, '100', 'nope')).toBeUndefined();
  });

  it('puts its styles on the points and lines, and its sheet over the choices on the card', () => {
    const { plan: styled, options, problems } = draftedSheet(plan(), base, { ...sample, styles: [...sample.styles!, { codes: ['NOPE'], hide: true }] });
    expect(problems).toEqual(['styles[4] (NOPE: left off the plan) matches nothing on this plan.']);
    expect(options).toMatchObject({ sheet: 'tabloid', scale: 30, title: '12-345 Elm Court Topographic Survey', labels: { name: true, elevation: true }, labelCap: 1.8 });
    expect(options.angle).toBeCloseTo(alignAngle(plan(), '100', '102')!, 9);
    const cp = styled.points.find((p) => p.name === 'CP1') as { look?: object };
    expect(cp.look).toEqual({ color: '#d62728', symbol: 'circle_cross', symbolMm: 3.5, labels: { elevation: false }, textMm: 2.4 });
    const fence = styled.lines.find((l) => l.code.startsWith('FENCL')) as { look?: object };
    expect(fence.look).toEqual({ color: '#000000', weight: 0.35, dash: [3, 1.5], linetype: 'dashed' });
  });

  it('works out its marks on the sheet and says where they land', () => {
    const drafted = draftedSheet(plan(), base, sample);
    const layout = layoutSheet(drafted.plan, drafted.options);
    expect(layout.scale.text).toBe('1 in = 30 ft');
    const marks = draftMarks(sample, drafted.plan, layout);
    expect(marks.problems).toEqual([]);
    // Four annotations, the notes block, the legend's block and a sample for each of its three rows.
    expect(marks.marks.map((m) => m.id)).toEqual(['annotations.0', 'annotations.1', 'annotations.2', 'annotations.3', 'notes', 'legend', 'legend', 'legend', 'legend']);
    const texts = marks.marks.flatMap((m) => m.parts.flatMap((p) => (p.kind === 'text' ? [p.text] : [])));
    // 120 to 121 is due east, 80 feet.
    expect(texts).toContain('EAST');
    expect(texts).toContain(`80.00'`);
    expect(texts).toContain('NOTES');
    expect(texts.some((t) => t.startsWith('1. Basis of bearings: California Coordinate System'))).toBe(true);
    // The leader's arrow ends at CP1.
    const leader = marks.marks[0].parts.find((p) => p.kind === 'line')!;
    const cp1 = drafted.plan.points.find((p) => p.name === 'CP1')!;
    const tip = layout.toSheet(cp1.x, cp1.y);
    expect(leader.kind === 'line' && leader.pts[leader.pts.length - 1]).toEqual(tip);
    const check = checkMarks(sample, drafted.plan, layout, marks);
    expect(check.marks.every((m) => m.on_sheet)).toBe(true);
  });

  it('says what it had to leave off', () => {
    const d: Drafting = { annotations: [{ kind: 'leader', text: 'Here', to: { point: '999' } }, { kind: 'note', text: 'Way off', at: { point: '100', dx: 900 } }] };
    const drafted = draftedSheet(plan(), base, d);
    const layout = layoutSheet(drafted.plan, drafted.options);
    const marks = draftMarks(d, drafted.plan, layout);
    expect(marks.problems).toEqual(['annotations.0 (leader “Here”) was left off: there is no point named "999" on the plan.']);
    expect(checkMarks(d, drafted.plan, layout, marks).marks).toEqual([{ item: 'annotations.1', what: 'Note “Way off” at point 100, 900 mm right', on_sheet: false }]);
  });
});

describe('a drafted plan as files', () => {
  const drafted = draftedSheet(plan(), base, sample);

  it('draws as a PDF with the drafting on its own layer', async () => {
    const { pdf, layout, problems } = drawSheet(drafted.plan, drafted.options);
    expect(problems).toEqual([]);
    expect(layout.sheet.name).toBe('tabloid');
    const bytes = await pdf.bytes();
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('(Drafting)');
    if (process.env.DRAFT_OUT) writeFileSync(`${process.env.DRAFT_OUT}/drafted-11x17.pdf`, bytes);
  });

  it('draws as a DXF: weights, line types, symbols as blocks, marks in the model and the notes on the sheet', () => {
    const made = planDxf(drafted.plan, drafted.options);
    if (process.env.DRAFT_OUT) writeFileSync(`${process.env.DRAFT_OUT}/drafted-11x17.dxf`, made.bytes);
    const file = readDxf(made.bytes);
    const entities = file.section('ENTITIES');
    const model = entities.filter((r) => r.get(67) !== '1');
    const paper = entities.filter((r) => r.get(67) === '1');
    // The concrete edge at 0.6 mm: lineweight 60.
    expect(model.some((r) => r.type === 'LWPOLYLINE' && r.get(370) === '60')).toBe(true);
    expect(file.section('TABLES').some((r) => r.type === 'LTYPE' && r.get(2) === 'OFV_DASHED')).toBe(true);
    expect(file.section('BLOCKS').some((r) => r.type === 'BLOCK' && r.get(2) === 'OFV_CIRCLE_CROSS')).toBe(true);
    // The bearing and the leader's words are in the model, on their own layers; the notes and the legend on the sheet.
    expect(model.some((r) => r.type === 'TEXT' && r.get(1) === 'EAST' && r.get(8) === 'ANNO-BRG-DIST')).toBe(true);
    expect(model.some((r) => r.type === 'TEXT' && r.get(1) === 'LS 4567' && r.get(8) === 'ANNO-LEADER')).toBe(true);
    expect(paper.some((r) => r.type === 'TEXT' && r.get(1) === 'NOTES' && r.get(8) === 'SHEET-NOTES')).toBe(true);
    expect(paper.some((r) => r.type === 'TEXT' && r.get(1) === 'Control point' && r.get(8) === 'SHEET-LEGEND')).toBe(true);
    // Trees show no names: their names are on a layer that is off.
    const layers = new Map(file.section('TABLES').filter((r) => r.type === 'LAYER').map((r) => [r.get(2)!, r]));
    expect(Number(layers.get('PT_NAME-HIDDEN')!.get(62))).toBeLessThan(0);
    expect(model.some((r) => r.type === 'TEXT' && r.get(1) === '130' && r.get(8) === 'PT_NAME-HIDDEN')).toBe(true);
  });

  it("draws a line style's marks in the DWG too, along the line the way it runs", () => {
    const doc = codedJob();
    const fenceMarks = (reversed?: Set<string>) => {
      const made = planDwg(buildPlan(doc, lineworkFor(doc, library, FOOT, undefined, reversed), library, colors), base, new Uint8Array(readFileSync('src/dwg/seed/blank-2018.dwg')));
      const dwg = openDwg(made.bytes);
      expect(dwg.notes).toEqual([]);
      // Each repeat of the fence style has its F.
      return (modelSpace(dwg).prims.filter((p) => p.k === 'text' && (p as { text: string }).text === 'F') as unknown as { at: [number, number]; rotation: number }[]).map((p) => ({
        at: p.at.map((v) => Math.round(v)),
        turn: Math.round((((p.rotation * 180) / Math.PI) % 360 + 360) % 360),
      }));
    };
    const along = fenceMarks();
    const back = fenceMarks(new Set(['FENCL@110']));
    expect(along.length).toBeGreaterThan(10);
    expect(back).toHaveLength(along.length);
    // Run the other way, each F faces the other way: turned half round from the way the fence ran.
    const turns = (marks: typeof along) => [...new Set(marks.map((m) => m.turn))].sort((a, b) => a - b);
    expect(turns(back)).toEqual(turns(along).map((t) => (t + 180) % 360).sort((a, b) => a - b));
  });

  it('draws as a DWG that reads back: the same layers, linework, text and the sheet as a layout with its viewport', () => {
    const made = planDwg(drafted.plan, drafted.options, new Uint8Array(readFileSync('src/dwg/seed/blank-2018.dwg')));
    if (process.env.DRAFT_OUT) writeFileSync(`${process.env.DRAFT_OUT}/drafted-11x17.dwg`, made.bytes);
    const dwg = openDwg(made.bytes);
    expect(dwg.version).toBe('AC1032');
    expect(dwg.notes).toEqual([]);
    const model = modelSpace(dwg);
    const layers = new Map(model.layers.map((l) => [l.name, l]));
    for (const name of ['ANNO-LEADER', 'ANNO-BRG-DIST', 'PT_NAME', 'SHEET', 'SHEET-NOTES', 'VIEWPORT']) expect(layers.has(name), name).toBe(true);
    expect(layers.get('PT_NAME-HIDDEN')!.off).toBe(true);
    const texts = model.prims.filter((p) => p.k === 'text').map((p) => (p as { text: string }).text);
    expect(texts).toContain('EAST');
    expect(texts).toContain('LS 4567');
    expect(texts).toContain('CP1');
    // The concrete edge at 0.6 mm and the fence dashed.
    const lines = model.prims.filter((p) => p.k === 'line') as { lw: number; dashed: boolean; layer: string }[];
    expect(lines.some((l) => l.lw === 60)).toBe(true);
    expect(lines.some((l) => l.dashed)).toBe(true);
    // The control symbols are blocks; the sheet is one layout, with the view onto the model, locked at the plot scale.
    const types = [...dwg.objects.values()].map((o) => o.type);
    expect(types.filter((t) => t === 'INSERT').length).toBeGreaterThan(0);
    expect(types.filter((t) => t === 'LAYOUT')).toHaveLength(2);
    expect(types.filter((t) => t === 'VIEWPORT').length).toBeGreaterThanOrEqual(2);
    // The same model as the DXF: as many points.
    const dxfPoints = readDxf(planDxf(drafted.plan, drafted.options).bytes).section('ENTITIES').filter((r) => r.type === 'POINT').length;
    expect(model.prims.filter((p) => p.k === 'point')).toHaveLength(dxfPoints);
  });
});

describe('the format reference', () => {
  it('shows a drafting that reads as it is written', () => {
    expect(readDrafting(EXAMPLE_DRAFTING)).toEqual(EXAMPLE_DRAFTING);
  });

  it('is what public/ai/drafting.txt says, so an assistant without the connector reads the same format', () => {
    const text = draftingReference();
    // DRAFT_REF=1 writes it again after a change to the schema.
    if (process.env.DRAFT_REF) writeFileSync('public/ai/drafting.txt', text);
    expect(readFileSync('public/ai/drafting.txt', 'utf8')).toBe(text);
    for (const field of ['sheet', 'styles', 'annotations', 'legend_corner', 'weight_mm', 'bearing_distance']) expect(text).toContain(field);
  });
});
