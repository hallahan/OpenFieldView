// Prints OpenFeatureLibrary codes with their attributes and choices:
//   npx vite-node showcase/tools/codes.ts FND TC GB
import { OPEN_FEATURE_LIBRARY, attributesOf } from '../../src/ofl/index.ts';

const want = new Set(process.argv.slice(2).map((s) => s.toUpperCase()));
for (const f of OPEN_FEATURE_LIBRARY.features) {
  if (want.size && !want.has(f.code)) continue;
  console.log(`${f.code}  ${f.name}  [${f.kind}${'layer' in f ? ` ${(f as { layer?: string }).layer}` : ''}]`);
  if (!want.size) continue;
  for (const a of attributesOf(f)) console.log(`    ${a.name}: ${a.type === 'list' ? a.items.join(' | ') : a.type}${'pick' in a && a.pick !== undefined ? `  (default ${a.items[a.pick]})` : ''}`);
}
