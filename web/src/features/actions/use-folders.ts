import {
  entityKey,
  entityOperationUrl,
  entityQueryKeys,
  entityTarget,
} from '@ismou-workspace/app-react';
import {
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailFolder,
  MailFolderListSchema,
} from '@ismou-workspace/mail-contracts';
import { fetchJson } from '@ismou-workspace/web-kit';
import { useQueries } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';

const NONE: MailFolder[] = [];

export const foldersKey = (mailbox: MailboxEntity) =>
  [...entityQueryKeys.lists(MAILBOX_TYPE_ID), 'folders', entityKey(mailbox)] as const;

/** The folders of each mailbox; none until they are read. */
export function useMailFolders(mailboxes: readonly MailboxEntity[]) {
  const all = useQueries({
    queries: mailboxes.map((mailbox) => ({
      queryKey: foldersKey(mailbox),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchJson(
          entityOperationUrl(entityTarget(mailbox), MAILBOX_OPERATIONS.folders),
          MailFolderListSchema,
          { signal },
        ),
    })),
    combine: (results) => results.map((one) => one.data?.folders ?? NONE),
  });
  return useCallback(
    (mailbox: MailboxEntity | undefined): readonly MailFolder[] =>
      (mailbox && all[mailboxes.indexOf(mailbox)]) ?? NONE,
    [all, mailboxes],
  );
}
