// Road alignments: LandXML (.xml), which Civil 3D and most design programs
// write, and Trimble's own road file (.rxl), which Trimble Access stakes from.
// Each says a centerline as lines and curves from a starting station, and
// usually a profile of elevations along it. They're drawn with stations
// marked every hundred feet and at the curves, the way an alignment sheet is.
//
// LandXML 1.2 is a published schema. RoadXML 6.6 isn't documented, but its
// elements say what they are.

import { LAYER_COLORS, type Drawing, type DrawingPoint } from './c3d';
import { arcPts, type Model, type Prim } from './dwg/draw/model.js';
import { quadrantBearing } from './measure';
import { wktToProj4 } from './wkt';
import { child, children, num, text_ } from './xml';

const USFT = 1200 / 3937;
type Place = [east: number, north: number];

export interface Piece {
  kind: 'line' | 'curve' | 'spiral';
  start: Place;
  end: Place;
  length: number;
  /** A curve's radius, and which way it turns. */
  radius?: number;
  ccw?: boolean;
  /** Every point to draw it through. */
  path: Place[];
}
/** A grade break, or the middle of a vertical curve `length` long. */
export interface Pvi { station: number; elevation: number; length: number }
export interface Alignment {
  name: string;
  /** Station of its beginning. */
  start: number;
  pieces: Piece[];
  /** Elevations along it: the design first, then others, such as the ground as it was. */
  profiles: { name: string; pvis: Pvi[] }[];
  /** Where the stationing changes: from `at`, counted straight through, it reads on from `ahead`. */
  equations: { at: number; ahead: number }[];
}
export interface AlignmentFile {
  what: string;
  format: string;
  alignments: Alignment[];
  /** Parcels and plan features: figures without stations. */
  figures: { kind: string; name: string; pieces: Piece[] }[];
  points: DrawingPoint[];
  meters: number;
  system?: { proj4: string; label: string };
  notes: string[];
}

export const isLandXml = (text: string): boolean => /<([a-z]+:)?LandXML[\s>]/i.test(text.slice(0, 4096));
export const isRxl = (text: string): boolean => /<TrimbleRoad[\s>]/.test(text.slice(0, 4096));

// ---------------------------------------------------------------- shapes

const between = (a: Place, b: Place) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const line = (start: Place, end: Place): Piece => ({ kind: 'line', start, end, length: between(start, end), path: [start, end] });

/** The arc from one place to another about a center, turning the way it's said to. */
function curve(start: Place, end: Place, center: Place, ccw: boolean): Piece {
  const radius = between(center, start);
  const angle = (p: Place) => Math.atan2(p[1] - center[1], p[0] - center[0]);
  let sweep = ccw ? angle(end) - angle(start) : angle(start) - angle(end);
  while (sweep <= 1e-12) sweep += 2 * Math.PI;
  while (sweep > 2 * Math.PI) sweep -= 2 * Math.PI;
  const [from, to] = ccw ? [angle(start), angle(start) + sweep] : [angle(start) - sweep, angle(start)];
  const path = arcPts(center[0], center[1], radius, from, to).map((p): Place => [p.x, p.y]);
  if (!ccw) path.reverse();
  path[0] = start;
  path[path.length - 1] = end;
  return { kind: 'curve', start, end, length: radius * sweep, radius, ccw, path };
}

/** A spiral whose curvature changes evenly along it, from its beginning's direction, then eased onto its end. */
function spiral(start: Place, end: Place, direction: number, length: number, from: number, to: number, ccw: boolean): Piece {
  const n = 64;
  const [k0, k1] = [from ? 1 / from : 0, to ? 1 / to : 0];
  const turn = ccw ? 1 : -1;
  const path: Place[] = [start];
  let [x, y] = start;
  const heading = (s: number) => direction + turn * (k0 * s + ((k1 - k0) * s * s) / (2 * length));
  for (let i = 0; i < n; i++) {
    // Simpson's rule over each step.
    const h = length / n;
    const [a, b, c] = [heading(i * h), heading((i + 0.5) * h), heading((i + 1) * h)];
    x += (h / 6) * (Math.cos(a) + 4 * Math.cos(b) + Math.cos(c));
    y += (h / 6) * (Math.sin(a) + 4 * Math.sin(b) + Math.sin(c));
    path.push([x, y]);
  }
  const [dx, dy] = [end[0] - x, end[1] - y];
  return { kind: 'spiral', start, end, length, ccw, path: path.map((p, i) => [p[0] + (dx * i) / n, p[1] + (dy * i) / n]) };
}

// ---------------------------------------------------------------- LandXML

const FEET: Record<string, number> = { foot: 0.3048, ussurveyfoot: USFT, inch: 0.0254, mile: 1609.344 };
const METRIC: Record<string, number> = { millimeter: 0.001, centimeter: 0.01, meter: 1, kilometer: 1000 };

function dom(text: string): Element {
  const root = new DOMParser().parseFromString(text.replace(/^[\s\uFEFF]+/, ''), 'application/xml').documentElement;
  if (!root || root.getElementsByTagName('parsererror').length || root.localName === 'parsererror') throw new Error("This file isn't complete XML, so it can't be read.");
  return root;
}
/** "northing easting [elevation]", as LandXML writes a place. */
const numbers = (t: string | null | undefined) => (t ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);

export function readLandXml(text: string): AlignmentFile {
  const root = dom(text);
  const units = child(root, 'Units');
  const measure = units && (child(units, 'Imperial') ?? child(units, 'Metric'));
  const said = (measure?.getAttribute('linearUnit') ?? '').toLowerCase();
  const meters = (measure?.tagName === 'Metric' ? METRIC[said] : FEET[said]) ?? 1;
  const notes: string[] = [];

  const crs = child(root, 'CoordinateSystem');
  const wkt = crs?.getAttribute('ogcWktCode');
  const found = wkt ? wktToProj4(wkt) : undefined;

  const points: DrawingPoint[] = [];
  const placed = new Map<string, Place>();
  for (const p of Array.from(root.getElementsByTagName('CgPoint'))) {
    const [north, east, z] = numbers(p.textContent);
    if (!Number.isFinite(north) || !Number.isFinite(east)) continue;
    const name = p.getAttribute('name') ?? String(points.length + 1);
    placed.set(name, [east, north]);
    const description = p.getAttribute('code') || p.getAttribute('desc') || '';
    points.push({ number: points.length + 1, name, northing: north, easting: east, elevation: Number.isFinite(z) ? z : null, rawDescription: description, fullDescription: p.getAttribute('desc') || description, descriptionStored: true });
  }
  const place = (el: Element, tag: string): Place | undefined => {
    const c = child(el, tag);
    if (!c) return undefined;
    const named = c.getAttribute('pntRef');
    if (named && placed.has(named)) return placed.get(named);
    const [north, east] = numbers(c.textContent);
    return Number.isFinite(north) && Number.isFinite(east) ? [east, north] : undefined;
  };
  const geometry = (of: Element): Piece[] => {
    const out: Piece[] = [];
    const geom = child(of, 'CoordGeom');
    for (let el = geom?.firstElementChild; el; el = el.nextElementSibling) {
      const [a, b] = [place(el, 'Start'), place(el, 'End')];
      if (!a || !b) continue;
      if (el.tagName === 'Line') out.push(line(a, b));
      else if (el.tagName === 'Curve') {
        const c = place(el, 'Center');
        out.push(c ? curve(a, b, c, el.getAttribute('rot') !== 'cw') : line(a, b));
      } else if (el.tagName === 'Spiral') {
        const length = Number(el.getAttribute('length'));
        const radius = (k: string) => Number(el!.getAttribute(k)) || 0;
        const pi = place(el, 'PI');
        // Its direction is toward its PI, where it has one.
        const direction = pi && between(a, pi) > 1e-6 ? Math.atan2(pi[1] - a[1], pi[0] - a[0]) : Math.atan2(b[1] - a[1], b[0] - a[0]);
        const [from, to] = [radius('radiusStart'), radius('radiusEnd')].map((r) => (Number.isFinite(r) ? r : 0));
        out.push(length > 0 ? spiral(a, b, direction, length, from, to, el.getAttribute('rot') !== 'cw') : line(a, b));
      } else if (el.tagName === 'IrregularLine') {
        const flat = numbers(child(el, 'PntList2D')?.textContent);
        const three = numbers(child(el, 'PntList3D')?.textContent);
        const [list, step] = flat.length ? [flat, 2] : [three, 3];
        const path: Place[] = [];
        for (let i = 0; i + 1 < list.length; i += step) path.push([list[i + 1], list[i]]);
        for (let i = 1; i < path.length; i++) out.push(line(path[i - 1], path[i]));
      }
    }
    return out;
  };

  const alignments: Alignment[] = [];
  for (const el of Array.from(root.getElementsByTagName('Alignment'))) {
    const pieces = geometry(el);
    if (!pieces.length) continue;
    const profiles = children(el, 'Profile').flatMap((p) => children(p, 'ProfAlign')).map((align) => {
      const pvis: Pvi[] = [];
      for (let v = align.firstElementChild; v; v = v.nextElementSibling) {
        const [station, elevation] = numbers(v.textContent);
        if (!Number.isFinite(station) || !Number.isFinite(elevation) || !/^(PVI|ParaCurve|UnsymParaCurve|CircCurve)$/.test(v.tagName)) continue;
        const length = Number(v.getAttribute('length')) || (Number(v.getAttribute('lengthIn')) || 0) + (Number(v.getAttribute('lengthOut')) || 0);
        pvis.push({ station, elevation, length });
      }
      return { name: align.getAttribute('name') ?? '', pvis };
    });
    // A program often writes the ground along the line before the design it was cut from.
    const ground = (name: string) => /surface|existing|\bground\b|\b[eo]g\b/i.test(name);
    profiles.sort((a, b) => Number(ground(a.name)) - Number(ground(b.name)));
    alignments.push({
      name: el.getAttribute('name') || `Alignment ${alignments.length + 1}`,
      start: Number(el.getAttribute('staStart')) || 0,
      pieces,
      profiles: profiles.filter((p) => p.pvis.length > 1),
      equations: children(el, 'StaEquation').flatMap((q) => {
        const [at, ahead] = [Number(q.getAttribute('staInternal')), Number(q.getAttribute('staAhead'))];
        return Number.isFinite(at) && Number.isFinite(ahead) ? [{ at, ahead }] : [];
      }),
    });
  }
  const figures = (['Parcel', 'PlanFeature'] as const).flatMap((tag) =>
    Array.from(root.getElementsByTagName(tag)).flatMap((el) => {
      const pieces = geometry(el);
      return pieces.length ? [{ kind: tag === 'Parcel' ? 'Parcels' : 'Plan features', name: el.getAttribute('name') ?? '', pieces }] : [];
    }),
  );
  const surfaces = root.getElementsByTagName('Surface').length;
  if (surfaces) notes.push(`${surfaces === 1 ? 'The surface in it is' : `The ${surfaces} surfaces in it are`} not drawn.`);
  if (crs && !found) notes.push(`Its coordinate system (${crs.getAttribute('desc') || crs.getAttribute('name') || 'not named'}) isn't one that can be worked out here, so it is placed by the job's.`);
  const app = child(root, 'Application');
  return {
    what: 'LandXML',
    format: `LandXML ${root.getAttribute('version') ?? ''}${app?.getAttribute('name') ? `, from ${app.getAttribute('name')}` : ''}`.replace(/ ,/, ','),
    alignments,
    figures,
    points,
    meters,
    ...(found ? { system: { proj4: found.proj4, label: found.label } } : {}),
    notes,
  };
}

// ---------------------------------------------------------------- Trimble road

/** Whether lengths in meters come out whole in a unit, which is the unit they were designed in. */
const whole = (lengths: number[], meters: number) => lengths.length > 0 && lengths.every((m) => Math.abs(m / meters - Math.round(m / meters)) < 1e-4);

export function readRxl(text: string): AlignmentFile {
  const root = dom(text);
  const notes: string[] = [];
  // Trimble writes meters whatever the crew works in. A road stationed every
  // 50 feet says 15.24003048, which gives the foot away.
  const steps = [num(root, 'StationInterval'), num(root, 'CurveStationInterval')].filter((n): n is number => !!n);
  const meters = whole(steps, 1) ? 1 : whole(steps, USFT) ? USFT : whole(steps, 0.3048) ? 0.3048 : 1;
  const m = (n: number | undefined) => (n ?? 0) / meters;
  const place = (el: Element, tag: string): Place | undefined => {
    const c = child(el, tag);
    const [north, east] = c ? [num(c, 'North'), num(c, 'East')] : [undefined, undefined];
    return north === undefined || east === undefined ? undefined : [m(east), m(north)];
  };
  const h = child(root, 'HorizontalAlignment');
  const pieces: Piece[] = [];
  let straightened = 0;
  let last = h && place(child(h, 'StartPoint') ?? h, 'StartCoordinate');
  for (let el = h?.firstElementChild; el; el = el.nextElementSibling) {
    if (/^(StartStation|EndStation|StartPoint)$/.test(el.tagName)) continue;
    const start = place(el, 'StartCoordinate') ?? last;
    if (!start) continue;
    const azimuth = ((num(el, 'StartAzimuth') ?? 0) * Math.PI) / 180;
    const length = m(num(el, 'Length'));
    const ahead = (d: number, turn = 0): Place => [start[0] + d * Math.sin(azimuth + turn), start[1] + d * Math.cos(azimuth + turn)];
    let end = place(el, 'EndCoordinate');
    if (el.tagName === 'Arc') {
      const left = text_(el, 'Direction') === 'Left';
      const radius = m(num(el, 'Radius'));
      const center = place(el, 'CentrePointCoordinate') ?? ahead(radius, ((left ? -1 : 1) * Math.PI) / 2);
      if (!end && radius > 0) {
        const swept = (left ? 1 : -1) * (length / radius);
        const from = Math.atan2(start[1] - center[1], start[0] - center[0]);
        end = [center[0] + radius * Math.cos(from + swept), center[1] + radius * Math.sin(from + swept)];
      }
      if (end) pieces.push(curve(start, end, center, left));
    } else {
      end ??= length > 0 && el.tagName === 'Straight' ? ahead(length) : undefined;
      if (end) pieces.push(line(start, end));
      if (end && el.tagName !== 'Straight') straightened++;
    }
    last = end ?? last;
  }
  if (straightened) notes.push(`${straightened} of its spirals ${straightened === 1 ? 'is' : 'are'} drawn as a straight line from end to end.`);
  const pvis: Pvi[] = [];
  const vertical = child(root, 'VerticalAlignment');
  for (let el = vertical?.firstElementChild; el; el = el.nextElementSibling) {
    const at = child(el, 'IntersectionPoint');
    const [station, elevation] = at ? [num(at, 'Station'), num(at, 'Elevation')] : [undefined, undefined];
    if (station !== undefined && elevation !== undefined) pvis.push({ station: m(station), elevation: m(elevation), length: m(num(el, 'Length')) });
  }
  const name = text_(root, 'Name') || 'Road';
  return {
    what: 'Trimble road',
    format: `Trimble road${root.getAttribute('version') ? ` ${root.getAttribute('version')}` : ''}${root.getAttribute('product') ? `, from ${root.getAttribute('product')}` : ''}`,
    alignments: pieces.length ? [{ name, start: m(h && num(h, 'StartStation')), pieces, profiles: pvis.length > 1 ? [{ name: '', pvis }] : [], equations: [] }] : [],
    figures: [],
    points: [],
    meters,
    notes,
  };
}

// ---------------------------------------------------------------- stations

export const lengthOf = (a: Alignment) => a.pieces.reduce((n, p) => n + p.length, 0);

/** A place and direction (radians, counterclockwise from east) at a distance along an alignment. */
export function alongAt(a: Alignment, distance: number): { at: Place; direction: number } | undefined {
  let left = distance;
  for (const [i, p] of a.pieces.entries()) {
    if (left > p.length && i < a.pieces.length - 1) {
      left -= p.length;
      continue;
    }
    // Along the drawn path in proportion: its chords are a hair shorter than the curve.
    const drawn = p.path.slice(1).map((q, k) => between(p.path[k], q));
    let go = (Math.max(0, Math.min(left, p.length)) / p.length) * drawn.reduce((s, d) => s + d, 0);
    for (let k = 0; k < drawn.length; k++) {
      if (go > drawn[k] && k < drawn.length - 1) {
        go -= drawn[k];
        continue;
      }
      const [q, r] = [p.path[k], p.path[k + 1]];
      const f = drawn[k] ? go / drawn[k] : 0;
      return { at: [q[0] + (r[0] - q[0]) * f, q[1] + (r[1] - q[1]) * f], direction: Math.atan2(r[1] - q[1], r[0] - q[0]) };
    }
  }
  return undefined;
}

/** The profile's elevation at a station, on its vertical curves where it has them. */
export function elevationAt(profile: Pvi[], station: number): number | undefined {
  if (profile.length < 2 || station < profile[0].station - 1e-6 || station > profile[profile.length - 1].station + 1e-6) return undefined;
  const grade = (i: number) => (profile[i + 1].elevation - profile[i].elevation) / (profile[i + 1].station - profile[i].station);
  let i = 0;
  while (i < profile.length - 2 && station > profile[i + 1].station) i++;
  for (const k of [i, i + 1]) {
    const v = profile[k];
    if (!v.length || k === 0 || k === profile.length - 1 || Math.abs(station - v.station) > v.length / 2) continue;
    const [g1, g2] = [grade(k - 1), grade(k)];
    const x = station - (v.station - v.length / 2);
    return v.elevation - (g1 * v.length) / 2 + g1 * x + ((g2 - g1) * x * x) / (2 * v.length);
  }
  return profile[i].elevation + grade(i) * (station - profile[i].station);
}

/** A station as it's written: 12+34.56 in feet, 1+234.560 in meters. */
export function stationText(station: number, metric: boolean, places = 2): string {
  const per = metric ? 1000 : 100;
  const digits = metric ? 3 : 2;
  let value = Number(Math.abs(station).toFixed(places));
  const whole = Math.floor(value / per + 1e-9);
  value -= whole * per;
  const rest = Math.max(0, value).toFixed(places);
  return `${station < 0 && Math.abs(station) >= 0.5 * 10 ** -places ? '-' : ''}${whole}+${rest.padStart(digits + (places ? places + 1 : 0), '0')}`;
}
/** What the station counted straight through reads, past any equations. */
const reads = (a: Alignment, station: number) => {
  const q = [...a.equations].sort((x, y) => y.at - x.at).find((e) => station >= e.at - 1e-6);
  return q ? q.ahead + (station - q.at) : station;
};

const degrees = (radians: number) => {
  const s = Math.round(radians * (180 / Math.PI) * 3600);
  return `${Math.floor(s / 3600)}°${String(Math.floor(s / 60) % 60).padStart(2, '0')}′${String(s % 60).padStart(2, '0')}″`;
};

/** What the place between two pieces is called: where a curve begins and ends, where two meet, where a line turns. */
function joint(a: Piece | undefined, b: Piece | undefined): string {
  if (!a) return 'BEG';
  if (!b) return 'END';
  const kinds = `${a.kind}-${b.kind}`;
  const named: Record<string, string> = { 'line-curve': 'BC', 'curve-line': 'EC', 'line-spiral': 'TS', 'spiral-line': 'ST', 'spiral-curve': 'SC', 'curve-spiral': 'CS', 'curve-curve': a.ccw === b.ccw ? 'PCC' : 'PRC', 'spiral-spiral': 'SS' };
  if (named[kinds]) return named[kinds];
  const turn = Math.atan2(b.end[1] - b.start[1], b.end[0] - b.start[0]) - Math.atan2(a.end[1] - a.start[1], a.end[0] - a.start[0]);
  return Math.abs(Math.sin(turn)) > 1.5e-4 ? 'AP' : '';
}

/** What a profile's elevations are called: the design's by that, any other by its name. */
const profileName = (name: string, i: number) => (i ? name || `Profile ${i + 1}` : 'Profile elevation');

// ---------------------------------------------------------------- drawing

export function alignmentDrawing(file: AlignmentFile): Drawing {
  const metric = Math.abs(file.meters - 1) < 1e-9;
  const unit = metric ? ' m' : ' ft';
  let model: Model | undefined;
  const draw = (): Model => {
    const out: Model = { layers: [], prims: [], stats: { drawn: {}, skipped: {}, hiddenLayer: 0 } };
    const layer = (name: string, color: string) => {
      if (!out.layers.some((l) => l.name === name)) out.layers.push({ name, color, fg: false, off: false });
      return { layer: name, color, fg: false };
    };
    const used = new Map<string, number>();
    file.alignments.forEach((a, i) => {
      const color = LAYER_COLORS[i % LAYER_COLORS.length];
      const n = (used.get(a.name) ?? 0) + 1;
      used.set(a.name, n);
      const name = n > 1 ? `${a.name} (${n})` : a.name;
      const main = layer(name, color);
      const marks = layer(`${name}: stations`, color);
      const total = lengthOf(a);
      const said = (d: number) => stationText(reads(a, a.start + d), metric);
      let gone = 0;
      for (const p of a.pieces) {
        const props: Record<string, string> = { Alignment: a.name, From: said(gone), To: said(gone + p.length), Length: p.length.toFixed(3) + unit };
        if (p.kind === 'curve') Object.assign(props, { Radius: p.radius!.toFixed(3) + unit, Delta: degrees(p.length / p.radius!), Curve: p.ccw ? 'to the left' : 'to the right' });
        else if (p.kind === 'line') props.Bearing = quadrantBearing((Math.atan2(p.end[0] - p.start[0], p.end[1] - p.start[1]) * 180) / Math.PI);
        for (const [i, profile] of a.profiles.entries()) {
          const [z0, z1] = [elevationAt(profile.pvis, a.start + gone), elevationAt(profile.pvis, a.start + gone + p.length)];
          if (z0 !== undefined && z1 !== undefined) props[profileName(profile.name, i)] = `${z0.toFixed(2)} to ${z1.toFixed(2)}${unit}`;
        }
        out.prims.push({ ...main, src: p.kind === 'line' ? 'TANGENT' : p.kind === 'curve' ? 'CURVE' : 'SPIRAL', props, k: 'line', d: [p.path], closed: false, dashed: false, lw: 50 });
        gone += p.length;
      }
      // Stations every hundred, or closer on a short one so that there are a few.
      const every = (metric ? [1000, 100, 50, 20, 10, 5, 1] : [500, 100, 50, 25, 10, 5, 1]).find((s) => total / s >= (s >= 500 ? 100 : 4)) ?? 1;
      const size = Math.min(every, 100) * (metric ? 0.03 : 0.04);
      const mark = (d: number, words: string, left: boolean, props: Record<string, string>) => {
        const p = alongAt(a, d);
        if (!p) return;
        const out_ = p.direction + (left ? Math.PI / 2 : -Math.PI / 2);
        const [cos, sin] = [Math.cos(out_), Math.sin(out_)];
        const off = (r: number): Place => [p.at[0] + r * cos, p.at[1] + r * sin];
        out.prims.push({ ...marks, src: 'STATION', props, k: 'line', d: [[left ? p.at : off(-size), off(size)]], closed: false, dashed: false, lw: 25 });
        // Written outward from the line, and turned over where that would be upside down.
        const upside = cos < -1e-9;
        out.prims.push({ ...marks, src: 'STATION', props, k: 'text', at: off(size * 1.5), height: size, rotation: upside ? out_ + Math.PI : out_, text: words, h: upside ? 'right' : 'left', v: 'middle' });
      };
      const facts = (d: number): Record<string, string> => {
        const out: Record<string, string> = { Alignment: a.name, Station: said(d) };
        for (const [i, profile] of a.profiles.entries()) {
          const z = elevationAt(profile.pvis, a.start + d);
          if (z !== undefined) out[profileName(profile.name, i)] = z.toFixed(2) + unit;
        }
        return out;
      };
      for (let s = Math.ceil((a.start - 1e-6) / every) * every; s <= a.start + total + 1e-6; s += every) mark(s - a.start, stationText(reads(a, s), metric, 0), false, facts(s - a.start));
      gone = 0;
      for (let k = 0; k <= a.pieces.length; k++) {
        const what = joint(a.pieces[k - 1], a.pieces[k]);
        if (what) mark(gone, `${what} ${said(gone)}`, true, { ...facts(gone), Point: what });
        gone += a.pieces[k]?.length ?? 0;
      }
      out.stats.drawn.ALIGNMENT = (out.stats.drawn.ALIGNMENT ?? 0) + 1;
    });
    file.figures.forEach((f) => {
      const at = layer(f.kind, LAYER_COLORS[f.kind === 'Parcels' ? 4 : 6]);
      const d = f.pieces.reduce((path: Place[], p) => (path.length ? [...path, ...p.path.slice(1)] : [...p.path]), []);
      out.prims.push({ ...at, src: f.kind === 'Parcels' ? 'PARCEL' : 'PLAN_FEATURE', ...(f.name ? { props: { Name: f.name } } : {}), k: 'line', d: [d], closed: false, dashed: false, lw: 35 } as Prim);
      out.stats.drawn[f.kind] = (out.stats.drawn[f.kind] ?? 0) + 1;
    });
    return out;
  };
  return {
    what: file.what,
    version: 'xml',
    format: file.format,
    civil3d: false,
    points: file.points,
    unit: { meters: file.meters },
    ...(file.system ? { system: file.system } : {}),
    ...(file.notes.length ? { note: file.notes.join(' ') } : {}),
    model: () => (model ??= draw()),
  };
}

/** Read a LandXML or Trimble road file as a drawing. */
export function readAlignments(text: string): Drawing {
  const file = isRxl(text) ? readRxl(text) : readLandXml(text);
  if (!file.alignments.length && !file.figures.length && !file.points.length) throw new Error(file.notes[0] ? `Nothing in this file can be drawn. ${file.notes[0]}` : 'This file has no alignments, parcels or points in it.');
  return alignmentDrawing(file);
}
