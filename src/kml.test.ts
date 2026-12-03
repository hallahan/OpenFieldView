// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { boxCorners, coordinates, isKml, KmlParseError, parseKml, parseKmlColor } from './kml';
import { builtinIcon, multiply } from './kmlicons';
import { assetKey, guessDatum, isOverlayFile, readOverlayFile } from './kmz';
import { fillBalloon, sanitizeHtml } from './sanitize';
import { isZip, readZip } from './zip';

const text = readFileSync(resolve(__dirname, 'fixtures/survey-areas.kml'), 'utf8');

describe('parseKml', () => {
  const doc = parseKml(text);

  it('reads the document and its folders', () => {
    expect(doc.name).toBe('Test survey areas');
    expect(doc.folders.map((f) => [f.name, f.parent, f.visible, f.count])).toEqual([
      ['Limits', -1, true, 2],
      ['Old limits', 0, false, 1],
      ['Control', -1, true, 4],
    ]);
  });

  it('resolves a StyleMap to its normal style', () => {
    const a = doc.placemarks.find((p) => p.name === 'Area A')!;
    expect(a.kind).toBe('polygon');
    expect(a.style.line).toEqual({ color: { color: '#ff0000', opacity: 1 }, width: 3 });
    expect(a.style.poly?.color).toEqual({ color: '#ff0000', opacity: 0.251 });
  });

  it('reads polygons with holes and closes open rings', () => {
    const a = doc.placemarks.find((p) => p.name === 'Area A')!;
    const g = a.geometries[0];
    expect(g.type).toBe('Polygon');
    if (g.type !== 'Polygon') return;
    expect(g.coordinates).toHaveLength(2);
    expect(g.coordinates[1]).toHaveLength(4);
    expect(g.coordinates[1][0]).toEqual(g.coordinates[1][3]);
  });

  it('uses inline styles, with fill switched off', () => {
    const b = doc.placemarks.find((p) => p.name === 'Area B')!;
    expect(b.style.line?.color).toEqual({ color: '#0000ff', opacity: 0.498 });
    expect(b.style.poly?.fill).toBe(false);
    expect(b.folder).toBe(1);
  });

  it('reads points, icon styles, labels and extended data', () => {
    const cp = doc.placemarks.find((p) => p.name === 'CP 1')!;
    expect(cp.geometries[0]).toEqual({ type: 'Point', coordinates: [-119.995, 35.005] });
    expect(cp.style.icon?.href).toMatch(/triangle\.png$/);
    expect(cp.style.icon?.color?.color).toBe('#ffff00');
    expect(cp.style.icon?.scale).toBe(1.2);
    expect(cp.style.label?.scale).toBe(0.8);
    expect(cp.data).toEqual([
      ['Stamping', 'CP 1 2026'],
      ['Ellipsoid height', '-30.1'],
    ]);
    expect(cp.description).toContain('<table>');
  });

  it('keeps placemarks hidden in the file hidden', () => {
    expect(doc.placemarks.find((p) => p.name === 'Hidden point')!.visible).toBe(false);
    expect(doc.placemarks.find((p) => p.name === 'CP 1')!.visible).toBe(true);
  });

  it('splits MultiGeometry and reads gx:Track', () => {
    const m = doc.placemarks.find((p) => p.name === 'Base and route')!;
    expect(m.geometries.map((g) => g.type)).toEqual(['Point', 'LineString']);
    expect(m.kind).toBe('line');
    const t = doc.placemarks.find((p) => p.name === 'Track')!;
    expect(t.geometries[0]).toEqual({ type: 'LineString', coordinates: [[-119.99, 35], [-119.98, 35.01]] });
  });

  it('reads ground overlays and counts what it skips', () => {
    expect(doc.groundOverlays).toHaveLength(1);
    expect(doc.groundOverlays[0].opacity).toBeCloseTo(0.502, 3);
    expect(doc.groundOverlays[0].corners).toEqual([
      [-120, 35.01],
      [-119.99, 35.01],
      [-119.99, 35],
      [-120, 35],
    ]);
    expect(doc.skipped).toMatchObject({ screenOverlays: 1, networkLinks: 1 });
  });

  it('reads KML without a namespace or with a kml: prefix', () => {
    const plain = parseKml('<kml><Document><Placemark><name>P</name><Point><coordinates>1,2</coordinates></Point></Placemark></Document></kml>');
    expect(plain.placemarks[0].geometries[0]).toEqual({ type: 'Point', coordinates: [1, 2] });
    const prefixed = parseKml(
      '<kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Placemark><kml:LineString><kml:coordinates>1,2 3,4</kml:coordinates></kml:LineString></kml:Placemark></kml:kml>',
    );
    expect(prefixed.placemarks[0].kind).toBe('line');
  });

  it('rejects files that are not KML', () => {
    expect(() => parseKml('<JOBFile></JOBFile>')).toThrow(KmlParseError);
    expect(isKml(text)).toBe(true);
    expect(isKml('<JOBFile>')).toBe(false);
  });
});

describe('KML values', () => {
  it('reads aabbggrr colours', () => {
    expect(parseKmlColor('ff0000ff')).toEqual({ color: '#ff0000', opacity: 1 });
    expect(parseKmlColor('00ffffff')).toEqual({ color: '#ffffff', opacity: 0 });
    expect(parseKmlColor('nonsense')).toBeUndefined();
  });

  it('reads coordinates written with spaces and line breaks', () => {
    expect(coordinates(' 1,2,3\n\t4 , 5 ')).toEqual([
      [1, 2],
      [4, 5],
    ]);
  });

  it('turns a LatLonBox about its centre', () => {
    const c = boxCorners(1, -1, 1, -1, 90);
    // Turned a quarter anticlockwise, the top-left corner ends at the bottom-left.
    expect(c[0][0]).toBeCloseTo(-1, 6);
    expect(c[0][1]).toBeCloseTo(-1, 6);
  });
});

describe('icons', () => {
  it('knows the Google Earth stock icons without fetching them', () => {
    expect(builtinIcon('http://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png')).toMatchObject({ shape: 'pushpin' });
    expect(builtinIcon('https://maps.google.com/mapfiles/kml/shapes/star.png')).toMatchObject({ shape: 'star' });
    expect(builtinIcon('http://maps.google.com/mapfiles/kml/shapes/placemark_square.png')).toMatchObject({ shape: 'square' });
    expect(builtinIcon('http://maps.google.com/mapfiles/kml/paddle/A.png')).toMatchObject({ shape: 'paddle', text: 'A' });
    expect(builtinIcon('root://icons/palette-4.png')).toMatchObject({ shape: 'dot' });
    expect(builtinIcon('https://example.com/icon.png')).toMatchObject({ shape: 'dot' });
    expect(builtinIcon('files/camera.png')).toBeUndefined();
  });

  it('tints by multiplying, as Google Earth does', () => {
    expect(multiply('#ffffff', '#ff0000')).toBe('#ff0000');
    expect(multiply('#808080', '#ffffff')).toBe('#808080');
  });
});

describe('descriptions', () => {
  it('keeps tables and drops scripts, handlers and javascript links', () => {
    const html = sanitizeHtml('<table onclick="x()"><tr><td style="color:red">1</td></tr></table><script>alert(1)</script><a href="javascript:alert(1)">x</a><a href="https://caltrans.ca.gov">ok</a>');
    expect(html).not.toMatch(/script|onclick|javascript|style=/);
    expect(html).toContain('<td>1</td>');
    expect(html).toContain('href="https://caltrans.ca.gov"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('only shows bundled images', () => {
    expect(sanitizeHtml('<img src="https://tracker.example/p.gif">')).not.toContain('<img');
    expect(sanitizeHtml('<img src="files/a.jpg">', (s) => (s === 'files/a.jpg' ? 'blob:1' : undefined))).toContain('src="blob:1"');
  });

  it('fills balloon templates', () => {
    expect(fillBalloon('<b>$[name]</b> $[Stamping] $[Stamping/displayName]', 'CP <1>', '', [['Stamping', 'X']])).toBe('<b>CP &#60;1&#62;</b> X Stamping');
  });
});

describe('datum', () => {
  const doc = parseKml(text);
  it('reads KML as WGS84 unless it says otherwise', () => {
    expect(guessDatum('areas.kml', doc).datum).toBe('wgs84');
    expect(guessDatum('Control_NAD83-2011_2025.00.kml', doc).datum).toBe('nad83');
  });
  it('treats Trimble Business Center exports as NAD83', () => {
    const tbc = parseKml('<kml><Document><ScreenOverlay><name>Trimble Business Center</name></ScreenOverlay></Document></kml>');
    expect(guessDatum('control.kml', tbc).datum).toBe('nad83');
  });
});

/** A zip archive, deflated, as Google Earth writes a KMZ. */
function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === 'string' ? enc.encode(content) : content;
    const data = new Uint8Array(deflateRawSync(raw));
    const n = enc.encode(name);
    const local = new Uint8Array(30 + n.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, n.length, true);
    local.set(n, 30);
    local.set(data, 30 + n.length);
    const central = new Uint8Array(46 + n.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    central.set(n, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const dirSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let o = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

describe('KMZ', () => {
  const kmz = zip({ 'doc.kml': text, 'files/flag.png': new Uint8Array([137, 80, 78, 71]), 'files/CP 1.jpg': new Uint8Array([1, 2, 3]) });

  it('reads the zip directory and inflates entries', async () => {
    expect(isZip(kmz)).toBe(true);
    const entries = readZip(kmz);
    expect(entries.map((e) => e.name)).toEqual(['doc.kml', 'files/flag.png', 'files/CP 1.jpg']);
    expect(new TextDecoder().decode(await entries[0].read())).toBe(text);
  });

  it('opens doc.kml with its bundled files', async () => {
    expect(isOverlayFile('areas.zip', kmz)).toBe(true);
    const { doc, assets, base } = await readOverlayFile('areas.kmz', kmz);
    expect(doc.name).toBe('Test survey areas');
    expect([...assets.keys()]).toEqual(['files/flag.png', 'files/cp 1.jpg']);
    expect(assetKey(assets, base, 'files/flag.png')).toBe('files/flag.png');
    expect(assetKey(assets, base, './files/CP%201.jpg')).toBe('files/cp 1.jpg');
    expect(assetKey(assets, base, 'http://maps.google.com/x.png')).toBeUndefined();
  });

  it('finds a KML that is not called doc.kml, in a folder', async () => {
    const nested = zip({ 'job/areas.kml': text, 'job/files/flag.png': new Uint8Array([1]) });
    const { doc, assets, base } = await readOverlayFile('x.kmz', nested);
    expect(doc.placemarks.length).toBeGreaterThan(0);
    expect(base).toBe('job/');
    expect(assetKey(assets, base, 'files/flag.png')).toBe('job/files/flag.png');
  });

  it('recognises plain KML by its content', () => {
    expect(isOverlayFile('export', new TextEncoder().encode(text))).toBe(true);
    expect(isOverlayFile('job.jxl', new TextEncoder().encode('<JOBFile/>'))).toBe(false);
  });
});
