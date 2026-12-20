// Report a problem: the form that sends what went wrong to the people who
// look after OpenFieldView. The Worker keeps the report and files it as an
// issue on the project's GitHub repository (worker/report.ts), which is
// public, so the form shows exactly what goes there, sends no names, and
// sends a file only when the person checks the box, to a place only the
// site's admin can read.
//
// It is plain DOM, so the map page and the app shell both use it.

import './report.css';
import { fileFacts, issueLink, MAX_REPORT_FILE, pageName, sizeWords, withoutName, type ReportKind } from './reportfacts';
import { SOURCE } from './toolspec';

export interface ReportContext {
  kind: ReportKind;
  /** What the app said, as the person saw it. */
  seen?: string;
  /** The file it happened with. Its name stays out of the public report. */
  file?: { name: string; size: number; blob: () => Blob | Promise<Blob> };
  /** More for the report, each a label and a value. Nothing here may name the job or the person. */
  facts?: [string, string][];
}

interface SessionInfo {
  user: unknown;
  turnstileSiteKey: string | null;
  reportsPaused?: boolean;
}

type Child = Node | string | false | null | undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: className, ...rest } = props;
  if (className) node.className = className;
  Object.assign(node, rest);
  for (const child of children) if (child) node.append(child);
  return node;
}

/** The start of a file, to tell what kind it is. */
async function headOf(file: NonNullable<ReportContext['file']>): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await (await file.blob()).slice(0, 16).arrayBuffer());
  } catch {
    return undefined;
  }
}

/** Open the form. `context` is what the page knows about what went wrong. */
export async function openReport(context: ReportContext = { kind: 'other' }): Promise<void> {
  document.querySelector('dialog.report')?.remove();
  const seen = context.seen ? withoutName(context.seen, context.file?.name).slice(0, 1000) : '';
  const facts: [string, string][] = [];
  if (context.file) facts.push(['File', fileFacts(context.file.name, context.file.size, await headOf(context.file))]);
  facts.push(...(context.facts ?? []));
  facts.push(['Where', pageName(location.pathname)], ['Browser', navigator.userAgent.slice(0, 200)], ['Screen', `${window.innerWidth} x ${window.innerHeight}`]);

  let session: SessionInfo | undefined;
  try {
    const res = await fetch('/api/session', { credentials: 'same-origin' });
    if (res.ok) session = (await res.json()) as SessionInfo;
  } catch {
    // No connection, or a copy of the app with no server behind it: the form says so below.
  }

  const said = el('textarea', { id: 'report-said', rows: 4, maxLength: 4000, placeholder: seen ? 'What were you trying to do? (optional)' : 'What went wrong, and what did you expect?' });
  const draft = () => ({ kind: context.kind, said: said.value.trim(), seen, facts });
  const own = el('a', { href: issueLink(draft()), target: '_blank', rel: 'noopener' }, 'write it on GitHub yourself');
  const refreshOwn = () => (own.href = issueLink(draft()));
  said.addEventListener('input', refreshOwn);

  const status = el('p', { class: 'report-status' });
  status.setAttribute('role', 'status');
  const send = el('button', { type: 'submit', class: 'report-send' }, 'Send report');
  const cancel = el('button', { type: 'button', class: 'report-cancel' }, 'Cancel');

  const tooBig = !!context.file && context.file.size > MAX_REPORT_FILE;
  const withFile = el('input', { type: 'checkbox', id: 'report-file', disabled: tooBig });
  const fileRow =
    context.file &&
    el(
      'label',
      { class: 'report-check' },
      withFile,
      el(
        'span',
        {},
        el('strong', {}, 'Send the file too'),
        `: ${context.file.name} (${sizeWords(context.file.size)}). `,
        tooBig
          ? `It is over ${sizeWords(MAX_REPORT_FILE)}, too large to send with a report.`
          : 'A problem with a file can rarely be fixed without it. It is kept private for whoever fixes this, and is never put on GitHub.',
      ),
    );

  let token = '';
  let widget: string | undefined;
  const check = el('div', { class: 'report-turnstile' });
  const needsCheck = !!session?.turnstileSiteKey && !session.user;

  const form = el(
    'form',
    { class: 'report-form' },
    el('h2', {}, 'Report a problem'),
    el(
      'p',
      {},
      'This goes to the people who look after OpenFieldView. It is posted as a ',
      el('a', { href: `${SOURCE.repository}/issues`, target: '_blank', rel: 'noopener' }, 'public issue on GitHub'),
      ' so it can be followed and fixed. Leave out names, addresses and anything private.',
    ),
    seen && el('div', { class: 'report-seen' }, el('span', {}, 'The app said'), el('p', {}, seen)),
    el('label', { htmlFor: 'report-said', class: 'report-label' }, seen ? 'Anything to add?' : 'What happened?'),
    said,
    fileRow,
    el(
      'details',
      { class: 'report-facts' },
      el('summary', {}, 'What else is sent'),
      el('dl', {}, ...facts.flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value)])),
      el('p', {}, "Not your name, your email, the file's name or the field book's address."),
    ),
    needsCheck && check,
    status,
    el('div', { class: 'report-actions' }, cancel, send),
    el('p', { class: 'report-own' }, 'Have a GitHub account? You can ', own, ' instead.'),
  );
  const dialog = el('dialog', { class: 'report' }, form);
  dialog.setAttribute('aria-label', 'Report a problem');

  const close = () => {
    dialog.close();
    dialog.remove();
  };
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', () => dialog.remove());
  // A click on the dimmed page behind the form closes it; one inside the form doesn't.
  dialog.addEventListener('click', (e) => e.target === dialog && close());

  const say = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };

  /** What takes the form's place once there is nothing more to fill in. */
  const finish = (...lines: Child[]) => {
    const done = el('button', { type: 'button', class: 'report-send' }, 'Close');
    done.addEventListener('click', close);
    form.replaceChildren(el('h2', {}, 'Report a problem'), ...lines.filter((line): line is Node | string => !!line), el('div', { class: 'report-actions' }, done));
    done.focus();
  };

  if (!session || session.reportsPaused) {
    // No server to take it, or the admin has switched reports off: GitHub itself still takes one.
    form.replaceChildren(
      el('h2', {}, 'Report a problem'),
      el('p', {}, session ? 'Reports from the app are switched off just now.' : "This copy of OpenFieldView can't take reports just now."),
      el('p', {}, 'You can still tell the people who look after it: ', own, '. It needs a free GitHub account.'),
      seen ? el('div', { class: 'report-seen' }, el('span', {}, 'The app said'), el('p', {}, seen)) : '',
      el('div', { class: 'report-actions' }, cancel),
    );
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!said.value.trim() && !seen) {
      say('Say what went wrong, in a few words.', true);
      said.focus();
      return;
    }
    if (needsCheck && !token) {
      say("Wait for the check that you're not a robot, just above, then send.", true);
      return;
    }
    send.disabled = true;
    say('Sending…');
    const sending = withFile.checked && context.file && !tooBig ? context.file : undefined;
    let made: { id: number; issue: { number: number; url: string } | null; upload?: string };
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft(), file: sending ? { name: sending.name, size: sending.size } : undefined, turnstile: token || undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`);
      made = data as typeof made;
    } catch (err) {
      say(err instanceof TypeError ? "Couldn't reach OpenFieldView. Check your connection and try again." : (err as Error).message, true);
      send.disabled = false;
      // A check works once.
      token = '';
      if (widget !== undefined) window.turnstile?.reset(widget);
      return;
    }

    let fileNote = '';
    if (sending && made.upload) {
      say('Sending the file…');
      try {
        await sendFile(made.id, made.upload, await sending.blob(), (fraction) => say(`Sending the file… ${Math.round(fraction * 100)}%`));
        fileNote = 'The file was sent too, and is kept private.';
      } catch (err) {
        fileNote = `The file didn't get through, though: ${(err as Error).message}`;
      }
    }
    finish(
      el('p', { class: 'report-thanks' }, 'Thank you. Your report was sent.'),
      made.issue
        ? el('p', {}, `It is issue ${made.issue.number} on GitHub, where you can `, el('a', { href: made.issue.url, target: '_blank', rel: 'noopener' }, 'follow what happens to it'), '.')
        : el('p', {}, 'It is saved for the people who look after OpenFieldView.'),
      fileNote && el('p', {}, fileNote),
    );
  });

  document.body.append(dialog);
  dialog.showModal();
  if (session && !session.reportsPaused) said.focus();
  if (needsCheck && session?.turnstileSiteKey) {
    const siteKey = session.turnstileSiteKey;
    const show = () => {
      if (!dialog.isConnected || !window.turnstile || widget !== undefined) return;
      widget = window.turnstile.render(check, { sitekey: siteKey, callback: (t) => (token = t), 'expired-callback': () => (token = ''), theme: 'auto' });
    };
    if (window.turnstile) show();
    else {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = show;
      document.head.append(script);
    }
  }
}

/** Send a report's file. XMLHttpRequest, because fetch can't say how much has gone. */
function sendFile(id: number, key: string, bytes: Blob, progress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/reports/${id}/file?key=${encodeURIComponent(key)}`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
    xhr.onerror = () => reject(new Error('the connection dropped.'));
    xhr.onload = () => {
      const data = (xhr.response ?? {}) as Record<string, unknown>;
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(typeof data.error === 'string' ? data.error : `the server answered ${xhr.status}.`));
    };
    xhr.send(bytes);
  });
}

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: { sitekey: string; callback: (token: string) => void; 'expired-callback'?: () => void; theme?: string }) => string;
      reset: (id?: string) => void;
    };
  }
}
