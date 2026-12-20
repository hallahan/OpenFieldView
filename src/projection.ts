import proj4 from 'proj4';
import { PRESETS } from './crs';
import { removePlaneAdjustment, type PlaneAdjustment } from './datum';
import type { JxlPoint } from './jxl';

/**
 * Turn user input into a proj4 definition. Accepts "EPSG:1234" (looked up on
 * epsg.io unless it's a built-in preset), a bare EPSG number, or a proj4 / WKT
 * string.
 */
export async function resolveProjection(input: string): Promise<string> {
  const preset = PRESETS.find((p) => p.id.toLowerCase() === input.toLowerCase() || p.label === input);
  if (preset) return preset.proj4;
  const m = input.match(/^(?:epsg:)?\s*(\d{4,6})$/i);
  if (!m) return input;
  const res = await fetch(`https://epsg.io/${m[1]}.proj4`);
  if (!res.ok) throw new Error(`EPSG:${m[1]} not found`);
  const def = (await res.text()).trim();
  if (!def.startsWith('+')) throw new Error(`EPSG:${m[1]} has no proj4 definition`);
  return def;
}

/** Metres per unit of a proj4 definition. */
export function toMeterOf(def: string): number {
  const toMeterParam = def.match(/\+to_meter=([\d.eE+-]+)/);
  if (toMeterParam) return Number(toMeterParam[1]);
  const units = def.match(/\+units=(\S+)/)?.[1];
  if (units === 'us-ft') return 1200 / 3937;
  if (units === 'ft') return 0.3048;
  return 1;
}

/**
 * Whether grid-only points plausibly belong to a projection. Assumed
 * coordinates such as N 5000, E 5000 un-project to somewhere far from the
 * zone (State Plane puts them hundreds of miles out to sea), so they're left
 * off the map instead of being drawn in the wrong place. Checks the middle
 * point against the projection's origin; definitions without one pass.
 */
export function gridFitsProjection(points: JxlPoint[], def: string): boolean {
  const grid = points.filter((p) => p.coords.north !== undefined && p.coords.east !== undefined && (!p.coords.source || p.coords.source === 'Grid'));
  if (!grid.length || !def.startsWith('+')) return true;
  const lon0 = Number(def.match(/\+lon_0=([-\d.eE+]+)/)?.[1] ?? NaN);
  const lat0 = Number(def.match(/\+lat_0=([-\d.eE+]+)/)?.[1] ?? NaN);
  const zone = Number(def.match(/\+zone=(\d+)/)?.[1] ?? NaN);
  const originLon = Number.isFinite(lon0) ? lon0 : Number.isFinite(zone) ? zone * 6 - 183 : NaN;
  if (!Number.isFinite(originLon)) return true;
  const median = (vals: number[]) => vals.sort((a, b) => a - b)[Math.floor(vals.length / 2)];
  const north = median(grid.map((p) => p.coords.north!));
  const east = median(grid.map((p) => p.coords.east!));
  const scale = toMeterOf(def);
  try {
    const [lon, lat] = proj4(def, 'EPSG:4326').forward([east / scale, north / scale]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
    // Zones are a few degrees wide; leave room for UTM's 3° half-width and more.
    if (Math.abs(lon - originLon) > 8) return false;
    if (Number.isFinite(lat0) && lat0 !== 0 && Math.abs(lat - lat0) > 8) return false;
    return Math.abs(lat) <= 85;
  } catch {
    return false;
  }
}

/**
 * Compute lat/lon for points that only have grid coordinates. JobXML grid
 * values are always metres, so convert to the projection's unit first. When
 * the job has a site calibration, its grid is the calibrated one, so the
 * calibration is removed before un-projecting.
 * Returns the number of points placed.
 */
export function projectGrid(points: JxlPoint[], def: string, adjustment?: PlaneAdjustment): number {
  const transform = proj4(def, 'EPSG:4326');
  const scale = def.startsWith('+') ? toMeterOf(def) : 1;
  let n = 0;
  for (const p of points) {
    const c = p.coords;
    if (c.north === undefined || c.east === undefined) continue;
    if (c.source && c.source !== 'Grid') continue;
    const [north, east] = adjustment ? removePlaneAdjustment(adjustment, c.north, c.east) : [c.north, c.east];
    const [lon, lat] = transform.forward([east / scale, north / scale]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    c.lat = lat;
    c.lon = lon;
    c.height = undefined;
    c.source = 'Grid';
    n++;
  }
  if (!n) throw new Error('no grid points landed inside valid lat/lon bounds');
  return n;
}

/** A projection's scale at a grid position, and what the elevation factor there needs. */
export interface GridScale {
  /** Grid distance over distance on the ellipsoid: the projection's point scale. */
  k: number;
  lat: number;
  lon: number;
  /** The ellipsoid's mean radius of curvature there, metres: R in the elevation factor R / (R + h). */
  radius: number;
}

/**
 * The scale of a projection at a grid position (metres), worked out from the
 * projection itself: a short line along the meridian through the place, as
 * long on the grid as the projection draws it, over its length on the
 * ellipsoid. State Plane and UTM are conformal, so the scale is the same in
 * every direction. The ellipsoid is the definition's own. A site calibration
 * is taken off first, since the projection knows nothing of it; its scale is
 * not in `k`.
 */
export function gridScaleAt(def: string, adjustment: PlaneAdjustment | undefined, north: number, east: number): GridScale {
  const toMeter = toMeterOf(def);
  const [n, e] = adjustment ? removePlaneAdjustment(adjustment, north, east) : [north, east];
  const p = proj4('EPSG:4326', def);
  const [lon, lat] = p.inverse([e / toMeter, n / toMeter]);
  const shape = new proj4.Proj(def) as unknown as { a?: number; es?: number };
  const a = shape.a ?? 6378137;
  const es = shape.es ?? 0.00669438002290;
  const d = 1e-4;
  const [south, northEnd] = [p.forward([lon, lat - d]), p.forward([lon, lat + d])];
  const s2 = Math.sin((lat * Math.PI) / 180) ** 2;
  const m = (a * (1 - es)) / (1 - es * s2) ** 1.5;
  const k = (Math.hypot(northEnd[0] - south[0], northEnd[1] - south[1]) * toMeter) / ((m * 2 * d * Math.PI) / 180);
  return { k, lat, lon, radius: Math.sqrt(m * (a / Math.sqrt(1 - es * s2))) };
}

/**
 * Grid distance over ground distance at a grid position (metres): the
 * projection's point scale times the elevation factor, and the scale of a
 * plane adjustment if there is one. The elevation stands in for the ellipsoid
 * height, which needs a geoid model; the difference is a few parts per million.
 */
export function combinedScaleAt(def: string, adjustment: PlaneAdjustment | undefined, north: number, east: number, elevation = 0): number {
  const { k, radius } = gridScaleAt(def, adjustment, north, east);
  return ((k * radius) / (radius + elevation)) * (adjustment?.scale ?? 1);
}
