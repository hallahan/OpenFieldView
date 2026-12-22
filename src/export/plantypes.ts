// A job as a drawing in its own coordinates (plan.ts makes one from a job).
// Nothing here needs a browser, so the Worker can lay a sheet out too.

import type { LineStyle } from '../fxltypes';

export interface PlanPoint {
  /** Its index in the job. */
  index: number;
  name: string;
  code: string;
  x: number;
  y: number;
  z?: number;
  color: string;
  /** Name of the library's symbol for the point's first code, if it has one. */
  symbol?: string;
  /** The layer a CAD drawing puts it on. */
  layer: string;
  /** A vertex of the linework, so the line already shows where it is. */
  onLine: boolean;
}

export interface PlanLine {
  code: string;
  description: string;
  color: string;
  polygon: boolean;
  fill?: string;
  fillOpacity?: number;
  /** The library's line style, with its pattern in millimeters on paper. */
  style?: LineStyle;
  styleScale: number;
  /** The layer a CAD drawing puts it on. */
  layer: string;
  pts: [number, number][];
}

export interface Plan {
  /** x is east and y is north, in this unit. */
  unit: { label: string; meters: number };
  /**
   * `grid`: the job's own grid coordinates. `plane`: the job has none, so a
   * flat plane around it, measured from its middle.
   */
  frame: 'grid' | 'plane';
  points: PlanPoint[];
  lines: PlanLine[];
  /**
   * Points that had only a latitude and longitude, placed on the grid from
   * the points that have both. `worst` is how far that fit misses the points
   * it was made from, in the plan's unit.
   */
  fitted: { count: number; worst: number };
}
