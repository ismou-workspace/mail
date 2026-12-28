import {
  callEntityOperation,
  entityTarget,
  useAppSession,
  useUndoable,
} from '@ismou-workspace/app-react';
import { MAILBOX_OPERATIONS } from '@ismou-workspace/mail-contracts';
import { Button, Dialog } from '@ismou-workspace/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { type MailboxEntity, useMailboxAbilities } from '../mailboxes/use-mailboxes';
import { useFailure } from '../shell/use-failure';
import { refreshMail } from './use-emails';

/** Which of the folders that empty themselves. */
export type Emptied = 'trash' | 'spam';

/** What empties: the mailboxes listed that the account may write to, not those shared with it. */
export function useEmptying(mailboxes: readonly MailboxEntity[], folder: Emptied) {
  const t = useMessages();
  const { account } = useAppSession();
  const abilitiesOf = useMailboxAbilities();
  const queryClient = useQueryClient();
  const { done } = useUndoable();
  const fail = useFailure();
  const targets = mailboxes.filter(
    (mailbox) =>
      mailbox.ownerId === account.id &&
      abilitiesOf(mailbox).write &&
      mailbox.data.capabilities.deleteForever,
  );
  const empty = async () => {
    try {
      await Promise.all(
        targets.map((mailbox) =>
          callEntityOperation(entityTarget(mailbox), MAILBOX_OPERATIONS.emptyFolder, {
            body: { folder },
          }),
        ),
      );
      done({ message: folder === 'trash' ? t.trash.trashEmptied : t.trash.spamEmptied });
    } catch (error) {
      fail(error);
    } finally {
      await refreshMail(queryClient);
    }
  };
  return { targets, empty };
}

/** The head of the Trash and of Spam: how long things are kept, and the button that empties. */
export function TrashHead({
  folder,
  mailboxes,
  count,
}: {
  folder: Emptied;
  /** The mailboxes listed. */
  mailboxes: readonly MailboxEntity[];
  /** How many emails are listed of those that would be deleted; `undefined`: more than shown. */
  count: number | undefined;
}) {
  const t = useMessages();
  const { targets, empty } = useEmptying(mailboxes, folder);
  const [asking, setAsking] = useState(false);
  const days = mailboxes.flatMap((mailbox) => mailbox.data.trashDays ?? []);
  const linked =
    mailboxes.length > 0 && mailboxes.every((mailbox) => mailbox.data.source !== 'hosted');
  const kept =
    folder === 'spam'
      ? t.trash.spamKept
      : linked
        ? t.trash.provider
        : days.length > 0
          ? t.trash.kept(Math.min(...days))
          : t.trash.forever;
  const label = folder === 'trash' ? t.trash.emptyTrash : t.trash.emptySpam;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <p>{kept}</p>
      {targets.length > 0 && count !== 0 && (
        <Button variant="danger" onClick={() => setAsking(true)}>
          {label}
        </Button>
      )}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={folder === 'trash' ? t.trash.askTrash : t.trash.askSpam}
        actions={
          <>
            <Button onClick={() => setAsking(false)}>{t.common.cancel}</Button>
            <Button
              variant="danger"
              onClick={() => {
                setAsking(false);
                void empty();
              }}
            >
              {label}
            </Button>
          </>
        }
      >
        <p>{count === undefined ? t.trash.consequenceAll : t.trash.consequence(count)}</p>
      </Dialog>
    </div>
  );
}
