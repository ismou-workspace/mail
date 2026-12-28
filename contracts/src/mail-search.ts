/*
 * The search a list takes (`EMAIL_LIST_PARAMS.search`): words, and operators in English or in
 * French, both read whatever the interface's language since a link may carry either.
 *
 *   from:ada  à:bob@example.com  subject:invoice  avec:pièce  is:unread  est:suivi
 *   in:inbox  dans:Work/Invoices  after:2026-01-31  avant:31/12/2026  "exact words"  -excluded
 */

/** A search, read: what every part of it asks. Words are matched in any order. */
export interface MailSearch {
  /** Words (or quoted phrases) the email holds anywhere. */
  words: string[];
  /** Words it must not hold (`-word`). */
  excluded: string[];
  from: string[];
  to: string[];
  subject: string[];
  hasAttachment: boolean;
  unread: boolean | undefined;
  flagged: boolean | undefined;
  /** A folder role, a folder's path, or `anywhere`: the trash and the spam too. */
  folder: string | undefined;
  /** Dated on or after that day (`YYYY-MM-DD`, from the start of the day, UTC). */
  after: string | undefined;
  /** Dated before that day (`YYYY-MM-DD`). */
  before: string | undefined;
}

type Locale = 'en' | 'fr';

type Operator = 'from' | 'to' | 'subject' | 'has' | 'is' | 'in' | 'after' | 'before';

const TOKEN = /(-?)(?:(\p{L}+):)?(?:"([^"]*)"|(\S+))/gu;

/** Lower case without accents: how operators and their values are recognized. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const OPERATORS = new Map<string, Operator>(
  Object.entries({
    from: 'from',
    de: 'from',
    to: 'to',
    a: 'to',
    subject: 'subject',
    objet: 'subject',
    has: 'has',
    avec: 'has',
    is: 'is',
    est: 'is',
    in: 'in',
    dans: 'in',
    after: 'after',
    apres: 'after',
    before: 'before',
    avant: 'before',
  } as const),
);

const ATTACHMENT = new Set(['attachment', 'piece', 'pj']);

const STATES = new Map(
  Object.entries({
    unread: 'unread',
    'non-lu': 'unread',
    read: 'read',
    lu: 'read',
    starred: 'flagged',
    flagged: 'flagged',
    suivi: 'flagged',
  } as const),
);

const FOLDERS = new Map(
  Object.entries({
    inbox: 'inbox',
    reception: 'inbox',
    sent: 'sent',
    envoyes: 'sent',
    drafts: 'drafts',
    brouillons: 'drafts',
    archive: 'archive',
    archives: 'archive',
    spam: 'spam',
    indesirables: 'spam',
    trash: 'trash',
    corbeille: 'trash',
    anywhere: 'anywhere',
    partout: 'anywhere',
  }),
);

/** `2026-01-31`, `2026/01/31` or `31/01/2026` as `2026-01-31`; anything else `undefined`. */
function dayOf(value: string): string | undefined {
  const yearFirst = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(value);
  const dayFirst = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  let day: string;
  if (yearFirst) day = `${yearFirst[1]}-${yearFirst[2]}-${yearFirst[3]}`;
  else if (dayFirst) day = `${dayFirst[3]}-${dayFirst[2]}-${dayFirst[1]}`;
  else return undefined;
  return Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? undefined : day;
}

/** Reads a search: an operator it doesn't know counts as words (`foo:bar` is searched as is). */
export function mailSearchOf(text: string): MailSearch {
  const search: MailSearch = {
    words: [],
    excluded: [],
    from: [],
    to: [],
    subject: [],
    hasAttachment: false,
    unread: undefined,
    flagged: undefined,
    folder: undefined,
    after: undefined,
    before: undefined,
  };
  for (const match of text.normalize('NFC').matchAll(TOKEN)) {
    const [whole, negated, rawOperator, quoted, bare] = match;
    const value = (quoted ?? bare ?? '').trim();
    if (!value) continue;
    const operator = rawOperator === undefined ? undefined : OPERATORS.get(plain(rawOperator));
    if (operator !== undefined && apply(search, operator, value, negated === '-')) continue;
    const words = rawOperator === undefined ? value : whole.replace(/^-/, '').replaceAll('"', '');
    (negated === '-' ? search.excluded : search.words).push(words);
  }
  return search;
}

function apply(search: MailSearch, operator: Operator, value: string, negated: boolean): boolean {
  switch (operator) {
    case 'from':
    case 'to':
    case 'subject':
      if (negated) return false;
      search[operator].push(value);
      return true;
    case 'has':
      if (negated || !ATTACHMENT.has(plain(value))) return false;
      search.hasAttachment = true;
      return true;
    case 'is': {
      const state = STATES.get(plain(value));
      if (state === undefined) return false;
      if (state === 'flagged') search.flagged = !negated;
      else search.unread = (state === 'unread') !== negated;
      return true;
    }
    case 'in':
      if (negated) return false;
      search.folder = FOLDERS.get(plain(value)) ?? value;
      return true;
    case 'after':
    case 'before': {
      const day = dayOf(value);
      if (day === undefined || negated) return false;
      search[operator] = day;
      return true;
    }
  }
}

const WRITTEN = {
  en: {
    from: 'from',
    to: 'to',
    subject: 'subject',
    attachment: 'has:attachment',
    is: 'is',
    unread: 'unread',
    read: 'read',
    flagged: 'starred',
    in: 'in',
    folders: {},
    after: 'after',
    before: 'before',
    day: (day: string) => day,
  },
  fr: {
    from: 'de',
    to: 'à',
    subject: 'objet',
    attachment: 'avec:pièce',
    is: 'est',
    unread: 'non-lu',
    read: 'lu',
    flagged: 'suivi',
    in: 'dans',
    folders: {
      inbox: 'réception',
      sent: 'envoyés',
      drafts: 'brouillons',
      archive: 'archives',
      spam: 'indésirables',
      trash: 'corbeille',
      anywhere: 'partout',
    } as Record<string, string>,
    after: 'après',
    before: 'avant',
    day: (day: string) => day.split('-').reverse().join('/'),
  },
} satisfies Record<Locale, unknown>;

/** A value as the bar holds it: quoted when it would otherwise be read apart. */
function written(value: string): string {
  const text = value.replaceAll('"', '');
  return /\s|:|^-/.test(text) ? `"${text}"` : text;
}

/** The text a form's search writes in the bar, in that language: `mailSearchOf` reads it back. */
export function formatMailSearch(search: MailSearch, locale: Locale): string {
  const words = WRITTEN[locale];
  const folders: Record<string, string> = words.folders;
  const parts = [...search.words.map(written), ...search.excluded.map((w) => `-${written(w)}`)];
  for (const field of ['from', 'to', 'subject'] as const) {
    parts.push(...search[field].map((value) => `${words[field]}:${written(value)}`));
  }
  if (search.hasAttachment) parts.push(words.attachment);
  if (search.unread !== undefined) {
    parts.push(`${words.is}:${search.unread ? words.unread : words.read}`);
  }
  if (search.flagged !== undefined) {
    parts.push(`${search.flagged ? '' : '-'}${words.is}:${words.flagged}`);
  }
  if (search.folder !== undefined) {
    parts.push(`${words.in}:${written(folders[search.folder] ?? search.folder)}`);
  }
  for (const field of ['after', 'before'] as const) {
    const day = search[field];
    if (day !== undefined) parts.push(`${words[field]}:${words.day(day)}`);
  }
  return parts.join(' ');
}

/** Whether a search asks anything at all. */
export function isEmptyMailSearch(search: MailSearch): boolean {
  return (
    search.words.length === 0 &&
    search.excluded.length === 0 &&
    search.from.length === 0 &&
    search.to.length === 0 &&
    search.subject.length === 0 &&
    !search.hasAttachment &&
    search.unread === undefined &&
    search.flagged === undefined &&
    search.folder === undefined &&
    search.after === undefined &&
    search.before === undefined
  );
}
