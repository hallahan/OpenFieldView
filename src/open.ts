// Reading a survey file on its own, without touching the viewer: for the
// other files of a field book shown with the one opened in full (together.ts),
// and to recognize a new version of a file when it's uploaded.

import { PRESETS } from './crs';
import { nad83ToWgs84 } from './datum';
import type { Geoid } from './geoid';
import { ServedGeoid, withTiles } from './geoidtiles';
import { isJob, jobGeoidFile, jobToJxl } from './job';
import { parseJxl, type JxlDocument } from './jxl';
import { gridFitsProjection, projectGrid } from './projection';
import { isRw5, parseRw5, type Rw5Units } from './rw5';
import { isPointCsv, parseCsv, type CsvOrder } from './csv';
import { ascToJxl, isAsc } from './asc';
import { drawingToDocument } from './c3d';
import { datasheetToJxl, isDatasheet } from './datasheet';
import { drawingInside, isDrawing, NAMED_DRAWING, readAnyDrawing, textOf } from './drawings';
import { isGeoJson } from './geojson';
import { logJob } from './gnssjxl';
import { isGnssFile, logTitle } from './gnsslogs';
import { isGzip, peek } from './gzip';
import { solveTogether } from './gnsspool';
import { isLevelRun } from './level';
import { rinexKind } from './rinex';
import { isT04 } from './t04';
import { isVce, readVce, vceToJxl } from './vce';
import { isXls } from './xls';
import { isXlsx, pointsSheet } from './xlsx';
import { isZip, readZip } from './zip';
import { kindOf } from '../worker/versions';

export interface ReadOptions {
  /**
   * Coordinate system for a file that doesn't say its own and, for a points
   * file, the units and column order it doesn't say either.
   */
  projection?: FileProjection;
  /** Shift NAD83 positions to WGS84 at `epoch` so they sit on the imagery. */
  align?: boolean;
  epoch?: number;
  /**
   * Finds the geoid model a binary job names ("g18us"): one opened on this
   * device, else one the site serves. A JOB stores ellipsoid heights, so
   * without it GNSS points get no elevation. `missing` is told the name of
   * one that couldn't be found, or whose tiles couldn't be fetched.
   */
  geoid?: (name: string) => Promise<Geoid | undefined>;
  missing?: (geoid: string) => void;
}

/** What a field book holds for the files that don't describe themselves. */
export interface FileProjection {
  input: string;
  proj4: string;
  /** Units of a points file's coordinates. */
  units?: Rw5Units;
  /** Column order of a points file that gives no sign of its own. */
  order?: CsvOrder;
}

/** Names of the files the map can draw points from: jobs, projects, lists, GNSS logs, and the drawings that can hold points. */
export const SURVEY_FILE = /^(?!.*_[a-z]n\.rnx(\.gz)?$).*\.(jxl|job|rw5|vce~?|vcl|asc|ds|csv|txt|xlsx?|dwg|xml|t04|(rnx|obs|crx|\d\d[od])(\.gz)?)$/i;

/**
 * True for a file that is only a list of points, as against a job: a points
 * .csv or workbook, published control, or a drawing with its COGO points. A
 * job says more, so it is opened ahead of one, and a list of points is never
 * taken for a new version of a job.
 */
export const isPointsList = (name: string) => /\.(csv|txt|xlsx?|ds|asc|dwg|xml)$/i.test(name);

/** True for a file that is read as a list of points: any .csv or workbook, and a text file that looks like one. */
export const isPointsFile = (name: string, text: string) => /\.(csv|xlsx?)$/i.test(name) || isPointCsv(name, text);

/**
 * True for a text file that is none of the kinds the app reads: not a raw
 * file, not a points file, and not XML, which JobXML is. A file named .jxl or
 * .xml is left to the JobXML reader, which says what is wrong with it.
 */
export const isUnknownText = (name: string, text: string) => !/\.(jxl|xml)$/i.test(name) && !/^\uFEFF?\s*</.test(text);

/**
 * What to say about such a file. Without this it went to the JobXML reader,
 * whose complaint ("Not valid XML: error on line 1…") tells a surveyor nothing.
 */
export function unknownFile(name: string): string {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase();
  if (ext === 'txt') return "This text file isn't a list of points: a name, a northing and an easting on each line, with a comma, tab or space between.";
  return (
    `OpenFieldView doesn't read ${ext ? `.${ext} files` : 'this kind of file'} yet. ` +
    'It reads Trimble Access jobs (.job, .jxl), Trimble Business Center projects and exports (.vce, .vcl, .asc), Carlson raw files (.rw5), ' +
    'GNSS logs (.t04 and RINEX), ' +
    'points files (.csv, .txt, .xlsx), NGS datasheets (.ds), level runs (.dat), drawings (.dwg, .dxf, .dgn), LandXML and Trimble road files (.xml, .rxl), ' +
    'and shapefile, KML, KMZ and GeoJSON layers. Report it, with the file if you can, so it can be added.'
  );
}

/** Control characters no text has: a file with these is some program's own format. */
const BINARY = /[\u0000-\u0008\u000e-\u001a]/;

/**
 * A survey file's text, for the kinds that are text or can be put into it: a
 * workbook's list of points as comma separated text, and Business Center's
 * .asc and the National Geodetic Survey's datasheets as JobXML.
 */
export async function surveyText(bytes: Uint8Array, name: string): Promise<string> {
  if (isZip(bytes) || isXls(bytes)) {
    if (isXls(bytes) || isXlsx(readZip(bytes).map((e) => e.name))) return pointsSheet(bytes);
    throw new Error(/\.zip$/i.test(name) ? 'This zip has no shapefile in it. Unzip it and open the files inside.' : unknownFile(name));
  }
  const text = textOf(bytes);
  if (BINARY.test(text.slice(0, 4096))) throw new Error(unknownFile(name));
  const jobName = name.replace(/\.[^.]*$/, '');
  if (isAsc(text)) return ascToJxl(text, jobName);
  if (isDatasheet(text)) return datasheetToJxl(text, jobName);
  return text;
}

/**
 * Whether a file found in a folder is one a field book keeps. Most are known
 * by their names. An extension anything can have (.xml, .zip, .txt, .xlsx) is
 * looked into, so a folder's reports and settings stay out of the book.
 */
export async function worthKeeping(file: File): Promise<boolean> {
  const ext = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
  const head = async () => textOf(new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
  try {
    switch (ext) {
      case 'xml':
      case 'zip':
        return await drawingInside(file);
      case 'json':
        return isGeoJson(await head());
      case 'dat':
        return isLevelRun(await head());
      case 'asc':
        return isAsc(await head());
      case 'txt':
        return file.size < 20e6 && (await readSurvey(new Uint8Array(await file.arrayBuffer()), file.name)).points.length > 0;
      case 'xls':
      case 'xlsx':
        return file.size < 50e6 && !!(await pointsSheet(new Uint8Array(await file.arrayBuffer())));
    }
  } catch {
    return false;
  }
  if (isGnssFile(file.name)) return isGnss(new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
  return kindOf(file.name) !== 'other';
}
/** By name alone, whether a folder's file is worth that look. */
export const mayKeep = (name: string): boolean => kindOf(name) !== 'other' || isGnssFile(name) || /\.(shx|dbf|prj|cpg|json|dat)$/i.test(name);

/** A GNSS receiver's log, or the satellites' orbits that go with one: by what is in it, not its name. Archives pack theirs with gzip. */
export async function isGnss(bytes: Uint8Array): Promise<boolean> {
  if (isGzip(bytes)) bytes = await peek(bytes.subarray(0, 65536));
  return isT04(bytes) || rinexKind(textOf(bytes.subarray(0, 400))) !== undefined;
}

/** Read any survey file, or the points of a drawing, and work out where its points go on the map. */
export async function readSurvey(bytes: Uint8Array, name: string, o: ReadOptions = {}): Promise<JxlDocument> {
  let doc: JxlDocument;
  if (isJob(bytes)) {
    const wanted = o.geoid ? jobGeoidFile(bytes) : undefined;
    const geoid = wanted ? await o.geoid!(wanted) : undefined;
    doc = await withTiles(geoid, (g) => parseJxl(jobToJxl(bytes, { geoid: g }), { geoid: g }));
    if (wanted && (!geoid || (geoid instanceof ServedGeoid && geoid.failed.size))) o.missing?.(wanted);
  }
  else if (isDrawing(bytes) || NAMED_DRAWING.test(name)) {
    const chosen = o.projection ?? { input: PRESETS[0].id, proj4: PRESETS[0].proj4 };
    const preset = PRESETS.find((p) => p.id === chosen.input);
    doc = drawingToDocument(await readAnyDrawing(bytes, name), { projection: { label: preset?.label ?? chosen.input, proj4: chosen.proj4, id: preset?.id }, units: o.projection?.units });
  }
  else if (isVce(bytes)) doc = parseJxl(vceToJxl(await readVce(bytes), { jobName: name.replace(/\.(vce~?|vcl)$/i, '') }), {});
  else if (await isGnss(bytes)) {
    const logs = await solveTogether([{ id: name, name, bytes: async () => bytes.slice() }]);
    doc = parseJxl(await logJob(logs, { jobName: logTitle(name), projection: o.projection, geoid: o.geoid }), {});
  } else {
    const text = await surveyText(bytes, name);
    if (isLevelRun(text)) throw new Error('This is a level run: elevations with no positions, so there is nothing of it to put on the map.');
    if (isRw5(text)) {
      const chosen = o.projection ?? { input: PRESETS[0].id, proj4: PRESETS[0].proj4 };
      const preset = PRESETS.find((p) => p.id === chosen.input);
      doc = parseRw5(text, { projection: { label: preset?.label ?? chosen.input, proj4: chosen.proj4, id: preset?.id } });
    } else if (isPointsFile(name, text)) {
      const chosen = o.projection ?? { input: PRESETS[0].id, proj4: PRESETS[0].proj4 };
      const preset = PRESETS.find((p) => p.id === chosen.input);
      doc = parseCsv(text, {
        projection: { label: preset?.label ?? chosen.input, proj4: chosen.proj4, id: preset?.id },
        units: o.projection?.units,
        usual: o.projection?.order,
        name,
      });
    } else {
      if (isUnknownText(name, text)) throw new Error(unknownFile(name));
      doc = parseJxl(text, {});
      // A job with grid coordinates only and no coordinate system of its own.
      if (!doc.crs.projection && doc.gridOnlyCount && o.projection) doc = parseJxl(text, { proj4: o.projection.proj4 });
    }
  }
  return onMap(doc, o);
}

/** Work out where a survey's points go on the map. */
export function onMap(doc: JxlDocument, o: Pick<ReadOptions, 'projection' | 'align' | 'epoch'>): JxlDocument {
  const projection = doc.crs.projection?.proj4 ?? o.projection?.proj4;
  if (doc.gridOnlyCount && projection && gridFitsProjection(doc.points, projection)) {
    try {
      projectGrid(doc.points, projection, doc.crs.adjustment);
    } catch {
      // Points it can't place stay off the map.
    }
  }
  const shift = o.align && doc.crs.nad83 && o.epoch !== undefined;
  for (const p of doc.points) {
    const c = p.coords;
    if (c.lat === undefined || c.lon === undefined) continue;
    if (shift) {
      const w = nad83ToWgs84(c.lat, c.lon, c.height ?? 0, o.epoch!, doc.crs.datumChain);
      c.mapLat = w.lat;
      c.mapLon = w.lon;
    } else {
      c.mapLat = c.lat;
      c.mapLon = c.lon;
    }
  }
  return doc;
}

/** 32-bit FNV-1a. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Hashes kept per file. The smallest ones, so two files keep the same ones. */
export const SIGNATURE_SIZE = 4000;

/**
 * A fingerprint of the points a survey file measured: one hash per point of its
 * name and position. Two files that share most of them are the same job saved at
 * different times, whatever they're called and whichever format they're in.
 * Keyed-in points don't count: every job on a project starts from the same
 * control and design points, and they say nothing about which job it is.
 */
export function signatureOf(doc: JxlDocument): number[] {
  const hashes = new Set<number>();
  for (const p of doc.points) {
    if (p.deleted || p.type === 'Keyed in') continue;
    const c = p.coords;
    // Grid values to the centimeter; a job without them, lat/long to about a centimeter.
    const where =
      c.north !== undefined && c.east !== undefined
        ? `${c.north.toFixed(2)},${c.east.toFixed(2)}`
        : c.lat !== undefined && c.lon !== undefined
          ? `${c.lat.toFixed(7)},${c.lon.toFixed(7)}`
          : undefined;
    if (where) hashes.add(hash(`${p.name}|${where}`));
  }
  return [...hashes].sort((a, b) => a - b).slice(0, SIGNATURE_SIZE);
}
