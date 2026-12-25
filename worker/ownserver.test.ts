// The site on a server of its own instead of on Cloudflare (docs/own-server.md):
// the same Worker, with the machine's folders in place of the bucket, and an
// admin who chooses where the files are kept.

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';
import { fileService } from '../server/files.mjs';

const ORIGIN = 'http://example.com';
const temp = (name: string) => mkdtempSync(join(tmpdir(), `openfieldview-${name}-`));
const first = join(temp('server'), 'files');
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

beforeAll(async () => {
  worker = await unstable_startWorker({
    // The same settings as on Cloudflare, bucket and all: on a server the bucket is left alone.
    config: resolve(__dirname, 'wrangler.test.jsonc'),
    bindings: {
      LOCAL_FILES: { type: 'fetcher', fetcher: fileService({ addresses: () => ['192.168.1.28'] }) as never },
      FILES_FOLDER: { type: 'plain_text', value: first },
      ADMIN_EMAIL: { type: 'plain_text', value: 'boss@example.com' },
      ADMIN_PASSWORD: { type: 'secret_text', value: 'server-setup-1' },
    },
    dev: { persist: temp('server-state'), server: { port: 0 }, inspector: false, logLevel: 'none', watch: false },
  });
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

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
    return { status: res.status, data };
  }
  return {
    get: (path: string) => call('GET', path),
    post: (path: string, body: unknown = {}) => call('POST', path, body),
    put: (path: string, body: unknown) => call('PUT', path, body),
    del: (path: string) => call('DELETE', path),
    send: (path: string, bytes: Uint8Array) => call('PUT', path, undefined, bytes),
  };
}

const bytesOf = (text: string) => new TextEncoder().encode(text);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const today = new Date().toISOString().slice(0, 10);

/** Upload one file to a book, as the app does. The id it was given. */
async function upload(c: ReturnType<typeof client>, book: string, name: string, text: string): Promise<number> {
  const bytes = bytesOf(text);
  const plan = await c.post(`/books/${book}/uploads`, { day: today, files: [{ name, size: bytes.length, sha256: sha(bytes) }] });
  expect(plan.status).toBe(200);
  const id = plan.data.files[0].fileId as number;
  expect((await c.send(`/books/${book}/files/${id}`, bytes)).status).toBe(200);
  return id;
}

/** Every file under a folder, as paths with / between the parts. */
function filesIn(root: string, under = ''): string[] {
  if (!existsSync(join(root, under))) return [];
  return readdirSync(join(root, under), { withFileTypes: true }).flatMap((e) => {
    const path = under ? `${under}/${e.name}` : e.name;
    return e.isDirectory() ? (e.name === '.openfieldview-incoming' ? [] : filesIn(root, path)) : [path];
  });
}

describe('a server of your own', () => {
  const admin = client();
  let book = '';
  let jobId = 0;

  it('keeps files in its own folder from the start, laid out to be read', async () => {
    expect((await admin.post('/signin', { email: 'boss@example.com', password: 'server-setup-1' })).data.user).toMatchObject({ isAdmin: true });
    book = (await admin.post('/books', { name: 'Main St: bridge' })).data.book.id;
    jobId = await upload(admin, book, 'Day 1.jxl', '<JOBFile day="1"/>');

    const kept = filesIn(first);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(new RegExp(`^boss@example\\.com/${book}-main-st-bridge/\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\dZ/Day 1\\.jxl$`));
    expect(readFileSync(join(first, kept[0]), 'utf8')).toBe('<JOBFile day="1"/>');

    const back = await admin.get(`/books/${book}/files/${jobId}`);
    expect(back.status).toBe(200);
    expect(new TextDecoder().decode(back.data)).toBe('<JOBFile day="1"/>');
  });

  it('tells someone signed in where other devices on the network open it', async () => {
    expect((await admin.get('/network')).data).toEqual({ addresses: ['192.168.1.28'] });
    expect((await client().get('/network')).status).toBe(401);
  });

  it('refuses bytes that changed on the way', async () => {
    const said = bytesOf('as it left the controller');
    const plan = await admin.post(`/books/${book}/uploads`, { day: today, files: [{ name: 'Damaged.jxl', size: said.length, sha256: sha(said) }] });
    const arrived = await admin.send(`/books/${book}/files/${plan.data.files[0].fileId}`, bytesOf('as it left the controlleR'));
    expect(arrived.status).toBe(400);
    expect(arrived.data.error).toMatch(/didn't arrive intact/);
    expect(filesIn(first)).toHaveLength(1);
  });

  it('shows the admin where files are kept', async () => {
    const { storage } = (await admin.get('/admin/overview')).data;
    expect(storage.place).toEqual({ kind: 'folder', path: first });
    expect(storage.defaultFolder).toBe(first);
    expect(storage.earlier).toEqual([]);
    expect(storage.freeBytes).toBeGreaterThan(0);
    expect(storage.problem).toBeNull();
  });

  it('only lets the admin change it, and only to a place that works', async () => {
    const someone = client();
    await someone.post('/signup', { email: 'crew@example.com', password: 'crew-password' });
    expect((await someone.put('/admin/storage', { kind: 'folder', path: temp('theirs') })).status).toBe(403);

    const relative = await admin.put('/admin/storage', { kind: 'folder', path: 'files' });
    expect(relative.status).toBe(400);
    expect(relative.data.error).toMatch(/nothing was changed.*full path/);
    const noAccount = await admin.put('/admin/storage', { kind: 'r2', account: 'my account', bucket: 'field-books', accessKeyId: 'k', secretAccessKey: 's' });
    expect(noAccount.status).toBe(400);
    expect(noAccount.data.error).toMatch(/account ID/);
    const noBucket = await admin.put('/admin/storage', { kind: 'r2', account: '0123456789abcdef0123456789abcdef', bucket: 'Field Books', accessKeyId: 'k', secretAccessKey: 's' });
    expect(noBucket.data.error).toMatch(/bucket's name/);
    const noSecret = await admin.put('/admin/storage', { kind: 'r2', account: '0123456789abcdef0123456789abcdef', bucket: 'field-books', accessKeyId: 'k' });
    expect(noSecret.data.error).toMatch(/secret access key/);
    expect((await admin.put('/admin/storage', { kind: 'tape' })).status).toBe(400);
    expect((await admin.get('/admin/overview')).data.storage.place.path).toBe(first);
  });

  it('moves new uploads to another folder and still opens the earlier ones', async () => {
    const second = join(temp('second'), 'a new', 'folder');
    const changed = await admin.put('/admin/storage', { kind: 'folder', path: second });
    expect(changed.status).toBe(200);
    expect(changed.data.storage.place).toEqual({ kind: 'folder', path: second });
    expect(changed.data.storage.earlier).toEqual([{ kind: 'folder', path: first }]);
    // Trying the folder out left nothing in it.
    expect(filesIn(second)).toEqual([]);

    const laterId = await upload(admin, book, 'Day 2.jxl', '<JOBFile day="2"/>');
    expect(filesIn(second)).toHaveLength(1);
    expect(filesIn(first)).toHaveLength(1);
    expect(new TextDecoder().decode((await admin.get(`/books/${book}/files/${jobId}`)).data)).toBe('<JOBFile day="1"/>');
    expect(new TextDecoder().decode((await admin.get(`/books/${book}/files/${laterId}`)).data)).toBe('<JOBFile day="2"/>');

    // Choosing the same place again changes nothing.
    await admin.put('/admin/storage', { kind: 'folder', path: second });
    expect((await admin.get('/admin/overview')).data.storage.earlier).toEqual([{ kind: 'folder', path: first }]);

    // Deleting the book clears it out of both.
    expect((await admin.del(`/books/${book}`)).status).toBe(200);
    expect(filesIn(first)).toEqual([]);
    expect(filesIn(second)).toEqual([]);
  });

  it('goes back to its own folder when the path is left empty, and can forget a place', async () => {
    const back = await admin.put('/admin/storage', { kind: 'folder', path: '  ' });
    expect(back.data.storage.place).toEqual({ kind: 'folder', path: first });
    expect(back.data.storage.earlier).toHaveLength(1);
    const forgot = await admin.del('/admin/storage/earlier/0');
    expect(forgot.data.storage.earlier).toEqual([]);
  });
});
