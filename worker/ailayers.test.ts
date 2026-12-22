// AI layers for real: the Worker with a throwaway database and bucket, an
// owner in a browser, and an assistant that has only the connector and the
// book's AI key.

import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';
import { encodePoints, type PointRow } from '../src/pointtable';

const ORIGIN = 'http://example.com';
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

beforeAll(async () => {
  worker = await unstable_startWorker({
    config: resolve(__dirname, 'wrangler.test.jsonc'),
    dev: { persist: mkdtempSync(join(tmpdir(), 'openfieldview-ai-test-')), server: { port: 0 }, inspector: false, logLevel: 'none', watch: false },
  });
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

/** A browser: it keeps cookies and sends the site's Origin. */
function client() {
  const cookies = new Map<string, string>();
  async function call(method: string, path: string, body?: unknown, raw?: Uint8Array) {
    const headers: Record<string, string> = { origin: ORIGIN };
    if (cookies.size) headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await worker.fetch(`${ORIGIN}/api${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const [name, value] = pair.split('=');
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    const type = res.headers.get('content-type') ?? '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: any = type.includes('application/json') ? await res.json() : new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (path: string) => call('GET', path),
    post: (path: string, body: unknown = {}) => call('POST', path, body),
    patch: (path: string, body: unknown) => call('PATCH', path, body),
    put: (path: string, body: unknown) => call('PUT', path, body),
    del: (path: string) => call('DELETE', path),
    send: (path: string, bytes: Uint8Array) => call('PUT', path, undefined, bytes),
  };
}

const bytesOf = (text: string) => new TextEncoder().encode(text);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** The connector as an assistant's app reaches it: no cookies, no Origin. */
async function tool(name: string, args: Record<string, unknown>, headers: Record<string, string> = {}, path = '/mcp') {
  const res = await worker.fetch(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body = (await res.json()) as any;
  return body.result.isError ? { error: body.result.content[0].text as string } : body.result.structuredContent;
}

/** A PNG's opening bytes, saying it is this size, padded out. */
function png(width: number, height: number, size = 2048): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

// Four made-up points 1,000 feet apart, each with where it is drawn on the map.
const FEET_PER_DEGREE = 364_000;
const point = (name: string, north: number, east: number): PointRow => ({ name, code: 'CP', north, east, elevation: 100, lat: 37.5 + (north - 5000) / FEET_PER_DEGREE, lon: -122.3 + (east - 5000) / (FEET_PER_DEGREE * Math.cos((37.5 * Math.PI) / 180)), type: 'GNSS' });
const POINTS = [point('1', 5000, 5000), point('2', 5000, 6000), point('3', 6000, 6000), point('4', 6000, 5000)];

describe('AI layers', () => {
  const owner = client();
  const stranger = client();
  let book: string;
  let jobFile: number;
  let key: string;

  beforeAll(async () => {
    expect((await owner.post('/signup', { email: 'owner@example.com', password: 'surveying1' })).status).toBe(200);
    expect((await stranger.post('/signup', { email: 'stranger@example.com', password: 'surveying1' })).status).toBe(200);
    book = (await owner.post('/books', { name: '12-345 Tract' })).data.book.id;
    const job = bytesOf('a job file, as far as the Worker can tell');
    const plan = await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [{ name: 'Tract.job', size: job.length, sha256: sha(job) }] });
    jobFile = plan.data.files[0].fileId;
    expect((await owner.send(`/books/${book}/files/${jobFile}`, job)).status).toBe(200);
    expect((await owner.send(`/books/${book}/files/${jobFile}/points`, bytesOf(encodePoints({ unit: 'sft', system: 'Made-up grid', rows: POINTS })))).status).toBe(200);
    // The owner's page says where the owner is, so layers are filed under their day.
    expect((await owner.patch(`/books/${book}`, { summary: { points: 4, timeZone: 'America/Los_Angeles' } })).status).toBe(200);
  });

  it("gives the owner, and no one else, the book's AI keys", async () => {
    expect((await stranger.post(`/books/${book}/ai-keys`, { label: 'Claude' })).status).toBe(404);
    const made = await owner.post(`/books/${book}/ai-keys`, { label: 'Claude' });
    expect(made.status).toBe(200);
    key = made.data.key;
    expect(key).toMatch(new RegExp(`^ofv_${book}_[A-Za-z0-9_-]{20,}$`));
    const mine = await owner.get(`/books/${book}/ai`);
    expect(mine.data.keys).toMatchObject([{ label: 'Claude', key, lastUsedAt: null }]);
    expect(mine.data.layers).toEqual([]);
    // Anyone can see a public book's AI layers, never its keys.
    const theirs = await stranger.get(`/books/${book}/ai`);
    expect(theirs.status).toBe(200);
    expect(theirs.data).not.toHaveProperty('keys');
  });

  it('adds nothing without the key, or with the key of another book', async () => {
    const geojson = JSON.stringify({ type: 'Point', coordinates: [-122.3, 37.5] });
    expect((await tool('add_ai_layer', { book, name: 'x', notes: 'n', geojson })).error).toContain('needs its AI key');
    expect((await tool('add_ai_layer', { book, key: `ofv_${book}_not-the-key-at-all-000000`, name: 'x', notes: 'n', geojson })).error).toContain("isn't right");
    const other = (await stranger.post('/books', { name: 'Another book' })).data.book.id;
    const otherKey = (await stranger.post(`/books/${other}/ai-keys`, {})).data.key;
    expect((await tool('add_ai_layer', { book, key: otherKey, name: 'x', notes: 'n', geojson })).error).toContain('another field book');
    expect((await owner.get(`/books/${book}/ai`)).data.layers).toEqual([]);
  });

  let shapes: string;
  it('adds a layer of shapes on the grid, filed under the owner\'s day, apart from the files', async () => {
    const before = (await owner.get(`/books/${book}`)).data;
    const added = await tool('add_ai_layer', {
      book,
      key,
      name: 'Deed line: "Parcel A"',
      notes: 'From the deed calls, held at point 1.',
      assistant: 'Claude',
      coordinates: 'grid',
      geojson: JSON.stringify({ type: 'LineString', coordinates: [[5000, 5000], [5500, 5500]] }),
    });
    expect(added).toMatchObject({ kind: 'features', made_by: 'Claude', features: 1 });
    shapes = added.layer;
    // Today where the owner is.
    expect(added.day).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
    const after = (await owner.get(`/books/${book}`)).data;
    expect(after.files).toEqual(before.files);
    expect(after.aiLayers).toMatchObject([{ id: shapes, name: 'Deed line: "Parcel A"', kind: 'features', madeBy: 'Claude', ready: true, meta: { features: 1 } }]);
    // Its GeoJSON, in longitude and latitude, halfway between points 1 and 3.
    const data = await stranger.get(`/books/${book}/ai/${shapes}`);
    expect(data.headers.get('content-type')).toBe('application/geo+json');
    const [lon, lat] = JSON.parse(new TextDecoder().decode(data.data)).features[0].geometry.coordinates[1];
    expect(lat).toBeCloseTo((POINTS[0].lat! + POINTS[2].lat!) / 2, 6);
    expect(lon).toBeCloseTo((POINTS[0].lon! + POINTS[2].lon!) / 2, 6);
    // It counts toward the owner's storage, and the key shows it was used.
    expect((await owner.get('/session')).data.user.usedBytes).toBeGreaterThan(after.files[0].size);
    expect((await owner.get(`/books/${book}/ai`)).data.keys[0].lastUsedAt).toBeTruthy();
  });

  let image: string;
  it('takes an image at a one-time address and places it by the job\'s points', async () => {
    const added = await tool('add_ai_image', {
      book,
      key,
      name: 'Record Map 123',
      notes: 'Sheet 2 of RM 123, tied at the four found monuments.',
      upload: true,
      control_points: [
        { x: 0, y: 2000, point: '1' },
        { x: 2000, y: 2000, point: '2' },
        { x: 2000, y: 0, point: '3' },
        { x: 0, y: 0, point: '4' },
      ],
    });
    expect(added.waiting_for_the_image).toBe(true);
    expect(added.worst).toBeLessThan(0.05);
    expect(added.ground_size_of_a_pixel).toBeCloseTo(0.5, 2);
    image = added.layer;
    expect((await owner.get(`/books/${book}/ai`)).data.layers.find((l: { id: string }) => l.id === image).ready).toBe(false);
    // Not there to fetch until it arrives.
    expect((await stranger.get(`/books/${book}/ai/${image}`)).status).toBe(404);

    const path = new URL(added.upload_url).pathname;
    // Sent from a command line: no Origin, no cookie.
    const notAPicture = await worker.fetch(`${ORIGIN}${path}`, { method: 'PUT', body: bytesOf('%PDF-1.7 a record map') });
    expect(notAPicture.status).toBe(400);
    expect(((await notAPicture.json()) as { error: string }).error).toContain('PDF');
    const sent = await worker.fetch(`${ORIGIN}${path}`, { method: 'PUT', body: png(2000, 2000) });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ ok: true, layer: image, width: 2000, height: 2000, placed: true });
    // The address worked once.
    expect((await worker.fetch(`${ORIGIN}${path}`, { method: 'PUT', body: png(2000, 2000) })).status).toBe(404);

    const layer = (await owner.get(`/books/${book}/ai`)).data.layers.find((l: { id: string }) => l.id === image);
    expect(layer).toMatchObject({ ready: true, size: 2048, meta: { image: { type: 'png', width: 2000, height: 2000 } } });
    // Top left is point 4, bottom right is point 2.
    expect(layer.meta.image.corners[0][1]).toBeCloseTo(POINTS[3].lat!, 5);
    expect(layer.meta.image.corners[2][0]).toBeCloseTo(POINTS[1].lon!, 5);
    expect(layer.meta.image.placement).not.toHaveProperty('pending');
    const got = await stranger.get(`/books/${book}/ai/${image}`);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(got.data.length).toBe(2048);
  });

  it('makes an AI copy of the points and leaves the file and its table as they were', async () => {
    const tableBefore = new TextDecoder().decode((await owner.get(`/books/${book}/files/${jobFile}/points`)).data);
    const copy = await tool('copy_points_with_edits', { book, key, notes: 'Asked to re-code point 2.', edits: [{ point: '2', code: 'IP', why: 'An iron pipe per the notes' }] });
    expect(copy).toMatchObject({ kind: 'points', name: 'AI copy of Tract.job', changes: 1, points: 4 });
    expect(new TextDecoder().decode((await owner.get(`/books/${book}/files/${jobFile}/points`)).data)).toBe(tableBefore);
    const kept = new TextDecoder().decode((await owner.get(`/books/${book}/ai/${copy.layer}`)).data);
    expect(kept).toContain('2\t5000\t6000\t100\tIP');
    expect(tableBefore).toContain('2\t5000\t6000\t100\tCP');
    const listed = await tool('get_field_book', { book });
    expect(listed.ai_layers).toHaveLength(3);
    expect(listed.files).toHaveLength(1);
  });

  it('gives the map window its data, names AI layers in the page as text, and adds nothing from a plain link', async () => {
    const map = await tool('map_data', { book });
    expect(map.points).toHaveLength(4);
    expect(map.ai_layers.map((l: { kind: string }) => l.kind).sort()).toEqual(['features', 'image', 'points']);
    const picture = map.ai_layers.find((l: { kind: string }) => l.kind === 'image').image;
    const got = await worker.fetch(picture.url);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    // The page as text names them apart from the files.
    const page = await (await worker.fetch(`${ORIGIN}/b/${book}`)).text();
    expect(page).toContain('<h3>AI layers</h3>');
    expect(page).toContain(`/b/${book}/tools/get_ai_layer?layer=${shapes}`);
    // A link is never enough to add or delete: what a crawler or a link preview opens changes nothing.
    const before = (await owner.get(`/books/${book}/ai`)).data.layers.length;
    const add = await worker.fetch(`${ORIGIN}/b/${book}/tools/add_ai_layer?key=${key}&name=x&notes=y&geojson=${encodeURIComponent('{"type":"Point","coordinates":[-122.3,37.5]}')}`);
    expect(add.status).toBe(404);
    expect((await worker.fetch(`${ORIGIN}/b/${book}/tools/delete_ai_layer?key=${key}&layer=${shapes}`)).status).toBe(404);
    expect((await owner.get(`/books/${book}/ai`)).data.layers).toHaveLength(before);
  });

  it('opens a book with a view password to its key, and to nothing less', async () => {
    expect((await owner.patch(`/books/${book}`, { viewPassword: 'crew' })).status).toBe(200);
    expect((await tool('get_ai_layer', { book, layer: shapes })).error).toContain('view password');
    expect((await tool('get_ai_layer', { book, layer: shapes, key })).name).toBe('Deed line: "Parcel A"');
    // The key sent with every request, as an app's settings would.
    expect((await tool('get_ai_layer', { book, layer: shapes }, { authorization: `Bearer ${key}` })).name).toBe('Deed line: "Parcel A"');
    expect((await tool('get_ai_layer', { book, layer: shapes }, {}, `/mcp?key=${key}`)).name).toBe('Deed line: "Parcel A"');
    // A stranger's browser gets neither the list nor a layer; the map window in a chat gets the image by the value the connector gave it.
    expect((await stranger.get(`/books/${book}/ai`)).status).toBe(401);
    expect((await stranger.get(`/books/${book}/ai/${image}`)).status).toBe(401);
    const access = (await tool('get_field_book', { book, password: 'crew' })).access;
    expect((await stranger.get(`/books/${book}/ai/${image}?access=${access}`)).status).toBe(200);
    expect((await stranger.get(`/books/${book}/ai/${image}?access=nope`)).status).toBe(401);
    expect((await owner.patch(`/books/${book}`, { viewPassword: null })).status).toBe(200);
  });

  it("lets the owner remove one layer, or all of a day's, and nobody else", async () => {
    expect((await stranger.del(`/books/${book}/ai/${shapes}`)).status).toBe(404);
    expect((await stranger.del(`/books/${book}/ai?day=2026-12-19`)).status).toBe(404);
    expect((await owner.del(`/books/${book}/ai/${shapes}`)).data).toMatchObject({ ok: true, deleted: 1 });
    expect((await stranger.get(`/books/${book}/ai/${shapes}`)).status).toBe(404);
    // Another day's are left alone.
    expect((await owner.del(`/books/${book}/ai?day=2020-01-01`)).data.deleted).toBe(0);
    const day = (await owner.get(`/books/${book}/ai`)).data.layers[0].day;
    expect((await owner.del(`/books/${book}/ai?day=${day}`)).data.deleted).toBe(2);
    expect((await owner.get(`/books/${book}/ai`)).data.layers).toEqual([]);
    expect((await stranger.get(`/books/${book}/ai/${image}`)).status).toBe(404);
    // The files are still there.
    expect((await owner.get(`/books/${book}`)).data.files).toHaveLength(1);
  });

  it('stops a key the owner turned off', async () => {
    const keys = (await owner.get(`/books/${book}/ai`)).data.keys;
    expect((await owner.del(`/books/${book}/ai-keys/${keys[0].id}`)).status).toBe(200);
    expect((await tool('add_ai_layer', { book, key, name: 'x', notes: 'n', geojson: JSON.stringify({ type: 'Point', coordinates: [-122.3, 37.5] }) })).error).toContain("isn't right");
  });

  it('forgets AI layers and keys with the book', async () => {
    const fresh = (await owner.post(`/books/${book}/ai-keys`, {})).data.key;
    const added = await tool('add_ai_layer', { book, key: fresh, name: 'x', notes: 'n', geojson: JSON.stringify({ type: 'Point', coordinates: [-122.3, 37.5] }) });
    expect(added.layer).toBeTruthy();
    const used = (await owner.get('/session')).data.user.usedBytes;
    expect((await owner.del(`/books/${book}`)).status).toBe(200);
    expect((await owner.get('/session')).data.user.usedBytes).toBeLessThan(used);
    expect((await tool('get_field_book', { book })).error).toContain('no field book');
  });
});

describe("the plan's drafting", () => {
  const owner = client();
  const stranger = client();
  let book: string;
  let key: string;

  beforeAll(async () => {
    expect((await owner.post('/signup', { email: 'drafter@example.com', password: 'surveying1' })).status).toBe(200);
    expect((await stranger.post('/signup', { email: 'onlooker@example.com', password: 'surveying1' })).status).toBe(200);
    book = (await owner.post('/books', { name: '12-345 Elm Court' })).data.book.id;
    const job = bytesOf('another job file');
    const plan = await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [{ name: 'Elm.job', size: job.length, sha256: sha(job) }] });
    const file = plan.data.files[0].fileId;
    expect((await owner.send(`/books/${book}/files/${file}`, job)).status).toBe(200);
    expect((await owner.send(`/books/${book}/files/${file}/points`, bytesOf(encodePoints({ unit: 'sft', system: 'Made-up grid', rows: POINTS })))).status).toBe(200);
    key = (await owner.post(`/books/${book}/ai-keys`, { label: 'Claude' })).data.key;
  });

  it('tells an assistant what it has to work with before there is any drafting', async () => {
    const got = await tool('get_drafting', { book });
    expect(got.drafting).toEqual({});
    expect(got.plan).toMatchObject({ unit: expect.stringContaining('feet'), points: 4 });
    expect(JSON.stringify(got.plan.codes)).toContain('CP');
    expect(got.see_it).toContain(`/b/${book}?plan=1`);
  });

  it('takes a drafting with the key, keeps it as an AI layer, and checks it', async () => {
    const drafting = {
      sheet: 'letter',
      turn: 'align',
      align: { from: '1', to: '2' },
      styles: [{ codes: ['CP'], symbol: 'circle_cross', color: 'red', legend: 'Control point' }, { codes: ['EP'], weight_mm: 0.6 }],
      annotations: [{ kind: 'leader', text: 'FD IP', to: '3' }, { kind: 'bearing_distance', from: '1', to: '2' }],
      legend: true,
    };
    expect((await tool('draft_plan', { book, drafting })).error).toContain('needs its AI key');
    // A drafting that is wrong says everything that is wrong, and nothing is kept.
    const wrong = await tool('draft_plan', { book, key, drafting: { sheet: 'A4', styles: [{ weight_mm: 0.5 }] } });
    expect(wrong.error).toMatch(/sheet/);
    expect(wrong.error).toMatch(/styles\[0\]/);
    expect((await owner.get(`/books/${book}/ai`)).data.layers).toEqual([]);

    const made = await tool('draft_plan', { book, key, drafting, notes: 'Asked for red control and a leader to the iron pipe at 3.', assistant: 'Claude' });
    expect(made).toMatchObject({ kind: 'drafting', name: 'Plan drafting', made_by: 'Claude', undo_steps: 0 });
    expect(made.in_words.join(' ')).toContain('Leader');
    // EP matches nothing here: the check says so.
    expect(JSON.stringify(made.check.problems)).toContain('matches nothing');
    expect(made.check.marks.length).toBeGreaterThan(0);
    const layers = (await owner.get(`/books/${book}/ai`)).data.layers;
    expect(layers).toMatchObject([{ kind: 'drafting', madeBy: 'Claude', meta: { drafting: { items: expect.any(Number), undo: 0 } } }]);
    // The file is JSON anyone who can see the book can read.
    const file = await stranger.get(`/books/${book}/ai/${made.layer}`);
    expect(file.headers.get('content-type')).toContain('application/json');
    expect(file.data).toMatchObject({ openfieldview: 'drafting', version: 1, drafting: { sheet: 'letter' }, history: [] });
    expect((await tool('get_drafting', { book })).drafting).toMatchObject({ sheet: 'letter', legend: true });

    // A second drafting replaces the first, which Undo brings back.
    const next = await tool('draft_plan', { book, key, drafting: { ...drafting, sheet: '11x17' } });
    expect(next.layer).toBe(made.layer);
    expect(next.undo_steps).toBe(1);
    const back = await tool('draft_plan', { book, key, undo: true });
    expect(back.undo_steps).toBe(0);
    expect((await tool('get_drafting', { book })).drafting.sheet).toBe('letter');
    expect((await tool('draft_plan', { book, key, undo: true })).error).toContain('no earlier drafting');
  });

  it("lets the owner take an item off or go back, and nobody else; it stays the assistant's", async () => {
    const before = (await tool('get_drafting', { book })).drafting;
    const less = { ...before, annotations: before.annotations.slice(1) };
    expect((await stranger.put(`/books/${book}/drafting`, { drafting: less })).status).toBe(404);
    const saved = await owner.put(`/books/${book}/drafting`, { drafting: less });
    expect(saved.status).toBe(200);
    expect(saved.data.layer).toMatchObject({ madeBy: 'Claude', meta: { drafting: { editedByOwner: expect.any(String), undo: 1 } } });
    expect(saved.data.file.drafting.annotations).toHaveLength(1);
    expect((await owner.put(`/books/${book}/drafting`, { drafting: { sheet: 'A4' } })).status).toBe(400);
    const undone = await owner.post(`/books/${book}/drafting/undo`);
    expect(undone.data.file.drafting.annotations).toHaveLength(2);
    expect((await stranger.post(`/books/${book}/drafting/undo`)).status).toBe(404);
  });

  it("saves a drafting from the owner's device into a book that has none", async () => {
    const other = (await owner.post('/books', { name: 'Another' })).data.book.id;
    expect((await owner.put(`/books/${other}/drafting`, { drafting: { sheet: 'letter' } })).status).toBe(404);
    const saved = await owner.put(`/books/${other}/drafting`, { drafting: { sheet: 'letter' }, madeBy: 'an assistant (pasted)' });
    expect(saved.status).toBe(200);
    expect(saved.data.layer).toMatchObject({ kind: 'drafting', name: 'Plan drafting', madeBy: 'an assistant (pasted)' });
  });
});
