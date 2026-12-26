// A simulated field book: the files a crew would have sent in, each under
// the day it came from, and what the showcase says about it.

import { isPointCsv } from '../../src/csv.ts';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { OUT } from './fetch.ts';
import type { Zone } from './geo.ts';

export interface BookFile {
  /** The field day it is filed under: 2026-03-04. */
  day: string;
  name: string;
  data: string | Uint8Array;
}

export interface BookInfo {
  /** Folder name and stable id: scz-graham-hill-guardrail. */
  key: string;
  /** The field book's name on the site. */
  name: string;
  /** One line for the showcase card. */
  blurb: string;
  /** A paragraph or two for the showcase, a blank line between them: what the job is, what in it is real and what is made up. */
  about: string;
  /** Kind of survey, for grouping. */
  kind: string;
  state: 'California' | 'Nevada' | 'Alaska' | 'Maine';
  place: string;
  zone: Zone;
  /** Public data the scene was built on, to credit. */
  sources: string[];
  /** Things worth trying in this book, for the guided tour. */
  tour?: string[];
}

/** What every job file and drawing in a showcase book says of itself. */
export const SIMULATED = 'SIMULATED DATA made for the OpenFieldView showcase. Not a survey.';

/** What every points file in a showcase book ends with. The published coordinates some books keep are real, so it speaks of the book. */
const LAST_LINE = 'From a SIMULATED field book made for the OpenFieldView showcase. Not a survey.';

/** The name of the note every book starts with. */
const READ_ME = 'READ ME - SIMULATED DATA.txt';

export class Book {
  readonly files: BookFile[] = [];
  constructor(readonly info: BookInfo) {}

  add(day: string, name: string, data: string | Uint8Array): this {
    if (this.files.some((f) => f.day === day && f.name.toLowerCase() === name.toLowerCase())) throw new Error(`${this.info.key}: two files named ${name} on ${day}`);
    // A sheet with a number and two more on most lines would be put on the map as points.
    if (/\.txt$/i.test(name) && typeof data === 'string' && isPointCsv(name, data)) throw new Error(`${this.info.key}: the app would read ${name} as a list of points`);
    this.files.push({ day, name, data });
    return this;
  }

  /** A note that travels with the files, for whoever downloads them and never sees the page. */
  private readMe(): string {
    const i = this.info;
    const wrap = (text: string) => text.replace(/(.{1,78})(\s+|$)/g, '$1\n').trimEnd();
    return [
      'SIMULATED DATA - NOT A SURVEY',
      '',
      wrap(`The files in this field book were made up to show what OpenFieldView does (https://openfieldview.org). No crew made these measurements. Do not use them for design, for staking, for locating a boundary or for anything else but looking.`),
      '',
      wrap('This is a demonstration of software. It is not land surveying and not an offer of surveying services in any state. A program wrote the files, and no surveyor has signed, sealed or certified any of them. Where a real corner, recorded map, bench mark, structure or piece of land is named, nothing here is evidence of where it is, what shape it is in or whether it is still there. The people who made those maps, and those who own or run the land, had no part in this.'),
      '',
      i.name,
      `${i.kind}. ${i.place}, ${i.state}.`,
      '',
      ...i.about.split('\n\n').flatMap((p) => [wrap(p), '']),
      'Built on:',
      ...i.sources.map((s) => `  - ${s}`),
      '',
      wrap('The program that wrote these files is in the showcase folder of https://github.com/hallahan/OpenFieldView.'),
      '',
    ].join('\r\n');
  }

  /** Write the book's files and its description under the output folder. */
  write(): string {
    const dir = resolve(OUT, this.info.key);
    rmSync(dir, { recursive: true, force: true });
    const first = [...this.files].map((f) => f.day).sort()[0];
    if (first && !this.files.some((f) => f.name === READ_ME)) this.files.unshift({ day: first, name: READ_ME, data: this.readMe() });
    for (const f of this.files) {
      // Last and not first: a header row has to stay the first line. The app takes it for a line that is not a point.
      if (/\.csv$/i.test(f.name) && typeof f.data === 'string') f.data = `${f.data.replace(/(\r?\n)*$/, '')}${f.data.includes('\r\n') ? '\r\n' : '\n'}${LAST_LINE}\n`;
      const path = resolve(dir, f.day, f.name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.data);
    }
    const { zone, ...info } = this.info;
    const manifest = {
      ...info,
      // What the site needs to place points files that say nothing of their coordinate system.
      crs: { input: zone.mapId, proj4: zone.proj4, units: 'usft', order: 'PNEZD' },
      zone: zone.key,
      files: this.files.map((f) => ({ day: f.day, name: f.name, bytes: typeof f.data === 'string' ? Buffer.byteLength(f.data) : f.data.length })),
    };
    writeFileSync(resolve(dir, 'book.json'), JSON.stringify(manifest, null, 2));
    return dir;
  }
}
