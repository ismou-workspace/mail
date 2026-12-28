import type { CoreActivityClient } from '@ismou-workspace/app-server';
import {
  MAIL_MAX_EMAIL_BYTES,
  MAIL_RECIPIENTS_MAX,
  type MailSendResult,
  type ParsedMailDraft,
} from '@ismou-workspace/mail-contracts';
import { type ComposedAttachment, composeEmail } from '@ismou-workspace/mail-contracts/mime';
import type { Logger } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import { parseImapEmailId } from '../imap/imap-backend';
import { domainOf, type MailboxRow, type MailboxService } from '../mailboxes/mailbox.service';
import type { PreferencesService } from '../preferences/preferences.service';
import type { Backends } from '../providers/backends';
import type { EmailView } from '../providers/mail-backend';
import type { ServerSettingsService } from '../settings/server-settings.service';
import type { Dispatch } from './dispatch';
import type { EmailRepository, EmailRow } from './email.repository';
import { attachmentOf, summarize } from './email-parsing';
import { viewOfRow } from './local-backend';
import type { Unsubscriptions } from './unsubscriptions';

/** Sent further ahead than this, an email is scheduled; else it is held for the undo time. */
const SCHEDULED_FROM_MS = 30_000;

export interface SendingServiceOptions {
  emails: EmailRepository;
  mailboxes: MailboxService;
  backends: Backends;
  dispatch: Dispatch;
  settings: ServerSettingsService;
  preferences: PreferencesService;
  unsubscriptions: Unsubscriptions;
  /** An email now waits to leave. */
  onWaiting?: () => void;
  /** A waiting email could not leave. */
  onFailed?: (mailbox: MailboxRow, email: EmailRow) => void;
  activity?: CoreActivityClient;
  changes?: MailChanges;
  logger?: Logger;
  now?: () => Date;
}

/** A file sent with a draft, as uploaded. */
export interface UploadedFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/**
 * Drafts and their sending. Every draft is the app's (a linked mailbox's too) until it goes.
 * None goes during the call that sends it: it waits, for the sender's undo time or until the
 * time set, and can be taken back until it leaves.
 */
export function createSendingService({
  emails,
  mailboxes,
  backends,
  dispatch,
  preferences,
  settings,
  unsubscriptions,
  onWaiting,
  onFailed,
  activity,
  changes,
  logger,
  now = () => new Date(),
}: SendingServiceOptions) {
  /** The emails leaving now: too late to take them back. */
  const leaving = new Set<string>();

  const alreadySent = () =>
    new HTTPException(409, { message: 'This email has already been sent.' });

  function draftOf(mailbox: MailboxRow, id: string): EmailRow {
    const row = emails.find(id);
    if (!row || row.mailboxId !== mailbox.id)
      throw new HTTPException(404, { message: 'No such email.' });
    if (!row.draft)
      throw new HTTPException(400, { message: 'Only a draft can be changed or sent.' });
    return row;
  }

  /** What a draft already answers, from its own headers: the email may have moved or gone. */
  function headersOf({ inReplyTo, references }: EmailRow) {
    if (!inReplyTo) return null;
    return { messageId: inReplyTo, references: references.filter((one) => one !== inReplyTo) };
  }

  /** The files a draft keeps: its own (or the forwarded email's), by attachment id. */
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
          'attachment' in backend && parseImapEmailId(source)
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

  /** Takes a waiting email back. No `await` between its check and its write. */
  function cancelSend(mailbox: MailboxRow, id: string): void {
    const row = emails.find(id);
    if (!row || row.mailboxId !== mailbox.id)
      throw new HTTPException(404, { message: 'No such email.' });
    if (leaving.has(id) || !row.draft) throw alreadySent();
    if (!row.scheduledAt) return;
    emails.update(id, { scheduledAt: null, scheduledBy: null, held: false });
    unsubscriptions.takeBack(id);
    changes?.emails(mailbox, 'updated', id);
  }

  /** A waiting email that could not leave is a draft again, unread, that says why. */
  function giveBack(mailbox: MailboxRow, row: EmailRow, error: Error) {
    if (emails.find(row.id)?.draft) {
      emails.update(row.id, {
        scheduledAt: null,
        scheduledBy: null,
        held: false,
        sendError: error.message,
        seen: false,
      });
      changes?.emails(mailbox, 'updated', row.id);
      unsubscriptions.takeBack(row.id);
      onFailed?.(mailbox, row);
    }
    logger?.warn({ err: error, emailId: row.id }, 'A waiting email could not be sent');
    void activity?.record({
      level: 'warn',
      action: 'mail:delivery-failed',
      accountId: row.scheduledBy,
      details: { mailboxId: mailbox.id, reason: error.message },
    });
  }

  return {
    cancelSend,

    /** Writes a draft (a new one, or `existingId` again): its bytes as they would be sent. */
    async saveDraft(
      mailbox: MailboxRow,
      draft: ParsedMailDraft,
      files: readonly UploadedFile[],
      existingId?: string,
    ): Promise<EmailView> {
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
      // What is edited never leaves half-written.
      if (existing?.scheduledAt || (existing && leaving.has(existing.id)))
        cancelSend(mailbox, existing.id);
      const backend = backends.of(mailbox);
      // A draft taken up again doesn't say what it answers or forwards: it still does.
      const replyTo = draft.replyTo ?? existing?.replyToEmail ?? null;
      const forwardOf = draft.forwardOf ?? existing?.forwardOf ?? null;
      const answered = replyTo ? await backend.read(replyTo) : undefined;
      if (replyTo && !answered && replyTo !== existing?.replyToEmail) {
        throw new HTTPException(400, { message: 'The email it answers is not in this mailbox.' });
      }
      const attachments = [
        ...(await keptAttachments(
          mailbox,
          [existing?.id ?? null, forwardOf],
          draft.keepAttachments,
        )),
        ...files.map((file) => ({
          name: file.name,
          contentType: file.type || 'application/octet-stream',
          content: file.bytes,
        })),
      ];
      const composed = await composeEmail({
        draft: { ...draft, from },
        fromName: mailbox.name,
        replyHeaders: answered
          ? { messageId: answered.data.messageId, references: answered.data.references }
          : existing && headersOf(existing),
        attachments,
        messageIdHost: domainOf(from),
        keepBcc: true,
        date: now(),
      });
      const limit = Math.min(MAIL_MAX_EMAIL_BYTES, settings.get().maxEmailBytes);
      if (composed.raw.length > limit) {
        const megabytes = Math.floor(limit / (1024 * 1024));
        throw new HTTPException(413, { message: `The email is larger than ${megabytes} MB.` });
      }
      const drafts = emails.folderByRole(mailbox.id, 'drafts');
      if (!drafts) throw new HTTPException(409, { message: 'This mailbox has no drafts folder.' });
      const row = await emails.insert({
        id: existing?.id,
        mailboxId: mailbox.id,
        folderId: drafts.id,
        raw: composed.raw,
        summary: await summarize(composed.raw),
        seen: true,
        draft: true,
        replyToEmail: replyTo,
        forwardOf,
      });
      changes?.emails(mailbox, existing ? 'updated' : 'created', row.id);
      return viewOfRow(row);
    },

    /** Holds a draft for the actor's undo time, or schedules it at `at`. */
    send(mailbox: MailboxRow, draftId: string, actorId: string, at: Date | null): MailSendResult {
      const row = draftOf(mailbox, draftId);
      if (leaving.has(row.id)) throw alreadySent();
      dispatch.check(mailbox, row);
      const held = !at || at.getTime() <= now().getTime() + SCHEDULED_FROM_MS;
      const scheduledAt = held
        ? new Date(now().getTime() + preferences.get(actorId).undoSeconds * 1000)
        : (at as Date);
      emails.update(row.id, { scheduledAt, scheduledBy: actorId, held, sendError: null });
      changes?.emails(mailbox, 'updated', row.id);
      onWaiting?.();
      return { id: row.id, state: held ? 'held' : 'scheduled', at: scheduledAt.toISOString() };
    },

    /** When the next email leaves, those leaving now aside. */
    nextDue: (): Date | null => emails.nextScheduledAt([...leaving]),

    /** Sends the drafts whose time came. */
    async sendScheduled(): Promise<void> {
      for (const { id } of emails.scheduledDue(now())) {
        // Read again: another run, or its sender, may have taken it since.
        const row = emails.find(id);
        if (leaving.has(id) || !row?.scheduledAt || row.scheduledAt > now()) continue;
        const mailbox = mailboxes.find(row.mailboxId);
        if (!mailbox) continue;
        leaving.add(id);
        try {
          await dispatch.send(mailbox, row, row.scheduledBy ?? mailbox.ownerId);
        } catch (error) {
          giveBack(mailbox, row, error as Error);
        } finally {
          leaving.delete(id);
        }
      }
    },
  };
}

export type SendingService = ReturnType<typeof createSendingService>;
