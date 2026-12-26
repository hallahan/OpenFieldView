import { describe, expect, it } from 'vitest';
import { moreSpaceHref, moreSpaceMail, nearlyFull, roundSize } from './morespace';

const MB = 1024 * 1024;
const account = { email: 'crew@example.com', usedBytes: 86.4 * MB, limitBytes: 100 * MB };

describe('Request more space', () => {
  it('says sizes the way people do', () => {
    expect(roundSize(100 * MB)).toBe('100 MB');
    expect(roundSize(1024 * MB)).toBe('1.00 GB');
    expect(roundSize(2.5 * MB)).toBe('2.5 MB');
  });

  it('offers it from 80% full', () => {
    expect(nearlyFull(79 * MB, 100 * MB)).toBe(false);
    expect(nearlyFull(80 * MB, 100 * MB)).toBe(true);
    expect(nearlyFull(120 * MB, 100 * MB)).toBe(true);
    // No room at all.
    expect(nearlyFull(0, 0)).toBe(true);
  });

  it('writes the email with the account and what it uses', () => {
    const { subject, body } = moreSpaceMail(account, 'openfieldview.org');
    expect(subject).toBe('More space for my OpenFieldView account');
    expect(body).toContain('Could my account on openfieldview.org have more space?');
    expect(body).toContain('Account: crew@example.com\r\nUsing: 86.4 MB of 100 MB');
  });

  it('opens it in a mail app, with spaces as %20 and line breaks kept', () => {
    const href = moreSpaceHref('boss@example.com', account, 'openfieldview.org');
    expect(href.startsWith('mailto:boss@example.com?subject=More%20space%20for%20my%20OpenFieldView%20account&body=')).toBe(true);
    // Mail apps read + as a plus sign, not a space.
    expect(href).not.toContain('+');
    const body = decodeURIComponent(href.split('&body=')[1]);
    expect(body).toBe(moreSpaceMail(account, 'openfieldview.org').body);
  });
});
