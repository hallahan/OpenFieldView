import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import { CONTOUR_MAXZOOM, contourNote, contourThresholds, STREET_TILES, TERRAIN_MAXZOOM, TERRAIN_TILES, topoStyle, type TerrainUrls } from './topo';

const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** Stands in for the elevation source, and keeps what the style asked it for. */
function terrain() {
  const asked: Parameters<TerrainUrls['contours']>[0][] = [];
  const urls: TerrainUrls = {
    dem: 'dem-shared://{z}/{x}/{y}',
    contours: (options) => {
      asked.push(options);
      return 'dem-contour://{z}/{x}/{y}?made-for-the-test';
    },
  };
  return { urls, asked };
}

describe('the topo basemap', () => {
  it('is a style MapLibre accepts, in feet and in metres', () => {
    for (const unit of ['ft', 'm'] as const) {
      const errors = validateStyleMin(topoStyle(GLYPHS, unit, terrain().urls));
      expect(errors.map((e) => e.message)).toEqual([]);
    }
  });

  it('takes its streets and its elevation from the open sources', () => {
    const { urls } = terrain();
    const style = topoStyle(GLYPHS, 'ft', urls);
    expect(style.glyphs).toBe(GLYPHS);
    expect(style.sources.osm).toEqual({ type: 'vector', url: STREET_TILES });
    const dem = style.sources.terrain as { type: string; tiles: string[]; encoding: string; maxzoom: number; attribution: string };
    expect(dem.type).toBe('raster-dem');
    expect(dem.tiles).toEqual([urls.dem]);
    expect(dem.encoding).toBe('terrarium');
    expect(dem.maxzoom).toBe(TERRAIN_MAXZOOM);
    // The elevation data has to be credited on the map.
    expect(dem.attribution).toMatch(/Terrain.*USGS/);
    expect(TERRAIN_TILES).toMatch(/^https:\/\/elevation-tiles-prod\.s3\.amazonaws\.com\/terrarium\/\{z\}\/\{x\}\/\{y\}\.png$/);
  });

  it('asks for contours in the unit, a zoom out of the map tile', () => {
    const feet = terrain();
    topoStyle(GLYPHS, 'ft', feet.urls);
    expect(feet.asked).toHaveLength(1);
    expect(feet.asked[0].multiplier).toBeCloseTo(3.28084, 5);
    expect(feet.asked[0].thresholds[CONTOUR_MAXZOOM]).toEqual([10, 50]);
    expect(feet.asked[0].overzoom).toBe(1);
    // The finest contour tile is made from the finest elevation tile.
    expect(CONTOUR_MAXZOOM - feet.asked[0].overzoom).toBe(TERRAIN_MAXZOOM);
    const metres = terrain();
    const style = topoStyle(GLYPHS, 'm', metres.urls);
    expect(metres.asked[0].multiplier).toBe(1);
    expect(metres.asked[0].thresholds[CONTOUR_MAXZOOM]).toEqual([5, 25]);
    const source = style.sources.contours as { type: string; tiles: string[]; maxzoom: number };
    expect(source).toEqual({ type: 'vector', tiles: ['dem-contour://{z}/{x}/{y}?made-for-the-test'], maxzoom: CONTOUR_MAXZOOM });
  });

  it('spaces contours wider the further out the map is, every fifth one heavy', () => {
    for (const unit of ['ft', 'm'] as const) {
      const steps = Object.entries(contourThresholds(unit)).sort((a, b) => Number(a[0]) - Number(b[0]));
      for (let i = 0; i < steps.length; i++) {
        const [minor, major] = steps[i][1];
        expect(major / minor).toBe(5);
        if (i) expect(minor).toBeLessThan(steps[i - 1][1][0]);
      }
    }
    expect(contourNote('ft')).toBe('10 ft, heavier every 50 ft');
    expect(contourNote('m')).toBe('5 m, heavier every 25 m');
  });

  it('shades the ground and draws contours under the water, roads and names', () => {
    const style = topoStyle(GLYPHS, 'ft', terrain().urls);
    const ids = style.layers.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('paper');
    const at = (id: string) => ids.indexOf(id);
    for (const id of ['hillshade', 'contour', 'water', 'building', 'street', 'highway', 'contour-label', 'place']) expect(at(id), id).toBeGreaterThan(0);
    expect(at('wood')).toBeLessThan(at('hillshade'));
    expect(at('hillshade')).toBeLessThan(at('contour'));
    expect(at('contour')).toBeLessThan(at('water'));
    expect(at('water')).toBeLessThan(at('street'));
    // Every name is above every line and fill.
    const firstName = style.layers.findIndex((l) => l.type === 'symbol');
    expect(style.layers.slice(firstName).every((l) => l.type === 'symbol')).toBe(true);
    // Only fonts the tile host serves.
    const fonts = JSON.stringify(style.layers).match(/Noto Sans [A-Za-z]+/g)!;
    expect(new Set(fonts)).toEqual(new Set(['Noto Sans Regular', 'Noto Sans Italic', 'Noto Sans Bold']));
  });

  it('labels heights in the unit', () => {
    const label = (unit: 'ft' | 'm') => JSON.stringify(topoStyle(GLYPHS, unit, terrain().urls).layers.find((l) => l.id === 'contour-label')!.layout);
    expect(label('ft')).toContain('′');
    expect(label('m')).toContain(' m');
    const peak = (unit: 'ft' | 'm') => JSON.stringify(topoStyle(GLYPHS, unit, terrain().urls).layers.find((l) => l.id === 'peak')!.layout);
    expect(peak('ft')).toContain('ele_ft');
    expect(peak('m')).not.toContain('ele_ft');
  });
});
