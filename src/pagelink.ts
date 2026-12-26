// What a link to the map page can ask it to open on, beside ?point=, ?since=
// and ?plan=1: a basemap, a place seen from an angle, a tab. The guided tour's
// links are made of these (src/tourstops.ts), and so can anyone's be.

export const BASEMAPS = ['streets', 'satellite', 'topo', 'grid'] as const;
export const SHOWS = ['files', 'layers', 'points', 'lines', 'calibration', 'info'] as const;

export interface View {
  lat: number;
  lon: number;
  zoom: number;
  /** Degrees from straight down: past a few, the map is in 3D. */
  pitch: number;
  /** Which way is up on the screen, in degrees from north. */
  bearing: number;
}

export interface PageLink {
  /** ?basemap=satellite: for this visit, not the person's own choice from now on. */
  basemap?: (typeof BASEMAPS)[number];
  /** ?at=37.05,-122.22,17,60,30: latitude, longitude, zoom, and if wanted tilt and bearing. */
  at?: View;
  /** ?show=calibration: the tab to have open. */
  show?: (typeof SHOWS)[number];
  /** ?tour=3: a stop of the guided tour. */
  tour?: number;
}

const oneOf = <T extends string>(list: readonly T[], v: string | null): T | undefined => list.find((x) => x === v);

function view(text: string | null): View | undefined {
  const parts = text?.split(',') ?? [];
  if (parts.length < 3 || parts.length > 5 || parts.some((p) => !p.trim())) return undefined;
  const [lat, lon, zoom, pitch = 0, bearing = 0] = parts.map(Number);
  if (![lat, lon, zoom, pitch, bearing].every(Number.isFinite)) return undefined;
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180 || zoom < 0 || zoom > 24 || pitch < 0 || pitch > 85) return undefined;
  return { lat, lon, zoom, pitch, bearing };
}

/** What a page address asks for. Anything it asks wrongly is left out. */
export function pageLink(search: string): PageLink {
  const q = new URLSearchParams(search);
  const tour = Number(q.get('tour'));
  return {
    basemap: oneOf(BASEMAPS, q.get('basemap')),
    at: view(q.get('at')),
    show: oneOf(SHOWS, q.get('show')),
    tour: Number.isInteger(tour) && tour > 0 ? tour : undefined,
  };
}
