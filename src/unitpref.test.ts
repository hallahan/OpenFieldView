import { describe, expect, it } from 'vitest';
import { DEFAULT_UNITS, shownUnit, unitChoice } from './unitpref';

describe('the unit lengths are shown in', () => {
  it('is US survey feet until someone picks meters', () => {
    expect(DEFAULT_UNITS).toBe('sft');
    expect(shownUnit(DEFAULT_UNITS)).toEqual({ label: 'sft', meters: 1200 / 3937 });
    expect(shownUnit('m')).toEqual({ label: 'm', meters: 1 });
  });

  it("doesn't follow the job: a job in meters shows in feet, and a job in feet shows in meters when asked", () => {
    expect(shownUnit('sft', 'Metres').label).toBe('sft');
    expect(shownUnit('sft', 'USSurveyFeet').label).toBe('sft');
    expect(shownUnit('m', 'USSurveyFeet').label).toBe('m');
    expect(shownUnit('m', 'InternationalFeet').label).toBe('m');
  });

  it('keeps a job recorded in international feet in its own foot', () => {
    expect(shownUnit('sft', 'InternationalFeet')).toEqual({ label: 'ift', meters: 0.3048 });
  });

  it('reads only the choices there are', () => {
    expect(unitChoice('sft')).toBe('sft');
    expect(unitChoice('m')).toBe('m');
    for (const other of ['ft', 'usft', '', null, undefined, 3]) expect(unitChoice(other)).toBeUndefined();
  });
});
