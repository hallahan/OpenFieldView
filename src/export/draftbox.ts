// Draft with AI: the part of the Draft a plan card where an assistant drafts
// the plan. The person says what they want, one press opens Claude with the
// field book, its AI key and their words, and Claude writes the drafting
// (worker/aitools.ts, draft_plan). The card asks every few seconds while it
// is open, and the preview above it redraws when the drafting changes. Each
// item of the drafting is listed with the AI mark; the owner can take one
// off, take the last change back, or remove the drafting.
//
// Where nobody can write to the book (the viewer, a visitor, an assistant at
// work in this browser through the page's tools), a drafting is kept on the
// device: pasted from an assistant's answer, or set by a page tool. Its owner
// can save it into the book.

import type { AiLayer } from '../aigeo';
import { afterOpening, ASSISTANTS, CONNECTOR_NAME, connectorOf, launch, setupLine, setupPressed, wherePressed, WHERE_CHANGED, type Where } from '../aiopen';
import { SPARKLE } from '../ailayers';
import { aiLayerUrl, api } from '../api';
import { esc } from '../util';
import { draftingItems, isEmpty, nextDraftingFile, readDrafting, readDraftingFile, undoDraftingFile, withoutItem, type Drafting, type DraftingFile } from './drafting';

export interface DraftBook {
  id: string;
  name: string;
  owner: boolean;
  link: string;
  password?: string | null;
}

export interface DraftHost {
  /** The field book open, if one is. */
  book(): DraftBook | undefined;
  /** Its AI layers, whatever their day. */
  layers(): AiLayer[];
  /** The owner's newest AI key. */
  key(): string | undefined;
  makeKey(label?: string): Promise<string>;
  /** Ask the server again what the book's AI layers are. */
  refresh(): Promise<void>;
  /** Where a drafting kept on this device belongs: the book, or the file open in the viewer. */
  scope(): string;
  readPref(key: string): string | null;
  writePref(key: string, value: string): void;
  /** How a scale reads, such as 1 in = 40 ft. */
  scaleText(v: number): string;
  /** The drafting in use has changed: draw the preview again. */
  changed(): void;
  /** What the plan has to draft, in a few lines (its codes, its points), for an assistant that can't see it. */
  facts(): string | undefined;
}

/** How often the open card asks whether Claude has changed the drafting. */
const CHECK_EVERY = 5000;

const claude = ASSISTANTS.find((a) => a.id === 'claude')!;

export function initDraftBox(host: DraftHost) {
  const el = document.querySelector<HTMLElement>('#draft-ai');
  /** The book's drafting, as last fetched, and the layer it came from. */
  let fromBook: { layer: AiLayer; file: DraftingFile } | undefined;
  let fetching: string | undefined;
  /** A drafting kept on this device, and who made it. */
  let local: { file: DraftingFile; by: string } | undefined;
  let localScope = '';
  let words = '';
  let note = '';
  let pasting = false;
  let timer: number | undefined;
  let flash = false;
  /** Whether the box was last drawn with the book's AI key (the button differs), undefined until it is drawn. */
  let shownKey: boolean | undefined;

  const prefKey = (what: string) => `draft.${what}.${host.scope()}`;
  const useIt = () => host.readPref(prefKey('use')) !== 'false';

  function loadLocal() {
    const scope = host.scope();
    if (scope === localScope) return;
    localScope = scope;
    try {
      const raw = host.readPref(prefKey('local'));
      const saved = raw ? (JSON.parse(raw) as { file: DraftingFile; by: string }) : undefined;
      local = saved ? { file: readDraftingFile(JSON.stringify(saved.file)), by: saved.by } : undefined;
    } catch {
      local = undefined;
    }
    words = host.readPref(prefKey('words')) ?? '';
  }

  function keepLocal() {
    host.writePref(prefKey('local'), local ? JSON.stringify(local) : '');
  }

  /** The drafting the plan is drawn with: this device's, else the book's, unless switched off. */
  function current(): Drafting | undefined {
    loadLocal();
    if (!useIt()) return undefined;
    const d = local?.file.drafting ?? fromBook?.file.drafting;
    return d && !isEmpty(d) ? d : undefined;
  }

  /** The book's AI layers changed: fetch its drafting if it is new. */
  async function layersChanged() {
    loadLocal();
    const book = host.book();
    // The book's AI key can come after its layers (the owner's list of keys, or a key just made): the button changes with it.
    if (shownKey !== undefined && shownKey !== !!(book?.owner && host.key())) render();
    const layer = book ? host.layers().filter((l) => l.kind === 'drafting' && l.ready).pop() : undefined;
    if (!book || !layer) {
      if (fromBook) {
        fromBook = undefined;
        render();
        host.changed();
      }
      return;
    }
    if (fromBook?.layer.id === layer.id && fromBook.layer.updatedAt === layer.updatedAt) return;
    const version = `${layer.id}@${layer.updatedAt}`;
    if (fetching === version) return;
    fetching = version;
    try {
      const res = await fetch(aiLayerUrl(book.id, layer), { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      const file = readDraftingFile(await res.text());
      const had = !!fromBook;
      fromBook = { layer, file };
      // A change that arrives while the card is open is shown as new.
      flash = had || !!el?.closest('.pop:not([hidden])');
      render();
      host.changed();
    } catch (e) {
      console.warn("The plan's drafting couldn't be fetched", e);
    } finally {
      if (fetching === version) fetching = undefined;
    }
  }

  // ---------------------------------------------------------------- the message

  /**
   * What Claude is sent. In the desktop app (`app`) Claude opens the book's
   * Draft a plan in its browser beside the chat and drafts with the page's
   * own tools, the key saving it in the book: nothing to add to Claude and no
   * JSON to paste. On the web it uses the connector. Without either it
   * answers with the drafting as JSON, the last resort.
   */
  function message(key: string | undefined, where: Where = 'web'): string {
    const book = host.book();
    const want = words.trim() ? `What I want: ${words.trim()}` : 'Ask me how I want it drafted: line weights and types, symbols, labels, notes and leaders, the sheet, scale and turn.';
    const rule = 'The rule: never change the survey data. The drafting only changes how the plan is drawn, and I can take it away.';
    const json = `write the drafting as JSON in one code block (its format: ${location.origin}/ai/drafting.txt) and I'll paste it into Draft a plan`;
    const offer = `end with one line telling me that with ${CONNECTOR_NAME} added to Claude once, free, at ${claude.connect(connectorOf(location.origin))}, you could draft it straight onto the sheet`;
    const lines: string[] = [];
    // The viewer's file is on this device only: no browser elsewhere can open it, so it is the JSON there.
    if (!book) where = 'web';
    if (book) {
      lines.push(`Help me draft the plan of my OpenFieldView field book “${book.name}”: ${book.link}${where === 'app' ? '?plan=1' : ''}`);
      if (book.password) lines.push(`Its view password is: ${book.password}`);
    } else lines.push('Help me draft a survey plan in OpenFieldView.');
    if (key) lines.push(`Its AI key, which lets you write the drafting: ${key}`);
    if (where === 'app') {
      lines.push(
        `Open that address in your browser, beside our chat: it opens on the Draft a plan card, where we both see the sheet. The page has tools for you (run openfieldview.help() in it): call get_drafting, then draft_plan with the drafting${key ? ' and the key, which saves it in the field book' : ''}. ${rule}`,
        `If you can't open a browser here, use the ${CONNECTOR_NAME} connector instead: get_drafting, then draft_plan${key ? ' with the key' : ''}. If you have neither, ${json}.`,
      );
    } else if (key) {
      lines.push(`Use the ${CONNECTOR_NAME} connector (${connectorOf(location.origin)}): call get_drafting to see the plan's drafting and what it has to work with, then draft_plan with the drafting. ${rule}`, `If you don't have the connector, ${json}. Then ${offer}.`);
    } else {
      lines.push(`${json[0].toUpperCase()}${json.slice(1)}.${book ? ` If you have the ${CONNECTOR_NAME} connector (${connectorOf(location.origin)}), get_drafting and list_points tell you the plan's codes and points.` : ''}`);
      const facts = host.facts();
      if (facts) lines.push(facts);
    }
    // With the connector or the page, get_drafting gives the drafting there is; written into the message, it would make the link too long to carry it.
    const now = current();
    if (now && !key && where === 'web') lines.push(`The drafting there is now:\n${JSON.stringify(now)}`);
    lines.push(want, `When you're done, tell me in a few lines what you changed. I'll look at the sheet${where === 'app' ? '' : ' in Draft a plan'} and tell you what to fix.`);
    return lines.join('\n\n');
  }

  const messages = (key: string | undefined): Record<Where, string> => ({ app: message(key, 'app'), web: message(key, 'web') });

  function claudeLink(key: string | undefined): string {
    const go = launch(claude, messages(key));
    return `<a class="ai-open-btn draft-claude" data-draft-claude href="${esc(go.href)}"${go.newTab ? ' target="_blank" rel="noopener"' : ''} title="Open Claude (Anthropic) with this plan and your words">
      <img class="ai-app ai-app-claude" src="${claude.icon}" alt="" width="28" height="28" decoding="async"><span>Draft it with Claude</span></a>`;
  }

  // ---------------------------------------------------------------- the card

  const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function listHtml(): string {
    const which = local ? 'local' : fromBook ? 'book' : undefined;
    if (!which) return '';
    const file = local?.file ?? fromBook!.file;
    const items = draftingItems(file.drafting, host.scaleText);
    const book = host.book();
    const canEdit = which === 'local' || !!book?.owner;
    const by = which === 'local' ? `${esc(local!.by)} · on this device only` : `${esc(fromBook!.layer.madeBy)} · ${time(fromBook!.layer.updatedAt)}`;
    const on = useIt();
    return `<div class="draft-head${flash ? ' fresh' : ''}">
        <span class="ai-name">${SPARKLE}<span>Drafted by ${by}</span></span>
        <label class="check"><input type="checkbox" data-draft-use ${on ? 'checked' : ''} /><span>Use it</span></label>
      </div>
      ${which === 'book' && fromBook!.layer.notes ? `<p class="draft-notes muted">${esc(fromBook!.layer.notes)}</p>` : ''}
      <ul class="draft-items${on ? '' : ' off'}">${items
        .map((i) => `<li data-item="${esc(i.id)}"><span>${esc(i.text)}</span>${canEdit ? `<button type="button" class="icon-btn" data-draft-drop title="Take this off the drafting" aria-label="Take off: ${esc(i.text)}">✕</button>` : ''}</li>`)
        .join('')}</ul>
      <p class="draft-actions">${
        canEdit
          ? `${file.history.length ? `<button type="button" class="link" data-draft-undo>Undo the last change</button>` : ''}<button type="button" class="link danger" data-draft-remove>Remove the drafting</button>`
          : '<span class="muted">Only the field book’s owner can change it.</span>'
      }${which === 'local' && book?.owner ? `<button type="button" class="link" data-draft-save>Save it in the field book</button>` : ''}</p>`;
  }

  function render() {
    if (!el) return;
    loadLocal();
    const book = host.book();
    const key = book?.owner ? host.key() : undefined;
    shownKey = !!key;
    // A drafting can arrive while the person is typing: keep what they typed, where they were typing it.
    const typing = el.contains(document.activeElement) && document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : undefined;
    const at = typing ? { name: typing.hasAttribute('data-draft-paste') ? 'data-draft-paste' : 'data-draft-words', from: typing.selectionStart, to: typing.selectionEnd } : undefined;
    const pasted = el.querySelector<HTMLTextAreaElement>('[data-draft-paste]')?.value ?? '';
    const ask =
      book?.owner && !key
        ? `<button type="button" class="ai-open-btn draft-claude" data-draft-key><img class="ai-app ai-app-claude" src="${claude.icon}" alt="" width="28" height="28" decoding="async"><span>Let Claude draft this plan</span></button>
           <p class="muted">Makes the field book’s AI key, which lets Claude write the drafting. It can’t change the survey data.</p>`
        : `${claudeLink(key)}<p class="muted draft-how">${
            key
              ? 'Opens Claude with your words, this field book and its AI key. Claude writes the drafting; the preview above changes when it’s done.'
              : 'Opens Claude with your words. Claude answers with a drafting to paste in here.'
          }</p>${book ? `<p class="muted ai-setup" data-ai-setup>${setupLine(claude, location.origin)}</p>` : ''}`;
    el.innerHTML = `
      <div class="section-label">${SPARKLE}<span>Draft with AI</span></div>
      ${listHtml()}
      <label class="draft-words"><textarea data-draft-words aria-label="What should Claude do?" rows="3" placeholder="What should Claude change? “Heavier edge of pavement, turn it so the road runs across, a leader to the found monument at 104.”">${esc(words)}</textarea></label>
      ${ask}
      <p class="muted draft-note" role="status" data-draft-note>${esc(note)}</p>
      ${
        pasting
          ? `<div class="draft-paste"><textarea data-draft-paste rows="5" placeholder="Paste Claude’s drafting here: the JSON, or its whole answer."></textarea><p class="row"><button type="button" class="primary" data-draft-apply>Use this drafting</button><button type="button" data-draft-cancel>Cancel</button></p></div>`
          : `<p><button type="button" class="link" data-draft-paste-open>Paste a drafting from an assistant</button></p>`
      }`;
    el.hidden = false;
    const paste = el.querySelector<HTMLTextAreaElement>('[data-draft-paste]');
    if (paste) paste.value = pasted;
    if (at) {
      const t = el.querySelector<HTMLTextAreaElement>(`[${at.name}]`);
      t?.focus();
      t?.setSelectionRange(at.from, at.to);
    }
    if (flash) setTimeout(() => ((flash = false), el.querySelector('.draft-head')?.classList.remove('fresh')), 6000);
  }

  function say(text: string) {
    note = text;
    const n = el?.querySelector('[data-draft-note]');
    if (n) n.textContent = text;
  }

  /** A change to the drafting kept on this device. */
  function setLocal(next: Drafting, by: string) {
    loadLocal();
    local = { file: nextDraftingFile(local?.file ?? readDraftingFile(undefined), next), by };
    keepLocal();
    host.writePref(prefKey('use'), 'true');
    render();
    host.changed();
  }

  /** The owner's change to the book's drafting. */
  async function ownerChange(run: () => Promise<{ layer: AiLayer; file: unknown }>) {
    const book = host.book();
    if (!book) return;
    try {
      const got = await run();
      fromBook = { layer: got.layer, file: readDraftingFile(JSON.stringify(got.file)) };
      render();
      host.changed();
      void host.refresh();
    } catch (e) {
      say((e as Error).message);
    }
  }

  /** The JSON of a drafting in an assistant's answer: a ```json block, or the first { to the last }. */
  function draftingIn(text: string): Drafting {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
    const body = fenced ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('That isn’t a drafting: paste the JSON Claude wrote, between { and }.');
    }
    // An answer may wrap it: {"drafting": {...}}.
    const inner = parsed && typeof parsed === 'object' && 'drafting' in parsed ? (parsed as { drafting: unknown }).drafting : parsed;
    return readDrafting(inner);
  }

  el?.addEventListener('input', (e) => {
    const t = e.target as HTMLTextAreaElement;
    if (!t.matches('[data-draft-words]')) return;
    words = t.value;
    host.writePref(prefKey('words'), words);
    const link = el.querySelector<HTMLAnchorElement>('[data-draft-claude]');
    const book = host.book();
    if (link) link.href = launch(claude, messages(book?.owner ? host.key() : undefined)).href;
  });
  el?.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (!t.matches('[data-draft-use]')) return;
    host.writePref(prefKey('use'), String(t.checked));
    el.querySelector('.draft-items')?.classList.toggle('off', !t.checked);
    host.changed();
  });
  // Where Claude opens was switched, here or elsewhere on the page: the button gets the other link.
  window.addEventListener(WHERE_CHANGED, () => render());
  el?.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button, a');
    if (!t) return;
    const book = host.book();
    if (t.matches('[data-ai-connect]')) return setupPressed(t);
    if (t.matches('[data-ai-where]')) return wherePressed(t);
    if (t.matches('[data-draft-claude]')) {
      const go = launch(claude, messages(book?.owner ? host.key() : undefined));
      let copied = false;
      try {
        // Copied as well, in case the chat opens with an empty box.
        void navigator.clipboard?.writeText(go.message);
        copied = !!navigator.clipboard;
      } catch {
        copied = false;
      }
      say(`${afterOpening(claude, copied, go.message, go.where)}${book?.owner && host.key() ? ' This card shows the drafting when Claude is done.' : ''}`);
      return;
    }
    if (t.matches('[data-draft-key]')) {
      t.setAttribute('disabled', '');
      host.makeKey('Claude, Draft a plan').then(
        () => render(),
        (err: Error) => (t.removeAttribute('disabled'), say(err.message)),
      );
      return;
    }
    if (t.matches('[data-draft-paste-open]')) return ((pasting = true), render(), el?.querySelector<HTMLTextAreaElement>('[data-draft-paste]')?.focus());
    if (t.matches('[data-draft-cancel]')) return ((pasting = false), render());
    if (t.matches('[data-draft-apply]')) {
      const text = el?.querySelector<HTMLTextAreaElement>('[data-draft-paste]')?.value ?? '';
      try {
        const d = draftingIn(text);
        pasting = false;
        note = '';
        setLocal(d, 'an assistant (pasted)');
      } catch (err) {
        say((err as Error).message);
      }
      return;
    }
    const drop = t.matches('[data-draft-drop]') ? t.closest<HTMLElement>('[data-item]')?.dataset.item : undefined;
    if (drop) {
      if (local) setLocal(withoutItem(local.file.drafting, drop), local.by);
      else if (fromBook && book?.owner) void ownerChange(() => api.saveDrafting(book.id, withoutItem(fromBook!.file.drafting, drop)));
      return;
    }
    if (t.matches('[data-draft-undo]')) {
      if (local) {
        const back = undoDraftingFile(local.file);
        if (back) {
          local = { ...local, file: back };
          keepLocal();
          render();
          host.changed();
        }
      } else if (book?.owner) void ownerChange(() => api.undoDrafting(book.id));
      return;
    }
    if (t.matches('[data-draft-remove]')) {
      if (local) {
        local = undefined;
        keepLocal();
        render();
        host.changed();
      } else if (fromBook && book?.owner) {
        const id = fromBook.layer.id;
        api.deleteAiLayer(book.id, id).then(
          () => ((fromBook = undefined), render(), host.changed(), void host.refresh()),
          (err: Error) => say(err.message),
        );
      }
      return;
    }
    if (t.matches('[data-draft-save]') && local && book?.owner) {
      const saving = local;
      void ownerChange(async () => {
        const got = await api.saveDrafting(book.id, saving.file.drafting, saving.by);
        local = undefined;
        keepLocal();
        return got;
      });
    }
  });

  /** While the card is open, ask now and then whether Claude has changed the drafting. */
  function watching(open: boolean) {
    window.clearInterval(timer);
    timer = undefined;
    if (!open || !host.book()) return;
    void host.refresh();
    timer = window.setInterval(() => {
      if (!document.hidden) void host.refresh();
    }, CHECK_EVERY);
  }
  // Coming back from Claude's window is when a new drafting is most likely.
  window.addEventListener('focus', () => {
    if (timer !== undefined) void host.refresh();
  });

  return {
    current,
    layersChanged,
    render,
    watching,
    /** A drafting from an assistant at work in this browser (the page's tools). */
    setLocal,
    /** An assistant at work in this browser saved the drafting into the book with its AI key: show the book's, not one kept here. */
    async savedInBook() {
      loadLocal();
      local = undefined;
      keepLocal();
      host.writePref(prefKey('use'), 'true');
      await host.refresh();
      render();
      host.changed();
    },
    /** The drafting there is, wherever it is kept, whether or not it is switched on. */
    stored: (): { drafting: Drafting; where: 'device' | 'book'; by: string; undo: number } | undefined => {
      loadLocal();
      if (local) return { drafting: local.file.drafting, where: 'device', by: local.by, undo: local.file.history.length };
      if (fromBook) return { drafting: fromBook.file.drafting, where: 'book', by: fromBook.layer.madeBy, undo: fromBook.file.history.length };
      return undefined;
    },
  };
}
