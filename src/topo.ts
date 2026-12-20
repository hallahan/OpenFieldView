// The topo basemap: hill shading and contour lines from open elevation
// tiles, under the water, roads, buildings and names of OpenStreetMap. It is
// drawn like a printed topographic map so that a site reads as ground: light
// paper, green woods, blue water, brown contours.
//
// The elevations are public data (about a 10 m grid in the United States),
// for context only. They are not the survey: a job's own surface and its
// contours are drawn over this, darker.

import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

/** Vector tiles of OpenStreetMap in the OpenMapTiles layout. */
export const STREET_TILES = 'https://tiles.openfreemap.org/planet';

/**
 * Elevation tiles: the Terrain Tiles open data set (Mapzen, hosted on AWS),
 * heights in metres packed into the colours of a PNG ("terrarium").
 */
export const TERRAIN_TILES = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';
/** The finest tiles asked for: about 7 m a pixel in California, as fine as the 10 m data behind them. */
export const TERRAIN_MAXZOOM = 14;
export const TERRAIN_CREDIT = 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen, USGS and others</a>';

export type ContourUnit = 'ft' | 'm';

/** Contour spacing by zoom, as [every line, every heavy line], in the unit. */
export type Thresholds = Record<number, [number, number]>;

/**
 * Contour intervals for each zoom, the way printed maps step them: 10 ft
 * lines with every fifth heavier once a site fills the screen, wider apart
 * further out. A zoom not listed uses the one below it.
 */
export function contourThresholds(unit: ContourUnit): Thresholds {
  return unit === 'ft'
    ? { 8: [1000, 5000], 10: [200, 1000], 11: [100, 500], 13: [40, 200], 14: [20, 100], 15: [10, 50] }
    : { 8: [500, 2500], 10: [100, 500], 11: [50, 250], 13: [20, 100], 14: [10, 50], 15: [5, 25] };
}

/** Contour lines are made, in the browser, for the map tiles up to this zoom, and stretched past it. */
export const CONTOUR_MAXZOOM = 15;
/** The unit's size in metres turned into what an elevation in metres is multiplied by. */
export const contourMultiplier = (unit: ContourUnit) => (unit === 'ft' ? 3.28084 : 1);

/** Where the elevation comes from, as tile addresses MapLibre can ask for. */
export interface TerrainUrls {
  /** Elevation tiles, for the hill shading. */
  dem: string;
  /** Contour lines as vector tiles, for a spacing and a unit. */
  contours: (options: { multiplier: number; thresholds: Thresholds; overzoom: number; contourLayer: string; elevationKey: string; levelKey: string }) => string;
}

const WATER = '#c3ddef';
const WATER_LINE = '#7fb2da';
const WATER_TEXT = '#2f6f9f';
const CONTOUR = '#b9783f';
const ROAD_CASING = '#a79d8d';
const TEXT = '#3b3a36';
const HALO = 'rgba(255,255,255,0.85)';

const name: ExpressionSpecification = ['coalesce', ['get', 'name:latin'], ['get', 'name']];
/** A width that grows with the zoom: pairs of zoom and width, where a width may depend on the feature. */
const zoom = (...stops: (number | ExpressionSpecification)[]): ExpressionSpecification => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops] as ExpressionSpecification;
const byClass = (cls: string, then: number, otherwise: number): ExpressionSpecification => ['match', ['get', 'class'], cls, then, otherwise];

/** The topo basemap as a MapLibre style. */
export function topoStyle(glyphs: string, unit: ContourUnit, terrain: TerrainUrls): StyleSpecification {
  const osm = { source: 'osm' } as const;
  const road = (classes: string[]): ExpressionSpecification => ['match', ['get', 'class'], classes, true, false];
  const notTunnel: ExpressionSpecification = ['!=', ['get', 'brunnel'], 'tunnel'];
  const lines = { 'line-cap': 'round', 'line-join': 'round' } as const;
  // OpenStreetMap peaks carry their height both ways.
  const height = unit === 'ft' ? 'ele_ft' : 'ele';

  const layers: LayerSpecification[] = [
    { id: 'paper', type: 'background', paint: { 'background-color': '#f8f6ee' } },

    // ---- ground cover
    { id: 'residential', type: 'fill', ...osm, 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'residential'], paint: { 'fill-color': '#f1ede3', 'fill-opacity': 0.7 } },
    { id: 'grass', type: 'fill', ...osm, 'source-layer': 'landcover', filter: ['match', ['get', 'class'], ['grass', 'farmland'], true, false], paint: { 'fill-color': '#eaf1dc', 'fill-opacity': 0.7 } },
    { id: 'wood', type: 'fill', ...osm, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': '#d3e6c2', 'fill-opacity': 0.75 } },
    { id: 'wetland', type: 'fill', ...osm, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wetland'], paint: { 'fill-color': '#d5e8e2', 'fill-opacity': 0.8 } },
    { id: 'sand', type: 'fill', ...osm, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'sand'], paint: { 'fill-color': '#f3ead1' } },
    { id: 'rock', type: 'fill', ...osm, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'rock'], paint: { 'fill-color': '#e7e2d8' } },
    { id: 'ice', type: 'fill', ...osm, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'ice'], paint: { 'fill-color': '#f3f8fb' } },
    { id: 'park', type: 'fill', ...osm, 'source-layer': 'park', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#dcebc8', 'fill-opacity': 0.45 } },
    { id: 'park-edge', type: 'line', ...osm, 'source-layer': 'park', filter: ['==', ['geometry-type'], 'Polygon'], minzoom: 9, paint: { 'line-color': '#8fb873', 'line-width': 1, 'line-dasharray': [3, 2], 'line-opacity': 0.7 } },

    // ---- the shape of the ground
    {
      id: 'hillshade',
      type: 'hillshade',
      source: 'terrain',
      paint: {
        'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 6, 0.45, 14, 0.35, 18, 0.25],
        'hillshade-shadow-color': '#5b4a3a',
        'hillshade-highlight-color': '#ffffff',
        'hillshade-accent-color': '#6b5a48',
        'hillshade-illumination-direction': 315,
      },
    },
    {
      id: 'contour',
      type: 'line',
      source: 'contours',
      'source-layer': 'contours',
      minzoom: 9,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': CONTOUR,
        'line-opacity': ['match', ['get', 'level'], 1, 0.75, 0.45],
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, ['match', ['get', 'level'], 1, 0.8, 0.4], 16, ['match', ['get', 'level'], 1, 1.3, 0.7]],
      },
    },

    // ---- water
    { id: 'water', type: 'fill', ...osm, 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': WATER, 'fill-opacity': ['case', ['==', ['get', 'intermittent'], 1], 0.5, 1] } },
    { id: 'water-edge', type: 'line', ...osm, 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], minzoom: 8, paint: { 'line-color': WATER_LINE, 'line-width': 0.7 } },
    {
      id: 'stream',
      type: 'line',
      ...osm,
      'source-layer': 'waterway',
      filter: ['all', notTunnel, ['!=', ['get', 'intermittent'], 1]],
      layout: lines,
      paint: { 'line-color': WATER_LINE, 'line-width': zoom(8, 0.6, 14, byClass('river', 3, 1.2), 20, byClass('river', 10, 4)) },
    },
    {
      id: 'stream-dry',
      type: 'line',
      ...osm,
      'source-layer': 'waterway',
      filter: ['all', notTunnel, ['==', ['get', 'intermittent'], 1]],
      paint: { 'line-color': WATER_LINE, 'line-width': zoom(10, 0.6, 14, 1.2, 20, 4), 'line-dasharray': [4, 2, 1, 2] },
    },

    // ---- what is built
    { id: 'airfield', type: 'fill', ...osm, 'source-layer': 'aeroway', filter: ['==', ['geometry-type'], 'Polygon'], minzoom: 10, paint: { 'fill-color': '#e9e6df' } },
    { id: 'runway', type: 'line', ...osm, 'source-layer': 'aeroway', filter: ['==', ['geometry-type'], 'LineString'], minzoom: 10, paint: { 'line-color': '#d3cfc6', 'line-width': zoom(10, 1, 15, byClass('runway', 24, 8)) } },
    { id: 'building', type: 'fill', ...osm, 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': '#ddd6ca', 'fill-outline-color': '#b5ab9b', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 1] } },

    {
      id: 'path',
      type: 'line',
      ...osm,
      'source-layer': 'transportation',
      filter: ['all', road(['path', 'track']), notTunnel],
      minzoom: 12,
      paint: { 'line-color': '#9a8a76', 'line-width': zoom(12, 0.5, 16, 0.9, 20, 1.8), 'line-dasharray': [3, 2] },
    },
    { id: 'tunnel', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', ['==', ['get', 'brunnel'], 'tunnel'], road(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'])], minzoom: 11, paint: { 'line-color': ROAD_CASING, 'line-width': zoom(11, 0.6, 16, 2, 20, 12), 'line-dasharray': [2, 2], 'line-opacity': 0.7 } },
    { id: 'street-casing', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['minor', 'service']), notTunnel], minzoom: 12, layout: lines, paint: { 'line-color': ROAD_CASING, 'line-width': zoom(12, 0.8, 14, byClass('service', 1.4, 2.2), 16, byClass('service', 3.2, 6), 20, byClass('service', 17, 42)) } },
    { id: 'road-casing', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['secondary', 'tertiary']), notTunnel], minzoom: 9, layout: lines, paint: { 'line-color': '#958a78', 'line-width': zoom(9, 0.8, 14, 3.4, 16, 8, 20, 52) } },
    { id: 'highway-casing', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['motorway', 'trunk', 'primary']), notTunnel], minzoom: 6, layout: lines, paint: { 'line-color': '#a8743c', 'line-width': zoom(6, 0.9, 10, 2, 14, 4.6, 16, 10, 20, 62) } },
    { id: 'street', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['minor', 'service']), notTunnel], minzoom: 13, layout: lines, paint: { 'line-color': '#ffffff', 'line-width': zoom(13, 0.8, 14, byClass('service', 0.8, 1.4), 16, byClass('service', 2, 4.6), 20, byClass('service', 14, 38)) } },
    { id: 'road', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['secondary', 'tertiary']), notTunnel], minzoom: 10, layout: lines, paint: { 'line-color': '#fffdf3', 'line-width': zoom(10, 0.5, 14, 2.4, 16, 6.4, 20, 48) } },
    { id: 'highway', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['motorway', 'trunk', 'primary']), notTunnel], minzoom: 8, layout: lines, paint: { 'line-color': '#f6d8a6', 'line-width': zoom(8, 0.6, 10, 1.2, 14, 3.4, 16, 8.2, 20, 58) } },
    { id: 'rail', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['rail', 'transit']), notTunnel], minzoom: 10, paint: { 'line-color': '#6f6a63', 'line-width': zoom(10, 0.7, 16, 2, 20, 5) } },
    { id: 'rail-ties', type: 'line', ...osm, 'source-layer': 'transportation', filter: ['all', road(['rail']), notTunnel], minzoom: 13, paint: { 'line-color': '#f8f6ee', 'line-width': zoom(13, 0.4, 16, 1, 20, 3), 'line-dasharray': [3, 3] } },

    { id: 'border-state', type: 'line', ...osm, 'source-layer': 'boundary', minzoom: 4, filter: ['all', ['==', ['coalesce', ['get', 'admin_level'], 99], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#8c7a9b', 'line-width': 1, 'line-dasharray': [5, 2, 1, 2], 'line-opacity': 0.7 } },
    { id: 'border-country', type: 'line', ...osm, 'source-layer': 'boundary', filter: ['all', ['<=', ['coalesce', ['get', 'admin_level'], 99], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#8c7a9b', 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 6, 1.6], 'line-opacity': 0.8 } },

    // ---- names and heights
    {
      id: 'contour-label',
      type: 'symbol',
      source: 'contours',
      'source-layer': 'contours',
      minzoom: 11,
      filter: ['==', ['get', 'level'], 1],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 350,
        'text-field': ['concat', ['number-format', ['to-number', ['get', 'ele']], {}], unit === 'ft' ? '′' : ' m'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 10,
        'text-max-angle': 25,
        'text-padding': 6,
      },
      paint: { 'text-color': '#8a5324', 'text-halo-color': 'rgba(248,246,238,0.9)', 'text-halo-width': 1.4 },
    },
    {
      id: 'stream-name',
      type: 'symbol',
      ...osm,
      'source-layer': 'waterway',
      minzoom: 12,
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': 11, 'text-max-angle': 30 },
      paint: { 'text-color': WATER_TEXT, 'text-halo-color': HALO, 'text-halo-width': 1.2 },
    },
    {
      id: 'water-name',
      type: 'symbol',
      ...osm,
      'source-layer': 'water_name',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11, 14, 13], 'text-max-width': 6 },
      paint: { 'text-color': WATER_TEXT, 'text-halo-color': HALO, 'text-halo-width': 1.2 },
    },
    {
      id: 'water-name-along',
      type: 'symbol',
      ...osm,
      'source-layer': 'water_name',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': 12, 'text-max-angle': 30 },
      paint: { 'text-color': WATER_TEXT, 'text-halo-color': HALO, 'text-halo-width': 1.2 },
    },
    {
      id: 'park-name',
      type: 'symbol',
      ...osm,
      'source-layer': 'park',
      filter: ['==', ['geometry-type'], 'Point'],
      minzoom: 10,
      layout: { 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': 11, 'text-max-width': 8 },
      paint: { 'text-color': '#4f7a38', 'text-halo-color': HALO, 'text-halo-width': 1.2 },
    },
    {
      id: 'street-name',
      type: 'symbol',
      ...osm,
      'source-layer': 'transportation_name',
      minzoom: 13,
      filter: road(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path']),
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 300, 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 18, 13], 'text-max-angle': 30 },
      paint: { 'text-color': TEXT, 'text-halo-color': HALO, 'text-halo-width': 1.4 },
    },
    {
      id: 'peak',
      type: 'symbol',
      ...osm,
      'source-layer': 'mountain_peak',
      minzoom: 9,
      layout: {
        // A peak's name with its height under it, where the map knows the height.
        'text-field': ['case', ['has', height], ['concat', name, '\n', ['number-format', ['to-number', ['get', height]], {}], unit === 'ft' ? '′' : ' m'], name],
        'text-font': ['Noto Sans Italic'],
        'text-size': 11,
        'text-max-width': 8,
      },
      paint: { 'text-color': '#6b4a2b', 'text-halo-color': HALO, 'text-halo-width': 1.2 },
    },
    {
      id: 'place',
      type: 'symbol',
      ...osm,
      'source-layer': 'place',
      filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood', 'quarter'], true, false],
      layout: {
        'text-field': name,
        'text-font': ['match', ['get', 'class'], ['city', 'town'], ['literal', ['Noto Sans Bold']], ['literal', ['Noto Sans Regular']]],
        'text-size': ['match', ['get', 'class'], 'city', 17, 'town', 14, 'village', 12.5, 11.5],
        'text-max-width': 8,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': TEXT, 'text-halo-color': HALO, 'text-halo-width': 1.6 },
    },
    {
      id: 'state',
      type: 'symbol',
      ...osm,
      'source-layer': 'place',
      minzoom: 4,
      maxzoom: 8,
      filter: ['==', ['get', 'class'], 'state'],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-max-width': 7, 'text-transform': 'uppercase', 'text-letter-spacing': 0.08, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] },
      paint: { 'text-color': '#6d6679', 'text-halo-color': HALO, 'text-halo-width': 1.6 },
    },
    {
      id: 'country',
      type: 'symbol',
      ...osm,
      'source-layer': 'place',
      maxzoom: 7,
      filter: ['==', ['get', 'class'], 'country'],
      layout: {
        'text-field': name,
        'text-font': ['Noto Sans Bold'],
        // Small when the whole world shows, so that the map isn't all names.
        'text-size': ['interpolate', ['linear'], ['zoom'], 1, 9, 4, 13, 6, 16],
        'text-max-width': 7,
        'text-padding': 8,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': '#6d6679', 'text-halo-color': HALO, 'text-halo-width': 1.6 },
    },
  ];

  return {
    version: 8,
    name: 'OpenFieldView topo',
    glyphs,
    sources: {
      osm: { type: 'vector', url: STREET_TILES },
      terrain: { type: 'raster-dem', tiles: [terrain.dem], tileSize: 256, maxzoom: TERRAIN_MAXZOOM, encoding: 'terrarium', attribution: TERRAIN_CREDIT },
      contours: {
        type: 'vector',
        tiles: [
          terrain.contours({
            multiplier: contourMultiplier(unit),
            thresholds: contourThresholds(unit),
            // A contour tile is made from the elevation tile one zoom out: a
            // quarter of the downloads, and smoother lines.
            overzoom: 1,
            contourLayer: 'contours',
            elevationKey: 'ele',
            levelKey: 'level',
          }),
        ],
        maxzoom: CONTOUR_MAXZOOM,
      },
    },
    layers,
  };
}

/** The contour spacing where a site fills the screen, in words: "10 ft, every 50 ft heavier". */
export function contourNote(unit: ContourUnit): string {
  const [minor, major] = contourThresholds(unit)[CONTOUR_MAXZOOM];
  return `${minor} ${unit}, heavier every ${major} ${unit}`;
}
