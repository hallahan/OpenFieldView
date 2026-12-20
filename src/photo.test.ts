import { describe, expect, it } from 'vitest';
import { carryMetadata, headerSegments, isJpeg, uprightExif } from './photo';

const segment = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** A little-endian EXIF block with a camera make, an orientation and one more tag. */
function exif(orientation: number, little = true): number[] {
  const u16 = (n: number) => (little ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff]);
  const u32 = (n: number) => (little ? [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24] : [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
  const entry = (tag: number, type: number, count: number, value: number[]) => [...u16(tag), ...u16(type), ...u32(count), ...value, ...Array(4 - value.length).fill(0)];
  const tiff = [
    ...(little ? ascii('II') : ascii('MM')),
    ...u16(42),
    ...u32(8),
    ...u16(3),
    ...entry(0x010f, 2, 4, ascii('TSC\0')),
    ...entry(0x0112, 3, 1, u16(orientation)),
    ...entry(0x0128, 3, 1, u16(2)),
    ...u32(0),
  ];
  return segment(0xe1, [...ascii('Exif\0\0'), ...tiff]);
}

const xmp = segment(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/\0'), ...ascii('<x:xmpmeta/>')]);
const jfif = segment(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const table = segment(0xdb, [0, 1, 2, 3]);
const scan = [0xff, 0xda, 0, 2, 9, 9, 9, 0xff, 0xd9];
const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat()]);

describe('keeping camera data in a shrunk photo', () => {
  it('reads the segments ahead of the picture', () => {
    const j = jpeg(jfif, exif(6), table, scan);
    expect(isJpeg(j)).toBe(true);
    expect(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(headerSegments(j).map((s) => s.marker)).toEqual([0xe0, 0xe1, 0xdb]);
    // A segment that runs off the end stops the walk instead of throwing.
    expect(headerSegments(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2])).length).toBe(0);
  });

  it('copies EXIF and XMP across, EXIF first', () => {
    const original = jpeg(jfif, exif(1), xmp, table, scan);
    const redrawn = jpeg(jfif, table, [0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9]);
    const out = carryMetadata(original, redrawn);
    expect(headerSegments(out).map((s) => s.marker)).toEqual([0xe1, 0xe1, 0xe0, 0xdb]);
    expect([...headerSegments(out)[0].bytes]).toEqual(exif(1));
    expect([...headerSegments(out)[1].bytes]).toEqual(xmp);
    // The new picture's own data is untouched.
    expect([...out.slice(-8)]).toEqual([0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9]);
    expect(out.length).toBe(redrawn.length + exif(1).length + xmp.length);
  });

  it('marks the photo upright, since the pixels have been turned', () => {
    for (const little of [true, false]) {
      const out = carryMetadata(jpeg(exif(6, little), scan), jpeg(jfif, scan));
      expect([...headerSegments(out)[0].bytes]).toEqual(exif(1, little));
    }
    // The original's bytes are left as they were.
    const original = jpeg(exif(6), scan);
    carryMetadata(original, jpeg(scan));
    expect([...original]).toEqual([...jpeg(exif(6), scan)]);
  });

  it('leaves a photo with no camera data, or one it cannot read, alone', () => {
    const redrawn = jpeg(jfif, scan);
    expect(carryMetadata(jpeg(jfif, scan), redrawn)).toBe(redrawn);
    expect(carryMetadata(new Uint8Array([1, 2, 3]), redrawn)).toBe(redrawn);
    expect(uprightExif(new Uint8Array(segment(0xe1, [...ascii('Exif\0\0'), ...ascii('XX'), 0, 0, 0, 0, 0, 0])))).toBe(false);
    expect(uprightExif(new Uint8Array([0xff, 0xe1, 0, 4, 1, 2]))).toBe(false);
  });
});
