// The guided tour: a walk through what the site does, by way of the showcase
// field books. Each stop is kept with the book it opens (showcase/tour.ts
// writes them, the worker keeps them with the book's showcase details), and
// they are put in order here for the tour's own page, the home page and the
// card on the map (src/tourcard.ts).

import { bookPath, type ShowcaseBook, type TourStop } from './api';

export interface Stop {
  stop: TourStop;
  book: ShowcaseBook;
  /** Which it is of them all, from 1. */
  at: number;
  /** The address that opens it. */
  href: string;
}

/** Every stop the showcase books hold, in the order they are visited. */
export function tourStops(books: ShowcaseBook[]): Stop[] {
  return books
    .flatMap((book) => (book.showcase.stops ?? []).map((stop) => ({ stop, book })))
    .sort((a, b) => a.stop.n - b.stop.n)
    .map(({ stop, book }, i) => ({ stop, book, at: i + 1, href: `${bookPath(book, stop.day)}?tour=${stop.n}${stop.link ? `&${stop.link}` : ''}` }));
}
