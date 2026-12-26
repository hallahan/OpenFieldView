import { describe, expect, it } from 'vitest';
import type { ShowcaseBook } from './api';
import { tourStops } from './tourstops';

const book = (id: string, stops?: { n: number; title: string; text: string; day?: string; link?: string }[]) => ({ id, name: `Book ${id}`, showcase: { stops } }) as unknown as ShowcaseBook;

describe('the guided tour', () => {
  it('puts the stops of all the books in order, each with its address', () => {
    const stops = tourStops([
      book('aaaaaa', [
        { n: 10, title: 'Last', text: '', day: '2026-12-19' },
        { n: 2, title: 'Second', text: '', link: 'point=101&basemap=satellite' },
      ]),
      book('bbbbbb'),
      book('cccccc', [{ n: 1, title: 'First', text: '' }]),
    ]);
    expect(stops.map((s) => [s.at, s.stop.title, s.href])).toEqual([
      [1, 'First', '/b/cccccc?tour=1'],
      [2, 'Second', '/b/aaaaaa?tour=2&point=101&basemap=satellite'],
      [3, 'Last', '/b/aaaaaa/2026-12-19?tour=10'],
    ]);
  });
});
