import { describe, expect, it } from 'vitest';
import { fileFacts, issueLink, pageName, sizeWords, withoutName } from './reportfacts';

const bytes = (...b: number[]) => Uint8Array.from(b);
const text = (s: string) => new TextEncoder().encode(s);

describe('what a problem report says about a file', () => {
  it('is its type, its size and how it starts, never its name', () => {
    // A drawing: the format's own name is at the start.
    expect(fileFacts('12-345 Main St.DWG', 1_258_291, bytes(0x41, 0x43, 0x31, 0x30, 0x33, 0x32, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0))).toBe(
      '.dwg, 1.2 MB, starts with 41 43 31 30 33 32 00 00 00 00 00 03 00 00 00 00 (AC1032)',
    );
    // A zip: two letters are not a name worth giving.
    expect(fileFacts('photos.kmz', 2048, bytes(0x50, 0x4b, 3, 4, 20, 0))).toBe('.kmz, 2 KB, starts with 50 4b 03 04 14 00');
    // A text file's first bytes are somebody's point and its coordinates.
    expect(fileFacts('topo.csv', 900, text('101,2000100.25,6'))).toBe('.csv, 1 KB, text');
    expect(fileFacts('notes.txt', 900, text('Café near gate'))).toBe('.txt, 1 KB, text');
    expect(fileFacts('utf16.csv', 900, bytes(0xff, 0xfe, 0x31, 0, 0x30, 0, 0x31, 0))).toBe('.csv, 1 KB, text');
    expect(fileFacts('README', 10)).toBe('no extension, 1 KB');
    expect(fileFacts('odd.name with spaces', 10, new Uint8Array())).toBe('no extension, 1 KB');
    expect(sizeWords(50 * 1024 * 1024)).toBe('50.0 MB');
  });

  it("takes the file's name out of what the app said", () => {
    expect(withoutName('12-345 Main St.gsi: Expected a <JOBFile> root element.', '12-345 Main St.gsi')).toBe('the file: Expected a <JOBFile> root element.');
    // With and without its extension, whatever the capitals.
    expect(withoutName('“12-345 MAIN ST” has no COGO points.\n  Try 12-345 Main St.dwg again.', '12-345 Main St.dwg')).toBe('“the file” has no COGO points. Try the file again.');
    // A name too short to be told from a word is left.
    expect(withoutName('a.b is not a job', 'a.b')).toBe('the file is not a job');
    expect(withoutName('It is a job', 'a.job')).toBe('It is a job');
    expect(withoutName('Nothing to hide here.')).toBe('Nothing to hide here.');
    // Characters that mean something in a pattern are just characters.
    expect(withoutName('job (1).jxl failed', 'job (1).jxl')).toBe('the file failed');
  });

  it('says where in the app, not which field book', () => {
    expect(pageName('/b/k3x9wq/2026-03-14')).toBe('a field book');
    expect(pageName('/viewer')).toBe('the viewer');
    expect(pageName('/account')).toBe('the account page');
    expect(pageName('/')).toBe('the start page');
    expect(pageName('/weird-PATH/x')).toBe('the start page');
  });

  it('writes the same report as a link to GitHub for someone with an account', () => {
    const link = new URL(issueLink({ kind: 'file', said: "Can't open it.\nSecond line.", seen: 'the file: not a job.', facts: [['File', '.gsi, 1 KB, text']] }));
    expect(`${link.origin}${link.pathname}`).toBe('https://github.com/hallahan/OpenFieldView/issues/new');
    expect(link.searchParams.get('title')).toBe("Can't open it.");
    expect(link.searchParams.get('body')).toBe("Can't open it.\nSecond line.\n\nWhat the app said:\n\n    the file: not a job.\n\n- File: .gsi, 1 KB, text");
    // With nothing typed, the app's words make the title.
    expect(new URL(issueLink({ kind: 'other', said: '', seen: 'The map is blank.', facts: [] })).searchParams.get('title')).toBe('The map is blank.');
  });
});
