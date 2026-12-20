// Shrinking a photo before it's uploaded, without losing what the camera
// wrote into it. A controller's photos are 2 to 5 MB each; at 2000 pixels
// on the long side they are about a tenth of that and still read fine.
//
// The picture is drawn again smaller, then the original's EXIF block (time,
// GPS position, camera, maker notes) and XMP are copied into the new file
// byte for byte. One tag changes: Orientation is set to "upright", because
// the browser has already turned the pixels the way the tag said to.

/** Longest side of an uploaded photo, in pixels. */
export const MAX_SIDE = 2000;
const QUALITY = 0.8;
/** A photo is left alone unless shrinking saves at least this share of it. */
const WORTH_IT = 0.85;

const EXIF = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const XMP = 'http://ns.adobe.com/xap/1.0/\0';

export const isJpeg = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

interface Segment {
  marker: number;
  /** The whole segment: FF, marker, length and payload. */
  bytes: Uint8Array;
}

/** The segments before a JPEG's image data: APPn, tables and so on. */
export function headerSegments(jpeg: Uint8Array): Segment[] {
  const out: Segment[] = [];
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1];
    // Start of scan: the picture itself follows.
    if (marker === 0xda || marker === 0xd9) break;
    const length = (jpeg[at + 2] << 8) | jpeg[at + 3];
    if (length < 2 || at + 2 + length > jpeg.length) break;
    out.push({ marker, bytes: jpeg.subarray(at, at + 2 + length) });
    at += 2 + length;
  }
  return out;
}

const startsWith = (bytes: Uint8Array, at: number, text: number[] | string) => {
  for (let i = 0; i < text.length; i++) {
    const c = typeof text === 'string' ? text.charCodeAt(i) : text[i];
    if (bytes[at + i] !== c) return false;
  }
  return true;
};

const isExif = (s: Segment) => s.marker === 0xe1 && startsWith(s.bytes, 4, EXIF);
const isXmp = (s: Segment) => s.marker === 0xe1 && startsWith(s.bytes, 4, XMP);

/**
 * Set an EXIF block's Orientation to 1 (upright), in place. Returns whether
 * the block could be read; a block without the tag is fine as it is.
 */
export function uprightExif(segment: Uint8Array): boolean {
  // FF E1, length, "Exif\0\0", then a TIFF file.
  const tiff = 10;
  if (segment.length < tiff + 8) return false;
  const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength);
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return false;
  const little = order === 0x4949;
  if (view.getUint16(tiff + 2, little) !== 42) return false;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > segment.length) return false;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > segment.length) return false;
    // Orientation: tag 0x0112, one SHORT, kept in the entry itself.
    if (view.getUint16(entry, little) === 0x0112) {
      if (view.getUint16(entry + 2, little) === 3 && view.getUint32(entry + 4, little) === 1) view.setUint16(entry + 8, 1, little);
      return true;
    }
  }
  return true;
}

/**
 * Put the camera's EXIF and XMP from `original` into `redrawn`, a JPEG of the
 * same picture made by a canvas. Returns `redrawn` unchanged when the
 * original has neither.
 */
export function carryMetadata(original: Uint8Array, redrawn: Uint8Array): Uint8Array {
  if (!isJpeg(original) || !isJpeg(redrawn)) return redrawn;
  const keep = headerSegments(original)
    .filter((s) => isExif(s) || isXmp(s))
    .map((s) => {
      // A copy, so the original's bytes aren't changed.
      const bytes = s.bytes.slice();
      if (isExif(s)) uprightExif(bytes);
      return bytes;
    });
  if (!keep.length) return redrawn;
  // A canvas JPEG has no EXIF of its own; drop any it does have, to be sure.
  const rest: Uint8Array[] = [];
  let at = 2;
  for (const s of headerSegments(redrawn)) {
    if (!isExif(s) && !isXmp(s)) rest.push(s.bytes);
    at += s.bytes.length;
  }
  const tail = redrawn.subarray(at);
  const size = 2 + [...keep, ...rest].reduce((n, b) => n + b.length, 0) + tail.length;
  const out = new Uint8Array(size);
  out.set([0xff, 0xd8]);
  let to = 2;
  // EXIF goes first, straight after the start marker, as its standard asks.
  for (const b of [...keep, ...rest, tail]) {
    out.set(b, to);
    to += b.length;
  }
  return out;
}

/**
 * A smaller copy of a JPEG photo with its camera data kept, under the same
 * name. The file itself comes back when it isn't a JPEG, is already small,
 * or can't be read as a picture.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!/\.jpe?g$/i.test(file.name)) return file;
  try {
    const original = new Uint8Array(await file.arrayBuffer());
    if (!isJpeg(original)) return file;
    // Turned the way the camera's Orientation tag says.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const [w, h] = [Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale))];
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob) return file;
    const out = carryMetadata(original, new Uint8Array(await blob.arrayBuffer()));
    if (out.length > file.size * WORTH_IT) return file;
    return new File([out as Uint8Array<ArrayBuffer>], file.name, { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return file;
  }
}
