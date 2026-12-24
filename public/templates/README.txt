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
  - a layout for each sheet with its border and title block: Record of
    survey (18 x 26 in, with the statements of Business and Professions Code
    section 8764.5), Corner record, Letter, 11x17, 22x34 and 24x36
  Record of survey is 18 x 26 in, which AutoCAD's PDF plotter does not list,
  so that layout says "No Matching Media" until the size is added, once: in
  PLOT pick DWG To PDF.pc3, then Properties, Custom Paper Sizes, Add, and
  make one 26 wide and 18 high in inches with no margins.

OpenFeatureLibrary.dxf
  The same drawing as a DXF, for Carlson, BricsCAD and any other program:
  open it and save it as that program's template.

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

OpenFeatureLibrary-codes.csv
  Every code with its layer, color, linetype or block, symbol size and
  surface. Build Civil 3D description keys and figure prefixes, or Carlson
  field to finish codes, from this table.

Corner record
  California's Corner Record form may not be redrawn. Its layout here is a
  letter page with the form's sketch box on it (7.076 x 9.895 in), outlined
  on a layer that does not plot. Draw the sketch in the viewport, plot that
  box at 1 = 1 to a picture or a PDF, and place it in page 2 of the Board's
  form, as the Board's instructions say.
