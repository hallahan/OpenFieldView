// GNSS logs dropped on the page or kept in a field book, taken together: each
// is read, positioned from its own readings, and tied to the logs of a
// station that ran all day beside it. What comes out is plain data, so a
// field book can keep it between visits, and the work can be done off the
// page's own thread (gnsswork.ts).

import { carried, type CorsFile, type CorsSource, type CorsStation, dayFile, orbitsFile } from './cors';
import { currentEpoch, toEcef, toGeodetic } from './datum';
import { type Ecef, type GnssLog, gpsToDate, type Orbit } from './gnss';
import { baseline, commonEpochs, pointPosition, type Position, roughPosition, orbitTable } from './gnsspos';
import { gunzip, isGzip } from './gzip';
import { readRinex, readRinexOrbits, rinexKind } from './rinex';
import { isT04, readT04 } from './t04';

/** Logs a position is worked out for, by name: Trimble's T04 and RINEX observation files, plain, compact (.26d, .crx) or packed (.gz). */
export const LOG_FILE = /^(?!.*_[a-z]n\.rnx(\.gz)?$).*\.(t04|(rnx|obs|crx|\d\d[od])(\.gz)?)$/i;
/** The satellites' orbits that go with a RINEX file: brdc1210.26n, or ..._MN.rnx. */
export const ORBIT_FILE = /(\.(nav|\d\d[nlcp])|_[a-z]n\.rnx)(\.gz)?$/i;
/** A log's name without its ending: p1231180 for p1231180.26d.gz. */
export const logTitle = (name: string) => name.replace(/\.gz$/i, '').replace(/\.[^.]*$/, '');
export const isGnssFile = (name: string) => LOG_FILE.test(name) || ORBIT_FILE.test(name);

/** What a log says of itself, without the readings. */
export type LogFacts = Omit<GnssLog, 'epochs' | 'orbits'>;

/** From a station's antenna to the log's, and how good that is. */
export interface TieTo {
  /** The station's log, by its id. */
  base: string;
  vector: Ecef;
  km: number;
  position: Position;
  /** A station of the NOAA CORS Network, its file fetched for this: `base` is that file's name, and the vector is from NOAA's coordinates for its antenna. */
  cors?: { id: string; at: Ecef };
}

export interface SolvedLog {
  /** Tells the file from others: its hash in a field book. */
  id: string;
  name: string;
  facts?: LogFacts;
  /** The antenna, from the log's own readings, in WGS84 at the time of the log. */
  alone?: Position;
  ties: TieTo[];
  /** Where the antenna was by the file, or by one epoch's code when the file doesn't say. */
  rough?: { at: Ecef; from: string };
  /** Why the file couldn't be read. */
  problem?: string;
  /** No orbits of its satellites were at hand. */
  noOrbits?: boolean;
  /** A CORS station's own log: its reference point by NOAA's coordinates, in WGS84 at the time of the log. */
  cors?: { id: string; at: Ecef };
  /** NOAA couldn't be reached, or didn't have the day yet: worth asking again from this time on, in milliseconds. */
  askAgain?: number;
}

export interface ReadLog {
  name: string;
  log?: GnssLog;
  orbits: Orbit[];
  problem?: string;
}

/** The pieces of the work, each a message a worker can take. */
export type Job =
  | { kind: 'read'; name: string; bytes: Uint8Array }
  | { kind: 'alone'; log: GnssLog; orbits: Orbit[] }
  | { kind: 'tie'; log: GnssLog; other: GnssLog; at: Ecef; orbits: Orbit[] };
export interface Answers {
  read: ReadLog;
  alone: { position?: Position; rough?: Ecef };
  tie: Position | undefined;
}
export type Run = <K extends Job['kind']>(job: Extract<Job, { kind: K }>) => Promise<Answers[K]>;

const latin1 = new TextDecoder('latin1');

export async function readLog(name: string, bytes: Uint8Array): Promise<ReadLog> {
  try {
    if (isGzip(bytes)) bytes = await gunzip(bytes);
    if (isT04(bytes)) {
      const log = readT04(bytes);
      return { name, log, orbits: log.orbits };
    }
    const kind = rinexKind(latin1.decode(bytes.subarray(0, 400)));
    if (kind === 'orbits') return { name, orbits: readRinexOrbits(latin1.decode(bytes)) };
    if (kind) return { name, log: readRinex(latin1.decode(bytes)), orbits: [] };
    return {
      name,
      orbits: [],
      problem: /\.t04$/i.test(name) ? "This T04 file isn't one OpenFieldView can read. Convert it to RINEX and add that." : "This isn't a RINEX file OpenFieldView can read.",
    };
  } catch (e) {
    return { name, orbits: [], problem: (e as Error).message };
  }
}

export async function doJob(job: Job): Promise<Answers[Job['kind']]> {
  switch (job.kind) {
    case 'read':
      return readLog(job.name, job.bytes);
    case 'alone':
      return { position: pointPosition(job.log, job.orbits), rough: job.log.approx ? undefined : roughPosition(job.log, orbitTable(job.orbits)) };
    case 'tie':
      return baseline(job.log, job.other, job.at, job.orbits);
  }
}

/** The work done right here, for tests and where there are no workers. */
export const inline: Run = (job) => doJob(job) as never;

/** Broadcast orbits are good for two hours either side, Galileo's for four. */
const ORBIT_REACH = 4 * 3600;
/** A station has to have run this long for its own position to be worth measuring from. */
const LONG = 4 * 3600;
/** A tie needs this many epochs in common, and no more distance than this: past it the air differs too much. */
const COMMON = 30;
const FAR = 80_000;
/** The nearest few stations are enough. */
const TIES = 2;
/** Stations stop, and are out now and then: how many are asked for a day before giving up, and how many days are read. */
const ASKED = 12;
const READ = 5;
/** A CORS station's file is named for the station, day and hour. */
export const DAILY = /^[a-z0-9]{4}\d{3}[a-x0-9]\./i;
/** The phase center of the usual choke ring antenna, above its reference point. */
export const CHOKE_RING = 0.05;
/** NOAA has nearly every station's day by then. */
const SETTLED = 3 * 86_400_000;

/** An adjustment that really found a position, rather than handing back where it started. */
const found = (p: Position | undefined): p is Position => !!p && p.epochs >= 3 && p.formal.across < 3;

export interface LogFile {
  id: string;
  name: string;
  bytes: () => Promise<Uint8Array>;
}

/** Do `work` on each, a few at a time: raw files are megabytes, and there can be a hundred. */
async function inTurn<T, R>(items: T[], work: (item: T, i: number) => Promise<R>, most = 8): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const one = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, one));
  return out;
}

/**
 * Read and position a set of logs together. `step` hears how far it is. With
 * `cors`, stations near a log are looked for there; `first` gets the positions
 * the files give by themselves, before that download.
 */
export async function solveLogs(
  files: LogFile[],
  run: Run = inline,
  step: (done: number, of: number) => void = () => {},
  cors?: CorsSource,
  first?: (solved: SolvedLog[]) => void,
): Promise<SolvedLog[]> {
  let done = 0;
  let of = files.length * 2;
  const tick = () => step(++done, of);
  const read = await inTurn(files, async (f) => {
    const r = await f.bytes().then(
      (bytes) => run<'read'>({ kind: 'read', name: f.name, bytes }),
      (e): ReadLog => ({ name: f.name, orbits: [], problem: (e as Error).message }),
    );
    tick();
    return { ...r, id: f.id };
  });
  // Every receiver hears the same orbits: one file's do for another's readings.
  const orbits = new Map<string, Orbit>();
  for (const r of read) for (const o of r.orbits) orbits.set(`${o.sat}${o.pair ?? ''}@${o.toe}`, o);
  const network = cors && new Network(cors, run);
  // On its way while the logs are worked on.
  void network?.stations();
  // A log without its orbits gets the day's from NOAA.
  if (network) {
    const bare = read.flatMap((r) => (r.log?.start && ![...orbits.values()].some((o) => Math.abs(o.toe - r.log!.start!) < ORBIT_REACH) ? [r.log] : []));
    for (const o of await network.orbits(bare)) orbits.set(`${o.sat}${o.pair ?? ''}@${o.toe}`, o);
  }
  const around = (log: GnssLog) => [...orbits.values()].filter((o) => o.toe > log.start! - ORBIT_REACH && o.toe < log.end! + ORBIT_REACH);

  const logs = read.filter((r) => r.log || r.problem);
  of = files.length + logs.length * (network ? 3 : 2);
  const solved = await inTurn(logs, async ({ id, name, log, problem }): Promise<SolvedLog> => {
    if (!log) {
      tick();
      return { id, name, ties: [], problem };
    }
    const { epochs: _, orbits: __, ...facts } = log;
    const near = around(log);
    const answer = near.length ? await run<'alone'>({ kind: 'alone', log: { ...log, orbits: [] }, orbits: near }) : {};
    tick();
    return {
      id,
      name,
      facts,
      alone: found(answer.position) ? answer.position : undefined,
      ties: [],
      rough: log.approx ? { at: log.approx.at, from: log.approx.from } : answer.rough && { at: answer.rough, from: "the satellites' codes alone" },
      ...(near.length ? {} : { noOrbits: true }),
    };
  });

  await inTurn(solved, async (s, i) => {
    const log = logs[i].log;
    if (log && s.alone && !moved(s)) {
      const stations = solved
        .flatMap((b, j) => (j !== i && b.alone && !moved(b) && canStation(b, s) ? [{ b, other: logs[j].log!, m: Math.hypot(...minus(b.alone.at, s.alone!.at)) }] : []))
        .filter(({ other, m }) => m < FAR && commonEpochs(log, other) >= COMMON)
        .sort((x, y) => x.m - y.m)
        .slice(0, TIES);
      for (const { b, other, m } of stations) {
        const within = other.epochs.filter((e) => e.t > log.start! - 60 && e.t < log.end! + 60);
        const position = await run<'tie'>({ kind: 'tie', log: { ...log, orbits: [] }, other: { ...other, epochs: within, orbits: [] }, at: b.alone!.at, orbits: around(log) });
        // A tie that disagrees with the log's own position by meters has gone wrong somewhere.
        if (found(position) && Math.hypot(...minus(position.at, s.alone.at)) < 10) s.ties.push({ base: b.id, vector: minus(position.at, b.alone!.at), km: m / 1000, position });
      }
    }
    tick();
  });
  if (!network) return solved;

  first?.(solved.map((s) => ({ ...s, ties: [...s.ties] })));
  for (const s of solved) s.cors = await network.itself(s);
  await inTurn(solved, async (s, i) => {
    const log = logs[i].log;
    // A station of the network among the files does as well as fetching one.
    if (log && s.alone && !moved(s) && !s.cors && !s.ties.some((t) => t.position.fixed && solved.some((b) => b.id === t.base && b.cors))) await network.tie(s, log, around(log));
    tick();
  });
  return solved;
}

/** The CORS Network, for one set of logs: its stations, and the days of them that were asked for. */
class Network {
  /** The last few days read. Logs of one day share stations. */
  private days = new Map<string, Promise<ReadLog | undefined>>();
  constructor(
    private from: CorsSource,
    private run: Run,
  ) {}

  stations = () => this.from.stations().catch(() => undefined);

  private read(file: CorsFile): Promise<ReadLog | undefined> {
    let p = this.days.get(file.name);
    if (!p) {
      p = this.from.file(file).then((bytes) => bytes && this.run<'read'>({ kind: 'read', name: file.name, bytes }));
      this.days.set(file.name, p);
      if (this.days.size > 8) this.days.delete(this.days.keys().next().value!);
    }
    return p;
  }

  async orbits(logs: GnssLog[]): Promise<Orbit[]> {
    const files = new Map(logs.flatMap((l) => [orbitsFile(l.start!), orbitsFile(l.end!)]).map((f) => [f.name, f]));
    const read = await inTurn([...files.values()], (f) => this.read(f).catch(() => undefined));
    return read.flatMap((r) => r?.orbits ?? []);
  }

  /** The station a log is of, when its name says so and its readings agree. */
  async itself(s: SolvedLog): Promise<SolvedLog['cors']> {
    const names = [s.facts?.marker, DAILY.test(s.name) ? s.name.slice(0, 4) : undefined].flatMap((n) => (n ? [n.trim().slice(0, 4).toUpperCase()] : []));
    if (!s.alone || !isStation(s) || !names.length) return undefined;
    const c = (await this.stations())?.find((x) => names.includes(x.id));
    const at = c && standing(c, s.facts!.start!);
    return at && Math.hypot(...minus(at, s.alone.at)) < 1.5 ? { id: c.id, at } : undefined;
  }

  /** Measure a log from the nearest stations that have its day. */
  async tie(s: SolvedLog, log: GnssLog, orbits: Orbit[]): Promise<void> {
    const later = (ms: number) => (s.askAgain = Math.max(s.askAgain ?? 0, ms));
    const stations = await this.stations();
    if (!stations) return void later(Date.now());
    const near = stations
      .map((c) => ({ c, m: Math.hypot(...minus(c.at, s.alone!.at)) }))
      .filter(({ m }) => m < FAR)
      .sort((a, b) => a.m - b.m)
      .slice(0, ASKED);
    let sure = 0;
    let days = 0;
    const ties: TieTo[] = [];
    const daysOf = (c: CorsStation) => [...new Map([dayFile(c.id, log.start!), dayFile(c.id, log.end!)].map((f) => [f.name, f])).values()];
    // The nearest are fetched together, and the others only as they are needed.
    for (const { c } of near.slice(0, TIES)) for (const f of daysOf(c)) this.read(f).catch(() => undefined);
    for (const { c, m } of near) {
      if (sure === TIES || days === READ) break;
      const files = daysOf(c);
      const read = await Promise.all(files.map((f) => this.read(f).catch(() => void later(Date.now()))));
      const others = read.flatMap((r) => (r?.log ? [r.log] : []));
      if (others.length) days++;
      // The aviation network's antennas are tall: NOAA's coordinates are of their foot, over a foot lower.
      if (!others.length || /WAAS/.test(others[0].antenna ?? '')) continue;
      const epochs = others.flatMap((o) => o.epochs).filter((e) => e.t > log.start! - 60 && e.t < log.end! + 60);
      const other: GnssLog = { ...others[0], epochs, orbits: [] };
      if (commonEpochs(log, other) < COMMON / 2) continue;
      const at = standing(c, log.start!);
      const g = toGeodetic(...at);
      const antenna = toEcef(g.lat, g.lon, g.height + CHOKE_RING);
      const position = await this.run<'tie'>({ kind: 'tie', log: { ...log, orbits: [] }, other, at: antenna, orbits });
      if (!found(position) || Math.hypot(...minus(position.at, s.alone!.at)) > 10) continue;
      ties.push({ base: files[0].name, vector: minus(position.at, antenna), km: m / 1000, position, cors: { id: c.id, at: antenna } });
      if (position.fixed) sure++;
    }
    // Whole counts first, and then the nearest.
    ties.sort((a, b) => Number(!!b.position.fixed) - Number(!!a.position.fixed));
    s.ties.push(...ties.slice(0, TIES));
    if (ties.length) delete s.askAgain;
    else if (near.length) {
      const settled = gpsToDate(log.end!).getTime() + SETTLED;
      if (settled > Date.now()) later(Date.now() + 6 * 3_600_000);
    }
  }
}

/** A station's reference point at a time: the ground moves by centimeters a year. */
const standing = (c: CorsStation, t: number): Ecef => carried(c.at, c.v, currentEpoch(gpsToDate(t)) - 2020);

export const minus = (a: Ecef, b: Ecef): Ecef => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lasted = (s: SolvedLog) => (s.facts?.end ?? 0) - (s.facts?.start ?? 0);
/** A log long enough that the station's own position is good. */
export const isStation = (s: SolvedLog) => lasted(s) >= LONG;
/** Whether `b` ran long enough, at the time of `s`, to measure it from. */
export const canStation = (b: SolvedLog, s: SolvedLog) =>
  isStation(b) && !!s.facts && lasted(s) * 2 < lasted(b) && b.facts!.start! < s.facts.end! && b.facts!.end! > s.facts.start!;
/** Most of the log doesn't agree with one place: the receiver was carried or driven. */
export const moved = (s: SolvedLog) => !!s.alone && s.alone.epochs < s.alone.offered * 0.6;

// ------------------------------------------------------------- kept in a field book

/**
 * The file a field book keeps its logs' positions in. Its owner's page works
 * them out once and saves them, so nobody else has to fetch the raw logs,
 * megabytes each, to see where they were observed.
 */
export const BOOK_POSITIONS = 'GNSS positions.json';
/** Raised when the arithmetic gets better, so a book's logs are worked out afresh. */
const VERSION = 2;

export interface Kept {
  /** Hashes of the files taken together, orbits included. */
  files: string[];
  logs: SolvedLog[];
}

export function serializePositions(kept: Kept): string {
  return JSON.stringify({
    openfieldview: 'gnss positions',
    version: VERSION,
    about: "Where this field book's GNSS logs were observed, worked out by OpenFieldView from the logs. Positions are earth-centered meters, WGS84 at the time of each log, of the antenna's phase center.",
    ...kept,
  });
}

/** Read the file back; empty for one that isn't it, or was made by earlier arithmetic. */
export function parsePositions(text: string): Kept {
  try {
    const d = JSON.parse(text) as Kept & { openfieldview?: string; version?: number };
    if (d.openfieldview === 'gnss positions' && d.version === VERSION && Array.isArray(d.files) && Array.isArray(d.logs)) return { files: d.files, logs: d.logs };
  } catch {
    // Not JSON: worked out again.
  }
  return { files: [], logs: [] };
}

/** Logs that NOAA had no answer for when they were worked out, and may have now. */
export const waiting = (kept: Kept, now = Date.now()): Set<string> => new Set(kept.logs.flatMap((l) => (l.askAgain !== undefined && l.askAgain <= now ? [l.id] : [])));

/**
 * What still has to be read when `files` is what there is now and `kept` what
 * was worked out before. The logs in `again` are worked out anew. `first` gets
 * what is known before the stations of the CORS Network are fetched, once.
 */
export async function solveMore(
  files: LogFile[],
  kept: Kept,
  work: (files: LogFile[], first?: (solved: SolvedLog[]) => void) => Promise<SolvedLog[]>,
  again = new Set<string>(),
  first?: (soFar: Kept) => void,
): Promise<Kept> {
  const here = new Set(files.map((f) => f.id));
  const before = kept.logs.filter((l) => here.has(l.id) && !again.has(l.id));
  const fresh = files.filter((f) => !kept.files.includes(f.id) || again.has(f.id));
  const all = { files: files.map((f) => f.id) };
  if (!fresh.length) return { ...all, logs: before };
  let told = !first;
  const solve = (some: LogFile[]) =>
    work(some, (solved) => {
      if (told) return;
      told = true;
      first!({ ...all, logs: [...before, ...solved.filter((s) => !before.some((b) => b.id === s.id))] });
    });
  if (!before.length) return { ...all, logs: await solve(files) };
  // One worked out again still goes with the orbits beside it.
  const logs = await solve([...fresh, ...files.filter((f) => again.size && ORBIT_FILE.test(f.name) && !fresh.includes(f))]);
  // A new station, or new orbits, can place the logs already there better.
  if (fresh.some((f) => ORBIT_FILE.test(f.name)) || logs.some(isStation)) return { ...all, logs: await solve(files) };
  // And a station already there can place the new ones.
  const stations = new Set(before.filter((b) => logs.some((s) => canStation(b, s))).map((b) => b.id));
  const placed = stations.size ? (await solve([...fresh, ...files.filter((f) => stations.has(f.id))])).filter((l) => !stations.has(l.id)) : logs;
  return { ...all, logs: [...before, ...placed] };
}
