// Points from a text file of coordinates: the comma separated lists that
// data collectors and office software trade points in. Two column orders are
// read, named the way surveyors name them:
//
//   PNEZD  point, northing, easting, elevation (Z), description
//   PENZD  point, easting, northing, elevation (Z), description
//
// Such a file says nothing about its coordinate system or its units, and
// often not even which order it is in, so the caller chooses, and the order
// is worked out from a header row or from which way around the numbers land
// inside the coordinate system.
//
// A header row can also name columns kept some other way, as an office's
// control sheet does, and latitudes and longitudes instead of a grid.

import proj4 from 'proj4';
import { PRESETS, type CrsInfo } from './crs';
import { NAD83_TO_ITRF2020 } from './datum';
import type { JxlDocument, JxlPoint, MetadataSection } from './jxl';
import { gridFitsProjection } from './projection';
import { UNIT_LABELS, type Rw5Units } from './rw5';

export type CsvOrder = 'PNEZD' | 'PENZD';

export const ORDER_LABELS: Record<CsvOrder, string> = {
  PNEZD: 'Point, northing, easting (PNEZD)',
  PENZD: 'Point, easting, northing (PENZD)',
};

/** Meters in one of each unit a file's coordinates can be in. */
export const METERS: Record<Rw5Units, number> = { usft: 1200 / 3937, ift: 0.3048, m: 1 };

export interface CsvOptions {
  /** proj4 definition of the grid, and how to describe it. Defaults to CA zone 3. */
  projection?: { label: string; proj4: string; id?: string };
  /** The unit of the file's coordinates. US survey feet when left out. */
  units?: Rw5Units;
  /** The column order, when the reader's own finding is to be overruled. */
  order?: CsvOrder;
  /** The order to take when the file settles nothing: the one chosen last time. */
  usual?: CsvOrder;
  /** The file's name, which can say what its heights are in: `control_ellipsoid-USft.csv`. */
  name?: string;
}

/** How the column order was settled. */
export type OrderSource = 'chosen' | 'header' | 'fit' | 'usual' | 'default';

export interface CsvInfo {
  order: CsvOrder;
  source: OrderSource;
  /** Rows that weren't points: blank names, missing or unreadable numbers. */
  skipped: number;
  /** It lists latitudes and longitudes, so there is no order or unit to choose. */
  latLong?: true;
}

interface Row {
  /** 1-based line number in the file. */
  n: number;
  raw: string;
  name: string;
  a: number;
  b: number;
  z?: number;
  description: string;
  /** `a` is a latitude and `b` a longitude. */
  latLong?: true;
  /** Height above the ellipsoid, meters. */
  height?: number;
  /** Meters in this row's own unit, where a column says it. */
  unit?: number;
  /** The row's other columns, by their headings. */
  others?: { label: string; value: string }[];
}

/** Where a heading says each thing is. */
export interface Columns {
  name: number;
  north?: number;
  east?: number;
  lat?: number;
  lon?: number;
  elevation?: number;
  height?: number;
  description?: number;
  unit?: number;
}

const isNumber = (s: string | undefined) => s !== undefined && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s.trim());

/** `38 30 0.12345`, `121°30'0.1234"W` or `38.50001N` as decimal degrees; anything else as it is. */
export function inDegrees(s: string): string {
  const m = /^([-+]?)(\d{1,3})(?:[\s°-]+(\d{1,2})[\s'′-]+(\d{1,2}\.\d+)\s*(?:"|″|'')?|(\.\d{4,})\s*°?(?=\s*[NSEW]$))\s*([NSEW]?)$/i.exec(s.trim());
  if (!m || Number(m[3] ?? 0) >= 60 || Number(m[4] ?? 0) >= 60) return s;
  const degrees = Number(m[2] + (m[5] ?? '')) + Number(m[3] ?? 0) / 60 + Number(m[4] ?? 0) / 3600;
  return `${m[1] === '-' || /[SW]/i.test(m[6]) ? '-' : ''}${degrees.toFixed(10)}`;
}

/** Split one line into fields. A quoted field can hold the delimiter, and "" is a quote. */
export function splitRow(line: string, delimiter: string): string[] {
  if (delimiter === ' ') return line.trim().split(/\s+/);
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && !field.trim()) quoted = true;
    else if (ch === delimiter) {
      out.push(field.trim());
      field = '';
    } else field += ch;
  }
  out.push(field.trim());
  return out;
}

const HEADINGS: [keyof Columns, RegExp][] = [
  // A letter alone, or with its unit: a table of stations has `N vel` and `E 2sig` beside its coordinates.
  ['north', /^((n|y)\s*([([_:].*)?|north(ing)?\b(?!.*(err|prec|sig|vel|std|dev|diff|delta)).*)$/i],
  ['east', /^((e|x)\s*([([_:].*)?|east(ing)?\b(?!.*(err|prec|sig|vel|std|dev|diff|delta)).*)$/i],
  ['lat', /(^|[^a-z])lat(itude)?([^a-z0-9]|$)/i],
  ['lon', /(^|[^a-z])(lon|long|lng|longitude)(?!_?name)([^a-z0-9]|$)/i],
  ['elevation', /^(z|el|elev|elevation)([^a-z]|$)|ortho/i],
  ['height', /^(h|ht|hgt|height|ell\w*|\w+_hgt)([^a-z]|$)/i],
  ['description', /^(d|desc|description|code|comments?|notes?|details?|remarks?)([^a-z]|$)/i],
  ['unit', /^units?$/i],
];
const NAMES = [/^(point|pt|pnt|name|p|#)([^a-z]|$)/i, /^(station|stn|mark|id|no|num|number)([^a-z]|$)/i, /^(location|site)([^a-z]|$)/i];

/** What a heading row says its columns are, when it names coordinates. */
export function columnsOf(row: string[]): Columns | undefined {
  const heads = row.map((h) => h.trim());
  const found: Partial<Columns> = {};
  for (const [what, r] of HEADINGS) {
    const fits = heads.flatMap((h, k) => (r.test(h) && !Object.values(found).includes(k) ? [k] : []));
    // A table with a position in each of two frames: the one the map's jobs are in.
    const i = fits.find((k) => /nad/i.test(heads[k])) ?? fits[0];
    if (i !== undefined) found[what] = i;
  }
  const grid = found.north !== undefined && found.east !== undefined;
  if (!grid && (found.lat === undefined || found.lon === undefined)) return undefined;
  const taken = Object.values(found);
  const name = NAMES.map((r) => heads.findIndex((h, k) => r.test(h) && !taken.includes(k))).find((i) => i >= 0) ?? (taken.includes(0) ? undefined : 0);
  if (name === undefined) return undefined;
  // With both, the grid is what the office works in.
  if (grid) delete found.lat, delete found.lon;
  return { ...found, name };
}

/** True for a row with a name and two coordinates, where the columns say or in the first three. */
export function isPointRow(f: string[], c?: Columns): boolean {
  const [a, b] = c ? [c.north ?? c.lat!, c.east ?? c.lon!] : [1, 2];
  return !!f[c?.name ?? 0] && isNumber(f[a]) && isNumber(f[b]);
}

/** The columns are the usual ones in the usual places, so that a row can be read without its heading. */
const usual = (c: Columns) => c.lat === undefined && c.unit === undefined && c.name === 0 && Math.min(c.north!, c.east!) === 1 && Math.max(c.north!, c.east!) === 2 && [undefined, 3].includes(c.elevation ?? c.height) && (c.description === undefined || c.description <= 4);

/** Meters in the unit a heading or a cell names: `(m)`, `F`, `sft`. */
function unitNamed(s: string | undefined): number | undefined {
  const t = (s ?? '').trim();
  if (/^(m|met(er|re)s?)$/i.test(t)) return 1;
  if (/^(ift|international f(ee|oo)t)$/i.test(t)) return 0.3048;
  return /^(f|ft|feet|foot|us|sft|usft|us survey f(ee|oo)t)$/i.test(t) ? METERS.usft : undefined;
}
const inHeading = (h: string) => unitNamed(/\(([^)]*)\)\s*$/.exec(h)?.[1]);

/** A row read by its heading. */
function rowBy(c: Columns, header: string[], f: string[], n: number, raw: string, delimiter: string): Row {
  const at = (i: number | undefined) => (i !== undefined && isNumber(f[i]) ? Number(f[i]) : undefined);
  const latLong = c.lat !== undefined;
  const [first, second] = latLong ? [c.lat!, c.lon!] : c.north! < c.east! ? [c.north!, c.east!] : [c.east!, c.north!];
  const unit = unitNamed(f[c.unit ?? -1]);
  const up = latLong || c.elevation !== undefined ? c.elevation : c.height;
  const z = at(up);
  // Beside a latitude, heights are meters unless the heading says feet.
  const meters = (i: number | undefined) => inHeading(header[i ?? -1] ?? '') ?? 1;
  const height = latLong ? at(c.height) : undefined;
  const last = c.description === header.length - 1;
  const used = Object.values(c);
  return {
    n,
    raw,
    name: f[c.name],
    a: Number(f[first]),
    // Longitudes in a column headed W are written without their minus sign.
    b: Number(f[second]) * (latLong && Number(f[second]) > 0 && /\bW\b/.test(header[second]) ? -1 : 1),
    z: latLong && z !== undefined ? z * meters(up) : z,
    description: c.description === undefined ? '' : (last ? f.slice(c.description).filter(Boolean).join(delimiter === ' ' ? ' ' : `${delimiter} `) : (f[c.description] ?? '')),
    ...(latLong ? { latLong } : {}),
    ...(height === undefined ? {} : { height: height * meters(c.height) }),
    ...(unit === undefined ? {} : { unit }),
    others: header.flatMap((label, i) => (label && f[i] && !used.includes(i) ? [{ label, value: f[i] }] : [])),
  };
}

/** The delimiter most of the first lines agree on: comma, tab, semicolon, or else spaces. */
function delimiterOf(lines: string[]): string {
  for (const d of [',', '\t', ';']) {
    const hits = lines.filter((l) => splitRow(l, d).length >= 3).length;
    if (hits && hits >= lines.length / 2) return d;
  }
  return ' ';
}

interface Table {
  rows: Row[];
  header?: string[];
  skipped: number;
}

function readTable(text: string, name = ''): Table {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .map((raw, i) => ({ raw, n: i + 1 }))
    .filter((l) => /[^\s,;]/.test(l.raw) && !/^\s*(#|\/\/)/.test(l.raw));
  const delimiter = delimiterOf(lines.slice(0, 20).map((l) => l.raw));
  const rows: Row[] = [];
  let header: string[] | undefined;
  let columns: Columns | undefined;
  let skipped = 0;
  lines.forEach((l, i) => {
    const f = splitRow(l.raw, delimiter);
    // Two angles in a row are a latitude and longitude. One by itself could be a bearing.
    if (delimiter !== ' ' && f.filter((s) => inDegrees(s) !== s).length >= 2) for (const [k, s] of f.entries()) f[k] = inDegrees(s);
    if (columns) {
      if (isPointRow(f, columns)) rows.push(rowBy(columns, header!, f, l.n, l.raw, delimiter));
      else skipped++;
    } else if (f.length >= 3 && f[0] && isNumber(f[1]) && isNumber(f[2])) {
      const z = isNumber(f[3]) ? Number(f[3]) : undefined;
      // Whatever follows the elevation is the description, commas and all. A
      // fourth column of words is a description in a file without elevations.
      const rest = z === undefined && f[3] ? f.slice(3) : f.slice(4);
      const description = rest.filter(Boolean).join(delimiter === ' ' ? ' ' : `${delimiter} `);
      rows.push({ n: l.n, raw: l.raw, name: f[0], a: Number(f[1]), b: Number(f[2]), z, description });
    } else if (i === 0 && f.length >= 3 && !isNumber(f[1])) {
      header = f;
      const named = columnsOf(f);
      if (named && !usual(named)) columns = named;
    } else skipped++;
  });
  if (!columns) takeLatLong(rows, /us-?_?ft|sft|feet/i.test(name) ? METERS.usft : 1);
  return { rows, header, skipped };
}

/**
 * Rows that can only be latitudes and longitudes, though nothing says so: in
 * degrees with decimals enough to mean a place, and all of them in the Americas
 * north of Panama. What follows them is a height, in meters as GNSS software
 * writes it unless the file's name says feet.
 */
function takeLatLong(rows: Row[], meters: number) {
  const [lat, lon] = [(v: number) => v >= 7 && v <= 84, (v: number) => v >= -180 && v <= -50];
  const [way, other] = [rows.every((r) => lat(r.a) && lon(r.b)), rows.every((r) => lon(r.a) && lat(r.b))];
  // Most of them, not all: 37.50000 is a number with one decimal.
  const fine = rows.filter((r) => [r.a, r.b].every((v) => /\.\d{4}/.test(String(v)))).length;
  if (!rows.length || (!way && !other) || fine <= rows.length / 2) return;
  for (const r of rows) {
    if (other) [r.a, r.b] = [r.b, r.a];
    r.latLong = true;
    r.height = r.z === undefined ? undefined : r.z * meters;
    r.z = undefined;
  }
}

/** True when the text reads as a list of points: most of its lines are a name and two numbers. */
export function isPointCsv(name: string, text: string): boolean {
  if (!/\.(csv|txt|pts|asc)$/i.test(name)) return false;
  let head = text.slice(0, 16384);
  if (/^\s*</.test(head)) return false;
  // A long file's sample ends mid-line: leave the cut line out.
  if (text.length > head.length && head.includes('\n')) head = head.slice(0, head.lastIndexOf('\n'));
  const { rows, skipped } = readTable(head);
  return rows.length > 0 && rows.length >= skipped;
}

/** The order a header row gives. */
function headerOrder(header: string[] | undefined): CsvOrder | undefined {
  if (!header) return undefined;
  const c = columnsOf(header);
  return c?.north === undefined ? undefined : c.north < c.east! ? 'PNEZD' : 'PENZD';
}

function toPoints(rows: Row[], order: CsvOrder, meters: number): JxlPoint[] {
  return rows.map((r, index) => {
    const [north, east] = order === 'PNEZD' ? [r.a, r.b] : [r.b, r.a];
    const m = r.unit ?? meters;
    return {
      index,
      id: String(r.n),
      name: r.name,
      code: r.description,
      coords: r.latLong
        ? { lat: r.a, lon: r.b, source: 'WGS84', ...(r.height === undefined ? {} : { height: r.height }), ...(r.z === undefined ? {} : { elevation: r.z }) }
        : { north: north * m, east: east * m, ...(r.z === undefined ? {} : { elevation: r.z * m }) },
      origin: 'FieldBook',
      type: 'Keyed in',
      deleted: false,
      attributes: {},
      features: [],
      method: 'Coordinates',
      surveyMethod: '',
      classification: '',
      stored: '',
      observation: [{ title: 'Raw data', props: [{ label: `Line ${r.n}`, value: r.raw }, ...(r.others ?? [])] }],
    };
  });
}

/** Read a PNEZD or PENZD file. Throws when it has no points. */
export function parseCsv(text: string, options: CsvOptions = {}): JxlDocument & { csv: CsvInfo } {
  const { rows, header, skipped } = readTable(text, options.name);
  if (!rows.length) throw new Error('No points found. A points file has a name and two coordinates on each line: point, northing, easting, elevation, description.');
  const units = options.units ?? 'usft';
  const projection = options.projection ?? { label: PRESETS[0].label, proj4: PRESETS[0].proj4, id: PRESETS[0].id };

  let order: CsvOrder = 'PNEZD';
  let source: OrderSource = 'default';
  const named = headerOrder(header);
  const latLong = rows.some((r) => r.latLong);
  if (latLong) [order, source] = ['PNEZD', header ? 'header' : 'fit'];
  else if (options.order) [order, source] = [options.order, 'chosen'];
  else if (named) [order, source] = [named, 'header'];
  else {
    // Only one way around puts the points inside the coordinate system's zone,
    // unless they're assumed coordinates, which fit neither.
    const fits = (o: CsvOrder) => gridFitsProjection(toPoints(rows, o, METERS[units]), projection.proj4) && plausible(rows, o, projection.proj4, METERS[units]);
    const [ne, en] = [fits('PNEZD'), fits('PENZD')];
    if (ne !== en) [order, source] = [ne ? 'PNEZD' : 'PENZD', 'fit'];
    else if (options.usual) [order, source] = [options.usual, 'usual'];
  }

  const points = toPoints(rows, order, METERS[units]);
  const crs = latLong ? geographicCrs(projection, units, header) : chosenCrs(projection, units);
  if (latLong) addGrid(points, projection.proj4);
  const info: CsvInfo = { order, source, skipped, ...(latLong ? { latLong } : {}) };
  return {
    points,
    metadata: metadata(points, crs, info),
    gridOnlyCount: latLong ? 0 : points.length,
    crs,
    job: {},
    format: 'csv',
    csv: info,
  };
}

/**
 * A tighter test than landing near the zone: a grid's eastings sit within a
 * few hundred kilometers of its false easting, and a northing read as an
 * easting almost never does.
 */
function plausible(rows: Row[], order: CsvOrder, def: string, meters: number): boolean {
  const x0 = Number(def.match(/\+x_0=([-\d.eE+]+)/)?.[1] ?? (/\+proj=utm\b/.test(def) ? 500000 : NaN));
  if (!Number.isFinite(x0)) return true;
  const mid = rows[Math.floor(rows.length / 2)];
  const east = (order === 'PNEZD' ? mid.b : mid.a) * meters;
  return Math.abs(east - x0) < 600_000;
}

/**
 * The coordinate system of a file that was given one here, because the file
 * has none of its own to read. `why` finishes the sentence saying so.
 */
export function chosenCrs(projection: NonNullable<CsvOptions['projection']>, units: Rw5Units, why = "a points file doesn't record it"): CrsInfo {
  // GRS80 grids in North America are NAD83; anything else is left unshifted.
  const nad83 = /ellps=GRS80|NAD83/i.test(projection.proj4) || projection.label.includes('NAD83');
  const entries: [string, string][] = [
    ['Coordinate system', `${projection.label} (chosen in OpenFieldView; ${why})`],
    ['Distance units', `${UNIT_LABELS[units]} (chosen in OpenFieldView)`],
  ];
  if (nad83) entries.push(['NAD83 → WGS84 for the map', 'NAD83(2011) → ITRF2014 → ITRF2020 (≈ WGS84 G2296)']);
  return {
    systemName: '',
    zoneName: '',
    datumName: nad83 ? 'NAD83(2011)' : '',
    referenceFrame: nad83 ? 'NAD83(2011)' : '',
    epochs: [],
    distanceUnits: UNIT_LABELS[units],
    projection,
    nad83,
    datumChain: nad83 ? NAD83_TO_ITRF2020 : [],
    entries,
  };
}

/** For a list of latitudes and longitudes: what they're taken to be, and where their northings and eastings come from. */
function geographicCrs(projection: NonNullable<CsvOptions['projection']>, units: Rw5Units, header?: string[]): CrsInfo {
  const crs = chosenCrs(projection, units);
  crs.entries[0] = ['Latitude and longitude', `Taken as ${crs.nad83 ? 'NAD83(2011)' : 'WGS84'}: the file doesn't say${header?.some((h) => /nad/i.test(h)) ? ' outright' : ''}`];
  crs.entries.splice(1, 0, ['Northings and eastings', `Worked out in ${projection.label}, for the points inside that zone`]);
  return crs;
}

/** Grid positions for points known by latitude and longitude, where they're near enough the zone for one to mean something. */
function addGrid(points: JxlPoint[], def: string) {
  const origin = (k: string) => Number(new RegExp(`\\+${k}=([-\\d.]+)`).exec(def)?.[1] ?? NaN);
  const zone = Number(/\+zone=(\d+)/.exec(def)?.[1] ?? NaN);
  const lon0 = Number.isFinite(zone) ? zone * 6 - 183 : origin('lon_0');
  const lat0 = Number.isFinite(zone) ? NaN : origin('lat_0');
  let toGrid: { forward(p: [number, number]): number[] };
  try {
    toGrid = proj4('EPSG:4326', def);
  } catch {
    return;
  }
  for (const { coords: c } of points) {
    if (!(Math.abs(c.lon! - lon0) < 4) || Math.abs(c.lat! - lat0) > 3) continue;
    [c.east, c.north] = toGrid.forward([c.lon!, c.lat!]);
  }
}

/** How the order was settled, in words that follow the order's name. */
export const ORDER_HOW: Record<OrderSource, string> = {
  chosen: 'chosen here',
  header: "from the file's header row",
  fit: 'the order that puts the points inside the coordinate system',
  usual: "the order chosen last time: the file doesn't say",
  default: "assumed: the file doesn't say",
};

function metadata(points: JxlPoint[], crs: CrsInfo, info: CsvInfo): MetadataSection[] {
  const withZ = points.filter((p) => p.coords.elevation !== undefined).length;
  return [
    { title: 'Datum and projection', entries: crs.entries },
    {
      title: 'Points file',
      entries: [
        ['Columns', info.latLong ? `Point, latitude, longitude, ${info.source === 'header' ? ORDER_HOW.header : 'which is what its numbers can only be'}` : `${ORDER_LABELS[info.order]}, ${ORDER_HOW[info.source]}`],
        ['Points', String(points.length)],
        ['With an elevation', String(withZ)],
        ...(info.latLong ? ([['With an ellipsoid height', String(points.filter((p) => p.coords.height !== undefined).length)]] as [string, string][]) : []),
        ...(info.skipped ? ([['Lines that are not points', String(info.skipped)]] as [string, string][]) : []),
      ],
    },
  ];
}
