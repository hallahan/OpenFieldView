// @vitest-environment jsdom
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { PRESETS } from './crs';
import { datasheetToJxl, isDatasheet } from './datasheet';
import { parseJxl } from './jxl';

// Two marks that don't exist, as the National Geodetic Survey writes them.
const DS = `1        National Geodetic Survey,   Retrieval Date = JULY 30, 2026
 ZZ0001 ***********************************************************************
 ZZ0001  DESIGNATION -  MADE UP 1
 ZZ0001  PID         -  ZZ0001
 ZZ0001  STATE/COUNTY-  CA/NOWHERE
 ZZ0001
 ZZ0001                         *CURRENT SURVEY CONTROL
 ZZ0001  ______________________________________________________________________
 ZZ0001* NAD 83(2011) POSITION- 37 54 00.00000(N) 122 03 36.00000(W)   ADJUSTED
 ZZ0001* NAD 83(2011) ELLIP HT-    -20.125 (meters)        (06/27/12)   ADJUSTED
 ZZ0001* NAD 83(2011) EPOCH   -  2010.00
 ZZ0001* NAVD 88 ORTHO HEIGHT -     12.345 (meters)       40.50  (feet) ADJUSTED
 ZZ0001;SPC CA 3     -   657,000.000 1,862,000.000   MT  0.99993
 ZZ0001_MARKER: DD = SURVEY DISK
 ZZ0001                          SUPERSEDED SURVEY CONTROL
 ZZ0001  NAD 83(2007)-  37 54 00.00100(N)    122 03 36.00100(W) AD(2007.00) 0
 ZZ0001'IN THE TOP OF A CURB
 ZZ0002 ***********************************************************************
 ZZ0002  DESIGNATION -  NO POSITION
 ZZ0002  PID         -  ZZ0002
`;

describe('NGS datasheets', () => {
  it('knows one', () => {
    expect(isDatasheet(DS)).toBe(true);
    expect(isDatasheet('MADE UP 1,37.9,-122.06')).toBe(false);
  });

  it('puts the mark at its current position, with its facts', () => {
    const doc = parseJxl(datasheetToJxl(DS, 'Marks'));
    expect(doc.points).toHaveLength(1);
    const [p] = doc.points;
    expect(p.name).toBe('MADE UP 1');
    expect(p.coords).toMatchObject({ height: -20.125, elevation: 12.345 });
    expect(p.coords.lat).toBeCloseTo(37.9, 9);
    expect(p.coords.lon).toBeCloseTo(-122.06, 9);
    const [e, n] = proj4('EPSG:4326', PRESETS.find((c) => /California zone 3/i.test(c.label))!.proj4).forward([-122.06, 37.9]);
    expect(p.coords.east).toBeCloseTo(e, 4);
    expect(p.coords.north).toBeCloseTo(n, 4);
    expect(p.features[0].attributes).toMatchObject({ 'Position epoch': '2010.00', Marker: 'DD = SURVEY DISK', Description: 'IN THE TOP OF A CURB' });
  });

  it('says so when no mark has a position', () => {
    expect(() => datasheetToJxl(DS.replace(/^.*POSITION-.*$/m, ''), 'Marks')).toThrow(/no mark with a position/);
  });
});
