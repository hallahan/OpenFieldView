// Write the Open Feature Library (src/ofl) out as the .fxl file the site
// serves and crews load on a data collector:
//
//   npm run feature-library
//
// Run it after changing anything in src/ofl, and commit the file it writes.
// `npm test` fails if the two have drifted apart. Node runs the TypeScript
// source as it is, which takes Node 22.18 or later.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { FILE_NAME, OPEN_FEATURE_LIBRARY } from '../src/ofl/index.ts';
import { writeFxl } from '../src/ofl/write.ts';

const out = resolve(import.meta.dirname, '../public/libraries', FILE_NAME);
mkdirSync(dirname(out), { recursive: true });
const text = writeFxl(OPEN_FEATURE_LIBRARY);
writeFileSync(out, text);
const count = (kind) => OPEN_FEATURE_LIBRARY.features.filter((f) => f.kind === kind).length;
console.log(`${out}\n${OPEN_FEATURE_LIBRARY.features.length} codes (${count('point')} points, ${count('line')} lines, ${count('area')} areas), ${text.length} characters`);
