// The connector's tools that add AI layers, against a made-up field book
// and AI layers kept in memory.

import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { decodePoints, encodePoints, ToolError, type PointRow } from '../src/pointtable';
import { callTool, handleMcp, type McpBackend, type McpFile } from './mcp';
import { callConnector, connectorTools } from '../src/connectorcall';
import { memoryAiStore, TEST_KEY } from './testing/aistore';

const ORIGIN = 'https://fieldview.example';
const ZONE3 = '+proj=lcc +lat_0=36.5 +lon_0=-120.5 +lat_1=38.4333333333333 +lat_2=37.0666666666667 +x_0=2000000.0001016 +y_0=500000.0001016 +ellps=GRS80 +units=us-ft +no_defs';
const grid = proj4('EPSG:4326', ZONE3);
const toMap = (east: number, north: number) => grid.inverse([east, north]) as [number, number];
const feetBetween = (a: [number, number], b: [number, number]) => {
  const [p, q] = [grid.forward(a), grid.forward(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
};

// A made-up job: 25 points on a 2,000-foot square, numbered 100 to 124.
const rows: PointRow[] = [];
for (let i = 0; i <= 4; i++) {
  for (let j = 0; j <= 4; j++) {
    const [east, north] = [6_120_000 + i * 500, 2_150_000 + j * 500];
    const [lon, lat] = toMap(east, north);
    rows.push({ name: String(100 + i * 5 + j), code: 'TOPO', north, east, elevation: 100 + i, lat, lon, type: 'GNSS' });
  }
}
const TABLE = encodePoints({ unit: 'sft', system: 'California Zone 3', rows });

/** A PNG's first bytes, saying it is this size. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

const FILES: (McpFile & { table?: string; bytes?: Uint8Array })[] = [
  { id: 1, logicalId: 'job', name: 'Tract.job', kind: 'survey', size: 4096, day: '2026-03-14', stamp: '2026-03-14T20-00-00Z', pointsSize: TABLE.length, table: TABLE },
  { id: 2, logicalId: 'scan', name: 'record map.png', kind: 'photo', size: 64, day: '2026-03-14', stamp: '2026-03-14T20-00-01Z', pointsSize: null, bytes: png(5000, 4000) },
];

function backend(options: { password?: boolean; headerKey?: string } = {}) {
  const ai = memoryAiStore(ORIGIN, { 'https://county.example/rm-123.png': png(3000, 2000), 'https://county.example/rm-123.pdf': new TextEncoder().encode('%PDF-1.7 ...') });
  const b: McpBackend = {
    origin: ORIGIN,
    ai,
    headerKey: options.headerKey,
    async open(code, password, key) {
      if (code !== 'k3x9wq') throw new ToolError(`There is no field book at ${ORIGIN}/b/${code}.`);
      if (options.password && password !== 'crew' && key !== TEST_KEY) throw new ToolError('This field book has a view password.');
      const [w, s] = toMap(6_120_000, 2_150_000);
      const [e, n] = toMap(6_122_000, 2_152_000);
      return { id: 'k3x9wq', name: '12-345 Tract', hasPassword: !!options.password, summary: { points: 25, bounds: [w, s, e, n] }, updatedAt: '2026-03-15T20:00:00.000Z', files: FILES };
    },
    async points(file) {
      return FILES.find((f) => f.id === file.id)?.table;
    },
    async bytes(file, offset, length) {
      return FILES.find((f) => f.id === file.id)?.bytes?.subarray(offset, offset + length);
    },
  };
  return { b, ai };
}

async function tool(name: string, args: Record<string, unknown>, b: McpBackend, client?: string) {
  const answer = (await callTool(name, args, b, client))!;
  if (answer.isError) throw new Error(answer.content[0].text);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return answer.structuredContent as any;
}
const refused = async (name: string, args: Record<string, unknown>, b: McpBackend) => {
  const answer = (await callTool(name, args, b))!;
  expect(answer.isError).toBe(true);
  return answer.content[0].text;
};

const BOOK = { book: 'k3x9wq', key: TEST_KEY };
const NOTES = 'Asked to mark the monuments on Record Map 123. Positions from the map\'s bearings and distances, held at point 100.';

describe('the key', () => {
  it('is needed to add anything, and says how to get one', async () => {
    const { b, ai } = backend();
    const geojson = JSON.stringify({ type: 'Point', coordinates: toMap(6_120_100, 2_150_100) });
    expect(await refused('add_ai_layer', { book: 'k3x9wq', name: 'x', notes: NOTES, geojson }, b)).toMatch(/needs its AI key/);
    expect(await refused('add_ai_layer', { book: 'k3x9wq', key: 'ofv_k3x9wq_wrong', name: 'x', notes: NOTES, geojson }, b)).toMatch(/isn't right/);
    expect(await refused('delete_ai_layer', { book: 'k3x9wq', layer: 'layer1' }, b)).toMatch(/needs its AI key/);
    expect(ai.rows).toHaveLength(0);
  });

  it('can come with every request instead, and opens a book with a view password', async () => {
    const { b, ai } = backend({ password: true, headerKey: TEST_KEY });
    const added = await tool('add_ai_layer', { book: 'k3x9wq', name: 'Gate', notes: NOTES, geojson: JSON.stringify({ type: 'Point', coordinates: toMap(6_120_100, 2_150_100) }) }, b);
    expect(added.layer).toBe('layer1');
    expect(ai.rows[0].madeBy).toBe('Test assistant');
    // Reading it back needs the password or the key too.
    const closed = backend({ password: true });
    expect(await refused('get_ai_layer', { book: 'k3x9wq', layer: 'layer1' }, closed.b)).toMatch(/view password/);
  });
});

describe('a layer of shapes', () => {
  it('is added, listed with the book, read back, replaced and deleted', async () => {
    const { b, ai } = backend();
    const features = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: toMap(6_120_250, 2_150_250) }, properties: { name: 'Search here', label: '3/4" IP per RM 123', 'marker-color': '#d62728' } },
        { type: 'Feature', geometry: { type: 'LineString', coordinates: [toMap(6_120_000, 2_150_000), toMap(6_121_000, 2_150_000)] }, properties: { stroke: '#d62728' } },
      ],
    };
    const added = await tool('add_ai_layer', { ...BOOK, name: 'Monuments to search for', notes: NOTES, assistant: 'Claude', geojson: JSON.stringify(features) }, b);
    expect(added).toMatchObject({ layer: 'layer1', kind: 'features', made_by: 'Claude', features: 2, day: '2026-03-15', see_on_map: `${ORIGIN}/b/k3x9wq?ai=layer1` });
    expect(added.rule).toContain('kept apart from the survey data');
    expect(ai.rows[0]).toMatchObject({ name: 'Monuments to search for', notes: NOTES, meta: { features: 2 } });

    const book = await tool('get_field_book', { book: 'k3x9wq' }, b);
    expect(book.ai_layers).toEqual([{ id: 'layer1', name: 'Monuments to search for', kind: 'features', made_by: 'Claude', day: '2026-03-15' }]);
    expect(book.ai_note).toContain('not measured in the field');
    // The files are listed as they were: an AI layer is never one of them.
    expect(book.files.map((f: { name: string }) => f.name)).toEqual(['Tract.job', 'record map.png']);

    const read = await tool('get_ai_layer', { book: 'k3x9wq', layer: 'layer1' }, b);
    expect(read.notes).toBe(NOTES);
    expect(JSON.parse(read.geojson).features).toHaveLength(2);

    const again = await tool('add_ai_layer', { ...BOOK, name: 'Monuments to search for', notes: NOTES, replace: 'layer1', geojson: JSON.stringify(features.features[0]) }, b);
    expect(again).toMatchObject({ layer: 'layer1', features: 1, replaced: true });
    expect(ai.rows).toHaveLength(1);

    expect(await tool('delete_ai_layer', { ...BOOK, layer: 'layer1' }, b)).toEqual({ deleted: 'layer1', name: 'Monuments to search for' });
    expect(ai.rows).toHaveLength(0);
  });

  it("takes positions on the job's grid and puts them where the job's points are", async () => {
    const { b, ai } = backend();
    const added = await tool('add_ai_layer', { ...BOOK, name: 'Deed line', notes: NOTES, coordinates: 'grid', geojson: JSON.stringify({ type: 'LineString', coordinates: [[6_120_000, 2_150_000], [6_121_234.5, 2_151_111.25]] }) }, b);
    expect(added.grid_of).toBe('Tract.job');
    const stored = JSON.parse(new TextDecoder().decode(ai.kept.get('layer1')));
    expect(feetBetween(stored.features[0].geometry.coordinates[1], toMap(6_121_234.5, 2_151_111.25))).toBeLessThan(0.02);
  });

  it('names the app that made it when the assistant does not', async () => {
    const { b, ai } = backend();
    await tool('add_ai_layer', { ...BOOK, name: 'x', notes: NOTES, geojson: JSON.stringify({ type: 'Point', coordinates: toMap(6_120_100, 2_150_100) }) }, b, 'Gemini CLI');
    expect(ai.rows[0].madeBy).toBe('Gemini CLI');
  });

  it('says what is wrong with GeoJSON it cannot use', async () => {
    const { b } = backend();
    expect(await refused('add_ai_layer', { ...BOOK, name: 'x', notes: NOTES, geojson: '{"type":"Point","coordinates":[37.9,-122.05]}' }, b)).toMatch(/longitude first/);
    expect(await refused('add_ai_layer', { ...BOOK, name: 'x', notes: NOTES, geojson: 'not json' }, b)).toMatch(/doesn't parse/);
  });
});

describe('an image on the ground', () => {
  // The record map: 0.4 feet a pixel, north up, its top left at E 6,120,000, N 2,152,000.
  const pixelOf = (east: number, north: number) => ({ x: (east - 6_120_000) / 0.4, y: (2_152_000 - north) / 0.4 });
  const control = ['100', '104', '120', '124'].map((name) => {
    const r = rows.find((p) => p.name === name)!;
    return { ...pixelOf(r.east!, r.north!), point: name };
  });

  it('is placed by spots tied to point names, with the misfit at each', async () => {
    const { b, ai } = backend();
    const added = await tool('add_ai_image', { ...BOOK, name: 'Record Map 123', notes: NOTES, from_file: 'record map.png', control_points: control }, b);
    expect(added).toMatchObject({ kind: 'image', width: 5000, height: 4000, fit: 'similarity', unit: 'US survey feet' });
    expect(added.worst).toBeLessThan(0.01);
    expect(added.ground_size_of_a_pixel).toBeCloseTo(0.4, 3);
    expect(added.misfit_at_each_point).toHaveLength(4);
    const image = ai.rows[0].meta.image!;
    expect(feetBetween(image.corners![0], toMap(6_120_000, 2_152_000))).toBeLessThan(0.05);
    expect(feetBetween(image.corners![2], toMap(6_122_000, 2_150_400))).toBeLessThan(0.05);
    expect(image.placement).toMatchObject({ method: 'control points', file: 'Tract.job' });
    expect(image.source).toBe('record map.png, a file in this field book');
  });

  it('gives an address to send the image to, and places it once its size is known', async () => {
    const { b, ai } = backend();
    const added = await tool('add_ai_image', { ...BOOK, name: 'Ortho', notes: NOTES, upload: true, control_points: control.slice(0, 2) }, b);
    expect(added).toMatchObject({ waiting_for_the_image: true, upload_url: `${ORIGIN}/api/ai-uploads/token-layer1` });
    expect(added.how).toContain('curl -T');
    expect(ai.rows[0].ready).toBe(false);
    expect(ai.rows[0].meta.image!.placement!.pending).toBeTruthy();
    expect((await tool('get_field_book', { book: 'k3x9wq' }, b)).ai_layers[0].waiting_for_the_image).toBe(true);
  });

  it('fetches one from the web, by its corners', async () => {
    const { b, ai } = backend();
    const corner = (east: number, north: number) => ({ east, north });
    const added = await tool('add_ai_image', { ...BOOK, name: 'RM 123', notes: NOTES, image_url: 'https://county.example/rm-123.png', corners: { top_left: corner(6_120_000, 2_152_000), top_right: corner(6_121_200, 2_152_000), bottom_right: corner(6_121_200, 2_151_200) } }, b);
    expect(added).toMatchObject({ width: 3000, height: 2000, placed_by: 'corners' });
    const image = ai.rows[0].meta.image!;
    expect(feetBetween(image.corners![3], toMap(6_120_000, 2_151_200))).toBeLessThan(0.05);
    // Placed again by control points: the misfits come back, the image stays.
    const moved = await tool('place_ai_image', { ...BOOK, layer: 'layer1', control_points: [{ x: 0, y: 0, point: '104' }, { x: 3000, y: 0, north: 2_152_000, east: 6_121_200 }] }, b);
    expect(moved.fit).toBe('similarity');
    expect(ai.rows[0].ready).toBe(true);
    expect(ai.rows[0].size).toBe(64);
  });

  it('refuses a PDF, a plain address, and two ways at once', async () => {
    const { b } = backend();
    const base = { ...BOOK, name: 'x', notes: NOTES, control_points: control };
    expect(await refused('add_ai_image', { ...base, image_url: 'https://county.example/rm-123.pdf' }, b)).toMatch(/PDF.*pdftoppm/s);
    expect(await refused('add_ai_image', { ...base, image_url: 'http://county.example/rm-123.png' }, b)).toMatch(/https/);
    expect(await refused('add_ai_image', { ...base, image_url: 'https://county.example/rm-123.png', upload: true }, b)).toMatch(/one way/);
    expect(await refused('add_ai_image', { ...BOOK, name: 'x', notes: NOTES, from_file: 'record map.png' }, b)).toMatch(/where the image goes/);
    expect(await refused('add_ai_image', { ...base, from_file: 'record map.png', control_points: [{ x: 1, y: 1, point: '999' }, { x: 5, y: 5, point: '100' }] }, b)).toMatch(/no point named "999"/);
  });
});

describe('fixing survey data', () => {
  it('makes an AI copy with the changes, and leaves the file alone', async () => {
    const { b, ai } = backend();
    const copy = await tool(
      'copy_points_with_edits',
      { ...BOOK, notes: 'Asked to fix the codes on the pipes.', assistant: 'Gemini', edits: [{ point: '100', code: 'IP', why: 'Described as an iron pipe in the notes' }, { point: '101', delete: true }], add: [{ name: 'CALC1', north: 2_150_250, east: 6_120_250 }] },
      b,
    );
    expect(copy).toMatchObject({ kind: 'points', name: 'AI copy of Tract.job', copied_from: 'Tract.job', changes: 3, points: 25, made_by: 'Gemini' });
    expect(copy.field_data).toContain('unchanged');
    // The book's own table is as it was.
    expect(FILES[0].table).toBe(TABLE);
    const kept = decodePoints(new TextDecoder().decode(ai.kept.get('layer1')));
    expect(kept.rows.find((r) => r.name === '100')!.code).toBe('IP');
    expect(kept.rows.find((r) => r.name === '101')).toBeUndefined();
    expect(kept.rows.find((r) => r.name === 'CALC1')!.lat).toBeCloseTo(toMap(6_120_250, 2_150_250)[1], 7);
    expect(ai.rows[0].meta.copy!.changes.map((c) => c.kind)).toEqual(['changed', 'deleted', 'added']);
    const read = await tool('get_ai_layer', { book: 'k3x9wq', layer: 'layer1' }, b);
    expect(read.changes[0]).toMatchObject({ point: '100', fields: { code: ['TOPO', 'IP'] }, why: 'Described as an iron pipe in the notes' });
  });

  it('has no tool that changes a file', async () => {
    const { TOOLS } = await import('./mcp');
    const writers = TOOLS.filter((t) => !t.readOnly).map((t) => t.name);
    expect(writers).toEqual(['add_ai_layer', 'add_ai_image', 'place_ai_image', 'copy_points_with_edits', 'draft_plan', 'delete_ai_layer']);
    for (const t of TOOLS.filter((x) => !x.readOnly)) expect(t.description).toMatch(/AI (layer|copy)/);
  });
});

describe('from the map page itself', () => {
  // An assistant at work in the browser (the Claude desktop app's browser) calls the connector from the page, through
  // openfieldview.connector (src/connectorcall.ts), as these requests do: nothing added to its app.
  const page = (b: McpBackend) => (url: string, init: RequestInit) => handleMcp(new Request(new URL(url, ORIGIN), init), b);

  it('lists the tools and adds an AI layer with the key, as an app would', async () => {
    const { b, ai } = backend();
    const tools = (await connectorTools(page(b))) as { name: string }[];
    expect(tools.map((t) => t.name)).toContain('add_ai_layer');
    expect(tools.map((t) => t.name)).not.toContain('map_data');
    const geojson = JSON.stringify({ type: 'Point', coordinates: toMap(6_120_100, 2_150_100) });
    const added = (await callConnector('add_ai_layer', { ...BOOK, name: 'Gate', notes: NOTES, geojson }, page(b))) as { layer: string };
    expect(added.layer).toBe('layer1');
    expect(ai.rows).toHaveLength(1);
  });

  it('saves a drafting in the book with the key, and says why when there is none', async () => {
    const { b, ai } = backend();
    const drafting = { styles: [{ codes: ['EP'], weight_mm: 0.5 }] };
    const saved = (await callConnector('draft_plan', { ...BOOK, drafting, assistant: 'Claude' }, page(b))) as { in_words: string[] };
    expect(saved.in_words.length).toBeGreaterThan(0);
    expect(ai.rows.map((r) => r.kind)).toEqual(['drafting']);
    await expect(callConnector('draft_plan', { book: 'k3x9wq', drafting }, page(b))).rejects.toThrow(/needs its AI key/);
  });
});
