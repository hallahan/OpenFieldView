import { describe, expect, it } from 'vitest';
import { DEFAULT_LABELS, isArea, lineMatches, otherMatches, pointLabel, splitFigures } from './featurelist';
import { METERS, US_SURVEY_FEET } from './properties';
import type { FigureShape } from './linework';

const fig = (shape: FigureShape, polygon = false) => ({ shape, polygon });

describe('lines and areas', () => {
  it('counts polygons, rectangles and circles as areas, and the rest as lines', () => {
    expect(isArea(fig('line'))).toBe(false);
    expect(isArea(fig('join'))).toBe(false);
    expect(isArea(fig('line', true))).toBe(true);
    expect(isArea(fig('rectangle'))).toBe(true);
    expect(isArea(fig('circleEdge'))).toBe(true);
    expect(isArea(fig('circleCenter'))).toBe(true);
  });

  it('splits figures, keeping their order', () => {
    const figures = [fig('line'), fig('rectangle'), fig('join'), fig('line', true)];
    const { lines, areas } = splitFigures(figures);
    expect(lines).toEqual([figures[0], figures[2]]);
    expect(areas).toEqual([figures[1], figures[3]]);
  });

  it('filters by the code as coded, the library code or the description, ignoring case', () => {
    const props = { code: 'EP1', feature: 'EP', description: 'Edge of pavement' };
    expect(lineMatches(props, '')).toBe(true);
    expect(lineMatches(props, 'ep1')).toBe(true);
    expect(lineMatches(props, ' pavement ')).toBe(true);
    expect(lineMatches(props, 'fence')).toBe(false);
    expect(otherMatches(['Park here', undefined, 'Pin'], 'pin')).toBe(true);
    expect(otherMatches(['Park here', 'Pin'], 'line')).toBe(false);
  });
});

describe('point labels on the map', () => {
  const p = { name: '104', code: 'EP1 BC', coords: { elevation: 30.48006096 } };

  it('is the name alone until more is asked for', () => {
    expect(pointLabel(p, DEFAULT_LABELS, US_SURVEY_FEET)).toBe('104');
  });

  it('stacks name, elevation and code, as a plan does', () => {
    expect(pointLabel(p, { name: true, code: true, elevation: true }, US_SURVEY_FEET)).toBe('104\n100.00\nEP1 BC');
    expect(pointLabel(p, { name: false, code: true, elevation: true }, METERS)).toBe('30.480\nEP1 BC');
  });

  it('leaves out what a point does not have', () => {
    expect(pointLabel({ name: '7', code: '', coords: {} }, { name: true, code: true, elevation: true }, METERS)).toBe('7');
    expect(pointLabel({ name: '', code: '', coords: {} }, { name: true, code: true, elevation: true }, METERS)).toBe('');
  });
});
