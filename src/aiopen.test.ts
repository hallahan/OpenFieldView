// The button that opens a field book in Claude: what its link carries and what the person is told.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { afterOpening, ASSISTANTS, bookMessage, LINK_MESSAGE_MOST } from './aiopen';

const BOOK = { link: 'https://openfieldview.org/b/k3x9wq', name: '12-345 Main St', origin: 'https://openfieldview.org' };

describe('opening a field book in an assistant', () => {
  it('has one button for now: Claude', () => {
    expect(ASSISTANTS.map((a) => a.id)).toEqual(['claude']);
  });

  it("puts each app's own icon on its button, from a file the site serves itself", () => {
    for (const a of ASSISTANTS) {
      expect(a.icon, a.id).toBe(`/ai/${a.id}.png`);
      // The site's own copy: nothing is fetched from the app's maker when Share opens.
      expect(existsSync(resolve(__dirname, '../public', a.icon!.slice(1))), a.icon).toBe(true);
    }
  });

  it('introduces the book, and says to read the page when there is no connector', () => {
    const text = bookMessage(BOOK);
    expect(text).toContain('“12-345 Main St”: https://openfieldview.org/b/k3x9wq');
    expect(text).toContain('https://openfieldview.org/mcp');
    expect(text).toContain('read the page at that address');
    expect(text).not.toContain('AI key');
    expect(text).not.toContain('password');
  });

  it('gives the password and the key only when whoever shares has them, with the rule beside the key', () => {
    const text = bookMessage({ ...BOOK, password: 'crew', key: 'ofv_k3x9wq_abc' });
    expect(text).toContain('Its view password is: crew');
    expect(text).toContain('AI key: ofv_k3x9wq_abc');
    expect(text).toContain('never change the survey data');
  });

  it('puts the message in the link, and never a message too long for a link', () => {
    const text = bookMessage(BOOK);
    const [claude] = ASSISTANTS;
    expect(claude.open(text).startsWith('https://claude.ai/new?q=')).toBe(true);
    expect(decodeURIComponent(claude.open(text).split('?q=')[1])).toBe(text);
    expect(claude.open('x'.repeat(LINK_MESSAGE_MOST + 1))).toBe('https://claude.ai/new');
  });

  it('tells the person what to do once the assistant is open', () => {
    const text = bookMessage(BOOK);
    const [claude] = ASSISTANTS;
    expect(afterOpening(claude, true, text)).toBe("Claude opens with the message ready: press Send. It's copied too, in case the box is empty.");
    expect(afterOpening(claude, false, text)).toBe('Claude opens with the message ready: press Send.');
    // A message left out of the link has to be pasted.
    const long = 'x'.repeat(LINK_MESSAGE_MOST + 1);
    expect(afterOpening(claude, true, long)).toBe('Message copied. Paste it into Claude and press Send.');
    expect(afterOpening(claude, false, long)).toContain("couldn't be copied");
  });
});
