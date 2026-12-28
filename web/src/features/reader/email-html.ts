export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export interface HtmlOptions {
  /** Remote pictures show (through the mail server); otherwise they are held back. */
  remote: boolean;
  /** Where a picture of the email itself (`cid:`) loads from. */
  inline: (contentId: string) => string | undefined;
  /** Where a remote picture loads from: the mail server's proxy. */
  remoteUrl: (url: string) => string;
  /** The page's origin, where the reader and its link page are. */
  origin: string;
  /** A sender who may be someone else: a link leads to a page that asks before going on. */
  askLinks?: boolean;
}

export interface PreparedHtml {
  /** The document to show in the reader's sandboxed frame. */
  html: string;
  /** Remote pictures held back. */
  blocked: number;
}

/** Where a link of an email may lead; anything else, relative addresses included, is dropped. */
const LINK = /^\s*(https?:|mailto:|tel:|#)/i;

/** The page that asks before following a link of a sender who may be someone else. */
export const OPEN_LINK_PATH = '/open-link';

const REMOVED = 'script, iframe, frame, frameset, object, embed, applet, base, meta, link, form';

/**
 * Our defaults, under the sender's styles, which come after them and win: a sans-serif text of
 * the app's size; margins in line with the reader's head (`--gutter`, which the frame sets);
 * pictures no wider than the panel; long words and addresses wrapping; quotes (an answer's
 * history) set apart by a bar; preformatted text wrapping.
 */
const DEFAULT_STYLE = [
  'body{margin:1.25rem var(--gutter,1rem);font:14px/1.5 system-ui,sans-serif;overflow-wrap:break-word}',
  'img{max-width:100%;height:auto}',
  'blockquote{margin:0;padding-left:1em;border-left:2px solid #d4d4d8;color:#52525b}',
  'pre{white-space:pre-wrap}',
].join('');

/** An address as the policy names it: that path alone, whatever its query. */
function policySource(url: string, origin: string): string {
  const { origin: host, pathname } = new URL(url, origin);
  return `${host}${pathname.replaceAll(';', '%3B').replaceAll(',', '%2C')}`;
}

/**
 * The frame's own rules: what the sender's HTML may load (`sources`, the addresses we wrote
 * into it, and nothing else of the app's: its requests carry the reader's session, whatever
 * names them, styles and attributes included), where its links open, and our few default
 * styles; otherwise the email shows as its own page would.
 */
function head(sources: Iterable<string> = [], styles = ''): string {
  const policy = [
    "default-src 'none'",
    ['img-src data: blob:', ...sources].join(' '),
    "style-src 'unsafe-inline'",
    'font-src data:',
  ].join('; ');
  return [
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<base target="_blank">',
    `<style>${DEFAULT_STYLE}</style>`,
    styles,
  ].join('');
}

/**
 * The sender's HTML made safe to show: no script, frame or form, nothing loaded from elsewhere
 * but its own pictures and, once allowed, remote ones through the mail server; links open in a
 * new tab. The frame showing it is sandboxed too (no script runs there).
 */
export function prepareHtml(source: string, options: HtmlOptions): PreparedHtml {
  const document = new DOMParser().parseFromString(source, 'text/html');
  for (const element of document.querySelectorAll(REMOVED)) element.remove();
  let blocked = 0;
  const sources = new Set<string>();
  const load = (image: Element, url: string) => {
    image.setAttribute('src', url);
    sources.add(policySource(url, options.origin));
  };
  for (const image of document.querySelectorAll('img')) {
    image.removeAttribute('srcset');
    const src = image.getAttribute('src')?.trim() ?? '';
    if (/^cid:/i.test(src)) {
      const url = options.inline(decodeURIComponent(src.slice(4)));
      if (url) load(image, url);
      else image.removeAttribute('src');
    } else if (/^https?:/i.test(src)) {
      if (options.remote) load(image, options.remoteUrl(src));
      else {
        image.removeAttribute('src');
        blocked += 1;
      }
    } else if (!/^data:image\//i.test(src)) {
      image.removeAttribute('src');
    }
  }
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      // Event handlers never run in the sandbox; they go anyway, with `javascript:` addresses
      // and the pings of links.
      if (name.startsWith('on') || name === 'ping') element.removeAttribute(attribute.name);
      else if (
        /^(href|src|action|background|xlink:href)$/.test(name) &&
        /^\s*javascript:/i.test(attribute.value)
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  for (const link of document.querySelectorAll('a, area')) {
    const attribute = link.hasAttribute('href') ? 'href' : 'xlink:href';
    const href = link.getAttribute(attribute);
    if (href === null) continue;
    // A relative address would reach this very app.
    if (!LINK.test(href)) {
      link.removeAttribute(attribute);
      continue;
    }
    if (options.askLinks && !href.trim().startsWith('#')) {
      link.setAttribute(
        attribute,
        `${options.origin}${OPEN_LINK_PATH}?url=${encodeURIComponent(href.trim())}`,
      );
    }
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }
  // Sender CSS may show remote pictures through the proxy only once they are allowed.
  if (options.remote) sources.add(policySource(options.remoteUrl(''), options.origin));
  // The sender's styles in its head, kept after ours.
  const styles = [...document.head.querySelectorAll('style')]
    .map((style) => style.outerHTML)
    .join('');
  return {
    html: `<!doctype html><html><head>${head(sources, styles)}</head><body>${document.body.innerHTML}</body></html>`,
    blocked,
  };
}

/** An email without HTML: its text, as written, wrapping in the frame's width. */
export function textDocument(text: string): string {
  const linked = escapeHtml(text).replace(
    /\bhttps?:\/\/[^\s<>"]+/g,
    (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`,
  );
  return `<!doctype html><html><head>${head()}</head><body><pre style="margin:0;font:inherit">${linked}</pre></body></html>`;
}
