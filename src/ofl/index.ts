// OpenFeatureLibrary: an original, openly licensed feature library
// for land surveying, kept here as plain data. scripts/feature-library.mjs
// writes it out as public/libraries/OpenFeatureLibrary.fxl, the file that
// goes on a data collector; the map page offers that file as a built-in
// library, and /docs/feature-library is its reference.

import { CATEGORIES, CONTROLS, DATE, DESCRIPTION, FEATURES, LAYERS, LINE_POINTS_LAYER, NAME, VERSION } from './catalog.ts';
import { LINE_STYLES, SYMBOLS } from './draw.ts';
import type { LibrarySrc } from './model.ts';

export type { AttrSrc, CategorySrc, ControlSrc, FeatureSrc, LayerSrc, LibrarySrc, LineStyleSrc, Prim, SymbolSrc } from './model.ts';
export { attributesOf } from './write.ts';
export { SURFACES } from './catalog.ts';

/** The library's file, as jobs name it and as the site serves it. */
export const FILE_NAME = `${NAME}.fxl`;
export const FILE_URL = `/libraries/${encodeURIComponent(FILE_NAME)}`;

export const OPEN_FEATURE_LIBRARY: LibrarySrc = {
  name: NAME,
  version: VERSION,
  date: DATE,
  description: DESCRIPTION,
  categories: CATEGORIES,
  layers: [...LAYERS, LINE_POINTS_LAYER],
  controls: CONTROLS,
  features: FEATURES,
  lineStyles: LINE_STYLES,
  symbols: SYMBOLS,
};
