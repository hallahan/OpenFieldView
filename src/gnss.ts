// What a GNSS receiver logged: readings of code and phase, epoch by epoch, and
// the satellites' broadcast orbits. T04 (src/t04.ts) and RINEX (src/rinex.ts)
// are both read into this; src/gnsspos.ts works out where the antenna was.

/** One signal of one satellite at one epoch. */
export interface Signal {
  /** Pseudorange, meters. */
  code?: number;
  /** Carrier phase, cycles. */
  phase?: number;
  /** The receiver says the phase may have lost count since the epoch before. */
  slip?: boolean;
}

export interface SatReadings {
  /** RINEX name: G05, E12, C33. */
  sat: string;
  /** By RINEX 3 band and attribute: 1C, 2W, 5X. */
  signals: Record<string, Signal>;
}

export interface GnssEpoch {
  /** GPS time, seconds since 1980-01-06. */
  t: number;
  sats: SatReadings[];
}

/** A broadcast orbit and clock (GPS, Galileo and BeiDou). Angles in radians; times in GPS seconds since 1980-01-06. */
export interface Orbit {
  sat: string;
  toc: number;
  af0: number;
  af1: number;
  af2: number;
  toe: number;
  crs: number;
  dn: number;
  m0: number;
  cuc: number;
  e: number;
  cus: number;
  sqrtA: number;
  cic: number;
  omega0: number;
  cis: number;
  i0: number;
  crc: number;
  omega: number;
  omegaDot: number;
  idot: number;
  /** Delay between the clock's signals, seconds: GPS TGD, BeiDou TGD1. Zero for Galileo, whose clock is for the pair used. */
  tgd: number;
  /** For Galileo, which pair the clock is for: E1 with E5a (F/NAV) or with E5b (I/NAV). */
  pair?: '5' | '7';
  healthy: boolean;
}

/** Cartesian, earth-fixed, meters. */
export type Ecef = [number, number, number];

export interface GnssLog {
  format: 'T04' | 'RINEX';
  /** The mark's name, when the file says. */
  marker?: string;
  receiver?: string;
  serial?: string;
  antenna?: string;
  /** From the mark up to the antenna reference point, meters. Undefined when none was given. */
  antennaHeight?: number;
  /** From the antenna reference point up to the phase center, meters, when the file says. */
  phaseCenter?: number;
  /** Where the file says the antenna or mark was. */
  approx?: { at: Ecef; of: 'antenna' | 'mark'; from: string };
  /** Seconds between the epochs as logged. */
  interval?: number;
  /** Epochs as logged; `epochs` holds fewer when they were close together. */
  count: number;
  start?: number;
  end?: number;
  /** Readings, thinned to one every 15 seconds or so. */
  epochs: GnssEpoch[];
  orbits: Orbit[];
  /** The file ends in the middle of something. */
  cut?: boolean;
  /** The base an RTK receiver was using, as the log names it. */
  base?: string;
}

/** Logs are thinned to this many seconds between epochs: closer ones add nothing to a position. */
export const THIN = 15;

/** Whether to keep an epoch when thinning. RINEX and T04 times can sit a hair off the whole second. */
export function keepEpoch(t: number): boolean {
  const r = Math.abs(t - Math.round(t / THIN) * THIN);
  return r < 0.02;
}

const GPS_START = Date.UTC(1980, 0, 6) / 1000;
export const WEEK = 604_800;

/** Leap seconds between GPS time and UTC. The last one was added at the start of 2017. */
const LEAPS: [number, number][] = [
  [Date.UTC(2017, 0, 1) / 1000, 18],
  [Date.UTC(2015, 6, 1) / 1000, 17],
  [Date.UTC(2012, 6, 1) / 1000, 16],
  [Date.UTC(2009, 0, 1) / 1000, 15],
  [Date.UTC(2006, 0, 1) / 1000, 14],
  [Date.UTC(1999, 0, 1) / 1000, 13],
];

/** GPS seconds to a UTC date. */
export function gpsToDate(t: number): Date {
  const s = t + GPS_START;
  const leap = LEAPS.find(([from, n]) => s - n >= from)?.[1] ?? 0;
  return new Date((s - leap) * 1000);
}

/** A calendar time that is already GPS time, as RINEX writes it, to GPS seconds. */
export function gpsSeconds(year: number, month: number, day: number, hour: number, minute: number, second: number): number {
  return Date.UTC(year, month - 1, day, hour, minute) / 1000 - GPS_START + second;
}
