// Which point a photo belongs to. A job ties a photo to a point through one
// of the point's attributes: Trimble Access stores a Photo attribute whose
// value is the file's path in the job's folder, such as
// "FontenayTraverse Files\IMG.jpg"; Trimble Business Center and the binary
// .job say the same. A field book keeps the photo by its own name, IMG.jpg,
// so a photo and an attribute are matched by the name alone.

import type { JxlPoint } from './jxl';

const PICTURE = /\.(jpe?g|png|webp|gif|heic)$/i;

/** A photo's name as a field book keeps it, for matching: no folder, lower case. */
export const photoKey = (name: string) => name.trim().split(/[\\/]/).pop()!.toLowerCase();

/** The photos a point's attributes name, as the job gives them. */
export function photosOf(p: JxlPoint): string[] {
  const values = [...Object.values(p.attributes), ...p.features.flatMap((f) => Object.values(f.attributes))];
  return [...new Set(values.map((v) => v.trim()).filter((v) => PICTURE.test(v)))];
}

/**
 * Each photo the points name, by photoKey, and the point it belongs to: the
 * first that names it, though a point still in the job wins over one marked
 * deleted.
 */
export function photoPoints(points: JxlPoint[]): Map<string, JxlPoint> {
  const out = new Map<string, JxlPoint>();
  for (const p of points) {
    for (const name of photosOf(p)) {
      const key = photoKey(name);
      const had = out.get(key);
      if (!had || (had.deleted && !p.deleted)) out.set(key, p);
    }
  }
  return out;
}
