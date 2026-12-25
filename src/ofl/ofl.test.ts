// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lookupControl, lookupFeature, parseFxl } from '../fxl';
import { GUIDES, OTHER_LIBRARIES } from './guides';
import { attributesOf, FILE_NAME, OPEN_FEATURE_LIBRARY as lib } from './index';
import { boxOf, drawLineStyle, drawSymbol } from './preview';
import { writeFxl } from './write';

const file = readFileSync(resolve(__dirname, '../../public/libraries', FILE_NAME), 'utf8');
const dupes = (names: string[]) => names.filter((n, i) => names.indexOf(n) !== i);

describe('the OpenFeatureLibrary file', () => {
  it('is what the source writes (run `npm run feature-library` after a change)', () => {
    expect(writeFxl(lib) === file).toBe(true);
  });

  it('is plain ASCII after its byte order mark, so any controller shows it right', () => {
    expect(file.charCodeAt(0)).toBe(0xfeff);
    const odd = [...file.slice(1)].filter((c) => c.charCodeAt(0) > 126);
    expect([...new Set(odd)].join('')).toBe('');
  });

  it('reads back through the app the way it was written', () => {
    const parsed = parseFxl(file, FILE_NAME);
    expect(parsed.name).toBe('OpenFeatureLibrary');
    expect(parsed.features.size).toBe(lib.features.length);
    expect(parsed.controls.size).toBe(lib.controls.length);
    expect(parsed.unknownControls.size).toBe(0);
    expect(parsed.lineStyles.size).toBe(lib.lineStyles.length);
    expect(parsed.symbols.size).toBe(lib.symbols.length);
    for (const f of lib.features) {
      const got = parsed.features.get(f.code)!;
      const layer = lib.layers.find((l) => l.name === f.layer)!;
      expect(got, f.code).toMatchObject({ kind: f.kind === 'area' ? 'polygon' : f.kind, name: f.name, description: f.name, layer: f.layer, category: layer.category, includeInSurface: f.surface === 'Ground' });
      // Colors come from the layer.
      expect(got.style.color, f.code).toBe(`#${layer.color.toLowerCase()}`);
      expect([...got.attributes.keys()], f.code).toEqual(attributesOf(f).map((a) => a.name));
      expect(got.attributes.get('Surface')!.defaultItem, f.code).toBe(f.surface);
      if (f.kind === 'point') expect(parsed.symbols.get(got.style.symbol!)!.strokes.length, f.code).toBeGreaterThan(0);
      else expect(parsed.lineStyles.has(got.style.lineStyle!), f.code).toBe(true);
    }
    // A numbered line takes its base code's definition, and control codes are told from features.
    expect(lookupFeature(parsed, 'AC12')?.code).toBe('AC');
    expect(lookupControl(parsed, 'BL')?.action).toBe('start');
    expect(lookupControl(parsed, 'C2')?.action).toBe('circleCenter');
  });

  it('keeps every line style on the line it decorates', () => {
    const parsed = parseFxl(file, FILE_NAME);
    for (const s of lib.lineStyles) {
      const got = parsed.lineStyles.get(s.name)!;
      if (s.dashes === 'solid') expect(got.base, s.name).toBe('solid');
      else if (!s.dashes.length) expect(got.base, s.name).toBe('none');
      else expect(Array.isArray(got.base), s.name).toBe(true);
      expect(got.decorations.length, s.name).toBe(s.marks.length);
    }
  });
});

describe('the OpenFeatureLibrary codes', () => {
  const controls = new Set(lib.controls.map((c) => c.code));

  it('are unique capital letters that no control code or line number can be mistaken for', () => {
    expect(dupes(lib.features.map((f) => f.code))).toEqual([]);
    expect(dupes(lib.features.map((f) => f.name))).toEqual([]);
    expect(dupes(lib.controls.map((c) => c.code))).toEqual([]);
    for (const f of lib.features) {
      expect(f.code, f.code).toMatch(/^[A-Z]{2,6}$/);
      expect(controls.has(f.code), f.code).toBe(false);
    }
  });

  it('stay inside the lengths Trimble software allows', () => {
    for (const f of lib.features) {
      expect(f.name.length, f.name).toBeLessThanOrEqual(40);
      for (const a of attributesOf(f)) {
        expect(a.name.length, `${f.code} ${a.name}`).toBeLessThanOrEqual(20);
        expect(a.about.length, `${f.code} ${a.name}`).toBeLessThanOrEqual(200);
      }
    }
    for (const c of lib.categories) expect(c.name.length, c.name).toBeLessThanOrEqual(20);
    for (const s of [...lib.lineStyles, ...lib.symbols, ...lib.layers]) expect(s.name.length, s.name).toBeLessThanOrEqual(31);
  });

  it('ask for each attribute once, with lists that have no repeats and a default that exists', () => {
    for (const f of lib.features) {
      const attrs = attributesOf(f);
      expect(dupes(attrs.map((a) => a.name)), f.code).toEqual([]);
      for (const a of attrs) {
        if (a.type !== 'list') continue;
        expect(a.items.length, `${f.code} ${a.name}`).toBeGreaterThan(1);
        expect(dupes(a.items), `${f.code} ${a.name}`).toEqual([]);
        if (a.pick !== undefined) expect(a.items[a.pick], `${f.code} ${a.name}`).toBeDefined();
      }
    }
  });

  it('never ask which surface a shot is on: every code comes with its own, stored without a prompt', () => {
    for (const f of lib.features) {
      const attrs = attributesOf(f);
      // The feature's own attributes come first; the two that are already filled in come last.
      expect(attrs.slice(0, f.attrs.length), f.code).toEqual(f.attrs);
      expect(attrs.slice(f.attrs.length).map((a) => a.name), f.code).toEqual(['Note', 'Photo', 'Surface', 'Use elevation']);
      // Trimble Access prompts only for a required attribute that has no value, so both need a default.
      for (const name of ['Surface', 'Use elevation']) {
        const a = attrs.find((x) => x.name === name)!;
        expect(a.type === 'list' && a.required && a.pick !== undefined, `${f.code} ${name}`).toBe(true);
      }
    }
    const surfaceOf = (code: string) => lib.features.find((f) => f.code === code)!.surface;
    // What normally sits on the ground is Ground, what is on a bridge deck is Deck, and what stands above or below the ground is in no surface.
    for (const code of ['GND', 'BRK', 'TOE', 'AC', 'ACB', 'PCC', 'PCB', 'TC', 'GFL', 'SW', 'STR', 'FL', 'GR', 'CBR', 'WLB']) expect(surfaceOf(code), code).toBe('Ground');
    for (const code of ['BDK', 'BDS', 'BJT', 'BRL', 'SCP']) expect(surfaceOf(code), code).toBe('Deck');
    for (const code of ['CP', 'FND', 'SET', 'FNC', 'FPT', 'TRD', 'SMH', 'DMH', 'WV', 'WM', 'INL', 'PBX', 'FH', 'PP', 'SGN', 'BLD', 'WLT', 'UE', 'OHE']) expect(surfaceOf(code), code).toBe('None');
  });

  it('keep asphalt and concrete apart by code, layer and line style, never by an attribute', () => {
    const feature = (code: string) => lib.features.find((f) => f.code === code)!;
    for (const code of ['AC', 'ACB', 'ACP', 'ACA']) expect(feature(code).layer, code).toBe('Asphalt');
    for (const code of ['PCC', 'PCB', 'PCP', 'PCA']) expect(feature(code).layer, code).toBe('Concrete');
    expect(feature('AC').style).not.toBe(feature('PCC').style);
    expect(feature('ACB').style).not.toBe(feature('PCB').style);
    const layer = (name: string) => lib.layers.find((l) => l.name === name)!;
    expect(new Set([layer('Asphalt').color, layer('Concrete').color, layer('Pavement').color]).size).toBe(3);
    // None of the asphalt or concrete codes asks for a material, and the codes for other paving do not offer those two.
    for (const code of ['AC', 'ACB', 'ACP', 'ACA', 'PCC', 'PCB', 'PCP', 'PCA']) expect(feature(code).attrs.map((a) => a.name), code).not.toContain('Material');
    for (const code of ['EP', 'PBK', 'PVS', 'PAVA', 'DWY', 'ES']) {
      const material = feature(code).attrs.find((a) => a.name === 'Material')!;
      expect(material.type === 'list' && material.items.some((m) => /^(asphalt|concrete)$/i.test(m)), code).toBe(false);
    }
  });

  it('point to layers, symbols and line styles that exist, and leave none unused', () => {
    const layers = new Set(lib.layers.map((l) => l.name));
    const categories = new Set(lib.categories.map((c) => c.name));
    const symbols = new Set(lib.symbols.map((s) => s.name));
    const styles = new Set(lib.lineStyles.map((s) => s.name));
    expect(dupes([...lib.symbols.map((s) => s.name)])).toEqual([]);
    expect(dupes([...lib.lineStyles.map((s) => s.name)])).toEqual([]);
    expect(dupes([...lib.layers.map((l) => l.name)])).toEqual([]);
    for (const l of lib.layers) expect(categories.has(l.category), l.name).toBe(true);
    for (const f of lib.features) {
      expect(layers.has(f.layer), `${f.code} layer ${f.layer}`).toBe(true);
      expect((f.kind === 'point' ? symbols : styles).has(f.style), `${f.code} style ${f.style}`).toBe(true);
      expect(f.note, f.code).toMatch(/^[A-Z].*\.$/);
    }
    const used = new Set(lib.features.map((f) => `${f.kind === 'point' ? 'symbol' : 'style'}:${f.style}`));
    expect(lib.symbols.map((s) => s.name).filter((n) => !used.has(`symbol:${n}`))).toEqual([]);
    expect(lib.lineStyles.map((s) => s.name).filter((n) => !used.has(`style:${n}`))).toEqual([]);
    const usedLayers = new Set(lib.features.map((f) => f.layer));
    expect(lib.layers.map((l) => l.name).filter((n) => !usedLayers.has(n) && n !== 'Line Points')).toEqual([]);
  });

  it('draws every symbol inside its box and every line style inside one repeat', () => {
    for (const s of lib.symbols) {
      const box = boxOf(s.prims);
      expect(Math.max(-box.minX, -box.minY, box.maxX, box.maxY), s.name).toBeLessThanOrEqual(0.56);
      expect(Math.max(box.maxX - box.minX, box.maxY - box.minY), s.name).toBeGreaterThan(0.3);
    }
    for (const s of lib.lineStyles) {
      if (s.dashes === 'solid') continue;
      let at = 0;
      for (const [from, to] of s.dashes) {
        expect(from, s.name).toBeGreaterThanOrEqual(at);
        expect(to, s.name).toBeGreaterThan(from);
        at = to;
      }
      expect(at, s.name).toBeLessThanOrEqual(s.period);
      // Marks stay near the line they ride on.
      if (s.marks.length) {
        const box = boxOf(s.marks);
        expect(Math.max(-box.minY, box.maxY), s.name).toBeLessThanOrEqual(2);
      }
    }
  });

  it('turns them into pictures for the reference page', () => {
    for (const s of lib.symbols) expect(drawSymbol(s).path + drawSymbol(s).letters.map((l) => l.text).join(''), s.name).not.toBe('');
    for (const s of lib.lineStyles) expect(drawLineStyle(s, 40).path, s.name).toMatch(/^M[-\d. ]+[LA]/);
    // A quarter circle from the east point round to the north, drawn with y down.
    expect(drawSymbol({ name: 'q', prims: [{ kind: 'arc', x: 0, y: 0, radius: 0.5, start: 0, delta: 90 }] }).path).toBe('M0.5 0A0.5 0.5 0 0 0 0 -0.5');
    expect(boxOf([{ kind: 'arc', x: 0, y: 0, radius: 0.5, start: 0, delta: 90 }])).toMatchObject({ minX: expect.closeTo(0), maxX: 0.5, minY: 0, maxY: 0.5 });
  });
});

describe('the guides on the reference page', () => {
  it('name only codes the library has, each once in a guide', () => {
    const codes = new Set(lib.features.map((f) => f.code));
    expect(dupes(GUIDES.map((g) => g.id))).toEqual([]);
    for (const g of GUIDES) {
      const named = g.groups.flatMap((group) => group.codes);
      expect(named.filter((c) => !codes.has(c)), g.title).toEqual([]);
      expect(dupes(named), g.title).toEqual([]);
    }
  });

  it('between them reach into every category', () => {
    const reached = new Set(GUIDES.flatMap((g) => g.groups.flatMap((group) => group.codes)).map((code) => lib.layers.find((l) => l.name === lib.features.find((f) => f.code === code)!.layer)!.category));
    expect(lib.categories.map((c) => c.name).filter((c) => !reached.has(c) && c !== 'General')).toEqual([]);
  });

  it('link to other libraries and never carry them', () => {
    for (const l of OTHER_LIBRARIES) for (const url of [l.page, l.file]) if (url) expect(url, l.name).toMatch(/^https:\/\//);
  });
});
