// The open job's surface (DTM): built from its shots and linework once the
// person asks for it with Make a surface, and again whenever they change,
// with its panel (what's in it, the layer toggles, crossing breaklines) and
// the 3D button on the map.
//
// 3D is a switch, the 3D button. Off, the map looks straight down and only
// turns: a right-drag or two fingers can't tilt it. On, it tilts and turns
// every way, and the land rises, from the job's surface (and the land around
// it) when there is one, else from the open terrain tiles alone. Off again,
// the map goes back to looking straight down, still turned as it was, and the
// heights go, so a flat map asks for none of them.

import type maplibregl from 'maplibre-gl';
import type { FeatureLibrary } from './fxl';
import type { JxlPoint } from './jxl';
import type { LineFigure } from './linework';
import type { Unit } from './properties';
import { dtmInput, type DtmInput } from './dtm';
import { initDtm, type DtmLayers } from './dtmmap';
import { buildSurface, RAMP, surfaceArea, type Surface } from './surface';
import { TERRAIN_MAXZOOM, TERRAIN_TILES } from './topo';
import { esc } from './util';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export interface SurfaceViewOptions {
  map: maplibregl.Map;
  /** Glyph font for contour labels. */
  font: string[];
  /** The layer to draw the surface under (linework and points stay on top). */
  before: () => string | undefined;
  /** Whether the job is on the earth, so the land around its surface rises in 3D too. */
  world: () => boolean;
  readPref: (key: string) => string | null;
  writePref: (key: string, value: string) => void;
}

interface Job {
  points: JxlPoint[];
  figures: LineFigure[];
  library?: FeatureLibrary;
  unit: Unit;
}

const NONE: DtmLayers = { contours: false, color: false, hillshade: false };
const DEFAULT: DtmLayers = { contours: true, color: false, hillshade: false };
const EXAGGERATIONS = [1, 2, 3, 5, 10];
/** The land's heights wherever the map is tilted and no surface is up. */
const WORLD_DEM = 'world-dem';
/** Degrees of tilt that still need the land raised, as the map lays itself flat. */
const TILTED = 0.5;
/** How far the map can tilt in 3D: steep enough to look along a hillside. */
const MAX_PITCH = 85;
/** Where the 3D button tilts the map to. */
const TILT = 60;
/** Most crossings listed in the panel; all are ringed on the map. */
const LIST_MAX = 50;

export function initSurfaceView(o: SurfaceViewOptions) {
  const { map } = o;
  // Read by the map layers each time a surface is shown, so it follows the job's units.
  const options = { unit: 1, unitLabel: 'm', font: o.font, before: o.before, world: o.world };
  const dtm = initDtm(map, options);
  let layers = readLayers();
  let hidden = false;
  let shown: { job: Job; surface: Surface; input: DtmInput } | undefined;
  let empty: DtmInput | undefined;
  /** Whether a surface was asked for: none is built for a job until it is. */
  let wanted = false;
  /** The job as it stands, built or not. */
  let latest: Job | null = null;
  /** The 3D button is on: the map may tilt. */
  let on3d = false;

  function readLayers(): DtmLayers {
    try {
      const saved = JSON.parse(o.readPref('dtmLayers') ?? '');
      if (saved && typeof saved === 'object') return { contours: !!saved.contours, color: !!saved.color, hillshade: !!saved.hillshade };
    } catch {
      // No saved choice yet.
    }
    return { ...DEFAULT };
  }

  // Builds run one at a time, each on the newest job, and a short while after
  // the last change: placing a job by hand moves its points every frame.
  let next: Job | null | undefined;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Rebuild the surface of these shots and lines, or clear it (no job). */
  function update(points: JxlPoint[] | undefined, figures: LineFigure[], library: FeatureLibrary | undefined, unit: Unit) {
    latest = points ? { points, figures, library, unit } : null;
    if (!latest) wanted = false;
    schedule();
  }

  function schedule() {
    next = wanted ? latest : null;
    clearTimeout(timer);
    timer = setTimeout(run, shown ? 200 : 0);
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (next !== undefined) {
        const job = next;
        next = undefined;
        await build(job);
      }
    } finally {
      running = false;
    }
  }

  async function build(job: Job | null) {
    shown = undefined;
    empty = undefined;
    if (job) {
      const input = dtmInput(job.points, job.figures, job.library);
      const surface = input.vertices.length >= 3 ? buildSurface(input.vertices, input.lines) : undefined;
      if (surface?.triangles.length) shown = { job, surface, input };
      else empty = input;
    }
    options.unit = job?.unit.meters ?? 1;
    options.unitLabel = job?.unit.label ?? 'm';
    await dtm.set(shown?.surface, shown?.input.plane);
    sync();
    render(latest && !wanted ? latest : job);
  }

  function sync() {
    dtm.setLayers(hidden ? NONE : layers);
    // Over a basemap the land is there to raise even with no surface; a job in its own coordinates has only its surface.
    const can = !!shown || o.world();
    $('#view-3d').hidden = !can;
    // With the button gone, so is 3D: back to straight down once the map is still.
    if (!can && on3d) {
      on3d = false;
      flatten();
    }
    terrain();
  }

  /**
   * Raise the land while 3D is on (or the map is still tilted, laying itself
   * flat): the surface's heights when it is up, the open terrain tiles otherwise.
   */
  function terrain() {
    const tilted = on3d || map.getPitch() > TILTED;
    const surface = tilted && !!shown && !hidden;
    if (surface !== dtm.is3d()) dtm.set3d(surface);
    const world = tilted && !surface && o.world();
    const has = map.getTerrain()?.source === WORLD_DEM;
    if (world && !has) {
      if (!map.getSource(WORLD_DEM)) {
        map.addSource(WORLD_DEM, { type: 'raster-dem', tiles: [TERRAIN_TILES], tileSize: 256, encoding: 'terrarium', maxzoom: TERRAIN_MAXZOOM });
      }
      map.setTerrain({ source: WORLD_DEM, exaggeration: dtm.exaggeration() });
    } else if (!world && has) map.setTerrain(null);
    const toggle = $('#toggle-3d');
    toggle.classList.toggle('active', on3d);
    toggle.setAttribute('aria-pressed', String(on3d));
    $('#dtm-exaggeration').hidden = !on3d;
  }

  /**
   * Stand the camera on the ground again. The map keeps it at the height the
   * land had when a tilt or a flight began, so heights that come in after the
   * end of it leave the camera where it was: under the ground on high land,
   * with nothing on the map at all.
   */
  function stand() {
    if (!map.getTerrain() || map.isMoving()) return;
    const ground = map.queryTerrainElevation(map.getCenter());
    if (ground !== null && Math.abs(ground - map.getCenterElevation()) > 0.5) map.jumpTo({ center: map.getCenter() });
  }

  function render(job: Job | null) {
    const row = $('#dtm-row');
    row.hidden = !job;
    $('#dtm-controls').hidden = !shown;
    $('#dtm-make').hidden = !job || wanted;
    if (!job) return;
    if (!wanted) {
      $('#dtm-status').textContent = 'Contours, elevation colors and hillshade, from the ground shots and breaklines of the jobs on the map.';
      $('#dtm-crossings').innerHTML = '';
      return;
    }
    if (!shown) {
      $('#dtm-status').textContent =
        empty && empty.vertices.length
          ? 'Too few ground shots for a surface.'
          : 'No ground shots in this job, so no surface. Shots coded with a feature the library puts in the surface (or that the crew recorded as ground) make one.';
      $('#dtm-crossings').innerHTML = '';
      return;
    }
    const { surface, input } = shown;
    const info = dtm.info()!;
    const u = job.unit.label;
    const n = (v: number) => `${Number(v.toFixed(2))}`;
    const why = {
      attributes: 'The shots the crew recorded as ground',
      library: `The shots whose feature ${esc(job.library?.name ?? 'the library')} puts in the surface`,
      all: 'With no feature library, every coded shot except control and checks',
    }[input.basis];
    $('#dtm-status').innerHTML =
      `${surface.vertices.length} ground shots and ${input.lines.length} breaklines, ${area(surfaceArea(surface), job.unit)}, ` +
      `elevations ${n(info.range[0])} to ${n(info.range[1])} ${esc(u)}. ${why}; lines of them are breaklines. ` +
      `Contours every ${n(info.interval)} ${esc(u)}, heavier every ${n(info.indexInterval)}.` +
      (surface.duplicates.length ? ` ${surface.duplicates.length} shot${surface.duplicates.length > 1 ? 's' : ''} at the same spot as another left out.` : '');
    $('#dtm-ramp .ramp-bar').style.background = `linear-gradient(to right, ${RAMP.map(([t, c]) => `${c} ${t * 100}%`).join(', ')})`;
    $('#dtm-ramp .ramp-ends').innerHTML = `<span>${n(info.range[0])} ${esc(u)}</span><span>${n(info.range[1])} ${esc(u)}</span>`;
    renderToggles();
    const crossings = surface.crossings;
    $('#dtm-crossings').innerHTML = crossings.length
      ? `<p><strong>${crossings.length} breakline${crossings.length > 1 ? 's cross' : ' crossing'}</strong>, ringed in pink. The surface keeps the first line at each.</p><ul>${crossings
          .slice(0, LIST_MAX)
          .map(
            (c, i) =>
              `<li><button class="link" data-crossing="${i}">${esc(c.a.code)} ${esc(c.a.from)}–${esc(c.a.to)} × ${esc(c.b.code)} ${esc(c.b.from)}–${esc(c.b.to)}</button> <span class="muted">${n(Math.abs(c.dz) / job.unit.meters)} ${esc(u)} apart in elevation</span></li>`,
          )
          .join('')}${crossings.length > LIST_MAX ? `<li class="muted">and ${crossings.length - LIST_MAX} more</li>` : ''}</ul>`
      : '<p class="muted">No breaklines cross.</p>';
  }

  function renderToggles() {
    document.querySelectorAll<HTMLInputElement>('#dtm-row input[data-dtm]').forEach((i) => (i.checked = layers[i.dataset.dtm as keyof DtmLayers]));
    $('#dtm-ramp').hidden = !layers.color;
  }

  function area(m2: number, unit: Unit): string {
    if (unit.meters < 0.5) return `${(m2 / 4046.8564224).toFixed(2)} ac`;
    return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2)} m²`;
  }

  function setLayers(nextLayers: DtmLayers) {
    layers = nextLayers;
    o.writePref('dtmLayers', JSON.stringify(layers));
    renderToggles();
    sync();
  }

  /**
   * 3D on: the map may tilt, and tilts to show the land rising. Off: it goes
   * back to looking straight down, turned as it was, and can't tilt again
   * until 3D is on.
   */
  function set3d(on: boolean) {
    if (on === on3d) return;
    on3d = on;
    if (on) {
      if (shown && !layers.contours && !layers.color && !layers.hillshade) setLayers({ ...layers, hillshade: true });
      // Before the move: changing the limit while the camera moves stops the move.
      map.setMaxPitch(MAX_PITCH);
      map.easeTo({ pitch: TILT, duration: 800 });
    } else {
      map.easeTo({ pitch: 0, duration: 600 });
      flatten();
    }
    terrain();
  }

  /**
   * Lock the map looking straight down once it is still (at the end of the
   * move to straight down, or of whatever cut it short), so that turning it
   * with a right-drag or two fingers can't tilt it. Locking a map still
   * tilted brings it straight down at once.
   */
  function flatten() {
    const lock = () => {
      if (on3d) return;
      // Changing the limit while the camera moves stops the move: wait for it to stop.
      if (map.isMoving()) map.once('moveend', () => setTimeout(lock));
      else if (map.getMaxPitch() !== 0) map.setMaxPitch(0);
    };
    // After the move just asked for has started (or, with reduced motion, already ended).
    setTimeout(lock);
  }

  $('#dtm-make').addEventListener('click', () => {
    wanted = true;
    $('#dtm-make').hidden = true;
    $('#dtm-status').textContent = 'Making the surface…';
    schedule();
  });
  document.querySelectorAll<HTMLInputElement>('#dtm-row input[data-dtm]').forEach((i) =>
    i.addEventListener('change', () => setLayers({ ...layers, [i.dataset.dtm!]: i.checked })),
  );
  $('#dtm-crossings').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-crossing]');
    const c = b && shown?.surface.crossings[Number(b.dataset.crossing)];
    if (!c || !shown) return;
    map.flyTo({ center: shown.input.plane.toLonLat(c.x, c.y), zoom: Math.max(map.getZoom(), 20) });
  });
  // One button: 3D on lets the map tilt (and tilts it), off lays it flat and keeps it so.
  $('#toggle-3d').addEventListener('click', () => set3d(!on3d));
  const select = $<HTMLSelectElement>('#dtm-exaggeration');
  select.innerHTML = EXAGGERATIONS.map((x) => `<option value="${x}">${x}×</option>`).join('');
  select.value = String(dtm.exaggeration());
  select.title = 'Heights drawn this many times over in 3D';
  select.addEventListener('change', () => {
    const x = Number(select.value);
    void dtm.setExaggeration(x);
    if (map.getTerrain()?.source === WORLD_DEM) map.setTerrain({ source: WORLD_DEM, exaggeration: x });
  });
  map.on('pitch', terrain);
  map.on('idle', stand);
  map.on('sourcedata', (e) => {
    if (e.tile && e.sourceId === map.getTerrain()?.source) stand();
  });
  // The map starts in 2D, looking straight down.
  map.setMaxPitch(0);

  return {
    update,
    /** 3D from the start, for a page link that asks for a tilt. Who asks moves the map: the land rises as it tilts. */
    start3d() {
      if (on3d) return;
      on3d = true;
      map.setMaxPitch(MAX_PITCH);
    },
    /** A different job is open: its surface waits to be asked for. */
    newJob() {
      wanted = false;
    },
    /** Put the surface back on the map after the basemap style changes, and the land's heights if the map is tilted. */
    refresh() {
      dtm.refresh();
      sync();
    },
    /** Hide the surface while the Jobs view shows its pins instead. */
    setHidden(on: boolean) {
      if (on === hidden) return;
      hidden = on;
      sync();
    },
  };
}
