// What the Features panel lists, kind by kind: the job's points; its lines;
// and everything else on the map that can be tapped (the job's areas, what was
// drawn with Draw, the placemarks of KML layers). Also the words a point is
// labeled with on the map. Pure, so it can be tested without a map.

import type { JxlPoint } from './jxl';
import type { LineFigure, LineProps } from './linework';
import type { Unit } from './properties';

export type FeatureKind = 'points' | 'lines' | 'other';

/** A figure that encloses ground: a polygon feature, a rectangle or a circle. The rest are lines. */
export function isArea(fig: Pick<LineFigure, 'polygon' | 'shape'>): boolean {
  return fig.polygon || fig.shape === 'rectangle' || fig.shape === 'circleEdge' || fig.shape === 'circleCenter';
}

/** The job's figures split into lines and areas, each in the order they were built. */
export function splitFigures<F extends Pick<LineFigure, 'polygon' | 'shape'>>(figures: F[]): { lines: F[]; areas: F[] } {
  const lines: F[] = [];
  const areas: F[] = [];
  for (const f of figures) (isArea(f) ? areas : lines).push(f);
  return { lines, areas };
}

/** Whether a line or area answers a filter typed in the list's box: its code, the library's code or its description. */
export function lineMatches(props: Pick<LineProps, 'code' | 'feature' | 'description'>, q: string): boolean {
  const query = q.trim().toLowerCase();
  return !query || [props.code, props.feature, props.description].some((s) => s?.toLowerCase().includes(query));
}

/** Whether something else on the map answers the filter: by any of its words. */
export function otherMatches(words: (string | undefined)[], q: string): boolean {
  const query = q.trim().toLowerCase();
  return !query || words.some((s) => s?.toLowerCase().includes(query));
}

/** What the map labels each point with. Name alone until the person picks otherwise. */
export interface LabelChoice {
  name: boolean;
  code: boolean;
  elevation: boolean;
}

export const DEFAULT_LABELS: LabelChoice = { name: true, code: false, elevation: false };

/**
 * A point's label on the map: its name, then its elevation, then its code,
 * a line each, in the order a plan gives them (export/sheet.ts). Elevation in
 * the unit lengths are shown in, to hundredths of a foot or thousandths of a meter.
 */
export function pointLabel(p: Pick<JxlPoint, 'name' | 'code'> & { coords: { elevation?: number } }, want: LabelChoice, unit: Unit): string {
  const lines: string[] = [];
  if (want.name && p.name) lines.push(p.name);
  if (want.elevation && p.coords.elevation !== undefined && Number.isFinite(p.coords.elevation)) {
    lines.push((p.coords.elevation / unit.meters).toFixed(unit.meters === 1 ? 3 : 2));
  }
  if (want.code && p.code) lines.push(p.code);
  return lines.join('\n');
}
