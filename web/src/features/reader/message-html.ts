import { escapeHtml } from '../composer/compose';

export interface HtmlOptions {
  /** Remote pictures show (through the mail server); otherwise they are held back. */
  remote: boolean;
  /** Where a picture of the message itself (`cid:`) loads from. */
  inline: (contentId: string) => string | undefined;
  /** Where a remote picture loads from: the mail server's proxy. */
  remoteUrl: (url: string) => string;
  /** The page's origin: the only one the message may load from. */
  origin: string;
}

export interface PreparedHtml {
  /** The document to show in the reader's sandboxed frame. */
  html: string;
  /** Remote pictures held back. */
  blocked: number;
}

const REMOVED = 'script, iframe, frame, frameset, object, embed, applet, base, meta, link, form';

/** The frame's own rules: what the sender's HTML may load, and how it reads by default. */
function head(origin: string): string {
  const policy = [
    "default-src 'none'",
    `img-src data: blob: ${origin}`,
    "style-src 'unsafe-inline'",
    'font-src data:',
  ].join('; ');
  return [
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<base target="_blank">',
    '<style>html,body{margin:0;padding:0}body{font:14px/1.5 system-ui,sans-serif;color:#1f2329;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{white-space:pre-wrap}blockquote{margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex}</style>',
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
  for (const image of document.querySelectorAll('img')) {
    image.removeAttribute('srcset');
    const src = image.getAttribute('src')?.trim() ?? '';
    if (/^cid:/i.test(src)) {
      const url = options.inline(decodeURIComponent(src.slice(4)));
      if (url) image.setAttribute('src', url);
      else image.removeAttribute('src');
    } else if (/^https?:/i.test(src)) {
      if (options.remote) image.setAttribute('src', options.remoteUrl(src));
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
      // Event handlers never run in the sandbox; they go anyway, with `javascript:` links.
      if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
      if (
        /^(href|src|action|background)$/i.test(attribute.name) &&
        /^\s*javascript:/i.test(attribute.value)
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  for (const link of document.querySelectorAll('a[href]')) {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }
  return {
    html: `<!doctype html><html><head>${head(options.origin)}</head><body>${document.body.innerHTML}</body></html>`,
    blocked,
  };
}

/** A message without HTML: its text, as written. */
export function textDocument(text: string, origin: string): string {
  const linked = escapeHtml(text).replace(
    /\bhttps?:\/\/[^\s<>"]+/g,
    (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`,
  );
  return `<!doctype html><html><head>${head(origin)}</head><body><pre style="font:inherit">${linked}</pre></body></html>`;
}
