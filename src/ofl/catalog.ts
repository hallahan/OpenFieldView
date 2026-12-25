// OpenFeatureLibrary's codes: what a crew can shoot, the layer each
// goes on, how it's drawn, and what's asked about it.
//
// Every code here is original to this library. It is written so that one
// library can serve a highway survey, a boundary or public land retracement,
// a subdivision, a land title survey, a site plan, a stream or wetland
// survey and a mine. Codes are capital letters only: digits after a code
// number its lines (EP1, EP2), so no code ends in one.

import type { AttrSrc, CategorySrc, ControlSrc, FeatureKind, FeatureSrc, LayerSrc, SurfaceChoice } from './model.ts';

export const NAME = 'OpenFeatureLibrary';
export const VERSION = '1.0';
export const DATE = '2026-12-24T12:00:00';
export const DESCRIPTION = `${NAME} ${VERSION}. Free to use, change and share under the Apache License 2.0. openfieldview.org/docs/feature-library`;

// ---------------------------------------------------------------- attributes

const list = (name: string, about: string, items: string[], pick?: number, required = false): AttrSrc => ({ type: 'list', name, about, items, pick, required });
const text = (name: string, about: string, max = 60, required = false): AttrSrc => ({ type: 'text', name, about, max, required });
const num = (name: string, about: string, decimals = 2, min = 0, max = 9999): AttrSrc => ({ type: 'number', name, about, decimals, min, max });
const count = (name: string, about: string, max = 999): AttrSrc => ({ type: 'count', name, about, max });
const photo = (name: string, about: string): AttrSrc => ({ type: 'photo', name, about });

export const SURFACES: SurfaceChoice[] = ['Ground', 'Ground under', 'Deck', 'Soffit', 'None'];

/**
 * The surface a shot is on. Each code comes with the one its feature normally
 * sits on, so nobody is asked: a required attribute that has a default is
 * stored without a prompt. The crew changes it only for the odd shot.
 */
export const surfaceAttr = (pick: SurfaceChoice): AttrSrc =>
  list(
    'Surface',
    'Already set to where this feature normally sits. Change it only for the odd shot. Ground builds the terrain model. Ground under is beneath a structure, Deck is on top of one, Soffit is its underside.',
    SURFACES,
    SURFACES.indexOf(pick),
    true,
  );

/** There to be filled in at any shot, after the feature's own attributes. */
export const NOTES: AttrSrc[] = [text('Note', 'Anything worth writing down about this shot', 120), photo('Photo', 'A photo of the feature or its surroundings')];

/** Already Yes. Stored without a prompt, like Surface. */
export const USE_ELEVATION: AttrSrc = list('Use elevation', 'Already Yes. Change it to No when the elevation is not good, such as a shot to a point that could not be reached.', ['Yes', 'No'], 0, true);

// Materials and kinds shared by several features.
const PAVING = ['Asphalt', 'Concrete', 'Gravel', 'Dirt', 'Pavers', 'Brick', 'Chip seal', 'Aggregate base', 'Decomposed granite', 'Wood', 'Other'];
/** Paving that is neither asphalt nor concrete. Those two have codes of their own. */
const OTHER_PAVING = PAVING.filter((m) => m !== 'Asphalt' && m !== 'Concrete');
const GROUND = ['Dirt', 'Grass', 'Gravel', 'Rock', 'Sand', 'Aggregate base', 'Decomposed granite', 'Mulch', 'Mud', 'Other'];
const LINING = ['Earth', 'Grass', 'Concrete', 'Asphalt', 'Rock', 'Grouted rock', 'Sacked concrete', 'Shotcrete', 'Wire and rock', 'Metal', 'Other'];
const PIPE = ['Reinforced concrete', 'Corrugated metal', 'Corrugated plastic', 'PVC', 'Clay', 'Ductile iron', 'Cast iron', 'Steel', 'Copper', 'Asbestos cement', 'Brick', 'Wood', 'Unknown', 'Other'];
const PIPE_SHAPE = ['Round', 'Box', 'Arch', 'Elliptical', 'Open bottom', 'Other'];
const WALL_MATERIAL = ['Concrete', 'Block', 'Brick', 'Stone', 'Timber', 'Steel', 'Wire and rock', 'Sacked concrete', 'Other'];
const POST_MATERIAL = ['Wood', 'Steel', 'Concrete', 'Plastic', 'Fiberglass', 'Stone', 'Other'];
const CONDITION = ['Good', 'Fair', 'Poor', 'Damaged', 'Abandoned', 'Under construction'];
const UTILITY = ['Electric', 'Gas', 'Fuel or oil', 'Communication', 'Fiber optic', 'Cable TV', 'Water', 'Reclaimed water', 'Irrigation', 'Sewer', 'Storm drain', 'Steam or heat', 'Traffic signal', 'Street lighting', 'Unknown', 'Other'];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const BANK = ['Left', 'Right'];
const BED = ['Bedrock', 'Boulder', 'Cobble', 'Gravel', 'Sand', 'Silt or clay', 'Organic', 'Concrete', 'Riprap'];
const WATER_BODY = ['Stream', 'River', 'Lake', 'Pond', 'Reservoir', 'Canal', 'Ditch', 'Marsh', 'Bay or ocean', 'Basin', 'Pool', 'Other'];
const COVER = ['Grass', 'Lawn', 'Brush', 'Chaparral', 'Woodland', 'Forest', 'Riparian', 'Marsh', 'Crop', 'Orchard', 'Vineyard', 'Pasture', 'Landscaping', 'Ground cover', 'Bare', 'Other'];

const material = (items: string[], pick?: number) => list('Material', 'What it is made of', items, pick);
const size = (about = 'Size with its unit, such as 24 in or 3 x 5 ft') => text('Size', about, 40);
const height = (about = 'Height above the ground, in job units') => num('Height', about, 2, 0, 999);
const width = (about = 'Width, in job units') => num('Width', about, 2, 0, 999);
const diameter = (about = 'Diameter in inches (millimeters on a metric job)') => num('Diameter', about, 1, 0, 9999);
const condition = list('Condition', 'The state it is in', CONDITION);
const ident = (name: string, about: string) => text(name, about, 40);
const owner = text('Owner', 'Who owns or runs it, as marked', 60);
const utility = (pick?: number) => list('Utility', 'The utility it belongs to', UTILITY, pick);
const shot = (items: string[], pick = 0) => list('Shot at', 'The part of the feature the shot is on', items, pick);
const bank = list('Bank', 'Left or right, looking downstream', BANK);

// Monuments and corners. The lists follow what a record of survey, a corner
// record and federal field notes each have to say about a monument.
const CORNER = list(
  'Corner',
  'What the monument marks',
  [
    'Property corner',
    'Lot corner',
    'Block corner',
    'Tract or subdivision boundary',
    'Right of way',
    'Centerline',
    'Centerline intersection',
    'Curve point',
    'Angle point',
    'Point on line',
    'Easement',
    'Township corner',
    'Section corner',
    'Quarter corner',
    'Center quarter corner',
    'Sixteenth corner',
    'Closing corner',
    'Standard corner',
    'Meander corner',
    'Witness corner',
    'Witness point',
    'Mile corner',
    'Location monument',
    'Mineral survey corner',
    'Tract corner (federal)',
    'Homestead entry corner',
    'Grant or rancho corner',
    'Reservation or park boundary',
    'State or county boundary',
    'City boundary',
    'Other',
  ],
);
const CORNER_ID = text('Corner ID', 'Which corner, such as NE cor Sec 12 T2N R3E MDM, or Lot 4 Blk B', 80);
const MONUMENT = (required: boolean) =>
  list(
    'Monument',
    'What the monument is',
    [
      'Iron pipe',
      'Rebar',
      'Iron rod',
      'Iron pipe with cap',
      'Rebar with cap',
      'Iron post with brass cap',
      'Stainless post with brass cap',
      'Aluminum post with cap',
      'Brass disk',
      'Aluminum disk',
      'Brass tablet in rock',
      'Concrete monument',
      'Monument in well',
      'Nail and tag',
      'Nail and washer',
      'Mag nail',
      'Spike',
      'Lead and tack',
      'Lead and tag',
      'Chiseled cross',
      'Drill hole',
      'Marked stone',
      'Stone mound',
      'Wood post',
      'Wood hub',
      'Tree',
      'Axle or scrap iron',
      'Fence post',
      'Other',
    ],
    undefined,
    required,
  );
const MON_SIZE = text('Size', 'Size, such as 3/4 in, or 2.5 in post with 3.25 in cap', 40);
const MARKING = (required: boolean) =>
  text('Marking', 'Tag, stamping or marks exactly as they read, such as LS 5432, or notches and grooves on a stone. Write none or illegible when so.', 120, required);
const SETTING = list('Set in', 'What the monument sits in', ['Ground', 'Monument well', 'Pavement', 'Concrete', 'Curb', 'Sidewalk', 'Rock', 'Wall', 'Structure', 'Fence line', 'Tree root', 'Other']);
const MON_HEIGHT = num('Height', 'Top of the monument above the ground (+) or below it (-), in job units', 2, -99, 99);
const MON_CONDITION = list('Condition', 'The state it was found in', ['Good', 'Leaning', 'Bent', 'Loose', 'Disturbed', 'Broken', 'Buried', 'Remains only', 'Removed after tie']);
const ORIGIN = list('Origin', 'Who set it, as far as can be told', ['Original government survey', 'Federal resurvey', 'County surveyor', 'Licensed surveyor of record', 'Agency', 'Unknown surveyor', 'Landowner', 'Unknown']);
const RECORD = text('Record', 'The map, plat or notes that call for it, such as 123 PM 45, or GLO 1872', 80);
const PHOTOS = [photo('Photo 2', 'A second photo, such as the stamping up close'), photo('Photo 3', 'A third photo, such as the setting from a distance')];

const QUALITY = list('Quality level', 'How well the position is known, by the ASCE 38 quality levels', ['A: exposed and measured', 'B: located by equipment', 'C: from surveyed surface features', 'D: from records or recollection']);
const LOCATED = list('Located by', 'How the line was found', ['Paint mark', 'Flag or whisker', 'Own locator', 'Exposed in trench', 'Test hole', 'Surface features', 'Record drawing', 'Tracer wire', 'Other']);
const DEPTH = num('Depth', 'Depth to the top of the line, in job units', 2, 0, 999);
const BURIED = [QUALITY, LOCATED, size(), material(PIPE), DEPTH, owner];

// Trees.
const SPECIES = text('Species', 'Species or common name', 60);
const TRUNK = num('Trunk', 'Trunk diameter at breast height, in inches (centimeters on a metric job)', 1, 0, 999);
const CANOPY = num('Canopy', 'Canopy diameter, in job units', 1, 0, 999);
const TREE = [
  SPECIES,
  TRUNK,
  CANOPY,
  count('Stems', 'Number of trunks', 99),
  ident('Tag', 'Number on the tree tag'),
  height('Height of the tree, in job units'),
  list('Health', 'How the tree looks', ['Good', 'Fair', 'Poor', 'Dead']),
  list('Protected', 'Whether a local rule protects it', ['Unknown', 'Yes', 'No'], 0),
];

// ---------------------------------------------------------------- categories and layers

export const CATEGORIES: CategorySrc[] = [
  { name: 'Control', about: 'Control points, benchmarks, targets and check shots.' },
  { name: 'Boundary', about: 'Monuments found and set, corner accessories, public land survey evidence, occupation, and boundary, right of way and easement lines.' },
  { name: 'Terrain', about: 'Ground shots and breaklines that shape the surface.' },
  { name: 'Roadway', about: 'Pavement, curb, walks, striping, barriers, signs, signals and rail.' },
  { name: 'Structures', about: 'Bridges, walls, buildings and what is attached to them.' },
  { name: 'Site', about: 'Fences, gates, furnishings and the rest of a site plan.' },
  { name: 'Drainage', about: 'Ditches, inlets, pipes, culverts, basins and erosion control.' },
  { name: 'Water', about: 'Streams, banks, high water, wetlands, shores and tides.' },
  { name: 'Utilities', about: 'Utility lines, poles, valves, meters, vaults and locate marks.' },
  { name: 'Vegetation', about: 'Trees, driplines and the edges of plant cover.' },
  { name: 'Mining', about: 'Pits, stockpiles, drill holes, mining claims and underground workings.' },
  { name: 'Environment', about: 'Sensitive areas, borings, wells, monitoring points and cultural resources.' },
  { name: 'Construction', about: 'Stakes set, as-built shots, grade checks and quantities.' },
  { name: 'General', about: 'Notes, photo points and anything the other codes leave out.' },
];

const layer = (category: string, name: string, color: string): LayerSrc => ({ name, color, category });

export const LAYERS: LayerSrc[] = [
  layer('Control', 'Control', 'E53935'),
  layer('Boundary', 'Boundary Monuments', 'FF3D00'),
  layer('Boundary', 'Boundary Evidence', 'FF8A65'),
  layer('Boundary', 'Boundary Lines', 'FFAB00'),
  layer('Boundary', 'Right of Way', 'FF6D00'),
  layer('Boundary', 'Easements', 'D4A017'),
  layer('Boundary', 'Public Land Survey', 'F4511E'),
  layer('Terrain', 'Ground', 'A1887F'),
  layer('Terrain', 'Breaklines', '8D6E63'),
  layer('Terrain', 'Rock', '90A4AE'),
  layer('Roadway', 'Asphalt', 'B0BEC5'),
  layer('Roadway', 'Concrete', '4DD0E1'),
  layer('Roadway', 'Pavement', 'BCAAA4'),
  layer('Roadway', 'Curb and Walk', 'CFD8DC'),
  layer('Roadway', 'Striping', 'FDD835'),
  layer('Roadway', 'Barriers', 'FF7043'),
  layer('Roadway', 'Signs', '26C6DA'),
  layer('Roadway', 'Signals and Lighting', 'FFCA28'),
  layer('Roadway', 'Rail', '78909C'),
  layer('Structures', 'Bridges', '9575CD'),
  layer('Structures', 'Walls', '9E9E9E'),
  layer('Structures', 'Buildings', 'EC407A'),
  layer('Site', 'Site Features', 'BDBDBD'),
  layer('Site', 'Fences and Gates', 'C0A16B'),
  layer('Drainage', 'Storm Drain', '26A69A'),
  layer('Drainage', 'Open Drainage', '00ACC1'),
  layer('Drainage', 'Erosion Control', '9CCC65'),
  layer('Water', 'Water', '1E88E5'),
  layer('Water', 'Stream Channel', '42A5F5'),
  layer('Water', 'Wetlands', '00BFA5'),
  layer('Water', 'Shore and Tide', '5C6BC0'),
  layer('Utilities', 'Utility Electric', 'F44336'),
  layer('Utilities', 'Utility Gas and Fuel', 'FFEB3B'),
  layer('Utilities', 'Utility Communication', 'FF9800'),
  layer('Utilities', 'Utility Water', '2196F3'),
  layer('Utilities', 'Utility Sewer', '4CAF50'),
  layer('Utilities', 'Utility Reclaimed', 'AB47BC'),
  layer('Utilities', 'Utility Other', '9E9E9E'),
  layer('Utilities', 'Utility Locating', 'F8BBD0'),
  layer('Vegetation', 'Trees', '43A047'),
  layer('Vegetation', 'Vegetation', '7CB342'),
  layer('Mining', 'Mine Surface', 'FFB300'),
  layer('Mining', 'Mine Underground', 'B388FF'),
  layer('Mining', 'Mining Claims', 'BA68C8'),
  layer('Mining', 'Exploration', 'F57C00'),
  layer('Environment', 'Environment', '00C853'),
  layer('Environment', 'Geotechnical', 'BF8F00'),
  layer('Environment', 'Cultural', 'CE93D8'),
  layer('Construction', 'Stakeout', 'FF80AB'),
  layer('General', 'General', '9E9E9E'),
];

/** Where the shots along a line go, apart from the line itself. */
export const LINE_POINTS_LAYER: LayerSrc = { name: 'Line Points', color: '757575', category: 'General' };

// ---------------------------------------------------------------- control codes

const control = (code: string, type: string, name: string, note: string, example: string): ControlSrc => ({ code, type, name, note, example });

export const CONTROLS: ControlSrc[] = [
  control('BL', 'Start', 'Begin line', 'Starts a new line. Every shot after it with the same code joins on, until the line ends.', 'AC BL'),
  control('EL', 'End', 'End line', 'Ends the line at this shot.', 'AC EL'),
  control('CL', 'Close', 'Close line', 'Ends the line and joins it back to its first shot.', 'BLD CL'),
  control('BC', 'StartCurve', 'Begin smooth curve', 'From this shot the line bends smoothly through each shot.', 'TC BC'),
  control('EC', 'EndCurve', 'End smooth curve', 'The smooth curve ends at this shot and the line goes straight again.', 'TC EC'),
  control('BA', 'StartArc', 'Begin tangent arc', 'An arc starts here, leaving in the direction the line arrived.', 'TC BA'),
  control('EA', 'EndArc', 'End tangent arc', 'The tangent arc ends at this shot.', 'TC EA'),
  control('BN', 'NewArc', 'Begin arc', 'An arc through three shots starts here: this shot, one on the arc, and its end.', 'TC BN'),
  control('EN', 'EndOnArc', 'End arc', 'The three shot arc ends at this shot.', 'TC EN'),
  control('JP', 'JoinToPoint', 'Join to point', 'Draws a line from this shot to the point named after it.', 'FNC JP 1042'),
  control('NJ', 'NoJoin', 'No join', 'Keeps this shot out of the line, though it has the line code.', 'AC NJ'),
  control('R3', 'StartRectangle', 'Rectangle from 3 shots', 'Three shots make a rectangle: two along one side, the third on the far side.', 'INB R3'),
  control('C3', 'StartCircleEdge', 'Circle from 3 shots', 'Three shots on the rim make a circle.', 'TNK C3'),
  control('C2', 'StartCircleCenter', 'Circle from center', 'One shot at the center makes a circle of the radius typed after it.', 'TNK C2 4.5'),
  control('HO', 'HorizontalOffset', 'Horizontal offset', 'Draws a copy of the line to the side, by the distance typed after it.', 'TC HO 0.5'),
  control('VO', 'VerticalOffset', 'Vertical offset', 'Raises or lowers the offset copy by the distance typed after it.', 'TC HO 0.5 VO -0.5'),
];

// ---------------------------------------------------------------- features

const FEATURES_LIST: FeatureSrc[] = [];
const add = (kind: FeatureKind, code: string, name: string, layerName: string, style: string, surface: SurfaceChoice, attrs: AttrSrc[], note: string, extra: Partial<FeatureSrc> = {}) => {
  FEATURES_LIST.push({ code, kind, name, layer: layerName, style, scale: 1, size: 0.08, surface, attrs, note, ...extra });
};
const pt = (code: string, name: string, layerName: string, symbol: string, surface: SurfaceChoice, attrs: AttrSrc[], note: string, size = 0.08) =>
  add('point', code, name, layerName, symbol, surface, attrs, note, { size });
const ln = (code: string, name: string, layerName: string, style: string, surface: SurfaceChoice, attrs: AttrSrc[], note: string, scale = 1) =>
  add('line', code, name, layerName, style, surface, attrs, note, { scale });
const ar = (code: string, name: string, layerName: string, surface: SurfaceChoice, attrs: AttrSrc[], note: string, style = 'Solid') =>
  add('area', code, name, layerName, style, surface, attrs, note);

const G: SurfaceChoice = 'Ground';
const N: SurfaceChoice = 'None';
const BIG = 0.1;
const SMALL = 0.05;
/** Lettered utility lines are drawn twice the size so the letters can be read. */
const LETTERED = 2;

// ---- Control
{
  const L = 'Control';
  const MARK = list('Mark', 'What marks the point', ['Mag nail', 'Nail and washer', 'Rebar and cap', 'Iron pipe', 'Brass disk', 'Aluminum disk', 'Hub and tack', 'Spike', 'Chiseled cross', 'Drill hole', 'Paint mark', 'Scribed mark', 'Other']);
  const STAMP = text('Stamping', 'Stamping or tag, exactly as it reads', 80);
  const AGENCY = text('Agency', 'Who set or publishes it, such as NGS or the county', 40);
  const DESIG = ident('Designation', 'Its published name or ID');
  pt('CP', 'Control point', L, 'Control point', N, [MARK, STAMP, AGENCY, DESIG, SETTING, MON_CONDITION, PHOTOS[0]], 'A point the survey is controlled from. Shoot the center of the mark.', BIG);
  pt('BM', 'Benchmark', L, 'Benchmark', N, [MARK, STAMP, AGENCY, DESIG, text('Published elev', 'Published elevation and its datum', 40), SETTING, MON_CONDITION, PHOTOS[0]], 'A mark with a known elevation. Shoot the high point of the mark.', BIG);
  pt('TBM', 'Temporary benchmark', L, 'Temporary benchmark', N, [MARK, text('Described', 'Where it is, so the next crew can find it', 120)], 'A benchmark set for this job only.', BIG);
  pt('TRV', 'Traverse point', L, 'Traverse point', N, [MARK], 'An instrument station that is not kept as project control.', BIG);
  pt('GCP', 'Aerial target', L, 'Ground target', N, [list('Target', 'What the target is', ['Painted cross', 'Painted chevron', 'Fabric panel', 'Checkerboard', 'Coded target', 'Natural feature', 'Other']), ident('Target ID', 'Number or name of the target')], 'A target for drone, aerial or mobile mapping. Shoot its center.', BIG);
  pt('CKP', 'Accuracy check point', L, 'Check shot', N, [list('On', 'The kind of surface it is on', ['Pavement', 'Bare ground', 'Grass', 'Brush', 'Under trees', 'Structure'])], 'An independent shot used only to test a surface or map. It never goes in the surface it tests.');
  pt('CHK', 'Check shot', L, 'Check shot', N, [ident('Checks', 'The point this shot checks')], 'A second shot on a known point, to prove the setup.');
  pt('SCT', 'Scan target', L, 'Scan target', N, [list('Target', 'What the target is', ['Sphere', 'Checkerboard', 'Reflective sheet', 'Prism', 'Other']), ident('Target ID', 'Number or name of the target')], 'A target that ties laser scans together.');
  pt('AZM', 'Azimuth mark', L, 'Azimuth mark', N, [MARK, text('Described', 'What it is and where', 120)], 'A far mark used to orient the instrument.');
  pt('TPT', 'Level turning point', L, 'Turning point', N, [], 'A turning point in a level run, shot for its position.');
}

// ---- Boundary: monuments
{
  const L = 'Boundary Monuments';
  pt(
    'FND',
    'Found monument',
    L,
    'Found monument',
    N,
    [MONUMENT(true), MON_SIZE, MARKING(false), SETTING, MON_HEIGHT, MON_CONDITION, ORIGIN, CORNER, CORNER_ID, RECORD, ...PHOTOS],
    'A monument found in place. Shoot its center and record its kind, size and marks as they are, not as the record says.',
    BIG,
  );
  pt(
    'SET',
    'Set monument',
    L,
    'Set monument',
    N,
    [
      list('Action', 'What was done', ['Set new', 'Reset', 'Replaced', 'Rehabilitated', 'Remonumented'], 0, true),
      MONUMENT(true),
      MON_SIZE,
      MARKING(true),
      SETTING,
      MON_HEIGHT,
      CORNER,
      CORNER_ID,
      list('Position from', 'How the position was fixed', ['Original monument', 'Accessories', 'Record measurements', 'Single proportion', 'Double proportion', 'One point control', 'Two point control', 'Grant boundary adjustment', 'Irregular boundary adjustment', 'Intersection', 'Midpoint', 'Stakeout of computed point', 'Other']),
      RECORD,
      ...PHOTOS,
    ],
    'A monument set, reset or replaced on this survey. The marking is required: a set monument carries its surveyor’s license or agency tag.',
    BIG,
  );
  pt(
    'SNF',
    'Searched, not found',
    L,
    'Searched not found',
    N,
    [CORNER, CORNER_ID, list('Search', 'How the search was made', ['Looked', 'Probed', 'Metal detector', 'Dug', 'Dug and metal detector']), num('Dug to', 'Depth dug, in job units', 1, 0, 99), text('Found instead', 'What was at the spot, such as new pavement or a utility trench', 120), RECORD],
    'Where a monument was searched for and not found. Shoot the spot searched.',
    BIG,
  );
  pt(
    'CALC',
    'Corner position, nothing set',
    L,
    'Calculated position',
    N,
    [CORNER, CORNER_ID, list('Why', 'Why no monument is there', ['Falls in water', 'Falls in a structure', 'Falls in pavement left undisturbed', 'Cannot be reached', 'Not safe', 'No right of entry', 'Witness set instead', 'Not required', 'Other'])],
    'A corner position visited or staked where nothing was found and nothing was set.',
    BIG,
  );
}

// ---- Boundary: evidence
{
  const L = 'Boundary Evidence';
  const CALL = text('Record call', 'Bearing and distance to the corner from the record, such as N 40 W 23 lks', 80);
  pt(
    'BRT',
    'Bearing tree',
    L,
    'Bearing tree',
    N,
    [SPECIES, TRUNK, text('Marks', 'Scribing or tag as it reads, such as T2N R3E S12 BT', 80), list('Evidence', 'What is left of it', ['Open blaze', 'Healed blaze', 'Bark scribe', 'Tagged', 'Standing, no marks seen', 'Down', 'Stump', 'Stump hole', 'New, marked on this survey']), CORNER_ID, CALL, ...PHOTOS],
    'A tree marked to witness a corner. Shoot the side facing the corner at the root crown, where the record measured to.',
  );
  pt(
    'ACC',
    'Corner accessory',
    L,
    'Corner accessory',
    N,
    [list('Accessory', 'What it is', ['Bearing object', 'Mound of stone', 'Pit', 'Memorial or deposit', 'Magnet', 'Witness post', 'Fence post', 'Rock cross', 'Guard post', 'Buried original monument', 'Other'], undefined, true), text('Marks', 'Marks on it, as they read', 80), CORNER_ID, CALL, MON_CONDITION, PHOTOS[0]],
    'Anything besides a tree that witnesses a corner: a marked rock, a mound, a pit, a memorial beneath the monument.',
  );
  pt('RFM', 'Reference monument', L, 'Reference monument', N, [MONUMENT(false), MON_SIZE, MARKING(false), CORNER_ID, CALL, PHOTOS[0]], 'A monument set near a corner that cannot itself be marked or is about to be disturbed, with a measured tie to it.', BIG);
  pt('TIE', 'Tie point', L, 'Tie point', N, [list('Tie', 'What the tie is', ['Nail and tag', 'Nail and washer', 'Lead and tack', 'Chiseled cross', 'Punch mark', 'Scribed line', 'Paint mark', 'Other']), MARKING(false), CORNER_ID, num('Distance', 'Measured distance to the monument, in job units', 2, 0, 999)], 'A mark that references a monument so it can be put back, such as the four ties around a street monument.');
  pt('LTR', 'Line tree', L, 'Line tree', N, [SPECIES, TRUNK, list('Marks', 'How it is marked', ['Blazed', 'Hacked', 'Blazed and hacked', 'Painted', 'Tagged', 'None seen'])], 'A tree a surveyed line passes through, marked on the sides the line enters and leaves.');
  pt('BPS', 'Boundary sign or post', L, 'Boundary post', N, [list('Marker', 'What it is', ['Boundary sign', 'Fiberglass marker post', 'Steel post', 'Wood post', 'Painted tree', 'Blazed tree', 'Painted rock', 'Other']), text('Agency', 'Whose boundary it posts', 40), text('Reads', 'What it says', 80)], 'A sign, post or painted tree that posts a boundary on the ground.');
  pt(
    'TCL',
    'Line call',
    L,
    'Line call',
    G,
    [list('Crossing', 'What the line meets here', ['Stream', 'Dry wash', 'Ridge or spur', 'Draw', 'Top of descent', 'Foot of descent', 'Road', 'Trail', 'Fence', 'Power line', 'Pipeline', 'Ditch or canal', 'Railroad', 'Edge of timber', 'Edge of field', 'Cliff or rim', 'Shore', 'Marsh', 'Building', 'Claim line', 'Other'], undefined, true), text('Bears', 'The course it runs, such as N 20 W, or NE and SW', 40), width('Its width, in job units')],
    'A feature a surveyed line crosses, shot on the line, the way field notes call out the country along it.',
    SMALL,
  );
  ln(
    'OCC',
    'Line of occupation',
    L,
    'Occupation',
    N,
    [list('Evidence', 'What shows the use', ['Cultivation edge', 'Mowed edge', 'Landscaping edge', 'Worn path', 'Old fence remains', 'Tree row', 'Rock row', 'Ditch', 'Storage or use area', 'Grazing limit', 'Other']), text('Age', 'How long it looks to have been there', 40)],
    'The edge of where someone uses the land, where no fence or wall marks it.',
  );
  pt(
    'ENC',
    'Encroachment',
    L,
    'Encroachment',
    N,
    [list('What', 'What crosses the line', ['Building', 'Eave or overhang', 'Fence', 'Wall', 'Driveway', 'Paving', 'Landscaping', 'Utility', 'Sign', 'Shed', 'Cultivation', 'Timber cutting', 'Road', 'Mining', 'Other'], undefined, true), list('Onto', 'What it crosses onto', ['Subject property', 'Adjoining property', 'Right of way', 'Easement', 'Public land']), num('Distance', 'How far it crosses, in job units', 2, 0, 999)],
    'The far point of something that crosses a boundary, a right of way or an easement.',
  );
  ln('ENCR', 'Encroaching improvement', L, 'Encroachment', N, [text('What', 'What it is', 60)], 'The outline of an improvement that crosses a boundary.');
  pt('ACS', 'Access point', L, 'Access point', G, [list('Access', 'The kind of access', ['Driveway', 'Curb cut', 'Gate', 'Road approach', 'Path', 'Shared driveway', 'Crossing by others', 'None visible']), text('To', 'The street or parcel it reaches', 60)], 'Where a parcel is entered from a street, or where others visibly cross it.');
  pt('RWK', 'Recent work', L, 'Recent work', N, [list('Work', 'What was seen', ['Earth moving', 'Building construction', 'Building addition', 'Street or sidewalk work', 'Utility trench', 'Demolition', 'Fill placed', 'Other'], undefined, true)], 'Evidence of recent earth moving or construction, as a land title survey has to report.');
}

// ---- Boundary: lines
{
  const none: AttrSrc[] = [];
  ln('BDY', 'Property boundary', 'Boundary Lines', 'Property line', N, [RECORD], 'A boundary line between monuments.');
  ln('LOTL', 'Lot line', 'Boundary Lines', 'Lot line', N, none, 'A lot line inside a subdivision.');
  ln('TRB', 'Tract or subdivision boundary', 'Boundary Lines', 'Tract boundary', N, [RECORD], 'The outside boundary of a tract or subdivision map.');
  ln('CLN', 'Centerline', 'Boundary Lines', 'Centerline', N, [list('Line', 'Which line it is', ['Right of way centerline', 'Monument line', 'Construction centerline', 'Baseline', 'Record centerline'])], 'The centerline or monument line of a street, between its monuments.');
  ln('TIEL', 'Tie line', 'Boundary Lines', 'Tie line', N, none, 'A measured tie between two monuments that is not itself a boundary.');
  ln('SBK', 'Setback line', 'Boundary Lines', 'Setback', N, [text('Rule', 'The setback and where it comes from', 60)], 'A building setback line.');
  ln('JUR', 'Jurisdiction line', 'Boundary Lines', 'Jurisdiction line', N, [text('Between', 'What it divides, such as city and county', 60)], 'A city, county, district or agency boundary.');
  ln('ROW', 'Right of way line', 'Right of Way', 'Right of way', N, [list('Kind', 'Whose right of way', ['Street', 'State highway', 'Railroad', 'Utility', 'Access control', 'Private road', 'Canal or levee', 'Other']), RECORD], 'The edge of a right of way.');
  ln('ESM', 'Easement line', 'Easements', 'Easement', N, [list('Purpose', 'What the easement is for', ['Utility', 'Access', 'Drainage', 'Slope', 'Sewer', 'Water', 'Storm drain', 'Pipeline', 'Power line', 'Conservation', 'Public trail', 'Temporary construction', 'Other']), RECORD], 'The edge of an easement.');
  ar('ESMA', 'Easement area', 'Easements', N, [text('Purpose', 'What the easement is for', 60), RECORD], 'The whole of an easement, as a filled area.', 'Easement');
  ln('SECL', 'Section line', 'Public Land Survey', 'Section line', N, [list('Line', 'Which line it is', ['Township line', 'Range line', 'Section line', 'Quarter section line', 'Sixteenth line', 'Standard parallel', 'Guide meridian', 'Tract line', 'Lot line', 'Reservation boundary', 'Other'])], 'A line of the public land survey, between its corners.');
  ln('GRT', 'Grant or rancho line', 'Public Land Survey', 'Grant line', N, [text('Grant', 'Name of the grant or rancho', 60)], 'The boundary of a land grant or rancho.');
  ln('MEA', 'Meander line', 'Public Land Survey', 'Meander line', N, [list('Along', 'What it follows', ['Right bank', 'Left bank', 'Lake shore', 'Island', 'Tidal shore']), RECORD], 'A meander line run along a water body, between its meander corners.');
  ln('MDL', 'Median line', 'Public Land Survey', 'Dash two dot', N, none, 'The middle of a stream or lake, used to divide the bed among the owners along it.');
  ln('OBK', 'Former bank or channel', 'Public Land Survey', 'Former bank', G, [list('Kind', 'What it is', ['Former bank', 'Abandoned channel', 'Avulsion scar', 'Accretion edge', 'Erosion scarp', 'Relicted shore', 'Old high water line'])], 'Where a bank or channel used to be, for working out how a water boundary has moved.');
}

// ---- Terrain
{
  const KIND = list('Ground', 'What the ground is', GROUND);
  pt('GND', 'Ground shot', 'Ground', 'Spot shot', G, [KIND], 'A shot on the ground that is not on a line.', SMALL);
  pt('XS', 'Cross section shot', 'Ground', 'Spot shot', G, [ident('Section', 'The section or station it belongs to'), KIND], 'A ground shot taken along a cross section.', SMALL);
  pt('HPT', 'High point', 'Ground', 'High point', G, [], 'The top of a rise.', SMALL);
  pt('LPT', 'Low point', 'Ground', 'Low point', G, [], 'The bottom of a hollow.', SMALL);
  ln('BRK', 'Breakline', 'Breaklines', 'Solid', G, [list('Break', 'The kind of break', ['Grade break', 'Flowline', 'Crown', 'Other'], 0), KIND], 'Any line where the slope of the ground changes.');
  ln('TOP', 'Top of slope', 'Breaklines', 'Top of slope', G, [KIND], 'The top of a cut, fill or bank. The ticks point downhill when the low side is on the right.');
  ln('TOE', 'Toe of slope', 'Breaklines', 'Toe of slope', G, [KIND], 'The bottom of a cut, fill or bank.');
  ln('RDG', 'Ridge line', 'Breaklines', 'Ridge', G, [], 'Along the top of a ridge.');
  ln('DRW', 'Draw', 'Breaklines', 'Valley', G, [], 'Along the bottom of a natural draw or swale.');
  ln('BRM', 'Berm', 'Breaklines', 'Berm', G, [shot(['Top', 'Toe'])], 'A berm or small levee.');
  ln('DEP', 'Depression', 'Breaklines', 'Depression', G, [list('Kind', 'What it is', ['Depression', 'Sinkhole', 'Pit', 'Borrow area'])], 'The rim of a closed depression. The ticks point in when the low side is on the left.');
  ln('GLY', 'Gully', 'Breaklines', 'Gully', G, [shot(['Edge', 'Bottom'])], 'An erosion gully or rill.');
  ln('CLF', 'Cliff or bluff edge', 'Rock', 'Cliff', G, [list('Kind', 'What it is', ['Cliff', 'Coastal bluff', 'Rim', 'Escarpment', 'Rock cut'])], 'The top edge of a cliff or bluff. Keep the drop on the right.');
  ln('RKO', 'Rock outcrop', 'Rock', 'Rock edge', G, [], 'The edge of exposed rock.');
  pt('BDR', 'Boulder', 'Rock', 'Boulder', N, [size('Rough size across, with its unit')], 'A boulder. Shoot the top or the center.');
  ln('SLIM', 'Surface limit', 'Ground', 'Surface limit', N, [], 'The outer edge of the area the surface should cover.');
  ar('VOID', 'Surface void', 'Ground', N, [list('Why', 'Why there is no surface here', ['Building', 'Water', 'Dense vegetation', 'No access', 'Under construction', 'Not surveyed'])], 'An area to leave out of the surface.', 'Surface limit');
}

// ---- Roadway: pavement. Asphalt and concrete each have codes and a layer of
// their own, so the material is in the code and where one meets the other is
// a line on the map. It is never left to an attribute.
{
  const PART = list('Part', 'What the paving is', ['Traveled way', 'Shoulder', 'Ramp or connector', 'Median', 'Driveway', 'Parking', 'Path', 'Patch', 'Other']);
  const BREAK = list('Break', 'The kind of break', ['Grade break', 'Flowline', 'Lane line', 'Conform', 'Other'], 0);

  const A = 'Asphalt';
  ln('AC', 'Asphalt edge', A, 'Solid', G, [PART], 'The edge of asphalt: a road, shoulder, driveway or lot. Where asphalt meets concrete, the line between them is shot once, as AC or as PCC.');
  ln('ACB', 'Asphalt breakline', A, 'Dash', G, [BREAK], 'A grade break or flowline within asphalt.');
  pt('ACP', 'Asphalt shot', A, 'Spot shot', G, [], 'A shot on asphalt that is not on a line.', SMALL);
  ar('ACA', 'Asphalt area', A, G, [PART], 'An area of asphalt as a whole.');

  const C = 'Concrete';
  ln('PCC', 'Concrete edge', C, 'Concrete edge', G, [PART], 'The edge of concrete paving: a road, shoulder, driveway or lot. Keep the concrete on the right so the marks draw on it.');
  ln('PCB', 'Concrete breakline', C, 'Concrete break', G, [BREAK], 'A grade break or flowline within concrete paving.');
  pt('PCP', 'Concrete shot', C, 'Concrete shot', G, [], 'A shot on concrete paving that is not on a line.', SMALL);
  ar('PCA', 'Concrete area', C, G, [PART], 'An area of concrete paving as a whole.', 'Concrete edge');

  const L = 'Pavement';
  const OTHER = material(OTHER_PAVING);
  ln('EP', 'Edge of pavement, other', L, 'Solid', G, [OTHER], 'The edge of paving that is neither asphalt nor concrete, such as pavers, brick or chip seal. Asphalt is AC and concrete is PCC.');
  ln('PBK', 'Pavement breakline, other', L, 'Dash', G, [list('Break', 'The kind of break', ['Grade break', 'Flowline', 'Other'], 0), OTHER], 'A grade break or flowline within paving that is neither asphalt nor concrete. In asphalt it is ACB and in concrete PCB.');
  pt('PVS', 'Pavement shot, other', L, 'Spot shot', G, [OTHER], 'A shot on paving that is neither asphalt nor concrete and is not on a line. On asphalt it is ACP and on concrete PCP.', SMALL);
  ar('PAVA', 'Paved area, other', L, G, [OTHER, text('Use', 'What it is used for', 60)], 'An area of paving that is neither asphalt nor concrete. Asphalt is ACA and concrete is PCA.');
  ln('ETW', 'Edge of traveled way', L, 'Dash', G, [], 'The edge of the lanes, where it is not the edge of the paving.');
  ln('ES', 'Edge of shoulder', L, 'Long dash', G, [material(['Gravel', 'Aggregate base', 'Dirt', 'Grass'], 0)], 'The outer edge of an unpaved shoulder. A paved shoulder ends at an AC or PCC line.');
  ln('HNG', 'Hinge point', L, 'Dash dot', G, [material(GROUND)], 'Where the shoulder or roadbed breaks over into the side slope.');
  ln('CRN', 'Crown', L, 'Dash dot', G, [], 'The high line of the road.');
  ln('JNT', 'Pavement joint', L, 'Joint', G, [list('Joint', 'What it is', ['Lane joint', 'Sawcut', 'Construction joint', 'Expansion joint', 'Conform line', 'Overlay edge', 'Grind edge', 'Patch edge', 'Trench patch edge']), material(['Asphalt', 'Concrete', 'Other'])], 'A joint, sawcut or the edge of a patch or overlay, within one kind of paving.');
  ln('DWY', 'Driveway edge', L, 'Solid', G, [OTHER, list('Use', 'What it serves', ['Residential', 'Commercial', 'Farm or field', 'Shared', 'Emergency', 'Abandoned'])], 'The edge of a driveway that is neither asphalt nor concrete. An asphalt driveway is AC and a concrete one PCC, with Part set to Driveway.');
  ln('DRD', 'Unpaved road', L, 'Short dash', G, [shot(['Left edge', 'Right edge', 'Centerline']), material(['Gravel', 'Dirt', 'Sand', 'Two track', 'Rock']), list('Use', 'The kind of road', ['Local', 'Ranch or farm', 'Logging', 'Mine', 'Utility access', 'Fire road', 'Other'])], 'A dirt or gravel road.');
  ln('TRAIL', 'Trail or path', L, 'Trail', G, [list('Kind', 'The kind of trail', ['Hiking trail', 'Paved path', 'Bike path', 'Equestrian', 'Cart path', 'Game trail', 'Off road vehicle', 'Other']), material(PAVING), width()], 'The center of a trail or path. Shoot the edges of a wide paved one as AC or PCC, with Part set to Path.');
  ln('RMB', 'Rumble strip', L, 'Rumble strip', G, [], 'The center of a rumble strip.');
  ln('SPB', 'Speed bump', L, 'Solid', G, [], 'The top of a speed bump or hump.');
  ln('WST', 'Wheel stop', L, 'Solid', N, [], 'A parking wheel stop, end to end.');
  ar('PKA', 'Parking area', L, G, [material(PAVING), count('Stalls', 'Marked stalls in all'), count('Accessible', 'Accessible stalls among them')], 'A parking lot or bay as a whole, with its stall count.');
}

// ---- Roadway: curb and walk
{
  const L = 'Curb and Walk';
  const CURB = list('Curb', 'The kind of curb', ['Vertical curb', 'Curb and gutter', 'Rolled curb', 'Mountable curb', 'Median curb', 'Asphalt dike', 'Extruded curb', 'Stone curb', 'Other']);
  ln('TC', 'Top of curb', L, 'Solid', G, [CURB, shot(['Front', 'Back']), num('Top width', 'Width of the top of the curb, in job units', 2, 0, 9)], 'The top of the curb, at its face unless noted.');
  ln('GFL', 'Gutter flowline', L, 'Flowline', G, [CURB, num('Curb height', 'Height of the curb face above the flowline, in job units', 2, 0, 9)], 'The flowline at the foot of the curb.');
  ln('LIP', 'Lip of gutter', L, 'Solid', G, [], 'Where the gutter pan meets the pavement.');
  ln('BOC', 'Back of curb', L, 'Solid', G, [CURB], 'The back of the curb at the ground.');
  ln('DIKE', 'Dike', L, 'Solid', G, [shot(['Top', 'Flowline', 'Back']), material(['Asphalt', 'Concrete', 'Other'], 0), height('Height of the dike above the pavement, in job units'), width()], 'An asphalt or concrete dike along the road edge.');
  ln('SW', 'Sidewalk edge', L, 'Solid', G, [material(PAVING, 1), shot(['Front', 'Back', 'Side'])], 'The edge of a sidewalk.');
  ln('RAMP', 'Curb ramp', L, 'Solid', G, [list('Ramp', 'The kind of ramp', ['Perpendicular', 'Parallel', 'Blended', 'Diagonal', 'Driveway apron', 'Other']), list('Warning surface', 'Whether it has a detectable warning surface', ['Yes', 'No', 'Damaged']), text('Slope', 'Measured running slope and cross slope', 40)], 'The outline of a curb ramp and its landing.');
  ln('DWS', 'Detectable warning surface', L, 'Solid', G, [], 'The outline of the truncated dome panel at a ramp or platform.');
  ln('XGT', 'Cross gutter', L, 'Solid', G, [shot(['Edge', 'Flowline'])], 'A cross gutter or valley gutter.');
  ln('MED', 'Median or island edge', L, 'Solid', G, [list('Kind', 'What it is', ['Raised concrete', 'Asphalt', 'Landscaped', 'Painted', 'Pavers', 'Other'])], 'The edge of a median or traffic island.');
  ln('SLB', 'Slab or pad edge', L, 'Solid', G, [material(PAVING, 1), text('Use', 'What sits on it', 60)], 'The edge of a concrete slab, pad or patio.');
}

// ---- Roadway: striping
{
  const L = 'Striping';
  ln(
    'STR',
    'Stripe',
    L,
    'Stripe',
    G,
    [list('Stripe', 'What the stripe is', ['Centerline', 'Lane line', 'Edge line', 'Bike lane', 'Stop bar', 'Crosswalk', 'Channelizing', 'Turn pocket', 'Parking stall', 'Curb paint', 'Railroad crossing', 'Fire lane', 'Other']), list('Color', 'Its color', ['White', 'Yellow', 'Blue', 'Red', 'Green', 'Other']), list('Pattern', 'Its pattern', ['Solid', 'Broken', 'Double solid', 'Solid and broken', 'Dotted', 'Raised markers']), list('Width', 'How wide it is', ['4 in', '6 in', '8 in', '12 in', '18 in', '24 in', 'Other'])],
    'A painted stripe. Shoot its center.',
  );
  pt('PMK', 'Pavement marking', L, 'Pavement arrow', G, [list('Marking', 'What it is', ['Left arrow', 'Right arrow', 'Through arrow', 'Combined arrow', 'Merge arrow', 'Stop legend', 'Speed legend', 'Other legend', 'Bike symbol', 'Shared lane symbol', 'Accessible symbol', 'Yield triangles', 'Railroad crossing', 'Vehicle charging symbol']), text('Reads', 'What it says', 40)], 'An arrow, word or symbol painted on the pavement. Shoot its base.');
  pt('RPM', 'Raised pavement marker', L, 'Pavement marker', G, [list('Kind', 'The kind of marker', ['Raised reflective', 'Recessed reflective', 'Ceramic dot', 'Hydrant marker', 'Other']), list('Color', 'Its color', ['White', 'Yellow', 'Blue', 'Red', 'Other'])], 'A single raised marker.', SMALL);
  pt('PKC', 'Parking stall count', L, 'Parking count', N, [count('Stalls', 'Stalls in this row or bay'), list('Stall', 'The kind of stall', ['Standard', 'Accessible', 'Van accessible', 'Compact', 'Motorcycle', 'Vehicle charging', 'Loading', 'Reserved', 'Parallel'], 0)], 'One shot in a row of parking that carries its stall count and kind.');
}

// ---- Roadway: barriers, signs, signals, rail
{
  const B = 'Barriers';
  ln('GR', 'Guardrail', B, 'Guardrail', G, [list('Rail', 'The kind of rail', ['W-beam', 'Thrie beam', 'Cable', 'Box beam', 'Timber', 'Steel backed timber', 'Pipe', 'Other']), list('Posts', 'What the posts are', ['Wood', 'Steel', 'Concrete']), shot(['Face of rail', 'Center of post', 'Back of post']), height('Height of the top of the rail above the ground, in job units')], 'Guardrail, shot on the ground at the rail. Keep the posts on the right so they draw on the correct side.');
  pt('GRE', 'Guardrail end', B, 'Guardrail end', N, [list('End', 'How the rail ends', ['Flared terminal', 'Tangent terminal', 'Buried in slope', 'Anchor block', 'Turned down', 'Crash cushion', 'Bridge connection', 'Blunt end'])], 'The end of a run of guardrail.');
  ln('CBR', 'Concrete barrier', B, 'Barrier', G, [list('Barrier', 'The kind of barrier', ['Permanent', 'Temporary', 'Median', 'Transition', 'On a wall']), list('Shape', 'Its shape', ['Safety shape', 'Single slope', 'Vertical']), shot(['Face at base', 'Top center', 'Back at base']), height()], 'Concrete barrier. Shot at its base it is ground. A shot on its top is not: set Surface to None there.');
  ln('CSH', 'Crash cushion', B, 'Crash cushion', N, [text('Kind', 'Make or kind, such as sand barrels', 60)], 'A crash cushion, from its nose to its backup.');
  ln('HRL', 'Handrail', B, 'Handrail', N, [material(['Steel', 'Aluminum', 'Wood', 'Cable', 'Other']), height()], 'A handrail or pedestrian railing.');
  ln('CTG', 'Cattle guard', B, 'Cattle guard', G, [], 'A cattle guard. Three shots with R3 draw its outline.');
  pt('DLN', 'Delineator', B, 'Delineator', N, [list('Kind', 'What it is', ['Delineator', 'Object marker', 'Snow pole', 'Culvert marker', 'Clearance marker', 'Guide post', 'Other'])], 'A roadside delineator or object marker.');
  pt('MKR', 'Route marker', B, 'Route marker', N, [list('Kind', 'What it is', ['Postmile', 'Milepost', 'Station marker', 'Reference marker', 'Call box', 'Historical marker', 'Other']), text('Reads', 'What it says', 60), ident('Asset ID', 'The number on its tag or in the inventory')], 'A postmile, milepost or other marker along a route.');

  const S = 'Signs';
  pt('SGN', 'Sign', S, 'Sign', N, [list('Sign', 'The kind of sign', ['Regulatory', 'Warning', 'Guide', 'Street name', 'Parking', 'Accessible parking', 'Private or commercial', 'Informational', 'Temporary', 'Other']), text('Reads', 'What it says', 80), list('Posts', 'How many posts', ['One', 'Two', 'Three or more', 'On a pole', 'On a structure']), list('Post', 'What the post is', ['Wood', 'Square tube', 'U channel', 'Round pipe', 'Breakaway', 'Other']), text('Faces', 'The way it faces', 20), text('Post size', 'Size of the post with its unit, such as 2 in or 4 x 4 in', 40)], 'A sign on one post, or the center of a small sign.');
  ln('SGL', 'Large sign', S, 'Sign line', N, [list('Kind', 'What it is', ['Two post sign', 'Overhead cantilever', 'Sign bridge', 'Billboard', 'Monument sign', 'Message sign', 'Entrance sign', 'Other']), text('Reads', 'What it says', 80)], 'A sign too big for one shot, from post to post or end to end.');

  const T = 'Signals and Lighting';
  pt('SIG', 'Signal pole', T, 'Signal pole', N, [list('Pole', 'The kind of pole', ['Mast arm', 'Pedestal', 'Strain pole', 'Push button post', 'Flashing beacon', 'Ramp meter', 'Other']), num('Arm', 'Length of the mast arm, in job units', 1, 0, 99), num('Button height', 'Height of the pedestrian button above the walk, in job units', 2, 0, 9), diameter('Diameter of the pole at its base, in inches (millimeters on a metric job)'), ident('Asset ID', 'The number on its tag or in the inventory')], 'A traffic signal pole or pedestrian button post.');
  pt('LUM', 'Light pole', T, 'Light pole', N, [list('Light', 'The kind of light', ['Street light', 'Parking lot light', 'High mast', 'Flood light', 'Pedestrian light', 'Bollard light', 'Wall light', 'Sports light', 'Landscape light', 'Other']), count('Heads', 'Number of lamps', 9), height(), list('Lamp', 'The kind of lamp', ['LED', 'High pressure sodium', 'Metal halide', 'Mercury vapor', 'Fluorescent', 'Unknown']), diameter('Diameter of the pole at its base, in inches (millimeters on a metric job)'), ident('Asset ID', 'The number on its tag or in the inventory')], 'A light pole or fixture.');
  pt('PBX', 'Pull box', T, 'Pull box', N, [utility(), size('Lid size with its unit'), text('Lid reads', 'What the lid says', 40), ident('Asset ID', 'The number on its tag or in the inventory')], 'A pull box or handhole. Shoot the center of the lid.');
  pt('CAB', 'Cabinet', T, 'Cabinet', N, [list('Cabinet', 'What it controls', ['Signal controller', 'Electric service', 'Lighting', 'Traffic monitoring', 'Telephone', 'Cable TV', 'Fiber hub', 'Irrigation controller', 'Railroad', 'Unknown']), ident('Asset ID', 'Number on the cabinet'), size('Length, width and height with their unit')], 'A utility or signal cabinet. Shoot its center, or outline it with UBX.');
  ln('DET', 'Detector loop', T, 'Dash', G, [list('Kind', 'The kind of detector', ['Round loop', 'Square loop', 'Lead in', 'Magnetometer', 'Weigh in motion', 'Other'])], 'A detector cut into the pavement. One shot at the center with C2 draws a round loop.');
  pt('ITS', 'Traffic monitoring device', T, 'Camera', N, [list('Device', 'What it is', ['Camera', 'Detector station', 'Message sign', 'Weather station', 'Advisory radio', 'Ramp meter', 'Weigh in motion', 'Count station', 'Beacon', 'Wireless reader', 'Other']), ident('Asset ID', 'Number on the device')], 'A camera, sensor or other traffic monitoring device.');

  const R = 'Rail';
  ln('RAIL', 'Rail', R, 'Rail', N, [list('Rail', 'Which rail', ['Left', 'Right', 'Guard rail', 'Third rail']), shot(['Top center', 'Gauge side', 'Field side'])], 'The top of one rail.');
  ln('TRK', 'Track centerline', R, 'Track', N, [], 'The center of a track.');
  pt('SWT', 'Switch', R, 'Rail switch', N, [list('Part', 'The part shot', ['Point of switch', 'Frog', 'Switch stand', 'Derail'])], 'A part of a track switch.');
  pt('RXG', 'Crossing device', R, 'Crossing device', N, [list('Device', 'What it is', ['Crossbuck', 'Flashing lights', 'Gate arm', 'Bell', 'Cantilever', 'Signal house', 'Wayside signal', 'Other'])], 'A warning device or signal at a railroad crossing.');
  ln('BLT', 'Ballast edge', R, 'Short dash', G, [shot(['Top', 'Toe'])], 'The shoulder or toe of track ballast.');
  ln('RXS', 'Crossing surface', R, 'Solid', G, [material(['Concrete panel', 'Rubber', 'Timber', 'Asphalt', 'Other'])], 'The edge of the surface that carries a road over the rails.');
  ln('PLF', 'Platform edge', R, 'Solid', N, [height('Height above the top of rail, in job units')], 'The edge of a boarding platform.');
}

// ---- Structures: bridges
{
  const L = 'Bridges';
  const D: SurfaceChoice = 'Deck';
  const S: SurfaceChoice = 'Soffit';
  ln('BDK', 'Bridge deck edge', L, 'Solid', D, [], 'The edge of a bridge deck.');
  pt('BDS', 'Bridge deck shot', L, 'Spot shot', D, [], 'A shot on a bridge deck that is not on a line.', SMALL);
  ln('BJT', 'Bridge joint', L, 'Dash dot', D, [list('Joint', 'What it is', ['Expansion joint', 'Paving notch', 'Begin bridge', 'End bridge', 'Construction joint']), material(['Steel', 'Rubber', 'Concrete', 'Asphalt', 'Other'])], 'A joint across the deck, or the line where the bridge begins or ends.');
  ln('BRL', 'Bridge rail', L, 'Barrier', D, [list('Rail', 'The kind of rail', ['Concrete barrier', 'Steel rail', 'Timber rail', 'Pedestrian rail', 'Combination', 'Fence on rail']), shot(['Face at deck', 'Top']), height()], 'The railing or barrier along a bridge, shot where it meets the deck. Set Surface to None for a shot on its top.');
  ln('ABT', 'Abutment', L, 'Solid', G, [shot(['Face at ground', 'Top of seat', 'Top of backwall', 'Footing']), material(WALL_MATERIAL, 0), height(), num('Thickness', 'How thick it is, in job units', 2, 0, 99)], 'An abutment, shot where its face meets the ground. Set Surface to None for a shot on its seat or backwall.');
  ln('WGW', 'Wingwall', L, 'Solid', G, [shot(['Top', 'Base at ground']), material(WALL_MATERIAL, 0), height(), num('Thickness', 'How thick it is, in job units', 2, 0, 99)], 'A wingwall of a bridge or culvert. It goes in the ground surface, as the fill meets it. Set Surface to None where it stands clear of the ground.');
  ln('PIER', 'Pier or bent', L, 'Solid', N, [shot(['At ground', 'Top of footing', 'Top of cap']), list('Shape', 'Its shape', ['Round column', 'Square column', 'Wall pier', 'Pile bent', 'Hammerhead'])], 'The outline of a pier, bent or large column. One shot at the center with C2 draws a round one.');
  pt('COL', 'Column', L, 'Column', N, [list('Shape', 'Its shape', ['Round', 'Square', 'Rectangular', 'Other']), size(), shot(['Center', 'Face', 'Corner'])], 'A column or post that holds something up, on a bridge, a building or a canopy.');
  ln('SOF', 'Soffit or low chord', L, 'Dash', S, [list('Member', 'What was shot', ['Girder bottom', 'Slab soffit', 'Low chord of truss', 'Arch', 'Pipe or utility under deck']), material(['Concrete', 'Steel', 'Timber', 'Other'])], 'The underside of a bridge or overhead structure.');
  pt('LOWC', 'Low chord shot', L, 'Clearance', S, [num('Clearance', 'Measured clearance below it, in job units', 2, 0, 999), list('Over', 'What passes beneath', ['Roadway', 'Railroad', 'Water', 'Trail', 'Ground'])], 'The lowest point of a structure over a road, a track or water.');
  pt('UGS', 'Ground under structure', L, 'Spot shot', 'Ground under', [], 'A ground shot beneath a bridge or overhang, kept apart from the open ground.', SMALL);
  ln('UGL', 'Breakline under structure', L, 'Short dash', 'Ground under', [], 'A breakline beneath a bridge or overhang.');
  pt('BRG', 'Bearing seat', L, 'Deck drain', N, [], 'A bridge bearing or its seat.');
  ln('FTG', 'Footing', L, 'Short dash', N, [shot(['Top edge', 'Bottom', 'Exposed edge'])], 'A footing or pile cap.');
  pt('PILE', 'Pile', L, 'Pile', N, [material(['Timber', 'Steel H', 'Steel pipe', 'Concrete', 'Composite']), size()], 'A pile or piling.');
  pt('SCP', 'Deck drain', L, 'Deck drain', D, [], 'A scupper or drain in a bridge deck.');
  ln('APS', 'Approach slab', L, 'Solid', G, [], 'The edge of a bridge approach slab.');
  ln('SPV', 'Slope protection', L, 'Revetment', G, [material(LINING, 2)], 'The edge of slope paving or rock on a slope, as under a bridge end.');
  ln('TUN', 'Tunnel', L, 'Solid', N, [shot(['Portal face', 'Wall at floor', 'Springline', 'Crown', 'Floor'])], 'A tunnel or large undercrossing.');
  pt('CLR', 'Clearance shot', L, 'Clearance', G, [list('Under', 'What is overhead', ['Bridge', 'Sign', 'Signal', 'Wire', 'Tree limb', 'Canopy', 'Pipe rack', 'Tunnel', 'Other']), num('Clearance', 'Measured clearance, in job units', 2, 0, 999)], 'The clearance beneath something overhead, shot on the ground below it.');
  ln('STRL', 'Structure line, other', L, 'Solid', N, [text('What', 'What it is', 60, true), material(WALL_MATERIAL)], 'A line on a structure that no other code fits.');
  pt('STRP', 'Structure point, other', L, 'Column', N, [text('What', 'What it is', 60, true)], 'A point on a structure that no other code fits.');
}

// ---- Structures: walls and buildings
{
  const WALL = list('Wall', 'The kind of wall', ['Retaining', 'Sound', 'Freestanding', 'Crib', 'Gabion', 'Reinforced earth', 'Soldier pile', 'Seawall or bulkhead', 'Flood wall', 'Garden', 'Party wall', 'Crash wall', 'Other']);
  const FACE = list('Face', 'The face shot', ['Front', 'Back', 'Center']);
  ln('WLT', 'Top of wall', 'Walls', 'Wall', N, [WALL, material(WALL_MATERIAL, 0), FACE, height()], 'The top of a wall.');
  ln('WLB', 'Base of wall', 'Walls', 'Solid', G, [WALL, material(WALL_MATERIAL, 0), FACE, height()], 'The foot of a wall at the ground.');

  const L = 'Buildings';
  const USE = list('Use', 'What the building is', ['Residence', 'Apartments', 'Commercial', 'Industrial', 'Public', 'Garage', 'Carport', 'Shed or outbuilding', 'Barn', 'Mobile home', 'Bus shelter', 'Under construction', 'Ruins', 'Other']);
  const BUILDING = [USE, count('Stories', 'Number of stories', 99), material(['Stucco', 'Wood siding', 'Brick', 'Block', 'Concrete', 'Metal', 'Glass', 'Stone', 'Other']), text('Address', 'Street number as posted', 40), height('Height of the roof or eave above the ground, in job units')];
  ln('BLD', 'Building', L, 'Building', N, BUILDING, 'The outside wall of a building at the ground. Close it with CL, or use R3 for a plain rectangle.');
  ar('BLDA', 'Building footprint', L, N, BUILDING, 'A building as a filled footprint, for its area.');
  ln('OVH', 'Overhang', L, 'Dash', N, [list('Kind', 'What overhangs', ['Eave', 'Roof line', 'Awning', 'Canopy', 'Balcony', 'Upper floor', 'Bay window', 'Carport']), height('Height of its underside above the ground, in job units')], 'The edge of an eave, canopy or upper floor that reaches past the wall.');
  pt('FFE', 'Floor elevation', L, 'Floor elevation', N, [list('Level', 'The level shot', ['Finished floor', 'Garage floor', 'Threshold', 'Top of slab', 'Lowest floor', 'Basement floor', 'Crawl space floor', 'Lowest adjacent grade', 'Highest adjacent grade', 'Lowest machinery', 'Flood vent', 'Top of foundation'], 0, true)], 'A floor or other elevation a building is judged by, such as those on a flood elevation certificate.');
  pt('ROOF', 'Roof or height shot', L, 'Roof point', N, [list('Part', 'The part shot', ['Ridge', 'Eave', 'Parapet', 'Peak', 'Top of equipment', 'Top of structure'])], 'A shot that fixes the height of a building or structure.');
  pt('DOOR', 'Door', L, 'Door', N, [list('Door', 'The kind of door', ['Entrance', 'Overhead door', 'Loading dock', 'Garage', 'Emergency exit', 'Gate in wall'])], 'A door or entrance, at its threshold.');
  ln('STEP', 'Steps', L, 'Steps', N, [material(PAVING, 1), count('Risers', 'Number of risers', 99)], 'The nose of the top or bottom step, or each step in turn.');
  ln('DECK', 'Deck or porch', L, 'Solid', N, [list('Kind', 'What it is', ['Deck', 'Porch', 'Balcony', 'Landing', 'Loading dock', 'Boardwalk']), material(['Wood', 'Composite', 'Concrete', 'Steel', 'Other'])], 'The edge of a deck, porch or loading dock.');
  ln('FDN', 'Foundation or ruins', L, 'Short dash', N, [], 'A bare foundation, or what is left of a building.');
  ln('TNK', 'Tank', L, 'Solid', N, [list('Holds', 'What it holds', ['Water', 'Fuel', 'Propane', 'Chemical', 'Sewage', 'Grain or feed', 'Unknown', 'Other']), list('Where', 'How it sits', ['Above ground', 'Underground', 'Elevated']), text('Capacity', 'Its capacity, as marked', 40)], 'The outline of a tank. Three shots on the rim with C3 draw a round one.');
  pt('TNKC', 'Tank center', L, 'Tank center', N, [list('Holds', 'What it holds', ['Water', 'Fuel', 'Propane', 'Chemical', 'Sewage', 'Unknown', 'Other']), num('Diameter', 'Diameter, in job units', 1, 0, 999)], 'The center of a tank too small to outline.');
  pt('TWR', 'Tower or mast', L, 'Tower', N, [list('Kind', 'What it is', ['Transmission tower', 'Cell or radio tower', 'Water tower', 'Wind turbine', 'Windmill', 'Lookout', 'Antenna or dish', 'Stack', 'Other']), height(), ident('Asset ID', 'Number on the tower')], 'A tower or mast, at its center.');
  ln('TWRL', 'Tower base', L, 'Solid', N, [ident('Asset ID', 'Number on the tower')], 'The outline of a tower’s legs or footing.');
  ln('POOL', 'Pool', L, 'Solid', N, [list('Kind', 'What it is', ['Swimming pool', 'Spa', 'Fountain', 'Lined pond', 'Reflecting pool'])], 'The water’s edge of a pool, spa or fountain.');
  ln('EQP', 'Equipment outline', L, 'Solid', N, [text('What', 'What the equipment is', 60)], 'The outline of equipment or a small structure. Three shots with R3 draw a rectangle.');
  pt('ACU', 'Mechanical unit', L, 'Mechanical unit', N, [list('Unit', 'What it is', ['Air conditioner', 'Heat pump', 'Generator', 'Compressor', 'Cooler', 'Pool equipment', 'Other'])], 'An air conditioner or other unit on a pad.');
  ln('SOL', 'Solar array', L, 'Solar array', N, [], 'The edge of a solar array on the ground.');
}

// ---- Site
{
  const L = 'Site Features';
  const F = 'Fences and Gates';
  const FENCE = [height(), condition, shot(['Center', 'Face', 'Post'])];
  ln('FNC', 'Fence', F, 'Fence', N, [list('Fence', 'The kind of fence', ['Wood rail', 'Pipe rail', 'Vinyl', 'Wrought iron', 'Cable', 'Masonry and iron', 'Electric', 'Snow', 'Temporary', 'Other']), ...FENCE], 'A fence of any kind not given its own code.');
  ln('FCL', 'Chain link fence', F, 'Chain link fence', N, [list('Top', 'What tops it', ['Plain', 'Barbed wire', 'Razor wire', 'Slats']), ...FENCE], 'A chain link fence.');
  ln('FBW', 'Wire fence', F, 'Wire fence', N, [list('Wire', 'The kind of wire', ['Barbed wire', 'Woven wire', 'Barbed and woven', 'Smooth wire', 'Mesh', 'Other']), count('Strands', 'Number of strands', 20), ...FENCE], 'A barbed or woven wire fence.');
  ln('FWD', 'Wood fence', F, 'Wood fence', N, [list('Boards', 'How it is built', ['Solid board', 'Picket', 'Grape stake', 'Lattice', 'Other']), ...FENCE], 'A wood board fence.');
  ln('GATE', 'Gate', F, 'Gate', N, [list('Gate', 'The kind of gate', ['Swing', 'Double swing', 'Slide', 'Cantilever', 'Pedestrian', 'Stock gate', 'Barrier arm', 'Other']), width(), height()], 'A gate, from hinge post to latch post.');
  pt('FPT', 'Fence post', F, 'Fence post', N, [list('Post', 'Where the post sits in the fence', ['Corner post', 'End post', 'Line post', 'Gate post', 'Brace post', 'Old post remains']), material(POST_MATERIAL), text('Age', 'How old it looks', 40)], 'A single fence post, such as an old corner post that may show where a line was held.');
  ln('PEN', 'Enclosure', F, 'Solid', N, [list('Kind', 'What it encloses', ['Trash', 'Equipment', 'Storage', 'Corral', 'Animal pen', 'Dog run', 'Garden', 'Other']), material(WALL_MATERIAL)], 'A small walled or fenced enclosure.');

  pt('BOL', 'Bollard', L, 'Bollard', N, [list('Bollard', 'The kind of bollard', ['Fixed', 'Removable', 'Lighted', 'Crash rated', 'Wood post', 'Other']), material(POST_MATERIAL), height(), diameter()], 'A bollard.');
  pt('POST', 'Post', L, 'Post', N, [material(POST_MATERIAL), text('For', 'What it is for', 60)], 'A post that is not part of a fence or sign.', SMALL);
  pt('MBX', 'Mailbox', L, 'Mailbox', N, [list('Kind', 'The kind of mailbox', ['Single', 'Cluster', 'Parcel locker']), count('Boxes', 'Number of boxes', 99)], 'A mailbox or a bank of them.');
  pt('FLG', 'Flagpole', L, 'Flagpole', N, [height(), diameter('Diameter of the pole at its base, in inches (millimeters on a metric job)')], 'A flagpole.');
  pt('FURN', 'Site furnishing', L, 'Furnishing', N, [list('Item', 'What it is', ['Bench', 'Picnic table', 'Trash can', 'Dumpster', 'Bike rack', 'Planter box', 'Drinking fountain', 'Barbecue', 'Art or statue', 'Kiosk', 'Parking meter', 'Pay station', 'Public telephone', 'Play equipment', 'Newspaper rack', 'Other'], undefined, true), ident('Asset ID', 'The number on its tag or in the inventory')], 'A bench, table, rack or other furnishing.');
  ln('CRT', 'Court or field line', L, 'Solid', G, [list('Kind', 'What it is', ['Tennis', 'Basketball', 'Pickleball', 'Soccer', 'Baseball', 'Football', 'Track', 'Volleyball', 'Playground', 'Other'])], 'The edge of a court, field or play surface.');
  ln('PLN', 'Planter or landscape edge', L, 'Landscape edge', G, [list('Edging', 'What edges it', ['Concrete curb', 'Mow strip', 'Header board', 'Steel edging', 'Rock', 'Brick', 'None'])], 'The edge of a planter or landscaped bed.');
  pt('RDL', 'Roof drain or downspout', L, 'Downspout', N, [list('Drains to', 'Where the water goes', ['Splash block', 'Pipe', 'Curb or gutter', 'Planter', 'Ground'])], 'Where a downspout or roof drain lets out.');
  ln('DIR', 'Direction line', L, 'Dot', N, [], 'Two shots that show which way a nearby feature faces. It is not a feature itself.');
}

// ---- Drainage
{
  const L = 'Open Drainage';
  const SD = 'Storm Drain';
  const CHANNEL = list('Channel', 'The kind of channel', ['Ditch', 'Swale', 'Lined channel', 'Canal', 'Brow ditch', 'Bench drain', 'Flume', 'Natural draw', 'Other']);
  const LINED = list('Lining', 'What lines it', LINING);
  ln('FL', 'Flowline', L, 'Flowline', G, [CHANNEL, LINED], 'The low line water follows in a ditch, swale or channel. Shoot it downstream and the arrows point with the flow.');
  ln('DTT', 'Top of ditch', L, 'Dash', G, [CHANNEL, LINED], 'The top edge of a ditch, canal or channel bank.');
  ln('DTB', 'Ditch bottom edge', L, 'Solid', G, [CHANNEL, LINED], 'The edge of the flat bottom of a ditch, canal or channel.');
  ln('DDR', 'Downdrain', L, 'Downdrain', N, [list('Kind', 'What it is', ['Pipe downdrain', 'Flume', 'Overside drain', 'Slope drain', 'Spillway']), material(['Asphalt', 'Concrete', 'Corrugated metal', 'Plastic', 'Rock', 'Other'])], 'A drain that carries water down a slope.');
  ln('WEIR', 'Weir or spillway', L, 'Weir', N, [list('Kind', 'What it is', ['Weir', 'Spillway', 'Check structure', 'Drop structure', 'Grade control', 'Low water crossing', 'Other']), material(['Concrete', 'Rock', 'Boards', 'Metal', 'Earth', 'Other'])], 'The crest of a weir, spillway or drop.');
  ln('DAM', 'Dam or embankment crest', L, 'Solid', G, [shot(['Upstream edge', 'Downstream edge', 'Centerline'])], 'The crest of a dam or embankment.');
  ln('LVE', 'Levee crown', L, 'Solid', G, [shot(['Waterside edge', 'Landside edge', 'Centerline'])], 'The crown of a levee.');
  pt('HGT', 'Gate or diversion', L, 'Control gate', N, [list('Kind', 'What it is', ['Headgate', 'Slide gate', 'Flap gate', 'Tide gate', 'Turnout', 'Diversion box', 'Siphon', 'Check gate', 'Fish screen', 'Other']), size()], 'A gate or structure that controls or diverts water.');
  ar('BSN', 'Basin', L, G, [list('Basin', 'The kind of basin', ['Detention', 'Retention', 'Infiltration', 'Bioretention', 'Sediment', 'Evaporation pond', 'Stock pond', 'Settling pond', 'Other'])], 'A drainage basin or pond as a whole.', 'Top of bank');
  ln('RRP', 'Riprap edge', L, 'Riprap', G, [text('Rock size', 'Typical rock size, with its unit', 40)], 'The edge of placed rock.');
  ar('RRA', 'Riprap area', L, G, [text('Rock size', 'Typical rock size, with its unit', 40)], 'Placed rock as a filled area.', 'Riprap');

  pt('INL', 'Inlet', SD, 'Inlet', N, [list('Inlet', 'The kind of inlet', ['Curb opening', 'Grate', 'Combination', 'Drop inlet', 'Area drain', 'Median drain', 'Catch basin', 'Pipe riser', 'Flume', 'Other']), size('Grate or opening size, with its unit'), shot(['Top of grate', 'Flowline at opening', 'Top of curb', 'Rim']), material(['Concrete', 'Metal', 'Plastic', 'Masonry', 'Other']), num('Depth', 'From the rim or grate down to the bottom, in job units', 2, 0, 99), ident('Asset ID', 'The number on its tag or in the inventory')], 'A storm drain inlet.');
  ln('INB', 'Inlet outline', SD, 'Solid', N, [material(['Concrete', 'Metal', 'Asphalt', 'Plastic', 'Other'], 0), num('Depth', 'From the rim or grate down to the bottom, in job units', 2, 0, 99), ident('Asset ID', 'The number on its tag or in the inventory')], 'The outline of an inlet box. Three shots with R3 draw it.');
  pt('DMH', 'Storm drain manhole', SD, 'Storm manhole', N, [diameter('Lid diameter in inches (millimeters on a metric job)'), text('Lid reads', 'What the lid says', 40), ident('Structure ID', 'Its number on the plans or the lid'), num('Depth', 'From the rim or grate down to the bottom, in job units', 2, 0, 99)], 'A storm drain manhole. Shoot the center of the lid.');
  pt(
    'INV',
    'Pipe invert',
    SD,
    'Pipe invert',
    N,
    [ident('Structure ID', 'The manhole or inlet it is in'), list('System', 'The system it belongs to', ['Storm', 'Sewer', 'Other'], 0), material(PIPE), size('Pipe size, with its unit'), list('Shape', 'The shape of the pipe', PIPE_SHAPE, 0), list('Runs', 'The way the pipe leaves the structure', COMPASS), list('Flow', 'Whether water comes in or goes out here', ['In', 'Out', 'Unknown']), list('Measured', 'How the invert was reached', ['Direct shot', 'Measured down from rim', 'Estimated']), num('Measure down', 'Distance from the rim down to the invert, in job units', 2, 0, 99)],
    'The invert of a pipe at a structure. One shot for each pipe.',
  );
  ln('CULV', 'Culvert', SD, 'Culvert', N, [material(PIPE), size('Pipe size, with its unit'), list('Shape', 'The shape of the pipe', PIPE_SHAPE, 0), count('Barrels', 'Number of barrels', 20), shot(['Invert', 'Top of pipe', 'Centerline']), ident('Asset ID', 'The number on its tag or in the inventory')], 'A culvert, from one end to the other.');
  pt('CUE', 'Culvert end', SD, 'Culvert end', N, [list('End', 'How the pipe ends', ['Projecting', 'Headwall', 'Flared end section', 'Mitered', 'Wingwalls', 'Drop inlet', 'Buried', 'Plugged']), material(PIPE), size('Pipe size, with its unit'), list('Condition', 'The state it is in', ['Good', 'Crushed', 'Separated', 'Rusted through', 'Buried', 'Plugged']), shot(['Invert', 'Top of pipe', 'Lip of flared end']), ident('Asset ID', 'The number on its tag or in the inventory')], 'The end of a culvert or pipe.');
  pt('OUTF', 'Outfall', SD, 'Outfall', N, [list('Into', 'What it lets out into', ['Channel', 'Stream', 'Basin', 'Bay or ocean', 'Street', 'Unknown']), size('Pipe size, with its unit')], 'Where a pipe lets out.');
  ln('SDL', 'Storm drain pipe', SD, 'Storm drain line', N, BURIED, 'A buried storm drain pipe.', LETTERED);
  ln('TDR', 'Trench drain', SD, 'Grate', N, [list('Kind', 'What it is', ['Trench drain', 'Slotted drain', 'Channel drain'])], 'A trench or slotted drain.');
  pt('UDR', 'Underdrain', SD, 'Underdrain', N, [list('Part', 'The part shot', ['Outlet', 'Cleanout', 'Vent'])], 'An outlet, cleanout or vent of an underdrain or edge drain.');
  pt('RSR', 'Riser', SD, 'Riser', N, [list('Kind', 'What it is', ['Basin riser', 'Standpipe', 'Overflow', 'Perforated riser', 'Other']), size()], 'A riser or standpipe in a basin.');
  ln('HDW', 'Headwall', SD, 'Solid', G, [shot(['Top', 'Top center', 'Base']), material(WALL_MATERIAL, 0), height(), num('Thickness', 'How thick it is, in job units', 2, 0, 99)], 'A headwall at the end of a pipe. It goes in the ground surface, as the fill meets it. Set Surface to None where it stands clear of the ground.');
  pt('BMP', 'Stormwater treatment device', SD, 'Treatment device', N, [list('Device', 'What it is', ['Bioswale', 'Filter strip', 'Permeable pavement', 'Dry well', 'Sand filter', 'Separator', 'Trash capture', 'Infiltration trench', 'Media filter', 'Other'])], 'A device that treats or soaks away stormwater.');
  pt('PMP', 'Pump', SD, 'Pump', N, [list('Pump', 'What it pumps', ['Storm water', 'Sewage', 'Well water', 'Irrigation', 'Booster', 'Sump', 'Fuel', 'Air', 'Other']), ident('Asset ID', 'Number on the pump')], 'A pump or the center of a pump station. Outline a pump house with EQP.');

  const E = 'Erosion Control';
  ln('ECL', 'Erosion control line', E, 'Silt fence', N, [list('Kind', 'What it is', ['Silt fence', 'Fiber roll', 'Straw bales', 'Gravel bag berm', 'Compost sock', 'Check dam', 'Sandbags', 'Turbidity curtain', 'Other'])], 'A silt fence, fiber roll or other line of erosion control.');
  ar('ECA', 'Erosion control area', E, G, [list('Kind', 'What it is', ['Blanket', 'Hydroseed', 'Mulch', 'Fabric', 'Plastic sheeting', 'Stabilized entrance', 'Sediment trap', 'Other'])], 'Ground covered or treated for erosion control.');
}

// ---- Water
{
  const W = 'Water';
  const C = 'Stream Channel';
  const BODY = list('Water body', 'The kind of water', WATER_BODY);
  const SEEN = text('Observed', 'Date and time of the shot', 40);
  ln('EW', 'Edge of water', W, 'Water edge', G, [BODY, SEEN], 'The water’s edge as it stood when shot.');
  pt('WSE', 'Water surface', W, 'Water level', N, [BODY, SEEN], 'The level of the water when shot.');
  ar('WTR', 'Water area', W, N, [BODY, text('Name', 'Its name', 60)], 'A water body as a filled area.', 'Water edge');
  pt('SND', 'Sounding', W, 'Sounding', G, [num('Depth', 'Depth of water at the shot, in job units', 2, 0, 9999), list('Method', 'How it was measured', ['Rod', 'Lead line', 'Single beam sonar', 'Multibeam sonar', 'Profiler', 'Other']), list('Bed', 'What the bottom is', BED)], 'A shot on the bottom, under water.', SMALL);
  pt('SPR', 'Spring or seep', W, 'Spring', G, [list('Flow', 'How it runs', ['Flowing', 'Seep', 'Dry', 'Developed'])], 'A spring or seep.');
  pt('GGE', 'Gauge', W, 'Gauge', N, [list('Gauge', 'The kind of gauge', ['Staff gauge', 'Stream gauge', 'Crest gauge', 'Pressure logger', 'Tide gauge', 'Well logger', 'Other']), text('Reading', 'Its reading when shot, and the time', 40), shot(['Zero of gauge', 'Top', 'Reference mark'])], 'A gauge that measures water level.');

  ln('THW', 'Thalweg', C, 'Thalweg', G, [list('Bed', 'What the bed is', BED)], 'The deepest thread of the channel. Shoot it downstream and the arrows point with the flow.');
  pt('BED', 'Channel bed shot', C, 'Spot shot', G, [list('Bed', 'What the bed is', BED)], 'A shot on the channel bed that is not on the thalweg.', SMALL);
  ln('TOB', 'Top of bank', C, 'Top of bank', G, [bank], 'The top of a stream bank. Keep the water on the right and the ticks point toward it.');
  ln('BKT', 'Toe of bank', C, 'Toe of slope', G, [bank], 'The foot of a stream bank.');
  pt('BKF', 'Bankfull indicator', C, 'Bankfull', G, [bank, list('Indicator', 'What marks bankfull', ['Top of point bar', 'Change in vegetation', 'Slope break', 'Stain line', 'Scour line', 'Depositional bench', 'Other'])], 'A sign of the bankfull stage.');
  ln('OHW', 'Ordinary high water mark', C, 'High water', G, [list('Indicator', 'What marks it', ['Clear line on the bank', 'Shelving', 'Change in soil', 'Vegetation destroyed', 'Litter and debris', 'Sediment sorting', 'Water staining', 'Change in plant community', 'Other']), bank], 'The ordinary high water mark, along the signs that show it.');
  pt('HWM', 'High water mark', C, 'High water mark', N, [list('Mark', 'What the mark is', ['Debris line', 'Mud line', 'Seed line', 'Stain', 'Wash line', 'Witness account', 'Gauge', 'Other']), text('Event', 'The flood it is from, and its date', 60)], 'A mark left by one flood.');
  pt('HAB', 'Habitat unit break', C, 'Habitat break', G, [list('Unit', 'The unit that begins here', ['Pool', 'Riffle', 'Run', 'Glide', 'Cascade', 'Step', 'Backwater', 'Side channel'])], 'Where one habitat unit ends and the next begins.');
  ln('LWD', 'Large wood', C, 'Log', N, [diameter(), list('Rootwad', 'Whether the rootwad is attached', ['Yes', 'No']), list('How placed', 'How it got there', ['Natural', 'Placed', 'Anchored'])], 'A log in or over the channel, end to end.');
  ln('BAR', 'Bar edge', C, 'Dot', G, [list('Bar', 'The kind of bar', ['Point bar', 'Mid channel bar', 'Side bar', 'Island', 'Delta'])], 'The edge of a gravel or sand bar.');
  ln('HCT', 'Headcut', C, 'Scarp', G, [height('Height of the drop, in job units')], 'The lip of a headcut or knickpoint. Keep the drop on the right.');
  ln('CUTB', 'Eroding bank', C, 'Scarp', G, [bank, list('Severity', 'How bad it is', ['Slight', 'Moderate', 'Severe', 'Undercut', 'Slumping'])], 'The top of a bank that is eroding. Keep the drop on the right.');
  ln('RVT', 'Bank protection', C, 'Revetment', G, [list('Kind', 'What protects the bank', ['Riprap', 'Gabion', 'Concrete', 'Sacked concrete', 'Sheet pile', 'Rootwads', 'Willow wall', 'Rock vane', 'Log structure', 'Other'])], 'The edge of rock, wall or planting that protects a bank.');
  pt('XSP', 'Cross section pin', C, 'Section pin', N, [ident('Section', 'The name or number of the cross section'), list('End', 'Which end, looking downstream', ['Left', 'Right'])], 'A pin that marks the end of a channel cross section that will be shot again.');

  const T = 'Wetlands';
  const WET = list('Type', 'What was delineated', ['Wetland', 'Waters of the United States', 'Waters of the State', 'Vernal pool', 'Marsh', 'Seasonal wetland', 'Seep', 'Riparian', 'Other']);
  const BY = text('Delineated by', 'Who flagged it, and when', 60);
  ln('WET', 'Wetland boundary', T, 'Wetland', G, [WET, BY], 'The edge of a delineated wetland, flag to flag.');
  ar('WETA', 'Wetland area', T, G, [WET, BY], 'A delineated wetland as a filled area.', 'Wetland');
  pt('WFL', 'Wetland flag', T, 'Flag', G, [ident('Flag ID', 'Number written on the flag'), WET, BY], 'One flag of a wetland delineation.');
  pt('WDP', 'Wetland data point', T, 'Data point', G, [ident('Point ID', 'The number of the data point'), list('Result', 'What the data point showed', ['Wetland', 'Upland'])], 'A soil and plant data point of a wetland delineation.');
  ln('RPE', 'Riparian edge', T, 'Dripline', N, [], 'The outer edge of streamside vegetation, at its canopy.');

  const S = 'Shore and Tide';
  ln('MHW', 'Tide or shore line', S, 'Tide line', G, [list('Line', 'Which line it is', ['Mean high water', 'Mean higher high water', 'Mean low water', 'Mean lower low water', 'Ordinary high water', 'Ordinary low water', 'Line of vegetation', 'Wrack line', 'Wet sand line'], 0, true), list('Fixed by', 'How it was found', ['Elevation staked out', 'Seen on the ground', 'Tide gauge and time'])], 'A tidal or shore line, either staked at its elevation or followed on the ground.');
  pt('TID', 'Tide observation', S, 'Water level', N, [text('Observed', 'Date and time of the shot', 40), text('Gauge reading', 'The tide gauge reading at that time', 40)], 'The water level of tidal water at a known time.');
  ln('DOCK', 'Dock or pier', S, 'Solid', N, [list('Kind', 'What it is', ['Fixed pier', 'Floating dock', 'Wharf', 'Gangway', 'Boat ramp', 'Boat lift', 'Boathouse', 'Other'])], 'The edge of a dock, pier or boat ramp.');
  ln('JTY', 'Jetty or breakwater', S, 'Riprap', G, [list('Kind', 'What it is', ['Jetty', 'Groin', 'Breakwater', 'Training wall'])], 'The edge or crest of a jetty, groin or breakwater.');
  ln('DUNE', 'Dune line', S, 'Dash', G, [shot(['Crest', 'Toe', 'Vegetation line'])], 'The crest or toe of a dune.');
  pt('BUOY', 'Buoy or marker', S, 'Buoy', N, [list('Kind', 'What it is', ['Buoy', 'Channel marker', 'Marker pile', 'Day beacon', 'Mooring', 'Other'])], 'A buoy or navigation marker.');
}

// ---- Utilities
{
  const E = 'Utility Electric';
  const GS = 'Utility Gas and Fuel';
  const CM = 'Utility Communication';
  const WA = 'Utility Water';
  const SW = 'Utility Sewer';
  const RC = 'Utility Reclaimed';
  const O = 'Utility Other';
  const K = 'Utility Locating';
  const LID = text('Lid reads', 'What the lid says', 40);
  const ASSET = ident('Asset ID', 'Number on the tag or lid');

  ln('UE', 'Buried electric line', E, 'Electric line', N, BURIED, 'A buried power line or conduit, along its locate marks or where it was exposed.', LETTERED);
  ln('USL', 'Lighting or signal conduit', E, 'Lighting line', N, [list('Serves', 'What it serves', ['Street lighting', 'Traffic signal', 'Signal interconnect', 'Site lighting']), ...BURIED], 'Buried conduit for street lights or signals.', LETTERED);
  ln('OHE', 'Overhead electric line', E, 'Overhead electric', N, [list('Class', 'The kind of line', ['Transmission', 'Distribution', 'Service drop', 'Unknown']), count('Wires', 'Number of wires', 99), num('Low wire', 'Height of the lowest wire above the ground, in job units', 1, 0, 999)], 'Overhead power wires, pole to pole.', LETTERED);
  pt('PP', 'Utility pole', E, 'Utility pole', N, [ident('Pole ID', 'Number on the pole tag'), owner, material(['Wood', 'Steel', 'Concrete', 'Fiberglass', 'Lattice'], 0), list('Carries', 'What the pole carries', ['Power', 'Power and communication', 'Communication', 'Street light', 'Service', 'Guy stub', 'Catenary', 'Other']), list('Equipment', 'What is mounted on it', ['None', 'Transformer', 'Riser', 'Street light', 'Switch', 'Capacitor', 'Recloser', 'Several']), height(), diameter('Diameter of the pole at the ground, in inches (millimeters on a metric job)')], 'A utility pole. Shoot its center at the ground, or its face with an offset.');
  pt('GUY', 'Guy anchor', E, 'Guy anchor', N, [list('Kind', 'What it is', ['Down guy', 'Sidewalk guy', 'Span guy', 'Push brace'])], 'Where a guy wire meets the ground.');
  ln('GUYW', 'Guy wire', E, 'Short dash', N, [], 'A guy wire, from the pole to its anchor.');
  pt('WHT', 'Wire height shot', E, 'Wire height', N, [list('Wire', 'Which wire was shot', ['Lowest communication', 'Neutral', 'Secondary', 'Primary', 'Transmission', 'Guy', 'Unknown']), num('Height', 'Height of the wire above the ground below it, in job units', 2, 0, 999)], 'A shot on an overhead wire, for its height or sag.');
  pt('TRF', 'Transformer or switchgear', E, 'Transformer', N, [list('Kind', 'What it is', ['Pad transformer', 'Switchgear', 'Capacitor', 'Sectionalizer', 'Service cabinet', 'Generator', 'Battery storage', 'Substation equipment', 'Other']), ASSET, size('Length, width and height with their unit')], 'Electrical equipment on a pad. Shoot its center, or outline it with UBX.');
  pt('EMR', 'Electric meter or service', E, 'Electric meter', N, [list('Kind', 'What it is', ['Meter', 'Meter pedestal', 'Service panel', 'Disconnect', 'Solar inverter', 'Other']), ASSET], 'An electric meter or service.');
  pt('EMH', 'Electric manhole or vault', E, 'Electric manhole', N, [LID, size('Lid size, with its unit'), ASSET], 'An electric manhole or vault lid.');
  pt('EVC', 'Vehicle charger', E, 'Vehicle charger', N, [count('Plugs', 'Number of plugs', 20)], 'An electric vehicle charger.');

  ln('UG', 'Buried gas line', GS, 'Gas line', N, BURIED, 'A buried gas line.', LETTERED);
  ln('UOL', 'Fuel or oil pipeline', GS, 'Fuel line', N, [list('Carries', 'What it carries', ['Crude oil', 'Refined fuel', 'Jet fuel', 'Gas liquids', 'Hydrogen', 'Carbon dioxide', 'Unknown']), ...BURIED], 'A buried fuel or oil pipeline.', LETTERED);
  pt('GV', 'Gas valve', GS, 'Gas valve', N, [size(), ASSET], 'A gas valve.');
  pt('GM', 'Gas meter', GS, 'Gas meter', N, [list('Kind', 'What it is', ['Meter', 'Regulator', 'Meter set', 'Riser', 'Farm tap']), ASSET], 'A gas meter, regulator or riser.');
  pt('CPT', 'Cathodic test station', GS, 'Test station', N, [owner], 'A test station or rectifier for cathodic protection of a pipeline.');
  pt('FUEL', 'Fuel system feature', GS, 'Fuel feature', N, [list('Part', 'What it is', ['Dispenser', 'Tank fill', 'Vent riser', 'Tank monitor', 'Vapor recovery', 'Emergency shutoff', 'Oil and water separator', 'Other'])], 'A part of a fueling system, such as a dispenser or a tank fill.');

  ln('UC', 'Buried communication line', CM, 'Communication line', N, [list('Kind', 'The kind of line', ['Telephone', 'Cable TV', 'Traffic interconnect', 'Unknown']), ...BURIED], 'A buried telephone or cable line.', LETTERED);
  ln('UFO', 'Buried fiber optic line', CM, 'Fiber optic line', N, BURIED, 'A buried fiber optic line.', LETTERED);
  ln('OHC', 'Overhead communication line', CM, 'Overhead communication', N, [count('Wires', 'Number of cables', 99), num('Low wire', 'Height of the lowest cable above the ground, in job units', 1, 0, 999)], 'Overhead telephone, cable or fiber, pole to pole.', LETTERED);
  pt('CMH', 'Communication manhole or vault', CM, 'Communication manhole', N, [LID, size('Lid size, with its unit'), ASSET], 'A telephone or communication manhole or vault lid.');
  pt('CPD', 'Communication pedestal', CM, 'Pedestal', N, [list('Kind', 'What it is', ['Telephone', 'Cable TV', 'Fiber', 'Cross connect cabinet', 'Cell equipment', 'Other']), ASSET, size('Length, width and height with their unit')], 'A communication pedestal or small cabinet.');

  ln('UW', 'Water line', WA, 'Water line', N, [list('Kind', 'The kind of line', ['Main', 'Service', 'Fire service', 'Transmission', 'Raw water']), ...BURIED], 'A buried water line.', LETTERED);
  pt('WV', 'Water valve', WA, 'Valve', N, [list('Valve', 'The kind of valve', ['Gate', 'Butterfly', 'Air release', 'Blow off', 'Pressure reducing', 'Check', 'Curb stop', 'Other']), size(), ASSET], 'A water valve. Shoot the center of its lid.');
  pt('WM', 'Water meter', WA, 'Water meter', N, [size('Meter size, with its unit'), list('Box', 'What it sits in', ['Concrete box', 'Plastic box', 'Vault', 'Above ground']), ASSET], 'A water meter.');
  pt('FH', 'Fire hydrant', WA, 'Fire hydrant', N, [list('Hydrant', 'The kind of hydrant', ['Dry barrel', 'Wet barrel', 'Wall hydrant', 'Yard hydrant']), count('Outlets', 'Number of outlets', 9), shot(['Top nut', 'Ground at base', 'Flange']), ASSET], 'A fire hydrant.');
  pt('FDC', 'Fire connection', WA, 'Fire connection', N, [list('Kind', 'What it is', ['Fire department connection', 'Post indicator valve', 'Standpipe', 'Sprinkler riser', 'Test header']), ident('Asset ID', 'The number on its tag or in the inventory')], 'A fire department connection or post indicator valve.');
  pt('BFP', 'Backflow preventer', WA, 'Backflow preventer', N, [size(), list('Kind', 'The kind of device', ['Double check', 'Reduced pressure', 'Pressure vacuum breaker', 'Other']), ident('Asset ID', 'The number on its tag or in the inventory')], 'A backflow preventer.');
  pt('HSB', 'Hose bib', WA, 'Hose bib', N, [], 'A hose bib or yard faucet.');
  pt('WELL', 'Well', WA, 'Well', N, [list('Well', 'The kind of well', ['Domestic water', 'Irrigation', 'Municipal', 'Oil or gas', 'Geothermal', 'Cathodic protection', 'Test', 'Dry', 'Abandoned', 'Other']), ident('Well ID', 'Its number or name'), diameter('Casing diameter in inches (millimeters on a metric job)'), shot(['Top of casing', 'Ground', 'Pump base', 'Lid'])], 'A well. Monitoring wells have their own code, MW.');

  ln('USS', 'Sewer line', SW, 'Sewer line', N, [list('Kind', 'The kind of line', ['Gravity main', 'Lateral', 'Trunk', 'Septic line']), ...BURIED], 'A buried sanitary sewer line.', LETTERED);
  ln('UFM', 'Sewer force main', SW, 'Force main', N, BURIED, 'A buried sewer force main.', LETTERED);
  pt('SMH', 'Sewer manhole', SW, 'Sewer manhole', N, [diameter('Lid diameter in inches (millimeters on a metric job)'), LID, ident('Structure ID', 'Its number on the plans or the lid'), num('Depth', 'From the rim or grate down to the bottom, in job units', 2, 0, 99)], 'A sanitary sewer manhole. Shoot the center of the lid, then each pipe with INV.');
  pt('SCO', 'Cleanout', SW, 'Cleanout', N, [list('System', 'The system it is on', ['Sewer', 'Storm', 'Pool', 'Unknown'], 0), size()], 'A cleanout.');
  pt('SEPT', 'Septic tank', SW, 'Septic tank', N, [list('Part', 'The part shot', ['Tank lid', 'Riser', 'Distribution box', 'Pump chamber', 'Inspection port'])], 'A septic tank lid or riser.');
  ln('LEACH', 'Leach field', SW, 'Leach line', N, [list('Kind', 'What it is', ['Leach line', 'Leach field limit', 'Seepage pit', 'Mound system', 'Reserve area'])], 'A leach line or the edge of a leach field.');
  pt('GRS', 'Interceptor or separator', SW, 'Interceptor', N, [list('Kind', 'What it is', ['Grease interceptor', 'Sand and oil separator', 'Clarifier', 'Sample box', 'Other'])], 'The lid of an interceptor or separator.');

  ln('URW', 'Reclaimed water line', RC, 'Reclaimed water line', N, BURIED, 'A buried reclaimed water line.', LETTERED);
  ln('UIR', 'Irrigation line', RC, 'Irrigation line', N, BURIED, 'A buried irrigation line.', LETTERED);
  pt('ICV', 'Irrigation valve', RC, 'Irrigation valve', N, [list('Kind', 'What it is', ['Control valve', 'Valve box', 'Gate valve', 'Quick coupler', 'Master valve', 'Flow sensor', 'Meter', 'Other'])], 'An irrigation valve or valve box.');
  pt('SPK', 'Sprinkler head', RC, 'Sprinkler', N, [list('Head', 'The kind of head', ['Spray', 'Rotor', 'Bubbler', 'Drip', 'Impact'])], 'A sprinkler head.', SMALL);

  ln('UHT', 'Steam or heating line', O, 'Heating line', N, BURIED, 'A buried steam, hot water or chilled water line.', LETTERED);
  ln('UUK', 'Unknown buried line', O, 'Unknown utility line', N, BURIED, 'A buried line whose utility is not known.', LETTERED);
  ln('AGP', 'Above ground pipe', O, 'Pipe', N, [utility(), text('Carries', 'What it carries', 40), size(), material(PIPE)], 'A pipe or conduit that runs above the ground.');
  pt('MH', 'Manhole, other', O, 'Manhole', N, [utility(), LID, diameter('Lid diameter in inches (millimeters on a metric job)'), ASSET, num('Depth', 'From the rim or grate down to the bottom, in job units', 2, 0, 99)], 'A manhole of a utility that has no manhole code of its own, or of none that can be told.');
  pt('VLT', 'Vault', O, 'Vault', N, [utility(), size('Lid size, with its unit'), LID, ASSET], 'A utility vault. Shoot the center of its lid, or outline it with UBX.');
  ln('UBX', 'Utility box outline', O, 'Solid', N, [utility(), LID, ASSET], 'The outline of a vault, box, cabinet or pad. Three shots with R3 draw it.');
  pt('VLV', 'Valve, other', O, 'Valve', N, [utility(), text('Kind', 'The kind of valve', 40), size(), ASSET], 'A valve on any utility but water and gas.');
  pt('VNT', 'Vent', O, 'Vent', N, [utility(), size(), ident('Asset ID', 'The number on its tag or in the inventory')], 'A vent pipe.');
  pt('URS', 'Utility riser', O, 'Utility riser', N, [utility(), list('On', 'What it is fixed to', ['Pole', 'Building', 'Pedestal', 'Standing alone'])], 'Where a buried utility comes up out of the ground.');
  pt('UTP', 'Utility feature, other', O, 'Utility feature', N, [utility(), text('What', 'What it is', 60, true), ASSET], 'Any utility feature that no other code fits.');

  pt('UMK', 'Utility locate mark', K, 'Locate mark', N, [list('Utility', 'The utility the mark shows, by its color', ['Electric (red)', 'Gas or oil (yellow)', 'Communication (orange)', 'Water (blue)', 'Sewer or drain (green)', 'Reclaimed or irrigation (purple)', 'Proposed excavation (white)', 'Survey (pink)', 'Unknown'], undefined, true), list('Mark', 'What the mark is', ['Paint', 'Flag', 'Whisker', 'Stake', 'Offset mark']), text('Reads', 'What is written at the mark, such as the owner, size or depth', 60)], 'A paint mark or flag left by a utility locator.', SMALL);
  pt('PHL', 'Test hole', K, 'Test hole', N, [ident('Test hole ID', 'The number of the test hole'), utility(), size('Size of the utility, with its unit'), material(PIPE), num('Depth', 'Depth from the ground to the top of the utility, in job units', 2, 0, 99), shot(['Top of utility', 'Ground', 'Bottom of utility'])], 'A utility exposed in a pothole or test hole and shot directly.');
  pt('UMP', 'Utility marker post', K, 'Marker post', N, [utility(), owner, text('Reads', 'What it says', 60)], 'A post or sign that warns of a buried utility.');
}

// ---- Vegetation
{
  const T = 'Trees';
  const V = 'Vegetation';
  pt('TRD', 'Broadleaf tree', T, 'Broadleaf tree', N, TREE, 'A broadleaf tree. Shoot the ground at the trunk and give the trunk its diameter.', BIG);
  pt('TRC', 'Conifer tree', T, 'Conifer tree', N, TREE, 'A conifer. Shoot the ground at the trunk and give the trunk its diameter.', BIG);
  pt('TRP', 'Palm tree', T, 'Palm tree', N, TREE, 'A palm. Shoot the ground at the trunk.', BIG);
  pt('STMP', 'Stump', T, 'Stump', N, [SPECIES, num('Diameter', 'Diameter across the cut, in inches (centimeters on a metric job)', 1, 0, 999), list('Cut', 'How old the cut looks', ['Old', 'Recent', 'Fresh'])], 'A stump, as counted when timber has been cut across a line.');
  ln('DRP', 'Dripline', T, 'Dripline', N, [], 'The outer edge of a tree’s canopy, or of a group of trees.');
  ln('WDS', 'Tree line', T, 'Tree line', N, [], 'The edge of woods or of a solid stand of trees.');
  ln('LOG', 'Down log', T, 'Log', N, [diameter()], 'A fallen tree or log, end to end.');
  pt('SHB', 'Shrub', V, 'Shrub', N, [SPECIES, CANOPY], 'A single shrub or bush.');
  pt('VGP', 'Vegetation point', V, 'Ground cover', G, [list('Cover', 'What grows here', COVER)], 'A shot that says what covers the ground here.', SMALL);
  ln('HDG', 'Hedge', V, 'Hedge', G, [height(), width()], 'The center of a hedge.');
  ln('VGE', 'Vegetation edge', V, 'Vegetation edge', G, [list('Cover', 'What grows inside the edge', COVER)], 'The edge between one kind of plant cover and another.');
  ar('VGA', 'Vegetation area', V, G, [list('Cover', 'What grows here', COVER)], 'An area of one kind of plant cover.', 'Vegetation edge');
  ar('LSA', 'Landscaped area', V, G, [text('Planting', 'What is planted', 60)], 'A landscaped area as a whole.', 'Landscape edge');
  ln('CRP', 'Crop or orchard row', V, 'Dash dot', G, [text('Crop', 'What is grown', 40)], 'A row of crops, trees or vines, or the first and last rows of a block.');
}

// ---- Mining
{
  const S = 'Mine Surface';
  const U = 'Mine Underground';
  const C = 'Mining Claims';
  const X = 'Exploration';
  const AREA = list('Area', 'The working it belongs to', ['Pit', 'Bench', 'Dump', 'Stockpile', 'Leach pad', 'Tailings', 'Road', 'Pond', 'Other']);
  const PILE = [ident('Pile ID', 'The name or number of the pile'), text('Material', 'What is piled', 40)];
  ln('CRST', 'Crest', S, 'Crest', G, [AREA], 'The crest of a bench, pit wall, dump or dam. Keep the drop on the right.');
  ln('BTOE', 'Toe', S, 'Toe of slope', G, [AREA], 'The toe of a bench, pit wall, dump or dam.');
  pt('HWL', 'Face shot', S, 'Spot shot', G, [AREA], 'A shot on a highwall or working face, between crest and toe.', SMALL);
  ln('HRD', 'Haul road edge', S, 'Solid', G, [width('Running width, in job units')], 'The edge of a haul road or ramp.');
  ln('SBM', 'Safety berm', S, 'Berm', G, [height()], 'The top of a safety berm along a road, bench or dump.');
  ln('SPT', 'Stockpile toe', S, 'Stockpile', G, PILE, 'The foot of a stockpile, where it meets the ground it sits on.');
  pt('SPS', 'Stockpile shot', S, 'Spot shot', G, PILE, 'A shot on the surface of a stockpile.', SMALL);
  ar('SPA', 'Stockpile', S, N, PILE, 'A stockpile as a filled area.', 'Stockpile');
  ar('PITA', 'Pit or excavation', S, N, [ident('Pit ID', 'The name or number of the pit')], 'A pit or excavation as a filled area.', 'Crest');
  pt('BLH', 'Blast hole', S, 'Blast hole', G, [ident('Hole ID', 'The number of the hole'), ident('Pattern', 'The pattern or shot it belongs to'), num('Depth', 'Drilled depth, in job units', 1, 0, 999), diameter(), list('Status', 'Where the hole stands', ['Staked', 'Drilled', 'Loaded', 'Shot', 'Misfire'])], 'A blast hole collar.', SMALL);
  ln('CONV', 'Conveyor', S, 'Conveyor', N, [], 'The centerline of a conveyor.');
  ln('LNR', 'Liner edge', S, 'Liner', G, [list('Kind', 'What it is', ['Liner edge', 'Anchor trench', 'Leak detection', 'Solution collection'])], 'The edge of a pond or pad liner, or its anchor trench.');
  pt('MOP', 'Mine opening', S, 'Mine opening', N, [list('Opening', 'The kind of opening', ['Adit', 'Shaft', 'Decline', 'Raise', 'Stope to surface', 'Prospect pit', 'Open cut', 'Trench', 'Glory hole', 'Other'], undefined, true), list('Condition', 'The state it is in', ['Open', 'Caved', 'Gated', 'Backfilled', 'Flooded', 'Sealed']), size('Size of the opening, with its unit')], 'A mine opening or old working, as mapped for a claim or a hazard inventory.');
  ln('SHFT', 'Shaft collar', S, 'Solid', N, [], 'The outline of a shaft collar.');
  ln('SUBS', 'Subsidence', S, 'Scarp', G, [list('Kind', 'What it is', ['Crack', 'Trough edge', 'Sinkhole', 'Pit'])], 'The edge of ground that has sunk over old workings.');
  ar('RCA', 'Reclaimed area', S, G, [list('Stage', 'How far reclamation has gone', ['Graded', 'Topsoiled', 'Seeded', 'Established', 'Released'])], 'Ground that has been reclaimed.');

  pt('SPAD', 'Underground station', U, 'Underground station', N, [ident('Station ID', 'The number of the station'), list('In', 'Where it is set', ['Back', 'Rib', 'Floor']), list('Mark', 'What marks it', ['Spad', 'Plug', 'Bolt', 'Nail', 'Paint'])], 'A survey station underground.');
  ln('RIB', 'Rib', U, 'Solid', N, [list('Side', 'Which rib, looking in', ['Left', 'Right']), shot(['Floor', 'Waist', 'Springline'])], 'The wall of a drift or stope.');
  pt('BACK', 'Back shot', U, 'Back shot', N, [], 'A shot on the roof of a working.', SMALL);
  pt('SILL', 'Floor shot', U, 'Spot shot', N, [], 'A shot on the floor of a working.', SMALL);
  ln('DCL', 'Drift centerline', U, 'Dash dot', N, [text('Heading', 'The name of the heading', 40)], 'The centerline of a drift or crosscut.');
  ln('FACE', 'Working face', U, 'Solid', N, [text('Heading', 'The name of the heading', 40), text('Date', 'The date the face stood here', 20)], 'Where a heading’s face stood on the day of the survey.');
  ln('PLR', 'Pillar', U, 'Solid', N, [], 'The outline of a pillar.');
  ln('STPE', 'Stope', U, 'Dash', N, [], 'The outline of a stope.');
  pt('UGF', 'Underground feature', U, 'Underground feature', N, [list('Kind', 'What it is', ['Refuge chamber', 'Fan', 'Vent door', 'Bulkhead', 'Sump', 'Pump', 'Substation', 'Chute', 'Ore pass', 'Raise', 'Powder magazine', 'First aid', 'Phone', 'Ladderway', 'Other'], undefined, true)], 'Anything fixed in a working that should be on the mine map.');
  pt('RBLT', 'Ground support', U, 'Ground support', N, [list('Support', 'What it is', ['Rock bolt', 'Cable bolt', 'Mesh', 'Shotcrete limit', 'Steel set', 'Timber set', 'Strap'])], 'Ground support in a working.', SMALL);

  const CLAIM = [text('Claim', 'The name of the claim', 60), list('Claim type', 'The kind of claim', ['Lode', 'Placer', 'Mill site', 'Tunnel site'])];
  const CPOST = list('Post', 'What marks it', ['Wood post', 'Metal post', 'Capped pipe', 'Stone mound', 'Blazed tree', 'Rock in place', 'Other']);
  const NOTICE = list('Notice', 'Whether the location notice is there', ['Present', 'Illegible', 'Missing']);
  pt('CLMC', 'Claim corner', C, 'Claim post', N, [...CLAIM, text('Corner', 'Which corner, such as NE, or No. 2, or west end center', 40), CPOST, NOTICE, MARKING(false), PHOTOS[0]], 'A corner, end center or side center post of a mining claim.');
  pt('DISC', 'Discovery monument', C, 'Discovery monument', N, [...CLAIM, CPOST, NOTICE, MARKING(false), PHOTOS[0]], 'The discovery or location monument of a mining claim.');
  ln('CLML', 'Claim line', C, 'Claim line', N, [list('Line', 'Which line it is', ['Side line', 'End line', 'Lode line', 'Mill site line', 'Placer boundary'])], 'A line of a mining claim, between its posts.');

  pt('DHC', 'Drill hole collar', X, 'Drill hole', G, [ident('Hole ID', 'The number of the hole'), list('Drilled by', 'The kind of drilling', ['Core', 'Reverse circulation', 'Rotary', 'Auger', 'Sonic', 'Percussion']), num('Azimuth', 'The way the hole points, in degrees', 1, 0, 360), num('Dip', 'How far the hole dips below level, in degrees', 1, 0, 90), num('Depth', 'Length of the hole, in job units', 1, 0, 99999), list('Status', 'Where the hole stands', ['Planned', 'Staked', 'Drilling', 'Complete', 'Abandoned', 'Plugged'])], 'The collar of an exploration drill hole.');
  ln('TRCH', 'Trench', X, 'Trench', G, [ident('Trench ID', 'The number of the trench')], 'The centerline or an edge of an exploration trench.');
  pt('SAMP', 'Sample point', X, 'Sample', N, [ident('Sample ID', 'The number of the sample'), list('Sample of', 'What was sampled', ['Rock chip', 'Channel', 'Grab', 'Soil', 'Stream sediment', 'Water', 'Core', 'Tailings', 'Air', 'Other'])], 'Where a sample was taken.');
  ln('GEO', 'Geologic contact', X, 'Dash', N, [list('Contact', 'What it is', ['Rock type contact', 'Vein', 'Dike', 'Ore boundary', 'Alteration limit', 'Bedding trace', 'Shear zone']), list('Seen', 'How surely it was seen', ['Observed', 'Approximate', 'Inferred'])], 'A geologic contact, vein or dike where it meets the surface.');
  ln('FLT', 'Fault trace', X, 'Fault', N, [list('Seen', 'How surely it was seen', ['Observed', 'Approximate', 'Inferred']), text('Sense', 'Which side is down, or the way it slipped', 40)], 'A fault where it meets the surface. Keep the down side on the right.');
  pt('SDP', 'Strike and dip', X, 'Strike and dip', N, [list('Of', 'What was measured', ['Bedding', 'Foliation', 'Joint', 'Fault', 'Vein', 'Contact']), num('Strike', 'Strike, in degrees', 0, 0, 360), num('Dip', 'Dip, in degrees', 0, 0, 90), text('Dips toward', 'The way it dips, such as NE', 10)], 'Where the lay of a rock surface was measured.');
}

// ---- Environment, geotechnical, cultural
{
  const E = 'Environment';
  const T = 'Geotechnical';
  const C = 'Cultural';
  const REASON = list('Reason', 'Why it is protected', ['Biological', 'Wetland', 'Cultural', 'Tree protection', 'Water quality', 'Hazardous material', 'Air quality', 'Other']);
  ln('LIM', 'Limit line', E, 'Limit', N, [list('Limit', 'What it limits', ['Limit of work', 'Limit of disturbance', 'Clearing limit', 'Grading limit', 'Permit boundary', 'Reclamation boundary', 'Lease line', 'Study area', 'Staging area', 'Cemetery', 'Hazard area', 'Flood limit', 'Other'], undefined, true)], 'A limit marked or to be marked on the ground.');
  ln('ESA', 'Sensitive area limit', E, 'Sensitive area', N, [REASON], 'The edge of an environmentally sensitive area, or the fence that guards it.');
  ar('ESAA', 'Sensitive area', E, N, [REASON], 'An environmentally sensitive area as a whole.', 'Sensitive area');
  pt('ESP', 'Sensitive area point', E, 'Sensitive area', N, [REASON, text('What', 'What is here', 60)], 'A single sensitive thing to stay clear of.');
  pt('BIO', 'Wildlife observation', E, 'Wildlife', N, [list('Seen', 'What was seen', ['Nest', 'Burrow', 'Den', 'Roost', 'Animal', 'Tracks or sign', 'Carcass', 'Breeding pool', 'Other'], undefined, true), text('Species', 'Species, if known', 60), list('Active', 'Whether it is in use', ['Yes', 'No', 'Unknown'])], 'A nest, burrow or other sign of wildlife.');
  pt('SPP', 'Rare plant', E, 'Rare plant', N, [text('Species', 'Species', 60), count('Plants', 'How many plants', 9999), text('Extent', 'How far the stand reaches', 40)], 'A plant or stand of plants that has to be protected.');
  ln('DBR', 'Debris or dump', E, 'Debris', G, [list('Debris', 'What is dumped', ['Trash', 'Construction rubble', 'Fill dirt', 'Tires', 'Vehicles', 'Drums or containers', 'Green waste', 'Mine waste', 'Unknown fill', 'Other'])], 'The edge of dumped material or refuse.');
  pt('HAZ', 'Hazardous material evidence', E, 'Hazard', N, [list('Seen', 'What was seen', ['Drum', 'Stained soil', 'Sheen on water', 'Tank', 'Transformer', 'Battery', 'Suspect building material', 'Odor', 'Vent pipe', 'Unknown', 'Other'], undefined, true)], 'Something that may point to contamination. Record it; do not disturb it.');

  pt('BOR', 'Boring or test pit', T, 'Boring', G, [ident('Boring ID', 'Its number'), list('Kind', 'What it is', ['Boring', 'Cone penetration test', 'Test pit', 'Hand auger', 'Percolation test', 'Infiltration test', 'Core hole', 'Other']), num('Depth', 'Depth reached, in job units', 1, 0, 9999), text('Date', 'The date it was made', 20)], 'A soil boring, test pit or percolation test.');
  pt('MW', 'Monitoring well', T, 'Monitoring well', N, [ident('Well ID', 'The number of the well'), shot(['Top of casing', 'Ground', 'Rim of box', 'Top of monument']), list('Finish', 'How it is finished at the ground', ['Flush', 'Stickup']), diameter('Casing diameter in inches (millimeters on a metric job)')], 'A monitoring well. The top of casing is shot at its mark, usually on the north side.');
  pt('PIEZ', 'Piezometer or inclinometer', T, 'Piezometer', N, [ident('Instrument ID', 'Its number'), list('Kind', 'What it is', ['Standpipe piezometer', 'Vibrating wire piezometer', 'Inclinometer', 'Extensometer', 'Settlement cell', 'Other'])], 'An instrument in the ground.');
  pt('DFM', 'Monitoring point', T, 'Monitoring point', N, [ident('Point ID', 'The number of the point'), list('Kind', 'What marks it', ['Prism', 'Settlement plate', 'Survey nail', 'Crack gauge', 'Tilt plate', 'Bridge pin', 'Scribed mark', 'Other']), text('Epoch', 'Which round of readings this is', 20)], 'A point shot again and again to watch for movement.');
  ln('CRK', 'Crack', T, 'Crack', G, [list('In', 'What is cracked', ['Pavement', 'Structure', 'Ground', 'Wall', 'Slab']), text('Width', 'Its width, with the unit', 20)], 'A crack in the ground, pavement or a structure.');
  ln('SCARP', 'Landslide scarp', T, 'Scarp', G, [list('Part', 'The part of the slide', ['Head scarp', 'Minor scarp', 'Flank', 'Toe bulge', 'Tension crack']), material(['Dirt', 'Rock', 'Fill', 'Other'])], 'The edge of a landslide. Keep the drop on the right.');
  ar('SLDA', 'Landslide area', T, G, [], 'A landslide as a whole.', 'Scarp');

  pt('ARCH', 'Cultural resource', C, 'Cultural resource', N, [ident('Site ID', 'The site or find number'), list('Kind', 'What it is', ['Artifact', 'Feature', 'Site datum', 'Site boundary point', 'Historic structure', 'Isolated find', 'Other'])], 'An archaeological or historic find. Its position is sensitive: share it only with those who need it.');
  ar('ARCA', 'Cultural site limit', C, N, [ident('Site ID', 'The site number')], 'The limit of a cultural site.', 'Sensitive area');
  pt('GRV', 'Grave', C, 'Grave', N, [list('Marker', 'What marks it', ['Headstone', 'Flat marker', 'Crypt', 'Monument', 'Fenced plot', 'Unmarked depression', 'Other']), text('Reads', 'The name or what it says', 80)], 'A grave or burial marker.');
}

// ---- Construction
{
  const L = 'Stakeout';
  pt(
    'STK',
    'Stake set',
    L,
    'Stake',
    N,
    [list('Stake', 'What was set', ['Hub and tack', 'Hub', 'Lath', 'Nail', 'Nail and washer', 'Paint mark', 'Pin flag', 'Guard stake', 'Feather', 'Other']), list('For', 'What it stakes', ['Lot corner', 'Offset to corner', 'Boundary line', 'Right of way', 'Easement', 'Curb', 'Sewer', 'Storm drain', 'Water', 'Utility', 'Building corner', 'Grid line', 'Rough grade', 'Finish grade', 'Slope stake', 'Wall', 'Limit of work', 'Control', 'Other']), text('Offset', 'Offset and direction to the design point, as written on the stake', 40), text('Cut or fill', 'Cut or fill as written on the stake', 40), text('Station', 'Station or design point it stakes', 40)],
    'A stake as set. Shoot it after it is driven.',
  );
  pt('ASB', 'As-built shot', L, 'As-built shot', N, [text('Of', 'What was built', 60), text('Design', 'Its design point or elevation', 40)], 'A shot on finished work, to compare with the design.');
  pt('GRD', 'Grade check', L, 'Grade check', G, [list('Stage', 'The stage of grading', ['Existing', 'Stripped', 'Rough grade', 'Subgrade', 'Base', 'Finish', 'Topsoil'])], 'A shot that checks grade during earthwork.', SMALL);
  ln('PAD', 'Building pad', L, 'Solid', G, [ident('Pad ID', 'The pad or lot number'), shot(['Top', 'Toe'])], 'The edge of a graded building pad.');
  ln('EXC', 'Excavation edge', L, 'Top of slope', G, [shot(['Top', 'Bottom']), text('For', 'What is being dug', 60)], 'The edge of an open excavation or trench.');
  ln('QTY', 'Quantity line', L, 'Dot', N, [text('Item', 'The item being measured', 60)], 'A line measured for a pay quantity.');
  ar('QTA', 'Quantity area', L, N, [text('Item', 'The item being measured', 60)], 'An area measured for a pay quantity.', 'Dot');
}

// ---- General
{
  const L = 'General';
  pt('PHO', 'Photo point', L, 'Photo point', N, [text('Looking', 'The way the camera points, such as NE or 045', 20), text('Subject', 'What the photo shows', 80)], 'Where a photo was taken from, so the same view can be taken again.');
  pt('NOTE', 'Note', L, 'Note', N, [], 'A place to hang a note on the map.');
  pt('MSP', 'Point, other', L, 'Miscellaneous', N, [text('What', 'What it is', 80, true)], 'A point that no other code fits. Say what it is.');
  ln('MSL', 'Line, other', L, 'Solid', N, [text('What', 'What it is', 80, true)], 'A line that no other code fits. Say what it is.');
  ar('MSA', 'Area, other', L, N, [text('What', 'What it is', 80, true)], 'An area that no other code fits. Say what it is.');
}

export const FEATURES: FeatureSrc[] = FEATURES_LIST;
