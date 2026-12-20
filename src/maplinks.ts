// Links that open a position in a maps app, for driving to a control point
// or finding the site: Google Maps, Apple Maps and Organic Maps. Each is the
// app's own published link format. On a phone or a controller the link opens
// the app when it is installed, and the app's web page when it isn't.

import { esc } from './util';

export interface MapLink {
  app: 'Google Maps' | 'Apple Maps' | 'Organic Maps';
  url: string;
}

/** Seven decimals of a degree is about a centimetre: more than a maps app shows. */
const degrees = (v: number) => v.toFixed(7);

/** A pin at the position. https://developers.google.com/maps/documentation/urls/get-started */
export function googleMapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${degrees(lat)}%2C${degrees(lon)}`;
}

/** A named pin at the position. https://developer.apple.com/documentation/mapkit/unified-map-urls */
export function appleMapsUrl(lat: number, lon: number, name: string): string {
  return `https://maps.apple.com/place?coordinate=${degrees(lat)},${degrees(lon)}${name ? `&name=${encodeURIComponent(name)}` : ''}`;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Bits of each of latitude and longitude in a link: three in each of nine characters, of thirty. */
const BITS = 30;

/**
 * The ten characters Organic Maps packs a zoom and a position into: one for
 * the zoom in quarter steps from 4, then nine that each hold three bits of
 * the latitude and three of the longitude, most significant first. That is
 * 27 bits each way, about 0.2 m.
 */
export function organicCode(lat: number, lon: number, zoom: number): string {
  const max = 2 ** BITS - 1;
  const z = zoom <= 4 ? 0 : zoom >= 19.75 ? 63 : Math.floor((zoom - 4) * 4);
  const la = Math.min(max, Math.max(0, Math.round(((lat + 90) / 180) * max)));
  // Longitude wrapped into -180 up to, not including, 180.
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  const x = ((wrapped + 180) / 360) * (max + 1) + 0.5;
  const lo = x <= 0 || x >= max + 1 ? 0 : Math.floor(x);
  let code = ALPHABET[z];
  for (let i = 0, shift = BITS - 3; i < 9; i++, shift -= 3) {
    const a = (la >> shift) & 7;
    const o = (lo >> shift) & 7;
    code += ALPHABET[(((a >> 2) & 1) << 5) | (((o >> 2) & 1) << 4) | (((a >> 1) & 1) << 3) | (((o >> 1) & 1) << 2) | ((a & 1) << 1) | (o & 1)];
  }
  return code;
}

/**
 * A named pin at the position, as the app's own share links are written:
 * https://omaps.app/ then the packed position, then the name with spaces as
 * underscores (and underscores as spaces).
 */
export function organicMapsUrl(lat: number, lon: number, name: string, zoom = 17): string {
  const swapped = name.replace(/[ _]/g, (ch) => (ch === ' ' ? '_' : ' '));
  const escaped = encodeURIComponent(swapped).replace(/[!*'()]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `https://omaps.app/${organicCode(lat, lon, zoom)}${escaped ? `/${escaped}` : ''}`;
}

/** The three links for a position. */
export function mapLinks(lat: number, lon: number, name: string): MapLink[] {
  return [
    { app: 'Google Maps', url: googleMapsUrl(lat, lon) },
    { app: 'Apple Maps', url: appleMapsUrl(lat, lon, name) },
    { app: 'Organic Maps', url: organicMapsUrl(lat, lon, name) },
  ];
}

/** The links as HTML, each opening in a new tab or in its app. */
export function mapLinksHtml(lat: number, lon: number, name: string): string {
  return `<span class="map-links">${mapLinks(lat, lon, name)
    .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.app)}</a>`)
    .join('')}</span>`;
}
