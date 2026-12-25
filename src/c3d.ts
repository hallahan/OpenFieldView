// AutoCAD and Civil 3D drawings (.dwg).
//
// A Civil 3D drawing keeps its survey points as COGO points: a number, a
// northing, an easting, an elevation and a description each, in the
// drawing's own units. They're read here as a job's points. Everything else
// in model space (linework, text, blocks) is drawn as a map layer by
// drawinglayer.ts.
//
// The reader (src/dwg) doesn't read the drawing's own coordinate system or
// units, so, as for a points file, they're chosen: the field book's, or the
// ones used last.

import { PRESETS } from './crs';
import { chosenCrs, METERS } from './csv';
import { cogoPoints, hex, openDwg, type CogoPoint, type Dwg } from './dwg/index.js';
import { modelSpace, type Model } from './dwg/draw/model.js';
import type { JxlDocument, JxlPoint, MetadataSection } from './jxl';
import type { Prop } from './properties';
import type { Rw5Units } from './rw5';

/** What each version string at the start of a .dwg means to the person who saved it. */
const FORMATS: Record<string, string> = {
  AC1032: 'AutoCAD 2018',
  AC1027: 'AutoCAD 2013',
  AC1024: 'AutoCAD 2010',
  AC1021: 'AutoCAD 2007',
  AC1018: 'AutoCAD 2004',
  AC1015: 'AutoCAD 2000',
  AC1014: 'AutoCAD R14',
  AC1012: 'AutoCAD R13',
};
/** The formats the reader opens. */
const READABLE = new Set(['AC1032', 'AC1027', 'AC1024', 'AC1018']);

const versionOf = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 6));

/** True for the bytes of a .dwg, whatever it is called. */
export function isDwg(bytes: Uint8Array): boolean {
  return bytes.length > 6 && /^AC(10\d\d|1\.\d\d|2\.\d\d)$/.test(versionOf(bytes));
}

/** Colors for the layers in turn of a file that has none of its own. Told apart on imagery and on a plain map. */
export const LAYER_COLORS = ['#e4572e', '#17becf', '#f2b705', '#8e6bd8', '#2ca25f', '#e377c2', '#3b82f6', '#a16207', '#84cc16', '#ef4444', '#0d9488', '#d97706'];

/** A COGO point. A drawing knows one by its number; other files may give it a name. */
export type DrawingPoint = CogoPoint & { name?: string };

export interface Drawing {
  /** What to call it: `Civil 3D drawing`, `DXF drawing`, `Shapefile`. */
  what: string;
  /** The unit its coordinates are in, where the file says. `loose` when "feet" may be either foot. */
  unit?: { meters: number; loose?: boolean };
  /** Its own coordinate system, where the file says. */
  system?: { proj4: string; label: string };
  /** What the person should know about how it was read. */
  note?: string;
  /** The file's version string, such as `AC1032`. */
  version: string;
  /** The same in words: `AutoCAD 2018`. */
  format: string;
  /** It has Civil 3D's own objects in it. */
  civil3d: boolean;
  points: DrawingPoint[];
  /** Everything in model space, flattened. Worked out the first time it's asked for. */
  model(): Model;
}

/** A drawing from an opened file. */
export function drawingFrom(dwg: Dwg): Drawing {
  let points: CogoPoint[] = [];
  try {
    points = cogoPoints(dwg);
  } catch {
    // A point database laid out some way not seen before: the drawing's linework can still be drawn.
  }
  let model: Model | undefined;
  const civil3d = dwg.classes.some((c) => c.dxfName.startsWith('AECC_'));
  return {
    what: civil3d ? 'Civil 3D drawing' : 'AutoCAD drawing',
    version: dwg.version,
    format: FORMATS[dwg.version] ?? dwg.version,
    civil3d,
    points,
    model: () => (model ??= modelSpace(dwg)),
  };
}

/** A quick fingerprint of a file's bytes: its length and a hash of its 32-bit words. */
export function fingerprint(bytes: Uint8Array): string {
  const whole = bytes.byteOffset % 4 === 0 ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2) : new Uint32Array(bytes.slice(0, bytes.byteLength & ~3).buffer);
  let h = 0x811c9dc5;
  for (let i = 0; i < whole.length; i++) h = Math.imul(h ^ whole[i], 0x01000193);
  for (let i = bytes.byteLength & ~3; i < bytes.byteLength; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return `${bytes.byteLength}:${h >>> 0}`;
}

// A field book reads a drawing more than once: for its linework, for its
// points, and again when it's opened. The last few read are kept.
const recent = new Map<string, Drawing>();
const KEPT = 4;

/** Read a .dwg. Throws with a message for the person who opened it when it can't be read. */
export function readDrawing(bytes: Uint8Array): Drawing {
  const key = fingerprint(bytes);
  const known = recent.get(key);
  if (known) return known;
  const drawing = readNew(bytes);
  recent.set(key, drawing);
  if (recent.size > KEPT) recent.delete(recent.keys().next().value!);
  return drawing;
}

function readNew(bytes: Uint8Array): Drawing {
  const version = versionOf(bytes);
  if (!READABLE.has(version)) {
    const format = FORMATS[version] ?? (isDwg(bytes) ? 'an older AutoCAD' : undefined);
    if (!format) throw new Error("This isn't a drawing OpenFieldView can read: it doesn't start the way a .dwg does.");
    throw new Error(
      `This drawing is saved in the ${format} format, which OpenFieldView can't read. In AutoCAD or Civil 3D, use Save As, choose the AutoCAD 2018 format, and open that file here.`,
    );
  }
  let dwg: Dwg;
  try {
    dwg = openDwg(bytes);
  } catch (e) {
    throw new Error(`This drawing couldn't be read (${(e as Error).message}). If it opens in AutoCAD, try Save As in the AutoCAD 2018 format and open that file here.`);
  }
  return drawingFrom(dwg);
}

export interface DrawingOptions {
  /** proj4 definition of the drawing's grid, and how to describe it. Defaults to CA zone 3. */
  projection?: { label: string; proj4: string; id?: string };
  /** The drawing's unit. US survey feet when left out. */
  units?: Rw5Units;
}

/** Civil 3D writes a paragraph break inside a description as `\P`. */
const lines = (text: string) => text.replace(/\\P/g, '\n');
const degrees = (radians: number) => `${(((radians * 180) / Math.PI) % 360).toFixed(4).replace(/\.?0+$/, '')}°`;

/** What the point database says about a point beyond its number, position and description. */
function attributes(p: CogoPoint, meters: number): Prop[] {
  const props: Prop[] = [];
  const add = (label: string, value: string | undefined) => value !== undefined && value !== '' && props.push({ label, value });
  const raw = lines(p.rawDescription);
  const full = lines(p.fullDescription);
  if (!p.descriptionStored) add('Description', "Not in the drawing: it refers to a description whose text it doesn't hold");
  else if (full !== raw) {
    add('Raw description', raw);
    add('Full description', full);
    add('Description format', p.descriptionFormat);
  }
  add('Layer', p.layerName);
  add('Point style', p.pointStyleName);
  add('Label style', p.labelStyleName);
  if (p.markerRotation !== undefined) add('Marker rotation', degrees(p.markerRotation));
  if (p.labelRotation !== undefined) add('Label rotation', degrees(p.labelRotation));
  if (p.labelOffset) {
    props.push({ label: 'Label dragged east', value: p.labelOffset.dx * meters, kind: 'length' });
    props.push({ label: 'Label dragged north', value: p.labelOffset.dy * meters, kind: 'length' });
  }
  if (p.handle !== undefined) add('Handle', hex(p.handle));
  return props;
}

function toPoints(points: DrawingPoint[], meters: number): JxlPoint[] {
  return points.map((p, index) => ({
    index,
    id: String(p.number),
    name: p.name ?? String(p.number),
    // The raw description is what the crew coded in the field; the full one is made from it for labels.
    code: lines(p.rawDescription).replace(/\s*\n\s*/g, ' '),
    coords: {
      north: p.northing * meters,
      east: p.easting * meters,
      ...(p.elevation === null ? {} : { elevation: p.elevation * meters }),
    },
    origin: 'FieldBook' as const,
    type: 'Other' as const,
    deleted: false,
    attributes: {},
    features: [],
    method: 'COGO point',
    surveyMethod: '',
    classification: '',
    stored: '',
    observation: [{ title: 'In the drawing', props: attributes(p, meters) }],
  }));
}

/**
 * What of a drawing's model space couldn't be drawn: Civil 3D objects the
 * drawing keeps no picture of, and objects of kinds that aren't drawn.
 * COGO points read from the point database aren't missing: they are the
 * drawing's points.
 */
export function skippedSummary(d: Pick<Drawing, 'points' | 'model'>): { noPicture: number; other: number } {
  let noPicture = 0;
  let other = 0;
  for (const [what, n] of Object.entries(d.model().stats.skipped)) {
    if (what === 'invisible') continue;
    if (d.points.length && what.startsWith('AECC_COGO_POINT')) continue;
    if (what.endsWith('(saved without its picture)')) noPicture += n;
    else other += n;
  }
  return { noPicture, other };
}

function metadata(d: Drawing, crs: JxlDocument['crs']): MetadataSection[] {
  const withZ = d.points.filter((p) => p.elevation !== null).length;
  const unstored = d.points.filter((p) => !p.descriptionStored).length;
  const entries: [string, string][] = [
    ['Saved as', `${d.format} format (${d.version})${d.civil3d ? ', with Civil 3D objects' : ''}`],
    ['COGO points', String(d.points.length)],
    ['With an elevation', String(withZ)],
  ];
  if (unstored) entries.push(['Descriptions not held in the drawing', String(unstored)]);
  return [
    { title: 'Datum and projection', entries: crs.entries },
    { title: 'Drawing', entries },
  ];
}

/** A drawing's COGO points as a job's points. Throws when it has none. */
export function drawingToDocument(d: Drawing, options: DrawingOptions = {}): JxlDocument {
  if (!d.points.length) throw new Error('This drawing has no COGO points. Its linework can still be shown as a map layer.');
  // What the file says for itself comes first. Feet that could be either foot are settled by what was chosen.
  const stated = d.unit && (Object.keys(METERS) as Rw5Units[]).find((u) => Math.abs(METERS[u] / d.unit!.meters - 1) < (d.unit!.loose ? 1e-3 : 1e-8));
  const units = stated && !(d.unit!.loose && options.units && options.units !== 'm') ? stated : (options.units ?? 'usft');
  const projection = d.system ?? options.projection ?? { label: PRESETS[0].label, proj4: PRESETS[0].proj4, id: PRESETS[0].id };
  const points = toPoints(d.points, METERS[units]);
  const crs = chosenCrs(projection, units, "it isn't read from the drawing");
  if (d.system) crs.entries[0] = ['Coordinate system', `${d.system.label}, as the file says`];
  if (stated && !d.unit!.loose) crs.entries[1] = ['Distance units', `${crs.distanceUnits}, as the file says`];
  return { points, metadata: metadata(d, crs), gridOnlyCount: points.length, crs, job: {}, format: 'dwg' };
}
