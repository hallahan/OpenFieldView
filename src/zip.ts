// A small reader and writer for zip archives (KMZ in, a field book out), using
// the browser's own compression streams, so no library is needed.

export interface ZipEntry {
  name: string;
  /** Uncompressed bytes. */
  read(): Promise<Uint8Array>;
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** The entries of a zip archive, read from its central directory. */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record is in the last 64 KB (it may be followed by a comment).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This isn't a complete zip file: its directory is missing.");
  const count = view.getUint16(eocd + 10, true);
  let o = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (o + 46 > bytes.length || view.getUint32(o, true) !== 0x02014b50) throw new Error('The zip file directory is damaged.');
    const flags = view.getUint16(o + 8, true);
    const method = view.getUint16(o + 10, true);
    const compressed = view.getUint32(o + 20, true);
    const size = view.getUint32(o + 24, true);
    const nameLength = view.getUint16(o + 28, true);
    const extraLength = view.getUint16(o + 30, true);
    const commentLength = view.getUint16(o + 32, true);
    const local = view.getUint32(o + 42, true);
    const raw = bytes.subarray(o + 46, o + 46 + nameLength);
    // Bit 11: UTF-8 names. Older tools write code page 437; latin1 is close enough for file names.
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'latin1').decode(raw);
    o += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    entries.push({
      name,
      read: async () => {
        if (view.getUint32(local, true) !== 0x04034b50) throw new Error(`Zip entry ${name} is damaged.`);
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        // Sizes in the local header may be zero when a data descriptor follows,
        // so use the compressed size from the central directory.
        const data = bytes.subarray(start, start + compressed);
        if (flags & 1) throw new Error(`${name} is encrypted.`);
        if (method === 0) return data.slice();
        if (method !== 8) throw new Error(`${name} uses a compression method this browser can't read.`);
        const out = await inflate(data);
        return size && out.length > size ? out.subarray(0, size) : out;
      },
    });
  }
  return entries;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data);
      c.close();
    },
  });
  const stream = source.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ---------------------------------------------------------------- writing

/** A file for a new zip archive. */
export interface ZipFile {
  /** Its path in the archive, with forward slashes. */
  name: string;
  data: Blob;
  /** Shown as the file's date by whatever opens the archive. */
  modified?: Date;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 a zip keeps of each file. Pass the last result to carry on over more bytes. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A blob's CRC-32, read a few megabytes at a time so a large file isn't held in memory twice. */
async function crcOf(blob: Blob): Promise<number> {
  const step = 4 * 1024 * 1024;
  let crc = 0;
  for (let o = 0; o < blob.size; o += step) crc = crc32(new Uint8Array(await blob.slice(o, o + step).arrayBuffer()), crc);
  return crc;
}

/** A path safe to put in an archive: no drive, no way up and out, no empty parts. */
export function zipPath(name: string): string {
  const parts = name
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.replace(/[\u0000-\u001f]/g, '').trim())
    .filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/') || 'file';
}

async function deflated(blob: Blob): Promise<Blob | undefined> {
  if (typeof CompressionStream === 'undefined' || typeof blob.stream !== 'function' || typeof Response === 'undefined') return undefined;
  try {
    const stream = blob.stream().pipeThrough(new CompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
    return await new Response(stream).blob();
  } catch {
    return undefined;
  }
}

/** The most a zip without the 64-bit extension holds: this writer keeps to it. */
const ZIP_MOST_BYTES = 0xffffffff;
const ZIP_MOST_FILES = 0xffff;

export interface WriteZipOptions {
  /** Which files are worth compressing. Photos and other files that are compressed already are stored as they are. */
  compress?: (name: string) => boolean;
  /** Called as each file is done. */
  progress?: (done: number, of: number) => void;
}

/**
 * A zip archive of some files. The files' own blobs are used as they are
 * wherever they are stored uncompressed, so making the archive doesn't copy
 * them. Names are UTF-8.
 */
export async function writeZip(files: ZipFile[], options: WriteZipOptions = {}): Promise<Blob> {
  if (files.length > ZIP_MOST_FILES) throw new Error(`A zip file holds up to ${ZIP_MOST_FILES.toLocaleString('en-US')} files, and there are ${files.length.toLocaleString('en-US')}.`);
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let done = 0;
  for (const file of files) {
    const name = encoder.encode(zipPath(file.name));
    const crc = await crcOf(file.data);
    let body = file.data;
    let method = 0;
    if (file.data.size > 0 && options.compress?.(file.name)) {
      const smaller = await deflated(file.data);
      if (smaller && smaller.size < file.data.size) {
        body = smaller;
        method = 8;
      }
    }
    const [time, date] = dosTime(file.modified ?? new Date());
    if (offset + 30 + name.length + body.size > ZIP_MOST_BYTES) throw new Error('This is more than one zip file can hold (4 GB).');

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    // Bit 11: the name is UTF-8.
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, method, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.size, true);
    local.setUint32(22, file.data.size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name, body);

    const central = new Uint8Array(46 + name.length);
    const view = new DataView(central.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, 0x0800, true);
    view.setUint16(10, method, true);
    view.setUint16(12, time, true);
    view.setUint16(14, date, true);
    view.setUint32(16, crc, true);
    view.setUint32(20, body.size, true);
    view.setUint32(24, file.data.size, true);
    view.setUint16(28, name.length, true);
    view.setUint32(42, offset, true);
    central.set(name, 46);
    directory.push(central);

    offset += 30 + name.length + body.size;
    options.progress?.(++done, files.length);
  }
  const size = directory.reduce((sum, d) => sum + d.length, 0);
  if (offset + size > ZIP_MOST_BYTES) throw new Error('This is more than one zip file can hold (4 GB).');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...(directory as BlobPart[]), end.buffer], { type: 'application/zip' });
}

/** A date as a zip keeps it: to two seconds, in no time zone, and not before 1980. */
function dosTime(d: Date): [number, number] {
  const year = Math.max(1980, d.getFullYear());
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}
