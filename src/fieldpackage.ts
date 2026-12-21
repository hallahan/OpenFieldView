// A field package: what the office puts together in a field book for the data
// collector, and the files it becomes on the controller.
//
// Trimble Access keeps its data in a "Trimble Data" folder: each project is a
// folder in Trimble Data/Projects, and feature libraries are in Trimble
// Data/System Files. A new job can be made "From JobXML": Access reads the
// coordinate system from the file's Environment and its points from the
// Reductions section, as keyed-in points. Trimble Business Center hands jobs
// to the field the same way: an empty FieldBook, the points, and the
// Environment. So each job the package starts is a JobXML file like that,
// with the coordinate system (and site calibration) copied from a JobXML file
// already in the book, and the points chosen from the book's jobs and points
// files.
//
// A file the package makes says so in its first lines (MADE_MARK), so that
// adding the project folder back to the book from the field leaves it out,
// and sending the package again may replace it. A file copied from the book
// is never written over on the controller if the controller's copy differs:
// that copy may hold the crew's work.

import { readDrawing } from './c3d';
import type { Model } from './dwg/draw/model.js';
import { Dxf, type Rgb255 } from './export/dxf';
import { isJob, jobToJxl } from './job';
import { parseJxl } from './jxl';
import { readSurvey, type FileProjection } from './open';
import { parseSketch, circleRing, type Pos } from './sketch';
import proj4 from 'proj4';

/** Which points one file gives a job. */
export interface PointSource {
  /** The book file, by the id its versions share. Its latest version is used. */
  file: string;
  /** Every point, the control and keyed-in points, or the points named in `names`. */
  take: 'all' | 'control' | 'listed';
  /** Names, ranges and wildcards: "1-100, CP*, BM 5". */
  names?: string;
}

/** One job the crew makes on the controller. */
export interface JobStarter {
  /** The job's name, which is also its file's name. */
  name: string;
  /** The JobXML file whose coordinate system and calibration the job takes. */
  system: string;
  points: PointSource[];
}

export interface FieldPackage {
  version: 1;
  /** The project's folder in Trimble Data/Projects. */
  project: string;
  /** "shared:<name>" for a library the site shares, "file:<id>" for a .fxl in the book. */
  library?: string;
  jobs: JobStarter[];
  /** Book files put in the project folder: drawings, points files, surfaces, images, other jobs. */
  files: string[];
}

export const emptyPackage = (bookName: string): FieldPackage => ({ version: 1, project: folderName(bookName), jobs: [], files: [] });

/** Words in the first lines of every file the package makes. */
export const MADE_MARK = 'Made by OpenFieldView for a field package';

/** True when a file's first bytes say the package made it. */
export function isPackageMade(head: Uint8Array | string): boolean {
  const text = typeof head === 'string' ? head.slice(0, 600) : new TextDecoder('latin1').decode(head.subarray(0, 600));
  return text.includes(MADE_MARK);
}

/** A folder or file name that Android and Windows both take. */
export function folderName(name: string, fallback = 'Field book'): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 60)
    .trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned)) return `_${cleaned}`;
  return cleaned || fallback;
}

// ------------------------------------------------------------------ choosing points

/**
 * A test for point names from what was typed: names, ranges of numbers
 * ("1-100", "1000 to 1050") and wildcards ("CP*", "BM?"), separated by commas
 * or new lines. Names match whatever their case.
 */
export function nameMatcher(list: string): (name: string) => boolean {
  const exact = new Set<string>();
  const ranges: [number, number][] = [];
  const globs: RegExp[] = [];
  for (const raw of list.split(/[,;\n]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const range = /^(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)$/i.exec(part);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])];
      ranges.push([Math.min(a, b), Math.max(a, b)]);
    } else if (/[*?]/.test(part)) {
      globs.push(new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'));
    } else exact.add(part.toLowerCase());
  }
  return (name: string) => {
    const n = name.trim();
    if (exact.has(n.toLowerCase())) return true;
    if (/^\d+(\.\d+)?$/.test(n) && ranges.some(([a, b]) => Number(n) >= a && Number(n) <= b)) return true;
    return globs.some((g) => g.test(n));
  };
}

const kid = (el: Element, tag: string) => Array.from(el.children).find((c) => c.tagName === tag);
const kidText = (el: Element, tag: string) => kid(el, tag)?.textContent?.trim() ?? '';

/** A point the office would call control: classed as control in the job, or keyed in. */
export function isControlPoint(point: Element): boolean {
  return /^control$/i.test(kidText(point, 'Classification')) || /^keyedin$/i.test(kidText(point, 'SurveyMethod'));
}

/** True when a Reductions point has a position Access can use. */
function hasPosition(point: Element): boolean {
  const grid = kid(point, 'Grid');
  const wgs = kid(point, 'WGS84');
  return (!!grid && kidText(grid, 'North') !== '' && kidText(grid, 'East') !== '') || (!!wgs && kidText(wgs, 'Latitude') !== '' && kidText(wgs, 'Longitude') !== '');
}

export function choosePoints(points: Element[], source: Pick<PointSource, 'take' | 'names'>): Element[] {
  const live = points.filter((p) => !/^true$/i.test(kidText(p, 'Deleted')) && hasPosition(p));
  if (source.take === 'all') return live;
  if (source.take === 'control') return live.filter(isControlPoint);
  const wanted = nameMatcher(source.names ?? '');
  return live.filter((p) => wanted(kidText(p, 'Name')));
}

// ------------------------------------------------------------------ the job's file

/** A point from a points file, in meters on the grid. */
export interface GridPoint {
  name: string;
  code: string;
  north: number;
  east: number;
  elevation?: number;
}

export interface StarterInput {
  name: string;
  /** The JobXML the coordinate system comes from. */
  system: Document;
  /** Points from JobXML files, as their Reductions elements, and from points files. */
  points: (Element | GridPoint)[];
  /** The feature library's file name, for the job to use. */
  library?: string;
  /** Drawings in the project folder to show on the job's map. */
  maps: string[];
  /** When it was made. */
  now: Date;
}

/** Why a JobXML file can't give a job its coordinate system, or undefined when it can. */
export function systemProblem(doc: Document): string | undefined {
  const root = doc.documentElement;
  if (!root || root.tagName !== 'JOBFile') return "it isn't a JobXML file";
  const env = kid(root, 'Environment');
  const cs = env && kid(env, 'CoordinateSystem');
  if (!cs || !(kid(cs, 'Projection') || kid(cs, 'Datum'))) {
    return "it doesn't carry its whole coordinate system. Export the job as JobXML from Trimble Access or Trimble Business Center and add that file";
  }
  return undefined;
}

/** The job's distance unit from a JobXML file, as the DXF writer names it. */
export function jobUnit(doc: Document): 'sft' | 'ift' | 'm' {
  const root = doc.documentElement;
  const env = root && kid(root, 'Environment');
  const display = env && kid(env, 'DisplaySettings');
  const units = (display && kidText(display, 'DistanceUnits')) || '';
  return /survey/i.test(units) ? 'sft' : /feet|foot/i.test(units) ? 'ift' : 'm';
}

const stamp = (d: Date) => d.toISOString().slice(0, 19);
const hex8 = (n: number) => n.toString(16).padStart(8, '0');

/**
 * The JobXML file a job is made from: an empty FieldBook, the points, and the
 * Environment of the file the coordinate system comes from, pointing at the
 * package's feature library and drawings.
 */
export function starterJobXml(input: StarterInput): { text: string; points: number; duplicates: string[] } {
  const source = input.system.documentElement;
  const problem = systemProblem(input.system);
  if (problem) throw new Error(`The coordinate system can't come from that file: ${problem}.`);
  const doc = document.implementation.createDocument(null, 'JOBFile', null);
  const root = doc.documentElement;
  // The root's attributes as the source has them, so Access sees the same
  // version and product, without the ones that belong to that controller.
  for (const a of Array.from(source.attributes)) {
    if (/^(controllerSerialNumber|productDBVersion|originalProductVersion|linkedProjectId)$/.test(a.name)) continue;
    if (a.name.startsWith('xmlns')) root.setAttributeNS('http://www.w3.org/2000/xmlns/', a.name, a.value);
    else if (a.name.includes(':')) root.setAttributeNS(a.namespaceURI, a.name, a.value);
    else root.setAttribute(a.name, a.value);
  }
  root.setAttribute('jobName', input.name);
  root.setAttribute('TimeStamp', stamp(input.now));

  const el = (parent: Element, tag: string, value?: string | number) => {
    const e = doc.createElement(tag);
    if (value !== undefined) e.textContent = String(value);
    parent.appendChild(e);
    return e;
  };
  el(root, 'FieldBook');

  const reductions = el(root, 'Reductions');
  const taken = new Set<string>();
  const duplicates: string[] = [];
  let id = 0x10;
  for (const p of input.points) {
    const name = p instanceof Element ? kidText(p, 'Name') : p.name;
    if (taken.has(name.toLowerCase())) {
      duplicates.push(name);
      continue;
    }
    taken.add(name.toLowerCase());
    const next = hex8(id++);
    if (p instanceof Element) {
      const copy = doc.importNode(p, true) as Element;
      // Links into the program that wrote the source mean nothing in a new job.
      for (const link of Array.from(copy.getElementsByTagName('LinkId'))) link.parentNode?.removeChild(link);
      let idEl = kid(copy, 'ID');
      if (!idEl) idEl = copy.insertBefore(doc.createElement('ID'), copy.firstChild);
      idEl.textContent = next;
      reductions.appendChild(copy);
    } else {
      const point = el(reductions, 'Point');
      el(point, 'ID', next);
      el(point, 'Name', p.name);
      el(point, 'Code', p.code);
      el(point, 'SurveyMethod', 'KeyedIn');
      el(point, 'Classification', 'Normal');
      const grid = el(point, 'Grid');
      el(grid, 'North', round(p.north));
      el(grid, 'East', round(p.east));
      if (p.elevation !== undefined) el(grid, 'Elevation', round(p.elevation));
    }
  }

  const env = doc.importNode(kid(source, 'Environment')!, true) as Element;
  // What the source's crew wrote about their job isn't about this one.
  for (const tag of ['JobProperties', 'AssociatedFiles']) {
    const old = kid(env, tag);
    if (old) env.removeChild(old);
  }
  const files = el(env, 'AssociatedFiles');
  el(files, 'LinkedFiles');
  const maps = el(files, 'ActiveMapFiles');
  for (const m of input.maps) el(maps, 'File', m).setAttribute('Selectable', 'true');
  const library = input.library ?? libraryOf(source);
  if (library) el(files, 'FeatureCodeLibrary', library);
  root.appendChild(env);

  const body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*>\s*/, '');
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${MADE_MARK}. In Trimble Access: Jobs, New, From JobXML, and pick this file. -->\n${body}\n`;
  return { text, points: taken.size, duplicates };
}

function libraryOf(root: Element): string | undefined {
  const env = kid(root, 'Environment');
  const files = env && kid(env, 'AssociatedFiles');
  return (files && kidText(files, 'FeatureCodeLibrary')) || undefined;
}

const round = (v: number) => Math.round(v * 1e8) / 1e8;

// ------------------------------------------------------------------ drawings

const hexRgb = (color: string): Rgb255 | undefined => {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function finish(dxf: Dxf, unit: string, extents: [number, number, number, number] | undefined): Uint8Array {
  const bytes = dxf.bytes({
    unit,
    extents: extents ?? [0, 0, 1, 1],
    layout: { name: 'Sheet', width: 11, height: 8.5, paperUnit: 'in', media: 'Letter' },
  });
  // A comment at the very top, which every DXF reader skips.
  const mark = new TextEncoder().encode(`999\r\n${MADE_MARK}\r\n`);
  const out = new Uint8Array(mark.length + bytes.length);
  out.set(mark);
  out.set(bytes, mark.length);
  return out;
}

class Extent {
  box: [number, number, number, number] | undefined;
  add(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const b = (this.box ??= [x, y, x, y]);
    b[0] = Math.min(b[0], x);
    b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], x);
    b[3] = Math.max(b[3], y);
  }
}

/**
 * A drawing's model space as a DXF, flat, in the drawing's own coordinates and
 * units. Trimble Access on Android can't show a .dwg it's handed directly,
 * but it shows a .dxf.
 */
export function modelDxf(model: Model, unit: string): Uint8Array {
  const dxf = new Dxf();
  for (const l of model.layers) dxf.layer(l.name, { rgb: l.fg ? undefined : hexRgb(l.color), off: l.off });
  const ext = new Extent();
  for (const p of model.prims) {
    const look = { layer: p.layer, rgb: p.fg ? undefined : hexRgb(p.color) };
    if (p.k === 'line' || p.k === 'fill') {
      for (const path of p.d) {
        for (const [x, y] of path) ext.add(x, y);
        dxf.model.polyline(path, p.k === 'fill' || (p.k === 'line' && p.closed), look);
      }
    } else if (p.k === 'text') {
      ext.add(p.at[0], p.at[1]);
      dxf.model.text(p.at[0], p.at[1], p.text, { height: p.height, angle: (p.rotation * 180) / Math.PI, align: p.h }, look);
    } else {
      ext.add(p.at[0], p.at[1]);
      dxf.model.point(p.at[0], p.at[1], 0, look);
    }
  }
  return finish(dxf, unit, ext.box);
}

const UNIT_METERS: Record<string, number> = { sft: 1200 / 3937, ift: 0.3048, m: 1 };

/**
 * The book's sketch as a DXF in the job's grid and unit. Positions drawn on
 * the bare map are put on the grid with `toGrid`; without it they're left out.
 */
export function sketchDxf(text: string, unit: string, toGrid?: (lon: number, lat: number) => [number, number]): { bytes: Uint8Array; features: number; skipped: number } {
  const sketch = parseSketch(text);
  const per = UNIT_METERS[unit] ?? 1;
  const dxf = new Dxf();
  const ext = new Extent();
  let features = 0;
  let skipped = 0;
  for (const f of sketch.features) {
    const at = (p: Pos): [number, number] | undefined => {
      if (f.frame === 'grid') return [p[0] / per, p[1] / per];
      const g = toGrid?.(p[0], p[1]);
      return g && [g[0] / per, g[1] / per];
    };
    const ring = f.kind === 'circle' ? circleRing(f.frame, f.coords[0], f.radius ?? 0) : f.coords;
    const pts = ring.map(at);
    if (!pts.length || pts.some((p) => !p)) {
      skipped++;
      continue;
    }
    const xy = pts as [number, number][];
    for (const [x, y] of xy) ext.add(x, y);
    const look = { layer: 'SKETCH', rgb: f.color ? hexRgb(f.color) : undefined };
    if (f.kind === 'point') dxf.model.point(xy[0][0], xy[0][1], 0, look);
    else if (f.kind === 'text') dxf.model.text(xy[0][0], xy[0][1], f.label ?? '', { height: 2 / per }, look);
    else dxf.model.polyline(xy, f.kind !== 'line', look);
    if (f.label && f.kind !== 'text') dxf.model.text(xy[0][0], xy[0][1], f.label, { height: 2 / per }, look);
    features++;
  }
  return { bytes: finish(dxf, unit, ext.box), features, skipped };
}

// ------------------------------------------------------------------ the whole package

/** One file of the package, and where it goes in Trimble Data. */
export interface PackageFile {
  folder: 'project' | 'system';
  name: string;
  data: Uint8Array;
  /** Made here, so the package may replace it. Otherwise it's a book file, never written over. */
  made: boolean;
  /** What it is, in words. */
  about: string;
}

export interface PackageBookFile {
  logicalId: string;
  name: string;
}

export interface PackageSources {
  /** The latest version of each of the book's files. */
  files: PackageBookFile[];
  load(file: PackageBookFile): Promise<Uint8Array>;
  /** A feature library the site shares, by name. */
  shared(name: string): Promise<Uint8Array | undefined>;
  /** The book's coordinate system, for its points files. */
  projection?: FileProjection;
  now: Date;
}

export interface BuiltPackage {
  files: PackageFile[];
  /** Things the person should know: points left out, files that couldn't be used. */
  notes: string[];
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');

/** The JobXML text of a .jxl or .job. */
function jobXmlOf(bytes: Uint8Array): string {
  return isJob(bytes) ? jobToJxl(bytes) : decode(bytes);
}

function parseXml(text: string, name: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement?.tagName !== 'JOBFile') throw new Error(`${name} isn't a JobXML file that can be read.`);
  return doc;
}

const ext = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
const stem = (name: string) => name.replace(/\.[^.]+$/, '');

/** Every file of the package, made from the book. */
export async function buildPackage(spec: FieldPackage, src: PackageSources): Promise<BuiltPackage> {
  const out: PackageFile[] = [];
  const notes: string[] = [];
  const byId = new Map(src.files.map((f) => [f.logicalId, f]));
  const cache = new Map<string, Promise<Uint8Array>>();
  const load = (f: PackageBookFile) => {
    let p = cache.get(f.logicalId);
    if (!p) cache.set(f.logicalId, (p = src.load(f)));
    return p;
  };
  const taken = new Set<string>();
  const add = (f: PackageFile) => {
    const key = `${f.folder}/${f.name.toLowerCase()}`;
    if (taken.has(key)) {
      notes.push(`Two files would be called ${f.name}: only the first is in the package.`);
      return;
    }
    taken.add(key);
    out.push(f);
  };

  // The feature library.
  let library: string | undefined;
  if (spec.library?.startsWith('shared:')) {
    const name = spec.library.slice(7);
    const bytes = await src.shared(name);
    if (bytes) {
      library = `${name}.fxl`;
      add({ folder: 'system', name: library, data: bytes, made: false, about: 'Feature library' });
    } else notes.push(`The feature library ${name} isn't shared on this site any more.`);
  } else if (spec.library?.startsWith('file:')) {
    const f = byId.get(spec.library.slice(5));
    if (f) {
      library = f.name;
      add({ folder: 'system', name: f.name, data: await load(f), made: false, about: 'Feature library' });
    } else notes.push('The feature library chosen for the package is no longer in the field book.');
  }

  // The first job's grid and unit are what the drawings are made in.
  let firstSystem: Document | undefined;
  for (const job of spec.jobs) {
    const f = byId.get(job.system);
    if (!f) continue;
    try {
      const doc = parseXml(jobXmlOf(await load(f)), f.name);
      if (!systemProblem(doc)) {
        firstSystem = doc;
        break;
      }
    } catch {
      // Said below, with the job it belongs to.
    }
  }
  const unit = firstSystem ? jobUnit(firstSystem) : 'm';
  let toGrid: ((lon: number, lat: number) => [number, number]) | undefined;
  if (firstSystem) {
    try {
      const crs = parseJxl(new XMLSerializer().serializeToString(firstSystem)).crs;
      if (crs.projection) {
        const p = proj4('WGS84', crs.projection.proj4);
        toGrid = (lon, lat) => p.forward([lon, lat]) as [number, number];
      }
    } catch {
      // Sketches drawn on the bare map are left out.
    }
  }

  // Book files, as they are, but drawings Access can show.
  const maps: string[] = [];
  for (const id of spec.files) {
    const f = byId.get(id);
    if (!f) {
      notes.push('A file chosen for the package is no longer in the field book.');
      continue;
    }
    const bytes = await load(f);
    const kind = ext(f.name);
    try {
      if (kind === 'dwg') {
        const name = `${stem(f.name)}.dxf`;
        add({ folder: 'project', name, data: modelDxf(readDrawing(bytes).model(), unit), made: true, about: `Linework from ${f.name}` });
        maps.push(name);
      } else if (/\.sketch\.json$/i.test(f.name)) {
        const name = `${stem(stem(f.name))}.dxf`;
        const sketch = sketchDxf(decode(bytes), unit, toGrid);
        if (sketch.skipped) notes.push(`${sketch.skipped} of the sketch's shapes were drawn on the map without a job's grid and couldn't be put on it.`);
        add({ folder: 'project', name, data: sketch.bytes, made: true, about: 'The field book sketch' });
        maps.push(name);
      } else {
        // A geoid model is a system file to Trimble Access, like a feature library.
        add({ folder: kind === 'ggf' ? 'system' : 'project', name: f.name, data: bytes, made: false, about: kind === 'ggf' ? 'Geoid model' : 'From the field book' });
        if (kind === 'dxf') maps.push(f.name);
      }
    } catch (e) {
      notes.push(`${f.name} couldn't go in the package: ${(e as Error).message}`);
    }
  }

  // The jobs.
  for (const job of spec.jobs) {
    const system = byId.get(job.system);
    if (!system) {
      notes.push(`${job.name}: the file its coordinate system came from is no longer in the field book.`);
      continue;
    }
    let systemDoc: Document;
    try {
      systemDoc = parseXml(jobXmlOf(await load(system)), system.name);
    } catch (e) {
      notes.push(`${job.name}: ${(e as Error).message}`);
      continue;
    }
    const problem = systemProblem(systemDoc);
    if (problem) {
      notes.push(`${job.name}: its coordinate system can't come from ${system.name}, because ${problem}.`);
      continue;
    }
    const points: (Element | GridPoint)[] = [];
    for (const s of job.points) {
      const f = byId.get(s.file);
      if (!f) {
        notes.push(`${job.name}: a file its points came from is no longer in the field book.`);
        continue;
      }
      try {
        const bytes = await load(f);
        if (ext(f.name) === 'csv' || ext(f.name) === 'txt' || isJob(bytes)) {
          // A .job keeps total station shots as observations: the points come
          // from reducing them here, as the map does, not from its Reductions.
          const doc = await readSurvey(bytes, f.name, { projection: src.projection });
          const control = (p: (typeof doc.points)[number]) => /^control$/i.test(p.classification) || /^keyedin$/i.test(p.surveyMethod) || p.type === 'Keyed in';
          const wanted = s.take === 'listed' ? nameMatcher(s.names ?? '') : s.take === 'control' ? null : () => true;
          const list = doc.points.filter((p) => !p.deleted && p.coords.north !== undefined && p.coords.east !== undefined && (wanted ? wanted(p.name) : control(p)));
          for (const p of list) points.push({ name: p.name, code: p.code, north: p.coords.north!, east: p.coords.east!, elevation: p.coords.elevation });
          if (isJob(bytes) && list.some((p) => p.coords.elevation === undefined)) {
            notes.push(`${job.name}: some points from ${f.name} have no elevation, because a .job keeps GNSS heights above the ellipsoid and needs the geoid. Add the job's JobXML export to the book and take the points from that instead.`);
          }
        } else {
          const doc = parseXml(decode(bytes), f.name);
          const reductions = kid(doc.documentElement, 'Reductions');
          const all = reductions ? Array.from(reductions.children).filter((c) => c.tagName === 'Point') : [];
          points.push(...choosePoints(all, s));
        }
      } catch (e) {
        notes.push(`${job.name}: points from ${f.name} couldn't be read (${(e as Error).message}).`);
      }
    }
    const made = starterJobXml({ name: job.name, system: systemDoc, points, library, maps, now: src.now });
    if (made.duplicates.length) {
      const few = made.duplicates.slice(0, 5).join(', ');
      notes.push(`${job.name}: ${made.duplicates.length} points had the name of a point already in it and were left out (${few}${made.duplicates.length > 5 ? ', …' : ''}).`);
    }
    if (!made.points) notes.push(`${job.name} has no points. It will still bring the coordinate system and calibration.`);
    add({ folder: 'project', name: `${folderName(job.name, 'Job')}.jxl`, data: new TextEncoder().encode(made.text), made: true, about: `Starts the job ${job.name}: ${made.points === 1 ? '1 point' : `${made.points} points`}` });
  }
  return { files: out, notes };
}
