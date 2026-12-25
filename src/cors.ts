// The stations of the NOAA CORS Network: some two thousand receivers across
// the country that log all day, every day, on known coordinates. A log
// measured from the nearest one is placed to centimeters where it is alone
// good to a foot or two.
//
// NOAA gives everything out through its public storage at Amazon (its own
// server stopped on November 1, 2026; https://geodesy.noaa.gov/CORS/data.shtml),
// and a page may read it without a server between:
//
// - coord/coord_20/: the stations' coordinates in ITRF2020 at 2020.00, and
//   how they move. One list has motions measured by the station itself, the
//   other motions from a model, for stations too new for that.
// - rinex/2026/100/1lsu/1lsu1000.26d.gz: a station's day (UTC), as compact
//   RINEX. It is there soon after the day ends.
// - rinex/2026/100/brdc1000.26n.gz: the GPS satellites' orbits of that day.
//
// All that is asked for is a station and a day. The log stays on the device.

import type { Ecef } from './gnss';

export interface CorsStation {
  /** Four letters: 1LSU. */
  id: string;
  /** The antenna's reference point, in ITRF2020 at 2020.00. */
  at: Ecef;
  /** Meters a year. */
  v: Ecef;
  /** Running now. Others may still have been on the day of the log. */
  running: boolean;
}

/** Where stations and their files come from. A file is undefined when there is none, and it throws when it couldn't be asked for. */
export interface CorsSource {
  stations: () => Promise<CorsStation[]>;
  file: (f: CorsFile) => Promise<Uint8Array | undefined>;
}

const HOST = 'https://noaa-cors-pds.s3.amazonaws.com';
const LISTS = ['itrf2020_xyz.comp.txt', 'itrf2020_xyz.htdp.txt'];

/** Read one of NOAA's lists of stations. */
export function parseStations(text: string): CorsStation[] {
  const out: CorsStation[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9]{4})\s+2020\.00((?:\s+-?[\d.]+){6})\s+(.*)$/i.exec(line);
    if (!m) continue;
    const [x, y, z, vx, vy, vz] = m[2].trim().split(/\s+/).map(Number);
    if (Math.hypot(x, y, z) < 6.2e6) continue;
    out.push({ id: m[1].toUpperCase(), at: [x, y, z], v: [vx / 1000, vy / 1000, vz / 1000], running: /\sOperational\s*$/.test(` ${m[3]}`) });
  }
  return out;
}

/** `at` carried along for some years: the ground moves by centimeters a year. */
export const carried = (at: Ecef, v: Ecef, years: number): Ecef => [at[0] + v[0] * years, at[1] + v[1] * years, at[2] + v[2] * years];

export interface CorsFile {
  folder: string;
  name: string;
}

/** The day a time in GPS seconds is in, counted from the start of its year. */
function dayOf(t: number): { year: number; day: string } {
  const at = Date.UTC(1980, 0, 6) + t * 1000;
  const year = new Date(at).getUTCFullYear();
  return { year, day: String(Math.floor((at - Date.UTC(year, 0, 1)) / 86_400_000) + 1).padStart(3, '0') };
}
const short = (year: number) => String(year % 100).padStart(2, '0');

/** A station's readings of the day `t` is in, one every 30 seconds. */
export function dayFile(id: string, t: number): CorsFile {
  const { year, day } = dayOf(t);
  const s = id.toLowerCase();
  return { folder: `rinex/${year}/${day}/${s}`, name: `${s}${day}0.${short(year)}d.gz` };
}

/** The GPS satellites' orbits of the day `t` is in. */
export function orbitsFile(t: number): CorsFile {
  const { year, day } = dayOf(t);
  return { folder: `rinex/${year}/${day}`, name: `brdc${day}0.${short(year)}n.gz` };
}

/** Enough for a day of readings over a slow line; past it the log is placed without. */
const PATIENCE = 60_000;

const ask = (path: string) => fetch(`${HOST}/${path}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(PATIENCE) });

let listed: Promise<CorsStation[]> | undefined;

/** NOAA's own storage. */
export const noaa: CorsSource = {
  stations() {
    listed ??= Promise.all(
      LISTS.map(async (name) => {
        const res = await ask(`coord/coord_20/${name}`);
        if (!res.ok) throw new Error(`NOAA's list of CORS stations couldn't be fetched (${res.status}).`);
        return parseStations(await res.text());
      }),
    ).then((lists) => lists.flat());
    listed.catch(() => (listed = undefined));
    return listed;
  },
  async file({ folder, name }) {
    const res = await ask(`${folder}/${name}`);
    if (res.status === 404 || res.status === 403) return undefined;
    if (!res.ok) throw new Error(`${name} couldn't be fetched from NOAA (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  },
};
