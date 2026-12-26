// Coordinate systems of the showcase jobs, and the geodesy they need:
// state plane grids, the ellipsoid, geoid heights and scale factors.
//
// Everything inside the generator is in meters on a zone's grid (north,
// east) with NAVD88 elevations, as JobXML stores them. Feet appear only
// where a file is written in feet.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import proj4 from 'proj4';
import { servedGeoid, type ServedGeoid } from '../../src/geoidtiles';

export const FT = 1200 / 3937; // one US survey foot, in meters
export const IFT = 0.3048;
export const RAD = Math.PI / 180;

const A = 6378137;
const F = 1 / 298.257222101;
const ES = 2 * F - F * F;

export interface Zone {
  key: string;
  /** For people: "California zone 3". */
  label: string;
  systemName: string;
  zoneName: string;
  datumName: string;
  zoneId: string;
  localDatumId: string;
  /** Trimble's id of the reference frame, and the EPSG codes a job gives with it. */
  frameId: string;
  datumEpsg?: string;
  geogEpsg?: string;
  type: 'Lambert2Parallel' | 'TransverseMercator';
  lat0: number;
  lon0: number;
  x0: number;
  y0: number;
  lat1?: number;
  lat2?: number;
  k0?: number;
  /** proj4 definition in meters. */
  proj4: string;
  /** The grid in meters as the site names it: EPSG:6419. */
  mapId: string;
  /** EPSG code of the grid in meters, when the job names one. */
  epsgM?: string;
  /** The same grid in US survey feet, for points files: an EPSG code, or a proj4 definition where EPSG has none. */
  epsgFt: string;
  /** Reference epoch of the job's NAD83(2011) coordinates. */
  epoch: string;
  geoid: { name: string; id: string; file: string };
  tz: { name: string; daylight: string; hours: number };
  /** HTDP region named in the job. */
  region: 'CONUS' | 'ALASKA';
}

const lcc = (lat0: number, lon0: number, lat1: number, lat2: number, x0: number, y0: number) =>
  `+proj=lcc +lat_0=${lat0} +lon_0=${lon0} +lat_1=${lat1} +lat_2=${lat2} +x_0=${x0} +y_0=${y0} +ellps=GRS80 +units=m +no_defs`;
const tm = (lat0: number, lon0: number, k0: number, x0: number, y0: number) => `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=${k0} +x_0=${x0} +y_0=${y0} +ellps=GRS80 +units=m +no_defs`;

const GEOID18 = { name: 'GEOID18 (Conus)', id: '4775', file: 'g18us' };
const GEOID12B_AK = { name: 'GEOID12B (Alaska)', id: '4771', file: 'g12bak' };
const PACIFIC = { name: 'Pacific Standard Time', daylight: 'Pacific Daylight Time', hours: 8 };
const ALASKA = { name: 'Alaskan Standard Time', daylight: 'Alaskan Daylight Time', hours: 9 };
const EASTERN = { name: 'Eastern Standard Time', daylight: 'Eastern Daylight Time', hours: 5 };

function caZone(n: number, lat0: number, lon0: number, lat1: number, lat2: number): Zone {
  return {
    key: `ca${n}`,
    label: `California zone ${n}`,
    systemName: 'United States/NAD83/CA SRS',
    zoneName: `California Epoch 2017.50 Zone ${n}`,
    datumName: 'CA SRS Epoch 2017.50 (NAD83)',
    zoneId: String(4898 + n),
    localDatumId: '4893',
    frameId: '78',
    type: 'Lambert2Parallel',
    lat0,
    lon0,
    lat1,
    lat2,
    x0: 2000000,
    y0: 500000,
    proj4: lcc(lat0, lon0, lat1, lat2, 2000000, 500000),
    mapId: `EPSG:${6413 + 2 * n}`,
    epsgFt: `EPSG:${6414 + 2 * n}`,
    epoch: '2017.50',
    geoid: GEOID18,
    tz: PACIFIC,
    region: 'CONUS',
  };
}

function tmZone(z: Pick<Zone, 'key' | 'label' | 'zoneName' | 'zoneId' | 'lat0' | 'lon0' | 'x0' | 'y0' | 'epsgFt' | 'epsgM' | 'tz'> & { k0: number; alaska?: boolean }): Zone {
  return {
    ...z,
    systemName: 'United States/NAD83',
    datumName: 'NAD83(2011)',
    localDatumId: '234',
    frameId: '23',
    datumEpsg: '1116',
    geogEpsg: '6318',
    mapId: `EPSG:${z.epsgM}`,
    type: 'TransverseMercator',
    proj4: tm(z.lat0, z.lon0, z.k0, z.x0, z.y0),
    epoch: '2010.00',
    geoid: z.alaska ? GEOID12B_AK : GEOID18,
    region: z.alaska ? 'ALASKA' : 'CONUS',
  };
}

export const ZONES = {
  ca2: caZone(2, 37.6666666666667, -122, 39.8333333333333, 38.3333333333333),
  ca3: caZone(3, 36.5, -120.5, 38.4333333333333, 37.0666666666667),
  ca4: caZone(4, 35.3333333333333, -119, 37.25, 36),
  nvWest: tmZone({ key: 'nvWest', label: 'Nevada West zone', zoneName: 'Nevada West 2703', zoneId: '771', lat0: 34.75, lon0: -118.583333333333, k0: 0.9999, x0: 800000, y0: 4000000, epsgM: '6522', epsgFt: 'EPSG:6523', tz: PACIFIC }),
  nvCentral: tmZone({ key: 'nvCentral', label: 'Nevada Central zone', zoneName: 'Nevada Central 2702', zoneId: '770', lat0: 34.75, lon0: -116.666666666667, k0: 0.9999, x0: 500000, y0: 6000000, epsgM: '6518', epsgFt: 'EPSG:6519', tz: PACIFIC }),
  nvEast: tmZone({ key: 'nvEast', label: 'Nevada East zone', zoneName: 'Nevada East 2701', zoneId: '769', lat0: 34.75, lon0: -115.583333333333, k0: 0.9999, x0: 200000, y0: 8000000, epsgM: '6520', epsgFt: 'EPSG:6521', tz: PACIFIC }),
  ak3: tmZone({ key: 'ak3', label: 'Alaska zone 3', zoneName: 'Alaska Zone 3 5003', zoneId: '701', lat0: 54, lon0: -146, k0: 0.9999, x0: 500000, y0: 0, epsgM: '6396', epsgFt: '+proj=tmerc +lat_0=54 +lon_0=-146 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=us-ft +no_defs', tz: ALASKA, alaska: true }),
  ak4: tmZone({ key: 'ak4', label: 'Alaska zone 4', zoneName: 'Alaska Zone 4 5004', zoneId: '702', lat0: 54, lon0: -150, k0: 0.9999, x0: 500000, y0: 0, epsgM: '6397', epsgFt: '+proj=tmerc +lat_0=54 +lon_0=-150 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=us-ft +no_defs', tz: ALASKA, alaska: true }),
  meEast: tmZone({ key: 'meEast', label: 'Maine East zone', zoneName: 'Maine East 1801', zoneId: '751', lat0: 43.6666666666667, lon0: -68.5, k0: 0.9999, x0: 300000, y0: 0, epsgM: '6483', epsgFt: 'EPSG:6484', tz: EASTERN }),
  meWest: tmZone({ key: 'meWest', label: 'Maine West zone', zoneName: 'Maine West 1802', zoneId: '752', lat0: 42.8333333333333, lon0: -70.1666666666667, k0: 0.999966666666667, x0: 900000, y0: 0, epsgM: '6485', epsgFt: 'EPSG:6486', tz: EASTERN }),
} satisfies Record<string, Zone>;

export interface Geo {
  lat: number;
  lon: number;
}
export interface Grid {
  n: number;
  e: number;
}
export interface Grid3 extends Grid {
  z: number;
}

const projections = new Map<string, proj4.Converter>();
function converter(zone: Zone): proj4.Converter {
  let p = projections.get(zone.key);
  if (!p) projections.set(zone.key, (p = proj4('EPSG:4326', zone.proj4)));
  return p;
}

/** NAD83 latitude and longitude to the zone's grid, in meters. */
export function toGrid(zone: Zone, lat: number, lon: number): Grid {
  const [e, n] = converter(zone).forward([lon, lat]);
  return { n, e };
}

export function toGeo(zone: Zone, n: number, e: number): Geo {
  const [lon, lat] = converter(zone).inverse([e, n]);
  return { lat, lon };
}

/** Point scale of the projection, the earth's radius there, and the convergence (grid north from true north, degrees). */
export function gridScale(zone: Zone, n: number, e: number): { k: number; radius: number; convergence: number; lat: number; lon: number } {
  const p = converter(zone);
  const [lon, lat] = p.inverse([e, n]);
  const d = 1e-4;
  const [south, north] = [p.forward([lon, lat - d]), p.forward([lon, lat + d])];
  const s2 = Math.sin(lat * RAD) ** 2;
  const m = (A * (1 - ES)) / (1 - ES * s2) ** 1.5;
  const k = Math.hypot(north[0] - south[0], north[1] - south[1]) / (m * 2 * d * RAD);
  const convergence = Math.atan2(north[0] - south[0], north[1] - south[1]) / RAD;
  return { k, radius: Math.sqrt(m * (A / Math.sqrt(1 - ES * s2))), convergence, lat, lon };
}

/** Grid distance over ground distance at a grid position and ellipsoid height. */
export function combinedScale(zone: Zone, n: number, e: number, height: number): number {
  const { k, radius } = gridScale(zone, n, e);
  return (k * radius) / (radius + height);
}

export function toEcef(lat: number, lon: number, h: number): [number, number, number] {
  const s = Math.sin(lat * RAD);
  const c = Math.cos(lat * RAD);
  const nu = A / Math.sqrt(1 - ES * s * s);
  return [(nu + h) * c * Math.cos(lon * RAD), (nu + h) * c * Math.sin(lon * RAD), (nu * (1 - ES) + h) * s];
}

// ---------------------------------------------------------------- geoid

const GEOID_DIR = resolve(import.meta.dirname, '../../public/geoid');
const readTile = async (path: string) => {
  try {
    return new Uint8Array(readFileSync(resolve(GEOID_DIR, path)));
  } catch {
    return undefined;
  }
};
const geoids = new Map<string, ServedGeoid>();

/**
 * Geoid heights for a zone, in meters: elevation = ellipsoid height - N.
 * The tiles around the points are read on the first call, so ask for the
 * site's corners before using `n`.
 */
export async function loadGeoid(zone: Zone, at: Geo[]): Promise<(lat: number, lon: number) => number> {
  let g = geoids.get(zone.geoid.name);
  if (!g) {
    g = await servedGeoid(zone.geoid.name, readTile);
    if (!g) throw new Error(`No geoid model for ${zone.geoid.name}`);
    geoids.set(zone.geoid.name, g);
  }
  for (const p of at) g.height(p.lat, p.lon);
  await g.load();
  const model = g;
  return (lat, lon) => {
    let h = model.height(lat, lon);
    if (h === undefined || Number.isNaN(h)) throw new Error(`No geoid height at ${lat}, ${lon}: load its tile first`);
    return h;
  };
}

// ---------------------------------------------------------------- plane geometry on the grid

export const dist = (a: Grid, b: Grid) => Math.hypot(b.n - a.n, b.e - a.e);
/** Grid azimuth from a to b, in degrees from north, clockwise. */
export const azimuth = (a: Grid, b: Grid) => {
  const t = Math.atan2(b.e - a.e, b.n - a.n) / RAD;
  return t < 0 ? t + 360 : t;
};
export const polar = (from: Grid, az: number, d: number): Grid => ({ n: from.n + d * Math.cos(az * RAD), e: from.e + d * Math.sin(az * RAD) });
export const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;
/** The signed difference a - b, in (-180, 180]. */
export const angleDiff = (a: number, b: number) => {
  const d = wrap360(a - b);
  return d > 180 ? d - 360 : d;
};

/** Degrees as D°MM'SS.s", for notes and reports. */
export function dms(deg: number, places = 0): string {
  const sign = deg < 0 ? '-' : '';
  let s = Math.abs(deg) * 3600;
  const f = 10 ** places;
  s = Math.round(s * f) / f;
  const d = Math.floor(s / 3600);
  const m = Math.floor((s - d * 3600) / 60);
  const sec = s - d * 3600 - m * 60;
  return `${sign}${d}°${String(m).padStart(2, '0')}'${sec.toFixed(places).padStart(places ? places + 3 : 2, '0')}"`;
}

/** A bearing such as N 12°34'56" E from a grid azimuth. */
export function bearing(az: number, places = 0): string {
  const a = wrap360(az);
  const [ns, ew, q] = a <= 90 ? ['N', 'E', a] : a <= 180 ? ['S', 'E', 180 - a] : a <= 270 ? ['S', 'W', a - 180] : ['N', 'W', 360 - a];
  return `${ns} ${dms(q, places)} ${ew}`;
}
