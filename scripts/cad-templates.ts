// Write OpenFeatureLibrary's CAD template (src/cad) out as the files the
// site serves from /templates:
//
//   npm run cad-templates
//
// Run it after changing anything in src/ofl, src/cad or how a plan is
// drawn into a CAD drawing, and commit the files it writes. `npm test` fails
// if they have drifted apart.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { templateFiles } from '../src/cad/template';

const out = resolve(import.meta.dirname, '../public/templates');
mkdirSync(out, { recursive: true });
const seed = new Uint8Array(readFileSync(resolve(import.meta.dirname, '../src/dwg/seed/blank-2018.dwg')));
for (const file of templateFiles(seed)) {
  writeFileSync(resolve(out, file.name), file.bytes);
  console.log(`${file.name}: ${file.bytes.length.toLocaleString('en-US')} bytes`);
}
