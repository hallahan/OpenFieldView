// Test support: a made-up job for the export tests.

import type { JxlDocument } from '../jxl';

// A small job in US survey feet on a California grid, coded with the test
// library: a dashed edge of concrete with a curve in it, a fence, a filled
// building, trees with a symbol and two control points.
export const FOOT = 1200 / 3937;
export function codedJob(): JxlDocument {
  const rows: [string, string, number, number][] = [
    ['CP1', 'CP', 20, 20],
    ['CP2', 'CP', 380, 230],
    ['100', 'PCC BL', 40, 60],
    ['101', 'PCC', 120, 62],
    ['102', 'PCC BC', 200, 70],
    ['103', 'PCC', 250, 100],
    ['104', 'PCC EC', 270, 150],
    ['105', 'PCC EL', 275, 220],
    ['110', 'FENCL BL', 40, 30],
    ['111', 'FENCL', 180, 28],
    ['112', 'FENCL EL', 330, 60],
    ['120', 'BLDG BL', 80, 120],
    ['121', 'BLDG', 160, 120],
    ['122', 'BLDG', 160, 180],
    ['123', 'BLDG CL', 80, 180],
    ['130', 'TREE', 220, 190],
    ['131', 'TREE', 300, 110],
    ['132', 'TREE', 60, 205],
  ];
  const [lat0, lon0] = [38.5, -121.5];
  const perLat = 1 / 111195;
  const perLon = perLat / Math.cos((lat0 * Math.PI) / 180);
  const points = rows.map(([name, code, e, n], index) => ({
    index,
    name,
    code,
    deleted: false,
    coords: {
      north: (2000000 + n) * FOOT,
      east: (6000000 + e) * FOOT,
      elevation: (100 + index * 0.37) * FOOT,
      mapLat: lat0 + n * FOOT * perLat,
      mapLon: lon0 + e * FOOT * perLon,
    },
  }));
  return { points, crs: { distanceUnits: 'USSurveyFeet' } } as unknown as JxlDocument;
}
