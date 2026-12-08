import type { CoreChangesClient, EntityChangeInput } from '@ismou-workspace/app-server';
import { EMAIL_TYPE_ID, MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import type { MailLiveTopic } from '@ismou-workspace/mail-contracts/api';

type Change = EntityChangeInput['change'];

/** A mailbox, as far as a change says: which one, and whose. */
export interface ChangedMailbox {
  id: string;
  ownerId: string;
}

/**
 * What the app reports of the changes made outside the provider routes (see the SDK's live
 * updates): an email arrived, sent, cleaned up; a mailbox changed; a topic of its own data.
 * Fire and forget, as `platform.changes`, which it reaches once the platform is made.
 */
export function createMailChanges(changes: () => CoreChangesClient | undefined) {
  function mailbox(row: ChangedMailbox, change: Change = 'updated') {
    void changes()?.entity({
      type: MAILBOX_TYPE_ID,
      ownerId: row.ownerId,
      id: row.id,
      change,
      parentId: null,
    });
  }

  return {
    mailbox,

    /**
     * Emails of a mailbox changed: one (`id`), or some (`null`, too many to name). Its counts
     * changed with them.
     */
    emails(row: ChangedMailbox, change: Change, id: string | null = null) {
      void changes()?.entity({
        type: EMAIL_TYPE_ID,
        ownerId: row.ownerId,
        id,
        change,
        parentId: row.id,
      });
      mailbox(row);
    },

    /** Data of the app's own changed for one account (its preferences). */
    topic(topic: MailLiveTopic, accountId: string) {
      void changes()?.topic(accountId, topic);
    },

    /** Data of the app's own that every account shows changed (the domains, the administration). */
    shared(topic: MailLiveTopic) {
      void changes()?.topic(null, topic);
    },
  };
}

export type MailChanges = ReturnType<typeof createMailChanges>;
