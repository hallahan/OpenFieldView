import { describe, expect, it } from 'vitest';
import { readDxf } from '../fixtures/read-dxf';
import { colorIndex, Dxf, dxfText, num, tableName, type DxfSetup } from './dxf';

const setup: DxfSetup = {
  unit: 'sft',
  extents: [6000000, 2000000, 6000400, 2000250],
  layout: { name: '11x17', width: 17, height: 11, paperUnit: 'in', media: 'ANSI_full_bleed_B_(17.00_x_11.00_Inches)' },
};

/** A small drawing with one of everything. */
function drawing() {
  const dxf = new Dxf();
  dxf.layer('EP', { rgb: [200, 30, 30] });
  dxf.layer('Hidden', { off: true });
  dxf.layer('Frame', { plot: false, weight: 0.5 });
  const dashed = dxf.linetype('Dashed 3-1', 'Three to one', [3, -1]);
  dxf.model.point(6000100.5, 2000050.25, 101.37, { layer: 'EP' });
  dxf.model.polyline(
    [
      [6000000, 2000000],
      [6000100, 2000000],
      [6000100, 2000080],
    ],
    true,
    { layer: 'EP', linetype: dashed, ltscale: 2 },
  );
  dxf.model.text(6000101, 2000051, 'CP 1 ± 0.01 – “north” Ω', { height: 3.2, angle: -30 }, { layer: 'Hidden', rgb: [0, 0, 255] });
  const { space } = dxf.block('SYM_Tree');
  space.circle(0, 0, 1, { layer: '0' });
  space.arc(0, 0, 0.5, 350, 380, { layer: '0' });
  dxf.model.insert('SYM_Tree', 6000200, 2000100, 4, 15, { layer: 'EP' });
  dxf.paper.line([0, 0], [17, 0], { layer: 'Frame', weight: 0.5 });
  dxf.paper.solid(
    [
      [1, 1],
      [2, 1],
      [2, 2],
    ],
    { layer: 'Frame' },
  );
  dxf.paper.text(8.5, 0.5, 'Title', { height: 0.12, align: 'center', style: 'Standard' }, { layer: 'Frame' });
  dxf.viewport({ x: 8.5, y: 5.9, width: 16, height: 9.2, center: [6000200, 2000125], viewHeight: 9.2 * 40, twist: 30, layer: 'Frame' });
  return readDxf(dxf.bytes(setup));
}

describe('the pieces of a DXF file', () => {
  it('writes numbers plainly', () => {
    expect(num(6000100.5)).toBe('6000100.5');
    expect(num(0.1 + 0.2)).toBe('0.3');
    expect(num(-0.0000001)).toBe('0');
    expect(num(1e-7)).toBe('0');
    expect(num(2.5e9)).toBe('2500000000');
    expect(num(NaN)).toBe('0');
  });

  it('keeps text inside the Windows-1252 code page', () => {
    expect(dxfText('EP 1')).toBe('EP 1');
    expect(dxfText('8.5 × 11 in, 30°')).toBe('8.5 × 11 in, 30°');
    // The code page's own dash and quotes, one byte each.
    expect(dxfText('a – b')).toBe('a \u0096 b');
    expect(dxfText('“x”…')).toBe('\u0093x\u0094\u0085');
    // Anything else is spelt out the way AutoCAD reads it back.
    expect(dxfText('Ω 5')).toBe('\\U+03A9 5');
    expect(dxfText('line\none\ttwo')).toBe('line one two');
    expect(dxfText('x^2')).toBe('x^ 2');
    for (const ch of dxfText('Ça – “ok” Ω ✓')) expect(ch.charCodeAt(0)).toBeLessThan(256);
  });

  it('cleans the names of layers and blocks', () => {
    expect(tableName('Roadbed', '0')).toBe('Roadbed');
    expect(tableName('A/B: c=d, e*', '0')).toBe('A_B_ c_d_ e_');
    expect(tableName('   ', 'POINTS')).toBe('POINTS');
    expect(tableName('x'.repeat(300), '0')).toHaveLength(120);
  });

  it('finds the indexed colour nearest a colour', () => {
    expect(colorIndex([255, 0, 0])).toBe(1);
    expect(colorIndex([0, 255, 0])).toBe(3);
    expect(colorIndex([0, 0, 255])).toBe(5);
    expect(colorIndex([128, 128, 128])).toBe(8);
    // Black and white are both the colour that shows on any background.
    expect(colorIndex([0, 0, 0])).toBe(7);
    expect(colorIndex([255, 255, 255])).toBe(7);
    expect(colorIndex([255, 128, 0])).toBe(30);
  });
});

describe('a DXF drawing', () => {
  const file = drawing();

  it('has every section, in order, and ends properly', () => {
    expect(file.records.filter((r) => r.type === 'SECTION').map((r) => r.get(2))).toEqual(['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS']);
    expect(file.records[file.records.length - 1].type).toBe('EOF');
    expect(file.text.endsWith('EOF\r\n')).toBe(true);
    expect(file.header.get('$ACADVER')).toEqual([[1, 'AC1018']]);
    expect(file.header.get('$DWGCODEPAGE')).toEqual([[3, 'ANSI_1252']]);
    // US survey feet.
    expect(file.header.get('$INSUNITS')).toEqual([[70, '21']]);
    expect(file.header.get('$EXTMIN')![0]).toEqual([10, '6000000']);
  });

  it('gives everything a handle of its own, below the handle seed', () => {
    // The header's own group 5 is the seed, not a handle.
    const handles = file.records.filter((r) => r.type !== 'SECTION').flatMap((r) => [...r.all(5), ...r.all(105)]);
    expect(handles.length).toBeGreaterThan(40);
    expect(new Set(handles).size).toBe(handles.length);
    const seed = parseInt(file.header.get('$HANDSEED')![0][1], 16);
    for (const h of handles) expect(parseInt(h, 16)).toBeLessThan(seed);
    // Whatever names an owner or another object names one that exists.
    const known = new Set([...handles, '0']);
    for (const r of file.records) for (const code of [330, 340, 350, 331, 390]) for (const h of r.all(code)) expect(known.has(h), `${r.type} ${code} ${h}`).toBe(true);
  });

  it('has the nine tables with the right counts', () => {
    const tables = file.section('TABLES');
    const names = tables.filter((r) => r.type === 'TABLE').map((r) => r.get(2));
    expect(names).toEqual(['VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'UCS', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD']);
    for (const t of tables.filter((r) => r.type === 'TABLE')) {
      const name = t.get(2)!;
      expect(tables.filter((r) => r.type === name).length, name).toBe(t.num(70));
    }
    expect(tables.filter((r) => r.type === 'BLOCK_RECORD').map((r) => r.get(2))).toEqual(['*Model_Space', '*Paper_Space', 'SYM_Tree']);
  });

  it('writes layers with their colour, and off or unplotted when asked', () => {
    const layers = new Map(file.section('TABLES').filter((r) => r.type === 'LAYER').map((r) => [r.get(2), r]));
    expect([...layers.keys()]).toEqual(['0', 'EP', 'Hidden', 'Frame']);
    expect(layers.get('EP')!.num(62)).toBe(colorIndex([200, 30, 30]));
    expect(layers.get('EP')!.num(420)).toBe((200 << 16) | (30 << 8) | 30);
    expect(layers.get('Hidden')!.num(62)).toBe(-7);
    expect(layers.get('Frame')!.get(290)).toBe('0');
    expect(layers.get('Frame')!.num(370)).toBe(50);
    expect(layers.get('0')!.get(290)).toBeUndefined();
  });

  it('writes a linetype as dashes and gaps', () => {
    const lt = file.section('TABLES').find((r) => r.type === 'LTYPE' && r.get(2) === 'Dashed 3-1')!;
    expect(lt.num(73)).toBe(2);
    expect(lt.num(40)).toBe(4);
    expect(lt.all(49)).toEqual(['3', '-1']);
  });

  it('puts model entities in model space and sheet entities in paper space', () => {
    const records = file.section('TABLES').filter((r) => r.type === 'BLOCK_RECORD');
    const [model, paper] = [records[0].get(5), records[1].get(5)];
    const entities = file.section('ENTITIES');
    const inModel = entities.filter((e) => e.get(330) === model);
    const onSheet = entities.filter((e) => e.get(330) === paper);
    expect(inModel.map((e) => e.type)).toEqual(['POINT', 'LWPOLYLINE', 'TEXT', 'INSERT']);
    expect(onSheet.map((e) => e.type)).toEqual(['VIEWPORT', 'VIEWPORT', 'LINE', 'SOLID', 'TEXT']);
    for (const e of inModel) expect(e.get(67)).toBeUndefined();
    for (const e of onSheet) expect(e.get(67)).toBe('1');
  });

  it('writes each kind of entity', () => {
    const e = file.section('ENTITIES');
    const point = e.find((r) => r.type === 'POINT')!;
    expect([point.num(10), point.num(20), point.num(30)]).toEqual([6000100.5, 2000050.25, 101.37]);
    expect(point.get(8)).toBe('EP');
    const pl = e.find((r) => r.type === 'LWPOLYLINE')!;
    expect(pl.num(90)).toBe(3);
    // Closed, and its dashes run on round the corners.
    expect(pl.num(70)).toBe(129);
    expect(pl.get(6)).toBe('Dashed 3-1');
    expect(pl.num(48)).toBe(2);
    expect(pl.all(10)).toEqual(['6000000', '6000100', '6000100']);
    const text = e.find((r) => r.type === 'TEXT')!;
    expect(text.get(1)).toBe('CP 1 ± 0.01 \u0096 \u0093north\u0094 \\U+03A9');
    expect(text.num(40)).toBe(3.2);
    expect(text.num(50)).toBe(330);
    expect(text.num(62)).toBe(5);
    expect(text.num(420)).toBe(255);
    const insert = e.find((r) => r.type === 'INSERT')!;
    expect([insert.get(2), insert.num(41), insert.num(42), insert.num(50)]).toEqual(['SYM_Tree', 4, 4, 15]);
    const title = e.filter((r) => r.type === 'TEXT')[1];
    expect([title.num(72), title.num(11), title.num(21)]).toEqual([1, 8.5, 0.5]);
    const solid = e.find((r) => r.type === 'SOLID')!;
    expect([solid.num(12), solid.num(22), solid.num(13), solid.num(23)]).toEqual([2, 2, 2, 2]);
    const block = file.section('BLOCKS');
    const tree = block.findIndex((r) => r.type === 'BLOCK' && r.get(2) === 'SYM_Tree');
    expect(block.slice(tree + 1, tree + 4).map((r) => r.type)).toEqual(['CIRCLE', 'ARC', 'ENDBLK']);
    // An arc's angles are kept inside a turn.
    expect([block[tree + 2].num(50), block[tree + 2].num(51)]).toEqual([350, 20]);
  });

  it('opens a window onto the model at the plot scale, turned', () => {
    const [sheet, window] = file.section('ENTITIES').filter((r) => r.type === 'VIEWPORT');
    // The first viewport is the sheet itself.
    expect([sheet.num(69), sheet.num(10), sheet.num(20)]).toEqual([1, 8.5, 5.5]);
    expect([window.num(69), window.num(10), window.num(20), window.num(40), window.num(41)]).toEqual([2, 8.5, 5.9, 16, 9.2]);
    // 1 in = 40 ft.
    expect(window.num(41) / window.num(45)).toBeCloseTo(1 / 40, 9);
    expect(window.num(51)).toBe(30);
    // The middle of the view is in the view's own axes, turned 30° from the model's.
    const t = (30 * Math.PI) / 180;
    expect(window.num(12)).toBeCloseTo(6000200 * Math.cos(t) - 2000125 * Math.sin(t), 3);
    expect(window.num(22)).toBeCloseTo(6000200 * Math.sin(t) + 2000125 * Math.cos(t), 3);
  });

  it('describes the model tab and the sheet as layouts', () => {
    const objects = file.section('OBJECTS');
    const layouts = objects.filter((r) => r.type === 'LAYOUT');
    expect(layouts.map((l) => l.all(1)[1])).toEqual(['Model', '11x17']);
    const sheet = layouts[1];
    // Paper is in millimetres whatever the layout is measured in; this layout is in inches.
    expect([sheet.num(44), sheet.num(45), sheet.num(72)]).toEqual([431.8, 279.4, 0]);
    expect(sheet.get(4)).toBe('ANSI_full_bleed_B_(17.00_x_11.00_Inches)');
    const records = file.section('TABLES').filter((r) => r.type === 'BLOCK_RECORD');
    // Each layout and its block record name each other.
    expect(records[0].get(340)).toBe(layouts[0].get(5));
    expect(records[1].get(340)).toBe(layouts[1].get(5));
    expect(layouts[1].all(330)).toContain(records[1].get(5));
    const dictionary = objects.find((r) => r.type === 'DICTIONARY' && r.all(3).includes('Model'))!;
    expect(dictionary.all(3)).toEqual(['Model', '11x17']);
    expect(dictionary.all(350)).toEqual([layouts[0].get(5), layouts[1].get(5)]);
  });

  it('is plain bytes, one for each character', () => {
    const dxf = new Dxf();
    dxf.model.text(0, 0, 'é – ±', { height: 1 }, { layer: '0' });
    const bytes = dxf.bytes({ ...setup, unit: 'm' });
    const at = Array.from(bytes).findIndex((b, i) => b === 0xe9 && bytes[i + 1] === 0x20 && bytes[i + 2] === 0x96);
    expect(at).toBeGreaterThan(0);
    expect(bytes[at + 4]).toBe(0xb1);
    expect(readDxf(bytes).header.get('$INSUNITS')).toEqual([[70, '6']]);
    expect(readDxf(bytes).header.get('$MEASUREMENT')).toEqual([[70, '1']]);
  });
});
