// Opening KML, KMZ and GeoJSON files: finding the KML in a KMZ, its bundled files,
// and which datum its positions are in. Kept apart from the map code so it
// can be tested without a browser.

import { isGeoJson, parseGeoJson } from './geojson';
import { isKml, parseKml, type KmlDocument } from './kml';
import { isZip, readZip } from './zip';

export type OverlayDatum = 'wgs84' | 'nad83';

/** Whether a file is KML, KMZ or GeoJSON, by its name or its first bytes. */
export function isOverlayFile(name: string, bytes: Uint8Array): boolean {
  if (/\.(kml|kmz|geojson)$/i.test(name)) return true;
  if (isZip(bytes)) {
    try {
      return readZip(bytes).some((e) => /\.kml$/i.test(e.name));
    } catch {
      return false;
    }
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 4096));
  return isKml(head) || (/\.json$/i.test(name) && isGeoJson(head));
}

/** Guess the datum of a KML whose positions aren't really WGS84. */
export function guessDatum(fileName: string, doc: KmlDocument): { datum: OverlayDatum; note: string } {
  if (/NAD\s*-?\s*83/i.test(`${fileName}\n${doc.hints}`)) return { datum: 'nad83', note: "Its name or description says NAD83, so it's shifted to WGS84 with the job's points." };
  // Trimble Business Center writes the project's NAD83 latitudes and longitudes as they are.
  if (/Trimble Business Center/i.test(doc.hints)) return { datum: 'nad83', note: "Exported from Trimble Business Center, which writes NAD83 positions as they are, so it's shifted to WGS84 with the job's points." };
  return { datum: 'wgs84', note: '' };
}

/** Read a KML, KMZ or GeoJSON into an overlay's document and bundled files. */
export async function readOverlayFile(name: string, bytes: Uint8Array): Promise<{ doc: KmlDocument; assets: Map<string, Blob>; base: string }> {
  const assets = new Map<string, Blob>();
  let text: string;
  let base = '';
  if (isZip(bytes)) {
    const entries = readZip(bytes);
    const kmls = entries.filter((e) => /\.kml$/i.test(e.name));
    // doc.kml at the top by convention, otherwise the first KML nearest the top.
    const main =
      kmls.find((e) => e.name.toLowerCase() === 'doc.kml') ?? kmls.sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    if (!main) throw new Error(`${name} has no KML inside it.`);
    text = decodeXml(await main.read());
    base = main.name.includes('/') ? main.name.slice(0, main.name.lastIndexOf('/') + 1) : '';
    for (const e of entries) {
      if (e === main || /\.kml$/i.test(e.name)) continue;
      assets.set(e.name.toLowerCase(), new Blob([(await e.read()) as BlobPart], { type: mimeOf(e.name) }));
    }
  } else {
    text = decodeXml(bytes);
    if (isGeoJson(text)) return { doc: parseGeoJson(text), assets, base };
  }
  return { doc: parseKml(text), assets, base };
}

/** UTF-8 unless the XML declaration names another encoding. */
function decodeXml(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const enc = /encoding=["']([\w-]+)["']/i.exec(head)?.[1];
  try {
    return new TextDecoder(enc && !/utf-?8/i.test(enc) ? enc : 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function mimeOf(name: string) {
  const ext = name.split('.').pop()!.toLowerCase();
  return (
    { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' } as Record<string, string>
  )[ext] ?? 'application/octet-stream';
}

/** The bundled file an href points at, as a key of `assets`. */
export function assetKey(assets: Map<string, unknown>, base: string, href: string): string | undefined {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href)) return undefined;
  let path = href.replace(/\\/g, '/').replace(/^\.\//, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Use it as written.
  }
  const parts: string[] = [];
  for (const p of (base + path).split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  const key = parts.join('/').toLowerCase();
  if (assets.has(key)) return key;
  // Some writers put the path relative to the archive root rather than the KML.
  const plain = path.toLowerCase();
  return assets.has(plain) ? plain : undefined;
}
