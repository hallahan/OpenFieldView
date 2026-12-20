// Reading a survey file on its own, without touching the viewer: for the
// other files of a field book drawn alongside the open one, and to recognize
// a new version of a file when it's uploaded.

import type { FeatureCollection, Point } from 'geojson';
import { PRESETS } from './crs';
import { nad83ToWgs84 } from './datum';
import type { GeoidGrid } from './geoid';
import { isJob, jobGeoidFile, jobToJxl } from './job';
import { parseJxl, type JxlDocument } from './jxl';
import { gridFitsProjection, projectGrid } from './projection';
import { isRw5, parseRw5, type Rw5Units } from './rw5';
import { isPointCsv, parseCsv, type CsvOrder } from './csv';
import { drawingToDocument, isDwg, readDrawing } from './c3d';
import { isVce, readVce, vceToJxl } from './vce';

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
   * Finds the geoid model a binary job names ("g18us"), if this device has
   * it. A JOB stores ellipsoid heights, so without it GNSS points get no
   * elevation. `missing` is told the name of one that couldn't be found.
   */
  geoid?: (name: string) => Promise<GeoidGrid | undefined>;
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

/** Extensions of the survey files the map can draw. */
export const SURVEY_FILE = /\.(jxl|job|rw5|vce|csv|dwg)$/i;

/**
 * True for a file that is only a list of points, as against a job: a points
 * .csv, or a drawing with its COGO points. A job says more, so it is opened
 * ahead of one, and a list of points is never taken for a new version of a job.
 */
export const isPointsList = (name: string) => /\.(csv|dwg)$/i.test(name);

/** True for a file that is read as a list of points: any .csv, and a text file that looks like one. */
export const isPointsFile = (name: string, text: string) => /\.csv$/i.test(name) || isPointCsv(name, text);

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
  return (
    `OpenFieldView doesn't read ${ext ? `.${ext} files` : 'this kind of file'} yet. ` +
    'It reads Trimble Access jobs (.job, .jxl), Trimble Business Center projects (.vce), Carlson raw files (.rw5), points files (.csv, .txt), ' +
    'AutoCAD and Civil 3D drawings (.dwg), and KML or KMZ layers. Report it, with the file if you can, so it can be added.'
  );
}

/** Read a .job, .jxl, .vce, .rw5, points .csv or drawing's COGO points and work out where its points go on the map. */
export async function readSurvey(bytes: Uint8Array, name: string, o: ReadOptions = {}): Promise<JxlDocument> {
  let doc: JxlDocument;
  if (isJob(bytes)) {
    const wanted = o.geoid ? jobGeoidFile(bytes) : undefined;
    const geoid = wanted ? await o.geoid!(wanted) : undefined;
    if (wanted && !geoid) o.missing?.(wanted);
    doc = parseJxl(jobToJxl(bytes, { geoid }), {});
  }
  else if (isDwg(bytes)) {
    const chosen = o.projection ?? { input: PRESETS[0].id, proj4: PRESETS[0].proj4 };
    const preset = PRESETS.find((p) => p.id === chosen.input);
    doc = drawingToDocument(readDrawing(bytes), { projection: { label: preset?.label ?? chosen.input, proj4: chosen.proj4, id: preset?.id }, units: o.projection?.units });
  }
  else if (isVce(bytes)) doc = parseJxl(vceToJxl(await readVce(bytes), { jobName: name.replace(/\.vce$/i, '') }), {});
  else {
    const text = new TextDecoder().decode(bytes);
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
      });
    } else {
      if (isUnknownText(name, text)) throw new Error(unknownFile(name));
      doc = parseJxl(text, {});
      // A job with grid coordinates only and no coordinate system of its own.
      if (!doc.crs.projection && doc.gridOnlyCount && o.projection) doc = parseJxl(text, { proj4: o.projection.proj4 });
    }
  }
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

/** A document's points as plain map features, for drawing it behind the open file. */
export function contextFeatures(doc: JxlDocument, file: string): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: doc.points
      .filter((p) => !p.deleted && p.coords.mapLat !== undefined)
      .map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.coords.mapLon!, p.coords.mapLat!] },
        properties: { name: p.name, code: p.code, file },
      })),
  };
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
 * A fingerprint of a survey file's points: one hash per point of its name and
 * position. Two files that share most of them are the same job saved at
 * different times, whatever they're called and whichever format they're in.
 */
export function signatureOf(doc: JxlDocument): number[] {
  const hashes = new Set<number>();
  for (const p of doc.points) {
    if (p.deleted) continue;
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
