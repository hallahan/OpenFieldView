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
}

/** How the column order was settled. */
export type OrderSource = 'chosen' | 'header' | 'fit' | 'usual' | 'default';

export interface CsvInfo {
  order: CsvOrder;
  source: OrderSource;
  /** Rows that weren't points: blank names, missing or unreadable numbers. */
  skipped: number;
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
}

const isNumber = (s: string | undefined) => s !== undefined && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s.trim());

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

function readTable(text: string): Table {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .map((raw, i) => ({ raw, n: i + 1 }))
    .filter((l) => l.raw.trim() && !/^\s*(#|\/\/)/.test(l.raw));
  const delimiter = delimiterOf(lines.slice(0, 20).map((l) => l.raw));
  const rows: Row[] = [];
  let header: string[] | undefined;
  let skipped = 0;
  lines.forEach((l, i) => {
    const f = splitRow(l.raw, delimiter);
    if (f.length >= 3 && f[0] && isNumber(f[1]) && isNumber(f[2])) {
      const z = isNumber(f[3]) ? Number(f[3]) : undefined;
      // Whatever follows the elevation is the description, commas and all. A
      // fourth column of words is a description in a file without elevations.
      const rest = z === undefined && f[3] ? f.slice(3) : f.slice(4);
      const description = rest.filter(Boolean).join(delimiter === ' ' ? ' ' : `${delimiter} `);
      rows.push({ n: l.n, raw: l.raw, name: f[0], a: Number(f[1]), b: Number(f[2]), z, description });
    } else if (i === 0 && f.length >= 3 && !isNumber(f[1])) header = f;
    else skipped++;
  });
  return { rows, header, skipped };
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

/** The order a header row gives, from the names of its second and third columns. */
function headerOrder(header: string[] | undefined): CsvOrder | undefined {
  if (!header) return undefined;
  // Degrees are not grid coordinates: better to say so than to draw them as feet.
  if (header.slice(1, 3).some((s) => /^(lat|lon)/i.test(s.trim())))
    throw new Error('This file lists latitudes and longitudes. A points file is read by its grid coordinates: point, northing, easting, elevation, description.');
  const kind = (s: string) => (/^(n|north|northing|y)\b/i.test(s.trim()) ? 'n' : /^(e|east|easting|x)\b/i.test(s.trim()) ? 'e' : '');
  const [second, third] = [kind(header[1] ?? ''), kind(header[2] ?? '')];
  if (second === 'n' && third === 'e') return 'PNEZD';
  if (second === 'e' && third === 'n') return 'PENZD';
  return undefined;
}

function toPoints(rows: Row[], order: CsvOrder, meters: number): JxlPoint[] {
  return rows.map((r, index) => {
    const [north, east] = order === 'PNEZD' ? [r.a, r.b] : [r.b, r.a];
    return {
      index,
      id: String(r.n),
      name: r.name,
      code: r.description,
      coords: { north: north * meters, east: east * meters, ...(r.z === undefined ? {} : { elevation: r.z * meters }) },
      origin: 'FieldBook',
      type: 'Keyed in',
      deleted: false,
      attributes: {},
      features: [],
      method: 'Coordinates',
      surveyMethod: '',
      classification: '',
      stored: '',
      observation: [{ title: 'Raw data', props: [{ label: `Line ${r.n}`, value: r.raw }] }],
    };
  });
}

/** Read a PNEZD or PENZD file. Throws when it has no points. */
export function parseCsv(text: string, options: CsvOptions = {}): JxlDocument & { csv: CsvInfo } {
  const { rows, header, skipped } = readTable(text);
  if (!rows.length) throw new Error('No points found. A points file has a name and two coordinates on each line: point, northing, easting, elevation, description.');
  const units = options.units ?? 'usft';
  const projection = options.projection ?? { label: PRESETS[0].label, proj4: PRESETS[0].proj4, id: PRESETS[0].id };

  let order: CsvOrder = 'PNEZD';
  let source: OrderSource = 'default';
  const named = headerOrder(header);
  if (options.order) [order, source] = [options.order, 'chosen'];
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
  const crs = chosenCrs(projection, units);
  const info: CsvInfo = { order, source, skipped };
  return {
    points,
    metadata: metadata(points, crs, info),
    gridOnlyCount: points.length,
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
        ['Columns', `${ORDER_LABELS[info.order]}, ${ORDER_HOW[info.source]}`],
        ['Points', String(points.length)],
        ['With an elevation', String(withZ)],
        ...(info.skipped ? ([['Lines that are not points', String(info.skipped)]] as [string, string][]) : []),
      ],
    },
  ];
}
