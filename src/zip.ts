// A small reader for zip archives such as KMZ, using the browser's own
// DecompressionStream for deflated entries, so no library is needed.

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
