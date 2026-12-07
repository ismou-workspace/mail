import { HTTPException } from 'hono/http-exception';
import { createImapBackend } from '../imap/imap-backend';
import type { ImapPool } from '../imap/imap-pool';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import { createLocalBackend } from '../messages/local-backend';
import type { MessageRepository } from '../messages/message.repository';

export type LocalBackend = ReturnType<typeof createLocalBackend>;
export type ImapBackend = ReturnType<typeof createImapBackend>;

/** Each mailbox's backend: the app's store, or its IMAP server (and the app's store for drafts). */
export function createBackends({
  messages,
  mailboxes,
  pool,
}: {
  messages: MessageRepository;
  mailboxes: MailboxService;
  pool: ImapPool;
}) {
  const unreadCache = new Map<string, number>();

  function local(row: MailboxRow): LocalBackend {
    return createLocalBackend(row.id, messages);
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
      drafts: local(row),
      onLinkState: (error) => {
        if ((mailboxes.find(row.id)?.linkError ?? null) !== error)
          mailboxes.setLinkError(row.id, error);
      },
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
