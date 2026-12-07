// Which of a job's shots and lines go in its surface (DTM), the way the
// feature library and the crew coded them, ready for buildSurface.
//
// A shot is in the surface when one of its codes is ground. That's the
// DTM_Type attribute the crew recorded with the code (Caltrans libraries ask
// for Ground, Bridge deck or None at every shot); without one, the library's
// default for DTM_Type, then its IncludeInSurface flag. IgnoreElev = Yes keeps
// a shot out. A line is a breakline where both ends of a segment are ground
// for the line's code. Only measured shots count: control keyed into a field
// job is left out, but a shot keyed in again under a feature code is kept (a
// job of nothing but keyed-in points, such as an office export, uses them all).

import { lookupFeature, type FeatureLibrary } from './fxl';
import type { JxlPoint } from './jxl';
import { parseCode, type LineFigure } from './linework';
import { buildSurface, localPlane, type BreaklineInput, type Plane, type Surface, type SurfaceOptions, type SurfaceVertex } from './surface';

/** Classifications that are checks on something else, not topo. */
const NOT_TOPO = new Set(['BackSight', 'Check', 'Stakeout', 'Control', 'Construction']);

const truthy = (v: string | undefined) => /^(yes|true|1)$/i.test((v ?? '').trim());

/** The attributes recorded with one of a point's codes. */
function attributesFor(p: JxlPoint, code: string): Record<string, string> | undefined {
  return p.features.find((f) => f.name === code)?.attributes;
}

/** Is this code ground at this shot: true, false, or undefined when nothing says. */
export function groundCode(p: JxlPoint, code: string, library?: FeatureLibrary): boolean | undefined {
  const attrs = attributesFor(p, code);
  if (truthy(attrs?.IgnoreElev)) return false;
  const recorded = attrs?.DTM_Type?.trim();
  if (recorded) return /^ground$/i.test(recorded);
  const def = lookupFeature(library, code);
  const fallback = def?.attributes.get('DTM_Type')?.defaultItem;
  if (fallback) return /^ground$/i.test(fallback);
  return def?.includeInSurface;
}

export interface DtmInput {
  vertices: SurfaceVertex[];
  lines: BreaklineInput[];
  /** Job point index of each vertex. */
  pointOf: number[];
  plane: Plane;
  /** How the shots were picked, for the legend: from recorded DTM_Type attributes, the library, or every coded shot. */
  basis: 'attributes' | 'library' | 'all';
}

/**
 * The shots and breaklines of a job's surface. `figures` are its linework;
 * points need map positions (mapLon, mapLat) and an elevation.
 */
export function dtmInput(points: JxlPoint[], figures: LineFigure[], library?: FeatureLibrary, plane?: Plane): DtmInput {
  const live = points.filter((p) => !p.deleted && p.coords.mapLon !== undefined && p.coords.mapLat !== undefined && p.coords.elevation !== undefined);
  const measured = live.some((p) => p.type === 'GNSS' || p.type === 'Total station');
  const hasAttributes = live.some((p) => p.features.some((f) => f.attributes.DTM_Type !== undefined));
  const basis: DtmInput['basis'] = hasAttributes ? 'attributes' : library ? 'library' : 'all';
  const ground = (p: JxlPoint, code: string) => (basis === 'all' ? !truthy(attributesFor(p, code)?.IgnoreElev) : groundCode(p, code, library) === true);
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
