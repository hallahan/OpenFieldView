OpenFeatureLibrary 1.0: CAD template
https://openfieldview.org/docs/feature-library

Made by OpenFieldView from the library itself, so a drawing started from this
template looks like the plan OpenFieldView drafts. Apache License 2.0.

OpenFeatureLibrary.dwt
  The drawing template for AutoCAD and Civil 3D, in US survey feet. Start a
  new drawing from it, or put it in your template folder. It holds:
  - the library's 51 layers, in the colors OpenFieldView's plans draw them:
    the library's own, darkened where one is too light to read on white paper
  - its 104 linetypes, named OFL_ and the line style
  - its 147 point symbols as blocks, named OFL_ and the symbol, one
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
  OpenFeatureLibrary.dxf and save it as a drawing template (SAVEAS).
  That template and the drawings begun from it are AutoCAD's own, with the
  same layers, linetypes, blocks and sheets. Nor is a drawing foreign for
  having this file brought into it with INSERT.

OpenFeatureLibrary.dxf
  The same drawing as a DXF, for Carlson, BricsCAD and any other program:
  open it and save it as that program's template. In AutoCAD and Civil 3D
  a template saved from it shows no "Foreign DWG File" message (see above).

OpenFeatureLibrary.shx
  The marks of the linetypes: a fence's crosses, a guardrail's posts, a tree
  line's scallops. PUT THIS FILE on the CAD program's support file search
  path, or beside each drawing. Without it the lines draw with their dashes
  and letters but without those marks, and the program says the file is
  missing when it opens a drawing.
OpenFeatureLibrary.shp
  The same shapes as source, for AutoCAD's COMPILE command.

OpenFeatureLibrary.lin
  The linetypes on their own, to load into a drawing you already have
  (LINETYPE, Load). Lengths are inches on paper: set LTSCALE to the plot
  scale (20 for 1 in = 20 ft), or keep LTSCALE at 1 with PSLTSCALE and
  MSLTSCALE on, which is how the template is set.

OpenFeatureLibrary-Civil3D.lsp
  For Civil 3D: the command OFLSETUP, which makes what only Civil 3D can
  write. Open OpenFeatureLibrary.dxf (or start a drawing from the
  .dwt), load this file with APPLOAD, type OFLSETUP, and save the drawing
  as your Civil 3D template.
  It makes:
  - a point style for each symbol, named "OFL " and the symbol, which plots
    the symbol at its size on paper at any drawing scale
  - the description key set "OpenFeatureLibrary", 574 keys: a point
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
  layers and linetypes in the drawing first. INSERT OpenFeatureLibrary.dwt
  at 0,0 and erase the insert, which brings them all in, the layers with
  their colors (PURGE then removes the one block left over, named
  OpenFeatureLibrary). Then run OFLSETUP, and put "OpenFeatureLibrary"
  first in the search order of the description key sets (Toolspace,
  Settings tab, Point, right-click Description Key Sets, Properties):
  Civil 3D's stock template has a key TR* of its own that otherwise takes
  TRD and the other codes that begin with TR.
  A code with no words after it gets a full description that ends in a
  space, which is how Civil 3D fills in "$+". To have the code's name
  alone, set ofl:after-name to "" near the top of the file.

OpenFeatureLibrary.fdb_xdef
  For Civil 3D's survey database: a figure prefix for each of the 206
  line and area codes, which puts a figure on its code's layer in the
  figure style OFLSETUP made for its linetype. Copy the file into the
  folder Civil 3D keeps its figure prefix databases in, which Survey User
  Settings names (C:\ProgramData\Autodesk\C3D 2027\enu\Survey for
  Civil 3D 2027 in English), and make "OpenFeatureLibrary" the current
  figure prefix database. A figure is a breakline where its code's shots
  are on the ground, and none makes a lot line. Civil 3D takes the longest
  prefix a figure's name begins with, so GRT1 is GRT's and GR1 is GR's.

OpenFeatureLibrary-codes.csv
  Every code with its layer, color, linetype or block, symbol size and
  surface. Build Carlson's field to finish codes, or another program's,
  from this table.

Corner record
  California's Corner Record form may not be redrawn. Its layout here is a
  letter page with the form's sketch box on it (7.076 x 9.895 in), outlined
  on a layer that does not plot. Draw the sketch in the viewport, plot that
  box at 1 = 1 to a picture or a PDF, and place it in page 2 of the Board's
  form, as the Board's instructions say.
