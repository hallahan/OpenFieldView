// The buttons that open a field book in an assistant: what each link carries and what the person is told.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { afterOpening, ASSISTANTS, bookMessage, KNOWN, LINK_MESSAGE_MOST, LINKED, PREFERRED } from './aiopen';

const BOOK = { link: 'https://openfieldview.org/b/k3x9wq', name: '12-345 Main St', origin: 'https://openfieldview.org' };

describe('opening a field book in an assistant', () => {
  it('links three assistants, each one known, the recommended one first', () => {
    expect(LINKED).toHaveLength(3);
    expect(ASSISTANTS.map((a) => a.id)).toEqual(LINKED);
    // The recommended one is the first button.
    expect(LINKED[0]).toBe(PREFERRED);
    expect(new Set(KNOWN.map((a) => a.id)).size).toBe(KNOWN.length);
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

  it('puts the message in the link where the assistant takes one, and never a message too long for a link', () => {
    const text = bookMessage(BOOK);
    const claude = KNOWN.find((a) => a.id === 'claude')!;
    expect(decodeURIComponent(claude.open(text).split('?q=')[1])).toBe(text);
    expect(KNOWN.find((a) => a.id === 'gemini')!.open(text)).toBe('https://gemini.google.com/app');
    const long = 'x'.repeat(LINK_MESSAGE_MOST + 1);
    expect(claude.open(long)).toBe('https://claude.ai/new');
    for (const a of KNOWN) expect(a.open(text)).toMatch(/^https:\/\//);
  });

  it('tells the person what to do once the assistant is open', () => {
    const text = bookMessage(BOOK);
    const [claude, gemini] = [KNOWN.find((a) => a.id === 'claude')!, KNOWN.find((a) => a.id === 'gemini')!];
    expect(afterOpening(claude, true, text)).toContain('press Send');
    expect(afterOpening(gemini, true, text)).toBe('Message copied. Paste it into Gemini and press Send.');
    expect(afterOpening(gemini, false, text)).toContain("couldn't be copied");
    // A message left out of the link has to be pasted, whatever the assistant.
    expect(afterOpening(claude, true, 'x'.repeat(LINK_MESSAGE_MOST + 1))).toBe('Message copied. Paste it into Claude and press Send.');
  });
});
