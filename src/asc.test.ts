// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ascToJxl, isAsc } from './asc';
import { parseJxl } from './jxl';

const FT = 1200 / 3937;
const station = (name: string, n: number, e: number, z: string, code: string) => `Station=1:${name.length}:${name}:37.900000000N:122.060000000W:?:${n}:${e}:${z}:?:?:?:${code}`;
const ASC = `[General]
Version=2
Separator=:
MissingValue=?
Source=Business Center
ProjCoordinateSystem=United States/NAD83(2011)
ProjCoordinateZone=California Zone 3
CoordinateUnits=US survey feet
ElevationHeightUnits=US survey feet
DistanceUnits=Meters
[Stations]
${station('10', 2050010, 6100010, '51.5', 'EP')}
${station('2', 2050002, 6100002, '?', 'EP')}
${station('BASE', 2050000, 6100000, '50', 'CP & cap')}
[Keyed In Coordinates]
GridCoord=x:x:BASE
[GPS]
Vector=1:?:BASE:10:1.5:2.5:3.5:?:?:?:?:?:?:?:?:Fixed:?:?:?:?:30 07 2026:21 02 53.0
`;

describe('Trimble data exchange files', () => {
  it('knows one by its headings', () => {
    expect(isAsc(ASC)).toBe(true);
    expect(isAsc('[General]\nName=x')).toBe(false);
    expect(isAsc('1,2,3,4,5')).toBe(false);
  });

  it('gives its points with their grid coordinates, in the order they were measured', () => {
    const doc = parseJxl(ascToJxl(ASC, 'Job'));
    expect(doc.points.map((p) => p.name)).toEqual(['2', '10', 'BASE']);
    const ten = doc.points[1];
    expect(ten.code).toBe('EP');
    expect(ten.coords.north).toBeCloseTo(2050010 * FT, 6);
    expect(ten.coords.elevation).toBeCloseTo(51.5 * FT, 6);
    expect(ten.coords.lon).toBeCloseTo(-122.06, 9);
    // One with no elevation has none, rather than zero.
    expect(doc.points[0].coords.elevation).toBeUndefined();
    expect(doc.points[2].code).toBe('CP & cap');
  });

  it('keeps the vector that made a point, and when', () => {
    const xml = ascToJxl(ASC, 'Job');
    expect(xml).toContain('TimeStamp="2026-07-30T21:02:53Z"');
    expect(xml).toMatch(/<DeltaX>1.5<\/DeltaX>/);
    expect(xml).toContain('<ZoneName>California Zone 3</ZoneName>');
  });

  it('refuses one with no stations', () => {
    expect(() => ascToJxl('[General]\n[Stations]\n', 'Job')).toThrow(/no stations/);
  });
});
