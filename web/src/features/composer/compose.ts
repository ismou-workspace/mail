import { entityKey } from '@ismou-workspace/app-react';
import {
  MAIL_DRAFT_PART,
  MAIL_FILE_PART,
  type MailAddress,
  type MailAttachment,
  type MailBody,
  type MailDraftInput,
} from '@ismou-workspace/mail-contracts';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import type { MessageEntity } from '../messages/use-messages';
import { formatRecipients, parseRecipients, sameAddress } from './recipients';

/** What the composer holds: a new message, a reply, a forward or a draft taken up again. */
export interface ComposeState {
  /** The mailbox it goes out from (`entityKey`). */
  mailboxKey: string | null;
  /** The address it goes out from: the mailbox's own or one of its aliases. */
  from: string;
  to: string;
  cc: string;
  bcc: string;
  /** Cc and Bcc fields shown. */
  copies: boolean;
  subject: string;
  /** What people write. */
  text: string;
  /** The message answered or forwarded, quoted under the text (HTML). */
  quote: string | null;
  /** The mailbox's signature is already in the text (a draft taken up again). */
  signed: boolean;
  replyTo: string | null;
  forwardOf: string | null;
  /** Attachments it already holds that it keeps (a draft's, a forwarded message's). */
  keep: MailAttachment[];
  files: File[];
  /** The draft it edits, once saved. */
  draft: MessageEntity | null;
}

/** The words of the composer that end up in the message (the language of who writes it). */
export interface QuoteTexts {
  wrote: (date: string, who: string) => string;
  forwarded: string;
  from: string;
  date: string;
  subject: string;
  to: string;
  formatDate: (iso: string) => string;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Plain text as HTML: each line kept, links left to the reader's mail client. */
export function textToHtml(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => (line ? escapeHtml(line) : '<br>'))
    .map((line) => `<div>${line}</div>`)
    .join('');
}

/** The text of a message's content: its text part, else its HTML read as text. */
export function bodyText(body: MailBody | undefined): string {
  if (body?.text) return body.text;
  if (!body?.html) return '';
  const document = new DOMParser().parseFromString(body.html, 'text/html');
  return document.body.textContent?.trim() ?? '';
}

export function emptyCompose(mailbox?: MailboxEntity): ComposeState {
  return {
    mailboxKey: mailbox ? entityKey(mailbox) : null,
    from: mailbox?.data.address ?? '',
    to: '',
    cc: '',
    bcc: '',
    copies: false,
    subject: '',
    text: '',
    quote: null,
    signed: false,
    replyTo: null,
    forwardOf: null,
    keep: [],
    files: [],
    draft: null,
  };
}

/** Every address the mailbox sends from. */
export function sendingAddresses(mailbox: MailboxEntity): string[] {
  return [mailbox.data.address, ...mailbox.data.aliases.map((alias) => alias.address)];
}

/** The address a message reached the mailbox at, to answer from it. */
function answeringAddress(mailbox: MailboxEntity, message: MessageEntity): string {
  // The first address it was written to, before those it was copied to.
  const own = sendingAddresses(mailbox);
  const received = [...message.data.to, ...message.data.cc].find((recipient) =>
    own.some((address) => sameAddress(address, recipient.address)),
  );
  return (
    own.find((address) => received && sameAddress(address, received.address)) ??
    own[0] ??
    mailbox.data.address
  );
}

function prefixed(prefix: string, subject: string): string {
  return new RegExp(`^${prefix}\\s*:`, 'i').test(subject) ? subject : `${prefix}: ${subject}`;
}

const quoteBlock = (intro: string, text: string) =>
  `<div>${escapeHtml(intro)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${textToHtml(text)}</blockquote>`;

export interface AnswerSource {
  mailbox: MailboxEntity;
  message: MessageEntity;
  body: MailBody | undefined;
  texts: QuoteTexts;
}

/** A reply to the sender (`all`: and to everyone else it went to, but the mailbox itself). */
export function replyCompose({ mailbox, message, body, texts }: AnswerSource, all: boolean) {
  const own = sendingAddresses(mailbox);
  const isOwn = (recipient: MailAddress) =>
    own.some((address) => sameAddress(address, recipient.address));
  const { data } = message;
  // A message the mailbox sent itself is answered to those it went to.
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
    ...emptyCompose(mailbox),
    from: answeringAddress(mailbox, message),
    to: formatRecipients(primary),
    cc: formatRecipients(others),
    copies: others.length > 0,
    subject: prefixed('Re', data.subject),
    quote: quoteBlock(texts.wrote(texts.formatDate(data.date), who), bodyText(body)),
    replyTo: message.id,
  } satisfies ComposeState;
}

/** The message sent on to someone else, with its attachments. */
export function forwardCompose({ mailbox, message, body, texts }: AnswerSource): ComposeState {
  const { data } = message;
  const header = [
    texts.forwarded,
    `${texts.from}: ${data.from ? formatRecipients([data.from]) : ''}`,
    `${texts.date}: ${texts.formatDate(data.date)}`,
    `${texts.subject}: ${data.subject}`,
    `${texts.to}: ${formatRecipients(data.to)}`,
  ].join('\n');
  return {
    ...emptyCompose(mailbox),
    from: answeringAddress(mailbox, message),
    subject: prefixed('Fwd', data.subject),
    quote: `${textToHtml(header)}<br>${textToHtml(bodyText(body))}`,
    forwardOf: message.id,
    keep: data.attachments.filter((attachment) => !attachment.inline),
  };
}

/** A draft taken up again: its fields, its text (signature and quote included) and its files. */
export function draftCompose(
  mailbox: MailboxEntity,
  draft: MessageEntity,
  body: MailBody | undefined,
): ComposeState {
  const { data } = draft;
  return {
    ...emptyCompose(mailbox),
    from: data.from?.address ?? mailbox.data.address,
    to: formatRecipients(data.to),
    cc: formatRecipients(data.cc),
    bcc: formatRecipients(data.bcc),
    copies: data.cc.length > 0 || data.bcc.length > 0,
    subject: data.subject,
    text: bodyText(body),
    signed: true,
    keep: data.attachments.filter((attachment) => !attachment.inline),
    draft,
  };
}

/** Whether there is anything worth keeping as a draft. */
export function hasContent(state: ComposeState): boolean {
  return (
    [state.to, state.cc, state.bcc, state.subject, state.text].some((field) => field.trim()) ||
    state.files.length > 0 ||
    (state.forwardOf !== null && state.keep.length > 0)
  );
}

/** The message's HTML: the text, the mailbox's signature, then what it answers. */
export function composeHtml(state: ComposeState, signature: string | null): string {
  const parts = [textToHtml(state.text)];
  if (signature && !state.signed) parts.push(`<br><div>-- </div>${signature}`);
  if (state.quote) parts.push(`<br>${state.quote}`);
  return parts.join('');
}

export type DraftProblem = { field: 'to' | 'cc' | 'bcc'; invalid: string[] } | { field: 'none' };

/** The draft to send or save, or what keeps it from being one. */
export function draftInputOf(
  state: ComposeState,
  signature: string | null,
): { input: MailDraftInput; problem: DraftProblem | null } {
  const to = parseRecipients(state.to);
  const cc = parseRecipients(state.cc);
  const bcc = parseRecipients(state.bcc);
  const input: MailDraftInput = {
    from: state.from,
    to: to.addresses,
    cc: cc.addresses,
    bcc: bcc.addresses,
    subject: state.subject.trim(),
    html: composeHtml(state, signature),
    replyTo: state.replyTo,
    forwardOf: state.forwardOf,
    keepAttachments: state.keep.map((attachment) => attachment.id),
  };
  for (const [field, parsed] of [
    ['to', to],
    ['cc', cc],
    ['bcc', bcc],
  ] as const) {
    if (parsed.invalid.length > 0) return { input, problem: { field, invalid: parsed.invalid } };
  }
  const recipients = to.addresses.length + cc.addresses.length + bcc.addresses.length;
  return { input, problem: recipients === 0 ? { field: 'none' } : null };
}

/** A draft as its creation, update or sending takes it: its fields and its new files. */
export function draftForm(input: MailDraftInput, files: readonly File[]): FormData {
  const form = new FormData();
  form.set(MAIL_DRAFT_PART, JSON.stringify(input));
  for (const file of files) form.append(MAIL_FILE_PART, file);
  return form;
}
