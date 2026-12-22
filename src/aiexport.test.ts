// AI layers in the zip: each in its own folder, in forms other programs open, never among the field files.

import { describe, expect, it } from 'vitest';
import { aboutAiLayers, AI_FOLDER, changesText, featuresKml, imageKml, planAiZip, pointsCsv, worldFile, worldFileExt } from './aiexport';
import type { AiLayer } from './aigeo';
import { safeName } from './bookzip';

const layer = (more: Partial<AiLayer>): AiLayer => ({
  id: 'a1',
  name: 'Corners to search for',
  kind: 'features',
  notes: 'Worked from the record map.',
  madeBy: 'Claude',
  day: '2026-03-15',
  createdAt: '2026-03-15T20:00:00.000Z',
  updatedAt: '2026-03-15T20:00:00.400Z',
  size: 100,
  ready: true,
  meta: {},
  ...more,
});

describe('AI layers in the zip', () => {
  it('gives each layer a folder of its own under "AI layers", and leaves out one still waiting for its image', () => {
    const plan = planAiZip('12-345 Main St', [layer({}), layer({ id: 'a2' }), layer({ id: 'a3', name: 'Map: sheet 1/2', kind: 'image' }), layer({ id: 'a4', ready: false })], safeName);
    expect(plan.map((e) => e.folder)).toEqual([
      `12-345 Main St/${AI_FOLDER}/Corners to search for`,
      `12-345 Main St/${AI_FOLDER}/Corners to search for (2)`,
      `12-345 Main St/${AI_FOLDER}/Map sheet 1 2`,
    ]);
  });

  it('says on its first page that none of it is field data', () => {
    const copy = layer({ id: 'a5', name: 'Codes checked', kind: 'points', meta: { copy: { file: 'Main St.job', fileId: 4, fileDay: '2026-03-15', unit: 'sft', points: 4, changes: [{ point: '4', kind: 'changed', fields: { code: ['OAK', 'TREE'] } }] } } });
    const text = aboutAiLayers('12-345 Main St', planAiZip('12-345 Main St', [layer({}), copy], safeName), '12-345 Main St');
    expect(text).toContain('made by an AI assistant, not measured in the field');
    expect(text).toContain('it can never change the survey data');
    expect(text).toContain('Corners to search for\r\n  Shapes and notes. Made by Claude on 2026-03-15 20:00:00 UTC.\r\n');
    expect(text).toContain('1 change(s) to the points of Main St.job; that file is unchanged.');
  });

  it('writes shapes as KML that says who made them', () => {
    const kml = featuresKml(layer({}), { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-122.001, 37.002] }, properties: { name: 'Search <here>', stroke: '#ff0000' } }] }, '#7c3aed');
    expect(kml).toContain('<name>Search &lt;here&gt;</name>');
    expect(kml).toContain('<coordinates>-122.001,37.002</coordinates>');
    expect(kml).toContain('Claude');
    expect(kml).toContain('Not field data');
  });

  it('places an image for Google Earth by its corners, and for CAD by a world file at pixel centers', () => {
    const kml = imageKml(layer({ kind: 'image' }), 'map.png', [[-122.002, 37.002], [-122.001, 37.002], [-122.001, 37.001], [-122.002, 37.001]]);
    // Counter-clockwise from the lower left, as a LatLonQuad wants.
    expect(kml).toContain('<coordinates>-122.002,37.001 -122.001,37.001 -122.001,37.002 -122.002,37.002</coordinates>');
    expect(kml).toContain('<href>map.png</href>');
    // Half a foot a pixel, north up, the image's top left corner at E 1000, N 2000.
    const lines = worldFile([0.5, 0, 1000, 0, -0.5, 2000]).trim().split(/\r\n/).map(Number);
    expect(lines).toEqual([0.5, 0, 0, -0.5, 1000.25, 1999.75]);
    expect([worldFileExt('png'), worldFileExt('jpg'), worldFileExt('webp'), worldFileExt('tif')]).toEqual(['pgw', 'jgw', 'wpw', 'wld']);
  });

  it('writes an AI copy as a points file, with a list of what was changed and why', () => {
    const csv = pointsCsv({ unit: 'sft', rows: [{ name: '1', code: 'CP', north: 5000, east: 5100.5, elevation: 100, type: 'GNSS' }, { name: '2', code: 'EP, "old"', north: 5001, east: 5101, type: 'GNSS' }] });
    expect(csv.split(/\r\n/).slice(0, 2)).toEqual(['1,5000,5100.5,100,CP', '2,5001,5101,,"EP, ""old"""']);
    const text = changesText(
      layer({
        kind: 'points',
        name: 'Codes checked',
        meta: { copy: { file: 'Main St.job', fileId: 4, fileDay: '2026-03-15', unit: 'sft', system: 'California Zone 3', points: 4, changes: [{ point: '4', kind: 'changed', fields: { code: ['OAK', 'TREE'] }, why: 'Not in the code list.' }, { point: '9', kind: 'deleted' }] } },
      }),
    );
    expect(text).toContain('Main St.job itself is unchanged');
    expect(text).toContain('  4: code OAK -> TREE  (Not in the code list.)');
    expect(text).toContain('  9: left out');
  });
});
