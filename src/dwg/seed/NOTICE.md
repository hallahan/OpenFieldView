# Seed drawing

`blank-2018.dwg` is an empty AutoCAD 2018-format (AC1032) drawing saved by AutoCAD 2021. It is
`samples/sample_base/empty.dwg` from ACadSharp (https://github.com/DomCR/ACadSharp), MIT License,
Copyright (c) 2021 Albert Domenech. It holds only AutoCAD's default objects (layer 0, Standard
styles, the Model/Layout1/Layout2 layouts, visual styles, scales). `../author.js` starts every new
drawing from it (OpenFieldView's DWG plans, `src/export/dwgout.ts`), so new files carry AutoCAD's own defaults instead of hand-made ones.
