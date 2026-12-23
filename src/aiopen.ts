// One press from a field book into Claude: the message that introduces the
// book, where the chat opens, and the one-time setup that lets Claude show the
// book's map in the chat.
//
// Where it opens. By default, a new chat on claude.ai with the message typed
// in (?q=); a phone hands that link to Claude's own app. Once OpenFieldView
// is added to Claude, the book's map shows in the chat, on every plan. On a
// computer, the line under the button switches it to the Claude desktop app's
// Cowork (claude://cowork/new, support.claude.com "Open Claude Desktop with a
// link"), which has Claude's own browser: once the person presses Send,
// Claude opens the field book there, beside the chat, and works the map with
// the page's own tools (src/agent.ts). Cowork needs a paid plan, and a page
// can't tell whether a computer has the app, so that is the person's choice,
// remembered on the device. Chat in the app has no browser, and Code links
// are ignored on Windows and ask for a project folder, so neither is offered.
//
// Claude never sends a message from a link: the person reads it and presses
// Send. No link opens the browser either; Claude opens it for the message.
// The message is copied as well, for a chat that opens empty.
//
// The setup is Claude's own install link for a connector that isn't in its
// directory (claude.com/docs/connectors/building/directory-vs-custom): it
// opens Claude's Add custom connector box with OpenFieldView's name and
// address filled in, and the person presses Add. Nothing is added until they
// do. The message works without it: Claude reads the book's page instead and
// hands the person the same link for the map.
//
// The button carries Claude's own app icon, a small copy of the file its maker
// serves (public/ai/claude.png, claude.ai's apple-touch-icon, fetched 21
// December 2026), made smaller and nothing else. It is Anthropic's trademark,
// shown only to say which app the button opens; NOTICE says so.
//
// Nothing is imported here: the map page and the app shell both use it.

/** Where a chat opens: Cowork in the assistant's desktop app, beside its browser, or a chat on its website (on a phone, its phone app). */
export type Where = 'app' | 'web';

export interface Assistant {
  id: 'claude';
  name: string;
  /** Who makes it, for the button's tooltip. */
  maker: string;
  /** The app's own icon, for its button: a file this site serves itself. */
  icon: string;
  /** A new chat on the website, with the message in the link when it fits in one. */
  open(message: string): string;
  /** A new task in the desktop app's Cowork, which has its browser, with the message. */
  openApp(message: string): string;
  /** What that part of the desktop app is called. */
  appMode: string;
  /** The one-time setup: the app's own box for adding a connector, with OpenFieldView's name and address filled in. */
  connect(connector: string): string;
}

/** The name the connector goes by in the assistant's list. */
export const CONNECTOR_NAME = 'OpenFieldView';

/** The connector's address on a site. */
export const connectorOf = (origin: string) => `${origin}/mcp`;

/** Mobile browsers and QR scanners cut long links; a message past this is copied only. */
export const LINK_MESSAGE_MOST = 1800;

const withMessage = (base: string, message: string) => (message.length > LINK_MESSAGE_MOST ? base.replace(/\?q=$/, '') : base + encodeURIComponent(message));

/** The assistants with a button, on Share, on the AI tab and on Draft a plan. */
export const ASSISTANTS: Assistant[] = [
  {
    id: 'claude',
    name: 'Claude',
    maker: 'Anthropic',
    icon: '/ai/claude.png',
    open: (m) => withMessage('https://claude.ai/new?q=', m),
    openApp: (m) => withMessage('claude://cowork/new?q=', m),
    appMode: 'Cowork',
    connect: (c) => `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(CONNECTOR_NAME)}&connectorUrl=${encodeURIComponent(c)}`,
  },
];

// ------------------------------------------------------------------ where the chat opens

const WHERE = 'openfieldview.opensIn.';

/** Where the chat opened last time on this device, or where the person said to open it. */
export function opensIn(a: Assistant): Where | undefined {
  try {
    const got = localStorage.getItem(WHERE + a.id);
    return got === 'app' || got === 'web' ? got : undefined;
  } catch {
    return undefined;
  }
}

export function rememberWhere(a: Assistant, where: Where): void {
  try {
    localStorage.setItem(WHERE + a.id, where);
  } catch {
    // Private browsing with no storage: the next press asks the same way again.
  }
}

interface Nav {
  userAgent: string;
  maxTouchPoints?: number;
}

/** A Windows, Mac or Linux computer: where Claude has a desktop app. Not a phone, a tablet, the data collector or a Chromebook. */
export function onComputer(nav: Nav = navigator): boolean {
  const ua = nav.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|CrOS/i.test(ua)) return false;
  // An iPad asks for the desktop site as a Mac does, but it has a touch screen.
  if (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return false;
  return /Windows|Macintosh|Linux|X11/.test(ua);
}

/** Where the next press goes: the desktop app only on a computer where the person chose it. */
export function nextWhere(a: Assistant, nav: Nav = navigator): Where {
  return onComputer(nav) && opensIn(a) === 'app' ? 'app' : 'web';
}

export interface Launch {
  href: string;
  /** A new tab for the website. The desktop app's link opens no tab. */
  newTab: boolean;
  where: Where;
  /** The message the chat opens with, for copying on the press. */
  message: string;
}

/** The button's link, with the message for wherever it opens. `messages` gives one for the app (the browser beside the chat) and one for the website. */
export function launch(a: Assistant, messages: Record<Where, string>, where: Where = nextWhere(a)): Launch {
  if (where === 'app') return { href: a.openApp(messages.app), newTab: false, where, message: messages.app };
  return { href: a.open(messages.web), newTab: true, where, message: messages.web };
}

// ------------------------------------------------------------------ the message

export interface BookIntro {
  /** The book's address. */
  link: string;
  name: string;
  /** Its view password, when it has one and whoever is sharing knows it. */
  password?: string | null;
  /** The book's AI key: the assistant may add AI layers. Only its owner has one to give. */
  key?: string;
  /** The site, for the connector's address. */
  origin: string;
}

/** The ways Claude can reach the book, best first for where the chat is. Shared by the book's message and Draft with AI's. */
export function waysIn(where: Where, origin: string, a: Assistant = ASSISTANTS[0]): string {
  const connector = `the ${CONNECTOR_NAME} connector`;
  const offer = `end with one line telling me I can have the map right here in the chat by adding ${CONNECTOR_NAME} to ${a.name} once, free, at ${a.connect(connectorOf(origin))}`;
  if (where === 'app')
    return `Open that address in your browser, beside our chat, so we both see the map. The page has tools for you: run openfieldview.help() in it. If you can't open a browser here, use ${connector} instead, so the map shows in the chat. If you have neither, read the page at that address (it lists what the book holds, and links you can open to ask it more), and ${offer}`;
  return `If you have ${connector}, open the book with it, so its map shows here in the chat. If you don't, read the page at that address instead: it lists what the book holds, and links you can open to ask it more. Then ${offer}`;
}

/**
 * What the person sends the assistant: the book's address, how to reach it
 * from where the chat is (the browser beside the chat in the desktop app; the
 * connector on the web; the page's text when there is neither), and with a
 * key, the rule about what it may add.
 */
export function bookMessage(b: BookIntro, where: Where = 'web', a: Assistant = ASSISTANTS[0]): string {
  const lines = [
    `Open my OpenFieldView field book “${b.name}”: ${b.link}`,
    ...(b.password ? [`Its view password is: ${b.password}`] : []),
    waysIn(where, b.origin, a),
  ];
  if (b.key) {
    lines.push(
      `You may add AI layers to this field book with its AI key: ${b.key}`,
      `The rule: never change the survey data. Anything you make goes in an AI layer (shapes and notes, an image placed on the ground, or an AI copy of the points with your fixes), with notes on what you did and what you used.${where === 'app' ? ' In the page, openfieldview.connector() runs the tools that add them.' : ''}`,
      'Start by telling me what the book holds, then ask what I want added.',
    );
  } else {
    lines.push('Tell me what the book holds: its days, its files and what was shot.');
  }
  return lines.join('\n\n');
}

/** What to tell the person after the press: the message is in the chat's box, or it is theirs to paste. */
export function afterOpening(a: Assistant, copied: boolean, message: string, where: Where = 'web'): string {
  if (message.length > LINK_MESSAGE_MOST)
    return copied ? `Message copied. Paste it into ${a.name} and press Send.` : `${a.name} is open, but the message couldn't be copied on this device. Copy it below and paste it in.`;
  const opens = where === 'app' ? `${a.name} opens in ${a.appMode}` : `${a.name} opens`;
  return copied ? `${opens} with the message ready: press Send. It's copied too, in case the box is empty.` : `${opens} with the message ready: press Send.`;
}

// ------------------------------------------------------------------ the line under the button

const ADDED = 'openfieldview.connectorAdded.';

/** Whether the person has pressed Add OpenFieldView to the assistant on this device. They may not have pressed Add there: it is only a guess. */
export function addedHere(a: Assistant): boolean {
  try {
    return !!localStorage.getItem(ADDED + a.id);
  } catch {
    return false;
  }
}

export function rememberAdded(a: Assistant): void {
  try {
    localStorage.setItem(ADDED + a.id, new Date().toISOString());
  } catch {
    // Private browsing with no storage: the line stays as it was.
  }
}

/** Where the steps are, with pictures. */
export const SETUP_GUIDE = '/ai#claude';

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** The event the page sends when the person switches where the chat opens, so every button on it changes. */
export const WHERE_CHANGED = 'openfieldview:opens-in';

/**
 * The line under an Open in Claude button: the one-time setup for the map in
 * the chat, or right after that press, what to do next; and on a computer,
 * the switch between a chat and the desktop app's Cowork.
 */
export function setupLine(a: Assistant, origin: string, pressed = false, nav: Nav = navigator): string {
  if (pressed) return `In ${a.name}, press <strong>Add</strong>. Then come back here and press <strong>Open in ${a.name}</strong>. <a href="${SETUP_GUIDE}">Show me</a>`;
  const add = (words: string) =>
    `<a data-ai-connect="${a.id}" href="${attr(a.connect(connectorOf(origin)))}" target="_blank" rel="noopener" title="Opens ${a.name}'s Add connector box with ${CONNECTOR_NAME} filled in">${words}</a>`;
  const swap = (to: Where, words: string) => `<button type="button" class="link" data-ai-where="${to}" data-ai-for="${a.id}">${words}</button>`;
  if (nextWhere(a, nav) === 'app') return `Opens in ${a.appMode}, in the ${a.name} app, with the field book in ${a.name}’s browser beside the chat. ${swap('web', `Open a ${a.name} chat instead`)} · <a href="${SETUP_GUIDE}">How</a>`;
  const parts = [addedHere(a) ? `Map not showing in ${a.name}? ${add(`Add ${CONNECTOR_NAME} to ${a.name}`)}.` : `First time? ${add(`Add ${CONNECTOR_NAME} to ${a.name}`)} once, free, and the map opens right in the chat.`];
  if (onComputer(nav)) parts.push(`Have the ${a.name} app? ${swap('app', `Open it in ${a.appMode}`)}, with the field book beside the chat.`);
  return `${parts.join(' ')} <a href="${SETUP_GUIDE}">How</a>`;
}

/** A press on the setup link (the link itself opens the assistant): remember it, and say what to do next where the line was. */
export function setupPressed(link: HTMLElement): void {
  const a = ASSISTANTS.find((x) => x.id === link.dataset.aiConnect);
  if (!a) return;
  rememberAdded(a);
  const line = link.closest<HTMLElement>('[data-ai-setup]');
  if (line) line.innerHTML = setupLine(a, location.origin, true);
}

/** A press on the switch: remember it, and tell the page, which draws its buttons again. */
export function wherePressed(button: HTMLElement): void {
  const a = ASSISTANTS.find((x) => x.id === button.dataset.aiFor);
  const to = button.dataset.aiWhere;
  if (!a || (to !== 'app' && to !== 'web')) return;
  rememberWhere(a, to);
  window.dispatchEvent(new CustomEvent(WHERE_CHANGED));
}
