# Trimble Access job file (.job) format

Trimble doesn't publish the `.job` format. This is what has been worked out so
far, by comparing JOB files with JobXML (`.jxl`) exported from the same jobs.
It is enough to read points, codes, feature attributes, edits, renames,
deletes, GNSS observations and their quality control, averaged points, total
station setups with their shots and rounds, the site calibration and the
coordinate system. `src/job.ts` implements it, and
`src/job.compare.test.ts` checks it against JobXML.

Checked against Trimble Access 25.10, 25.20 and 26.10 (database versions
2510-3, 2520-12, 2610-15): eleven job and JobXML pairs in all, GNSS control
and topo work with site calibrations. Also against one job from Trimble
Access 2024.10 (database 24.10.2): a total station traverse of 26 setups,
shot in rounds and adjusted on the controller. A few records are shorter in
that older version, noted where they are. Then against 81 pairs from
2022.10 to 26.10 with stakeouts, resections, checks and total station work:
15,422 points, each within 1.5 mm of its JobXML. Everything is little-endian. Confidence is marked
where it matters: **known** means it matches JobXML on every point of every
sample, **guess** means it fits the samples but hasn't been tested by a job
that would tell it apart from something else.

## File layout

| Offset | Size | What |
| --- | --- | --- |
| 0 | 42 | `Trimble General Survey Journal`, zero padded |
| 42 | 3 | `01 04 00` (unknown, constant) |
| 45 | 3 | database version: major, minor, build (`1a 0a 0f` = 26.10.15) |
| 48 | … | records, back to back, to the end of the file |

The file is a journal. Records are only ever appended: an edit is a new
record that points back at the record it changes, so the current state of
the job is found by replaying the file from the start.

## Records

Each record is a `u32` length *n*, then *n* bytes:

| Offset | Size | What |
| --- | --- | --- |
| 0 | 1 | status (0–3). Meaning unknown; constant for each record type |
| 1 | 2 | kind (below) |
| 3 | 4 | parent record ID (0 for top-level records) |
| 7 | 2 | record type (below) |
| 9 | 4 | record ID. JobXML's `ID` attribute is this in hex |
| 13 | 8 | time stored: `f64` seconds since 1980-01-01, controller local time |
| 21 | 2 | minutes to add to local time to get UTC (420 = PDT, 480 = PST) |
| 23 | n − 25 | payload |
| n − 2 | 2 | CRC-16/ARC of bytes 0 … n − 3 (reflected poly 0x8005, init 0) |

**Known:** framing and CRC check out on every record of every sample, and the
last record ends exactly at the end of the file.

Kinds:

| Kind | Meaning |
| --- | --- |
| `0x2a30` | a new record |
| `0x2a31` | a replacement for the record whose ID is in the parent field |
| `0x2a32` | a child, like `0x2a33`: seen on the records of a stakeout, whose parent is the point's end marker |
| `0x2a33` | a child of the parent record: position, edit, delete, note… |
| `0x2a36` | the record whose ID is in the parent field is taken back. Seen on the position a resection had after each of its shots, which JobXML leaves out |

A note (type 1) that replaces a point (`0x2a31`) doesn't replace it: it is a
note about it, added later.

## Value encodings

- Strings are null-terminated UTF-8.
- Doubles are IEEE `f64`. `a0 c8 eb 85 f3 cc e1 7f` (about 1e308) means "no value". A point keyed in with a name
  and no coordinates (a placeholder the crew fills in later) has it for its northing, easting and elevation.
- Geodetic coordinates and projection angles are radians. Lengths are meters,
  whatever units the job displays in.
- Several records start with the two letters `KI` after the first byte. Points
  carry a similar two-letter tag (below).

## Record types

| Type | JobXML | Notes |
| --- | --- | --- |
| 0 | (`JOBFile` attributes) | name the job was created as, controller serial, Access version, product |
| 1 | `NoteRecord` / point `Notes` | text. As a child of a point: "Deleted 11:04:03 AM 9/25/2026", "Old values …". At the top level: "New base station detected", "VRSID:21, 37°30'28.79700", …, PRSID:19" |
| 2 | `PointRecord` | see below |
| 8 | `ECEFDeltas` … | GNSS vector, no tilt |
| 9 | `ECEFDeltas`, `DeviceAxisOrientation` | GNSS vector with IMU tilt |
| 10 | `ECEF`, `AntennaID` | child of a point measured without a base (autonomous, or RTK control over a VRS): `u8` 0, X, Y, Z of the antenna's phase center, `u32` antenna record ID |
| 15 | `WGS84` | keyed-in or base position: lat, lon (radians), height |
| 17 | `Grid` | keyed-in grid: north, east, elevation (meters) |
| 19 | `SourcePoint`, `Polar` | COGO point: source name, azimuth, horizontal and vertical distance |
| 21 | `Circle`, `StationID`, `BackBearingID`, `TargetID` | child of a point: total station observation, see below |
| 23 | `MTA`, `StationID`, `BackBearingID`, `TargetID` | child of a point: the mean of its rounds (mean turned angle), see below |
| 26 | `AtmosphereRecord` | pressure, temperature, PPM, curvature and refraction, see below |
| 27 | `BackBearingRecord` | see below |
| 29 | `StationRecord` | see below |
| 31 | — | end of a point's records (payload `00`) |
| 32 | `QualityControl1` | satellites, DOPs, epochs, start and end time |
| 33 | `QualityControl2` | vector covariance (VCV xx, xy, xz, yy, yz, zz) |
| 35 | `Precision` | horizontal, vertical |
| 36 | `EllipsoidRecord` | |
| 37 | `DatumRecord` | |
| 38 | `ProjectionRecord` | |
| 39 | `HorizontalAdjustmentRecord` | |
| 40 | `VerticalAdjustmentRecord` | |
| 41 | `CorrectionsRecord` | |
| 44 | `CalibrationPointRecord` | see below |
| 45 | `GPSEquipmentRecord` | |
| 46 | `AntennaRecord` | |
| 47 | `RoverSurveyOptionsRecord` | not decoded |
| 48 | `BaseSurveyOptionsRecord` | not decoded |
| 49 | `SurveyEventRecord` | `u8` 0, `u8` event: 1 StartRoverSurvey, 3 EndSurvey |
| 51 | `UnitsRecord` | see below |
| 54 | `FeatureCodingRecord` | `u8` 0, library name, full path on the controller, file name, 4 bytes |
| 68 | `InitialisationRecord` | `u8` 0, `u8` event (7 RTKInitialised, 8 RTKNotInitialised), `u8`, `u16` GPS week, `f64` seconds, `u8` type (3 OnTheFly, 4 ResetRTK) |
| 70 | `ReferenceRecord` | GNSS base |
| 87 | `CoordinateSystemRecord` | |
| 94 | `Stakeout` / `GridDeltas` | see Stakeouts below |
| 95 | `Stakeout` / `LinearDeltas` | see below |
| 96 | `Stakeout` / `PointDesign` | see below |
| 98 | `Stakeout` / `RoadDesign` | see below |
| 119 | — | a setup's residuals at each of its backsights, not decoded |
| 120 | `ResectionStandardErrors` | north, east, elevation; not read |
| 125 | `LinkedFilesRecord` | not decoded |
| 127 | `ActiveMapFilesRecord` | `u8` 0, then the file's path when there is one. **Guess** for more than one file |
| 128 | `JobPropertiesRecord` | not decoded |
| 135 | `TargetRecord` | see below |
| 144 | `GridStandardDeviations` | after an averaged point: `u8` 0, north, east, elevation |
| 146 | `TimeZoneRecord` | `u8` 0, zone name, `f64` hours to UTC |
| 151 | `NTRIPDataSourceRecord` | `u8` 0, mount point, data format, solution, IP address (strings), `u16` port |
| 155 | `AverageResiduals` | after an averaged point, see below |
| 172 | `DeviceAxisOrientation` (VerticalTiltError) | after a point shot with the electronic bubble: `u8` 0, `u8` 1, pitch, roll (radians) |
| 197 | `GNSSVerticalOffset` | after a GNSS shot: a note (usually empty), then the offset (`f64`, meters, negative is down) |
| 173 | `TiltSensorCalibrationRecord` | not decoded |
| 204 | `IMUCenteringAlignmentRecord` | not decoded |
| 215–217 | `DisplacementModelsRecord`, `KinematicTransformationsRecord`, `ReferenceFrameTransformationsRecord` | 216 decoded |
| 1000 | `Deleted` | child of a point: `00 00` deleted, `00 01` restored. Latest wins |
| 1001 | `TargetID` | child of a point: `u8` 0, `u32` ID of the target record that replaces the observation's own, after the target was edited. Latest wins |
| 1003 | `jobName`, point `Name` | child of record 0: the job's current name (`00 02`, name). Child of a point: its new name after a rename (`00 00`, name) |
| 1004 | `Features` | child of a point: its whole code and attribute list again, after an edit. Latest wins |

Types 92, 124, 138, 197 and 220 appear alongside total station work and are
not decoded yet. 220 follows every observation (`00 01 01 00` so far); 124 has
three angles, a distance and standard deviations like an observation, but no
point refers to it. Types 55 to 60, 66, 73 to 82, 85, 88, 117, 126, 156, 164, 182,
187, 195, 198, 200 and 221 are in every GNSS job and have no JobXML record of
their own; they look like survey style settings and aren't needed to read
the job.

### Point (type 2)

| What | Encoding |
| --- | --- |
| note | string, usually empty. A point whose attributes were edited before it was stored opens with "Modified 2:01:25 PM 11/6/2026", "Old values CTRLP", a line each |
| feature codes | `u32` count, then for each: string number, code, `u8` 3, `u16` 0 (one zero byte only in 2024.10, and neither the 3 nor the zeros in 2022.10 and before), `u32` attribute count, attributes. The string number is usually empty (a lone zero byte); JobXML appends it to the code, so `1` + `EL` is `EL1` |
| attribute | `u16` type, name, value: type 0 Numeric `f64`; 1 Text string; 2 Menu `u16` item index + string; 5 File string; 7 Integer `i32` (`01 00 00 80` when empty); 8 Photo string (file name only; JobXML adds `<job> Files/`) |
| description 1 | string |
| description 2 | string |
| ? | 2 bytes, 0 |
| office features | `u32` count (not in 2021), then for each: string number, code, 2 bytes (`03 00`), the `LinkId` as a string, `u32` attribute count, attributes. JobXML's `ExtendedFeatures`: what Business Center knew of the point this one checks or stakes out |
| name | string |
| source | 2 ASCII letters: `KI` keyed in, `TP` topo, `SI` base, `CN` control, `CC` copied, `AV` averaged, `F1` total station face 1, `F2` face 2, `MA` mean turned angle, `AJ` adjusted, `SN`… |
| method | `u16`: 1 Coordinates, 6 BearingDistancePointIntersection, 11 GpsStaticObservation, 12 GpsFastStaticObservation, 13 GpsRTKControlPoint, 21 GpsSingleAutonomousPoint, 32 CogoCalculated (such as a point computed to replace a deleted shot), 37 AngleOnly, 39 DirectReading, 44 DistanceOffset, 54 MeanTurnedAngle, 56 Resection, 57 a resection's position so far (taken back later), 59 CopiedPoint, 60 FromBase, 61 TraverseAdjusted |
| survey method | `u16`: 0 KeyedIn, 1 Autonomous, 3 Fix (total station), 14 RTK, 15 NetworkRTK |
| classification | `u16`: 0 Check, 1 BackSight, 2 Stakeout, 3 Construction, 4 Normal, 5 MTA, 6 Adjusted, 7 Averaged, 8 NetworkAdjusted, 9 Control |
| ? | `u8` 0 |
| source file | string: for a copied point, the path of the file it came from |
| ? | `u16` 0 or 1 |

A point's precision (35), quality control (32, 33), bubble tilt (172) and, for
an averaged point, standard deviations (144) and residuals (155) follow it as
top-level records, up to the point's end marker (31).

Several points can share a name: a mark shot twice and then averaged, a
base keyed in and later checked, or a traverse point shot on both faces from
two setups, meaned and then adjusted. JobXML's `Reductions` has one point
per name, chosen by Trimble Access's search rules ("Managing points with
duplicate names" in its help):

- Stored coordinates (keyed in, copied, averaged, adjusted) come before any
  measurement, whatever the classes and the order in the file.
- Among stored coordinates the class decides: Control, Averaged, Adjusted,
  Normal, Construction. Within a class the oldest stands, except that a
  newer control point replaces an older one.
- Among measurements, one that fixes the point comes before a shot of angles
  alone. Then the class decides, backsight and stakeout shots counting as
  Normal, and a mean turned angle outranking only the single shots of its own
  setup. Otherwise the oldest stands.
- A check shot is the point only when there is nothing else.

**Known** on the samples: Averaged over Normal, Normal over Check, Adjusted
and Control over everything measured, copied coordinates over later shots,
and a setup's first mean turned angle over its single-face shots. These
rules pick the same record as JobXML for all 36 names of the traverse job.

The point's code in JobXML is the feature code names joined by spaces.
JobXML from Access 26 only lists codes that have attributes as `Features`;
Access 25 also lists the plain ones (BL, EL…).

### GNSS vector (types 8 and 9)

`u8` 0, ΔX, ΔY, ΔZ (`f64`, ECEF meters), `u32` reference record ID, `u32`
antenna record ID. Type 9 then has `u8` 3 (IMU tilt), yaw, pitch, roll
(radians), their standard deviations, and `u8` IMU alignment (3 Fine, the
only one seen).

The vector runs from the base antenna's phase center to the rover's. To get
the ground mark (**known**, matches JobXML to < 0.01 mm on every point):

1. Base mark: the WGS84 position of the point named in the reference record.
2. Base phase center: up the ellipsoid normal by the base antenna's height.
3. Rover phase center: base phase center + ΔX, ΔY, ΔZ.
4. Pole length *H*: antenna record's measured height + the equipment record's vertical offset.
5. Down the pole. In local east/north/up at the phase center, with
   *p* = −pitch, *r* = roll, *a* = −yaw:
   forward = *H* sin *p* cos *r*, right = *H* sin *r*, up = *H* cos *p* cos *r*;
   east = forward sin *a* + right cos *a*, north = forward cos *a* − right sin *a*.
   Without tilt, it's *H* straight down.
6. Up by the shot's vertical offset (type 197), if it has one.

### Quality control (32, 33)

QC1 (32), offsets into the payload: 1 seven `u16` satellite counts (total,
GPS, GLONASS, Galileo, QZSS, BeiDou, NavIC), 15 the same seven as the minimum
during the occupation, 30 PDOP, GDOP, HDOP, VDOP (`f64`), 62 the same four at
the moment of storing, 102 `u16` positions used, 154 `u16` start GPS week,
156 start seconds, 164 `u16` end week, 166 end seconds, 176 correction age.
The satellite list and the warning flags are in there too and aren't decoded.

QC2 (33): `u8` 0, `u16` satellites, error scale, VCV xx, xy, xz, yy, yz, zz,
unit variance.

### Averaged points (144, 155)

Residuals (155): `u8` 0, `u32` count, then 72 bytes for each observation: 17
bytes (not understood), `u32` ID of the observation's point record, `u8`
included in the average, north, east and elevation residuals, three empty
doubles (the angle residuals of a total station observation), 2 bytes.

### Stakeouts (94, 95, 96, 98)

Children of the end marker (31) of the point that was staked, or that checked
another one. Every stakeout has 94, with 96 for a point's design or 98 and 95
for a road's. A delta is the design less the stake, so an elevation above
zero is fill.

- **Grid deltas (94):** `u8` 0, north, east, elevation.
- **Linear deltas (95):** `u8` 0, station, offset, elevation, more not read.
- **Point design (96):** `u8` 0, a string ("Default" or empty), the design
  point's name, `u16` 0, its code, its elevation twice.
- **Road design (98):** `u8` 0, the same string, `u16` method (6
  StationAndOffset), `u16`, the road's name, station twice, `i32` −1, `u32`
  station class (1 CrossSection), offset, elevation, more not read.

### Total station (21, 23, 26, 27, 29, 135)

Worked out from two real jobs: one setup shot on face 2 (Access 26.10),
checked against TBC's export of it and against the design point of a shot it
staked out, and a traverse of 26 setups shot in rounds (Access 2024.10),
checked against its JobXML. Angles are radians, distances meters.

- **Station (29):** `u8` 0, station point name, instrument height as
  measured, `u16` what it was measured to (0 true height, 1 the bottom
  notch), how far out and up from there the axis is, `u32` instrument record ID, `u32` atmosphere record ID (type 26),
  `u32` 1, `u32` 1, 2 bytes, the station scale factor, then an empty double,
  `u32` 1 and three empty doubles.
- **Atmosphere (26):** `u8` 0, pressure (millibars), temperature (°C), PPM,
  `u8` apply earth curvature, `u8` apply refraction, refraction coefficient
  (0.142), 2 bytes (`01 00`, not understood).
- **Backsight (27):** `u8` 0, station name, backsight name, then three
  doubles: the face 1 circle reading to the backsight, the face 2 reading,
  and an empty one. The record is first written with face 1 alone and
  replaced (kind `0x2a31`) once face 2 has been read. The azimuth to the
  backsight is not stored (below).
- **Target (135):** a note (empty, or "Old target values 5.550sft +10mm" once
  edited more than once), name ("Target 2"), `u16` target number, `u8` 0,
  target height with the same three values after it as an instrument
  height, bytes not decoded (31 of them, none before Access 2025.10), `u32`
  prism type (1 VX/S Series MultiTrack, 9 S Series traverse), prism
  constant, `u32`, `u32` the prism's shape (below), 11 bytes. The prism
  constant is always the double 27 bytes from the end.
- **Observation (21, child of the point):** `u8` 0, horizontal circle,
  vertical circle, slope distance as measured (no prism constant, no PPM;
  empty for a shot of angles alone), `u16` face (1 or 2), three standard deviations,
  `u16` 0 or 2, an empty double (absent before Access 2025.10, so 67 bytes
  instead of 75), then the record IDs of the station, target and backsight,
  and `54 08`. The IDs are best read from the end: they start 14 bytes
  before it. A vertical circle over 180° is a face 2 reading, whose zenith
  angle is 360° less the circle.
- **Mean turned angle (23, child of the point):** `u8` 0, mean horizontal
  angle turned from the backsight, mean zenith angle, mean slope distance
  (empty when the rounds were angles alone), three standard errors, three
  `u32` counts (horizontal angles, vertical angles, distances), then the
  same three record IDs and `54 08`.

A height measured up to a notch, *m*, is a slope: the true height is
√(*m*² − out²) + up (**known**, on 286 shots from a bottom notch).

A MultiTrack prism's center isn't on the axis of its pole, so Trimble
corrects the vertical circle and distance of a shot from above or below, and
JobXML has both the corrected values and the raw ones. The job only stores
the raw ones. With *k* 15 mm when the target's shape number is 3 and 22 mm
when it is 0 or 4, and *e* the angle above level, the circle turns by
*k* sin *e* / (distance + prism constant) (**known**, 3,631 shots), and the
distance shortens by (*k* + 9.2 mm)(1 − cos *e*) (a fit, within 0.03 mm).

Trimble Access reduces a shot like this. It matches JobXML on the 542 shots
of the traverse job: across the line 0.00 mm, elevation within 0.14 mm.

1. Slope distance: (measured + prism constant) × (1 + PPM × 10⁻⁶).
2. Zenith angle: observed + *k* × slope × sin *z* / (2*R*), for refraction
   coefficient *k* and earth radius *R* = 6,371,000 m.
3. Level distance: slope × sin *z*. This is horizontal at the prism's height.
4. Rise: slope × cos *z* + level² / (2*R*) for curvature. The elevation is
   the station's + instrument height + rise − target height.
5. Azimuth: for a single reading, the azimuth to the backsight + the reading
   − the backsight reading **on the same face**. For a mean turned angle,
   the azimuth to the backsight + the angle.
6. Grid distance: level × station scale factor × the combined scale factor
   halfway along the line at the prism's height (the projection's point
   scale, and the ellipsoid height for the elevation factor).

Steps 2 and 4 apply only when the atmosphere record turns them on.

### Calibration point (44)

`u8` 0, grid point name, GNSS point name, `u8` dimension (2 = horizontal
only, 3 = 3D), `u8` 0, vertical residual, horizontal residual, 3D residual,
the control point's north, east and elevation, then the residual north, east
and elevation, `u32` record ID. The residuals are empty in a calibration that
was carried into the job instead of computed in it.

### Equipment (45) and antenna (46)

Equipment: `u8` 0, receiver type, a short serial, receiver serial, firmware
`f64`, antenna type, antenna short name, measurement method ("Bottom of quick
release"), antenna serial, `u16` antenna number, `u8` antenna method, `u8`,
tape adjustment, horizontal offset, vertical offset (`f64`s), …

Antenna: `u8` 0, measured height `f64`, `u8` measurement type (0 Corrected,
3 Raw), `u8`, `u32` equipment record ID, ….

Reference (70): `u8` 0, base point name, `u32` antenna record ID, `KI`.

### Coordinate system

Payload offsets (after the 23-byte header):

- **Ellipsoid (36):** 3 semi-major axis, 11 flattening, 23 `i32` EPSG.
- **Projection (38):** 3 `u16` type (1 = ScaleOnly, 7 = Lambert2Parallel), 5 central latitude,
  13 central longitude, 21 scale, 29 false northing, 37 false easting,
  63 parallel 1, 71 parallel 2 (angles in radians). Project location height
  is 41 bytes from the end (the record is 2 bytes shorter before Access 26).
- **Datum (37):** 62 `i32` reference frame ID, 66 `i32` EPSG, 74 epoch,
  82 frame name, then displacement model name.
- **Horizontal adjustment (39):** 3 `u16` type (0 none, 1 PlaneAdjustment),
  then origin N, origin E, translation N, translation E, rotation (radians),
  scale.
- **Vertical adjustment (40):** 3 `u16` type (0 none, 3 GeoidModel, 4 and 5
  GeoidModelAndInclinedPlane), origin N, origin E, slope N, slope E, constant,
  geoid file name (`g18us`), `i32` EPSG. Type 4 is a calibration computed in
  the job and 5 one carried into it; JobXML names both the same.
- **Coordinate system (87):** system, zone and datum names; the last 12 bytes
  are `i32` zone ID, projected CRS EPSG and compound CRS EPSG (-1 for none).
- **Corrections (41):** byte 16 is the Cogo distance setting (0 grid, 2 ground).
- **Units (51):** `u16`s from offset 1, numbered in one list across all kinds
  of unit: distance, height, angle, latitude/longitude, ?, ?, temperature,
  pressure, grade, area, volume. Then at 50 precision (0 1Sigma, 1 95Percent,
  3 DRMS) and at 52 mass. Seen: 0 Metres, 6 USSurveyFeet, 14 DMSDegrees,
  29 Celsius, 30 Fahrenheit, 31 MilliBar, 32 InchHg, 37 SquareMetres,
  40 SquareUSSurveyFeet, 50 CubicMetres, 54 CubicUSSurveyYards, 59 Kilograms,
  65 Pounds.
- **Kinematic transformations (216):** `u8` 0, `u32` count, then each: `u32`
  system ID, `u32` type (1 = 14 parameters), name, source, target, epoch, 16
  bytes, rotations X Y Z, translations X Y Z, scale, then their rates in the
  same order, 2 bytes.

## What the JOB doesn't have

Trimble Access computes these when it exports JobXML, and the JOB doesn't
store them. `src/job.ts` computes them the same way, and on every sample
they match JobXML to 0.01 mm:

- **Grid coordinates of measured points.** The WGS84 position is moved onto
  the job's own ellipsoid (for NAD83, GRS80: the datum shift is zero but the
  flattening differs, worth 0.1 mm of northing), projected, then put through
  the site calibration's plane adjustment.
- **Elevations of measured points.** Height above the job's ellipsoid, less
  the geoid height, plus the vertical adjustment's constant (and its slopes
  from the origin: **guess**, every sample's slopes are zero). The geoid model
  isn't in the job, only its file name; see below.
- **The combined scale factor.** Given at the mean of the points' grid
  coordinates (one point per name) and the project height.
- **The azimuth to a backsight.** Worked out from the coordinates of the
  station and the backsight as the search rules give them when the job is
  exported, so a traverse adjustment changes it. JobXML's
  `OrientationCorrection` is that azimuth less the mean of the backsight's
  face 1 reading and its face 2 reading turned 180°.
- **The ellipsoid height of a total station point.** The elevation factor
  needs it, and it is the elevation plus the geoid height (less the
  calibration's inclined plane, if any). `parseJxl` works it out when it is
  given the job's geoid model, at the setup and half way along each shot.
  On the traverse job this takes the points from 2 mm off JobXML (5 parts
  per million of the 365 m longest shot, with the elevation standing in) to
  0.09 mm. Without the geoid model the elevation still stands in.

## Geoid grid file (.ggf)

The geoid model is a separate file in the controller's System Files folder,
such as `g18us.ggf` for GEOID18. `src/geoid.ts` reads it. Little-endian:

| Offset | Size | What |
| --- | --- | --- |
| 0 | 2 | zero |
| 2 | 14 | `TNL GRID FILE`, null terminated |
| 16 | 32 | model name (`GEOID18 (Conus)`), null padded. JobXML's `GeoidName` |
| 48 | 16 | `f64` south and north latitude, degrees |
| 64 | 16 | `f64` west and east longitude, degrees east (230 = 130°W) |
| 80 | 16 | `f64` latitude and longitude spacing |
| 96 | 8 | `i32` rows, `i32` columns |
| 104 | 42 | flags, not understood |
| 146 | … | `f32` geoid heights in meters, row by row from the south-west corner, each row west to east |

Trimble Access interpolates with a quadratic through the three nearest rows
and columns (**known**: this matches its elevations to 0.01 mm, where
bilinear interpolation is off by up to 1 mm).

## Geoid models the site serves

The site has the usual models itself (`public/geoid/`, made by
`scripts/geoids.mjs`, read by `src/geoidtiles.ts`), so a `.ggf` is only
needed for others. The job's file name picks one:

- `g18us` → GEOID18 (**known**, Nick's jobs). `GEOID18 (Conus) Fixed` is a
  name Trimble Access gave GEOID18 in one job (**seen**). Built from NGS's
  big-endian `g2018u0.bin` rounded to 0.1 mm, it gives Trimble's elevations
  to 0.01 mm on every GNSS point of the samples (**known**), so Trimble's
  `g18us.ggf` holds the same heights.
- Anything with `12b` → GEOID12B, `cgg2013` → CGG2013a, `ht2`/`htv2` →
  HTv2.0, with `1997`, `2002` or else epoch 2010 (**guess**: no sample job
  uses these, and Trimble's file names for them aren't known).
- The region (lower 48, Alaska, Hawaii, Puerto Rico...) is the first of the
  model's grids that holds the point, so `g18us` near Puerto Rico gets
  GEOID18's Puerto Rico grid (**guess** that Trimble does the same).
- Canada's grids are interpolated the same quadratic way (**guess**: Trimble
  is taken to use one method for every `.ggf`). It differs from PROJ's
  bilinear by up to a few centimeters between nodes in places on HTv2.0.

## Still to work out

- A resection's orientation. Trimble averages it over the backsights; the
  reader turns from the first one, up to 1.5 mm out on the samples.
- Types 92, 119, 124, 138 and 220; the construction offsets (105) and cross section (113) of a road stake.
- The two bytes that end an atmosphere record, and the bytes of a target record between its height and its prism type.
- Enum values not in the samples: other projections, units, methods.
- The satellite list and warning flags in quality control 1.
- Survey options (47, 48), IMU alignment (204), tilt sensor calibration (173).
