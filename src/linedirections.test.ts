import { describe, expect, it, vi } from 'vitest';
import { BOOK_DIRECTIONS, initDirections, isDirectionsFile, measured, parseDirections, serializeDirections, toggled, type DirectionsKeeping } from './linedirections';

describe('the file of line directions', () => {
  it('is known by its name', () => {
    expect(isDirectionsFile(BOOK_DIRECTIONS)).toBe(true);
    expect(isDirectionsFile('line directions.JSON')).toBe(true);
    expect(isDirectionsFile('Sketch.sketch.json')).toBe(false);
    expect(isDirectionsFile('package.json')).toBe(false);
  });

  it('reads back what it wrote, sorted, without empty files', () => {
    const text = serializeDirections({ files: { 'Topo.jxl': ['GR1@1012', 'EP@9'], 'Empty.jxl': [] } }, { saved: '2026-12-22T17:00:00.000Z' });
    expect(JSON.parse(text)).toMatchObject({ format: 'openfieldview-line-directions', version: 1, saved: '2026-12-22T17:00:00.000Z', files: { 'Topo.jxl': ['EP@9', 'GR1@1012'] } });
    expect(parseDirections(text)).toEqual({ files: { 'Topo.jxl': ['EP@9', 'GR1@1012'] } });
  });

  it('refuses a file that is something else', () => {
    expect(() => parseDirections('{"features": []}')).toThrow("isn't a file of line directions");
    expect(() => parseDirections('not json')).toThrow("isn't a file of line directions");
    // Anything odd in a list is left out.
    expect(parseDirections('{"format":"openfieldview-line-directions","files":{"a.jxl":["x@1",3,"","x@1"],"b.jxl":"no"}}')).toEqual({ files: { 'a.jxl': ['x@1'] } });
  });

  it('turns lines round, and back', () => {
    const one = toggled({ files: {} }, [
      { file: 'a.jxl', key: 'GR@1' },
      { file: 'b.jxl', key: 'VEG@5' },
    ]);
    expect(one).toEqual({ files: { 'a.jxl': ['GR@1'], 'b.jxl': ['VEG@5'] } });
    // Reversing all again puts back the ones that were reversed and turns the rest.
    expect(toggled(one, [{ file: 'a.jxl', key: 'GR@1' }, { file: 'a.jxl', key: 'GR@9' }])).toEqual({ files: { 'a.jxl': ['GR@9'], 'b.jxl': ['VEG@5'] } });
    expect(measured(one, [{ file: 'b.jxl', key: 'VEG@5' }])).toEqual({ files: { 'a.jxl': ['GR@1'] } });
  });
});

/** A page's directions, with its device's preferences in a map. */
function page(prefs = new Map<string, string>()) {
  const changed = vi.fn();
  const d = initDirections({ readPref: (k) => prefs.get(k) ?? null, writePref: (k, v) => void (v ? prefs.set(k, v) : prefs.delete(k)), changed, kept: () => {} });
  return { d, prefs, changed };
}
const GR = { file: 'Topo.jxl', key: 'GR@1' };

describe('the directions on a page', () => {
  it('in a field book, the owner saves them into it as a new version of its file', async () => {
    const saves: File[] = [];
    const how: DirectionsKeeping = { editable: true, save: async (f) => void saves.push(f) };
    const { d, prefs, changed } = page();
    d.open('book.abc123', how);
    d.setSaved(undefined);
    d.toggle([GR]);
    expect([...d.reversedIn('Topo.jxl')]).toEqual(['GR@1']);
    expect(d.dirty()).toBe(true);
    expect(changed).toHaveBeenCalled();
    // Kept on the device until it is saved.
    expect(prefs.get('directions.book.abc123')).toContain('GR@1');
    expect(await d.save()).toBeUndefined();
    expect(saves[0].name).toBe('Line directions.json');
    expect(parseDirections(await saves[0].text())).toEqual({ files: { 'Topo.jxl': ['GR@1'] } });
    expect(d.dirty()).toBe(false);
    expect(prefs.has('directions.book.abc123')).toBe(false);
  });

  it("brings back the owner's unsaved changes, and keeps them over the book's file until they're saved or dropped", () => {
    const prefs = new Map([['directions.book.abc123', serializeDirections({ files: { 'Topo.jxl': ['GR@1', 'EP@3'] } })]]);
    const { d } = page(prefs);
    d.open('book.abc123', { editable: true, save: async () => {} });
    d.setSaved({ files: { 'Topo.jxl': ['GR@1'] } });
    expect(d.dirty()).toBe(true);
    expect([...d.reversedIn('Topo.jxl')].sort()).toEqual(['EP@3', 'GR@1']);
    d.discard();
    expect([...d.reversedIn('Topo.jxl')]).toEqual(['GR@1']);
    expect(d.dirty()).toBe(false);
    expect(prefs.has('directions.book.abc123')).toBe(false);
  });

  it('says why they were not saved, and keeps them', async () => {
    const { d, prefs } = page();
    d.open('book.abc123', { editable: true, save: async () => Promise.reject(new Error('No connection.')) });
    d.toggle([GR]);
    expect(await d.save()).toBe("They weren't saved: No connection. They're still kept on this device.");
    expect(d.dirty()).toBe(true);
    expect(prefs.get('directions.book.abc123')).toContain('GR@1');
  });

  it("someone else's changes to a field book last the visit, over the owner's", () => {
    const { d, prefs } = page();
    d.open('book.abc123', { editable: true });
    d.setSaved({ files: { 'Topo.jxl': ['EP@3'] } });
    expect(d.keptBy()).toBe('visit');
    d.toggle([GR]);
    expect([...d.reversedIn('Topo.jxl')].sort()).toEqual(['EP@3', 'GR@1']);
    expect(d.dirty()).toBe(true);
    expect(prefs.size).toBe(0);
  });

  it('an earlier day shows what the book had, and nothing can be changed', () => {
    const prefs = new Map([['directions.book.abc123', serializeDirections({ files: { 'Topo.jxl': ['EP@3'] } })]]);
    const { d } = page(prefs);
    d.open('book.abc123', { editable: false });
    d.setSaved({ files: { 'Topo.jxl': ['GR@1'] } });
    expect([...d.reversedIn('Topo.jxl')]).toEqual(['GR@1']);
    d.toggle([{ file: 'Topo.jxl', key: 'X@1' }]);
    expect([...d.reversedIn('Topo.jxl')]).toEqual(['GR@1']);
  });

  it('the viewer keeps them on the device, and takes in a file of them dropped on the page', () => {
    const { d, prefs } = page();
    d.open('viewer', { editable: true, device: true });
    d.toggle([GR]);
    expect(prefs.get('directions.viewer')).toContain('GR@1');
    const again = page(prefs).d;
    again.open('viewer', { editable: true, device: true });
    expect([...again.reversedIn('Topo.jxl')]).toEqual(['GR@1']);
    again.importFile({ files: { 'Other.jxl': ['VEG@2'] } });
    expect([...again.reversedIn('Other.jxl')]).toEqual(['VEG@2']);
    again.putBack([GR]);
    expect(again.reversedIn('Topo.jxl').size).toBe(0);
  });
});
