// The drawing template: OpenFeatureLibrary's layers, linetypes and symbol
// blocks, and a layout for each sheet with its border and title block, in a
// drawing with nothing surveyed in it yet. It is made by the code that drafts
// a plan (src/export/drawing.ts) from a plan that has nothing in it, so a
// drafted plan and the template are the same drawing: one has the job in it.

import { planCad, planDxf, type CadExtras } from '../export/drawing';
import { DwgOut } from '../export/dwgout';
import type { SheetOptions } from '../export/layout';
import type { Plan } from '../export/plantypes';
import { civil3dLisp, figurePrefixes, figurePrefixList, CIVIL3D_LISP, FIGURE_PREFIX_FILE, KEY_SET } from './civil3d';
import { cadStandards, codeRows, codeTable, linFile, shapeFiles, SHAPE_FILE, type CadStandards } from './standards';

/** What the template's files are called, before their extensions. */
export const TEMPLATE_NAME = 'OpenFeatureLibrary';

/** A drawing in US survey feet with nothing in it. */
const EMPTY: Plan = { unit: { label: 'sft', meters: 1200 / 3937 }, frame: 'grid', points: [], lines: [], fitted: { count: 0, worst: 0 } };

/** Words to write over in each title block: text in a drawing is there to edit, a blank is not. */
const PLACEHOLDERS: SheetOptions = {
  sheet: 'ros',
  scale: 20,
  rotation: 'north',
  title: 'PROJECT TITLE',
  subtitle: ['Legal description or address'],
  system: 'COORDINATE SYSTEM AND ZONE',
  date: 'DATE',
  surveyed: 'FIELD DATES',
  block: { firm: ['FIRM NAME', 'Street address', 'City, state and ZIP', 'Phone'], job: 'JOB NO.', drawn: 'BY', checked: 'BY', sheet: '1 of 1' },
};

const extras = (standards: CadStandards): CadExtras => ({ standards, template: `${standards.library} ${standards.version} drawing template, in US survey feet` });

/** The template as a DXF, which every CAD program opens. */
export function templateDxf(standards = cadStandards()): Uint8Array {
  return planDxf(EMPTY, PLACEHOLDERS, extras(standards)).bytes;
}

/** The template as an AutoCAD drawing template (.dwt), from the blank drawing a DWG starts from (src/dwg/seed). */
export function templateDwt(seed: Uint8Array, standards = cadStandards()): Uint8Array {
  return planCad(new DwgOut(seed), EMPTY, PLACEHOLDERS, extras(standards)).bytes;
}

/** How many description keys OFLSETUP makes: one for a point code, two for a line or an area (the code, and the code with a number). */
const keys = (s: CadStandards) => codeRows(undefined, s).reduce((n, r) => n + (r.kind === 'point' ? 1 : 2), 0);

const README = (s: CadStandards) => `${s.library} ${s.version}: CAD template
https://openfieldview.org/docs/feature-library

Made by OpenFieldView from the library itself, so a drawing started from this
template looks like the plan OpenFieldView drafts. Apache License 2.0.

${TEMPLATE_NAME}.dwt
  The drawing template for AutoCAD and Civil 3D, in US survey feet. Start a
  new drawing from it, or put it in your template folder. It holds:
  - the library's ${s.layers.length} layers, in the colors OpenFieldView's plans draw them:
    the library's own, darkened where one is too light to read on white paper
  - its ${s.linetypes.length} linetypes, named OFL_ and the line style
  - its ${s.blocks.length} point symbols as blocks, named OFL_ and the symbol, one
    unit across: insert one at the size wanted on paper times the plot scale
  - a layout for each sheet with its border and title block:
    Record of survey CA: 18 x 26 in, an inch of blank margin, with the
      statements of Business and Professions Code section 8764.5
    Record of survey NV: 24 x 32 in, a blank margin of 1 in and of 2 in at
      the left, and what the surveyor's certificate must say (NRS 625.350)
    Record of survey AK: 24 x 36 in, with the section, township, range and
      meridian and the recording district to fill in. Alaska's recorder
      takes any sheet up to 32 x 36 in
    Record of survey ME: a plan for Maine's registry of deeds, 24 x 36 in,
      with the 3 in register's block and the title block of Title 33,
      section 652
    Corner record, Letter, 11x17, 22x34 and 24x36
  AutoCAD's PDF plotter does not list 18 x 26 in or 24 x 32 in, so the
  California and Nevada layouts say "No Matching Media" until those sizes
  are added, once: in PLOT pick DWG To PDF.pc3, then Properties, Custom
  Paper Sizes, Add, and make one 26 wide and 18 high in inches with no
  margins, and one 32 wide and 24 high.
  AutoCAD and Civil 3D say "Foreign DWG File" each time they open this
  file or a drawing begun from it, because OpenFieldView wrote it and not
  an Autodesk program, and saving the drawing there does not end that.
  The drawings are sound: AUDIT finds nothing wrong. Both ways are here:
  start from this file as it is, or, to have none of the message, open
  ${TEMPLATE_NAME}.dxf and save it as a drawing template (SAVEAS).
  That template and the drawings begun from it are AutoCAD's own, with the
  same layers, linetypes, blocks and sheets. Nor is a drawing foreign for
  having this file brought into it with INSERT.

${TEMPLATE_NAME}.dxf
  The same drawing as a DXF, for Carlson, BricsCAD and any other program:
  open it and save it as that program's template. In AutoCAD and Civil 3D
  a template saved from it shows no "Foreign DWG File" message (see above).

${SHAPE_FILE}
  The marks of the linetypes: a fence's crosses, a guardrail's posts, a tree
  line's scallops. PUT THIS FILE on the CAD program's support file search
  path, or beside each drawing. Without it the lines draw with their dashes
  and letters but without those marks, and the program says the file is
  missing when it opens a drawing.
${TEMPLATE_NAME}.shp
  The same shapes as source, for AutoCAD's COMPILE command.

${TEMPLATE_NAME}.lin
  The linetypes on their own, to load into a drawing you already have
  (LINETYPE, Load). Lengths are inches on paper: set LTSCALE to the plot
  scale (20 for 1 in = 20 ft), or keep LTSCALE at 1 with PSLTSCALE and
  MSLTSCALE on, which is how the template is set.

${CIVIL3D_LISP}
  For Civil 3D: the command OFLSETUP, which makes what only Civil 3D can
  write. Open ${TEMPLATE_NAME}.dxf (or start a drawing from the
  .dwt), load this file with APPLOAD, type OFLSETUP, and save the drawing
  as your Civil 3D template.
  It makes:
  - a point style for each symbol, named "OFL " and the symbol, which plots
    the symbol at its size on paper at any drawing scale
  - the description key set "${KEY_SET}", ${keys(s)} keys: a point
    code puts a point on its layer with its symbol, and writes the code's
    name and the words that followed the code as the full description
    ("CP FOUND BRASS" reads "Control point FOUND BRASS"). A shot on a line
    or an area, numbered or not (FNC, FNC1, FNC12), goes on that code's
    layer with a small cross
  - a survey figure style for each linetype, named "OFL " and the linetype
  Running it again changes nothing that is already right, so run it again
  after a new version of the library. It reaches Civil 3D through its COM
  interface and needs nothing installed. Tested in Civil 3D 2027.
  In your own Civil 3D template: the command needs the library's blocks,
  layers and linetypes in the drawing first. INSERT ${TEMPLATE_NAME}.dwt
  at 0,0 and erase the insert, which brings them all in, the layers with
  their colors (PURGE then removes the one block left over, named
  ${TEMPLATE_NAME}). Then run OFLSETUP, and put "${KEY_SET}"
  first in the search order of the description key sets (Toolspace,
  Settings tab, Point, right-click Description Key Sets, Properties):
  Civil 3D's stock template has a key TR* of its own that otherwise takes
  TRD and the other codes that begin with TR.
  A code with no words after it gets a full description that ends in a
  space, which is how Civil 3D fills in "$+". To have the code's name
  alone, set ofl:after-name to "" near the top of the file.

${FIGURE_PREFIX_FILE}
  For Civil 3D's survey database: a figure prefix for each of the ${figurePrefixList().length}
  line and area codes, which puts a figure on its code's layer in the
  figure style OFLSETUP made for its linetype. Copy the file into the
  folder Civil 3D keeps its figure prefix databases in, which Survey User
  Settings names (C:\\ProgramData\\Autodesk\\C3D 2027\\enu\\Survey for
  Civil 3D 2027 in English), and make "${KEY_SET}" the current
  figure prefix database. A figure is a breakline where its code's shots
  are on the ground, and none makes a lot line. Civil 3D takes the longest
  prefix a figure's name begins with, so GRT1 is GRT's and GR1 is GR's.

${TEMPLATE_NAME}-codes.csv
  Every code with its layer, color, linetype or block, symbol size and
  surface. Build Carlson's field to finish codes, or another program's,
  from this table.

Corner record
  California's Corner Record form may not be redrawn. Its layout here is a
  letter page with the form's sketch box on it (7.076 x 9.895 in), outlined
  on a layer that does not plot. Draw the sketch in the viewport, plot that
  box at 1 = 1 to a picture or a PDF, and place it in page 2 of the Board's
  form, as the Board's instructions say.
`;

export interface TemplateFile {
  name: string;
  bytes: Uint8Array;
}

/** Every file of the template, as they are served from /templates. */
export function templateFiles(seed: Uint8Array, standards = cadStandards()): TemplateFile[] {
  const text = (s: string) => new TextEncoder().encode(s);
  const shapes = shapeFiles(standards);
  return [
    { name: `${TEMPLATE_NAME}.dwt`, bytes: templateDwt(seed, standards) },
    { name: `${TEMPLATE_NAME}.dxf`, bytes: templateDxf(standards) },
    { name: SHAPE_FILE, bytes: shapes.shx },
    { name: `${TEMPLATE_NAME}.shp`, bytes: text(shapes.shp) },
    { name: `${TEMPLATE_NAME}.lin`, bytes: text(linFile(standards)) },
    { name: CIVIL3D_LISP, bytes: text(civil3dLisp(undefined, standards)) },
    { name: FIGURE_PREFIX_FILE, bytes: text(figurePrefixes(undefined, standards)) },
    { name: `${TEMPLATE_NAME}-codes.csv`, bytes: text(codeTable()) },
    { name: 'README.txt', bytes: text(README(standards).replace(/\n/g, '\r\n')) },
  ];
}
