// The shapes of a feature library (fxl.ts reads them from a .fxl file).
// Nothing here needs a browser, so the Worker can name them too.

export type FeatureKind = 'point' | 'line' | 'polygon';

export type ControlAction =
  | 'start'
  | 'end'
  | 'close'
  | 'join'
  | 'noJoin'
  | 'tangentArcStart'
  | 'tangentArcEnd'
  | 'arcStart'
  | 'arcEnd'
  | 'curveStart'
  | 'curveEnd'
  | 'rectangle'
  | 'circleEdge'
  | 'circleCenter'
  | 'offset';

/** Drawing primitives of line styles and symbols, in the library's paper units (mm). */
export type Stroke =
  | { kind: 'line'; points: [number, number][] }
  | { kind: 'arc'; x: number; y: number; radius: number; start: number; delta: number }
  | { kind: 'text'; x: number; y: number; height: number; text: string; angle: number }
  | { kind: 'symbol'; x: number; y: number; name: string; scale: number; angle: number };

export interface LineStyle {
  name: string;
  /** Length of one repeat of the pattern. */
  period: number;
  /**
   * The part drawn along the line itself: solid, nothing, or alternating
   * dash and gap lengths that start with a dash.
   */
  base: 'solid' | 'none' | number[];
  /** Everything off the line (ticks, crosses, text), shifted to line up with `base`. */
  decorations: Stroke[];
}

export interface SymbolDef {
  name: string;
  strokes: Stroke[];
}

export interface AttributeDef {
  name: string;
  /** List, String, Double, Integer, Date, Time, Photo, File, ... */
  type: string;
  description: string;
  /** Required, Optional or OfficeUseOnly. */
  entryMethod: string;
  items?: string[];
  /** List attributes: the item picked when the crew picks none (DefaultItemIndex). */
  defaultItem?: string;
  decimals?: number;
}

export interface FeatureStyle {
  /** CSS color, after resolving "by layer". */
  color?: string;
  /** Name of a line style in the library. */
  lineStyle?: string;
  /** Multiplier on the line style's pattern. */
  lineStyleScale: number;
  /** Line style shown in the field (Trimble Access): Solid or Dashed. */
  fieldLineStyle?: string;
  /** Polygons: fill color and opacity 0–1. */
  fill?: string;
  fillOpacity?: number;
  /** Points: symbol name in the library. */
  symbol?: string;
}

/** Extra lines drawn parallel to a line feature, such as a curb's back. */
export interface OffsetLine {
  name: string;
  /** Meters, positive to the right of the direction of travel. */
  offset: number;
  color?: string;
  lineStyle?: string;
}

export interface FeatureDef {
  code: string;
  kind: FeatureKind;
  /** The library's name for the feature, such as Concrete_Edge. */
  name: string;
  /** Readable description, such as "Concrete edge". */
  description: string;
  category: string;
  layer: string;
  style: FeatureStyle;
  offsets: OffsetLine[];
  attributes: Map<string, AttributeDef>;
  /** The library's IncludeInSurface flag: whether the feature can go in a surface (DTM) at all. */
  includeInSurface?: boolean;
}

export interface ControlDef {
  code: string;
  action: ControlAction;
  /** The library's own type name, such as StartCurve. */
  type: string;
  description: string;
}

export interface FeatureLibrary {
  /** File name without extension, which is how jobs refer to it. */
  name: string;
  description: string;
  features: Map<string, FeatureDef>;
  controls: Map<string, ControlDef>;
  /** Control codes whose type this app doesn't draw yet, by code. */
  unknownControls: Map<string, string>;
  lineStyles: Map<string, LineStyle>;
  symbols: Map<string, SymbolDef>;
}
