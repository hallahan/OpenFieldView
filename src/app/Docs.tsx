// The docs: what every part of OpenFieldView does (/docs), and a first
// walk through it with pictures (/docs/getting-started). Written for the
// crew and the office, not for developers: the README has the rest.

import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { COMING_SOON } from './formats';
import { Icon } from './icons';
import { useHashScroll, useTitle } from './pagehooks';

/** A picture from the walk-through, with what it shows. */
function Shot({ src, alt, wide = false }: { src: string; alt: string; wide?: boolean }) {
  return (
    <figure className={wide ? 'shot wide' : 'shot'}>
      <img src={src} alt={alt} loading="lazy" />
    </figure>
  );
}

/** A key on the keyboard or a word to type. */
const K = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;

interface Section {
  id: string;
  icon: string;
  title: string;
  body: ReactNode;
}

const SECTIONS: Section[] = [
  {
    id: 'start',
    icon: 'arrow',
    title: 'Start here',
    body: (
      <>
        <p>
          OpenFieldView puts a survey crew's field files on a map: Trimble Access jobs, Carlson raw files, points files, Civil 3D drawings and Google Earth layers,
          on the controller, a phone or the office desktop. There are two ways to use it.
        </p>
        <ul>
          <li>
            <strong>Open a file without an account</strong> in the <a href="/viewer">Viewer</a>. The file is read in your browser and never leaves the device.
          </li>
          <li>
            <strong>Keep a job's files in a field book.</strong> With a free account, a field book holds a job's files, layers and photos together, day by day, at
            one link the crew can open.
          </li>
        </ul>
        <p>
          New to it? The <Link to="/tour">guided tour</Link> opens finished field books at one thing worth seeing after another, with nothing to set up. Then{' '}
          <Link to="/docs/getting-started">Getting Started</Link> walks through a job of your own from the first file to a plan, in about five minutes.
        </p>
      </>
    ),
  },
  {
    id: 'field-books',
    icon: 'books',
    title: 'Field books',
    body: (
      <>
        <p>
          A field book is everything for one job: data collector files, drawings, map layers, photos, feature libraries and geoid models. There is nothing to set
          up. Make one from <strong>Your field books</strong> with <strong>New field book</strong>, give it a name (the job number and a few words is plenty), and
          add files.
        </p>
        <h3>Adding files</h3>
        <ul>
          <li>
            <strong>Add a folder</strong> takes the job's whole folder from the controller, photos included, and sends only what the book doesn't have yet. Chrome,
            on Android too, remembers the folder, so the next day it's one tap on <strong>Add what's new from</strong> and the folder's name. On a desktop you can also drop a folder or files anywhere
            on the page.
          </li>
          <li>
            <strong>Add files</strong> picks single files. Everything goes in the same way, whatever it is: Files is the one place files go in.
          </li>
          <li>
            A file you add again becomes a <strong>new version</strong> of the one before, not a second copy. It's matched by name, and a job file also by its
            points, so a job saved under a new name is still recognized. A file that hasn't changed is skipped. Earlier versions stay in the book under{' '}
            <strong>More</strong>, where a wrong guess can be put right.
          </li>
          <li>
            A free account holds 100 MB, unless the site's admin has set another size, and one file can be up to 95 MB. For more, press{' '}
            <strong>Request more space</strong> on your Account page: it writes an email to the admin, ready to send. The same button shows on your field books
            and in a field book once your account is 80% full. Photos are shrunk to 2000 pixels on the long side before they're sent, keeping their time and GPS
            position; <strong>Keep original photos</strong> on your Account page turns that off.
          </li>
        </ul>
        <h3>Days</h3>
        <p>
          Every day with uploads has its own page. The day picker in the top bar (at the top of Files on a phone, under the book's name) shows the book as it stood at the end of that day, and the plain link is always
          the latest. Files added or changed on the day you're looking at are marked <strong>New</strong> and <strong>Updated</strong>. See{' '}
          <a href="#what-changed">What changed</a> for comparing two days.
        </p>
        <h3>Sharing</h3>
        <p>
          A book's link, <code>openfieldview.org/b/</code> and six letters and digits, opens it for anyone who has it, on any device and without an account. Copy
          it from <strong>Share</strong> in the top bar, or let someone standing by point their phone's camera at the big QR code it shows. Under the code, <strong>Open in Claude</strong> hands the book to an AI assistant (see <a href="#ai">Use with AI</a>). To keep a job to the crew, set a simple <strong>password</strong> under{' '}
          <strong>Settings</strong> and tell them what it is; <strong>Share</strong> shows it under the link, so the crew can read everything they need off one screen. Anyone who can open the book can add files to it, from a data collector too, without signing in. Those files count toward your storage. To keep a book for looking only, switch off <strong>Others can add files</strong> under <strong>Settings</strong>. Only you, the owner, can delete files, save a sketch or change the settings, and a file sent again becomes a new version, so nothing is overwritten.
        </p>
        <p>
          Texted or posted, the link shows a picture of the book's map with its name, how many points and files it holds and when the last upload was, with or without a password.
          Your page draws that picture again whenever you open the book after its files, name or coordinate system have changed, from the basemap you have on.
        </p>
        <p>
          A link can also open the book on one thing. Put a question mark after its address, then any of these with <code>&amp;</code> between them:{' '}
          <code>point=101</code> for a point, <code>since=2026-12-14</code> for what changed since a day, <code>basemap=satellite</code> (or <code>streets</code>,{' '}
          <code>topo</code>, <code>grid</code>), <code>show=calibration</code> (or <code>files</code>, <code>layers</code>, <code>points</code>, <code>lines</code>,{' '}
          <code>info</code>) for a tab, <code>plan=1</code> for Draft a plan, and <code>at=36.95950,-122.03825,18.3</code> for a place on the map: latitude,
          longitude and zoom, then a tilt and a turn if you want them.
        </p>
        <h3>Settings</h3>
        <ul>
          <li>
            <strong>Name</strong>: rename the book at any time; the link stays the same. You can also tap the book's name, or the pencil beside it, at the top of the map page and type a new one there.
          </li>
          <li>
            <strong>Password to open</strong>: set, change or remove it.
          </li>
          <li>
            <strong>Others can add files</strong>: on, anyone who can open the book can upload to it. Off, only you can.
          </li>
          <li>
            <strong>Coordinate system</strong>: for files that don't say their own, such as Carlson RW5 and points files. Job files that carry a coordinate system
            keep using theirs.
          </li>
          <li>
            <strong>Delete this field book</strong>: removes it and every file in it, for good.
          </li>
        </ul>
        <p>
          <strong>Download all as a zip</strong>, under the files, saves the latest version of every file in the book, side by side in one folder. Unzip it on the data collector and the files are ready to use.
        </p>
      </>
    ),
  },
  {
    id: 'files',
    icon: 'file',
    title: 'Files it reads',
    body: (
      <>
        <table className="doc-table">
          <thead>
            <tr>
              <th>File</th>
              <th>What you get</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                Trimble Access job <code>.job</code>
              </td>
              <td>
                Straight off the controller, no export needed: points, codes and attributes, GNSS and total station shots, the site calibration and the RTK bases.
                Elevations come from the job's geoid model, which OpenFieldView brings itself: GEOID18 and GEOID12B (NOAA) in the US, CGG2013a and HTv2.0 in
                Canada (Natural Resources Canada, under the{' '}
                <a href="https://open.canada.ca/en/open-government-licence-canada" target="_blank" rel="noopener">
                  Open Government Licence – Canada
                </a>
                ). For any other model, add its <code>.ggf</code> file from the controller's <code>Trimble Data/System Files</code> once.
              </td>
            </tr>
            <tr>
              <td>
                JobXML <code>.jxl</code>
              </td>
              <td>The same as a job file, exported from Trimble Access or Business Center.</td>
            </tr>
            <tr>
              <td>
                Trimble Business Center <code>.vce</code> <code>.vcl</code> <code>.asc</code>
              </td>
              <td>
                The project's points with TBC's own coordinates, and its hand-edited linework. Objects copied out of a project (.vcl) and the data exchange file (.asc)
                open the same way.
              </td>
            </tr>
            <tr>
              <td>
                Carlson SurvCE / SurvPC <code>.rw5</code>
              </td>
              <td>Side shots, traverses, angle sets and GPS points, reduced from the raw observations. Pick its coordinate system under Files.</td>
            </tr>
            <tr>
              <td>
                Points file <code>.csv</code> <code>.txt</code> <code>.xlsx</code> <code>.xls</code>
              </td>
              <td>
                One point to a line: point, northing, easting, elevation, description (PNEZD), easting first (PENZD), or latitudes and longitudes. Pick its
                coordinate system, units and column order under Files.
              </td>
            </tr>
            <tr>
              <td>
                AutoCAD and Civil 3D <code>.dwg</code> <code>.dxf</code>
              </td>
              <td>
                The drawing's lines, text and blocks as a map layer with its CAD layers, and the COGO points of a .dwg as a list of points. A .dwg has to be saved as 2004
                to 2018 and later.
              </td>
            </tr>
            <tr>
              <td>
                MicroStation <code>.dgn</code>
              </td>
              <td>
                A V8 design as a map layer, with its levels.
              </td>
            </tr>
            <tr>
              <td>
                LandXML and Trimble roads <code>.xml</code> <code>.rxl</code>
              </td>
              <td>
                Alignments drawn with their stations, curves and profile elevations. A LandXML file's points, parcels and plan features come too.
              </td>
            </tr>
            <tr>
              <td>
                Shapefile <code>.shp</code>
              </td>
              <td>
                Lines, areas and points with what the table says of each. Add its .dbf and .prj with it, or a .zip of them all: together they become one layer.
              </td>
            </tr>
            <tr>
              <td>
                Google Earth <code>.kml</code> <code>.kmz</code>, GeoJSON <code>.geojson</code>
              </td>
              <td>Survey areas, control, limits of work: drawn under the job in their own styles, with their folders.</td>
            </tr>
            <tr>
              <td>
                GNSS logs: Trimble <code>.t04</code>, RINEX <code>.26o</code> <code>.obs</code> <code>.rnx</code>, compact <code>.26d</code> <code>.crx</code>, also packed as{' '}
                <code>.gz</code>
              </td>
              <td>
                A point where the receiver stood. It shows at once where the log itself puts it, and a few seconds later as measured from the nearest NOAA CORS stations: usually within 0.1 ft for an hour or two in the open. Without a station it is
                worked out from the log itself, usually within 1 to 2 ft. The point's details say how it was placed, how far off it may be and what date the coordinates are
                for. The log stays on your device; only the station and the day are asked of NOAA's public storage, which is at Amazon.
              </td>
            </tr>
            <tr>
              <td>
                Digital level <code>.dat</code>
              </td>
              <td>
                A Trimble DiNi's level lines, with how each closed and how its elevations sit beside those of the book's points of the same names.
              </td>
            </tr>
            <tr>
              <td>
                NGS datasheet <code>.ds</code>
              </td>
              <td>
                Control marks at their published positions, with their elevation, setting and description.
              </td>
            </tr>
            <tr>
              <td>
                Feature library <code>.fxl</code>
              </td>
              <td>Trimble's feature definitions: colors, line styles, symbols and control codes for the linework.</td>
            </tr>
            <tr>
              <td>
                Photos <code>.jpg</code> <code>.png</code>
              </td>
              <td>Kept in the book, and shown with the point whose attributes name them.</td>
            </tr>
          </tbody>
        </table>
        <p>Every file is read in the browser. In the Viewer nothing is sent anywhere; in a field book, the files you add are stored with the book.</p>
        <h3>Coming soon</h3>
        <p>
          These are planned, so crews on other gear can use OpenFieldView too. Until then, <strong>Add files</strong> keeps them in a field book with the job's other
          files, but they aren't drawn on the map.
        </p>
        <ul>
          {COMING_SOON.map(([name, ext]) => (
            <li key={name}>
              {name} <code>{ext}</code>
            </li>
          ))}
        </ul>
      </>
    ),
  },
  {
    id: 'map-page',
    icon: 'map',
    title: 'Finding your way around the map',
    body: (
      <>
        <ul>
          <li>
            <strong>The top bar</strong> has the book's name and the day it shows, then <strong>Draft a plan</strong>, <strong>Share</strong>,{' '}
            <strong>Settings</strong>, Help <Icon name="help" /> and You (feet or meters, your storage, your field books).
          </li>
          <li>
            <strong>Files</strong>, on the left, is where files go in and where the book's files are listed, each with Download and More.
          </li>
          <li>
            <strong>Layers</strong>, beside it, switches on and off what is drawn: each file, the point labels, the linework, the field measurements and the
            surface. Nothing is added here.
          </li>
          <li>
            <strong>AI</strong>, the tab with the violet sparkle, lists what an AI assistant added to the book and is where the owner lets one in. See{' '}
            <a href="#ai-layers">AI layers</a>.
          </li>
          <li>
            <strong>Features</strong>, on the right, lists the points, the lines and everything else on the map. Tap one, there or on the map, and its details open
            in the same place.
          </li>
          <li>
            <strong>Basemap</strong>, <strong>Measure</strong>, <strong>Draw</strong> and <strong>3D</strong> are in a row of their own under the top bar, with
            zoom out and in, north up and <strong>Find my location</strong> at its far end, so nothing floats over the map.
          </li>
          <li>
            <strong>Menu</strong>, first in that row, puts the left panel away for all of the map, and brings it back. <strong>Features</strong>, last in the row,
            does the same for Features and Job info on the right. The device remembers both, and tapping a point or line brings Features back.
          </li>
        </ul>
        <p>
          On a narrower screen, such as the controller, Features becomes the left panel's third tab. With the panel put away, tapping a point brings it back to
          show the point's details.
        </p>
        <h3>On a phone</h3>
        <p>
          The top bar has the book's buttons as icons. Under it, one row holds everything for the map: <strong>Basemap</strong>, <strong>Measure</strong>,{' '}
          <strong>Draw</strong>, <strong>3D</strong>, zoom out and in, north up and <strong>Find my location</strong>, so nothing floats over the map.
          The menu is a drawer under the map. <strong>Files</strong>, <strong>Layers</strong>, <strong>Features</strong> and <strong>AI</strong> stay at the foot of the screen:
          each opens the drawer on itself, and tapping the one that's showing puts the drawer away for all of the map. Drag the bar over the menu to
          share the screen your way, or use its arrows: up gives the menu more, down gives the map more. The book's name and the day picker are at the top of
          Files.
        </p>
      </>
    ),
  },
  {
    id: 'features',
    icon: 'points',
    title: 'Points and lines',
    body: (
      <>
        <p>
          <strong>Features</strong> has three lists, each with how many there are:
        </p>
        <ul>
          <li>
            <strong>Points</strong>: every point of the jobs switched on, under each file's name when there are several. Color them on the map by their{' '}
            <strong>Code</strong> or by their <strong>Type</strong> (how they were measured: GNSS, total station, keyed in).
          </li>
          <li>
            <strong>Lines</strong>: the lines drawn from the feature codes, or from the office's linework, with each one's grid length.
          </li>
          <li>
            <strong>Other</strong>: everything else on the map that a tap opens: areas from the feature codes (polygons, rectangles and circles, with their area),
            what was drawn with Draw, and the placemarks of KML layers. Tap one to go to it.
          </li>
        </ul>
        <p>
          Type in the box over a list to narrow it. Under <strong>Layers › Point labels</strong>, choose what the map writes beside each point: its{' '}
          <strong>Name</strong>, <strong>Code</strong> and <strong>Elevation</strong>, in any mix. With <strong>Total station shots</strong> or{' '}
          <strong>GNSS baselines</strong> switched on, the one that measured the point picked turns red, on a yellow glow.
        </p>
        <p>A point's details, from a tap on it or on its row:</p>
        <ul>
          <li>its coordinates in the job's units, latitude and longitude, ellipsoid height, and the combined scale factor at the point</li>
          <li>links that open it in Google Maps, Apple Maps or Organic Maps, to drive to a control point</li>
          <li>how it was measured, with GNSS precisions and satellites, or the total station setup and observation</li>
          <li>the feature attributes the crew recorded, and any photos they name</li>
          <li>the lines through it; ↑ and ↓ step along them</li>
        </ul>
        <p>
          A tap on a line gives its <strong>grid and ground distance</strong> (or perimeter and area), slope distance, radius and elevation range, the feature's
          definition and its attributes along the line, and its points. <strong>Calibration</strong> shows a GNSS job's site calibration and its residuals, and{' '}
          <strong>Job info</strong> the job's properties, coordinate system and units.
        </p>
      </>
    ),
  },
  {
    id: 'linework',
    icon: 'draw',
    title: 'Linework and feature libraries',
    body: (
      <>
        <p>
          Points with the same line code are joined in the order they were shot, the way Trimble Access and Business Center do it. Control codes after the feature
          code shape the line. Without a library the Caltrans control codes are used:
        </p>
        <table className="doc-table compact">
          <tbody>
            <tr>
              <td>
                <K>BL</K> <K>EL</K>
              </td>
              <td>begin and end a line</td>
            </tr>
            <tr>
              <td>
                <K>BC</K> <K>EC</K>
              </td>
              <td>begin and end a smooth curve</td>
            </tr>
            <tr>
              <td>
                <K>CL</K>
              </td>
              <td>close the line</td>
            </tr>
            <tr>
              <td>
                <K>JP 1001</K>
              </td>
              <td>join to point 1001</td>
            </tr>
            <tr>
              <td>
                <K>R3</K> <K>C3</K> <K>C2 1.5</K>
              </td>
              <td>a rectangle from three shots, a circle through three points, a circle of radius 1.5</td>
            </tr>
          </tbody>
        </table>
        <p>
          Add a Trimble feature library (<code>.fxl</code>) under <strong>Layers › Linework › Feature library</strong> to use its own control codes and draw each
          feature as it defines it: colors, dashes, guardrail posts and fence crosses, symbols, fills and offset lines. A library is kept on the device, and a job
          that names the library it was coded with picks it up by itself. The site's admin can also share libraries with everyone; they're listed as "(shared)".
        </p>
        <h3 id="open-feature-library">OpenFeatureLibrary</h3>
        <p>
          One library needs no adding: <Link to="/docs/feature-library">OpenFeatureLibrary</Link> comes with OpenFieldView, listed as "(built in)". It is a
          free library of 368 codes for boundary and public land surveys, topo, highways, site plans, utilities, streams, mining and construction, and it is
          yours to load on a data collector, change and pass on. <Link to="/docs/feature-library">Its reference</Link> shows every code with its symbol or line
          style, its attributes and where to hold the rod, and lists the{' '}
          <Link to="/docs/feature-library#others">feature libraries other agencies publish</Link>.
        </p>
        <h3 id="line-direction">Which way a line runs</h3>
        <p>
          A line runs from the first point shot on it to the last, and a line style with marks on one side puts them by that: guardrail posts, a tree
          line's scallops, the back of a curb. When the crew shot a line the other way, tap it and press <strong>Reverse</strong> under{' '}
          <strong>Direction</strong>; press it again to put it back as measured. Lines are turned round one at a time.{' '}
          <strong>Features › Lines</strong> says how many are reversed, and <strong>Layers › Linework › Arrows</strong> shows which way each line runs.
        </p>
        <p>
          The map, the PDF plan and the DXF and DWG drawings all follow it, marks and offset lines included. The job file is never changed. In a field book
          the owner presses <strong>Save to the field book</strong>, which keeps the reversed lines in a small file of its own, <em>Line directions.json</em>,
          a new version each time; anyone else's changes last their visit. Outside a field book they're kept on the device.
        </p>
      </>
    ),
  },
  {
    id: 'layers',
    icon: 'layers',
    title: 'Layers',
    body: (
      <>
        <ul>
          <li>
            <strong>Files</strong>: a switch for each file the book draws. Every job and points file switched on is shown in full, all at once: its points, its
            linework and its details on a tap, with each file's points under its name in <strong>Features</strong>. Switch one off and it leaves the map.
          </li>
          <li>
            <strong>Map layers and drawings</strong>: each KML layer and drawing with its folders or CAD layers to switch on and off, a zoom button, and for KML
            whether its coordinates are WGS84 or NAD83.
          </li>
          <li>
            <strong>Point labels</strong>: what each point is labeled with on the map: its name, code and elevation, each on or off. Name alone to start with.
          </li>
          <li>
            <strong>Linework</strong>: the lines from feature codes, and the feature library they're drawn with.
          </li>
          <li>
            <strong>Field measurements</strong>: a line from each total station setup to every point shot from it, and each GNSS baseline from the base. Both start
            off. The line to the point picked is red.
          </li>
          <li>
            <strong>Surface</strong>, last: see <a href="#surface">Surface</a>.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'basemaps',
    icon: 'map',
    title: 'Basemaps',
    body: (
      <>
        <p>
          <strong>Basemap</strong>, in the row of buttons over the map, opens a card to choose what the job is drawn over. The
          choice is remembered on the device.
        </p>
        <ul>
          <li>
            <strong>Streets</strong>: OpenStreetMap.
          </li>
          <li>
            <strong>Satellite</strong>: Esri World Imagery.
          </li>
          <li>
            <strong>Topo</strong>: hill shading and contours from public elevation data, under the streets. Not the survey: the job's own{' '}
            <a href="#surface">surface</a> is drawn over it.
          </li>
          <li>
            <strong>Grid Lines</strong>: a blank sheet with the grid of the job's coordinate system, labeled in northings and eastings.
          </li>
        </ul>
        <p>
          <strong>Opacity</strong> turns the basemap down so the points and linework stand out. <strong>Line up with the job</strong> has the NAD83 to WGS84 shift
          (about 1.5 m in California, on unless you switch it off) and <strong>Drag the imagery to align</strong>, for imagery that's a meter or more out: drag it
          under the survey, and the offset is kept for the job. Whose each map is is in small print at the foot of the card.
        </p>
      </>
    ),
  },
  {
    id: 'what-changed',
    icon: 'changes',
    title: 'What changed',
    body: (
      <>
        <p>
          From a book's second day on, <strong>Show what changed since</strong> at the top of Files marks the day's work on the map: a green ring around each new
          point, orange for one that moved (with a line back to where it was), blue for one that was recoded, and a red cross where a point used to be. The list
          under it says how far each point moved, and a tap goes to it. It compares with the day before unless you pick an earlier day, and the comparison is part
          of the link, so whoever you send it to sees the same thing.
        </p>
      </>
    ),
  },
  {
    id: 'measure',
    icon: 'measure',
    title: 'Measure',
    body: (
      <>
        <p>
          <strong>Measure</strong> gives the bearing and distances between places you tap. Tap one, then another; each tap after that adds a leg, with a total.{' '}
          <strong>Undo</strong> takes the last back, <strong>Clear</strong> starts again and <strong>Done</strong> puts it away. The Measure panel takes the left
          panel's place, as Draw does, so the whole map is clear to tap on. On a phone it sits under the map: drag the handle at its top, or its heading, to make
          it taller or shorter. Your phone remembers the height.
        </p>
        <ul>
          <li>A tap on or beside a point takes the point's own coordinates. Otherwise it takes the nearest corner of anything drawn, or the place tapped.</li>
          <li>
            The bearing is a grid bearing written the surveyor's way, <code>N 45°13'57" E</code>.
          </li>
          <li>
            <strong>Grid</strong> and <strong>ground</strong> distance are the largest numbers. Ground is grid divided by the combined scale factor, worked out
            along the line from the projection and the ellipsoid heights, with its two parts shown so it can be checked by hand.
          </li>
          <li>Also shown: the change in northing and easting, and between two points with elevations, the change in elevation and the slope distance.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'draw',
    icon: 'draw',
    title: 'Draw',
    body: (
      <>
        <p>
          <strong>Draw</strong> marks up the map for the crew: the limits of tomorrow's work, a route in, where to park, a note. It isn't survey data and never
          changes the job's points.
        </p>
        <ul>
          <li>
            The tools take the place of the left panel while you draw (on a phone, of the menu under the map), so the whole map is clear to draw on.
          </li>
          <li>
            <strong>Tools</strong>: point, pin, line, polygon, rectangle, circle and note. Tap the map for each point, then <strong>Done</strong>. Each corner is marked
            as you tap it, and the tools say how many there are so far. A tap beside one of the job's points takes its exact coordinates.
          </li>
          <li>
            <strong>Pin</strong> marks a place to go to, such as where to park: tap where it goes and type its label. Anyone who taps the pin can open the place in{' '}
            <strong>Google Maps</strong>, <strong>Apple Maps</strong> or <strong>Organic Maps</strong> to get there.
          </li>
          <li>
            <strong>Select</strong> to pick something: drag its handles to reshape it, give it a name and one of seven colors, <strong>Reverse direction</strong>,
            or <strong>Delete</strong> it. Undo and Redo (<K>Ctrl</K> <K>Z</K>, <K>Ctrl</K> <K>Y</K>) step through every change.
          </li>
          <li>
            With Draw closed, tap something drawn and press <strong>Delete</strong> to take it away. In a field book that is saved at once, and{' '}
            <strong>Undo</strong> beside it puts it back.
          </li>
          <li>
            In a field book, the owner presses <strong>Save to the field book</strong> and everyone who opens it sees the sketch. A visitor can draw for their own
            eyes; it stays on their device. Lines, shapes and circles go on the job's plans.
          </li>
        </ul>
        <h3>Typed commands</h3>
        <p>The box under the tools takes the commands a CAD or TBC user would type. Type ? for the list.</p>
        <table className="doc-table compact">
          <tbody>
            <tr>
              <td>
                <K>L 101 102 103</K>
              </td>
              <td>a line through three of the job's points</td>
            </tr>
            <tr>
              <td>
                <K>REC 5000,5000 @100,50</K>
              </td>
              <td>a rectangle 100 north by 50 east from a corner</td>
            </tr>
            <tr>
              <td>
                <K>C 101 25</K>
              </td>
              <td>a circle of radius 25 about point 101</td>
            </tr>
            <tr>
              <td>
                <K>T 101 Stay off the fresh concrete</K>
              </td>
              <td>a note at point 101</td>
            </tr>
            <tr>
              <td>
                <K>PIN 101 Park here</K>
              </td>
              <td>a pin at point 101 labeled Park here</td>
            </tr>
            <tr>
              <td>
                <K>@150&lt;N45-30E</K>
              </td>
              <td>a point 150 away on a bearing from the last one (also an azimuth, 45.5 or 45-30-00)</td>
            </tr>
            <tr>
              <td>
                <K>REV</K> <K>E</K> <K>U</K> <K>Z</K>
              </td>
              <td>reverse, erase, undo, zoom</td>
            </tr>
          </tbody>
        </table>
      </>
    ),
  },
  {
    id: 'plans',
    icon: 'plan',
    title: 'Draft a plan',
    body: (
      <>
        <p>
          <strong>Draft a plan</strong>, in the top bar, saves the open job as a drawing on one sheet, made in the browser so it works with no signal.
        </p>
        <ul>
          <li>
            <strong>Sheet</strong>: letter, 11 × 17, 22 × 34 or 24 × 36 with a title block, the 18 × 26 California record of survey sheet with its statements, the
            record sheets of Nevada (24 × 32), Alaska and Maine (24 × 36), the sketch for a corner record, or <strong>Custom size</strong>, where you type the
            sheet’s width and height in inches. A DXF or DWG also carries the <Link to="/docs/feature-library#cad">CAD template</Link>.
          </li>
          <li>
            <strong>Area</strong>: the whole job, or what the map shows.
          </li>
          <li>
            <strong>Scale</strong>: the largest engineer's scale the job fits at (1" = 20', 30', 40'…), or one you pick.
          </li>
          <li>Point names, and if you like elevations and codes, kept clear of each other; a long job turned to fit the sheet, with the north arrow turned too.</li>
          <li>Satellite imagery under the plan, at a strength you choose (PDF only).</li>
          <li>The title strip gives the days the field data was measured and the day the plan was prepared.</li>
        </ul>
        <p>
          The card shows the sheet as it will be saved, and draws it again at each change. Press it to see it bigger, with <strong>+</strong> and{' '}
          <strong>−</strong> to zoom in on the labels.
        </p>
        <p>
          <strong>Save as PDF</strong> gives a vector PDF with layers. <strong>Save as DXF</strong> and <strong>Save as DWG</strong> give the job in its own
          grid coordinates for AutoCAD, Civil 3D or BricsCAD, on the feature library's layers, with the same sheet as a layout: a viewport onto the model
          at the plot scale, turned as the PDF is. The DWG is in the AutoCAD 2018 format; it is made by OpenFieldView, so AutoCAD says “Foreign DWG File” each time it
          opens it, even after AutoCAD has saved it. The DXF opens without that, and saved from AutoCAD is a drawing of its own. Its points are AutoCAD points with their names and elevations as text, not Civil 3D COGO points.
        </p>
        <h3 id="draft-with-ai">Draft with AI</h3>
        <p>
          At the foot of the card, <strong>Draft with AI</strong> lets Claude draft the sheet the way you would: heavier edge of pavement, the fence
          dashed, control as a circle with a cross, labels a size up, the sheet turned so the road runs across, a leader to the iron pipe you found, the
          bearing and distance between the control points, a block of general notes, a legend. Say what you want in the box and press{' '}
          <strong>Draft it with Claude</strong>.
        </p>
        <ol>
          <li>
            In a field book, Claude opens with your words, the book's link and its AI key (the owner's first press makes the key). With OpenFieldView's
            connector, Claude reads the job's codes and points, writes the drafting and checks it: marks off the sheet, notes over points, codes that match
            nothing.
          </li>
          <li>
            The card asks every few seconds while it is open, and the sheet changes when Claude is done. Look at it and tell Claude what to fix: “move the
            notes to the top right”, “the curb lighter”. Each round replaces the drafting, and <strong>Undo the last change</strong> brings the one before
            back.
          </li>
          <li>Save the PDF, DXF or DWG. They are drawn with the drafting, on CAD layers of its own for the notes, leaders and lines it added.</li>
        </ol>
        <p>
          The drafting is listed item by item, each with an ✕ to take it off. <strong>Use it</strong> switches it off to see the plan as it was; the
          choices on the card it sets are greyed while it is on. It is kept in the book as an AI layer with the AI mark, so the crew's plans use it too,
          and the owner can remove it. <strong>The drafting never changes the survey data</strong>, only how the plan draws it.
        </p>
        <p>
          With no connector, in the <a href="/viewer">Viewer</a>, or in someone else's book, Claude answers with the drafting as text: press{' '}
          <strong>Paste a drafting from an assistant</strong> and paste its answer. That drafting stays on your device; the book's owner can save it into
          the book. The format is written out at <a href="/ai/drafting.txt">/ai/drafting.txt</a> for any assistant to read.
        </p>
      </>
    ),
  },
  {
    id: 'surface',
    icon: 'surface',
    title: 'Surface',
    body: (
      <>
        <p>
          A surface isn't made until you ask: press <strong>Make a surface</strong> under <strong>Layers › Surface</strong>. It's a TIN of the job's ground shots
          (the ones the crew coded as ground, or all coded shots when nothing says), with the lines through them as breaklines. Then switch on{' '}
          <strong>Contours</strong>, <strong>Elevation colors</strong> and <strong>Hillshade</strong>.
        </p>
        <p>
          Press <strong>3D</strong> and the map tilts and the land rises: the surface, when there is one, and the hills around it from open terrain data, on
          any basemap. In 3D, drag two fingers or right-drag with a mouse to tilt and turn the view every way. Heights are drawn up to ten times over (3 by
          default; on a phone the choice is in the Basemap card) so a flat site shows its shape. Press <strong>3D</strong> again to look straight down, still
          turned as it was. Out of 3D the map always looks straight down: two fingers or a right-drag only turn it. Breaklines that cross are ringed in pink and
          listed, so they can be fixed in the field.
        </p>
      </>
    ),
  },
  {
    id: 'coordinates',
    icon: 'points',
    title: 'Coordinate systems',
    body: (
      <>
        <p>
          Trimble jobs carry their coordinate system, and NAD83(2011) California State Plane zones are recognized from the zone name. Files that don't say theirs
          (RW5, points files, drawings) get one from the box under <strong>Files</strong>: pick a California zone or UTM zone, or type an EPSG code or a proj4
          string. In a field book, the owner's choice is kept with the book, so everyone sees the points in the same place.
        </p>
        <h3>Jobs in assumed coordinates</h3>
        <p>
          A job on an assumed grid (say N 5000, E 5000) isn't anywhere on the earth yet. It opens on a plain grid in its own coordinates. To see it over the map,{' '}
          <strong>Place on the map</strong>: drag it into place, turn it with the knob or type a rotation, and press Done.
        </p>
      </>
    ),
  },
  {
    id: 'units',
    icon: 'measure',
    title: 'Feet or meters',
    body: (
      <p>
        Lengths are shown in US survey feet unless you choose meters, under <strong>Show lengths in</strong> in the You menu on the map, in the Measure bar, or on
        your Account page. It's your own choice, kept on the device and on your account. A job recorded in international feet keeps its own foot.
      </p>
    ),
  },
  {
    id: 'ai',
    icon: 'ai',
    title: 'Use with AI',
    body: (
      <>
        <p>
          Claude, ChatGPT, Gemini and other assistants can read a field book: give one the link and ask what was shot, how far apart two points are, or what
          moved since yesterday. An assistant that works in your browser can drive the map too: look, measure, draw and draft a plan while you watch.{' '}
          <Link to="/ai">How to set it up</Link>.
        </p>
        <p>
          <strong>Share</strong> has an <strong>Open in Claude</strong> button under the QR code. One press opens Claude on the book with a message that
          introduces it, ready to send. It opens a chat on claude.ai (on a phone, Claude's phone app), where the book's map shows inside the chat once
          OpenFieldView is added to Claude: one press on <strong>Add OpenFieldView to Claude</strong>, under the button, and <strong>Add</strong> in
          Claude. On a computer, <strong>Open it in Cowork</strong> under the button makes it open Cowork in the Claude desktop app instead, where Claude
          opens the field book in its own browser beside the chat. The message is copied as well, so it can be pasted into another assistant.{' '}
          <Link to="/ai#claude">The steps</Link>.
        </p>
        <p>
          An assistant can never upload, replace, change or delete a field file. With the book's AI key it can add to the book in <a href="#ai-layers">AI layers</a>,
          and draft its plan (<a href="#draft-with-ai">Draft with AI</a>), and that is all.
        </p>
      </>
    ),
  },
  {
    id: 'ai-layers',
    icon: 'ai',
    title: 'AI layers',
    body: (
      <>
        <p>
          An AI layer is something an assistant added to a field book: a record map placed on the ground, an orthophoto, marks and notes on the map, a
          corrected copy of the points. AI layers live on the book's <strong>AI</strong> tab, beside Files and Layers, and never among the field files.
        </p>
        <h3>The rule</h3>
        <p>
          <strong>An assistant can never change the survey data.</strong> It has no tool that edits, replaces or deletes a field file, and its key doesn't
          reach them. When you ask it to fix something, a wrong code or a bad rod height, it makes an <strong>AI copy</strong>: the file's points with its
          changes, each change listed with the value before, the value after and why. The file the crew uploaded stays exactly as it was, and both are in
          the book.
        </p>
        <h3>The AI mark</h3>
        <p>
          Everything an assistant made carries the violet AI mark, a four-point sparkle: the tab, each layer in the list, the shapes and labels it drew, and
          a small badge on every point an AI copy changed or a note is about. Nothing measured in the field is ever drawn in that color. Tap anything with the mark and the
          card that opens starts with <strong>AI layer</strong>, the layer's name and who made it, so nobody takes it for a shot. Tap the survey point
          under a badge and you still get the point as it was measured.
        </p>
        <h3>What an assistant can add</h3>
        <ul>
          <li>
            <strong>Shapes and notes</strong>: points, lines, areas and labels, in longitude and latitude or on the job's own grid. Where to search for a
            monument, a line that looks out of place, a note for the crew.
          </li>
          <li>
            <strong>An image on the ground</strong>: a record map, a plan sheet or an orthophoto, placed by its corners or by spots tied to points in the
            book. The assistant reports how far off each spot lands, and the layer has a slider for how see-through it is. A placement is only as good as
            the spots it was tied to: check them before you trust it.
          </li>
          <li>
            <strong>An AI copy of the points</strong>: a survey file's points with changes. Changed points are ringed on the map with a line from where a
            moved point was, points left out are crossed, and <strong>How it was made</strong> lists every change.
          </li>
          <li>
            <strong>The plan's drafting</strong>: how Draft a plan draws the sheet, its line weights, symbols, notes and leaders. It isn't drawn on the
            map; <strong>Open in Draft a plan</strong> shows it on the sheet. See <a href="#draft-with-ai">Draft with AI</a>.
          </li>
        </ul>
        <h3>Letting an assistant add</h3>
        <ol>
          <li>
            On the <strong>AI</strong> tab press <strong>Make an AI key</strong>. Only the book's owner can. The key lets an assistant add and remove AI
            layers in this one book; it also opens the book if it has a view password.
          </li>
          <li>
            Press <strong>Open in Claude</strong>. Claude opens with a message that carries the book's link, the key and the rule. In a chat, add
            OpenFieldView to Claude once, as <Link to="/ai#claude">Use with AI</Link> shows; in Cowork, Claude adds the layers from the field book in its
            browser.
          </li>
          <li>
            Ask in plain words. New layers appear on the open map within a few seconds, marked <strong>New</strong>, and every layer says which assistant
            made it, on which day, and what it used.
          </li>
        </ol>
        <p>
          For a picture, add it to the field book first as a PNG or JPEG (save a PDF page as an image) and attach it to the chat too, so the assistant can
          see it; then say which points its corners or monuments are. A chat app can't pass a large picture to the connector itself. A coding agent, such as
          Claude Code or Gemini CLI, can send one straight from your disk.
        </p>
        <p>
          <strong>Turn it off</strong> under <strong>The key and the message</strong> stops a key working at once. Treat a key like a password: anyone who
          has it can add and remove AI layers in that book until you do.
        </p>
        <h3>Days, and taking them away</h3>
        <p>
          An AI layer is filed under the day it was made and shows from that day on, like a file. Each layer has <strong>Download</strong> and, for the
          owner, <strong>Delete</strong>. <strong>Remove all AI layers</strong> at the foot of the list takes away every AI layer of the day you're
          looking at in one go, for when a book has to hold field data only. The field files are not touched by any of it.
        </p>
        <h3>In the zip</h3>
        <p>
          <strong>Download all as a zip</strong> packs the AI layers in a folder of their own, <strong>AI layers</strong>, apart from the field files: shapes
          as GeoJSON and KML, an image with a world file for CAD and a KML that places it in Google Earth, an AI copy as a points CSV beside a list of its
          changes. The first page in the folder says none of it was measured in the field.
        </p>
      </>
    ),
  },
  {
    id: 'account',
    icon: 'account',
    title: 'Your account',
    body: (
      <ul>
        <li>The Account page shows how much of your storage is used across all your field books, each version of each file included.</li>
        <li>Choose feet or meters, keep original photos, change your password, or delete your account and everything in it.</li>
        <li>Without an account, the Viewer still opens any file on the device, and nothing is sent anywhere.</li>
      </ul>
    ),
  },
  {
    id: 'help',
    icon: 'help',
    title: 'When something goes wrong',
    body: (
      <p>
        <strong>Report a problem</strong>, under Help <Icon name="help" /> on the map and at the foot of every page, sends a note to whoever runs the site, with the
        file if you choose to attach it. OpenFieldView is open source: the code, and what's planned, are on{' '}
        <a href="https://github.com/hallahan/OpenFieldView">GitHub</a>.
      </p>
    ),
  },
];

export function Docs() {
  useHashScroll();
  useTitle('Docs · OpenFieldView');
  return (
    <div className="docs">
      <nav className="docs-toc" aria-label="On this page">
        <Link className="toc-tour" to="/docs/getting-started">
          <Icon name="arrow" />
          Getting Started tour
        </Link>
        <ul>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>
                <Icon name={s.icon} />
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="docs-body">
        <h1>OpenFieldView docs</h1>
        <p className="lede">What every part of OpenFieldView does, and where to find it.</p>
        {SECTIONS.map((s) => (
          <section key={s.id} id={s.id}>
            <h2>
              <Icon name={s.icon} />
              {s.title}
            </h2>
            {s.body}
          </section>
        ))}
      </article>
    </div>
  );
}

// ------------------------------------------------------------------ the tour

interface Step {
  title: string;
  body: ReactNode;
  /** A picture of the page; `tall` for one of a phone. */
  shot?: { src: string; alt: string; tall?: boolean };
}

const STEPS: Step[] = [
  {
    title: 'Open a job in the Viewer',
    body: (
      <p>
        No account needed. Open the <a href="/viewer">Viewer</a>, press <strong>Open files</strong> and pick a job; it's read on your device and goes
        nowhere. No job at hand? Press <strong>Look around with a sample job</strong> for a small topo survey, or open a field book in the{' '}
        <Link to="/showcase">showcase</Link>.
      </p>
    ),
    shot: { src: '/docs/tour-viewer.jpg', alt: 'The Viewer with a job of a wharf in Maine open: points and lines on the street map, the point list on the right' },
  },
  {
    title: 'Make an account and a field book',
    body: (
      <p>
        <Link to="/signup">Sign up</Link> with an email and a password. On <strong>Your field books</strong>, press <strong>New field book</strong> and name it,
        say "12-345 Main Street topo". It opens on the map, ready for files.
      </p>
    ),
    shot: { src: '/docs/tour-new-book.jpg', alt: 'A new, empty field book with Add a folder and Add files' },
  },
  {
    title: "Add the day's files",
    body: (
      <p>
        Press <strong>Add a folder</strong> and pick the job's folder on the controller (or on a desktop, drop the files on the page). Job files, points files,
        drawings, Google Earth layers and photos all go in the same way. Do the same at the end of each day: only what's new is sent.
      </p>
    ),
    shot: { src: '/docs/tour-files.jpg', alt: 'The field book after adding files: the files on the left, the points on the map and in Features' },
  },
  {
    title: 'Tap a point',
    body: (
      <p>
        Tap any point on the map, or its row under <strong>Features</strong>, for everything about it: coordinates, the combined scale factor, how it was measured,
        the crew's attributes and photos, and links to drive there in Google, Apple or Organic Maps.
      </p>
    ),
    shot: { src: '/docs/tour-point.jpg', alt: "A tree tapped on the aerial photo, and its details in the Features panel: the file it came from, coordinates, scale factor and map links" },
  },
  {
    title: 'Switch what is shown',
    body: (
      <p>
        <strong>Layers</strong> switches each file, the linework and the field measurements on and off. Press <strong>Make a surface</strong> for contours.{' '}
        <strong>Basemap</strong> picks streets, satellite, topo or a blank sheet with grid lines, and how strongly it shows.
      </p>
    ),
    shot: { src: '/docs/tour-layers.jpg', alt: 'The Layers tab with a surface made, its contours and elevation colors over the aerial photo, and the Basemap card open' },
  },
  {
    title: 'Measure',
    body: (
      <p>
        Press <strong>Measure</strong>, tap two points, and read the bearing and the grid and ground distance between them. Keep tapping to add legs.
      </p>
    ),
    shot: { src: '/docs/tour-measure.jpg', alt: 'Measuring between two points: the bearing, grid and ground distance' },
  },
  {
    title: 'Draw for the crew',
    body: (
      <p>
        Press <strong>Draw</strong> to mark tomorrow's work: a shape around it, a note, a <strong>Pin</strong> where to park. Tap the map, or type a
        command such as <K>REC 101 @100,60</K>. Press <strong>Save to the field book</strong> and the crew sees it too: a tap on the pin opens it in
        Google Maps, Apple Maps or Organic Maps.
      </p>
    ),
    shot: { src: '/docs/tour-draw.jpg', alt: 'A work area along the riprap, a note with the time of low tide and a pin where to park drawn on the map, with the drawing tools' },
  },
  {
    title: 'Draft a plan',
    body: (
      <p>
        <strong>Draft a plan</strong>, in the top bar, shows the sheet and makes a PDF to print, or a DXF or DWG for CAD, at an engineer's scale, in the
        job's own coordinates. Tell Claude how you want it drafted under <strong>Draft with AI</strong>, and watch the sheet change.
      </p>
    ),
    shot: { src: '/docs/tour-plan.jpg', alt: 'The Draft a plan card: the sheet as it will be saved, then sheet, area, scale and labels, with the choices a drafting sets greyed, and Save as PDF, DXF and DWG' },
  },
  {
    title: 'Send the link',
    body: (
      <p>
        <strong>Share</strong> fills the screen with the book's whole link, to copy into a text or an email, and a big QR code of it that a phone's camera opens. In a text the link shows
        a picture of the book's map with its name. Anyone with the link can open the book on a controller, a phone or a desktop, and add files to it. Set a
        password under <strong>Settings</strong> if the job calls for one, and Share shows it too.
      </p>
    ),
    shot: { src: '/docs/tour-share.jpg', alt: 'Share: the whole link, a big QR code, and a button that opens the book in Claude' },
  },
  {
    title: 'Bring in an assistant',
    body: (
      <p>
        Under the QR code, <strong>Open in Claude</strong> hands the book to an AI assistant: ask what was
        shot or what changed. On the <strong>AI</strong> tab, <strong>Make an AI key</strong> lets it add to the book as well: a record map placed on the
        ground, marks where to search, a corrected copy of the points. Whatever it adds is an <a href="/docs#ai-layers">AI layer</a> with the violet AI
        mark, kept apart from the field files. An assistant can never change the survey data.
      </p>
    ),
    shot: { src: '/docs/tour-ai.jpg', alt: 'The AI tab: a subdivision map placed on the ground, marks where to search for corners and an AI copy of the points, each with the AI mark' },
  },
  {
    title: 'In the field, on a phone',
    body: (
      <p>
        On a phone the map's buttons are in one row under the top bar, and <strong>Files</strong>, <strong>Layers</strong> and <strong>Features</strong> are at
        the foot of the screen. Tap one to open it under the map, and drag the bar over the menu to give the map more room. The next day, the day picker shows each day, and{' '}
        <strong>Show what changed since</strong> marks what moved.
      </p>
    ),
    shot: { src: '/docs/tour-phone.jpg', alt: 'The field book on a phone, with Files, Layers and Features at the foot of the screen', tall: true },
  },
];

export function Tour() {
  useTitle('Getting Started · OpenFieldView');
  return (
    <div className="tour-page">
      <header className="tour-head">
        <p className="kicker">
          <Link to="/docs">Docs</Link> › Getting Started
        </p>
        <h1>Getting Started</h1>
        <p className="lede">From the first file to a plan for the office, in eleven steps and about five minutes.</p>
      </header>
      <ol className="tour-steps">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <div className="tour-text">
              <span className="step-n">{i + 1}</span>
              <h2>{s.title}</h2>
              {s.body}
            </div>
            {s.shot && <Shot src={s.shot.src} alt={s.shot.alt} wide={!s.shot.tall} />}
          </li>
        ))}
      </ol>
      <p className="tour-next">
        That's the tour. <Link to="/docs">The docs</Link> go through every part of OpenFieldView, and <Link to="/ai">Use with AI</Link> shows how to hand a field
        book to an assistant.
      </p>
      <p className="map-credits">The jobs in these pictures are simulated. Maps: © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap. Imagery © Esri, Maxar, Earthstar Geographics.</p>
    </div>
  );
}
