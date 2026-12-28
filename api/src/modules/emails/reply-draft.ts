import type { MailAddress, ParsedMailDraft } from '@ismou-workspace/mail-contracts';
import { htmlOfText, textOfHtml } from '@ismou-workspace/mail-contracts/mime';
import { HTTPException } from 'hono/http-exception';
import type { MailboxRow } from '../mailboxes/mailbox.service';
import type { EmailView, MailBackend } from '../providers/mail-backend';
import { bodyOf } from './email-parsing';

/** Each address once, whatever its case, `except` those. */
function distinct(addresses: readonly MailAddress[], except: readonly string[]): MailAddress[] {
  const seen = new Set(except);
  return addresses.filter(({ address }) => {
    const lower = address.toLowerCase();
    if (seen.has(lower)) return false;
    seen.add(lower);
    return true;
  });
}

/** The email answered, quoted under the reply. */
async function quoteOf(backend: MailBackend, email: EmailView): Promise<string> {
  const raw = await backend.raw(email.id);
  if (!raw) return '';
  const { html, text } = await bodyOf(raw);
  const words = text ?? (html ? textOfHtml(html) : '');
  if (!words.trim()) return '';
  const { from } = email.data;
  const writer = from ? (from.name ? `${from.name} <${from.address}>` : from.address) : '';
  return `${htmlOfText(`${writer}:`)}<blockquote>${htmlOfText(words)}</blockquote>`;
}

/**
 * The reply to an email: to whoever it asks to be answered (or, to one's own, to those it went
 * to), with everyone else in copy when `all`, quoted and in its conversation.
 */
export async function replyDraft(
  backend: MailBackend,
  mailbox: MailboxRow,
  email: EmailView,
  { text, all }: { text: string; all: boolean },
): Promise<ParsedMailDraft> {
  const { from, replyTo, to, cc, subject } = email.data;
  const own = [mailbox.address, ...mailbox.aliases];
  const mine = from !== null && own.includes(from.address.toLowerCase());
  const answered = mine ? to : replyTo.length > 0 ? replyTo : from ? [from] : [];
  const sentTo = distinct(answered, []);
  if (sentTo.length === 0) {
    throw new HTTPException(422, { message: 'This email names nobody to answer.' });
  }
  const copied = all
    ? distinct(mine ? cc : [...to, ...cc], [...own, ...sentTo.map((a) => a.address.toLowerCase())])
    : [];
  // Sent from the address it was written to.
  const written = [...to, ...cc]
    .map(({ address }) => address.toLowerCase())
    .find((address) => own.includes(address));
  return {
    from: written ?? mailbox.address,
    to: sentTo,
    cc: copied,
    bcc: [],
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    html: `${htmlOfText(text)}${await quoteOf(backend, email)}`,
    replyTo: email.id,
    forwardOf: null,
    keepAttachments: [],
  };
}
