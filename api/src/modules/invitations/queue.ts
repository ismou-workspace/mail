import { CORE_API_PATHS, fillPath } from '@ismou-workspace/contracts';
import { MAIL_INVITATION_ACTIONS, MAIL_INVITATION_TYPE_ID } from '@ismou-workspace/mail-contracts';
import type { Logger } from '@ismou-workspace/server-kit';
import { asc, eq, lte } from 'drizzle-orm';
import type { MailDatabase } from '../../database/mail-database';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import { invitationQueue } from './invitation.entity';

const MINUTE_MS = 60_000;
/** Minutes before each new try; hourly after the last. */
const RETRIES_MIN = [1, 5, 30];
const GIVE_UP_MS = 2 * 24 * 60 * MINUTE_MS;
/** At most this many at one run. */
const AT_A_TIME = 100;

export interface InvitationQueueOptions {
  /** The mail app's manifest id. */
  appId: string;
  database: MailDatabase;
  mailboxes: MailboxService;
  /** The core, called as the app itself. */
  asApp: (path: string, init: RequestInit) => Promise<Response>;
  /** Something waits. */
  onQueued?: () => void;
  logger?: Logger;
  now?: () => Date;
}

/**
 * Has Calendar apply what arriving invitations allow (`process` on `mail.invitation`). Without
 * a calendar to ask, or with the email gone, nothing is lost: its card still acts by hand.
 */
export function createInvitationQueue({
  appId,
  database,
  mailboxes,
  asApp,
  onQueued,
  logger,
  now = () => new Date(),
}: InvitationQueueOptions) {
  let running: Promise<void> | undefined;

  /** `true`: done with it; `false`: worth another try. */
  async function ask(emailId: string, ownerId: string): Promise<boolean> {
    const path = fillPath(CORE_API_PATHS.entityAction, {
      type: MAIL_INVITATION_TYPE_ID,
      providerId: appId,
      ownerId,
      entityId: emailId,
      action: MAIL_INVITATION_ACTIONS.process,
    });
    try {
      const response = await asApp(`${path}?kind=invitation`, { method: 'POST' });
      return response.ok || response.status === 404 || response.status === 409;
    } catch (error) {
      logger?.warn({ err: error }, 'An invitation could not be applied yet');
      return false;
    }
  }

  async function sendDue(): Promise<void> {
    const due = database
      .select()
      .from(invitationQueue)
      .where(lte(invitationQueue.nextAt, now()))
      .orderBy(asc(invitationQueue.createdAt))
      .limit(AT_A_TIME)
      .all();
    for (const row of due) {
      const mailbox = mailboxes.find(row.mailboxId);
      const done = !mailbox || (await ask(row.emailId, mailbox.ownerId));
      const at = now().getTime();
      const of = eq(invitationQueue.emailId, row.emailId);
      if (done || at - row.createdAt.getTime() >= GIVE_UP_MS) {
        database.delete(invitationQueue).where(of).run();
      } else {
        const wait = (RETRIES_MIN[row.attempts] ?? 60) * MINUTE_MS;
        database
          .update(invitationQueue)
          .set({ attempts: row.attempts + 1, nextAt: new Date(at + wait) })
          .where(of)
          .run();
      }
    }
  }

  return {
    add(mailbox: MailboxRow, emailId: string): void {
      const at = now();
      database
        .insert(invitationQueue)
        .values({ emailId, mailboxId: mailbox.id, nextAt: at, createdAt: at })
        .onConflictDoNothing()
        .run();
      onQueued?.();
    },

    /** One run at a time. */
    run(): Promise<void> {
      running ??= sendDue().finally(() => {
        running = undefined;
      });
      return running;
    },
  };
}
