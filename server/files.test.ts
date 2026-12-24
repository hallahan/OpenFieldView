import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { checkFolder, folderStore, layered } from '../worker/storage';
import { fileService, nameOf, partOf, pathOf } from './files.mjs';

const service = fileService();
/** The service as the Worker sees it: something to fetch from. */
const files = { fetch: (input: RequestInfo | URL, init?: RequestInit) => service(new Request(input, { ...init, ...(init?.body instanceof ReadableStream ? { duplex: 'half' } : {}) } as RequestInit)) } as unknown as Fetcher;
const folder = () => mkdtempSync(join(tmpdir(), 'openfieldview-files-'));
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('names on disk', () => {
  it('leaves ordinary names as they are', () => {
    for (const name of ['crew@example.com', 'k7m2xq-main-st', '2026-12-20T01-44-14Z', 'Job 4 (2).jxl', 'IMG_0012.jpg.points.tsv', 'Γέφυρα.kml']) expect(nameOf(name)).toBe(name);
  });

  it('writes what Windows refuses so that it reads back', () => {
    const awkward = ['a:b', 'what?.jxl', '50%.csv', 'a<b>c|d"e*f', 'CON', 'nul.txt', 'COM1.jxl', 'ends with a dot.', 'ends with a space ', 'tab\there', '%41'];
    for (const name of awkward) {
      const on = nameOf(name);
      // eslint-disable-next-line no-control-regex
      expect(on).not.toMatch(/[<>:"\\|?*\u0000-\u001f]|[. ]$/);
      expect(on).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
      expect(partOf(on)).toBe(name);
    }
    expect(nameOf('a:b')).toBe('a%3Ab');
    expect(nameOf('CON')).toBe('%43ON');
    // A name that only starts like a device is left alone.
    expect(nameOf('console.log')).toBe('console.log');
  });

  it('keeps every key inside the folder', () => {
    const root = folder();
    expect(pathOf(root, 'a@b.co/book/file.jxl')).toBe(join(root, 'a@b.co', 'book', 'file.jxl'));
    for (const key of ['', '../x', 'a/../../x', 'a//b', '/abs', 'a/./b']) expect(() => pathOf(root, key)).toThrow(/can't be a file's place/);
    // A backslash is part of a name, not a way up.
    expect(pathOf(root, '..\\x')).toBe(join(root, '..%5Cx'));
  });
});

describe('a folder as the place for files', () => {
  it('keeps files where a person can read them', async () => {
    const root = folder();
    const store = folderStore(files, root);
    const key = 'crew@example.com/k7m2xq-main-st/2026-12-20T01-44-14Z/Job: 4?.jxl';
    await store.put(key, '<JOBFile/>', { sha256: sha('<JOBFile/>') });
    expect(readFileSync(join(root, 'crew@example.com', 'k7m2xq-main-st', '2026-12-20T01-44-14Z', 'Job%3A 4%3F.jxl'), 'utf8')).toBe('<JOBFile/>');

    const whole = await store.get(key);
    expect(whole!.size).toBe(10);
    expect(await whole!.text()).toBe('<JOBFile/>');
    const part = await store.get(key, { range: { offset: 1, length: 7 } });
    expect(part!.size).toBe(10);
    expect(await part!.text()).toBe('JOBFile');
    expect(await (await store.get(key, { range: { offset: 4 } }))!.text()).toBe('File/>');
    expect(await (await store.get(key, { range: { offset: 50, length: 5 } }))!.text()).toBe('');
    expect(await store.get('crew@example.com/nothing.jxl')).toBeNull();
    // A folder is not a file.
    expect(await store.get('crew@example.com/k7m2xq-main-st')).toBeNull();
  });

  it('takes streams, empty files and a file written again', async () => {
    const root = folder();
    const store = folderStore(files, root);
    await store.put('a/stream.bin', new Response('streamed').body!, { sha256: sha('streamed'), size: 8 });
    expect(readFileSync(join(root, 'a', 'stream.bin'), 'utf8')).toBe('streamed');
    await store.put('a/empty.txt', new Uint8Array(0));
    expect((await store.get('a/empty.txt'))!.size).toBe(0);
    await store.put('a/thumbnail.jpg', 'first');
    await store.put('a/thumbnail.jpg', 'second');
    expect(await (await store.get('a/thumbnail.jpg'))!.text()).toBe('second');
  });

  it('refuses bytes that are not the ones the hash names, and leaves nothing behind', async () => {
    const root = folder();
    const store = folderStore(files, root);
    await expect(store.put('a/bad.jxl', 'changed on the way', { sha256: sha('as it left') })).rejects.toThrow(/didn't arrive intact/);
    expect(existsSync(join(root, 'a'))).toBe(false);
    expect(readdirSync(join(root, '.openfieldview-incoming'))).toEqual([]);
    expect((await store.list({})).objects).toEqual([]);
  });

  it('lists by prefix, page by page, and clears up after deletes', async () => {
    const root = folder();
    const store = folderStore(files, root);
    const keys = ['a@x.io/b1-one/t1/f1.jxl', 'a@x.io/b1-one/t1/f1.jxl.points.tsv', 'a@x.io/b1-one/t2/f: 2.csv', 'a@x.io/b2-two/t1/g.kml', 'b@x.io/b3-three/t1/h.jxl', 'shared/feature-libraries/CSAC.fxl'];
    for (const key of keys) await store.put(key, key);
    expect((await store.list({})).objects.map((o) => o.key)).toEqual(keys);
    expect((await store.list({ prefix: 'a@x.io/' })).objects.map((o) => o.key)).toEqual(keys.slice(0, 4));
    expect((await store.list({ prefix: 'a@x.io/b1-one/' })).objects.map((o) => o.key)).toEqual(keys.slice(0, 3));
    // A prefix can end part of the way through a name, as in a bucket.
    expect((await store.list({ prefix: 'a@x.io/b' })).objects.map((o) => o.key)).toEqual(keys.slice(0, 4));
    expect((await store.list({ prefix: 'nobody@x.io/' })).objects).toEqual([]);

    const first = await store.list({ prefix: 'a@x.io/', limit: 3 });
    expect(first.truncated).toBe(true);
    const rest = await store.list({ prefix: 'a@x.io/', limit: 3, cursor: first.cursor });
    expect([...first.objects, ...rest.objects].map((o) => o.key)).toEqual(keys.slice(0, 4));
    expect(rest.truncated).toBe(false);

    await store.delete(keys.slice(0, 3));
    await store.delete('a@x.io/never-there/x');
    // The book's folder went with its last file. The account's other book stayed.
    expect(readdirSync(join(root, 'a@x.io'))).toEqual(['b2-two']);
    await store.delete(keys[3]);
    expect(readdirSync(root).sort()).toEqual(['.openfieldview-incoming', 'b@x.io', 'shared']);
  });

  it('makes the folder, and says what is wrong with one it cannot use', async () => {
    const root = join(folder(), 'not', 'made', 'yet');
    const about = await checkFolder(files, root);
    expect(about.path).toBe(root);
    expect(about.freeBytes).toBeGreaterThan(0);
    expect(existsSync(root)).toBe(true);

    await expect(checkFolder(files, 'files')).rejects.toThrow(/full path/);
    const file = join(folder(), 'a-file.txt');
    writeFileSync(file, 'x');
    await expect(checkFolder(files, file)).rejects.toThrow(/is a file, not a folder/);
    await expect(folderStore(files, join(file, 'under')).put('a/b', 'x')).rejects.toThrow(/not a folder|isn't there/);
  });
});

describe('after the admin changes the place', () => {
  it('reads what was uploaded before from where it is, and writes to the new place', async () => {
    const [before, now] = [folder(), folder()];
    const old = folderStore(files, before);
    await old.put('a@x.io/b1/t1/old.jxl', 'old');
    await old.put('a@x.io/b1/thumbnail.jpg', 'old picture');
    const store = layered([folderStore(files, now), old]);

    await store.put('a@x.io/b1/t2/new.jxl', 'new');
    expect(existsSync(join(now, 'a@x.io', 'b1', 't2', 'new.jxl'))).toBe(true);
    expect(existsSync(join(before, 'a@x.io', 'b1', 't2'))).toBe(false);
    expect(await (await store.get('a@x.io/b1/t1/old.jxl'))!.text()).toBe('old');
    expect(await (await store.get('a@x.io/b1/t2/new.jxl'))!.text()).toBe('new');

    // A key that is written again: the copy in the earlier place goes, so it can't come back.
    await store.put('a@x.io/b1/thumbnail.jpg', 'new picture', { replaces: true });
    expect(existsSync(join(before, 'a@x.io', 'b1', 'thumbnail.jpg'))).toBe(false);
    expect(await (await store.get('a@x.io/b1/thumbnail.jpg'))!.text()).toBe('new picture');

    await store.delete(['a@x.io/b1/t1/old.jxl', 'a@x.io/b1/t2/new.jxl']);
    expect(existsSync(join(before, 'a@x.io', 'b1', 't1'))).toBe(false);
    expect(await store.get('a@x.io/b1/t2/new.jxl')).toBeNull();
  });

  it('still works when an earlier place is gone', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = folder();
    const gone = { get: () => Promise.reject(new Error('unplugged')), put: () => Promise.reject(new Error('unplugged')), delete: () => Promise.reject(new Error('unplugged')), list: () => Promise.reject(new Error('unplugged')) };
    const store = layered([folderStore(files, now), gone]);
    await store.put('a/b.txt', 'here', { replaces: true });
    expect(await (await store.get('a/b.txt'))!.text()).toBe('here');
    expect(await store.get('a/only-in-the-old-place.txt')).toBeNull();
    await store.delete('a/b.txt');
    expect(await store.get('a/b.txt')).toBeNull();
    expect(warned).toHaveBeenCalled();
    warned.mockRestore();
  });
});
