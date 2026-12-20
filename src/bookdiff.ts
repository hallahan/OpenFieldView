// What changed in a field book's points between two days.
//
// A field book is added to day by day: the job comes back from the field
// with more points in it, a point gets re-shot, a code gets fixed. This
// compares the points as they stood at the end of one day with how they
// stood at the end of an earlier one, file by file, and says which were
// added, moved, re-coded or removed, so the day's work can be picked out on
// the map.
//
// A point is the same point when it's in the same file (whichever version)
// under the same name. Points are never matched across files: the same
// control point in two jobs is two points.

import type { Feature, FeatureCollection } from 'geojson';
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import type { JxlDocument } from './jxl';
import { unitOf, type Unit } from './properties';

export interface DiffPoint {
  /** The file it's in: the id the book keeps for a file across its versions. */
  file: string;
  name: string;
  code: string;
  /** Grid position in meters, when the point has one. */
  north?: number;
  east?: number;
  elevation?: number;
  /** Where it's drawn on the map, when it can be. */
  lon?: number;
  lat?: number;
  /** The unit its file is in, for saying how far it moved. */
  unit: Unit;
}

export type Change =
  | { kind: 'added'; now: DiffPoint }
  | { kind: 'removed'; before: DiffPoint }
  | {
      kind: 'moved';
      before: DiffPoint;
      now: DiffPoint;
      /** Meters along the ground. */
      horizontal: number;
      /** Meters up (down when negative); undefined when either has no elevation. */
      vertical?: number;
      /** Its code changed as well. */
      recoded: boolean;
    }
  | { kind: 'recoded'; before: DiffPoint; now: DiffPoint };

export type ChangeKind = Change['kind'];

/** Smaller differences than this, in meters, are the same position written out twice. */
export const SAME_PLACE = 0.0005;

const EARTH_RADIUS = 6371008.8;

/**
 * The map zoom at which this many meters on the ground are about `pixels`
 * long on screen at this latitude, so a move of a tenth of a foot can be
 * zoomed into until it shows.
 */
export function zoomToSee(meters: number, lat: number, pixels = 120): number {
  const round = 2 * Math.PI * 6378137 * Math.cos((lat * Math.PI) / 180);
  return Math.log2((round * pixels) / (Math.max(meters, 1e-6) * 512));
}

/** A document's points as they are compared: the ones not deleted. */
export function diffPointsOf(doc: JxlDocument, file: string, gridToMap?: (north: number, east: number) => [number, number] | undefined): DiffPoint[] {
  const unit = unitOf(doc.crs.distanceUnits);
  const out: DiffPoint[] = [];
  for (const p of doc.points) {
    if (p.deleted) continue;
    const c = p.coords;
    // Where the map page draws it, or failing that where the open job's grid puts those coordinates.
    const placed = c.mapLon !== undefined && c.mapLat !== undefined ? ([c.mapLon, c.mapLat] as [number, number]) : c.north !== undefined && c.east !== undefined ? gridToMap?.(c.north, c.east) : undefined;
    out.push({ file, name: p.name, code: p.code ?? '', north: c.north, east: c.east, elevation: c.elevation, lon: placed?.[0], lat: placed?.[1], unit });
  }
  return out;
}

/** The ground distance between two points in meters: by grid when both have it, else by latitude and longitude. */
function apart(a: DiffPoint, b: DiffPoint): number | undefined {
  if (a.north !== undefined && a.east !== undefined && b.north !== undefined && b.east !== undefined) return Math.hypot(b.north - a.north, b.east - a.east);
  if (a.lat !== undefined && a.lon !== undefined && b.lat !== undefined && b.lon !== undefined) {
    const rad = Math.PI / 180;
    const dn = (b.lat - a.lat) * rad;
    const de = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
    return Math.hypot(dn, de) * EARTH_RADIUS;
  }
  return undefined;
}

/** Whether a point has any position at all. */
const placedAnywhere = (p: DiffPoint) => (p.north !== undefined && p.east !== undefined) || (p.lat !== undefined && p.lon !== undefined);

/**
 * The points of `now` set against those of `before`. A name used more than
 * once in a file (a point observed again and stored under the same name) is
 * matched in the order the file gives them.
 */
export function diffPoints(before: DiffPoint[], now: DiffPoint[], tolerance = SAME_PLACE): Change[] {
  const keyed = (points: DiffPoint[]) => {
    const seen = new Map<string, number>();
    const out = new Map<string, DiffPoint>();
    for (const p of points) {
      const base = `${p.file}\u0000${p.name}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      out.set(`${base}\u0000${n}`, p);
    }
    return out;
  };
  const old = keyed(before);
  const changes: Change[] = [];
  for (const [key, p] of keyed(now)) {
    const was = old.get(key);
    old.delete(key);
    if (!was) {
      changes.push({ kind: 'added', now: p });
      continue;
    }
    const recoded = was.code !== p.code;
    const horizontal = apart(was, p);
    const vertical = was.elevation !== undefined && p.elevation !== undefined ? p.elevation - was.elevation : undefined;
    const moved =
      (horizontal !== undefined && horizontal > tolerance) ||
      (vertical !== undefined && Math.abs(vertical) > tolerance) ||
      // An elevation it didn't have, or has no more, or a position it has only now.
      (was.elevation === undefined) !== (p.elevation === undefined) ||
      placedAnywhere(was) !== placedAnywhere(p);
    if (moved) changes.push({ kind: 'moved', before: was, now: p, horizontal: horizontal ?? 0, vertical, recoded });
    else if (recoded) changes.push({ kind: 'recoded', before: was, now: p });
  }
  for (const p of old.values()) changes.push({ kind: 'removed', before: p });
  return changes;
}

/** How many of each kind. */
export function countChanges(changes: Change[]): Record<ChangeKind, number> {
  const n: Record<ChangeKind, number> = { added: 0, moved: 0, recoded: 0, removed: 0 };
  for (const c of changes) n[c.kind]++;
  return n;
}

/** "46 points added, 2 moved, 1 re-coded, 1 removed", or that nothing changed. */
export function changeSummary(changes: Change[]): string {
  const n = countChanges(changes);
  const parts = (['added', 'moved', 'recoded', 'removed'] as const).filter((k) => n[k]).map((k) => [n[k], k === 'recoded' ? 're-coded' : k] as const);
  if (!parts.length) return 'No points changed';
  return parts.map(([count, word], i) => `${count.toLocaleString('en-US')} ${i ? '' : count === 1 ? 'point ' : 'points '}${word}`).join(', ');
}

/** The point a change is shown at: where it is now, or where it was when it's gone. */
export const pointOf = (c: Change): DiffPoint => (c.kind === 'removed' ? c.before : c.now);

/** A length in a file's unit, to the hundredth of a foot or the millimeter. */
export function inUnit(meters: number, unit: Unit): string {
  const v = meters / unit.meters;
  return `${v.toFixed(unit.meters === 1 ? 3 : 2)} ${unit.label}`;
}

/**
 * What happened to a point, in a line: "Moved 0.12 sft, 0.03 sft up" and the
 * like. In `shown` when the page shows lengths in a unit of its own, else in
 * the unit of the point's file.
 */
export function describeChange(c: Change, shown?: Unit): string {
  if (c.kind === 'added') return 'Added';
  if (c.kind === 'removed') return 'Removed';
  if (c.kind === 'recoded') return `Code changed from ${c.before.code || '(none)'} to ${c.now.code || '(none)'}`;
  const unit = shown ?? c.now.unit;
  const parts: string[] = [];
  if (c.horizontal > SAME_PLACE) parts.push(`Moved ${inUnit(c.horizontal, unit)}`);
  if (c.vertical !== undefined && Math.abs(c.vertical) > SAME_PLACE) parts.push(`${parts.length ? '' : 'Elevation '}${inUnit(Math.abs(c.vertical), unit)} ${c.vertical > 0 ? 'up' : 'down'}`);
  if (c.before.elevation === undefined && c.now.elevation !== undefined) parts.push('now has an elevation');
  if (c.before.elevation !== undefined && c.now.elevation === undefined) parts.push('has no elevation now');
  if (placedAnywhere(c.before) !== placedAnywhere(c.now)) parts.push(placedAnywhere(c.now) ? 'now has a position' : 'has no position now');
  if (c.recoded) parts.push(`code changed from ${c.before.code || '(none)'} to ${c.now.code || '(none)'}`);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The changes as map features: a point for each one that can be placed (a
 * removed point where it was), numbered by its place in `changes`, and a
 * line from where a moved point was to where it is now.
 */
export function changeFeatures(changes: Change[]): FeatureCollection {
  const features: Feature[] = [];
  changes.forEach((c, index) => {
    const p = pointOf(c);
    if (p.lon === undefined || p.lat === undefined) return;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { change: c.kind, index, name: p.name, code: p.code, file: p.file } });
    if (c.kind === 'moved' && c.before.lon !== undefined && c.before.lat !== undefined && (c.before.lon !== p.lon || c.before.lat !== p.lat)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[c.before.lon, c.before.lat], [p.lon, p.lat]] },
        properties: { change: 'track', index, name: p.name, code: p.code, file: p.file },
      });
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.before.lon, c.before.lat] }, properties: { change: 'was', index, name: p.name, code: c.before.code, file: p.file } });
    }
  });
  return { type: 'FeatureCollection', features };
}

/** The color each kind of change is drawn in, on the map and in the list. */
export const CHANGE_COLORS: Record<ChangeKind, string> = { added: '#2f9e44', moved: '#e8590c', recoded: '#1c7ed6', removed: '#c92a2a' };
export const CHANGE_LABELS: Record<ChangeKind, string> = { added: 'Added', moved: 'Moved', recoded: 'Re-coded', removed: 'Removed' };

/**
 * The map layers that mark the changes, bottom first; they go under the
 * book's own points. A ring around each point that's new, moved or re-coded;
 * for a move, a line back to a hollow dot where the point was; a cross where
 * a point that's gone used to be.
 */
export function changeStyleLayers(source: string): LayerSpecification[] {
  const color: ExpressionSpecification = ['match', ['get', 'change'], 'added', CHANGE_COLORS.added, 'recoded', CHANGE_COLORS.recoded, 'removed', CHANGE_COLORS.removed, CHANGE_COLORS.moved];
  return [
    {
      id: `${source}-halo`,
      type: 'circle',
      source,
      filter: ['in', ['get', 'change'], ['literal', ['added', 'moved', 'recoded']]],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 14, 8, 20, 12],
        'circle-color': color,
        'circle-opacity': 0.3,
        'circle-stroke-color': color,
        'circle-stroke-width': 2.5,
      },
    },
    { id: `${source}-track`, type: 'line', source, filter: ['==', ['get', 'change'], 'track'], paint: { 'line-color': CHANGE_COLORS.moved, 'line-width': 2.5 } },
    {
      id: `${source}-was`,
      type: 'circle',
      source,
      filter: ['==', ['get', 'change'], 'was'],
      paint: { 'circle-radius': 3.5, 'circle-color': '#fff', 'circle-stroke-color': CHANGE_COLORS.moved, 'circle-stroke-width': 2 },
    },
    {
      id: `${source}-removed`,
      type: 'symbol',
      source,
      filter: ['==', ['get', 'change'], 'removed'],
      layout: { 'text-field': '\u00d7', 'text-font': ['Noto Sans Regular'], 'text-size': 26, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': CHANGE_COLORS.removed, 'text-halo-color': '#fff', 'text-halo-width': 1.6 },
    },
  ];
}
