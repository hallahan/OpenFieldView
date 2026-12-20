// Elevation for the topo basemap. The open terrain tiles are fetched once
// and shared: MapLibre shades hills from them, and maplibre-contour traces
// contour lines through them in a worker, so nothing is drawn on a server.

import maplibregl from 'maplibre-gl';
import mlcontour from 'maplibre-contour';
import { TERRAIN_MAXZOOM, TERRAIN_TILES, type TerrainUrls } from './topo';

let urls: TerrainUrls | undefined;

/** The addresses MapLibre asks for elevation and contour tiles at. Set up on first use. */
export function terrainUrls(): TerrainUrls {
  if (urls) return urls;
  const source = new mlcontour.DemSource({
    url: TERRAIN_TILES,
    encoding: 'terrarium',
    maxzoom: TERRAIN_MAXZOOM,
    worker: true,
    // A screen of map is a dozen tiles; keep enough for moving about a site.
    cacheSize: 150,
    timeoutMs: 15_000,
  });
  source.setupMaplibre(maplibregl);
  urls = { dem: source.sharedDemProtocolUrl, contours: (options) => source.contourProtocolUrl(options) };
  return urls;
}
