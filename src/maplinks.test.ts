import { describe, expect, it } from 'vitest';
import { appleMapsUrl, googleMapsUrl, mapLinks, mapLinksHtml, organicCode, organicMapsUrl } from './maplinks';

describe('links that open a position in a maps app', () => {
  it('pins a position in Google Maps', () => {
    expect(googleMapsUrl(37.9063, -122.0651)).toBe('https://www.google.com/maps/search/?api=1&query=37.9063000%2C-122.0651000');
    // To about a centimeter.
    expect(googleMapsUrl(37.90630004, -122.06510006)).toContain('query=37.9063000%2C-122.0651001');
  });

  it('pins a named position in Apple Maps', () => {
    expect(appleMapsUrl(37.9063, -122.0651, 'CP 1')).toBe('https://maps.apple.com/place?coordinate=37.9063000,-122.0651000&name=CP%201');
    expect(appleMapsUrl(37.9063, -122.0651, '')).toBe('https://maps.apple.com/place?coordinate=37.9063000,-122.0651000');
    expect(appleMapsUrl(1, 2, 'A&B=C')).toContain('name=A%26B%3DC');
  });

  // The values Organic Maps publishes with its own link code.
  it("packs a position the way Organic Maps' links do", () => {
    expect(organicCode(0, 0, 19)).toBe('8wAAAAAAAA');
    expect(organicCode(0, 0, 4)).toBe('AwAAAAAAAA');
    expect(organicCode(0, 0, 4.25)).toBe('BwAAAAAAAA');
    expect(organicCode(45, 0, 4.25)).toBe('Byqqqqqqqq');
    expect(organicCode(90, 0, 4.25)).toBe('B6qqqqqqqq');
    expect(organicCode(45, 45, 4.25)).toBe('Bzqqqqqqqq');
    expect(organicCode(-20, 20, 4.25)).toBe('BaF6F6F6F6');
    expect(organicCode(64.5234, 12.1234, 4.25)).toBe('B4srhdHVVt');
    expect(organicCode(-0.000001, -0.000001, 4.25)).toBe('BP________');
    expect(organicCode(90, 179.999999, 4.25)).toBe('B_________');
    expect(organicCode(-90, 179.999999, 4.25)).toBe('BVVVVVVVVV');
    expect(organicCode(90, -180, 4.25)).toBe('Bqqqqqqqqq');
    expect(organicCode(-90, -180, 4.25)).toBe('BAAAAAAAAA');
  });

  it('steps the zoom in quarters, from 4 to 19.75', () => {
    expect(organicCode(0, 0, 2)[0]).toBe('A');
    expect(organicCode(0, 0, -5)[0]).toBe('A');
    expect(organicCode(0, 0, 8.25)[0]).toBe('R');
    expect(organicCode(0, 0, 8.499)[0]).toBe('R');
    expect(organicCode(0, 0, 8.5)[0]).toBe('S');
    expect(organicCode(0, 0, 20)[0]).toBe('_');
    expect(organicCode(0, 0, 2e9)[0]).toBe('_');
  });

  it('names the pin in an Organic Maps link', () => {
    expect(organicMapsUrl(0, 0, 'Name', 19)).toBe('https://omaps.app/8wAAAAAAAA/Name');
    expect(organicMapsUrl(0, 0, '', 19)).toBe('https://omaps.app/8wAAAAAAAA');
    expect(organicMapsUrl(0, 0, 'Hello World', 19)).toBe('https://omaps.app/8wAAAAAAAA/Hello_World');
    expect(organicMapsUrl(0, 0, 'Hello_World', 19)).toBe('https://omaps.app/8wAAAAAAAA/Hello%20World');
    expect(organicMapsUrl(0, 0, "'Hello,World!%$", 19)).toBe('https://omaps.app/8wAAAAAAAA/%27Hello%2CWorld%21%25%24');
    expect(organicMapsUrl(0, 0, 'A\\B', 19)).toBe('https://omaps.app/8wAAAAAAAA/A%5CB');
  });

  it('is within a foot of the position in an Organic Maps link', () => {
    // Read the nine characters back into a latitude and longitude.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const [lat, lon] = [37.9063123, -122.0651456];
    const code = organicCode(lat, lon, 17);
    let [la, lo] = [0, 0];
    for (const ch of code.slice(1)) {
      const v = alphabet.indexOf(ch);
      la = la * 8 + (((v >> 5) & 1) << 2) + (((v >> 3) & 1) << 1) + ((v >> 1) & 1);
      lo = lo * 8 + (((v >> 4) & 1) << 2) + (((v >> 2) & 1) << 1) + (v & 1);
    }
    const max = 2 ** 27;
    expect(Math.abs((la / max) * 180 - 90 - lat)).toBeLessThan(180 / max);
    expect(Math.abs((lo / max) * 360 - 180 - lon)).toBeLessThan(360 / max);
  });

  it('offers all three, as links that open outside the page', () => {
    const links = mapLinks(37.9063, -122.0651, 'CP1');
    expect(links.map((l) => l.app)).toEqual(['Google Maps', 'Apple Maps', 'Organic Maps']);
    for (const l of links) expect(l.url.startsWith('https://')).toBe(true);
    const html = mapLinksHtml(37.9063, -122.0651, 'CP<1>');
    expect(html.match(/<a /g)).toHaveLength(3);
    expect(html.match(/target="_blank" rel="noopener"/g)).toHaveLength(3);
    // Nothing from a point's name gets into the page as markup.
    expect(html).not.toContain('<1>');
    // The & of a link is written as a character reference inside the attribute.
    expect(html).toContain('api=1&#38;query=');
  });
});
