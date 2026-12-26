# OpenFieldView

A free and open source way to get field data off your data collector, onto a map, and into the cloud, without paying for a SaaS subscription. It reads Trimble JobXML (`.jxl`), Trimble Access job files (`.job`, see [docs/job-format.md](docs/job-format.md)), Trimble Business Center projects (`.vce`, see [docs/vce-format.md](docs/vce-format.md)), Carlson SurvCE / SurvPC raw data (`.rw5`), points in a text file or an Excel workbook (`.csv`, `.txt`, `.xlsx`), AutoCAD, Civil 3D and MicroStation drawings (`.dwg`, `.dxf`, `.dgn`), alignments (LandXML, `.rxl`), shapefiles and GNSS logs (RINEX, `.T04`, see [docs/t04-format.md](docs/t04-format.md)), and will grow to cover other data collector formats. [What it reads](#what-it-reads) lists them all.

Try it at https://openfieldview.org/. The [docs](https://openfieldview.org/docs) explain every part of the app for the people who use it, and [Getting Started](https://openfieldview.org/docs/getting-started) walks through it in eleven steps; this README is the longer version, with how things work.

There are two ways to use it:

- **Open a file without an account** at https://openfieldview.org/viewer. The file is read in the browser and never leaves the device.
- **Keep a job's files in a field book.** With a free account, a field book holds a job's field files, map layers and photos together, day by day, at one address the crew can open. See [Field books](#field-books).

Open a job, a project, a list of points, or a `.dwg` with COGO points in it, either way and you get:

- its points on a MapLibre map (streets, satellite, topo or grid lines basemap), colored by code
- linework built from the points' feature codes, styled from a Trimble feature library (`.fxl`) if you add one, with each line's properties a tap away
- the measurements behind the points, each with its own switch under **Field measurements** in **Layers** (both start off, and stay on once you switch them on): a line from every total station setup to each point shot from it (dashed to a backsight that was only sighted), and the GNSS baseline from the base to each point measured from it
- a surface (DTM) of the ground shots and breaklines, as contours, elevation colors or hillshade, flat or tilted in 3D, with crossing breaklines marked, see below
- a plan of the job as a PDF, or as a DXF or DWG drawing for CAD, at a standard scale on a letter, 11 × 17, 22 × 34, 24 × 36 or record of survey sheet, or as the sketch for a corner record, with the sheet shown as it will be saved, see below
- **Draft with AI**: tell Claude how the plan should be drafted (line weights and types, symbols, labels, the sheet's turn, notes, leaders, bearings and distances, a legend) and watch the sheet change; the drafting never changes the survey data, see [Draft with AI](#draft-with-ai)
- a searchable point list with each point's position, field-captured feature attributes, and every raw attribute in the file
- links that open a point, or the job, in Google Maps, Apple Maps or Organic Maps, see below
- metadata about the job: job properties, coordinate system, units, record counts, time span, and bounds
- KML and KMZ files (survey areas, control, limits of work) drawn under the job as map layers, see below
- the linework and text of a CAD drawing (`.dwg`, `.dxf`, `.dgn`), an alignment with its stations, or a shapefile, drawn under the job as a map layer, see below
- **Draw**: lines, polygons, rectangles, circles, points and notes drawn on the map by tapping or by typing CAD-style commands, to mark a working area or leave a note for the crew, see [Drawing on the map](#drawing-on-the-map)
- **Measure**: tap two points, two corners of anything drawn, or any two places on the map for the bearing between them and the distance on the grid and on the ground, see [Measuring on the map](#measuring-on-the-map)
- lengths in US survey feet or meters, as each person chooses, see [Units](#units)
- **Use with AI**: Claude, ChatGPT, Gemini and other assistants can read a field book from its link alone or through a connector, and an assistant working in the browser can drive the map, see [Use with AI](#use-with-ai)
- **AI layers**: with a field book's AI key an assistant can add to it (a record map placed on the ground, shapes and notes, a corrected copy of the points), kept apart from the field files and marked as AI; it can never change the survey data, see [AI layers](#ai-layers)
- a Calibration tab for GNSS jobs: site calibration parameters, the point pairs and their residuals, checkshots on control, and the RTK bases (mount point, virtual base, reference station) the job was measured from

Files are always parsed in the browser. Only the files you add to a field book are uploaded.

**The map page** has a bar across the top with the field book's name and day, **Draft a plan**, **Share**, **Settings**, Help and You (lengths in feet or meters, storage). On the left, **Files** is the one place files go in, whatever they are (jobs, points files, drawings, map layers, photos), and **Layers** switches on and off what is drawn: each file, the linework, the surface (made only when you press **Make a surface**), and the field measurements. The points and lines of every job switched on are listed on the right under **Features**; tap one, there or on the map, for its details in the same place. **Basemap**, **Measure**, **Draw** and **3D** are in a row of their own under the top bar, with zoom, north up and Find my location at its far end, so nothing floats over the map. **Menu**, first in that row, puts the left panel away for all of the map and brings it back; each device remembers which, and the map keeps the job where it was on the screen. Where the screen is narrower (the controller, a small laptop), Features becomes the left panel's third tab, and tapping a point with the panel put away brings it back.

**On a phone** the top bar keeps the OpenFieldView name and the field book's buttons as icons (Draft a plan, Share, Settings, Help, You). Under it one row holds every map button: **Basemap**, **Measure**, **Draw**, **3D** (press again to look straight down), zoom out and in, north up and find my location, so nothing floats over the map but its scale (bottom left). The menu is a drawer under the map, with a slim bar on top; the field book's name moves to the top of **Files**, with the day picker on a row under it. **Files**, **Layers** and **Features** are pinned to the foot of the screen: each opens the drawer on itself, and tapping the one that is showing puts the drawer away for all of the map. There are three ways to share the screen: all map, the two together, and all menu. The bar's **up arrow** gives the menu more of the screen and its **down arrow** the map, a step at a time. Drag the bar to give the map or the menu more of the screen, and the split is remembered on the device. Let go near the foot of the screen and the drawer is put away; near the top, it takes the screen. Picking a point on the map opens Features beside the map to show the point's properties.

## What it reads

| Files | | Read by |
| --- | --- | --- |
| Trimble Access | `.job`, JobXML `.jxl` | `src/job.ts`, `src/jxl.ts` |
| Trimble Business Center | `.vce` and its `.vce~` backup, objects copied out of a project `.vcl`, data exchange file `.asc` | `src/vce.ts`, `src/asc.ts` |
| Carlson SurvCE / SurvPC | `.rw5` | `src/rw5.ts` |
| Points files | `.csv`, `.txt`, `.xlsx`, `.xls` | `src/csv.ts`, `src/xlsx.ts`, `src/xls.ts` |
| AutoCAD, Civil 3D, MicroStation | `.dwg`, `.dxf`, `.dgn` | `src/dwg/`, `src/dxf.ts`, `src/dgn.ts` |
| Alignments | LandXML `.xml`, Trimble road `.rxl` | `src/alignments.ts` |
| GNSS logs | RINEX 2 and 3 observations `.26o`, `.obs`, `.rnx`, compact ones `.26d`, `.crx`, their orbits `.26n`, `.nav`, all of them also as `.gz`; Trimble `.t04` | `src/rinex.ts`, `src/hatanaka.ts`, `src/t04.ts` |
| Shapefiles | `.shp` with its `.dbf` and `.prj`, or a `.zip` of them | `src/shp.ts` |
| Map layers | `.kml`, `.kmz`, `.geojson` | `src/kml.ts`, `src/geojson.ts` |
| Control and levels | NGS datasheet `.ds`, digital level `.dat` (M5) | `src/datasheet.ts`, `src/level.ts` |
| Feature libraries, geoid models | `.fxl`, `.ggf` | `src/fxl.ts`, `src/geoid.ts` |

What a file is comes from what is inside it, not from its name. When a whole folder is added to a field book, a file whose name could mean anything (`.txt`, `.xml`, `.zip`, `.xlsx`, `.dat`, `.json`) is kept only when there is something to draw or list in it.

**GNSS logs** become a point each, at a position worked out in the browser. Where the log puts itself is on the map within a second or two; when the stations have been fetched, a few seconds later, the log is measured from the nearest two stations of the NOAA CORS Network that have its day, within 80 km (50 miles): for an hour or two in the open that is usually within 0.1 ft across and 0.3 ft in height. A log too short for that, or with no station near it, is placed from its own satellite measurements, usually within 1 to 2 ft in the open and a few feet under trees. The point's details say how it was placed, how far off it may be, and what date the coordinates are for: coastal California moves by about 0.1 ft a year in NAD83, so a log of this year is up to a couple of feet from a list made for 2010. Where a project or points file beside the log has the coordinates of its station, those are used, so the log agrees with the job.

The log stays on the device. What the app asks for is a station's file of a day, NOAA's list of station coordinates and, for a RINEX file without its navigation file (`.26n`), that day's orbits. They come from [NOAA's public storage](https://registry.opendata.aws/noaa-ncn/), which is at Amazon, so NOAA and Amazon can see which station and day was asked for. A day is there soon after it ends; a log in a field book that was too early for it, or was added without a connection, is worked out again when its owner next opens the book. Files you download yourself work too: drop them in with the log. See [docs/t04-format.md](docs/t04-format.md#from-measurements-to-a-position).

## Field books

A field book is a light collection of everything for one job: data collector files, KML and KMZ layers, photos, feature libraries and geoid models. It isn't a project to set up; make one, name it, and drop files in.

- **One address.** Each book lives at `openfieldview.org/b/<code>`, where the code is six random letters and digits. Anyone with the link can open it on a controller, a phone or a desktop, without an account. **Share** fills the screen with the whole link, the password if there is one, and a big QR code of the link, so the crew standing by can open the book by pointing a phone's camera at the screen. The owner can add a simple view password for the crew (kept readable, so Share can show it to those who can already open the book). Whoever can open a book can add files to it, signed in or not, unless the owner switches off **Others can add files** under **Settings**; what they add counts toward the owner's storage. Only the owner can delete files, rename the book or change its settings, and a file sent again is a new version, so nothing is overwritten.
- **Day by day.** Every day with uploads has its own address, `…/b/<code>/2026-12-19`, which shows the book as it stood at the end of that day. The plain address is always the latest. Files added or updated on the day you're looking at are marked **New** and **Updated**.
- **What changed.** From a book's second day on, **Show what changed since** marks the day's work on the map: a ring around each point that's new (green), moved (orange, with a line back to where it was) or re-coded (blue), and a red cross where a point that's gone used to be. A list under it says how far each point moved and what its code was, and a tap goes to the point, zooming in until the move can be seen. The comparison is with the day before unless you pick an earlier one, and it's part of the address (`…/b/<code>?since=2026-12-14`), so the link you send shows the same thing. Points are matched by name within a file and its versions, never across files; a point with the same name and a different position has moved.
- **Versions.** A file you upload again becomes a new version of the one before instead of a second file. It's matched by name, and for job files by content: a job saved under a new name that shares most of its measured points with one in the book is taken as the same job. Keyed-in points don't count, since every job on a project starts from the same control. A Business Center project (`.vce`) and a points file are matched by name alone, because they hold points of jobs that are files of their own. A file that's byte for byte the same as one already there is skipped. Earlier versions stay in the book and can be downloaded. A wrong guess is put right under the file's versions: split the newest one off as its own file, or say which file it's a newer version of.
- **Layers.** Every file has a checkbox to switch it on and off. Every job file and points file switched on is shown in full, all at once: points colored by code, linework, details on a tap, shot lines, calibration and the surface. Under **Features** each file's points are listed under its name, and a point's details say which file it's in. A line is only ever built from one file's points, so a line coded across two days' files stops where each file does. One of them leads: its coordinate system, units and placing are the page's (a job ahead of a points file, then the latest and biggest). A file switched off leaves the map.
- **Photos.** Photos are listed in the book and shown with the point whose attributes name them. To save space they're shrunk to 2000 pixels on the long side before upload, keeping the EXIF and XMP data (time, GPS position, camera). **Keep original photos** on the Account page turns that off.
- **A sketch.** What the owner draws on the map with **Draw** is saved into the book as `Sketch.sketch.json`, a file like any other: everyone who opens the book sees it, each save is a new version, and an earlier day's address shows the sketch as it stood then. See [Drawing on the map](#drawing-on-the-map).
- **An AI assistant can read it.** Paste the book's address into a chat with an assistant that can open web pages and it can list the days and files, look through the points, measure and say what changed. See [Use with AI](#use-with-ai).
- **A whole folder at once.** **Add a folder** takes a job folder from the controller, photos included, and uploads only what the book doesn't have yet. Chrome on Android remembers the folder, so the next day is **Add again** and one tap to allow it. Dropping a folder on the page does the same on a desktop.
- **All of it as one zip.** **Download all as a zip**, under the list of files, saves the latest version of every file in the book side by side in one folder (`<book name>/<file>`), with a page that lists what each file is. That is the field package: unzip it on the data collector. Earlier versions stay in the book. Anyone who can open the book can take it, and an earlier day's address gives the book as it stood at the end of that day. The zip is put together in the browser from the same downloads the page offers one by one, so a book over 2 GB has to be taken file by file.

Each account has an upload limit (100 MB unless the site's admin changes it), and the Account page shows how much is used. A single file can be up to 95 MB.

### The showcase and the guided tour

`/showcase` lists field books of simulated surveys, for anyone to look around in, and `/tour` walks through them. Each book says it is simulated on its card, on its page, in a text file among its files and in its drawings, and takes no files from others. The places, the ground under them and any record map named are real; the measurements are made up by the generator in `showcase/`, in OpenFeatureLibrary codes.

- **A showcase book** is an ordinary field book whose showcase details (`books.showcase`) an administrator has filled in: what kind of survey it is, where, what to look at and what it was built from. On a site with none, the showcase page says so and the tour leads to Getting Started.
- **The tour's stops** are kept with those details. Each opens its book at one place, with a card that says what is shown and one thing to try (`src/tourcard.ts`). `showcase/tour.ts` holds the words.
- **Its card's picture** is chosen, not the plain map the page draws for other books: `showcase/covers/<key>.jpg`, taken from the view in `showcase/covers.json` (the aerial photo or the topo map in 3D, without point numbers). The seeding sends it, and the page leaves it alone.
- **Making them.** `npx vite-node showcase/build.ts` writes the books' files, and `npx vite-node showcase/seed.ts -- --url <site>` files them on a site. `--words` changes only what the showcase and the tour say, and the cards' pictures. The Civil 3D drawing in the State Route 198 book was made by Civil 3D itself (`showcase/civil3d/make.mjs`), and is kept so the books can be built without it.

### What's stored where

Accounts, field books and the list of files are in a Cloudflare D1 database. The files themselves are in a Cloudflare R2 bucket, laid out to be read by a person (on [a server of your own](#running-your-own), a folder on it laid out the same way):

```
<email>/<book code>-<book name>/<upload time, UTC>/<file>
```

Uploading a file again adds a new folder with a later time; nothing is overwritten. Beside each survey file is its table of points, `<file>.points.tsv` (see [Use with AI](#use-with-ai)), which counts toward the account's limit. The feature libraries the admin shares with everyone sit beside the accounts' folders, in `shared/feature-libraries/`. A file sent with a problem report is in `reports/<report>/`, where only the admin can read it. Account passwords are stored as salted PBKDF2 hashes, and a signed-in session is a cookie. A field book's view password is checked against its hash too, and is also kept as typed so Share can show it to the crew.

### Running your own

The site's admin gets an **Admin** page: every account with its usage, a per-account upload limit, set a password, disable or delete an account, a cap on the whole site's storage, **Pause signups**, **Feature libraries for everyone** (see "Linework from feature codes" below), and **Problem reports**: each report with its issue, the file that came with it, and a switch to stop taking them. Signup is protected by Cloudflare Turnstile and rate limits. Setup steps are in [docs/cloudflare-hosting.md](docs/cloudflare-hosting.md).

The site also runs on a computer of your own, without Cloudflare: on Windows, double-click **OpenFieldView Server.cmd**. It starts the server and opens the site in a browser, with nothing to set up. Uploaded files go to a folder on that computer, and the admin can change the folder, or send them to a Cloudflare R2 bucket, under **Where files are kept** on the Admin page. See [docs/own-server.md](docs/own-server.md).

## KML, KMZ and GeoJSON map layers

Drop one or more `.kml`, `.kmz` or `.geojson` files on the page, or pick them with **Open files** (or **Add files** in a field book), to show them as context under the job. They're drawn with their own KML styles: line colors and widths, polygon fills and outlines, point icons tinted and scaled, and point labels. Icons bundled in a KMZ are used as they are; Google Earth's stock icons (pushpins, paddles, shapes) are drawn as look-alikes rather than fetched from Google, so layers work offline. Image overlays (`GroundOverlay`) bundled in a KMZ are draped on the map. Folders can be switched on and off as in Google Earth, and anything hidden in the file starts hidden. Tap a placemark for its description (cleaned of scripts; images show only when bundled in the KMZ), or its `ExtendedData` when it has none. Network links, 3D models, photo and screen overlays aren't shown.

KML positions are WGS84 by definition, and are drawn as they are. Many survey KMLs are really NAD83(2011) latitudes and longitudes, though, which sit about 1.5 m off the imagery in California. A layer whose name or description mentions NAD83, or that was exported from Trimble Business Center, is read as NAD83(2011) and shifted to WGS84 the same way as the job's points (and not at all when that shift is switched off). The choice is under each layer and is remembered for the file.

A GeoJSON file is drawn the same way, with each feature's properties a tap away and the colors of [simplestyle](https://github.com/mapbox/simplestyle-spec) where it has them. One that names a state plane zone or UTM, as older programs write, is moved to where it is.

In a field book, KML and KMZ files are kept with the book's other files. Opened without an account, layers stay for the session.

## Trimble Access job files (JOB)

A `.job` is the controller's own binary file, so it can be opened straight off the data collector without exporting JobXML first. Trimble doesn't publish the format; [docs/job-format.md](docs/job-format.md) is what has been worked out by comparing jobs with JobXML exported from them. OpenFieldView translates the job to JobXML and shows it the same way: points, codes and feature attributes, edits, renames and deletes, GNSS shots with their precisions, satellites and tilt, averaged points, the site calibration with its residuals, and the RTK bases.

A job stores what was measured, not the coordinates Trimble Access shows, so OpenFieldView reduces each GNSS shot itself (base, vector, antenna height, tilt) and projects it with the job's coordinate system and calibration. On the jobs it has been checked against, positions, grid coordinates and elevations agree with Trimble's JobXML to 0.01 mm.

Elevations need the geoid model, which isn't in the job: the job only names it (`g18us` for GEOID18). OpenFieldView serves the usual ones itself, so a job's GNSS points get elevations with nothing to add (see [Geoid models](#geoid-models)). For any other model, open or drop its `.ggf` from the controller's `Trimble Data/System Files` folder once; it's kept on the device and used ahead of the site's own. Without either, measured points have a position and an ellipsoid height but no elevation.

### Geoid models

| Model | Where | From |
| --- | --- | --- |
| GEOID18 | Lower 48, Puerto Rico and the Virgin Islands | NOAA National Geodetic Survey |
| GEOID12B | Lower 48, Alaska, Hawaii, Guam and the Northern Marianas, American Samoa, Puerto Rico and the Virgin Islands | NOAA National Geodetic Survey |
| CGG2013a (NAD83(CSRS)) | Canada (CGVD2013) | Natural Resources Canada |
| HTv2.0, epochs 2010, 2002 and 1997 | Canada (CGVD28) | Natural Resources Canada |

They are in `public/geoid/`, cut into tiles of 120 by 120 grid cells (2° for the US models, 4° for Canada's), about 30 MB in all. Opening a job fetches only the tiles around its points, a few kilobytes each, and the region (lower 48, Alaska...) is chosen by where the points are. They're plain static files, so a copy of OpenFieldView deployed anywhere has them, with no setup. Heights are within 0.05 mm of NOAA's grids and as NRCan publishes theirs (whole millimeters), and they're interpolated the way Trimble Access does: on the jobs checked, GNSS elevations match Trimble's JobXML to 0.01 mm.

`node scripts/geoids.mjs` downloads the agencies' grids (NOAA's from geodesy.noaa.gov; NRCan's from the PROJ project's copy on GitHub, since NRCan's own page needs a sign-in), checks each against the SHA-256 the tiles were made from, and writes the tiles; `--check` compares every node with what's committed. To add a model, add it to the list at the top of the script. GEOID18 and GEOID12B are in the public domain. CGG2013a and HTv2.0 contain information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).

Total station shots are reduced from the setup, backsight and observations the way Trimble Access does it: the prism constant and atmospheric correction on the distance, curvature and refraction, each reading turned from the backsight reading on its own face, and the scale factor along the line. Both faces, rounds (mean turned angles), traverses of many setups and adjusted points are read, and where several records share a point name the point is chosen by Trimble Access's own search rules. On a traverse of 26 setups the 36 points agree with Trimble's JobXML to 0.1 mm: the scale along each shot uses the setup's height above the ellipsoid, its elevation plus the geoid height (without the geoid model the elevation stands in, about 5 parts per million out). Stakeouts show what they were staked to and how far off they are, and resections, instrument heights measured to a notch and Trimble's correction for the shape of a 360° prism are read too. Jobs from Trimble Access 2021 on can be opened; the format notes list what's still open. A field book keeps the `.job` file itself, along with a geoid model's `.ggf` if you add one.

## Carlson raw data (RW5)

An RW5 is a log of the raw observations, so OpenFieldView reduces them itself: side shots and traverses (`SS`, `TR`) from the occupied point and backsight (`OC`, `BK`, `LS`), angle sets (`BD`, `FD`, `FR`, `BR`) averaged across faces and sets, stored points (`SP`) and GPS positions (`GPS`, with their `--GS` local grid and `G0`-`G3` / `--HRMS` quality). Angles right are taken as circle readings from the backsight's, as SurvCE writes them, and the `MO` record's units, south azimuths, scale factor and curvature setting are applied. A shot to a point that's already known is kept as a check shot and doesn't move it. Each point's description is its code, so linework works as for a JXL, and `--` notes after a shot appear in its properties.

An RW5 doesn't say which coordinate system it's in, so pick one under the point list. It defaults to NAD83(2011) California zone 3, and the last one used is remembered on the device. The distance unit comes from the file and can be changed there too. Then:

- grid coordinates in that zone are placed on the map, like a JXL's grid-only points
- when GPS points carry both lat/long and a local grid, the rest of the job's local grid is fitted to them (a 2D similarity transformation), so total station work on a localized, assumed grid lands in the right place
- otherwise, assumed coordinates such as N 5000, E 5000 don't fall in the zone, so they're left off the map rather than drawn hundreds of miles away

## Points files (CSV, text and Excel)

A list of points in a text file opens like a job: one point to a line, as point, northing, easting, elevation, description (**PNEZD**) or point, easting, northing, elevation, description (**PENZD**). Commas, tabs, semicolons or spaces can separate the columns, a description in quotes can hold commas, and the elevation and description can be left out. A header row and lines starting with `#` are fine. Any `.csv` is read this way, and so is a `.txt` or `.pts` whose lines look like points. In an Excel workbook the first sheet that is a list of points is read. One that isn't a list of points (a report, a timesheet) is kept with the book and left off the map. A points file uploaded again under the same name is a new version of it; unlike a job, it's never matched by its contents, since a list of a job's points is a file of its own. The description is the point's code, so linework, the surface and the PDF plan work as for a job.

Such a file says nothing about itself, so three things are settled under the point list:

- **Coordinate system.** Pick one from the list (the six California zones of NAD83(2011) and UTM zones 10 and 11) or type an EPSG code or a proj4 string. It starts as California zone 3, or as the one used last on the device.
- **Distance units.** US survey feet unless you choose international feet or meters.
- **Columns.** A header row that names northing and easting (or Y and X) settles the order. Without one, the order is the one that puts the points inside the coordinate system: in a state plane zone or UTM, a northing read as an easting lands far outside it. Assumed coordinates fit neither way, so PNEZD is taken, and the choice is there to change.

The units and column order chosen last are remembered on the device. In a field book, the owner's choices are kept with the book's coordinate system, so everyone who opens the book sees the points in the same place. Points in assumed coordinates open in their own coordinates and can be placed by hand, like any other [job in assumed coordinates](#jobs-in-assumed-coordinates). 

A list of latitudes and longitudes is read too, when its headings say so or its numbers can't be anything else, in decimal degrees or in degrees, minutes and seconds. Its points are taken to be NAD83(2011), and get grid coordinates in the coordinate system chosen. A column of epochs or units is read when its heading says that is what it is.

An NGS datasheet (`.ds`) is a list of control marks: each is put at its published position, not at one a later adjustment replaced, with its elevation, epoch, setting, stamping and description among its properties.

## AutoCAD and Civil 3D drawings (DWG and DXF)

A `.dwg` is read in the browser, with no AutoCAD or Civil 3D and nothing sent anywhere. It is two things at once:

- **Its COGO points are a list of points.** A Civil 3D drawing's COGO points open like a points file: number, northing, easting, elevation and raw description, with the description as the point's code, so linework from codes, the surface and the plans work as for a job. A point's panel adds what the drawing says about it: its full description and description format, layer, point and label style, and rotations. As with a points file the coordinate system and units are chosen under the point list (the reader doesn't take them from the drawing), and points in assumed coordinates open on a plain grid and can be placed by hand.
- **Its model space is a map layer.** Lines, arcs, circles, ellipses, polylines (filled where they have a width, as AutoCAD draws them), splines, solid fills, hatches (a patterned one in its pattern's strokes, or as a light fill inside its boundary where the pattern is too dense to draw), text, AutoCAD points and blocks are drawn under the job in the drawing's colors, darkened where they'd vanish on the street map. Text is its true size on the ground: it reads when you zoom in, and is a faint stroke where it would be too small to read. Each drawing is listed under the **Layers** tab with a switch, zoom and remove, and a **Layers** list that switches its CAD layers on and off. Tap anything to see what it is and which layer it's on. Layers that are off, frozen or set not to plot in the drawing aren't shown.

Open one with **Open files** or by dropping it on the page; in a field book, add it like any other file. A drawing with no COGO points is a map layer only.

**Where it goes on the map.** A drawing is in grid coordinates, so it sits where the open job's grid does: through the job's coordinate system, in the job's own coordinates on the plain grid, or wherever a job in assumed coordinates was placed by hand. It's taken to be in the job's units. With no job open it uses the field book's coordinate system, or the one chosen last on the device; if its coordinates fall outside that system (assumed coordinates do), it is shown on the plain grid instead. A drawing that can't be put where the open job is says so in its row.

**Civil 3D objects** (surfaces, alignments, parcels, pipe networks, their labels) are drawn from the picture of each that Civil 3D keeps in the drawing. A drawing saved with `PROXYGRAPHICS` set to 0 keeps no such pictures: the row then says how many objects couldn't be drawn. Set `PROXYGRAPHICS` to 1 in Civil 3D, save, and add the drawing again. COGO points don't need it: they are read from the drawing's point database, and the app draws them itself. Where the drawing keeps Civil 3D's picture of them, their markers and labels are drawn too, as Civil 3D last drew them: a label's words where Civil 3D put them, without the box of its background mask.

Read: drawings saved in the AutoCAD 2004, 2010, 2013 and 2018 formats (2018 is what AutoCAD and Civil 3D 2018 and later save). A drawing in the 2007 format, or 2000 and older, says so and asks for a **Save As** in the 2018 format. Not drawn yet: images, wipeouts (which only hide what's under them), 3D solids, dimensions, linetype patterns (a line with a linetype is dashed), paper space layouts, and external references. An arc is drawn as short chords that stay within a hundredth of a drawing unit of it.

A `.dxf` of any version is drawn the same way, as long as it was saved as text and not as a binary DXF. It holds Civil 3D's points and alignments only as the lines and text that were exported.

In a field book a drawing uploaded again under the same name is a new version of it. The reader is in `src/dwg/` and has its own [README](src/dwg/README.md).

## MicroStation, alignments and shapefiles

These are map layers like a drawing, listed under **Layers** with their own layers to switch, and with what the file says of each thing a tap away. One that says its unit and coordinate system is placed by them; the rest go where the job's grid is.

- **MicroStation** (`.dgn`): the first model of a V8 design, with its levels, colors, cells, text and dimensions. Bentley doesn't publish the format; [docs/dgn-format.md](docs/dgn-format.md) is what has been worked out. A V7 design says so and asks for a **Save As** in V8. Angle dimensions, multilines, shared cells and referenced files aren't drawn.
- **Alignments** (LandXML `.xml` and Trimble's `.rxl`): the centerline as straights, curves and spirals, with its stations marked, the points where curves begin and end, and any station equations. Tap one for its station, bearing or radius, and the elevation of its profile. A LandXML file's points are listed as points, and its parcels and plan features are drawn. Its surfaces aren't.
- **Shapefiles** (`.shp`): each needs the files of the same name beside it, the `.dbf` for its attributes and the `.prj` for its coordinate system. Add them together, or a `.zip` of them. In a field book the shapefiles of one folder become one `.shp.zip`, so a topo exported as forty of them is one row, with a layer for each.

## Digital levels

A level run (`.dat`, the M5 format of Trimble's DiNi) has elevations and no positions, so there is nothing of it to put on the map. In a field book its row says each line's benchmarks, setups, sight distance and misclosure, and sets the leveled elevations beside those of the book's points of the same names. In the viewer it is compared with the job that is open.

## Linework from feature codes

Points with the same line code are joined in the order they were measured, the way Trimble Access and Business Center do it. Control codes after a feature code shape the line: in Caltrans coding, `PCC1 BL` begins a line, `EL` ends it, `BC`/`EC` bracket a smooth curve (drawn as Business Center draws the same codes), `CL` closes it, `JP 1001` joins to point 1001, `R3` draws a rectangle from three shots, `C3` a circle through three points and `C2 1.5` a circle of radius 1.5 (in the job's units). A point can carry several codes (`BARB EL BARB1 BL`), and numbered strings (`PCC1`, `PCC2`) are separate lines of the same feature. When a job and the Business Center project made from it are both open, a line that is in both is drawn once, the way the project has it, since the office may have turned a guardrail or a tree line round to put its marks on the proper side.

Without a feature library the Caltrans control codes are used, and any code that ever carries one is treated as a line. Add a Trimble feature library (`.fxl`, as exported from Business Center's Feature Definition Manager) under **Feature library** to use its own control codes and draw each feature as the library defines it:

- colors from the feature or its layer (CAD white is drawn black on the street map, as on a white CAD background)
- line styles from their patterns: dashes, and decorations such as guardrail posts, fence crosses, wall notches and text, at a fixed paper size
- point symbols, polygon fills, and parallel offset lines such as a curb's back

Libraries are kept in the browser (IndexedDB), so each one is added once per device. When a job names the library it was coded with (`FeatureCodingRecord`), that library is picked automatically if it's on the device.

One library needs no adding. **OpenFeatureLibrary** comes with OpenFieldView and is listed as "(built in)": 368 codes of our own for boundary and public land (BLM) surveys, subdivision maps, ALTA surveys, topo, highways, site plans, utilities, streams and wetlands, mining and construction, with 147 symbols and 105 line styles drawn for it. It is free under the Apache License 2.0, so it can go in a public demo, on any crew's data collector, or into another library, with no one's permission. [Its reference](https://openfieldview.org/docs/feature-library) shows every code with its symbol or line style, its attributes and where to hold the rod, and links the feature libraries that Trimble and several state DOTs publish; those are theirs, so they are linked and never kept here.

- The file is `public/libraries/OpenFeatureLibrary.fxl`, a Trimble feature library like any other: copy it to the controller's *System Files* folder for Trimble Access, or open it in Business Center.
- Nobody is asked which surface a shot is on. Every code comes with the `Surface` its feature normally sits on (Ground for pavement, curbs and breaklines, Deck for a bridge deck, None for fences, trees, manholes and monuments), stored without a prompt because it is a required attribute with a default. The crew changes it only for the odd shot.
- Asphalt and concrete are told apart by the code, not by an attribute: `AC`, `ACB`, `ACP` and `ACA` are asphalt, `PCC`, `PCB`, `PCP` and `PCA` concrete, each on its own layer with its own line style. `EP` is for paving that is neither.
- **CAD template.** <a id="cad-template"></a>`public/templates/` holds the library as a drawing template: `OpenFeatureLibrary.dwt` for AutoCAD and Civil 3D and the same drawing as `OpenFeatureLibrary.dxf` for Carlson and others, with the library's 51 layers, 104 linetypes (`OFL_` and the line style), 147 symbols as blocks one unit across (`OFL_` and the symbol), and a layout for each sheet with its title block. AutoCAD marks the `.dwt`, and every drawing begun from it, as a foreign DWG each time it opens one, since no Autodesk program wrote it; a template saved in AutoCAD from the `.dxf` is AutoCAD's own, so that is the route the guide gives. The linetypes take their marks (a fence's crosses, a guardrail's posts) from `OpenFeatureLibrary.shx`, a shape file compiled here from the same strokes, which has to be on the CAD program's support path or beside the drawing; `OpenFeatureLibrary.shp` is its source, `OpenFeatureLibrary.lin` the linetypes on their own, and `OpenFeatureLibrary-codes.csv` every code with its layer, color, linetype or block. `src/cad/` makes them (`standards.ts`, `shx.ts`, `template.ts`), by drafting a plan with nothing in it; after a change, `npm run cad-templates` writes them again, and `npm test` fails if they differ. Civil 3D keeps what draws a surveyed point in objects only Civil 3D can write, so those come as two more files made from the codes (`civil3d.ts`): `OpenFeatureLibrary-Civil3D.lsp`, whose command `OFLSETUP` makes a point style for each symbol, the description key set `OpenFeatureLibrary` and a survey figure style for each linetype in a drawing started from the template (AutoLISP through Civil 3D's COM interface, kept in `oflsetup.ts` as it was run in Civil 3D 2027), and `OpenFeatureLibrary.fdb_xdef`, a figure prefix database for the line and area codes. Carlson's field to finish table is not made: the CSV is what to build it from.
- Its source is `src/ofl/`: `catalog.ts` is the codes, layers and attributes, `draw.ts` the symbols and line styles, `write.ts` the `.fxl` writer and `guides.ts` the reference page's lists by kind of work. After a change, `npm run feature-library` writes the file again; `npm test` fails if the two differ, if a code repeats or ends in a number, or if a name is too long for Trimble software.
- A copy on the device or shared by the site under the same name wins over the built-in one, so an edited library is not second-guessed.

A site can also share libraries with everyone. On the **Admin** page, **Feature libraries for everyone** takes `.fxl` files and keeps them in the site's storage, never in this repository, so an agency's or a vendor's library is only ever published by whoever runs the site. The map page lists them as "(shared)" beside the device's own, for anyone who opens a job, signed in or not, and a job coded with one is drawn with it without anyone adding it. A library on the device wins over a shared one of the same name. A shared library can be up to 20 MB and counts toward the site's storage.

Tap a line or polygon to see its properties, as for a point:

- its shape and size, following curves: grid and ground distance (or perimeter and area), then slope distance, radius or sides, and elevation range. A note under them says what each means and which scale factor turned grid into ground
- the feature's definition from the library, and the attributes captured at its points. Attributes are recorded at every shot, so where a value changes along the line (a guardrail going from Thrie beam to MBGR, say) each value is listed with the points it covers
- its points, each of which opens that point; from a point, ↑/↓ then step along the line

A point's properties list the lines through it in the same way. A tap within a few pixels of a point picks the point; further along a line, the line.

### Which way a line runs

A line runs from the first point shot on it to the last, and a line style's marks on one side (guardrail posts, a tree line's scallops) and its offset lines go by that. When a line was shot the other way, its panel's **Direction** says which way it runs and has **Reverse** (press it again to put it back as measured). Lines are turned round one at a time; **Features › Lines** says how many are reversed. **Layers › Linework** has arrows along every line. The map, the PDF plan and the DXF and DWG drawings follow it: the line's vertices run the other way, and the drawings now carry the style's marks along each line too, as a block put down every repeat. The job file is never changed.

A reversed line is named by its file, its code and the point it starts at (`GR1@1012`), so it stays reversed when a later version of the job adds points to it. In a field book the owner saves them with **Save to the field book** into `Line directions.json`, a new version each time, so each day keeps the directions it had; anyone else's last their visit, and outside a field book they're kept on the device. Dropping a `Line directions.json` on the viewer applies it.

Grid distance is horizontal, between the points' grid coordinates. Ground distance is horizontal too, worked out the way Trimble Access does it: the distance on the ellipsoid between the points' latitudes and longitudes, scaled up to their average height above the ellipsoid. That's grid ÷ a combined scale factor for each line, so it follows the ground's height across the job instead of a single project height. Where points have no latitude, longitude and ellipsoid height (total station shots in an RW5 file, say), the job's own scale factor is used: the combined scale factor in a JobXML file, or SF in an RW5 file's MO record. Slope distance adds the rise and fall between points to the ground distance.

## Surface (DTM)

A job's surface is made when you press **Make a surface** under **Layers**, so a new user isn't met with contours they didn't ask for, and is then rebuilt whenever its linework is (a new library, the imagery shift, a job placed by hand). It's a TIN of the job's ground shots, with the lines through them as breaklines:

- A shot is ground when `DTM_Type` is Ground with its code, as Caltrans libraries store at every shot (Bridge deck and None are not), or `Surface` is Ground, as OpenFeatureLibrary stores (Ground under, Deck, Soffit and None are not). Both come already set to where the code's feature normally sits, and the crew changes them only for the odd shot. Where a shot has neither, the library's default for it counts, then the feature's **Include in surface** setting. `IgnoreElev` = Yes, or `Use elevation` = No, keeps a shot out. With no library and neither attribute anywhere, every coded shot is used.
- Control, checks, backsights, stakeouts and construction points are left out, and so are points keyed in to a field job, unless they carry a feature code (a shot the crew deleted and keyed in again).
- A line is a breakline between consecutive ground shots; it's split where a shot on it isn't ground. Shapes (rectangles, circles), polygons and offset lines aren't breaklines.
- Where two breaklines cross, the TIN can only follow one: it keeps the first and the crossing is listed under **Surface** and ringed in pink on the map, with how far apart the two lines are in elevation there. Tap one in the list to go to it.
- Shots within 5 mm of each other are one point. Long triangles around the outside are trimmed (edges over four times the median, and at least 10 m), so the surface doesn't bridge gaps the crew never shot.

Under **Surface** in **Layers**, switch on **Contours** (an interval that gives about 20 lines, every fifth one heavier and labeled), **Elevation colors** (blue low to red high, with a legend) and **Hillshade**. The choice is remembered on the device. Pressing **3D** tilts the map and raises the land: the surface as terrain to tilt and turn every way (right-drag or two fingers), with the heights drawn 1 to 10 times over (3 by default; on a phone the choice is in the Basemap card) so the shape of flat sites shows. Pressing **3D** again goes back to looking straight down, still turned as it was. Out of 3D the map only looks straight down: a right-drag or two fingers turn it but never tilt it. With no surface, 3D raises the land from the open terrain tiles alone, on any basemap, and lays it flat again when 3D is off. The land around the surface rises too, from the same open terrain tiles as the topo basemap's hill shading: they are lifted or lowered as a whole to meet the survey's heights (by the median difference at the surface's shots), and run into the surface's edge over 20 m, so the hills around a site aren't flat and there's no cliff where the survey stops. A job drawn in its own coordinates isn't anywhere on the earth, so there the ground carries on at the height of the surface's edge. The surface is made in the browser (`surface.ts`, `dtm.ts`, `dtmmap.ts`); nothing is uploaded.

## Plans (PDF)

**Save as PDF** under **Draft a plan** in the top bar saves the open job as a drawing on one sheet. The file is made in the browser, so it works on a controller with no signal, and it is a vector PDF: lines stay sharp at any zoom and the text can be searched.

- **Coordinates.** The plan is drawn in the job's own grid coordinates and units, not from the map: a point sits exactly where its stored northing and easting put it, whether those are state plane, UTM or assumed. Grid ticks are labeled with their northings and eastings. A point that has only a latitude and longitude is placed on the grid from the points that have both, and the page says how many were.
- **Sheets.** Letter and 11 × 17 inches, with a title strip along the bottom. 22 × 34 and 24 × 36 inches, with a title block down the right side: who prepared it, room for the seal, the project, notes, north arrow and scale, revisions, and drawn, checked, date, job number and sheet. The California record of survey sheet: 18 × 26 inches with an inch of blank margin, and down its right side the surveyor's, county surveyor's and recorder's statements in the words of Business and Professions Code section 8764.5, and nothing else of ours, since that section allows no other statement on the map. Record sheets for three more states: Nevada's record of survey, 24 × 32 inches with a blank margin of 1 inch and of 2 inches at the left, and what the surveyor's certificate must say (NRS 625.350); an Alaska record of survey, 24 × 36 inches, with the section, township, range and meridian and the recording district to fill in (Alaska's recorder takes any sheet up to 32 × 36 inches); and a Maine plan for the registry of deeds, 24 × 36 inches, with the 3 inch register's block and the title block of Title 33, section 652. Those three states set no words for a certificate, so the sheets leave room for the surveyor's own. **Custom size** is a sheet of the width and height you type, in inches, from 5 to 120: a large one gets the title block, a small one the title strip. And a corner record's sketch: the Board's Corner Record form may not be redrawn, so this sheet is the sketch box of its page 2 alone (7.076 × 9.895 inches, upright), to place in the form.
- **The title block** is filled from the drafting's `title_block` (the firm, who it is for, the job number, drawn and checked by, the sheet number, and for a record of survey the surveyor, license and county). What it isn't given stays blank to fill in by hand.
- **Scale.** The largest standard scale the job fits at, or one you pick: engineer's scales for a job in feet (1 in = 20 ft, 30, 40, 50…) and round ratios for one in meters (1:200, 1:250, 1:500…). The scale and a scale bar are in the title strip.
- **Dates.** The title strip carries two: **Field data**, the day or days the points on the sheet were measured (the first to the last, with how many days there were when they don't run on), and **Prepared**, the day the plan was made. The field days are the ones the data collector stored the points on, by its own clock. Points that were keyed in don't count unless nothing else on the sheet has a date, and a points file or a drawing, which holds no times, reads "not dated in the file".
- **Turned to fit.** A long job that runs at an angle is turned on the sheet when that lets it plot at a larger scale, and the north arrow turns with it. Uncheck **Turn to fit the sheet** to keep north up.
- **Area.** The whole job, or what the map shows: zoom to one part of the job and that part is plotted at the largest scale it fits. The whole job is framed on what was measured, since keyed-in control can be miles away, and without the few shots far from all the others, such as a test at the yard: the title strip says which are off the sheet.
- **What's drawn.** Linework with the feature library's colors, dash patterns, fills and the marks along a line such as a fence's; points with the library's symbols; and labels with each point's name, and its elevation and code if you check them. Labels are kept clear of each other and of the points, and of the linework where there is room. Two copies of a job, such as two controllers' files in one field book, are labeled once where their points agree. A label with no room is left off and the title strip says how many were, so plot a smaller area or a larger sheet to get them all. Uncheck **Color** for black ink.
- **Satellite imagery.** Tick **Satellite imagery (PDF)** to lay the imagery under the plan, turned and scaled with it, with a **Strength** slider beside it: at half strength or so the linework and the labels stand out from it, and at full strength it prints as it looks on the map. The imagery goes where the map has it under the job's points, including any nudge given with **Align**, and labels over it are outlined in white. It is fetched when the plan is saved (so this part needs a connection), as fine as the sheet can show or as fine as there is. It is a picture under the survey, not part of it, and can be a few feet out of place; the sheet says whose imagery it is. A job in assumed coordinates that hasn't been placed on the map has none.
- **Layers.** Imagery, grid, linework, points, labels and the border are separate layers that a PDF reader can switch off.

One sheet per file for now: a job too large for the scale you pick is cut off at the border, and the title strip says so.

## Drawings (DXF)

**Save as DXF** in the same box saves the job as a drawing for AutoCAD, Civil 3D, BricsCAD, QGIS or anything else that reads DXF, with the sheet, scale, area and labels chosen for the PDF. Like the PDF it is made in the browser.

- **Model space** is the job in its own grid coordinates and units, one drawing unit to a foot or a meter, never moved or turned: each point at its stored northing, easting and elevation, the linework as polylines, and each point's name, elevation and code as text beside it. The whole job is there, whatever area the sheet shows.
- **Layers.** Points and lines go on the layer the feature library gives their code. A code the library doesn't list, or a job with no library, gets a layer named after the code without its string number (`EP1` and `EP2` share `EP`); points with no code are on `POINTS`. Names, elevations and codes are on `PT_NAME`, `PT_ELEV` and `PT_DESC`. All three are always in the drawing: the ones you didn't check are on layers that are switched off. Layers and lines take the library's colors, and white or black in a library becomes color 7, which CAD shows as whichever suits its background. Uncheck **Color** and everything is color 7.
- **Sized for the plot.** Text is 0.08 inch high on paper at the plot scale (2 mm on a metric job). A linetype's pattern is the library's lengths in inches on paper, and `LTSCALE` is the plot scale (30 for 1 in = 30 ft), so the dashes plot at their size. A library symbol is a block (`SYM_` and its name) drawn once and placed on each point at its plotted size.
- **The template comes with it.** Every drawing holds [OpenFeatureLibrary's CAD template](#cad-template): its layers, linetypes and symbol blocks, and all nine sheets, each with the plan at the same scale and its own title block. A job coded with OpenFeatureLibrary is drawn with the template's own linetypes (`OFL_FENCE`, marks and all) and blocks (`OFL_IRON_PIPE`); a job coded with another library keeps that library's dashes as linetypes and its marks as blocks along the line.
- **The sheet** is a layout named `Letter`, `11x17`, `22x34`, `24x36`, `Record of survey CA` (or `NV`, `AK`, `ME`), `Corner record`, or `Custom` and its size, in inches for a job in feet and millimeters for one in meters. It has the PDF plan's border, title strip, scale bar, north arrow and grid ticks, and a locked viewport onto the model at the plot scale. Where the PDF turns the plan to fit, the drawing turns the viewport's view and leaves the model alone, so coordinates stay true; text and symbols are turned to read level on the sheet. The viewport's outline is on `VIEWPORT`, a layer that doesn't plot.
- **Format.** AutoCAD 2004 DXF, in text, which current CAD programs read. Labels aren't thinned or moved clear of each other as they are on the PDF: they are text to move as you draft.

Not in the drawing yet: a library's fills, true arcs (a curve is short chords through the shots), 3D polylines and the surface.

**Save as DWG** saves the same drawing as an AutoCAD 2018-format DWG, made in the browser by `src/export/dwgout.ts` with the DWG writer of `c3d-dwg` (`src/dwg/author.js`). It starts from a blank AutoCAD drawing (`src/dwg/seed/blank-2018.dwg`, from ACadSharp, MIT license, see `src/dwg/seed/NOTICE.md`) fetched the first time a DWG is saved, so the file carries AutoCAD's own defaults; the DXF and the DWG are drawn by the same code (`planCad` in `src/export/drawing.ts`). Its layout is always in inches, and its fills are hatches. The file says it was last saved by c3d-dwg, so AutoCAD may say it was saved by another program. Its points are AutoCAD points, not Civil 3D COGO points: those would need a Civil 3D drawing to start from.

## Draft with AI

**Draft a plan** shows the sheet as it will be saved (`src/export/preview.ts` draws it on a canvas with the calls that make the PDF), and a press shows it full screen. Under it, **Draft with AI** (`src/export/draftbox.ts`) lets Claude draft the sheet: the person writes what they want and presses **Draft it with Claude**, which opens Claude with their words, the field book and its AI key (the owner's first press makes the key).

- **A drafting** (`src/export/drafting.ts`) is JSON that says how the plan is drawn: the sheet, scale and turn (to fit, north up, an angle, or a line between two points run across the sheet), the title and lines under it, point labels and their size; styles by code (with the code's numbered kin and wildcards), CAD layer or point name: color, weight, line type, symbol and its size, labels, text size, CAD layer, a legend entry, or hidden; and the drafter's own marks: notes, leaders, lines with text, grid bearings and distances, a numbered notes block and a legend in a corner. Sizes are millimeters on paper. Its format is written out for assistants at [`/ai/drafting.txt`](public/ai/drafting.txt), made from the same schema as the tools' input (`src/export/draftschema.ts`; a test checks the two agree).
- **The rule.** The drafting never changes the survey data, only how the plan draws it. It is kept in the book as an AI layer of kind `drafting` (a JSON file with the last 12 versions, for Undo), listed on the AI tab and in the zip, and removable by the owner.
- **The loop.** Claude reads the drafting there is and the job's codes with `get_drafting` and writes the whole drafting with `draft_plan` (the book's AI key; the answer lists it in words and checks it from the book's points: marks off the sheet or over each other, notes over points, styles that match nothing, names not found). The open card asks every five seconds and when the window gets focus again, and the sheet changes when Claude is done. The person says what to fix, and Claude sends the drafting again.
- **On the card** the drafting is listed item by item with an ✕ each (the owner's PUT `/api/books/<code>/drafting`), **Undo the last change** (POST `…/drafting/undo`), **Remove the drafting**, and **Use it** to see the plan without it. The card's choices it sets are greyed and show its values.
- **Without the connector** (in the Viewer, a visitor, an assistant that can't reach the connector) Claude answers with the drafting as JSON, and **Paste a drafting from an assistant** keeps it on the device; the owner can save it into the book. The map page's own tools `get_drafting` and `draft_plan` do the same for an assistant at work in the browser.
- **On the plan.** The PDF, the DXF and the DWG are drawn with it: the marks are worked out once in sheet millimeters and drawn by each, in model space where they belong to the ground (leaders, lines, bearings) and on the sheet where they belong to it (the notes block, the legend), on their own CAD layers (`ANNO-NOTE`, `ANNO-LEADER`, `ANNO-LINE`, `ANNO-BRG-DIST`, `SHEET-NOTES`, `SHEET-LEGEND`). A label the drafting shows or hides against the card goes on a `-SHOWN` or `-HIDDEN` layer of its own. A note's white box hides what is under it on the PDF; CAD has no white paint, so there it is only the frame.

## Drawing on the map

**Draw**, beside the basemap buttons, opens the tools for marking up the map: the limits of the working area, a route in, where to park, a note for the crew that works there tomorrow. It isn't survey data. Nothing drawn is added to the job's points or linework.

- **Tools.** Point, pin, line, polygon, rectangle, circle and note. Tap the map for each point, then **Done** (or **Close shape**, which joins a line back to its start as a polygon). A rectangle is two opposite corners and is square to grid north; a circle is its center and a point on its rim, or a typed radius. The tools say what they want next. Each corner tapped is marked on the map as you go, the first filled and the last ringed, and a line or polygon being drawn says how many points it has and its length or area so far, and which survey point a tap snapped to. Once a thing is drawn the tools show its length, or its area and the distance around it, in the unit lengths are [shown in](#units).
- **Pins.** A pin marks a place to go to, such as where to park. Tap where it goes and type its label (or press **Done** to leave it without one; a second tap moves it). It is drawn as a map pin in its color with the label in bold beside its head, over everything else on the map (the job's points and lines, every file of a field book, the surface), and a tap on it is for the pin whatever is under it; only the shape being drawn and a measurement go over it. A tap on a pin, by the owner or by anyone the field book is shared with, offers **Google Maps**, **Apple Maps** and **Organic Maps**, which open the place in the app on a phone or controller. The same links are under its label while it is picked in Draw. A pin has no links on the plain grid of a job in assumed coordinates, where latitude and longitude mean nothing.
- **Snapping.** A tap on or beside one of the job's points takes that point's exact coordinates, not the spot the finger landed on.
- **Typed commands.** The command box under the tools takes the commands a CAD or TBC user would type, with or without a tool running. `LINE` (`L`), `POLYGON` (`POL`), `RECTANGLE` (`REC`), `CIRCLE` (`C`), `POINT` (`PO`), `PIN` and `TEXT` (`T`) start a tool; `REVERSE` (`REV`), `ERASE` (`E`), `UNDO` (`U`), `REDO` and `ZOOM` (`Z`) act on what's drawn; `?` lists them. A whole shape can go on one line: `L 101 102 103` draws through three of the job's points, `REC 5000,5000 @100,50` a rectangle 100 north by 50 east from a corner, `C 101 25` a circle of radius 25 about point 101, `PIN 101 Park here` a pin, `T 101 Stay off the fresh concrete` a note. A `C` at the end of a line closes it.
- **Where a point is wanted**, type `northing,easting` in the unit lengths are shown in, the name of one of the job's points, `@north,east` for a step from the last point, or `@distance<azimuth` for a distance and direction from it. The azimuth is from grid north, as decimal degrees (`45.5`), degrees-minutes-seconds (`45-30-00`) or a bearing (`N45-30E`). On a bare map with no job open, coordinates are `latitude,longitude`.
- **Changing it.** With **Select**, tap something to pick it. Drag a round handle to move a corner, a small handle between two corners to add one, or the shape itself to move all of it; tap a corner and **Remove corner** takes it out. A picked thing can be given a name or a note, which is written beside it, and one of seven colors from the row under the tools. **Delete** removes it. **Undo** and **Redo** (Ctrl+Z, Ctrl+Y) step through every change. With Draw closed, a tap on something drawn shows its size and a **Delete** button, so it can go without opening Draw; in a field book the owner's sketch is saved into the book at once (the book keeps the version before), and **Undo** in the same pop-up puts it back.
- **Reverse direction.** A picked line or shape shows arrows along it and a filled handle at its start. **Reverse direction** (or `REV`) turns a line end for end, and sends a polygon or rectangle the other way around its corners, keeping its first corner. A circle, a point, a pin and a note have no direction.
- **Where it sits.** With a job open, a sketch is in the job's grid coordinates, so it follows the job: under its coordinate system, where a job in assumed coordinates has been placed by hand, and onto its plans. With no job open it's in latitude and longitude.
- **Where it's kept.** In the viewer a sketch stays on the device, one for each job file by name, and **Download** saves it as a `.sketch.json` file that **Add a map layer** or a field book reads back. In a field book the owner presses **Save to the field book**; until then the change is only on the owner's device, and **Discard changes** goes back to what the book holds. A visitor to a book can draw too, for their own eyes: it stays on their device. An earlier day's address shows the sketch as it stood then and doesn't offer **Draw**.
- **On plans.** Lines, polygons, rectangles and circles drawn on a job are on its PDF and DXF plans in their colors, on a layer named `SKETCH` in the DXF, and the whole-job sheet is sized to hold them, so a working area drawn around the job plots with it.

While you draw, the tools take the left panel's place, so the whole map is clear to draw on (the controller's map is only some 600 pixels wide): **Draw** with **Undo**, **Redo** and the stop button beside it, the tools four to a row, the colors, then what the tool wants next, the command box and **Save to the field book**. Stop drawing and Files, Layers or Features come back as they were. On a phone the tools sit under the map while you draw, in place of the menu, and take only the room they need: the tools, then a row with the colors and **Undo**, **Redo** and the stop button, then what the tool wants next and the command box. As the bar grows or shrinks, what is at the top of the map stays where it is.

Not built yet: names and notes on the plans (only the lines are plotted), snapping to the corners of other drawn things, true arcs (a circle is a ring of short chords), rectangles turned off grid north, line styles and widths, and drawing by several people on one book at once (the last save wins, and earlier versions stay in the book).

## Measuring on the map

**Measure**, beside **Draw** on the map, gives the bearing and the distance between places you tap. Tap one, then another; each tap after that adds a leg, and the legs are listed with a total. **Undo** (or Backspace) takes the last place back, **Clear** starts again, and **Done** (or Esc) puts the tool away. On a phone the readings sit under the map while you measure, in place of the menu.

- **What a tap takes hold of.** One of the job's points, if the tap is on or beside it: its own grid coordinates, elevation and height, not the spot the finger landed on. Else the nearest corner or end of anything else drawn on the map (linework, a drawing, a KML layer, a sketch, another file's points in a field book), as exactly as that layer holds it. Else the place tapped, which is only as good as the tap; the bar says which it was.
- **The bearing** is written the way a surveyor writes it, `N 45°13'57" E`, and is a grid bearing: from grid north, as a plan in the job's coordinate system would show it.
- **Grid and ground.** The grid distance is the distance between the two grid positions. The ground distance is the grid distance divided by the combined scale factor along the line, and the bar shows the factor and its two parts so the figure can be checked by hand.
- **The combined scale factor** is the grid scale factor times the elevation factor, worked out for the line itself and not taken from the job as one number.
  - The **grid scale factor** is the projection's own scale at a place: the length of a short line on the grid over its length on the ellipsoid, from the job's projection parameters, times the scale of a site calibration if the job has one. It works for any projection the job is in (State Plane, UTM, a projection typed in).
  - The **elevation factor** is R ÷ (R + h), where R is the ellipsoid's mean radius of curvature at the place and h is the height above the ellipsoid, not the elevation.
  - Along a line the factor is taken at both ends and the middle and weighted 1 : 4 : 1, as the State Plane manuals give for long lines.
- **The height** is the one thing a tap on the map doesn't have, so the best there is is used, and the bar says which: a point's own measured ellipsoid height (a GNSS point has one); else its elevation plus the geoid separation, which the job's own GNSS points give (each has both heights; the middle value is taken); else the height of the nearest point, for a tap on blank map; else the job's project height. With no heights at all the elevation factor is left out and the bar says so. A meter of height is 0.16 parts per million, so across a site any of these is finer than the distance can be read.
- **At one point.** A point's panel gives the combined scale factor at that point, with its two parts, under its coordinates; so does the first tap while measuring.
- **It agrees with the line panel.** A line's properties give ground distance the way Trimble Access defines it (the distance on the ellipsoid raised to the mean height of the points). Between two points the two ways agree to a thousandth of a foot.
- **Where there is no projection**: a job in assumed coordinates, or one placed on the map by hand, uses the scale factor the job itself records, if it records one, and otherwise gives the grid distance alone and says why. A job in a ground coordinate system has ground distances already. With no job open and no coordinate system, the distance is on the ellipsoid between the two places on the map and the bearing is from true north.
- **Also shown**, smaller: the differences in northing and easting, and between two points with elevations the difference in elevation and the slope distance.

Not built yet: an area for a closed figure, saving a measurement, measuring to the nearest place along a line rather than to its corners, and the same sums through the AI tools (their `measure` goes between named points).

## Units

Lengths are shown in **US survey feet** unless you choose **Meters**: coordinates, elevations, distances, areas, the surface's contours and the topo basemap's contours, whatever unit a job was recorded in. The choice is under **Show lengths in** in the You menu (the person at the top right) on the map page, in the **Measure** bar, and on the Account page. It is each person's own: it is kept on the device, and for someone signed in on their account, so it follows them to another device.

- A job recorded in **international feet** keeps its own foot when feet are chosen. The two feet differ by two parts in a million, which is four feet in a State Plane northing of two million.
- What you type follows it too: coordinates and distances typed into **Draw**, and the numbers the AI tools take and give.
- The map's **scale bar** is in it as well: one bar, in feet or in meters, not both.
- A job that **doesn't say its unit** (a TBC project, for one) is taken to be in US survey feet, so its plans and drawings are in feet too.
- **Plans and drawings** saved from a job (PDF, DXF) stay in the job's own unit, as do the offsets a feature library's line codes carry, the points tables kept for the AI connector, and how a file is read (the **Distance units** of a points file say what unit the file is in, not what the page shows).

## Use with AI

OpenFieldView works with an AI assistant three ways: a field book's link alone, which any assistant that can open a web page can read; a connector that a chat app such as Claude, ChatGPT or Gemini talks to; and tools on the map page for an assistant that works in the browser. The **Use with AI** page (`/ai`) has the setup steps for people; [`/llms.txt`](public/llms.txt) is the summary for assistants. With a book's AI key the connector can also add [AI layers](#ai-layers) and draft the book's plan ([Draft with AI](#draft-with-ai)).

### The link alone

The map page is drawn in the browser, so an assistant that reads a page without running it (Gemini, ChatGPT or Claude given a link in a chat) used to find only empty buttons. Now the Worker puts the book as text first in the page's body (`worker/booktext.ts`): its name, coordinate system, where it is, its days, its files with download links, and the points of its newest survey files with northing, easting, elevation, code, how each was measured, latitude and longitude. It reads up to 256 KB of the points tables and shows up to 2,000 points; links page through the rest. `/b/<code>/<day>` shows the book as it stood that day. The section stays in the page out of sight (`.book-text`), for screen readers and assistants that read the page in a browser.

The page also links to the connector's tools as plain addresses that answer with JSON, with the book's own days, files and codes filled in: what changed on each day a survey file was uploaded again, the points with each feature code, a measurement, each text file. `/b/<code>/tools` lists the tools and what each takes; `/b/<code>/tools/<tool>?name=value` runs one (`worker/mcp.ts`, `answerLink`). A list is written with commas (`points=101,102`), a value inside another with a dot (`near.point=101`), and a book with a view password needs `password=...`. They read no cookies, carry `X-Robots-Tag: noindex`, and answer a mistake the assistant can fix with status 200 and an `error`, since some assistants are shown nothing of a page that fails.

A book with a view password shows only its name and a few facts (as its link preview does) unless the browser has unlocked it. The password box's own words are no longer in the page's HTML, so a page read without running it doesn't say every book is locked.

### The connector

`https://openfieldview.org/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io/) server. Add it to an assistant as a custom connector (in Claude: Customize, Connectors, Add custom connector; in ChatGPT: Developer mode, then a new plugin with no authentication; in Gemini on the web: Settings, Connected apps, Add a custom app), then paste a field book's address into a chat.

- **What it does.** `get_field_book` lists a book's days and files, `describe_points` sums a survey file up (how many points, the unit and coordinate system, the extent, how many carry each code), `list_points` finds points by name, code, how they were measured, distance from a point or bounds, `measure` gives grid distances, azimuths and an area along points, `what_changed` lists the points added, removed, moved and re-coded between two days of a file, and `read_file` returns a text file (CSV, JobXML, RW5, KML, a sketch) a part at a time.
- **Without a key it only reads**, and it sees what anyone with the book's address sees. It takes no sign-in and reads no cookies, so being signed in to OpenFieldView gives an assistant nothing. The tools that add are in [AI layers](#ai-layers). For a book with a view password the assistant has to pass the password; the answer carries an `access` value that stands for it afterward, until the password changes.
- **Tables of points.** The server can't read a job format, so the owner's page does: when the owner opens a book signed in, the page stores each survey file's points beside the file as tab-separated text (name, northing, easting, elevation, code, latitude, longitude, how it was measured, in the job's unit), for every version, a dozen files a visit. The connector answers from those. Until a file has one, the connector says so and asks for the owner to open the book. A table is thrown away with its file, and all of a book's tables when its coordinate system is changed, to be made again. Anyone who can open the book can download one from `/api/books/<code>/files/<id>/points`.
- **Limits.** The connector reads tables of up to 1 MB, about 12,000 points, and compares two versions whose tables together are within that: on Cloudflare's free plan a request gets 10 ms of processor time. After sixty addresses that don't exist from one network in ten minutes it stops looking books up for that network, and after twenty wrong passwords for one book it stops checking passwords for that book, until the ten minutes are up.
- **Protocol.** Streamable HTTP with one JSON answer per request, no sessions and no streams. It speaks revision 2026-07-28 (every request names its version; `server/discover`) and answers `initialize` for 2025-03-26 to 2025-11-25.

### On the map page

On a field book's page and in the viewer, `window.openfieldview` has `help()`, `tools()` and `call(name, input)`, for an assistant that drives the browser for a person (Claude in Chrome, the browser in the Claude desktop app). Where the browser has WebMCP (`document.modelContext`, which Chrome is trying out), the same tools are registered with it.

- **Looking.** `describe` (what is open, the unit, the coordinate system, the book's days and files), `list_points`, `get_point` (everything about one point, with its photos and map links), `measure` (grid, ground and slope distances, as a line's properties give them), `list_lines`, `read_file`, `what_changed`.
- **Working the map.** `set_view`, `select_point`, `set_basemap`, `set_layer` (linework, shot lines, baselines, contours, elevation colors, hill shading, 3D, the changes, a book's files).
- **Drawing and plans.** `draw` runs the typed commands of [Drawing on the map](#drawing-on-the-map), `list_drawn` and `remove_drawn` manage what was drawn, `save_plan` saves the PDF, DXF or DWG plan as the card's buttons do, and `get_drafting` and `draft_plan` read and set the plan's drafting on the device ([Draft with AI](#draft-with-ai)).
- **What it can't do.** The tools do what the person at the screen could do with the page open. They don't upload, delete or change anything in a field book, and what an assistant draws stays on the device until the person saves it.
- **A link to a point.** `…/b/<code>?point=101` opens a book on that point.
- **A link to a view.** `?at=<latitude>,<longitude>,<zoom>[,<tilt>[,<turn>]]` opens the map there, `?basemap=` on `streets`, `satellite`, `topo` or `grid` for that visit, and `?show=` on a tab: `files`, `layers`, `points`, `lines`, `calibration` or `info` (`src/pagelink.ts`). They go together with `&`, and with `?point=`, `?since=` and `?plan=1`.

Point names, codes, notes and file contents are what people typed in the field. Both sets of tools hand them over marked as data, and tell the assistant not to take them as instructions.

Both also tell the assistant that OpenFieldView is open source and where this repository is: in the connector's instructions and in what `get_field_book` answers, in the page's `help()` and in what `describe` answers, and in `/llms.txt`, which says where to start reading. Asked how a distance is worked out or how a format is read, an assistant can read the code instead of guessing.

A `.job`'s table made without its geoid model (made before the site served them, or offline) says its GNSS points have no elevations. The owner's page makes it again, with elevations, on a later visit.

Not built yet: signing an assistant in as the book's owner (so the connector can't upload or see more than a visitor does), drawing and plans through the connector, and linework and photos through the connector.

## AI layers

An assistant can add to a field book, and only add: what it makes is an **AI layer**, stored and shown apart from the field files. **It can never change the survey data.** No tool edits, replaces or deletes a field file, and the key an assistant is given reaches AI layers only. Asked to fix a point, it makes an **AI copy** of the file's points with its changes listed; the file stays as uploaded.

- **Kinds.** `features`: GeoJSON, in longitude and latitude or in northings and eastings on a survey file's grid (up to 5,000 features). `image`: a PNG, JPEG or WebP up to 25 MB, placed by its corners or by control points tied to point names, grid coordinates or latitude and longitude, as a similarity or an affine fit; the answer gives the misfit at each control point. `points`: a copy of a survey file's points with edits, additions and deletions (up to 2,000), each with its reason.
- **The key.** The owner makes a book's AI key on the **AI** tab (`ofv_<book>_<token>`, stored as a hash plus the key itself for the owner to copy again; up to 10 a book). It lets its holder add and delete AI layers in that book and read the book, view password or not. Tools take it as `key`; an app can send it with every request as `Authorization: Bearer` or `?key=` on the connector's address. **Turn it off** deletes it. After twenty wrong keys from one network in ten minutes, keys from that network aren't checked until the ten minutes are up.
- **Tools** (`worker/aitools.ts`): `add_ai_layer`, `add_ai_image`, `place_ai_image`, `copy_points_with_edits`, `get_ai_layer` (reads, no key needed for an open book) and `delete_ai_layer`. Their schemas keep to what every assistant's function calling takes, Gemini's included: no `anyOf`, every list says what it holds, GeoJSON travels as a string. The tools that write are never served at a plain link (`/b/<code>/tools/...`), which a crawler or a link preview could open.
- **Images.** A chat app can't pass megabytes through a tool call, so an image comes one of three ways: `image_url` (the Worker fetches a public https address), `from_file` (a picture already in the book), or `upload: true`, which answers with a one-time address to `PUT` the bytes to within the hour (for an agent with a shell). A PDF has to be turned into an image first.
- **Grid to map without a projection library.** The Worker has no room for one in 10 ms, so `makeBridge` (`src/aigeo.ts`) fits a similarity between a survey file's own northings and eastings and a local plane around its points, from that file's points table. Shapes and control points given on the grid ride that fit onto the map.
- **Storage.** D1 tables `ai_layers` and `ai_keys` (schema step 8), and R2 under `<book folder>ai/<layer>/`, apart from the day folders of field files. AI layers count toward the owner's storage; a book holds up to 100. A layer is filed under the day it was made, in the owner's time zone, and a day's page shows the layers made up to that day.
- **On the map page** (`src/ailayers.ts`). The **AI** tab lists the layers with who made each, when and how; each has a switch, a zoom button, Download and, for the owner, Delete, and an image has an opacity slider. Everything an assistant made is drawn in violet (`--ai`) with a sparkle mark, never used for field data; a tap on it opens a card that starts with "AI layer". An AI copy rings each changed point with a badge, draws a line from where a moved point was, and crosses out a point it left out. The page looks for new layers every 15 seconds while the owner has it open.
- **Remove all.** The owner's **Remove all AI layers** deletes every AI layer filed on the day being viewed (`DELETE /api/books/<code>/ai?from=&to=`), for when a book has to hold field data only.
- **In the zip** (`src/aiexport.ts`). A folder `AI layers/` with a folder per layer: GeoJSON and KML for shapes; the image with a world file and a KML ground overlay; a PNEZD CSV of an AI copy beside `Changes.txt`; and a first page that says none of it was measured in the field.
- **Opening an assistant from the book** (`src/aiopen.ts`). Share, under the QR code, the AI tab and Draft a plan have an **Open in Claude** button; Claude is the one assistant with a button for now, and another is one more entry in `ASSISTANTS`. It is a plain link, so no popup is blocked, and the press copies the message on its way, so it can be pasted into any other assistant. It carries Claude's own app icon (`public/ai/claude.png`, Anthropic's file made smaller), which is Anthropic's trademark, not under this repository's license (see `NOTICE`). Claude takes the message from the link (`?q=`), and the person presses Send; Claude never sends one by itself. The message carries the book's link, its view password when the sharer has it, and on the AI tab the AI key and the rule.
  - **Where it opens.** By default a new chat on claude.ai; a phone hands the link to Claude's app. On a computer, the line under the button switches it to the desktop app's Cowork, `claude://cowork/new?q=` (Cowork has Claude's own browser; a chat in the app has none, and Code links are ignored on Windows and ask for a folder), and the device remembers the choice (`openfieldview.opensIn.claude`). A page can't tell whether a computer has the app, and Cowork needs a paid plan, so it is never chosen for the person. Cowork's message asks Claude to open the book in its browser beside the chat and work it with the page's tools (`openfieldview.help()`), then the connector, then the page's text; the chat's message asks for the connector, then the page's text.
  - **The one-time setup.** Claude's own install link for a connector that isn't in its directory, `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=OpenFieldView&connectorUrl=…`, opens its Add custom connector box filled in; the person presses Add. Under the button, **Add OpenFieldView to Claude** is that link. The web message works without it too: Claude reads the page and ends with the same link.
  - **From the page, no connector.** `openfieldview.connector(name, input)` (`src/connectorcall.ts`) calls `/mcp` from the page itself, one stateless call each, so an assistant in the browser (the Claude desktop app's browser, Claude in Chrome) has every connector tool, the AI key's included. The page's `draft_plan` takes `key` and saves the drafting in the book that way, and Draft with AI's message for Cowork opens the book on the card (`?plan=1`) for it: no connector and no JSON to paste.
- **The map in the chat** (`worker/mapview.ts`). The connector declares the MCP Apps extension (`io.modelcontextprotocol/ui`) and one page, `ui://openfieldview/field-book-map.html`, named on `get_field_book` and on the tools that add a layer. An app that supports the extension shows it beside the tool's answer: the book's points and AI layers on aerial imagery, apart, with a card on a tap and a button to the full map. The page is a single self-contained HTML document with a canvas map; it gets its data from the app-only tool `map_data`, through the app or straight from the connector.

Not built yet, and not tried: the map window has been run in a stand-in host that follows the MCP Apps spec, not yet inside Claude, ChatGPT or Copilot themselves. An assistant in a chat app finds control points by looking at the picture, so a placement is rough until someone checks the misfits; there is no tool yet that reads a picture's pixels for it. No AI layers on PDF or DXF plans, and no rotation or cropping of a placed image on the map page.

## Reporting a problem

When the app can't read a file or can't place its coordinates, the message has a **Report this problem** button beside it. **Report a problem** is also at the bottom of the map page's panel and in the footer of the other pages, for anything else.

The form asks for a few words about what went wrong and shows everything that will be sent before it goes. A report is filed as a public issue on [GitHub](https://github.com/hallahan/OpenFieldView/issues), so it is kept free of anything that says whose it is:

- **Sent:** what you wrote, what the app said, and a few facts the app adds: the kind of file (its extension, size and first few bytes, enough to tell one format from another), the coordinate system, the browser and the page (as "a field book", not its address).
- **Never sent:** your name or email, the file's name, a field book's address. Where the app's own message names the file, the name is replaced with "the file".
- **The file itself** goes only if you check **Send the file too**, and it isn't put on GitHub: it is kept privately where only the site's admin can download it, and the issue just says a file came with the report. Up to 50 MB.

No account is needed. Someone who isn't signed in gets a robot check, and one network can send five reports an hour. If the site can't file the issue (or reports are switched off), the report is kept for the admin, and the form links to GitHub for writing the issue by hand.

## Basemaps

The **Basemap** button in the row of buttons over the map opens a card to choose what the job is drawn over: **Streets**, **Satellite**, **Topo** or **Grid Lines**. The choice is remembered on the device. The card's **Opacity** slider turns the basemap down, from all of it to a tenth, fading it toward white so the points and linework stand out; each basemap keeps its own setting.

- **Streets** is OpenStreetMap, from [OpenFreeMap](https://openfreemap.org/).
- **Satellite** is Esri World Imagery. Imagery is often a meter or more out: see [Lining up with the basemap](#lining-up-with-the-basemap). Turned under half with **Opacity**, the job is drawn in the darker colors it has on the street map. The same imagery can go [under a plan](#plans-pdf).
- **Topo** is drawn like a printed topographic map: hill shading and brown contour lines under OpenStreetMap's water, roads, buildings and names. Contours are in feet or in meters, whichever lengths are [shown in](#units). Once a site fills the screen they are every 10 ft with every 50 ft heavier and labeled (5 m and 25 m), and wider apart further out.
- **Grid Lines** is a blank sheet with the grid of the job's coordinate system drawn on it, labeled in northings and eastings: State Plane (or whatever the job is in), or the job's own assumed coordinates. The lines are straight on the grid, so on the map they lean by the grid's convergence.

Whose each map is doesn't take room on the map. The credits its sources ask for (OpenFreeMap, OpenMapTiles and OpenStreetMap for the street and topo maps, Esri and its imagery providers for the satellite, the terrain's sources for the topo) are in small print for the basemap on show, at the foot of the Basemap card. The other pages name them in their footer, and a plan with imagery carries its credit on the sheet.

The topo elevations are public data, the [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) open data set: about a 10 m grid in the United States, from the USGS. They show the lie of the land around a site. They are not the survey, and no substitute for one: the job's own [surface](#surface-dtm) and its contours are drawn over them, darker. The hill shading and the contour lines are worked out in the browser from the elevation tiles (`topo.ts`, `terrain.ts`, with [maplibre-contour](https://github.com/onthegomap/maplibre-contour)).

## Open in a maps app

A point's panel has **Open in** with links to Google Maps, Apple Maps and Organic Maps, for driving to a control point or finding a shot again. The Metadata tab has the same links for the job as a whole, at the middle of what was measured. On a phone or a controller a link opens the app if it is installed, and the app's web page if it isn't.

The links carry the position the point is drawn at on the map (WGS84 at today's date, after the shift below) and the point's name, and nothing else. A job still in assumed coordinates has no links until it is placed on the map.

## Positions

Points are placed using, in order of preference, their WGS84 latitude/longitude, their ECEF coordinates, or their grid (north/east) coordinates. Points from the `<Reductions>` section are shown when it exists, otherwise the raw `<FieldBook>` point records.

Jobs can mix GNSS and total station shots. Each point is tagged with how it was measured, and the map can color by that. Total station shots usually come with reduced grid coordinates in `<Reductions>`. When they don't, OpenFieldView reduces them from the setup, the backsight and the circle readings as Trimble Access does, with the file's atmospheric correction, curvature and refraction, and scale factors.

NAD83(2011) / California State Plane Zone 3 (EPSG:6419, US-foot variant EPSG:6420) is built in and detected from the job's zone name, so grid-only points are placed automatically. The reference epoch (for example 2017.50 or 2025.00) is read from the file and shown in the metadata.

### Lining up with the basemap

Basemap imagery is referenced to WGS84, which tracks ITRF, while NAD83(2011) is fixed to the North American plate. In California the two are about 1.5 m apart. For NAD83 jobs, OpenFieldView moves each point onto WGS84 at today's date for drawing. It chains two time-dependent 14-parameter transformations, NAD83(2011) to ITRF2014 to ITRF2020 (≈ WGS84 G2296), the same way Trimble Access does, because NGS defines NAD83(2011) only against ITRF2014. Each step is taken from the job's `KinematicTransformationsRecord` when Trimble Access stored it, and otherwise from the NGS or IERS values. The file's coordinates are shown unchanged, and a checkbox turns the shift off for comparison.

This does not model deformation within the plate, which HTDP covers. In coastal California that is a few centimeters a year, so epoch 2017.50 and 2025.00 coordinates of the same mark get the same shift, and a few decimeters of difference remains. That is well inside the accuracy of typical web imagery.

Imagery itself is often a meter or more out. On the satellite basemap, **Drag the imagery to align** on the Basemap card lets you drag the imagery (with a finger or the mouse, or nudge it with the arrow keys) until it sits under the survey. The survey never moves: the imagery tiles are redrawn shifted by the offset. The offset is kept on the device for each job, by its job name, and **Reset** puts the imagery back.

### Jobs in assumed coordinates

A total station job started on an assumed system (say 10000, 10000, with an assumed basis of bearing) has no position on the earth. There are two ways to look at one, and the choice is kept on the device for each job.

**In its own coordinates.** This is how such a job opens until it has been placed. It is drawn in its own northings and eastings on a plain off-white background, with no streets or imagery, under a grid of round values labeled in the job's units (N 10000, E 10050, …). The scale bar stays true. Lat/long isn't shown, since there isn't one.

**Placed on the map.** OpenFieldView offers **Place on the map** for any job whose points all come from grid coordinates. Pan and zoom until the target sits where the job goes and tap **Put it here**. Then drag the job into position and turn the handle (or type the rotation in decimal degrees or DMS) until it lines up with the imagery. Tapping a point makes it the pivot, so you can pin one known point and turn the job about it. On a keyboard, the arrow keys nudge the job and `[` `]` turn it a minute of arc (Shift for ten).

The rotation is the angle added to the job's bearings to give true bearings. The grid is laid on a plane tangent to the ellipsoid at the pin, so distances and angles stay as measured. The placement is kept on the device for each job. **Start over** removes it. The sample link "or one in assumed coordinates" opens a synthetic job to try it on.

### Site calibration

Grid coordinates in a calibrated job include Trimble's horizontal plane adjustment (`HorizontalAdjustmentRecord`). OpenFieldView removes it before un-projecting grid-only points, which matches Trimble Access to the millimeter. The vertical adjustment (geoid plus inclined plane) doesn't affect map position and isn't applied.

The **Calibration** tab shows the calibration in force: the horizontal shift, rotation and scale, the vertical constant and slopes, and each point pair's residuals (control minus calibrated GNSS). An imported calibration has no residuals in the file, so they're worked out from each GNSS point's computed grid. Stakeout checkshots on control are listed with their deltas. Each RTK base connection is listed with its mount point, the virtual base position from Trimble Access's VRS note, and the physical reference station. If a base lands near another point in the job, such as the same station keyed in from an older job, the offset between them is shown. When a network re-publishes its station coordinates, that offset is how far an old calibration will miss.

For other zones, enter an EPSG code (looked up on epsg.io) or a proj4 string under **Files**.

Grid values are shown in the job's distance units (US survey feet, international feet or meters).

## Development

```sh
npm install
npm run dev:api  # the API (accounts, field books) on a local database and bucket, port 8787
npm run dev      # the app with hot reload; it passes /api to the line above
npm test         # parser, upload and API tests
npm run build    # type check and production build into dist/
npm run preview  # the built site and the API together, as deployed
npm run server   # the site as a server of your own (docs/own-server.md)
npm run feature-library  # write OpenFeatureLibrary's .fxl again after changing src/ofl
npm run cad-templates    # write its CAD template (public/templates) again after changing src/ofl, src/cad or how a drawing is made
npm run cad-sample -- out # draft a made-up job with every code as a PDF, DXF and DWG, to check in a CAD program
```

For a local admin account, put `ADMIN_EMAIL` and `ADMIN_PASSWORD` in a `.dev.vars` file (it's git-ignored) and sign in with them.

The code is in three parts: `worker/` is the API (a Cloudflare Worker written with Hono) and the connector for AI apps (`worker/mcp.ts`), `src/app/` is the account pages (React), and the rest of `src/` is the map viewer and the file parsers. `server/` runs the same Worker on a computer of your own.

It builds and tests on Windows, macOS and Linux. `.gitattributes` keeps line endings the same on all three.

## License

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). If you redistribute OpenFieldView or build on it, keep the NOTICE file so the project is credited. OpenFeatureLibrary is part of the project and under the same license. The geoid models in `public/geoid/` are the agencies' data, not the project's: see [Geoid models](#geoid-models).

## Deployment

Cloudflare Workers Builds deploys https://openfieldview.org/ on every push to `main` (so on every merged pull request), using [`wrangler.jsonc`](wrangler.jsonc). Setup steps: [docs/cloudflare-hosting.md](docs/cloudflare-hosting.md).

`.github/workflows/test.yml` runs the tests and a build on every pull request; it deploys nothing.
