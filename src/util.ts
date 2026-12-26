export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Text as HTML, with its web addresses made into links. An address with more
 * than one part to its path is shown as its site and its last part, so a long
 * one does not push a narrow card wide.
 */
export function linked(text: string) {
  return text
    .split(/(https:\/\/[^\s<>"']*[^\s<>"'.,;:!?)])/)
    .map((part, i) => {
      if (i % 2 === 0) return esc(part);
      const [site, ...path] = part.slice(8).split('/').filter(Boolean);
      let last = path[path.length - 1] ?? '';
      try {
        last = decodeURIComponent(last);
      } catch {
        // Shown as it is written.
      }
      const shown = path.length > 1 ? `${site}/…/${last}` : part.slice(8);
      return `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(shown)}</a>`;
    })
    .join('');
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 2 : 1)} GB`;
}

/**
 * Where something tapped on the map came from, as rows at the foot of its
 * pop-up: its file, the layer or folder in it, the day it was uploaded.
 * Rows with no value are left out.
 */
export function sourceRows(rows: [label: string, value: string | undefined][]): string {
  const shown = rows.filter((r): r is [string, string] => !!r[1]);
  return shown.length ? `<table class="kml-from">${shown.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : '';
}
