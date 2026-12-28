import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SharedLibrary } from './api';
import { FILE_NAME } from './ofl';
import { BUILT_IN, builtInText, findLibrary, libraryChoices, listShared, sharedText } from './sharedlibraries';

const shared = (name: string, sha256 = 'ab'.repeat(32)): SharedLibrary => ({ name, size: 10, sha256, features: 3, updatedAt: '2026-12-20T00:00:00.000Z' });
const SITE = [shared('Agency 2026.09'), shared('Global')];

afterEach(() => vi.unstubAllGlobals());

describe('findLibrary', () => {
  it("prefers the person's own copy, then the site's, whatever the capitals", () => {
    expect(findLibrary('agency 2026.09', [], SITE)).toEqual({ name: 'Agency 2026.09', shared: SITE[0] });
    expect(findLibrary('AGENCY 2026.09', ['agency 2026.09'], SITE)).toEqual({ name: 'agency 2026.09' });
    expect(findLibrary('Mine', ['Mine'], SITE)).toEqual({ name: 'Mine' });
    expect(findLibrary('Nowhere', ['Mine'], SITE)).toBeUndefined();
  });

  it('finds the built-in library with nothing added, unless the person or the site keeps one by that name', () => {
    expect(findLibrary('openfeaturelibrary', [], [])).toEqual({ name: 'OpenFeatureLibrary', builtIn: true });
    expect(findLibrary('OpenFeatureLibrary', ['OpenFeatureLibrary'], SITE)).toEqual({ name: 'OpenFeatureLibrary' });
    const sites = shared('OpenFeatureLibrary');
    expect(findLibrary('OpenFeatureLibrary', [], [sites])).toEqual({ name: 'OpenFeatureLibrary', shared: sites });
  });
});

describe('the built-in library', () => {
  it('is the file the library source writes, under the name a job coded with it records', () => {
    expect(`${BUILT_IN.name}.fxl`).toBe(FILE_NAME);
    expect(BUILT_IN.file).toBe(`libraries/${FILE_NAME}`);
    expect(existsSync(resolve(__dirname, '../public', BUILT_IN.file))).toBe(true);
  });

  it('is fetched from the site like any page', async () => {
    const fetched = vi.fn(async (_url: string) => new Response('<FeatureCodingDefinitions/>'));
    vi.stubGlobal('fetch', fetched);
    expect(await builtInText()).toBe('<FeatureCodingDefinitions/>');
    expect(fetched.mock.calls[0][0]).toBe('/libraries/OpenFeatureLibrary.fxl');
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    await expect(builtInText()).rejects.toThrow('connection');
  });
});

describe('libraryChoices', () => {
  it('lists each library once, A to Z, and says which are the site\'s', () => {
    expect(libraryChoices(['Mine', 'global'], SITE)).toEqual([
      { name: 'Agency 2026.09', shared: true },
      { name: 'global', shared: false },
      { name: 'Mine', shared: false },
      { name: 'OpenFeatureLibrary', shared: false, builtIn: true },
    ]);
  });

  it('always offers the built-in library, once', () => {
    expect(libraryChoices([], [])).toEqual([{ name: 'OpenFeatureLibrary', shared: false, builtIn: true }]);
    expect(libraryChoices(['openfeaturelibrary'], [])).toEqual([{ name: 'openfeaturelibrary', shared: false }]);
    expect(libraryChoices([], [], 'OpenFeatureLibrary')).toHaveLength(1);
  });

  it('always offers the library in use', () => {
    expect(libraryChoices([], SITE, 'Opened once').map((c) => c.name)).toEqual(['Agency 2026.09', 'Global', 'Opened once', 'OpenFeatureLibrary']);
    expect(libraryChoices([], SITE, 'global')).toHaveLength(3);
  });
});

describe('listShared', () => {
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it("lists the site's libraries", async () => {
    vi.stubGlobal('fetch', answer(200, { libraries: SITE }));
    expect(await listShared()).toEqual(SITE);
  });

  it('is empty when there is no site to ask', async () => {
    vi.stubGlobal('fetch', answer(503, { error: 'This copy of OpenFieldView has no database.', noStorage: true }));
    expect(await listShared()).toEqual([]);
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    expect(await listShared()).toEqual([]);
    // The app shell answering in place of an API.
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html>', { status: 200 })));
    expect(await listShared()).toEqual([]);
  });
});

describe('sharedText', () => {
  it('asks for the version it was told about', async () => {
    const fetched = vi.fn(async (_url: string) => new Response('<FeatureCodingDefinitions/>'));
    vi.stubGlobal('fetch', fetched);
    expect(await sharedText(shared('Agency 2026.09', '0123456789abcdef'.repeat(4)))).toBe('<FeatureCodingDefinitions/>');
    expect(fetched.mock.calls[0][0]).toBe('/api/libraries/Agency%202026.09?v=0123456789abcdef');
  });

  it('says why a library could not be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    await expect(sharedText(SITE[0])).rejects.toThrow('removed');
  });
});
