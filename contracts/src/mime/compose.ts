import { randomUUID } from 'node:crypto';
import { convert } from 'html-to-text';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { MailAddress, ParsedMailDraft } from '../mail.type.ts';

/** A file a composed email carries: attached, or a picture its HTML shows (`cid:`). */
export interface ComposedAttachment {
  name: string;
  contentType: string;
  content: Uint8Array;
  /** Shown in the HTML (`cid:<contentId>`) rather than attached. */
  contentId?: string | null;
}

export interface ComposeEmailOptions {
  draft: ParsedMailDraft;
  /** The name the sender goes out with (the mailbox's, or its alias's). */
  fromName: string | null;
  /** The headers of the email it answers (`draft.replyTo`), read by the provider. */
  replyHeaders?: { messageId: string | null; references: readonly string[] } | null;
  attachments?: readonly ComposedAttachment[];
  /** The host its `Message-ID` is made on: the sender's domain, or the mail server's name. */
  messageIdHost: string;
  /** Keeps the `Bcc` header (a copy for the sender's own folder), dropped from what is sent. */
  keepBcc?: boolean;
  date?: Date;
  /** An invitation or an answer to one (iMIP), as the `.ics` calendars read in the email. */
  calendar?: { method: 'REQUEST' | 'REPLY' | 'CANCEL'; content: string } | null;
}

export interface ComposedEmail {
  /** The email, as RFC 5322 bytes. */
  raw: Buffer;
  /** Its `Message-ID`, without angle brackets. */
  messageId: string;
  /** The envelope: its sender's address and every recipient's (bcc included), once each. */
  envelope: { from: string; to: string[] };
}

const formatAddress = ({ address, name }: MailAddress) => (name ? { address, name } : address);
const bracketed = (id: string) => `<${id}>`;

/**
 * The text of an HTML: by default the text part of an email, wrapped as emails are (what a
 * reader without HTML, or a spam filter, reads); `false` keeps each line whole.
 */
export function textOfHtml(html: string, wordwrap: number | false = 78): string {
  return convert(html, {
    wordwrap,
    selectors: [
      { selector: 'img', format: 'skip' },
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
    ],
  });
}

/**
 * Builds an email from a draft: both an HTML and a text part (spam filters frown on HTML
 * alone), its threading headers when it answers one, and a `Message-ID` on `messageIdHost`.
 */
export async function composeEmail({
  draft,
  fromName,
  replyHeaders,
  attachments = [],
  messageIdHost,
  keepBcc = false,
  date = new Date(),
  calendar = null,
}: ComposeEmailOptions): Promise<ComposedEmail> {
  const messageId = `${randomUUID()}@${messageIdHost}`;
  const references = replyHeaders
    ? [...replyHeaders.references, ...(replyHeaders.messageId ? [replyHeaders.messageId] : [])]
    : [];
  const composer = new MailComposer({
    from: formatAddress({ address: draft.from, name: fromName }),
    to: draft.to.map(formatAddress),
    cc: draft.cc.map(formatAddress),
    bcc: draft.bcc.map(formatAddress),
    subject: draft.subject,
    html: draft.html,
    text: textOfHtml(draft.html),
    messageId: bracketed(messageId),
    date,
    inReplyTo: replyHeaders?.messageId ? bracketed(replyHeaders.messageId) : undefined,
    references: references.length > 0 ? references.map(bracketed) : undefined,
    icalEvent: calendar ?? undefined,
    attachments: attachments.map((attachment) => ({
      filename: attachment.name,
      contentType: attachment.contentType,
      content: Buffer.from(attachment.content),
      ...(attachment.contentId ? { cid: attachment.contentId, contentDisposition: 'inline' } : {}),
    })),
  });
  const mail = composer.compile();
  mail.keepBcc = keepBcc;
  const raw = await mail.build();
  const recipients = [...draft.to, ...draft.cc, ...draft.bcc].map(({ address }) =>
    address.toLowerCase(),
  );
  return {
    raw,
    messageId,
    envelope: { from: draft.from, to: [...new Set(recipients)] },
  };
}
