// GNSS logs as JobXML: one point for each, where its receiver stood, with how
// the position was worked out and how far off it may be. Of the ways
// gnsslogs.ts found, the surest is taken: from a station the field book has
// coordinates for, from a station by its own day of data, from the log alone,
// or where the receiver thought it was.

import proj4 from 'proj4';
import { attribute } from './asc';
import { PRESETS } from './crs';
import { currentEpoch, nad83ToWgs84, toEcef, toGeodetic, wgs84ToNad83 } from './datum';
import type { Geoid } from './geoid';
import { withTiles } from './geoidtiles';
import { type Ecef, gpsToDate } from './gnss';
import { CHOKE_RING, DAILY, isStation, logTitle, moved, minus, type SolvedLog, type TieTo } from './gnsslogs';
import { Xml } from './job';
import type { JxlDocument } from './jxl';

const FT = 3937 / 1200;

/** How far off a position may be, meters: nine in ten logs did better than this against surveyed marks. */
export interface Expected {
  across: number;
  height: number;
}

export interface Placed {
  /** The antenna's phase center, in WGS84 at the time of the log. */
  at: Ecef;
  expected: Expected;
  how: string;
  /** What it was measured from. */
  station?: string;
  /** The file whose coordinates it goes by, and whose epoch. */
  by?: string;
}

/** A mark's published or surveyed position, from another file of the field book. */
export interface KnownMark {
  lat: number;
  lon: number;
  /** Ellipsoid height, meters. */
  height?: number;
  /** NAD83 rather than WGS84. */
  nad83: boolean;
}
/** A file's marks by name, upper case. */
export interface KnownFile {
  file: string;
  marks: Map<string, KnownMark>;
}
/** The best file first. */
export type KnownMarks = KnownFile[];

const both = (a: Expected, b: Expected): Expected => ({ across: Math.hypot(a.across, b.across), height: Math.hypot(a.height, b.height) });

/** A log on its own. Noisy code, as under trees, makes it worse; hours of it make it better. */
function aloneError(s: SolvedLog): Expected {
  const p = s.alone!;
  const noise = Math.max(1, p.codeRms / 0.5);
  // Epochs are kept 15 seconds apart, or as far apart as they were logged.
  const time = Math.min(1, Math.max(0.4, Math.sqrt(7200 / Math.max(1, p.epochs * Math.max(15, s.facts!.interval ?? 0)))));
  return both({ across: 0.45 * noise * time, height: 0.45 * noise ** 1.5 * time }, { across: 4 * p.formal.across, height: 5 * p.formal.height });
}

/** Between a log and a station: centimeters once the phase counts are known to be whole. */
function tieError(t: TieTo): Expected {
  const { formal, fixed } = t.position;
  return fixed
    ? { across: Math.max(0.03, 12 * formal.across), height: Math.max(0.08, 6 * formal.height) }
    : { across: Math.max(0.05, 12 * formal.across), height: Math.max(0.12, 6 * formal.height) };
}

const epochOf = (s: SolvedLog) => currentEpoch(gpsToDate(s.facts!.start!));
const markName = (s: SolvedLog) => s.facts?.marker || logTitle(s.name);
/** Names a station may go by in the field book: its marker's, or the four letters its files start with. */
export const stationNames = (s: SolvedLog): string[] => [...new Set([markName(s), ...(DAILY.test(s.name) ? [s.name.slice(0, 4)] : [])].map((n) => n.trim().toUpperCase()))];

/** From the mark up to the antenna's phase center. */
const above = (s: SolvedLog) => (s.facts!.antennaHeight ?? 0) + (s.facts!.phaseCenter ?? (s.facts!.antennaHeight === undefined ? 0 : CHOKE_RING));

/** A station's antenna by the field book's coordinates for its mark, if they are for this station: its own data says so too. */
function knownAntenna(s: SolvedLog, known: KnownMarks): { at: Ecef; mark: KnownMark; name: string; file: string } | undefined {
  if (!s.alone || s.facts!.antennaHeight === undefined) return undefined;
  return antennaBy(known, stationNames(s), s.alone.at, above(s), epochOf(s));
}

/** The antenna at `near`, `up` above its mark, by the coordinates of a mark of one of these names. */
function antennaBy(known: KnownMarks, names: string[], near: Ecef, up: number, epoch: number): { at: Ecef; mark: KnownMark; name: string; file: string } | undefined {
  const own = toGeodetic(...near);
  for (const [{ file, marks }, name] of known.flatMap((f) => names.map((n) => [f, n] as const))) {
    const mark = marks.get(name);
    if (!mark) continue;
    const g = mark.nad83 ? nad83ToWgs84(mark.lat, mark.lon, mark.height ?? 0, epoch) : { lat: mark.lat, lon: mark.lon, height: mark.height ?? 0 };
    const at = toEcef(g.lat, g.lon, mark.height === undefined ? own.height : g.height + up);
    if (Math.hypot(...minus(at, near)) < 1.5) return { at, mark, name, file };
  }
  return undefined;
}

/** How good NOAA's coordinates for its stations are, some years after they were set. Their antennas' phase centers differ by as much as 0.1 m in height. */
const NOAA: Expected = { across: 0.02, height: 0.08 };
/**
 * The field book's own coordinates are what its job is built on, and may be a
 * foot from NOAA's when they are for another year. So a log goes by them
 * unless something else is this much surer, meters.
 */
const HOME = 0.1;

/** The antenna by NOAA's coordinates for it, or for the station it was measured from. */
const byNoaa = (s: SolvedLog): Ecef | undefined => (s.cors ? raised(s.cors.at, above(s)) : s.ties.find((t) => t.cors && t.position.fixed)?.position.at);

/**
 * From NOAA's coordinates to the field book's, by the nearest station that
 * has both. They are for different dates, and between those the ground moved:
 * by about as much for a log nearby as for the station.
 */
function toHome(from: Ecef, all: SolvedLog[], known: KnownMarks): { by: Ecef; name: string; file: string } | undefined {
  const both = all.flatMap((b) => {
    const noaa = isStation(b) ? byNoaa(b) : undefined;
    const mark = noaa && knownAntenna(b, known);
    if (!mark) return [];
    const g = toGeodetic(...noaa);
    const flat = mark.mark.height === undefined ? toEcef(g.lat, g.lon, toGeodetic(...mark.at).height) : noaa;
    return [{ by: minus(mark.at, flat), name: mark.name, file: mark.file, m: Math.hypot(...minus(noaa, from)) }];
  });
  return both.filter((b) => b.m < 80_000).sort((a, b) => a.m - b.m)[0];
}

/** Where the log's antenna was, by the surest way there is. */
export function placeLog(s: SolvedLog, all: SolvedLog[], known: KnownMarks = []): Placed | undefined {
  const own = isStation(s) && knownAntenna(s, known);
  if (own) return { at: own.at, expected: { across: 0.02, height: own.mark.height === undefined ? 0.3 : 0.05 }, how: `at its coordinates in ${own.file}`, by: own.file };
  if (s.cors) return { at: raised(s.cors.at, above(s)), expected: NOAA, how: "at NOAA's coordinates for this CORS station" };
  const ways: (Placed & { home?: boolean })[] = [];
  const far = (t: TieTo) => `${t.km.toFixed(t.km < 10 ? 1 : 0)} km away`;
  for (const t of s.ties) {
    if (t.cors) {
      const listed = antennaBy(known, [t.cors.id], t.cors.at, CHOKE_RING, epochOf(s));
      if (listed) ways.push({ at: [listed.at[0] + t.vector[0], listed.at[1] + t.vector[1], listed.at[2] + t.vector[2]], expected: both(tieError(t), { across: 0, height: listed.mark.height === undefined ? 0.3 : 0.08 }), how: `measured from CORS station ${t.cors.id}, at its coordinates in ${listed.file}`, station: `${t.cors.id}, ${far(t)} (${t.base}, from NOAA)`, by: listed.file, home: true });
      const home = !listed && known.length ? toHome(t.position.at, all, known) : undefined;
      if (home) ways.push({ at: [t.position.at[0] + home.by[0], t.position.at[1] + home.by[1], t.position.at[2] + home.by[2]], expected: both(tieError(t), { across: 0.03, height: 0.08 }), how: `measured from CORS station ${t.cors.id}, and moved ${length(Math.hypot(...home.by))} to agree with station ${home.name} in ${home.file}`, station: `${t.cors.id}, ${far(t)} (${t.base}, from NOAA)`, by: home.file, home: true });
      ways.push({ at: t.position.at, expected: both(tieError(t), NOAA), how: `measured from CORS station ${t.cors.id}, at NOAA's coordinates`, station: `${t.cors.id}, ${far(t)} (${t.base}, from NOAA)` });
      continue;
    }
    const base = all.find((b) => b.id === t.base);
    if (!base?.alone) continue;
    const from = (at: Ecef): Ecef => [at[0] + t.vector[0], at[1] + t.vector[1], at[2] + t.vector[2]];
    const mark = knownAntenna(base, known);
    const name = mark?.name ?? (DAILY.test(base.name) ? base.name.slice(0, 4).toUpperCase() : markName(base));
    const station = `${name}, ${far(t)} (${base.name})`;
    if (mark) ways.push({ at: from(mark.at), expected: both(tieError(t), { across: 0, height: mark.mark.height === undefined ? 0.3 : 0 }), how: `measured from station ${name}, at its coordinates in ${mark.file}`, station, by: mark.file, home: true });
    // The station itself may have been measured from another, which ran longer still.
    const its = base.cors || base.ties.length ? placeLog(base, all, known) : undefined;
    if (its && its.how !== ALONE) ways.push({ at: from(its.at), expected: both(tieError(t), its.expected), how: `measured from station ${name}, ${its.how}`, station, by: its.by });
    ways.push({ at: from(base.alone.at), expected: both(tieError(t), both(aloneError(base), { across: 0, height: 0.1 })), how: `measured from station ${name}, placed by its own data`, station });
  }
  if (s.alone) ways.push({ at: s.alone.at, expected: aloneError(s), how: ALONE });
  const rank = (w: (typeof ways)[number]) => w.expected.across - (w.home ? HOME : 0);
  ways.sort((a, b) => rank(a) - rank(b));
  if (ways.length) return ways[0];
  if (s.rough) return { at: s.rough.at, expected: { across: 3, height: 10 }, how: `as given by ${s.rough.from}` };
  return undefined;
}
const ALONE = "from the log's own code and phase, with the satellites' broadcast orbits";
/** A place moved straight up, meters. */
function raised(at: Ecef, up: number): Ecef {
  const g = toGeodetic(...at);
  return toEcef(g.lat, g.lon, g.height + up);
}

/**
 * The marks among other files' points that logs' stations go by. Lists of
 * different years are often on different epochs, a foot apart, so the
 * stations should all come from one file: the one with the most of them, and
 * of those the first given.
 */
export function knownMarks(names: Set<string>, docs: { name: string; doc: JxlDocument }[], geoid?: Geoid): KnownMarks {
  const files = docs.map(({ name: file, doc }) => {
    const marks = new Map<string, KnownMark>();
    for (const p of doc.points) {
      const key = p.name.trim().toUpperCase();
      const c = p.coords;
      if (p.deleted || !names.has(key) || c.lat === undefined || c.lon === undefined) continue;
      const n = c.height === undefined && c.elevation !== undefined ? geoid?.height(c.lat, c.lon) : undefined;
      const height = c.height ?? (n === undefined ? undefined : c.elevation! + n);
      // One with a height says more than one without.
      if (marks.get(key)?.height !== undefined || (marks.has(key) && height === undefined)) continue;
      marks.set(key, { lat: c.lat, lon: c.lon, height, nad83: doc.crs.nad83 });
    }
    return { file, marks };
  });
  const worth = (f: KnownFile) => [...f.marks.values()].reduce((n, m) => n + (m.height === undefined ? 1 : 1.5), 0);
  return files.filter((f) => f.marks.size).sort((x, y) => worth(y) - worth(x));
}

/** NAD83 is for the North American plate, near enough. */
const onPlate = (lat: number, lon: number) => lat > 14 && lat < 72 && lon > -170 && lon < -50;

/** Whether a place is about where a zone is for. */
function isNear(def: string, g: { lat: number; lon: number }): boolean {
  const of = (key: string) => Number(new RegExp(`\\+${key}=([-\\d.]+)`).exec(def)?.[1] ?? NaN);
  const lon = Number.isFinite(of('zone')) ? of('zone') * 6 - 183 : of('lon_0');
  return Math.abs(g.lon - lon) < 4 && !(Math.abs(g.lat - of('lat_0')) > 4);
}

const span = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return `${Math.round(seconds)} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
/** A distance both ways: crews here work in US survey feet, GNSS in meters. */
const length = (m: number) => {
  const two = (v: number) => (v < 0.095 ? v.toFixed(2) : v < 0.95 ? v.toFixed(1) : v < 10 ? String(Math.round(v * 2) / 2) : String(Math.round(v)));
  return `${two(m * FT)} ft (${two(m)} m)`;
};

export interface LogDocOptions {
  jobName: string;
  /** All the logs taken together, when `logs` is only some of them. */
  all?: SolvedLog[];
  known?: KnownMarks;
  /** For grid coordinates, where it is one of the app's own and the logs are near it. */
  projection?: { input: string; proj4: string };
  geoid?: Geoid;
}

/** The logs as the JobXML of one job. Throws, with the reason, when none of them has a position. */
export function logsToJxl(logs: SolvedLog[], o: LogDocOptions): string {
  const all = o.all ?? logs;
  const placed = logs.flatMap((s) => {
    const p = s.facts && placeLog(s, all, o.known);
    return p ? [{ s, p }] : [];
  });
  if (!placed.length) throw new Error(logs.map((s) => why(s)).find(Boolean) ?? "This file has the satellites' orbits and no log. Add it together with the RINEX log it goes with, and the log is placed with it.");
  const first = toGeodetic(...placed[0].p.at);
  const nad83 = onPlate(first.lat, first.lon);
  const preset = nad83 ? PRESETS.find((p) => p.id === o.projection?.input) : undefined;
  const grid = preset && isNear(preset.proj4, first) ? preset : undefined;
  const to = grid && proj4('EPSG:4326', grid.proj4);

  const x = new Xml();
  const body = new Xml();
  let n = 0;
  for (const { s, p } of placed) {
    const f = s.facts!;
    const id = (++n).toString(16).padStart(8, '0');
    const name = markName(s);
    const wgs = toGeodetic(...p.at);
    // A position from the file's header is the mark's already, and one of the antenna can't be brought down without its height.
    const header = !s.alone && !s.ties.length && f.approx?.of === 'mark';
    const down = header ? 0 : above(s);
    const g = nad83 ? wgs84ToNad83(wgs.lat, wgs.lon, wgs.height - down, epochOf(s)) : { ...wgs, height: wgs.height - down };
    x.open('PointRecord', { ID: id, TimeStamp: gpsToDate(f.start!).toISOString().slice(0, 19) + 'Z' });
    x.el('Name', name);
    x.el('Code', 'GNSS log');
    x.el('Method', 'GNSS');
    x.el('SurveyMethod', 'Static');
    x.el('Classification', 'Normal');
    x.el('Deleted', 'false');
    const seconds = f.end! - f.start!;
    const facts: [string, string | undefined][] = [
      ['Position', p.how[0].toUpperCase() + p.how.slice(1)],
      ['Usually within', `${length(p.expected.across)} across, ${length(p.expected.height)} in height`],
      ['Station', p.station],
      ['Coordinates are for', nad83 ? (p.by ? `the epoch of ${p.by}` : `${epochOf(s).toFixed(2)}, the day of the log`) : undefined],
      ['Height is of', header || f.antennaHeight !== undefined ? 'the mark' : 'the antenna: the log has no antenna height'],
      ['Receiver moved', moved(s) ? `for much of the log: this is where it stood longest` : undefined],
      ['Logged for', `${span(seconds)}, every ${Number((f.interval ?? 0).toFixed(2))} s`],
      ['Ended', gpsToDate(f.end!).toISOString().slice(0, 19) + 'Z'],
      ['Satellites used', s.alone && String(s.alone.satellites)],
      ['Receiver', f.receiver],
      ['Serial number', f.serial],
      ['Antenna', f.antenna],
      ['Antenna height', f.antennaHeight === undefined ? undefined : `${f.antennaHeight.toFixed(3)} m`],
      ['CORS stations', s.askAgain !== undefined && !s.ties.length ? "NOAA couldn't be reached, or has no files of that day yet. Add the log again later for a better position" : undefined],
      ['Orbits', s.noOrbits ? "None at hand. Add the navigation file that goes with it (such as .26n) for a better position" : undefined],
      ['File', f.cut ? `${s.name}, which ends partway` : s.name],
    ];
    x.open('Features');
    x.open('Feature', { Name: 'GNSS log' });
    for (const [k, v] of facts) {
      if (!v) continue;
      x.open('Attribute');
      x.el('Name', k);
      x.el('Value', v);
      x.close('Attribute');
    }
    x.close('Feature');
    x.close('Features');
    x.close('PointRecord');
    body.open('Point');
    body.el('ID', id);
    body.el('Name', name);
    body.el('Code', 'GNSS log');
    body.open('WGS84');
    body.el('Latitude', g.lat);
    body.el('Longitude', g.lon);
    body.el('Height', g.height);
    body.close('WGS84');
    const sep = nad83 ? o.geoid?.height(g.lat, g.lon) : undefined;
    if (to || sep !== undefined) {
      body.open('Grid');
      if (to) {
        const [east, north] = to.forward([g.lon, g.lat]);
        body.el('North', north);
        body.el('East', east);
      }
      if (sep !== undefined) body.el('Elevation', g.height - sep);
      body.close('Grid');
    }
    body.close('Point');
  }
  const head = new Xml();
  head.open('FieldBook');
  head.open('CoordinateSystemRecord', { ID: '00000001' });
  head.el('SystemName', nad83 ? 'United States/NAD83(2011)' : 'WGS84');
  if (grid) head.el('ZoneName', `${/UTM/.test(grid.label) ? 'NAD83 ' : ''}${grid.label.replace(/^NAD83\(2011\) \/ | \(EPSG.*$/g, '')}`);
  head.el('DatumName', nad83 ? 'NAD83(2011)' : 'WGS84');
  head.close('CoordinateSystemRecord');
  if (o.geoid) {
    head.open('VerticalAdjustmentRecord', { ID: '00000002' });
    head.el('Type', 'GeoidModel');
    head.el('GeoidName', o.geoid.name);
    head.close('VerticalAdjustmentRecord');
  }
  const kind = [...new Set(placed.map(({ s }) => s.facts!.format))].join(' and ');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<JOBFile jobName="${attribute(o.jobName)}" product="GNSS log (${kind})" sourceFormat="GNSS">`,
    ...head.out,
    ...x.out,
    '  </FieldBook>',
    '  <Reductions>',
    ...body.out,
    '  </Reductions>',
    '</JOBFile>',
    '',
  ].join('\n');
}

/** One line on how a log was placed, out of the job made of it. */
export function saysOf(doc: JxlDocument): string {
  const facts = doc.points[0]?.features.find((f) => f.name === 'GNSS log')?.attributes;
  if (!facts) return '';
  const how = /^Measured/.test(facts.Position) ? facts.Position : `Placed ${facts.Position[0].toLowerCase()}${facts.Position.slice(1)}`;
  return `${how}. Usually within ${facts['Usually within']}.`;
}

/** Why a log has no position, or undefined for one that has. */
export function why(s: SolvedLog): string | undefined {
  if (s.problem) return s.problem;
  if (s.alone || s.rough) return undefined;
  return s.noOrbits
    ? 'This log has no position in it, and no satellite orbits to work one out with. Add the navigation file that goes with it, such as .26n, or a longer log of the same time.'
    : "This log is too short, or saw too few satellites, for a position.";
}

export interface LogJobOptions extends Omit<LogDocOptions, 'known' | 'geoid'> {
  /** Finds a geoid model by name, for elevations. */
  geoid?: (name: string) => Promise<Geoid | undefined>;
  /** The other files read with the logs, which may have the stations' coordinates, newest first. */
  others?: { name: string; doc: JxlDocument }[];
}

/** The geoid model for elevations in the lower 48. */
const GEOID = 'g18us';

/** The logs as one job, with elevations by the geoid model and the stations' coordinates from the files beside them. */
export async function logJob(logs: SolvedLog[], { geoid: find, others = [], ...o }: LogJobOptions): Promise<string> {
  const all = o.all ?? logs;
  const names = new Set([...all.filter(isStation).flatMap(stationNames), ...all.flatMap((s) => s.ties.flatMap((t) => (t.cors ? [t.cors.id] : [])))]);
  const geoid = await find?.(GEOID).catch(() => undefined);
  return withTiles(geoid, (g) => logsToJxl(logs, { ...o, geoid: g, known: names.size ? knownMarks(names, others, g) : undefined }));
}
