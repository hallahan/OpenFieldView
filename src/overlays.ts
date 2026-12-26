// KML and KMZ files shown as context layers under the survey job: survey
// areas, control, limits of work. Each file is its own overlay that can be
// hidden, zoomed to or removed, with its folders switched on and off as in
// Google Earth. Tapping a placemark shows its description.

import maplibregl, { type GeoJSONSource, type LayerSpecification, type MapGeoJSONFeature } from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { nad83ToWgs84 } from './datum';
import { placemarkFeatures, DEFAULT_ICON, type KmlDocument, type KmlFolder, type KmlPlacemark } from './kml';
import { assetKey, guessDatum, readOverlayFile, type OverlayDatum } from './kmz';
import { builtinAnchor, builtinIcon, drawBuiltin, drawImage, ICON_PX } from './kmlicons';
import { fillBalloon, sanitizeHtml } from './sanitize';
import { esc, sourceRows } from './util';


interface Overlay {
  id: number;
  fileName: string;
  name: string;
  doc: KmlDocument;
  /** Files bundled in a KMZ, by lower-case path. */
  assets: Map<string, Blob>;
  /** Object URLs made for bundled files, revoked on removal. */
  urls: Map<string, string>;
  /** Bundled icon images, decoded, by lower-case path. */
  bitmaps: Map<string, ImageBitmap>;
  /** Path of the KML inside the KMZ, for resolving relative hrefs. */
  base: string;
  visible: boolean;
  folderOn: boolean[];
  placemarkOn: boolean[];
  datum: OverlayDatum;
  /** Why the datum was chosen, when it wasn't the KML standard. */
  datumNote: string;
}

export interface OverlayOptions {
  map: maplibregl.Map;
  /** Whether NAD83 positions are shifted to WGS84 to sit on the imagery, as for the job. */
  alignToImagery: () => boolean;
  epoch: number;
  /** Layers the overlays are kept beneath (survey lines and points, job pins). */
  above: () => string[];
  status: (html: string, error?: boolean) => void;
  readPref: (key: string) => string | null;
  writePref: (key: string, value: string) => void;
  /** What is on the map changed: a layer added, taken off, or switched on or off. */
  changed?: () => void;
  /** When a file was uploaded to the field book, and which version it is, for the pop-up of what was tapped in it. */
  uploaded?: (fileName: string) => { day: string; version?: string } | undefined;
}

/** A placemark on the map, for a list of what is there. */
export interface ListedPlacemark {
  overlay: number;
  fid: number;
  /** The file it came from, by its layer name. */
  file: string;
  name: string;
  kind: KmlPlacemark['kind'];
}

export { isOverlayFile } from './kmz';

const pixelRatio = () => Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export function initOverlays(opts: OverlayOptions) {
  const { map } = opts;
  const overlays: Overlay[] = [];
  let nextId = 1;
  let popup: maplibregl.Popup | undefined;
  let styleReady = false;

  map.on('styleimagemissing', (e) => {
    const id = e.id;
    if (!id.startsWith('kml|') || map.hasImage(id)) return;
    const [, overlayId, href, tint, anchor] = id.split('|').map(decodeURIComponent);
    const o = overlays.find((x) => String(x.id) === overlayId);
    if (!o) return;
    const ratio = pixelRatio();
    const key = assetKey(o.bitmaps, o.base, href);
    const bitmap = key ? o.bitmaps.get(key) : undefined;
    const image = bitmap ? drawImage(bitmap, tint || undefined, ratio) : drawBuiltin(builtinIcon(href) ?? { shape: 'dot', base: '#ffffff' }, tint || undefined, ratio);
    const [ax, ay] = anchor.split(',').map(Number);
    // Feature properties can't hold an icon-offset array, so the image is
    // padded instead, putting its hotspot at the center.
    map.addImage(id, centerOn(image, ax, ay), { pixelRatio: ratio });
  });

  // ------------------------------------------------------------ map layers

  const layerIds = (o: Overlay) => [
    ...o.doc.groundOverlays.map((_, i) => `kml-${o.id}-image-${i}`),
    `kml-${o.id}-fill`,
    `kml-${o.id}-outline`,
    `kml-${o.id}-line`,
    `kml-${o.id}-icon`,
  ];
  const tappable = (o: Overlay) => [`kml-${o.id}-icon`, `kml-${o.id}-line`, `kml-${o.id}-outline`, `kml-${o.id}-fill`];

  function project(o: Overlay): (c: Position) => Position {
    if (o.datum !== 'nad83' || !opts.alignToImagery()) return (c) => c;
    return (c) => {
      const w = nad83ToWgs84(c[1], c[0], 0, opts.epoch);
      return [w.lon, w.lat];
    };
  }

  function folderShown(o: Overlay, f: number): boolean {
    for (; f >= 0; f = o.doc.folders[f].parent) if (!o.folderOn[f]) return false;
    return true;
  }

  function shown(o: Overlay, p: KmlPlacemark) {
    return o.placemarkOn[p.fid] && folderShown(o, p.folder);
  }

  function features(o: Overlay): FeatureCollection {
    const move = project(o);
    const out: Feature<Geometry>[] = [];
    for (const p of o.doc.placemarks) {
      if (!shown(o, p)) continue;
      for (const f of placemarkFeatures(p, styleProps(o, p))) {
        f.geometry = moveGeometry(f.geometry, move);
        out.push(f);
      }
    }
    return { type: 'FeatureCollection', features: out };
  }

  function styleProps(o: Overlay, p: KmlPlacemark): Record<string, unknown> {
    const s = p.style;
    const line = s.line?.color ?? { color: '#ffffff', opacity: 1 };
    const fill = s.poly?.color ?? { color: '#ffffff', opacity: 1 };
    const props: Record<string, unknown> = {
      kind: p.kind,
      lineColor: line.color,
      lineOpacity: line.opacity,
      lineWidth: s.line?.width ?? 1,
      fillColor: fill.color,
      fillOpacity: s.poly?.fill === false ? 0 : fill.opacity,
      outline: s.poly?.outline !== false,
      icon: '',
      label: '',
    };
    if (p.geometries.some((g) => g.type === 'Point')) {
      const icon = s.icon ?? { href: DEFAULT_ICON, scale: 1, heading: 0 };
      // Height of the icon below the point, to put the label under it.
      let below = 0;
      if (icon.href && icon.scale > 0) {
        const tint = icon.color && icon.color.color !== '#ffffff' ? icon.color.color : '';
        const a = iconAnchor(o, icon.href, icon.hotSpot);
        props.icon = ['kml', o.id, icon.href, tint, `${a.x.toFixed(3)},${a.y.toFixed(3)}`].map((x) => encodeURIComponent(String(x))).join('|');
        below = (1 - a.y) * a.height * icon.scale;
        props.iconOpacity = icon.color?.opacity ?? 1;
        props.iconSize = icon.scale;
        props.iconRotate = icon.heading;
      }
      const label = s.label ?? { scale: 1 };
      if (p.name && label.scale > 0) {
        const c = label.color ?? { color: '#ffffff', opacity: 1 };
        props.label = p.name;
        props.labelColor = c.color;
        props.labelOpacity = c.opacity;
        props.labelHalo = luminance(c.color) > 0.55 ? 'rgba(20,24,22,0.9)' : 'rgba(255,255,255,0.95)';
        const size = Math.min(20, Math.max(9, 13 * label.scale));
        props.labelSize = size;
        // Below an icon, or on the point itself when there's none.
        props.labelOffset = props.icon ? below / size + 0.15 : 0;
      }
    }
    return props;
  }

  /** The icon's hotspot as fractions of its width and height from the top-left, and its drawn height in pixels. */
  function iconAnchor(o: Overlay, href: string, hot?: { x: number; y: number; xunits: string; yunits: string }): { x: number; y: number; height: number } {
    const key = assetKey(o.bitmaps, o.base, href);
    const bitmap = key ? o.bitmaps.get(key) : undefined;
    if (!bitmap) {
      const [x, y] = builtinAnchor((builtinIcon(href) ?? { shape: 'dot' }).shape);
      return { x, y, height: ICON_PX };
    }
    const height = bitmap.height * Math.min(1, ICON_PX / Math.max(bitmap.width, bitmap.height));
    if (!hot) return { x: 0.5, y: 0.5, height };
    const frac = (v: number, units: string, size: number) => (units === 'fraction' ? v : units === 'insetPixels' ? (size - v) / size : v / size);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    // KML measures y up from the bottom.
    return { x: clamp(frac(hot.x, hot.xunits, bitmap.width)), y: clamp(1 - frac(hot.y, hot.yunits, bitmap.height)), height };
  }

  function addLayers(o: Overlay) {
    const src = `kml-${o.id}`;
    if (map.getSource(src)) return;
    const before = opts.above().find((id) => map.getLayer(id));
    const visibility = o.visible ? 'visible' : 'none';
    o.doc.groundOverlays
      .map((g, i) => ({ g, i }))
      .sort((a, b) => a.g.drawOrder - b.g.drawOrder)
      .forEach(({ g, i }) => {
        const url = assetUrl(o, g.href);
        if (!url) return;
        const id = `kml-${o.id}-image-${i}`;
        map.addSource(id, { type: 'image', url, coordinates: g.corners.map(project(o)) as [[number, number], [number, number], [number, number], [number, number]] });
        map.addLayer(
          { id, type: 'raster', source: id, layout: { visibility: o.visible && g.visible && folderShown(o, g.folder) ? 'visible' : 'none' }, paint: { 'raster-opacity': g.opacity, 'raster-fade-duration': 0 } },
          before,
        );
      });
    map.addSource(src, { type: 'geojson', data: features(o), maxzoom: 24 });
    const layers: LayerSpecification[] = [
      {
        id: `kml-${o.id}-fill`,
        type: 'fill',
        source: src,
        layout: { visibility },
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': ['get', 'fillColor'], 'fill-opacity': ['get', 'fillOpacity'] },
      },
      {
        id: `kml-${o.id}-outline`,
        type: 'line',
        source: src,
        layout: { visibility, 'line-join': 'round' },
        filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['get', 'outline']],
        paint: { 'line-color': ['get', 'lineColor'], 'line-opacity': ['get', 'lineOpacity'], 'line-width': ['get', 'lineWidth'] },
      },
      {
        id: `kml-${o.id}-line`,
        type: 'line',
        source: src,
        layout: { visibility, 'line-join': 'round', 'line-cap': 'round' },
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': ['get', 'lineColor'], 'line-opacity': ['get', 'lineOpacity'], 'line-width': ['get', 'lineWidth'] },
      },
      {
        id: `kml-${o.id}-icon`,
        type: 'symbol',
        source: src,
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          visibility,
          'icon-image': ['get', 'icon'],
          'icon-size': ['coalesce', ['get', 'iconSize'], 1],
          'icon-rotate': ['coalesce', ['get', 'iconRotate'], 0],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['coalesce', ['get', 'labelSize'], 13],
          'text-radial-offset': ['coalesce', ['get', 'labelOffset'], 0],
          'text-anchor': ['case', ['==', ['get', 'icon'], ''], 'center', 'top'],
          'text-optional': true,
          'text-max-width': 12,
        },
        paint: {
          'icon-opacity': ['coalesce', ['get', 'iconOpacity'], 1],
          'text-color': ['coalesce', ['get', 'labelColor'], '#ffffff'],
          'text-opacity': ['coalesce', ['get', 'labelOpacity'], 1],
          'text-halo-color': ['coalesce', ['get', 'labelHalo'], '#000000'],
          'text-halo-width': 1.25,
          'text-halo-blur': 0.5,
        },
      },
    ];
    for (const l of layers) map.addLayer(l, before);
    for (const id of tappable(o)) {
      map.on('mouseenter', id, hoverOn);
      map.on('mouseleave', id, hoverOff);
    }
  }

  const hoverOn = () => (map.getCanvas().style.cursor = 'pointer');
  const hoverOff = () => (map.getCanvas().style.cursor = '');

  function removeLayers(o: Overlay) {
    for (const id of layerIds(o)) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    for (const id of tappable(o)) {
      map.off('mouseenter', id, hoverOn);
      map.off('mouseleave', id, hoverOff);
    }
    if (map.getSource(`kml-${o.id}`)) map.removeSource(`kml-${o.id}`);
  }

  function refresh(o: Overlay) {
    (map.getSource(`kml-${o.id}`) as GeoJSONSource | undefined)?.setData(features(o));
    opts.changed?.();
    o.doc.groundOverlays.forEach((g, i) => {
      const id = `kml-${o.id}-image-${i}`;
      if (!map.getLayer(id)) return;
      map.setLayoutProperty(id, 'visibility', o.visible && g.visible && folderShown(o, g.folder) ? 'visible' : 'none');
      (map.getSource(id) as maplibregl.ImageSource).setCoordinates(g.corners.map(project(o)) as [[number, number], [number, number], [number, number], [number, number]]);
    });
    for (const id of [`kml-${o.id}-fill`, `kml-${o.id}-outline`, `kml-${o.id}-line`, `kml-${o.id}-icon`]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', o.visible ? 'visible' : 'none');
    }
  }

  function assetUrl(o: Overlay, href: string): string | undefined {
    const key = assetKey(o.assets, o.base, href);
    if (!key) return undefined;
    let url = o.urls.get(key);
    if (!url) {
      url = URL.createObjectURL(o.assets.get(key)!);
      o.urls.set(key, url);
    }
    return url;
  }

  function bounds(o: Overlay): maplibregl.LngLatBounds | undefined {
    const b = new maplibregl.LngLatBounds();
    let any = false;
    const add = (c: Position) => {
      b.extend(c as [number, number]);
      any = true;
    };
    for (const f of features(o).features) eachPosition(f.geometry, add);
    for (const g of o.doc.groundOverlays) if (g.visible && folderShown(o, g.folder)) g.corners.forEach(add);
    // Everything hidden: frame the whole file.
    if (!any) for (const p of o.doc.placemarks) for (const g of p.geometries) eachPosition(g, add);
    return any ? b : undefined;
  }

  function zoomTo(o: Overlay) {
    const b = bounds(o);
    if (!b) return;
    const narrow = window.matchMedia('(max-width: 700px)').matches;
    map.fitBounds(b, { padding: narrow ? 30 : 60, maxZoom: 18, duration: 600 });
  }

  // ------------------------------------------------------------ adding

  async function addFile(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let read;
    try {
      read = await readOverlayFile(file.name, bytes);
    } catch (e) {
      opts.status(`${esc(file.name)}: ${esc((e as Error).message)}`, true);
      return;
    }
    const { doc, assets, base } = read;
    const bitmaps = new Map<string, ImageBitmap>();
    // Decode bundled icons up front so the map can draw them when it asks.
    const hrefs = new Set(doc.placemarks.map((p) => p.style.icon?.href ?? '').filter(Boolean));
    for (const href of hrefs) {
      const key = assetKey(assets, base, href);
      if (!key || bitmaps.has(key)) continue;
      try {
        bitmaps.set(key, await createImageBitmap(assets.get(key)!));
      } catch {
        // Not an image this browser can read: drawn as a dot.
      }
    }
    const saved = opts.readPref(`kmlDatum.${file.name}`);
    const guess = guessDatum(file.name, doc);
    const o: Overlay = {
      id: nextId++,
      fileName: file.name,
      name: doc.name || file.name.replace(/\.(kml|kmz|geojson|json)$/i, '').replace(/_/g, ' '),
      doc,
      assets,
      urls: new Map(),
      bitmaps,
      base,
      visible: true,
      folderOn: doc.folders.map((f) => f.visible),
      placemarkOn: doc.placemarks.map((p) => p.visible),
      datum: saved === 'nad83' || saved === 'wgs84' ? saved : guess.datum,
      datumNote: saved ? '' : guess.note,
    };
    overlays.push(o);
    // isStyleLoaded() is false while any source is still loading, so track the style ourselves.
    if (styleReady) addLayers(o);
    render();
    const shownCount = o.doc.placemarks.filter((p) => shown(o, p)).length;
    const total = o.doc.placemarks.length;
    if (!total && !o.doc.groundOverlays.length) {
      opts.status(`<strong>${esc(file.name)}</strong> has nothing that can be drawn on a map.`, true);
      return;
    }
    const skipped = describeSkipped(o.doc);
    opts.status(
      `Added map layer <strong>${esc(o.name)}</strong>: ${total} placemark${total === 1 ? '' : 's'}` +
        (shownCount < total ? `, ${total - shownCount} hidden in the file (switch them on under Folders)` : '') +
        '.' +
        (skipped ? `<br><span class="muted">${esc(skipped)}</span>` : ''),
    );
    // Go to it unless it's already in view.
    const b = bounds(o);
    const view = map.getBounds();
    const within = b && (view.contains(b.getNorthEast()) || view.contains(b.getSouthWest()) || b.contains(view.getCenter()));
    // On a map of the whole world it can be in view and still be a speck.
    const across = b ? Math.hypot(map.project(b.getNorthEast()).x - map.project(b.getSouthWest()).x, map.project(b.getNorthEast()).y - map.project(b.getSouthWest()).y) : 0;
    if (b && (!within || across < 80)) zoomTo(o);
  }

  function describeSkipped(doc: KmlDocument): string {
    const s = doc.skipped;
    const parts: string[] = [];
    if (s.networkLinks) parts.push(`${s.networkLinks} network link${s.networkLinks === 1 ? '' : 's'}`);
    if (s.models) parts.push(`${s.models} 3D model${s.models === 1 ? '' : 's'}`);
    if (s.photoOverlays) parts.push(`${s.photoOverlays} photo overlay${s.photoOverlays === 1 ? '' : 's'}`);
    const unloaded = doc.groundOverlays.filter((g) => /^[a-z]+:/i.test(g.href)).length;
    if (unloaded) parts.push(`${unloaded} image overlay${unloaded === 1 ? '' : 's'} from the web`);
    return parts.length ? `Not shown: ${parts.join(', ')}.` : '';
  }

  function remove(o: Overlay) {
    removeLayers(o);
    for (const url of o.urls.values()) URL.revokeObjectURL(url);
    for (const b of o.bitmaps.values()) b.close();
    overlays.splice(overlays.indexOf(o), 1);
    if (popupOf === o) popup?.remove();
    render();
  }

  // ------------------------------------------------------------ tapping

  let popupOf: Overlay | undefined;

  /** Show the placemark under a tap, if any. Returns whether one was hit. */
  function handleClick(at: maplibregl.Point, tolerance: number): boolean {
    const layers = overlays.filter((o) => o.visible).flatMap((o) => tappable(o).filter((id) => map.getLayer(id)));
    if (!layers.length) return false;
    const box: [[number, number], [number, number]] = [
      [at.x - tolerance, at.y - tolerance],
      [at.x + tolerance, at.y + tolerance],
    ];
    const hits = map.queryRenderedFeatures(box, { layers });
    if (!hits.length) return false;
    // Points before lines before areas, then the top-most overlay.
    const rank = (f: MapGeoJSONFeature) => ({ point: 0, line: 1, polygon: 2 })[f.properties.kind as string] ?? 3;
    // An area counts when the tap is on its edge, or inside it when it's filled.
    const inside = new Set(map.queryRenderedFeatures(at, { layers: layers.filter((id) => id.endsWith('-fill')) }).map((f) => `${f.layer.id}:${f.properties.fid}`));
    const best = hits
      .filter((f) => !f.layer.id.endsWith('-fill') || (Number(f.properties.fillOpacity) > 0 && inside.has(`${f.layer.id}:${f.properties.fid}`)))
      .sort((a, b) => rank(a) - rank(b))[0];
    if (!best) return false;
    const id = Number(best.layer.id.split('-')[1]);
    const o = overlays.find((x) => x.id === id);
    const p = o?.doc.placemarks[Number(best.properties.fid)];
    if (!o || !p) return false;
    showPopup(o, p, map.unproject(at));
    return true;
  }

  function showPopup(o: Overlay, p: KmlPlacemark, at: maplibregl.LngLat) {
    popup?.remove();
    const image = (src: string) => assetUrl(o, src);
    let body = '';
    if (p.style.balloon && !/^\s*<b>\$\[name\]<\/b><br\/?>\$\[description\]\s*$/i.test(p.style.balloon)) {
      body = sanitizeHtml(fillBalloon(p.style.balloon, p.name, p.description, p.data), image);
    } else if (p.description) {
      body = /<[a-z][\s\S]*>/i.test(p.description) ? sanitizeHtml(p.description, image) : `<p>${esc(p.description).replace(/\n/g, '<br>')}</p>`;
    } else if (p.data.length) {
      body = `<table>${p.data.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
    }
    const where = folderPath(o, p.folder);
    const point = p.geometries.length === 1 && p.geometries[0].type === 'Point' ? (p.geometries[0].coordinates as number[]) : undefined;
    const coords = point
      ? `<p class="kml-coords">${point[1].toFixed(8)}, ${point[0].toFixed(8)} <span class="muted">${o.datum === 'nad83' ? 'NAD83(2011)' : 'WGS84'} as written</span></p>`
      : '';
    const uploaded = opts.uploaded?.(o.fileName);
    const html =
      `<div class="kml-pop"><h3>${esc(p.name || kindName(p))}</h3>` +
      (body ? `<div class="kml-desc">${body}</div>` : '') +
      coords +
      sourceRows([
        ['File', o.fileName],
        // The layer as Map layers lists it, when the file gives it a name of its own.
        ['Layer', namedForFile(o) ? undefined : o.name],
        ['Folder', where],
        ['Uploaded', uploaded?.day],
        ['Version', uploaded?.version],
      ]) +
      '</div>';
    const narrow = window.matchMedia('(max-width: 700px)').matches;
    popup = new maplibregl.Popup({ className: 'kml-popup', maxWidth: narrow ? '92vw' : '380px', focusAfterOpen: false })
      .setLngLat(point ? (project(o)(point) as [number, number]) : at)
      .setHTML(html)
      .addTo(map);
    // Keep it inside the map, which on a phone is only the top half of the screen.
    const desc = popup.getElement().querySelector<HTMLElement>('.kml-desc');
    if (desc) desc.style.maxHeight = `${Math.max(120, map.getContainer().clientHeight * 0.4 - 60)}px`;
    popup.setLngLat(popup.getLngLat());
    popupOf = o;
  }

  /** The layer goes by its file's name, so the list and pop-ups give just the one. */
  function namedForFile(o: Overlay): boolean {
    const stem = o.fileName.replace(/\.(kml|kmz|geojson|json)$/i, '');
    return o.name === o.fileName || o.name === stem || o.name === stem.replace(/_/g, ' ') || o.name.replace(/ /g, '_') === stem;
  }

  function folderPath(o: Overlay, f: number): string {
    const names: string[] = [];
    for (; f >= 0; f = o.doc.folders[f].parent) names.unshift(o.doc.folders[f].name);
    return names.join(' › ');
  }

  // ------------------------------------------------------------ sidebar

  function render() {
    const list = $('#overlay-list');
    $('#overlay-row').classList.toggle('has-overlays', overlays.length > 0);
    list.innerHTML = overlays.map(itemHtml).join('');
    opts.changed?.();
  }

  /** Every placemark that is showing, layer by layer, for a list of what is on the map. */
  function listed(): ListedPlacemark[] {
    return overlays
      .filter((o) => o.visible)
      .flatMap((o) => o.doc.placemarks.filter((p) => shown(o, p)).map((p) => ({ overlay: o.id, fid: p.fid, file: o.name, name: p.name, kind: p.kind })));
  }

  /** Go to a placemark and open its pop-up, as a tap on it would. */
  function show(overlay: number, fid: number) {
    const o = overlays.find((x) => x.id === overlay);
    const p = o?.doc.placemarks[fid];
    if (!o || !p) return;
    const b = new maplibregl.LngLatBounds();
    let any = false;
    for (const g of p.geometries)
      eachPosition(moveGeometry(g, project(o)), (c) => {
        b.extend(c as [number, number]);
        any = true;
      });
    if (!any) return;
    const narrow = window.matchMedia('(max-width: 700px)').matches;
    map.fitBounds(b, { padding: narrow ? 40 : 80, maxZoom: Math.max(map.getZoom(), 18), duration: 600 });
    // The pop-up hangs from its place on the map, so it rides along as the map moves there.
    showPopup(o, p, b.getCenter());
  }

  function itemHtml(o: Overlay): string {
    const total = o.doc.placemarks.length;
    const swatch = swatchColor(o);
    const folders = o.doc.folders.filter((f) => f.count > 0 || o.doc.groundOverlays.some((g) => g.folder === f.id));
    return `<li class="overlay" data-overlay="${o.id}">
      <div class="overlay-head">
        <label class="check"><input type="checkbox" data-act="visible" ${o.visible ? 'checked' : ''} />
          <span class="swatch" style="background:${swatch}"></span><strong>${esc(o.name)}</strong></label>
        <button class="icon-btn" data-act="zoom" title="Zoom to ${esc(o.name)}" aria-label="Zoom to ${esc(o.name)}">${ZOOM_ICON}</button>
        <button class="icon-btn" data-act="remove" title="Remove ${esc(o.name)}" aria-label="Remove ${esc(o.name)}">${REMOVE_ICON}</button>
      </div>
      <div class="overlay-meta">${total} placemark${total === 1 ? '' : 's'}${o.doc.groundOverlays.length ? `, ${o.doc.groundOverlays.length} image${o.doc.groundOverlays.length === 1 ? '' : 's'}` : ''} ${namedForFile(o) ? '' : ` · ${esc(o.fileName)}`}</div>
      <label class="overlay-datum"><span>Coordinates</span>
        <select data-act="datum">
          <option value="wgs84" ${o.datum === 'wgs84' ? 'selected' : ''}>WGS84 (KML standard)</option>
          <option value="nad83" ${o.datum === 'nad83' ? 'selected' : ''}>NAD83(2011)</option>
        </select>
      </label>
      ${o.datumNote ? `<div class="overlay-meta">${esc(o.datumNote)}</div>` : ''}
      ${folders.length ? `<details class="overlay-folders"><summary>Folders</summary>${folderTree(o, -1, folders)}</details>` : ''}
    </li>`;
  }

  function folderTree(o: Overlay, parent: number, folders: KmlFolder[]): string {
    const here = folders.filter((f) => f.parent === parent);
    if (!here.length) return '';
    return `<ul>${here
      .map(
        (f) => `<li><label class="check"><input type="checkbox" data-act="folder" data-folder="${f.id}" ${o.folderOn[f.id] ? 'checked' : ''} />
          <span>${esc(f.name)} <span class="muted">${f.count}</span></span></label>${folderTree(o, f.id, folders)}</li>`,
      )
      .join('')}</ul>`;
  }

  /** The overlay's most used line or icon color, for its swatch in the list. */
  function swatchColor(o: Overlay): string {
    const counts = new Map<string, number>();
    for (const p of o.doc.placemarks) {
      const c = p.kind === 'point' ? p.style.icon?.color?.color : p.style.line?.color?.color;
      // White is Google Earth's default; prefer a color that says something.
      if (c) counts.set(c, (counts.get(c) ?? 0) + (c === '#ffffff' ? 0.001 : 1));
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#f5d50b';
  }

  $('#overlay-list').addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const o = overlayOf(el);
    if (!o) return;
    if (el.dataset.act === 'visible') {
      o.visible = (el as HTMLInputElement).checked;
      if (!o.visible && popupOf === o) popup?.remove();
    } else if (el.dataset.act === 'folder') {
      const f = Number(el.dataset.folder);
      const on = (el as HTMLInputElement).checked;
      // Like Google Earth: switching a folder sets everything inside it.
      const inside = (x: number) => {
        for (let p = x; p >= 0; p = o.doc.folders[p].parent) if (p === f) return true;
        return false;
      };
      o.doc.folders.forEach((x) => inside(x.id) && (o.folderOn[x.id] = on));
      o.doc.placemarks.forEach((p) => inside(p.folder) && (o.placemarkOn[p.fid] = on));
      o.doc.groundOverlays.forEach((g) => inside(g.folder) && (g.visible = on));
      // Switching something on inside a hidden folder shows the folders around it.
      if (on) for (let p = o.doc.folders[f].parent; p >= 0; p = o.doc.folders[p].parent) o.folderOn[p] = true;
      render();
      $<HTMLDetailsElement>(`[data-overlay="${o.id}"] .overlay-folders`)?.setAttribute('open', '');
    } else if (el.dataset.act === 'datum') {
      o.datum = el.value as OverlayDatum;
      o.datumNote = '';
      opts.writePref(`kmlDatum.${o.fileName}`, o.datum);
      popup?.remove();
      render();
    }
    refresh(o);
  });

  $('#overlay-list').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    const o = btn && overlayOf(btn);
    if (!o) return;
    if (btn.dataset.act === 'zoom') zoomTo(o);
    else if (btn.dataset.act === 'remove') remove(o);
  });

  const overlayOf = (el: Element) => overlays.find((o) => String(o.id) === el.closest<HTMLElement>('[data-overlay]')?.dataset.overlay);

  render();

  return {
    addFile,
    handleClick,
    /** Re-add every overlay after the basemap style is swapped. */
    styleLoaded() {
      styleReady = true;
      for (const o of overlays) addLayers(o);
    },
    /** The job's imagery alignment changed: NAD83 overlays move with it. */
    realign() {
      for (const o of overlays) if (o.datum === 'nad83') refresh(o);
    },
    count: () => overlays.length,
    listed,
    show,
    /** Take a layer off the map by the name of the file it came from. */
    removeFile(fileName: string) {
      const o = overlays.find((x) => x.fileName === fileName);
      if (o) remove(o);
    },
  };
}

/** Pad an image so the point at fractions (ax, ay) of it is at the center. */
function centerOn(image: ImageData, ax: number, ay: number): ImageData {
  if (Math.abs(ax - 0.5) < 0.01 && Math.abs(ay - 0.5) < 0.01) return image;
  const w = Math.ceil(2 * Math.max(ax, 1 - ax) * image.width);
  const h = Math.ceil(2 * Math.max(ay, 1 - ay) * image.height);
  const out = new ImageData(w, h);
  const dx = Math.round(w / 2 - ax * image.width);
  const dy = Math.round(h / 2 - ay * image.height);
  for (let y = 0; y < image.height; y++) {
    const row = image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4);
    out.data.set(row, ((y + dy) * w + dx) * 4);
  }
  return out;
}

function moveGeometry<G extends Geometry>(g: G, move: (c: Position) => Position): G {
  switch (g.type) {
    case 'Point':
      return { ...g, coordinates: move(g.coordinates) };
    case 'LineString':
      return { ...g, coordinates: g.coordinates.map(move) };
    case 'Polygon':
      return { ...g, coordinates: g.coordinates.map((r) => r.map(move)) };
    default:
      return g;
  }
}

function eachPosition(g: Geometry, fn: (c: Position) => void) {
  if (g.type === 'Point') fn(g.coordinates);
  else if (g.type === 'LineString') g.coordinates.forEach(fn);
  else if (g.type === 'Polygon') g.coordinates.forEach((r) => r.forEach(fn));
}

function kindName(p: KmlPlacemark) {
  return { point: 'Point', line: 'Line', polygon: 'Area' }[p.kind];
}

function luminance(hex: string) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

const ZOOM_ICON =
  '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg>';
const REMOVE_ICON =
  '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg>';
