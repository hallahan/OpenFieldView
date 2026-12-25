// Deciding what an uploaded file is: something the book already has, a newer
// version of one of its files, or a new file. Shared by the Worker and the app.

export type Kind = 'survey' | 'overlay' | 'drawing' | 'library' | 'geoid' | 'photo' | 'other';

const KINDS: Record<string, Kind> = {
  jxl: 'survey',
  job: 'survey',
  rw5: 'survey',
  vce: 'survey',
  'vce~': 'survey',
  vcl: 'survey',
  asc: 'survey',
  ds: 'survey',
  csv: 'survey',
  txt: 'survey',
  xls: 'survey',
  xlsx: 'survey',
  t04: 'survey',
  rnx: 'survey',
  obs: 'survey',
  kml: 'overlay',
  kmz: 'overlay',
  geojson: 'overlay',
  dwg: 'drawing',
  dxf: 'drawing',
  dgn: 'drawing',
  shp: 'drawing',
  rxl: 'drawing',
  // Which of these are drawings is only known from the inside. One that isn't is kept all the same.
  xml: 'drawing',
  zip: 'drawing',
  fxl: 'library',
  ggf: 'geoid',
  jpg: 'photo',
  jpeg: 'photo',
  png: 'photo',
  webp: 'photo',
  heic: 'photo',
  gif: 'photo',
};

export function kindOf(name: string): Kind {
  // A RINEX log is named for its year (.26o); one of orbits (..._MN.rnx) goes with a log and isn't one.
  // Archives pack them (.26o.gz) or hand out the compact form (.26d, .crx).
  if (/_[a-z]n\.rnx(\.gz)?$/i.test(name)) return 'other';
  if (/\.(\d\d[od]|crx|(\d\d[od]|crx|rnx|obs)\.gz)$/i.test(name)) return 'survey';
  return KINDS[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'other';
}

/** The latest version of one of the book's files. */
export interface Existing {
  logicalId: string;
  name: string;
  kind: Kind;
  sha256: string;
  /** Hashes of the points the file measured, as made by the app (signatureOf in src/open.ts). */
  signature?: number[];
}

export interface Incoming {
  name: string;
  sha256: string;
  signature?: number[];
}

export type Decision =
  | { action: 'duplicate'; logicalId: string; of: string }
  | { action: 'version'; logicalId: string; reason: 'name' | 'content'; of: string }
  | { action: 'new' };

/** Share of the smaller file's points that the other file also has. */
export function overlap(a: number[], b: number[]): number {
  if (!a.length || !b.length) return 0;
  const set = new Set(a);
  let shared = 0;
  for (const h of new Set(b)) if (set.has(h)) shared++;
  return shared / Math.min(set.size, new Set(b).size);
}

/** Survey files sharing this much of their points are the same job, saved again. */
export const SAME_JOB = 0.6;
/** Too few points to tell two jobs apart by their contents. */
const MIN_POINTS = 3;

/**
 * A list of points (.csv, .xlsx) and an office project (.vce) are matched by name
 * alone. A list can hold the very points of a job in the book, or the control
 * that a longer list starts with, and still be a file of its own. A project
 * holds the points of every job imported into it, and two projects can import
 * the same job. Taken for the job saved again, it would hide the crew's file.
 * A GNSS log is one point.
 */
export const byNameOnly = (name: string) => /\.(csv|txt|xlsx?|ds|asc|vcl|vce~?|t04|(rnx|obs|crx|\d\d[od])(\.gz)?)$/i.test(name);

export function decide(existing: Existing[], file: Incoming): Decision {
  const same = existing.find((e) => e.sha256 === file.sha256);
  if (same) return { action: 'duplicate', logicalId: same.logicalId, of: same.name };
  const named = existing.find((e) => e.name.toLowerCase() === file.name.toLowerCase());
  if (named) return { action: 'version', logicalId: named.logicalId, reason: 'name', of: named.name };
  const sig = file.signature;
  if (kindOf(file.name) === 'survey' && !byNameOnly(file.name) && sig && sig.length >= MIN_POINTS) {
    let best: Existing | undefined;
    let bestShare = 0;
    for (const e of existing) {
      if (e.kind !== 'survey' || byNameOnly(e.name) || !e.signature || e.signature.length < MIN_POINTS) continue;
      const share = overlap(e.signature, sig);
      if (share > bestShare) [best, bestShare] = [e, share];
    }
    if (best && bestShare >= SAME_JOB) return { action: 'version', logicalId: best.logicalId, reason: 'content', of: best.name };
  }
  return { action: 'new' };
}

/** A book name made safe for a URL and an R2 key, still readable. */
export function slugify(name: string, fallback = 'book'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || fallback;
}

/** A file name safe inside an R2 key: no path separators or control characters. */
export function safeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\\/\u0000-\u001f\u007f]+/g, '_').replace(/^\.+/, '_').trim().slice(0, 200);
  return cleaned || 'file';
}

/** Pack point hashes for storage and the wire: base64 of little-endian uint32s. */
export function packSignature(hashes: number[]): string {
  const bytes = new Uint8Array(hashes.length * 4);
  const view = new DataView(bytes.buffer);
  hashes.forEach((h, i) => view.setUint32(i * 4, h >>> 0, true));
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unpackSignature(packed: string | null | undefined): number[] | undefined {
  if (!packed) return undefined;
  try {
    const raw = atob(packed);
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const out: number[] = [];
    for (let i = 0; i + 4 <= bytes.length; i += 4) out.push(view.getUint32(i, true));
    return out;
  } catch {
    return undefined;
  }
}
