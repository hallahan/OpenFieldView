import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, bookPath, formatDay, thumbUrl, type BookCard, type User } from '../api';
import { formatBytes } from '../util';
import { useSession } from './App';
import { Meter } from './parts';

export function Home() {
  const { session, offline } = useSession();
  if (!session) return <p className="loading">Loading…</p>;
  return session.user ? <Books user={session.user} /> : <Welcome offline={offline} />;
}

// ------------------------------------------------------------------ signed out

function Welcome({ offline }: { offline: string }) {
  return (
    <>
      <section className="hero">
        <h1>A field book for every job</h1>
        <p className="lede">
          Drop in the day's Trimble and Carlson field files and see them on a map. Keep each job's files, layers and photos together, day by day, and give the
          crew one link.
        </p>
        <div className="hero-actions">
          {!offline && (
            <Link className="btn primary big" to="/signup">
              Create a free account
            </Link>
          )}
          <a className="btn big" href="/viewer">
            Open a file without an account
          </a>
        </div>
        {offline && <p className="muted">{offline}</p>}
      </section>
      <section className="features">
        <article>
          <h2>Your field data, on a map</h2>
          <p>
            Trimble Access jobs (.job, .jxl), Trimble Business Center projects (.vce), Carlson raw files (.rw5), points in a CSV (PNEZD or PENZD), AutoCAD and Civil 3D drawings (.dwg) and KML or KMZ layers. Mixed total station and
            GNSS shots, site calibrations, linework from your feature codes, contours and a surface.
          </p>
        </article>
        <article>
          <h2>One place per job</h2>
          <p>
            A field book holds everything for a job. Each day's uploads get their own address, and a file you upload again is kept as a new version of the one
            before.
          </p>
        </article>
        <article>
          <h2>One link for the crew</h2>
          <p>Anyone with the link can open a field book on a controller, a phone or a desktop. Add a simple password when a job calls for it.</p>
        </article>
        <article>
          <h2>Works with your AI assistant</h2>
          <p>
            Give Claude, ChatGPT or another assistant a field book and ask what was shot, how far apart two points are or what moved since yesterday. In your
            browser it can work the map for you. <Link to="/ai">Use with AI</Link>
          </p>
        </article>
        <article>
          <h2>Free and open source</h2>
          <p>No subscription. Files you open without an account never leave your device. The code is on GitHub under the Apache 2.0 license.</p>
        </article>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ signed in

function Books({ user }: { user: User }) {
  const { refresh } = useSession();
  const [books, setBooks] = useState<BookCard[]>();
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api
      .books()
      .then((r) => setBooks(r.books))
      .catch((e: Error) => setError(e.message));
    // Usage may have changed on the map page.
    void refresh();
  }, [refresh]);

  return (
    <section className="books">
      <div className="books-head">
        <h1>Your field books</h1>
        <button className="btn primary" onClick={() => setCreating(true)} disabled={creating}>
          New field book
        </button>
      </div>
      <Meter used={user.usedBytes} limit={user.limitBytes} />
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
          <button className="btn primary big" onClick={() => setCreating(true)}>
            Make your first field book
          </button>
        </div>
      )}
      {books && books.length > 0 && (
        <ul className="cards">
          {books.map((b) => (
            <Card key={b.id} book={b} />
          ))}
        </ul>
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

function Card({ book }: { book: BookCard }) {
  const points = book.summary?.points;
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
              Password
            </span>
          )}
        </div>
        <div className="book-text">
          <h2>
            <img className="book-icon" src="/field-book.svg" alt="" width="24" height="24" />
            {book.name}
          </h2>
          <p className="when">{book.lastDay ? `Last upload ${formatDay(book.lastDay)}` : 'Nothing uploaded yet'}</p>
          <p className="facts">
            {[
              points ? plural(points, 'point') : '',
              book.files ? plural(book.files, 'file') : '',
              book.days > 1 ? plural(book.days, 'day') : '',
              book.bytes ? formatBytes(book.bytes) : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'Open it to add files'}
          </p>
          {book.summary?.crs && <p className="crs">{book.summary.crs}</p>}
        </div>
      </a>
    </li>
  );
}
