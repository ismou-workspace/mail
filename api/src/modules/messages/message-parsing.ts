import type {
  MailAddress,
  MailAttachment,
  MailAuthentication,
  MailBody,
} from '@ismou-workspace/mail-contracts';
import { MAIL_AUTH_RESULTS } from '@ismou-workspace/mail-contracts';
import { textOfHtml } from '@ismou-workspace/mail-contracts/mime';
import { type AddressObject, type EmailAddress, type ParsedMail, simpleParser } from 'mailparser';

const SNIPPET_LENGTH = 200;
/** What search keeps of a message's text. */
const SEARCH_TEXT_LENGTH = 100_000;

/** What the app keeps of a message's headers and content, read from its bytes. */
export interface MessageSummary {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subject: string;
  from: MailAddress | null;
  sender: MailAddress | null;
  replyTo: MailAddress[];
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  date: Date | null;
  snippet: string;
  size: number;
  attachments: MailAttachment[];
  authentication: MailAuthentication | null;
  unsubscribe: string | null;
  /** Its words, for search. */
  text: string;
}

const unbracket = (id: string) => id.trim().replace(/^<|>$/g, '');

/** The ids a `References` or `In-Reply-To` header holds, in order. */
export function messageIdsOf(value: string | string[] | undefined): string[] {
  if (!value) return [];
  const joined = Array.isArray(value) ? value.join(' ') : value;
  return [...joined.matchAll(/<([^<>\s]+)>|([^<>\s]+@[^<>\s]+)/g)].map(
    (match) => match[1] ?? match[2] ?? '',
  );
}

function flatten(addresses: readonly EmailAddress[]): MailAddress[] {
  return addresses.flatMap((entry) =>
    entry.group
      ? flatten(entry.group)
      : entry.address
        ? [{ address: entry.address, name: entry.name || null }]
        : [],
  );
}

export function addressesOf(value: AddressObject | AddressObject[] | undefined): MailAddress[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((object) => flatten(object.value));
}

/** A message's text on one line: what lists show of it. */
export function snippetOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > SNIPPET_LENGTH ? `${line.slice(0, SNIPPET_LENGTH - 1)}…` : line;
}

const AUTH_RESULT = new Set<string>(MAIL_AUTH_RESULTS);

/** The sender's authentication an `Authentication-Results` header reports. */
export function authenticationOfHeader(value: string | undefined): MailAuthentication | null {
  if (!value) return null;
  const result = (method: string) => {
    const found = new RegExp(`\\b${method}=([a-z]+)`, 'i').exec(value)?.[1]?.toLowerCase();
    return (found && AUTH_RESULT.has(found) ? found : 'none') as MailAuthentication['spf'];
  };
  return { spf: result('spf'), dkim: result('dkim'), dmarc: result('dmarc') };
}

/** The `List-Unsubscribe` address to offer: the web one, else the mail one. */
export function unsubscribeOf(value: string | undefined): string | null {
  if (!value) return null;
  const urls = [...value.matchAll(/<([^>]+)>/g)].map((match) => match[1]?.trim() ?? '');
  return (
    urls.find((url) => url.startsWith('https:')) ??
    urls.find((url) => url.startsWith('mailto:')) ??
    null
  );
}

function headerText(parsed: ParsedMail, name: string): string | undefined {
  const value = parsed.headers.get(name);
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (typeof value === 'object' && value !== null && 'text' in value) {
    return String((value as { text: unknown }).text);
  }
  return String(value);
}

/** The first `Authentication-Results` line: the one the last server (ours) added. */
function firstHeaderLine(parsed: ParsedMail, name: string): string | undefined {
  const line = parsed.headerLines.find((header) => header.key === name)?.line;
  return line?.slice(line.indexOf(':') + 1);
}

/** Every attachment of a parsed message: its id is its place among them. */
export function attachmentsOf(parsed: ParsedMail): MailAttachment[] {
  return parsed.attachments.map((attachment, index) => ({
    id: String(index),
    name: attachment.filename ?? (attachment.contentType.startsWith('image/') ? 'image' : 'file'),
    contentType: attachment.contentType,
    size: attachment.size,
    inline: Boolean(attachment.related && attachment.cid),
    contentId: attachment.cid ?? null,
  }));
}

export function parseRaw(raw: Uint8Array): Promise<ParsedMail> {
  return simpleParser(Buffer.from(raw), { skipHtmlToText: true, keepCidLinks: true });
}

/** The text a message reads as: its text part, else its HTML's. */
export function textOf(parsed: ParsedMail): string {
  if (parsed.text?.trim()) return parsed.text;
  return parsed.html ? textOfHtml(parsed.html) : '';
}

/** What the app keeps of a message. */
export async function summarize(raw: Uint8Array): Promise<MessageSummary> {
  const parsed = await parseRaw(raw);
  const text = textOf(parsed);
  const [sender] = addressesOf(parsed.headers.get('sender') as AddressObject | undefined);
  const [from] = addressesOf(parsed.from);
  return {
    messageId: parsed.messageId ? unbracket(parsed.messageId) : null,
    inReplyTo: messageIdsOf(parsed.inReplyTo)[0] ?? null,
    references: messageIdsOf(parsed.references),
    subject: parsed.subject ?? '',
    from: from ?? null,
    sender: sender && sender.address !== from?.address ? sender : null,
    replyTo: addressesOf(parsed.replyTo),
    to: addressesOf(parsed.to),
    cc: addressesOf(parsed.cc),
    bcc: addressesOf(parsed.bcc),
    date: parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date : null,
    snippet: snippetOf(text),
    size: raw.byteLength,
    attachments: attachmentsOf(parsed),
    authentication: authenticationOfHeader(firstHeaderLine(parsed, 'authentication-results')),
    unsubscribe: unsubscribeOf(headerText(parsed, 'list-unsubscribe')),
    text: text.slice(0, SEARCH_TEXT_LENGTH),
  };
}

/** A message's HTML and text, for the reader. */
export async function bodyOf(raw: Uint8Array): Promise<MailBody> {
  const parsed = await parseRaw(raw);
  return {
    html: parsed.html || null,
    text: parsed.text ?? null,
  };
}

export interface AttachmentContent {
  name: string;
  contentType: string;
  content: Buffer;
  inline: boolean;
}

/** One attachment of a message, by its id (`attachmentsOf`); `undefined` when it has none such. */
export async function attachmentOf(
  raw: Uint8Array,
  id: string,
): Promise<AttachmentContent | undefined> {
  const parsed = await parseRaw(raw);
  const index = Number(id);
  const attachment = Number.isInteger(index) ? parsed.attachments[index] : undefined;
  if (!attachment) return undefined;
  const [summary] = attachmentsOf({ ...parsed, attachments: [attachment] } as ParsedMail);
  return {
    name: summary?.name ?? 'file',
    contentType: attachment.contentType,
    content: attachment.content,
    inline: summary?.inline ?? false,
  };
}
