// A job written as a Carlson SurvCE raw data file: the same measurements a
// Trimble job file would hold, as a log of what the collector did. The
// layout follows the sample files Carlson's users publish; the reader it
// has to satisfy is src/rw5.ts.
//
// Everything is in US survey feet but the ellipsoid heights and vectors,
// which SurvCE keeps in meters.

import { FT, combinedScale, type Grid3 } from './geo.ts';
import { SIMULATED } from './book.ts';
import type { Instrument, Job, Reading, Receiver } from './job.ts';

export const CARLSON = {
  brx7: (serial: string): Receiver => ({ type: 'BRx7', serial, firmware: '1.5.3', antennaType: 'BRx7 Internal', antennaNumber: '', apc: 0.0964, tilt: 'imu' }),
  crx2: (serial: string): Instrument => ({ model: 'CRx2', serial, firmware: '3.01', name: 'CRx2', angle: 2 / 3600, edm: 0.001, ppm: 1.5 }),
};

export interface Rw5Settings {
  /** SurvCE version: 6.12. */
  version?: string;
  /** What the collector calls the coordinate system: USA/NAD83(2011)/Alaska Zone 4. */
  system: string;
  /** Where the job's one scale factor is worked out: the middle of the work, meters. */
  at: Grid3;
  /** The geoid file on the collector. */
  geoid: string;
  /** Radio or network the corrections come over. */
  link?: string;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Degrees as Carlson writes them: DDD.MMSS and as many decimals of a second as asked for. */
export function packed(deg: number, places: number): string {
  const unit = 10 ** places;
  let s = Math.round(Math.abs(deg) * 3600 * unit);
  const d = Math.floor(s / (3600 * unit));
  s -= d * 3600 * unit;
  const m = Math.floor(s / (60 * unit));
  s -= m * 60 * unit;
  return `${deg < 0 && (d || m || s) ? '-' : ''}${d}.${pad(m)}${String(s).padStart(2 + places, '0')}`;
}
/** A direction, which 360 degrees takes back to nothing. */
const circle = (deg: number) => {
  const text = packed(((deg % 360) + 360) % 360, 1);
  return text.startsWith('360.') ? '0.00000' : text;
};

const feet = (m: number, places = 4) => (m / FT).toFixed(places);
const day = (t: string) => `${t.slice(5, 7)}-${t.slice(8, 10)}-${t.slice(0, 4)}`;

/** The scale factor in the file: grid distance over ground distance in the middle of the work. */
export function rw5Scale(job: Job, at: Grid3): number {
  const g = combinedScale(job.zone, at.n, at.e, at.z);
  return Number(g.toFixed(8));
}

export function toRw5(job: Job, o: Rw5Settings): string {
  const out: string[] = [];
  const geoidAt = job.opts.geoidN;
  const events = job.log;
  const started = job.opts.created;
  // Ellipsoid height decides the scale to sea level.
  const gps = events.find((e) => e.kind === 'base' || e.kind === 'gps');
  const n = gps && 'geo' in gps ? geoidAt(gps.geo.lat, gps.geo.lon) : 0;
  const scale = rw5Scale(job, { ...o.at, z: o.at.z + n });
  out.push(
    `JB,NM${job.opts.name},DT${day(started)},TM${started.slice(11)}`,
    `MO,AD0,UN2,SF${scale.toFixed(8)},EC1,EO0.0,AU0`,
    `--${SIMULATED}`,
    `--SurvCE Version ${o.version ?? '6.12'}`,
    '--CRD: Alphanumeric',
    `--${o.system}`,
    '--Localization File: None',
    `--Geoid Separation File: \\SurvCE\\Data\\${o.geoid}`,
    `--Grid Adjustment Factor: ${scale.toFixed(8)}`,
    '--Scale Point not used',
  );
  const equipment = (what: string, serial: string) => out.push(`--Equipment: Carlson ${what} SN:${serial}`);
  let rod = '';
  /** The rod height, written when it changes. */
  const hr = (height: number, entered?: number) => {
    const text = feet(height, 4);
    if (text === rod) return;
    rod = text;
    if (entered !== undefined) out.push(`--Entered HR: ${feet(entered)}, Vertical`);
    out.push(`LS,HR${text}`);
  };
  /** Points already on file: a second look at one is stored under a name of its own. */
  const looks = new Map<string, number>();
  const xyz = (p: Grid3) => `N ${feet(p.n)},E ${feet(p.e)},EL${feet(p.z)}`;
  const read = (r: Reading) => `AR${circle(r.right)},ZE${packed(r.zenith, 1)},SD${feet(r.slope)}`;
  const note = (text?: string) => {
    for (const line of (text ?? '').split('\n')) if (line) out.push(`--${line}`);
  };
  /** The station the instrument is on. */
  let on = '';

  for (const [i, e] of events.entries()) {
    switch (e.kind) {
      case 'note':
        note(e.text);
        break;
      case 'point':
        out.push(`SP,PN${e.name},${xyz(e.pos)},--${e.code}`);
        break;
      case 'base':
        equipment(e.base.type, e.base.serial);
        out.push(
          '--Base Configuration by Entering Lat/Lon',
          `--DT${day(e.time)}`,
          `--TM${e.time.slice(11)}`,
          `--Base Rod Hgt: ${feet(e.height, 3)}`,
          `--Antenna Type: [${e.base.type.toUpperCase()}],RA0.0715m,SHMP0.0410m,L1${e.base.apc.toFixed(4)}m,L2${(e.base.apc - 0.0031).toFixed(4)}m,--Carlson ${e.base.antennaType}`,
          `BP,PN${e.name},LA${packed(e.geo.lat, 8)},LN${packed(e.geo.lon, 8)},EL${e.geo.h.toFixed(4)},AG${e.height.toFixed(3)},PA${e.base.apc.toFixed(3)},--${e.code}`,
        );
        equipment(e.rover.type, e.rover.serial);
        out.push(`--RTK Method: RTCM V3.2 MSM, Device: ${o.link ?? 'Internal UHF'}`);
        rod = '';
        break;
      case 'gps': {
        hr(e.pole + e.antenna, e.pole);
        const again = e.check ? (looks.get(e.name) ?? 0) + 1 : 0;
        if (again) looks.set(e.name, again);
        const name = again ? `${e.name}CK${again}` : e.name;
        const code = again ? `${e.code} CHK` : e.code;
        const [vxx, vxy, vxz, vyy, vyz, vzz] = e.vcv;
        const t = e.time;
        out.push(
          `GPS,PN${name},LA${packed(e.geo.lat, 8)},LN${packed(e.geo.lon, 8)},EL${e.geo.h.toFixed(6)},--${code}`,
          `--GS,PN${name},${xyz(e.pos)},--${code}`,
          `G0,${t.slice(5, 7)}/${t.slice(8, 10)}/${t.slice(0, 4)} ${t.slice(11)},${e.epochs > 1 ? '(Average) - ' : ''}Base ID read at rover: 0001`,
          `G1,BP${e.base},PN${name},DX${e.vector[0].toFixed(4)},DY${e.vector[1].toFixed(4)},DZ${e.vector[2].toFixed(4)}`,
          `G2,VX${vxx.toFixed(8)},VY${vyy.toFixed(8)},VZ${vzz.toFixed(8)}`,
          `G3,XY${vxy.toFixed(8)},XZ${vxz.toFixed(8)},YZ${vyz.toFixed(8)}`,
          `--GT,PN${name},SW${e.start.week},ST${e.start.seconds * 1000},EW${e.end.week},ET${e.end.seconds * 1000}`,
          ...(e.epochs > 1 ? [`--Valid Readings: ${e.epochs} of ${e.epochs}`, `--Fixed Readings: ${e.epochs} of ${e.epochs}`] : []),
          `--HRMS:${e.h.toFixed(3)}, VRMS:${e.v.toFixed(3)}, STATUS:FIXED, SATS:${e.satellites}, PDOP:${e.pdop.toFixed(3)}, HDOP:${e.hdop.toFixed(3)}, VDOP:${e.vdop.toFixed(3)}`,
        );
        note(e.note);
        break;
      }
      case 'instrument':
        equipment(e.instrument.model, e.instrument.serial);
        out.push(`--Temp:${((e.temperature * 9) / 5 + 32).toFixed(1)} F, Press:${(e.pressure / 33.8639).toFixed(2)} inHg`);
        break;
      case 'setup': {
        // The rod height on file with the setup is the one the first pointing uses.
        const next = events.slice(i + 1).find((x) => x.kind === 'shot' || x.kind === 'sets');
        const first = next?.kind === 'shot' ? next.reading : next?.kind === 'sets' ? next.readings[0].reading : undefined;
        rod = feet(first?.height ?? 0, 4);
        on = e.station.name;
        out.push(`OC,OP${on},${xyz(e.station)},--${e.station.code}`, `LS,HI${feet(e.hi, 4)},HR${rod}`, `BK,OP${on},BP${e.backsight},BS${circle(e.azimuth)},BC0.0000`);
        break;
      }
      case 'shot': {
        hr(e.reading.height);
        out.push(`SS,OP${on},FP${e.name},${read(e.reading)},--${e.code}${e.check ? ' CHK' : ''}`);
        note(e.note);
        break;
      }
      case 'sets':
        for (const r of e.readings) {
          hr(r.reading.height);
          out.push(`${r.role},OP${on},FP${r.name},${read(r.reading)},--${r.code}`);
        }
        break;
    }
  }
  return `${out.join('\r\n')}\r\n`;
}
