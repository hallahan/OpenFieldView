# MicroStation V8 design file (.dgn) format

Bentley doesn't publish this format. This was worked out from design files
whose lines are also in the Trimble Business Center projects they were made
from, so each number could be told by the coordinate it had to be, from
drawings beside their own plots, and from the published V7 format, which V8
grew out of. `src/dgn.ts` implements it and
`src/dgn.test.ts` writes a small file this way and reads it back.

Everything is little-endian. Only what is needed to draw the first model is
here. Reading only: nothing in OpenFieldView writes a `.dgn`.

## The container

A V8 file is an OLE compound file (`d0 cf 11 e0 a1 b1 1a e1`), read by
`src/ole.ts`. These streams matter:

| Stream | What |
| --- | --- |
| `/Dgn~H` | the file header. Its being there is what says this is a design file |
| `/Dgn^Nm/$n` | the file's tables: levels, line styles, colors |
| `/Dgn-Md/#000000/Dgn~Mh` | the first model's header: units, origin |
| `/Dgn-Md/#000000/Dgn^G/$n` | the first model's graphics, in order of `n` |

Other models (sheets, details) are `#000001` and so on.

A stream is a 16-byte header and then zlib data. Uncompressed, `^` streams are
elements one after another, each with 4 bytes before it.

A V7 file isn't a compound file: it starts `08 09 fe 02` or `c8 09 fe 02`.

## Elements

| Offset | Type | What |
| --- | --- | --- |
| 0 | `u16` | type, in the low byte |
| 2 | `u16` | flags. `0x4000`: part of the complex element before it |
| 4 | `u32` | size of the element, in 16-bit words |
| 8 | `u32` | where its attributes (linkages) start, in 16-bit words |
| 12 | `u32` | level number |
| 16 | `u64` | element ID |
| 24 | `f64` | when it was last changed |
| 32 | `u32` | properties |
| 44 | `u32` | line style. 0 to 7 are the standard ones, `0x7fffffff` by level |
| 48 | `u32` | weight, `0xffffffff` by level |
| 52 | `u32` | color, an index in the color table, `0xffffffff` by level |
| 56 | 6 × `f64` | the box around it |
| 104 | | its shape |

Shapes, from byte 104. A place is two `f64` in a 2D model and three in a 3D
one, in design units.

| Type | What | Shape |
| --- | --- | --- |
| 3 | line | two places. The same place twice is a point |
| 4, 6 | line string, shape | `u32` count, 4 bytes, the places |
| 11 | point curve | as 4. The first and last two places only steer the ends (Akima's curve) |
| 22 | point string | as 4 |
| 21 | B-spline poles | as 4. The knots are in the type 26 element before it, from byte 32 |
| 15 | ellipse | major and minor radius, rotation, center |
| 16 | arc | start angle and sweep in radians, then as an ellipse |
| 17 | text | `u16` length at 110, height at 136, rotation at 144, then its place, 2 bytes, the letters |
| 2, 7, 12, 14 | cell, text node, chain, complex shape | a header. The parts follow with the `0x4000` flag |

A rotation is one angle in a 2D model and a quaternion (w, x, y, z) in a 3D
one. A string that starts `ff fe` has two bytes that say how it is written:
`01 00` for one byte to a letter, else UTF-16. Without them it is one byte to a
letter.

An attribute linkage is `u8` words after this one, `u8` flags, `u16` who it
belongs to, then its data. `0x56d2` is a string: `u32` key, `u32` length, the
string. Key 1 is a name: a cell's, or a level's. Keys 19 and 20 are the labels
after a dimension's units and subunits, such as `'` and `"`.

## Dimensions

A type 33 element is a dimension. It keeps the points it measures and how it is
to look, not its lines or its text, so those have to be worked out. This is the
element in a 2D model; in a 3D one it wasn't seen, and is left out.

| Offset | Type | What |
| --- | --- | --- |
| 133 | `u8` | kind: 1 straight, 5 and 6 the size of an angle and of an arc, 7 and 8 places along an angle and along an arc, 53 the arrow of a note |
| 135 | `u8` | how many points |
| 138 | `u8` | `0x10`: an arc that goes clockwise |
| 160 | `f64` | height of the text. This and the sizes below are in design units |
| 185 | `u8` | decimals of the length, in the low four bits |
| 192 | `f64` | room between the line and the text above it |
| 200 | `f64` | room between a point and the line that comes from it |
| 208 | `f64` | how far that line goes past the dimension's own |
| 224 | `f64` | tail of an arrow that points in from outside |
| 232, 240 | `f64` | length and width of an arrowhead |
| 264 | `u32` | style. `0x8000`: arrows and text stay between the points. `1`: a line between them even when the arrows are outside |
| 272 to 296 | 4 × `f64` | which way it faces, as a matrix by rows |
| 304 | | the points, 48 bytes each: a place, then at 24 the offset, an `f64` |

- **Straight.** The first column of the matrix is the way it measures, which
  needn't be the way from one point to the other, and the length is only what
  lies along it. The dimension's line is the first point's offset away, along
  the second column, which may be on either side.
- **Along an arc.** Its points are the center, the start, and any point on the
  ray where it ends. The line's radius is the start's distance from the center
  plus the second point's offset. The text is the length at the start's own
  radius, not at the line's.
- **A note.** A line through its points, with an arrowhead at the first. The
  note's text is a text element. The dimension is there twice, once as part of
  the note and once by itself.

Text sits above the middle of the line. When it and the two arrows don't fit
between the points, and the style lets them out, the arrows point in from
outside, and the text goes above the first point's tail, which is made longer
to go under it. MicroStation turns text to read from the bottom of the view;
here that is a map with north at the top. How wide text is depends on the font,
which isn't read: 0.85 of its height a letter is used.

A dimension with too few points, one for a straight one and two for the
others, was started and never finished. MicroStation doesn't show it.

## Tables

A type 96 element starts a table, and the type 95 elements after it are its
rows. The table's kind is in the level field: 1 for levels, 7 for line styles.
The `u32` at 40 is zero for the file's own table; the others are copies of the
tables of files it references.

| Level row | |
| --- | --- |
| 32 | `u32` level number |
| 48, 52, 56 | `u32` style, weight and color of what is drawn by level |
| linkage `0x56d2`, key 1 | its name |

A line style row has its number at 92 and its name from 96, in UTF-16. The
color table is a type 5 element on level 1: 256 colors of three bytes, red
first, from byte 36.

## Units

The model header's stream is in pages of 4,096 bytes. The header is a type 66
element at the start of the second page, 4 bytes in:

| Offset | What |
| --- | --- |
| 52 | `u32` flags. `0x40`: a 2D model |
| 80, 88 | `f64` master units to a number of meters: 3937 to 1200 for US survey feet |
| 112, 120, 128 | `f64` global origin, in design units |
| 224 | `f64` resolution: design units to one storage unit |
| 232, 240 | `f64` storage units to a number of meters |

Design units in a master unit are `resolution × (232 / 240) × (88 / 80)`, and a
coordinate is `(stored − origin) / that`.

## Not read

Dimensions of angles, multilines, shared cells, B-spline surfaces and solids
are counted and left out. Raster images and referenced files are files of their
own. Which grid the coordinates are on isn't read: the drawing goes where the
job's grid is, like a `.dwg`.
