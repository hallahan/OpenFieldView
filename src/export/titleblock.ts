// The sheets that carry more than a title strip: a title block down the
// right side of a large sheet, a California record of survey with the
// statements the law asks for, and the bare sketch of a corner record. Each
// is drawn with the same calls on a PDF page and in the paper space of a CAD
// drawing (sheet.ts `Canvas`), so the plan, the DXF, the DWG and the drawing
// templates (src/cad) all carry one layout.

import { INCH, margins, unitName, unitShort, type PlotScale, type Sheet, type SheetLayout, type SheetOptions, type TitleBlock } from './layout';
import { textWidth, type Font, type Rgb } from './pdf';
import type { Plan } from './plantypes';
import type { Canvas } from './sheet';

const BLACK: Rgb = [0, 0, 0];
const GRAY: Rgb = [0.45, 0.45, 0.45];

/** The north arrow and the scale bar, as sheet.ts draws them on every sheet. */
export interface FrameTools {
  north(pdf: Canvas, cx: number, cy: number, half: number, rotation: number): void;
  bar(pdf: Canvas, x: number, y: number, room: number, scale: PlotScale, unit: string, t: number): void;
}

/** What the plan's coordinates are, for a note on the sheet. */
export function coordinatesNote(plan: Plan, options: SheetOptions): string {
  return plan.frame === 'grid'
    ? `${options.system ? `${options.system}. ` : ''}Grid coordinates in ${unitName(plan.unit)}.`
    : `No grid coordinates in the job: a flat plane about its middle, in ${unitName(plan.unit)}.`;
}

/** When the survey was made, where the job's points say: a job with no dates in it has no line for it. */
const surveyDate = (options: SheetOptions) => (options.surveyed && /\d{4}|[A-Z]{3}/.test(options.surveyed) ? `Date of survey: ${options.surveyed}` : '');

/** Break a paragraph into lines no wider than `width`. */
export function wrap(text: string, font: Font, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, font, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function fit(text: string, font: Font, size: number, width: number): string {
  let out = text;
  while (out.length > 4 && textWidth(out, font, size) > width) out = `${out.slice(0, -2).trimEnd()}…`;
  return out;
}

/** Underscores to write on, about `width` millimeters of them. */
const blank = (width: number, size: number) => '_'.repeat(Math.max(3, Math.round(width / textWidth('_', 'Helvetica', size))));

/** A column of the sheet being filled from its top: each call draws below the last. */
class Column {
  y: number;
  constructor(
    private pdf: Canvas,
    readonly x: number,
    top: number,
    readonly w: number,
    readonly pad = 3,
  ) {
    this.y = top;
  }

  get left() {
    return this.x + this.pad;
  }
  get inner() {
    return this.w - 2 * this.pad;
  }

  /** A rule across the column at the place reached, with some room above it. */
  rule(above = 0) {
    this.y -= above;
    this.pdf.stroke(BLACK, 0.25);
    this.pdf.line([
      [this.x, this.y],
      [this.x + this.w, this.y],
    ]);
  }

  gap(mm: number) {
    this.y -= mm;
  }

  /** A small gray caption, as over a box of a form. */
  caption(text: string, size = 1.7) {
    this.y -= size * 1.5;
    this.pdf.text(this.left, this.y, text.toUpperCase(), { size, color: GRAY });
    this.y -= size * 0.5;
  }

  /** Lines of text, wrapped to the column. */
  text(text: string, size: number, o: { font?: Font; align?: 'left' | 'center'; most?: number; lead?: number } = {}) {
    const font = o.font ?? 'Helvetica';
    const lines = wrap(text, font, size, this.inner);
    const shown = o.most && lines.length > o.most ? [...lines.slice(0, o.most - 1), fit(lines.slice(o.most - 1).join(' '), font, size, this.inner)] : lines;
    for (const line of shown) {
      this.y -= size * (o.lead ?? 1.35);
      this.pdf.text(o.align === 'center' ? this.x + this.w / 2 : this.left, this.y, line, { size, font, align: o.align ?? 'left' });
    }
  }
}

export function drawTitleBlock(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }, tools: FrameTools) {
  if (layout.sheet.frame === 'ros') drawRecordOfSurvey(pdf, plan, layout, options, labels, tools);
  else if (layout.sheet.frame === 'record') drawStateRecord(pdf, plan, layout, options, labels, tools);
  else if (layout.sheet.frame === 'sketch') drawSketch(pdf, plan, layout, options, tools);
  else drawSideBlock(pdf, plan, layout, options, labels, tools);
}

/** Lines a reader must know about the sheet, beyond its title. */
function sheetNotes(plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }): string[] {
  return [
    coordinatesNote(plan, options),
    ...(layout.fits ? [] : ['The job is larger than the sheet at this scale.']),
    ...(labels.shown < labels.wanted ? [`${labels.shown} of ${labels.wanted} point labels shown: the rest had no room at this scale.`] : []),
    ...(options.notes ?? []),
    ...(plan.fitted.count ? [`${plan.fitted.count} points had only a latitude and longitude and were placed on the grid from the others.`] : []),
  ];
}

/** The border and the line that sets the right-hand column apart. Returns the column's left edge, bottom, top and width. */
function sideColumn(pdf: Canvas, layout: SheetLayout) {
  const { sheet, area } = layout;
  const edge = margins(sheet);
  const [x0, y0] = [edge.left, edge.bottom];
  const [w, h] = [sheet.width - edge.left - edge.right, sheet.height - edge.top - edge.bottom];
  pdf.stroke(BLACK, 0.6);
  pdf.rect(x0, y0, w, h).paint('stroke');
  const x = area.x + area.w;
  pdf.stroke(BLACK, 0.35);
  pdf.line([
    [x, y0],
    [x, y0 + h],
  ]);
  return { x, bottom: y0, top: y0 + h, w: sheet.side };
}

/** North arrow on the left, the scale and its bar on the right, in a band `h` tall whose bottom is at `y`. */
function northAndScale(pdf: Canvas, plan: Plan, layout: SheetLayout, tools: FrameTools, x: number, y: number, w: number, h: number) {
  const half = h * 0.36;
  tools.north(pdf, x + h / 2, y + h / 2, half, layout.rotation);
  const t = Math.min(3, h / 9);
  const left = x + h + 2;
  pdf.text(left, y + h * 0.62, `Scale ${layout.scale.text}`, { size: t * 1.5, font: 'Helvetica-Bold' });
  tools.bar(pdf, left + t, y + h * 0.3, w - h - 2 - t * 6, layout.scale, unitShort(plan.unit), t);
}

/** A row of labeled boxes: each a small caption with its value beneath. */
function boxes(pdf: Canvas, x: number, y: number, w: number, h: number, cells: { label: string; value?: string; share?: number }[]) {
  const total = cells.reduce((sum, c) => sum + (c.share ?? 1), 0);
  let at = x;
  cells.forEach((c, i) => {
    const cw = (w * (c.share ?? 1)) / total;
    if (i) {
      pdf.stroke(BLACK, 0.25);
      pdf.line([
        [at, y],
        [at, y + h],
      ]);
    }
    pdf.text(at + 1.5, y + h - 3, c.label.toUpperCase(), { size: 1.7, color: GRAY });
    if (c.value) pdf.text(at + 1.5, y + 2, fit(c.value, 'Helvetica', 3, cw - 3), { size: 3 });
    at += cw;
  });
}

// ---------------------------------------------------------------- a title block down the right side

function drawSideBlock(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }, tools: FrameTools) {
  const side = sideColumn(pdf, layout);
  const block: TitleBlock = options.block ?? {};
  const col = new Column(pdf, side.x, side.top, side.w);

  // Who prepared it.
  col.caption('Prepared by');
  const firm = block.firm ?? [];
  if (firm[0]) col.text(firm[0], 4.4, { font: 'Helvetica-Bold', most: 2 });
  for (const line of firm.slice(1, 6)) col.text(line, 2.6, { most: 1 });
  col.y = side.top - 44;
  col.rule();

  // Room for the seal and signature.
  col.caption('Seal and signature');
  col.y = side.top - 44 - 62;
  col.rule();

  // What it is.
  col.caption('Project');
  col.gap(1);
  col.text(options.title, 5.2, { font: 'Helvetica-Bold', most: 3 });
  col.gap(1.5);
  for (const line of (options.subtitle ?? []).slice(0, 6)) col.text(line, 3, { most: 2 });
  if (block.client) {
    col.gap(2);
    col.caption('Prepared for');
    col.text(block.client, 3.2, { most: 2 });
  }

  // From the bottom up: the sheet number, the boxes, revisions, north and scale. The notes take what is left.
  let y = side.bottom;
  const sheetH = 20;
  pdf.text(side.x + 3, y + sheetH - 3.2, 'SHEET', { size: 1.7, color: GRAY });
  pdf.text(side.x + side.w / 2, y + 5.5, block.sheet ?? '1 of 1', { size: 9, font: 'Helvetica-Bold', align: 'center' });
  y += sheetH;
  const row = 11;
  for (const cells of [
    [{ label: 'Job number', value: block.job }, { label: 'Scale', value: layout.scale.text }],
    [{ label: 'Drawn', value: block.drawn }, { label: 'Checked', value: block.checked }, { label: 'Date', value: options.date, share: 1.6 }],
  ]) {
    pdf.stroke(BLACK, 0.25);
    pdf.line([
      [side.x, y],
      [side.x + side.w, y],
    ]);
    boxes(pdf, side.x, y, side.w, row, cells);
    y += row;
  }

  // Revisions: a heading row and four to write in.
  const revRow = 6;
  for (let i = 0; i <= 5; i++) {
    pdf.stroke(BLACK, i === 0 || i === 5 ? 0.25 : 0.12);
    pdf.line([
      [side.x, y + i * revRow],
      [side.x + side.w, y + i * revRow],
    ]);
  }
  for (const dx of [10, 32]) {
    pdf.stroke(BLACK, 0.12);
    pdf.line([
      [side.x + dx, y],
      [side.x + dx, y + 5 * revRow],
    ]);
  }
  const head = y + 4 * revRow + 2;
  pdf.text(side.x + 1.5, head, 'NO.', { size: 1.7, color: GRAY });
  pdf.text(side.x + 11.5, head, 'DATE', { size: 1.7, color: GRAY });
  pdf.text(side.x + 33.5, head, 'REVISION', { size: 1.7, color: GRAY });
  y += 5 * revRow;

  const band = 30;
  northAndScale(pdf, plan, layout, tools, side.x + 2, y + 1, side.w - 4, band - 2);
  y += band;
  pdf.stroke(BLACK, 0.25);
  pdf.line([
    [side.x, y],
    [side.x + side.w, y],
  ]);

  // Notes, between the project and the north arrow.
  const notesTop = Math.min(col.y - 6, y + 70);
  pdf.line([
    [side.x, notesTop],
    [side.x + side.w, notesTop],
  ]);
  const notes = new Column(pdf, side.x, notesTop, side.w);
  notes.caption('Notes');
  const lines = [...(options.surveyed ? [`Field data: ${options.surveyed}`] : []), ...sheetNotes(plan, layout, options, labels)];
  for (const line of lines) {
    if (notes.y - 8 < y) break;
    notes.text(line, 2.5, { most: 4 });
    notes.gap(1);
  }
  pdf.text(side.x + side.w - 3, y + 2, 'OpenFieldView', { size: 2, align: 'right', color: GRAY });
}

// ---------------------------------------------------------------- a California record of survey

/**
 * The statements a record of survey carries, in the words and the order of
 * Business and Professions Code section 8764.5. The section allows no other
 * statement on the face of the map, so this sheet adds none of its own.
 */
export function recordOfSurveyStatements(block: TitleBlock, size = 2.5): { heading: string; text: string; signed: string[] }[] {
  const b = (mm: number) => blank(mm, size);
  return [
    {
      heading: "SURVEYOR'S STATEMENT",
      text: `This map correctly represents a survey made by me or under my direction in conformance with the requirements of the Professional Land Surveyors' Act at the request of ${block.client || b(52)} in ${b(24)}, 20${b(6)}.`,
      signed: [`(Signed and sealed) ${b(46)} (Date) ${b(18)}`, ...(block.surveyor ? [block.surveyor] : []), `L.S. (or R.C.E.) No. ${block.license?.replace(/^\D+/, '') || b(30)}`],
    },
    {
      heading: "COUNTY SURVEYOR'S STATEMENT",
      text: `This map has been examined in accordance with Section 8766 of the Professional Land Surveyors' Act this ${b(10)} day of ${b(26)}, 20${b(6)}.`,
      signed: [`(Signed and sealed) ${b(62)}`, 'County Surveyor', `L.S. (or R.C.E.) No. ${b(30)}`],
    },
    {
      heading: "RECORDER'S STATEMENT",
      text: `Filed this ${b(10)} day of ${b(26)}, 20${b(6)}, at ${b(10)} .m. in Book ${b(14)} of ${b(34)} at page ${b(12)}, at the request of ${b(48)}.`,
      signed: [`(Signed) ${b(70)}`, 'County Recorder'],
    },
  ];
}

function drawRecordOfSurvey(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }, tools: FrameTools) {
  const side = sideColumn(pdf, layout);
  const block: TitleBlock = options.block ?? {};
  const col = new Column(pdf, side.x, side.top, side.w, 5);

  // The name and legal designation of the property, and when it was surveyed (section 8764(a)(3)).
  col.gap(4);
  col.text('RECORD OF SURVEY', 7.5, { font: 'Helvetica-Bold', align: 'center' });
  col.gap(2);
  col.text(options.title, 3.6, { font: 'Helvetica-Bold', align: 'center', most: 3 });
  for (const line of (options.subtitle ?? []).slice(0, 6)) col.text(line, 2.8, { align: 'center', most: 2 });
  col.gap(1.5);
  col.text(`COUNTY OF ${(block.county ?? '').toUpperCase() || blank(40, 2.8)}, STATE OF CALIFORNIA`, 2.8, { align: 'center' });
  if (surveyDate(options)) col.text(surveyDate(options), 2.8, { align: 'center' });
  col.gap(3);
  for (const [i, line] of (block.firm ?? []).slice(0, 5).entries()) col.text(line, i ? 2.5 : 3.2, { font: i ? 'Helvetica' : 'Helvetica-Bold', align: 'center', most: 1 });
  col.rule(4);

  const size = 2.5;
  for (const s of recordOfSurveyStatements(block, size)) {
    col.gap(2.5);
    col.text(s.heading, 3.1, { font: 'Helvetica-Bold', align: 'center' });
    col.gap(1.5);
    col.text(s.text, size, { lead: 1.75 });
    col.gap(s.heading.startsWith('SURVEYOR') ? 12 : 6);
    for (const line of s.signed) col.text(line, size, { lead: 1.6, most: 1 });
    col.rule(4);
  }

  recordFoot(pdf, plan, layout, options, labels, tools, side, col, size);
}

/**
 * The foot of a record sheet's column: the sheet number, then north and the
 * scale above it, and between those and what the column already holds, what
 * the bearings and coordinates stand on and the notes.
 */
function recordFoot(
  pdf: Canvas,
  plan: Plan,
  layout: SheetLayout,
  options: SheetOptions,
  labels: { shown: number; wanted: number },
  tools: FrameTools,
  side: { x: number; bottom: number; w: number },
  col: Column,
  size: number,
) {
  let y = side.bottom;
  const sheetH = 11;
  pdf.text(side.x + side.w / 2, y + 3.5, `SHEET ${(options.block?.sheet ?? '1 of 1').toUpperCase()}`, { size: 4.2, font: 'Helvetica-Bold', align: 'center' });
  y += sheetH;
  pdf.stroke(BLACK, 0.25);
  pdf.line([
    [side.x, y],
    [side.x + side.w, y],
  ]);
  const band = 34;
  northAndScale(pdf, plan, layout, tools, side.x + 4, y + 1, side.w - 8, band - 2);
  y += band;
  pdf.line([
    [side.x, y],
    [side.x + side.w, y],
  ]);

  col.gap(1);
  col.text('BASIS OF BEARINGS AND NOTES', 3.1, { font: 'Helvetica-Bold', align: 'center' });
  col.gap(1.5);
  for (const line of sheetNotes(plan, layout, options, labels)) {
    if (col.y - 8 < y) break;
    col.text(line, size, { most: 5, lead: 1.5 });
    col.gap(1.2);
  }
}

// ---------------------------------------------------------------- a record sheet of another state

/** What a state's record sheet carries down its right side, besides the plan's own title. */
export interface RecordForm {
  /** What the state calls the map, over the title. Maine's plans go by their own name alone. */
  heading?: string;
  /** Lines under the title that say where the survey is. */
  place: string[];
  /** Down the column: a heading, lines to fill in, room to stamp or seal, and lines to sign on. */
  parts: { heading: string; lines: string[]; room: number; signed: string[] }[];
  /** The lines of a box of this many millimeters square at the head of the column, for the office that records the sheet. */
  register?: { size: number; lines: string[] };
}

/**
 * What each state's law asks a record sheet to carry, as lines to fill in.
 * None of these states sets the words of a certificate, so none is written
 * here: the surveyor's own goes in the room left for it.
 *
 * Nevada, NRS 625.350: a certificate by the surveyor saying who the survey
 * was for, the general vicinity, the date it was completed, whether monuments
 * were found or set, and anything else pertinent; the signature and stamp.
 * Alaska, 11 AAC 06.080 and the recorder's plat criteria: the title "Record
 * of Survey", the section, township, range and meridian, the recording
 * district, and the surveyor's signature.
 * Maine, Title 33, section 652: a title block with the plan's name, the
 * record owner's name and address, the location by street and town and the
 * date; the seal, signature and address of who prepared it; and a register's
 * block at least 3 inches square for the county, date, time, plan book and
 * page or file number, and the register's attest.
 */
export function recordForm(state: NonNullable<Sheet['state']>, block: TitleBlock, options: Pick<SheetOptions, 'date'>, size = 2.5): RecordForm {
  const b = (mm: number) => blank(mm, size);
  const license = block.license?.replace(/^\D+/, '') || b(30);
  const signed = (seal: string) => [`(${seal}) ${b(46)} (Date) ${b(18)}`, ...(block.surveyor ? [block.surveyor] : []), `Professional Land Surveyor No. ${license}`];
  if (state === 'NV') {
    return {
      heading: 'RECORD OF SURVEY',
      place: [`COUNTY OF ${(block.county ?? '').toUpperCase() || blank(40, 2.8)}, STATE OF NEVADA`],
      parts: [
        {
          heading: "SURVEYOR'S CERTIFICATE",
          lines: [
            `Survey performed for: ${block.client || b(70)}`,
            `General vicinity of the property: ${b(54)}`,
            `Date the survey was completed: ${b(58)}`,
            `Monuments found or set: ${b(68)}`,
            `Other pertinent information: ${b(62)}`,
          ],
          room: 26,
          signed: signed('Signature and stamp'),
        },
        { heading: 'COUNTY RECORDER', lines: [], room: 40, signed: [] },
      ],
    };
  }
  if (state === 'AK') {
    return {
      heading: 'RECORD OF SURVEY',
      place: [`SECTION ${blank(10, 2.8)}, TOWNSHIP ${blank(10, 2.8)}, RANGE ${blank(10, 2.8)},`, `${blank(30, 2.8)} MERIDIAN, ALASKA`, `${blank(40, 2.8)} RECORDING DISTRICT`],
      parts: [
        { heading: 'SURVEYOR', lines: [], room: 40, signed: signed('Signed and sealed') },
        { heading: 'RECORDER', lines: [], room: 40, signed: [] },
      ],
    };
  }
  return {
    place: [`Record owner: ${b(84)}`, `Owner's address: ${b(80)}`, `Location (street and town): ${b(64)}`, `Date of plan: ${options.date || b(86)}`],
    // The address of who prepared the plan: the firm's lines above have it, or there is a line to write it on.
    parts: [{ heading: 'PREPARED BY', lines: (block.firm?.length ?? 0) > 1 ? [] : [`Address: ${b(92)}`], room: 40, signed: signed('Signature and seal') }],
    register: {
      size: 3 * INCH,
      lines: [`County: ${b(50)}`, `Date: ${b(54)}`, `Time: ${b(54)}`, `Plan book: ${b(18)} Page: ${b(16)}`, `File number: ${b(42)}`, `Attest: ${b(50)}`, 'Register'],
    },
  };
}

function drawStateRecord(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, labels: { shown: number; wanted: number }, tools: FrameTools) {
  const side = sideColumn(pdf, layout);
  const block: TitleBlock = options.block ?? {};
  const size = 2.5;
  const form = recordForm(layout.sheet.state ?? 'NV', block, options, size);
  const col = new Column(pdf, side.x, side.top, side.w, 5);

  if (form.register) {
    // The register's block, in the corner of the sheet where a registry stamps.
    const box = form.register.size;
    const [bx, by] = [side.x + side.w - box, side.top - box];
    pdf.stroke(BLACK, 0.35);
    pdf.rect(bx, by, box, box).paint('stroke');
    let y = side.top - 6;
    for (const line of form.register.lines) {
      y -= 8.6;
      pdf.text(bx + 4, y, fit(line, 'Helvetica', size, box - 8), { size });
    }
    col.y = by;
    col.rule();
  }

  col.gap(4);
  if (form.heading) {
    col.text(form.heading, 7.5, { font: 'Helvetica-Bold', align: 'center' });
    col.gap(2);
  }
  col.text(options.title, form.heading ? 3.6 : 5.2, { font: 'Helvetica-Bold', align: 'center', most: 3 });
  for (const line of (options.subtitle ?? []).slice(0, 6)) col.text(line, 2.8, { align: 'center', most: 2 });
  col.gap(1.5);
  // A place set in capitals is centered under the title; lines to fill in read from the left, and the date of the survey with them.
  const centered = form.place.every((line) => line === line.toUpperCase());
  for (const line of form.place) col.text(line, 2.8, { align: centered ? 'center' : 'left', lead: 1.7 });
  if (surveyDate(options)) col.text(surveyDate(options), 2.8, { align: centered ? 'center' : 'left', lead: centered ? 1.35 : 1.7 });
  col.gap(3);
  for (const [i, line] of (block.firm ?? []).slice(0, 5).entries()) col.text(line, i ? 2.5 : 3.2, { font: i ? 'Helvetica' : 'Helvetica-Bold', align: 'center', most: 1 });
  col.rule(4);

  for (const part of form.parts) {
    col.gap(2.5);
    col.text(part.heading, 3.1, { font: 'Helvetica-Bold', align: 'center' });
    col.gap(1.5);
    for (const line of part.lines) col.text(line, size, { lead: 2.2, most: 1 });
    col.gap(part.room);
    for (const line of part.signed) col.text(line, size, { lead: 1.6, most: 1 });
    col.rule(4);
  }

  recordFoot(pdf, plan, layout, options, labels, tools, side, col, size);
}

// ---------------------------------------------------------------- a corner record's sketch

/**
 * The sketch for page 2 of a Corner Record: the page is the form's sketch
 * area and nothing else, so it drops into the form at full size. The form's
 * own box is its border, so none is drawn here.
 */
function drawSketch(pdf: Canvas, plan: Plan, layout: SheetLayout, options: SheetOptions, tools: FrameTools) {
  const { sheet } = layout;
  const h = sheet.strip;
  const t = 2.2;
  tools.north(pdf, 3 + h / 2, h / 2 + 0.5, h * 0.36, layout.rotation);
  const left = h + 6;
  pdf.text(left, h - 4.6, `Scale ${layout.scale.text}`, { size: t * 1.4, font: 'Helvetica-Bold' });
  tools.bar(pdf, left + t, 4.2, 52, layout.scale, unitShort(plan.unit), t);
  const right = sheet.width - 4;
  const room = right - (left + 70);
  pdf.text(right, h - 4.4, fit(options.title, 'Helvetica-Bold', 2.8, room), { size: 2.8, font: 'Helvetica-Bold', align: 'right' });
  const under = [surveyDate(options), coordinatesNote(plan, options)].filter(Boolean);
  under.slice(0, 2).forEach((line, i) => pdf.text(right, h - 7.8 - i * 3, fit(line, 'Helvetica', 2, room), { size: 2, align: 'right' }));
}
