import type { CoreActivityClient } from '@ismou-workspace/app-server';
import { MAIL_RECIPIENTS_MAX, type MailDelivery } from '@ismou-workspace/mail-contracts';
import type { Logger } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { DeliveryService } from '../inbound/delivery.service';
import { domainOf, type MailboxRow, type MailboxService } from '../mailboxes/mailbox.service';
import { deliveryNotice } from '../outbound/notices';
import type { OutboundService } from '../outbound/outbound.service';
import { SmtpError, type SmtpTarget, smtpSend } from '../outbound/smtp-client';
import type { Backends } from '../providers/backends';
import type { ServerSettingsService } from '../settings/server-settings.service';
import type { EmailRepository, EmailRow } from './email.repository';
import { withoutHeaders } from './raw-headers';

/** Servers that file what they send in the sent folder themselves: appending would copy it twice. */
const SAVES_SENT_ITSELF = [
  'smtp.gmail.com',
  'smtp.googlemail.com',
  'smtp.office365.com',
  'smtp-mail.outlook.com',
];

export interface DispatchOptions {
  emails: EmailRepository;
  mailboxes: MailboxService;
  backends: Backends;
  outbound: OutboundService;
  delivery: DeliveryService;
  settings: ServerSettingsService;
  canSend: (mailbox: MailboxRow) => boolean;
  activity?: CoreActivityClient;
  changes?: MailChanges;
  logger?: Logger;
  smtp?: (
    target: SmtpTarget,
    envelope: { from: string; to: string[] },
    raw: Buffer,
  ) => ReturnType<typeof smtpSend>;
  now?: () => Date;
}

/**
 * How a draft leaves: through the platform's own server for a hosted mailbox (signed, delivered
 * at once to the mailboxes here, queued for the others), through its SMTP server for a linked
 * one.
 */
export function createDispatch({
  emails,
  mailboxes,
  backends,
  outbound,
  delivery,
  settings,
  canSend,
  activity,
  changes,
  logger,
  smtp = smtpSend,
  now = () => new Date(),
}: DispatchOptions) {
  /** What a draft needs to leave, or why it can't. */
  function check(mailbox: MailboxRow, row: EmailRow) {
    const recipients = [
      ...new Set([...row.to, ...row.cc, ...row.bcc].map(({ address }) => address.toLowerCase())),
    ];
    if (recipients.length === 0)
      throw new HTTPException(400, { message: 'The email has no recipient.' });
    if (recipients.length > MAIL_RECIPIENTS_MAX)
      throw new HTTPException(400, { message: `At most ${MAIL_RECIPIENTS_MAX} recipients.` });
    const from = row.from?.address.toLowerCase();
    if (!from || !mailboxes.sendingAddresses(mailbox).includes(from)) {
      throw new HTTPException(400, {
        message: 'It can only be sent from the mailbox or one of its aliases.',
      });
    }
    if (mailbox.source === 'hosted') {
      if (!canSend(mailbox)) {
        throw new HTTPException(409, {
          message: "The mailbox's domain doesn't check: it can't send for now.",
        });
      }
      if (!outbound.canSign(from))
        throw new HTTPException(409, { message: "The sender's domain can't send for now." });
      outbound.checkLimit(mailbox.id, recipients.length);
    } else if (!mailbox.smtp || !mailbox.username || !mailboxes.passwordOf(mailbox)) {
      throw new HTTPException(409, { message: "This mailbox's password must be entered again." });
    }
    return { recipients, from };
  }

  /** Whether it was thrown away while being made ready. */
  const stillLeaving = (row: EmailRow) => Boolean(emails.find(row.id)?.scheduledAt);

  async function sendHosted(
    mailbox: MailboxRow,
    row: EmailRow,
    actorId: string,
    { recipients, from }: ReturnType<typeof check>,
  ): Promise<boolean> {
    const outgoing = withoutHeaders(await emails.raw(row.id), ['bcc']);
    const signed = await outbound.sign(outgoing, from);
    if (!signed)
      throw new HTTPException(409, { message: "The sender's domain can't send for now." });
    if (!stillLeaving(row)) return false;
    outbound.reserve(mailbox.id, recipients.length);
    const local: MailboxRow[] = [];
    const unknown: { address: string; error: string }[] = [];
    const remote: string[] = [];
    for (const address of recipients) {
      if (!mailboxes.receivesFor(domainOf(address))) remote.push(address);
      else {
        const target = mailboxes.recipient(address);
        if (target) local.push(target);
        else unknown.push({ address, error: '550 5.1.1 No such mailbox here.' });
      }
    }
    const sent = emails.folderByRole(mailbox.id, 'sent');
    if (!sent) throw new HTTPException(409, { message: 'This mailbox has no sent folder.' });
    // With recipients elsewhere, the queue reports these failures and tells the sender.
    const failed: MailDelivery | null =
      unknown.length > 0 && remote.length === 0
        ? {
            state: 'failed',
            recipients: unknown.map((entry) => ({ ...entry, state: 'failed' })),
            since: now().toISOString(),
            nextAttemptAt: null,
            givesUpAt: null,
          }
        : null;
    emails.move(row, sent);
    emails.update(row.id, {
      draft: false,
      seen: true,
      scheduledAt: null,
      scheduledBy: null,
      held: false,
      sendError: null,
      delivery: failed,
      sentBy: actorId === mailbox.ownerId ? null : actorId,
      date: now(),
    });
    // Sent from here by the mailbox it names: nothing to check.
    if (local.length > 0) {
      await delivery.deliver({ raw: signed, mailboxes: local, senderVerified: true });
    }
    if (remote.length > 0) {
      await outbound.enqueue({
        mailboxId: mailbox.id,
        emailId: row.id,
        envelopeFrom: from,
        recipients: remote,
        failed: unknown,
        subject: row.subject,
        raw: signed,
      });
    } else if (unknown.length > 0) {
      const notice = await deliveryNotice({
        kind: 'failed',
        hostname: settings.hostname(),
        to: from,
        subject: row.subject,
        recipients: unknown,
        original: outgoing,
      });
      await delivery.notify(mailbox.id, notice);
    }
    return true;
  }

  async function sendLinked(
    mailbox: MailboxRow,
    row: EmailRow,
    { recipients, from }: ReturnType<typeof check>,
  ): Promise<boolean> {
    const raw = await emails.raw(row.id);
    if (!stillLeaving(row)) return false;
    const server = mailbox.smtp as NonNullable<MailboxRow['smtp']>;
    try {
      const result = await smtp(
        {
          host: server.host,
          port: server.port,
          security: server.security,
          name: settings.hostname(),
          auth: { user: mailbox.username as string, pass: mailboxes.passwordOf(mailbox) as string },
          requireTls: server.security !== 'none',
        },
        { from, to: recipients },
        withoutHeaders(raw, ['bcc']),
      );
      if (result.accepted.length === 0) {
        throw new SmtpError(result.rejected[0]?.response ?? 'Every recipient was refused.', true);
      }
    } catch (error) {
      throw new HTTPException(502, {
        message: `The mailbox's server refused to send: ${(error as Error).message}`,
      });
    }
    if (!SAVES_SENT_ITSELF.includes(server.host)) {
      await backends
        .imap(mailbox)
        .append('sent', raw, ['\\Seen'])
        .catch((error: unknown) => {
          logger?.warn({ err: error, mailboxId: mailbox.id }, 'Could not file a sent email');
        });
    }
    await emails.delete([row.id]);
    return true;
  }

  return {
    check,

    /** Sends a draft whose time came: nothing, when it was thrown away meanwhile. */
    async send(mailbox: MailboxRow, row: EmailRow, actorId: string): Promise<void> {
      const sendable = check(mailbox, row);
      const left =
        mailbox.source === 'hosted'
          ? await sendHosted(mailbox, row, actorId, sendable)
          : await sendLinked(mailbox, row, sendable);
      if (!left) return;
      if (row.replyToEmail) {
        await backends
          .of(mailbox)
          .update(row.replyToEmail, { answered: true })
          .catch(() => undefined);
      }
      // The draft sent (filed, or gone), its copy in the sent folder, the email it answers.
      changes?.emails(mailbox, 'updated');
      void activity?.record({
        level: 'info',
        action: 'mail:email-sent',
        accountId: actorId,
        details: { mailboxId: mailbox.id, recipients: sendable.recipients.length },
      });
    },
  };
}

export type Dispatch = ReturnType<typeof createDispatch>;
