# The DWG reader and writer

This folder reads AutoCAD and Civil 3D drawings (`.dwg`) in the browser, and writes new AutoCAD drawings
for the DWG plans, with no AutoCAD, no Civil 3D and no commercial DWG library. It is `c3d-dwg` and the model-space part of `dwg-plot`, both written for
C3DExtractor by the same author and brought here under the same Apache-2.0 license as the rest of
OpenFieldView. It is plain JavaScript with no dependencies; `index.d.ts` and `draw/model.d.ts` give
the app its types.

It is clean-room work from DWG files only. Nothing here comes from decompiled Autodesk software, from an
Autodesk SDK or from LibreDWG's source. What was found about Civil 3D's own objects, and how sure each
finding is (Seen, Inferred or Unknown), is written up in the source project's format notes,
`docs/civil3d-dwg-format.md`, which aren't published here. Comments in this folder that name that file,
or "sample T" and "sample R" (two private test drawings), refer to them.

## What it reads

| Area | Status |
| --- | --- |
| Files saved in the 2004, 2010, 2013 and 2018 formats (AC1018, AC1024, AC1027, AC1032) | Read and write |
| Files saved in the 2007 format (AC1021), and 2000 or older | Not read |
| Classes, object map, object framing, common entity and object data, handle streams | Read |
| Lossless rewrite of a whole drawing (objects it doesn't understand are copied bit for bit) | Write |
| Civil 3D COGO points: number, easting, northing, elevation, raw description | Read and edit |
| COGO point attributes: full description and its format, point style, label style, layer, marker and label rotation, dragged label offset | Read |
| Lines, arcs, circles, ellipses, polylines, splines, solid fills, hatch boundaries, text, blocks | Read (`draw/`) |
| Civil 3D objects (surfaces, alignments, parcels, labels) as Civil 3D last drew them: their display cache | Read (`draw/`) |
| Point group membership, user-defined property values, parcels as data | Not decoded |
| A new drawing: layers, linetypes, text styles, blocks, points, lines, polylines, circles, arcs, text, inserts, solid hatches, a paper space layout with viewports, header variables | Write (`author.js`), 2018 format only |

## Where things are

| Module | What it does |
| --- | --- |
| `container.js` | The file's container: encrypted header, page map, section map, pages |
| `lz.js` | DWG's LZ77, both ways |
| `bits.js`, `bitwriter.js` | Bit-code reader and writer |
| `dwg.js` | `openDwg()`: classes, object map, object framing |
| `write.js`, `edit.js` | `writeDwg()` and re-encoding one object after an edit |
| `graphics.js` | An entity's display cache (proxy graphics) |
| `aecc/points.js`, `aecc/styles.js` | `cogoPoints()` and the label style fields it needs |
| `aecc/points-edit.js` | `editPoints()`: change a point, moving its display cache to match |
| `draw/decode.js` | Decoders for AutoCAD's own entities and tables |
| `draw/proxy.js` | A display cache as lines, fills and text |
| `draw/model.js` | `modelSpace()`: everything in model space, flattened to lines, fills and text in drawing coordinates |
| `author.js`, `header.js`, `objcodec.js`, `schema.js`, `types.js` | `new Drawing(seed)`: a new drawing written object by object, from the survey-template branch of `c3d-dwg` |
| `seed/blank-2018.dwg` | The empty AutoCAD drawing `author.js` starts from (ACadSharp's, MIT License, see `seed/NOTICE.md`) |
| `fixture.js` | A made-up drawing for the tests, built object by object: the seed is the only drawing file kept in this repository |

## Found while bringing it here

| Finding | How sure |
| --- | --- |
| In a display cache, the Unicode text chunk (type 36) holds its height, width factor and oblique angle (three doubles, 72 bytes in) ahead of the text (96 bytes in), like the one-byte text chunk. `draw/proxy.js` read it text first before | Seen: all 5,383 such chunks in five public Civil 3D sample drawings |
| A label's background mask is a box of two or four triangles drawn just before the label's text, which starts inside it. Its color is not always 7: in one drawing every point label's mask was color 250, and `draw/proxy.js`, which knew a mask by color 7, drew each as a gray box where the words should be. Masks are now known by shape and place | Seen: 277 of 402 point labels in that drawing; color 7 in the five public samples |
| A pattern hatch keeps each line of its pattern (angle, base point, offset to the next line, dashes) already scaled and turned by the hatch's own scale and angle, in its own plane: ANSI31 at scale 4 holds an offset of (−0.354, 0.354), the pattern's 0.125 turned 45° and times 4. `draw/model.js` draws a pattern from these as they are | Seen: all 19 pattern hatches in one Civil 3D drawing (ANSI31, ANSI37, AR-CONC, AR-HBONE, AR-PARQ1) |
| A drawing saved with `PROXYGRAPHICS` 0 keeps no picture of its Civil 3D objects: each one's display cache is a box and the object's class name as text, such as `AeccDbCogoPoint (AeccLand130)`. `draw/model.js` leaves these out and counts them as "saved without its picture" | Seen: the same five drawings |

## Tests

`npm test` runs the unit tests. To also check real drawings, name them in `DWG_TEST` (separated by the
system's path delimiter):

```
DWG_TEST=/path/to/drawing.dwg npx vitest run src/dwg
```

Each one is opened, rewritten and compared object by object, its point database is read to the end, two
of its points are edited, and its model space is flattened.

## Credits

Container details were cross-checked against CivilCraft's clean-room cc-dwg (Apache-2.0) and the Open
Design Alliance's public DWG specification.
