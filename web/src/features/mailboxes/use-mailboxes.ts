import {
  entityKey,
  useAppSession,
  useEntities,
  useEntityAbility,
  useEntityTypes,
} from '@ismou-workspace/app-react';
import { type Entity, isOwnProvider, type ProviderSummary } from '@ismou-workspace/contracts';
import {
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type Mailbox,
  MailboxSchema,
} from '@ismou-workspace/mail-contracts';
import { useCallback, useMemo } from 'react';

/** A mailbox of any provider, as the core lists it. */
export type MailboxEntity = Entity<Mailbox>;

const NO_MAILBOXES: MailboxEntity[] = [];
const NO_PROVIDERS: ProviderSummary[] = [];

/** Own mailboxes first, by address, then those shared with the account. */
export function sortMailboxes(mailboxes: readonly MailboxEntity[], accountId: string) {
  return [...mailboxes].sort(
    (a, b) =>
      Number(a.ownerId !== accountId) - Number(b.ownerId !== accountId) ||
      a.data.address.localeCompare(b.data.address),
  );
}

/** Every mailbox the account reaches: its own, linked, and those shared with it. */
export function useMailboxes() {
  const session = useAppSession();
  const query = useEntities(MAILBOX_TYPE_ID, MailboxSchema);
  const providers = query.data?.providers ?? NO_PROVIDERS;
  const listed = query.data?.entities ?? NO_MAILBOXES;
  const mailboxes = useMemo(
    () => sortMailboxes(listed, session.account.id),
    [listed, session.account.id],
  );
  return {
    mailboxes,
    providers,
    /** Providers that didn't answer: their mailboxes and emails are missing. */
    silent: providers.filter(
      (provider) => !provider.available && (isOwnProvider(provider) || provider.consented),
    ),
    isPending: query.isPending,
    failed: query.isError && !query.data,
    refetch: () => void query.refetch(),
  };
}

export function mailboxOfKey(
  mailboxes: readonly MailboxEntity[],
  key: string | null,
): MailboxEntity | undefined {
  return key === null ? undefined : mailboxes.find((mailbox) => entityKey(mailbox) === key);
}

/** The mailbox an email lies in. */
export function mailboxOf(
  mailboxes: readonly MailboxEntity[],
  email: Pick<Entity, 'providerId' | 'ownerId'> & { data: { mailboxId: string } },
): MailboxEntity | undefined {
  return mailboxes.find(
    (mailbox) =>
      mailbox.providerId === email.providerId &&
      mailbox.ownerId === email.ownerId &&
      mailbox.id === email.data.mailboxId,
  );
}

export interface MailboxAbilities {
  /** Flags, folders, drafts and deletion. */
  write: boolean;
  /** Writing from its address. */
  send: boolean;
  share: boolean;
}

/** What the account may do with a mailbox and its emails. */
export function useMailboxAbilities() {
  const can = useEntityAbility();
  const definition = useEntityTypes()?.get(MAILBOX_TYPE_ID);
  const { providers } = useMailboxes();
  return useCallback(
    (mailbox: MailboxEntity | undefined): MailboxAbilities => {
      if (!mailbox) return { write: false, send: false, share: false };
      const provider = providers.find((one) => one.id === mailbox.providerId);
      const may = (operation: string) => can(mailbox, definition, provider, operation);
      return {
        write: may(MAILBOX_OPERATIONS.bulk),
        send: may(MAILBOX_OPERATIONS.send) && mailbox.data.capabilities.send,
        share: mailbox.access.permissions.includes('share'),
      };
    },
    [can, definition, providers],
  );
}
