// Small pieces the shell's pages share.

import { memo, useEffect, useRef } from 'react';
import { formatBytes } from '../util';
import { ApiError, type User } from '../api';
import { moreSpaceHref, NEARLY_FULL, roundSize } from '../morespace';
import { Icon } from './icons';

/**
 * What a page went to get and couldn't: why, and a button to ask again. It
 * asks again by itself when the device comes back online or the tab is looked
 * at again, which is when a phone that dropped the connection has it back.
 */
export function LoadFailed({ what, error, onRetry }: { what: string; error: unknown; onRetry: () => void }) {
  const retry = useRef(onRetry);
  retry.current = onRetry;
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && retry.current();
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, []);
  const why = !(error instanceof ApiError)
    ? `${what} couldn't be loaded.`
    : error.status === 0
      ? `${what} couldn't be loaded, because this device couldn't reach OpenFieldView. Check the connection.`
      : `${what} couldn't be loaded. ${error.message}`;
  return (
    <div className="error load-failed" role="alert">
      <p>{why}</p>
      <button type="button" className="btn small" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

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
        {formatBytes(used)} of {roundSize(limit)} used
      </span>
    </div>
  );
}

/**
 * Request more space: an email to the site's admin, written by the person's
 * own mail app. The address is shown too, for a device with no mail app.
 * Nothing when the site gives no one to ask (the admin, or no address).
 */
export function MoreSpace({ user, to }: { user: User; to: string | null | undefined }) {
  if (!to) return null;
  return (
    <div className="more-space">
      <a className="btn" href={moreSpaceHref(to, user)}>
        <Icon name="mail" />
        Request more space
      </a>
      <span className="muted small">An email to {to}</span>
    </div>
  );
}

/** An account nearly full, or full: what to do about it. */
export function SpaceLow({ user, to }: { user: User; to: string | null | undefined }) {
  const full = user.usedBytes >= user.limitBytes;
  // Rounded down, so nearly full never reads as 100%.
  const share = user.limitBytes > 0 ? Math.min(99, Math.floor((user.usedBytes / user.limitBytes) * 100)) : 100;
  const ask = to ? ', or ask for more space' : user.isAdmin ? ', or raise your own limit on the Admin page' : '';
  return (
    <p className="warn space-low">
      {full ? "Your account is full, so new files can't be added." : `Your account is ${Math.max(share, NEARLY_FULL * 100)}% full.`} Delete files or old versions
      you don't need{ask}.
    </p>
  );
}

/** Nearly full: how full, with the button to ask for more, in one box. */
export function SpaceNotice({ user, to }: { user: User; to: string | null | undefined }) {
  return (
    <div className="space-notice" role="status">
      <SpaceLow user={user} to={to} />
      <MoreSpace user={user} to={to} />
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
