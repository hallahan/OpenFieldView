// Builds the showcase's simulated field books into the work folder:
//   npx vite-node showcase/build.ts              every book
//   npx vite-node showcase/build.ts -- <key> …   some of them
// Each book is then read back with the app's own readers, as a check.
import { JSDOM } from 'jsdom';
import { parseJxl } from '../src/jxl';
import type { Book } from './lib/book.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = new JSDOM('').window.DOMParser;

const BOOKS: Record<string, () => Promise<{ build: () => Promise<Book> }>> = {
  'ca-scott-creek-bridge': () => import('./books/scott-creek.ts'),
  'ca-watsonville-longview': () => import('./books/watsonville-longview.ts'),
};

const only = process.argv.slice(2).filter((a) => a !== '--');
for (const [key, load] of Object.entries(BOOKS)) {
  if (only.length && !only.includes(key)) continue;
  const started = Date.now();
  const book = await (await load()).build();
  const dir = book.write();
  console.log(`\n${book.info.name}  (${((Date.now() - started) / 1000).toFixed(0)} s)\n  ${dir}`);
  for (const f of book.files) {
    const size = typeof f.data === 'string' ? Buffer.byteLength(f.data) : f.data.length;
    let about = '';
    if (f.name.endsWith('.jxl')) {
      const doc = parseJxl(f.data as string);
      const live = doc.points.filter((p) => !p.deleted);
      const codes = new Map<string, number>();
      for (const p of live) {
        const c = (p.code ?? '').split(' ')[0].replace(/\d+$/, '') || '(none)';
        codes.set(c, (codes.get(c) ?? 0) + 1);
      }
      const times = doc.points.map((p) => p.stored).filter((t) => t && t > book.files[0].day).sort();
      about = `${live.length} points, ${doc.points.length - live.length} deleted, ${times[0]?.slice(11, 16)} to ${times[times.length - 1]?.slice(11, 16)}\n      ${[...codes].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', ')}`;
    }
    console.log(`  ${f.day}  ${f.name.padEnd(28)} ${String(Math.round(size / 1024)).padStart(6)} KB  ${about}`);
  }
}
