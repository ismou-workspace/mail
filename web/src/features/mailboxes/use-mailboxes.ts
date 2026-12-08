import {
  entityKey,
  entityOperationUrl,
  entityQueryKeys,
  entityTarget,
  useEntities,
  useEntityAbility,
  useEntityTypes,
} from '@ismou-workspace/app-react';
import type { Entity, ProviderSummary } from '@ismou-workspace/contracts';
import {
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type Mailbox,
  MailboxSchema,
  type MailFolder,
  MailFolderListSchema,
  type MailFolderRole,
} from '@ismou-workspace/mail-contracts';
import { fetchJson } from '@ismou-workspace/web-kit';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';

/** A mailbox of any provider, as the core lists it. */
export type MailboxEntity = Entity<Mailbox>;

/** Every mailbox the account reaches: its own, linked, at Gmail, and those shared with it. */
export function useMailboxes() {
  return useEntities(MAILBOX_TYPE_ID, MailboxSchema);
}

/**
 * The folders of a mailbox (the query key, to refresh them once emails move): under the
 * mailboxes' lists, fresh again as they change.
 */
export const foldersQueryKey = (
  mailbox: Pick<MailboxEntity, 'providerId' | 'ownerId' | 'id'> | undefined,
) =>
  [
    ...entityQueryKeys.lists(MAILBOX_TYPE_ID),
    'folders',
    mailbox ? entityKey(mailbox) : null,
  ] as const;

/** Its folders with their counts, as its provider names them. */
export function useFolders(mailbox: MailboxEntity | undefined) {
  return useQuery({
    queryKey: foldersQueryKey(mailbox),
    queryFn: ({ signal }) =>
      fetchJson(
        entityOperationUrl(entityTarget(mailbox as MailboxEntity), MAILBOX_OPERATIONS.folders),
        MailFolderListSchema,
        { signal },
      ),
    enabled: mailbox !== undefined,
    select: (list) => list.folders,
  });
}

/** The folder playing a role in a mailbox, if it has one. */
export function folderOfRole(
  folders: readonly MailFolder[] | undefined,
  role: MailFolderRole,
): MailFolder | undefined {
  return folders?.find((folder) => folder.role === role);
}

/** The mailbox's provider, among those the list names. */
export function providerOf(
  providers: readonly ProviderSummary[] | undefined,
  mailbox: Pick<MailboxEntity, 'providerId'>,
): ProviderSummary | undefined {
  return providers?.find((provider) => provider.id === mailbox.providerId);
}

/** Whether the account may run an operation of the mailbox type on one mailbox. */
export function useMailboxAbility(providers: readonly ProviderSummary[] | undefined) {
  const can = useEntityAbility();
  const definition = useEntityTypes()?.get(MAILBOX_TYPE_ID);
  return useCallback(
    (mailbox: MailboxEntity, operation: string) =>
      can(mailbox, definition, providerOf(providers, mailbox), operation),
    [can, definition, providers],
  );
}

/** The mailbox a key (`entityKey`) names, among the account's. */
export function mailboxOfKey(
  mailboxes: readonly MailboxEntity[] | undefined,
  key: string | null,
): MailboxEntity | undefined {
  return key === null ? undefined : mailboxes?.find((mailbox) => entityKey(mailbox) === key);
}

/** Sorted as people expect: their own mailboxes by address, then those shared with them. */
export function sortMailboxes(mailboxes: readonly MailboxEntity[], accountId: string) {
  return [...mailboxes].sort(
    (a, b) =>
      Number(a.ownerId !== accountId) - Number(b.ownerId !== accountId) ||
      a.data.address.localeCompare(b.data.address),
  );
}
