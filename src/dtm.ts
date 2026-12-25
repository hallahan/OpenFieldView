// Which of a job's shots and lines go in its surface (DTM), the way the
// feature library and the crew coded them, ready for buildSurface.
//
// A shot is in the surface when one of its codes is ground. That's the
// surface attribute stored with the code: DTM_Type (Ground, Bridge deck or
// None) in Caltrans libraries, Surface (Ground, Ground under, Deck, Soffit or
// None) in OpenFeatureLibrary. Each code comes with the surface its feature
// normally sits on, so the crew changes it only for the odd shot. Where a
// shot carries none, the library's default for the code is used, then its
// IncludeInSurface flag.
// IgnoreElev = Yes, or Use elevation = No, keeps a shot out. A line is a
// breakline where both ends of a segment are ground for the line's code.
// Only measured shots count: control keyed into a field job is left out, but
// a shot keyed in again under a feature code is kept (a job of nothing but
// keyed-in points, such as an office export, uses them all).

import { lookupFeature, type FeatureLibrary } from './fxl';
import type { JxlPoint } from './jxl';
import { parseCode, type LineFigure } from './linework';
import { buildSurface, localPlane, type BreaklineInput, type Plane, type Surface, type SurfaceOptions, type SurfaceVertex } from './surface';

/** Classifications that are checks on something else, not topo. */
const NOT_TOPO = new Set(['BackSight', 'Check', 'Stakeout', 'Control', 'Construction']);

const truthy = (v: string | undefined) => /^(yes|true|1)$/i.test((v ?? '').trim());
const falsy = (v: string | undefined) => /^(no|false|0)$/i.test((v ?? '').trim());

/** What libraries call the attribute that says which surface a shot is on. */
const SURFACE_ATTRIBUTES = ['DTM_Type', 'Surface'];

/** The surface the crew recorded with a code, if they did. */
const surfaceOf = (attrs: Record<string, string> | undefined) => SURFACE_ATTRIBUTES.map((name) => attrs?.[name]?.trim()).find((v) => v);

/** The crew said this shot's elevation is no good. */
const elevationIgnored = (attrs: Record<string, string> | undefined) => truthy(attrs?.IgnoreElev) || falsy(attrs?.['Use elevation']);

/** The attributes recorded with one of a point's codes. */
function attributesFor(p: JxlPoint, code: string): Record<string, string> | undefined {
  return p.features.find((f) => f.name === code)?.attributes;
}

/** Is this code ground at this shot: true, false, or undefined when nothing says. */
export function groundCode(p: JxlPoint, code: string, library?: FeatureLibrary): boolean | undefined {
  const attrs = attributesFor(p, code);
  if (elevationIgnored(attrs)) return false;
  const recorded = surfaceOf(attrs);
  if (recorded) return /^ground$/i.test(recorded);
  const def = lookupFeature(library, code);
  const fallback = SURFACE_ATTRIBUTES.map((name) => def?.attributes.get(name)?.defaultItem).find((v) => v);
  if (fallback) return /^ground$/i.test(fallback);
  return def?.includeInSurface;
}

export interface DtmInput {
  vertices: SurfaceVertex[];
  lines: BreaklineInput[];
  /** Job point index of each vertex. */
  pointOf: number[];
  plane: Plane;
  /** How the shots were picked, for the legend: from the surface attributes the crew recorded, the library, or every coded shot. */
  basis: 'attributes' | 'library' | 'all';
}

/**
 * The shots and breaklines of a job's surface. `figures` are its linework;
 * points need map positions (mapLon, mapLat) and an elevation.
 */
export function dtmInput(points: JxlPoint[], figures: LineFigure[], library?: FeatureLibrary, plane?: Plane): DtmInput {
  const live = points.filter((p) => !p.deleted && p.coords.mapLon !== undefined && p.coords.mapLat !== undefined && p.coords.elevation !== undefined);
  const measured = live.some((p) => p.type === 'GNSS' || p.type === 'Total station');
  const hasAttributes = live.some((p) => p.features.some((f) => SURFACE_ATTRIBUTES.some((name) => f.attributes[name] !== undefined)));
  const basis: DtmInput['basis'] = hasAttributes ? 'attributes' : library ? 'library' : 'all';
  const ground = (p: JxlPoint, code: string) => (basis === 'all' ? !elevationIgnored(attributesFor(p, code)) : groundCode(p, code, library) === true);
  // A shot the crew deleted and keyed in again carries a feature code; keyed-in control doesn't.
  const featureCoded = (p: JxlPoint) => !!lookupFeature(library, p.code.trim().split(/\s+/)[0] ?? '');
  const usable = (p: JxlPoint) => !(measured && p.type === 'Keyed in' && !featureCoded(p)) && !NOT_TOPO.has(p.classification) && !/^CTRL/i.test(p.code.trim());

  const first = live[0];
  const pl = plane ?? localPlane(first?.coords.mapLon ?? 0, first?.coords.mapLat ?? 0);
  const vertices: SurfaceVertex[] = [];
  const pointOf: number[] = [];
  const vertexOf = new Map<number, number>();
  for (const p of live) {
    if (!usable(p) || !parseCode(p.code, library).some((t) => ground(p, t.code))) continue;
    const [x, y] = pl.toXY(p.coords.mapLon!, p.coords.mapLat!);
    vertexOf.set(p.index, vertices.length);
    pointOf.push(p.index);
    vertices.push({ x, y, z: p.coords.elevation!, id: p.name });
  }
  const byIndex = new Map(live.map((p) => [p.index, p]));
  const lines: BreaklineInput[] = [];
  for (const f of figures) {
    // Shapes (rectangles, circles) and polygons outline things; they aren't breaklines.
    if (f.polygon || (f.shape !== 'line' && f.shape !== 'join') || f.offset) continue;
    // Split the line wherever a node isn't ground for its code.
    let run: number[] = [];
    const flush = () => {
      if (run.length > 1) lines.push({ id: f.fid, code: f.code, nodes: run });
      run = [];
    };
    for (const n of f.nodes) {
      const p = byIndex.get(n.index);
      const v = vertexOf.get(n.index);
      if (p && v !== undefined && ground(p, f.code)) run.push(v);
      else flush();
    }
    if (f.closed && run.length === f.nodes.length && run.length > 2) {
      lines.push({ id: f.fid, code: f.code, nodes: run, closed: true });
      run = [];
    }
    flush();
  }
  return { vertices, lines, pointOf, plane: pl, basis };
}

/** A job's surface, from its points and linework. */
export function jobSurface(points: JxlPoint[], figures: LineFigure[], library?: FeatureLibrary, options?: SurfaceOptions): { surface: Surface; input: DtmInput } {
  const input = dtmInput(points, figures, library);
  return { surface: buildSurface(input.vertices, input.lines, options), input };
}
