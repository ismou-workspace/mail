import { entriesOf } from './compose';

export interface Mailto {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
}

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * A `mailto:` address (RFC 6068). Only who, the subject and the text are read: any other field,
 * `attach` first, is ignored. A `+` stays a `+`.
 */
export function parseMailto(url: string): Mailto | null {
  if (!/^mailto:/i.test(url)) return null;
  const [path = '', query = ''] = url.slice('mailto:'.length).split(/\?(.*)/s);
  const found: Mailto = { to: decode(path), cc: '', bcc: '', subject: '', text: '' };
  for (const part of query.split('&')) {
    const [name = '', value = ''] = part.split(/=(.*)/s);
    const text = decode(value);
    const key = name.toLowerCase();
    if (key === 'to' || key === 'cc' || key === 'bcc') {
      found[key] = found[key] ? `${found[key]},${text}` : text;
    } else if (key === 'subject') found.subject = text;
    else if (key === 'body') found.text = text.replaceAll('\r\n', '\n');
  }
  return found;
}

/** What `/compose` opens on: a `mailto:` address, or words shared to the app. */
export function composeOfSearch(params: URLSearchParams): Partial<Mailto> {
  const mailto = parseMailto(params.get('url') ?? '');
  if (mailto) return mailto;
  const shared = params.get('text') ?? '';
  const to = params.get('to') ?? '';
  if (!shared) return { to };
  // An address shared is who to write to.
  const isAddress = entriesOf(shared).length === 1 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(shared);
  return isAddress ? { to: shared } : { to, text: shared };
}
