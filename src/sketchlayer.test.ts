import { featureFilter, validateStyleMin, type FilterSpecification } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import { rectangle, sketchGeoJson, type Sketch } from './sketch';
import { draftStyleLayers, pinStyleLayers, sketchStyleLayers } from './sketchlayer';

describe('the sketch on the map', () => {
  const layers = [...sketchStyleLayers(), ...pinStyleLayers(), ...draftStyleLayers()];
  const empty = { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } };

  it('has layers MapLibre accepts', () => {
    const style = { version: 8 as const, glyphs: 'https://example.test/{fontstack}/{range}.pbf', sprite: 'https://example.test/sprite', sources: { sketch: empty, 'sketch-draft': empty }, layers };
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
  });

  it('draws the fill under the line, the line under dots and labels, pins over those, and the shape being drawn on top', () => {
    const ids = layers.map((l) => l.id);
    const order = ['sketch-fill', 'sketch-glow', 'sketch-casing', 'sketch-line', 'sketch-arrows', 'sketch-dot', 'sketch-label', 'sketch-pin', 'sketch-pin-label', 'sketch-draft-fill', 'sketch-draft-line', 'sketch-draft-ring', 'sketch-draft-point', 'sketch-draft-pin'];
    expect(ids.filter((id) => order.includes(id))).toEqual(order);
  });

  it('has a layer for everything a sketch turns into', () => {
    const sketch: Sketch = {
      features: [
        { id: 'a', kind: 'line', frame: 'map', coords: [[0, 0], [1, 1]], label: 'Fence' },
        { id: 'b', kind: 'polygon', frame: 'map', coords: rectangle([0, 0], [1, 1]) },
        { id: 'c', kind: 'circle', frame: 'map', coords: [[0, 0]], radius: 10 },
        { id: 'd', kind: 'point', frame: 'map', coords: [[0, 0]] },
        { id: 'e', kind: 'text', frame: 'map', coords: [[0, 0]], label: 'Gate code 4411' },
        { id: 'f', kind: 'pin', frame: 'map', coords: [[0, 0]], label: 'Park here', color: '#1c7ed6' },
      ],
    };
    const drawn = new Set(sketchGeoJson(sketch, (_, pos) => pos).data.features.map((f) => f.properties!.draw as string));
    const filters = JSON.stringify([...sketchStyleLayers(), ...pinStyleLayers()].map((l) => ('filter' in l ? l.filter : null)));
    for (const draw of drawn) expect(filters).toContain(`"${draw}"`);
    expect([...drawn].sort()).toEqual(['area', 'dot', 'label', 'line', 'pin']);
  });

  it("puts a pin's label with the pins, on top, and every other label with the rest of the sketch", () => {
    const sketch: Sketch = {
      features: [
        { id: 'n', kind: 'text', frame: 'map', coords: [[0, 0]], label: 'Gate code 4411' },
        { id: 'p', kind: 'pin', frame: 'map', coords: [[0, 0]], label: 'Park here' },
      ],
    };
    const labels = sketchGeoJson(sketch, (_, pos) => pos).data.features.filter((f) => f.properties!.draw !== 'pin');
    const takes = (id: string) => {
      const layer = layers.find((l) => l.id === id)!;
      const test = featureFilter(('filter' in layer ? layer.filter : undefined) as FilterSpecification);
      return labels.filter((f) => test.filter({ zoom: 18 }, { type: 1, properties: f.properties!, geometry: [] } as never)).map((f) => f.properties!.id);
    };
    expect(takes('sketch-label')).toEqual(['n']);
    expect(takes('sketch-pin-label')).toEqual(['p']);
  });
});
