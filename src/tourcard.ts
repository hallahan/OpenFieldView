// The guided tour's card on the map: what this stop shows, one thing to try,
// and the way to the next. It is there when the page's address names a stop
// (?tour=3) that the open showcase field book holds.

import { api, type TourStop } from './api';
import { tourStops, type Stop } from './tourstops';
import { esc } from './util';

/** What a stop can point at: the control gets a ring until it is pressed. */
const MARKS: Record<string, string> = {
  basemap: '#basemap-open',
  measure: '#measure-toggle',
  draw: '#draw-toggle',
  '3d': '#toggle-3d',
  days: '#book-days',
  changes: '#book-changes',
  files: ':is(#side-tabs, #dock) [data-pane="files"]',
  layers: ':is(#side-tabs, #dock) [data-pane="layers"]',
  features: '#dock [data-pane="features"]',
  lines: '#feature-kinds [data-kind="lines"]',
  calibration: '#tabs [data-tab="calibration"]',
  plan: '#plan-open',
  share: '#book-share',
};

const CLOSE = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>';
const ARROW = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>';

let shown: number | undefined;

/** Show a stop's card. Called each time the book is drawn; the card is made once. */
export function showTourCard(stop: TourStop): void {
  if (shown === stop.n) return;
  shown = stop.n;
  const card = document.querySelector<HTMLElement>('#tour-card')!;
  let all: Stop[] = [];
  let folded = false;

  const mark = (on: boolean) => {
    const selector = stop.mark && MARKS[stop.mark];
    if (!selector) return;
    for (const el of document.querySelectorAll(selector)) el.classList.toggle('tour-mark', on);
  };

  const render = () => {
    const i = all.findIndex((s) => s.stop.n === stop.n);
    const [back, next] = [all[i - 1], i >= 0 ? all[i + 1] : undefined];
    const last = i >= 0 && !next;
    const count = i >= 0 ? `${all[i].at} of ${all.length}` : '';
    card.classList.toggle('folded', folded);
    const forward = next
      ? `<a class="button primary" id="tour-next" href="${esc(next.href)}">Next${ARROW}</a>`
      : last
        ? `<a class="button primary" id="tour-next" href="/signup">Make a field book${ARROW}</a>`
        : '';
    card.innerHTML = `
      <div class="tour-bar">
        <span class="tour-count"><b>Guided tour</b> ${count}</span>
        ${folded ? `<strong class="tour-short">${esc(stop.title)}</strong>${forward}` : ''}
        <button type="button" id="tour-fold" aria-expanded="${!folded}">${folded ? 'Read' : 'Look around'}</button>
        <a class="icon-btn" href="/tour" aria-label="Leave the tour" title="Leave the tour">${CLOSE}</a>
      </div>
      <div class="tour-body"${folded ? ' hidden' : ''}>
        <h2>${esc(stop.title)}</h2>
        <p>${esc(stop.text)}</p>
        ${stop.try ? `<p class="tour-try"><b>Try it.</b> ${esc(stop.try)}</p>` : ''}
        <div class="tour-foot">
          <span class="tour-sim">The field data is simulated.</span>
          ${back ? `<a class="button" href="${esc(back.href)}">Back</a>` : ''}
          ${last ? '<a class="button" href="/viewer">Open a file of yours</a>' : ''}
          ${forward}
        </div>
      </div>`;
  };

  card.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('#tour-fold')) return;
    folded = !folded;
    render();
    card.querySelector<HTMLElement>('#tour-fold')?.focus();
  });
  // Pressing what the ring is around is what it asks for.
  document.addEventListener('click', (e) => {
    const selector = stop.mark && MARKS[stop.mark];
    if (selector && (e.target as HTMLElement).closest(selector)) mark(false);
  });

  render();
  card.hidden = false;
  document.body.classList.add('on-tour');
  mark(true);
  api
    .showcase()
    .then((r) => {
      all = tourStops(r.books);
      render();
    })
    // Without the list there is still this stop, and the tour's own page.
    .catch(() => {});
}
