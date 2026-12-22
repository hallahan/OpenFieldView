// One click from a field book into Claude: the message that introduces the
// book, and the link that opens a new chat with it.
//
// Claude is the one assistant with a button for now; another is one more
// entry in ASSISTANTS. The connector's address and a field
// book's own link still work in any assistant: the person pastes the message.
//
// Claude fills a new chat's message from the link (the person reads it and
// presses Send). That is as its users report, not a promise from its maker,
// and other apps take nothing from a link, so the message is always copied as
// well: where a chat opens empty, it is pasted.
//
// The button carries Claude's own app icon, a small copy of the file its maker
// serves (public/ai/claude.png, claude.ai's apple-touch-icon, fetched 21
// December 2026), made smaller and nothing else. It is Anthropic's trademark,
// shown only to say which app the button opens; NOTICE says so.
//
// Nothing is imported here: the map page and the app shell both use it.

export interface Assistant {
  id: 'claude';
  name: string;
  /** Who makes it, for the button's tooltip. */
  maker: string;
  /** Where a new chat opens, with the message in the link when it fits in one. */
  open(message: string): string;
  /** The app's own icon, for its button: a file this site serves itself. */
  icon: string;
}

/** Mobile browsers and QR scanners cut long links; a message past this is copied only. */
export const LINK_MESSAGE_MOST = 1800;

const withMessage = (base: string, message: string) => (message.length > LINK_MESSAGE_MOST ? base.replace(/\?q=$/, '') : base + encodeURIComponent(message));

/** The assistants with a button, on Share and on the AI tab. */
export const ASSISTANTS: Assistant[] = [{ id: 'claude', name: 'Claude', maker: 'Anthropic', icon: '/ai/claude.png', open: (m) => withMessage('https://claude.ai/new?q=', m) }];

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

/** What to tell the person after the click: the message is in the chat's box, or it is theirs to paste. */
export function afterOpening(a: Assistant, copied: boolean, message: string): string {
  if (message.length <= LINK_MESSAGE_MOST) return copied ? `${a.name} opens with the message ready: press Send. It's copied too, in case the box is empty.` : `${a.name} opens with the message ready: press Send.`;
  return copied ? `Message copied. Paste it into ${a.name} and press Send.` : `${a.name} is open, but the message couldn't be copied on this device. Copy it below and paste it in.`;
}
