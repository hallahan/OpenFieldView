# Trimble GNSS log (.T04) format

A `.T04` is what a Trimble receiver writes when it logs for post-processing:
the raw measurements to every satellite, the orbits the satellites broadcast,
and the receiver's settings. Trimble doesn't publish the format, and the usual
way to read one is Trimble's own converter to RINEX. This was worked out from
75 logs of R12, R12i and similar receivers from 2025 and 2026, and checked
against the RINEX files Business Center had made from some of them: every
code and phase in the RINEX copies matches to within a millimeter.

`src/t04.ts` implements it. `src/fixtures/gnss.ts` writes a small T04 of
made-up measurements for the tests.

## The file

| Bytes | |
| --- | --- |
| u32, big-endian | length of the header that follows (13) |
| header | not read |
| blocks to the end | u8 kind, u24 big-endian length, then that many bytes |

A block of kind 5 is packed with bzip2 and one of kind 8 with zstd. Unpacked
and put end to end, the blocks are one stream of records. A receiver that lost
power leaves the last block cut short; the records before it are good.

## Records

Each record starts with its length (u8, which counts itself) and a type (u8).
What follows depends on the type. Numbers are big-endian here.

| Type | What it is |
| --- | --- |
| `0x23` | measurements, and other newer records, as Avro (below) |
| `0x15`, 187 bytes | GPS orbit (LNAV) |
| `0x1c 0x04`, 186 bytes | Galileo orbit |
| `0x1c 0x0b`, 179 bytes | BeiDou orbit (D1/D2) |
| `0x1c 0x10`, 251 bytes | GPS orbit (CNAV), not read |
| `0x10 0xc7` | a setting, as text: `Key:Value` |
| `0x21 0x1f` | the receiver's own position: latitude, longitude (degrees) and height as doubles from byte 3 |

Settings the app uses: `ReceiverId` (`173,TRIMBLE R12,<serial>`),
`AntennaArpHeight` (the mark to the bottom of the antenna mount) and
`AntennaApcHeight` (the mark to the phase center). When nobody entered a
height, the first is minus the antenna's own phase center offset and the
second is 0. The receiver's own position is of the phase center.

### Avro records (`0x23`)

These can be longer than 255 bytes, and carry their own descriptions:

- length: `byte 0 | (byte 2 & 15) << 8`
- `byte 2 >> 4`: 0 a whole record, 1 the first part of a long one, 2 a middle
  part, 3 the last
- from byte 3, the record's id as a 7-bit variable-length number, then a byte
  that is 0 for a description and anything else for data, then the body

A description is an Avro schema as JSON, ending in a zero byte. Data is Avro's
binary encoding of it. Id 1's description comes before the measurements start
over; id 19 holds the measurements, one record to an epoch.

### Measurements (id 19)

Each value is stored as what changed since the epoch before, item by item in
the order the arrays are in. An empty array means nothing changed. Four fields
that change steadily (`epoch__receiveTime`, `clock__clkOffset`,
`clock__steerClkOffsetM`, `sv__meas__phase`) are stored from the third epoch
on as the difference from where the two epochs before point to.

`_Nb` is the number of satellites, `_Nb_Na` how many signals each has, `_Na`
the number of clocks. Then, for each satellite, `sv__svId` and
`sv__rt_sattype` (0 GPS, 1 SBAS, 2 GLONASS, 3 Galileo, 10 BeiDou), and for
each signal:

- phase in cycles: `-sv__meas__phase / 32768`
- code in meters: `wavelength * phase + sv__meas__range / 128`
- `sv__meas__slipCount`, which goes up when the receiver may have lost count.
  Most of these are false alarms or were mended, see below.

`sv__meas__blockType` and `sv__meas__trackType` say which signal it is:

| System | block / track | RINEX | MHz |
| --- | --- | --- | --- |
| GPS | 0/0, 1/2, 1/5, 2/8 | 1C, 2W, 2X, 5X | 1575.42, 1227.6, 1227.6, 1176.45 |
| Galileo | 0/23, 2/11, 3/11, 4/14 | 1X, 5X, 7X, 8X | 1575.42, 1176.45, 1207.14, 1191.795 |
| BeiDou | 6/26, 7/29, 3/28 | 2I, 6I, 7I | 1561.098, 1268.52, 1207.14 |

GLONASS and SBAS are there too, and aren't used.

### Orbits

Angles are in half circles and times are seconds of the week. Fifteen doubles
in a row hold the orbit, in the same order for every system: `Crs`, `Δn`,
`M0`, `Cuc`, `e`, `Cus`, `√A`, `Cic`, `Ω0`, `Cis`, `i0`, `Crc`, `ω`, `Ω̇`,
`i̇`. Where the rest is, by byte:

| | GPS | Galileo | BeiDou |
| --- | --- | --- | --- |
| satellite u8 | 2 | 3 | 3 |
| GPS week u16 | 3 | 5 | 5 |
| time sent i32 | 9 | 7 | 11 |
| toc i32 | 13 | 140 | 15 |
| toe i32 | 17 | 13 | 19 |
| af0, af1, af2 | 45, 37, 29 | 144, 152, 160 | 47, 39, 31 |
| group delay | 21 | 168 (E5a), 177 (E5b) | 23 |
| the fifteen | 53 | 17 | 55 |

Galileo's health is a u16 at 138 (0 is healthy), and byte 176 says which of
its two clocks it is: 1 is I/NAV (E1 with E5b), 2 is F/NAV (E1 with E5a).
BeiDou's times are already GPS time, 14 seconds ahead of its own.

## From measurements to a position

This part is the same for a T04 and a RINEX file. `src/gnsspos.ts` does the
arithmetic, `src/gnsslogs.ts` decides which logs go together, and
`src/gnssjxl.ts` picks the best of the positions there are.

**From one log.** Two frequencies are combined to take out the ionosphere.
All epochs are adjusted together: one position, one wet delay of the air, a
clock at each epoch, and one constant for each unbroken run of phase, with the
broadcast orbits. The dry air is Saastamoinen's formula with Niell's mapping.
GPS clocks are for the encrypted code and receivers log the civil one, so each
GPS satellite has a small offset of its own (the `CIVIL_CODE` table, measured
from logs on surveyed marks). What is left is mostly the error of the
broadcast orbits and clocks. The sun and moon also move the ground up and down
by as much as 0.15 m; taking that out was tried and made no difference that
could be measured, so it isn't.

**From a station.** When a log of four hours or more (a CORS station's daily
file) covers the same time within 80 km, the two are differenced, which takes
out what both saw alike. The phase counts between them are whole numbers, and
are fixed one after another, the surest first. The station's coordinates come
from the other files beside it (a mark of the station's name in a project or a
points file, within 1.5 m of where its own log puts it) or else from its own
log. All stations are taken from one file where possible, the one with the most
of them and then the newest, because lists of different years are often on
different epochs.

GPS sends its second signal two ways (2W and 2X above), and some receivers log
only the one or the other. Between two such receivers the phase is used all
the same, but its count isn't a whole number, so it is left free.

**From the NOAA CORS Network.** `src/cors.ts` fetches the stations a log
didn't come with, from NOAA's public storage
(`noaa-cors-pds.s3.amazonaws.com`): the nearest within 80 km that have a file
of that day, going on to the next until two have had their counts settled, five
files at most. The files are compact RINEX (`src/hatanaka.ts`), an epoch every 30
seconds. Only the station and the day are asked for.

- NOAA's coordinates are of the antenna's reference point, in ITRF2020 at
  2020.00, with how the station moves. They are carried to the day of the log,
  which is the frame the broadcast orbits are in.
- The phase center is taken as 0.05 m above the reference point, which is right
  for the usual choke rings. Some antennas differ by 0.06 m, which goes into
  the height. The aviation network's stations (WAAS) differ by 0.4 m and are
  passed over.
- A station's own daily file among the logs gets NOAA's coordinates too, and
  nothing is fetched for a log that could be measured from it.
- A log without its navigation file gets NOAA's `brdc` file of the day.
- When NOAA can't be reached, or doesn't have the day yet, the log is placed
  without, and a field book asks again on a later visit.

The position is in NAD83(2011) **at the date of the log**, and the point says
so. Published lists are for another date: 2010.00 or, for much of California's
control, 2017.50. Near the coast of California the difference grows by about
0.03 m a year. That is why the coordinates in the field
book's own files come first: a log measured from those agrees with the job.
Where one of its stations has a daily file among the logs and coordinates in
another file, a log measured from the CORS Network is moved by the difference
between those and NOAA's, and agrees with the job too.

**Slips.** Receivers flag many more slips than there are. Breaking the phase
at each one made a two-receiver solution no better than one log alone, so a
run of phase is broken only when the two frequencies stop agreeing with each
other, and a flag just makes that check stricter.

How far off it was, against 59 logs on static control adjusted in Business
Center:

| | across, usual | across, worst | height, usual | height, worst |
| --- | --- | --- | --- | --- |
| the receiver's own position | 1.2 m | | 3.3 m | |
| one log, open sky | 0.2 m | 0.5 m | 0.2 m | 0.7 m |
| one log, under trees | 0.4 m | 1.1 m | 1.2 m | 1.9 m |
| from a station placed by its own log | 0.08 m | | 0.09 m | |
| from a station at its known coordinates | 0.01 m | 0.04 m | 0.04 m | 0.1 m |

"Usual" is the median. The last row is for logs whose phase counts could be
settled; short logs and logs under trees often can't be, and are then 0.2 m
off as a rule and up to 1.3 m. Each log's details in the app say how it was
placed and how far off it may be.

From the CORS Network, 26 logs of 40 minutes to four hours against the same control,
stations 15 to 26 km away, after taking out the one shift between the
epochs (and a plane for the geoid in height):

| | logs | across, usual | across, worst | height, usual | height, worst |
| --- | --- | --- | --- | --- | --- |
| counts settled | 20 | 0.004 m | 0.012 m | 0.01 m | 0.04 m |
| counts left free | 6 | 0.02 m | 0.16 m | 0.02 m | 0.07 m |

With coordinates for the station from the control's own list, no shift is left
to take out: 28 logs were 0.006 m off across as a rule, and 0.05 m at worst.

The compact reader was checked against NOAA's plain files of the same day:
2,880 epochs from each of three stations, all readings the same.

This is for finding a log on the map and knowing which mark it was on. It is
not a substitute for processing the baselines.
