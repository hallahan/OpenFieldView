# Trimble Business Center project file (.vce) format

Trimble doesn't publish this format. This was worked out from two TBC 2026
projects (TBC 44.0) and the JobXML TBC exported from each. `src/vce.ts`
implements it and `src/vce.compare.test.ts` checks it against that JobXML:
every point's grid coordinate and elevation matches to 0.0001 mm.

## How it relates to the .job file

They are different kinds of file from different programs, not two versions of
one format.

| | Trimble Access `.job` | TBC `.vce` |
| --- | --- | --- |
| Written by | the controller, as you work | Trimble Business Center, in the office |
| Container | one binary file | a zip (Open Packaging Conventions, like `.docx`) |
| Structure | a journal: fixed-layout records appended in time order, edits point back at what they change | a snapshot of an object database: every project object serialized with its field names |
| Self-describing? | no: each record type has its own byte layout | yes: each field carries a type code and a name |
| Coordinates | raw only (GNSS vectors, angles and distances, keyed-in values). Grid and elevations have to be computed | raw **and** TBC's computed answer for every point |
| Coordinate system | separate records (36–40, 87) | one blob, the `TNL CSIB`, plus a few named fields |
| Holds one job? | yes | a whole project: any number of imported jobs, JobXML, FXL, KML, CAD, surfaces… |

The link between them: when TBC imports a `.job`, each raw-data object it
makes keeps the job record it came from. `ImportID` is the job record's ID in
hex (the same number JobXML exported from Access gives as `ID`), so a VCE
observation can be traced back to the exact record in the `.job`. TBC turns
the job's records into its own classes:

| `.job` record | VCE class |
| --- | --- |
| point (2) with a grid or WGS84 position (15, 17) | `RDCoordinate` (+ `RDStationBase`) |
| point with a GNSS vector (8, 9) and its QC (32, 33) | `RTKVector` (vector, antenna, receiver, VCV, DOPs, times) |
| base (70) | `ReferenceStation` |
| station (29) | `RDTotalStation` (instrument, position, orientation) + `RDTotalStationSetup` |
| backsight (27) | `RDTSOrientation` |
| observation (21) | `RDTSObservation` (circle readings, EDM distance, prism constant and type, target height, standard deviations), `RDEccObservation` with an offset |
| note (1) | `RDNote` |
| feature codes and attributes in the point | `FeatureCode` (the code as typed, with its attributes), and `PointFeature` / `LineFeature` once TBC has processed the codes |
| stakeout | `StakedPoint`, `RDStakedPoint` |
| photo attribute | `FileProperties` (`L2.job\L1 Files\METRO3.jpg`) and `RDPublicMediaFile` |

Both use Trimble's "no value" double, `a0 c8 eb 85 f3 cc e1 7f` (about 1e308),
inside the coordinate system blob.

## The package

A zip with these parts:

| Part | What |
| --- | --- |
| `[Content_Types].xml`, `_rels/` | OPC bookkeeping. Content types `application/vnd.trimble+vceobjectdata` etc. |
| `ObjectData` | the objects (below), deflated; 4–5 MB for a small project |
| `FieldNames` | field name table: `u32` count, then (string, `u32` number) |
| `ComponentGuids` | class table: `u32` count, then (string GUID, `u32` number, string .NET type name, e.g. `Trimble.Vce.Coordinates.Point, Trimble.Vce.Coordinates, …`) |
| `FileStatus` | 5 bytes, `06 00 00 00 01` |

Strings are .NET `BinaryWriter` strings: a 7-bit-encoded length, then UTF-8.
Everything is little-endian.

### Copied objects: .vcl

Business Center writes a `.vcl` when objects are copied out of a project. It
is the same three parts without the zip: the string `Trimble VCL\n`, `u32`
version, `u8` flag, `u32` where the field names start, `u32` where the class
table starts, then the object data, the field names and the class table. Every
point in the ones it was checked against is where the project has it.

A `.vce~` is an ordinary project file: the one before the last save.

## ObjectData

`SG`, then objects back to back, then `TE`. Each object:

| Bytes | What |
| --- | --- |
| `{<` | start |
| `u32` | serial number. Objects refer to each other by serial; TBC's JobXML calls it `LinkId` |
| `u32` | class schema version |
| `u32` | class number, from `ComponentGuids` |
| `u32` | number of fields |
| fields | |
| `>}`, `u32` | end, and the serial again |

Each field is `MF`, a `u16` type, a `u32` field name number (from
`FieldNames`), then the value:

| Type | Value |
| --- | --- |
| 1 | `f64` |
| 2 | `i32` |
| 3, 5 | `u32` (often a serial) |
| 4 | string |
| 6 | `u8` boolean |
| 7, 8, 9, 10, 11, 12, 19 | array: `u32` rank (always 1), `u32` count, then items: 7 `f64`, 8 `u32`, 9 and 19 `i32`, 10 strings, 11 `u8` booleans, 12 serials |
| 14 | struct: `bs`, `u32` field count, fields, `cq` |
| 16 | array of structs |
| 17 | array of bytes, seen in surfaces |
| 18 | array of `i16`, seen in surfaces |
| 20 | `i64` (.NET ticks) |

**Known:** this reads every byte of both sample projects, 13 000+ objects
each, with nothing left over.

### Points

`Point` (and `StakedPoint`): `m_PointID` is the name, `m_FeatureCodeHosts` the
`FeatureCode` serials of keyed-in codes, `m_FeatureSerialNumber` its
`PointFeature`, `m_Description1/2`. `Coordinates` holds the coordinates it was
given, not TBC's answer.

A coordinate is a struct with `m_CoordSystem` (0 global lat/long/height in
radians, 2 grid) and components, each named by a GUID:

| GUID | Component |
| --- | --- |
| `54816a51-6edd-4df2-a738-dde010be18b4` | horizontal: north, east (grid) or lat, long |
| `7936f1f8-d0a4-40e4-8233-d52be11147a0` | elevation |
| `a50d72cf-8569-462e-8b52-00aa27471b36` | ellipsoid height |
| `1b3bec97-cc75-4367-89fc-7939abda70d4` | a staked point's as-staked position: `m_Point.x` east, `.y` north, `.z` elevation |

### TBC's answer: CompResultBlock

One `CompResultBlock` holds `m_Events`, the result of TBC's last computation.
Each event names its class in `Type`: `PointDerivedFromSingleStation` (with
`m_ObsData` saying how: `ReducedTSObservation` or `GPSVectorMean`, with
residuals and covariances), `PointDerivedFromCoordinate`,
`PointDerivedFromProjectCoordinate`, `PointDerivedFromWeightedMean`,
`TotalStationSetupResult` (orientation correction, backsight azimuth),
`PartiallyComputedPointWarning`. A few `m_MyBase` levels down are
`m_PointSerial`, `m_IsResultant` (this is the point's coordinate) and
`m_Result.ResultCoordinate`, in grid.

**Known:** these are exactly the grid coordinates and elevations TBC exports to
JobXML.

A project that was never computed has an empty block. Its points still have
the coordinates they were given in `Coordinates`: imported from a file or
typed in, in grid, each component with an `m_Quality` (3000 for control), or
`m_Point.x` east, `.y` north, `.z` elevation for points made from a drawing.
CAD's own point entities are also of a class called `Point`; they have
`m_Point0` and no `m_PointID`.

### Deleted points

Raw data deleted on the controller has `m_Status` 1. A point with nothing but
deleted raw data has no result; TBC's JobXML lists it with no coordinates.

### Codes and attributes

A point's code is the `m_Code` of its `FeatureCode`s, in serial order, with
repeats dropped: those on the point, else those among the dependencies of its
raw data. Each `FeatureCode` is one code as typed with its control codes
(`TOC PCC7 EL`) and the attributes typed with it (`m_AttributeCollection`:
`Type` List, String, Double, Integer, Photo, File; `m_Name`; `m_Value`, or
`m_ValueSerialNumber` for a file).

Once TBC has processed the codes, the point's `PointFeature` holds the
attributes as they stand, including edits made in TBC, named through
`m_AttributeDefinition` → the library's attribute definition `m_Name`, and its
code through `m_Definition` → `PointFeatureDefinition.m_Code`. That is what
TBC exports. The whole feature library is in the project too
(`FeatureDefinitionBlock`, `PointFeatureDefinition`, `LineFeatureDefinition`,
attribute definitions), as are the `Linestring`s TBC built from the codes.

### Linework

Each `Linestring` is a line as it stands in TBC: built from the codes when
TBC processed them, then edited by hand. `m_name`, `m_Closed`, and
`m_FeatureSerialNumber`, a `LineFeature` whose `m_Definition` is the library's
`LineFeatureDefinition` (`m_Code`). `m_Elements` are the vertices in order,
each with an `IElementTypeId` that says how the line arrives at it:

| `IElementTypeId` | Element |
| --- | --- |
| 4 | straight segment to the point `m_PointSerialNumber` |
| 17 | smooth curve to the point `m_PointSerialNumber` |
| 0 | a bare position, `m_Position.x` east, `.y` north (lines from imported KML) |

TBC draws a run of smooth segments as one curve through its points, whatever
the straight segments beside it do. Measured on the vertices of lines it
exported to shapefiles (121 lines with curves, of five projects):

- A run of two segments is the circular arc through its three points.
- In a longer run each segment is a cubic Hermite curve whose tangents are as
  long as its chord. At a point inside the run the tangent is that of the
  circle through the point and its two neighbors. At the ends of the run the
  segment is symmetrical about the middle of its chord.
- A run of one segment is straight.

The app draws it the same way, and lines from the `BC` and `EC` codes of a
field job too, which TBC turns into smooth segments. When a project has
linestrings, the app draws them instead of building lines from the codes, so
edits made in TBC show. They go into the JobXML as a `<Linework>` block of
`<Linestring>`s, which isn't part of Trimble's JobXML.

**Known:** the curves are within 0.04 ft of the exported ones, which is how far
the export moves the points themselves. Bare-position elements are skipped.

### Coordinate system

`CSDContainer.CSD` has `m_CoordinateSystemName`, `m_ZoneName` and, in newer
projects, `m_ReferenceGlobalFrameName` and `m_ReferenceGlobalFrameEpoch`.
`CSIB` is a string of byte values (`"84 78 76 32 …"`), a binary Trimble
coordinate system blob:

| What | Encoding |
| --- | --- |
| magic | `TNL CSIB`, then `f64` version (11.1) |
| names | system, zone, … datum name, ellipsoid name: null-terminated, each followed by a zero byte. The spacing between varies, so the reader finds the ellipsoid by its axes |
| ellipsoid | `f64` semi-major and semi-minor axes, then three datum translations |
| projection | `u8` type (4 = Lambert two-parallel; others unseen), name, a zero byte, then central latitude, central longitude, false northing, false easting, scale, scale, 0, 0 (`f64`, radians); `u8` 1 if the project has a location, then a zero byte, two empty values and the project height; then 0 (`f64`), two zero bytes, `u8` number of standard parallels, and parallel 1 and parallel 2 if there are two. With one, the central latitude is the parallel and the scale applies on it |
| geoid | `u8` 1 if present, then "Geoid Grid", model name (`GEOID18 (Conus)`) and file name (`g18us.ggf`) |
| horizontal adjustment | `u8` 1 if present, name, then origin N, origin E, translation N, translation E, rotation (radians), scale |
| vertical adjustment | `u8` 1 if present, name, then origin N, origin E, constant, slope N, slope E |

**Known** for Lambert: placing every point with this projection and
calibration agrees with TBC's own latitudes and longitudes to 0.1 mm. Other
projection types are a guess away; the reader reports them as unknown.

## Not read yet

- Other projection types in the CSIB; the datum transformation blob
  (`TDDTransformationParametersV2`).
- The embedded feature library (the app styles lines with its own FXL), arcs
  and other element types in linestrings besides 0, 4 and 17.
- Raw-data details beyond the circle readings, EDM distance, prism and target
  of a shot and the vector of a GNSS point; setups and backsight results.
- Surfaces, CAD, imagery and everything else a TBC project can hold.
