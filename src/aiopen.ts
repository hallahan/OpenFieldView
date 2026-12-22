// One click from a field book into an AI assistant: the message that
// introduces the book, and where each assistant takes one.
//
// Claude and ChatGPT fill a new chat's message box from the link (the person
// reads it and presses Send). Gemini takes nothing from a link, and Copilot's
// isn't documented, so the message is always copied as well: where the chat
// opens empty, it is pasted. Checked December 2026; none of these links is a
// promise from its maker, so the copy is what makes the button safe to keep.
//
// Nothing is imported here: the map page and the app shell both use it.

export interface Assistant {
  id: 'claude' | 'chatgpt' | 'gemini' | 'copilot';
  name: string;
  /** Who makes it, for the button's tooltip. */
  maker: string;
  /** Where a new chat opens, with the message when the app takes one from a link. */
  open(message: string): string;
  /** The link fills the message box: 'yes', 'no' (paste it), or 'maybe' (not documented, so say to paste if it's empty). */
  fills: 'yes' | 'no' | 'maybe';
}

/** Mobile browsers and QR scanners cut long links; a message past this is copied only. */
export const LINK_MESSAGE_MOST = 1800;

const withMessage = (base: string, message: string) => (message.length > LINK_MESSAGE_MOST ? base.replace(/\?q=$/, '') : base + encodeURIComponent(message));

export const ASSISTANTS: Assistant[] = [
  { id: 'claude', name: 'Claude', maker: 'Anthropic', fills: 'yes', open: (m) => withMessage('https://claude.ai/new?q=', m) },
  { id: 'chatgpt', name: 'ChatGPT', maker: 'OpenAI', fills: 'yes', open: (m) => withMessage('https://chatgpt.com/?q=', m) },
  { id: 'gemini', name: 'Gemini', maker: 'Google', fills: 'no', open: () => 'https://gemini.google.com/app' },
  { id: 'copilot', name: 'Copilot', maker: 'Microsoft', fills: 'maybe', open: (m) => withMessage('https://copilot.microsoft.com/?q=', m) },
];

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
