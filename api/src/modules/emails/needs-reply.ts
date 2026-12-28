import type { MailAddress } from '@ismou-workspace/mail-contracts';

/** More recipients than the person and 4 others: nobody in particular is asked. */
const MAX_RECIPIENTS = 5;
const NOBODY_ANSWERS = new Set([
  'no-reply',
  'noreply',
  'donotreply',
  'ne-pas-repondre',
  'mailer-daemon',
  'postmaster',
]);
const BULK = new Set(['bulk', 'list', 'junk']);
/** Where the earlier emails of a conversation start, in an email's text. */
const QUOTE =
  /^\s*(>|-{3,}\s*(original message|message d['’]origine)|(on|le) .+ (wrote|a écrit)\s*:\s*$)/i;

export interface ReplyClues {
  from: MailAddress | null;
  to: readonly MailAddress[];
  /** The addresses the mailbox answers at. */
  addresses: readonly string[];
  listId?: string | null;
  listUnsubscribe?: string | null;
  autoSubmitted?: string | null;
  precedence?: string | null;
  /** Its text, when it was read: a list reads no body. */
  text?: string;
}

/** The text above any quote, its links left out. */
function ownWords(text: string): string {
  const lines = text.split(/\r?\n/);
  const quoted = lines.findIndex((line) => QUOTE.test(line));
  return (quoted < 0 ? lines : lines.slice(0, quoted)).join('\n').replace(/https?:\/\/\S+/g, '');
}

/**
 * Whether an email asks something of the mailbox's owner: written to them, by someone who can
 * be answered, not sent to a list or by a machine, and (when its text was read) asking.
 */
export function needsReplyOf({ from, to, addresses, text, ...headers }: ReplyClues): boolean {
  const own = new Set(addresses.map((address) => address.toLowerCase()));
  if (to.length > MAX_RECIPIENTS || !to.some(({ address }) => own.has(address.toLowerCase())))
    return false;
  if (headers.listId || headers.listUnsubscribe) return false;
  const auto = headers.autoSubmitted?.trim().toLowerCase();
  if (auto && auto !== 'no') return false;
  if (BULK.has(headers.precedence?.trim().toLowerCase() ?? '')) return false;
  const sender = from?.address.toLowerCase();
  if (!sender || own.has(sender) || NOBODY_ANSWERS.has(sender.split('@')[0] ?? '')) return false;
  return text === undefined || /[?？؟]/.test(ownWords(text));
}
