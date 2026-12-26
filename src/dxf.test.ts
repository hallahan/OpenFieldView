import { describe, expect, it } from 'vitest';
import { isDxf, readDxf } from './dxf';
import type { Prim } from './dwg/draw/model.js';

/** A .dxf from its pairs, a section at a time. */
const dxf = (sections: Record<string, (string | number)[]>) =>
  new TextEncoder().encode([...Object.entries(sections).flatMap(([name, pairs]) => [0, 'SECTION', 2, name, ...pairs, 0, 'ENDSEC']), 0, 'EOF'].join('\r\n'));
const HEADER = [9, '$ACADVER', 1, 'AC1027', 9, '$INSUNITS', 70, 2];
const TABLES = [0, 'TABLE', 2, 'LAYER', 0, 'LAYER', 2, 'EP', 70, 0, 62, 1, 6, 'CONTINUOUS', 370, 50, 0, 'LAYER', 2, 'Hidden', 70, 1, 62, 3, 6, 'CONTINUOUS', 0, 'ENDTAB'];
const entity = (type: string, layer: string, ...pairs: (string | number)[]) => [0, type, 5, 'A1', 8, layer, ...pairs];
const read = (...entities: (string | number)[][]) => readDxf(dxf({ HEADER, TABLES, ENTITIES: entities.flat() }));
type Of<K extends Prim['k']> = Extract<Prim, { k: K }>;

describe('DXF drawings', () => {
  it('reads lines in their layer’s color, and leaves frozen layers out', () => {
    const d = read(entity('LINE', 'EP', 10, 6100000, 20, 2050000, 11, 6100010, 21, 2050005), entity('LINE', 'Hidden', 10, 0, 20, 0, 11, 1, 21, 1));
    expect(d.what).toBe('DXF drawing');
    // Feet, and nothing says which foot.
    expect(d.unit).toMatchObject({ loose: true });
    const m = d.model();
    expect(m.prims).toHaveLength(1);
    expect(m.prims[0]).toMatchObject({ k: 'line', layer: 'EP', color: '#ff0000', d: [[[6100000, 2050000], [6100010, 2050005]]], lw: 50 });
    expect(m.stats.hiddenLayer).toBe(1);
  });

  it('bends a polyline by its bulges: a half turn for one of 1', () => {
    const [p] = read(entity('LWPOLYLINE', 'EP', 90, 2, 70, 0, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0)).model().prims as Of<'line'>[];
    const path = p.d[0];
    expect(path.length).toBeGreaterThan(8);
    // Counterclockwise from (0, 0) to (10, 0) passes under them.
    expect(Math.min(...path.map(([, y]) => y))).toBeCloseTo(-5, 1);
  });

  it('fills a polyline that has a width, as AutoCAD does', () => {
    const [p] = read(entity('LWPOLYLINE', 'EP', 90, 2, 70, 0, 43, 1, 10, 0, 20, 0, 10, 10, 20, 0)).model().prims as Of<'fill'>[];
    expect(p).toMatchObject({ k: 'fill', wide: true, src: 'LWPOLYLINE' });
    expect(p.d[0]).toEqual([[0, 0.5], [10, 0.5], [10, -0.5], [0, -0.5]]);
  });

  it('draws a hatch’s pattern in its strokes, leaving the fill itself clear', () => {
    // a 10 by 10 square, hatched with lines at 45°, one apart
    const edges = [[0, 0, 10, 0], [10, 0, 10, 10], [10, 10, 0, 10], [0, 10, 0, 0]].flatMap(([x0, y0, x1, y1]) => [72, 1, 10, x0, 20, y0, 11, x1, 21, y1]);
    const hatch = entity('HATCH', 'EP', 10, 0, 20, 0, 30, 0, 210, 0, 220, 0, 230, 1, 2, 'ANSI31', 70, 0, 71, 0, 91, 1, 92, 1, 93, 4, ...edges, 97, 0, 75, 0, 76, 1, 52, 0, 41, 8, 77, 0, 78, 1, 53, 45, 43, 0, 44, 0, 45, -0.7071067811865476, 46, 0.7071067811865476, 79, 0, 98, 0);
    const prims = read(hatch).model().prims;
    expect(prims.find((p) => p.k === 'fill')).toMatchObject({ pattern: true, stroked: true });
    const strokes = prims.find((p) => p.k === 'line') as Of<'line'>;
    expect(strokes).toMatchObject({ src: 'HATCH', dashed: false });
    expect(strokes.d).toHaveLength(15);
  });

  it('puts a block in its place, turned and scaled, with what its attributes say', () => {
    const file = dxf({
      HEADER,
      TABLES,
      BLOCKS: [0, 'BLOCK', 2, 'MH', 10, 1, 20, 0, ...entity('LINE', '0', 10, 1, 20, 0, 11, 2, 21, 0), 0, 'ENDBLK'],
      ENTITIES: [...entity('INSERT', 'EP', 66, 1, 2, 'MH', 10, 100, 20, 200, 41, 3, 42, 3, 50, 90), ...entity('ATTRIB', 'EP', 10, 100, 20, 200, 40, 1, 1, 'SD-4', 2, 'NAME', 70, 1), 0, 'SEQEND'],
    });
    const [line] = readDxf(file).model().prims as Of<'line'>[];
    expect(line.d[0].map((p) => p.map((n) => Math.round(n * 1e6) / 1e6))).toEqual([[100, 200], [100, 203]]);
    expect(line.props).toMatchObject({ Block: 'MH', NAME: 'SD-4' });
  });

  it('reads text without its formatting, and points with their elevation', () => {
    const [words, spot] = read(
      entity('MTEXT', 'EP', 10, 5, 20, 6, 40, 2, 71, 1, 1, '{\\fArial|b0;TOP}\\POF CURB'),
      entity('POINT', 'EP', 10, 7, 20, 8, 30, 101.25),
    ).model().prims as [Of<'text'>, Of<'point'>];
    expect(words.text).toBe('TOP\nOF CURB');
    expect(spot).toMatchObject({ at: [7, 8], props: { Elevation: '101.250' } });
  });

  it('reads the codes for a degree sign and the like in a bearing or a note', () => {
    const [bearing, pipe, tolerance] = read(
      entity('TEXT', 'BNDY', 10, 1, 20, 1, 40, 2, 1, 'N 12%%d34\'56" E  %%u150.00\'%%u'),
      entity('TEXT', 'BNDY', 10, 1, 20, 4, 40, 2, 1, '%%c18" RCP, 50%%% FULL'),
      entity('TEXT', 'BNDY', 10, 1, 20, 7, 40, 2, 1, '%%p0.02\' AT 68%%176F'),
    ).model().prims as Of<'text'>[];
    expect(bearing.text).toBe('N 12°34\'56" E  150.00\'');
    expect(pipe.text).toBe('⌀18" RCP, 50% FULL');
    expect(tolerance.text).toBe('±0.02\' AT 68°F');
  });

  it('counts what it can’t draw', () => {
    expect(read(entity('3DSOLID', 'EP', 70, 1)).model().stats.skipped).toEqual({ '3DSOLID': 1 });
  });

  it('knows a DXF from other text, and says what to do with a binary one', () => {
    expect(isDxf(dxf({ HEADER }))).toBe(true);
    expect(isDxf(new TextEncoder().encode('  999\nmade by hand\n  0\nSECTION\n  2\nENTITIES'))).toBe(true);
    expect(isDxf(new TextEncoder().encode('1,2050000,6100000,53.4,CURB'))).toBe(false);
    expect(() => readDxf(new TextEncoder().encode('AutoCAD Binary DXF\r\n\x1a\0'))).toThrow(/without choosing Binary/);
  });
});
