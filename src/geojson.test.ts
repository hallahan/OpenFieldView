import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { PRESETS } from './crs';
import { isGeoJson, parseGeoJson } from './geojson';

const collection = (features: unknown[], more = {}) => JSON.stringify({ type: 'FeatureCollection', ...more, features });
const feature = (geometry: unknown, properties: unknown = {}) => ({ type: 'Feature', properties, geometry });

describe('GeoJSON', () => {
  it('knows it from other JSON', () => {
    expect(isGeoJson(collection([]))).toBe(true);
    expect(isGeoJson('{"name":"package","version":"1"}')).toBe(false);
    expect(isGeoJson('[1,2]')).toBe(false);
  });

  it('reads points, lines and areas with their names, properties and colors', () => {
    const doc = parseGeoJson(
      collection([
        feature({ type: 'Point', coordinates: [-122, 38] }, { OBJECTID: 4, Name: 'Culvert', depth: 3 }),
        feature({ type: 'LineString', coordinates: [[-122, 38], [-122.1, 38]] }, { ROUTE: 12, stroke: '#0a0' }),
        feature({ type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[2, 0], [3, 0], [3, 1], [2, 0]]]] }, null),
      ]),
    );
    expect(doc.placemarks.map((p) => [p.kind, p.name, p.geometries.length])).toEqual([['point', 'Culvert', 1], ['line', 'Route 12', 1], ['polygon', '', 2]]);
    expect(doc.placemarks[0].data).toContainEqual(['depth', '3']);
    expect(doc.placemarks[1].style.line!.color).toEqual({ color: '#00aa00', opacity: 1 });
    expect(doc.folders).toEqual([]);
  });

  it('moves one in a state plane zone to where it is', () => {
    const zone = PRESETS.find((p) => /^EPSG:\d+$/.test(p.id))!;
    const at = proj4('EPSG:4326', zone.proj4).forward([-122.06, 37.9]);
    const doc = parseGeoJson(collection([feature({ type: 'Point', coordinates: at })], { crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${zone.id.slice(5)}` } } }));
    const [lon, lat] = (doc.placemarks[0].geometries[0] as { coordinates: number[] }).coordinates;
    expect(lon).toBeCloseTo(-122.06, 8);
    expect(lat).toBeCloseTo(37.9, 8);
  });

  it('says what is wrong with one it can’t read', () => {
    expect(() => parseGeoJson('{"type":"FeatureCollection","features":[')).toThrow(/isn't complete/);
    expect(() => parseGeoJson(collection([]))).toThrow(/nothing in it to draw/);
    expect(() => parseGeoJson('{"type":"Topology"}')).toThrow(/TopoJSON/);
    expect(() => parseGeoJson(collection([feature({ type: 'Point', coordinates: [1, 2] })], { crs: { properties: { name: 'EPSG:27700' } } }))).toThrow(/doesn't know/);
  });
});
