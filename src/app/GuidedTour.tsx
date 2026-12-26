// The guided tour (/tour): what the site does, shown in the showcase field
// books. This page lists the stops and starts the walk; each stop is a field
// book opened at the thing it is about, with a card on the map that leads to
// the next (src/tourcard.ts). The stops come with the books, so a site
// without showcase books has no tour, and says where there is one.

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, thumbUrl } from '../api';
import { tourStops, type Stop } from '../tourstops';
import { MapCredits } from './App';
import { Icon } from './icons';
import { useTitle } from './pagehooks';

export function GuidedTour() {
  useTitle('Guided tour · OpenFieldView');
  const [stops, setStops] = useState<Stop[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .showcase()
      .then((r) => setStops(tourStops(r.books)))
      .catch(() => setError("The tour couldn't be loaded. Check the connection and try again."));
  }, []);

  return (
    <div className="guided">
      <header className="guided-head">
        <p className="kicker">Guided tour</p>
        <h1>See what it does, on real ground</h1>
        <p className="lede">
          {stops?.length ? `${stops.length} stops` : 'A few stops'} in whole field books. Each one opens the map at something worth seeing, says what it is and gives you one thing to
          try. Stop anywhere and look around: you can't break anything, and you don't need an account.
        </p>
        {stops && stops.length > 0 && (
          <div className="hero-actions">
            {/* The map page is its own page, so this is a plain link. */}
            <a className="btn primary big" href={stops[0].href}>
              Start the tour
              <Icon name="arrow" />
            </a>
            <Link className="btn big" to="/showcase">
              <Icon name="showcase" />
              All the field books
            </Link>
          </div>
        )}
        <p className="simulated-note">
          <Icon name="help" />
          <span>
            <strong>The field data is simulated.</strong> The places and the ground are real, but no crew made these measurements and they are not land
            surveys. Don't use them for anything but looking.
          </span>
        </p>
      </header>

      {error && <p className="error">{error}</p>}
      {!stops && !error && <p className="loading">Loading…</p>}
      {stops && stops.length === 0 && (
        <p className="none">
          This copy of the site has no showcase field books, so there is no tour here. <a href="https://openfieldview.org/tour">Take it on openfieldview.org</a>, or read{' '}
          <Link to="/docs/getting-started">Getting Started</Link>.
        </p>
      )}

      <ol className="guided-stops">
        {stops?.map((s) => (
          <li key={s.stop.n}>
            <a href={s.href}>
              <div className="thumb">{s.book.hasThumb && <img src={thumbUrl(s.book)} alt="" loading="lazy" />}</div>
              <div className="guided-text">
                <h2>
                  <span className="step-n">{s.at}</span>
                  {s.stop.title}
                </h2>
                <p>{s.stop.text}</p>
                <p className="guided-book">
                  {s.book.name}, {s.book.showcase.state}
                </p>
              </div>
            </a>
          </li>
        ))}
      </ol>
      {stops?.some((s) => s.book.hasThumb) && <MapCredits />}
    </div>
  );
}
