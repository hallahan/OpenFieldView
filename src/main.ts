import maplibregl, { type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import type { FeatureCollection, Point } from 'geojson';
import { calibrationHtml } from './calibrationview';
import { PRESETS } from './crs';
import proj4 from 'proj4';
import { applyPlaneAdjustment, currentEpoch, nad83ToWgs84, NAD83_TO_ITRF2020, removePlaneAdjustment, type Helmert, type PlaneAdjustment } from './datum';
import { pointsToFrame } from './frame';
import { DEFAULT_CONTROLS, jobLibraryName, lookupFeature, parseFxl, type FeatureLibrary } from './fxl';
import { deleteLibrary, getLibrary, listLibraries, saveLibrary } from './librarystore';
import { builtInText, findLibrary, libraryChoices, listShared, sharedText } from './sharedlibraries';
import { initLineMap, LINE_LAYERS } from './linemap';
import { initObservationLines, observationFeatures, OBSERVATION_LAYERS } from './observations';
import { initExport } from './export/ui';
import { parseJxl, type JxlDocument, type JxlPoint, type ObservationType } from './jxl';
import { api, parseBookPath, type BookSummary, type SharedLibrary } from './api';
import { initAiLayers } from './ailayers';
import { initFieldBook } from './fieldbook';
import { droppedFiles } from './folder';
import { initOverlays, isOverlayFile } from './overlays';
import { drawingToDocument, type Drawing } from './c3d';
import { drawingExtent, initDrawingLayers, type Placing } from './drawinglayer';
import { DEFAULT_COLOR as SKETCH_COLOR, isSketchFile, KIND_NAMES } from './sketch';
import { describeFeature } from './sketchtool';
import { initSketch } from './sketchlayer';
import { initMeasure } from './measuretool';
import { factor, heightsOf, lineScale, placeHeightNote, type Heights, type MeasureOptions } from './measure';
import { initAgent } from './agent';
import { findPoint } from './agenttools';
import { figureOutline, lineworkForFiles, parseCode, type LineFigure, type Linework } from './linework';
import { initDirections, isDirectionsFile, parseDirections, type LineRef } from './linedirections';
import { DEFAULT_LABELS, isArea, lineMatches, otherMatches, pointLabel, splitFigures, type FeatureKind, type LabelChoice } from './featurelist';
import { partOf, partPoints, showTogether, type Part, type ShownFile } from './together';
import { initSurfaceView } from './surfaceview';
import { terrainUrls } from './terrain';
import { contourNote, topoStyle, type ContourUnit } from './topo';
import { lineGroups, linesAtPoint, measureFigure, shapeName, type Measures } from './lineprops';
import { gridFitsProjection, projectGrid, resolveProjection, toMeterOf } from './projection';
import { isGgf, readGgf, type Geoid, type GeoidGrid } from './geoid';
import { ServedGeoid, servedGeoid, withTiles } from './geoidtiles';
import { geoidKey, getGeoid, saveGeoid } from './geoidstore';
import { isJob, jobGeoidFile, jobToJxl } from './job';
import { isVce, readVce, vceToJxl } from './vce';
import { isRw5, parseRw5, UNIT_LABELS, type Rw5Units } from './rw5';
import { isPointCsv, METERS, ORDER_HOW, parseCsv, type CsvOrder } from './csv';
import { featureGroups } from './featureprops';
import { initLocalGrid, localStyle, type GridFrame } from './localgrid';
import { mapLinksHtml } from './maplinks';
import { photoKey, photoPoints, photosOf } from './photolinks';
import { groundDelta, IMAGERY_TILES, initImagery, isZero, mercatorShift, type ImageryOffset } from './imagery';
import {
  applyPlacement,
  bearingFromPin,
  canPlace,
  formatDms,
  initialPlacement,
  isPlacement,
  normalizeAngle,
  parseAngle,
  placeGrid,
  removePlacement,
  repin,
  toGrid,
  type Placement,
} from './placement';
import { formatArea, formatProp, latLonDms, unitOf, unitWords, type Prop, type PropGroup, type Unit } from './properties';
import { esc, formatBytes } from './util';
import { isGnss, isPointsFile, isUnknownText, onMap, surveyText, unknownFile } from './open';
import { logJob, saysOf, why } from './gnssjxl';
import { isGnssFile, LOG_FILE, type SolvedLog } from './gnsslogs';
import { solveTogether } from './gnsspool';
import { noaa } from './cors';
import { bundleShapefiles, isDrawing, NAMED_DRAWING, readAnyDrawing } from './drawings';
import { isLevelRun, levelSummary, readLevelRun, type LevelRun } from './level';
import { mergeCredits } from './credits';
import { DEFAULT_UNITS, shownFor, shownUnit, storedUnits, storeUnits, unitChoice, type UnitChoice } from './unitpref';
import { openReport } from './report';
import { pageLink } from './pagelink';
import type { ReportKind } from './reportfacts';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const STREETS = 'https://tiles.openfreemap.org/styles/liberty';
/**
 * The satellite imagery, over white. Turned down it fades toward the white,
 * as it does on a printed plan, and the job stands out from it.
 */
function satelliteStyle(opacity: number): StyleSpecification {
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      imagery: {
        type: 'raster',
        tiles: [IMAGERY_TILES],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics. <a href="https://www.esri.com/">Powered by Esri</a>',
      },
    },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': '#fbfaf6' } },
      { id: 'imagery', type: 'raster', source: 'imagery', paint: { 'raster-opacity': opacity } },
    ],
  };
}

const PALETTE = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#c2255c', '#5c940d', '#6741d9', '#868e96'];

const TYPE_COLORS: Record<ObservationType, string> = {
  GNSS: '#1c7ed6',
  'Total station': '#e8590c',
  Computed: '#ae3ec9',
  'Keyed in': '#2f9e44',
  Other: '#868e96',
};
const TYPE_SHORT: Record<ObservationType, string> = {
  GNSS: 'GNSS',
  'Total station': 'TS',
  Computed: 'Calc',
  'Keyed in': 'Keyed',
  Other: 'Other',
};

/**
 * The file opened in full, as read. Its coordinate system, units and placing
 * are the page's.
 */
let lead: JxlDocument | undefined;
/**
 * What the map shows: the lead's points, then those of the field book's other
 * files that are switched on (together.ts). Without any, the lead itself.
 */
let doc: JxlDocument | undefined;
/** The files in `doc`, the lead first. */
let parts: Part[] = [];
/** The field book's other survey files that are switched on, each read on its own (fieldbook.ts). */
let companions: (ShownFile & { id: string })[] = [];
let selected: number | undefined;
/** The selected line or polygon, by fid. Only one of it and `selected` is set. */
let selectedLine: number | undefined;
/** Whether the properties panel is showing in place of the point list. */
let showingDetail = false;
/**
 * The line, point or field book photo the panel was opened from, which its
 * back button returns to; otherwise it goes back to the list. A photo is
 * known by its file's id in the book.
 */
let back: { point: number } | { line: number } | { photo: string } | undefined;
/** The line a point's panel was opened from. */
const backLine = () => (back && 'line' in back ? back.line : undefined);
/** Point indices in list order, after the filter, for stepping through them. */
let listed: number[] = [];
let colorBy: 'code' | 'type' = 'code';
/** What the Features list shows: the job's points, its lines, or everything else on the map. */
let featureKind: FeatureKind = 'points';
/** What was typed in the list's filter box, kind by kind. */
const filters: Record<FeatureKind, string> = { points: '', lines: '', other: '' };
/** What each point is labeled with on the map, kept on the device. */
const labelChoice: LabelChoice = {
  name: (readPref('label.name') ?? String(DEFAULT_LABELS.name)) === 'true',
  code: (readPref('label.code') ?? String(DEFAULT_LABELS.code)) === 'true',
  elevation: (readPref('label.elevation') ?? String(DEFAULT_LABELS.elevation)) === 'true',
};
let alignToImagery = readPref('alignToImagery') !== 'false';
let showLines = readPref('showLines') !== 'false';
/** The unit lengths are shown and typed in: the person's choice, not the job's (unitpref.ts). */
let units: UnitChoice = storedUnits() ?? DEFAULT_UNITS;
/** Someone is signed in, whose account keeps their unit. */
let signedIn = false;
// Both start off, so a job opens as its points and linework alone. Switched
// on, each stays on for the next job on this device.
let showShots = readPref('showShots') === 'true';
let showBaselines = readPref('showBaselines') === 'true';
// The basemap chosen last on this device.
const savedBasemap = readPref('basemap');
/** What the page's address asks to open on, beside a point: a basemap for the visit, a view, a tab. */
const asked = pageLink(location.search);
// USGS was a choice once; it is no longer, and a device that had it gets the streets.
let basemap: string = asked.basemap ?? (savedBasemap === 'satellite' || savedBasemap === 'topo' || savedBasemap === 'grid' ? savedBasemap : 'streets');
/** How strongly a basemap shows, from a tenth to all of it: each basemap its own, kept on the device. */
function readOpacity(key: string): number {
  const v = Number(readPref(key));
  return v >= 0.1 && v <= 1 ? v : 1;
}
const opacityKey = (name: string) => (name === 'satellite' ? 'imageryOpacity' : `basemapOpacity.${name}`);
let imageryOpacity = readOpacity('imageryOpacity');
/** The other basemaps fade under a veil of the paper's color, as the imagery fades over white. */
let veilOpacity = readOpacity(opacityKey(basemap));
/** How strongly the basemap on show shows. */
const basemapOpacity = () => (basemap === 'satellite' ? imageryOpacity : veilOpacity);
/** Under this the imagery is pale enough that the job is drawn as it is on the light street map. */
const PALE = 0.5;
/** The open job is in assumed coordinates: off the map until placed by hand. */
let assumedJob = false;
/** Showing it in its own coordinates on a plain background rather than on the map. */
let localView = false;
/**
 * With no job open, a drawing whose coordinates fall in no coordinate system
 * in use is shown the way a job in assumed coordinates is: in its own
 * northings and eastings on a plain background. This is the frame it's laid
 * out in.
 */
let drawingFrame: Placement | undefined;
/** Whether the map is the plain background with a grid, not streets or imagery. */
const plainView = () => localView || (!doc && !!drawingFrame);
/**
 * What the job's colors are tuned for: the basemap, but imagery turned well
 * down counts as a light map, where pale linework and white text would be lost.
 */
const tone = () => (plainView() || (basemap === 'satellite' && imageryOpacity < PALE) ? 'streets' : basemap);
let library: FeatureLibrary | undefined;
/** Resolves once the stored libraries have been listed and the last one opened. */
let libraryReady: Promise<void> = Promise.resolve();
let linework: Linework | undefined;
const mapEpoch = currentEpoch();

// Shots can be 0.1 ft apart, so allow zooming well past the basemaps' own
// tiles (they overzoom). MapLibre has no tile coordinates past z25; there
// 0.1 ft in California is about 16 px.
const MAX_ZOOM = 25;

let map: maplibregl.Map;
try {
  map = new maplibregl.Map({
    container: 'map',
    style: basemapStyle(),
    center: [0, 20],
    zoom: 1.5,
    maxZoom: MAX_ZOOM,
    // Whose the map is goes in the menu's small print (renderCredits), not over the map.
    attributionControl: false,
  });
} catch (e) {
  $('#map').innerHTML = `<p class="map-error">The map can't start in this browser (WebGL is unavailable). Points and metadata still work in the panel.<br><small>${esc(String(e))}</small></p>`;
  throw e;
}
map.addControl(new maplibregl.NavigationControl(), 'top-right');
const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true });
map.addControl(geolocate, 'top-right');
// One scale bar, in the unit lengths are shown in (setUnits keeps it so).
const scaleBar = new maplibregl.ScaleControl({ unit: units === 'm' ? 'metric' : 'imperial' });
// Bottom left: on a phone the button that brings the menu back waits at the bottom right.
map.addControl(scaleBar, 'bottom-left');

// The map's picture must fill its box. MapLibre follows the box with a
// ResizeObserver, but it ignores the observer's first report, so a box that
// changes between the map's start and that report (as it can while a phone's
// browser settles its toolbars) leaves the picture short of the menu until
// the box changes again. Seen on an iPhone in Brave. So look again whenever
// the box or the page may have changed size, and catch the map up if it lags.
function fitMap() {
  const box = map.getContainer();
  const canvas = map.getCanvas();
  if (canvas.clientWidth !== box.clientWidth || canvas.clientHeight !== box.clientHeight) map.resize();
  ({ left: mapLeft, right: mapRight } = box.getBoundingClientRect());
}
/** Where the map's left and right edges were last seen (holdMapStill). */
let mapLeft = NaN;
let mapRight = NaN;
/**
 * A panel beside the map came or went (the menu on the left, the features on
 * the right), so an edge of the map moved. Left to itself the map keeps its
 * middle still and everything on it slides sideways by half the panel;
 * instead keep the job where it was on the screen, and only show more or less
 * of the map at that side.
 */
function holdMapStill() {
  const { left, right } = map.getContainer().getBoundingClientRect();
  // How far the map's middle moved on the screen.
  const moved = (left - mapLeft + (right - mapRight)) / 2;
  mapLeft = left;
  mapRight = right;
  if (!moved || isSheet()) return;
  map.resize();
  map.panBy([moved, 0], { animate: false });
}
/**
 * On a phone, drawing and measuring each put their panel under the map in the
 * menu's place, and that panel's height changes as it is used: Draw's with
 * what it holds, Measure's as it is dragged. Meanwhile what is at the top of
 * the map stays where it is, and only its bottom edge comes and goes. Going in
 * or out of either changes the map's height too, so the moment after counts.
 */
let mapHeight = map.getContainer().clientHeight;
let steadyUntil = 0;
const keepMapTop = () => {
  steadyUntil = performance.now() + 1000;
};
map.on('resize', () => {
  const height = map.getContainer().clientHeight;
  const grew = height - mapHeight;
  mapHeight = height;
  const panelUnder = document.body.classList.contains('drawing') || document.body.classList.contains('measuring');
  if (grew && isSheet() && (panelUnder || performance.now() < steadyUntil)) map.panBy([0, grew / 2], { animate: false });
});
let fitFrame = 0;
const fitSoon = () => {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(fitMap);
};
new ResizeObserver(fitSoon).observe(map.getContainer());
addEventListener('resize', fitSoon);
visualViewport?.addEventListener('resize', fitSoon);
addEventListener('pageshow', fitSoon);
document.addEventListener('visibilitychange', fitSoon);
map.once('load', fitSoon);

let creditsShown = '';
/**
 * Says whose the map on show is, in the small print at the foot of the Basemap card:
 * the credit of each source the basemap draws from, as the source gives it.
 */
function renderCredits() {
  const credits: string[] = [];
  try {
    const seen = new Set<string>();
    for (const id of map.getLayersOrder()) {
      const source = map.getLayer(id)?.source;
      if (!source || seen.has(source)) continue;
      seen.add(source);
      const credit = (map.getSource(source) as { attribution?: string } | undefined)?.attribution;
      if (credit) credits.push(credit);
    }
  } catch {
    // Between two styles there is nothing to read. The next one says when it's there.
    return;
  }
  const lines = mergeCredits(credits);
  const key = JSON.stringify(lines);
  if (key === creditsShown) return;
  creditsShown = key;
  const el = $('#map-credits');
  el.replaceChildren();
  if (!lines.length) return;
  el.append('Map: ');
  lines.forEach((pieces, i) => {
    if (i) el.append(' · ');
    for (const piece of pieces) {
      el.append(piece.href ? Object.assign(document.createElement('a'), { href: piece.href, textContent: piece.text, target: '_blank', rel: 'noopener' }) : piece.text);
    }
  });
}
map.on('styledata', renderCredits);
// A source learns its credit when its description arrives from the tile server.
map.on('sourcedata', (e) => {
  if (e.sourceDataType === 'metadata') renderCredits();
});
map.on('idle', renderCredits);

// The job's surface (DTM), drawn under its linework and points.
const surfaceView = initSurfaceView({
  map,
  font: ['Noto Sans Regular'],
  before: () => [...OBSERVATION_LAYERS, ...LINE_LAYERS, 'points-circle'].find((id) => map.getLayer(id)),
  // A job drawn in its own coordinates sits at 0°, 0° and has no land around it.
  world: () => !plainView(),
  readPref,
  writePref,
});

const lineMap = initLineMap(map);
lineMap.setBasemap(tone());
// Total station shots and GNSS baselines, under the linework and the points.
const observationLines = initObservationLines(map);
observationLines.setVisible('shot', showShots);
observationLines.setVisible('baseline', showBaselines);
// The open job as a PDF plan, drawn in its own coordinates.
const exportBox = initExport({
  job: () => {
    if (!doc) return undefined;
    // A plan of several files of a field book is a plan of the book.
    const book = parts.length > 1 ? fieldBook.info()?.name : undefined;
    return { doc, linework: showLines ? linework : undefined, library, name: book ?? statusNote.name, title: book, system: planSystem, sketch: sketch.drawn() };
  },
  inView: (p) => p.coords.mapLat !== undefined && map.getBounds().contains([p.coords.mapLon!, p.coords.mapLat]),
  colorOf: () => codeColorFn(true),
  imageryShift: () => (imageryOffset ? mercatorShift(imageryOffset) : undefined),
  readPref,
  writePref,
  openPlan: () => openPop('#plan-open'),
});
// KML and KMZ context layers, kept under the job's linework, points and pins.
/** Draw the Features list again once what is on the map has settled: a KML layer or something drawn came, went or changed. */
let listFrame = 0;
function listSoon() {
  cancelAnimationFrame(listFrame);
  listFrame = requestAnimationFrame(() => renderTable());
}
const overlays = initOverlays({
  map,
  alignToImagery: () => alignToImagery,
  epoch: mapEpoch,
  above: () => ['local-grid-lines', ...OBSERVATION_LAYERS, ...LINE_LAYERS, 'points-circle'],
  status: (html, error) => setStatus(html, error),
  readPref,
  writePref,
  changed: listSoon,
  uploaded: (name) => fieldBook.uploaded(name),
});
// The linework of AutoCAD and Civil 3D drawings, above the KML layers and under the job.
const drawings = initDrawingLayers({
  map,
  placing: (drawing) => placingOf(drawing),
  basemap: () => tone(),
  removed: () => settleDrawingView(),
  above: () => [...OBSERVATION_LAYERS, ...LINE_LAYERS, 'points-circle'],
  uploaded: (name) => fieldBook.uploaded(name),
});
/** The page is a field book's, which keeps what is drawn on it. */
const inBook = !!parseBookPath(location.pathname);
// Which coded lines are drawn the other way from how they were measured (src/linedirections.ts).
const directions = initDirections({
  readPref,
  writePref,
  changed: () => directionsChanged(),
  kept: () => renderDirectionsKept(),
});
// What is drawn on the map by hand, above the drawings and under the job.
const sketch = initSketch({
  map,
  placing: () => drawingPlacing(),
  hasGrid: () => !!doc || !!drawingFrame || !!fieldBook.projection(),
  plain: () => plainView(),
  unit: () => shown(),
  system: () => (doc ? (mapProjection?.label ?? (localView || assumedJob || gridAssumed ? 'Assumed coordinates' : undefined)) : noJobSystem().label),
  pointAt: (at) => {
    const near = doc && nearestPoint(at);
    const p = near && near.d <= SNAP_REACH ? doc!.points[near.index] : undefined;
    return p && p.coords.north !== undefined && p.coords.east !== undefined ? { name: p.name, north: p.coords.north, east: p.coords.east } : undefined;
  },
  pointNamed: (name) => {
    const live = doc?.points.filter((p) => !p.deleted) ?? [];
    const p = live.find((x) => x.name === name) ?? live.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return p && { north: p.coords.north, east: p.coords.east, lon: p.coords.mapLon, lat: p.coords.mapLat };
  },
  above: () => [...OBSERVATION_LAYERS, ...LINE_LAYERS, 'points-circle'],
  busy: () => aligning || placing,
  isSheet: () => isSheet(),
  setSheet: (expanded) => setSheet(expanded),
  readPref,
  writePref,
  changed: (on) => {
    if (on) measure.setActive(false);
    toolsTakeMenu();
  },
  drawnChanged: listSoon,
});
// Measuring between places on the map: the bearing, and the distance on the grid and on the ground.
const measure = initMeasure({
  map,
  placing: () => drawingPlacing(),
  hasGrid: () => !!doc || !!drawingFrame || !!fieldBook.projection(),
  plain: () => plainView(),
  unit: () => shown(),
  units: () => units,
  setUnits: (choice) => setUnits(choice, true),
  pointAt: (at) => {
    const near = doc && nearestPoint(at);
    const p = near && near.d <= SNAP_REACH ? doc!.points[near.index] : undefined;
    const c = p?.coords;
    if (!p || !c || c.mapLon === undefined || c.mapLat === undefined) return undefined;
    // A height counts when it was measured above the ellipsoid, not worked back from the grid.
    const height = c.source === 'WGS84' || c.source === 'ECEF' ? c.height : undefined;
    return { name: p.name, lon: c.mapLon, lat: c.mapLat, north: c.north, east: c.east, elevation: c.elevation, height };
  },
  scaling: () => measureScaling(),
  busy: () => aligning || placing,
  isSheet: () => isSheet(),
  setSheet: (expanded) => setSheet(expanded),
  readPref,
  writePref,
  changed: (on) => {
    if (on) sketch.setActive(false);
    toolsTakeMenu();
  },
});
/**
 * Drawing and measuring each take the left panel's place while they last,
 * even where the menu was put away, so the Menu button rests meanwhile.
 */
function toolsTakeMenu() {
  menuToggle.disabled = sketch.active() || measure.active();
  holdMapStill();
  keepMapTop();
}
// What AI assistants added to the field book: over the basemap and under the job, never among its data.
const aiLayers = initAiLayers({
  map,
  before: () => [...OBSERVATION_LAYERS, ...LINE_LAYERS, 'points-circle'].find((id) => map.getLayer(id)),
  // Images lie on the ground: over the basemap and its veil, under everything the page itself draws.
  floor: () => {
    const order = map.getLayersOrder();
    return order.slice(order.indexOf(VEIL) + 1).find((id) => !id.startsWith('ai-'));
  },
  showPane: () => setPane('ai'),
  paneShowing: () => document.body.dataset.pane === 'ai',
  readPref,
  writePref,
  openPlan: () => openPop('#plan-open'),
});
// The plan's drafting is one of the book's AI layers.
exportBox.connectAi(aiLayers);
// The field book this page is showing, when its address is one.
const fieldBook = initFieldBook({
  map,
  ai: aiLayers,
  open: async (file, keepView, size) => {
    holdView = !!keepView;
    try {
      await loadFile(file, size);
    } finally {
      holdView = false;
    }
  },
  close: () => closeDoc(),
  companions: (files, draw) => setCompanions(files, draw),
  support: (file) => loadFile(file),
  overlays,
  drawings: {
    addFile: async (file) => {
      const drawing = await readAnyDrawing(new Uint8Array(await file.arrayBuffer()), file.name);
      const added = drawings.add(file.name, drawing);
      settleDrawingView();
      return { points: drawing.points.length, drawn: !added.empty, what: drawing.what };
    },
    removeFile: (name) => drawings.removeFile(name),
    showAll: () => drawings.showAll(),
  },
  sketches: sketch,
  directions,
  before: () => [...OBSERVATION_LAYERS, ...LINE_LAYERS, 'points-circle'].find((id) => map.getLayer(id)),
  gridPlacer: () => {
    // Only a job in its own coordinates or placed by hand: otherwise each file's own coordinate system places its points.
    const placing = drawingPlacing();
    return 'why' in placing || placing.fits ? undefined : placing.toMap;
  },
  alignToImagery: () => alignToImagery,
  epoch: mapEpoch,
  geoid: (name) => findGeoid(name),
  summary: () => bookSummary(),
  startAt,
  setSheet: (expanded) => setSheet(expanded),
  shownUnit: (own) => shownFor(units, own),
  points: () => doc?.points ?? [],
  photoPoint: (name) => {
    const p = doc && photoIndex(doc).get(photoKey(name));
    return p && { name: p.name, show: (photo) => select(p.index, true, { photo }) };
  },
});
/** Which point on the map each photo belongs to, worked out once for each set of files shown. */
const photoIndexes = new WeakMap<JxlDocument, Map<string, JxlPoint>>();
function photoIndex(of: JxlDocument): Map<string, JxlPoint> {
  let index = photoIndexes.get(of);
  if (!index) photoIndexes.set(of, (index = photoPoints(of.points)));
  return index;
}
// What an AI assistant working with the page can ask of it (window.openfieldview, and WebMCP where the browser has it).
initAgent({
  map,
  doc: () => doc,
  jobName: () => (parts.length > 1 ? parts.map((p) => p.name).join(', ') : statusNote.name),
  unit: () => shown(),
  system: () => (doc ? (mapProjection?.label ?? (localView || assumedJob || gridAssumed ? 'Assumed coordinates' : undefined)) : undefined),
  plain: () => plainView(),
  linework: () => (showLines ? linework : undefined),
  select: (index) => select(index, true),
  toMap: (north, east) => {
    const placing = drawingPlacing();
    return 'why' in placing ? undefined : placing.toMap(north, east);
  },
  openText: () => (doc && loaded ? { name: loaded.name, text: loaded.text } : undefined),
  book: fieldBook,
  plan: exportBox.drafting,
  sketch,
});
const localGrid = initLocalGrid(map);
const imagery = initImagery(map, 'imagery');

/**
 * The street map repeats its one-way arrows along every road. Zoomed in as
 * far as a survey needs (a tenth of a foot across the screen), one map tile
 * holds more of them than MapLibre can keep track of, and it logs an error
 * on every pass over the labels. They say nothing at that scale, so they
 * stop a few zoom levels short of it.
 */
const ARROWS_STOP = 21;
function thinBasemap() {
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'symbol' || layer.layout?.['symbol-placement'] !== 'line' || layer.layout['icon-image'] === undefined) continue;
    if ((layer.maxzoom ?? 99) > ARROWS_STOP) map.setLayerZoomRange(layer.id, layer.minzoom ?? 0, ARROWS_STOP);
  }
}

// Layers are re-added whenever the basemap style is swapped.
let styleReady = false;
map.on('style.load', () => {
  styleReady = true;
  thinBasemap();
  imagery.styleLoaded();
  addVeil();
  localGrid.addLayers();
  overlays.styleLoaded();
  drawings.styleLoaded();
  sketch.styleLoaded();
  addPointLayers();
  refreshLines();
  surfaceView.refresh();
  fieldBook.styleLoaded();
  aiLayers.styleLoaded();
  // Last, so that what is measured is over everything else.
  measure.styleLoaded();
});

// If the basemap style itself can't be fetched, fall back to a plain
// background so the survey points still show.
map.on('error', (e) => {
  if (styleReady) return;
  console.warn('Basemap failed to load, using a blank basemap', e.error);
  styleReady = true;
  map.setStyle({
    version: 8,
    glyphs: GLYPHS,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9ecef' } }],
  });
});

function addPointLayers() {
  if (map.getSource('points')) return;
  const layout = { visibility: 'visible' } as const;
  observationLines.addLayers(tone());
  lineMap.addLayers(showLines);
  // Tile the points at full precision: the default (z18) quantizes them to
  // about 2 cm, which smears shots that are a few hundredths apart.
  map.addSource('points', { type: 'geojson', data: toGeoJSON(), maxzoom: 24 });
  map.addLayer({
    id: 'points-circle',
    type: 'circle',
    source: 'points',
    layout,
    paint: {
      // Vertices of linework are smaller, and points drawn with a library
      // symbol shrink to a dot at its center. All shrink a little at the
      // deepest zooms so close shots stay apart.
      'circle-radius': [
        'interpolate',
        ['linear'],
        ['zoom'],
        4,
        2,
        16,
        ['case', ['!=', ['get', 'symbol'], ''], 2.5, ['get', 'onLine'], 3, 4.75],
        21,
        ['case', ['!=', ['get', 'symbol'], ''], 2.5, ['get', 'onLine'], 3, 4.75],
        24,
        ['case', ['!=', ['get', 'symbol'], ''], 2, ['get', 'onLine'], 2.5, 3.5],
      ],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 21, 1.25, 24, 0.75],
      'circle-opacity': ['case', ['get', 'deleted'], 0.35, 1],
    },
  });
  map.addLayer({
    id: 'points-symbol',
    type: 'symbol',
    source: 'points',
    minzoom: 15,
    filter: ['!=', ['get', 'symbol'], ''],
    layout: {
      ...layout,
      'icon-image': ['get', 'symbol'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.6, 19, 1, 22, 1.4],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  });
  map.addLayer({
    id: 'points-selected',
    type: 'circle',
    source: 'points',
    layout,
    filter: ['==', ['get', 'index'], selected ?? -1],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 5, 16, 8, 21, 8, 24, 6],
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': '#ffd43b',
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({
    id: 'points-label',
    type: 'symbol',
    source: 'points',
    minzoom: 15,
    layout: {
      ...layout,
      // Name, elevation and code, as chosen under Layers › Point labels: a line each.
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 12,
      'text-offset': [0, 0.8],
      'text-anchor': 'top',
    },
    paint: { 'text-color': '#212529', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
  });
}

function rebuildLinework() {
  const was = (fid: number | undefined) => (fid !== undefined ? linework?.figures[fid] : undefined);
  const line = was(selectedLine);
  const from = was(backLine());
  linework = doc ? shownLinework() : undefined;
  // Keep the selected line, and the line a point was opened from, if they're still drawn.
  if (line) {
    selectedLine = sameFigure(line);
    if (selectedLine === undefined) showingDetail = false;
  }
  if (from) {
    const fid = sameFigure(from);
    back = fid === undefined ? undefined : { line: fid };
  }
  refreshLines();
  setSelectedFilter();
  rebuildSurface();
}

/** The linework of every file shown, each built from its own points, in its own unit, each line the way it runs. */
function shownLinework(): Linework {
  return lineworkForFiles(
    parts.map((part) => ({
      points: partPoints(doc!, part),
      linestrings: part.source.linestrings,
      unit: unitOf(part.source.crs.distanceUnits).meters,
      reversed: directions.reversedIn(part.name),
    })),
    library,
  );
}

/**
 * A line was reversed, or put back, or the field book's directions arrived:
 * draw the linework again. The figures are the same ones in the same order,
 * so what is picked stays picked.
 */
function directionsChanged() {
  if (!doc) return;
  linework = shownLinework();
  refreshLines();
  setSelectedFilter();
  renderTable();
  if (showingDetail) renderDetail();
  exportBox.refresh();
}

/** The file a figure was built from, by the name the directions know it by. */
function fileOf(fig: LineFigure): string | undefined {
  return partOf(parts, fig.nodes[0]?.index ?? -1)?.name;
}

/** The lines and areas given, as the directions name them. Offset lines go with the figure they run beside. */
function lineRefs(figs: LineFigure[]): LineRef[] {
  const seen = new Set<string>();
  const refs: LineRef[] = [];
  for (const fig of figs) {
    const base = fig.offset ? linework!.figures[fig.offset.of] : fig;
    const file = fileOf(base);
    if (!file || seen.has(`${file}\n${base.key}`)) continue;
    seen.add(`${file}\n${base.key}`);
    refs.push({ file, key: base.key });
  }
  return refs;
}

/** Which way a figure runs, in words: from its first point to its last, or round. */
function runsHtml(fig: LineFigure): string {
  const first = fig.nodes[0];
  const last = fig.nodes[fig.nodes.length - 1];
  const name = (n: { name: string } | undefined) => `<strong>${esc(n?.name || '(unnamed)')}</strong>`;
  const round = fig.shape === 'rectangle' || fig.shape === 'circleEdge' || fig.shape === 'circleCenter' || fig.polygon || fig.closed;
  if (!round) return fig.reversed ? `From ${name(last)} to ${name(first)}` : `From ${name(first)} to ${name(last)}`;
  // Which way round, as seen on a map with north up: the sign of its area.
  const ring = figureOutline(fig);
  let twice = 0;
  for (let i = 1; i < ring.length; i++) twice += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
  const way = twice > 0 ? 'Counterclockwise' : 'Clockwise';
  return fig.shape === 'line' ? `${way}, from ${name(first)}` : way;
}

/** The Direction part of a line's or area's details: which way it runs, and the button that turns it round (HTML). */
function directionHtml(fig: LineFigure): string {
  const base = fig.offset ? linework!.figures[fig.offset.of] : fig;
  const buttons = !directions.editable()
    ? `<p class="group-note">Lines can be turned round on the field book's latest day.</p>`
    : `<div class="dir-actions">
        <button type="button" data-dir="one" title="Draw it the other way. The job file is unchanged.">${REVERSE_ICON}<span>Reverse${fig.offset ? ` ${esc(base.code)}` : ''}</span></button>
      </div>`;
  return `<details class="group dir-group" open>
      <summary>Direction</summary>
      <p class="dir-runs">${runsHtml(base)}${base.reversed ? `<span class="dir-turned">${REVERSE_ICON}reversed</span>` : '<span class="muted">, as measured</span>'}</p>
      ${buttons}
      <div class="dir-kept"></div>
    </details>`;
}

/** Two arrows, one each way: a reversed line, and the buttons that reverse. */
const REVERSE_ICON = '<svg class="ico dir-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h13m-3-4 4 4-4 4M20 16H7m3-4-4 4 4 4" /></svg>';

/** Whether directions changed here wait to be saved, and the buttons to save or drop them, wherever they're shown. */
let directionsProblem = '';
/** Just saved into the field book, and nothing changed since: say so. */
let directionsSaved = false;
function renderDirectionsKept() {
  const kept = directions.keptBy();
  let html = '';
  if (directionsProblem) html = `<p class="error-text">${esc(directionsProblem)}</p>`;
  else if (directionsSaved && !directions.dirty()) html = '<p class="muted">Saved to the field book.</p>';
  if (directions.dirty()) {
    if (kept === 'book')
      html += `<p class="dir-unsaved"><span class="draw-unsaved">Line directions not saved yet.</span> <button type="button" data-dir="save" class="primary" ${directions.saving() ? 'disabled' : ''}>${directions.saving() ? 'Saving…' : 'Save to the field book'}</button> <button type="button" data-dir="discard" class="link">Discard changes</button></p>`;
    else if (kept === 'visit') html += '<p class="muted">For this visit only: the field book\'s owner can save line directions into it.</p>';
    else html += '<p class="muted">Kept on this device.</p>';
  }
  document.querySelectorAll<HTMLElement>('.dir-kept').forEach((el) => (el.innerHTML = html));
}

/** Turn a line round (or back as measured), and say so. */
function reverseLine(fig: LineFigure) {
  directionsProblem = '';
  directionsSaved = false;
  directions.toggle(lineRefs([fig]));
  renderDirectionsKept();
}

// The buttons are drawn again with the list and the details: one listener for all of them.
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-dir]');
  if (!b || !linework) return;
  const picked = selectedLine !== undefined ? linework.figures[selectedLine] : undefined;
  const base = picked && (picked.offset ? linework.figures[picked.offset.of] : picked);
  switch (b.dataset.dir) {
    case 'one':
      if (base) reverseLine(base);
      return;
    case 'save':
      void directions.save().then((problem) => {
        directionsProblem = problem ?? '';
        directionsSaved = !problem;
        renderDirectionsKept();
      });
      return;
    case 'discard':
      directionsProblem = '';
      directionsSaved = false;
      directions.discard();
      renderDirectionsKept();
      return;
  }
});

/** Build the surface again from the job's shots and linework as they now stand. */
function rebuildSurface() {
  surfaceView.update(doc?.points, linework?.figures ?? [], library, shown());
}

/** The figure in the current linework built from the same points as `f`. */
function sameFigure(f: LineFigure): number | undefined {
  return linework?.figures.find(
    (g) => g.code === f.code && g.shape === f.shape && g.offset?.line.name === f.offset?.line.name && g.nodes[0]?.index === f.nodes[0]?.index,
  )?.fid;
}

function refreshLines() {
  lineMap.update(linework?.lines ?? { type: 'FeatureCollection', features: [] }, library, codeColorFn());
}

// Pick the nearest point or line within a finger-sized box rather than
// requiring an exact hit on a small circle or a thin line.
const TAP_TOLERANCE = 14;
// A tap this close to a point means the point, allowing more for a finger.
// Further out, a line that's nearer wins, so lines can be picked between
// closely spaced vertices.
const POINT_HIT = window.matchMedia('(pointer: coarse)').matches ? 10 : 7;
/** How near a survey point a tap has to be, while drawing, to use the point's own position. */
const SNAP_REACH = 12;
map.on('click', (e) => {
  if (aligning) return;
  if (placing) return pivotAt(e.point);
  // While measuring or drawing, every tap is for that.
  if (measure.active()) return void measure.handleClick(e);
  if (sketch.active()) return void sketch.handleClick(e);
  // A drawn pin is on top of everything, so a tap on it is for the pin, whatever is under it.
  if (sketch.handleClick(e, true)) return;
  // The AI mark at a point's corner says what an AI copy changed there; the point itself is still the job's.
  if (aiLayers.handleMark(e.point)) return;
  const point = nearestPoint(e.point);
  const line = point && point.d <= POINT_HIT ? undefined : nearestLine(e.point);
  if (line && (!point || line.d < point.d)) selectLine(line.fid, false);
  else if (point) select(point.index, false);
  else if (!sketch.handleClick(e) && !aiLayers.handleClick(e.point, TAP_TOLERANCE) && !overlays.handleClick(e.point, TAP_TOLERANCE) && !drawings.handleClick(e.point, TAP_TOLERANCE))
    fieldBook.handleClick(e.point, TAP_TOLERANCE);
});
// Layers the cursor shows as tappable; the highlight is under the line itself.
const TAPPABLE_LINES = LINE_LAYERS.filter((id) => id !== 'lines-selected' && id !== 'lines-arrows');
for (const id of ['points-circle', ...TAPPABLE_LINES]) {
  map.on('mouseenter', id, () => !aligning && !placing && (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', id, () => !aligning && !placing && (map.getCanvas().style.cursor = ''));
}

function tapBox(at: maplibregl.Point): [[number, number], [number, number]] {
  return [
    [at.x - TAP_TOLERANCE, at.y - TAP_TOLERANCE],
    [at.x + TAP_TOLERANCE, at.y + TAP_TOLERANCE],
  ];
}

function nearestPoint(at: maplibregl.Point): { index: number; d: number } | undefined {
  if (!map.getLayer('points-circle')) return undefined;
  return map
    .queryRenderedFeatures(tapBox(at), { layers: ['points-circle'] })
    .map((f) => ({ index: Number(f.properties.index), d: map.project((f.geometry as Point).coordinates as [number, number]).dist(at) }))
    .sort((a, b) => a.d - b.d)[0];
}

/** The line or polygon nearest a tap, by its distance on screen from the drawn line. */
function nearestLine(at: maplibregl.Point): { fid: number; d: number } | undefined {
  const layers = TAPPABLE_LINES.filter((id) => map.getLayer(id));
  if (!linework || !layers.length) return undefined;
  let best: { fid: number; d: number } | undefined;
  for (const fid of new Set(map.queryRenderedFeatures(tapBox(at), { layers }).map((f) => Number(f.properties.fid)))) {
    const g = linework.lines.features[fid]?.geometry;
    if (!g) continue;
    const px = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates).map((c) => map.project(c as [number, number]));
    let d = Infinity;
    for (let i = 1; i < px.length; i++) d = Math.min(d, segmentDistance(at, px[i - 1], px[i]));
    // A tap inside a polygon picks it, unless its own edge or another line is nearer.
    if (g.type === 'Polygon' && inside(at, px)) d = Math.min(d, TAP_TOLERANCE);
    if (!best || d < best.d) best = { fid, d };
  }
  return best;
}

function segmentDistance(p: maplibregl.Point, a: maplibregl.Point, b: maplibregl.Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function inside(p: maplibregl.Point, ring: maplibregl.Point[]): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
}

function toGeoJSON(): FeatureCollection {
  const color = colorFn();
  const codeColor = codeColorFn();
  const unit = shown();
  const symbol = (p: JxlPoint) => lineMap.symbolFor(library, p.code.split(/\s+/)[0], codeColor);
  return {
    type: 'FeatureCollection',
    features: (doc?.points ?? [])
      .filter((p) => p.coords.mapLat !== undefined)
      .map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.coords.mapLon!, p.coords.mapLat!] },
        properties: {
          index: p.index,
          name: p.name,
          code: p.code,
          label: pointLabel(p, labelChoice, unit),
          deleted: p.deleted,
          color: color(p),
          symbol: symbol(p),
          onLine: showLines && !!linework?.onLines.has(p.index),
        },
      })),
  };
}

function colorFn(): (p: JxlPoint) => string {
  if (colorBy === 'type') return (p) => TYPE_COLORS[p.type];
  const color = codeColorFn();
  return (p) => color(p.code.split(/\s+/)[0]);
}

/**
 * Color for a feature code: the library's color if it has one, otherwise
 * one of the palette colors, the most common codes getting distinct ones.
 */
function codeColorFn(forPaper = false): (code: string) => string {
  // Count every feature code on each point, so "PCC" and "PCC EC" match.
  const counts = new Map<string, number>();
  for (const p of doc?.points ?? []) {
    for (const t of parseCode(p.code, library)) counts.set(t.code, (counts.get(t.code) ?? 0) + 1);
  }
  const ranked = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  // The most common codes get distinct colors; the rest share gray.
  const byCode = new Map(ranked.map((code, i) => [code, PALETTE[Math.min(i, PALETTE.length - 1)]]));
  return (code) => {
    const fromLibrary = lookupFeature(library, code)?.style.color;
    // The map shifts library colors to show on its basemap; paper takes them as they are.
    return fromLibrary ? (forPaper ? fromLibrary : lineMap.visibleColor(fromLibrary)) : (byCode.get(code) ?? PALETTE[PALETTE.length - 1]);
  };
}

document.querySelectorAll<HTMLButtonElement>('#color-by button').forEach((b) =>
  b.addEventListener('click', () => {
    colorBy = b.dataset.colorBy as typeof colorBy;
    document.querySelectorAll('#color-by button').forEach((x) => x.classList.toggle('active', x === b));
    renderTable();
    refreshMap(false);
    refreshLines();
  }),
);

/** The points the map frames when a job opens: what was measured on it (frame.ts). */
function framedPoints(): JxlPoint[] {
  return pointsToFrame((doc ? parts : []).map((part) => partPoints(doc!, part)));
}

/**
 * Go straight to where a field book's data is, as its summary has it, while
 * its files are still on their way. Without this the map sat on the whole
 * world until the job had downloaded and been read.
 */
function startAt(frame: [number, number, number, number]) {
  if (lookAsked()) return;
  const [west, south, east, north] = frame;
  if (![west, south, east, north].every(Number.isFinite) || west > east || south > north || south < -90 || north > 90) return;
  const pad = isSheet() ? 30 : 60;
  map.fitBounds(
    [
      [west, south],
      [east, north],
    ],
    { padding: { top: pad, bottom: pad + tourCardOver(), left: pad, right: pad }, maxZoom: 18, duration: 0 },
  );
}

/** How much of the foot of the map the guided tour's card lies over: on a phone it is above the map. */
const tourCardOver = () => (isSheet() ? 0 : $('#tour-card').offsetHeight);

/** Go to the view the page's address asks for, in place of framing the job, until the person moves the map. */
function lookAsked(): boolean {
  const { at } = asked;
  if (!at) return false;
  // The map tilts only in 3D, as with the 3D button.
  if (at.pitch > 0) surfaceView.start3d();
  // The place asked for goes in the middle of what the tour's card leaves. A phone's map is narrow: from a little farther off it shows the same ground.
  map.easeTo({ center: [at.lon, at.lat], zoom: at.zoom - (isSheet() ? 1 : 0), pitch: at.pitch, bearing: at.bearing, offset: [0, -tourCardOver() / 2], duration: 0 });
  return true;
}
map.on('movestart', (e) => {
  if (e.originalEvent) asked.at = undefined;
});

function refreshMap(fit: boolean) {
  (map.getSource('points') as GeoJSONSource | undefined)?.setData(toGeoJSON());
  refreshObservations();
  if (!fit || !doc) return;
  const framed = framedPoints();
  if (!framed.length) return;
  const bounds = new maplibregl.LngLatBounds();
  for (const p of framed) bounds.extend([p.coords.mapLon!, p.coords.mapLat!]);
  // The panels may have just taken their room: a map still its old size would frame the job off center.
  fitMap();
  if (lookAsked()) return;
  const pad = isSheet() ? 30 : 60;
  // Keep the job clear of the placing bar over the top of the map.
  const bar = $('#place-bar');
  const top = bar.hidden ? pad : bar.getBoundingClientRect().bottom - map.getContainer().getBoundingClientRect().top + 50;
  map.fitBounds(bounds, { padding: { top, bottom: pad + tourCardOver(), left: pad, right: pad }, maxZoom: 18, duration: 600 });
}

/** The shot lines and baselines between the points as they now sit on the map, and their switches. */
function refreshObservations() {
  // File by file: a setup's name means a point of its own job.
  const features: ReturnType<typeof observationFeatures>['features'] = { type: 'FeatureCollection', features: [] };
  const counts = { shots: 0, setups: 0, baselines: 0, bases: 0 };
  for (const [i, part] of (doc ? parts : []).entries()) {
    const own = observationFeatures(part.source.observations, partPoints(doc!, part));
    // Which file each line is of, so the one to a picked point is found among points of the same name in other files.
    for (const f of own.features.features) f.properties.part = i;
    features.features.push(...own.features.features);
    for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] += own.counts[k];
  }
  observationLines.update(features);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  $('#shots-row').hidden = !counts.shots;
  $('#shots-count').textContent = `(${plural(counts.shots, 'line')} from ${plural(counts.setups, 'setup point')})`;
  $('#baselines-row').hidden = !counts.baselines;
  $('#baselines-count').textContent = `(${plural(counts.baselines, 'line')} from ${plural(counts.bases, 'base')})`;
  $('#observations-row').hidden = !counts.shots && !counts.baselines;
}

for (const [id, kind] of [
  ['#shots-toggle', 'shot'],
  ['#baselines-toggle', 'baseline'],
] as const) {
  const box = $<HTMLInputElement>(id);
  box.checked = kind === 'shot' ? showShots : showBaselines;
  box.addEventListener('change', () => {
    if (kind === 'shot') showShots = box.checked;
    else showBaselines = box.checked;
    writePref(kind === 'shot' ? 'showShots' : 'showBaselines', String(box.checked));
    observationLines.setVisible(kind, box.checked);
  });
}

// What each point is labeled with on the map: its name, code and elevation, each switched on and off.
document.querySelectorAll<HTMLInputElement>('#label-toggles input[data-label]').forEach((box) => {
  const part = box.dataset.label as keyof LabelChoice;
  box.checked = labelChoice[part];
  box.addEventListener('change', () => {
    labelChoice[part] = box.checked;
    writePref(`label.${part}`, String(box.checked));
    (map.getSource('points') as GeoJSONSource | undefined)?.setData(toGeoJSON());
  });
});

// ---------------------------------------------------------------- loading

/** The file opened last, for a problem report about it. */
let tried: File | undefined;
/** Opening a file leaves the map where it is, rather than framing what's shown. */
let holdView = false;

async function loadFile(file: File, size = file.size) {
  tried = file;
  if (isSketchFile(file.name)) return addSketch(file);
  if (isDirectionsFile(file.name)) return addDirections(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isGgf(bytes)) return addGeoid(bytes, file.name);
  if (await isGnss(bytes)) return loadLogs([file]);
  if (isOverlayFile(file.name, bytes)) return overlays.addFile(file);
  if (isJob(bytes)) return loadJob(bytes, file.name, file.size);
  if (isVce(bytes)) return loadVce(bytes, file.name, file.size);
  if (isDrawing(bytes) || NAMED_DRAWING.test(file.name)) return loadDwg(bytes, file.name, file.size);
  let text: string;
  try {
    text = await surveyText(bytes, file.name);
  } catch (e) {
    setStatus(esc((e as Error).message), true);
    return;
  }
  if (isLevelRun(text)) showLevelRun(readLevelRun(text), file.name);
  else if (isLibraryFile(file.name, text)) addLibrary(text, file.name);
  else load(text, file.name, size);
}

/**
 * GNSS logs, and the orbits that go with them: worked out together, as one
 * job with a point for each log. With `job`, another file dropped with them is
 * open, and they join it; its points may have the coordinates of a station.
 * What the logs give by themselves is on the map at once, and gives way to what
 * is measured from the CORS stations when those have been fetched.
 */
async function loadLogs(files: File[], job = false) {
  const turn = ++logsOpened;
  const logs = files.filter((f) => LOG_FILE.test(f.name));
  const name = logs.length === 1 ? logs[0].name : logs.length ? `${logs.length} GNSS logs` : files[0].name;
  const size = files.reduce((n, f) => n + f.size, 0);
  /** What is on the map of them so far. */
  let shownText: string | undefined;
  const say = (done: number, of: number) => {
    if (shownText === undefined && turn === logsOpened) setStatus(`Working out where ${logs.length > 1 ? 'the receivers' : 'the receiver'} stood: ${Math.round((100 * done) / of)}%…`);
  };
  say(0, 1);
  const beside = job ? loaded : undefined;
  const others = beside && lead ? [{ name: beside.name, doc: lead }] : [];
  const show = async (solved: SolvedLog[], more: boolean) => {
    const text = await logJob(solved, { jobName: name, projection: fieldBook.projection() ?? rw5Projection(), geoid: findGeoid, others });
    // Something else was opened since.
    if (turn !== logsOpened || (others.length ? loaded?.text !== beside!.text : shownText !== undefined && loaded?.text !== shownText)) return;
    const again = shownText !== undefined;
    const same = text === shownText;
    shownText = text;
    if (others.length) {
      if (!same) setCompanions([{ id: 'logs', name, size, doc: onMap(parseJxl(text, {}), { align: alignToImagery, epoch: mapEpoch }) }], true);
      if (!again) refreshMap(true);
    } else if (!again) load(text, name, size);
    else if (!same) reloadInPlace(text, name, size);
    if (!others.length) statusNote.projected = logs.length === 1 && lead ? saysOf(lead) : '';
    statusNote.logs = more ? `Measuring ${logs.length > 1 ? 'them' : 'it'} from NOAA's CORS stations…` : '';
    renderLoadStatus();
    const lost = solved.flatMap((s) => (why(s) ? [`${s.name}: ${why(s)}`] : []));
    if (lost.length) setStatus(lost.map(esc).join('<br>'), true);
  };
  let opening: Promise<void> | undefined;
  try {
    const read = files.map((f, i) => ({ id: String(i), name: f.name, bytes: async () => new Uint8Array(await f.arrayBuffer()) }));
    // Where they give nothing by themselves, what comes of it in the end says why.
    const solved = await solveTogether(read, say, noaa, (soFar) => (opening = show(soFar, true).catch(() => undefined)));
    await opening;
    await show(solved, false);
  } catch (e) {
    statusNote.logs = '';
    setStatus(esc((e as Error).message), true);
  }
}

/** Counts the drops of logs: a later one takes the place of one still being worked on. */
let logsOpened = 0;

/** Open the same points again at better positions: the map, the tab and the point picked stay as they are. */
function reloadInPlace(text: string, name: string, size: number) {
  const picked = selected !== undefined && showingDetail ? pointKey(selected) : undefined;
  const tab = document.querySelector<HTMLButtonElement>('#tabs button.active')?.dataset.tab;
  holdView = true;
  try {
    load(text, name, size, appliedProjection);
  } finally {
    holdView = false;
  }
  const at = picked && findKey(picked);
  if (at !== undefined) select(at, false);
  if (tab) showTab(tab);
}

/** A digital level's file has no positions to draw: what it leveled is said, beside the open job's elevations of the same points. */
function showLevelRun(run: LevelRun, name: string) {
  const { lines, checks } = levelSummary(run, doc?.points ?? [], shown());
  setStatus(
    `<strong>${esc(name)}</strong>: a level run. ${lines.map(esc).join(' ')}` +
      (checks ? `<br><span class="muted">${esc(checks)}</span>` : doc ? '' : '<br><span class="muted">It has elevations and no positions, so it isn\'t on the map. Open the job first to compare them.</span>'),
  );
}

/** A file of line directions dropped on the page: the lines it names are drawn the other way. */
async function addDirections(file: File) {
  try {
    directions.importFile(parseDirections(await file.text()));
    setStatus(`Line directions from ${esc(file.name)}: the lines it names are drawn the other way from how they were measured.`);
  } catch (e) {
    setStatus(`${esc(file.name)}: ${esc((e as Error).message)}`, true);
  }
}

/** A sketch file dropped on the map: what is in it joins what is drawn here. */
async function addSketch(file: File) {
  try {
    const n = await sketch.importFile(file);
    setStatus(`<strong>${esc(file.name)}</strong>: ${n === 1 ? '1 thing' : `${n} things`} drawn on the map. <strong>Draw</strong> changes them.`);
  } catch (e) {
    setStatus(esc((e as Error).message), true);
  }
}


// A binary Trimble Access job is read as the JobXML it translates to. The job
// stores ellipsoid heights and names a geoid model; elevations need that
// model. The site serves the usual ones (src/geoidtiles.ts), and a model's
// .ggf file opened here is kept on the device and used ahead of them.
/** The point the page's address asks to open on, until a file with it has been opened. */
let askedPoint = new URLSearchParams(location.search).get('point') ?? undefined;
let openJob: { bytes: Uint8Array; name: string; size: number; geoid?: Geoid } | undefined;
/** Set by loadJob for the load() it is about to make. */
let nextJob: { job: typeof openJob; note: string } | undefined;
const sessionGeoids = new Map<string, GeoidGrid>();

/** The geoid model of this name: one opened this visit or kept on the device, else the site's own. */
async function findGeoid(wanted: string): Promise<Geoid | undefined> {
  let geoid = sessionGeoids.get(geoidKey(wanted));
  if (!geoid) {
    const stored = await getGeoid(wanted).catch(() => undefined);
    if (stored) {
      geoid = readGgf(stored);
      sessionGeoids.set(geoidKey(wanted), geoid);
    }
  }
  return geoid ?? (await servedGeoid(wanted));
}

async function loadJob(bytes: Uint8Array, name: string, size: number) {
  try {
    const wanted = jobGeoidFile(bytes);
    const geoid = wanted ? await findGeoid(wanted) : undefined;
    const xml = await withTiles(
      geoid,
      (g) => jobToJxl(bytes, { geoid: g }),
      () => setStatus(`Fetching the geoid model, ${esc(geoid!.name)}…`),
    );
    const note = !wanted
      ? ''
      : !geoid
        ? `GNSS points have no elevations yet. This job uses the geoid model ${wanted}: open ${wanted}.ggf from the controller's System Files folder once, and it's kept on this device.`
        : geoid instanceof ServedGeoid && geoid.failed.size
          ? `GNSS points have no elevations yet: ${geoid.family} couldn't be fetched (offline?). Open the job again with a connection, or open ${wanted}.ggf from the controller's System Files folder.`
          : '';
    nextJob = { job: { bytes, name, size, geoid }, note };
    load(xml, name, size);
    // The scale along a total station shot asks for the geoid height at its setup, which can need a tile the GNSS points didn't.
    if (geoid instanceof ServedGeoid && geoid.wanted.size) {
      await geoid.load();
      if (openJob?.bytes === bytes) load(xml, name, size);
    }
  } catch (e) {
    setStatus(esc((e as Error).message), true);
  } finally {
    nextJob = undefined;
  }
}

// A Trimble Business Center project is read as JobXML too, with the
// coordinates TBC computed for each point.
async function loadVce(bytes: Uint8Array, name: string, size: number) {
  try {
    setStatus('Reading the project…');
    const jobName = name.replace(/\.(vce~?|vcl)$/i, '');
    load(vceToJxl(await readVce(bytes), { jobName }), name, size);
  } catch (e) {
    setStatus(esc((e as Error).message), true);
  }
}

// A drawing of any kind (src/drawings.ts): its linework becomes a map layer, and its
// COGO points, when it has any, are opened as the job. The points are the
// drawing's own, so there's no text to parse again: load() is handed the
// drawing, and a made-up key in place of the file's text.
let openDrawing: Drawing | undefined;
/** A drawing that could have held survey points, which is worth saying when it has none. */
const cad = (d: Drawing) => /^AC/.test(d.version);
/** Set by loadDwg for the load() it is about to make. */
let nextDrawing: Drawing | undefined;
let drawingSerial = 0;

async function loadDwg(bytes: Uint8Array, name: string, size: number) {
  let drawing: Drawing;
  let added: ReturnType<typeof drawings.add>;
  try {
    setStatus('Reading the drawing…');
    // Let the page say so before a big drawing keeps it busy.
    await new Promise((done) => setTimeout(done));
    drawing = await readAnyDrawing(bytes, name);
    added = drawings.add(name, drawing);
  } catch (e) {
    setStatus(esc((e as Error).message), true);
    return;
  }
  const layerNote = [added.empty ? '' : `Its linework is under Layers: ${added.counts}.`, added.missing].filter(Boolean).join(' ');
  if (!drawing.points.length) {
    const missing = added.missing ? `<br><span class="muted">${esc(added.missing)}</span>` : '';
    if (added.empty) {
      setStatus(`<strong>${esc(name)}</strong> has nothing in it that can be drawn${cad(drawing) ? ', and no COGO points' : ''}.${missing}`, true);
      return;
    }
    settleDrawingView();
    const problem = drawings.problem(name);
    const where = problem
      ? `Not on the map: ${problem}.`
      : !doc && drawingFrame
        ? `Shown in its own northings and eastings on a plain background: they don't fall inside ${noJobSystem().label}.`
        : '';
    setStatus(
      `<strong>${esc(name)}</strong> added as a map layer: ${esc(added.counts)}.${cad(drawing) ? ' It has no COGO points to list.' : ''}` +
        ([where, drawing.note].some(Boolean) ? `<br><span class="muted">${esc([where, drawing.note].filter(Boolean).join(' '))}</span>` : '') +
        missing,
      !!problem,
    );
    drawings.show(name);
    return;
  }
  try {
    nextDrawing = drawing;
    drawingNote = layerNote;
    load(`dwg:${++drawingSerial}:${name}`, name, size);
  } finally {
    nextDrawing = undefined;
  }
}
/** What became of the open drawing's linework, for the status line. */
let drawingNote = '';

async function addGeoid(bytes: Uint8Array, fileName: string) {
  let geoid: GeoidGrid;
  try {
    geoid = readGgf(bytes);
  } catch (e) {
    setStatus(`${esc(fileName)}: ${esc((e as Error).message)}`, true);
    return;
  }
  sessionGeoids.set(geoidKey(fileName), geoid);
  const kept = await saveGeoid(fileName, bytes);
  if (openJob) await loadJob(openJob.bytes, openJob.name, openJob.size);
  else {
    setStatus(
      `Geoid model <strong>${esc(geoid.name || fileName)}</strong> added. Jobs that use it now get elevations.` +
        (kept ? '' : "<br><span class=\"muted\">This browser won't keep it, so add it again next time.</span>"),
    );
  }
}

function isLibraryFile(name: string, text: string) {
  if (/\.fxl$/i.test(name)) return true;
  if (/\.(jxl|rw5|csv|xlsx?|asc|ds)$/i.test(name)) return false;
  // Unknown extension: XML that isn't a JobXML job is tried as a library. What isn't XML at all is
  // no kind of file the app reads, and load() says so.
  return !isUnknownText(name, text) && !/<JOBFile[\s>]/.test(text.slice(0, 4096)) && !isRw5(text) && !isPointCsv(name, text);
}

let loaded: { text: string; name: string; size: number } | undefined;
/** Distance unit chosen for the open RW5 or points file, when it differs from what the file or the field book says. */
let rw5Units: Rw5Units | undefined;
/** Column order chosen for the open points file. */
let csvOrder: CsvOrder | undefined;
/** The coordinate system applied by hand to the open file, as against the field book's or the usual one. */
let appliedProjection: { input: string; proj4: string } | undefined;

const oneOf = <T extends string>(value: string | null | undefined, all: readonly T[]): T | undefined => all.find((v) => v === value);
const UNITS = ['usft', 'ift', 'm'] as const;
const ORDERS = ['PNEZD', 'PENZD'] as const;

/** The coordinate system last used on this device for a file that doesn't record one (RW5, points file), or CA zone 3. */
function rw5Projection(): { input: string; proj4: string } {
  try {
    const saved = JSON.parse(readPref('rw5.projection') || 'null');
    if (saved && typeof saved.input === 'string' && typeof saved.proj4 === 'string') return saved;
  } catch {
    // Fall through to the default.
  }
  return { input: PRESETS[0].id, proj4: PRESETS[0].proj4 };
}

/**
 * Parse and show a file. `gridDef` is a user-chosen projection for grid-only
 * points.
 */
function load(text: string, name: string, size: number, gridDef?: { input: string; proj4: string }) {
  // A drawing's points come from the drawing itself, not from `text`.
  const drawing = nextDrawing ?? (loaded?.text === text ? openDrawing : undefined);
  const rw5 = !drawing && isRw5(text);
  // Any .csv is read as points, so one that isn't says why; another text file only when it looks like points.
  const csv = !drawing && !rw5 && isPointsFile(name, text);
  if (!loaded || loaded.text !== text) {
    rw5Units = undefined;
    csvOrder = undefined;
    appliedProjection = undefined;
  }
  // Applied by hand just now, as against the field book's or the usual one.
  const applied = !!gridDef;
  if (gridDef) appliedProjection = gridDef;
  // A field book's coordinate system stands in for one the file doesn't give.
  const book = fieldBook.projection();
  const fromBook = !gridDef ? book : undefined;
  if ((rw5 || csv || drawing) && fromBook) gridDef = fromBook;
  try {
    if (rw5 || csv || drawing) {
      const chosen = gridDef ?? rw5Projection();
      const preset = PRESETS.find((p) => p.id === chosen.input);
      const projection = { label: preset?.label ?? chosen.input, proj4: chosen.proj4, id: preset?.id };
      // Nothing in a points file or a drawing says its units: the field book's, else what was last chosen on this device.
      const units = rw5Units ?? book?.units ?? oneOf(readPref('csv.units'), UNITS);
      lead = drawing
        ? drawingToDocument(drawing, { projection, units })
        : rw5
        ? parseRw5(text, { projection, units: rw5Units })
        : parseCsv(text, {
            projection,
            units,
            order: csvOrder,
            name,
            usual: book?.order ?? oneOf(readPref('csv.order'), ORDERS),
          });
    } else {
      if (isUnknownText(name, text)) throw new Error(unknownFile(name));
      // A JOB's geoid model, for the scale along its total station shots.
      const geoid = nextJob?.job?.geoid ?? (loaded?.text === text ? openJob?.geoid : undefined);
      lead = parseJxl(text, { proj4: gridDef?.proj4, geoid });
      if (fromBook && !lead.crs.projection && lead.gridOnlyCount) {
        gridDef = fromBook;
        lead = parseJxl(text, { proj4: gridDef.proj4, geoid });
      }
    }
  } catch (e) {
    // Escaped: a reader's complaint can quote the file, such as the tag it found.
    setStatus(esc((e as Error).message), true);
    return;
  }
  // Reloading the same job (a new coordinate system, say) keeps what was known about it.
  const reloaded = loaded?.text === text;
  loaded = { text, name, size };
  // Outside a field book each job has its own sketch on the device: one job's grid means nothing on another's.
  if (!inBook) sketch.open(`viewer.${name}`, { editable: true });
  openJob = nextJob?.job ?? (reloaded ? openJob : undefined);
  openDrawing = drawing;
  selected = undefined;
  selectedLine = undefined;
  back = undefined;
  showingDetail = false;
  document.body.classList.add('loaded');
  $('#dropzone strong').textContent = 'Open other files';
  if (!inBook) $('#book-name').textContent = name;
  const job = lead;
  job.metadata.unshift({
    title: 'File',
    entries: [
      ['Name', name],
      ['Size', formatBytes(size)],
    ],
  });
  // A job in assumed coordinates goes where it was placed by hand, unless a
  // coordinate system has just been chosen for it.
  setPlacing(false);
  const placeable = !applied && canPlace(job.points);
  placement = placeable ? readPlacement() : undefined;
  if (placement) {
    job.placement = placement;
    applyPlacement(job.points, placement);
  }
  // Place grid-only points straight away when the job's projection is known.
  let projected = 0;
  let projectionError = '';
  const detected = job.crs.projection;
  const projection = gridDef ?? (detected && { input: detected.id ?? '', proj4: detected.proj4 });
  const projectionLabel = gridDef ? gridDef.input : detected?.label;
  // Assumed coordinates (N 5000, E 5000) don't belong to any real zone.
  gridAssumed = !!job.gridOnlyCount && !!projection && !gridFitsProjection(job.points, projection.proj4);
  mapProjection = projection && { proj4: projection.proj4, label: projectionLabel ?? projection.input, adjustment: job.crs.adjustment };
  if (projection) $<HTMLInputElement>('#proj-input').value = projection.input;
  if (job.gridOnlyCount && projection && !gridAssumed && !placement) {
    try {
      projected = projectGrid(job.points, projection.proj4, job.crs.adjustment);
      $<HTMLInputElement>('#proj-input').value = projection.input;
    } catch (err) {
      // For a detected projection, quietly leave it to the user to pick one.
      if (gridDef) projectionError = `Couldn't use that coordinate system: ${esc((err as Error).message)}`;
    }
  }
  // A job still off the map in assumed coordinates, or placed by hand, can
  // instead be shown in its own coordinates. That's where one opens unless
  // it's been placed or the crew chose the map for it before.
  assumedJob = placeable && (!!placement || job.points.some((p) => p.coords.lat === undefined && p.coords.north !== undefined));
  const view = readPref(viewKey());
  localView = assumedJob && (view ? view === 'local' : !placement);
  // The job decides the view now, not a drawing that was open on its own.
  drawingFrame = undefined;
  // The field book's other files switched on join it.
  mergeShown();
  if (localView) showLocal();
  applyStyle();
  // The geoid only matters to GNSS points: a total station job needs no reminder.
  const geoidNote = job.points.some((p) => p.type === 'GNSS') ? (nextJob?.note ?? (reloaded ? statusNote.geoid : '')) : '';
  statusNote = { name, projected: projected ? `${projected} grid points placed using ${projectionLabel}.` : '', geoid: geoidNote, drawing: drawing ? drawingNote : '', logs: '' };
  planSystem = assumedJob || gridAssumed ? 'Assumed coordinates' : (projectionLabel ?? '');
  renderLoadStatus();
  exportBox.refresh();
  $('#align-row').hidden = !job.crs.nad83;
  alignPoints();
  setImageryOffset(readOffset(), false);
  linework = shownLinework();
  // Another job's surface waits for Make a surface; the same job read again keeps its own.
  if (!reloaded) surfaceView.newJob();
  rebuildSurface();
  renderProjection();
  $('#tabs').hidden = false;
  showTab('points');
  renderTable();
  renderMetadata();
  renderCalibration();
  renderDetail();
  renderLibrary();
  // A file just opened is shown on the map. Not when it took over from one switched off: the menu stays as it was.
  if (!holdView) setSheet(false);
  if (map.isStyleLoaded()) addPointLayers();
  setSelectedFilter();
  refreshMap(!holdView);
  refreshLines();
  // Drawings sit where the job's grid does, which may just have changed.
  drawings.refresh();
  sketch.refresh();
  measure.reset();
  libraryReady.then(() => matchJobLibrary(text));
  if (projectionError) setStatus(projectionError, true, 'coordinates');
  showAskedPoint();
  showAskedTab();
}

/** Open the tab a link asks for (…?show=calibration), once. */
function showAskedTab() {
  const { show } = asked;
  asked.show = undefined;
  if (!show) return;
  if (show === 'files' || show === 'layers') return setPane(show);
  setPane('features');
  if (show === 'points' || show === 'lines') setFeatureKind(show);
  else document.querySelector<HTMLButtonElement>(`#tabs [data-tab="${show === 'info' ? 'metadata' : show}"]`)?.click();
}

/**
 * A link to one point (…?point=101), such as the AI connector gives out: open
 * on it, once. In a field book it can be in any file switched on: they are
 * all in `doc` by the time the lead is opened.
 */
function showAskedPoint() {
  if (askedPoint === undefined || !doc) return;
  const wanted = findPoint(doc.points, askedPoint);
  askedPoint = undefined;
  if (wanted && !wanted.deleted) select(doc.points.indexOf(wanted), true);
}

/** Put the lead and the field book's other files switched on together as what the map shows. */
function mergeShown() {
  if (!lead || !loaded) {
    doc = undefined;
    parts = [];
    return;
  }
  ({ doc, parts } = showTogether({ name: loaded.name, size: loaded.size, doc: lead }, companions));
}

/**
 * The field book's other survey files switched on, each read on its own, to
 * show with the lead. With `draw` false the lead is about to be opened, and
 * draws them.
 */
function setCompanions(files: (ShownFile & { id: string })[], draw: boolean) {
  companions = files;
  if (!draw || !lead) return;
  // The point or line picked stays picked if its file is still shown.
  const pickedPoint = selected !== undefined ? pointKey(selected) : undefined;
  const pickedLine = selectedLine !== undefined ? linework?.figures[selectedLine] : undefined;
  mergeShown();
  alignPoints();
  selected = pickedPoint && findKey(pickedPoint);
  if (pickedPoint && selected === undefined) showingDetail = false;
  back = undefined;
  linework = shownLinework();
  if (pickedLine) {
    selectedLine = sameFigure(pickedLine);
    if (selectedLine === undefined) showingDetail = false;
  }
  rebuildSurface();
  renderLoadStatus();
  exportBox.refresh();
  renderTable();
  renderMetadata();
  renderCalibration();
  renderDetail();
  renderLibrary();
  setSelectedFilter();
  refreshMap(false);
  refreshLines();
  measure.reset();
}

/** Which file a shown point is from, and which of its points: the same point once the files shown change. */
function pointKey(index: number): { file: string; at: number } | undefined {
  const part = partOf(parts, index);
  return part && { file: part.name, at: index - part.first };
}

function findKey(key: { file: string; at: number }): number | undefined {
  const part = parts.find((x) => x.name === key.file);
  return part && key.at < part.count ? part.first + key.at : undefined;
}


/** Put the page back to how it is with no job open, the map layers left alone. */
function closeDoc() {
  setPlacing(false);
  setAligning(false);
  lead = undefined;
  doc = undefined;
  parts = [];
  loaded = undefined;
  if (!inBook) sketch.open('viewer', { editable: true });
  openJob = undefined;
  openDrawing = undefined;
  mapProjection = undefined;
  linework = undefined;
  placement = undefined;
  selected = undefined;
  selectedLine = undefined;
  back = undefined;
  showingDetail = false;
  assumedJob = false;
  localView = false;
  exportBox.refresh();
  applyStyle();
  document.body.classList.remove('loaded');
  $('#dropzone strong').textContent = 'Open files';
  if (!inBook) $('#book-name').textContent = '';
  setStatus('');
  for (const id of ['#tabs', '#tab-points', '#tab-metadata', '#tab-calibration', '#projection', '#align-row']) $(id).hidden = true;
  refreshMap(false);
  refreshLines();
  rebuildSurface();
  renderLibrary();
  renderPlace();
  settleDrawingView();
  drawings.refresh();
  sketch.refresh();
  measure.reset();
}

/** What the open job is, for its field book's card. */
function bookSummary(): BookSummary | undefined {
  if (!doc) return undefined;
  const located = doc.points.filter((p) => !p.deleted && p.coords.mapLat !== undefined);
  let bounds: BookSummary['bounds'];
  for (const p of located) {
    const [x, y] = [p.coords.mapLon!, p.coords.mapLat!];
    bounds = bounds ? [Math.min(bounds[0], x), Math.min(bounds[1], y), Math.max(bounds[2], x), Math.max(bounds[3], y)] : [x, y, x, y];
  }
  const crs = assumedJob ? 'Assumed coordinates' : [doc.crs.zoneName || doc.crs.systemName, doc.crs.referenceFrame].filter(Boolean).join(' · ');
  // Where the map goes when the book is next opened. Not for a job on a plain background: its places aren't on the map.
  let frame: BookSummary['frame'];
  if (!plainView()) {
    for (const p of framedPoints()) {
      const [x, y] = [p.coords.mapLon!, p.coords.mapLat!];
      frame = frame ? [Math.min(frame[0], x), Math.min(frame[1], y), Math.max(frame[2], x), Math.max(frame[3], y)] : [x, y, x, y];
    }
  }
  return { points: doc.points.filter((p) => !p.deleted).length, frame, bounds, crs: crs || undefined };
}

/** The job's grid points don't fit its coordinate system, so they look assumed. */
let gridAssumed = false;

/**
 * The coordinate system panel. JobXML only needs it when grid points are left
 * over; an RW5 never says what its grid is, so it's always shown, with units.
 * A job in assumed coordinates is offered placing by hand instead.
 */
function renderProjection() {
  const doc = lead;
  if (!doc) return;
  const remaining = doc.points.filter((p) => p.coords.north !== undefined && (p.coords.lat === undefined || p.coords.source === 'Local')).length;
  const rw5 = doc.format === 'rw5';
  const csv = doc.format === 'csv';
  const dwg = doc.format === 'dwg';
  $('#projection').hidden = !rw5 && !csv && !dwg && remaining === 0 && !assumedJob;
  $('#units-row').hidden = (!rw5 && !csv && !dwg) || !!doc.csv?.latLong;
  $<HTMLSelectElement>('#units-select').value = Object.entries(UNIT_LABELS).find(([, v]) => v === doc?.crs.distanceUnits)?.[0] ?? 'usft';
  $('#order-row').hidden = !csv || !!doc.csv?.latLong;
  if (doc.csv) {
    $<HTMLSelectElement>('#order-select').value = doc.csv.order;
    $('#order-note').textContent = `${ORDER_HOW[doc.csv.source].replace(/^./, (c) => c.toUpperCase())}.`;
  }
  const n = `${remaining} point${remaining === 1 ? '' : 's'}`;
  let text: string;
  if (localView) {
    text = `<strong>Assumed coordinates.</strong> ${n} are drawn in the job's own northings and eastings on a plain background.`;
  } else if (placement) {
    text = `Placed by hand on the map. If you know the job's coordinate system, apply it instead.`;
  } else if (gridAssumed) {
    text = `<strong>These look like assumed coordinates</strong>, so ${n} aren't on the map. They don't fall inside the chosen coordinate system's zone.`;
  } else if (rw5) {
    text = remaining
      ? `RW5 files don't record their coordinate system. ${n} couldn't be placed with this one.`
      : `RW5 files don't record their coordinate system, so check this is the one the crew used.`;
  } else if (csv) {
    text = doc.csv?.latLong
      ? 'This file lists latitudes and longitudes. Its northings and eastings are worked out from them in this coordinate system.'
      : remaining
      ? `A points file doesn't record its coordinate system. ${n} couldn't be placed with this one.`
      : `A points file doesn't record its coordinate system, units or column order, so check these are the ones it was written in.`;
  } else if (dwg) {
    text = remaining
      ? `The drawing's coordinate system isn't read from it. ${n} couldn't be placed with this one.`
      : `The drawing's coordinate system and units aren't read from it, so check these are the ones it was drawn in.`;
  } else {
    text = `${n} only have grid coordinates. Choose their coordinate system to place them on the map.`;
  }
  // Points that the chosen system doesn't place: something to tell the people who look after the app.
  const stuck = !localView && !placement && remaining > 0 && (gridAssumed || rw5 || csv || dwg);
  $('#proj-text').innerHTML = text + (stuck ? ' <button type="button" class="report-link">Report this problem</button>' : '');
  // Two ways to show a job in assumed coordinates: placed on the map, or in
  // its own coordinates on a plain background.
  $('#place-offer').hidden = !assumedJob;
  $('#place-offer-text').textContent = localView
    ? placement
      ? 'It has also been placed on the map.'
      : 'To see it over streets or imagery, drag and turn it into place on the map.'
    : placement
      ? 'Or leave the map and show it in its own coordinates.'
      : 'Drag and turn it into place on the map, or show it in its own coordinates on a plain background.';
  const place = $<HTMLButtonElement>('#place-start');
  place.hidden = !localView && !!placement;
  place.textContent = localView && placement ? 'Show on the map' : 'Place on the map';
  $('#local-start').hidden = localView;
  $('#align-row').hidden = !doc.crs.nad83 || !!placement || localView;
  renderPlace();
}

/** The open file and how its points got on the map, for the status line. */
let statusNote = { name: '', projected: '', geoid: '', drawing: '', logs: '' };
/** What the open job's coordinates are, for the title strip of a plan. */
let planSystem = '';

function renderLoadStatus() {
  if (!doc) return;
  const local = doc.points.filter((p) => p.coords.source === 'Local').length;
  const mapped = doc.points.filter((p) => p.coords.lat !== undefined).length - local;
  const placed = doc.points.filter((p) => p.coords.source === 'Placed').length;
  const types = (['GNSS', 'Total station', 'Computed', 'Keyed in'] as ObservationType[])
    .map((t) => [t, doc!.points.filter((p) => p.type === t).length] as const)
    .filter(([, n]) => n)
    .map(([t, n]) => `${n} ${t === 'GNSS' ? t : t.toLowerCase()}`);
  // With several files shown, how many, and the lead's notes after.
  const name = parts.length > 1 ? `${parts.length} files` : statusNote.name;
  // A grid-only point of another file can be on the map with no latitude of its own (alignOthers).
  const onMap = parts.length > 1 ? doc.points.filter((p) => p.coords.lat !== undefined || p.coords.mapLat !== undefined).length - local : mapped;
  setStatus(
    `<strong>${esc(name)}</strong>: ${doc.points.length} points${types.length ? ` (${types.join(', ')})` : ''}${local ? '' : `, ${onMap} on the map`}.` +
      (statusNote.projected ? `<br><span class="muted">${esc(statusNote.projected)}</span>` : '') +
      (statusNote.geoid ? `<br><span class="muted">${esc(statusNote.geoid)}</span>` : '') +
      (statusNote.drawing ? `<br><span class="muted">${esc(statusNote.drawing)}</span>` : '') +
      (statusNote.logs ? `<br><span class="muted">${esc(statusNote.logs)}</span>` : '') +
      (placed ? `<br><span class="muted">${placed} points in assumed coordinates, placed by hand.</span>` : '') +
      (local ? `<br><span class="muted">${local} points shown in their own assumed coordinates.</span>` : ''),
  );
}

/** What the status line's report button is about. */
let statusKind: ReportKind = 'file';

/** Say something in the status line. An error comes with a way to report it. */
function setStatus(html: string, error = false, kind: ReportKind = 'file') {
  const el = $('#status');
  el.innerHTML = html;
  el.classList.toggle('error', error);
  if (!error) return;
  statusKind = kind;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'report-link';
  button.textContent = 'Report this problem';
  el.append(button);
}

/** What the page knows that helps with a report: nothing that names the job. */
function reportFacts(): [string, string][] {
  const facts: [string, string][] = [];
  const doc = lead;
  if (doc) {
    facts.push(['Read as', `${doc.format ?? 'JobXML'}, ${doc.points.length} points`]);
    const system = mapProjection?.label ?? (localView || assumedJob || gridAssumed ? 'assumed coordinates' : '');
    if (system) facts.push(['Coordinate system', system]);
    if (doc.crs.distanceUnits) facts.push(['Distance unit', unitWords(doc.crs.distanceUnits)]);
  }
  const asked = $<HTMLInputElement>('#proj-input').value.trim();
  if (asked) facts.push(['Coordinate system typed', asked.slice(0, 200)]);
  return facts;
}

function report(kind: ReportKind, seen?: string) {
  const file = tried;
  void openReport({ kind, seen, file: file && { name: file.name, size: file.size, blob: () => file }, facts: reportFacts() });
}

$('#status').addEventListener('click', (e) => {
  const button = (e.target as HTMLElement).closest('.report-link');
  if (!button) return;
  // What the status line says, without the button's own words.
  const said = $('#status').cloneNode(true) as HTMLElement;
  said.querySelector('.report-link')?.remove();
  report(statusKind, said.innerText || said.textContent || '');
});
$('#projection').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('.report-link')) report('coordinates', $('#proj-text').textContent?.replace(/Report this problem\s*$/, '') ?? '');
});
$('#report-open').addEventListener('click', () => report('other'));

$<HTMLInputElement>('#file-input').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  void openFiles(Array.from(input.files ?? []));
  // Allow re-opening the same file after editing it.
  input.value = '';
});

/**
 * Files picked or dropped on the page outside a field book: map layers and
 * drawings first, then the one job among them, which is what stays open.
 */
async function openFiles(files: File[]) {
  const all = (await bundleShapefiles(files.map((file) => ({ file, path: file.webkitRelativePath || file.name })))).map((f) => f.file);
  // Shapefile parts with no .shp among them: opening one says what it is.
  if (!all.length) all.push(...files);
  const LAYER = /\.(kml|kmz|geojson|dxf|dgn|shp|rxl|xml|zip|dat)$/i;
  const logs = all.filter((f) => isGnssFile(f.name));
  const rest = all.filter((f) => !logs.includes(f));
  const job = rest.find((f) => !LAYER.test(f.name) && !/\.dwg$/i.test(f.name)) ?? rest.find((f) => !LAYER.test(f.name)) ?? rest[0];
  for (const f of rest) if (f !== job) await loadFile(f);
  // What is opened now takes the place of the logs dropped before.
  if (logs.length || (job && !LAYER.test(job.name))) companions = [];
  const before = loaded;
  if (job) await loadFile(job);
  if (logs.length) await loadLogs(logs, loaded !== before);
}

/** Read the open file again after a change of units or column order, in the coordinate system it has now. */
function reloadPointsFile(change: { units?: Rw5Units; order?: CsvOrder }) {
  if (!loaded || !lead) return;
  const inUse = lead.crs.projection;
  // A drawing's units are chosen like a points file's.
  const csv = lead.format === 'csv' || lead.format === 'dwg';
  // A points file's units and order are nowhere in the file, so the choice is
  // kept: on this device, and in the field book when its owner makes it.
  if (csv && change.units) writePref('csv.units', change.units);
  if (csv && change.order) writePref('csv.order', change.order);
  load(loaded.text, loaded.name, loaded.size, appliedProjection);
  if (csv && inUse) fieldBook.projectionChosen($<HTMLInputElement>('#proj-input').value || inUse.id || inUse.label, inUse.proj4, change);
}

$<HTMLSelectElement>('#units-select').addEventListener('change', (e) => {
  rw5Units = (e.target as HTMLSelectElement).value as Rw5Units;
  reloadPointsFile({ units: rw5Units });
});

$<HTMLSelectElement>('#order-select').addEventListener('change', (e) => {
  csvOrder = (e.target as HTMLSelectElement).value as CsvOrder;
  reloadPointsFile({ order: csvOrder });
});

$('#sample-btn').addEventListener('click', async () => {
  const res = await fetch(`${import.meta.env.BASE_URL}sample.jxl`);
  const text = await res.text();
  load(text, 'sample.jxl', text.length);
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  if (fieldBook.canAdd()) $('#drop-overlay').textContent = 'Drop files or a folder to add them to this field book';
  $('#drop-overlay').hidden = false;
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) $('#drop-overlay').hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').hidden = true;
  // In a field book of your own, what's dropped is added to the book.
  if (fieldBook.canAdd()) {
    void droppedFiles(e.dataTransfer).then((d) => fieldBook.addFiles(d.files, d.folder));
    return;
  }
  // Several KML/KMZ layers can be dropped at once, with or without a job.
  void openFiles(Array.from(e.dataTransfer?.files ?? []));
});

// ---------------------------------------------------------------- feature library

// Libraries are kept on the device, shared with everyone by the site's admin,
// or built in (sharedlibraries.ts); the one in use is remembered by name.
let storedLibraries: string[] = [];
let sharedLibraries: SharedLibrary[] = [];
let libraryNote = '';

/** Use a library (or none) for linework and colors. */
function useLibrary(lib: FeatureLibrary | undefined, note = '') {
  library = lib;
  libraryNote = note;
  writePref('library', lib?.name ?? '');
  if (doc) {
    rebuildLinework();
    refreshMap(false);
    renderTable();
    renderDetail();
    renderMetadata();
    renderCalibration();
  }
  renderLibrary();
}

/** Use a library by name: the copy on this device, or else the one the site shares or the one built in. */
async function activateLibrary(name: string, note = ''): Promise<boolean> {
  const found = findLibrary(name, storedLibraries, sharedLibraries);
  if (!found) return false;
  let text: string | undefined;
  try {
    text = found.shared ? await sharedText(found.shared) : found.builtIn ? await builtInText() : (await getLibrary(found.name))?.text;
  } catch (e) {
    // The site's copy didn't arrive. Leave things as they were, so it's tried again next time.
    libraryNote = (e as Error).message;
    renderLibrary();
    return true;
  }
  if (text === undefined) return false;
  try {
    useLibrary(parseFxl(text, found.name), note);
    return true;
  } catch (e) {
    useLibrary(undefined, `${found.name} couldn't be read: ${(e as Error).message}`);
    return false;
  }
}

/** Add a library from a file, keep it on the device, and use it. */
async function addLibrary(text: string, fileName: string) {
  let lib: FeatureLibrary;
  try {
    lib = parseFxl(text, fileName);
  } catch (e) {
    setStatus(`${esc(fileName)}: ${esc((e as Error).message)}`, true);
    return;
  }
  const kept = await saveLibrary(lib.name, text);
  storedLibraries = await listLibraries();
  useLibrary(lib, kept ? '' : "This browser won't keep it, so add it again next time.");
}

/** Switch to the library a job was coded with, if it's on the device, shared by the site or built in. */
async function matchJobLibrary(jxl: string) {
  const wanted = jobLibraryName(jxl);
  if (!wanted || library?.name.toLowerCase() === wanted.toLowerCase()) return;
  const found = findLibrary(wanted, storedLibraries, sharedLibraries);
  if (found) await activateLibrary(found.name, `Switched to ${found.name}, the library this job was coded with.`);
  else {
    libraryNote = `This job was coded with ${wanted}.fxl. Add it to draw the job's line styles.`;
    renderLibrary();
  }
}

function renderLibrary() {
  const select = $<HTMLSelectElement>('#fxl-select');
  const choices = libraryChoices(storedLibraries, sharedLibraries, library?.name);
  select.innerHTML =
    `<option value="">None (default control codes)</option>` +
    choices.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}${c.shared ? ' (shared)' : c.builtIn ? ' (built in)' : ''}</option>`).join('');
  select.value = choices.find((c) => c.name.toLowerCase() === library?.name.toLowerCase())?.name ?? '';
  const status = $('#fxl-status');
  const parts: string[] = [];
  if (library) {
    const n = (kind: string) => [...library!.features.values()].filter((f) => f.kind === kind).length;
    const counts = [`${n('line')} line`, `${n('polygon')} polygon`, `${n('point')} point`].filter((c) => !c.startsWith('0 '));
    parts.push(`${library.features.size} feature codes (${counts.join(', ')}).`);
    const found = findLibrary(library.name, storedLibraries, sharedLibraries);
    if (found?.shared) parts.push('Shared by this site with everyone who opens a job here.');
    if (found?.builtIn) parts.push('Comes with OpenFieldView. <a href="/docs/feature-library" target="_blank" rel="noopener">See its codes</a>, or download it for your data collector.');
  } else {
    parts.push(`Lines are joined using the Caltrans control codes ${DEFAULT_CONTROLS.map((c) => c.code).join(', ')}.`);
  }
  if (libraryNote) parts.push(`<strong>${esc(libraryNote)}</strong>`);
  status.innerHTML = parts.join('<br>');
  $('#fxl-clear').hidden = !library || !storedLibraries.includes(library.name);
  const lines = linework?.lines.features.length ?? 0;
  $('#lines-count').textContent = doc ? `(${lines} ${lines === 1 ? 'figure' : 'figures'})` : '';
}

$<HTMLSelectElement>('#fxl-select').addEventListener('change', (e) => {
  const name = (e.target as HTMLSelectElement).value;
  if (name) activateLibrary(name);
  else useLibrary(undefined);
});

$<HTMLInputElement>('#fxl-input').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) addLibrary(await file.text(), file.name);
  input.value = '';
});

$('#fxl-clear').addEventListener('click', async () => {
  if (!library) return;
  await deleteLibrary(library.name);
  storedLibraries = await listLibraries();
  useLibrary(undefined);
});

// Arrows along every line, to see at a glance which ones run the wrong way.
const arrowsToggle = $<HTMLInputElement>('#arrows-toggle');
arrowsToggle.checked = readPref('lineArrows') === 'true';
lineMap.setAllArrows(arrowsToggle.checked);
arrowsToggle.addEventListener('change', () => {
  writePref('lineArrows', String(arrowsToggle.checked));
  lineMap.setAllArrows(arrowsToggle.checked);
});

$<HTMLInputElement>('#lines-toggle').checked = showLines;
$<HTMLInputElement>('#lines-toggle').addEventListener('change', (e) => {
  showLines = (e.target as HTMLInputElement).checked;
  writePref('showLines', String(showLines));
  lineMap.setVisible(showLines);
  refreshMap(false);
});

renderLibrary();
libraryReady = (async () => {
  [storedLibraries, sharedLibraries] = await Promise.all([listLibraries(), listShared()]);
  const last = readPref('library');
  if (!last || !(await activateLibrary(last))) renderLibrary();
})();

$('#proj-presets').innerHTML = PRESETS.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('');

$('#proj-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!loaded) return;
  const input = $<HTMLInputElement>('#proj-input').value.trim();
  if (!input) return;
  try {
    const def = await resolveProjection(input);
    if (lead?.format === 'rw5' || lead?.format === 'csv' || lead?.format === 'dwg') writePref('rw5.projection', JSON.stringify({ input, proj4: def }));
    // Re-parse so total station shots from GNSS setups can be reduced too.
    load(loaded.text, loaded.name, loaded.size, { input, proj4: def });
    // The owner's choice becomes the field book's coordinate system.
    fieldBook.projectionChosen(input, def);
  } catch (err) {
    setStatus(`Couldn't use that coordinate system: ${esc((err as Error).message)}`, true, 'coordinates');
  }
});

/**
 * Work out where each point is drawn. Lat/long in a NAD83 job are shifted to
 * WGS84 at today's epoch so they sit on the imagery; the file's values are
 * left untouched for display.
 */
function alignPoints() {
  if (!lead) return;
  const shift = alignToImagery && lead.crs.nad83;
  let moved = 0;
  for (const p of lead.points) {
    const c = p.coords;
    if (c.lat === undefined || c.lon === undefined) continue;
    // Placed by eye on the imagery, so already where it should be drawn.
    if (shift && c.source !== 'Placed' && c.source !== 'Local') {
      const w = nad83ToWgs84(c.lat, c.lon, c.height ?? 0, mapEpoch, lead.crs.datumChain);
      c.mapLat = w.lat;
      c.mapLon = w.lon;
      if (!moved) moved = groundDistance(c.lat, c.lon, w.lat, w.lon);
    } else {
      c.mapLat = c.lat;
      c.mapLon = c.lon;
    }
  }
  pointsShift = shift ? moved : 0;
  renderShift();
  alignOthers();
}

/**
 * Where the field book's other files' points are drawn. Each is shifted to the
 * imagery by its own datum. One with grid coordinates only goes where the
 * lead's grid does when the lead was placed by hand or is shown in its own
 * coordinates: the files of a job in assumed coordinates share its grid.
 */
function alignOthers() {
  if (!doc) return;
  const frame = localView ? localFrame : placement;
  for (const part of parts.slice(1)) {
    const shift = alignToImagery && part.source.crs.nad83;
    for (const p of partPoints(doc, part)) {
      const c = p.coords;
      if (c.lat !== undefined && c.lon !== undefined) {
        const w = shift ? nad83ToWgs84(c.lat, c.lon, c.height ?? 0, mapEpoch, part.source.crs.datumChain) : { lat: c.lat, lon: c.lon };
        c.mapLat = w.lat;
        c.mapLon = w.lon;
      } else if (frame && c.north !== undefined && c.east !== undefined) {
        [c.mapLat, c.mapLon] = placeGrid(frame, c.north, c.east);
      } else {
        c.mapLat = undefined;
        c.mapLon = undefined;
      }
    }
  }
}

/** How far the shift to the imagery moves the job's points, in meters; 0 for none. */
let pointsShift = 0;
function renderShift() {
  $('#align-shift').textContent = pointsShift ? `(moves points ${(pointsShift / shown().meters).toFixed(2)} ${shown().label})` : '';
}

function groundDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180;
  const dn = (lat2 - lat1) * r * 6371000;
  const de = (lon2 - lon1) * r * 6371000 * Math.cos(lat1 * r);
  return Math.hypot(dn, de);
}

$<HTMLInputElement>('#align-toggle').checked = alignToImagery;
$<HTMLInputElement>('#align-toggle').addEventListener('change', (e) => {
  alignToImagery = (e.target as HTMLInputElement).checked;
  writePref('alignToImagery', String(alignToImagery));
  alignPoints();
  renderGrid();
  refreshMap(false);
  rebuildLinework();
  renderDetail();
  overlays.realign();
  drawings.refresh();
  sketch.refresh();
  measure.reset();
  fieldBook.realign();
});

function readPref(key: string): string | null {
  try {
    // Fall back to the key used before the rename to OpenFieldView.
    return localStorage.getItem(`openfieldview.${key}`) ?? localStorage.getItem(`fieldview.${key}`);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(`openfieldview.${key}`, value);
  } catch {
    // Private mode etc.; the setting just won't stick.
  }
}

// ---------------------------------------------------------------- panels

// Files and Layers share the left panel as its tabs, with AI beside them in a
// field book. Wide screens keep Features on the right; narrower ones make it
// one more of the left panel's tabs, and phones put them all at the foot of
// the screen.
type Pane = 'files' | 'layers' | 'features' | 'ai';
let pane: Pane = 'files';
/** The left panel's own tab: what it keeps showing on a wide screen while Features is on the right. */
let leftPane: Exclude<Pane, 'features'> = 'files';
const wideQuery = window.matchMedia('(min-width: 1100px)');

function setPane(next: Pane) {
  pane = next;
  if (next !== 'features') leftPane = next;
  renderPane();
  if (next === 'ai') aiLayers.seen();
}

function renderPane() {
  const shown = wideQuery.matches && pane === 'features' ? leftPane : pane;
  document.body.dataset.pane = shown;
  document.querySelectorAll<HTMLButtonElement>('#side-tabs button, #dock button').forEach((b) => {
    const on = b.dataset.pane === shown;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
wideQuery.addEventListener('change', renderPane);
renderPane();

document.querySelectorAll<HTMLButtonElement>('#side-tabs button').forEach((b) => b.addEventListener('click', () => setPane(b.dataset.pane as Pane)));

// On screens wider than a phone the menu (Files, Layers, and Features where
// there's no room for it on the right) sits beside the map. The Menu button,
// first in the map's row of buttons, puts it away, tabs and all, for all of
// the map, and brings it back. Each device remembers which. On a controller
// the map is only some 600px wide beside it.
const menuToggle = $<HTMLButtonElement>('#menu-toggle');
let menuOpen = readPref('menuClosed') !== '1';

function renderMenu() {
  document.body.classList.toggle('menu-closed', !menuOpen);
  menuToggle.setAttribute('aria-expanded', String(menuOpen));
  menuToggle.title = menuOpen ? 'Hide the menu, for more of the map' : 'Show the menu';
}

function setMenuOpen(open: boolean) {
  if (open === menuOpen) return;
  menuOpen = open;
  writePref('menuClosed', open ? '0' : '1');
  renderMenu();
  holdMapStill();
}
menuToggle.addEventListener('click', () => setMenuOpen(!menuOpen));
renderMenu();

// Its twin at the other end of the row does the same for Features and Job
// info on the right of a wide screen. Each device remembers which. Where
// Features is the left panel's tab instead (below 1100px) the button isn't
// there, and Menu puts it away with the rest.
const featuresToggle = $<HTMLButtonElement>('#features-toggle');
let featuresOpen = readPref('featuresClosed') !== '1';

function renderFeaturesOpen() {
  document.body.classList.toggle('features-closed', !featuresOpen);
  featuresToggle.setAttribute('aria-expanded', String(featuresOpen));
  featuresToggle.title = featuresOpen ? 'Hide the features and job info, for more of the map' : 'Show the features and job info';
}

function setFeaturesOpen(open: boolean) {
  if (open === featuresOpen) return;
  featuresOpen = open;
  writePref('featuresClosed', open ? '0' : '1');
  renderFeaturesOpen();
  holdMapStill();
}
featuresToggle.addEventListener('click', () => setFeaturesOpen(!featuresOpen));
renderFeaturesOpen();

// On narrow screens the panel is a menu under the map, with a bar between
// the two that carries the field book's name; the top bar stays at the top.
// The screen is all map (the menu hidden), shared between them, or all menu.
// The bar's up arrow gives the menu more of the screen and its down arrow the
// map, a step at a time, and dragging the bar sets how the screen is shared.
// Files, Layers and Features stay at the foot of the screen: each opens the
// menu on itself, and the one showing puts the menu away.
const sheetBar = $('#sheet-bar');
const dock = $('#dock');
const sheetUpButton = $<HTMLButtonElement>('#sheet-up');
const sheetDownButton = $<HTMLButtonElement>('#sheet-down');
const isSheet = () => window.matchMedia('(max-width: 760px)').matches;
type SheetState = 'hidden' | 'partial' | 'full';
let sheetState: SheetState = 'partial';
/** The least of the screen, in pixels, that the map or the panel keeps while they share it. */
const SHEET_LEAST = 96;
/** The bar's height in pixels (style.css: --sheet-bar). */
const SHEET_BAR = 30;

const CHEVRON = (up: boolean) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${up ? 'M3.5 10.5 8 6l4.5 4.5' : 'M3.5 6 8 10.5 12.5 6'}"/></svg>`;

sheetUpButton.innerHTML = CHEVRON(true);
sheetDownButton.innerHTML = CHEVRON(false);

function setSheetState(next: SheetState) {
  sheetState = next;
  document.body.classList.toggle('sheet-hidden', next === 'hidden');
  document.body.classList.toggle('sheet-full', next === 'full');
  // Only the arrows that have somewhere to go.
  sheetUpButton.hidden = next === 'full';
  sheetDownButton.hidden = next === 'hidden';
  const up = next === 'hidden' ? 'Show the menu' : 'Make the menu fill the screen';
  const down = next === 'full' ? 'Show the map' : 'Hide the menu, for all of the map';
  sheetUpButton.setAttribute('aria-label', up);
  sheetUpButton.title = up;
  sheetDownButton.setAttribute('aria-label', down);
  sheetDownButton.title = down;
  sheetBar.title = next === 'partial' ? 'Drag to give the map or the menu more of the screen' : '';
  if (next === 'hidden') closePops();
}

/** One step: up gives the menu more of the screen (all map, shared, all menu), down the map. */
function stepSheet(up: boolean) {
  if (up) setSheetState(sheetState === 'hidden' ? 'partial' : 'full');
  else setSheetState(sheetState === 'full' ? 'partial' : 'hidden');
}

/**
 * What the rest of the page asks for: `true` when the menu holds what the
 * person needs next, `false` when the map does. Each is one step that way,
 * and asking for the map never puts the menu away altogether.
 */
function setSheet(expanded: boolean) {
  // Beside the map, the menu is only ever brought back, never put away for the person.
  if (expanded && !isSheet()) setMenuOpen(true);
  if (expanded) setSheetState(sheetState === 'hidden' ? 'partial' : 'full');
  else if (sheetState === 'full') setSheetState('partial');
}

/** How much of the screen the bar and the panel take when they share it, as a fraction of its height. */
function setSheetShare(share: number | undefined) {
  if (share === undefined) document.documentElement.style.removeProperty('--sheet-height');
  else document.documentElement.style.setProperty('--sheet-height', `${(share * 100).toFixed(2)}dvh`);
}
const savedShare = Number(readPref('menuShare'));
if (savedShare > 0.1 && savedShare < 0.9) setSheetShare(savedShare);
setSheetState('partial');

// The tabs at the foot of a phone's screen.
dock.addEventListener('click', (e) => {
  const next = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-pane]')?.dataset.pane as Pane | undefined;
  if (!next) return;
  if (sheetState === 'hidden') {
    setPane(next);
    setSheetState('partial');
  } else if (next === pane) setSheetState('hidden');
  else setPane(next);
});

/** Where the menu ends: the top of the tabs at the foot of the screen. */
const menuFloor = () => dock.getBoundingClientRect().top || window.innerHeight;
/** Where the map starts: under the top bar and the map's own row of buttons. */
const mapTop = () => $('#map').getBoundingClientRect().top;

// A drag moves the bar, wherever on it it starts, arrows and name included;
// once it is a drag the bar holds the pointer. A tap on an arrow steps, but
// on its click and not when the finger lifts: a phone sends the click
// afterward to whatever is under the finger by then, which would be the map
// where the bar had been. The pointer is only taken once the finger moves,
// so a tap's click still reaches the arrow or the name it was on.
let sheetDrag: { id: number; from: number; grip: number; moved: boolean } | undefined;
/** When a drag of the bar last ended, so the click a mouse sends after it isn't taken for a tap. */
let sheetDragged = 0;
const justDragged = () => performance.now() - sheetDragged < 400;
sheetBar.addEventListener('pointerdown', (e) => {
  if (!isSheet() || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const box = sheetBar.getBoundingClientRect();
  // From the finger to the top of the bar.
  sheetDrag = { id: e.pointerId, from: e.clientY, grip: e.clientY - box.top, moved: false };
  // With a mouse, a press that starts selecting text or dragging a selection would take the pointer away.
  e.preventDefault();
});
sheetBar.addEventListener('dragstart', (e) => e.preventDefault());
sheetBar.addEventListener('pointermove', (e) => {
  if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
  if (!sheetDrag.moved && Math.abs(e.clientY - sheetDrag.from) < 6) return;
  if (!sheetDrag.moved) {
    sheetDrag.moved = true;
    sheetBar.setPointerCapture(e.pointerId);
    if (sheetState !== 'partial') setSheetState('partial');
    document.body.classList.add('sheet-dragging');
  }
  const floor = menuFloor();
  const height = Math.min(floor - mapTop(), Math.max(SHEET_BAR, floor - (e.clientY - sheetDrag.grip)));
  document.documentElement.style.setProperty('--sheet-height', `${height}px`);
});
const sheetLetGo = (e: PointerEvent) => {
  if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
  const { moved } = sheetDrag;
  sheetDrag = undefined;
  document.body.classList.remove('sheet-dragging');
  if (!moved) return;
  sheetDragged = performance.now();
  if (e.type === 'pointercancel') return setSheetShare(savedShareNow());
  // Let go near the foot of the screen puts the menu away; near the top, it takes the screen.
  const floor = menuFloor();
  const top = sheetBar.getBoundingClientRect().top;
  const taken = floor - top;
  if (taken - SHEET_BAR < SHEET_LEAST / 2) {
    setSheetShare(savedShareNow());
    setSheetState('hidden');
  } else if (top - mapTop() < SHEET_LEAST) {
    setSheetShare(savedShareNow());
    setSheetState('full');
  } else {
    const share = taken / window.innerHeight;
    writePref('menuShare', share.toFixed(4));
    setSheetShare(share);
  }
};
sheetBar.addEventListener('pointerup', sheetLetGo);
sheetBar.addEventListener('pointercancel', sheetLetGo);
/** The share last kept on this device, if any. */
function savedShareNow(): number | undefined {
  const v = Number(readPref('menuShare'));
  return v > 0.1 && v < 0.9 ? v : undefined;
}
// A tap on an arrow, or one pressed from the keyboard.
sheetUpButton.addEventListener('click', () => {
  if (isSheet() && !justDragged()) stepSheet(true);
});
sheetDownButton.addEventListener('click', () => {
  if (isSheet() && !justDragged()) stepSheet(false);
});

// The map's buttons have a row of their own, so none float over the map:
// MapLibre's zoom, compass and location buttons are hidden (style.css) and
// these stand in for them.
$('#zoom-in').addEventListener('click', () => map.zoomIn());
$('#zoom-out').addEventListener('click', () => map.zoomOut());
$('#north-up').addEventListener('click', () => map.resetNorth());
$('#locate-me').addEventListener('click', () => void geolocate.trigger());
const northIcon = $('#north-up svg');
map.on('rotate', () => (northIcon.style.transform = `rotate(${-map.getBearing()}deg)`));
// The location button follows MapLibre's own: lit while it follows you, outlined once you pan away.
{
  const own = document.querySelector<HTMLButtonElement>('.maplibregl-ctrl-geolocate');
  const mine = $<HTMLButtonElement>('#locate-me');
  if (own) {
    const sync = () => {
      mine.classList.toggle('active', own.classList.contains('maplibregl-ctrl-geolocate-active'));
      mine.classList.toggle('waiting', own.classList.contains('maplibregl-ctrl-geolocate-waiting'));
      mine.classList.toggle('behind', own.classList.contains('maplibregl-ctrl-geolocate-background'));
      mine.disabled = own.disabled;
    };
    new MutationObserver(sync).observe(own, { attributes: true, attributeFilter: ['class', 'disabled'] });
    sync();
  }
}

// What moves on a phone: the field book's name and the day shown go to the
// top of Files, together (the top bar holds the app's name and buttons), and
// how many times over heights are drawn in 3D into the Basemap card, out of
// the map's row of buttons. Wider screens put them back.
function placeForScreen() {
  const title = $('#top-title');
  const days = $('#book-days');
  const heights = $('#dtm-exaggeration');
  if (isSheet()) {
    $('#book-head').append(title, days);
    $('#heights-row').append(heights);
  } else {
    // After the way back to the showcase, when a showcase book shows one.
    $('#showcase-link').after(title);
    title.after(days);
    $('#view-3d').append(heights);
  }
}
window.matchMedia('(max-width: 760px)').addEventListener('change', placeForScreen);
placeForScreen();

// ---------------------------------------------------------------- pop-ups

// The top bar's buttons and the map's Basemap button each open a card of
// their own, one at a time. A tap elsewhere or Escape closes it.
const POPS: [string, string][] = [
  ['#plan-open', '#plan-pop'],
  ['#book-share', '#book-share-panel'],
  ['#book-settings-btn', '#book-settings'],
  ['#simulated-open', '#simulated-pop'],
  ['#help-open', '#help-pop'],
  ['#you-open', '#you-pop'],
  ['#basemap-open', '#basemap-panel'],
];

function openPop(button: string | undefined) {
  for (const [b, panel] of POPS) {
    const on = b === button;
    $(panel).hidden = !on;
    $(b).setAttribute('aria-expanded', String(on));
  }
}
function closePops() {
  openPop(undefined);
}

for (const [b, panel] of POPS) $(b).addEventListener('click', () => openPop($(panel).hidden ? b : undefined));
$('#basemap-close').addEventListener('click', closePops);
$('#book-share-close').addEventListener('click', closePops);
$('#simulated-close').addEventListener('click', closePops);
document.addEventListener('pointerdown', (e) => {
  const target = e.target as HTMLElement;
  if (POPS.some(([b, panel]) => target.closest(b) || target.closest(panel))) return;
  closePops();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || POPS.every(([, panel]) => $(panel).hidden)) return;
  closePops();
  e.stopImmediatePropagation();
});

document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) =>
  b.addEventListener('click', () => showTab(b.dataset.tab!)),
);

function showTab(tab: string) {
  document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('#tab-points').hidden = tab !== 'points';
  $('#tab-metadata').hidden = tab !== 'metadata';
  $('#tab-calibration').hidden = tab !== 'calibration';
}

// The list's three kinds: the job's points, its lines, and everything else on
// the map that a tap opens (the job's areas, what was drawn, KML placemarks).
// Each keeps its own filter.
const SEARCH_HINT: Record<FeatureKind, string> = {
  points: 'Filter by name or code',
  lines: 'Filter by code or description',
  other: 'Filter by name or kind',
};
document.querySelectorAll<HTMLButtonElement>('#feature-kinds button').forEach((b) =>
  b.addEventListener('click', () => {
    showingDetail = false;
    setFeatureKind(b.dataset.kind as FeatureKind);
    renderDetail();
  }),
);

function setFeatureKind(kind: FeatureKind) {
  if (kind === featureKind) return;
  featureKind = kind;
  const search = $<HTMLInputElement>('#search');
  search.value = filters[kind];
  search.placeholder = SEARCH_HINT[kind];
  renderTable();
}

$('#search').addEventListener('input', () => {
  filters[featureKind] = $<HTMLInputElement>('#search').value;
  renderTable();
});

/** The list as it stands: the kinds with their counts, and the rows of the one picked. */
function renderTable() {
  if (!doc) return;
  const figures = splitFigures(linework?.figures ?? []);
  const sketched = sketch.listed();
  const placemarks = overlays.listed();
  const counts: Record<FeatureKind, number> = { points: doc.points.length, lines: figures.lines.length, other: figures.areas.length + sketched.length + placemarks.length };
  document.querySelectorAll<HTMLButtonElement>('#feature-kinds button').forEach((b) => {
    const kind = b.dataset.kind as FeatureKind;
    const on = kind === featureKind;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('.n')!.textContent = counts[kind].toLocaleString('en-US');
  });
  $('#points-table').hidden = featureKind !== 'points';
  $('#lines-table').hidden = featureKind !== 'lines';
  $('#lines-tools').hidden = featureKind !== 'lines';
  $('#other-table').hidden = featureKind !== 'other';
  // Points are colored by their code or by how they were measured; lines and the rest by their own colors.
  $('#color-by').hidden = featureKind !== 'points';
  let shownRows: number;
  if (featureKind === 'points') shownRows = renderPoints();
  else if (featureKind === 'lines') shownRows = renderLines(figures.lines);
  else shownRows = renderOther(figures.areas, sketched, placemarks);
  const empty = $('#kind-empty');
  const q = filters[featureKind].trim();
  empty.hidden = shownRows > 0;
  empty.textContent = q
    ? `Nothing here matches “${q}”.`
    : featureKind === 'lines'
      ? 'No lines. Lines are drawn from the feature codes on the points, or from linework drawn in the office.'
      : featureKind === 'other'
        ? 'Nothing else is on the map: no areas, nothing drawn and no KML layers.'
        : 'No points.';
}

function renderPoints(): number {
  if (!doc) return 0;
  const q = filters.points.trim().toLowerCase();
  const color = colorFn();
  const points = doc.points.filter((p) => !q || [p.name, p.code, p.type, TYPE_SHORT[p.type]].some((s) => s.toLowerCase().includes(q)));
  listed = points.map((p) => p.index);
  // With several files shown, each file's points under its name.
  const several = parts.length > 1;
  let file: Part | undefined;
  $('#points-table tbody').innerHTML = points
    .map((p) => {
      const part = several ? partOf(parts, p.index) : undefined;
      const head = part && part !== file ? `<tr class="file-head"><td colspan="2">${esc(part.name)}</td></tr>` : '';
      if (part) file = part;
      return `${head}<tr data-index="${p.index}" class="${p.index === selected ? 'selected' : ''} ${p.deleted ? 'deleted' : ''}">
        <td><span class="swatch" style="background:${color(p)}" title="${esc(p.type)}"></span>${esc(p.name)}${
          p.coords.mapLat === undefined ? ' <span class="no-pos" title="No position, so not on the map">no position</span>' : ''
        }</td>
        <td>${esc(p.code)}</td>
      </tr>`;
    })
    .join('');
  return points.length;
}

/** Each line's measures, worked out once for each linework built. */
const figureMeasures = new WeakMap<LineFigure, Measures>();
function measuresOf(fig: LineFigure): Measures | undefined {
  let m = figureMeasures.get(fig);
  if (!m && linework && doc) {
    try {
      m = measureFigure(fig, linework.figures, doc.points, doc.crs.scaleFactor?.value);
    } catch {
      return undefined;
    }
    figureMeasures.set(fig, m);
  }
  return m;
}

/** A line's or area's first cell: its color, its code, and the library's name for it with its shape under that. */
function figureCell(fig: LineFigure, codeColor: (code: string) => string): string {
  const props = linework!.lines.features[fig.fid].properties;
  const color = lineMap.visibleColor(props.color ?? codeColor(props.code));
  const about = [props.description, `${shapeName(fig)}, ${fig.nodes.length} point${fig.nodes.length === 1 ? '' : 's'}`, fig.reversed ? 'reversed' : ''].filter(Boolean).join(' · ');
  const turned = fig.reversed ? `<span class="dir-mark" title="Drawn the other way from how it was measured">${REVERSE_ICON}</span>` : '';
  return `<span class="line-swatch" style="background:${esc(color)}"></span>${esc(fig.code)}${turned}<span class="about">${esc(about)}</span>`;
}

/** Rows of the job's figures, under each file's name when several files are shown. */
function figureRows(figs: LineFigure[], last: (fig: LineFigure) => string): string {
  const codeColor = codeColorFn();
  const several = parts.length > 1;
  let file: Part | undefined;
  return figs
    .map((fig) => {
      const part = several ? partOf(parts, fig.nodes[0]?.index ?? -1) : undefined;
      const head = part && part !== file ? `<tr class="file-head"><td colspan="2">${esc(part.name)}</td></tr>` : '';
      if (part) file = part;
      return `${head}<tr data-line="${fig.fid}" class="${fig.fid === selectedLine ? 'selected' : ''}"><td>${figureCell(fig, codeColor)}</td>${last(fig)}</tr>`;
    })
    .join('');
}

/** Over the Lines list: how many lines listed are reversed, and Save when that waits to be saved. Lines are reversed one at a time, from each line's panel. */
function renderLineTools(shownLines: LineFigure[]) {
  const tools = $('#lines-tools');
  const turned = shownLines.filter((f) => !f.offset && f.reversed).length;
  tools.hidden = featureKind !== 'lines' || (!turned && !directions.dirty());
  if (tools.hidden) return;
  const count = turned ? `${REVERSE_ICON}${turned} reversed` : 'None reversed';
  tools.innerHTML = directions.editable()
    ? `<p class="muted dir-count">${count}</p><div class="dir-kept"></div>`
    : `<p class="muted dir-count">${count}. Lines can be turned round on the field book's latest day.</p>`;
  renderDirectionsKept();
}

function renderLines(lines: LineFigure[]): number {
  const unit = shown();
  const shownLines = lines.filter((fig) => lineMatches(linework!.lines.features[fig.fid].properties, filters.lines));
  renderLineTools(shownLines);
  $('#lines-table tbody').innerHTML = figureRows(shownLines, (fig) => {
    const m = measuresOf(fig);
    return `<td class="num">${m ? esc((m.length / unit.meters).toFixed(unit.meters === 1 ? 3 : 2)) : ''}</td>`;
  });
  $('#lines-table th.num').textContent = `${linework && shownLines.some((f) => measuresOf(f)?.grid === false) ? 'Length' : 'Grid length'} (${unit.label})`;
  return shownLines.length;
}

/** The most rows Other lists: a KML layer can hold thousands of placemarks. The filter finds the rest. */
const MOST_OTHER = 1500;

function renderOther(areas: LineFigure[], sketched: ReturnType<typeof sketch.listed>, placemarks: ReturnType<typeof overlays.listed>): number {
  const unit = shown();
  const q = filters.other;
  const head = (title: string) => `<tr class="file-head"><td colspan="2">${esc(title)}</td></tr>`;
  let rows = '';
  let count = 0;
  let cut = 0;
  /** Whether there's room for one more row; past the most, it's counted instead. */
  const room = () => {
    if (count < MOST_OTHER) return true;
    cut++;
    return false;
  };

  // The job's areas: polygons, rectangles and circles drawn from the feature codes.
  const shownAreas = areas.filter((fig) => {
    const props = linework!.lines.features[fig.fid].properties;
    return lineMatches(props, q) || otherMatches([shapeName(fig), 'area'], q);
  });
  if (shownAreas.length) {
    const listedAreas = shownAreas.slice(0, MOST_OTHER);
    cut += shownAreas.length - listedAreas.length;
    count += listedAreas.length;
    rows += head('Areas from feature codes');
    rows += figureRows(listedAreas, (fig) => {
      const m = measuresOf(fig);
      return `<td class="what">${m?.area !== undefined ? esc(formatArea(m.area, unit)) : esc(shapeName(fig))}</td>`;
    });
  }

  // What was drawn on the map with Draw: the field book's own sketch, then its other sketch files.
  let layer: string | undefined;
  for (const { layer: from, feature: f } of sketched) {
    const kind = KIND_NAMES[f.kind];
    if (!otherMatches([f.label, kind, 'drawn', from === 'own' ? undefined : from], q) || !room()) continue;
    if (from !== layer) rows += head(from === 'own' ? 'Drawn on the map' : `Drawn on the map: ${from}`);
    layer = from;
    count++;
    const what = f.kind === 'pin' || f.kind === 'text' || f.kind === 'point' ? kind : describeFeature(f, unit);
    rows += `<tr data-sketch="${esc(f.id)}" data-sketch-layer="${esc(from)}"><td><span class="swatch" style="background:${esc(f.color ?? SKETCH_COLOR)}"></span>${esc(f.label || kind)}</td><td class="what">${esc(what)}</td></tr>`;
  }

  // The placemarks of KML layers, under each layer's name.
  let file: string | undefined;
  const KML_KIND = { point: 'Point', line: 'Line', polygon: 'Area' } as const;
  for (const p of placemarks) {
    if (!otherMatches([p.name, KML_KIND[p.kind], p.file], q) || !room()) continue;
    if (p.file !== file) rows += head(p.file);
    file = p.file;
    count++;
    rows += `<tr data-kml="${p.overlay}" data-fid="${p.fid}"><td>${esc(p.name || KML_KIND[p.kind])}</td><td class="what">${KML_KIND[p.kind]}</td></tr>`;
  }
  if (cut) rows += `<tr class="file-head"><td colspan="2">${cut.toLocaleString('en-US')} more not listed: type in the box to find them.</td></tr>`;
  $('#other-table tbody').innerHTML = rows;
  return count;
}

// A row opens what it lists: a point's or line's details, or what else is on the map with its pop-up.
$('#point-list').addEventListener('click', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('tr');
  if (!row) return;
  if (row.dataset.index !== undefined) select(Number(row.dataset.index), true);
  else if (row.dataset.line !== undefined) selectLine(Number(row.dataset.line), true);
  else if (row.dataset.sketch !== undefined) {
    sketch.show(row.dataset.sketchLayer!, row.dataset.sketch);
    // On a phone the map is under the menu: show both.
    if (isSheet() && sheetState === 'full') setSheetState('partial');
  } else if (row.dataset.kml !== undefined) {
    overlays.show(Number(row.dataset.kml), Number(row.dataset.fid));
    if (isSheet() && sheetState === 'full') setSheetState('partial');
  }
});

/** Show a point's properties. `from` is the line or photo it was opened from, for the back button. */
function select(index: number, fly: boolean, from?: { line: number } | { photo: string }) {
  if (!doc) return;
  selected = index;
  selectedLine = undefined;
  back = from;
  // Back from a point opened on its own goes to the list of points.
  if (!from || 'photo' in from) setFeatureKind('points');
  showDetail();
  const p = doc.points[index];
  if (fly && p.coords.mapLat !== undefined) map.flyTo({ center: [p.coords.mapLon!, p.coords.mapLat!], zoom: Math.max(map.getZoom(), 17) });
}

/** Show a line's properties. `from` is the point it was opened from, for the back button. */
function selectLine(fid: number, fit: boolean, from?: { point: number }) {
  const line = linework?.lines.features[fid];
  if (!line) return;
  selectedLine = fid;
  selected = undefined;
  back = from;
  // Back from a line goes to the list it is in.
  if (!from) setFeatureKind(isArea(linework!.figures[fid]) ? 'other' : 'lines');
  showDetail();
  if (fit) {
    const bounds = new maplibregl.LngLatBounds();
    for (const c of line.geometry.type === 'Polygon' ? line.geometry.coordinates[0] : line.geometry.coordinates) bounds.extend(c as [number, number]);
    map.fitBounds(bounds, { padding: isSheet() ? 40 : 80, maxZoom: Math.max(map.getZoom(), 20), duration: 600 });
  }
}

function showDetail() {
  showingDetail = true;
  showTab('points');
  setPane('features');
  setSelectedFilter();
  // The properties are in the menu, and what they are of is on the map: show both.
  if (isSheet() && sheetState !== 'partial') setSheetState('partial');
  // Where Features is the menu's third tab, bring the menu back if it was put away; where it's on the right, bring that back.
  else if (!isSheet() && !wideQuery.matches) setMenuOpen(true);
  else if (!isSheet()) setFeaturesOpen(true);
  renderTable();
  renderDetail();
  // Bring the properties to the top of the panel.
  $('#point-detail').scrollIntoView({ block: 'start' });
}

/**
 * Back to the line, point or photo the panel was opened from, or else to the list,
 * keeping the selection highlighted and the list where it was.
 */
function goBack() {
  if (back && 'line' in back) return selectLine(back.line, false);
  if (back && 'point' in back) return select(back.point, false);
  showingDetail = false;
  renderDetail();
  // To the field book's photos, where the next one is a tap away.
  if (back && 'photo' in back) {
    const photo = back.photo;
    back = undefined;
    setPane('files');
    document.querySelector(`#book-photo-grid figure[data-id="${CSS.escape(photo)}"]`)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const row = selectedLine !== undefined ? `tr[data-line="${selectedLine}"]` : `#points-table tr[data-index="${selected}"]`;
  document.querySelector(`#point-list ${row}`)?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('keydown', (e) => {
  if (aligning && alignKey(e)) return;
  if (placing && placeKey(e)) return;
  if (!showingDetail || (e.target as HTMLElement).closest('input, select, textarea')) return;
  if (e.key === 'Escape') goBack();
  else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') step(-1);
  else return;
  e.preventDefault();
});

/**
 * Move to the next or previous line, or point: along the line the point was
 * opened from, otherwise in the list.
 */
function step(by: 1 | -1) {
  if (selectedLine !== undefined) {
    const order = lineOrder(selectedLine);
    const next = order[order.indexOf(selectedLine) + by];
    if (next !== undefined) selectLine(next, true);
    return;
  }
  const order = stepOrder();
  const next = order[order.indexOf(selected ?? -1) + by];
  const line = backLine();
  if (next !== undefined) select(next, true, line === undefined ? undefined : { line });
}

/** The lines, or the areas, a line steps through: those of its own kind, by fid. */
function lineOrder(fid: number): number[] {
  const figures = linework?.figures ?? [];
  const area = !!figures[fid] && isArea(figures[fid]);
  return figures.filter((f) => isArea(f) === area).map((f) => f.fid);
}

function stepOrder(): number[] {
  const line = linework?.figures[backLine() ?? -1];
  return line ? line.nodes.map((n) => n.index) : listed;
}

function setSelectedFilter() {
  if (map.getLayer('points-selected')) map.setFilter('points-selected', ['==', ['get', 'index'], selected ?? -1]);
  // The shot or baseline that measured the picked point, when those are shown.
  const p = selected !== undefined ? doc?.points[selected] : undefined;
  const part = p && partOf(parts, p.index);
  observationLines.setPicked(p && part ? { part: parts.indexOf(part), name: p.name } : undefined);
  // A point opened from a line keeps the line highlighted.
  lineMap.setSelected(selectedLine ?? backLine());
}

function renderDetail() {
  const el = $('#point-detail');
  const line = showingDetail && selectedLine !== undefined ? linework?.figures[selectedLine] : undefined;
  const p = showingDetail && !line && selected !== undefined ? doc?.points[selected] : undefined;
  el.hidden = !p && !line;
  $('#point-list').hidden = !el.hidden;
  if (line) renderLineDetail(el, line);
  else if (p) renderPointDetail(el, p);
  else return;
  el.querySelector('.back')!.addEventListener('click', goBack);
  // Tap an attribute's name to read the library's description of it.
  el.querySelectorAll('tr.has-hint').forEach((tr) => tr.addEventListener('click', () => tr.classList.toggle('show-hint')));
  el.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => b.addEventListener('click', () => step(Number(b.dataset.step) as 1 | -1)));
  // Rows that open a line's points, or the lines through a point.
  el.querySelectorAll<HTMLElement>('tr[data-point]').forEach((tr) =>
    tr.addEventListener('click', () => select(Number(tr.dataset.point), true, line && { line: line.fid })),
  );
  el.querySelectorAll<HTMLElement>('tr[data-line]').forEach((tr) =>
    tr.addEventListener('click', () => selectLine(Number(tr.dataset.line), true, p && { point: p.index })),
  );
}

function renderPointDetail(el: HTMLElement, p: JxlPoint) {
  const unit = shown();
  const order = stepOrder();
  const at = order.indexOf(p.index);
  const from = linework?.figures[backLine() ?? -1];
  const fromPhoto = back && 'photo' in back;
  const groups: PropGroup[] = [
    sourceGroup(partOf(parts, p.index)),
    coordinateGroup(p),
    ...featureGroups(p, library),
    linesAtPoint(p.index, linework, doc!.points, unit),
    pointGroup(p),
    ...p.observation,
  ];
  el.innerHTML = `
    ${detailHead({
      back: from ? `‹ ${from.code}` : fromPhoto ? '‹ Photos' : '‹ Points',
      backTitle: from ? `Back to ${from.code}` : fromPhoto ? "Back to the field book's photos" : 'Back to the point list',
      position: at >= 0 ? `${at + 1} of ${order.length}${from ? ` on ${from.code}` : ''}` : '',
      prev: at > 0,
      next: at >= 0 && at < order.length - 1,
      noun: 'point',
      heading: `<span class="name">${esc(p.name || '(unnamed)')}</span>${p.code ? ` <span class="code">${esc(p.code)}</span>` : ''}`,
    })}
    ${p.deleted ? '<p class="warn">This point is marked deleted in the field book.</p>' : ''}
    ${photosHtml(p)}
    ${groupsHtml(groups, unit)}
    <details class="group"><summary>All attributes (${Object.keys(p.attributes).length})</summary>${table('', Object.entries(p.attributes))}</details>
  `;
}

/** Photos in the field book that the point's attributes name, such as "IMG_0042.jpg". */
function photosHtml(p: JxlPoint): string {
  const photos = new Map<string, string>();
  for (const name of photosOf(p)) {
    const photo = fieldBook.photo(name);
    if (photo) photos.set(photo.url, photo.name);
  }
  if (!photos.size) return '';
  return `<div class="point-photos">${[...photos]
    .map(([url, name]) => `<a href="${esc(url)}" target="_blank" rel="noopener" title="${esc(name)}"><img src="${esc(url)}" alt="${esc(name)}" loading="lazy" /></a>`)
    .join('')}</div>`;
}

function renderLineDetail(el: HTMLElement, line: LineFigure) {
  const unit = shown();
  const props = linework!.lines.features[line.fid].properties;
  // The color it's drawn in on this basemap.
  const color = lineMap.visibleColor(props.color ?? codeColorFn()(props.code));
  const from = back && 'point' in back ? doc?.points[back.point] : undefined;
  const area = isArea(line);
  const order = lineOrder(line.fid);
  const at = order.indexOf(line.fid);
  // Which way it runs, in a line, with the button that turns it round; then its shape and lengths, and what the library and the crew say of it.
  const groups = [lineSource(line), ...lineGroups(line, linework!, doc!.points, library, unit, doc!.crs.scaleFactor)];
  el.innerHTML = `
    ${detailHead({
      back: from ? `‹ ${from.name}` : area ? '‹ Other' : '‹ Lines',
      backTitle: from ? `Back to point ${from.name}` : area ? 'Back to the list of areas and other things on the map' : 'Back to the list of lines',
      position: `${area ? 'Area' : 'Line'} ${at + 1} of ${order.length}`,
      prev: at > 0,
      next: at < order.length - 1,
      noun: area ? 'area' : 'line',
      heading: `<span class="line-swatch" style="background:${esc(color)}"></span><span class="name">${esc(line.code)}</span>${props.description ? ` <span class="desc">${esc(props.description)}</span>` : ''}`,
    })}
    ${directionHtml(line)}
    ${groupsHtml(groups, unit)}
  `;
  renderDirectionsKept();
}

/** The panel's sticky top: back, position and stepping, then the heading (HTML). */
function detailHead(h: { back: string; backTitle: string; position: string; prev: boolean; next: boolean; noun: string; heading: string }): string {
  return `<div class="detail-head">
      <div class="detail-nav">
        <button class="back" title="${esc(h.backTitle)} (Esc)">${esc(h.back)}</button>
        <span class="muted">${esc(h.position)}</span>
        <span class="stepper">
          <button data-step="-1" title="Previous ${h.noun} (↑)" ${h.prev ? '' : 'disabled'}>↑</button>
          <button data-step="1" title="Next ${h.noun} (↓)" ${h.next ? '' : 'disabled'}>↓</button>
        </span>
      </div>
      <h2>${h.heading}</h2>
    </div>`;
}

function groupsHtml(groups: PropGroup[], unit: Unit): string {
  return groups
    .filter((g) => g.props.length)
    .map(
      (g) =>
        `<details class="group" open><summary>${esc(g.title)}</summary><table class="kv">${g.props.map((prop) => propRow(prop, unit)).join('')}</table>${
          g.note ? `<p class="group-note">${esc(g.note)}</p>` : ''
        }</details>`,
    )
    .join('');
}

function propRow(prop: Prop, unit: Unit): string {
  const classes = [prop.hint && 'has-hint', prop.link && 'link-row'].filter(Boolean).join(' ');
  const data = !prop.link ? '' : 'point' in prop.link ? ` data-point="${prop.link.point}"` : ` data-line="${prop.link.line}"`;
  const label = prop.link
    ? `<button class="row-link">${esc(prop.label)}</button>`
    : prop.hint
      ? `<span class="label">${esc(prop.label)}</span><span class="hint">${esc(prop.hint)}</span>`
      : esc(prop.label);
  const value = prop.kind === 'html' ? String(prop.value) : esc(formatProp(prop, unit));
  return `<tr${classes ? ` class="${classes}"` : ''}${data}><th>${label}</th><td>${value}</td></tr>`;
}

/**
 * Where a point or line on the map came from, first in its properties: the
 * file, and in a field book the day it was uploaded and which version it is.
 * With a field book's files shown together, a tap alone doesn't say which.
 */
function sourceGroup(part: Part | undefined, more: Prop[] = []): PropGroup {
  const props: Prop[] = [];
  if (part) {
    props.push({ label: 'File', value: part.name });
    const uploaded = fieldBook.uploaded(part.name);
    if (uploaded) props.push({ label: 'Uploaded', value: uploaded.day });
    if (uploaded?.version) props.push({ label: 'Version', value: uploaded.version });
  }
  return { title: 'Source', props: [...props, ...more] };
}

/** A line's file, and whether the office drew it or it was joined from the field codes. */
function lineSource(line: LineFigure): PropGroup {
  const part = partOf(parts, line.nodes[0]?.index ?? -1);
  const made = line.offset
    ? `Drawn by the feature library${library ? ` ${library.name}` : ''} beside ${linework?.figures[line.offset.of]?.code ?? 'another line'}`
    : part?.source.linestrings?.length
      ? 'Linework drawn in the office (Trimble Business Center)'
      : `The codes of its points, joined ${library ? `by the feature library ${library.name}` : 'using the Caltrans control codes'}`;
  return sourceGroup(part, [{ label: 'Made from', value: made }]);
}

function pointGroup(p: JxlPoint): PropGroup {
  const part = partOf(parts, p.index);
  const format = part?.source.format;
  // A drawing's point isn't a measurement: what the drawing says about it is in its own group.
  if (format === 'dwg') return { title: 'Point', props: [{ label: 'From', value: 'A Civil 3D COGO point in the drawing' }] };
  const props: PropGroup['props'] = [{ label: 'Measured by', value: p.type }];
  if (p.method) props.push({ label: 'Method', value: p.method });
  if (p.surveyMethod) props.push({ label: 'Survey method', value: p.surveyMethod });
  if (p.classification && p.classification !== 'Normal') props.push({ label: 'Classification', value: p.classification });
  if (p.stored) props.push({ label: 'Stored', value: p.stored.replace('T', ' ') });
  if (format === 'rw5' || format === 'csv') props.push({ label: 'Line in file', value: p.id });
  else props.push({ label: 'Record ID', value: `${p.id} (${p.origin})` });
  return { title: 'Point', props };
}

/** Coordinates as the crew saw them: grid in the unit lengths are shown in, lat/long in DMS. */
function coordinateGroup(p: JxlPoint): PropGroup {
  const c = p.coords;
  const props: PropGroup['props'] = [];
  const length = (label: string, v: number | undefined) => v !== undefined && props.push({ label, value: v, kind: 'length' as const });
  length('Northing', c.north);
  length('Easting', c.east);
  length('Elevation', c.elevation);
  if (c.reduced) props.push({ label: 'Grid from', value: 'Reduced from the total station observation by OpenFieldView' });
  // What a grid distance here is of the ground distance: the projection's scale at the point, times the elevation factor for its height (measure.ts).
  const scaling = measureScaling();
  if (c.north !== undefined && c.east !== undefined && scaling.system) {
    const here = { lon: 0, lat: 0, north: c.north, east: c.east, elevation: c.elevation, height: c.source === 'WGS84' || c.source === 'ECEF' ? c.height : undefined };
    const s = lineScale(here, here, scaling.system, scaling.heights);
    if (s) {
      props.push({
        label: 'Combined scale factor',
        value: s.elevation !== undefined ? `${factor(s.combined)} = grid ${factor(s.grid!)} × elevation ${factor(s.elevation)}` : `${factor(s.combined)}, the grid's alone: no height here`,
        hint: s.elevation !== undefined ? `Grid distance ÷ ground distance at this point. Height above the ellipsoid: ${placeHeightNote(s.ends?.[0])}.` : 'Grid distance ÷ distance on the ellipsoid at this point.',
      });
    }
  }
  // A job shown in its own coordinates has no real lat/long.
  if (c.lat !== undefined && c.source !== 'Local') {
    const deg = (v: number) => `<span class="sub-value">${v.toFixed(9)}°</span>`;
    props.push({ label: 'Latitude', value: `${esc(latLonDms(c.lat, 'N', 'S'))}${deg(c.lat)}`, kind: 'html' });
    props.push({ label: 'Longitude', value: `${esc(latLonDms(c.lon!, 'E', 'W'))}${deg(c.lon!)}`, kind: 'html' });
    length('Height (ellipsoid)', c.height);
    const from = { Grid: 'Grid coordinates', Localized: 'Local grid, through the GPS localization', Placed: 'Placed by hand on the map (assumed coordinates)' } as Record<string, string>;
    props.push({ label: 'Lat/long from', value: from[c.source!] ?? c.source! });
    if (c.mapLat !== undefined && (c.mapLat !== c.lat || c.mapLon !== c.lon)) {
      props.push({ label: `Map position (ITRF2020 ≈ WGS84, ${mapEpoch.toFixed(2)})`, value: `${c.mapLat.toFixed(9)}, ${c.mapLon!.toFixed(9)}` });
    }
    // Where the point is drawn on the map is where a maps app should pin it.
    props.push({ label: 'Open in', value: mapLinksHtml(c.mapLat ?? c.lat, c.mapLon ?? c.lon!, p.name), kind: 'html' });
  }
  return { title: 'Coordinates', props };
}

/** The unit the open job was recorded in: how its typed offsets and its drawings are read, and what its plans are saved in. */
function jobUnit(): Unit {
  return unitOf(doc?.crs.distanceUnits);
}

/**
 * The unit lengths are shown and typed in: US survey feet or meters, as the
 * person chose. A job in international feet keeps its own foot, and so do
 * points files read in them with no job open.
 */
function shown(): Unit {
  if (doc) return shownUnit(units, doc.crs.distanceUnits);
  return shownUnit(units, Math.abs(noJobSystem().meters - 0.3048) < 1e-9 ? 'InternationalFeet' : undefined);
}

/** Show lengths in another unit: everything on the page that shows one is drawn again. */
function setUnits(next: UnitChoice, keep: boolean) {
  if (keep) {
    storeUnits(next);
    // Kept on the account too, for someone signed in, so it follows them to another device.
    if (signedIn) void api.accountSettings({ units: next }).catch(() => {});
  }
  if (next === units) return renderUnits();
  units = next;
  renderUnits();
  scaleBar.setUnit(units === 'm' ? 'metric' : 'imperial');
  renderShift();
  rebuildSurface();
  renderTable();
  // Elevations on the map's labels.
  (map.getSource('points') as GeoJSONSource | undefined)?.setData(toGeoJSON());
  renderDetail();
  renderMetadata();
  renderCalibration();
  renderAlign();
  renderGrid();
  // Topo contours are in the unit too.
  applyStyle();
  sketch.refresh();
  measure.refresh();
  fieldBook.unitsChanged();
}

/** The job's heights above the ellipsoid, for the elevation factor: worked out once for each job. */
let jobHeights: { of: JxlDocument; heights: Heights } | undefined;

/**
 * What a ground distance is worked out from just now (measure.ts): the
 * projection the job's grid is in, with the job's heights; for a job with no
 * projection (assumed coordinates, or placed by hand), the factor the job
 * itself gives, if it gives one.
 */
function measureScaling(): MeasureOptions {
  if (!doc) return drawingFrame ? {} : { system: { def: noJobSystem().proj4 } };
  if (doc.crs.ground) return { ground: true };
  if (jobHeights?.of !== doc) jobHeights = { of: doc, heights: heightsOf(doc.points, doc.crs.scaleFactor?.height) };
  const jobScale = doc.crs.scaleFactor && { value: doc.crs.scaleFactor.value, name: doc.crs.scaleFactor.name };
  const byHand = !!(localView ? localFrame : placement) || assumedJob || gridAssumed;
  return {
    system: byHand || !mapProjection ? undefined : { def: mapProjection.proj4, adjustment: mapProjection.adjustment },
    heights: jobHeights.heights,
    jobScale,
  };
}

function renderUnits() {
  document.querySelectorAll<HTMLButtonElement>('#show-units button').forEach((b) => {
    b.classList.toggle('active', b.dataset.units === units);
    b.setAttribute('aria-pressed', String(b.dataset.units === units));
  });
}

function renderMetadata() {
  if (!doc) return;
  const lines: [string, string][] = [
    ['Feature library', library ? library.name : 'None (default control codes)'],
    ['Figures drawn', String(linework?.lines.features.length ?? 0)],
    [
      'Control codes',
      (library?.controls.size ? [...library.controls.values()] : DEFAULT_CONTROLS).map((c) => `${c.code} ${c.description}`).join(', '),
    ],
  ];
  if (linework?.undefinedCodes.length) {
    lines.push([library ? 'Line codes not in the library' : 'Line codes', linework.undefinedCodes.join(', ')]);
  }
  if (library?.unknownControls.size) {
    lines.push(['Control codes not supported yet', [...library.unknownControls].map(([c, a]) => `${c} (${a})`).join(', ')]);
  }
  const sections = [...doc.metadata, { title: 'Linework', entries: lines }];
  if (placement) sections.push({ title: 'Placed on the map', entries: placementEntries(placement) });
  // With several files shown, each file's details under its name.
  const several = parts.length > 1;
  $('#tab-metadata').innerHTML =
    whereHtml() +
    sections
      .map((s) => (several && s.title === 'File' ? `<h2 class="file-heading">${esc(s.entries[0]?.[1] ?? 'File')}</h2>${table('', s.entries)}` : table(s.title, s.entries)))
      .join('');
}

/**
 * Where the job is, with links that open it in a maps app: the middle of
 * what was measured, since keyed-in control can be miles away. Nothing for a
 * job still in its own assumed coordinates.
 */
function whereHtml(): string {
  if (!doc || localView) return '';
  const on = doc.points.filter((p) => !p.deleted && p.coords.mapLat !== undefined && p.coords.mapLon !== undefined && p.coords.source !== 'Local');
  const measured = on.filter((p) => p.type !== 'Keyed in');
  const pts = measured.length ? measured : on;
  if (!pts.length) return '';
  const span = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
  const [lat, lon] = [span(pts.map((p) => p.coords.mapLat!)), span(pts.map((p) => p.coords.mapLon!))];
  const name = doc.job.jobName || openJob?.name || 'Job';
  return `<h3>Where it is</h3><table class="kv">
    <tr><th>Middle of the job</th><td>${lat.toFixed(6)}, ${lon.toFixed(6)}</td></tr>
    <tr><th>Open in</th><td>${mapLinksHtml(lat, lon, name)}</td></tr>
  </table>`;
}

/** The Calibration tab, shown when the job has a site calibration, checkshots or RTK bases. */
function renderCalibration() {
  // Each file's own: a point it names is one of that file's.
  const calibrated = doc ? parts.filter((part) => part.source.calibration) : [];
  const button = $<HTMLButtonElement>('#tabs button[data-tab="calibration"]');
  button.hidden = !calibrated.length;
  const el = $('#tab-calibration');
  if (!calibrated.length) {
    el.innerHTML = '';
    if (button.classList.contains('active')) showTab('points');
    return;
  }
  el.innerHTML = calibrated
    .map((part) => {
      const byName = new Map<string, number>();
      for (const p of partPoints(doc!, part)) if (!p.deleted) byName.set(p.name, p.index);
      const html = calibrationHtml(part.source.calibration!, shown(), (name) => byName.get(name));
      return parts.length > 1 ? `<h2 class="file-heading">${esc(part.name)}</h2>${html}` : html;
    })
    .join('');
  el.querySelectorAll<HTMLElement>('tr[data-point]').forEach((tr) => tr.addEventListener('click', () => select(Number(tr.dataset.point), true)));
}

function table(title: string, entries: [string, string][]) {
  if (!entries.length) return '';
  return `${title ? `<h3>${esc(title)}</h3>` : ''}<table class="kv">${entries
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
    .join('')}</table>`;
}

// ---------------------------------------------------------------- basemap

/** Topo contours are in the unit lengths are shown in. */
function contourUnit(): ContourUnit {
  return units === 'm' ? 'm' : 'ft';
}

function basemapStyle(): string | StyleSpecification {
  if (basemap === 'grid') return localStyle(GLYPHS);
  if (basemap === 'topo') return topoStyle(GLYPHS, contourUnit(), terrainUrls());
  if (basemap === 'satellite') return satelliteStyle(imageryOpacity);
  return STREETS;
}

/**
 * Names a basemap style, so that it's only swapped when it would change.
 * Pale imagery is a style of its own: the job over it is drawn in other colors.
 */
const basemapKey = () => (basemap === 'topo' ? `topo-${contourUnit()}` : basemap === 'satellite' && imageryOpacity < PALE ? 'satellite-pale' : basemap);

function renderBasemapToggle() {
  document.querySelectorAll<HTMLButtonElement>('#basemap-toggle button').forEach((b) => {
    b.classList.toggle('active', b.dataset.basemap === basemap);
    if (b.dataset.basemap === 'topo') b.title = `Hill shading and contours (at a site, every ${contourNote(contourUnit())}) from public elevation data, not from the survey`;
  });
  // A blank sheet has nothing to fade, and nothing to line the job up with.
  $('#imagery-opacity').hidden = basemap === 'grid' || plainView();
  $('#basemap-panel').dataset.basemap = basemap;
  const shownOpacity = Math.round(basemapOpacity() * 100);
  $<HTMLInputElement>('#imagery-opacity-range').value = String(shownOpacity);
  $('#imagery-opacity-value').textContent = `${shownOpacity}%`;
}
renderBasemapToggle();

/** The veil over a basemap other than the imagery, just over its own layers and under everything else. */
const VEIL = 'basemap-veil';
function addVeil() {
  if (map.getLayer(VEIL)) return;
  map.addLayer({ id: VEIL, type: 'background', paint: { 'background-color': '#fbfaf6', 'background-opacity': 0 } });
  setVeil();
}
function setVeil() {
  if (map.getLayer(VEIL)) map.setPaintProperty(VEIL, 'background-opacity', basemap === 'satellite' || plainView() ? 0 : 1 - veilOpacity);
}

// Sliding fades the basemap as it goes. For the imagery, the job's colors
// follow once the slider is let go, since that redraws the map.
$<HTMLInputElement>('#imagery-opacity-range').addEventListener('input', (e) => {
  const v = Math.min(1, Math.max(0.1, Number((e.target as HTMLInputElement).value) / 100));
  $('#imagery-opacity-value').textContent = `${Math.round(v * 100)}%`;
  if (basemap === 'satellite') {
    imageryOpacity = v;
    if (map.getLayer('imagery')) map.setPaintProperty('imagery', 'raster-opacity', imageryOpacity);
  } else {
    veilOpacity = v;
    setVeil();
  }
});
$<HTMLInputElement>('#imagery-opacity-range').addEventListener('change', () => {
  writePref(opacityKey(basemap), String(basemapOpacity()));
  applyStyle();
});

document.querySelectorAll<HTMLButtonElement>('#basemap-toggle button').forEach((b) =>
  b.addEventListener('click', () => {
    basemap = b.dataset.basemap!;
    writePref('basemap', basemap);
    if (basemap !== 'satellite') veilOpacity = readOpacity(opacityKey(basemap));
    renderBasemapToggle();
    applyStyle();
    if (basemap !== 'satellite') setAligning(false);
    renderAlign();
    renderPlace();
  }),
);

/** The style the map shows: the chosen basemap, or plain for a job in its own coordinates. */
let styleShown = basemapKey();
function applyStyle() {
  const local = plainView();
  document.body.classList.toggle('local-view', local);
  renderBasemapToggle();
  const want = local ? 'local' : basemapKey();
  setVeil();
  renderGrid();
  if (want === styleShown) return;
  styleShown = want;
  styleReady = false;
  drawings.styleGone();
  sketch.styleGone();
  measure.styleGone();
  // Linework colors are tuned for a light background or for imagery.
  lineMap.setBasemap(tone());
  map.setStyle(local ? localStyle(GLYPHS) : basemapStyle());
}

// ---------------------------------------------------------------- imagery alignment

// The imagery is moved, not the survey: drag it until it sits under the
// points and linework. The offset is kept on this device for each job.
let imageryOffset: ImageryOffset | undefined;
let aligning = false;
let dragFrom: { pointer: number; at: maplibregl.LngLat; offset: ImageryOffset } | undefined;
const pointers = new Set<number>();

/** The job's own name, so every version of it opened from a repo shares its settings. */
function jobKey() {
  return lead?.job.jobName || (loaded?.name ?? '').replace(/(_[0-9a-f]{7})?\.(jxl|rw5|job|csv|txt|dwg)$/i, '');
}

function offsetKey() {
  return `imageryOffset.${jobKey()}`;
}

function readOffset(): ImageryOffset | undefined {
  try {
    const o = JSON.parse(readPref(offsetKey()) || 'null');
    return o && [o.east, o.north, o.lat].every(Number.isFinite) ? o : undefined;
  } catch {
    return undefined;
  }
}

function setImageryOffset(o: ImageryOffset | undefined, save: boolean) {
  imageryOffset = isZero(o) ? undefined : o;
  imagery.set(imageryOffset);
  if (save && doc) writePref(offsetKey(), imageryOffset ? JSON.stringify(imageryOffset) : '');
  renderAlign();
}

function setAligning(on: boolean) {
  if (on) closePops();
  if (on) setPlacing(false);
  if (on) sketch.setActive(false);
  if (on) measure.setActive(false);
  aligning = on;
  dragFrom = undefined;
  syncMapLock();
  renderAlign();
}

let mapLocked = false;
/**
 * While the imagery or a job is being moved, one finger drags it rather than
 * the map; pinching still zooms, without rotating.
 */
function syncMapLock() {
  const on = aligning || (placing && !!placement);
  if (on === mapLocked) return;
  mapLocked = on;
  for (const h of [map.dragPan, map.dragRotate, map.keyboard, map.touchPitch]) {
    if (on) h.disable();
    else h.enable();
  }
  if (on) map.touchZoomRotate.disableRotation();
  else map.touchZoomRotate.enableRotation();
  map.getCanvas().style.cursor = on ? 'move' : '';
  // Without this the browser takes a one-finger drag as a page scroll.
  map.getCanvasContainer().classList.toggle('aligning', on);
}

function renderAlign() {
  const button = $<HTMLButtonElement>('#align-imagery');
  button.hidden = basemap !== 'satellite' || !doc || localView;
  button.classList.toggle('active', aligning);
  button.classList.toggle('moved', !!imageryOffset);
  $('#align-bar').hidden = !aligning;
  $<HTMLButtonElement>('#align-reset').disabled = !imageryOffset;
  $('#align-offset').textContent = imageryOffset ? `Moved ${describeOffset(imageryOffset)}` : 'Not moved';
}

function describeOffset(o: ImageryOffset) {
  const unit = shown();
  const part = (v: number, pos: string, neg: string) => `${(Math.abs(v) / unit.meters).toFixed(2)} ${unit.label} ${v < 0 ? neg : pos}`;
  return `${part(o.east, 'east', 'west')}, ${part(o.north, 'north', 'south')}`;
}

$('#align-imagery').addEventListener('click', () => setAligning(!aligning));
$('#align-done').addEventListener('click', () => setAligning(false));
$('#align-reset').addEventListener('click', () => setImageryOffset(undefined, true));

const mapArea = map.getCanvasContainer();
function lngLatAt(e: PointerEvent) {
  const box = mapArea.getBoundingClientRect();
  return map.unproject([e.clientX - box.left, e.clientY - box.top]);
}
mapArea.addEventListener('pointerdown', (e) => {
  if (!aligning) return;
  pointers.add(e.pointerId);
  // A second finger is a pinch: leave the imagery where it is.
  if (pointers.size > 1) {
    if (dragFrom) setImageryOffset(imageryOffset, true);
    dragFrom = undefined;
    return;
  }
  const offset = imageryOffset ?? { east: 0, north: 0, lat: map.getCenter().lat };
  dragFrom = { pointer: e.pointerId, at: lngLatAt(e), offset };
  mapArea.setPointerCapture(e.pointerId);
});
mapArea.addEventListener('pointermove', (e) => {
  if (!dragFrom || e.pointerId !== dragFrom.pointer) return;
  const { offset } = dragFrom;
  const [east, north] = groundDelta(dragFrom.at, lngLatAt(e), offset.lat);
  setImageryOffset({ east: offset.east + east, north: offset.north + north, lat: offset.lat }, false);
});
const endDrag = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (dragFrom?.pointer !== e.pointerId) return;
  dragFrom = undefined;
  setImageryOffset(imageryOffset, true);
};
mapArea.addEventListener('pointerup', endDrag);
mapArea.addEventListener('pointercancel', endDrag);

/** Arrow keys nudge the imagery a screen pixel (ten with Shift); Esc finishes. */
function alignKey(e: KeyboardEvent): boolean {
  if ((e.target as HTMLElement).closest('input, select, textarea')) return false;
  if (e.key === 'Escape') {
    setAligning(false);
    e.preventDefault();
    return true;
  }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return false;
  const step = e.shiftKey ? 10 : 1;
  const c = map.project(map.getCenter());
  const offset = imageryOffset ?? { east: 0, north: 0, lat: map.getCenter().lat };
  const [east, north] = groundDelta(map.unproject(c), map.unproject([c.x + dir[0] * step, c.y + dir[1] * step]), offset.lat);
  setImageryOffset({ east: offset.east + east, north: offset.north + north, lat: offset.lat }, true);
  e.preventDefault();
  return true;
}


// ---------------------------------------------------------------- placing a job

// A job in assumed coordinates (10000, 10000 and an assumed north) has no
// place on the earth until someone puts it there: drag it into position and
// turn it about a pin until it sits on the imagery. The placement is kept on
// this device for each job, and goes into the repo's index on upload.
let placement: Placement | undefined;
let placing = false;
let placeDrag: { pointer: number; turn: boolean; at: maplibregl.LngLat; start: Placement; moved: boolean } | undefined;
const placePointers = new Set<number>();
let pin: maplibregl.Marker | undefined;
let redrawQueued = false;

function placementKey() {
  return `placement.${jobKey()}`;
}

function readPlacement(): Placement | undefined {
  try {
    const o = JSON.parse(readPref(placementKey()) || 'null');
    return isPlacement(o) ? o : undefined;
  } catch {
    return undefined;
  }
}

/** Move the job; `save` when a change is finished, rather than mid-drag. */
function setPlacement(pl: Placement | undefined, save: boolean) {
  if (!lead || !doc) return;
  placement = pl && { ...pl, rotation: normalizeAngle(pl.rotation), updated: new Date().toISOString() };
  lead.placement = placement;
  doc.placement = placement;
  if (placement) applyPlacement(lead.points, placement);
  else removePlacement(lead.points);
  if (save) {
    writePref(placementKey(), placement ? JSON.stringify(placement) : '');
    redrawPlaced();
    renderLoadStatus();
    renderProjection();
    renderLibrary();
    renderTable();
    renderDetail();
    renderMetadata();
    renderCalibration();
  } else if (!redrawQueued) {
    // Dragging: redraw once a frame at most, so the controller keeps up.
    redrawQueued = true;
    requestAnimationFrame(() => {
      redrawQueued = false;
      redrawPlaced();
    });
  }
}

function redrawPlaced() {
  alignPoints();
  renderGrid();
  refreshMap(false);
  rebuildLinework();
  drawings.refresh(true);
  sketch.refresh();
  measure.reset();
  // What changed between a field book's days is marked where the job's points are.
  fieldBook.moved();
  updatePin();
  renderPlaceFields();
}

function setPlacing(on: boolean) {
  if (on && !doc) return;
  if (on) setAligning(false);
  if (on) sketch.setActive(false);
  if (on) measure.setActive(false);
  if (on && localView) setLocalView(false);
  placing = on;
  placeDrag = undefined;
  renderPlace();
}

/** The point the job turns about, when the pin is on one. */
function pivotPoint(): JxlPoint | undefined {
  if (!lead || !placement) return undefined;
  const { north, east } = placement;
  return lead.points.find((p) => !p.deleted && p.coords.north === north && p.coords.east === east);
}

/**
 * Placing by hand is offered for grid-only jobs that are off the map, or
 * already placed; not for one its coordinate system put on the map.
 */
function placeOffered(): boolean {
  if (!lead || !canPlace(lead.points)) return false;
  return !!placement || lead.points.some((p) => p.coords.north !== undefined && (p.coords.lat === undefined || p.coords.source === 'Local'));
}

function renderPlace() {
  const button = $<HTMLButtonElement>('#place-job');
  button.hidden = !placeOffered() && !placing;
  button.classList.toggle('active', placing);
  button.classList.toggle('moved', !!placement);
  $('#place-bar').hidden = !placing;
  $('#place-target').hidden = !placing || !!placement;
  syncMapLock();
  updatePin();
  if (!placing) return;
  // Phones get the short version so the bar leaves room for the map.
  $('#place-help').innerHTML = placement
    ? `<span class="place-long"><strong>Drag</strong> to move the job and <strong>turn the ↻ handle</strong> to rotate it; the handle points along the job's north. <span class="muted">Tap a point to turn about it instead.</span></span>` +
      `<span class="place-short"><strong>Drag</strong> to move, <strong>turn ↻</strong> to rotate. <span class="muted">Tap a point to pivot on it.</span></span>`
    : `<span class="place-long"><strong>Find the site:</strong> pan and zoom until the target in the middle of the map is where this job goes, then tap Put it here.</span>` +
      `<span class="place-short"><strong>Find the site:</strong> put the target where the job goes, then tap Put it here.</span>`;
  $('#place-fields').hidden = !placement;
  const here = $('#place-here');
  here.textContent = placement ? 'Bring to middle' : 'Put it here';
  here.classList.toggle('primary', !placement);
  $('#place-reset').hidden = !placement;
  const done = $('#place-done');
  done.textContent = placement ? 'Done' : 'Cancel';
  done.classList.toggle('primary', !!placement);
  renderPlaceFields();
}

function renderPlaceFields() {
  if (!placing || !placement) return;
  const input = $<HTMLInputElement>('#place-rotation');
  if (document.activeElement !== input) {
    input.value = formatDms(placement.rotation);
    input.classList.remove('invalid');
  }
  const pivot = pivotPoint();
  $('#place-pivot').textContent = pivot ? `pivot ${pivot.name}` : '';
}

/** The pin the job turns about, with a handle along the job's north. */
function updatePin() {
  if (!placing || !placement) {
    pin?.remove();
    pin = undefined;
    return;
  }
  if (!pin) {
    const el = document.createElement('div');
    el.className = 'place-pin';
    el.innerHTML = '<div class="pin-arm"></div><div class="pin-dot"></div><div class="pin-knob" title="Turn the job" role="img" aria-label="Turn the job">↻</div>';
    pin = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat([placement.lon, placement.lat]).addTo(map);
  }
  pin.setLngLat([placement.lon, placement.lat]).setRotation(placement.rotation);
}

function placementEntries(pl: Placement): [string, string][] {
  const unit = shown();
  const len = (v: number) => `${(v / unit.meters).toFixed(3)} ${unit.label}`;
  const pivot = pivotPoint();
  return [
    ['Pinned at', `${pivot ? `${pivot.name}, ` : ''}N ${len(pl.north)}, E ${len(pl.east)}`],
    ['Which is at', `${pl.lat.toFixed(8)}, ${pl.lon.toFixed(8)} (WGS84)`],
    ['Rotation', `${formatDms(pl.rotation)} added to the job's bearings`],
    ['Placed', `${pl.updated.slice(0, 16).replace('T', ' ')} UTC`],
    ['How', 'By eye against the basemap. Distances and angles are kept as measured.'],
  ];
}

/** A tap while placing moves the pin to that point, so the job turns about it. */
function pivotAt(at: maplibregl.Point) {
  if (!doc || !placement) return;
  const hit = nearestPoint(at);
  const p = hit && hit.d <= TAP_TOLERANCE ? doc.points[hit.index] : undefined;
  if (p?.coords.source === 'Placed') setPlacement(repin(placement, p.coords.north!, p.coords.east!), true);
}

$('#place-job').addEventListener('click', () => setPlacing(!placing));
$('#place-start').addEventListener('click', () => {
  if (localView && placement) setLocalView(false);
  else setPlacing(true);
  // On a phone, get the panel out of the way of the map.
  setSheet(false);
});
$('#local-start').addEventListener('click', () => {
  setPlacing(false);
  setLocalView(true);
  setSheet(false);
});
$('#place-done').addEventListener('click', () => setPlacing(false));
$('#place-reset').addEventListener('click', () => setPlacement(undefined, true));
$('#place-here').addEventListener('click', () => {
  if (!lead) return;
  const c = map.getCenter();
  if (placement) return setPlacement({ ...placement, lat: c.lat, lon: c.lng }, true);
  const pl = initialPlacement(lead.points, c.lat, c.lng);
  if (!pl) return;
  setPlacement(pl, true);
  renderPlace();
  refreshMap(true);
});
$<HTMLInputElement>('#place-rotation').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  const rotation = parseAngle(input.value);
  input.classList.toggle('invalid', rotation === undefined);
  if (rotation === undefined || !placement) return;
  input.blur();
  setPlacement({ ...placement, rotation }, true);
});

mapArea.addEventListener('pointerdown', (e) => {
  if (!placing || !placement) return;
  placePointers.add(e.pointerId);
  // A second finger is a pinch: leave the job where it is.
  if (placePointers.size > 1) {
    if (placeDrag?.moved) setPlacement(placement, true);
    placeDrag = undefined;
    return;
  }
  const turn = !!(e.target as HTMLElement).closest('.pin-knob');
  placeDrag = { pointer: e.pointerId, turn, at: lngLatAt(e), start: placement, moved: false };
  mapArea.setPointerCapture(e.pointerId);
});
mapArea.addEventListener('pointermove', (e) => {
  if (!placeDrag || e.pointerId !== placeDrag.pointer) return;
  const { start, at } = placeDrag;
  const now = lngLatAt(e);
  placeDrag.moved = true;
  // Fade the bar so it doesn't hide what's being lined up.
  $('#place-bar').classList.add('dragging');
  if (placeDrag.turn) {
    const turned = bearingFromPin(start, now.lat, now.lng) - bearingFromPin(start, at.lat, at.lng);
    setPlacement({ ...start, rotation: start.rotation + turned }, false);
  } else {
    setPlacement({ ...start, lat: start.lat + now.lat - at.lat, lon: start.lon + now.lng - at.lng }, false);
  }
});
const endPlaceDrag = (e: PointerEvent) => {
  placePointers.delete(e.pointerId);
  if (placeDrag?.pointer !== e.pointerId) return;
  const moved = placeDrag.moved;
  placeDrag = undefined;
  $('#place-bar').classList.remove('dragging');
  if (moved) setPlacement(placement, true);
};
mapArea.addEventListener('pointerup', endPlaceDrag);
mapArea.addEventListener('pointercancel', endPlaceDrag);

/**
 * Arrow keys move the job a screen pixel (ten with Shift); [ and ] turn it a
 * minute of arc (ten with Shift); Esc finishes.
 */
function placeKey(e: KeyboardEvent): boolean {
  if ((e.target as HTMLElement).closest('input, select, textarea')) return false;
  if (e.key === 'Escape') {
    setPlacing(false);
    e.preventDefault();
    return true;
  }
  if (!placement) return false;
  const turn = { '[': -1, ']': 1, '{': -1, '}': 1 }[e.key];
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const step = e.shiftKey ? 10 : 1;
  if (turn) {
    setPlacement({ ...placement, rotation: placement.rotation + (turn * step) / 60 }, true);
  } else if (dir) {
    const c = map.project([placement.lon, placement.lat]);
    const to = map.unproject([c.x + dir[0] * step, c.y + dir[1] * step]);
    setPlacement({ ...placement, lat: to.lat, lon: to.lng }, true);
  } else {
    return false;
  }
  e.preventDefault();
  return true;
}

// ---------------------------------------------------------------- assumed coordinates

// The other way to look at a job in assumed coordinates: in its own
// northings and eastings on a plain background, with no streets or imagery.
// The choice is kept on this device for each job.

function viewKey() {
  return `assumedView.${jobKey()}`;
}

/** Lay the job out in its own coordinates around 0°, 0°, with its grid. */
function showLocal() {
  if (!lead) return;
  removePlacement(lead.points);
  const frame = initialPlacement(lead.points, 0, 0);
  if (frame) applyPlacement(lead.points, frame, 'Local');
  localFrame = frame;
  renderGrid();
}

/**
 * The grid drawn on the map: a job's own assumed coordinates, or a drawing's
 * with no job open, on the plain background; otherwise, with the Grid Lines
 * basemap, the coordinate system the job (or the field book) is in.
 */
function gridFrame(): GridFrame | Placement | undefined {
  if (localView) return localFrame;
  if (!doc && drawingFrame) return drawingFrame;
  if (basemap !== 'grid') return undefined;
  const placing = drawingPlacing();
  if (!('toMap' in placing) || !placing.toGrid) return undefined;
  const { toMap, toGrid: back } = placing;
  return {
    toGrid: (lat, lon) => back(lon, lat),
    toMap: (north, east) => {
      const at = toMap(north, east);
      return at && [at[1], at[0]];
    },
  };
}
function renderGrid() {
  localGrid.set(gridFrame(), shown().meters);
}

/** The frame a job shown in its own coordinates is laid out in. */
let localFrame: Placement | undefined;
/** The coordinate system the open job's grid goes on the map with. */
let mapProjection: { proj4: string; label: string; adjustment?: PlaneAdjustment } | undefined;

/**
 * How a drawing's grid coordinates get on the map just now: the way the open
 * job's do, or, with no job open, through the field book's coordinate system
 * or the one used last. A drawing made from a job is in the job's grid.
 */
function drawingPlacing(): Placing {
  if (doc) {
    const meters = jobUnit().meters;
    const pl = localView ? localFrame : placement;
    if (pl) {
      return {
        meters,
        toMap: (north, east) => {
          const [lat, lon] = placeGrid(pl, north, east);
          return [lon, lat];
        },
        toGrid: (lon, lat) => toGrid(pl, lat, lon),
      };
    }
    if (assumedJob || gridAssumed) return { why: "the open job is in assumed coordinates and hasn't been placed on the map" };
    if (!mapProjection) return { why: "the open job doesn't say what its coordinate system is" };
    return projectedPlacing(mapProjection, meters, doc.crs.nad83 && alignToImagery ? doc.crs.datumChain : undefined);
  }
  const system = noJobSystem();
  const frame = drawingFrame;
  if (frame) {
    return {
      meters: system.meters,
      toMap: (north, east) => {
        const [lat, lon] = placeGrid(frame, north, east);
        return [lon, lat];
      },
      toGrid: (lon, lat) => toGrid(frame, lat, lon),
    };
  }
  const nad83 = /ellps=GRS80|NAD83/i.test(system.proj4);
  return projectedPlacing(system, system.meters, nad83 && alignToImagery ? NAD83_TO_ITRF2020 : undefined);
}

/**
 * How one drawing gets on the map: the way the job's grid does, in the
 * drawing's own unit where it says. One that says its coordinate system goes
 * on the map through that, unless it's the job's own, whose site calibration
 * and hand placing hold for the drawing too.
 */
function placingOf(d: Drawing): Placing {
  const base = drawingPlacing();
  const own = d.unit;
  const sameFoot = own?.loose && !('why' in base) && Math.abs(own.meters / base.meters - 1) < 1e-3;
  const meters = own && !sameFoot ? own.meters : 'why' in base ? 1 : base.meters;
  const shared: Placing = 'why' in base ? base : { ...base, meters };
  if (!d.system || plainView()) return shared;
  const nad83 = /ellps=GRS80|NAD83/i.test(d.system.proj4);
  const system = projectedPlacing(d.system, meters, nad83 && alignToImagery ? NAD83_TO_ITRF2020 : undefined);
  if ('why' in system) return shared;
  // A list of latitudes and longitudes has no zone to be outside of.
  if (/\+proj=longlat/.test(d.system.proj4)) return { ...system, fits: undefined };
  if ('why' in shared) return system;
  const middle = drawingExtent(d.model());
  if (!middle) return shared;
  const [north, east] = [((middle[1] + middle[3]) / 2) * meters, ((middle[0] + middle[2]) / 2) * meters];
  const a = system.toMap(north, east);
  const b = shared.toMap(north, east);
  const near = a && b && Math.hypot((a[1] - b[1]) * 111_320, (a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180)) < 10;
  return near ? shared : system;
}

/** With no job open: the field book's coordinate system and unit, else the ones used last on this device. */
function noJobSystem(): { proj4: string; label: string; meters: number } {
  const book = fieldBook.projection();
  const chosen = book ?? rw5Projection();
  return {
    proj4: chosen.proj4,
    label: PRESETS.find((p) => p.id === chosen.input)?.label ?? chosen.input,
    meters: METERS[book?.units ?? oneOf(readPref('csv.units'), UNITS) ?? 'usft'],
  };
}

/**
 * Decide the view for drawings open with no job: the map when their
 * coordinates fit the coordinate system in use, else a plain background
 * around the first one that doesn't. A job, once open, decides instead.
 */
function settleDrawingView() {
  if (doc) return;
  const had = drawingFrame;
  drawingFrame = undefined;
  const middle = drawings.misfit();
  if (middle) drawingFrame = had && had.north === middle.north && had.east === middle.east ? had : { ...middle, lat: 0, lon: 0, rotation: 0, updated: '' };
  if (drawingFrame === had) return;
  renderGrid();
  applyStyle();
  drawings.refresh();
  sketch.refresh();
  measure.reset();
}

function projectedPlacing(system: { proj4: string; label: string; adjustment?: PlaneAdjustment }, meters: number, chain: Helmert[] | undefined): Placing {
  let transform: proj4.Converter;
  try {
    transform = proj4(system.proj4, 'EPSG:4326');
  } catch {
    return { why: `the coordinate system ${system.label} couldn't be used` };
  }
  const scale = system.proj4.startsWith('+') ? toMeterOf(system.proj4) : 1;
  // The shift from NAD83 to the imagery is the same across a site to a
  // millimeter or so: worked out once, not for every vertex of a drawing.
  let shift: [number, number] | undefined;
  return {
    meters,
    toMap: (north, east) => {
      const [n, e] = system.adjustment ? removePlaneAdjustment(system.adjustment, north, east) : [north, east];
      const [lon, lat] = transform.forward([e / scale, n / scale]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return undefined;
      if (!chain) return [lon, lat];
      if (!shift) {
        const w = nad83ToWgs84(lat, lon, 0, mapEpoch, chain);
        shift = [w.lon - lon, w.lat - lat];
      }
      return [lon + shift[0], lat + shift[1]];
    },
    toGrid: (lon, lat) => {
      if (chain && !shift) {
        // A meter and a half either way doesn't change the shift.
        const w = nad83ToWgs84(lat, lon, 0, mapEpoch, chain);
        shift = [w.lon - lon, w.lat - lat];
      }
      const [x, y] = transform.inverse([lon - (shift?.[0] ?? 0), lat - (shift?.[1] ?? 0)]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      return system.adjustment ? applyPlaneAdjustment(system.adjustment, y * scale, x * scale) : [y * scale, x * scale];
    },
    fits: (north, east) => gridFitsProjection([{ coords: { north, east } } as JxlPoint], system.proj4),
    system: system.label,
  };
}

function setLocalView(on: boolean) {
  if (!lead || on === localView) return;
  localView = on;
  measure.reset();
  writePref(viewKey(), on ? 'local' : 'map');
  if (on) {
    showLocal();
  } else {
    removePlacement(lead.points);
    localFrame = undefined;
    renderGrid();
    if (placement) applyPlacement(lead.points, placement);
  }
  applyStyle();
  alignPoints();
  refreshMap(true);
  rebuildLinework();
  renderLoadStatus();
  renderProjection();
  renderAlign();
  renderLibrary();
  renderTable();
  renderDetail();
  renderMetadata();
  renderCalibration();
  fieldBook.moved();
}

$('#show-units').addEventListener('click', (e) => {
  const choice = unitChoice((e.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.units);
  if (choice) setUnits(choice, true);
});
renderUnits();
// Someone signed in has their unit on their account, which wins over what this device remembers.
void api
  .session()
  .then((s) => {
    signedIn = !!s.user;
    const theirs = unitChoice(s.user?.units);
    if (!theirs) return;
    storeUnits(theirs);
    setUnits(theirs, false);
  })
  .catch(() => {
    // No connection, or a copy of the page with no server behind it: the device's choice stands.
  });

// Everything above is in place: open the field book the address names, if it names one.
void fieldBook.start();
// Outside a field book, what is drawn is kept on this device, and so are the lines turned round.
if (!inBook) sketch.open('viewer', { editable: true });
if (!inBook) directions.open('viewer', { editable: true, device: true });
