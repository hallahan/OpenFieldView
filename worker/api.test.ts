// The Worker's API, run for real against a throwaway D1 database and R2 bucket.

import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';
import { encodePoints, type PointRow } from '../src/pointtable';
import { packSignature } from './versions';

const ORIGIN = 'http://example.com';
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

beforeAll(async () => {
  worker = await unstable_startWorker({
    config: resolve(__dirname, 'wrangler.test.jsonc'),
    dev: { persist: mkdtempSync(join(tmpdir(), 'openfieldview-test-')), server: { port: 0 }, inspector: false, logLevel: 'none', watch: false },
  });
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

/** A browser, as far as the API can tell: it keeps cookies and sends the site's Origin. */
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
    const data: any = type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (path: string) => call('GET', path),
    post: (path: string, body: unknown = {}) => call('POST', path, body),
    patch: (path: string, body: unknown) => call('PATCH', path, body),
    put: (path: string, body: unknown) => call('PUT', path, body),
    del: (path: string) => call('DELETE', path),
    send: (path: string, bytes: Uint8Array) => call('PUT', path, undefined, bytes),
    /** What this browser would send as its Cookie header. */
    cookie: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}

const bytesOf = (text: string) => new TextEncoder().encode(text);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const describeFile = (name: string, bytes: Uint8Array, extra: Record<string, unknown> = {}) => ({ name, size: bytes.length, sha256: sha(bytes), ...extra });

/** Plan and send files in one go, as the app does. */
async function upload(c: ReturnType<typeof client>, book: string, day: string, files: { name: string; bytes: Uint8Array; signature?: number[] }[]) {
  const plan = await c.post(`/books/${book}/uploads`, {
    day,
    files: files.map((f) => describeFile(f.name, f.bytes, f.signature ? { signature: packSignature(f.signature) } : {})),
  });
  expect(plan.status).toBe(200);
  for (const [i, p] of plan.data.files.entries()) {
    if (p.fileId !== null) expect((await c.send(`/books/${book}/files/${p.fileId}`, files[i].bytes)).status).toBe(200);
  }
  return plan.data.files as { name: string; action: string; of: string | null; reason: string | null; logicalId: string; fileId: number | null }[];
}

describe('accounts', () => {
  it('refuses changes that do not come from the site', async () => {
    const res = await worker.fetch(`${ORIGIN}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(403);
    const other = await worker.fetch(`${ORIGIN}/api/signup`, { method: 'POST', headers: { origin: 'http://evil.example', 'content-type': 'application/json' }, body: '{}' });
    expect(other.status).toBe(403);
  });

  it('signs up, signs in and out, and keeps emails unique', async () => {
    const c = client();
    expect((await c.post('/signup', { email: 'not-an-email', password: 'longenough' })).status).toBe(400);
    expect((await c.post('/signup', { email: 'a@example.com', password: 'short' })).status).toBe(400);
    const made = await c.post('/signup', { email: 'Crew@Example.com', password: 'surveying1' });
    expect(made.status).toBe(200);
    expect(made.data.user).toMatchObject({ email: 'crew@example.com', isAdmin: false, usedBytes: 0, limitBytes: 100 * 1024 * 1024, keepOriginals: false });
    expect((await c.get('/session')).data.user.email).toBe('crew@example.com');
    expect((await client().post('/signup', { email: 'crew@example.com', password: 'surveying1' })).status).toBe(409);

    await c.post('/signout');
    expect((await c.get('/session')).data.user).toBeNull();
    expect((await c.post('/signin', { email: 'crew@example.com', password: 'wrong-password' })).status).toBe(401);
    expect((await c.post('/signin', { email: 'crew@example.com', password: 'surveying1' })).status).toBe(200);

    expect((await c.post('/account/password', { current: 'nope', next: 'surveying2' })).status).toBe(403);
    expect((await c.post('/account/password', { current: 'surveying1', next: 'surveying2' })).status).toBe(200);
    expect((await client().post('/signin', { email: 'crew@example.com', password: 'surveying2' })).status).toBe(200);

    expect((await c.post('/account/settings', { keepOriginals: true })).data.user.keepOriginals).toBe(true);
  });

  it('keeps the unit an account wants lengths shown in', async () => {
    const c = client();
    const made = await c.post('/signup', { email: 'chainman@example.com', password: 'surveying1' });
    // Not chosen yet: the app shows US survey feet.
    expect(made.data.user.units).toBeNull();
    expect((await c.post('/account/settings', { units: 'm' })).data.user.units).toBe('m');
    // Another setting leaves it alone, and it is there at the next sign-in.
    expect((await c.post('/account/settings', { keepOriginals: true })).data.user).toMatchObject({ units: 'm', keepOriginals: true });
    expect((await client().post('/signin', { email: 'chainman@example.com', password: 'surveying1' })).data.user.units).toBe('m');
    expect((await c.post('/account/settings', { units: 'sft' })).data.user.units).toBe('sft');
    // Only the two there are.
    const bad = await c.post('/account/settings', { units: 'furlongs' });
    expect(bad.status).toBe(400);
    expect((await c.get('/session')).data.user.units).toBe('sft');
    expect((await client().post('/account/settings', { units: 'm' })).status).toBe(401);
  });

  it("makes the admin from the setup password, and never from a signup", async () => {
    // The address is spelled with capitals in the Worker's settings.
    expect((await client().post('/signup', { email: 'admin@example.com', password: 'someone-else' })).status).toBe(409);
    const wrong = await client().post('/signin', { email: 'admin@example.com', password: 'someone-else' });
    expect(wrong.status).toBe(401);
    // The secrets are there, so the answer says nothing about setting the site up.
    expect(wrong.data.error).not.toMatch(/ADMIN_/);
    const admin = client();
    const signedIn = await admin.post('/signin', { email: 'admin@example.com', password: 'admin-setup-1' });
    expect(signedIn.data.user).toMatchObject({ email: 'admin@example.com', isAdmin: true });
    // Once the admin picks a password of their own, the setup password stops working.
    expect((await admin.post('/account/password', { current: 'admin-setup-1', next: 'my-own-password' })).status).toBe(200);
    expect((await client().post('/signin', { email: 'admin@example.com', password: 'admin-setup-1' })).status).toBe(401);
    expect((await client().post('/signin', { email: 'admin@example.com', password: 'my-own-password' })).status).toBe(200);
    expect((await admin.post('/account/delete', { password: 'my-own-password' })).status).toBe(403);
  });
});

describe('field books', () => {
  const owner = client();
  let book: string;

  beforeAll(async () => {
    expect((await owner.post('/signup', { email: 'chief@example.com', password: 'surveying1' })).status).toBe(200);
    const made = await owner.post('/books', { name: '  12-345   Main Street topo ' });
    expect(made.data.book.name).toBe('12-345 Main Street topo');
    book = made.data.book.id;
  });

  it('gives a book a six-character address anyone can open', async () => {
    expect(book).toMatch(/^[a-z2-9]{6}$/);
    expect((await client().post('/books', { name: 'x' })).status).toBe(401);
    const seen = await client().get(`/books/${book}`);
    expect(seen.status).toBe(200);
    expect(seen.data.book).toMatchObject({ name: '12-345 Main Street topo', owner: false, hasPassword: false });
    expect(seen.data.usage).toBeNull();
    expect((await client().get('/books/zzzzzz')).status).toBe(404);
    expect((await owner.get('/books')).data.books.map((b: { id: string }) => b.id)).toEqual([book]);
  });

  it('stores files, skips what it has and keeps new versions', async () => {
    const day1 = bytesOf('job as it was on day one');
    const points = Array.from({ length: 40 }, (_, i) => i * 7 + 1);
    const first = await upload(owner, book, '2026-12-18', [
      { name: 'Main St.job', bytes: day1, signature: points },
      { name: 'limits.kml', bytes: bytesOf('<kml/>') },
    ]);
    expect(first.map((f) => f.action)).toEqual(['new', 'new']);

    // The same bytes under another name are already there.
    const again = await upload(owner, book, '2026-12-19', [{ name: 'copy of limits.kml', bytes: bytesOf('<kml/>') }]);
    expect(again[0]).toMatchObject({ action: 'duplicate', of: 'limits.kml', fileId: null });

    // The same name is a newer version; so is a renamed job with mostly the same points.
    const day2 = bytesOf('job as it was on day two, with more shots');
    const second = await upload(owner, book, '2026-12-19', [
      { name: 'LIMITS.KML', bytes: bytesOf('<kml>moved</kml>') },
      { name: 'Main St day 2.jxl', bytes: day2, signature: [...points, 1001, 1002, 1003] },
      { name: 'Other site.jxl', bytes: bytesOf('a different job'), signature: [5000, 5001, 5002, 5003, 5004] },
    ]);
    expect(second[0]).toMatchObject({ action: 'version', reason: 'name', of: 'limits.kml', logicalId: first[1].logicalId });
    expect(second[1]).toMatchObject({ action: 'version', reason: 'content', of: 'Main St.job', logicalId: first[0].logicalId });
    expect(second[2]).toMatchObject({ action: 'new' });

    const view = await owner.get(`/books/${book}`);
    expect(view.data.book.owner).toBe(true);
    expect(view.data.files.map((f: { name: string; day: string }) => `${f.day} ${f.name}`)).toEqual([
      '2026-12-18 Main St.job',
      '2026-12-18 limits.kml',
      '2026-12-19 LIMITS.KML',
      '2026-12-19 Main St day 2.jxl',
      '2026-12-19 Other site.jxl',
    ]);
    expect(view.data.usage.usedBytes).toBe(view.data.files.reduce((n: number, f: { size: number }) => n + f.size, 0));

    // Anyone can download a file of a public book, as a download rather than a page.
    const got = await client().get(`/books/${book}/files/${first[0].fileId}`);
    expect(new TextDecoder().decode(got.data)).toBe('job as it was on day one');
    expect(got.headers.get('content-disposition')).toContain('attachment');
    expect(got.headers.get('x-content-type-options')).toBe('nosniff');

    // A wrong guess can be corrected: split the newest version off as its own file.
    const split = await owner.patch(`/books/${book}/files/${second[1].fileId}`, { versionOf: 'none' });
    expect(split.data.file.logicalId).not.toBe(first[0].logicalId);
    const back = await owner.patch(`/books/${book}/files/${second[1].fileId}`, { versionOf: first[0].logicalId });
    expect(back.data.file.logicalId).toBe(first[0].logicalId);
    expect((await client().patch(`/books/${book}/files/${second[1].fileId}`, { versionOf: 'none' })).status).toBe(404);
  });

  it('keeps two files of one name that land in the same upload folder', async () => {
    // A big upload is planned in several calls that share a folder, and two uploads can fall in the same second.
    const [one, two] = [bytesOf('the photo from the first subfolder'), bytesOf('another photo, same name, from the second')];
    const first = await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [describeFile('IMG_0001.jpg', one)] });
    const second = await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [describeFile('IMG_0001.jpg', two)], stamp: first.data.stamp });
    expect(second.data.stamp).toBe(first.data.stamp);
    const [a, b] = [first.data.files[0].fileId, second.data.files[0].fileId];
    expect((await owner.send(`/books/${book}/files/${a}`, one)).status).toBe(200);
    expect((await owner.send(`/books/${book}/files/${b}`, two)).status).toBe(200);
    // Each version still downloads as what was sent for it.
    expect(new TextDecoder().decode((await owner.get(`/books/${book}/files/${a}`)).data)).toBe('the photo from the first subfolder');
    expect(new TextDecoder().decode((await owner.get(`/books/${book}/files/${b}`)).data)).toBe('another photo, same name, from the second');
    expect((await owner.del(`/books/${book}/files/${a}?versions=all`)).data.deleted).toBe(2);
  });

  it('refuses bytes that are not what was planned', async () => {
    const real = bytesOf('what the app said it would send');
    const plan = await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [describeFile('notes.txt', real)] });
    const id = plan.data.files[0].fileId;
    expect((await owner.send(`/books/${book}/files/${id}`, bytesOf('what it sent instead, same size!'))).status).toBe(400);
    expect((await owner.send(`/books/${book}/files/${id}`, bytesOf('short'))).status).toBe(400);
    // Not in the book until the right bytes arrive.
    expect((await owner.get(`/books/${book}`)).data.files.some((f: { id: number }) => f.id === id)).toBe(false);
    expect((await owner.send(`/books/${book}/files/${id}`, real)).status).toBe(200);
    expect((await owner.del(`/books/${book}/files/${id}`)).status).toBe(200);
    expect((await owner.get(`/books/${book}/files/${id}`)).status).toBe(404);
  });

  it('rejects days and files it cannot file', async () => {
    const f = describeFile('a.txt', bytesOf('a'));
    expect((await owner.post(`/books/${book}/uploads`, { day: '2026-02-30', files: [f] })).status).toBe(400);
    expect((await owner.post(`/books/${book}/uploads`, { day: '2999-01-01', files: [f] })).status).toBe(400);
    expect((await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [] })).status).toBe(400);
    expect((await owner.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [{ ...f, sha256: 'nope' }] })).status).toBe(400);
  });

  it('takes files from anyone who can open the book, and leaves the rest to its owner', async () => {
    const own = (await owner.post('/books', { name: 'For the crew' })).data.book.id as string;
    const crew = client();
    const bytes = bytesOf('what the collector measured');
    const plan = { day: '2026-12-19', files: [describeFile('Day 1.jxl', bytes)] };
    const add = async (c: ReturnType<typeof client>) => {
      const res = await c.post(`/books/${own}/uploads`, plan);
      return { status: res.status, id: res.data.files?.[0].fileId as number };
    };
    // With the link alone, signed in to nothing.
    expect((await crew.get(`/books/${own}`)).data).toMatchObject({ canAdd: true, usage: null, book: { owner: false } });
    const first = await add(crew);
    expect(first.status).toBe(200);
    expect((await crew.send(`/books/${own}/files/${first.id}`, bytes)).status).toBe(200);
    expect((await owner.get(`/books/${own}`)).data.files.map((f: { name: string }) => f.name)).toEqual(['Day 1.jxl']);
    // What is in the book is the owner's to delete or change; an upload called off is the crew's own.
    expect((await crew.del(`/books/${own}/files/${first.id}`)).status).toBe(404);
    expect((await crew.patch(`/books/${own}/files/${first.id}`, { versionOf: 'none' })).status).toBe(404);
    const second = await crew.post(`/books/${own}/uploads`, { day: '2026-12-19', files: [describeFile('Day 1.jxl', bytesOf('a second try'))] });
    expect(second.data.files[0].action).toBe('version');
    expect((await crew.del(`/books/${own}/files/${second.data.files[0].fileId}?versions=all`)).status).toBe(404);
    expect((await crew.del(`/books/${own}/files/${second.data.files[0].fileId}`)).status).toBe(200);
    // A password keeps out whoever doesn't have it.
    await owner.del(`/books/${own}/files/${first.id}`);
    await owner.patch(`/books/${own}`, { viewPassword: 'crew' });
    const planned = await add(owner);
    expect((await add(crew)).status).toBe(401);
    expect((await crew.send(`/books/${own}/files/${planned.id}`, bytes)).status).toBe(404);
    expect((await crew.del(`/books/${own}/files/${planned.id}`)).status).toBe(404);
    expect((await crew.post(`/books/${own}/unlock`, { password: 'crew' })).status).toBe(200);
    expect((await crew.send(`/books/${own}/files/${planned.id}`, bytes)).status).toBe(200);
    expect((await owner.del(`/books/${own}`)).status).toBe(200);
  });

  it('takes files from its owner alone when the owner says so', async () => {
    const own = (await owner.post('/books', { name: 'To look at' })).data.book;
    expect(own.crewUploads).toBe(true);
    const crew = client();
    const [one, two] = [bytesOf('planned while it was on'), bytesOf('after it was turned off')];
    const plan = (bytes: Uint8Array) => ({ day: '2026-12-19', files: [describeFile('Day 1.jxl', bytes)] });
    const id = (await crew.post(`/books/${own.id}/uploads`, plan(one))).data.files[0].fileId;
    expect((await crew.patch(`/books/${own.id}`, { crewUploads: false })).status).toBe(404);
    expect((await owner.patch(`/books/${own.id}`, { crewUploads: 'no' })).status).toBe(400);
    expect((await owner.patch(`/books/${own.id}`, { crewUploads: false })).data.book.crewUploads).toBe(false);
    // Still open to look at.
    expect((await crew.get(`/books/${own.id}`)).data).toMatchObject({ canAdd: false, book: { crewUploads: false } });
    expect((await crew.post(`/books/${own.id}/uploads`, plan(two))).status).toBe(403);
    expect((await crew.send(`/books/${own.id}/files/${id}`, one)).status).toBe(404);
    expect((await owner.get(`/books/${own.id}`)).data.canAdd).toBe(true);
    expect((await owner.post(`/books/${own.id}/uploads`, plan(two))).status).toBe(200);
    await owner.patch(`/books/${own.id}`, { crewUploads: true });
    expect((await crew.get(`/books/${own.id}`)).data.canAdd).toBe(true);
    expect((await owner.del(`/books/${own.id}`)).status).toBe(200);
  });

  it('keeps a book with a password to those who know it', async () => {
    expect((await owner.patch(`/books/${book}`, { viewPassword: 'crew' })).data.book.hasPassword).toBe(true);
    const visitor = client();
    const locked = await visitor.get(`/books/${book}`);
    expect(locked.status).toBe(401);
    // Not even the name leaks.
    expect(locked.data).toEqual({ error: 'This field book needs a password.', locked: true });
    const file = (await owner.get(`/books/${book}`)).data.files[0].id;
    expect((await visitor.get(`/books/${book}/files/${file}`)).status).toBe(401);
    expect((await visitor.post(`/books/${book}/unlock`, { password: 'guess' })).status).toBe(403);
    expect((await visitor.post(`/books/${book}/unlock`, { password: 'crew' })).status).toBe(200);
    // Once in, the password is shown on Share for the crew, to the owner and to those who typed it.
    expect((await visitor.get(`/books/${book}`)).data.book.viewPassword).toBe('crew');
    expect((await owner.get(`/books/${book}`)).data.book.viewPassword).toBe('crew');
    expect((await visitor.get(`/books/${book}/files/${file}`)).status).toBe(200);
    // Changing the password locks out those who had the old one.
    await owner.patch(`/books/${book}`, { viewPassword: 'new crew' });
    expect((await visitor.get(`/books/${book}`)).status).toBe(401);
    await owner.patch(`/books/${book}`, { viewPassword: null });
    const open = await client().get(`/books/${book}`);
    expect(open.status).toBe(200);
    expect(open.data.book).toMatchObject({ hasPassword: false, viewPassword: null });
  });

  it('keeps a picture and a summary for the card', async () => {
    expect((await owner.send(`/books/${book}/thumbnail`, bytesOf('<html>'))).status).toBe(400);
    expect((await owner.send(`/books/${book}/thumbnail`, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).status).toBe(200);
    await owner.patch(`/books/${book}`, { summary: { points: 29, crs: 'California Zone 3' }, name: '12-345 Main St' });
    const card = (await owner.get('/books')).data.books[0];
    expect(card).toMatchObject({ name: '12-345 Main St', hasThumb: true, summary: { points: 29 }, files: 3, days: 2, lastDay: '2026-12-19' });
    expect((await client().get(`/books/${book}/thumbnail`)).headers.get('content-type')).toBe('image/jpeg');
    expect((await client().patch(`/books/${book}`, { name: 'mine now' })).status).toBe(404);
  });

  it("keeps the link card, the picture a link to the book shows, for its owner to change", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
    expect((await client().send(`/books/${book}/link-card.jpg`, jpeg)).status).toBe(404);
    expect((await owner.send(`/books/${book}/link-card.jpg`, bytesOf('<svg>'))).status).toBe(400);
    expect((await owner.send(`/books/${book}/link-card.jpg`, new Uint8Array(401 * 1024).fill(0xff))).status).toBe(400);
    expect((await client().get(`/books/${book}/link-card.jpg`)).status).toBe(404);
    const sent = await owner.send(`/books/${book}/link-card.jpg`, jpeg);
    expect(sent.status).toBe(200);
    expect((await owner.get(`/books/${book}`)).data.book.hasLinkCard).toBe(true);
    const got = await client().get(`/books/${book}/link-card.jpg?v=${encodeURIComponent(sent.data.linkCardAt)}`);
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(got.headers.get('cache-control')).toContain('public');
    expect([...got.data]).toEqual([...jpeg]);
  });

  it("puts the book's name, what it holds and its card in its page, for chat apps and social sites", async () => {
    const page = async (path: string) => {
      const res = await worker.fetch(`${ORIGIN}${path}`);
      return { status: res.status, html: await res.text(), etag: res.headers.get('etag') };
    };
    const shown = await page(`/b/${book.toUpperCase()}`);
    expect(shown.status).toBe(200);
    expect(shown.etag).toBeNull();
    expect(shown.html).toContain('<title>12-345 Main St · OpenFieldView</title>');
    expect(shown.html).toContain('<meta property="og:title" content="12-345 Main St" />');
    expect(shown.html).toContain(`<meta property="og:url" content="${ORIGIN}/b/${book}" />`);
    expect(shown.html).toMatch(new RegExp(`<meta property="og:image" content="${ORIGIN}/api/books/${book}/link-card.jpg\\?v=[^"]+" />`));
    expect(shown.html).toContain('29 points, 3 files, 2 days, last upload Dec 19, 2026. California Zone 3.');
    expect((await page(`/b/${book}/2026-12-18`)).html).toContain('<meta property="og:title" content="12-345 Main St · Dec 18, 2026" />');

    // Behind a password: the same, and chat apps can fetch the card without the password.
    await owner.patch(`/books/${book}`, { viewPassword: 'crew' });
    const locked = await page(`/b/${book}`);
    expect(locked.html).toContain('<meta property="og:title" content="12-345 Main St" />');
    expect((await client().get(`/books/${book}/link-card.jpg`)).headers.get('content-type')).toBe('image/jpeg');
    expect((await client().get(`/books/${book}/files/${(await owner.get(`/books/${book}`)).data.files[0].id}`)).status).toBe(401);
    await owner.patch(`/books/${book}`, { viewPassword: null });

    // No book: the page as it is, which says so itself.
    const missing = await page('/b/zzzzzz');
    expect(missing.status).toBe(200);
    expect(missing.html).toContain('<title>OpenFieldView · map</title>');
    expect(missing.html).not.toContain('og:');
  });
});

describe('admin', () => {
  const admin = client();
  const user = client();
  let userId: number;
  let book: string;

  beforeAll(async () => {
    // The admin account exists from the accounts tests, with its own password by now.
    expect((await admin.post('/signin', { email: 'admin@example.com', password: 'my-own-password' })).status).toBe(200);
    userId = (await user.post('/signup', { email: 'rodman@example.com', password: 'surveying1' })).data.user.id;
    book = (await user.post('/books', { name: 'Rodman' })).data.book.id;
    await upload(user, book, '2026-12-19', [{ name: 'a.txt', bytes: bytesOf('x'.repeat(1000)) }]);
  });

  it('keeps files in the bucket from wrangler.jsonc, with nothing to choose', async () => {
    // Choosing a folder or another bucket is for a server of your own (worker/ownserver.test.ts).
    expect((await admin.get('/admin/overview')).data.storage).toBeNull();
    const tried = await admin.put('/admin/storage', { kind: 'folder', path: '/tmp/files' });
    expect(tried.status).toBe(400);
    expect(tried.data.error).toMatch(/wrangler\.jsonc/);
    expect((await admin.post('/admin/storage/buckets', {})).status).toBe(400);
    expect((await admin.del('/admin/storage/earlier/0')).status).toBe(400);
  });

  it('is only for the admin', async () => {
    expect((await user.get('/admin/overview')).status).toBe(403);
    expect((await client().get('/admin/overview')).status).toBe(403);
    const overview = await admin.get('/admin/overview');
    expect(overview.data.users.find((u: { id: number }) => u.id === userId)).toMatchObject({ email: 'rodman@example.com', usedBytes: 1000, books: 1, limitBytes: null, disabled: false });
    expect(overview.data.settings).toEqual({ signupsPaused: false, reportsPaused: false, defaultLimitBytes: 100 * 1024 * 1024, siteCapBytes: 100 * 1024 * 1024 * 1024, spaceEmail: '' });
    expect(overview.data.adminMailbox).toBe('admin@example.com');
    expect(overview.data.turnstile).toBe(false);
  });

  it('holds an account to its upload limit, and the site to its cap', async () => {
    await admin.patch(`/admin/users/${userId}`, { limitBytes: 1500 });
    const big = describeFile('b.txt', bytesOf('y'.repeat(600)));
    const over = await user.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [big] });
    expect(over.status).toBe(413);
    expect(over.data).toMatchObject({ quota: true, usedBytes: 1000, limitBytes: 1500, addingBytes: 600 });
    await admin.patch(`/admin/users/${userId}`, { limitBytes: null });
    expect((await user.get('/session')).data.user.limitBytes).toBe(100 * 1024 * 1024);

    const used = (await admin.get('/admin/overview')).data.siteBytes;
    await admin.put('/admin/settings', { siteCapBytes: used + 100 });
    expect((await user.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [big] })).status).toBe(507);
    await admin.put('/admin/settings', { siteCapBytes: 100 * 1024 * 1024 * 1024 });
    expect((await user.post(`/books/${book}/uploads`, { day: '2026-12-19', files: [big] })).status).toBe(200);
  });

  it('puts a book in the showcase for anyone to see, when the admin says so', async () => {
    const details = {
      kind: 'Topographic survey',
      state: 'California',
      place: 'Santa Cruz County',
      blurb: 'A made-up road job.',
      about: 'Simulated field data.  Nobody made\nthis survey.\n\n\n The ground is real. ',
      sources: ['USGS 3D Elevation Program'],
      tour: ['Open a point'],
      stops: [{ n: 3, title: 'Tap a point', text: 'Everything  about it.', day: '2026-12-19', link: 'point=101&basemap=satellite', mark: 'measure' }],
      order: 2,
    };
    // An account's own book is not theirs to show off, and nothing else in the change is made either.
    expect((await user.patch(`/books/${book}`, { name: 'Shown off', showcase: details })).status).toBe(403);
    expect((await user.get(`/books/${book}`)).data.book).toMatchObject({ name: 'Rodman', showcase: null });
    expect((await client().get('/showcase')).data.books).toEqual([]);
    const shown = (await admin.post('/books', { name: 'Simulated road job' })).data.book.id;
    expect((await admin.patch(`/books/${shown}`, { showcase: { ...details, about: ' \n\n ' } })).status).toBe(400);
    expect((await admin.patch(`/books/${shown}`, { showcase: { ...details, tour: 'Open a point' } })).status).toBe(400);
    for (const wrong of [{ n: 0 }, { title: '' }, { text: undefined }, { link: 'point=1" onclick="x' }, { mark: 'a b' }, { day: 'today' }]) {
      expect((await admin.patch(`/books/${shown}`, { showcase: { ...details, stops: [{ ...details.stops[0], ...wrong }] } })).status).toBe(400);
    }
    expect((await admin.patch(`/books/${shown}`, { showcase: { ...details, cover: '../a picture' } })).status).toBe(400);
    expect((await admin.patch(`/books/${shown}`, { showcase: { ...details, cover: '0a1b2c' } })).data.book.showcase.cover).toBe('0a1b2c');
    const set = await admin.patch(`/books/${shown}`, { showcase: details, crewUploads: false });
    expect(set.data.book.showcase).not.toHaveProperty('cover');
    expect(set.data.book.showcase).toMatchObject({ kind: 'Topographic survey', about: 'Simulated field data. Nobody made this survey.\n\nThe ground is real.' });
    const list = (await client().get('/showcase')).data.books;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: shown, name: 'Simulated road job', crewUploads: false, files: 0, days: 0, showcase: { state: 'California', tour: ['Open a point'] } });
    expect(list[0].showcase.stops).toEqual([{ ...details.stops[0], text: 'Everything about it.' }]);
    // The book's own page learns that its data is simulated, and so does whoever reads the page or a link to it.
    expect((await client().get(`/books/${shown}`)).data.book.showcase.blurb).toBe('A made-up road job.');
    const page = await (await worker.fetch(`${ORIGIN}/b/${shown}`)).text();
    expect(page).toContain('<meta name="description" content="Simulated survey data');
    expect(page).toContain('The field data in this book is simulated.');
    // Behind a password nobody could open it from the showcase.
    await admin.patch(`/books/${shown}`, { viewPassword: 'chainage' });
    expect((await client().get('/showcase')).data.books).toEqual([]);
    await admin.patch(`/books/${shown}`, { viewPassword: null, showcase: null });
    expect((await client().get('/showcase')).data.books).toEqual([]);
    expect((await admin.del(`/books/${shown}`)).status).toBe(200);
    // Someone else's book can be shown too, and that is all the admin can change in it.
    expect((await admin.patch(`/books/${book}`, { showcase: details, name: 'Taken over' })).status).toBe(404);
    expect((await admin.patch(`/books/${book}`, { showcase: details })).data.book).toMatchObject({ name: 'Rodman', owner: false });
    expect((await client().get('/showcase')).data.books.map((b: { id: string }) => b.id)).toEqual([book]);
    expect((await admin.patch(`/books/${book}`, { showcase: null })).status).toBe(200);
    expect((await client().get('/showcase')).data.books).toEqual([]);
  });

  it('says what a free account holds, and where to ask for more', async () => {
    // Signed out: the size, for the signup page, and no address.
    expect((await client().get('/session')).data).toMatchObject({ freeLimitBytes: 100 * 1024 * 1024, spaceEmail: null });
    // Nothing typed on the Admin page: requests go to the admin's own address. The admin has no one to ask.
    expect((await user.get('/session')).data).toMatchObject({ freeLimitBytes: 100 * 1024 * 1024, spaceEmail: 'admin@example.com' });
    expect((await admin.get('/session')).data.spaceEmail).toBeNull();
    // The owner's book page has it too, with their own address for the email.
    expect((await user.get(`/books/${book}`)).data.usage).toMatchObject({ email: 'rodman@example.com', spaceEmail: 'admin@example.com' });

    expect((await admin.put('/admin/settings', { spaceEmail: 'not an address' })).status).toBe(400);
    expect((await user.put('/admin/settings', { spaceEmail: 'me@example.com' })).status).toBe(403);
    expect((await admin.put('/admin/settings', { spaceEmail: ' Space@Example.com ' })).status).toBe(200);
    expect((await admin.get('/admin/overview')).data.settings.spaceEmail).toBe('space@example.com');
    expect((await user.get('/session')).data.spaceEmail).toBe('space@example.com');
    expect((await user.get(`/books/${book}`)).data.usage.spaceEmail).toBe('space@example.com');

    // Emptied: back to the admin's own.
    await admin.put('/admin/settings', { spaceEmail: '' });
    expect((await user.get('/session')).data.spaceEmail).toBe('admin@example.com');
    // A new default limit is what the signup page says.
    await admin.put('/admin/settings', { defaultLimitBytes: 250 * 1024 * 1024 });
    expect((await client().get('/session')).data.freeLimitBytes).toBe(250 * 1024 * 1024);
    await admin.put('/admin/settings', { defaultLimitBytes: 100 * 1024 * 1024 });
  });

  it('pauses signups', async () => {
    await admin.put('/admin/settings', { signupsPaused: true });
    expect((await client().get('/session')).data.signupsPaused).toBe(true);
    const refused = await client().post('/signup', { email: 'late@example.com', password: 'surveying1' });
    expect(refused.status).toBe(403);
    expect(refused.data.paused).toBe(true);
    // People who already have accounts carry on.
    expect((await client().post('/signin', { email: 'rodman@example.com', password: 'surveying1' })).status).toBe(200);
    await admin.put('/admin/settings', { signupsPaused: false });
  });

  it('shares feature libraries with everyone', async () => {
    const fxl = (note: string) => bytesOf(`<?xml version="1.0"?>\n<!--${note}-->\n<FeatureCodingDefinitions xmlns="http://trimble.com/schema/fxl"/>`);
    const first = fxl('first');
    const path = `/admin/libraries/${encodeURIComponent('Agency 2026.09.fxl')}`;
    // Only the admin adds them.
    expect((await user.send(path, first)).status).toBe(403);
    expect((await client().send(path, first)).status).toBe(403);
    // Only feature libraries.
    expect((await admin.send(path, bytesOf('<JOBFile/>'))).status).toBe(400);
    expect((await admin.send('/admin/libraries/%20', first)).status).toBe(400);
    expect((await client().get('/libraries')).data.libraries).toEqual([]);

    const before = (await admin.get('/admin/overview')).data.siteBytes;
    const added = await admin.send(`${path}?features=12`, first);
    expect(added.status).toBe(200);
    expect(added.data).toMatchObject({ replaced: false, library: { name: 'Agency 2026.09', size: first.length, sha256: sha(first), features: 12 } });
    // It counts toward what the site stores.
    expect((await admin.get('/admin/overview')).data.siteBytes).toBe(before + first.length);

    // Anyone can list and read them, signed in or not.
    const stranger = client();
    expect((await stranger.get('/libraries')).data.libraries).toMatchObject([{ name: 'Agency 2026.09', size: first.length, features: 12 }]);
    const read = await stranger.get(`/libraries/${encodeURIComponent('agency 2026.09')}?v=${sha(first).slice(0, 16)}`);
    expect(read.status).toBe(200);
    expect(read.data).toEqual(first);
    expect(read.headers.get('cache-control')).toContain('immutable');
    expect(read.headers.get('content-disposition')).toContain('attachment');
    // Without the version it was told about, a browser mustn't keep the copy.
    expect((await stranger.get(`/libraries/${encodeURIComponent('Agency 2026.09')}`)).headers.get('cache-control')).toBe('no-store');

    // The same name again replaces it, whatever its capitals.
    const second = fxl('second, and longer');
    const replaced = await admin.send(`/admin/libraries/${encodeURIComponent('AGENCY 2026.09')}`, second);
    expect(replaced.data).toMatchObject({ replaced: true, library: { name: 'Agency 2026.09', sha256: sha(second), features: null } });
    const listed = (await stranger.get('/libraries')).data.libraries;
    expect(listed).toHaveLength(1);
    expect((await stranger.get(`/libraries/${encodeURIComponent('Agency 2026.09')}?v=${listed[0].sha256.slice(0, 16)}`)).data).toEqual(second);

    expect((await user.del(path)).status).toBe(403);
    expect((await admin.del(path)).status).toBe(200);
    expect((await admin.del(path)).status).toBe(404);
    expect((await stranger.get('/libraries')).data.libraries).toEqual([]);
    expect((await stranger.get(`/libraries/${encodeURIComponent('Agency 2026.09')}`)).status).toBe(404);
    expect((await admin.get('/admin/overview')).data.siteBytes).toBe(before);
  });

  it('sets a password, disables and deletes an account', async () => {
    await admin.patch(`/admin/users/${userId}`, { password: 'chosen-by-admin' });
    // Signed out everywhere, and the old password is gone.
    expect((await user.get('/session')).data.user).toBeNull();
    expect((await user.post('/signin', { email: 'rodman@example.com', password: 'surveying1' })).status).toBe(401);
    expect((await user.post('/signin', { email: 'rodman@example.com', password: 'chosen-by-admin' })).status).toBe(200);

    await admin.patch(`/admin/users/${userId}`, { disabled: true });
    expect((await user.get('/session')).data.user).toBeNull();
    expect((await user.post('/signin', { email: 'rodman@example.com', password: 'chosen-by-admin' })).status).toBe(403);
    await admin.patch(`/admin/users/${userId}`, { disabled: false, keepOriginals: true });
    expect((await user.post('/signin', { email: 'rodman@example.com', password: 'chosen-by-admin' })).data.user.keepOriginals).toBe(true);

    const self = (await admin.get('/session')).data.user.id;
    expect((await admin.del(`/admin/users/${self}`)).status).toBe(400);
    expect((await admin.patch(`/admin/users/${self}`, { disabled: true })).status).toBe(400);

    const file = (await user.get(`/books/${book}`)).data.files[0].id;
    expect((await admin.del(`/admin/users/${userId}`)).status).toBe(200);
    expect((await client().get(`/books/${book}`)).status).toBe(404);
    expect((await client().get(`/books/${book}/files/${file}`)).status).toBe(404);
    expect((await user.post('/signin', { email: 'rodman@example.com', password: 'chosen-by-admin' })).status).toBe(401);
  });
});

describe('the connector for AI apps', () => {
  const owner = client();
  let book: string;
  let job: { one: number; two: number };
  let photo: number;

  const point = (name: string, north: number, east: number, code: string): PointRow => ({ name, code, north, east, elevation: 100, lat: 37.5, lon: -122.3, type: 'GNSS' });
  const table = (rows: PointRow[]) => bytesOf(encodePoints({ unit: 'sft', system: 'California Zone 3', rows }));
  const dayOne = table([point('1', 5000, 5000, 'CP'), point('2', 5000, 5100, 'EP1')]);
  const dayTwo = table([point('1', 5000, 5000, 'CP'), point('2', 5000, 5100.5, 'EP1'), point('3', 5100, 5100, 'EP1')]);
  const CSV = '1,5000,5000,100,CP\n2,5000,5100,101,EP1\n';

  /** Ask the connector as a chat app's server would: no Origin, no cookies unless given. */
  async function mcp(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
    const res = await worker.fetch(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any, headers: res.headers };
  }
  async function tool(name: string, args: Record<string, unknown>, headers: Record<string, string> = {}) {
    const { status, body } = await mcp('tools/call', { name, arguments: args }, headers);
    expect(status).toBe(200);
    return body.result.isError ? { error: body.result.content[0].text as string } : body.result.structuredContent;
  }

  beforeAll(async () => {
    expect((await owner.post('/signup', { email: 'partychief@example.com', password: 'surveying1' })).status).toBe(200);
    book = (await owner.post('/books', { name: '12-345 Oak Ave' })).data.book.id;
    const signature = Array.from({ length: 40 }, (_, i) => i * 3 + 1);
    const first = await upload(owner, book, '2026-12-18', [
      { name: 'Oak Ave.job', bytes: bytesOf('the job on day one'), signature },
      { name: 'control.csv', bytes: bytesOf(CSV) },
      { name: 'IMG_0001.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9]) },
    ]);
    const second = await upload(owner, book, '2026-12-19', [{ name: 'Oak Ave.job', bytes: bytesOf('the job on day two, with more shots'), signature: [...signature, 500] }]);
    job = { one: first[0].fileId!, two: second[0].fileId! };
    photo = first[2].fileId!;
  });

  it("keeps a survey file's points as a table beside it", async () => {
    const before = (await owner.get(`/books/${book}`)).data;
    expect(before.files.every((f: { hasPoints: boolean }) => !f.hasPoints)).toBe(true);
    // Only the owner's page sends one, and only for a file that holds points.
    expect((await client().send(`/books/${book}/files/${job.one}/points`, dayOne)).status).toBe(404);
    expect((await owner.send(`/books/${book}/files/${photo}/points`, dayOne)).status).toBe(400);
    expect((await owner.send(`/books/${book}/files/${job.one}/points`, new Uint8Array(70_000))).status).toBe(413);
    expect((await owner.get(`/books/${book}/files/${job.one}/points`)).status).toBe(404);

    const kept = await owner.send(`/books/${book}/files/${job.one}/points`, dayOne);
    expect(kept.status).toBe(200);
    expect(kept.data.file).toMatchObject({ id: job.one, hasPoints: true });
    expect((await owner.send(`/books/${book}/files/${job.two}/points`, dayTwo)).status).toBe(200);
    // It counts toward the account's storage, and sending it again replaces it.
    const after = (await owner.get(`/books/${book}`)).data;
    expect(after.usage.usedBytes).toBe(before.usage.usedBytes + dayOne.length + dayTwo.length);
    expect((await owner.send(`/books/${book}/files/${job.one}/points`, dayOne)).status).toBe(200);
    expect((await owner.get(`/books/${book}`)).data.usage.usedBytes).toBe(after.usage.usedBytes);

    // Anyone who can open the book can fetch it, as text and never as a page.
    const got = await client().get(`/books/${book}/files/${job.one}/points`);
    expect(new TextDecoder().decode(got.data)).toBe(new TextDecoder().decode(dayOne));
    expect(got.headers.get('content-type')).toContain('text/plain');
    expect(got.headers.get('content-disposition')).toContain('Oak%20Ave.job.points.tsv');
  });

  it('speaks both eras of the protocol on one address', async () => {
    const hello = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(hello.body.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'openfieldview' } });
    expect(hello.headers.get('access-control-allow-origin')).toBe('*');
    // It never starts a session or sets a cookie.
    expect(hello.headers.get('mcp-session-id')).toBeNull();
    expect(hello.headers.getSetCookie()).toEqual([]);
    // Six that read a book, six for AI layers, two for the plan's drafting, and the map window's own.
    expect((await mcp('tools/list')).body.result.tools).toHaveLength(15);

    const modern = await worker.fetch(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'd', method: 'server/discover', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } }),
    });
    expect(((await modern.json()) as { result: { supportedVersions: string[] } }).result.supportedVersions[0]).toBe('2026-07-28');

    const browser = await worker.fetch(`${ORIGIN}/mcp`, { headers: { accept: 'text/html' }, redirect: 'manual' });
    expect(browser.status).toBe(302);
    expect(browser.headers.get('location')).toBe(`${ORIGIN}/ai`);
    expect((await worker.fetch(`${ORIGIN}/mcp`, { headers: { accept: 'text/event-stream' } })).status).toBe(405);
  });

  it('reads a public book for anyone who has its address', async () => {
    const seen = await tool('get_field_book', { book: `${ORIGIN}/b/${book.toUpperCase()}` });
    expect(seen).toMatchObject({ name: '12-345 Oak Ave', address: `${ORIGIN}/b/${book}`, password_protected: false });
    expect(seen.days).toEqual([
      { day: '2026-12-18', uploads: 3 },
      { day: '2026-12-19', uploads: 1 },
    ]);
    expect(seen.files.find((f: { name: string }) => f.name === 'Oak Ave.job')).toMatchObject({ versions: 2, points_ready: true, download: `${ORIGIN}/api/books/${book}/files/${job.two}` });
    expect(seen.files.find((f: { name: string }) => f.name === 'control.csv')).toMatchObject({ points_ready: false, text: true });

    const points = await tool('list_points', { book, code: 'EP' });
    expect(points).toMatchObject({ file: 'Oak Ave.job', uploaded: '2026-12-19', unit: 'sft', total: 2 });
    expect((await tool('measure', { book, points: ['1', '2'] })).length).toBe(100.5);
    const diff = await tool('what_changed', { book });
    expect(diff).toMatchObject({ compared_with: '2026-12-18', added: 1, moved: 1, removed: 0 });
    expect(diff.changes[0]).toMatchObject({ point: '2', kind: 'moved', moved: 0.5 });

    // Text files come straight from storage, a part at a time.
    const part = await tool('read_file', { book, file: 'control.csv', length: 20 });
    expect(part).toMatchObject({ bytes: CSV.length, text: CSV.slice(0, 20), more: true, next_offset: 20 });
    expect((await tool('read_file', { book, file: 'control.csv', offset: 20 })).text).toBe(CSV.slice(20));
    expect((await tool('read_file', { book, file: 'Oak Ave.job' })).error).toContain("isn't a text file");
    expect((await tool('list_points', { book, file: 'control.csv' })).error).toContain("haven't been made into a table");
  });

  it('opens a book with a password only to the password, whoever is signed in', async () => {
    expect((await owner.patch(`/books/${book}`, { viewPassword: 'crew' })).data.book.hasPassword).toBe(true);
    expect((await tool('get_field_book', { book })).error).toContain('view password');
    expect((await tool('get_field_book', { book, password: 'guess' })).error).toContain("isn't the view password");
    // The owner's own browser session opens nothing here: the connector doesn't read cookies.
    expect((await tool('get_field_book', { book }, { cookie: owner.cookie() })).error).toContain('view password');

    const opened = await tool('get_field_book', { book, password: 'crew' });
    expect(opened).toMatchObject({ name: '12-345 Oak Ave', password_protected: true });
    expect(opened.access).toMatch(/^[0-9a-f]{64}$/);
    expect(opened.files.some((f: object) => 'download' in f)).toBe(false);
    // What it handed back stands for the password from then on, until the password changes.
    expect((await tool('list_points', { book, password: opened.access, limit: 1 })).returned).toBe(1);
    await owner.patch(`/books/${book}`, { viewPassword: 'new crew' });
    expect((await tool('list_points', { book, password: opened.access })).error).toContain("isn't the view password");
    await owner.patch(`/books/${book}`, { viewPassword: null });
    expect((await tool('list_points', { book })).total).toBe(3);
  });

  it('reads the book from its address alone, for an assistant with no connector', async () => {
    const page = async (path: string, headers: Record<string, string> = {}) => {
      const res = await worker.fetch(`${ORIGIN}${path}`, { headers });
      return { html: await res.text(), headers: res.headers };
    };
    // The page says what the book holds, first thing in its body, points and all.
    const shown = await page(`/b/${book}`);
    expect(shown.headers.get('cache-control')).toBe('private, no-cache');
    expect(shown.html).toMatch(/<body><section id="book-text" class="book-text"/);
    expect(shown.html).toContain('<td>3</td><td>5100</td><td>5100</td><td>100</td><td>EP1</td>');
    expect(shown.html).toContain(`href="${ORIGIN}/b/${book}/tools/what_changed?day=2026-12-19"`);
    expect(shown.html).toContain(`href="${ORIGIN}/api/books/${book}/files/${job.two}"`);
    expect(shown.html).toContain("control.csv: its points haven't been listed for assistants yet");
    // A day of it, as it stood.
    const before = await page(`/b/${book}/2026-12-18`);
    expect(before.html).toContain('as it stood on Dec 18, 2026');
    expect(before.html).toContain('<td>2</td><td>5000</td><td>5100</td>');
    expect(before.html).not.toContain('<td>3</td>');

    // The links it gives answer as the connector's tools do.
    const link = async (path: string) => {
      const res = await worker.fetch(`${ORIGIN}/b/${book}/tools/${path}`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: res.status, type: res.headers.get('content-type'), body: (await res.json()) as any };
    };
    expect(await link('what_changed?day=2026-12-19')).toMatchObject({ status: 200, type: 'application/json; charset=utf-8', body: { compared_with: '2026-12-18', added: 1, moved: 1 } });
    expect((await link('list_points?code=EP')).body).toMatchObject({ file: 'Oak Ave.job', total: 2 });
    expect((await link('measure?points=1,2')).body.length).toBe(100.5);
    expect((await link('read_file?file=control.csv')).body.text).toBe(CSV);
    expect((await link('get_field_book')).body.name).toBe('12-345 Oak Ave');
    const guide = await worker.fetch(`${ORIGIN}/b/${book}/tools`);
    expect(guide.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await guide.text()).toContain(`## what_changed: Changes between days\n\n${ORIGIN}/b/${book}/tools/what_changed\n`);
    expect((await worker.fetch(`${ORIGIN}/b/no!/tools`)).status).toBe(404);

    // Behind a password: the name and the facts the link shows anyway, nothing more, until the password is given.
    await owner.patch(`/books/${book}`, { viewPassword: 'crew' });
    const locked = await page(`/b/${book}`);
    expect(locked.html).toContain('This field book has a view password.');
    expect(locked.html).not.toMatch(/<td>3<\/td>|Oak Ave\.job|control\.csv|\/api\/books\/[^"]+\/files/);
    expect((await link('list_points')).body.error).toContain('view password');
    expect((await link('list_points?password=crew')).body.total).toBe(3);
    // A browser that has been given it sees the points in the page too.
    const crew = client();
    expect((await crew.post(`/books/${book}/unlock`, { password: 'crew' })).status).toBe(200);
    expect((await page(`/b/${book}`, { cookie: crew.cookie() })).html).toContain('<td>3</td>');
    await owner.patch(`/books/${book}`, { viewPassword: null });
  });

  it('throws the tables away with the file, and when the coordinate system changes', async () => {
    const used = async () => (await owner.get(`/books/${book}`)).data.usage.usedBytes as number;
    const before = await used();
    expect((await owner.del(`/books/${book}/files/${job.two}`)).status).toBe(200);
    expect(await used()).toBe(before - bytesOf('the job on day two, with more shots').length - dayTwo.length);
    expect(await tool('list_points', { book })).toMatchObject({ uploaded: '2026-12-18', total: 2 });

    // A summary or a name is no reason to make them again; another coordinate system is.
    await owner.patch(`/books/${book}`, { summary: { points: 2 } });
    expect((await owner.get(`/books/${book}`)).data.files.find((f: { id: number }) => f.id === job.one).hasPoints).toBe(true);
    await owner.patch(`/books/${book}`, { crs: JSON.stringify({ input: 'EPSG:2227', proj4: '+proj=lcc' }) });
    const after = (await owner.get(`/books/${book}`)).data;
    expect(after.files.every((f: { hasPoints: boolean }) => !f.hasPoints)).toBe(true);
    expect(after.usage.usedBytes).toBe(before - bytesOf('the job on day two, with more shots').length - dayTwo.length - dayOne.length);
    expect((await owner.get(`/books/${book}/files/${job.one}/points`)).status).toBe(404);
    expect((await tool('list_points', { book })).error).toMatch(/haven't been made into tables.*owner opens/);
  });

  it('stops looking books up for whoever keeps asking for ones that are not there', async () => {
    for (let i = 0; i < 60; i++) expect((await tool('get_field_book', { book: `zz${String(i).padStart(4, '0')}` })).error).toContain('no field book');
    expect((await tool('get_field_book', { book: 'zz9999' })).error).toContain('Too many field book addresses');
    // Even a real one, so there is nothing to learn by carrying on. The site's own pages count apart.
    expect((await tool('get_field_book', { book })).error).toContain('Too many field book addresses');
    expect((await client().get(`/books/${book}`)).status).toBe(200);
  });
});
