import { HTTPException } from 'hono/http-exception';
import type { EmailRepository } from '../emails/email.repository';
import { createLocalBackend } from '../emails/local-backend';
import type { Unsubscriptions } from '../emails/unsubscriptions';
import { createImapBackend } from '../imap/imap-backend';
import type { ImapPool } from '../imap/imap-pool';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';

export type LocalBackend = ReturnType<typeof createLocalBackend>;
export type ImapBackend = ReturnType<typeof createImapBackend>;

/** Each mailbox's backend: the app's store, or its IMAP server (and the app's store for drafts). */
export function createBackends({
  emails,
  mailboxes,
  pool,
  unsubscriptions,
  now = () => new Date(),
}: {
  emails: EmailRepository;
  mailboxes: MailboxService;
  pool: ImapPool;
  unsubscriptions: Unsubscriptions;
  now?: () => Date;
}) {
  const unreadCache = new Map<string, number>();

  function local(row: MailboxRow): LocalBackend {
    return createLocalBackend(row.id, emails);
  }

  function imap(row: MailboxRow): ImapBackend {
    if (row.source !== 'imap' || !row.imap || !row.username) {
      throw new Error(`Mailbox ${row.id} is not linked over IMAP.`);
    }
    return createImapBackend({
      mailboxId: row.id,
      account: () => {
        const current = mailboxes.require(row.id);
        const password = mailboxes.passwordOf(current);
        if (!password || !current.imap || !current.username) {
          throw new HTTPException(409, {
            message: "This mailbox's password must be entered again (its key changed).",
          });
        }
        return { endpoint: current.imap, username: current.username, password };
      },
      pool,
      local: local(row),
      onLinkState: (error, refused) => mailboxes.setLinkState(row.id, error, refused, now()),
      addresses: () => mailboxes.sendingAddresses(mailboxes.require(row.id)),
      unsubscribedAt: (sender) => unsubscriptions.at(row.id, sender),
      unreadCache,
    });
  }

  return {
    local,
    imap,
    of(row: MailboxRow): LocalBackend | ImapBackend {
      return row.source === 'imap' ? imap(row) : local(row);
    },
    forget(mailboxId: string) {
      unreadCache.delete(mailboxId);
      pool.release(mailboxId);
    },
  };
}

export type Backends = ReturnType<typeof createBackends>;
