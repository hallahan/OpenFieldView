// A simulated field book: the files a crew would have sent in, each under
// the day it came from, and what the showcase says about it.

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
  /** A paragraph or two for the showcase: what the job is and what to look at. */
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

export class Book {
  readonly files: BookFile[] = [];
  constructor(readonly info: BookInfo) {}

  add(day: string, name: string, data: string | Uint8Array): this {
    if (this.files.some((f) => f.day === day && f.name.toLowerCase() === name.toLowerCase())) throw new Error(`${this.info.key}: two files named ${name} on ${day}`);
    this.files.push({ day, name, data });
    return this;
  }

  /** Write the book's files and its description under the output folder. */
  write(): string {
    const dir = resolve(OUT, this.info.key);
    rmSync(dir, { recursive: true, force: true });
    for (const f of this.files) {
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
