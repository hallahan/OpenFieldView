// The files that are drawings: linework in grid coordinates, shown as a map
// layer. AutoCAD and Civil 3D (.dwg, .dxf), MicroStation (.dgn), shapefiles
// (.shp, or a .zip of them), and road alignments (LandXML .xml, Trimble .rxl).
// Which it is comes from its bytes; the name is only a first guess, because
// .xml and .zip can be anything.

import { isLandXml, isRxl, readAlignments } from './alignments';
import { fingerprint, isDwg, readDrawing, type Drawing } from './c3d';
import { isDgn, isOldDgn, readDgn } from './dgn';
import { isDxf, readDxf } from './dxf';
import { isShp, isShpZip, readShpAlone, readShpZip } from './shp';
import { isZip, readZip, writeZip } from './zip';

/** Extensions a drawing can have. */
export const DRAWING_FILE = /\.(dwg|dxf|dgn|shp|rxl|xml|zip)$/i;
/** The ones that say what they are: a file so named that isn't is a damaged drawing. */
export const NAMED_DRAWING = /\.(dwg|dxf|dgn|shp|rxl)$/i;
/** The ones that are as often something else, so a look inside decides. */
const COULD_BE_ANYTHING = /\.(xml|zip)$/i;

/** A file whose extension could have meant a drawing and doesn't. */
export class NotADrawing extends Error {}

type Kind = 'dwg' | 'dxf' | 'dgn' | 'shp' | 'zip' | 'xml';

/** The text of a file, in UTF-8 unless it starts by saying UTF-16. */
export function textOf(bytes: Uint8Array): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(wide).decode(bytes);
}

function kindOf(bytes: Uint8Array): Kind | undefined {
  if (isDwg(bytes)) return 'dwg';
  if (isDgn(bytes) || isOldDgn(bytes)) return 'dgn';
  if (isShp(bytes)) return 'shp';
  if (isZip(bytes)) {
    try {
      return isShpZip(readZip(bytes).map((e) => e.name)) ? 'zip' : undefined;
    } catch {
      return undefined;
    }
  }
  const head = textOf(bytes.subarray(0, 4096));
  if (isLandXml(head) || isRxl(head)) return 'xml';
  return isDxf(bytes) ? 'dxf' : undefined;
}

/** True for the bytes of any drawing, whatever it is called. */
export const isDrawing = (bytes: Uint8Array): boolean => kindOf(bytes) !== undefined;

// A field book reads a drawing more than once: for its linework, for its
// points, and again when it's opened. The last few read are kept.
const recent = new Map<string, Promise<Drawing>>();
const KEPT = 6;

/** Read any drawing. Throws with a message for the person who opened it when it can't be read. */
export function readAnyDrawing(bytes: Uint8Array, name: string): Promise<Drawing> {
  const key = `${fingerprint(bytes)}:${name}`;
  let drawing = recent.get(key);
  if (!drawing) {
    drawing = readNew(bytes, name);
    recent.set(key, drawing);
    drawing.catch(() => recent.delete(key));
    if (recent.size > KEPT) recent.delete(recent.keys().next().value!);
  }
  return drawing;
}

async function readNew(bytes: Uint8Array, name: string): Promise<Drawing> {
  switch (kindOf(bytes)) {
    case 'dgn':
      return readDgn(bytes);
    case 'dxf':
      return readDxf(bytes);
    case 'shp':
      return readShpAlone(bytes, name);
    case 'zip':
      return readShpZip(bytes);
    case 'xml':
      return readAlignments(textOf(bytes));
    case undefined:
      if (/\.xml$/i.test(name)) throw new NotADrawing("This XML file isn't LandXML or a Trimble road, so there is nothing in it to draw.");
      if (/\.zip$/i.test(name)) throw new NotADrawing('This zip has no shapefile in it. Unzip it and add the files inside.');
  }
  // A .dwg, or a file that says it's a drawing and isn't: its reader says what is wrong.
  return readDrawing(bytes);
}

// ---------------------------------------------------------------- shapefiles

/** A shapefile is several files of one name. These go with the .shp. */
const PARTS = /\.(shp|shx|dbf|prj|cpg)$/i;
export const isShapePart = (name: string): boolean => PARTS.test(name);

export interface Placed {
  file: File;
  path: string;
}

/**
 * Shapefiles put together, so each arrives whole: the .shp of a folder and
 * the files that go with them become one zip, named for the folder when there
 * are several. Everything else is left as it is. The zip of the same files is
 * always the same bytes, so adding a folder again adds nothing.
 */
export async function bundleShapefiles<T extends Placed>(files: T[], folder = ''): Promise<(T | Placed)[]> {
  const groups = new Map<string, T[]>();
  const place = (f: T) => f.path.slice(0, f.path.lastIndexOf('/') + 1);
  for (const f of files) if (PARTS.test(f.file.name)) groups.set(place(f), [...(groups.get(place(f)) ?? []), f]);
  const out: (T | Placed)[] = files.filter((f) => !PARTS.test(f.file.name));
  for (const [path, parts] of groups) {
    const stem = (f: T) => f.file.name.replace(PARTS, '').toLowerCase();
    const shapes = parts.filter((f) => /\.shp$/i.test(f.file.name)).sort((a, b) => a.file.name.localeCompare(b.file.name));
    // Parts with no .shp are nothing by themselves.
    if (!shapes.length) {
      out.push(...parts);
      continue;
    }
    const stems = new Set(shapes.map(stem));
    const members = parts.filter((f) => stems.has(stem(f))).sort((a, b) => a.file.name.localeCompare(b.file.name));
    if (shapes.length === 1 && members.length === 1) {
      out.push(shapes[0]);
      continue;
    }
    const first = shapes[0].file.name.replace(PARTS, '');
    // Picked with no folder to name them for, they say what they are, so the next ones picked aren't taken for a newer version.
    const called = shapes.length === 1 ? first : path.split('/').filter(Boolean).pop() || folder || `${first} and ${shapes.length - 1} more`;
    const epoch = new Date(1980, 0, 1);
    // Browsers don't all compress to the same bytes, so only a big one is compressed.
    const big = members.reduce((n, f) => n + f.file.size, 0) > 20e6;
    const zip = await writeZip(members.map((f) => ({ name: f.file.name, data: f.file, modified: epoch })), { compress: () => big });
    const newest = Math.max(...members.map((f) => f.file.lastModified));
    const name = `${called}.shp.zip`;
    out.push({ file: new File([zip], name, { type: 'application/zip', lastModified: newest }), path: path + name });
  }
  return out;
}

/**
 * Whether a file of a folder is a drawing worth keeping, for the extensions
 * that can be anything. Only as much of it is read as that takes.
 */
export async function drawingInside(file: File): Promise<boolean> {
  if (!COULD_BE_ANYTHING.test(file.name)) return DRAWING_FILE.test(file.name);
  if (/\.zip$/i.test(file.name)) {
    // The names are at the end of a zip.
    const tail = new TextDecoder('latin1').decode(await file.slice(-262144).arrayBuffer());
    return /\.shp/i.test(tail);
  }
  const head = textOf(new Uint8Array(await file.slice(0, 4096).arrayBuffer()));
  return isLandXml(head) || isRxl(head);
}
