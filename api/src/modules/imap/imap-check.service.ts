import type { MailboxCheckResult } from '@ismou-workspace/mail-contracts';
import type { Logger } from '@ismou-workspace/server-kit';
import type { MailChanges } from '../changes/mail-changes';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { MailNotices } from '../notifications/mail-notices';
import { type PreferencesService, senderMatches } from '../preferences/preferences.service';
import type { Backends } from '../providers/backends';

const HOUR_MS = 60 * 60 * 1000;
/** A mailbox asked about this recently answers with what was found then. */
const ASKED_AGAIN_MS = 10_000;
/** A mailbox silent this long is said so, once. */
const DOWN_MS = 24 * HOUR_MS;
const AT_A_TIME = 5;

export interface ImapCheckOptions {
  mailboxes: MailboxService;
  backends: Backends;
  preferences: PreferencesService;
  notices: () => MailNotices;
  changes?: MailChanges;
  /** A new email carries a calendar. */
  onInvitation?: (mailbox: MailboxRow, emailId: string) => void;
  logger?: Logger;
  now?: () => Date;
}

/** Asks linked mailboxes' servers for new mail. */
export function createImapCheck({
  mailboxes,
  backends,
  preferences,
  notices,
  changes,
  onInvitation,
  logger,
  now = () => new Date(),
}: ImapCheckOptions) {
  const running = new Map<string, Promise<MailboxCheckResult>>();

  function resultOf(row: MailboxRow, newEmails: number, message: string | null) {
    return {
      state: message === null ? 'ok' : 'error',
      newEmails,
      message,
      checkedAt: row.checkedAt?.toISOString() ?? null,
      triedAt: (row.triedAt ?? now()).toISOString(),
    } satisfies MailboxCheckResult;
  }

  /** What arrived since the last check: the blocked go to the spam, the others are told. */
  async function newMail(row: MailboxRow): Promise<number> {
    const backend = backends.imap(row);
    const since =
      row.inboxUidValidity !== null && row.inboxUidNext !== null
        ? { uidValidity: row.inboxUidValidity, uidNext: row.inboxUidNext }
        : null;
    const found = await backend.newMail(since);
    const { blockedSenders } = preferences.get(row.ownerId);
    const arrived = [];
    for (const { id, data } of found.emails) {
      if (data.from && senderMatches(data.from.address, blockedSenders)) {
        await backend.move(id, 'spam').catch((error: unknown) => {
          logger?.warn(
            { err: error, mailboxId: row.id },
            'Could not file a blocked sender’s email',
          );
        });
        continue;
      }
      changes?.emails(row, 'created', id);
      if (data.invitation) onInvitation?.(row, id);
      if (data.unread) {
        arrived.push({ id, from: data.from, subject: data.subject, needsReply: data.needsReply });
      }
    }
    notices().newEmails(row, arrived);
    const at = now();
    mailboxes.recordCheck(row.id, {
      triedAt: at,
      checkedAt: at,
      inboxUidValidity: found.uidValidity,
      inboxUidNext: found.uidNext,
    });
    if (found.unreadChanged && arrived.length === 0) changes?.mailbox(row);
    return found.emails.length;
  }

  async function run(row: MailboxRow): Promise<MailboxCheckResult> {
    let count = 0;
    let message: string | null = null;
    try {
      count = await newMail(row);
    } catch (error) {
      mailboxes.recordCheck(row.id, { triedAt: now() });
      message = (error as Error).message;
      logger?.debug({ err: error, mailboxId: row.id }, 'A linked mailbox could not be checked');
    }
    const current = mailboxes.require(row.id);
    const since = current.failingSince?.getTime();
    if (since !== undefined && !current.failingNotified && now().getTime() - since >= DOWN_MS) {
      notices().mailboxDown(current);
      mailboxes.recordCheck(row.id, { failingNotified: true });
    }
    return resultOf(current, count, message);
  }

  /** One check of a mailbox at a time. */
  function once(row: MailboxRow): Promise<MailboxCheckResult> {
    let check = running.get(row.id);
    if (!check) {
      check = run(row).finally(() => running.delete(row.id));
      running.set(row.id, check);
    }
    return check;
  }

  return {
    /** Asked for by its reader: at most every 10 s. */
    async check(row: MailboxRow): Promise<MailboxCheckResult> {
      if (row.triedAt && now().getTime() - row.triedAt.getTime() < ASKED_AGAIN_MS)
        return resultOf(row, 0, row.linkError);
      return once(row);
    },

    /** Every linked mailbox, 5 at a time: one that refused the password, once an hour. */
    async checkDue(): Promise<void> {
      const due = mailboxes
        .linked()
        .filter(
          (row) =>
            !row.signInRefused ||
            !row.triedAt ||
            now().getTime() - row.triedAt.getTime() >= HOUR_MS,
        );
      const next = async () => {
        for (let row = due.shift(); row; row = due.shift()) {
          await once(row).catch((error: unknown) => {
            logger?.warn({ err: error, mailboxId: row?.id }, 'A mailbox check failed');
          });
        }
      };
      await Promise.all(Array.from({ length: AT_A_TIME }, next));
    },
  };
}

export type ImapCheck = ReturnType<typeof createImapCheck>;
