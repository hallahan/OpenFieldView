// One showcase field book as a card: its map, what kind of survey it is and
// where. On the showcase page and the home page.

import { bookPath, thumbUrl, type ShowcaseBook } from '../api';
import { Icon } from './icons';

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

export function ShowcaseCard({ book }: { book: ShowcaseBook }) {
  const points = book.summary?.points;
  const facts: [string, string][] = [];
  if (points) facts.push(['points', plural(points, 'point')]);
  if (book.files) facts.push(['file', plural(book.files, 'file')]);
  if (book.days > 1) facts.push(['calendar', plural(book.days, 'day')]);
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
            </div>
          )}
          <span className="badge simulated">Simulated</span>
        </div>
        <div className="book-text">
          <p className="showcase-kind">
            {book.showcase.kind} · {book.showcase.place}
          </p>
          <h2>{book.name}</h2>
          <p className="showcase-blurb">{book.showcase.blurb}</p>
          {facts.length > 0 && (
            <ul className="facts">
              {facts.map(([icon, text]) => (
                <li key={icon}>
                  <Icon name={icon} />
                  {text}
                </li>
              ))}
            </ul>
          )}
        </div>
      </a>
    </li>
  );
}
