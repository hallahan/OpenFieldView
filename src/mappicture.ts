// A picture of what the map shows, framed on the data: drawn by a second map
// that's off the screen, so the map on the page stays where it is. For the
// book's link card (src/linkcard.ts).

import maplibregl, { type LngLatBoundsLike } from 'maplibre-gl';
import { mergeCredits } from './credits';

export interface MapPicture {
  canvas: HTMLCanvasElement;
  /** Whose the map is, in words, for the small print beside the picture. */
  credit: string;
}

export interface PictureSize {
  /** In CSS pixels: the map draws its labels and symbols at the size they have on a screen. */
  width: number;
  height: number;
  /** Pixels in the picture per CSS pixel. */
  pixelRatio: number;
  /** Room left around the data, in CSS pixels. */
  padding: number;
}

/** Closer than this the basemap has little to show around a few points. */
const MAX_ZOOM = 19;

/**
 * The map `from` shows, with its basemap and everything on it, framed on
 * `frame` and seen from straight above with north up. Undefined when it can't
 * be drawn, or hasn't finished drawing in `waitMs`.
 */
export async function pictureOfMap(from: maplibregl.Map, frame: LngLatBoundsLike, size: PictureSize, waitMs = 25_000): Promise<MapPicture | undefined> {
  const style = from.getStyle();
  // Flat: hills in 3D would hide the data and the picture is seen from above.
  delete style.terrain;
  delete style.sky;
  delete style.projection;
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  Object.assign(box.style, { position: 'fixed', left: '-10000px', top: '0', width: `${size.width}px`, height: `${size.height}px`, pointerEvents: 'none' });
  document.body.append(box);
  let picture: maplibregl.Map | undefined;
  try {
    picture = new maplibregl.Map({
      container: box,
      style,
      bounds: frame,
      fitBoundsOptions: { padding: size.padding, maxZoom: MAX_ZOOM },
      maxZoom: 25,
      interactive: false,
      attributionControl: false,
      pixelRatio: size.pixelRatio,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    const map = picture;
    // Symbols the page added by hand (line patterns, KML icons, arrows) aren't part of its style: copy them across as they're asked for.
    map.on('styleimagemissing', (e: { id: string }) => {
      if (map.hasImage(e.id) || !from.hasImage(e.id)) return;
      const image = from.getImage(e.id);
      if (image) map.addImage(e.id, image.data, { pixelRatio: image.pixelRatio, sdf: image.sdf });
    });
    const drawn = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), waitMs);
      map.once('idle', () => {
        window.clearTimeout(timer);
        resolve(true);
      });
    });
    if (!drawn) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = map.getCanvas().width;
    canvas.height = map.getCanvas().height;
    canvas.getContext('2d')!.drawImage(map.getCanvas(), 0, 0);
    return { canvas, credit: creditOf(map) };
  } catch (e) {
    console.warn('No picture of the map', e);
    return undefined;
  } finally {
    picture?.remove();
    box.remove();
  }
}

/** Each source's credit, said once, as the menu's small print has them (src/main.ts, renderCredits). */
function creditOf(map: maplibregl.Map): string {
  const credits: string[] = [];
  const seen = new Set<string>();
  for (const id of map.getLayersOrder()) {
    const source = map.getLayer(id)?.source;
    if (!source || seen.has(source)) continue;
    seen.add(source);
    const credit = (map.getSource(source) as { attribution?: string } | undefined)?.attribution;
    if (credit) credits.push(credit);
  }
  const lines = mergeCredits(credits);
  return lines.length ? `Map: ${lines.map((pieces) => pieces.map((p) => p.text).join('')).join(' · ')}` : '';
}
