// Small pieces the shell's pages share.

import { memo, useEffect, useRef } from 'react';
import { formatBytes } from '../util';

/** How much of a storage allowance is used. */
export function Meter({ used, limit, label }: { used: number; limit: number; label?: string }) {
  const share = limit > 0 ? Math.min(1, used / limit) : 1;
  const level = share >= 0.95 ? 'full' : share >= 0.8 ? 'high' : '';
  return (
    <div className={`meter ${level}`}>
      <div className="meter-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label={label ?? 'Storage used'}>
        <span style={{ width: `${Math.max(share * 100, used > 0 ? 2 : 0)}%` }} />
      </div>
      <span className="meter-text">
        {formatBytes(used)} of {formatBytes(limit)} used
      </span>
    </div>
  );
}

const MB = 1024 * 1024;
export const toMb = (bytes: number) => Math.round((bytes / MB) * 10) / 10;
export const fromMb = (mb: number) => Math.round(mb * MB);

/** "Dec 19, 2026" for a timestamp from the server. */
export function shortDate(iso: string | null): string {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Form boxes as plain HTML that React draws once and never touches again.
 *
 * React rewrites the `name` and `type` attributes of every input it manages
 * at each keystroke, and browser autofill watches those attributes on forms
 * that ask for a new password: Brave closed outright while its owner typed an
 * email into the signup form. So the browser owns these boxes, and a form
 * reads them with `typed()` when it is sent. `html` must be a constant.
 */
export const PlainFields = memo(function PlainFields({ html, focus = false }: { html: string; focus?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) box.current?.querySelector('input')?.focus();
  }, [focus]);
  return <div ref={box} className="fields" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** What was typed into a form's named boxes. */
export function typed(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, String(value)]));
}
