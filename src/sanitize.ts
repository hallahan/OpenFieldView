// Cleans description HTML from a KML file before it's shown. KML from
// anywhere can carry scripts, so only plain formatting and tables are kept.

const KEEP = new Set(
  'a b strong i em u s br p div span table thead tbody tfoot tr td th caption colgroup col h1 h2 h3 h4 h5 h6 ul ol li dl dt dd font img hr small big sub sup pre code center blockquote'.split(
    ' ',
  ),
);
/** Removed with everything inside them. */
const DROP = new Set('script style iframe frame frameset object embed applet form input button select textarea link meta base svg math template noscript audio video canvas'.split(' '));
const ATTRS = new Set(['colspan', 'rowspan', 'align', 'valign', 'width', 'border', 'cellpadding', 'cellspacing', 'color', 'href', 'src', 'alt', 'title']);

/**
 * Sanitise HTML. `image` maps an img src to a safe URL (an image bundled in
 * the KMZ) or undefined to drop it: images on the web aren't loaded.
 */
export function sanitizeHtml(html: string, image: (src: string) => string | undefined = () => undefined): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  clean(doc.body, image);
  return doc.body.innerHTML;
}

function clean(el: Element, image: (src: string) => string | undefined) {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 8) {
      node.remove();
      continue;
    }
    if (node.nodeType !== 1) continue;
    const c = node as Element;
    const tag = c.localName;
    if (DROP.has(tag)) {
      c.remove();
      continue;
    }
    clean(c, image);
    if (!KEEP.has(tag)) {
      // Keep the text of anything unknown.
      c.replaceWith(...Array.from(c.childNodes));
      continue;
    }
    for (const a of Array.from(c.attributes)) {
      if (!ATTRS.has(a.name.toLowerCase())) c.removeAttribute(a.name);
    }
    if (tag === 'a') {
      const href = c.getAttribute('href') ?? '';
      if (/^(https?:|mailto:)/i.test(href.trim())) {
        c.setAttribute('target', '_blank');
        c.setAttribute('rel', 'noopener noreferrer');
      } else c.removeAttribute('href');
    } else c.removeAttribute('href');
    if (tag === 'img') {
      const src = image(c.getAttribute('src') ?? '');
      if (src) {
        c.setAttribute('src', src);
        c.removeAttribute('width');
      } else {
        const note = c.ownerDocument.createElement('span');
        note.className = 'muted';
        note.textContent = `[image not included: ${c.getAttribute('src') ?? ''}]`;
        c.replaceWith(note);
      }
    } else c.removeAttribute('src');
  }
}

/** Fill a KML BalloonStyle template: $[name], $[description] and $[field] from ExtendedData. */
export function fillBalloon(template: string, name: string, description: string, data: [string, string][]): string {
  return template.replace(/\$\[([^\]]+)\]/g, (_, key: string) => {
    if (key === 'name') return escapeText(name);
    if (key === 'description') return description;
    if (key === 'geDirections') return '';
    const field = key.replace(/\/displayName$/, '');
    const hit = data.find(([k]) => k === field);
    return hit ? escapeText(key.endsWith('/displayName') ? hit[0] : hit[1]) : '';
  });
}

function escapeText(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
