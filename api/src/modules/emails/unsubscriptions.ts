import { and, eq } from 'drizzle-orm';
import type { MailDatabase } from '../../database/mail-database';
import { unsubscriptions } from './unsubscription.entity';

/** The senders each mailbox unsubscribed from. */
export function createUnsubscriptions(database: MailDatabase) {
  return {
    at(mailboxId: string, sender: string): Date | null {
      const found = database
        .select({ at: unsubscriptions.at })
        .from(unsubscriptions)
        .where(
          and(
            eq(unsubscriptions.mailboxId, mailboxId),
            eq(unsubscriptions.sender, sender.toLowerCase()),
          ),
        )
        .get();
      return found?.at ?? null;
    },

    add(mailboxId: string, sender: string, at: Date, emailId: string | null): void {
      database
        .insert(unsubscriptions)
        .values({ mailboxId, sender: sender.toLowerCase(), at, emailId })
        .onConflictDoUpdate({
          target: [unsubscriptions.mailboxId, unsubscriptions.sender],
          set: { at, emailId },
        })
        .run();
    },

    /** The email asking to leave won't go: it didn't unsubscribe. */
    takeBack(emailId: string): void {
      database.delete(unsubscriptions).where(eq(unsubscriptions.emailId, emailId)).run();
    },
  };
}

export type Unsubscriptions = ReturnType<typeof createUnsubscriptions>;
