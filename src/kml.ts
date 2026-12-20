// Reads KML (and the doc.kml inside a KMZ) into GeoJSON features with their
// KML styles resolved, for drawing as context layers under the survey job.
//
// KML coordinates are WGS84 longitude, latitude and altitude by definition.
// Heights are ignored: everything is drawn clamped to the ground.

import type { Feature, Geometry, LineString, Point, Polygon, Position } from 'geojson';

export interface KmlColor {
  /** CSS #rrggbb. */
  color: string;
  /** 0 to 1. */
  opacity: number;
}

export interface KmlStyle {
  icon?: {
    /** Icon href as written in the file; '' means the style draws no icon. */
    href: string;
    color?: KmlColor;
    scale: number;
    heading: number;
    /** KML hotSpot: x, y measured from the image's bottom-left, in the units given. */
    hotSpot?: { x: number; y: number; xunits: string; yunits: string };
  };
  label?: { color?: KmlColor; scale: number };
  line?: { color?: KmlColor; width?: number };
  poly?: { color?: KmlColor; fill?: boolean; outline?: boolean };
  balloon?: string;
}

export interface KmlFolder {
  id: number;
  name: string;
  /** Parent folder id, or -1 at the top. */
  parent: number;
  /** Checked in the file (its own <visibility>). */
  visible: boolean;
  /** Placemarks in this folder and the folders inside it. */
  count: number;
}

export type KmlKind = 'point' | 'line' | 'polygon';

/** One placemark. Its geometry may be several GeoJSON features (MultiGeometry). */
export interface KmlPlacemark {
  fid: number;
  name: string;
  /** Description HTML as written; not yet sanitized. */
  description: string;
  /** ExtendedData as [display name, value]. */
  data: [string, string][];
  folder: number;
  visible: boolean;
  kind: KmlKind;
  style: KmlStyle;
  geometries: (Point | LineString | Polygon)[];
}

export interface KmlGroundOverlay {
  name: string;
  folder: number;
  visible: boolean;
  href: string;
  /** Corners as lon/lat: top-left, top-right, bottom-right, bottom-left. */
  corners: [Position, Position, Position, Position];
  opacity: number;
  drawOrder: number;
}

export interface KmlDocument {
  name: string;
  description: string;
  folders: KmlFolder[];
  placemarks: KmlPlacemark[];
  groundOverlays: KmlGroundOverlay[];
  /** Things a 2D map can't show, counted for the status line. */
  skipped: { networkLinks: number; screenOverlays: number; models: number; photoOverlays: number };
  /** Text of the document's name, description and screen overlay names, for guessing its datum. */
  hints: string;
}

export class KmlParseError extends Error {}

/** Whether text looks like KML. */
export function isKml(text: string): boolean {
  return /<kml[\s>:]/.test(text.slice(0, 4096)) || /<(kml:)?Document[\s>]/.test(text.slice(0, 4096));
}

export function parseKml(text: string): KmlDocument {
  // Some exporters leave a BOM or whitespace before the XML declaration.
  const xml = new DOMParser().parseFromString(text.replace(/^[\s﻿]+/, ''), 'application/xml');
  const root = xml.documentElement;
  if (!root || xml.getElementsByTagName('parsererror').length || root.localName !== 'kml') {
    throw new KmlParseError("This file isn't readable KML.");
  }

  const styles = new Map<string, Element>();
  const styleMaps = new Map<string, Element>();
  for (const el of descendants(root, 'Style')) if (el.getAttribute('id')) styles.set(el.getAttribute('id')!, el);
  for (const el of descendants(root, 'StyleMap')) if (el.getAttribute('id')) styleMaps.set(el.getAttribute('id')!, el);
  const schemaNames = new Map<string, string>();
  for (const f of descendants(root, 'SimpleField')) {
    const display = text_(f, 'displayName');
    if (display && f.getAttribute('name')) schemaNames.set(f.getAttribute('name')!, display);
  }

  const out: KmlDocument = {
    name: '',
    description: '',
    folders: [],
    placemarks: [],
    groundOverlays: [],
    skipped: { networkLinks: 0, screenOverlays: 0, models: 0, photoOverlays: 0 },
    hints: '',
  };
  const hints: string[] = [];

  const resolveUrl = (url: string, depth = 0): KmlStyle => {
    const id = url.includes('#') ? url.slice(url.indexOf('#') + 1) : url;
    if (depth > 4) return {};
    const map = styleMaps.get(id);
    if (map) {
      const pair = kids(map, 'Pair').find((p) => text_(p, 'key') === 'normal') ?? kids(map, 'Pair')[0];
      if (!pair) return {};
      const inline = kid(pair, 'Style');
      const viaUrl = text_(pair, 'styleUrl');
      return merge(viaUrl ? resolveUrl(viaUrl, depth + 1) : {}, inline ? readStyle(inline) : {});
    }
    const style = styles.get(id);
    return style ? readStyle(style) : {};
  };

  const walk = (container: Element, folder: number, visible: boolean) => {
    for (const el of Array.from(container.children)) {
      switch (el.localName) {
        case 'Document':
        case 'Folder': {
          const own = text_(el, 'visibility') !== '0';
          // The outermost Document names the overlay; it isn't a folder of its own.
          if (el.localName === 'Document' && el.parentElement === root && !out.name && folder === -1) {
            out.name = text_(el, 'name');
            out.description = text_(el, 'description');
            hints.push(out.name, out.description);
            walk(el, -1, visible && own);
            break;
          }
          const id = out.folders.length;
          out.folders.push({ id, name: text_(el, 'name') || (el.localName === 'Document' ? 'Document' : 'Folder'), parent: folder, visible: own, count: 0 });
          walk(el, id, visible && own);
          break;
        }
        case 'Placemark':
          readPlacemark(el, folder);
          break;
        case 'GroundOverlay':
          readGroundOverlay(el, folder);
          break;
        case 'ScreenOverlay':
          out.skipped.screenOverlays++;
          hints.push(text_(el, 'name'));
          break;
        case 'NetworkLink':
          out.skipped.networkLinks++;
          break;
        case 'PhotoOverlay':
          out.skipped.photoOverlays++;
          break;
      }
    }
  };

  const readPlacemark = (el: Element, folder: number) => {
    const geometries: (Point | LineString | Polygon)[] = [];
    let models = 0;
    const addGeometry = (g: Element) => {
      switch (g.localName) {
        case 'Point': {
          const c = coordinates(text_(g, 'coordinates'))[0];
          if (c) geometries.push({ type: 'Point', coordinates: c });
          break;
        }
        case 'LineString': {
          const c = coordinates(text_(g, 'coordinates'));
          if (c.length >= 2) geometries.push({ type: 'LineString', coordinates: c });
          break;
        }
        case 'LinearRing': {
          const ring = closeRing(coordinates(text_(g, 'coordinates')));
          if (ring.length >= 4) geometries.push({ type: 'Polygon', coordinates: [ring] });
          break;
        }
        case 'Polygon': {
          const ringOf = (b: Element | undefined) => (b && kid(b, 'LinearRing') ? closeRing(coordinates(text_(kid(b, 'LinearRing')!, 'coordinates'))) : []);
          const outer = ringOf(kid(g, 'outerBoundaryIs'));
          if (outer.length < 4) break;
          const inner = kids(g, 'innerBoundaryIs')
            .map(ringOf)
            .filter((r) => r.length >= 4);
          geometries.push({ type: 'Polygon', coordinates: [outer, ...inner] });
          break;
        }
        case 'MultiGeometry':
          for (const c of Array.from(g.children)) addGeometry(c);
          break;
        case 'Track': {
          // gx:Track: "lon lat alt" in gx:coord elements.
          const c = kids(g, 'coord')
            .map((e) => e.textContent!.trim().split(/\s+/).map(Number))
            .filter((p) => p.length >= 2 && validLonLat(p[0], p[1]))
            .map((p) => [p[0], p[1]]);
          if (c.length >= 2) geometries.push({ type: 'LineString', coordinates: c });
          else if (c.length === 1) geometries.push({ type: 'Point', coordinates: c[0] });
          break;
        }
        case 'MultiTrack':
          for (const t of kids(g, 'Track')) addGeometry(t);
          break;
        case 'Model':
          models++;
          break;
      }
    };
    for (const c of Array.from(el.children)) addGeometry(c);
    out.skipped.models += models;
    if (!geometries.length) return;

    const url = text_(el, 'styleUrl');
    const inline = kid(el, 'Style');
    // No style at all: Google Earth's defaults (yellow pushpin, white lines).
    const style = merge(url ? resolveUrl(url) : {}, inline ? readStyle(inline) : {});
    const kind: KmlKind = geometries.some((g) => g.type === 'Polygon') ? 'polygon' : geometries.some((g) => g.type === 'LineString') ? 'line' : 'point';

    const data: [string, string][] = [];
    const ext = kid(el, 'ExtendedData');
    if (ext) {
      for (const d of kids(ext, 'Data')) data.push([text_(d, 'displayName') || d.getAttribute('name') || '', text_(d, 'value')]);
      for (const s of kids(ext, 'SchemaData')) {
        for (const d of kids(s, 'SimpleData')) {
          const name = d.getAttribute('name') ?? '';
          data.push([schemaNames.get(name) ?? name, d.textContent?.trim() ?? '']);
        }
      }
    }

    const fid = out.placemarks.length;
    out.placemarks.push({
      fid,
      name: text_(el, 'name'),
      description: text_(el, 'description'),
      data,
      folder,
      visible: text_(el, 'visibility') !== '0',
      kind,
      style,
      geometries,
    });
    for (let f = folder; f >= 0; f = out.folders[f].parent) out.folders[f].count++;
  };

  const readGroundOverlay = (el: Element, folder: number) => {
    const icon = kid(el, 'Icon');
    const href = icon ? text_(icon, 'href') : '';
    if (!href) return;
    let corners: KmlGroundOverlay['corners'] | undefined;
    const box = kid(el, 'LatLonBox');
    const quad = kid(el, 'LatLonQuad');
    if (quad) {
      // Counter-clockwise from the lower left.
      const c = coordinates(text_(quad, 'coordinates'));
      if (c.length === 4) corners = [c[3], c[2], c[1], c[0]];
    } else if (box) {
      const [n, s, e, w] = ['north', 'south', 'east', 'west'].map((t) => Number(text_(box, t)));
      if ([n, s, e, w].every(Number.isFinite)) corners = boxCorners(n, s, e, w, Number(text_(box, 'rotation')) || 0);
    }
    if (!corners) return;
    const color = parseKmlColor(text_(el, 'color'));
    out.groundOverlays.push({
      name: text_(el, 'name'),
      folder,
      visible: text_(el, 'visibility') !== '0',
      href,
      corners,
      opacity: color?.opacity ?? 1,
      drawOrder: Number(text_(el, 'drawOrder')) || 0,
    });
  };

  walk(root, -1, true);
  out.hints = hints.filter(Boolean).join('\n');
  return out;
}

/** Corners of a LatLonBox turned `rotation` degrees counterclockwise about its center. */
export function boxCorners(n: number, s: number, e: number, w: number, rotation: number): KmlGroundOverlay['corners'] {
  const cx = (e + w) / 2;
  const cy = (n + s) / 2;
  // Turn in meters, not degrees, so the image keeps its shape away from the equator.
  const k = Math.cos((cy * Math.PI) / 180);
  const a = (rotation * Math.PI) / 180;
  const turn = (x: number, y: number): Position => {
    const dx = (x - cx) * k;
    const dy = y - cy;
    return [cx + (dx * Math.cos(a) - dy * Math.sin(a)) / k, cy + dx * Math.sin(a) + dy * Math.cos(a)];
  };
  return [turn(w, n), turn(e, n), turn(e, s), turn(w, s)];
}

function readStyle(el: Element): KmlStyle {
  const s: KmlStyle = {};
  const icon = kid(el, 'IconStyle');
  if (icon) {
    const i = kid(icon, 'Icon');
    const hot = kid(icon, 'hotSpot');
    s.icon = {
      // An IconStyle with no Icon keeps the default pushpin; an empty Icon means none.
      href: i ? text_(i, 'href') : DEFAULT_ICON,
      color: parseKmlColor(text_(icon, 'color')),
      scale: numberOr(text_(icon, 'scale'), 1),
      heading: numberOr(text_(icon, 'heading'), 0),
      hotSpot: hot
        ? {
            x: Number(hot.getAttribute('x') ?? 0.5),
            y: Number(hot.getAttribute('y') ?? 0.5),
            xunits: hot.getAttribute('xunits') ?? 'fraction',
            yunits: hot.getAttribute('yunits') ?? 'fraction',
          }
        : undefined,
    };
  }
  const label = kid(el, 'LabelStyle');
  if (label) s.label = { color: parseKmlColor(text_(label, 'color')), scale: numberOr(text_(label, 'scale'), 1) };
  const line = kid(el, 'LineStyle');
  if (line) s.line = { color: parseKmlColor(text_(line, 'color')), width: text_(line, 'width') ? numberOr(text_(line, 'width'), 1) : undefined };
  const poly = kid(el, 'PolyStyle');
  if (poly) {
    const flag = (t: string) => (text_(poly, t) === '' ? undefined : text_(poly, t) !== '0' && text_(poly, t) !== 'false');
    s.poly = { color: parseKmlColor(text_(poly, 'color')), fill: flag('fill'), outline: flag('outline') };
  }
  const balloon = kid(el, 'BalloonStyle');
  if (balloon && text_(balloon, 'text')) s.balloon = text_(balloon, 'text');
  return s;
}

/** Later wins, field by field, as when an inline style overrides a shared one. */
function merge(a: KmlStyle, b: KmlStyle): KmlStyle {
  const pick = <T extends object>(x: T | undefined, y: T | undefined): T | undefined =>
    x || y ? ({ ...x, ...Object.fromEntries(Object.entries(y ?? {}).filter(([, v]) => v !== undefined)) } as T) : undefined;
  return {
    icon: pick(a.icon, b.icon),
    label: pick(a.label, b.label),
    line: pick(a.line, b.line),
    poly: pick(a.poly, b.poly),
    balloon: b.balloon ?? a.balloon,
  };
}

export const DEFAULT_ICON = 'http://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png';

/** KML colors are aabbggrr hex. */
export function parseKmlColor(t: string): KmlColor | undefined {
  const hex = t.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{8}$/i.test(hex)) {
    if (/^[0-9a-f]{6}$/i.test(hex)) return parseKmlColor(`ff${hex}`);
    return undefined;
  }
  const [a, b, g, r] = [0, 2, 4, 6].map((i) => hex.slice(i, i + 2).toLowerCase());
  return { color: `#${r}${g}${b}`, opacity: Math.round((parseInt(a, 16) / 255) * 1000) / 1000 };
}

/** "lon,lat[,alt] lon,lat[,alt] ..." */
export function coordinates(t: string): Position[] {
  const out: Position[] = [];
  // Some writers put spaces after the commas.
  for (const tuple of t.replace(/\s*,\s*/g, ',').trim().split(/\s+/)) {
    if (!tuple) continue;
    const [lon, lat] = tuple.split(',').map(Number);
    if (validLonLat(lon, lat)) out.push([lon, lat]);
  }
  return out;
}

function validLonLat(lon: number, lat: number) {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 360;
}

function closeRing(r: Position[]): Position[] {
  if (r.length < 3) return [];
  const [a, z] = [r[0], r[r.length - 1]];
  return a[0] === z[0] && a[1] === z[1] ? r : [...r, a];
}

function numberOr(t: string, fallback: number) {
  const n = Number(t);
  return t !== '' && Number.isFinite(n) ? n : fallback;
}

// KML may or may not be namespaced (or prefixed kml:), so match on local names.
function kids(el: Element, name: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === name);
}
function kid(el: Element, name: string): Element | undefined {
  for (const c of Array.from(el.children)) if (c.localName === name) return c;
  return undefined;
}
function text_(el: Element, name: string): string {
  return kid(el, name)?.textContent?.trim() ?? '';
}
function descendants(el: Element, name: string): Element[] {
  return Array.from(el.getElementsByTagName('*')).filter((c) => c.localName === name);
}

/** GeoJSON features for one placemark, for a map source. */
export function placemarkFeatures(p: KmlPlacemark, props: Record<string, unknown>): Feature<Geometry>[] {
  return p.geometries.map((geometry) => ({ type: 'Feature', geometry, properties: { fid: p.fid, ...props } }));
}
