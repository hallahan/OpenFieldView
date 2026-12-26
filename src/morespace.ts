// Asking for more space: an email the person's own mail app writes, to the
// address the site gives (worker/index.ts, spaceEmailFor), with their account
// and what it uses filled in. Shared by the app's pages and the map page.

import { formatBytes } from './util';

/** From this share of an account's limit on, the pages offer to ask for more. */
export const NEARLY_FULL = 0.8;

export const nearlyFull = (used: number, limit: number) => (limit > 0 ? used / limit >= NEARLY_FULL : true);

/** A size as a person says it: "100 MB", not "100.0 MB". */
export const roundSize = (n: number) => formatBytes(n).replace(/\.0 /, ' ');

export interface Account {
  email: string;
  usedBytes: number;
  limitBytes: number;
}

/** The subject and body of the email, as plain text. */
export function moreSpaceMail(account: Account, site: string): { subject: string; body: string } {
  return {
    subject: 'More space for my OpenFieldView account',
    body: [
      'Hello,',
      '',
      `Could my account on ${site} have more space?`,
      '',
      `Account: ${account.email}`,
      `Using: ${formatBytes(account.usedBytes)} of ${roundSize(account.limitBytes)}`,
      '',
      'What I need it for:',
      '',
      '',
    ].join('\r\n'),
  };
}

/** A mailto: link that opens that email, ready to send. */
export function moreSpaceHref(to: string, account: Account, site = location.host): string {
  const { subject, body } = moreSpaceMail(account, site);
  // The address came through the server's email check; only an odd character in it is escaped.
  const address = to.replace(/[^\w.@+-]/g, encodeURIComponent);
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
