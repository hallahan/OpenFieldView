// Types for the parts of the DWG reader that the app uses. The reader itself
// is plain JavaScript (see README.md in this folder).

/** A handle reference as stored in an object's handle stream. */
export interface HandleRef {
  code: number;
  value: number;
  /** The handle it points at, worked out from the object that holds it. */
  abs: number;
}

/** A reader over one object's bit-packed data. Only what callers outside the reader need. */
export interface BitReader {
  pos: number;
  left(): number;
}

/** One object of a drawing, framed but not decoded beyond its common part. */
export interface DwgObject {
  handle: number;
  /** DXF name: `LINE`, `LAYER`, `AECC_COGO_POINT`, ... */
  type: string;
  className?: string;
  isEntity: boolean;
  size: number;
  common: {
    color?: { index?: number; rgb?: number };
    ltscale?: number;
    ltflags?: number;
    invisible?: number;
    lineweight?: number;
    entmode?: number;
    graphicsBytes?: number;
  };
  handles: { owner?: HandleRef; layer?: HandleRef; ltype?: HandleRef };
}

export interface DwgClass {
  num: number;
  dxfName: string;
  cppName: string;
  appName: string;
  isEntity: boolean;
}

/** An opened drawing. */
export interface Dwg {
  /** The file's version string, such as `AC1032`. */
  version: string;
  /** The same as a number: 18, 24, 27 or 32. */
  ver: number;
  /** Things the reader found wrong but could carry on past. */
  notes: string[];
  classes: DwgClass[];
  objects: Map<number, DwgObject>;
  /** The file's sections by name, such as `AcDb:Header`, each as its bytes. */
  container: { sections: Record<string, Uint8Array> };
}

/** A Civil 3D COGO point with what the drawing's point database says about it. */
export interface CogoPoint {
  number: number;
  easting: number;
  northing: number;
  /** null when the point has no elevation. */
  elevation: number | null;
  rawDescription: string;
  /** The raw description run through the point's description-key format. */
  fullDescription: string;
  /** False when the drawing refers to a description it doesn't hold the text of. */
  descriptionStored: boolean;
  descriptionFormat?: string;
  pointStyleName?: string;
  labelStyleName?: string;
  labelOrientation?: 'object' | 'view' | 'world';
  labelDraggedDisplay?: 'as composed' | 'stacked text';
  /** Radians. */
  markerRotation?: number;
  /** Radians. */
  labelRotation?: number;
  labelOffset?: { dx: number; dy: number; dz: number };
  handle?: number;
  layer?: number;
  layerName?: string;
}

/** Open a DWG saved in the 2004, 2010, 2013 or 2018 format. Throws on anything else. */
export function openDwg(bytes: Uint8Array | ArrayBuffer, options?: { decodeAll?: boolean }): Dwg;
/** A handle as AutoCAD shows it: upper case hex. */
export function hex(n: number): string;
/** All COGO points of a drawing. Empty when it isn't a Civil 3D drawing or has none. */
export function cogoPoints(dwg: Dwg): CogoPoint[];
/** Full description from a description-key format: `$*` whole raw text, `$+` text after the code, `$n` nth word. */
export function expandDescription(format: string | null, raw: string): string;
/** Civil 3D's "no elevation" value. */
export const NO_ELEVATION: number;
/** Write a drawing back out, every object it doesn't understand copied bit for bit. */
export function writeDwg(dwg: Dwg, options?: { replace?: Map<number, Uint8Array> }): Uint8Array;
/** Replacement objects for `writeDwg` that change the given points. */
export function editPoints(
  dwg: Dwg,
  edits: { number: number; easting?: number; northing?: number; elevation?: number | null; rawDescription?: string }[],
): Map<number, Uint8Array>;
