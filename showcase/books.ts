// The showcase's field books, in the order the showcase page shows them.
import type { Book } from './lib/book.ts';

export const BOOKS: Record<string, () => Promise<{ build: () => Promise<Book> }>> = {
  'ca-scott-creek-bridge': () => import('./books/scott-creek.ts'),
  'ca-watsonville-longview': () => import('./books/watsonville-longview.ts'),
  'ca-sr198-widening': () => import('./books/ca-sr198-widening.ts'),
  'ca-boulder-creek-ramps': () => import('./books/ca-boulder-creek-ramps.ts'),
  'ca-big-basin-boundary': () => import('./books/ca-big-basin-boundary.ts'),
  'ca-errett-circle-tract': () => import('./books/ca-errett-circle-tract.ts'),
  'ca-quail-hollow-lots': () => import('./books/ca-quail-hollow-lots.ts'),
  'ca-mount-hermon-monuments': () => import('./books/ca-mount-hermon-monuments.ts'),
  'nv-sparks-transit-alta': () => import('./books/nv-sparks-transit-alta.ts'),
  'nv-section-claims': () => import('./books/nv-section-claims.ts'),
  'nv-deeth-interchange': () => import('./books/nv-deeth-interchange.ts'),
  'nv-ten-mile-crossing': () => import('./books/nv-ten-mile-crossing.ts'),
  'nv-shadscale-bench': () => import('./books/nv-shadscale-bench.ts'),
  'ak-kings-river-pit': () => import('./books/ak-kings-river-pit.ts'),
  'ak-hourglass-lake-lots': () => import('./books/ak-hourglass-lake-lots.ts'),
  'me-gordons-wharf': () => import('./books/me-gordons-wharf.ts'),
  'me-stetson-town-forest': () => import('./books/me-stetson-town-forest.ts'),
};
