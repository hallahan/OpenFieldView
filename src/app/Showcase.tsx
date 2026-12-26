// The showcase (/showcase): field books of simulated surveys that anyone can
// open, to see what the site does with a real job's worth of data in it.
// The books are ordinary field books that an administrator has marked
// (worker/index.ts, /api/showcase); their own pages say the data is made up.

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api, type ShowcaseBook } from '../api';
import { MapCredits } from './App';
import { Icon } from './icons';
import { useTitle } from './pagehooks';
import { ShowcaseCard } from './ShowcaseCard';

export function Showcase() {
  useTitle('Showcase · OpenFieldView');
  const [books, setBooks] = useState<ShowcaseBook[]>();
  const [error, setError] = useState('');
  const [state, setState] = useState('');

  useEffect(() => {
    api
      .showcase()
      .then((r) => setBooks(r.books))
      .catch(() => setError("The showcase couldn't be loaded. Check the connection and try again."));
  }, []);

  // The states that have a book, in the order their first book comes.
  const states = useMemo(() => [...new Set((books ?? []).map((b) => b.showcase.state))], [books]);
  const shown = (books ?? []).filter((b) => !state || b.showcase.state === state);

  return (
    <div className="showcase">
      <header className="showcase-head">
        <p className="kicker">Showcase</p>
        <h1>Open a survey and look around</h1>
        <p className="lede">
          These are whole field books, the way a crew leaves them: job files from the data collector day by day, control, record drawings and notes. Open one
          and everything works, with no account.
        </p>
        {books?.some((b) => b.showcase.stops?.length) && (
          <p className="hero-more">
            <Link to="/tour">
              Or take the guided tour through them <Icon name="arrow" />
            </Link>
          </p>
        )}
        <p className="simulated-note">
          <Icon name="help" />
          <span>
            <strong>The field data here is simulated.</strong> Real survey data belongs to the people who paid for it, so these jobs were made up to show what
            the site does. The places are real: the ground comes from public elevation data, and where a book draws on a recorded map it says which one. No
            crew made these measurements and no surveyor signed or certified them. They are a demonstration of software, not land surveys or an offer of
            surveying services, and nothing in them says where a real corner, line or structure is. The agencies, landowners and mapmakers had no part in
            them. Don't use them for anything but looking.
          </span>
        </p>
      </header>

      {error && <p className="error">{error}</p>}
      {!books && !error && <p className="loading">Loading…</p>}
      {books && books.length === 0 && <p className="none">No showcase field books here yet.</p>}

      {states.length > 1 && (
        <div className="showcase-states" role="group" aria-label="Show field books in">
          <button type="button" className={state ? '' : 'on'} aria-pressed={!state} onClick={() => setState('')}>
            All
          </button>
          {states.map((s) => (
            <button key={s} type="button" className={state === s ? 'on' : ''} aria-pressed={state === s} onClick={() => setState(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      <ul className="cards showcase-cards">
        {shown.map((book) => (
          <ShowcaseCard key={book.id} book={book} />
        ))}
      </ul>

      {books && books.length > 0 && (
        <p className="showcase-next">
          Have files of your own? <a href="/viewer">Open them in the viewer</a> without an account, or <Link to="/signup">make a field book</Link> for a job.
        </p>
      )}
      {books?.some((b) => b.hasThumb) && <MapCredits />}
    </div>
  );
}
