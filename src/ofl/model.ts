// The shapes the Open Feature Library is written in (catalog.ts, draw.ts),
// before it becomes a Trimble .fxl file (write.ts). Nothing here needs a
// browser, and nothing here is imported from the rest of the app, so Node
// can run the files as they are.

/** One stroke of a point symbol or a line style, y up. */
export type Prim =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'arc'; x: number; y: number; radius: number; start: number; delta: number }
  | { kind: 'text'; x: number; y: number; height: number; text: string };

/** A point symbol, drawn inside a box one unit wide and centered on the point. */
export interface SymbolSrc {
  name: string;
  prims: Prim[];
}

/**
 * A line style. One repeat is `period` long; `dashes` are the pieces drawn
 * on the line itself ([from, to] along the repeat), and `marks` are the
 * ticks, shapes and letters beside or across it.
 */
export interface LineStyleSrc {
  name: string;
  period: number;
  dashes: 'solid' | [number, number][];
  marks: Prim[];
}

export interface LayerSrc {
  name: string;
  /** RRGGBB. */
  color: string;
  category: string;
}

export type AttrSrc =
  | { type: 'list'; name: string; about: string; items: string[]; pick?: number; required?: boolean }
  | { type: 'text'; name: string; about: string; max: number; required?: boolean }
  | { type: 'number'; name: string; about: string; decimals: number; min: number; max: number; required?: boolean }
  | { type: 'count'; name: string; about: string; max: number }
  | { type: 'photo'; name: string; about: string };

/** Which surface a shot belongs to. Only Ground goes in the terrain model. */
export type SurfaceChoice = 'Ground' | 'Ground under' | 'Deck' | 'Soffit' | 'None';

export type FeatureKind = 'point' | 'line' | 'area';

export interface FeatureSrc {
  code: string;
  kind: FeatureKind;
  name: string;
  layer: string;
  /** Points: the symbol's name. Lines and areas: the line style's name. */
  style: string;
  /** Lines and areas: a multiplier on the line style's pattern. */
  scale: number;
  /** Points: the symbol's size on paper. */
  size: number;
  /** The Surface choice a shot gets unless the crew picks another. */
  surface: SurfaceChoice;
  /** The feature's own attributes. Every feature also gets the common ones. */
  attrs: AttrSrc[];
  /** What to shoot and where to hold the rod. Shown on the reference page; not in the .fxl. */
  note: string;
}

export interface ControlSrc {
  code: string;
  /** Trimble's name for what the code does, such as StartCurve. */
  type: string;
  name: string;
  /** How to use it, for the reference page. */
  note: string;
  /** A coded shot or two that shows it. */
  example: string;
}

export interface CategorySrc {
  name: string;
  about: string;
}

export interface LibrarySrc {
  name: string;
  version: string;
  /** The day this version was written, as an ISO date and time. */
  date: string;
  description: string;
  categories: CategorySrc[];
  layers: LayerSrc[];
  controls: ControlSrc[];
  features: FeatureSrc[];
  lineStyles: LineStyleSrc[];
  symbols: SymbolSrc[];
}
