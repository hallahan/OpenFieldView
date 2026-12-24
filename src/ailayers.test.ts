import { describe, expect, it } from 'vitest';
import { styled } from './ailayers';

const point = (properties: Record<string, unknown>) => ({ type: 'Feature' as const, geometry: { type: 'Point', coordinates: [-120, 38] }, properties });

describe("an AI layer's shapes as the map draws them", () => {
  it('draws a note with a dot, a label alone, or a ring round the point it is about', () => {
    const { features } = styled({ type: 'FeatureCollection', features: [point({}), point({ 'marker-symbol': 'none' }), point({ 'marker-symbol': 'ring' })] }, 'a');
    expect(features.map((f) => f.properties?._dot)).toEqual([1, 0, 2]);
  });

  it('works out colors from the names a layer gives, and passes over ones that are not colors', () => {
    const { features } = styled({ type: 'FeatureCollection', features: [point({ 'marker-color': '#c62828' }), point({ stroke: 'red' })] }, 'a');
    expect(features[0].properties).toMatchObject({ _c: '#c62828', _s: '#c62828', _layer: 'a', _i: 0 });
    expect(features[1].properties).toMatchObject({ _c: '#7c3aed', _i: 1 });
  });
});
