import { describe, expect, it } from 'vitest';
import { isOle, readOle } from './ole';
import { writeOle } from './fixtures/ole';

const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff);

describe('compound files', () => {
  it('gives every stream by its path, large and small', () => {
    const streams = { '/Top': bytes(100, 1), '/Folder/#0/Big': bytes(70_000, 2), '/Folder/#0/Small': bytes(65, 3), '/Folder/Empty': new Uint8Array(0) };
    const file = writeOle(streams);
    expect(isOle(file)).toBe(true);
    const read = readOle(file);
    expect(read.map((s) => s.path).sort()).toEqual(Object.keys(streams).sort());
    for (const s of read) expect(s.bytes()).toEqual(streams[s.path as keyof typeof streams]);
  });

  it('refuses anything else', () => {
    expect(isOle(bytes(1000, 5))).toBe(false);
    expect(() => readOle(bytes(1000, 5))).toThrow(/compound file/);
  });
});
