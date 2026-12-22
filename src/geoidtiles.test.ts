// The geoid models the site serves (public/geoid/), read straight from the
// repository. The heights at grid nodes are NOAA's and NRCan's own, read from
// their files (NRCan's through PROJ); scripts/geoids.mjs --check compares
// every node.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeTile, geoidFamily, ServedGeoid, servedGeoid, servedModels, withTiles, type GeoidFetch } from './geoidtiles';

const fetched: string[] = [];
const fromRepo: GeoidFetch = async (path) => {
  fetched.push(path);
  try {
    return new Uint8Array(readFileSync(join(__dirname, '..', 'public', 'geoid', path)));
  } catch {
    return undefined;
  }
};

/** A height, once its tiles are fetched. */
async function heightAt(name: string, lat: number, lon: number, get: GeoidFetch = fromRepo) {
  const g = (await servedGeoid(name, get))!;
  return { geoid: g, height: await withTiles(g, () => g.height(lat, lon)) };
}

describe('geoidFamily', () => {
  it("knows a model by Trimble's file name or by its own name, whatever the region", () => {
    for (const name of ['g18us', 'G18US.GGF', 'GEOID18 (Conus)', 'GEOID18 (Conus) Fixed', 'g2018u0', 'g2018p0', 'Geoid 18']) expect(geoidFamily(name)).toBe('GEOID18');
    for (const name of ['g12bus', 'G12BAK', 'GEOID12B (Alaska)', 'g2012bh0']) expect(geoidFamily(name)).toBe('GEOID12B');
    for (const name of ['CGG2013a', 'cgg2013an83', 'CGG2013']) expect(geoidFamily(name)).toBe('CGG2013a');
    expect(geoidFamily('HTv2.0')).toBe('HTv2.0 (2010)');
    expect(geoidFamily('HT2_2010v70')).toBe('HTv2.0 (2010)');
    expect(geoidFamily('HTv2.0 (epoch 1997)')).toBe('HTv2.0 (1997)');
    expect(geoidFamily('ca_nrc_HT2_2002v70')).toBe('HTv2.0 (2002)');
  });

  it("doesn't take one model for another", () => {
    for (const name of ['g12aus', 'GEOID12A', 'geoid09', 'g2003', 'EGM96', 'egm2008-1', 'plane', 'mygeoid18x']) expect(geoidFamily(name)).toBeUndefined();
  });
});

describe('served geoid models', () => {
  it('lists every model with where it came from', async () => {
    const models = await servedModels(fromRepo);
    expect(models.map((m) => m.id)).toEqual(['g2018u0', 'g2018p0', 'g2012bu0', 'g2012ba0', 'g2012bh0', 'g2012bg0', 'g2012bs0', 'g2012bp0', 'cgg2013an83', 'ht2_2010', 'ht2_2002', 'ht2_1997']);
    for (const m of models) {
      expect(m.source).toMatch(/^https:\/\//);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.license).toMatch(/Public domain|Open Government Licence - Canada/);
    }
  });

  it("gives NOAA's GEOID18 heights at its grid nodes, within its own 0.1 mm rounding", async () => {
    // From NGS's g2018u0.bin (big-endian, the one never affected by the 2019 bad cells).
    expect((await heightAt('g18us', 38, -122)).height).toBeCloseTo(-32.0507927, 4);
    expect((await heightAt('g18us', 37.9, -121.95)).height).toBeCloseTo(-31.7637215, 4);
    expect((await heightAt('GEOID12B', 38, -122)).height).toBeCloseTo(-32.0493011, 4);
  });

  it("gives NRCan's heights at their nodes", async () => {
    // Nodes of CGG2013a and HTv2.0 near Ottawa, as PROJ reads NRCan's grids.
    expect((await heightAt('CGG2013a', 45.416666666666664, -75.71666666666665)).height).toBeCloseTo(-32.608, 4);
    expect((await heightAt('HTv2.0', 45.416666666666664, -75.41666666666666)).height).toBeCloseTo(-32.435, 4);
    expect((await heightAt('HT2_1997', 45.416666666666664, -75.41666666666666)).height).toBeCloseTo(-32.465, 4);
  });

  it('interpolates between nodes the way Trimble Access does (a quadratic through three)', async () => {
    const { geoid, height } = await heightAt('g18us', 37.905, -121.955);
    // The same quadratic through the nine nodes around, from their heights.
    const q = (a: number, b: number, c: number, t: number) => b + (t * (c - a)) / 2 + (t * t * (a - 2 * b + c)) / 2;
    const node = (lat: number, lon: number) => geoid.height(lat, lon)!;
    const step = 1 / 60;
    const row = (lat: number) => q(node(lat, -121.95 - step), node(lat, -121.95), node(lat, -121.95 + step), -0.3);
    expect(height).toBeCloseTo(q(row(37.9 - step), row(37.9), row(37.9 + step), 0.3), 9);
  });

  it('picks the region of the model from where the point is, and names it', async () => {
    const { geoid, height } = await heightAt('g18us', 18.4, -66.1);
    expect(height).toBeCloseTo(-41.7613869, 4);
    expect(geoid.name).toBe('GEOID18 (Puerto Rico and Virgin Islands)');
    // Alaska crosses 180°: from either side.
    expect((await heightAt('g12bak', 61.2, -149.9)).height).toBeCloseTo(6.5718002, 4);
    expect((await heightAt('g12bak', 52, 178)).height).toBeCloseTo(4.0723, 4);
    expect((await heightAt('g12bak', 52, -182)).height).toBeCloseTo(4.0723, 4);
  });

  it('fetches only the tiles around the point, and once', async () => {
    const g = (await servedGeoid('g18us', fromRepo))!;
    fetched.length = 0;
    // Tiles are 2° here, from 24°N: on 30°N a point needs nodes from the tiles either side.
    await withTiles(g, () => [g.height(30, -100.5), g.height(30.01, -100.49)]);
    expect(fetched.sort()).toEqual(['g2018u0/2-14.bin', 'g2018u0/3-14.bin']);
    fetched.length = 0;
    const again = (await servedGeoid('g18us', fromRepo))!;
    expect(await withTiles(again, () => again.height(30.01, -100.49))).toBeDefined();
    expect(fetched).toEqual([]);
  });

  it('has no height outside the model, or where NRCan has none, without fetching anything', async () => {
    expect((await heightAt('g18us', 10, -122)).height).toBeUndefined();
    const ht2 = (await servedModels(fromRepo)).find((m) => m.id === 'ht2_2010')!;
    const ti = ht2.tiles!.findIndex((line) => line.includes('0'));
    const tj = ht2.tiles![ti].indexOf('0');
    const lat = ht2.south + (ti + 0.5) * ht2.tile * ht2.dLat;
    const lon = ht2.west + (tj + 0.5) * ht2.tile * ht2.dLon;
    fetched.length = 0;
    expect((await heightAt('HTv2.0', lat, lon)).height).toBeUndefined();
    expect(fetched).toEqual([]);
  });

  it('says so when a tile could not be fetched', async () => {
    const offline: GeoidFetch = async (path) => (path === 'models.json' ? fromRepo(path) : undefined);
    const { geoid, height } = await heightAt('g18us', 41, -105, offline);
    expect(height).toBeUndefined();
    expect((geoid as ServedGeoid).failed.size).toBe(1);
  });

  it('reads a tile that a server has already unzipped, and refuses anything else', async () => {
    const zipped = (await fromRepo('g2018p0/0-0.bin'))!;
    const { gunzipSync } = await import('node:zlib');
    const a = await decodeTile(zipped);
    const b = await decodeTile(new Uint8Array(gunzipSync(zipped)));
    expect(a.rows).toBe(121);
    expect(b.heights).toEqual(a.heights);
    // The app shell, which a missing file gets.
    await expect(decodeTile(new TextEncoder().encode('<!doctype html><html></html>'))).rejects.toThrow('Not a geoid tile');
  });
});
