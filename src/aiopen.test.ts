// The button that opens a field book in Claude: what its link carries, where it opens, and what the person is told.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { afterOpening, ASSISTANTS, bookMessage, launch, LINK_MESSAGE_MOST, nextWhere, onComputer, rememberWhere, setupLine } from './aiopen';

const BOOK = { link: 'https://openfieldview.org/b/k3x9wq', name: '12-345 Main St', origin: 'https://openfieldview.org' };
const [claude] = ASSISTANTS;
const INSTALL = 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=OpenFieldView&connectorUrl=https%3A%2F%2Fopenfieldview.org%2Fmcp';

const WINDOWS_CHROME = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36', maxTouchPoints: 0 };
const MAC_SAFARI = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', maxTouchPoints: 0 };
const IPAD = { ...MAC_SAFARI, maxTouchPoints: 5 };
const WINDOWS_FIREFOX = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', maxTouchPoints: 0 };
const TSC710 = { userAgent: 'Mozilla/5.0 (Linux; Android 14; TSC710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36', maxTouchPoints: 10 };
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', maxTouchPoints: 5 };

/** A stand-in for the browser's storage, so where the chat opened can be remembered in a test. */
function fakeStorage() {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
}

describe('opening a field book in an assistant', () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = fakeStorage();
  });
  afterEach(() => {
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
  });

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

  it('on the web, uses the connector for the map in the chat, or reads the page and offers the one-press setup', () => {
    const text = bookMessage(BOOK, 'web');
    expect(text).toContain('“12-345 Main St”: https://openfieldview.org/b/k3x9wq');
    expect(text).toContain('If you have the OpenFieldView connector');
    expect(text).toContain('read the page at that address');
    expect(text).toContain(INSTALL);
    expect(text).not.toContain('openfieldview.help()');
    expect(text).not.toContain('AI key');
    expect(text).not.toContain('password');
  });

  it("in the desktop app's Cowork, opens the book in Claude's browser beside the chat, then the connector, then the page", () => {
    const text = bookMessage(BOOK, 'app');
    const browser = text.indexOf('in your browser, beside our chat');
    const connector = text.indexOf('OpenFieldView connector');
    const page = text.indexOf('read the page at that address');
    expect(browser).toBeGreaterThan(0);
    expect(connector).toBeGreaterThan(browser);
    expect(page).toBeGreaterThan(connector);
    expect(text).toContain('openfieldview.help()');
    // Where there is neither a browser nor the connector, the setup for the map is offered there too.
    expect(text).toContain(INSTALL);
  });

  it('gives the password and the key only when whoever shares has them, with the rule beside the key', () => {
    const text = bookMessage({ ...BOOK, password: 'crew', key: 'ofv_k3x9wq_abc' });
    expect(text).toContain('Its view password is: crew');
    expect(text).toContain('AI key: ofv_k3x9wq_abc');
    expect(text).toContain('never change the survey data');
    expect(bookMessage({ ...BOOK, key: 'ofv_k3x9wq_abc' }, 'app')).toContain('openfieldview.connector()');
  });

  it('keeps every message within what a link carries, even with the setup link and a key', () => {
    for (const where of ['app', 'web'] as const) {
      const text = bookMessage({ ...BOOK, name: 'A'.repeat(120), password: 'a long view password', key: `ofv_k3x9wq_${'x'.repeat(40)}` }, where);
      expect(text.length, where).toBeLessThanOrEqual(LINK_MESSAGE_MOST);
    }
  });

  it('puts the message in the link, and never a message too long for a link', () => {
    const text = bookMessage(BOOK);
    expect(claude.open(text).startsWith('https://claude.ai/new?q=')).toBe(true);
    expect(decodeURIComponent(claude.open(text).split('?q=')[1])).toBe(text);
    expect(claude.open('x'.repeat(LINK_MESSAGE_MOST + 1))).toBe('https://claude.ai/new');
    // The desktop app's Cowork, which has Claude's browser, as Anthropic documents the link.
    expect(claude.openApp(text).startsWith('claude://cowork/new?q=')).toBe(true);
    expect(decodeURIComponent(claude.openApp(text).split('?q=')[1])).toBe(text);
    expect(claude.openApp('x'.repeat(LINK_MESSAGE_MOST + 1))).toBe('claude://cowork/new');
  });

  it("links to Claude's own Add connector box with OpenFieldView filled in", () => {
    expect(claude.connect('https://openfieldview.org/mcp')).toBe(INSTALL);
  });

  it('knows a computer from a phone, a tablet and the data collector', () => {
    expect(onComputer(WINDOWS_CHROME)).toBe(true);
    expect(onComputer(MAC_SAFARI)).toBe(true);
    expect(onComputer(WINDOWS_FIREFOX)).toBe(true);
    expect(onComputer(IPAD)).toBe(false);
    expect(onComputer(TSC710)).toBe(false);
    expect(onComputer(IPHONE)).toBe(false);
  });

  it('opens a chat on the web, and the desktop app only where the person chose it on a computer', () => {
    const messages = { app: bookMessage(BOOK, 'app'), web: bookMessage(BOOK, 'web') };
    expect(nextWhere(claude, WINDOWS_CHROME)).toBe('web');
    const web = launch(claude, messages, nextWhere(claude, WINDOWS_CHROME));
    expect(web.href.startsWith('https://claude.ai/new?q=')).toBe(true);
    expect(web.newTab).toBe(true);
    expect(web.message).toBe(messages.web);

    rememberWhere(claude, 'app');
    expect(nextWhere(claude, WINDOWS_CHROME)).toBe('app');
    expect(nextWhere(claude, MAC_SAFARI)).toBe('app');
    const app = launch(claude, messages, nextWhere(claude, WINDOWS_CHROME));
    expect(app.href.startsWith('claude://cowork/new?q=')).toBe(true);
    // The app's link opens no tab.
    expect(app.newTab).toBe(false);
    expect(app.message).toBe(messages.app);
    // A phone and the data collector always open the web link, which a phone's Claude app takes.
    expect(nextWhere(claude, IPHONE)).toBe('web');
    expect(nextWhere(claude, TSC710)).toBe('web');
  });

  it('says where it opens under the button, with the setup for the map and a switch on a computer', () => {
    const first = setupLine(claude, BOOK.origin, false, WINDOWS_CHROME);
    expect(first).toContain('First time?');
    expect(first).toContain(INSTALL.replace(/&/g, '&amp;'));
    expect(first).toContain('data-ai-where="app"');
    rememberWhere(claude, 'app');
    const app = setupLine(claude, BOOK.origin, false, WINDOWS_CHROME);
    expect(app).toContain('Opens in Cowork');
    expect(app).toContain('data-ai-where="web"');
    expect(app).not.toContain('data-ai-connect');
    // No app to switch to on a phone, only the setup.
    const phone = setupLine(claude, BOOK.origin, false, IPHONE);
    expect(phone).not.toContain('data-ai-where');
    expect(phone).toContain('First time?');
    expect(setupLine(claude, BOOK.origin, true, IPHONE)).toContain('press <strong>Add</strong>');
  });

  it('tells the person what to do once the assistant is open', () => {
    const text = bookMessage(BOOK);
    expect(afterOpening(claude, true, text)).toBe("Claude opens with the message ready: press Send. It's copied too, in case the box is empty.");
    expect(afterOpening(claude, false, text)).toBe('Claude opens with the message ready: press Send.');
    expect(afterOpening(claude, false, text, 'app')).toBe('Claude opens in Cowork with the message ready: press Send.');
    // A message left out of the link has to be pasted.
    const long = 'x'.repeat(LINK_MESSAGE_MOST + 1);
    expect(afterOpening(claude, true, long)).toBe('Message copied. Paste it into Claude and press Send.');
    expect(afterOpening(claude, false, long)).toContain("couldn't be copied");
  });
});
