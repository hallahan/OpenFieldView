// Reader for Trimble T04 files: the raw GNSS log of an R12, R12i or R980
// receiver, unpacked and decoded in the browser. The format isn't published;
// docs/t04-format.md says how this one was worked out and checked.
//
// The file is a list of packed blocks (bzip2 or zstd). Unpacked, it is one
// stream of records: satellite orbits and text settings in Trimble's older
// fixed layouts, and the measurements in Avro, with the description of each
// record in the file itself, and values kept as differences from the epochs
// before.

import { Decompress } from 'fzstd';
import { bunzip2 } from './bunzip2';
import { toEcef } from './datum';
import { type GnssEpoch, type GnssLog, keepEpoch, type Orbit, type SatReadings, type Signal, THIN, WEEK } from './gnss';

export class T04ParseError extends Error {}

const ascii = new TextDecoder('latin1');

const BZIP2 = 0x425a68;
const ZSTD = 0x28b52f;

/** A T04 by its contents: a small header, then blocks that are bzip2 or zstd. */
export function isT04(bytes: Uint8Array): boolean {
  if (bytes.length < 32) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = 4 + v.getUint32(0);
  if (at < 8 || at > 256 || at + 8 > bytes.length) return false;
  const kind = bytes[at];
  const magic = v.getUint32(at + 4) >>> 8;
  return (kind === 5 && magic === BZIP2) || (kind === 8 && magic === ZSTD);
}

/** The blocks, unpacked and joined. A file cut short gives what its whole blocks hold. */
export function unpackT04(bytes: Uint8Array): { data: Uint8Array; cut: boolean } {
  if (!isT04(bytes)) throw new T04ParseError("This isn't a Trimble T04 file this app can read.");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [];
  let cut = false;
  let p = 4 + v.getUint32(0);
  while (p + 4 <= bytes.length) {
    const size = v.getUint32(p) & 0xffffff;
    if (p + 4 + size > bytes.length) {
      cut = true;
      break;
    }
    const block = bytes.subarray(p + 4, p + 4 + size);
    const magic = size >= 4 ? v.getUint32(p + 4) >>> 8 : 0;
    if (magic === BZIP2) parts.push(bunzip2(block));
    else if (magic === ZSTD) new Decompress((chunk) => parts.push(chunk)).push(block, true);
    else parts.push(block);
    p += 4 + size;
  }
  const data = new Uint8Array(parts.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of parts) {
    data.set(a, o);
    o += a.length;
  }
  return { data, cut };
}

/** Avro types, as the descriptions in the file use them. */
type AvroType = string | AvroType[] | { type: AvroType; name?: string; items?: AvroType; fields?: { name: string; type: AvroType }[] };
type AvroValue = number | boolean | null | Uint8Array | AvroValue[] | { [name: string]: AvroValue };

class Avro {
  private p = 0;
  private view: DataView;
  private bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  long(): number {
    let r = 0;
    let m = 1;
    let c: number;
    do {
      c = this.bytes[this.p++];
      if (c === undefined) throw new T04ParseError('A record of this T04 file stops early.');
      r += (c & 127) * m;
      m *= 128;
    } while (c & 128);
    return r % 2 ? -(r + 1) / 2 : r / 2;
  }

  value(type: AvroType): AvroValue {
    if (Array.isArray(type)) return this.value(type[this.long()]);
    if (typeof type === 'object') {
      if (type.type === 'array') {
        const out: AvroValue[] = [];
        for (let n = this.long(); n; n = this.long()) {
          if (n < 0) {
            n = -n;
            this.long();
          }
          while (n--) out.push(type.items === 'long' ? this.long() : this.value(type.items!));
        }
        return out;
      }
      if (type.type === 'record') {
        const out: { [name: string]: AvroValue } = {};
        for (const f of type.fields!) out[f.name] = this.value(f.type);
        return out;
      }
      return this.value(type.type);
    }
    switch (type) {
      case 'long':
      case 'int':
        return this.long();
      case 'double':
        this.p += 8;
        return this.view.getFloat64(this.p - 8, true);
      case 'float':
        this.p += 4;
        return this.view.getFloat32(this.p - 4, true);
      case 'boolean':
        return this.bytes[this.p++] !== 0;
      case 'null':
        return null;
      case 'bytes':
      case 'string': {
        const n = this.long();
        this.p += n;
        return this.bytes.subarray(this.p - n, this.p);
      }
    }
    throw new T04ParseError(`This T04 file has a kind of value this app doesn't know: ${type}.`);
  }
}

/** Fields that change steadily: stored as differences from the line through the two epochs before. */
const STEADY = new Set(['epoch__receiveTime', 'clock__clkOffset', 'clock__steerClkOffsetM', 'sv__meas__phase']);

type Raw = Record<string, number | number[]>;

/** Rebuilds the measurement records, which come as differences. */
class Measurements {
  private fields: { name: string; type: AvroType }[] = [];
  private schema: AvroType = '';
  private last: Raw = {};
  private last2: Raw = {};
  private n = 0;

  describe(text: string) {
    this.schema = JSON.parse(text) as AvroType;
    this.fields = (this.schema as { fields: { name: string; type: AvroType }[] }).fields;
  }

  restart() {
    this.last = {};
    this.last2 = {};
    this.n = 0;
  }

  next(body: Uint8Array): Raw | undefined {
    if (!this.fields.length) return undefined;
    const got = new Avro(body).value(this.schema) as Raw;
    const out: Raw = {};
    let signals = 0;
    for (const { name } of this.fields) {
      const d = got[name];
      const a = this.last[name];
      const steady = this.n > 1 && STEADY.has(name);
      if (!Array.isArray(d)) {
        const x = (a as number) ?? 0;
        out[name] = d + x + (steady ? x - ((this.last2[name] as number) ?? 0) : 0);
        continue;
      }
      // How many there are of a thing: clocks, satellites, or signals of all satellites.
      const size = name.startsWith('clock__system') ? out._Na : name.startsWith('sv__meas__') ? signals : out._Nb;
      const x = a as number[] | undefined;
      const y = this.last2[name] as number[] | undefined;
      const r = new Array<number>(size as number);
      for (let i = 0; i < r.length; i++) {
        const u = x?.[i] ?? 0;
        r[i] = (d[i] ?? 0) + u + (steady ? u - (y?.[i] ?? 0) : 0);
      }
      out[name] = r;
      if (name === '_Nb_Na') signals = r.reduce((s, v) => s + v, 0);
    }
    this.last2 = this.last;
    this.last = out;
    this.n++;
    return out;
  }
}

const C = 299_792_458;

/** Satellite system, band and tracking, to RINEX's name for the signal and its frequency in MHz. */
const SIGNALS: Record<string, [name: string, mhz: number]> = {
  '0/0/0': ['1C', 1575.42],
  '0/1/5': ['2X', 1227.6],
  '0/1/2': ['2W', 1227.6],
  '0/2/8': ['5X', 1176.45],
  '3/0/23': ['1X', 1575.42],
  '3/2/11': ['5X', 1176.45],
  '3/3/11': ['7X', 1207.14],
  '3/4/14': ['8X', 1191.795],
  '10/6/26': ['2I', 1561.098],
  '10/7/29': ['6I', 1268.52],
  '10/3/28': ['7I', 1207.14],
};
const SYSTEMS: Record<number, string> = { 0: 'G', 3: 'E', 10: 'C' };

const satName = (system: string, n: number) => system + String(n).padStart(2, '0');

/** The readings of an epoch. `slips` holds each signal's count of slips at the last epoch kept. */
function readEpoch(m: Raw, slips: Map<string, number>, t: number): GnssEpoch {
  const list = (name: string) => m[name] as number[];
  const ids = list('sv__svId');
  const systems = list('sv__rt_sattype');
  const counts = list('_Nb_Na');
  const blocks = list('sv__meas__blockType');
  const tracks = list('sv__meas__trackType');
  const ranges = list('sv__meas__range');
  const phases = list('sv__meas__phase');
  const slipCounts = list('sv__meas__slipCount');
  const sats: SatReadings[] = [];
  let k = 0;
  for (let i = 0; i < ids.length; i++) {
    const system = SYSTEMS[systems[i]];
    const signals: Record<string, Signal> = {};
    for (let j = 0; j < counts[i]; j++, k++) {
      const known = system && SIGNALS[`${systems[i]}/${blocks[k]}/${tracks[k]}`];
      if (!known) continue;
      const [name, mhz] = known;
      const phase = -phases[k] / 32768;
      const key = satName(system, ids[i]) + name;
      const before = slips.get(key);
      slips.set(key, slipCounts[k]);
      signals[name] = {
        code: (C / (mhz * 1e6)) * phase + ranges[k] / 128,
        phase,
        slip: before !== undefined && before !== slipCounts[k],
      };
    }
    if (system && Object.keys(signals).length) sats.push({ sat: satName(system, ids[i]), signals });
  }
  return { t, sats };
}

/** A time of week near another moment: orbits can be for the week after they were sent. */
function nearWeek(week: number, seconds: number, sent: number): number {
  const t = week * WEEK + seconds;
  const now = week * WEEK + sent;
  return t - now > WEEK / 2 ? t - WEEK : now - t > WEEK / 2 ? t + WEEK : t;
}

const PI = Math.PI;

/** GPS broadcast orbit: record 0x15. Angles are in half circles. */
function gpsOrbit(r: DataView): Orbit {
  const f = (o: number) => r.getFloat64(o);
  const week = r.getUint16(3);
  const sent = r.getInt32(9);
  return {
    sat: satName('G', r.getUint8(2)),
    toc: nearWeek(week, r.getInt32(13), sent),
    toe: nearWeek(week, r.getInt32(17), sent),
    tgd: f(21),
    af2: f(29),
    af1: f(37),
    af0: f(45),
    ...kepler(r, 53),
    healthy: true,
  };
}

/** The orbit's 15 numbers, in the order every system's record has them. */
function kepler(r: DataView, o: number) {
  const f = (i: number) => r.getFloat64(o + 8 * i);
  return {
    crs: f(0),
    dn: f(1) * PI,
    m0: f(2) * PI,
    cuc: f(3) * PI,
    e: f(4),
    cus: f(5) * PI,
    sqrtA: f(6),
    cic: f(7) * PI,
    omega0: f(8) * PI,
    cis: f(9) * PI,
    i0: f(10) * PI,
    crc: f(11),
    omega: f(12) * PI,
    omegaDot: f(13) * PI,
    idot: f(14) * PI,
  };
}

/** Galileo: record 0x1c 0x04. */
function galileoOrbit(r: DataView): Orbit {
  const week = r.getUint16(5);
  const sent = r.getInt32(7);
  return {
    sat: satName('E', r.getUint8(3)),
    toe: nearWeek(week, r.getInt32(13), sent),
    toc: nearWeek(week, r.getInt32(140), sent),
    ...kepler(r, 17),
    af0: r.getFloat64(144),
    af1: r.getFloat64(152),
    af2: r.getFloat64(160),
    tgd: 0,
    pair: r.getUint8(176) === 2 ? '5' : '7',
    healthy: r.getUint16(138) === 0,
  };
}

/** BeiDou's older signals: record 0x1c 0x0b. Its times are already GPS time. */
function beidouOrbit(r: DataView): Orbit {
  const week = r.getUint16(5);
  const sent = r.getInt32(11);
  return {
    sat: satName('C', r.getUint8(3)),
    toc: nearWeek(week, r.getInt32(15), sent),
    toe: nearWeek(week, r.getInt32(19), sent),
    tgd: r.getFloat64(23),
    af2: r.getFloat64(31),
    af1: r.getFloat64(39),
    af0: r.getFloat64(47),
    ...kepler(r, 55),
    healthy: true,
  };
}

/** Read a T04 file. */
export function readT04(bytes: Uint8Array): GnssLog {
  const { data, cut } = unpackT04(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const measurements = new Measurements();
  const slips = new Map<string, number>();
  const settings = new Map<string, string>();
  const orbits = new Map<string, Orbit>();
  const epochs: GnssEpoch[] = [];
  const parts = new Map<number, Uint8Array[]>();
  const steps: number[] = [];
  let count = 0;
  let start: number | undefined;
  let end: number | undefined;
  let place: GnssLog['approx'];

  const avro = (id: number, isData: boolean, body: Uint8Array) => {
    if (id === 1 && !isData) return measurements.restart();
    if (id !== 19) return;
    if (!isData) {
      const text = ascii.decode(body).replace(/\0+$/, '');
      if (text.length > 8) measurements.describe(text);
      return;
    }
    const m = measurements.next(body);
    if (!m) return;
    const t = (m.epoch__weekNum as number) * WEEK + (m.epoch__receiveTime as number) / 1000;
    if (count++) steps.push(t - end!);
    start ??= t;
    end = t;
    if (!epochs.length || keepEpoch(t) || t - epochs[epochs.length - 1].t >= THIN) epochs.push(readEpoch(m, slips, t));
  };

  let p = 0;
  while (p + 2 < data.length) {
    let size = data[p];
    const type = data[p + 1];
    if (type === 0x23) size |= (data[p + 2] & 15) << 8;
    if (size < 2 || p + size > data.length) break;
    const r = data.subarray(p, p + size);
    if (type === 0x23) {
      let q = 3;
      let id = 0;
      let shift = 0;
      do {
        id |= (r[q] & 127) << shift;
        shift += 7;
      } while (r[q++] & 128);
      const isData = r[q++] !== 0;
      const body = r.subarray(q);
      const key = id * 2 + (isData ? 1 : 0);
      // Long records come in parts: 0 is a whole one, then first, middle and last.
      const part = r[2] >> 4;
      if (part === 0) avro(id, isData, body);
      else if (part === 1) parts.set(key, [body]);
      else {
        const held = parts.get(key);
        held?.push(body);
        if (part === 3 && held) {
          parts.delete(key);
          const whole = new Uint8Array(held.reduce((n, a) => n + a.length, 0));
          let o = 0;
          for (const a of held) {
            whole.set(a, o);
            o += a.length;
          }
          avro(id, isData, whole);
        }
      }
    } else if (type === 0x10 && r[2] === 0xc7) {
      const text = ascii.decode(r.subarray(3)).replace(/\0/g, '');
      const colon = text.indexOf(':');
      if (colon > 0) settings.set(text.slice(0, colon), text.slice(colon + 1).trim());
    } else {
      const at = new DataView(view.buffer, view.byteOffset + p, size);
      let orbit: Orbit | undefined;
      if (type === 0x15 && size === 187) orbit = gpsOrbit(at);
      else if (type === 0x1c && r[2] === 0x04 && size >= 186) orbit = galileoOrbit(at);
      else if (type === 0x1c && r[2] === 0x0b && size >= 175) orbit = beidouOrbit(at);
      else if (type === 0x21 && r[2] === 0x1f && size >= 27) {
        const [lat, lon, h] = [at.getFloat64(3), at.getFloat64(11), at.getFloat64(19)];
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) place = { at: toEcef(lat, lon, h), of: 'antenna', from: 'the receiver' };
      }
      if (orbit) orbits.set(`${orbit.sat}${orbit.pair ?? ''}@${orbit.toe}`, orbit);
    }
    p += size;
  }
  if (!count) throw new T04ParseError('This T04 file has no satellite measurements this app can read.');

  // "173,TRIMBLE R12,serial number"
  const [, model, serial] = (settings.get('ReceiverId') ?? '').split(',');
  const height = Number(settings.get('AntennaArpHeight') || NaN);
  const center = Number(settings.get('AntennaApcHeight') || NaN);
  steps.sort((a, b) => a - b);
  return {
    format: 'T04',
    receiver: model?.replace(/^TRIMBLE /, 'Trimble ') || undefined,
    serial: serial || undefined,
    // With no height entered, the log gives the phase center as zero and the reference point below it.
    antennaHeight: Number.isFinite(height) && center !== 0 ? height : undefined,
    phaseCenter: Number.isFinite(center - height) ? center - height : undefined,
    approx: place,
    interval: steps[steps.length >> 1],
    count,
    start,
    end,
    epochs,
    orbits: [...orbits.values()],
    cut,
    base: settings.get('RefStationName') || undefined,
  };
}
