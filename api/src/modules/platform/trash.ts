import type { TrashEmptied } from '@ismou-workspace/contracts';
import type { Logger } from '@ismou-workspace/server-kit';
import type { MailChanges } from '../changes/mail-changes';
import type { MailboxService } from '../mailboxes/mailbox.service';
import type { Backends } from '../providers/backends';

export interface EmptyTrashOptions {
  mailboxes: MailboxService;
  backends: Backends;
  changes?: MailChanges;
  logger?: Logger;
}

/**
 * Empties the trash of every mailbox of an account's own, hosted and linked; spam stays. A
 * server that fails keeps its trash, and the others are emptied all the same.
 */
export function createEmptyTrash({ mailboxes, backends, changes, logger }: EmptyTrashOptions) {
  return async (accountId: string): Promise<TrashEmptied> => {
    const emptied: TrashEmptied = { items: 0, bytes: 0 };
    for (const row of mailboxes.owned(accountId)) {
      const backend = backends.of(row);
      try {
        const entries = await backend.entries('trash');
        if (entries.length === 0) continue;
        await backend.emptyFolder('trash');
        emptied.items += entries.length;
        emptied.bytes += entries.reduce((total, { size }) => total + size, 0);
        changes?.emails(row, 'deleted');
      } catch (error) {
        logger?.warn({ err: error, mailboxId: row.id }, 'A trash could not be emptied');
      }
    }
    return emptied;
  };
}
