export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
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
