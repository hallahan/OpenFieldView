import { describe, expect, it } from 'vitest';
import type { Prim } from './dwg/draw/model.js';
import { zip } from './fixtures/zip';
import { isShp, isShpZip, readShpAlone, readShpZip } from './shp';
import { wktToProj4 } from './wkt';

type P = [number, number, number?];
/** A .shp of these shapes: points, lines (3) and areas (5), with heights when asked. */
function shp(type: 1 | 3 | 5 | 11 | 13, shapes: P[][][]): Uint8Array {
  const records = shapes.map((parts) => {
    const all = parts.flat();
    const z = type > 10;
    if (type === 1 || type === 11) {
      const v = new DataView(new ArrayBuffer(z ? 36 : 20));
      v.setInt32(0, type, true);
      all[0].forEach((n, i) => v.setFloat64(4 + i * 8, n!, true));
      return new Uint8Array(v.buffer);
    }
    const from = 44 + parts.length * 4;
    const v = new DataView(new ArrayBuffer(from + all.length * 16 + (z ? 16 + all.length * 8 : 0)));
    v.setInt32(0, type, true);
    v.setInt32(36, parts.length, true);
    v.setInt32(40, all.length, true);
    parts.reduce((at, p, i) => (v.setInt32(44 + i * 4, at, true), at + p.length), 0);
    all.forEach(([x, y, h], i) => {
      v.setFloat64(from + i * 16, x, true);
      v.setFloat64(from + i * 16 + 8, y, true);
      if (z) v.setFloat64(from + all.length * 16 + 16 + i * 8, h ?? 0, true);
    });
    return new Uint8Array(v.buffer);
  });
  const out = new Uint8Array(100 + records.reduce((n, r) => n + 8 + r.length, 0));
  const v = new DataView(out.buffer);
  v.setInt32(0, 9994);
  v.setInt32(24, out.length / 2);
  v.setInt32(28, 1000, true);
  v.setInt32(32, type, true);
  let o = 100;
  records.forEach((r, i) => {
    v.setInt32(o, i + 1);
    v.setInt32(o + 4, r.length / 2);
    out.set(r, o + 8);
    o += 8 + r.length;
  });
  return out;
}

/** A .dbf of text columns. */
function dbf(fields: [string, number, string?][], rows: string[][]): Uint8Array {
  const start = 33 + fields.length * 32;
  const size = 1 + fields.reduce((n, f) => n + f[1], 0);
  const out = new Uint8Array(start + rows.length * size).fill(32);
  const v = new DataView(out.buffer);
  const put = (at: number, s: string) => out.set(new TextEncoder().encode(s), at);
  v.setUint32(4, rows.length, true);
  v.setUint16(8, start, true);
  v.setUint16(10, size, true);
  fields.forEach(([name, n, type = 'C'], i) => {
    out.fill(0, 32 + i * 32, 64 + i * 32);
    put(32 + i * 32, name + type.padStart(12 - name.length, '\0'));
    out[48 + i * 32] = n;
  });
  out[start - 1] = 13;
  rows.forEach((r, i) => r.reduce((at, s, k) => (put(at, s), at + fields[k][1]), start + i * size + 1));
  return out;
}

const ZONE_3 =
  'PROJCS["NAD_1983_2011_StatePlane_California_III_FIPS_0403_Ft_US",GEOGCS["GCS_NAD_1983_2011",DATUM["D_NAD_1983_2011",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",6561666.666666666],PARAMETER["False_Northing",1640416.666666667],PARAMETER["Central_Meridian",-120.5],PARAMETER["Standard_Parallel_1",37.06666666666667],PARAMETER["Standard_Parallel_2",38.43333333333333],PARAMETER["Latitude_Of_Origin",36.5],UNIT["Foot_US",0.3048006096012192]]';
type Of<K extends Prim['k']> = Extract<Prim, { k: K }>;

describe('shapefiles', () => {
  it('reads each shapefile of a zip as a layer, with what its table says', async () => {
    const file = zip({
      'topo/EP.shp': shp(13, [[[[6100000, 2050000, 51.5], [6100050, 2050020, 52.25]]]]),
      'topo/EP.dbf': dbf([['Code', 8], ['Length', 12, 'N'], ['Shot', 8, 'D']], [['EP', '53.851648000', '20261201']]),
      'topo/EP.prj': ZONE_3,
      'topo/Signs.shp': shp(1, [[[[6100010, 2050010]]]]),
      'topo/Signs.DBF': dbf([['Name', 8]], [['Peña']]),
      '__MACOSX/topo/._EP.shp': 'x',
    });
    expect(isShpZip(['topo/EP.shp'])).toBe(true);
    const d = await readShpZip(file);
    expect(d.what).toBe('2 shapefiles');
    expect(d.unit!.meters).toBeCloseTo(1200 / 3937, 12);
    expect(d.system!.label).toMatch(/California zone 3/);
    const [line, sign] = d.model().prims as [Of<'line'>, Of<'point'>];
    expect(line).toMatchObject({ layer: 'EP', d: [[[6100000, 2050000], [6100050, 2050020]]], props: { Code: 'EP', Length: '53.851648', Shot: '2026-12-01', Elevation: '51.500 to 52.250' } });
    expect(sign).toMatchObject({ layer: 'Signs', at: [6100010, 2050010], props: { Name: 'Peña' } });
    expect(line.color).not.toBe(sign.color);
  });

  it('keeps a hole with the area it is in', () => {
    // Outer rings run clockwise, holes the other way.
    const outer: P[] = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]];
    const hole: P[] = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]];
    const other: P[] = [[20, 0], [20, 5], [25, 5], [25, 0], [20, 0]];
    const fills = readShpAlone(shp(5, [[outer, hole, other]]), 'Areas.shp').model().prims.filter((p): p is Of<'fill'> => p.k === 'fill');
    expect(fills.map((f) => f.d.length)).toEqual([2, 1]);
  });

  it('says what a .shp by itself is missing', () => {
    const alone = shp(1, [[[[1, 2]]]]);
    expect(isShp(alone)).toBe(true);
    const d = readShpAlone(alone, 'Signs.shp');
    expect(d.note).toMatch(/\.dbf beside it/);
    expect(d.system).toBeUndefined();
  });
});

describe('coordinate systems in WKT', () => {
  it('knows the systems the rest of the app does, whatever unit they are written in', () => {
    const feet = wktToProj4(ZONE_3)!;
    const meters = wktToProj4(ZONE_3.replace('6561666.666666666', '2000000').replace('1640416.666666667', '500000').replace('UNIT["Foot_US",0.3048006096012192]', 'UNIT["Meter",1.0]'))!;
    expect(feet.proj4).toBe(meters.proj4);
    expect(feet.label).toBe(meters.label);
    expect([feet.meters, meters.meters]).toEqual([1200 / 3937, 1]);
  });

  it('takes degrees as they are, and leaves alone what it cannot work out', () => {
    expect(wktToProj4('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]')!.proj4).toBe('+proj=longlat +datum=WGS84 +no_defs');
    expect(wktToProj4('GEOGCS["GCS_North_American_1927",DATUM["D_North_American_1927",SPHEROID["Clarke_1866",6378206.4,294.9786982]],UNIT["Degree",0.0174532925199433]]')).toBeUndefined();
    expect(wktToProj4('nothing')).toBeUndefined();
  });
});
