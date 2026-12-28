import { HTTPException } from 'hono/http-exception';
import type { DomainService } from '../domains/domain.service';
import type { Backends } from '../providers/backends';
import { domainOf, type MailboxRow, type MailboxService } from './mailbox.service';

export interface OwnMailboxesOptions {
  mailboxes: MailboxService;
  domains: DomainService;
  backends: Backends;
}

/**
 * What an account may make and remove of mailboxes: an address of its own on a domain open to
 * everyone or on one of its own, and likewise what it may delete. Administrators remove any.
 */
export function createOwnMailboxes({ mailboxes, domains, backends }: OwnMailboxesOptions) {
  /** Whether addresses on this domain are its owner's to make and delete. */
  function open(domainId: string | null, ownerId: string): boolean {
    const domain = domainId ? domains.find(domainId) : undefined;
    return (
      domain !== undefined &&
      (domain.ownerId === ownerId ||
        (domain.ownerId === null && domain.addressPolicy === 'everyone'))
    );
  }

  const mayDelete = (row: MailboxRow) => row.source !== 'hosted' || open(row.domainId, row.ownerId);

  /** Deletes a mailbox, whoever asks: the caller has checked they may. */
  async function remove(row: MailboxRow, actorId: string): Promise<void> {
    const domain = row.domainId ? domains.find(row.domainId) : undefined;
    if (domain?.postmasterMailboxId === row.id)
      domains.update(domain.id, { postmasterMailboxId: null });
    backends.forget(row.id);
    await mailboxes.delete(row.id, actorId);
  }

  return {
    mayDelete,
    remove,

    create(
      ownerId: string,
      { address, name }: { address: string; name: string | null },
      actorId: string,
    ): MailboxRow {
      const domain = domains.findByName(domainOf(address));
      if (domain?.status !== 'verified') {
        throw new HTTPException(400, {
          message: `${domainOf(address)} is not a verified domain of this server.`,
        });
      }
      if (!open(domain.id, ownerId)) {
        throw new HTTPException(403, {
          message: 'Only administrators make addresses on this domain.',
        });
      }
      return mailboxes.createHosted({ ownerId, address, name, quotaBytes: null }, actorId);
    },

    /** Deletes a mailbox of `actorId`'s own, when its domain lets them. */
    async delete(row: MailboxRow, actorId: string): Promise<void> {
      if (!mayDelete(row)) {
        throw new HTTPException(403, { message: 'Only administrators delete this mailbox.' });
      }
      await remove(row, actorId);
    },
  };
}

export type OwnMailboxes = ReturnType<typeof createOwnMailboxes>;
