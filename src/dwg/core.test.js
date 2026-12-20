// The reader's own unit tests, kept in JavaScript beside it.
import { describe, expect, it } from 'vitest';
import { compress, decompress } from './lz.js';
import { BitWriter, MS, MCu, MC } from './bitwriter.js';
import { BitReader, readMS, readMCu, readMC } from './bits.js';
import { cogoPoints, expandDescription, readPointDatabase } from './aecc/points.js';
import { madeUpDrawing } from './fixture.js';

describe('the DWG reader', () => {
  it('compresses and decompresses repetitive and random data', () => {
    for (const n of [4, 5, 18, 19, 20, 300, 0x7400]) {
      const a = new Uint8Array(n).map((_, i) => (i % 7 === 0 ? (Math.random() * 256) | 0 : i % 13));
      const z = compress(a);
      expect(decompress(z, 0, z.length, n)).toEqual(a);
    }
  });

  it('writes and reads back the bit codes', () => {
    const w = new BitWriter();
    const vals = { BS: [0, 1, 255, 256, 1214, -5], BL: [0, 7, 255, 256, 123456, -1], BD: [0, 1, 0.5, 21079.3735, -1e20] };
    w.B(1);
    for (const [k, list] of Object.entries(vals)) for (const v of list) w[k](v);
    w.TU('REC');
    w.H(5, 0x9ad6);
    const r = new BitReader(w.result());
    expect(r.B()).toBe(1);
    for (const [k, list] of Object.entries(vals)) for (const v of list) expect(r[k]()).toBe(v);
    expect(r.TU()).toBe('REC');
    expect(r.H().value).toBe(0x9ad6);
  });

  it('writes and reads back modular numbers', () => {
    for (const v of [0, 1, 0x7fff, 0x8000, 1036625]) expect(readMS(Uint8Array.from(MS(v)), 0)[0]).toBe(v);
    for (const v of [0, 1, 127, 128, 999999]) expect(readMCu(Uint8Array.from(MCu(v)), 0)[0]).toBe(v);
    for (const v of [0, 1, -1, 63, 64, -64, -100000, 100000]) expect(readMC(Uint8Array.from(MC(v)), 0)[0]).toBe(v);
  });

  it('expands description-key formats the way Civil 3D labels show them', () => {
    expect(expandDescription('$*', 'CP CC')).toBe('CP CC');
    expect(expandDescription('$1"', 'TREE 16')).toBe('16"');
    expect(expandDescription('$+', 'SSMH -10.14')).toBe('-10.14');
    expect(expandDescription(null, 'BLD LN')).toBe('BLD LN');
  });
});

describe('COGO points of a made-up drawing', () => {
  const dwg = madeUpDrawing({
    layers: [{ name: 'V-NODE', color: 3 }],
    points: [
      { number: 129, easting: 6001234.567, northing: 2109876.543, elevation: 101.25, rawDescription: 'CP MAG', layer: 'V-NODE', pointStyle: 'Control' },
      { number: 1, easting: 6001300, northing: 2109900.5, elevation: null, rawDescription: 'TREE 16', format: '$1"', layer: 'V-NODE-TREE', markerRotation: 0.5 },
      { number: 2, easting: 6001310.25, northing: 2109910, elevation: 98.4 },
    ],
  });

  it('reads the point database to its end', () => {
    const node = [...dwg.objects.values()].find((o) => o.type === 'AECC_POINT_NODE');
    const db = readPointDatabase(node, dwg.ver);
    expect(db.tailComplete).toBe(true);
    expect(db.header.count).toBe(3);
    expect(db.reader.str.left()).toBe(0);
  });

  it('gives each point its coordinates, description, style and layer', () => {
    const points = cogoPoints(dwg);
    expect(points.map((p) => p.number)).toEqual([129, 1, 2]);
    expect(points[0]).toMatchObject({
      easting: 6001234.567,
      northing: 2109876.543,
      elevation: 101.25,
      rawDescription: 'CP MAG',
      fullDescription: 'CP MAG',
      descriptionStored: true,
      pointStyleName: 'Control',
      layerName: 'V-NODE',
    });
    expect(points[1]).toMatchObject({ elevation: null, rawDescription: 'TREE 16', fullDescription: '16"', descriptionFormat: '$1"', layerName: 'V-NODE-TREE', markerRotation: 0.5 });
    expect(points[1].pointStyleName).toBeUndefined();
  });

  it('says when the drawing holds no text for a description', () => {
    expect(cogoPoints(dwg)[2]).toMatchObject({ rawDescription: '', descriptionStored: false, layerName: '0' });
  });

  it('finds no points in a drawing without a point database', () => {
    expect(cogoPoints(madeUpDrawing({ entities: [{ type: 'line', a: [0, 0], b: [10, 0] }] }))).toEqual([]);
  });
});
