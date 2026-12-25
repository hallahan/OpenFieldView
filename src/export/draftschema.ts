// The drafting's shape as a JSON schema: the input of draft_plan on the
// connector (worker/aitools.ts) and on the map page's own tools, and the
// format reference an assistant without either reads (public/ai/drafting.txt,
// made from it by draftingReference). Kept to what every assistant's function
// calling takes: no anyOf, oneOf or $ref, every object with its properties,
// every array with its items.

import type { JsonSchema } from '../toolspec';
import { COLOR_NAMES, CORNERS, DRAFT_SHEETS, LINETYPES, SHAPES } from './drafting';

const obj = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description: string, more: JsonSchema = {}): JsonSchema => ({ type: 'string', description, ...more });
const num = (description: string): JsonSchema => ({ type: 'number', description });

/** The drafting's shape, as a schema every assistant's function calling takes. */
export function draftingSchema(): JsonSchema {
  const place = (): JsonSchema =>
    obj({
      point: str('A point, by name.'),
      north: num("A northing on the job's grid, with east."),
      east: num('An easting, with north.'),
      dx: num('Millimeters on the printed sheet to the right of that (negative: left).'),
      dy: num('Millimeters on the printed sheet above it (negative: below).'),
      corner: str('Or a corner of the drawing area.', { enum: CORNERS }),
    }, []);
  const labels = obj({ name: { type: 'boolean', description: 'Point names.' }, elevation: { type: 'boolean', description: 'Elevations.' }, code: { type: 'boolean', description: 'Codes.' } });
  const linetype = str('A line type.', { enum: Object.keys(LINETYPES) });
  const color = str(`A color: #rrggbb, or one of ${Object.keys(COLOR_NAMES).filter((c) => c !== 'grey').join(', ')}.`);
  return obj({
    sheet: str('The sheet. letter and 11x17 have a title strip along the bottom; 22x34 and 24x36 a title block down the right side; 18x26 is the California record of survey sheet, with the statements the law asks for; ros-nv is the Nevada record of survey sheet (24 × 32 in, its margins as NRS 625.350 sets them); ros-ak an Alaska record of survey sheet (24 × 36 in); ros-me a Maine plan for recording (24 × 36 in, with the register\'s block); corner is the sketch area of page 2 of a California Corner Record, upright, to place in the Board\'s form; custom is a sheet of the size in sheet_size.', { enum: [...DRAFT_SHEETS] }),
    sheet_size: obj({ width_in: num('How wide the sheet is, in inches, from 5 to 120.'), height_in: num('How high, in inches.') }, ['width_in', 'height_in']),
    scale: num('The plot scale: feet to an inch for a job in feet (20 is 1 in = 20 ft), or N of 1:N for meters. Without it, the largest standard scale that fits.'),
    turn: str('fit: turned to plot largest; north: north straight up; angle: turned by angle; align: turned so the line in align runs across the sheet.', { enum: ['fit', 'north', 'angle', 'align'] }),
    angle: num('For turn angle: degrees counterclockwise, north this far left of straight up.'),
    align: obj({ from: str('A point, by name.'), to: str('Another point.') }, ['from', 'to']),
    center: place(),
    color: { type: 'boolean', description: 'False draws everything in black.' },
    title: str("The title in the title strip or title block. Without it, the job's name."),
    subtitle: { type: 'array', description: 'Up to 6 lines under the title: the client, the address, the job number. On a record of survey, the legal designation of the property.', items: { type: 'string', description: 'A line.' } },
    title_block: {
      ...obj({
      firm: { type: 'array', description: "Who prepared the sheet: the firm's name, then up to 5 lines of address and phone.", items: { type: 'string', description: 'A line.' } },
      client: str('Who it was prepared for. On a record of survey, the person who asked for the survey.'),
      job: str('The job number.'),
      drawn: str('Who drew it: initials.'),
      checked: str('Who checked it: initials.'),
      sheet: str('This sheet among the set, such as 1 of 3. 1 of 1 without it.'),
      surveyor: str("A record sheet: the surveyor's name, under the signature line."),
      license: str("A record sheet: the surveyor's license number."),
      county: str('A California or Nevada record of survey: the county the land is in.'),
      }),
      description: 'Who made the sheet and for whom, for the sheets with a title block (22x34, 24x36, a large custom sheet) and the record sheets (18x26, ros-nv, ros-ak, ros-me). What is left out stays blank, to fill in by hand.',
    },
    labels: obj({ ...(labels.properties as Record<string, JsonSchema>), text_mm: num('Height of the capitals of point labels.') }),
    styles: {
      type: 'array',
      description: 'How points and lines are drawn, by code, CAD layer or point name. Later styles win over earlier ones.',
      items: obj({
        codes: { type: 'array', description: 'Codes it applies to. EP also takes EP1, EP2; EP* and MON? are wildcards.', items: { type: 'string', description: 'A code.' } },
        layers: { type: 'array', description: 'The CAD layers the feature library puts things on.', items: { type: 'string', description: 'A layer.' } },
        points: { type: 'array', description: 'Points, by name.', items: { type: 'string', description: 'A point name.' } },
        applies_to: str('points, lines or both (the default).', { enum: ['points', 'lines', 'both'] }),
        hide: { type: 'boolean', description: 'Leave them off the plan.' },
        color,
        weight_mm: num('Line weight, 0.05 to 5.'),
        linetype,
        symbol: str(`A point symbol: ${SHAPES.join(', ')}, or the name of one of the feature library's symbols.`),
        symbol_mm: num("A symbol's width."),
        labels,
        text_mm: num('Height of the capitals of their labels.'),
        cad_layer: str('The layer they go on in a DXF or DWG.'),
        legend: str('What the legend calls them. Only styles with this show in the legend.'),
      }),
    },
    annotations: {
      type: 'array',
      description: "The drafter's own marks. note: text at a place. leader: text with an arrow to a place (at is where the text goes; a dx and dy alone are from the arrow's tip, and without at it goes up and to the right). line: a line through places, with text along it if given. bearing_distance: the grid bearing and distance between two places, along the line, worked out here.",
      items: obj({
        kind: str('What it is.', { enum: ['note', 'leader', 'line', 'bearing_distance'] }),
        text: str('Its words. A new line is \\n. For bearing_distance, words instead of the bearing.'),
        at: place(),
        to: place(),
        from: place(),
        through: { type: 'array', description: 'For a line: the places it goes through, in order.', items: place() },
        closed: { type: 'boolean', description: 'A line that comes back to its start.' },
        text_mm: num('Height of its capitals. 2 without it.'),
        angle: num("A note's angle on the sheet, degrees counterclockwise."),
        align: str('left, center or right.', { enum: ['left', 'center', 'right'] }),
        box: { type: 'boolean', description: 'A frame around the text, which also hides what is under it on a PDF.' },
        bold: { type: 'boolean', description: 'Bold text.' },
        color,
        weight_mm: num('Line weight.'),
        linetype,
        arrow: str("A leader's end: arrow (the default), dot, or none.", { enum: ['arrow', 'dot', 'none'] }),
        side: str('For bearing_distance: the side of the line, looking from from to to, that the bearing goes on. The distance goes on the other.', { enum: ['left', 'right'] }),
        show: str('For bearing_distance: both (the default), bearing or distance.', { enum: ['both', 'bearing', 'distance'] }),
        cad_layer: str('The layer it goes on in a DXF or DWG.'),
      }, ['kind']),
    },
    notes: { type: 'array', description: 'General notes, numbered in a block in a corner of the sheet.', items: { type: 'string', description: 'A note.' } },
    notes_title: str('The heading of the notes block. NOTES without it.'),
    notes_corner: str('Where the notes block goes. top-left without it.', { enum: CORNERS }),
    legend: { type: 'boolean', description: 'A legend of the styles that have a legend text.' },
    legend_corner: str('Where the legend goes. bottom-left without it.', { enum: CORNERS }),
  });
}

/** A drafting for a made-up job, to show the shape of one. */
export const EXAMPLE_DRAFTING = {
  sheet: '11x17',
  scale: 30,
  turn: 'align',
  align: { from: '100', to: '102' },
  title: '12-345 Elm Court Topographic Survey',
  subtitle: ['Prepared for Elm Court HOA'],
  labels: { name: true, elevation: true, text_mm: 1.8 },
  styles: [
    { codes: ['EP'], weight_mm: 0.6, legend: 'Edge of pavement' },
    { codes: ['FENCE'], linetype: 'dashed', weight_mm: 0.35, color: 'black', legend: 'Fence' },
    { codes: ['CP'], symbol: 'circle_cross', symbol_mm: 3.5, color: 'red', legend: 'Control point' },
    { codes: ['TREE*'], labels: { name: false, elevation: false } },
  ],
  annotations: [
    { kind: 'leader', text: 'FD 3/4" IP\nLS 4567', to: { point: 'CP1' }, at: { dx: 14, dy: 10 } },
    { kind: 'bearing_distance', from: { point: 'CP1' }, to: { point: 'CP2' } },
    { kind: 'note', text: 'BUILDING', at: { point: '120', dx: 6, dy: 8 }, box: true },
  ],
  notes: ['Basis of bearings: CCS83 Zone 3, between CP1 and CP2.', 'Elevations are NAVD88.'],
  legend: true,
  legend_corner: 'bottom-right',
};

/** One field of the schema, and those inside it, as indented lines of text. */
function fieldLines(name: string, s: JsonSchema, depth: number, required: boolean): string[] {
  const pad = '  '.repeat(depth);
  const props = s.properties as Record<string, JsonSchema> | undefined;
  const items = s.items as JsonSchema | undefined;
  const kind = (t: JsonSchema): string =>
    t.enum ? (t.enum as string[]).join(' | ') : t.type === 'array' ? `list of ${kind(t.items as JsonSchema)}s` : t.type === 'object' ? 'object' : String(t.type);
  const out = [`${pad}${name}${required ? ' (required)' : ''}: ${kind(s)}. ${String(s.description ?? '')}`.trimEnd()];
  const inner = props ?? (items?.type === 'object' ? (items.properties as Record<string, JsonSchema>) : undefined);
  const needed = new Set((props ? s.required : items?.required) as string[] | undefined);
  if (inner) for (const [k, v] of Object.entries(inner)) out.push(...fieldLines(k, v, depth + 1, needed.has(k)));
  return out;
}

/** The drafting's format in plain words, for an assistant that has no connector: public/ai/drafting.txt. */
export function draftingReference(): string {
  const schema = draftingSchema();
  const props = schema.properties as Record<string, JsonSchema>;
  return [
    'OpenFieldView: how a plan is drafted',
    '',
    'A drafting says how OpenFieldView draws a survey plan: the sheet, scale and turn, line weights and line types, point symbols, labels, notes, leaders, bearing and distance labels, a notes block and a legend. It never changes the survey data, only how the plan draws it. The plan is saved from Draft a plan on a field book or in the viewer, as a PDF, a DXF or a DWG.',
    '',
    'Write it as one JSON object, in a code block. Every field can be left out: what is left out is drawn the way OpenFieldView draws it on its own. The person pastes it into Draft a plan ("Paste a drafting from an assistant"), sees the sheet, and tells you what to change. Send the whole drafting each time, not only what changed.',
    '',
    'With the OpenFieldView connector (https://openfieldview.org/mcp) and the field book\'s AI key, call get_drafting to see the drafting there is, the codes and point names, and draft_plan to set it: the field book keeps it as an AI layer its owner can take away.',
    '',
    'Sizes are millimeters on the printed sheet: text_mm is the height of capitals (2 mm is about 0.08 in), weight_mm a line weight (0.25 thin, 0.35 medium, 0.5 to 0.7 heavy), symbol_mm a symbol\'s width. A place is a point by name ({"point": "104"}, or just "104"), a northing and easting on the job\'s grid in the survey file\'s unit, or a corner of the drawing area; dx and dy move it that many millimeters right and up on the sheet as printed. Codes match their numbered kin: EP takes EP1 and EP2; EP* and MON? are wildcards. Styles apply in order, later ones over earlier.',
    '',
    'The fields:',
    ...Object.entries(props).flatMap(([k, v]) => fieldLines(k, v, 0, false)),
    '',
    'An example, for a made-up job:',
    JSON.stringify(EXAMPLE_DRAFTING, null, 2),
    '',
  ].join('\n');
}
