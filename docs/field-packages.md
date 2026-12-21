# Field packages for the data collector

A field book's owner puts together a field package at `/package/<book>`
(`src/app/Package.tsx`). The choices are saved with the book (`books.package`,
JSON, `src/fieldpackage.ts` `FieldPackage`). Anyone who can open the book can
send the package to a controller.

## What Trimble Access reads

- Data lives in `Trimble Data` (Android: the controller's own storage; Windows:
  `C:\ProgramData\Trimble\Trimble Access\Trimble Data`). Each project is a folder
  in `Trimble Data/Projects`. Feature libraries (.fxl) and geoid models (.ggf) go
  in `Trimble Data/System Files`.
- New job, **From JobXML**, reads the coordinate system from the file's
  `Environment` and the points from `Reductions` (as keyed-in points). Trimble
  Business Center exports jobs for the field the same way: an empty `FieldBook`,
  the points, and the `Environment`.
- Trimble Access on Android can't show a .dwg that is copied to it, but it shows a .dxf.

## What the package holds

- One JobXML file for each job to start. Its `Environment` is copied from a
  JobXML file in the book (coordinate system, site calibration, display units),
  with `AssociatedFiles` pointing at the package's feature library and drawings.
  Points come from JobXML files (their `Reductions` points, features included),
  from .job files (reduced here, as the map does), and from points files (CSV).
  Each source gives all of its points, its control and keyed-in points, or the
  points named ("1-100, CP*, BM 5"). The first point of a name wins.
- Book files copied as they are. A .dwg and the book's sketch become .dxf.
- The feature library: shared by the site, or a .fxl in the book.
- A read-me with the steps.

## Getting it onto the controller

- **Send to controller** (`src/controller.ts`): where the browser can write to a
  folder (Chrome and Edge; Chrome on Android since 132), the person picks
  Trimble Data once and the browser remembers it. A file the package made is
  replaced when it changes. A file copied from the book is never written over if
  the controller's copy is different, because that copy may hold the crew's work.
- **Download as a zip**: `Projects/<project>/…` and `System Files/…`, to unzip
  into Trimble Data.

Every file the package makes starts with `MADE_MARK`. When the project folder
is added back to the book from the field, those files are left out
(`src/fieldbook.ts`), so only the crew's files are uploaded.

## Not checked yet

- That Chrome on Android lets a page write into Trimble Data.
- That Trimble Access lists a project folder it didn't make itself.
- That Trimble Access builds a job from these JobXML files with the calibration
  in place, and shows the .dxf files that `ActiveMapFiles` names.
