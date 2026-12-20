// The unit lengths are shown in: each person's own choice, not the job's.
//
// US survey feet unless they pick meters. The choice is kept on the device
// (the `units` preference) and, for someone signed in, on their account, so
// it follows them to another device.
//
// It is what the page shows and what is typed into it. A file's own unit
// still says how the file is read, and plans and drawings saved from a job
// stay in the job's unit.

import { METERS, unitOf, US_SURVEY_FEET, type Unit } from './properties';

export type UnitChoice = 'sft' | 'm';

export const DEFAULT_UNITS: UnitChoice = 'sft';

/** Where the choice is kept on a device. */
const UNITS_PREF = 'openfieldview.units';

/** The choice kept on this device, if one was made here. */
export function storedUnits(): UnitChoice | undefined {
  try {
    return unitChoice(localStorage.getItem(UNITS_PREF));
  } catch {
    return undefined;
  }
}

export function storeUnits(choice: UnitChoice) {
  try {
    localStorage.setItem(UNITS_PREF, choice);
  } catch {
    // Private browsing: it lasts for this page, and an account still keeps it.
  }
}

export const UNIT_CHOICES: { value: UnitChoice; name: string; short: string }[] = [
  { value: 'sft', name: 'US survey feet', short: 'Feet' },
  { value: 'm', name: 'Meters', short: 'Meters' },
];

/** A stored choice, or undefined for anything else. */
export function unitChoice(value: unknown): UnitChoice | undefined {
  return value === 'sft' || value === 'm' ? value : undefined;
}

/**
 * The unit to show lengths in. Feet are US survey feet, with one exception:
 * a job recorded in international feet keeps its own foot. The two differ by
 * two parts in a million, which is four feet in a State Plane northing of two
 * million, so its coordinates in the other foot would look like another place.
 */
export function shownUnit(choice: UnitChoice, jobUnits?: string): Unit {
  return shownFor(choice, unitOf(jobUnits));
}

/** The same, from the unit a file is in. */
export function shownFor(choice: UnitChoice, own: Unit): Unit {
  if (choice === 'm') return METERS;
  return own.label === 'ift' ? own : US_SURVEY_FEET;
}
