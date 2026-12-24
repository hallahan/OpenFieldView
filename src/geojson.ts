// GeoJSON (.geojson), the web's own format for places, read into the same
// document a KML makes so that it's drawn, listed and tapped the same way.
// Positions are longitude and latitude; files from before 2016 can name
// another coordinate system, and the ones this app knows are worked out.

import type { Geometry, LineString, Point, Polygon, Position } from 'geojson';
import proj4 from 'proj4';
import { PRESETS } from './crs';
import type { KmlDocument, KmlPlacemark, KmlStyle } from './kml';

export const isGeoJson = (text: string): boolean => /^\uFEFF?\s*\{/.test(text) && /"type"\s*:\s*"(FeatureCollection|Feature|Topology|GeometryCollection|(Multi)?(Point|LineString|Polygon))"/.test(text.slice(0, 4096));

type Props = Record<string, unknown>;

export function parseGeoJson(text: string): KmlDocument {
  let root: { type?: string; name?: unknown; description?: unknown; crs?: { properties?: { name?: unknown } }; features?: unknown[] };
  try {
    root = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error("This GeoJSON file isn't complete, so it can't be read.");
  }
  if (root.type === 'Topology') throw new Error("This is TopoJSON, which OpenFieldView can't read. Save it as GeoJSON and open that.");
  const system = String(root.crs?.properties?.name ?? '');
  const move = mover(system);
  const list = root.type === 'FeatureCollection' ? (root.features ?? []) : [root.type === 'Feature' ? root : { type: 'Feature', properties: {}, geometry: root }];
  const placemarks: KmlPlacemark[] = [];
  for (const f of list as { properties?: Props | null; geometry?: Geometry | null; id?: unknown }[]) {
    const props = f?.properties ?? {};
    // Tapped or listed, a feature is one kind of thing: a collection of several makes one for each.
    const kinds = new Map<KmlPlacemark['kind'], KmlPlacemark['geometries']>();
    for (const g of simple(f?.geometry, move)) {
      const kind = g.type === 'Point' ? 'point' : g.type === 'LineString' ? 'line' : 'polygon';
      kinds.set(kind, [...(kinds.get(kind) ?? []), g]);
    }
    for (const [kind, geometries] of kinds) {
      placemarks.push({
        fid: placemarks.length,
        name: nameOf(props, f.id),
        description: typeof props.description === 'string' ? props.description : '',
        data: Object.entries(props).flatMap(([k, v]): [string, string][] => (v === null || v === undefined || v === '' || k === 'description' || STYLE.test(k) ? [] : [[k, typeof v === 'object' ? JSON.stringify(v) : String(v)]])),
        folder: -1,
        visible: true,
        kind,
        style: styleOf(props),
        geometries,
      });
    }
  }
  if (!placemarks.length) throw new Error('This GeoJSON file has nothing in it to draw.');
  const name = typeof root.name === 'string' ? root.name : '';
  return {
    name,
    description: typeof root.description === 'string' ? root.description : '',
    folders: [],
    placemarks,
    groundOverlays: [],
    skipped: { networkLinks: 0, screenOverlays: 0, models: 0, photoOverlays: 0 },
    // EPSG 4269 and 6318 are NAD83's latitudes and longitudes, and every grid here is on it too.
    hints: `${name} ${system}${/\b(4269|6318)$/.test(system) || PRESETS.some((p) => epsg(system) && p.id === `EPSG:${epsg(system)}`) ? ' NAD83' : ''}`,
  };
}

const epsg = (system: string) => /epsg:+(?:[\d.]*:)?(\d+)$/i.exec(system)?.[1];

/** From the positions the file has to longitude and latitude. */
function mover(system: string): (p: Position) => Position {
  const code = epsg(system);
  if (!system || /CRS84|CRS83/i.test(system) || ['4326', '4269', '6318', '4979'].includes(code ?? '')) return (p) => p;
  const preset = PRESETS.find((p) => p.id === `EPSG:${code}`) ?? (code === '3857' ? { proj4: 'EPSG:3857' } : undefined);
  if (!preset) throw new Error(`This GeoJSON file is in a coordinate system OpenFieldView doesn't know (${system}). Save it in longitude and latitude and open that.`);
  const { inverse } = proj4('EPSG:4326', preset.proj4);
  return (p) => inverse([p[0], p[1]]) as Position;
}

function* simple(g: Geometry | null | undefined, move: (p: Position) => Position): Generator<Point | LineString | Polygon> {
  const good = (p: Position) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  const line = (ps: Position[]) => (ps ?? []).filter(good).map(move);
  const rings = (rs: Position[][]) => (rs ?? []).map(line).filter((r) => r.length > 3);
  if (!g) return;
  if (g.type === 'Point') {
    if (good(g.coordinates)) yield { type: 'Point', coordinates: move(g.coordinates) };
  } else if (g.type === 'MultiPoint') for (const p of g.coordinates) yield* simple({ type: 'Point', coordinates: p }, move);
  else if (g.type === 'LineString') {
    const c = line(g.coordinates);
    if (c.length > 1) yield { type: 'LineString', coordinates: c };
  } else if (g.type === 'MultiLineString') for (const l of g.coordinates) yield* simple({ type: 'LineString', coordinates: l }, move);
  else if (g.type === 'Polygon') {
    const c = rings(g.coordinates);
    if (c.length) yield { type: 'Polygon', coordinates: c };
  } else if (g.type === 'MultiPolygon') for (const p of g.coordinates) yield* simple({ type: 'Polygon', coordinates: p }, move);
  else if (g.type === 'GeometryCollection') for (const k of g.geometries) yield* simple(k, move);
}

/** What to call a feature: its name, else the first thing it says of itself that isn't a serial number or a size. */
function nameOf(props: Props, id: unknown): string {
  const entries = Object.entries(props).filter(([, v]) => (typeof v === 'string' && v.trim()) || typeof v === 'number');
  const named = entries.find(([k]) => /^(name|title|label)$/i.test(k)) ?? entries.find(([k]) => /name|title|label/i.test(k));
  if (named) return String(named[1]).trim();
  const other = entries.find(([k]) => !STYLE.test(k) && !/^(objectid|fid|gid|ogc_fid|id)(_?\d+)?$|shape|area|length|^description$/i.test(k));
  if (other) {
    const key = other[0].replace(/_/g, ' ').toLowerCase();
    return typeof other[1] === 'number' ? `${key[0].toUpperCase()}${key.slice(1)} ${other[1]}` : String(other[1]).trim();
  }
  return id === undefined || id === null ? '' : String(id);
}

/** Mapbox's simplestyle, which most tools that style GeoJSON write. */
const STYLE = /^(marker-(color|size|symbol)|stroke(-width|-opacity)?|fill(-opacity)?)$/;

function styleOf(p: Props): KmlStyle {
  const color = (k: string, fallback: string) => {
    const v = typeof p[k] === 'string' ? (p[k] as string).trim() : '';
    const long = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
    if (long) return `#${long.slice(1).map((c) => c + c).join('')}`.toLowerCase();
    return /^#?[0-9a-f]{6}$/i.test(v) ? `#${v.replace('#', '')}`.toLowerCase() : fallback;
  };
  const number = (k: string, fallback: number) => (Number.isFinite(Number(p[k])) && p[k] !== '' && p[k] !== null && p[k] !== undefined ? Number(p[k]) : fallback);
  const line = color('stroke', '#ff7a1a');
  return {
    ...(p['marker-color'] ? { icon: { href: ICON, color: { color: color('marker-color', '#ffffff'), opacity: 1 }, scale: 1, heading: 0 } } : {}),
    line: { color: { color: line, opacity: number('stroke-opacity', 1) }, width: number('stroke-width', 2) },
    poly: { color: { color: color('fill', line), opacity: number('fill-opacity', 0.12) }, fill: true, outline: true },
  };
}
const ICON = 'http://maps.google.com/mapfiles/kml/pushpin/wht-pushpin.png';
