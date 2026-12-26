// A Trimble Access job, built shot by shot and written as JobXML (.jxl) the
// way the controller exports it: the same records in the same order, with
// the measurements behind every point (GNSS vectors from the base, circle
// readings from the instrument) worked back from where the point is.
//
// Lengths are meters and angles decimal degrees, as JobXML stores them.

import { OPEN_FEATURE_LIBRARY, attributesOf, type AttrSrc, type FeatureSrc } from '../../src/ofl/index.ts';
import { FT, RAD, angleDiff, azimuth, combinedScale, toEcef, toGeo, toGrid, wrap360, type Geo, type Grid, type Grid3, type Zone } from './geo.ts';
import { Rng } from './rng.ts';
import { applyCalibration, fitCalibration, type CalibrationPair, type Frame, type SiteCalibration } from './calibration.ts';
import { SIMULATED } from './book.ts';

const EARTH_RADIUS = 6_371_000;

// ---------------------------------------------------------------- equipment

export interface Receiver {
  type: string;
  serial: string;
  firmware: string;
  antennaType: string;
  antennaNumber: string;
  /** Bottom of quick release to the antenna phase center, meters. */
  apc: number;
  /** How it knows the pole is plumb. */
  tilt: 'imu' | 'bubble';
}

export const RECEIVERS = {
  r12i: (serial: string): Receiver => ({ type: 'R12i', serial, firmware: '6.21', antennaType: 'R12i Internal', antennaNumber: '610', apc: 0.17932, tilt: 'imu' }),
  r12: (serial: string): Receiver => ({ type: 'R12', serial, firmware: '6.12', antennaType: 'R12 Internal', antennaNumber: '670', apc: 0.1991, tilt: 'bubble' }),
  r980: (serial: string): Receiver => ({ type: 'R980', serial, firmware: '6.43', antennaType: 'R980 Internal', antennaNumber: '720', apc: 0.18106, tilt: 'imu' }),
  r10: (serial: string): Receiver => ({ type: 'R10-2', serial, firmware: '6.4', antennaType: 'R10-2 Internal', antennaNumber: '549', apc: 0.1991, tilt: 'bubble' }),
};

export interface Instrument {
  model: string;
  serial: string;
  firmware: string;
  name: string;
  /** Standard error of an angle, degrees. */
  angle: number;
  /** EDM standard error, meters, and parts per million. */
  edm: number;
  ppm: number;
}

export const INSTRUMENTS = {
  s7: (serial: string, name: string): Instrument => ({ model: 'S7 3" DR Plus', serial, firmware: 'H2.12.10', name, angle: 3 / 3600, edm: 0.002, ppm: 2 }),
  s7one: (serial: string, name: string): Instrument => ({ model: 'S7 1" DR Plus', serial, firmware: 'H2.12.10', name, angle: 1 / 3600, edm: 0.001, ppm: 2 }),
  s5: (serial: string, name: string): Instrument => ({ model: 'S5 3" DR Plus', serial, firmware: 'H2.9.26', name, angle: 3 / 3600, edm: 0.002, ppm: 2 }),
};

export interface Target {
  name: string;
  prism: 'SSeriesTraversePrism' | 'VXSSeriesMultiTrack' | 'CustomPrism' | 'DRTarget';
  constant: number;
  height: number;
  /** The channel an active prism answers on. */
  remoteId?: number;
}

export const DR: Target = { name: 'Target DR', prism: 'DRTarget', constant: 0, height: 0 };

// ---------------------------------------------------------------- options

export interface JobOptions {
  name: string;
  zone: Zone;
  /** The folder the job is in on the controller, under Trimble Data\Projects. */
  project: string;
  /** Local time the job was made: 2026-03-04T07:42:10. */
  created: string;
  units?: 'USSurveyFeet' | 'Meters';
  controllerSerial: string;
  /** Trimble Access version, as [productVersion, productDBVersion, originalProductVersion, JobXML version]. */
  software?: [string, string, string, string];
  reference?: string;
  description?: string;
  operator?: string;
  note?: string;
  /** Files linked to the job (control lists) and shown on its map, by name. */
  linked?: string[];
  mapFiles?: string[];
  /** Project height, for the combined scale factor the job shows. */
  projectHeight: number;
  /** Geoid height at a position. */
  geoidN: (lat: number, lon: number) => number;
  rng: Rng;
  /** Starts point record ids here, as a job copied from a template does. */
  firstId?: number;
  /** Set false for a job made without a feature library. */
  library?: boolean;
  /** Where the job's grid really is, when it is an older survey's grid and not the projection itself. */
  frame?: Frame;
  /** A site calibration the job starts with, copied from the job it was worked out in. */
  calibration?: SiteCalibration;
}

export type Attrs = Record<string, string | number>;

export interface StoredPoint extends Grid3 {
  name: string;
  code: string;
  id: string;
  surveyMethod: string;
  classification: string;
  features: string;
  /** NAD83 latitude, longitude and ellipsoid height, for a point measured by GNSS. */
  geo?: Geo & { h: number };
  hasElevation: boolean;
  time: string;
}

/** A place on a road design that a stake marks: the road, the station and the offset (right positive), meters. */
export interface RoadStake {
  name: string;
  station: number;
  offset: number;
  /** The station and offset of any place, to say how far the stake is from its design. */
  locate: (p: Grid) => { station: number; offset: number };
}

export interface RtkOptions {
  name: string;
  code: string;
  /** Where the tip of the pole really is. */
  pos: Grid3;
  attrs?: Attrs;
  /** Seconds to occupy, where the survey style asks for longer than the kind's own: a monument stored as staked, for one. */
  epochs?: number;
  /** topo: a few seconds. observed: three minutes on control. rapid: one epoch. */
  kind?: 'topo' | 'observed' | 'rapid' | 'check' | 'stake';
  /** 0 open sky to 1 heavy canopy or a wall beside the pole. */
  sky?: number;
  /** Pole height to the bottom of the quick release, when it changes. */
  pole?: number;
  note?: string;
  classification?: string;
  /** The design point this shot stakes or checks. */
  design?: { name: string; code: string; pos: Grid3; method?: 'ToThePoint'; /** The design has a position only: a corner staked from a list with no elevations. */ noElevation?: boolean; /** Staked by station and offset from a road's centerline, not to a point. */ road?: RoadStake };
  /** Stored without elevation worth using. */
  deleted?: boolean;
  /** What the receiver measured, where that was decided beforehand: a shot a calibration was planned on. */
  measured?: Grid3;
}

export interface TsOptions {
  name: string;
  code: string;
  pos: Grid3;
  attrs?: Attrs;
  target?: Target;
  note?: string;
  classification?: string;
  design?: RtkOptions['design'];
  /** Attributes worked out from what was measured, before the point is stored: the cut read off the screen and written on the stake. */
  attrsOf?: (measured: Grid3) => Attrs;
  /** Extra seconds of pointing error, for a shot through heat shimmer or to a hand-held rod. */
  rough?: number;
  deleted?: boolean;
}

/**
 * What the crew did, one thing after another, in plain numbers: for a writer
 * of another collector's file. Lengths in meters, angles in degrees, times
 * local with GPS time beside them where a file needs it.
 */
export type JobEvent = { time: string } & (
  | { kind: 'note'; text: string }
  | { kind: 'point'; name: string; code: string; pos: Grid3 }
  | { kind: 'base'; name: string; code: string; geo: Geo & { h: number }; height: number; base: Receiver; rover: Receiver; pole: number }
  | { kind: 'gps'; name: string; code: string; check: boolean; geo: Geo & { h: number }; pos: Grid3; base: string; vector: [number, number, number]; vcv: number[]; h: number; v: number; satellites: number; pdop: number; hdop: number; vdop: number; epochs: number; pole: number; antenna: number; start: { week: number; seconds: number }; end: { week: number; seconds: number }; note?: string }
  | { kind: 'instrument'; instrument: Instrument; pressure: number; temperature: number }
  | { kind: 'setup'; station: StoredPoint; hi: number; backsight: string; azimuth: number }
  | { kind: 'shot'; name: string; code: string; check: boolean; reading: Reading; note?: string }
  | { kind: 'sets'; readings: { role: 'BD' | 'FD' | 'FR' | 'BR'; name: string; code: string; reading: Reading }[] }
);

/** One pointing of the instrument: the angle right from the backsight, the zenith angle and the slope distance to the prism. */
export interface Reading {
  right: number;
  zenith: number;
  slope: number;
  height: number;
  reflectorless?: boolean;
}

const SOFTWARE: [string, string, string, string] = ['25.20', '2520-12', '2025.21 (25.20.303)', '6.33'];

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
/** A number as Trimble Access writes it: 14 significant digits, no trailing zeros. */
export const num = (v: number) => {
  if (!Number.isFinite(v)) return '';
  const s = Number(v.toPrecision(14)).toString();
  return s.includes('e') ? v.toFixed(14).replace(/0+$/, '').replace(/\.$/, '') : s;
};

const atmosphereBody = (pressure: number, temperature: number, ppm: number) => [
  `<Pressure>${num(pressure)}</Pressure>`,
  `<Temperature>${num(temperature)}</Temperature>`,
  `<PPM>${num(ppm)}</PPM>`,
  '<ApplyEarthCurvatureCorrection>true</ApplyEarthCurvatureCorrection>',
  '<ApplyRefractionCorrection>true</ApplyRefractionCorrection>',
  '<RefractionCoefficient>0.142</RefractionCoefficient>',
  '<PressureInputMethod>ReadFromInstrument</PressureInputMethod>',
  '<ApplyPPMToRawDistances>true</ApplyPPMToRawDistances>',
];

const stationBody = (o: { station: string; hi: number; instrumentId: string; atmosphereId: string; sights: number; points: number; type: 'StationSetup' | 'StandardResection' }) => [
  `<StationName>${esc(o.station)}</StationName>`,
  `<TheodoliteHeight>${num(o.hi)}</TheodoliteHeight>`,
  '<RawTheodoliteHeight>',
  '    <MeasurementMethod>TrueHeight</MeasurementMethod>',
  `    <MeasuredHeight>${num(o.hi)}</MeasuredHeight>`,
  '    <HorizontalOffset>0</HorizontalOffset>',
  '    <VerticalOffset>0</VerticalOffset>',
  '</RawTheodoliteHeight>',
  `<InstrumentID>${o.instrumentId}</InstrumentID>`,
  `<AtmosphereID>${o.atmosphereId}</AtmosphereID>`,
  `<NumberOfBacksightMeasurements>${o.sights}</NumberOfBacksightMeasurements>`,
  `<NumberOfBacksightPoints>${o.points}</NumberOfBacksightPoints>`,
  '<ScaleFactor>1</ScaleFactor>',
  '<ScaleType>Fixed</ScaleType>',
  '<ScaleFactorStandardError/>',
  `<StationType>${o.type}</StationType>`,
];

/** The inverse of a symmetric 3 by 3 matrix. */
function invert3(m: number[][]): number[][] {
  const [[a, b, c], [, d, e], [, , f]] = m;
  const [A, B, C] = [d * f - e * e, c * e - b * f, b * e - c * d];
  const det = a * A + b * B + c * C;
  const [D, E, F] = [a * f - c * c, b * c - a * e, a * d - b * b];
  return [[A, B, C], [B, D, E], [C, E, F]].map((row) => row.map((v) => v / det));
}

const LIB = new Map<string, FeatureSrc>(OPEN_FEATURE_LIBRARY.features.map((f) => [f.code, f]));
const CONTROL_CODES = new Set(OPEN_FEATURE_LIBRARY.controls.map((c) => c.code));

/** The library feature of a code such as "TC2": TC. */
export function featureOf(token: string): FeatureSrc | undefined {
  return LIB.get(token) ?? LIB.get(token.replace(/\d+$/, ''));
}

/** Feature codes of a point's code, without the control codes and what follows them. */
export function featureTokens(code: string): string[] {
  const out: string[] = [];
  const tokens = code.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (CONTROL_CODES.has(t)) {
      if (['JP', 'C2', 'HO', 'VO'].includes(t)) i++;
      continue;
    }
    if (featureOf(t)) out.push(t);
  }
  return out;
}

export class Job {
  readonly opts: JobOptions;
  readonly zone: Zone;
  readonly rng: Rng;
  private records: string[] = [];
  private nextId: number;
  /** Local wall time, kept as if it were UTC. */
  private clock: number;
  /** Points as the job has them now, by name. */
  readonly points = new Map<string, StoredPoint>();
  private order: string[] = [];
  private library = false;
  /** Everything done, for writers of other formats. */
  readonly log: JobEvent[] = [];
  /** Something was measured that this file's format has no record for here. */

  // GNSS state
  private rover?: Receiver;
  private roverAntennaId = '';
  private roverPole = 2;
  private base?: { name: string; geo: Geo & { h: number }; antennaHeight: number; referenceId: string; network: boolean };
  private sky = { gps: [] as number[], glo: [] as number[], gal: [] as number[], bds: [] as number[], at: 0 };
  private drift = { n: 0, e: 0, u: 0 };
  /** How much of the usual wander a session has: less with the base a few hundred meters off. */
  private wander = 1;
  private surveying = false;
  /** The site calibration every position in the file is on, and whether its records are written yet. */
  private cal?: SiteCalibration;
  private calInForce = false;
  private planned = new Map<string, Grid3>();

  // Total station state
  private instrument?: Instrument;
  private instrumentId = '';
  private setup?: { stationId: string; backBearingId: string; station: StoredPoint; trueStation: Grid3; hi: number; bsAzimuth: number; trueBsAzimuth: number; bsCircle: number; ppm: number; pressure: number; temperature: number };
  private targetIds = new Map<string, string>();
  private weather = { pressure: 1013, temperature: 18 };

  constructor(opts: JobOptions) {
    this.opts = opts;
    this.zone = opts.zone;
    this.rng = opts.rng;
    this.nextId = opts.firstId ?? 2;
    this.clock = Date.parse(`${opts.created}Z`);
    if (opts.calibration) {
      this.cal = opts.calibration;
      this.calInForce = true;
    }
    this.header();
  }

  // -------------------------------------------------------------- time

  get time(): string {
    return new Date(this.clock).toISOString().slice(0, 19);
  }
  /** Move the clock on by some seconds. */
  wait(seconds: number): this {
    this.clock += Math.round(seconds) * 1000;
    return this;
  }
  /** Move the clock to a local time, if it is later than now. */
  at(local: string): this {
    const t = Date.parse(`${local}Z`);
    if (t > this.clock) this.clock = t;
    return this;
  }
  get day(): string {
    return this.time.slice(0, 10);
  }
  /** Hours to add to local time for UTC, with daylight saving. */
  private hoursToUtc(): number {
    return this.zone.tz.hours - (isDaylight(new Date(this.clock)) ? 1 : 0);
  }
  private gpsTime(offsetSeconds = 0): { week: number; seconds: number } {
    const utc = this.clock + this.hoursToUtc() * 3600_000 + offsetSeconds * 1000;
    const gps = (utc - Date.UTC(1980, 0, 6)) / 1000 + 18;
    const week = Math.floor(gps / 604800);
    return { week, seconds: Math.round(gps - week * 604800) };
  }
  /** 9:05:53 AM 1/16/2026, as the controller writes it in notes. */
  private noteTime(): string {
    const d = new Date(this.clock);
    const h = d.getUTCHours();
    return `${((h + 11) % 12) + 1}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${h < 12 ? 'AM' : 'PM'} ${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
  }

  // -------------------------------------------------------------- records

  private id(skip = 0): string {
    this.nextId += skip;
    return (this.nextId++).toString(16).padStart(8, '0');
  }
  private rec(tag: string, body: string[], id = this.id(), stamp = this.time): string {
    const inner = body.length ? `\n${body.map((l) => `            ${l}`).join('\n')}\n        </${tag}>` : undefined;
    this.records.push(inner ? `        <${tag} ID="${id}" TimeStamp="${stamp}">${inner}` : `        <${tag} ID="${id}" TimeStamp="${stamp}"/>`);
    return id;
  }
  private path(file: string): string {
    return `C:\\ProgramData\\Trimble\\Trimble Data\\Projects\\${this.opts.project}\\${file}`;
  }

  private header() {
    const o = this.opts;
    const z = this.zone;
    const units = o.units ?? 'USSurveyFeet';
    // A job starts as a copy of the office's template: these come with it.
    this.rec('UnitsRecord', unitsBody(units, 'DRMS'), this.id(), '');
    this.rec('CorrectionsRecord', correctionsBody(), this.id(), '');
    this.rec('EllipsoidRecord', ellipsoidBody());
    this.rec('ProjectionRecord', projectionBody(z, o.projectHeight));
    this.rec('DatumRecord', datumBody(z, false));
    this.rec('DisplacementModelsRecord', displacementModels());
    this.rec('KinematicTransformationsRecord', kinematicTransformations());
    this.rec('ReferenceFrameTransformationsRecord', frameTransformations(z));
    this.rec('HorizontalAdjustmentRecord', this.horizontalBody());
    this.rec('VerticalAdjustmentRecord', this.verticalBody());
    this.rec('JobPropertiesRecord', [
      o.reference ? `<Reference>${esc(o.reference)}</Reference>` : '<Reference/>',
      o.description ? `<Description>${esc(o.description)}</Description>` : '<Description/>',
      o.operator ? `<Operator>${esc(o.operator)}</Operator>` : '<Operator/>',
      // Every job says what it is, wherever its file ends up.
      `<JobNote>${esc([o.note, SIMULATED].filter(Boolean).join(' '))}</JobNote>`,
      '<TectonicPlate>Unknown</TectonicPlate>',
      '<ApplyJobPointNameRange>false</ApplyJobPointNameRange>',
      '<MinimumJobPointName/>',
      '<MaximumJobPointName/>',
    ]);
    this.rec('CoordinateSystemRecord', coordinateSystemBody(z));
    this.rec('FeatureCodingRecord', ['<LibraryName/>', '<SourceFilename/>', '<AttributeCheckSum>0</AttributeCheckSum>', '<AttributesStored>false</AttributesStored>'], this.id(2), '');
    this.rec('LinkedFilesRecord', (o.linked ?? []).map((f) => `<File>${esc(this.path(f))}</File>`));
    this.rec('ActiveMapFilesRecord', (o.mapFiles ?? []).map((f) => `<File Selectable="false">${esc(this.path(f))}</File>`));
    if (o.library !== false) this.useLibrary();
  }

  /**
   * The job is opened on the controller, at the start of a field day: it
   * writes down its time zone and looks its coordinate system up again.
   */
  open(local?: string): this {
    if (local) this.at(local);
    const z = this.zone;
    this.endSurvey();
    this.rec('CorrectionsRecord', correctionsBody());
    this.rec('TimeZoneRecord', [`<ZoneName>${isDaylight(new Date(this.clock)) ? z.tz.daylight : z.tz.name}</ZoneName>`, `<HoursToUTC>${this.hoursToUtc()}</HoursToUTC>`]);
    this.rec('VerticalAdjustmentRecord', this.verticalBody());
    this.rec('DatumRecord', datumBody(z, true));
    this.rec('DisplacementModelsRecord', displacementModels());
    this.rec('KinematicTransformationsRecord', kinematicTransformations());
    this.rec('ReferenceFrameTransformationsRecord', frameTransformations(z));
    this.rec('VerticalAdjustmentRecord', this.verticalBody());
    this.rec('CoordinateSystemRecord', coordinateSystemBody(z));
    this.rec('VerticalAdjustmentRecord', this.verticalBody(), this.id(1));
    this.rec('VerticalAdjustmentRecord', this.verticalBody());
    this.wait(this.rng.int(1, 4));
    this.rec('VerticalAdjustmentRecord', this.verticalBody(), this.id(1));
    // Layers are switched on and off on the map while the crew gets going.
    for (let i = this.rng.int(0, 2); i > 0; i--) {
      this.wait(this.rng.int(20, 240));
      this.rec('ActiveMapFilesRecord', (this.opts.mapFiles ?? []).map((f) => `<File Selectable="false">${esc(this.path(f))}</File>`));
    }
    // A connection to an instrument or receiver does not last the night.
    this.instrument = undefined;
    this.setup = undefined;
    return this;
  }

  /** Choose OpenFeatureLibrary for the job, as the crew does before the first coded shot. */
  useLibrary(): this {
    if (this.library) return this;
    this.library = true;
    this.rec('FeatureCodingRecord', ['<LibraryName>OpenFeatureLibrary</LibraryName>', '<SourceFilename>OpenFeatureLibrary.fxl</SourceFilename>', '<AttributeCheckSum>0</AttributeCheckSum>', '<AttributesStored>true</AttributesStored>']);
    return this;
  }

  note(text: string): this {
    this.rec('NoteRecord', ['<Notes>', `    <Note>${esc(text)}</Note>`, '</Notes>']);
    this.log.push({ time: this.time, kind: 'note', text });
    return this;
  }

  // -------------------------------------------------------------- features

  private featuresXml(code: string, attrs: Attrs | undefined): string[] {
    const tokens = featureTokens(code);
    if (!tokens.length) {
      const plain = code.trim().split(/\s+/)[0];
      return plain ? ['<Features>', `    <Feature Name="${esc(plain)}"/>`, '</Features>', ''] : [];
    }
    const out = ['<Features>'];
    const used = new Set<string>();
    tokens.forEach((token, i) => {
      const def = featureOf(token)!;
      const all = attributesOf(def);
      if (!this.library) {
        out.push(`    <Feature Name="${esc(token)}"/>`);
        return;
      }
      out.push(`    <Feature Name="${esc(token)}">`);
      for (const a of all) {
        // The caller's values go to the first feature that has the attribute.
        const given = i === 0 ? attrs?.[a.name] : undefined;
        if (given !== undefined) used.add(a.name);
        out.push(...attributeXml(a, given).map((l) => `        ${l}`));
      }
      out.push('    </Feature>');
    });
    for (const k of Object.keys(attrs ?? {})) if (!used.has(k)) throw new Error(`${code}: no attribute "${k}" (has ${attributesOf(featureOf(tokens[0])!).map((a) => a.name).join(', ')})`);
    out.push('</Features>', '');
    return out;
  }

  private store(p: Omit<StoredPoint, 'time'>, deleted: boolean) {
    if (deleted) return;
    if (!this.points.has(p.name)) this.order.push(p.name);
    this.points.set(p.name, { ...p, time: this.time });
  }

  // -------------------------------------------------------------- keyed in

  /**
   * A point with known coordinates: typed in, or copied from a linked file
   * the first time it is used.
   */
  keyIn(p: { name: string; code: string; pos: Grid3; from?: string; control?: boolean; attrs?: Attrs; noElevation?: boolean }): StoredPoint {
    const features = this.featuresXml(p.code, p.attrs);
    const classification = p.control === false || p.from ? 'Normal' : 'Control';
    const id = this.rec('PointRecord', [
      `<Name>${esc(p.name)}</Name>`,
      `<Code>${esc(p.code)}</Code>`,
      `<Method>${p.from ? 'CopiedPoint' : 'Coordinates'}</Method>`,
      '<SurveyMethod>KeyedIn</SurveyMethod>',
      `<Classification>${classification}</Classification>`,
      '<Deleted>false</Deleted>',
      ...(p.from ? [`<Source>${esc(this.path(p.from))}</Source>`] : []),
      ...features,
      '<Grid>',
      `    <North>${num(p.pos.n)}</North>`,
      `    <East>${num(p.pos.e)}</East>`,
      p.noElevation ? '    <Elevation/>' : `    <Elevation>${num(p.pos.z)}</Elevation>`,
      '</Grid>',
    ]);
    const stored = { ...p.pos, name: p.name, code: p.code, id, surveyMethod: 'KeyedIn', classification, features: features.join('\n'), hasElevation: !p.noElevation };
    this.log.push({ time: this.time, kind: 'point', name: p.name, code: p.code, pos: p.pos });
    this.store(stored, false);
    return this.points.get(p.name)!;
  }

  // -------------------------------------------------------------- GNSS

  /** A place on the scene's grid, on the projection: the same place unless the job's grid is an older survey's. */
  private projected(pos: Grid3): Grid3 {
    return this.opts.frame ? this.opts.frame.toProjection(pos) : pos;
  }
  /** A place GNSS measured, as the job holds it: through the projection, and the site calibration where there is one. */
  private held(pos: Grid3): Grid3 {
    if (!this.opts.frame) return pos;
    return this.cal ? applyCalibration(this.cal, this.projected(pos)) : this.projected(pos);
  }
  private geoOf(pos: Grid3): Geo & { h: number } {
    const on = this.projected(pos);
    const g = toGeo(this.zone, on.n, on.e);
    return { ...g, h: on.z + this.opts.geoidN(g.lat, g.lon) };
  }

  // -------------------------------------------------------------- site calibration

  private horizontalBody(): string[] {
    const a = this.calInForce ? this.cal?.horizontal : undefined;
    if (!a) return ['<Type>NoAdjustment</Type>'];
    return [
      '<Type>PlaneAdjustment</Type>',
      `<OriginNorth>${num(a.originNorth)}</OriginNorth>`,
      `<OriginEast>${num(a.originEast)}</OriginEast>`,
      `<TranslationNorth>${num(a.translationNorth)}</TranslationNorth>`,
      `<TranslationEast>${num(a.translationEast)}</TranslationEast>`,
      `<Rotation>${num(a.rotation)}</Rotation>`,
      `<ScaleFactor>${num(a.scale)}</ScaleFactor>`,
    ];
  }
  private verticalBody(): string[] {
    const v = this.calInForce ? this.cal?.vertical : undefined;
    const plain = verticalBody(this.zone);
    if (!v) return plain;
    return [
      '<Type>GeoidModelAndInclinedPlane</Type>',
      `<OriginNorth>${num(v.originNorth)}</OriginNorth>`,
      `<OriginEast>${num(v.originEast)}</OriginEast>`,
      `<SlopeNorthPerUnit>${num(v.slopeNorth)}</SlopeNorthPerUnit>`,
      `<SlopeEastPerUnit>${num(v.slopeEast)}</SlopeEastPerUnit>`,
      `<ConstantAdjustment>${num(v.constant)}</ConstantAdjustment>`,
      ...plain.slice(1),
    ];
  }

  /**
   * Decide what this job's calibration will come to, before its control is
   * measured. Trimble Access works every position in a job out again when
   * the calibration changes, so the file a crew hands in has all of them on
   * the final one, the shots before it too. Each pair names a control point
   * the job already has, the name its GNSS measurement will get, and where
   * the mark really is.
   */
  planCalibration(pairs: { grid: string; gnss: string; truth: Grid3; dimension?: CalibrationPair['dimension'] }[]): void {
    if (!this.opts.frame) throw new Error('A job needs a frame to be calibrated in');
    const rng = this.rng.fork(`calibration ${pairs.map((p) => p.gnss).join(' ')}`);
    const fit = pairs.map((p) => {
      const control = this.points.get(p.grid);
      if (!control) throw new Error(`Calibration point ${p.grid} is not in the job`);
      // Three minutes on a bipod: a few millimeters each way, and twice that up.
      const measured = { n: p.truth.n + rng.normal(0, 0.004), e: p.truth.e + rng.normal(0, 0.004), z: p.truth.z + rng.normal(0, 0.008) };
      this.planned.set(p.gnss, measured);
      return { grid: p.grid, gnss: p.gnss, dimension: p.dimension, control, measured: this.projected(measured) };
    });
    this.cal = fitCalibration(fit);
  }

  /** What a shot of a planned calibration measures: pass it to rtk as `measured`. */
  plannedShot(gnss: string): Grid3 {
    const p = this.planned.get(gnss);
    if (!p) throw new Error(`No calibration shot planned as ${gnss}`);
    return p;
  }

  /**
   * Compute the planned calibration in the job, once its pairs are measured:
   * the pairs with what each is out by, then the two adjustments.
   */
  calibrate(): SiteCalibration {
    const cal = this.cal;
    if (!cal || !this.planned.size) throw new Error('Plan the calibration first');
    for (const p of cal.pairs) if (!this.points.has(p.gnss)) throw new Error(`Calibration shot ${p.gnss} has not been measured`);
    const stamp = this.time;
    const part = (v: number, has: boolean) => (has ? num(v) : '');
    for (const p of cal.pairs) {
      const [flat, tall] = [p.dimension !== 'Vertical', p.dimension !== 'Horizontal'];
      const h = Math.hypot(p.north, p.east);
      this.rec(
        'CalibrationPointRecord',
        [
          `<GridPointName>${esc(p.grid)}</GridPointName>`,
          `<WGS84PointName>${esc(p.gnss)}</WGS84PointName>`,
          `<Dimension>${p.dimension}</Dimension>`,
          `<HorizontalResidual>${part(h, flat)}</HorizontalResidual>`,
          // Computed less control: the other way round from the grid residual.
          `<VerticalResidual>${part(-p.elevation, tall)}</VerticalResidual>`,
          `<Residual3D>${part(Math.hypot(h, p.elevation), flat && tall)}</Residual3D>`,
          '<GridResidual>',
          `    <DeltaNorth>${part(p.north, flat)}</DeltaNorth>`,
          `    <DeltaEast>${part(p.east, flat)}</DeltaEast>`,
          `    <DeltaElevation>${part(p.elevation, tall)}</DeltaElevation>`,
          '</GridResidual>',
        ],
        this.id(),
        stamp,
      );
    }
    this.calInForce = true;
    this.rec('HorizontalAdjustmentRecord', this.horizontalBody(), this.id(), stamp);
    this.rec('VerticalAdjustmentRecord', this.verticalBody(), this.id(), stamp);
    return cal;
  }

  /**
   * A point keyed in by latitude, longitude and height, such as a base
   * position from a static session: a calibration does not move it. Give
   * where the mark really is on the scene's grid.
   */
  keyInGlobal(p: { name: string; code: string; pos: Grid3; attrs?: Attrs }): StoredPoint {
    const features = this.featuresXml(p.code, p.attrs);
    const geo = this.geoOf(p.pos);
    const held = this.held(p.pos);
    const id = this.rec('PointRecord', [
      `<Name>${esc(p.name)}</Name>`,
      `<Code>${esc(p.code)}</Code>`,
      '<Method>Coordinates</Method>',
      '<SurveyMethod>KeyedIn</SurveyMethod>',
      '<Classification>Control</Classification>',
      '<Deleted>false</Deleted>',
      ...features,
      ...wgsXml('WGS84', geo),
      '',
      ...gridXml('ComputedGrid', held),
    ]);
    this.store({ ...held, name: p.name, code: p.code, id, surveyMethod: 'KeyedIn', classification: 'Control', features: features.join('\n'), geo, hasElevation: true }, false);
    return this.points.get(p.name)!;
  }

  private surveyOptions(tag: 'RoverSurveyOptionsRecord' | 'BaseSurveyOptionsRecord', skip = 1) {
    this.rec(tag, ['<ElevationMask>10</ElevationMask>', '<PDOPMask>6</PDOPMask>'], this.id(skip));
  }

  private equipment(r: Receiver | undefined, antennaType: string, antennaNumber: string, method: 'quick' | 'apc', offset: number): string {
    return this.rec('GPSEquipmentRecord', [
      r ? `<ReceiverType>${r.type}</ReceiverType>` : '<ReceiverType/>',
      r ? `<ReceiverSerialNumber>${r.serial}</ReceiverSerialNumber>` : '<ReceiverSerialNumber/>',
      `<ReceiverFirmwareVersion>${r ? r.firmware : 0}</ReceiverFirmwareVersion>`,
      `<AntennaType>${antennaType}</AntennaType>`,
      '<AntennaSerialNumber/>',
      `<AntennaNumber>${antennaNumber}</AntennaNumber>`,
      `<AntennaMeasurementMethod>${method === 'quick' ? 'Bottom of quick release' : 'Antenna Phase Center'}</AntennaMeasurementMethod>`,
      `<AntennaMethod>${method === 'quick' ? 1 : antennaNumber === '255' ? 1 : 5}</AntennaMethod>`,
      '<AntennaTapeAdjustment>0</AntennaTapeAdjustment>',
      '<AntennaHorizontalOffset>0</AntennaHorizontalOffset>',
      `<AntennaVerticalOffset>${num(offset)}</AntennaVerticalOffset>`,
      ...(method === 'quick' ? ['<AntennaMeasurementKey>Method1</AntennaMeasurementKey>'] : []),
    ]);
  }

  private antenna(equipmentId: string, measured: number, offset: number, raw: boolean): string {
    return this.rec('AntennaRecord', [
      `<MeasuredHeight>${num(measured)}</MeasuredHeight>`,
      `<MeasurementType>${raw ? 'Raw' : 'Corrected'}</MeasurementType>`,
      `<GPSEquipmentID>${equipmentId}</GPSEquipmentID>`,
      `<ReducedHeight>${num(measured + offset)}</ReducedHeight>`,
    ]);
  }

  private tiltStart(r: Receiver) {
    if (r.tilt === 'imu') {
      this.rec('IMUCenteringAlignmentRecord', [
        `<SerialNumber>${r.serial}</SerialNumber>`,
        '<TiltEvent>StartSurvey</TiltEvent>',
        '<CalibrationTimeRemaining/>',
        '<CalibrationTimeoutPeriod/>',
        '<SensorStatus>NotCalibrated</SensorStatus>',
        '<CalibrationTime>',
        '    <GPSWeek>0</GPSWeek>',
        '    <Seconds>0</Seconds>',
        '</CalibrationTime>',
        '<YawAdjustment>0</YawAdjustment>',
        '<PitchAdjustment>0</PitchAdjustment>',
        '<RollAdjustment>0</RollAdjustment>',
        '<PitchDistance>0</PitchDistance>',
        '<RollDistance>0</RollDistance>',
      ]);
    } else {
      const cal = this.gpsTime(-this.rng.int(3, 26) * 86400 - this.rng.int(0, 80000));
      const left = 2592000 - (this.gpsTime().week - cal.week) * 604800 - (this.gpsTime().seconds - cal.seconds);
      this.rec('TiltSensorCalibrationRecord', [
        `<SerialNumber>${r.serial}</SerialNumber>`,
        '<TiltEvent>StartSurvey</TiltEvent>',
        '<CalibrationMethod>ToVial</CalibrationMethod>',
        `<CalibrationTimeRemaining>${num(left + this.rng.next())}</CalibrationTimeRemaining>`,
        '<CalibrationTimeoutPeriod>2592000</CalibrationTimeoutPeriod>',
        '<SensorStatus>CalibratedOk</SensorStatus>',
        '<CalibrationTime>',
        `    <GPSWeek>${cal.week}</GPSWeek>`,
        `    <Seconds>${num(cal.seconds + this.rng.next())}</Seconds>`,
        '</CalibrationTime>',
      ]);
    }
  }

  private initialised() {
    const t = this.gpsTime();
    this.rec('InitialisationRecord', [
      '<InitialisationEvent>RTKInitialised</InitialisationEvent>',
      '<Time>',
      `    <GPSWeek>${t.week}</GPSWeek>`,
      `    <Seconds>${t.seconds}</Seconds>`,
      '</Time>',
      '<InitialisationType>OnTheFly</InitialisationType>',
      '<SurveyType>RealTime</SurveyType>',
      '<InitialisationCounter/>',
      '<PointName/>',
    ]);
  }

  /** Lost lock and got it back: under a bridge, beside a truck, through trees. */
  lostInit(seconds = 20): this {
    const t = this.gpsTime();
    this.rec('InitialisationRecord', [
      '<InitialisationEvent>RTKNotInitialised</InitialisationEvent>',
      '<Time>',
      `    <GPSWeek>${t.week}</GPSWeek>`,
      `    <Seconds>${t.seconds}</Seconds>`,
      '</Time>',
      '<InitialisationType/>',
      '<SurveyType>RealTime</SurveyType>',
      '<InitialisationCounter/>',
      '<PointName/>',
    ]);
    this.wait(seconds);
    this.initialised();
    return this;
  }

  /**
   * Start an RTK survey from a network of reference stations: the base is a
   * virtual one the network makes near the rover.
   */
  startNetworkRtk(o: { rover: Receiver; pole?: number; mount: string; host: string; port?: number; format?: string; near: Grid3; vrsId?: number }): this {
    this.endSurvey();
    this.wander = 1;
    this.rover = o.rover;
    this.roverPole = o.pole ?? 2;
    this.surveyOptions('RoverSurveyOptionsRecord');
    this.wait(this.rng.int(15, 45));
    this.rec(
      'NTRIPDataSourceRecord',
      [`<MountPoint>${o.mount}</MountPoint>`, `<DataFormat>${o.format ?? 'CMRx'}</DataFormat>`, '<Solution>Network</Solution>', `<IPAddress>${o.host}</IPAddress>`, `<IPPort>${o.port ?? 2101}</IPPort>`],
      this.id(this.rng.int(4, 14)),
    );
    this.wait(1);
    this.surveyOptions('RoverSurveyOptionsRecord', 0);
    this.rec('SurveyEventRecord', ['<Event>StartRoverSurvey</Event>']);
    this.wait(this.rng.int(20, 75));
    // The virtual base is put a few meters from where the rover first reported itself.
    const off = { n: o.near.n + this.rng.uniform(-6, 6), e: o.near.e + this.rng.uniform(-6, 6), z: o.near.z + this.rng.uniform(-1, 1) };
    const geo = this.geoOf(off);
    const unit = (this.opts.units ?? 'USSurveyFeet') === 'Meters' ? [1, 'm'] : [FT, 'sft'];
    const dmsNote = (v: number) => {
      const s = Math.abs(v) * 3600;
      const d = Math.floor(s / 3600);
      const m = Math.floor((s - d * 3600) / 60);
      return `${v < 0 ? '-' : ''}${d}°${pad(m)}'${(s - d * 3600 - m * 60).toFixed(5).padStart(8, '0')}"`;
    };
    this.note(`VRSID:${o.vrsId ?? this.rng.int(3, 40)}, ${dmsNote(geo.lat)}, ${dmsNote(geo.lon)}, ${(geo.h / (unit[0] as number)).toFixed(3)}${unit[1]}, PRSID:0`);
    const name = `PRS${this.rng.int(100000, 999999)}${this.rng.int(100000, 999999)}`;
    this.rec('PointRecord', [
      `<Name>${name}</Name>`,
      '<Code/>',
      '<Method>FromBase</Method>',
      '<SurveyMethod>KeyedIn</SurveyMethod>',
      '<Classification>Normal</Classification>',
      '<Deleted>false</Deleted>',
      '',
      ...wgsXml('WGS84', geo),
      '',
      ...gridXml('ComputedGrid', this.held(off)),
    ]);
    const eq = this.equipment(undefined, 'AdV Null Antenna', '255', 'apc', 0);
    const ant = this.antenna(eq, 0, 0, false);
    const referenceId = this.rec('ReferenceRecord', [`<PointName>${name}</PointName>`, `<AntennaID>${ant}</AntennaID>`]);
    this.base = { name, geo, antennaHeight: 0, referenceId, network: true };
    this.tiltStart(o.rover);
    this.wait(this.rng.int(8, 30));
    this.initialised();
    this.surveying = true;
    this.roverAntennaId = '';
    this.newSky();
    this.drift = { n: this.rng.normal(0, 0.004), e: this.rng.normal(0, 0.004), u: this.rng.normal(0, 0.009) };
    return this;
  }

  /**
   * Start an RTK survey from the crew's own base on a known point. The base
   * point has to be in the job already.
   */
  startBaseRtk(o: { rover: Receiver; pole?: number; base: Receiver; basePoint: string; baseHeight: number; /** The whole site is within a few hundred meters of the base. */ short?: boolean }): this {
    this.endSurvey();
    this.wander = o.short ? 0.35 : 1;
    const mark = this.points.get(o.basePoint);
    if (!mark) throw new Error(`Base point ${o.basePoint} is not in the job`);
    this.rover = o.rover;
    this.roverPole = o.pole ?? 2;
    this.surveyOptions('RoverSurveyOptionsRecord');
    this.surveyOptions('BaseSurveyOptionsRecord');
    this.wait(this.rng.int(10, 40));
    this.surveyOptions('BaseSurveyOptionsRecord', this.rng.int(4, 18));
    this.rec('SurveyEventRecord', ['<Event>StartBaseSurvey</Event>']);
    const eq = this.equipment(o.base, o.base.antennaType, o.base.antennaNumber, 'quick', o.base.apc);
    const ant = this.antenna(eq, o.baseHeight, o.base.apc, true);
    this.rec('ReferenceRecord', [`<PointName>${esc(o.basePoint)}</PointName>`, `<AntennaID>${ant}</AntennaID>`]);
    this.wait(this.rng.int(150, 420));
    this.surveyOptions('RoverSurveyOptionsRecord');
    this.surveyOptions('BaseSurveyOptionsRecord');
    this.surveyOptions('RoverSurveyOptionsRecord', this.rng.int(8, 16));
    this.rec('SurveyEventRecord', ['<Event>StartRoverSurvey</Event>']);
    this.wait(this.rng.int(10, 25));
    const geo = mark.geo ?? this.geoOf(mark);
    this.rec('PointRecord', [
      `<Name>${esc(o.basePoint)}</Name>`,
      `<Code>${esc(mark.code)}</Code>`,
      '<Method>FromBase</Method>',
      '<SurveyMethod>KeyedIn</SurveyMethod>',
      '<Classification>Check</Classification>',
      '<Deleted>false</Deleted>',
      ...(mark.features ? mark.features.split('\n') : []),
      ...wgsXml('WGS84', geo),
      '',
      ...gridXml('ComputedGrid', mark),
    ]);
    const eq2 = this.equipment(undefined, o.base.antennaType, o.base.antennaNumber, 'apc', 0);
    const reduced = o.baseHeight + o.base.apc;
    // The rover hears the height over the radio, as a single-precision number.
    const ant2 = this.antenna(eq2, Math.fround(reduced), 0, false);
    const referenceId = this.rec('ReferenceRecord', [`<PointName>${esc(o.basePoint)}</PointName>`, `<AntennaID>${ant2}</AntennaID>`]);
    this.base = { name: o.basePoint, geo, antennaHeight: Math.fround(reduced), referenceId, network: false };
    this.log.push({ time: this.time, kind: 'base', name: o.basePoint, code: mark.code, geo, height: o.baseHeight, base: o.base, rover: o.rover, pole: this.roverPole });
    this.tiltStart(o.rover);
    this.wait(this.rng.int(2, 12));
    this.initialised();
    this.surveying = true;
    this.roverAntennaId = '';
    this.newSky();
    this.drift = { n: this.rng.normal(0, 0.003), e: this.rng.normal(0, 0.003), u: this.rng.normal(0, 0.006) };
    this.drift = { n: this.drift.n * this.wander, e: this.drift.e * this.wander, u: this.drift.u * this.wander };
    return this;
  }

  endSurvey(): this {
    if (!this.surveying) return this;
    this.surveying = false;
    this.rec('SurveyEventRecord', ['<Event>EndSurvey</Event>']);
    this.base = undefined;
    return this;
  }

  /** Change the pole height: the next shot records the new antenna height. */
  setPole(height: number): this {
    if (height !== this.roverPole) {
      this.roverPole = height;
      this.roverAntennaId = '';
    }
    return this;
  }

  private newSky() {
    const take = (max: number, n: number, from = 1) => this.rng.shuffle(Array.from({ length: max - from + 1 }, (_, i) => i + from)).slice(0, n).sort((a, b) => a - b);
    this.sky = { gps: take(32, this.rng.int(7, 10)), glo: take(24, this.rng.int(4, 7)), gal: take(36, this.rng.int(5, 8)), bds: take(46, this.rng.int(5, 9), 19), at: this.clock };
  }

  /** Satellites rise and set: a few change in an hour. */
  private turnSky() {
    const minutes = (this.clock - this.sky.at) / 60000;
    if (minutes < 4) return;
    this.sky.at = this.clock;
    const swap = (list: number[], max: number, from = 1) => {
      if (!this.rng.chance(Math.min(0.5, minutes / 60))) return;
      if (list.length > 5 && this.rng.chance(0.5)) list.splice(this.rng.int(0, list.length - 1), 1);
      else {
        const sv = this.rng.int(from, max);
        if (!list.includes(sv)) list.push(sv);
        list.sort((a, b) => a - b);
      }
    };
    swap(this.sky.gps, 32);
    swap(this.sky.glo, 24);
    swap(this.sky.gal, 36);
    swap(this.sky.bds, 46, 19);
    // The part of the error that stays for a while (multipath, the air between base and rover) wanders.
    const w = Math.sqrt(Math.min(minutes, 30)) * 0.0012 * this.wander;
    this.drift.n = this.drift.n * 0.92 + this.rng.normal(0, w);
    this.drift.e = this.drift.e * 0.92 + this.rng.normal(0, w);
    this.drift.u = this.drift.u * 0.92 + this.rng.normal(0, w * 1.8);
  }

  /** Measure a point with the rover. Returns the point as the job stored it. */
  rtk(o: RtkOptions): StoredPoint {
    if (!this.surveying || !this.base || !this.rover) throw new Error('Start an RTK survey first');
    const r = this.rover;
    if (o.pole !== undefined) this.setPole(o.pole);
    this.turnSky();
    const sky = Math.min(1, Math.max(0, o.sky ?? 0));
    const kind = o.kind ?? 'topo';
    const epochs = o.epochs ?? (kind === 'observed' ? 180 + this.rng.weighted([[0, 3], [1, 3], [2, 4], [3, 6], [4, 5], [5, 2], [7, 2]]) : kind === 'rapid' ? 1 : this.rng.weighted([[2, 1], [3, 10], [4, 10], [5, 2], [6, 1]]));

    if (!this.roverAntennaId) {
      const eq = this.equipment(r, r.antennaType, r.antennaNumber, 'quick', r.apc);
      this.roverAntennaId = this.antenna(eq, this.roverPole, r.apc, true);
    }

    // What the receiver says its precision is, and an error of about that size.
    const network = this.base.network;
    const baseH = (network ? 0.0115 : 0.0095) * (1 + 4 * sky * sky) * this.rng.bounded(1, 0.22, 2.2) * (kind === 'observed' ? 0.6 : 1);
    const baseV = baseH * this.rng.uniform(1.6, 2.3);
    const sn = baseH / Math.SQRT2;
    const noise = kind === 'observed' ? 0.45 : 1;
    const err = {
      n: this.drift.n + this.rng.normal(0, sn * 0.5 * noise) + (sky > 0.6 && this.rng.chance(0.08) ? this.rng.normal(0, 0.03) : 0),
      e: this.drift.e + this.rng.normal(0, sn * 0.5 * noise),
      u: this.drift.u + this.rng.normal(0, baseV * 0.45 * noise),
    };
    // The pole is never quite plumb, and never quite on the mark.
    const plumb = kind === 'observed' ? 0.0015 : r.tilt === 'imu' ? 0.004 : 0.006;
    const measured: Grid3 = o.measured ?? { n: o.pos.n + err.n + this.rng.normal(0, plumb), e: o.pos.e + err.e + this.rng.normal(0, plumb), z: o.pos.z + err.u + this.rng.normal(0, 0.003) };
    const geo = this.geoOf(measured);
    // The job's own coordinates of it, which a calibration puts a little off where the scene has it.
    const held = this.held(measured);

    // The vector runs between the two antennas' phase centers.
    const reduced = this.roverPole + r.apc;
    const a = toEcef(this.base.geo.lat, this.base.geo.lon, this.base.geo.h + this.base.antennaHeight);
    const b = toEcef(geo.lat, geo.lon, geo.h + reduced);

    const nSats = { gps: this.sky.gps.length, glo: this.sky.glo.length, gal: this.sky.gal.length, bds: this.sky.bds.length };
    const lost = (n: number) => Math.max(sky > 0.3 ? 3 : 5, n - Math.round(n * sky * this.rng.uniform(0.3, 0.7)));
    const used = { gps: lost(nSats.gps), glo: lost(nSats.glo), gal: lost(nSats.gal), bds: lost(nSats.bds) };
    const total = used.gps + used.glo + used.gal + used.bds;
    const pdop = (0.62 + 12 / total) * this.rng.uniform(0.94, 1.07) * (1 + sky * 0.5);
    const hdop = pdop * this.rng.uniform(0.5, 0.58);
    const vdop = Math.sqrt(Math.max(0.05, pdop * pdop - hdop * hdop));
    const gdop = pdop * this.rng.uniform(1.62, 1.72);
    const jitter = () => 1 + this.rng.normal(0, kind === 'rapid' ? 0 : 0.02);
    const start = this.gpsTime(-epochs + 1);
    const end = this.gpsTime();
    const minSats = kind === 'observed' ? total - this.rng.int(0, 2) : total - (this.rng.chance(0.15) ? 1 : 0);
    const svs = (list: number[], n: number, system: string) => list.slice(0, n).map((sv) => `        <SV Number="${sv}" System="${system}"/>`);

    // Covariance of the vector, east-north-up turned into the earth's axes.
    const vcv = enuToEcefCovariance(geo.lat, geo.lon, sn * sn, sn * sn * this.rng.uniform(0.8, 1.3), baseV * baseV, this.rng.uniform(-0.25, 0.25) * sn * sn);
    this.log.push({
      time: this.time, kind: 'gps', name: o.name, code: o.code, check: kind === 'check', geo, pos: held, base: this.base.name, vector: [b[0] - a[0], b[1] - a[1], b[2] - a[2]], vcv, h: baseH, v: baseV,
      satellites: total, pdop, hdop, vdop, epochs, pole: this.roverPole, antenna: r.apc, start, end, note: o.note,
    });
    const stakeout = o.design ? stakeoutXml(o.design, held) : [];
    const classification = o.classification ?? (o.design ? 'Stakeout' : kind === 'check' ? 'Check' : 'Normal');
    const features = this.featuresXml(o.code, o.attrs);
    const imu = r.tilt === 'imu';
    const tilt =
      imu
        ? [
            '<DeviceAxisOrientation>',
            '    <Type>InertialTiltComp</Type>',
            '    <Attitude>',
            `        <Pitch>${num(this.rng.normal(0, kind === 'observed' ? 0.4 : 4))}</Pitch>`,
            `        <Roll>${num(this.rng.normal(0, kind === 'observed' ? 0.4 : 4))}</Roll>`,
            `        <Yaw>${num(this.rng.uniform(-180, 180))}</Yaw>`,
            '    </Attitude>',
            '    <AttitudeStandardDeviation>',
            `        <Pitch>${num(this.rng.uniform(0.09, 0.16))}</Pitch>`,
            `        <Roll>${num(this.rng.uniform(0.09, 0.16))}</Roll>`,
            `        <Yaw>${num(this.rng.uniform(1.4, 4.5))}</Yaw>`,
            '    </AttitudeStandardDeviation>',
            '    <IMUAlignmentState>Fine</IMUAlignmentState>',
            '</DeviceAxisOrientation>',
          ]
        : [
            '<DeviceAxisOrientation>',
            '    <Type>VerticalTiltError</Type>',
            '    <Attitude>',
            `        <Pitch>${num(this.rng.normal(0, 0.09))}</Pitch>`,
            `        <Roll>${num(this.rng.normal(0, 0.09))}</Roll>`,
            '        <Yaw/>',
            '    </Attitude>',
            '</DeviceAxisOrientation>',
          ];
    const id = this.rec('PointRecord', [
      `<Name>${esc(o.name)}</Name>`,
      `<Code>${esc(o.code)}</Code>`,
      `<Method>${kind === 'observed' ? 'GpsRTKControlPoint' : 'GpsStaticObservation'}</Method>`,
      `<SurveyMethod>${network ? 'NetworkRTK' : 'RTK'}</SurveyMethod>`,
      `<Classification>${classification}</Classification>`,
      `<Deleted>${o.deleted ? 'true' : 'false'}</Deleted>`,
      ...features,
      '<ECEFDeltas>',
      `    <DeltaX>${num(b[0] - a[0])}</DeltaX>`,
      `    <DeltaY>${num(b[1] - a[1])}</DeltaY>`,
      `    <DeltaZ>${num(b[2] - a[2])}</DeltaZ>`,
      '</ECEFDeltas>',
      `<ReferenceRecordID>${this.base.referenceId}</ReferenceRecordID>`,
      `<RTK_Base>${esc(this.base.name)}</RTK_Base>`,
      `<AntennaID>${this.roverAntennaId}</AntennaID>`,
      ...(imu && kind !== 'observed' ? tilt : []),
      '',
      ...gridXml('ComputedGrid', held),
      ...(!imu && kind !== 'observed' ? tilt : []),
      '<Precision>',
      `    <Horizontal>${num(baseH)}</Horizontal>`,
      `    <Vertical>${num(baseV)}</Vertical>`,
      '</Precision>',
      '<QualityControl1>',
      `    <MinimumNumberOfSatellites>${minSats}</MinimumNumberOfSatellites>`,
      `    <MinGPSSVs>${used.gps}</MinGPSSVs>`,
      `    <MinGLONASSSVs>${used.glo}</MinGLONASSSVs>`,
      `    <MinGalileoSVs>${used.gal}</MinGalileoSVs>`,
      '    <MinQZSSSVs>0</MinQZSSSVs>',
      `    <MinBeiDouSVs>${used.bds - (total - minSats)}</MinBeiDouSVs>`,
      `    <NumberOfSatellites>${total}</NumberOfSatellites>`,
      `    <NumGPSSVs>${used.gps}</NumGPSSVs>`,
      `    <NumGLONASSSVs>${used.glo}</NumGLONASSSVs>`,
      `    <NumGalileoSVs>${used.gal}</NumGalileoSVs>`,
      '    <NumQZSSSVs>0</NumQZSSSVs>',
      `    <NumBeiDouSVs>${used.bds}</NumBeiDouSVs>`,
      '    <NumNavICSVs>0</NumNavICSVs>',
      '    <RelativeDOPs>false</RelativeDOPs>',
      `    <PDOP>${num(Math.fround(pdop))}</PDOP>`,
      `    <GDOP>${num(Math.fround(gdop))}</GDOP>`,
      `    <HDOP>${num(Math.fround(hdop))}</HDOP>`,
      `    <VDOP>${num(Math.fround(vdop))}</VDOP>`,
      `    <PDOP_AtStore>${num(Math.fround(pdop * jitter()))}</PDOP_AtStore>`,
      `    <GDOP_AtStore>${num(Math.fround(gdop * jitter()))}</GDOP_AtStore>`,
      `    <HDOP_AtStore>${num(Math.fround(hdop * jitter()))}</HDOP_AtStore>`,
      `    <VDOP_AtStore>${num(Math.fround(vdop * jitter()))}</VDOP_AtStore>`,
      `    <NumberOfPositionsUsed>${epochs}</NumberOfPositionsUsed>`,
      kind === 'observed' ? `    <HorizontalStandardDeviation>${num(sn * 0.35)}</HorizontalStandardDeviation>` : '    <HorizontalStandardDeviation/>',
      kind === 'observed' ? `    <VerticalStandardDeviation>${num(baseV * 0.3)}</VerticalStandardDeviation>` : '    <VerticalStandardDeviation/>',
      '    <StartTime>',
      `        <GPSWeek>${start.week}</GPSWeek>`,
      `        <Seconds>${start.seconds}</Seconds>`,
      '    </StartTime>',
      '    <EndTime>',
      `        <GPSWeek>${end.week}</GPSWeek>`,
      `        <Seconds>${end.seconds}</Seconds>`,
      '    </EndTime>',
      '    <MonitorStatus>NotMonitored</MonitorStatus>',
      `    <RTCMAge>${num(Math.fround(this.rng.pick([0.8, 1, 1, 1, 1.2, 1.4, 1.6, 2])))}</RTCMAge>`,
      '    <Warnings>',
      `        <ExcessTiltWarning>${imu ? 'NotChecked' : 'No'}</ExcessTiltWarning>`,
      `        <ExcessTiltAtStorage>${imu ? 'NotChecked' : 'No'}</ExcessTiltAtStorage>`,
      '        <ExcessMovementWarning>No</ExcessMovementWarning>',
      '        <ExcessMovementAtStorage>No</ExcessMovementAtStorage>',
      `        <PoorPrecisionsWarning>${sky > 0.75 && this.rng.chance(0.3) ? 'Yes' : 'No'}</PoorPrecisionsWarning>`,
      '        <PoorPrecisionsAtStorage>No</PoorPrecisionsAtStorage>',
      `        <MagneticDisturbanceWarning>${imu ? 'NotSupported' : 'NotChecked'}</MagneticDisturbanceWarning>`,
      `        <MagneticDisturbanceAtStorage>${imu ? 'NotSupported' : 'NotChecked'}</MagneticDisturbanceAtStorage>`,
      '        <BadEnvironmentWarning>No</BadEnvironmentWarning>',
      '        <BadEnvironmentAtStorage>No</BadEnvironmentAtStorage>',
      `        <AINSAlignmentWarning>${imu ? 'No' : 'NotSupported'}</AINSAlignmentWarning>`,
      `        <AINSAlignmentAtStorage>${imu ? 'No' : 'NotSupported'}</AINSAlignmentAtStorage>`,
      '    </Warnings>',
      '    <SVList>',
      ...svs(this.sky.gps, used.gps, 'GPS'),
      ...svs(this.sky.glo, used.glo, 'GLONASS'),
      ...svs(this.sky.gal, used.gal, 'Galileo'),
      ...svs(this.sky.bds, used.bds, 'BeiDou'),
      '    </SVList>',
      '</QualityControl1>',
      '<QualityControl2>',
      `    <NumberOfSatellites>${total}</NumberOfSatellites>`,
      imu ? '    <ErrorScale/>' : `    <ErrorScale>${num(this.rng.uniform(0.008, 0.02))}</ErrorScale>`,
      `    <VCVxx>${num(vcv[0])}</VCVxx>`,
      `    <VCVxy>${num(vcv[1])}</VCVxy>`,
      `    <VCVxz>${num(vcv[2])}</VCVxz>`,
      `    <VCVyy>${num(vcv[3])}</VCVyy>`,
      `    <VCVyz>${num(vcv[4])}</VCVyz>`,
      `    <VCVzz>${num(vcv[5])}</VCVzz>`,
      '    <UnitVariance>1</UnitVariance>',
      '</QualityControl2>',
      ...stakeout,
      ...notesXml([...(o.note ? [o.note] : []), ...(o.deleted ? [`Deleted ${this.noteTime()}`] : [])]),
    ]);
    this.store({ ...held, name: o.name, code: o.code, id, surveyMethod: network ? 'NetworkRTK' : 'RTK', classification, features: features.join('\n'), geo, hasElevation: true }, !!o.deleted || kind === 'check');
    const stored = this.points.get(o.name);
    return stored && stored.id === id ? stored : { ...held, name: o.name, code: o.code, id, surveyMethod: 'RTK', classification, features: '', geo, hasElevation: true, time: this.time };
  }

  // -------------------------------------------------------------- total station

  /** Connect the instrument: its record is written once for each day's work. */
  connect(instrument: Instrument, weather?: { pressure: number; temperature: number }): this {
    this.instrument = instrument;
    if (weather) this.weather = weather;
    this.rec('InstrumentTiltCompensatorStatusRecord', ['<Enabled>true</Enabled>']);
    this.wait(this.rng.int(30, 200));
    this.log.push({ time: this.time, kind: 'instrument', instrument, ...this.weather });
    const i = instrument;
    this.instrumentId = this.rec(
      'InstrumentRecord',
      [
        '<Type>TrimbleVXandSSeries</Type>',
        `<RefractiveIndex>${num(273.64570458809)}</RefractiveIndex>`,
        `<CarrierWavelength>${num(79.170232716506)}</CarrierWavelength>`,
        '<EDMMeasurementMode>Fine</EDMMeasurementMode>',
        '<SetHorizontalCircleMode>SetToAzimuth</SetHorizontalCircleMode>',
        '<Servo>HorizontalAndVerticalAngle</Servo>',
        '<AnglesOnlyRate>2</AnglesOnlyRate>',
        '<TurnToZero>false</TurnToZero>',
        '<AverageMeasurements>5</AverageMeasurements>',
        `<HorizontalAnglePrecision>${num(i.angle)}</HorizontalAnglePrecision>`,
        `<VerticalAnglePrecision>${num(i.angle)}</VerticalAnglePrecision>`,
        `<EDMPrecision>${num(i.edm)}</EDMPrecision>`,
        `<EDMppm>${i.ppm}</EDMppm>`,
        '<InstrumentPrecisionsSource>FromInstrument</InstrumentPrecisionsSource>',
        '<CenteringError>0</CenteringError>',
        '<BacksightCenteringError>0.003</BacksightCenteringError>',
        `<Model>${esc(i.model.replace('"', ''))}</Model>`,
        `<Serial>${i.serial}</Serial>`,
        `<FirmwareVersion>${i.firmware}</FirmwareVersion>`,
        `<UserDefinedName>${esc(i.name)}</UserDefinedName>`,
        `<InstrumentAppliedHorizontalCollimation>${num(Number(this.rng.normal(0, 0.0005).toFixed(5)))}</InstrumentAppliedHorizontalCollimation>`,
        `<InstrumentAppliedVerticalCollimation>${num(Number(this.rng.normal(0, 0.0005).toFixed(5)))}</InstrumentAppliedVerticalCollimation>`,
        `<TrunionAxisTiltCorrection>${num(Number(this.rng.normal(0, 0.0006).toFixed(5)))}</TrunionAxisTiltCorrection>`,
        '<InstrumentAppliedAutolockHorizontalCollimation>0</InstrumentAppliedAutolockHorizontalCollimation>',
        `<InstrumentAppliedAutolockVerticalCollimation>${num(Number(this.rng.normal(0, 0.0002).toFixed(5)))}</InstrumentAppliedAutolockVerticalCollimation>`,
        '<InstrumentAppliedEDMConstant>0</InstrumentAppliedEDMConstant>',
        '<AtmosphericCorrectionCoefficient>293.682</AtmosphericCorrectionCoefficient>',
      ],
      this.id(1),
    );
    return this;
  }

  private targetId(t: Target): string {
    const key = `${t.name}|${t.height}|${t.constant}`;
    const known = this.targetIds.get(key);
    if (known) return known;
    const id = this.rec('TargetRecord', [
      `<Name>${esc(t.name)}</Name>`,
      `<PrismType>${t.prism}</PrismType>`,
      `<PrismConstant>${num(t.constant)}</PrismConstant>`,
      `<TargetHeight>${num(t.height)}</TargetHeight>`,
      '<RawTargetHeight>',
      '    <MeasurementMethod>TrueHeight</MeasurementMethod>',
      `    <MeasuredHeight>${num(t.height)}</MeasuredHeight>`,
      '    <HorizontalOffset>0</HorizontalOffset>',
      '    <VerticalOffset>0</VerticalOffset>',
      '</RawTargetHeight>',
      ...(t.prism === 'VXSSeriesMultiTrack' && t.remoteId ? [`<RemoteTargetID>${t.remoteId}</RemoteTargetID>`] : []),
    ]);
    this.targetIds.set(key, id);
    return id;
  }

  /** Ellipsoid height of a grid position at an elevation. */
  private ellipsoidHeight(p: Grid, elevation: number): number {
    const g = toGeo(this.zone, p.n, p.e);
    return elevation + this.opts.geoidN(g.lat, g.lon);
  }

  /** What the instrument reads to a target, from where things really are. */
  private observe(trueStation: Grid3, hi: number, to: Grid3, target: Target, ppm: number): { azimuth: number; zenith: number; edm: number } {
    const hd = Math.hypot(to.n - trueStation.n, to.e - trueStation.e);
    const half = { n: (trueStation.n + to.n) / 2, e: (trueStation.e + to.e) / 2 };
    const prismElevation = to.z + target.height;
    const scale = combinedScale(this.zone, half.n, half.e, this.ellipsoidHeight(half, prismElevation));
    const level = hd / scale;
    const rise = prismElevation - (trueStation.z + hi) - (level * level) / (2 * EARTH_RADIUS);
    const slope = Math.hypot(level, rise);
    const bent = Math.atan2(level, rise);
    // The line of sight bends toward the earth: the circle reads a little less.
    const zenith = bent - (0.142 * slope * Math.sin(bent)) / (2 * EARTH_RADIUS);
    return { azimuth: azimuth(trueStation, to), zenith: zenith / RAD, edm: slope / (1 + ppm * 1e-6) - target.constant };
  }

  /** Grid position of a reading, worked out as Trimble Access does it. */
  private reduce(az: number, zenithDeg: number, edm: number, target: Target): Grid3 {
    const s = this.setup!;
    const slope = (edm + target.constant) * (1 + s.ppm * 1e-6);
    let zenith = zenithDeg * RAD;
    zenith += (0.142 * slope * Math.sin(zenith)) / (2 * EARTH_RADIUS);
    const level = slope * Math.sin(zenith);
    const rise = slope * Math.cos(zenith) + (level * level) / (2 * EARTH_RADIUS);
    const from = s.station;
    const end = (scale: number) => ({ n: from.n + level * scale * Math.cos(az * RAD), e: from.e + level * scale * Math.sin(az * RAD) });
    const stationHeight = from.geo?.h ?? this.ellipsoidHeight(from, from.z);
    let out = end(combinedScale(this.zone, from.n, from.e, stationHeight));
    const half = { n: (from.n + out.n) / 2, e: (from.e + out.e) / 2 };
    const prism = from.z + s.hi + rise;
    out = end(combinedScale(this.zone, half.n, half.e, from.geo ? from.geo.h + s.hi + rise : this.ellipsoidHeight(half, prism)));
    return { ...out, z: from.z + s.hi + rise - target.height };
  }

  /**
   * Set up on a known point and sight a known backsight. `truth` is where
   * the two marks really are, when that differs from what the job has for
   * them (it always does, a little).
   */
  stationSetup(o: { station: string; hi: number; backsight: string; target: Target; truth?: { station?: Grid3; backsight?: Grid3 }; measureBacksight?: boolean; pressure?: number; temperature?: number }): this {
    if (!this.instrument) throw new Error('Connect an instrument first');
    const station = this.points.get(o.station);
    const backsight = this.points.get(o.backsight);
    if (!station || !backsight) throw new Error(`Setup needs ${o.station} and ${o.backsight} in the job`);
    this.targetIds.clear();
    if (o.pressure !== undefined) this.weather.pressure = o.pressure;
    if (o.temperature !== undefined) this.weather.temperature = o.temperature;
    const pressure = Math.round(this.weather.pressure * 10) / 10;
    const temperature = this.weather.temperature;
    // The instrument's own correction for the air, in parts per million.
    const ppm = atmosphericPpm(pressure, temperature);
    const atmosphereId = this.rec('AtmosphereRecord', atmosphereBody(pressure, temperature, ppm));
    const stationId = this.rec('StationRecord', stationBody({ station: o.station, hi: o.hi, instrumentId: this.instrumentId, atmosphereId, sights: 1, points: 1, type: 'StationSetup' }));
    const bsAzimuth = azimuth(station, backsight);
    const trueStation = o.truth?.station ?? station;
    const trueBacksight = o.truth?.backsight ?? backsight;
    // The circle is set to the azimuth, to the nearest reading the instrument holds.
    const bsCircle = bsAzimuth + this.rng.normal(0, 0.00002);
    const backBearingId = this.rec('BackBearingRecord', [
      `<StationRecordID>${stationId}</StationRecordID>`,
      `<Station>${esc(o.station)}</Station>`,
      `<BackSight>${esc(o.backsight)}</BackSight>`,
      `<Face1HorizontalCircle>${num(bsCircle)}</Face1HorizontalCircle>`,
      '<Face2HorizontalCircle/>',
      '<OrientationCorrection>0</OrientationCorrection>',
      '<OrientationCorrectionStandardError/>',
    ]);
    this.setup = {
      stationId,
      backBearingId,
      station,
      trueStation,
      hi: o.hi,
      bsAzimuth,
      // Centering on both marks is part of every angle turned from here.
      trueBsAzimuth: azimuth(trueStation, trueBacksight) + (this.rng.normal(0, 0.0015) / Math.max(5, Math.hypot(trueBacksight.n - trueStation.n, trueBacksight.e - trueStation.e))) / RAD,
      bsCircle,
      ppm,
      pressure,
      temperature,
    };
    this.log.push({ time: this.time, kind: 'setup', station, hi: o.hi, backsight: o.backsight, azimuth: bsAzimuth });
    if (o.measureBacksight !== false) {
      this.shoot({ name: o.backsight, code: backsight.code, pos: trueBacksight, target: o.target, classification: 'BackSight' }, true);
    }
    return this;
  }

  /**
   * Set up anywhere and work out where that is from two or more known points:
   * a resection. Each is sighted on both faces. The place and the direction of
   * the circle are the least squares fit to every angle and distance, and what
   * is left over is stored with each sight, as Trimble Access does it.
   */
  resection(o: { station: string; code?: string; at: Grid3; hi: number; to: { name: string; target: Target; truth?: Grid3 }[]; sets?: number; note?: string }): StoredPoint {
    const i = this.instrument;
    if (!i) throw new Error('Connect an instrument first');
    if (o.to.length < 2) throw new Error('A resection needs two known points or more');
    this.targetIds.clear();
    const pressure = Math.round(this.weather.pressure * 10) / 10;
    const temperature = this.weather.temperature;
    const ppm = atmosphericPpm(pressure, temperature);
    const known = o.to.map((t) => {
      const point = this.points.get(t.name);
      if (!point) throw new Error(`Resection from ${t.name}, which is not in the job`);
      return { ...t, point, truth: t.truth ?? point };
    });
    // The circle is wherever it was left. Everything is read first: the setup's records come before the sights but hold what they gave.
    const zero = this.rng.uniform(0, 360);
    const [c, v] = [this.rng.normal(0, 1.5 / 3600), this.rng.normal(0, 1.5 / 3600)];
    const center = known.map(() => ({ n: this.rng.normal(0, 0.0007), e: this.rng.normal(0, 0.0007) }));
    const sights: { k: number; face2: boolean; circle: number; zenith: number; edm: number; time: number }[] = [];
    const started = this.clock;
    const look = (k: number, face2: boolean) => {
      this.wait(this.rng.int(12, 40));
      const t = known[k];
      const at = { n: t.truth.n + center[k].n, e: t.truth.e + center[k].e, z: t.truth.z };
      const obs = this.observe(o.at, o.hi, at, t.target, ppm);
      const reach = Math.hypot(at.n - o.at.n, at.e - o.at.e);
      sights.push({
        k, face2, time: this.clock,
        circle: wrap360(obs.azimuth - zero + (face2 ? 180 - c : c) + this.rng.normal(0, i.angle)),
        zenith: obs.zenith + (face2 ? -v : v) + this.rng.normal(0, i.angle),
        edm: obs.edm + this.rng.normal(0, (i.edm + i.ppm * 1e-6 * reach) * 0.6),
      });
    };
    for (let set = 0; set < (o.sets ?? 1); set++) {
      known.forEach((_, k) => look(k, false));
      for (let k = known.length - 1; k >= 0; k--) look(k, true);
    }
    const ended = this.clock;

    // Distances level with the instrument and on the grid, and how far each target's mark is above the setup's.
    const leveled = sights.map((s) => {
      const t = known[s.k];
      const slope = (s.edm + t.target.constant) * (1 + ppm * 1e-6);
      const zen = s.zenith * RAD + (0.142 * slope * Math.sin(s.zenith * RAD)) / (2 * EARTH_RADIUS);
      const level = slope * Math.sin(zen);
      const rise = slope * Math.cos(zen) + (level * level) / (2 * EARTH_RADIUS);
      const half = { n: (o.at.n + t.point.n) / 2, e: (o.at.e + t.point.e) / 2 };
      const hd = level * combinedScale(this.zone, half.n, half.e, this.ellipsoidHeight(half, t.point.z + t.target.height));
      return { hd, up: o.hi + rise - t.target.height, circle: wrap360(s.circle - (s.face2 ? 180 : 0)), slope };
    });
    let [n, e, turn] = [o.at.n + 0.5, o.at.e - 0.5, zero];
    let inverse: number[][] = [];
    const [wa, wd] = [1 / (i.angle * RAD), 1 / i.edm];
    for (let pass = 0; pass < 6; pass++) {
      const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      const u = [0, 0, 0];
      const add = (row: number[], l: number, w: number) => {
        for (let a = 0; a < 3; a++) {
          u[a] += row[a] * l * w * w;
          for (let b = 0; b < 3; b++) N[a][b] += row[a] * row[b] * w * w;
        }
      };
      sights.forEach((s, j) => {
        const t = known[s.k].point;
        const [dn, de] = [t.n - n, t.e - e];
        const d = Math.hypot(dn, de);
        add([de / (d * d), -dn / (d * d), -1], angleDiff(leveled[j].circle, wrap360(azimuth({ n, e }, t) - turn)) * RAD, wa);
        add([-dn / d, -de / d, 0], leveled[j].hd - d, wd);
      });
      inverse = invert3(N);
      const x = inverse.map((row) => row[0] * u[0] + row[1] * u[1] + row[2] * u[2]);
      n += x[0];
      e += x[1];
      turn += x[2] / RAD;
    }
    const ups = sights.map((s, j) => known[s.k].point.z - leveled[j].up);
    const z = ups.reduce((a, b) => a + b, 0) / ups.length;
    const zError = Math.sqrt(ups.reduce((a, b) => a + (b - z) ** 2, 0) / Math.max(1, ups.length - 1) / ups.length);
    // A place found from sights is stored to the tenth of a millimeter like any other.
    const place = { n, e, z };
    turn = wrap360(turn);

    this.clock = started;
    const atmosphereId = this.rec('AtmosphereRecord', atmosphereBody(pressure, temperature, ppm));
    const stationId = this.rec('StationRecord', stationBody({ station: o.station, hi: o.hi, instrumentId: this.instrumentId, atmosphereId, sights: sights.length, points: known.length, type: 'StandardResection' }));
    const of = (k: number, face2: boolean) => {
      const list = sights.filter((s) => s.k === k && s.face2 === face2).map((s) => s.circle);
      return wrap360(list[0] + list.reduce((a, x) => a + angleDiff(x, list[0]), 0) / list.length);
    };
    const [f1, f2] = [of(0, false), of(0, true)];
    // The sight the setup is hung on: its circle, and the azimuth the fit gives it.
    const circle0 = wrap360(f1 + angleDiff(wrap360(f2 - 180), f1) / 2);
    const backBearingId = this.rec('BackBearingRecord', [
      `<StationRecordID>${stationId}</StationRecordID>`,
      `<Station>${esc(o.station)}</Station>`,
      `<BackSight>${esc(known[0].name)}</BackSight>`,
      `<Face1HorizontalCircle>${num(f1)}</Face1HorizontalCircle>`,
      `<Face2HorizontalCircle>${num(f2)}</Face2HorizontalCircle>`,
      `<OrientationCorrection>${num(turn)}</OrientationCorrection>`,
      `<OrientationCorrectionStandardError>${num(Math.sqrt(inverse[2][2]) / RAD)}</OrientationCorrectionStandardError>`,
    ]);
    const ids = sights.map((s, j) => {
      const t = known[s.k];
      this.clock = s.time;
      const targetId = this.targetId(t.target);
      const az = (wrap360(leveled[j].circle + turn) * Math.PI) / 180;
      return this.rec('PointRecord', [
        `<Name>${esc(t.name)}</Name>`,
        `<Code>${esc(t.point.code)}</Code>`,
        '<Method>DirectReading</Method>',
        '<SurveyMethod>Fix</SurveyMethod>',
        '<Classification>BackSight</Classification>',
        '<Deleted>false</Deleted>',
        '',
        '<Circle>',
        `    <HorizontalCircle>${num(s.circle)}</HorizontalCircle>`,
        `    <VerticalCircle>${num(s.face2 ? 360 - s.zenith : s.zenith)}</VerticalCircle>`,
        `    <EDMDistance>${num(s.edm)}</EDMDistance>`,
        `    <Face>Face${s.face2 ? 2 : 1}</Face>`,
        `    <HorizontalCircleStandardError>${num(i.angle)}</HorizontalCircleStandardError>`,
        `    <VerticalCircleStandardError>${num(i.angle)}</VerticalCircleStandardError>`,
        `    <EDMDistanceStandardError>${num(i.edm + i.ppm * 1e-6 * s.edm)}</EDMDistanceStandardError>`,
        '    <EDMMeasurementMode>Fine</EDMMeasurementMode>',
        '</Circle>',
        `<StationID>${stationId}</StationID>`,
        `<BackBearingID>${backBearingId}</BackBearingID>`,
        `<TargetID>${targetId}</TargetID>`,
        `<Pressure>${num(pressure)}</Pressure>`,
        `<Temperature>${num(temperature)}</Temperature>`,
        '',
        ...gridXml('ComputedGrid', { n: n + leveled[j].hd * Math.cos(az), e: e + leveled[j].hd * Math.sin(az), z: z + leveled[j].up }),
        '',
        '<TargetLockDetails>',
        '    <TargetLocked>true</TargetLocked>',
        '    <LockType>AutoLock</LockType>',
        '</TargetLockDetails>',
      ]);
    });
    this.clock = ended;
    this.wait(this.rng.int(15, 50));
    const code = o.code ?? '';
    const features = this.featuresXml(code, undefined);
    const id = this.rec('PointRecord', [
      `<Name>${esc(o.station)}</Name>`,
      `<Code>${esc(code)}</Code>`,
      '<Method>Resection</Method>',
      '<SurveyMethod>Fix</SurveyMethod>',
      '<Classification>Normal</Classification>',
      '<Deleted>false</Deleted>',
      ...(features.length ? features : ['']),
      ...gridXml('Grid', place),
      '<ResectionStandardErrors>',
      `    <NorthStandardError>${num(Math.sqrt(inverse[0][0]))}</NorthStandardError>`,
      `    <EastStandardError>${num(Math.sqrt(inverse[1][1]))}</EastStandardError>`,
      `    <ElevationStandardError>${num(zError)}</ElevationStandardError>`,
      '</ResectionStandardErrors>',
      ...(o.note ? notesXml([o.note]) : []),
    ]);
    sights.forEach((s, j) => {
      const t = known[s.k].point;
      const az = wrap360(leveled[j].circle + turn);
      const d = Math.hypot(t.n - n, t.e - e);
      const [x, y] = [n + leveled[j].hd * Math.cos(az * RAD), e + leveled[j].hd * Math.sin(az * RAD)];
      this.rec('ResidualsRecord', [
        `<ObservationID>${ids[j]}</ObservationID>`,
        `<PointName>${esc(t.name)}</PointName>`,
        '<ObservationUsedInSolutionFor>HorizontalAndVertical</ObservationUsedInSolutionFor>',
        '',
        '<GridResidual>',
        `    <DeltaNorth>${num(t.n - x)}</DeltaNorth>`,
        `    <DeltaEast>${num(t.e - y)}</DeltaEast>`,
        `    <DeltaElevation>${num(t.z - z - leveled[j].up)}</DeltaElevation>`,
        '</GridResidual>',
        '',
        '<AngleResidual>',
        `    <HorizontalCircle>${num(angleDiff(azimuth(place, t), az))}</HorizontalCircle>`,
        `    <VerticalCircle>${num((leveled[j].up - (t.z - z)) / d / RAD)}</VerticalCircle>`,
        `    <SlopeDistance>${num(d - leveled[j].hd)}</SlopeDistance>`,
        '</AngleResidual>',
      ]);
    });
    this.store({ ...place, name: o.station, code, id, surveyMethod: 'Fix', classification: 'Normal', features: features.join('\n'), hasElevation: true }, false);
    const station = this.points.get(o.station)!;
    const back = wrap360(circle0 + turn);
    // Where the circle really points: what later shots are read from.
    this.setup = { stationId, backBearingId, station, trueStation: o.at, hi: o.hi, bsAzimuth: back, trueBsAzimuth: wrap360(circle0 + zero), bsCircle: circle0, ppm, pressure, temperature };
    this.log.push({ time: this.time, kind: 'setup', station, hi: o.hi, backsight: known[0].name, azimuth: back });
    return station;
  }

  /** Measure a point with the instrument. Returns the point as the job stored it. */
  ts(o: TsOptions): StoredPoint {
    return this.shoot(o, false);
  }

  private shoot(o: TsOptions, backsight: boolean): StoredPoint {
    const s = this.setup;
    const i = this.instrument;
    if (!s || !i) throw new Error('Set up the instrument first');
    const target = o.target ?? DR;
    const targetId = this.targetId(target);
    const obs = this.observe(s.trueStation, s.hi, o.pos, target, s.ppm);
    const dr = target.prism === 'DRTarget';
    const tracked = !dr;
    // Pointing, and a rod that leans a little at the height of the prism.
    const reach = Math.max(1.5, Math.hypot(o.pos.n - s.trueStation.n, o.pos.e - s.trueStation.e));
    const plumb = dr ? 0.002 : 0.0012 + target.height * 0.0016;
    const angleSd = Math.hypot(i.angle * (tracked ? 1 : 0.7), (o.rough ?? 0) / 3600);
    const haNoise = this.rng.normal(0, angleSd) + this.rng.normal(0, plumb) / reach / RAD;
    const circle = backsight ? s.bsCircle : wrap360(s.bsCircle + angleDiff(obs.azimuth, s.trueBsAzimuth) + haNoise);
    const zenith = obs.zenith + this.rng.normal(0, angleSd);
    const edmSd = (dr ? i.edm + 0.001 : i.edm) + i.ppm * 1e-6 * reach;
    const edm = obs.edm + this.rng.normal(0, edmSd * 0.6) + this.rng.normal(0, plumb * 0.5);
    const az = backsight ? s.bsAzimuth : wrap360(s.bsAzimuth + circle - s.bsCircle);
    const measured = this.reduce(az, zenith, edm, target);
    this.log.push({
      time: this.time, kind: 'shot', name: o.name, code: o.code, check: backsight || o.classification === 'Check', note: o.note,
      reading: { right: wrap360(circle - s.bsCircle), zenith, slope: (edm + target.constant) * (1 + s.ppm * 1e-6), height: target.height, reflectorless: dr },
    });
    const classification = o.classification ?? (o.design ? 'Stakeout' : 'Normal');
    const features = backsight ? [] : this.featuresXml(o.code, o.attrsOf ? { ...o.attrs, ...o.attrsOf(measured) } : o.attrs);
    const mode = dr || backsight ? (dr ? 'Track' : 'Fine') : 'Track';
    const multi = target.prism === 'VXSSeriesMultiTrack';
    const stakeout = o.design ? stakeoutXml(o.design, measured) : [];
    const hd = Math.hypot(measured.n - s.station.n, measured.e - s.station.e);
    const id = this.rec('PointRecord', [
      `<Name>${esc(o.name)}</Name>`,
      `<Code>${esc(o.code)}</Code>`,
      '<Method>DirectReading</Method>',
      '<SurveyMethod>Fix</SurveyMethod>',
      `<Classification>${classification}</Classification>`,
      `<Deleted>${o.deleted ? 'true' : 'false'}</Deleted>`,
      ...(features.length ? features : ['']),
      '<Circle>',
      `    <HorizontalCircle>${num(circle)}</HorizontalCircle>`,
      `    <VerticalCircle>${num(zenith)}</VerticalCircle>`,
      `    <EDMDistance>${num(edm)}</EDMDistance>`,
      '    <Face>Face1</Face>',
      `    <HorizontalCircleStandardError>${num(i.angle)}</HorizontalCircleStandardError>`,
      `    <VerticalCircleStandardError>${num(i.angle)}</VerticalCircleStandardError>`,
      `    <EDMDistanceStandardError>${num(i.edm + (dr ? 0.002 : 0) + i.ppm * 1e-6 * edm)}</EDMDistanceStandardError>`,
      `    <EDMMeasurementMode>${mode}</EDMMeasurementMode>`,
      ...(multi ? [`    <RawVerticalCircle>${num(zenith - 0.0004 * Math.cos(zenith * RAD) - this.rng.uniform(0, 0.0008))}</RawVerticalCircle>`, `    <RawEDMDistance>${num(Number((edm + this.rng.uniform(-0.0004, 0.0004)).toFixed(5)))}</RawEDMDistance>`] : []),
      '</Circle>',
      `<StationID>${s.stationId}</StationID>`,
      `<BackBearingID>${s.backBearingId}</BackBearingID>`,
      `<TargetID>${targetId}</TargetID>`,
      `<Pressure>${num(s.pressure)}</Pressure>`,
      `<Temperature>${num(s.temperature)}</Temperature>`,
      '',
      ...gridXml('ComputedGrid', measured),
      '',
      '<TargetLockDetails>',
      `    <TargetLocked>${tracked ? 'true' : 'false'}</TargetLocked>`,
      `    <LockType>${tracked ? 'AutoLock' : 'NoLock'}</LockType>`,
      '</TargetLockDetails>',
      ...(backsight
        ? ['', '<ObservationPolarDeltas>', '    <Azimuth/>', `    <HorizontalDistance>${num(Math.hypot(s.station.n - this.points.get(o.name)!.n, s.station.e - this.points.get(o.name)!.e) - hd)}</HorizontalDistance>`, `    <VerticalDistance>${num(this.points.get(o.name)!.z - measured.z)}</VerticalDistance>`, '</ObservationPolarDeltas>']
        : []),
      ...stakeout,
      ...notesXml([...(o.note ? [o.note] : []), ...(o.deleted ? [`Deleted ${this.noteTime()}`] : [])]),
    ]);
    const keep = !backsight && !o.deleted && classification !== 'Check';
    this.store({ ...measured, name: o.name, code: o.code, id, surveyMethod: 'Fix', classification, features: features.join('\n'), hasElevation: true }, !keep);
    return keep ? this.points.get(o.name)! : { ...measured, name: o.name, code: o.code, id, surveyMethod: 'Fix', classification, features: '', hasElevation: true, time: this.time };
  }

  /**
   * Angles turned in sets from the backsight to one or more foresights, on
   * both faces: a traverse leg, or a round of monitoring points. The mean of
   * the sets is what is stored. A Carlson raw file keeps every pointing;
   * JobXML has each one as a shot on its face, and then a mean turned angle
   * for each point.
   */
  turnSets(o: { backsight: { target: Target; truth?: Grid3 }; to: { name: string; code: string; pos: Grid3; target: Target; note?: string; attrs?: Attrs }[]; sets?: number }): StoredPoint[] {
    const s = this.setup;
    const i = this.instrument;
    if (!s || !i) throw new Error('Set up the instrument first');
    const back = this.log.findLast((e) => e.kind === 'setup');
    if (back?.kind !== 'setup') throw new Error('No setup to turn sets from');
    const backName = back.backsight;
    const readings: Extract<JobEvent, { kind: 'sets' }>['readings'] = [];
    const sums = new Map(o.to.map((t) => [t.name, [] as { right: number; zenith: number; edm: number }[]]));
    // What is left of the instrument's collimation, which the two faces cancel.
    const c = this.rng.normal(0, 1.5 / 3600);
    const v = this.rng.normal(0, 1.5 / 3600);
    const aim = (name: string, code: string, pos: Grid3, target: Target, face2: boolean, trueRight: number) => {
      const obs = this.observe(s.trueStation, s.hi, pos, target, s.ppm);
      const reach = Math.hypot(pos.n - s.trueStation.n, pos.e - s.trueStation.e);
      const right = wrap360(trueRight + (face2 ? 180 - c : c) + this.rng.normal(0, i.angle));
      const zenith = obs.zenith + (face2 ? -v : v) + this.rng.normal(0, i.angle);
      const edm = obs.edm + this.rng.normal(0, (i.edm + i.ppm * 1e-6 * reach) * 0.6);
      const slope = (edm + target.constant) * (1 + s.ppm * 1e-6);
      const circle = wrap360(s.bsCircle + right);
      if (name === backName && face2) this.face2Backsight(s.backBearingId, circle);
      this.rec('PointRecord', [
        `<Name>${esc(name)}</Name>`,
        `<Code>${esc(code)}</Code>`,
        '<Method>DirectReading</Method>',
        '<SurveyMethod>Fix</SurveyMethod>',
        `<Classification>${name === backName ? 'BackSight' : 'Normal'}</Classification>`,
        '<Deleted>false</Deleted>',
        '',
        '<Circle>',
        `    <HorizontalCircle>${num(circle)}</HorizontalCircle>`,
        `    <VerticalCircle>${num(face2 ? 360 - zenith : zenith)}</VerticalCircle>`,
        `    <EDMDistance>${num(edm)}</EDMDistance>`,
        `    <Face>Face${face2 ? 2 : 1}</Face>`,
        `    <HorizontalCircleStandardError>${num(i.angle)}</HorizontalCircleStandardError>`,
        `    <VerticalCircleStandardError>${num(i.angle)}</VerticalCircleStandardError>`,
        `    <EDMDistanceStandardError>${num(i.edm + i.ppm * 1e-6 * edm)}</EDMDistanceStandardError>`,
        '    <EDMMeasurementMode>Fine</EDMMeasurementMode>',
        '</Circle>',
        `<StationID>${s.stationId}</StationID>`,
        `<BackBearingID>${s.backBearingId}</BackBearingID>`,
        `<TargetID>${this.targetId(target)}</TargetID>`,
        `<Pressure>${num(s.pressure)}</Pressure>`,
        `<Temperature>${num(s.temperature)}</Temperature>`,
        '',
        ...gridXml('ComputedGrid', this.reduce(wrap360(s.bsAzimuth + right - (face2 ? 180 : 0)), zenith, edm, target)),
      ]);
      return { right, zenith, edm, reading: { right, zenith: face2 ? 360 - zenith : zenith, slope, height: target.height } };
    };
    for (let set = 0; set < (o.sets ?? 2); set++) {
      const backPos = o.backsight.truth ?? this.points.get(backName)!;
      const look = (face2: boolean) => {
        this.wait(this.rng.int(6, 14));
        const b = aim(backName, this.points.get(backName)?.code ?? '', backPos, o.backsight.target, face2, 0);
        readings.push({ role: face2 ? 'BR' : 'BD', name: backName, code: this.points.get(backName)?.code ?? '', reading: b.reading });
        return b;
      };
      const ahead = (face2: boolean) => {
        const list = o.to.map((t) => {
          this.wait(this.rng.int(6, 14));
          const a = aim(t.name, t.code, t.pos, t.target, face2, wrap360(azimuth(s.trueStation, t.pos) - s.trueBsAzimuth));
          readings.push({ role: face2 ? 'FR' : 'FD', name: t.name, code: t.code, reading: a.reading });
          return { t, a };
        });
        return list;
      };
      // Backsight, foresights, turn over, foresights, backsight.
      const b1 = look(false);
      const f1 = ahead(false);
      this.wait(this.rng.int(8, 20));
      const f2 = ahead(true);
      const b2 = look(true);
      for (const { t, a } of f1) sums.get(t.name)!.push({ right: wrap360(a.right - b1.right), zenith: a.zenith, edm: a.edm });
      for (const { t, a } of f2) sums.get(t.name)!.push({ right: wrap360(a.right - b2.right), zenith: a.zenith, edm: a.edm });
    }
    this.log.push({ time: this.time, kind: 'sets', readings });
    return o.to.map((t) => {
      const all = sums.get(t.name)!;
      const first = all[0].right;
      const right = first + all.reduce((x, y) => x + angleDiff(y.right, first), 0) / all.length;
      const mean = (k: 'zenith' | 'edm') => all.reduce((x, y) => x + y[k], 0) / all.length;
      const [zenith, edm] = [mean('zenith'), mean('edm')];
      const error = (d: number[]) => Math.sqrt(d.reduce((x, y) => x + y * y, 0) / Math.max(1, d.length - 1) / d.length);
      const pos = this.reduce(wrap360(s.bsAzimuth + right), zenith, edm, t.target);
      const features = t.attrs ? this.featuresXml(t.code, t.attrs) : [];
      const id = this.rec('PointRecord', [
        `<Name>${esc(t.name)}</Name>`,
        `<Code>${esc(t.code)}</Code>`,
        '<Method>MeanTurnedAngle</Method>',
        '<SurveyMethod>Fix</SurveyMethod>',
        '<Classification>MTA</Classification>',
        '<Deleted>false</Deleted>',
        ...(features.length ? features : ['']),
        '<MTA>',
        `    <HorizontalCircle>${num(wrap360(right))}</HorizontalCircle>`,
        `    <VerticalCircle>${num(zenith)}</VerticalCircle>`,
        `    <EDMDistance>${num(edm)}</EDMDistance>`,
        `    <HorizontalCircleStandardError>${num(error(all.map((x) => angleDiff(x.right, right))))}</HorizontalCircleStandardError>`,
        `    <VerticalCircleStandardError>${num(error(all.map((x) => x.zenith - zenith)))}</VerticalCircleStandardError>`,
        `    <EDMDistanceStandardError>${num(error(all.map((x) => x.edm - edm)))}</EDMDistanceStandardError>`,
        `    <NumberOfHorizontalAngles>${all.length / 2}</NumberOfHorizontalAngles>`,
        `    <NumberOfVerticalAngles>${all.length / 2}</NumberOfVerticalAngles>`,
        `    <NumberOfDistances>${all.length}</NumberOfDistances>`,
        '</MTA>',
        `<StationID>${s.stationId}</StationID>`,
        `<BackBearingID>${s.backBearingId}</BackBearingID>`,
        `<TargetID>${this.targetId(t.target)}</TargetID>`,
        '',
        ...gridXml('ComputedGrid', pos),
        ...(t.note ? notesXml([t.note]) : []),
      ]);
      this.store({ ...pos, name: t.name, code: t.code, id, surveyMethod: 'Fix', classification: 'MTA', features: features.join('\n'), hasElevation: true }, false);
      return this.points.get(t.name)!;
    });
  }

  /** The circle on the backsight on face 2, once it has been read. */
  private face2Backsight(id: string, circle: number) {
    const k = this.records.findLastIndex((r) => r.includes(`<BackBearingRecord ID="${id}"`));
    if (k >= 0) this.records[k] = this.records[k].replace('<Face2HorizontalCircle/>', `<Face2HorizontalCircle>${num(circle)}</Face2HorizontalCircle>`);
  }

  // -------------------------------------------------------------- output

  /** The points as the job has them, in the order they were first stored. */
  list(): StoredPoint[] {
    return this.order.map((n) => this.points.get(n)!).filter(Boolean);
  }

  /** The job as a JobXML file. */
  toJxl(): string {
    this.endSurvey();
    const o = this.opts;
    const sw = o.software ?? SOFTWARE;
    const units = o.units ?? 'USSurveyFeet';
    const reductions = this.list().map((p) => {
      const lines = ['        <Point>', `            <ID>${p.id}</ID>`, `            <Name>${esc(p.name)}</Name>`, `            <Code>${esc(p.code)}</Code>`, `            <SurveyMethod>${p.surveyMethod}</SurveyMethod>`, `            <Classification>${p.classification}</Classification>`];
      if (p.features) lines.push(...p.features.split('\n').map((l) => (l ? `            ${l}` : '')));
      if (p.geo) lines.push(...wgsXml('WGS84', p.geo).map((l) => `            ${l}`), '');
      lines.push(...gridXml('Grid', p, !p.hasElevation).map((l) => `            ${l}`), '        </Point>');
      return lines.join('\n');
    });
    const mid = this.list()[Math.floor(this.list().length / 2)];
    const at = mid ? toGeo(this.zone, mid.n, mid.e) : toGeo(this.zone, this.zone.y0, this.zone.x0);
    const here = toGrid(this.zone, at.lat, at.lon);
    const csf = combinedScale(this.zone, here.n, here.e, o.projectHeight);
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<JOBFile jobName="${esc(o.name)}" version="${sw[3]}" product="Trimble Access" productVersion="${sw[0]}" productDBVersion="${sw[1]}" controllerSerialNumber="${o.controllerSerial}" originalProductVersion="${sw[2]}" linkedProjectId="" TimeStamp="${o.created}"`,
      '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
      `         xsi:schemaLocation="http://www.trimble.com/schema/JobXML/6_3 http://www.trimble.com/schema/JobXML/6_3/JobXMLSchema-${sw[3]}.xsd">`,
      '    <FieldBook>',
      '',
      this.records.join('\n\n'),
      '    </FieldBook>',
      '',
      '    <Reductions>',
      '',
      reductions.join('\n\n'),
      '    </Reductions>',
      '',
      '    <Environment>',
      '',
      '        <DisplaySettings>',
      ...unitsBody(units, 'DRMS').map((l) => `            ${l}`),
      '        </DisplaySettings>',
      '',
      '        <CoordinateSystem>',
      ...coordinateSystemBody(this.zone).map((l) => `            ${l}`),
      '            <Ellipsoid>',
      ...ellipsoidBody().map((l) => `                ${l}`),
      '            </Ellipsoid>',
      ...projectionBody(this.zone, o.projectHeight, true).map((l) => `            ${l}`),
      '            <Datum>',
      ...datumBody(this.zone).map((l) => `                ${l}`),
      '            </Datum>',
      '            <DisplacementModels>',
      ...displacementModels().map((l) => `                ${l}`),
      '            </DisplacementModels>',
      '            <KinematicTransformations>',
      ...kinematicTransformations().map((l) => `                ${l}`),
      '            </KinematicTransformations>',
      '            <ReferenceFrameTransformations>',
      ...frameTransformations(this.zone).map((l) => `                ${l}`),
      '            </ReferenceFrameTransformations>',
      '            <HorizontalAdjustment>',
      ...this.horizontalBody().map((l) => `                ${l}`),
      '            </HorizontalAdjustment>',
      '            <VerticalAdjustment>',
      ...this.verticalBody().map((l) => `                ${l}`),
      '            </VerticalAdjustment>',
      '            <CombinedScaleFactor>',
      '                <Location>',
      `                    <Latitude>${num(at.lat)}</Latitude>`,
      `                    <Longitude>${num(at.lon)}</Longitude>`,
      `                    <Height>${num(o.projectHeight)}</Height>`,
      '                </Location>',
      `                <Scale>${num(csf)}</Scale>`,
      '            </CombinedScaleFactor>',
      '        </CoordinateSystem>',
      '    </Environment>',
      '</JOBFile>',
      '',
    ].join('\n');
  }

  /** The job's points as a comma-delimited file: name, north, east, elevation, code, in the job's unit. */
  toCsv(filter: (p: StoredPoint) => boolean = () => true): string {
    const u = (this.opts.units ?? 'USSurveyFeet') === 'Meters' ? 1 : FT;
    return (
      this.list()
        .filter(filter)
        .map((p) => `${p.name},${(p.n / u).toFixed(3)},${(p.e / u).toFixed(3)},${p.hasElevation ? (p.z / u).toFixed(3) : ''},${p.code}`)
        .join('\r\n') + '\r\n'
    );
  }
}

// ---------------------------------------------------------------- pieces of records

function isDaylight(local: Date): boolean {
  // Second Sunday of March to the first Sunday of November.
  const y = local.getUTCFullYear();
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return Date.UTC(y, month, 1 + ((7 - first) % 7) + (n - 1) * 7, 2);
  };
  const t = local.getTime();
  return t >= nthSunday(2, 2) && t < nthSunday(10, 1);
}

/** Atmospheric correction of a Trimble S series EDM, parts per million. */
function atmosphericPpm(pressureMbar: number, temperatureC: number): number {
  return 273.64570458809 - (79.170232716506 * pressureMbar) / (273.15 + temperatureC);
}

function attributeXml(a: AttrSrc, given: string | number | undefined): string[] {
  const out = ['<Attribute>', `    <Name>${esc(a.name)}</Name>`];
  const value = (v: string) => (v === '' ? '    <Value/>' : `    <Value>${esc(v)}</Value>`);
  switch (a.type) {
    case 'list': {
      const index = given !== undefined ? a.items.indexOf(String(given)) : (a.pick ?? -1);
      if (given !== undefined && index < 0) throw new Error(`"${given}" is not a choice of ${a.name}: ${a.items.join(' | ')}`);
      out.push(value(index >= 0 ? a.items[index] : ''), '    <Type>Menu</Type>');
      if (index >= 0) out.push(`    <ItemIndex>${index}</ItemIndex>`);
      break;
    }
    case 'text':
      out.push(value(given === undefined ? '' : String(given)), '    <Type>Text</Type>');
      break;
    case 'number':
      out.push(value(given === undefined ? '' : Number(given).toFixed(a.decimals)), '    <Type>Numeric</Type>');
      break;
    case 'count':
      out.push(value(given === undefined ? '' : String(Math.round(Number(given)))), '    <Type>Numeric</Type>');
      break;
    case 'photo':
      out.push(value(given === undefined ? '' : String(given)), '    <Type>Photo</Type>');
      break;
  }
  out.push('</Attribute>');
  return out;
}

function notesXml(notes: string[]): string[] {
  return notes.length ? ['<Notes>', ...notes.map((n) => `    <Note>${esc(n)}</Note>`), '</Notes>'] : [];
}

function gridXml(tag: string, p: Grid3, noElevation = false): string[] {
  return [`<${tag}>`, `    <North>${num(p.n)}</North>`, `    <East>${num(p.e)}</East>`, noElevation ? '    <Elevation/>' : `    <Elevation>${num(p.z)}</Elevation>`, `</${tag}>`];
}

function wgsXml(tag: string, g: Geo & { h: number }): string[] {
  return [`<${tag}>`, `    <Latitude>${num(g.lat)}</Latitude>`, `    <Longitude>${num(g.lon)}</Longitude>`, `    <Height>${num(g.h)}</Height>`, `</${tag}>`];
}

function stakeoutXml(design: NonNullable<RtkOptions['design']>, measured: Grid3): string[] {
  if (design.road) {
    const road = design.road;
    const at = road.locate(measured);
    return [
      '<Stakeout>',
      '    <RoadDesign>',
      `        <Name>${esc(road.name)}</Name>`,
      design.code ? `        <Code>${esc(design.code)}</Code>` : '        <Code/>',
      '        <StakeoutMethod>StationAndOffset</StakeoutMethod>',
      `        <Station>${num(road.station)}</Station>`,
      '        <StationClass>CrossSection</StationClass>',
      `        <Offset>${num(road.offset)}</Offset>`,
      design.noElevation ? '        <Elevation/>' : `        <Elevation>${num(design.pos.z)}</Elevation>`,
      '        <OriginalDesignElevation/>',
      '        <HorizontalConstructionOffsetApplied>Horizontal</HorizontalConstructionOffsetApplied>',
      '        <VerticalConstructionOffsetApplied>Vertically</VerticalConstructionOffsetApplied>',
      '        <HorizontalConstructionOffsetCalculated>false</HorizontalConstructionOffsetCalculated>',
      '        <HorizontalConstructionOffset>0</HorizontalConstructionOffset>',
      '        <VerticalConstructionOffset>0</VerticalConstructionOffset>',
      '        <StationConstructionOffset>0</StationConstructionOffset>',
      '    </RoadDesign>',
      '    <LinearDeltas>',
      `        <DeltaStation>${num(road.station - at.station)}</DeltaStation>`,
      `        <DeltaOffset>${num(road.offset - at.offset)}</DeltaOffset>`,
      design.noElevation ? '        <DeltaElevation/>' : `        <DeltaElevation>${num(design.pos.z - measured.z)}</DeltaElevation>`,
      '        <DeltaPerpendicularElevation/>',
      '        <DeltaAlongLine/>',
      '        <DeltaFromLine/>',
      '        <GradeToLine/>',
      '    </LinearDeltas>',
      '',
      '    <GridDeltas>',
      `        <DeltaNorth>${num(design.pos.n - measured.n)}</DeltaNorth>`,
      `        <DeltaEast>${num(design.pos.e - measured.e)}</DeltaEast>`,
      design.noElevation ? '        <DeltaElevation/>' : `        <DeltaElevation>${num(design.pos.z - measured.z)}</DeltaElevation>`,
      '    </GridDeltas>',
      '</Stakeout>',
    ];
  }
  return [
    '<Stakeout>',
    '    <PointDesign>',
    `        <Name>${esc(design.name)}</Name>`,
    `        <Code>${esc(design.code)}</Code>`,
    '        <StakeoutMethod>ToThePoint</StakeoutMethod>',
    ...(design.noElevation ? [] : [`        <DesignElevation>${num(design.pos.z)}</DesignElevation>`]),
    '    </PointDesign>',
    '',
    '    <GridDeltas>',
    `        <DeltaNorth>${num(design.pos.n - measured.n)}</DeltaNorth>`,
    `        <DeltaEast>${num(design.pos.e - measured.e)}</DeltaEast>`,
    design.noElevation ? '        <DeltaElevation/>' : `        <DeltaElevation>${num(design.pos.z - measured.z)}</DeltaElevation>`,
    '    </GridDeltas>',
    '</Stakeout>',
  ];
}

function enuToEcefCovariance(lat: number, lon: number, ee: number, nn: number, uu: number, en: number): number[] {
  const [sp, cp, sl, cl] = [Math.sin(lat * RAD), Math.cos(lat * RAD), Math.sin(lon * RAD), Math.cos(lon * RAD)];
  // Columns: east, north, up as directions along the earth's axes.
  const r = [
    [-sl, -sp * cl, cp * cl],
    [cl, -sp * sl, cp * sl],
    [0, cp, sp],
  ];
  const c = [
    [ee, en, 0],
    [en, nn, 0],
    [0, 0, uu],
  ];
  const out = (i: number, j: number) => {
    let s = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s += r[i][a] * c[a][b] * r[j][b];
    return s;
  };
  return [out(0, 0), out(0, 1), out(0, 2), out(1, 1), out(1, 2), out(2, 2)];
}

function unitsBody(units: 'USSurveyFeet' | 'Meters', precision: string): string[] {
  const ft = units === 'USSurveyFeet';
  return [
    `<DistanceUnits>${units}</DistanceUnits>`,
    `<HeightUnits>${units}</HeightUnits>`,
    '<AngleUnits>DMSDegrees</AngleUnits>',
    '<AzimuthFormat>Azimuth</AzimuthFormat>',
    '<LatitudeLongitudeUnits>DMSDegrees</LatitudeLongitudeUnits>',
    '<CoordinateOrder>North-East-Elevation</CoordinateOrder>',
    `<TemperatureUnits>${ft ? 'Fahrenheit' : 'Celsius'}</TemperatureUnits>`,
    `<PressureUnits>${ft ? 'InchHg' : 'MilliBar'}</PressureUnits>`,
    '<GradeUnits>Percentage</GradeUnits>',
    `<AreaUnits>${ft ? 'SquareUSSurveyFeet' : 'SquareMeters'}</AreaUnits>`,
    `<VolumeUnits>${ft ? 'CubicUSSurveyYards' : 'CubicMeters'}</VolumeUnits>`,
    `<StationingFormat>${ft ? '10+00.0' : '1+000.0'}</StationingFormat>`,
    '<StationIndexIncrement/>',
    `<PrecisionUnits>${precision}</PrecisionUnits>`,
    '<DistanceDisplayDPs>3</DistanceDisplayDPs>',
    '<CoordinateDisplayDPs>3</CoordinateDisplayDPs>',
    '<AreaDisplayDPs>3</AreaDisplayDPs>',
    '<VolumeDisplayDPs>3</VolumeDisplayDPs>',
    '<AngleDisplayDPs>0</AngleDisplayDPs>',
    '<LaserVADisplay>Inclination</LaserVADisplay>',
    '<TimeFormat>Local</TimeFormat>',
    `<MassUnits>${ft ? 'Pounds' : 'Kilograms'}</MassUnits>`,
    '<MassDisplayDPs>3</MassDisplayDPs>',
  ];
}

function correctionsBody(): string[] {
  return [
    '<SouthAzimuth>false</SouthAzimuth>',
    '<GridOrientation>IncreasingNorthEast</GridOrientation>',
    '<MagneticDeclination>0</MagneticDeclination>',
    '<Distances>GroundDistance</Distances>',
    '<ApplySeaLevelCorrection>true</ApplySeaLevelCorrection>',
    '<NeighbourhoodAdjustment>',
    '    <Applied>false</Applied>',
    '    <WeightExponent>0.5</WeightExponent>',
    '</NeighbourhoodAdjustment>',
    '<ReferenceAzimuth>0</ReferenceAzimuth>',
  ];
}

function ellipsoidBody(): string[] {
  return ['<EarthRadius>6378137</EarthRadius>', '<Flattening>0.00335281068118</Flattening>', '<LocalEllipsoidEPSG>7019</LocalEllipsoidEPSG>', '<LocalEllipsoidID>23</LocalEllipsoidID>'];
}

function projectionBody(z: Zone, projectHeight: number, environment = false): string[] {
  const p =
    z.type === 'Lambert2Parallel'
      ? [
          '<Type>Lambert2Parallel</Type>',
          '<ShiftGridFileName/>',
          `<CentralLatitude>${num(z.lat0)}</CentralLatitude>`,
          `<CentralLongitude>${num(z.lon0)}</CentralLongitude>`,
          `<FalseNorthing>${num(z.y0)}</FalseNorthing>`,
          `<FalseEasting>${num(z.x0)}</FalseEasting>`,
          `<Parallel1>${num(z.lat1!)}</Parallel1>`,
          `<Parallel2>${num(z.lat2!)}</Parallel2>`,
        ]
      : [
          '<Type>TransverseMercator</Type>',
          '<ShiftGridFileName/>',
          `<CentralLatitude>${num(z.lat0)}</CentralLatitude>`,
          `<CentralLongitude>${num(z.lon0)}</CentralLongitude>`,
          `<FalseNorthing>${num(z.y0)}</FalseNorthing>`,
          `<FalseEasting>${num(z.x0)}</FalseEasting>`,
          `<Scale>${num(z.k0!)}</Scale>`,
        ];
  if (environment) {
    p.push('<SouthAzimuth>false</SouthAzimuth>', '<GridOrientation>IncreasingNorthEast</GridOrientation>', '<ApplySeaLevelCorrection>true</ApplySeaLevelCorrection>', '<MagneticDeclination>0</MagneticDeclination>', '<Distances>GroundDistance</Distances>', '<ReferenceAzimuth>0</ReferenceAzimuth>');
  }
  return [
    '<Projection>',
    ...p.map((l) => `    ${l}`),
    '</Projection>',
    '<LocalSite>',
    '    <Type>Grid</Type>',
    '    <ProjectLocationLatitude/>',
    '    <ProjectLocationLongitude/>',
    `    <ProjectLocationHeight>${num(projectHeight)}</ProjectLocationHeight>`,
    '</LocalSite>',
  ];
}

function datumBody(z: Zone, looked = true): string[] {
  return [
    '<Type>ThreeParameter</Type>',
    '<Direction>WGS84ToLocal</Direction>',
    '<EarthRadius>6378137</EarthRadius>',
    '<Flattening>0.00335281067183</Flattening>',
    '<TranslationX>0</TranslationX>',
    '<TranslationY>0</TranslationY>',
    '<TranslationZ>0</TranslationZ>',
    `<ReferenceGlobalFrameID>${z.frameId}</ReferenceGlobalFrameID>`,
    looked ? '<ReferenceGlobalFrameISO>126</ReferenceGlobalFrameISO>' : '<ReferenceGlobalFrameISO/>',
    '<ReferenceGlobalFrameEPSG>1116</ReferenceGlobalFrameEPSG>',
    `<ReferenceGlobalFrameEpoch>${z.epoch}</ReferenceGlobalFrameEpoch>`,
    '<ReferenceGlobalFrameName>NAD83(2011)</ReferenceGlobalFrameName>',
    looked ? '<DisplacementModelName>HTDP V3.4.0</DisplacementModelName>' : '<DisplacementModelName/>',
    looked && z.localDatumId ? `<LocalDatumID>${z.localDatumId}</LocalDatumID>` : '<LocalDatumID/>',
    looked && z.datumEpsg ? `<LocalDatumEPSG>${z.datumEpsg}</LocalDatumEPSG>` : '<LocalDatumEPSG/>',
    looked && z.geogEpsg ? `<LocalGeographicCoordinateReferenceSystemEPSG>${z.geogEpsg}</LocalGeographicCoordinateReferenceSystemEPSG>` : '<LocalGeographicCoordinateReferenceSystemEPSG/>',
    looked && z.geogEpsg ? `<GlobalGeographicCoordinateReferenceSystemEPSG>${z.geogEpsg}</GlobalGeographicCoordinateReferenceSystemEPSG>` : '<GlobalGeographicCoordinateReferenceSystemEPSG/>',
    '<DatumTransformationEPSG/>',
  ];
}

function verticalBody(z: Zone): string[] {
  return ['<Type>GeoidModel</Type>', `<GeoidName>${z.geoid.name}</GeoidName>`, `<GeoidID>${z.geoid.id}</GeoidID>`, '<VerticalCoordinateReferenceSystemEPSG>5703</VerticalCoordinateReferenceSystemEPSG>', '<VerticalDatumEPSG>5103</VerticalDatumEPSG>'];
}

function coordinateSystemBody(z: Zone): string[] {
  return [
    `<SystemName>${z.systemName}</SystemName>`,
    `<ZoneName>${z.zoneName}</ZoneName>`,
    `<DatumName>${z.datumName}</DatumName>`,
    `<ZoneID>${z.zoneId}</ZoneID>`,
    z.epsgM ? `<ProjectedCoordinateReferenceSystemEPSG>${z.epsgM}</ProjectedCoordinateReferenceSystemEPSG>` : '<ProjectedCoordinateReferenceSystemEPSG/>',
    '<CompoundCoordinateReferenceSystemEPSG/>',
  ];
}

function displacementModel(name: string, realization: string, id: number, type: string, file: string, minEpoch: string, box: [number, number, number, number]): string[] {
  return [
    '<DisplacementModel>',
    `    <Name>${name}</Name>`,
    `    <Realization>${realization}</Realization>`,
    `    <SystemID>${id}</SystemID>`,
    `    <Type>${type}</Type>`,
    `    <File>${file}</File>`,
    `    <MinEpoch>${minEpoch}</MinEpoch>`,
    '    <MaxEpoch>0</MaxEpoch>',
    `    <MinimumLatitude>${box[0]}</MinimumLatitude>`,
    `    <MaximumLatitude>${box[1]}</MaximumLatitude>`,
    `    <MinimumLongitude>${box[2]}</MinimumLongitude>`,
    `    <MaximumLongitude>${box[3]}</MaximumLongitude>`,
    '</DisplacementModel>',
  ];
}

function displacementModels(): string[] {
  return [
    ...displacementModel('ITRF2014', 'ITRF2014', 172, 'Tectonic', 'plate_rotations_from_itrf2014.xml', '0', [-90, 90, -180, 180]),
    ...displacementModel('HTDP V3.4.0 ALASKA', 'NAD83(2011)', 254, 'Local', 'htdp_v3.4.0_alaska_20211019.xml', '2010.00', [54, 73, -170, -130]),
    ...displacementModel('HTDP V3.4.0 CONUS', 'NAD83(2011)', 255, 'Local', 'htdp_v3.4.0_conus_20211019.xml', '2010.00', [25, 49.75, -125, -66]),
    ...displacementModel('ITRF2020', 'ITRF2020', 332, 'Tectonic', 'plate_rotations_from_itrf2020.xml', '0', [-90, 90, -180, 180]),
  ];
}

function kinematic(name: string, id: number, source: string, target: string, epoch: string, v: number[]): string[] {
  const tags = ['TranslationX', 'TranslationY', 'TranslationZ', 'RotationX', 'RotationY', 'RotationZ', 'Scale', 'DerivativeTranslationX', 'DerivativeTranslationY', 'DerivativeTranslationZ', 'DerivativeRotationX', 'DerivativeRotationY', 'DerivativeRotationZ', 'DerivativeScale'];
  return [
    '<KinematicTransformation>',
    `    <Name>${name}</Name>`,
    `    <SystemID>${id}</SystemID>`,
    `    <SourceRealization>${source}</SourceRealization>`,
    `    <TargetRealization>${target}</TargetRealization>`,
    `    <ReferenceEpoch>${epoch}</ReferenceEpoch>`,
    '    <Type>FourteenParameters</Type>',
    ...tags.map((t, i) => `    <${t}>${v[i]}</${t}>`),
    '    <VelocityIncluded>false</VelocityIncluded>',
    '</KinematicTransformation>',
  ];
}

function kinematicTransformations(): string[] {
  return [
    ...kinematic('ITRF2014 to NAD83(2011)', 232, 'ITRF2014', 'NAD83(2011)', '2010.00', [1.0053, -1.90921, -0.54157, -26.7815, 0.42078, -10.93254, 0.36891, 0.00079, -0.0006, -0.00144, -0.06669, 0.75749, 0.05129, -0.07201]),
    ...kinematic('ITRF2020 to ITRF2014', 306, 'ITRF2020', 'ITRF2014', '2015.00', [-0.0014, -0.0009, 0.0014, 0, 0, 0, -0.42, 0, -0.0001, 0.0002, 0, 0, 0, 0]),
  ];
}

function frameTransformations(z: Zone): string[] {
  const nad = ['78', '1116', '126', 'NAD83(2011)', z.epoch];
  const i14 = ['19', '1165', '175', 'ITRF2014', '2010.00'];
  const i20 = ['305', '1322', '801', 'ITRF2020', '2015.00'];
  const info = (s: string[], t: string[], models: number[], kin: number[]) => [
    '<ReferenceFrameTransformationInformation>',
    `    <SourceFrameId>${s[0]}</SourceFrameId>`,
    `    <SourceFrameEPSG>${s[1]}</SourceFrameEPSG>`,
    `    <SourceFrameISO>${s[2]}</SourceFrameISO>`,
    `    <SourceFrameName>${s[3]}</SourceFrameName>`,
    `    <SourceFrameReferenceEpoch>${s[4]}</SourceFrameReferenceEpoch>`,
    `    <TargetFrameId>${t[0]}</TargetFrameId>`,
    `    <TargetFrameEPSG>${t[1]}</TargetFrameEPSG>`,
    `    <TargetFrameISO>${t[2]}</TargetFrameISO>`,
    `    <TargetFrameName>${t[3]}</TargetFrameName>`,
    `    <TargetFrameReferenceEpoch>${t[4]}</TargetFrameReferenceEpoch>`,
    '    <DisplacementModels>',
    ...models.map((m) => `        <SystemID>${m}</SystemID>`),
    '    </DisplacementModels>',
    '    <KinematicTransformations>',
    ...kin.map((k) => `        <SystemID>${k}</SystemID>`),
    '    </KinematicTransformations>',
    '</ReferenceFrameTransformationInformation>',
  ];
  return [...info(i14, nad, [172, 255, 254], [232]), ...info(nad, i14, [172, 255, 254], [232]), ...info(nad, i20, [172, 332, 255, 254], [232, 306]), ...info(i20, nad, [172, 332, 255, 254], [306, 232])];
}
