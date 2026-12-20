import { describe, expect, it } from 'vitest';
import { crc32, isZip, readZip, writeZip, zipPath } from './zip';

const bytes = (text: string) => new TextEncoder().encode(text);
const blob = (text: string) => new Blob([text]);

describe('writing a zip', () => {
  it('has the checksum every zip tool expects', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
    // Carried on over a second piece, it is the checksum of the whole.
    expect(crc32(bytes('6789'), crc32(bytes('12345')))).toBe(0xcbf43926);
  });

  it('makes an archive its own reader takes apart again', async () => {
    const long = 'A line of a job file that says much the same as the last one did.\n'.repeat(400);
    const photo = new Uint8Array(3000).map((_, i) => (i * 7919) % 251);
    const zip = await writeZip(
      [
        { name: 'Walnut Creek/2026-12-19/Topo.jxl', data: blob(long), modified: new Date(2026, 11, 19, 14, 30, 8) },
        { name: 'Walnut Creek/2026-12-19/IMG_0001.jpg', data: new Blob([photo]) },
        { name: 'Walnut Creek/2026-12-20/Área Ünïcode ✓.csv', data: blob('1,2,3\n') },
        { name: 'Walnut Creek/empty.txt', data: new Blob([]) },
      ],
      { compress: (name) => !/\.jpg$/.test(name) },
    );
    expect(zip.type).toBe('application/zip');
    const raw = new Uint8Array(await zip.arrayBuffer());
    expect(isZip(raw)).toBe(true);
    const entries = readZip(raw);
    expect(entries.map((e) => e.name)).toEqual(['Walnut Creek/2026-12-19/Topo.jxl', 'Walnut Creek/2026-12-19/IMG_0001.jpg', 'Walnut Creek/2026-12-20/Área Ünïcode ✓.csv', 'Walnut Creek/empty.txt']);
    expect(new TextDecoder().decode(await entries[0].read())).toBe(long);
    expect(await entries[1].read()).toEqual(photo);
    expect(new TextDecoder().decode(await entries[2].read())).toBe('1,2,3\n');
    expect((await entries[3].read()).length).toBe(0);
    // Text that repeats is packed; the photo, which wouldn't pack, is not.
    expect(raw.length).toBeLessThan(long.length / 4 + photo.length + 1000);
  });

  it('records each file as a zip must: method, sizes, checksum and date', async () => {
    const text = 'northing,easting\n'.repeat(50);
    const zip = new Uint8Array(await (await writeZip([{ name: 'a/points.csv', data: blob(text), modified: new Date(2026, 11, 20, 9, 15, 42) }], { compress: () => true })).arrayBuffer());
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // UTF-8 names, deflated.
    expect(view.getUint16(6, true)).toBe(0x0800);
    expect(view.getUint16(8, true)).toBe(8);
    // 09:15:42 on 20 December 2026, to two seconds.
    expect(view.getUint16(10, true)).toBe((9 << 11) | (15 << 5) | 21);
    expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 20);
    expect(view.getUint32(14, true)).toBe(crc32(bytes(text)));
    expect(view.getUint32(22, true)).toBe(text.length);
    const packed = view.getUint32(18, true);
    expect(packed).toBeLessThan(text.length);
    // The directory follows the one file, and the end record points at it.
    const directory = 30 + 'a/points.csv'.length + packed;
    expect(view.getUint32(directory, true)).toBe(0x02014b50);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(1);
    expect(view.getUint32(end + 16, true)).toBe(directory);
    expect(view.getUint32(end + 12, true)).toBe(46 + 'a/points.csv'.length);
  });

  it('stores a file as it is when packing would not make it smaller', async () => {
    // Bytes with no pattern to them, the same on every run, as a photo's are.
    let seed = 0x2f6e2b1;
    const noise = new Uint8Array(2000).map(() => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 11) & 0xff;
    });
    const zip = new Uint8Array(await (await writeZip([{ name: 'noise.bin', data: new Blob([noise]) }], { compress: () => true })).arrayBuffer());
    const view = new DataView(zip.buffer);
    expect(view.getUint16(8, true)).toBe(0);
    expect(view.getUint32(18, true)).toBe(2000);
    expect(await readZip(zip)[0].read()).toEqual(noise);
  });

  it('keeps paths inside the archive', () => {
    expect(zipPath('Book/2026-12-20/a.jxl')).toBe('Book/2026-12-20/a.jxl');
    expect(zipPath('../../etc/passwd')).toBe('etc/passwd');
    expect(zipPath('/abs\\win\\file.txt')).toBe('abs/win/file.txt');
    expect(zipPath('a//./b')).toBe('a/b');
    expect(zipPath('..')).toBe('file');
  });
});
