import type { CoreActivityClient } from '@ismou-workspace/app-server';
import {
  MAIL_MAX_MESSAGE_BYTES,
  MAIL_RECIPIENTS_MAX,
  type MailSendResult,
  type ParsedMailDraft,
} from '@ismou-workspace/mail-contracts';
import { type ComposedAttachment, composeMessage } from '@ismou-workspace/mail-contracts/mime';
import type { Logger } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import { parseImapMessageId } from '../imap/imap-backend';
import type { DeliveryService } from '../inbound/delivery.service';
import { domainOf, type MailboxRow, type MailboxService } from '../mailboxes/mailbox.service';
import { deliveryNotice } from '../outbound/notices';
import type { OutboundService } from '../outbound/outbound.service';
import { SmtpError, type SmtpTarget, smtpSend } from '../outbound/smtp-client';
import type { Backends } from '../providers/backends';
import type { MessageView } from '../providers/mail-backend';
import type { ServerSettingsService } from '../settings/server-settings.service';
import { viewOfRow } from './local-backend';
import type { MessageRepository, MessageRow } from './message.repository';
import { attachmentOf, summarize } from './message-parsing';
import { withoutHeaders } from './raw-headers';

/** Servers that file what they send in the sent folder themselves: appending would copy it twice. */
const SAVES_SENT_ITSELF = [
  'smtp.gmail.com',
  'smtp.googlemail.com',
  'smtp.office365.com',
  'smtp-mail.outlook.com',
];

export interface SendingServiceOptions {
  messages: MessageRepository;
  mailboxes: MailboxService;
  backends: Backends;
  outbound: OutboundService;
  delivery: DeliveryService;
  settings: ServerSettingsService;
  canSend: (mailbox: MailboxRow) => boolean;
  activity?: CoreActivityClient;
  logger?: Logger;
  smtp?: (
    target: SmtpTarget,
    envelope: { from: string; to: string[] },
    raw: Buffer,
  ) => ReturnType<typeof smtpSend>;
  now?: () => Date;
}

/** A file sent with a draft, as uploaded. */
export interface UploadedFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/**
 * Drafts and their sending. Every draft is the app's (a linked mailbox's too) until it goes:
 * through the platform's own server for a hosted mailbox (signed, delivered at once to the
 * mailboxes here, queued for the others), through its SMTP server for a linked one.
 */
export function createSendingService({
  messages,
  mailboxes,
  backends,
  outbound,
  delivery,
  settings,
  canSend,
  activity,
  logger,
  smtp = smtpSend,
  now = () => new Date(),
}: SendingServiceOptions) {
  function draftOf(mailbox: MailboxRow, id: string): MessageRow {
    const row = messages.find(id);
    if (!row || row.mailboxId !== mailbox.id)
      throw new HTTPException(404, { message: 'No such message.' });
    if (!row.draft)
      throw new HTTPException(400, { message: 'Only a draft can be changed or sent.' });
    return row;
  }

  /** The files a draft keeps: its own (or the forwarded message's), by attachment id. */
  async function keptAttachments(
    mailbox: MailboxRow,
    sources: readonly (string | null)[],
    ids: readonly string[],
  ): Promise<ComposedAttachment[]> {
    if (ids.length === 0) return [];
    const backend = backends.of(mailbox);
    const kept: ComposedAttachment[] = [];
    const wanted = new Set(ids);
    for (const source of sources) {
      if (!source || wanted.size === 0) continue;
      const view = await backend.read(source);
      if (!view) continue;
      for (const summary of view.data.attachments) {
        if (!wanted.has(summary.id)) continue;
        const content =
          'attachment' in backend && parseImapMessageId(source)
            ? await backend.attachment(source, summary.id)
            : await backend
                .raw(source)
                .then((raw) => (raw ? attachmentOf(raw, summary.id) : undefined));
        if (!content) continue;
        wanted.delete(summary.id);
        kept.push({
          name: content.name,
          contentType: content.contentType,
          content: content.content,
          contentId: summary.inline ? summary.contentId : null,
        });
      }
    }
    return kept;
  }

  return {
    /** Writes a draft (a new one, or `existingId` again): its bytes as they would be sent. */
    async saveDraft(
      mailbox: MailboxRow,
      draft: ParsedMailDraft,
      files: readonly UploadedFile[],
      existingId?: string,
    ): Promise<MessageView> {
      const from = draft.from.toLowerCase();
      if (!mailboxes.sendingAddresses(mailbox).includes(from)) {
        throw new HTTPException(400, {
          message: 'It can only be sent from the mailbox or one of its aliases.',
        });
      }
      if (draft.to.length + draft.cc.length + draft.bcc.length > MAIL_RECIPIENTS_MAX) {
        throw new HTTPException(400, { message: `At most ${MAIL_RECIPIENTS_MAX} recipients.` });
      }
      const existing = existingId ? draftOf(mailbox, existingId) : undefined;
      const backend = backends.of(mailbox);
      const answered = draft.replyTo ? await backend.read(draft.replyTo) : undefined;
      if (draft.replyTo && !answered) {
        throw new HTTPException(400, { message: 'The message it answers is not in this mailbox.' });
      }
      const attachments = [
        ...(await keptAttachments(
          mailbox,
          [existing?.id ?? null, draft.forwardOf],
          draft.keepAttachments,
        )),
        ...files.map((file) => ({
          name: file.name,
          contentType: file.type || 'application/octet-stream',
          content: file.bytes,
        })),
      ];
      const composed = await composeMessage({
        draft: { ...draft, from },
        fromName: mailbox.name,
        replyHeaders: answered
          ? { messageId: answered.data.messageId, references: answered.data.references }
          : null,
        attachments,
        messageIdHost: domainOf(from),
        keepBcc: true,
        date: now(),
      });
      if (composed.raw.length > MAIL_MAX_MESSAGE_BYTES) {
        throw new HTTPException(413, { message: 'The message is larger than 35 MB.' });
      }
      const drafts = messages.folderByRole(mailbox.id, 'drafts');
      if (!drafts) throw new HTTPException(409, { message: 'This mailbox has no drafts folder.' });
      const row = await messages.insert({
        id: existing?.id,
        mailboxId: mailbox.id,
        folderId: drafts.id,
        raw: composed.raw,
        summary: await summarize(composed.raw),
        seen: true,
        draft: true,
        replyToMessage: draft.replyTo,
        forwardOf: draft.forwardOf,
      });
      return viewOfRow(row);
    },

    /** Sends a draft now, or schedules it. */
    async send(
      mailbox: MailboxRow,
      draftId: string,
      actorId: string,
      at: Date | null,
    ): Promise<MailSendResult> {
      const row = draftOf(mailbox, draftId);
      if (at && at.getTime() > now().getTime() + 30_000) {
        messages.update(row.id, { scheduledAt: at, scheduledBy: actorId });
        return { id: row.id, state: 'scheduled' };
      }
      return this.sendNow(mailbox, row, actorId);
    },

    async sendNow(mailbox: MailboxRow, row: MessageRow, actorId: string): Promise<MailSendResult> {
      const recipients = [
        ...new Set([...row.to, ...row.cc, ...row.bcc].map(({ address }) => address.toLowerCase())),
      ];
      if (recipients.length === 0)
        throw new HTTPException(400, { message: 'The message has no recipient.' });
      const from = row.from?.address.toLowerCase();
      if (!from || !mailboxes.sendingAddresses(mailbox).includes(from)) {
        throw new HTTPException(400, {
          message: 'It can only be sent from the mailbox or one of its aliases.',
        });
      }
      const raw = await messages.raw(row.id);
      const outgoing = withoutHeaders(raw, ['bcc']);
      let sentId: string;
      if (mailbox.source === 'hosted') {
        if (!canSend(mailbox)) {
          throw new HTTPException(409, {
            message: "The mailbox's domain doesn't check: it can't send for now.",
          });
        }
        const signed = await outbound.sign(outgoing, from);
        if (!signed)
          throw new HTTPException(409, { message: "The sender's domain can't send for now." });
        outbound.reserve(mailbox.id, recipients.length);
        const local: MailboxRow[] = [];
        const unknown: string[] = [];
        const remote: string[] = [];
        for (const address of recipients) {
          if (!mailboxes.receivesFor(domainOf(address))) remote.push(address);
          else {
            const target = mailboxes.recipient(address);
            if (target) local.push(target);
            else unknown.push(address);
          }
        }
        const sent = messages.folderByRole(mailbox.id, 'sent');
        if (sent) {
          messages.move(row, sent);
          messages.update(row.id, {
            draft: false,
            seen: true,
            scheduledAt: null,
            scheduledBy: null,
            sentBy: actorId === mailbox.ownerId ? null : actorId,
            date: now(),
          });
          sentId = row.id;
        } else {
          await messages.delete([row.id]);
          sentId = row.id;
        }
        if (local.length > 0) await delivery.deliver({ raw: signed, mailboxes: local });
        if (remote.length > 0) {
          await outbound.enqueue({
            mailboxId: mailbox.id,
            envelopeFrom: from,
            recipients: remote,
            subject: row.subject,
            raw: signed,
          });
        }
        if (unknown.length > 0) {
          const notice = await deliveryNotice({
            kind: 'failed',
            hostname: settings.hostname(),
            to: from,
            subject: row.subject,
            recipients: unknown.map((address) => ({
              address,
              error: '550 5.1.1 No such mailbox here.',
            })),
            original: outgoing,
          });
          await delivery.notify(mailbox.id, notice);
        }
      } else {
        const password = mailboxes.passwordOf(mailbox);
        if (!mailbox.smtp || !mailbox.username || !password) {
          throw new HTTPException(409, {
            message: "This mailbox's password must be entered again.",
          });
        }
        try {
          const result = await smtp(
            {
              host: mailbox.smtp.host,
              port: mailbox.smtp.port,
              security: mailbox.smtp.security,
              name: settings.hostname(),
              auth: { user: mailbox.username, pass: password },
              requireTls: mailbox.smtp.security !== 'none',
            },
            { from, to: recipients },
            outgoing,
          );
          if (result.accepted.length === 0) {
            throw new SmtpError(
              result.rejected[0]?.response ?? 'Every recipient was refused.',
              true,
            );
          }
        } catch (error) {
          throw new HTTPException(502, {
            message: `The mailbox's server refused to send: ${(error as Error).message}`,
          });
        }
        sentId = row.id;
        if (!SAVES_SENT_ITSELF.includes(mailbox.smtp.host)) {
          const appended = await backends
            .imap(mailbox)
            .append('sent', raw, ['\\Seen'])
            .catch((error: unknown) => {
              logger?.warn({ err: error, mailboxId: mailbox.id }, 'Could not file a sent message');
              return null;
            });
          if (appended) sentId = appended;
        }
        await messages.delete([row.id]);
      }
      if (row.replyToMessage) {
        await backends
          .of(mailbox)
          .update(row.replyToMessage, { answered: true })
          .catch(() => undefined);
      }
      void activity?.record({
        level: 'info',
        action: 'mail:message-sent',
        accountId: actorId,
        details: { mailboxId: mailbox.id, recipients: recipients.length },
      });
      return { id: sentId, state: 'sent' };
    },

    /** Sends the drafts whose time came; one failing is left a draft, unscheduled. */
    async sendScheduled(): Promise<void> {
      for (const row of messages.scheduledDue(now())) {
        const mailbox = mailboxes.find(row.mailboxId);
        if (!mailbox) continue;
        try {
          await this.sendNow(mailbox, row, row.scheduledBy ?? mailbox.ownerId);
        } catch (error) {
          messages.update(row.id, { scheduledAt: null, scheduledBy: null });
          logger?.warn({ err: error, messageId: row.id }, 'A scheduled message could not be sent');
          void activity?.record({
            level: 'warn',
            action: 'mail:delivery-failed',
            accountId: row.scheduledBy,
            details: { mailboxId: mailbox.id, reason: (error as Error).message },
          });
        }
      }
    },
  };
}

export type SendingService = ReturnType<typeof createSendingService>;
