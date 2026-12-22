// The measurements behind a job's points, as lines on the map: a total station
// shot runs from the point the instrument stood on to the point it measured,
// and a GNSS baseline from the base to the rover's point. Each kind can be
// switched on and off.

import type maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import type { FeatureCollection, LineString } from 'geojson';
import type { RecordIndex } from './properties';
import { text_ } from './xml';

export type ObservationKind = 'shot' | 'baseline';

/** One line to draw, between two of the job's points by name. */
export interface Observation {
  kind: ObservationKind;
  /** The point the instrument, or the base receiver, stood on. */
  from: string;
  /** The point that was measured. */
  to: string;
  /** A shot to the setup's backsight. */
  backsight: boolean;
}

/**
 * The shots and baselines in a JobXML FieldBook, from its point records that
 * aren't deleted. A point measured several times from one setup (rounds, both
 * faces, a check shot) is one line.
 */
export function jobObservations(records: Element[], index: RecordIndex): Observation[] {
  const lines = new Map<string, Observation>();
  const add = (kind: ObservationKind, from: string, to: string, backsight: boolean) => {
    if (!from || !to || from === to) return;
    const key = `${kind}\n${from}\n${to}`;
    const line = lines.get(key);
    if (line) line.backsight ||= backsight;
    else lines.set(key, { kind, from, to, backsight });
  };
  for (const r of records) {
    const name = text_(r, 'Name');
    const station = index.get('StationRecord', text_(r, 'StationID'));
    if (station) {
      // The mean of the rounds to a backsight is classed as a mean, so go by the setup too.
      const backsight = index.get('BackBearingRecord', text_(r, 'BackBearingID'));
      add('shot', text_(station, 'StationName'), name, text_(r, 'Classification') === 'BackSight' || (!!backsight && text_(backsight, 'BackSight') === name));
    } else {
      add('baseline', text_(r, 'RTK_Base'), name, false);
    }
  }
  return [...lines.values()];
}

export type ObservationFeatures = FeatureCollection<LineString, { kind: ObservationKind; backsight: boolean; to: string; part?: number }>;

/** What a job has to draw, for the switches' labels. */
export interface ObservationCounts {
  shots: number;
  /** Points the instrument was set up on. */
  setups: number;
  baselines: number;
  bases: number;
}

interface Located {
  name: string;
  deleted: boolean;
  coords: { mapLat?: number; mapLon?: number };
}

/**
 * The lines between the points as they now sit on the map. A line whose
 * instrument point or measured point isn't on the map is left out.
 */
export function observationFeatures(observations: Observation[] | undefined, points: Located[]): { features: ObservationFeatures; counts: ObservationCounts } {
  // Of several points with one name, the last one that's on the map is the point.
  const at = new Map<string, [number, number]>();
  for (const p of points) {
    if (!p.deleted && p.coords.mapLat !== undefined && p.coords.mapLon !== undefined) at.set(p.name, [p.coords.mapLon, p.coords.mapLat]);
  }
  const features: ObservationFeatures = { type: 'FeatureCollection', features: [] };
  const from = { shot: new Set<string>(), baseline: new Set<string>() };
  const drawn = { shot: 0, baseline: 0 };
  for (const o of observations ?? []) {
    const [a, b] = [at.get(o.from), at.get(o.to)];
    if (!a || !b) continue;
    from[o.kind].add(o.from);
    drawn[o.kind]++;
    features.features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [a, b] }, properties: { kind: o.kind, backsight: o.backsight, to: o.to } });
  }
  return { features, counts: { shots: drawn.shot, setups: from.shot.size, baselines: drawn.baseline, bases: from.baseline.size } };
}

/** Every layer this module adds, bottom first. */
export const OBSERVATION_LAYERS = ['observations-picked-glow', 'observations-baselines', 'observations-shots', 'observations-backsights', 'observations-picked'];

/** The glow behind the line that measured the picked point: the yellow of the picked point's ring and of a picked line. */
const PICKED_GLOW = '#ffd43b';
/** The line itself, drawn over its glow: dark enough to read on the yellow, on streets and on imagery. */
const PICKED_LINE = '#c92a2a';

/** The point picked, by its file among those shown and its name: what the lines to it are known by. */
export interface PickedPoint {
  part: number;
  name: string;
}

/** Map filter for the lines that measured a point, of the kinds switched on. */
export function pickedFilter(picked: PickedPoint | undefined, kinds: ObservationKind[]): maplibregl.FilterSpecification {
  if (!picked || !kinds.length) return ['==', ['get', 'kind'], ''];
  return ['all', ['==', ['get', 'to'], picked.name], ['==', ['get', 'part'], picked.part], ['in', ['get', 'kind'], ['literal', kinds]]];
}

/** Line colors that read on the street map, and on imagery. */
const COLORS = {
  shot: { streets: '#0b7285', satellite: '#66d9e8' },
  baseline: { streets: '#9c36b5', satellite: '#eebefa' },
};

export function initObservationLines(map: maplibregl.Map) {
  let data: ObservationFeatures = { type: 'FeatureCollection', features: [] };
  const shown: Record<ObservationKind, boolean> = { shot: true, baseline: true };
  let picked: PickedPoint | undefined;
  const pickedNow = () => pickedFilter(picked, (Object.keys(shown) as ObservationKind[]).filter((k) => shown[k]));
  const layersOf: Record<ObservationKind, string[]> = { shot: ['observations-shots', 'observations-backsights'], baseline: ['observations-baselines'] };

  /** Add the layers under `before`. Call again after a basemap change. */
  function addLayers(basemap: string, before?: string) {
    if (map.getSource('observations')) return;
    const tone = basemap === 'satellite' ? 'satellite' : 'streets';
    const visibility = (kind: ObservationKind) => (shown[kind] ? 'visible' : 'none');
    // Full precision, like the points, so a line ends exactly on its shot.
    map.addSource('observations', { type: 'geojson', data, maxzoom: 24 });
    const layers: LayerSpecification[] = [
      {
        // Under every line: the one that measured the picked point stands out from the rest.
        id: 'observations-picked-glow',
        type: 'line',
        source: 'observations',
        filter: pickedNow(),
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': PICKED_GLOW, 'line-width': 8, 'line-opacity': 0.85 },
      },
      {
        id: 'observations-baselines',
        type: 'line',
        source: 'observations',
        filter: ['==', ['get', 'kind'], 'baseline'],
        layout: { visibility: visibility('baseline'), 'line-cap': 'round' },
        paint: { 'line-color': COLORS.baseline[tone], 'line-width': 1.25, 'line-opacity': 0.55, 'line-dasharray': [5, 3] },
      },
      {
        id: 'observations-shots',
        type: 'line',
        source: 'observations',
        filter: ['all', ['==', ['get', 'kind'], 'shot'], ['!', ['get', 'backsight']]],
        layout: { visibility: visibility('shot'), 'line-cap': 'round' },
        paint: { 'line-color': COLORS.shot[tone], 'line-width': 1.25, 'line-opacity': 0.8 },
      },
      {
        // A setup's backsight, dashed to tell it from what was measured there.
        // Along a traverse leg the dashes sit on the solid line of the shot
        // taken the other way, so they only show where a point was sighted
        // and never measured to.
        id: 'observations-backsights',
        type: 'line',
        source: 'observations',
        filter: ['all', ['==', ['get', 'kind'], 'shot'], ['get', 'backsight']],
        layout: { visibility: visibility('shot') },
        paint: { 'line-color': COLORS.shot[tone], 'line-width': 1.25, 'line-opacity': 0.8, 'line-dasharray': [3, 3] },
      },
      {
        // And over them, the line itself in a color of its own, solid, so which one it is can't be missed.
        id: 'observations-picked',
        type: 'line',
        source: 'observations',
        filter: pickedNow(),
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': PICKED_LINE, 'line-width': 2.5 },
      },
    ];
    for (const layer of layers) map.addLayer(layer, before && map.getLayer(before) ? before : undefined);
  }

  function update(features: ObservationFeatures) {
    data = features;
    (map.getSource('observations') as GeoJSONSource | undefined)?.setData(data);
  }

  function setVisible(kind: ObservationKind, on: boolean) {
    shown[kind] = on;
    for (const id of layersOf[kind]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    showPicked();
  }

  /** Show which shot or baseline measured the point picked, if any. */
  function setPicked(point: PickedPoint | undefined) {
    picked = point;
    showPicked();
  }

  function showPicked() {
    for (const id of ['observations-picked-glow', 'observations-picked']) if (map.getLayer(id)) map.setFilter(id, pickedNow());
  }

  return { addLayers, update, setVisible, setPicked };
}
