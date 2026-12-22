// One click from a field book into an AI assistant: the message that
// introduces the book, and where each assistant takes one.
//
// Claude, ChatGPT and Grok fill a new chat's message from the link (the person
// reads it and presses Send). Gemini and Kimi take nothing from a link, and
// Copilot stopped in 2026, so the message is always copied as well: where the
// chat opens empty, it is pasted. Checked 21 December 2026 by opening each
// link signed out (Grok, Gemini, Copilot and Kimi; Claude and ChatGPT turn an
// automated browser away, so theirs are as their users report). None of these
// links is a promise from its maker: the copy is what makes a button safe to keep.
//
// Each button carries its app's own icon, a small copy of the file the app's
// maker serves (public/ai/, fetched 21 December 2026): claude.ai's
// apple-touch-icon, chatgpt.com's favicon and gemini.google.com's favicon.
// They are made smaller and nothing else. They are their makers' trademarks,
// shown only to say which app a button opens; NOTICE says so.
//
// Nothing is imported here: the map page and the app shell both use it.

export interface Assistant {
  id: 'claude' | 'chatgpt' | 'gemini' | 'copilot' | 'grok';
  name: string;
  /** Who makes it, for the button's tooltip. */
  maker: string;
  /** Where a new chat opens, with the message when the app takes one from a link. */
  open(message: string): string;
  /** The link fills the message box: 'yes', 'no' (paste it), or 'maybe' (not documented, so say to paste if it's empty). */
  fills: 'yes' | 'no' | 'maybe';
  /** The app's own icon, for its button. Only the assistants with a button have one. */
  icon?: string;
}

/** Mobile browsers and QR scanners cut long links; a message past this is copied only. */
export const LINK_MESSAGE_MOST = 1800;

const withMessage = (base: string, message: string) => (message.length > LINK_MESSAGE_MOST ? base.replace(/\?q=$/, '') : base + encodeURIComponent(message));

/** Every assistant a button could open, and what its link does with the message. */
export const KNOWN: Assistant[] = [
  { id: 'claude', name: 'Claude', maker: 'Anthropic', fills: 'yes', icon: '/ai/claude.png', open: (m) => withMessage('https://claude.ai/new?q=', m) },
  { id: 'chatgpt', name: 'ChatGPT', maker: 'OpenAI', fills: 'yes', icon: '/ai/chatgpt.png', open: (m) => withMessage('https://chatgpt.com/?q=', m) },
  { id: 'gemini', name: 'Gemini', maker: 'Google', fills: 'no', icon: '/ai/gemini.png', open: () => 'https://gemini.google.com/app' },
  // Asks "Send this message?" first, and works signed out.
  { id: 'grok', name: 'Grok', maker: 'xAI', fills: 'yes', open: (m) => withMessage('https://grok.com/?q=', m) },
  // Signed out it opens a sign-in page; Microsoft stopped filling the box from a link in 2026.
  { id: 'copilot', name: 'Copilot', maker: 'Microsoft', fills: 'no', open: () => 'https://copilot.microsoft.com/' },
];

/**
 * The three with a button, on Share and on the AI tab: the ones OpenFieldView
 * is tried with and its manual covers. The others still work through the
 * connector's address, or by pasting a field book's link.
 */
export const LINKED: Assistant['id'][] = ['claude', 'chatgpt', 'gemini'];
export const ASSISTANTS: Assistant[] = LINKED.map((id) => KNOWN.find((a) => a.id === id)!);
/**
 * The one shown first and filled, with "Recommended" on its button. Its link
 * fills the message in, it takes the connector on every plan, the free one
 * included, and it is among the apps that show a connector's window in the chat.
 */
export const PREFERRED: Assistant['id'] = 'claude';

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

/**
 * What the person sends the assistant: the book's address, how to read it
 * (the connector when the assistant has it, the page itself when it
 * doesn't), and with a key, the rule about what it may add.
 */
export function bookMessage(b: BookIntro): string {
  const lines = [
    `Open my OpenFieldView field book “${b.name}”: ${b.link}`,
    ...(b.password ? [`Its view password is: ${b.password}`] : []),
    `If you have the OpenFieldView connector (${b.origin}/mcp), use it to open the book and show me its map. If not, read the page at that address: it lists what the book holds, and links you can open to ask it more.`,
  ];
  if (b.key) {
    lines.push(
      `You may add AI layers to this field book with its AI key: ${b.key}`,
      'The rule: never change the survey data. Anything you make goes in an AI layer (shapes and notes, an image placed on the ground, or an AI copy of the points with your fixes), with notes on what you did and what you used.',
      'Start by telling me what the book holds, then ask what I want added.',
    );
  } else {
    lines.push('Tell me what the book holds: its days, its files and what was shot.');
  }
  return lines.join('\n\n');
}

/** What to tell the person after the click, by what the assistant's link does. */
export function afterOpening(a: Assistant, copied: boolean, message: string): string {
  const long = message.length > LINK_MESSAGE_MOST;
  if (a.fills === 'yes' && !long) return copied ? `${a.name} opens with the message ready: press Send. It's copied too, in case the box is empty.` : `${a.name} opens with the message ready: press Send.`;
  if (!copied) return `${a.name} is open, but the message couldn't be copied on this device. Copy it below and paste it in.`;
  return a.fills === 'maybe' && !long ? `Message copied. If ${a.name} opens with an empty box, paste it in and press Send.` : `Message copied. Paste it into ${a.name} and press Send.`;
}
