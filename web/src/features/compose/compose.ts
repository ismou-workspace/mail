import {
  MAIL_DRAFT_PART,
  MAIL_FILE_PART,
  MAIL_FILES_MAX_BYTES,
  MAIL_MAX_EMAIL_BYTES,
  MAIL_RECIPIENTS_MAX,
  type MailAddress,
  type MailAttachment,
  type MailBody,
  type MailDraftInput,
} from '@ismou-workspace/mail-contracts';
import type { EmailEntity } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { escapeHtml } from '../reader/email-html';
import { formatRecipient, parseRecipients, sameAddress } from './recipients';

/** What an email's files may weigh: encoded in base64 they grow by a third. */
export const filesLimit = (maxEmailBytes = MAIL_MAX_EMAIL_BYTES) =>
  Math.min(MAIL_FILES_MAX_BYTES, Math.floor(maxEmailBytes * 0.73));

export type RecipientField = 'to' | 'cc' | 'bcc';
export const RECIPIENT_FIELDS: readonly RecipientField[] = ['to', 'cc', 'bcc'];

/** What the composer holds: a new email, a reply, a forward or a draft taken up again. */
export interface ComposeState {
  /** The mailbox it goes out from (`entityKey`), and the address: its own or an alias. */
  mailboxKey: string;
  from: string;
  /** One entry per person, as typed; what isn't an address stays, shown as wrong. */
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  /** The email answered or forwarded, quoted under the text (HTML). */
  quote: string | null;
  /** The signature is already in the text (a draft taken up again). */
  signed: boolean;
  replyTo: string | null;
  forwardOf: string | null;
  /** Attachments it already holds that it keeps (a draft's, a forwarded email's). */
  keep: MailAttachment[];
  files: File[];
  /** The draft it edits, once saved. */
  draft: EmailEntity | null;
  /** When it leaves; `null`: now. */
  at: Date | null;
}

/** The words that end up in the email, in the language of who writes it. */
export interface QuoteWords {
  forward: string;
  wrote: (date: string, who: string) => string;
  forwarded: string;
  from: string;
  date: string;
  subject: string;
  to: string;
  formatDate: (iso: string) => string;
}

/** Plain text as HTML: each line kept. */
export function textToHtml(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => `<div>${line ? escapeHtml(line) : '<br>'}</div>`)
    .join('');
}

/** HTML read as text. */
export function htmlText(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? '';
}

/** The text of an email's content: its text part, else its HTML read as text. */
export function bodyText(body: MailBody | undefined): string {
  return body?.text || (body?.html ? htmlText(body.html) : '');
}

export function sendingAddresses(mailbox: MailboxEntity): string[] {
  return [mailbox.data.address, ...mailbox.data.aliases.map((alias) => alias.address)];
}

export function emptyCompose(mailboxKey: string, from: string): ComposeState {
  return {
    mailboxKey,
    from,
    to: [],
    cc: [],
    bcc: [],
    subject: '',
    text: '',
    quote: null,
    signed: false,
    replyTo: null,
    forwardOf: null,
    keep: [],
    files: [],
    draft: null,
    at: null,
  };
}

/** A typed list into one entry per person. */
export function entriesOf(text: string): string[] {
  const { addresses, invalid } = parseRecipients(text);
  return [...addresses.map(formatRecipient), ...invalid];
}

const entries = (recipients: readonly MailAddress[]) => recipients.map(formatRecipient);

/** The address an email reached the mailbox at, to answer from it. */
function answeringAddress(mailbox: MailboxEntity, email: EmailEntity): string {
  const own = sendingAddresses(mailbox);
  const received = [...email.data.to, ...email.data.cc].find((recipient) =>
    own.some((address) => sameAddress(address, recipient.address)),
  );
  return (
    own.find((address) => received && sameAddress(address, received.address)) ??
    mailbox.data.address
  );
}

/** "Re: " and "Fwd: " ("Tr : "), once. */
export function replySubject(subject: string): string {
  return /^re\s*:/i.test(subject) ? subject : `Re: ${subject}`;
}

export function forwardSubject(prefix: string, subject: string): string {
  return /^(fwd|fw|tr)\s*:/i.test(subject) ? subject : `${prefix}${subject}`;
}

const quoteBlock = (intro: string, text: string) =>
  `<div>${escapeHtml(intro)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${textToHtml(text)}</blockquote>`;

export interface AnswerSource {
  mailbox: MailboxEntity;
  mailboxKey: string;
  email: EmailEntity;
  body: MailBody | undefined;
  words: QuoteWords;
}

/** A reply to the sender (`all`: and to everyone else it went to, but the mailbox itself). */
export function replyCompose(
  { mailbox, mailboxKey, email, body, words }: AnswerSource,
  all: boolean,
): ComposeState {
  const own = sendingAddresses(mailbox);
  const isOwn = (recipient: MailAddress) =>
    own.some((address) => sameAddress(address, recipient.address));
  const { data } = email;
  // An email the mailbox sent itself is answered to those it went to.
  const sentByUs = data.from !== null && isOwn(data.from);
  const primary = sentByUs
    ? data.to
    : data.replyTo.length > 0
      ? data.replyTo
      : data.from
        ? [data.from]
        : [];
  const others = all
    ? [...(sentByUs ? [] : data.to), ...data.cc].filter(
        (recipient) =>
          !isOwn(recipient) &&
          !primary.some((known) => sameAddress(known.address, recipient.address)),
      )
    : [];
  const who = data.from?.name || data.from?.address || '';
  return {
    ...emptyCompose(mailboxKey, answeringAddress(mailbox, email)),
    to: entries(primary),
    cc: entries(others),
    subject: replySubject(data.subject),
    quote: quoteBlock(words.wrote(words.formatDate(data.date), who), bodyText(body)),
    replyTo: email.id,
  };
}

const forwardedFiles = (email: EmailEntity) => email.data.attachments.filter((one) => !one.inline);

/** The email sent on to someone else, with its attachments. */
export function forwardCompose({
  mailbox,
  mailboxKey,
  email,
  body,
  words,
}: AnswerSource): ComposeState {
  const { data } = email;
  const header = [
    words.forwarded,
    `${words.from}: ${data.from ? formatRecipient(data.from) : ''}`,
    `${words.date}: ${words.formatDate(data.date)}`,
    `${words.subject}: ${data.subject}`,
    `${words.to}: ${entries(data.to).join(', ')}`,
  ].join('\n');
  return {
    ...emptyCompose(mailboxKey, answeringAddress(mailbox, email)),
    subject: forwardSubject(words.forward, data.subject),
    quote: `${textToHtml(header)}<br>${textToHtml(bodyText(body))}`,
    forwardOf: email.id,
    keep: forwardedFiles(email),
  };
}

/** A draft taken up again: its fields, its text (signature and quote included) and its files. */
export function draftCompose(
  mailbox: MailboxEntity,
  mailboxKey: string,
  draft: EmailEntity,
  body: MailBody | undefined,
): ComposeState {
  const { data } = draft;
  return {
    ...emptyCompose(mailboxKey, data.from?.address ?? mailbox.data.address),
    to: entries(data.to),
    cc: entries(data.cc),
    bcc: entries(data.bcc),
    subject: data.subject,
    text: bodyText(body),
    signed: true,
    keep: forwardedFiles(draft),
    draft,
  };
}

/** Whether there is anything worth keeping as a draft. */
export function hasContent(state: ComposeState): boolean {
  return (
    state.to.length + state.cc.length + state.bcc.length > 0 ||
    state.subject.trim() !== '' ||
    state.text.trim() !== '' ||
    state.files.length > 0 ||
    (state.forwardOf !== null && state.keep.length > 0)
  );
}

export const recipientCount = (state: ComposeState) =>
  state.to.length + state.cc.length + state.bcc.length;

export const filesBytes = (state: ComposeState) =>
  [...state.files, ...state.keep].reduce((total, file) => total + file.size, 0);

export type Refusal =
  | { why: 'nobody' }
  | { why: 'wrong'; entry: string }
  | { why: 'many' }
  | { why: 'empty' }
  | { why: 'large'; bytes: number };

/** What keeps it from leaving. An empty subject doesn't. */
export function refusalOf(state: ComposeState, limit = filesLimit()): Refusal | null {
  const all = [...state.to, ...state.cc, ...state.bcc];
  if (all.length === 0) return { why: 'nobody' };
  const wrong = all.find((entry) => parseRecipients(entry).addresses.length !== 1);
  if (wrong !== undefined) return { why: 'wrong', entry: wrong };
  if (all.length > MAIL_RECIPIENTS_MAX) return { why: 'many' };
  if (!state.text.trim() && !state.quote && state.files.length === 0 && state.keep.length === 0) {
    return { why: 'empty' };
  }
  const bytes = filesBytes(state);
  return bytes > limit ? { why: 'large', bytes } : null;
}

/** The signature an email takes: none on a reply when replies aren't signed. */
export function signatureFor(
  state: ComposeState,
  signature: string | null | undefined,
  signReplies: boolean,
): string | null {
  return state.replyTo && !signReplies ? null : (signature ?? null);
}

/** The email's HTML: the text, the signature, then what it answers. */
export function composeHtml(state: ComposeState, signature: string | null): string {
  const parts = [textToHtml(state.text)];
  if (signature && !state.signed) parts.push(`<br><div>-- </div>${signature}`);
  if (state.quote) parts.push(`<br>${state.quote}`);
  return parts.join('');
}

/** The draft as the server takes it; wrong addresses are left out. */
export function draftInputOf(state: ComposeState, signature: string | null): MailDraftInput {
  const list = (field: readonly string[]) => parseRecipients(field.join('\n')).addresses;
  return {
    from: state.from,
    to: list(state.to),
    cc: list(state.cc),
    bcc: list(state.bcc),
    subject: state.subject.trim(),
    html: composeHtml(state, signature),
    replyTo: state.replyTo,
    forwardOf: state.forwardOf,
    keepAttachments: state.keep.map((attachment) => attachment.id),
  };
}

/** A draft as its creation or update takes it: its fields and its new files. */
export function draftForm(input: MailDraftInput, files: readonly File[]): FormData {
  const form = new FormData();
  form.set(MAIL_DRAFT_PART, JSON.stringify(input));
  for (const file of files) form.append(MAIL_FILE_PART, file);
  return form;
}
