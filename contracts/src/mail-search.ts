/*
 * The search a list takes (`MESSAGE_LIST_PARAMS.search`): words, and Gmail's operators that every
 * provider understands. Gmail takes the text as it is; the others read it with `mailSearchOf`.
 *
 *   from:ada  to:bob@example.com  subject:invoice  has:attachment  is:unread  is:starred
 *   in:inbox  after:2026-01-31  before:2026-12-01  "exact words"  -excluded
 */

/** A search, read: what every part of it asks. Words are matched in any order. */
export interface MailSearch {
  /** Words (or quoted phrases) the message holds anywhere. */
  words: string[];
  /** Words it must not hold (`-word`). */
  excluded: string[];
  from: string[];
  to: string[];
  subject: string[];
  hasAttachment: boolean;
  unread: boolean | undefined;
  flagged: boolean | undefined;
  /** A folder role or name (`in:inbox`). */
  folder: string | undefined;
  /** Dated on or after that day (`YYYY-MM-DD`, from the start of the day, UTC). */
  after: string | undefined;
  /** Dated before that day (`YYYY-MM-DD`). */
  before: string | undefined;
}

const TOKEN = /(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi;
const DAY = /^(\d{4})[-/](\d{2})[-/](\d{2})$/;

/** `2026/01/31` or `2026-01-31` as `2026-01-31`; anything else `undefined`. */
function dayOf(value: string): string | undefined {
  const match = DAY.exec(value);
  if (!match) return undefined;
  const day = `${match[1]}-${match[2]}-${match[3]}`;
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
  for (const match of text.matchAll(TOKEN)) {
    const [whole, negated, rawOperator, quoted, bare] = match;
    const value = (quoted ?? bare ?? '').trim();
    const operator = rawOperator?.toLowerCase();
    if (!value) continue;
    const known = operator !== undefined && apply(search, operator, value, negated === '-');
    if (known) continue;
    const words = operator === undefined ? value : whole.replace(/^-/, '').replaceAll('"', '');
    (negated === '-' ? search.excluded : search.words).push(words);
  }
  return search;
}

function apply(search: MailSearch, operator: string, value: string, negated: boolean): boolean {
  const lower = value.toLowerCase();
  switch (operator) {
    case 'from':
    case 'to':
    case 'subject':
      if (negated) return false;
      search[operator].push(value);
      return true;
    case 'has':
      if (lower !== 'attachment' || negated) return false;
      search.hasAttachment = true;
      return true;
    case 'is':
      if (lower === 'unread' || lower === 'read') {
        search.unread = (lower === 'unread') !== negated;
        return true;
      }
      if (lower === 'starred' || lower === 'flagged') {
        search.flagged = !negated;
        return true;
      }
      return false;
    case 'in':
      if (negated) return false;
      search.folder = lower;
      return true;
    case 'after':
    case 'before': {
      const day = dayOf(value);
      if (day === undefined || negated) return false;
      search[operator] = day;
      return true;
    }
    default:
      return false;
  }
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
