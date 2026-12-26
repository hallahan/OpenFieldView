import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, bookPath, formatDay, thumbUrl, type BookCard, type ShowcaseBook, type User } from '../api';
import { tourStops } from '../tourstops';
import { formatBytes } from '../util';
import { MapCredits, useSession } from './App';
import { GitHubMark, GITHUB, Icon } from './icons';
import { Meter, SpaceNotice } from './parts';
import { nearlyFull, roundSize } from '../morespace';
import { COMING_SOON } from './formats';
import { ShowcaseCard } from './ShowcaseCard';

export function Home() {
  const { session, offline } = useSession();
  if (!session) return <p className="loading">Loading…</p>;
  return session.user ? <Books user={session.user} /> : <Welcome offline={offline} free={session.freeLimitBytes} />;
}

// ------------------------------------------------------------------ signed out

/** The three makers most crews' files come from, each with what happens to them here. The Carlson reader is marked Experimental: it was built without a real raw file to check it against. */
const MAKERS: { name: string; what: string; text: string; ext: string; topic: string; more: { to: string; text: string }; experimental?: boolean }[] = [
  {
    name: 'Trimble',
    what: 'Access and Business Center',
    text: 'The job straight off the controller, with nothing to export first: GNSS and total station shots, setups, site calibrations, stakeout with its cuts and fills, attributes and photos. A Business Center project opens too.',
    ext: '.job .jxl .vce .vcl .asc .rxl .fxl .t04',
    topic: 'trimble',
    more: { to: '/docs#files', text: 'What it reads of a job' },
  },
  {
    name: 'Civil 3D',
    what: 'Autodesk Civil 3D and AutoCAD',
    text: "The drawing itself, opened in a browser or on a phone with no Autodesk software. Its COGO points become a list to search and tap. Surfaces, alignments, parcels and pipe networks are drawn with their labels, layer by layer. The day's shots go back to the office as a DWG.",
    ext: '.dwg .dxf LandXML',
    topic: 'civil3d',
    more: { to: '/docs/feature-library', text: 'Set Civil 3D up with the same codes' },
  },
  {
    name: 'Carlson',
    what: 'SurvCE and SurvPC',
    text: "The raw file itself, the crew's log of the day. Total station shots are worked out from the setups, rod heights, angles and distances in it, and GNSS shots keep the precision the receiver gave.",
    ext: '.rw5',
    topic: 'carlson',
    experimental: true,
    more: { to: '/docs#files', text: 'What it reads of a raw file' },
  },
];

/** What the Experimental badge means, when it's pointed at. The line under the three says it in full. */
const EXPERIMENTAL = 'New, and not yet checked against a real raw file: check anything that matters in SurvCE or SurvPC.';

/** What else it reads, by the name a crew knows each file by. */
const FORMATS: [string, string][] = [
  ['Points files', '.csv .txt .xlsx'],
  ['MicroStation', '.dgn'],
  ['Esri shapefiles', '.shp'],
  ['Google Earth, GeoJSON', '.kml .kmz .geojson'],
  ['GNSS logs', 'RINEX'],
  ['Digital levels', '.dat'],
  ['NGS datasheets', '.ds'],
  ['Photos', '.jpg .png'],
];

const STEPS: { icon: string; title: string; text: string }[] = [
  {
    icon: 'books',
    title: 'Provision for the field',
    text: 'In the office, make a field book for the job and drop in what the crew needs: JobXML, points files, drawings. Download them all as a zip and unzip it on the data collector.',
  },
  {
    icon: 'upload',
    title: 'Upload from the data collector',
    text: "Out in the field, at the end of the day, open the field book in the data collector's browser and add the job's folder. Only what's new is sent, photos included, and a file sent again becomes a new version.",
  },
  {
    icon: 'link',
    title: 'See the data anywhere',
    text: "The office, the crew and the client open one link on a desktop, a phone or the controller, no account needed. Add a simple password when the job calls for it.",
  },
];

const TOUR: { icon: string; title: string; text: string }[] = [
  { icon: 'points', title: 'Points and linework', text: 'Total station and GNSS shots together, site calibrations, and lines from your feature codes and FXL library, tap one for everything about it.' },
  { icon: 'changes', title: 'What changed since yesterday', text: 'Each day has its own page. The map rings what was added, moved or recoded, and marks what was removed.' },
  { icon: 'measure', title: 'Measure', text: 'Bearing, grid and ground distance between any two points or places, with the combined scale factor worked out along the line.' },
  { icon: 'draw', title: 'Draw for the crew', text: "Mark tomorrow's work area or leave a note, by tapping or with typed CAD commands. It's saved in the field book." },
  { icon: 'plan', title: 'Draft a plan', text: "A PDF, DXF or DWG at an engineer's scale on letter, 11 × 17 or a record of survey sheet, in the job's own coordinates." },
  { icon: 'surface', title: 'A surface and 3D', text: 'Contours, elevation colors and hillshade from the ground shots and breaklines. Press 3D to see it tilted, with the land around it, or the land alone where there is no surface.' },
  { icon: 'layers', title: 'Drawings and map layers', text: 'Civil 3D and AutoCAD drawings and Google Earth layers under the job, with their layers to switch on and off.' },
  { icon: 'collector', title: 'Made for the data collector', text: 'Big targets for the Trimble TSC710 and phones, so uploading and looking happen right on the controller. Files you open without an account never leave the device.' },
];

/** The showcase books and the guided tour through them, once they have come. A copy of the site may have none. */
function useShowcase(wanted: boolean) {
  const [books, setBooks] = useState<ShowcaseBook[]>([]);
  useEffect(() => {
    if (!wanted) return;
    api
      .showcase()
      .then((r) => setBooks(r.books))
      // The page says all it has to say without them.
      .catch(() => {});
  }, [wanted]);
  const stops = useMemo(() => tourStops(books), [books]);
  // One from each state, in the showcase's own order.
  const picks = useMemo(() => books.filter((b, i) => books.findIndex((x) => x.showcase.state === b.showcase.state) === i).slice(0, 4), [books]);
  return { books, stops, picks };
}

function Welcome({ offline, free }: { offline: string; free: number | undefined }) {
  const { books, stops, picks } = useShowcase(!offline);
  return (
    <div className="welcome">
      <section className="hero">
        <div className="hero-text">
          <p className="kicker">Free and open source, for land surveyors</p>
          <h1>Provision for the field. See the data anywhere.</h1>
          <p className="lede">
            Drop the job's files into a field book and download them as one zip for the data collector. At the end of the day, add the job's folder from the
            controller, right where you are, and every shot is on a map for the office a moment later. No sync service, no cables, free and open source.
          </p>
          <p className="hero-sub">
            <Icon name="books" />A field book for every job keeps its Trimble, Civil 3D and Carlson files together, day by day, behind one link.
          </p>
          <div className="hero-actions">
            {!offline && (
              <Link className="btn primary big" to="/signup">
                Create a free account
              </Link>
            )}
            <Link className="btn big" to={stops.length ? '/tour' : '/docs/getting-started'}>
              <Icon name="map" />
              Take the guided tour
            </Link>
          </div>
          {offline && <p className="muted">{offline}</p>}
          <p className="hero-more">
            <a href="/viewer">
              Or open a file of your own, no account needed <Icon name="arrow" />
            </a>
          </p>
        </div>
        <figure className="hero-shot">
          <div className="window">
            <div className="window-bar" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <img src="/home/desktop.jpg" width="1200" height="750" alt="A land title survey in a field book: its files day by day, the lot lines, buildings and utilities on the map, and the details of one corner" />
          </div>
          <img className="phone-shot" src="/home/phone.jpg" width="390" height="844" alt="The same field book on a phone" />
          <figcaption>Simulated data</figcaption>
        </figure>
      </section>

      <section className="about-band">
        <h2>The day's field work, where the whole job can see it</h2>
        <div>
          <p>
            A crew comes home with files that mostly need the maker's own software to open. OpenFieldView reads those files in the browser and puts the job on a map: every
            shot and what the crew noted about it, the linework, the setups and checks, the stakes with their cuts and fills, the drawings and the photos.
          </p>
          <p>
            Each job has a field book, one web address its files go into day by day. The office sees today's work tonight, the crew has yesterday's in the
            truck, and the client can look without installing anything.
          </p>
          <p>
            Adjustments, design and the map you sign stay in your office software. This gets the field data to it, and to everyone else.
          </p>
        </div>
      </section>

      <section className="makers" aria-label="Trimble, Civil 3D and Carlson">
        <h2>Trimble, Civil 3D and Carlson, on one map</h2>
        <ul>
          {MAKERS.map((m) => {
            const stop = stops.find((s) => s.stop.topic === m.topic);
            return (
              <li key={m.name}>
                <h3>
                  {m.name}
                  {m.experimental && (
                    <span className="badge experimental" title={EXPERIMENTAL}>
                      Experimental
                    </span>
                  )}
                </h3>
                <p className="maker-what">{m.what}</p>
                <p>{m.text}</p>
                <code>{m.ext}</code>
                <p className="maker-more">
                  {stop && (
                    <a href={stop.href}>
                      See one on the map <Icon name="arrow" />
                    </a>
                  )}
                  <Link to={m.more.to}>{m.more.text}</Link>
                </p>
              </li>
            );
          })}
        </ul>
        <p className="maker-marks">
          <strong>Experimental:</strong> the Carlson reader was built from the format's published description and hasn't been checked against a crew's own raw file
          yet, so check anything that matters in SurvCE or SurvPC, and{' '}
          <button type="button" className="linkish" onClick={() => void import('../report').then((m) => m.openReport())}>
            report a problem
          </button>{' '}
          when something looks wrong. Trimble, Autodesk, AutoCAD, Civil 3D and Carlson are trademarks of their owners. OpenFieldView is not made or endorsed by any
          of them.
        </p>
      </section>

      <section className="formats" aria-label="What else it reads">
        <h2>And the rest of what a job collects</h2>
        <ul>
          {FORMATS.map(([name, ext]) => (
            <li key={name}>
              <strong>{name}</strong>
              <code>{ext}</code>
            </li>
          ))}
        </ul>
        <h3 className="soon-head">Coming soon</h3>
        <ul className="soon">
          {COMING_SOON.map(([name, ext]) => (
            <li key={name}>
              <strong>{name}</strong>
              <code>{ext}</code>
            </li>
          ))}
        </ul>
      </section>

      <section className="steps">
        <h2>How it works</h2>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="step-n">{i + 1}</span>
              <Icon name={s.icon} />
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {picks.length > 0 && (
        <section className="home-showcase">
          <h2>Open a whole survey and look around</h2>
          <p className="lede">
            {books.length} field books of simulated surveys on real ground, from boundary retracements to mines, highways and subdivisions. Everything in them works, with no
            account.
          </p>
          <ul className="cards showcase-cards">
            {picks.map((b) => (
              <ShowcaseCard key={b.id} book={b} />
            ))}
          </ul>
          <div className="hero-actions">
            {stops.length > 0 && (
              <Link className="btn primary big" to="/tour">
                Take the guided tour
                <Icon name="arrow" />
              </Link>
            )}
            <Link className="btn big" to="/showcase">
              <Icon name="showcase" />
              All {books.length} field books
            </Link>
          </div>
          {picks.some((b) => b.hasThumb) && <MapCredits />}
        </section>
      )}

      <section className="tour">
        <h2>On the map</h2>
        <ul>
          {TOUR.map((t) => (
            <li key={t.title}>
              <Icon name={t.icon} />
              <h3>{t.title}</h3>
              <p>{t.text}</p>
            </li>
          ))}
        </ul>
        <p className="tour-more">
          <Link to="/docs">
            Everything it does, in the docs <Icon name="arrow" />
          </Link>
        </p>
      </section>

      <section className="ai-band">
        <div>
          <p className="kicker">
            <Icon name="ai" /> Use with AI
          </p>
          <h2>Ask your field book</h2>
          <p>
            Give Claude, ChatGPT or Gemini a field book's link and ask in plain words: what was shot today, how far apart two points are, what moved since
            yesterday. One press on Share opens the book in your assistant.
          </p>
          <p>
            It can add to the book too: a record map placed on the ground, marks where to search for a corner, a corrected copy of the points. Whatever it
            adds is an <strong>AI layer</strong> under its own mark. An assistant can never change your survey data.
          </p>
          <Link className="btn big ai-btn" to="/ai">
            <Icon name="ai" />
            Set it up
          </Link>
        </div>
        <figure className="ai-talk" aria-label="An example conversation, with made-up data">
          <figcaption>An example, with made-up data</figcaption>
          <p className="ai-said you">What did the crew shoot on Main St. today?</p>
          <div className="ai-said it">
            <p>212 points on December 18: 148 GNSS and 64 total station shots from two setups. Most are edge of pavement and curb, plus 9 trees and 3 manholes.</p>
          </div>
          <p className="ai-said you">Did anything move since yesterday?</p>
          <div className="ai-said it">
            <p>Two control points were re-shot. CP3 moved 0.03 ft, within tolerance. CP7 moved 0.41 ft north: worth a check.</p>
          </div>
        </figure>
      </section>

      <section className="open-band" id="free">
        <GitHubMark className="big-gh" />
        <div>
          <h2>Free and open source</h2>
          <p>
            OpenFieldView is free to use.{free ? ` A free account holds ${roundSize(free)} of field files, drawings and photos, and you can ask for more.` : ''} Its code
            is on GitHub under the Apache 2.0 license: run your own copy, read how it works, or help make it better.
          </p>
          <div className="hero-actions">
            <a className="btn big" href={GITHUB}>
              <GitHubMark />
              See the code on GitHub
            </a>
            <Link className="btn big" to="/docs">
              <Icon name="docs" />
              Read the docs
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ signed in

/** How the list can be ordered, and the order each gives. */
const SORTS: { value: string; label: string; compare: (a: BookCard, b: BookCard) => number }[] = [
  { value: 'recent', label: 'Recent activity', compare: (a, b) => b.updatedAt.localeCompare(a.updatedAt) },
  { value: 'upload', label: 'Last upload', compare: (a, b) => (b.lastDay ?? '').localeCompare(a.lastDay ?? '') || b.updatedAt.localeCompare(a.updatedAt) },
  { value: 'name', label: 'Name, A to Z', compare: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) },
  { value: 'newest', label: 'Newest first', compare: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  { value: 'oldest', label: 'Oldest first', compare: (a, b) => a.createdAt.localeCompare(b.createdAt) },
  { value: 'size', label: 'Most data', compare: (a, b) => b.bytes - a.bytes },
];
const SORT_KEY = 'openfieldview.bookSort';

function readSort(): string {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return SORTS.some((s) => s.value === v) ? v! : 'recent';
  } catch {
    return 'recent';
  }
}

/** Whether a book is one the words typed in the search box are after: every word somewhere in its name, code or coordinate system. */
function matches(book: BookCard, words: string[]): boolean {
  const hay = `${book.name} ${book.id} ${book.summary?.crs ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

function Books({ user }: { user: User }) {
  const { session, refresh } = useSession();
  const [books, setBooks] = useState<BookCard[]>();
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(readSort);

  useEffect(() => {
    api
      .books()
      .then((r) => setBooks(r.books))
      .catch((e: Error) => setError(e.message));
    // Usage may have changed on the map page.
    void refresh();
  }, [refresh]);

  function pickSort(value: string) {
    setSort(value);
    try {
      localStorage.setItem(SORT_KEY, value);
    } catch {
      // Private browsing: the order is kept for this visit only.
    }
  }

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const order = SORTS.find((s) => s.value === sort) ?? SORTS[0];
  const shown = books ? books.filter((b) => matches(b, words)).sort(order.compare) : [];

  return (
    <section className="books">
      <div className="books-head">
        <div>
          <h1>Your field books</h1>
          <Meter used={user.usedBytes} limit={user.limitBytes} />
        </div>
        <button className="btn primary big" onClick={() => setCreating(true)} disabled={creating}>
          <Icon name="plus" />
          New field book
        </button>
      </div>
      {nearlyFull(user.usedBytes, user.limitBytes) && <SpaceNotice user={user} to={session?.spaceEmail} />}
      {creating && <NewBook onCancel={() => setCreating(false)} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!books && !error && <p className="loading">Loading your field books…</p>}
      {books && !books.length && !creating && (
        <div className="empty">
          <img className="empty-icon" src="/field-book.svg" alt="" width="64" height="64" />
          <h2>No field books yet</h2>
          <p>Make one for a job, then drop in its field files, map layers and photos. Come back each day and add what's new.</p>
          <div className="row center">
            <button className="btn primary big" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              Make your first field book
            </button>
            <Link className="btn big" to="/docs/getting-started">
              <Icon name="docs" />
              Take the tour
            </Link>
          </div>
        </div>
      )}
      {books && books.length > 0 && (
        <>
          <div className="books-tools">
            <label className="search">
              <Icon name="search" />
              <input
                type="search"
                placeholder="Search by name or job number"
                aria-label="Search your field books"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <label className="sort">
              <Icon name="sort" />
              <span>Sort by</span>
              <select value={sort} onChange={(e) => pickSort(e.target.value)}>
                {SORTS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="count" role="status">
              {words.length ? `${shown.length} of ${plural(books.length, 'field book')}` : plural(books.length, 'field book')}
            </span>
          </div>
          {shown.length ? (
            <ul className="cards">
              {shown.map((b) => (
                <Card key={b.id} book={b} />
              ))}
            </ul>
          ) : (
            <p className="none">
              No field book matches “{query.trim()}”.{' '}
              <button className="linkish" onClick={() => setQuery('')}>
                Show them all
              </button>
            </p>
          )}
          <aside className="ai-tip">
            <Icon name="ai" />
            <p>
              <strong>Ask an AI assistant about a field book.</strong> Share opens it in Claude: ask what was shot or what changed, or have it place a record map as an AI layer.
            </p>
            <Link className="btn ai-btn" to="/ai">
              Use with AI
            </Link>
          </aside>
          {books.some((b) => b.hasThumb) && <MapCredits />}
        </>
      )}
    </section>
  );
}

function NewBook({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { book } = await api.createBook(name);
      // Straight to its map page, ready for files.
      location.assign(bookPath(book));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="card new-book" onSubmit={submit}>
      <label>
        <span>Name of the field book</span>
        <input autoFocus required maxLength={120} placeholder="12-345 Main Street topo" value={name} onChange={(e) => setName(e.target.value)} />
        <small className="muted">Usually the job number and a few words. You can change it later.</small>
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button className="btn primary" disabled={busy || !name.trim()}>
          {busy ? 'Creating…' : 'Create and add files'}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Today", "Yesterday", "3 days ago", or the date, for a day as YYYY-MM-DD. */
function ago(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const then = new Date(y, m - 1, d);
  const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - then.getTime()) / 86_400_000);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days > 1 && days < 7) return `${days} days ago`;
  return formatDay(day);
}

function Card({ book }: { book: BookCard }) {
  const points = book.summary?.points;
  const facts: [string, string][] = [
    points ? ['points', plural(points, 'point')] : ['', ''],
    book.files ? ['file', plural(book.files, 'file')] : ['', ''],
    book.days > 1 ? ['calendar', plural(book.days, 'day')] : ['', ''],
  ].filter(([icon]) => icon) as [string, string][];
  return (
    <li>
      {/* The map page is its own page, so this is a plain link. */}
      <a className="book-card" href={bookPath(book)}>
        <div className="thumb">
          {book.hasThumb ? (
            <img src={thumbUrl(book)} alt="" loading="lazy" />
          ) : (
            <div className="thumb-empty">
              <img src="/field-book.svg" alt="" width="48" height="48" />
              <span>{book.files ? 'No map picture yet' : 'No files yet'}</span>
            </div>
          )}
          {book.hasPassword && (
            <span className="badge lock" title="Needs a password to view">
              <Icon name="lock" />
              Password
            </span>
          )}
        </div>
        <div className="book-text">
          <h2>{book.name}</h2>
          <p className="when">{book.lastDay ? `Last upload ${ago(book.lastDay)}` : 'Nothing uploaded yet'}</p>
          {facts.length > 0 ? (
            <ul className="facts">
              {facts.map(([icon, text]) => (
                <li key={icon}>
                  <Icon name={icon} />
                  {text}
                </li>
              ))}
              {book.bytes > 0 && <li>{formatBytes(book.bytes)}</li>}
            </ul>
          ) : (
            <p className="facts">Open it to add files</p>
          )}
          {book.summary?.crs && <p className="crs">{book.summary.crs}</p>}
        </div>
      </a>
    </li>
  );
}
