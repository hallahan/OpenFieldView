import { describe, expect, it } from 'vitest';
import { pageLink } from './pagelink';

describe('what a link to the map page asks for', () => {
  it('reads a basemap, a view, a tab and a stop of the tour', () => {
    expect(pageLink('?tour=3&point=101&basemap=satellite&at=41.0722,-115.294,16.5,60,-30&show=calibration')).toEqual({
      basemap: 'satellite',
      at: { lat: 41.0722, lon: -115.294, zoom: 16.5, pitch: 60, bearing: -30 },
      show: 'calibration',
      tour: 3,
    });
  });

  it('takes a view with no tilt as looking straight down, north up', () => {
    expect(pageLink('?at=41,-115,16').at).toEqual({ lat: 41, lon: -115, zoom: 16, pitch: 0, bearing: 0 });
  });

  it('leaves out what it cannot use', () => {
    for (const bad of ['?at=41,-115', '?at=41,,16', '?at=north,west,16', '?at=95,0,16', '?at=41,-115,16,89', '?at=1,2,3,4,5,6', '?basemap=roads', '?show=secrets', '?tour=0', '?tour=2.5', '?tour=x', '']) {
      expect(pageLink(bad), bad).toEqual({ basemap: undefined, at: undefined, show: undefined, tour: undefined });
    }
  });
});
