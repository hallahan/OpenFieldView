// Reader for Trimble Business Center project files (.vce).
//
// Trimble doesn't publish this format either. A VCE is a zip (an Open
// Packaging Conventions package, like .docx) holding a serialized object
// database: every project object (points, raw observations, feature codes,
// the coordinate system, TBC's computed results, CAD layers...) written one
// after another as self-describing tagged fields. docs/vce-format.md has the
// details and how it relates to the Trimble Access .job file.
//
// Like the .job reader, this translates to JobXML and hands it to the JobXML
// parser, so the map, properties, linework and calibration views work the
// same. Unlike a .job, a VCE holds the coordinates TBC computed, so no
// reduction is needed: each point gets the grid coordinate TBC holds as its
// answer, the same one TBC writes when it exports JobXML.
//
// A .vcl, which TBC writes when objects are copied out of a project, is the
// same database without the zip around it. A .vce~ is the project as it was
// before it was last saved.
//
// Read-only: nothing here writes VCE files.

import proj4 from 'proj4';
import { detectCrs } from './crs';
import { removePlaneAdjustment } from './datum';
import { combinedScaleFactor, Cursor, hexId, Xml } from './job';
import { parseJxl, type JxlDocument, type ParseOptions } from './jxl';
import { isZip, readZip } from './zip';

const UTF8 = new TextDecoder();

export class VceParseError extends Error {}

/** One serialized object: its serial number, its class (short name) and its fields. */
export interface VceObject {
  serial: number;
  type: string;
  fields: VceFields;
}
export type VceFields = Record<string, unknown>;

export interface VceFile {
  objects: VceObject[];
  bySerial: Map<number, VceObject>;
}

/** A .vcl's first bytes: a string of 12 characters. */
const VCL = [...'\x0cTrimble VCL\n'].map((c) => c.charCodeAt(0));
const isVcl = (bytes: Uint8Array) => bytes.length > 26 && VCL.every((c, i) => bytes[i] === c);

/** Whether these bytes are a TBC project, or objects copied out of one: a zip with the VCE object database parts in it, or a .vcl. */
export function isVce(bytes: Uint8Array): boolean {
  if (isVcl(bytes)) return true;
  if (!isZip(bytes)) return false;
  try {
    const names = new Set(readZip(bytes).map((e) => e.name));
    return names.has('ObjectData') && names.has('FieldNames') && names.has('ComponentGuids');
  } catch {
    return false;
  }
}

/** Unzip and decode a VCE's object database. */
export async function readVce(bytes: Uint8Array): Promise<VceFile> {
  if (isVcl(bytes)) {
    // Its version and a flag, then where its field names and its classes start. The objects are between.
    const at = new DataView(bytes.buffer, bytes.byteOffset + VCL.length + 5, 8);
    const [names, classes] = [at.getUint32(0, true), at.getUint32(4, true)];
    return readObjectData(bytes.subarray(VCL.length + 13, names), readFieldNames(bytes.subarray(names)), readComponentGuids(bytes.subarray(classes)));
  }
  const parts = new Map(readZip(bytes).map((e) => [e.name, e]));
  const read = async (name: string) => {
    const e = parts.get(name);
    if (!e) throw new VceParseError(`This isn't a Trimble Business Center project: it has no ${name}.`);
    return e.read();
  };
  const fieldNames = readFieldNames(await read('FieldNames'));
  const classes = readComponentGuids(await read('ComponentGuids'));
  return readObjectData(await read('ObjectData'), fieldNames, classes);
}

// ---------------------------------------------------------------- the object database

/** .NET BinaryWriter string: a 7-bit-encoded length, then UTF-8 bytes. */
class Reader {
  view: DataView;
  constructor(
    public b: Uint8Array,
    public o = 0,
  ) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  u8() {
    return this.b[this.o++];
  }
  u16() {
    const v = this.view.getUint16(this.o, true);
    this.o += 2;
    return v;
  }
  u32() {
    const v = this.view.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  i16() {
    const v = this.view.getInt16(this.o, true);
    this.o += 2;
    return v;
  }
  i32() {
    const v = this.view.getInt32(this.o, true);
    this.o += 4;
    return v;
  }
  f64() {
    const v = this.view.getFloat64(this.o, true);
    this.o += 8;
    return v;
  }
  i64() {
    const v = this.view.getBigInt64(this.o, true);
    this.o += 8;
    return v;
  }
  str() {
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      const c = this.u8();
      n |= (c & 0x7f) << shift;
      if (c < 0x80) break;
    }
    const s = UTF8.decode(this.b.subarray(this.o, this.o + n));
    this.o += n;
    return s;
  }
  tag(t: string) {
    if (this.b[this.o] !== t.charCodeAt(0) || this.b[this.o + 1] !== t.charCodeAt(1)) {
      throw new VceParseError(`The project file is damaged or of a newer kind: expected "${t}" at byte ${this.o}.`);
    }
    this.o += 2;
  }
  is(t: string) {
    return this.b[this.o] === t.charCodeAt(0) && this.b[this.o + 1] === t.charCodeAt(1);
  }
}

function readFieldNames(b: Uint8Array): Map<number, string> {
  const r = new Reader(b);
  const out = new Map<number, string>();
  for (let n = r.u32(); n > 0; n--) {
    const name = r.str();
    out.set(r.u32(), name);
  }
  return out;
}

/** Class number → short class name ("Trimble.Vce.Coordinates.Point, …" → "Point"). */
function readComponentGuids(b: Uint8Array): Map<number, string> {
  const r = new Reader(b);
  const out = new Map<number, string>();
  for (let n = r.u32(); n > 0; n--) {
    r.str(); // class GUID
    const id = r.u32();
    const full = r.str().split(',')[0];
    out.set(id, full.slice(full.lastIndexOf('.') + 1));
  }
  return out;
}

/** Field value types. Each field is "MF", u16 type, u32 field name number, value. */
const enum F {
  Double = 1,
  Int32 = 2,
  UInt32 = 3,
  String = 4,
  UInt32b = 5,
  Bool = 6,
  DoubleArray = 7,
  UInt32Array = 8,
  Int32Array = 9,
  StringArray = 10,
  BoolArray = 11,
  SerialArray = 12,
  Struct = 14,
  StructArray = 16,
  ByteArray = 17,
  Int16Array = 18,
  Int32ArrayB = 19,
  Int64 = 20,
}

function readObjectData(b: Uint8Array, names: Map<number, string>, classes: Map<number, string>): VceFile {
  const r = new Reader(b);
  r.tag('SG');
  const objects: VceObject[] = [];
  const bySerial = new Map<number, VceObject>();
  const fields = (n: number): VceFields => {
    const out: VceFields = {};
    for (let i = 0; i < n; i++) {
      r.tag('MF');
      const type = r.u16();
      const id = r.u32();
      out[names.get(id) ?? `#${id}`] = value(type);
    }
    return out;
  };
  const struct = (): VceFields => {
    r.tag('bs');
    const out = fields(r.u32());
    r.tag('cq');
    return out;
  };
  const array = <T>(item: () => T): T[] => {
    const rank = r.u32();
    if (rank !== 1) throw new VceParseError(`Unexpected array rank ${rank} at byte ${r.o}.`);
    const out: T[] = [];
    for (let n = r.u32(); n > 0; n--) out.push(item());
    return out;
  };
  const value = (type: number): unknown => {
    switch (type) {
      case F.Double:
        return r.f64();
      case F.Int32:
        return r.i32();
      case F.UInt32:
      case F.UInt32b:
        return r.u32();
      case F.String:
        return r.str();
      case F.Bool:
        return r.u8() !== 0;
      case F.DoubleArray:
        return array(() => r.f64());
      case F.UInt32Array:
      case F.SerialArray:
        return array(() => r.u32());
      case F.Int32Array:
      case F.Int32ArrayB:
        return array(() => r.i32());
      case F.Int16Array:
        return array(() => r.i16());
      case F.StringArray:
        return array(() => r.str());
      case F.BoolArray:
        return array(() => r.u8() !== 0);
      case F.Struct:
        return struct();
      case F.StructArray:
        return array(struct);
      case F.ByteArray:
        return array(() => r.u8());
      case F.Int64:
        return r.i64();
      default:
        throw new VceParseError(`Unknown field type ${type} at byte ${r.o - 6}.`);
    }
  };
  while (r.o < b.length && r.is('{<')) {
    r.tag('{<');
    const serial = r.u32();
    r.u32(); // class schema version
    const cls = r.u32();
    const obj = { serial, type: classes.get(cls) ?? `#${cls}`, fields: fields(r.u32()) };
    r.tag('>}');
    r.u32(); // the serial again
    objects.push(obj);
    bySerial.set(serial, obj);
  }
  if (!r.is('TE')) throw new VceParseError(`The project file is damaged: no end marker at byte ${r.o}.`);
  return { objects, bySerial };
}

// ---------------------------------------------------------------- coordinate system

/** Components of a coordinate, by the GUID TBC gives each. */
const HORIZONTAL = '54816a51-6edd-4df2-a738-dde010be18b4';
const ELEVATION = '7936f1f8-d0a4-40e4-8233-d52be11147a0';
const ELLIPSOID_HEIGHT = 'a50d72cf-8569-462e-8b52-00aa27471b36';
/** m_CoordSystem of a coordinate: 0 global lat/long/height (radians), 2 grid. */
const GRID = 2;

/**
 * What the coordinate system blob (TNL CSIB) holds that JobXML needs. It's
 * the same binary Trimble uses to carry a coordinate system between its
 * programs. Values are little-endian; angles radians; 1e308 means none.
 */
export interface Csib {
  datumName?: string;
  ellipsoidName?: string;
  semiMajorAxis?: number;
  flattening?: number;
  projection?: {
    type: string;
    zone: string;
    centralLatitude?: number;
    centralLongitude?: number;
    falseNorthing?: number;
    falseEasting?: number;
    scale?: number;
    parallel1?: number;
    parallel2?: number;
  };
  projectHeight?: number;
  geoid?: { name: string; file: string };
  horizontal?: { originNorth?: number; originEast?: number; translationNorth?: number; translationEast?: number; rotation?: number; scale?: number };
  vertical?: { originNorth?: number; originEast?: number; constant?: number; slopeNorth?: number; slopeEast?: number };
}

/** Projection types in a CSIB. Only Lambert has been seen. */
const CSIB_PROJECTIONS: Record<number, string> = { 4: 'Lambert2Parallel' };

export function readCsib(bytes: Uint8Array): Csib {
  const c = new Cursor(bytes);
  if (c.chars(8) !== 'TNL CSIB') throw new VceParseError("The project's coordinate system isn't in a form this app knows.");
  const out: Csib = {};
  // Names come first (system, zone, datum, ellipsoid), with spacing that
  // varies, so find the ellipsoid by its axes: a, then b.
  let o = -1;
  for (let i = 16; i + 16 <= bytes.length; i++) {
    const a = c.at(i).f64Raw();
    if (a > 6.3e6 && a < 6.4e6) {
      const b = c.f64Raw();
      if (b > 6.3e6 && b < a) {
        o = i;
        out.semiMajorAxis = a;
        out.flattening = (a - b) / a;
        break;
      }
    }
  }
  if (o < 0) return out;
  // Before the axes: the datum's name, then the ellipsoid's, each followed by
  // two zero bytes.
  const before = (end: number) => {
    let start = end;
    while (start > 0 && bytes[start - 1] !== 0) start--;
    return { text: new TextDecoder().decode(bytes.subarray(start, end)), start };
  };
  const ellipsoid = before(o - 2);
  const datum = before(ellipsoid.start - 2);
  out.ellipsoidName = ellipsoid.text || undefined;
  out.datumName = datum.text || undefined;
  // a, b, then the datum's three translations, then the projection.
  c.at(o + 40);
  const type = c.u8();
  const zone = c.str();
  c.o += 1;
  if (CSIB_PROJECTIONS[type] !== 'Lambert2Parallel') {
    out.projection = { type: `Unknown${type}`, zone };
    return out;
  }
  const centralLatitude = c.f64();
  const centralLongitude = c.f64();
  const falseNorthing = c.f64();
  const falseEasting = c.f64();
  const scale = c.f64();
  c.o += 8 * 3; // a second scale, two zeros
  // A project location, when one is set: a zero, two empty values, its height.
  if (c.u8() === 1) {
    c.o += 1 + 16;
    out.projectHeight = c.f64();
  }
  c.o += 8 + 2;
  const place = { zone, centralLatitude, centralLongitude, falseNorthing, falseEasting, scale };
  // Two standard parallels, or none: the central latitude is the one, with a scale on it.
  if (c.u8() === 2) out.projection = { type: 'Lambert2Parallel', ...place, parallel1: c.f64(), parallel2: c.f64() };
  else out.projection = { type: 'Lambert1Parallel', ...place };
  if (c.u8() === 1) {
    c.str(); // "Geoid Grid"
    c.o += 1;
    const name = c.str();
    c.o += 1;
    out.geoid = { name, file: c.str() };
  }
  if (c.u8() === 1) {
    c.str();
    c.o += 1;
    out.horizontal = { originNorth: c.f64(), originEast: c.f64(), translationNorth: c.f64(), translationEast: c.f64(), rotation: c.f64(), scale: c.f64() };
  }
  if (c.u8() === 1) {
    c.str();
    c.o += 1;
    out.vertical = { originNorth: c.f64(), originEast: c.f64(), constant: c.f64(), slopeNorth: c.f64(), slopeEast: c.f64() };
  }
  return out;
}

// ---------------------------------------------------------------- JobXML

interface Coordinate {
  north?: number;
  east?: number;
  elevation?: number;
  height?: number;
}

/** A coordinate struct's grid components. */
function gridOf(coord: unknown): Coordinate | undefined {
  const c = coord as VceFields | undefined;
  if (!c || c.m_CoordSystem !== GRID) return undefined;
  const out: Coordinate = {};
  for (const comp of (c.Components as VceFields[]) ?? []) {
    const pos = (comp.Component as VceFields)?.m_Position as number[];
    if (!pos) continue;
    if (comp['Component.GUID'] === HORIZONTAL) [out.north, out.east] = pos;
    else if (comp['Component.GUID'] === ELEVATION) out.elevation = pos[0];
    else if (comp['Component.GUID'] === ELLIPSOID_HEIGHT) out.height = pos[0];
  }
  return out.north !== undefined && out.east !== undefined ? out : undefined;
}

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e300 ? v : undefined);
const DEG = 180 / Math.PI;
const deg = (v: number | undefined) => (v === undefined ? undefined : v * DEG);

/** What TBC computed for a point: its coordinate and how it got it. */
interface Result {
  grid: Coordinate;
  how: 'GNSS' | 'Total station' | 'Keyed in' | 'Computed' | 'Staked';
}

function results(v: VceFile): Map<number, Result> {
  const out = new Map<number, Result>();
  for (const block of v.objects) {
    if (block.type !== 'CompResultBlock') continue;
    for (const e of (block.fields.m_Events as VceFields[]) ?? []) {
      // The point and its result are a few base classes down.
      let base = e.m_MyBase as VceFields | undefined;
      while (base && base.m_PointSerial === undefined) base = base.m_MyBase as VceFields | undefined;
      if (!base?.m_IsResultant) continue;
      const grid = gridOf((base.m_Result as VceFields)?.ResultCoordinate);
      if (!grid) continue;
      const type = String(e.Type ?? '');
      const obs = String((e.m_ObsData as VceFields)?.Type ?? '');
      const how = /SingleStation/.test(type)
        ? /GPS|GNSS/.test(obs)
          ? 'GNSS'
          : 'Total station'
        : /ProjectCoordinate|FromCoordinate/.test(type)
          ? 'Keyed in'
          : 'Computed';
      out.set(base.m_PointSerial as number, { grid, how });
    }
  }
  return out;
}

const ATTRIBUTE_TYPES: Record<string, string> = { List: 'Menu', String: 'Text', Double: 'Numeric', Integer: 'Numeric', Photo: 'Photo', File: 'File' };

/**
 * Attributes of a feature (or of a feature code as typed in the field), as
 * JobXML has them. A feature's attributes are named by their definitions in
 * the feature library; a feature code's carry their own names. Photos and
 * files are named by file name, as TBC exports them.
 */
function attributesOf(v: VceFile, holder: VceObject) {
  const list = ((holder.fields.m_AttributeCollection as VceFields)?.m_List as VceFields[]) ?? [];
  return list.map((a) => {
    const type = String(a.Type ?? '');
    let value: string;
    if (type === 'Photo' || type === 'File') {
      const file = v.bySerial.get(a.m_ValueSerialNumber as number)?.fields['FileInfo.m_FileName'];
      // "L2.job\L1 Files\METRO3.jpg": where it came from, then the file.
      value = typeof file === 'string' ? file.split(/[\\/]/).pop()! : '';
    } else {
      const raw = a.m_Value;
      value = raw === undefined || (typeof raw === 'number' && !Number.isFinite(raw)) ? '' : String(raw);
    }
    const name = String(a.m_Name || v.bySerial.get(a.m_AttributeDefinition as number)?.fields.m_Name || '');
    return { name, value, type: ATTRIBUTE_TYPES[type] ?? type };
  });
}

/** Classes that are points: TBC's own, and points staked out in the field. */
const POINT_TYPES = new Set(['Point', 'StakedPoint']);
/** The as-staked coordinate of a staked point: x east, y north, z elevation. */
const STAKED = '1b3bec97-cc75-4367-89fc-7939abda70d4';

function stakedResult(point: VceObject): Result | undefined {
  if (point.type !== 'StakedPoint') return undefined;
  for (const c of (point.fields.Coordinates as VceFields[]) ?? []) {
    if (c['Coordinate.GUID'] !== STAKED) continue;
    const f = c.Coordinate as VceFields;
    const [east, north, elevation] = [f['m_Point.x'], f['m_Point.y'], f['m_Point.z']].map(finite);
    if (north !== undefined && east !== undefined) return { grid: { north, east, elevation }, how: 'Staked' };
  }
  return undefined;
}

/**
 * The coordinate a point was given: imported from a file, typed in at the
 * office, or x east, y north, z elevation for one made from a drawing. TBC
 * has it as the result of a computation only once the project is computed. Of
 * several, the one of the best quality counts, and the last of those.
 */
function givenResult(point: VceObject): Result | undefined {
  let best: { grid: Coordinate; quality: number } | undefined;
  for (const c of (point.fields.Coordinates as VceFields[]) ?? []) {
    const f = c.Coordinate as VceFields | undefined;
    if (!f) continue;
    const [east, north, elevation] = [f['m_Point.x'], f['m_Point.y'], f['m_Point.z']].map(finite);
    const grid = gridOf(f) ?? (north !== undefined && east !== undefined ? { north, east, elevation } : undefined);
    if (!grid) continue;
    const quality = Math.max(0, ...((f.Components as VceFields[]) ?? []).map((k) => finite((k.Component as VceFields)?.m_Quality) ?? 0));
    if (!best || quality >= best.quality) best = { grid, quality };
  }
  return best && { grid: best.grid, how: 'Keyed in' };
}

/** Raw observation classes, and what a point measured by one of them is. */
const TS_OBSERVATIONS = new Set(['RDTSObservation', 'RDEccObservation']);

export interface VceOptions {
  /** Name to give the job; the project file doesn't store one. */
  jobName?: string;
}

/** Translate a TBC project into JobXML. */
export function vceToJxl(v: VceFile, opts: VceOptions = {}): string {
  const project = v.objects.find((o) => o.type === 'Project')?.fields;
  const props = (project?.ProjectProperties as VceFields) ?? {};
  const name = opts.jobName || String(props.m_strProjectName || '') || 'TBC project';
  const x = new Xml();

  // ------------------------------------------------ coordinate system
  const container = v.objects.find((o) => o.type === 'CSDContainer')?.fields;
  const csd = (container?.CSD as VceFields) ?? {};
  const csibText = typeof csd.CSIB === 'string' ? csd.CSIB : '';
  const csib = csibText ? readCsib(Uint8Array.from(csibText.trim().split(/\s+/).map(Number))) : {};
  const systemName = String(csd.m_CoordinateSystemName ?? '');
  const zoneName = String(csd.m_ZoneName ?? '');

  x.open('FieldBook');
  x.open('CoordinateSystemRecord', { ID: '00000001' });
  x.el('SystemName', systemName);
  x.el('ZoneName', zoneName);
  x.el('DatumName', csib.datumName);
  x.close('CoordinateSystemRecord');
  if (csib.semiMajorAxis) {
    x.open('EllipsoidRecord', { ID: '00000002' });
    x.el('EarthRadius', csib.semiMajorAxis);
    x.el('Flattening', csib.flattening);
    x.close('EllipsoidRecord');
  }
  const p = csib.projection;
  if (p?.type === 'Lambert2Parallel' || p?.type === 'Lambert1Parallel') {
    x.open('ProjectionRecord', { ID: '00000003' });
    x.open('Projection');
    x.el('Type', p.type);
    x.el('CentralLatitude', deg(p.centralLatitude));
    x.el('CentralLongitude', deg(p.centralLongitude));
    x.el('Scale', p.scale);
    x.el('FalseNorthing', p.falseNorthing);
    x.el('FalseEasting', p.falseEasting);
    x.el('Parallel1', deg(p.parallel1));
    x.el('Parallel2', deg(p.parallel2));
    x.close('Projection');
    x.open('LocalSite');
    x.el('Type', 'Grid');
    x.el('ProjectLocationHeight', csib.projectHeight);
    x.close('LocalSite');
    x.close('ProjectionRecord');
  }
  x.open('DatumRecord', { ID: '00000004' });
  x.el('ReferenceGlobalFrameID', finite(csd.m_ReferenceGlobalFrameID));
  x.el('ReferenceGlobalFrameEPSG', finite(csd.m_ReferenceGlobalFrameEPSG));
  x.el('ReferenceGlobalFrameEpoch', finite(csd.m_ReferenceGlobalFrameEpoch)?.toFixed(2));
  x.el('ReferenceGlobalFrameName', (csd.m_ReferenceGlobalFrameName as string) || undefined);
  x.close('DatumRecord');
  const h = csib.horizontal;
  if (h) {
    x.open('HorizontalAdjustmentRecord', { ID: '00000005' });
    x.el('Type', 'PlaneAdjustment');
    x.el('OriginNorth', h.originNorth);
    x.el('OriginEast', h.originEast);
    x.el('TranslationNorth', h.translationNorth);
    x.el('TranslationEast', h.translationEast);
    x.el('Rotation', deg(h.rotation));
    x.el('ScaleFactor', h.scale);
    x.close('HorizontalAdjustmentRecord');
  }
  const vert = csib.vertical;
  if (vert || csib.geoid) {
    x.open('VerticalAdjustmentRecord', { ID: '00000006' });
    x.el('Type', vert && csib.geoid ? 'GeoidModelAndInclinedPlane' : csib.geoid ? 'GeoidModel' : 'InclinedPlane');
    x.el('OriginNorth', vert?.originNorth);
    x.el('OriginEast', vert?.originEast);
    x.el('SlopeNorthPerUnit', vert?.slopeNorth);
    x.el('SlopeEastPerUnit', vert?.slopeEast);
    x.el('ConstantAdjustment', vert?.constant);
    x.el('GeoidName', csib.geoid?.name);
    x.el('GeoidFile', csib.geoid?.file.replace(/\.ggf$/i, ''));
    x.close('VerticalAdjustmentRecord');
  }

  // ------------------------------------------------ points
  const computed = results(v);
  // Raw data belongs to a point by name; the point is among its dependencies.
  const raw = new Map<number, VceObject[]>();
  for (const o of v.objects) {
    const id = o.fields.m_PointID;
    if (POINT_TYPES.has(o.type) || typeof id !== 'string' || !Array.isArray(o.fields.Dependencies)) continue;
    for (const d of o.fields.Dependencies as number[]) {
      const target = v.bySerial.get(d);
      if (target && POINT_TYPES.has(target.type) && target.fields.m_PointID === id) raw.set(d, [...(raw.get(d) ?? []), o]);
    }
  }
  const featureCodesOf = (point: VceObject, own: VceObject[]): VceObject[] => {
    const hosts = ((point.fields.m_FeatureCodeHosts as number[]) ?? []).map((s) => v.bySerial.get(s));
    const codes = hosts.length
      ? hosts
      : own.flatMap((o) => ((o.fields.Dependencies as number[]) ?? []).map((s) => v.bySerial.get(s)));
    const seen = new Map<number, VceObject>();
    for (const c of codes) if (c?.type === 'FeatureCode') seen.set(c.serial, c);
    return [...seen.values()].sort((a, b) => a.serial - b.serial);
  };

  interface Written {
    id: string;
    name: string;
    code: string;
    grid?: Coordinate;
    deleted: boolean;
  }
  const written: Written[] = [];
  for (const point of v.objects) {
    // A point drawn in CAD has a class of the same name, and no point ID.
    if (!POINT_TYPES.has(point.type) || point.fields.m_PointID === undefined) continue;
    const pointName = String(point.fields.m_PointID ?? '');
    const own = raw.get(point.serial) ?? [];
    const live = own.filter((o) => o.fields.m_Status !== 1);
    const result = computed.get(point.serial) ?? stakedResult(point) ?? (own.length && !live.length ? undefined : givenResult(point));
    // Status 1 is a record deleted on the controller. With nothing else
    // behind it TBC has no coordinate for the point.
    const deleted = !result && own.length > 0 && !live.length;
    const codes = featureCodesOf(point, own);
    const code = [...new Set(codes.map((c) => String(c.fields.m_Code ?? '')).filter(Boolean))].join(' ');
    const obs = [...live].reverse().find((o) => TS_OBSERVATIONS.has(o.type));
    const vector = [...live].reverse().find((o) => o.type === 'RTKVector');
    const imported = live.at(-1) ?? own.at(-1);
    const how = result?.how ?? (obs ? 'Total station' : vector ? 'GNSS' : 'Keyed in');
    const id = hexId(point.serial);
    written.push({ id, name: pointName, code, grid: result?.grid, deleted });

    x.open('PointRecord', { ID: id, TimeStamp: isoTime(imported?.fields.m_TimeStampLocal) ?? '' });
    x.el('Name', pointName);
    x.el('Code', code);
    const d1 = String(point.fields.m_Description1 ?? '');
    const d2 = String(point.fields.m_Description2 ?? '');
    if (d1 || d2) {
      x.el('Description1', d1, { Name: '' });
      x.el('Description2', d2, { Name: '' });
    }
    const methods = { 'Total station': 'TotalStation', GNSS: 'GNSS', 'Keyed in': 'Coordinates', Computed: 'Computed', Staked: 'Stakeout' };
    x.el('Method', methods[how]);
    x.el('SurveyMethod', how === 'GNSS' ? 'RTK' : how === 'Keyed in' ? 'KeyedIn' : how === 'Total station' ? 'TotalStation' : undefined);
    x.el('Classification', 'Normal');
    x.el('Deleted', String(deleted));
    // The record ID in the Trimble Access job this came from, as TBC kept it.
    const importId = imported?.fields.ImportID;
    if (typeof importId === 'string' && importId) x.el('JobRecordID', importId);
    // The point's feature holds its attributes as they stand, edits in TBC
    // included. Without one, the feature codes typed in the field have them.
    const byName = new Map<string, VceObject>();
    const feature = v.bySerial.get(point.fields.m_FeatureSerialNumber as number);
    if (feature?.type === 'PointFeature') {
      const definition = v.bySerial.get(feature.fields.m_Definition as number);
      byName.set(String(definition?.fields.m_Code ?? code.split(' ')[0]), feature);
    } else {
      for (const c of codes) if (attributesOf(v, c).length) byName.set(String(c.fields.m_Code ?? '').split(' ')[0], c);
    }
    if (byName.size) {
      x.open('Features');
      for (const [featureName, c] of byName) {
        x.open('Feature', { Name: featureName });
        for (const a of attributesOf(v, c)) {
          x.open('Attribute');
          x.el('Name', a.name);
          x.el('Value', a.value);
          x.el('Type', a.type);
          x.close('Attribute');
        }
        x.close('Feature');
      }
      x.close('Features');
    }
    if (obs) {
      const f = obs.fields;
      x.open('Circle');
      x.el('HorizontalCircle', deg(finite(f.m_HzCircleReading)));
      x.el('VerticalCircle', deg(finite(f.m_VCircleReading)));
      x.el('EDMDistance', finite(f.m_EDMDistance));
      x.close('Circle');
      x.el('TargetHeight', finite(f.m_TargetHeight));
      x.el('PrismConstant', finite(f.m_PrismConstant));
      const station = ((f.Dependencies as number[]) ?? []).map((s) => v.bySerial.get(s)).find((o) => o && POINT_TYPES.has(o.type) && o.serial !== point.serial);
      x.el('Station', station ? String(station.fields.m_PointID ?? '') : undefined);
    }
    if (vector) {
      const f = vector.fields;
      x.open('ECEFDeltas');
      x.el('DeltaX', finite(f.m_DeltaXRaw));
      x.el('DeltaY', finite(f.m_DeltaYRaw));
      x.el('DeltaZ', finite(f.m_DeltaZRaw));
      x.close('ECEFDeltas');
      const base = ((f.Dependencies as number[]) ?? []).map((s) => v.bySerial.get(s)).find((o) => o && POINT_TYPES.has(o.type) && o.serial !== point.serial);
      x.el('RTK_Base', base ? String(base.fields.m_PointID ?? '') : undefined);
    }
    writeGrid(x, result?.grid);
    x.close('PointRecord');
  }
  x.close('FieldBook');

  x.open('Reductions');
  for (const w of written) {
    if (w.deleted) continue;
    x.open('Point');
    x.el('ID', w.id);
    x.el('Name', w.name);
    x.el('Code', w.code);
    writeGrid(x, w.grid);
    x.close('Point');
  }
  x.close('Reductions');
  writeLinework(x, v);

  // ------------------------------------------------ environment
  const head = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<JOBFile jobName="${escAttr(name)}" product="Trimble Business Center" sourceFormat="VCE"` +
      (props.m_strCreated ? ` TimeStamp="${escAttr(isoTime(props.m_strCreated) ?? '')}"` : '') +
      '>',
  ];
  const systemDoc = new DOMParser().parseFromString([...head, ...x.out, '</JOBFile>'].join('\n'), 'application/xml');
  const crs = detectCrs(systemDoc.documentElement);
  x.open('Environment');
  x.open('CoordinateSystem');
  x.el('SystemName', systemName);
  x.el('ZoneName', zoneName);
  x.el('DatumName', csib.datumName);
  const onGrid = written.filter((w) => !w.deleted && w.grid).map((w) => w.grid!);
  if (crs.projection && onGrid.length && csib.projectHeight !== undefined) {
    const toGrid = proj4('EPSG:4326', crs.projection.proj4);
    const north = onGrid.reduce((s, g) => s + g.north!, 0) / onGrid.length;
    const east = onGrid.reduce((s, g) => s + g.east!, 0) / onGrid.length;
    const [n, e] = crs.adjustment ? removePlaneAdjustment(crs.adjustment, north, east) : [north, east];
    const [lon, lat] = toGrid.inverse([e, n]);
    x.open('CombinedScaleFactor');
    x.open('Location');
    x.el('Latitude', lat);
    x.el('Longitude', lon);
    x.el('Height', csib.projectHeight);
    x.close('Location');
    x.el('Scale', combinedScaleFactor(toGrid, lat / DEG, lon / DEG, csib.projectHeight));
    x.close('CombinedScaleFactor');
  }
  x.close('CoordinateSystem');
  const files = importedFiles(v);
  if (files.length) {
    x.open('ImportedFiles');
    for (const f of files) x.el('File', f);
    x.close('ImportedFiles');
  }
  // The feature library imported into the project, so the app can offer to switch to it.
  const fxl = files.find((f) => /\.fxl$/i.test(f));
  if (fxl) {
    x.open('AssociatedFiles');
    x.el('FeatureCodeLibrary', fxl);
    x.close('AssociatedFiles');
  }
  const project_ = [
    ['Created', props.m_strCreated],
    ['VerticalDatum', props.m_strVerticalDatum],
    ['ReferenceNumber', props.m_strReferenceNumber],
    ['Description', props.m_strDescription],
  ].filter(([, val]) => typeof val === 'string' && val);
  if (project_.length) {
    x.open('Project');
    for (const [k, val] of project_) x.el(k as string, val as string);
    x.close('Project');
  }
  x.close('Environment');

  return [...head, ...x.out, '</JOBFile>', ''].join('\n');
}

/**
 * Segment type of a linestring element: how the line arrives at that vertex.
 * 4 is a straight and 17 a smooth curve; only those have been seen on point
 * vertices, and anything else is drawn straight.
 */
const SEGMENT_SMOOTH = 17;

/**
 * TBC's linestrings through the project's points: what feature coding built,
 * with any edits made in TBC afterward. Not JobXML; the JobXML parser reads
 * it as the job's office linework. Lines through coordinates rather than
 * points (imported from KML or CAD) are left out.
 */
function writeLinework(x: Xml, v: VceFile) {
  const lines = v.objects.filter((o) => o.type === 'Linestring');
  const written: string[] = [];
  for (const l of lines) {
    const elements = (l.fields.m_Elements as VceFields[]) ?? [];
    const vertices = elements
      .map((e) => ({ point: v.bySerial.get(e.m_PointSerialNumber as number), type: e.IElementTypeId }))
      .filter((e) => e.point && POINT_TYPES.has(e.point.type));
    if (vertices.length < 2 || vertices.length !== elements.length) continue;
    const feature = v.bySerial.get(l.fields.m_FeatureSerialNumber as number);
    const definition = feature && v.bySerial.get(feature.fields.m_Definition as number);
    const code = String(definition?.fields.m_Code ?? '');
    written.push(
      `<Linestring Name="${escAttr(String(l.fields.m_name ?? ''))}" Code="${escAttr(code)}" Closed="${l.fields.m_Closed ? 'true' : 'false'}">`,
      ...vertices.map((e, i) => `  <Vertex Point="${hexId(e.point!.serial)}"${i > 0 && e.type === SEGMENT_SMOOTH ? ' Segment="Smooth"' : ''}/>`),
      '</Linestring>',
    );
  }
  if (!written.length) return;
  x.open('Linework');
  for (const line of written) x.out.push(`${'  '.repeat(2)}${line}`);
  x.close('Linework');
}

/** The files imported into the project: field jobs, JobXML, feature libraries... */
function importedFiles(v: VceFile): string[] {
  const out: string[] = [];
  for (const o of v.objects) {
    if (!/DataBlock$/.test(o.type)) continue;
    const file = v.bySerial.get(o.fields.m_FilePropertiesSerial as number)?.fields['FileInfo.m_FileName'];
    if (typeof file === 'string' && file) out.push(file.split(/[\\/]/).pop()!);
  }
  return [...new Set(out)];
}

function writeGrid(x: Xml, g: Coordinate | undefined) {
  if (!g) return;
  x.open('Grid');
  x.el('North', g.north);
  x.el('East', g.east);
  x.el('Elevation', g.elevation);
  x.close('Grid');
}

/** "12/01/2026 13:29:29" (TBC's local time) → "2026-12-01T13:29:29". */
function isoTime(v: unknown): string | undefined {
  const m = typeof v === 'string' && v.match(/^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d:\d\d)$/);
  if (!m || m[3] === '0001') return undefined;
  return `${m[3]}-${m[1]}-${m[2]}T${m[4]}`;
}

function escAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Parse a TBC project into the same document the JobXML parser produces. */
export async function parseVce(bytes: Uint8Array, options: ParseOptions & VceOptions = {}): Promise<JxlDocument> {
  return parseJxl(vceToJxl(await readVce(bytes), options), options);
}
