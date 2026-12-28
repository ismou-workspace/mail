import { randomUUID } from 'node:crypto';
import type { CoreActivityClient } from '@ismou-workspace/app-server';
import type { MailServerEndpoint } from '@ismou-workspace/mail-contracts/api';
import type { SecretBox } from '@ismou-workspace/server-kit';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { MailDatabase } from '../../database/mail-database';
import type { MailChanges } from '../changes/mail-changes';
import type { DomainService } from '../domains/domain.service';
import { DEFAULT_FOLDERS, type EmailRepository } from '../emails/email.repository';
import { mailboxes } from './mailbox.entity';
import { mailboxViews } from './mailbox-view.entity';

export type MailboxRow = typeof mailboxes.$inferSelect;

/** The addresses every domain must answer at (RFC 5321, RFC 2142): its postmaster's mailbox. */
const POSTMASTER_LOCAL_PARTS = ['postmaster', 'abuse'];

export const domainOf = (address: string) =>
  address.slice(address.lastIndexOf('@') + 1).toLowerCase();
const localPartOf = (address: string) => address.slice(0, address.lastIndexOf('@')).toLowerCase();

/** Whether an address is one every domain keeps for its postmaster. */
export const isPostmasterAddress = (address: string) =>
  POSTMASTER_LOCAL_PARTS.includes(localPartOf(address));

/** A mailbox no server was asked about yet (hosted ones never are). */
const UNCHECKED = {
  checkedAt: null,
  triedAt: null,
  signInRefused: false,
  failingSince: null,
  failingNotified: false,
  inboxUidValidity: null,
  inboxUidNext: null,
} as const;

export interface LinkSettings {
  address: string;
  name: string | null;
  imap: MailServerEndpoint;
  smtp: MailServerEndpoint;
  username: string;
  password: string;
}

export interface MailboxServiceOptions {
  database: MailDatabase;
  secrets: SecretBox;
  emails: EmailRepository;
  domains: () => DomainService;
  activity?: CoreActivityClient;
  changes?: MailChanges;
  /** Called once a mailbox went: what keeps it (an IMAP connection) lets go. */
  onDeleted?: (mailboxId: string) => void;
}

/**
 * The mailboxes the app provides: those it hosts, made on a verified domain (by administrators,
 * or by anyone on a domain open to everyone), and those accounts link over IMAP and SMTP.
 */
export function createMailboxService({
  database,
  secrets,
  emails,
  domains,
  activity,
  changes,
  onDeleted,
}: MailboxServiceOptions) {
  const find = (id: string) => database.select().from(mailboxes).where(eq(mailboxes.id, id)).get();

  function require(id: string): MailboxRow {
    const row = find(id);
    if (!row) throw new HTTPException(404, { message: 'No such mailbox.' });
    return row;
  }

  function hosted(): MailboxRow[] {
    return database.select().from(mailboxes).where(eq(mailboxes.source, 'hosted')).all();
  }

  /** The hosted mailbox an address (its own, or an alias) reaches. */
  function hostedOf(address: string): MailboxRow | undefined {
    const lower = address.toLowerCase();
    const own = database
      .select()
      .from(mailboxes)
      .where(and(eq(mailboxes.source, 'hosted'), eq(mailboxes.address, lower)))
      .get();
    if (own) return own;
    return database
      .select()
      .from(mailboxes)
      .where(
        and(
          eq(mailboxes.source, 'hosted'),
          sql`exists (select 1 from json_each(${mailboxes.aliases}) where value = ${lower})`,
        ),
      )
      .get();
  }

  /** Refuses an address no verified domain of the platform takes, or one already taken. */
  function claimable(address: string, exceptMailboxId?: string) {
    const domain = domains().findByName(domainOf(address));
    if (domain?.status !== 'verified') {
      throw new HTTPException(400, {
        message: `${domainOf(address)} is not a verified domain of this server.`,
      });
    }
    if (isPostmasterAddress(address)) {
      throw new HTTPException(400, {
        message: "This address is the domain's postmaster's: choose its mailbox in the domain.",
      });
    }
    const taken = hostedOf(address);
    if (taken && taken.id !== exceptMailboxId) {
      throw new HTTPException(409, { message: 'This address is taken.' });
    }
    return domain;
  }

  /** Deletes a mailbox; `report`: says so (not when its owner's account went). */
  async function remove(row: MailboxRow, actorId: string | null, report = true) {
    const ids = emails.idsOfMailbox(row.id);
    database.delete(mailboxes).where(eq(mailboxes.id, row.id)).run();
    await emails.forgetMailbox(row.id, ids);
    onDeleted?.(row.id);
    if (report) changes?.mailbox(row, 'deleted');
    void activity?.record({
      level: 'info',
      action: row.source === 'hosted' ? 'mail:mailbox-deleted' : 'mail:mailbox-unlinked',
      accountId: actorId,
      details: { mailboxId: row.id, address: row.address },
    });
  }

  return {
    find,
    require,
    hostedOf,

    /** Whether "All inboxes" lists it, for `accountId`: yes until it says no. */
    isVisible(mailboxId: string, accountId: string): boolean {
      const view = database
        .select()
        .from(mailboxViews)
        .where(and(eq(mailboxViews.mailboxId, mailboxId), eq(mailboxViews.accountId, accountId)))
        .get();
      return view?.visible ?? true;
    },

    setVisible(mailboxId: string, accountId: string, visible: boolean): void {
      database
        .insert(mailboxViews)
        .values({ mailboxId, accountId, visible })
        .onConflictDoUpdate({
          target: [mailboxViews.mailboxId, mailboxViews.accountId],
          set: { visible },
        })
        .run();
    },

    /** Drops what an account kept of others' mailboxes. */
    forgetViews(accountId: string): void {
      database.delete(mailboxViews).where(eq(mailboxViews.accountId, accountId)).run();
    },

    owned(ownerId: string): MailboxRow[] {
      return database
        .select()
        .from(mailboxes)
        .where(eq(mailboxes.ownerId, ownerId))
        .orderBy(mailboxes.createdAt)
        .all();
    },

    hosted,

    linked(): MailboxRow[] {
      return database.select().from(mailboxes).where(eq(mailboxes.source, 'imap')).all();
    },

    /** The linked mailbox's password; `undefined` when this key can't open it. */
    passwordOf(row: MailboxRow): string | undefined {
      return row.password ? secrets.open(row.password) : undefined;
    },

    createHosted(
      input: { ownerId: string; address: string; name: string | null; quotaBytes: number | null },
      actorId: string,
    ): MailboxRow {
      const address = input.address.toLowerCase();
      const domain = claimable(address);
      const at = new Date();
      const row: MailboxRow = {
        id: randomUUID(),
        ownerId: input.ownerId,
        source: 'hosted',
        address,
        name: input.name,
        signature: null,
        domainId: domain.id,
        aliases: [],
        quotaBytes: input.quotaBytes,
        usedBytes: 0,
        imap: null,
        smtp: null,
        username: null,
        password: null,
        linkError: null,
        ...UNCHECKED,
        createdAt: at,
        updatedAt: at,
      };
      database.transaction(() => {
        database.insert(mailboxes).values(row).run();
        emails.createFolders(row.id, DEFAULT_FOLDERS);
      });
      // A domain's first mailbox answers for it (postmaster@, abuse@) until another is chosen.
      if (!domain.postmasterMailboxId) {
        domains().update(domain.id, { postmasterMailboxId: row.id });
      }
      changes?.mailbox(row, 'created');
      void activity?.record({
        level: 'info',
        action: 'mail:mailbox-created',
        accountId: actorId,
        details: { mailboxId: row.id, address },
      });
      return row;
    },

    updateHosted(
      id: string,
      change: { aliases?: string[]; quotaBytes?: number | null },
    ): MailboxRow {
      const row = require(id);
      if (row.source !== 'hosted') throw new HTTPException(404, { message: 'No such mailbox.' });
      const aliases = change.aliases?.map((alias) => alias.toLowerCase());
      for (const alias of aliases ?? []) {
        if (alias !== row.address) claimable(alias, id);
      }
      database
        .update(mailboxes)
        .set({
          ...(aliases
            ? { aliases: [...new Set(aliases)].filter((alias) => alias !== row.address) }
            : {}),
          ...(change.quotaBytes !== undefined ? { quotaBytes: change.quotaBytes } : {}),
          updatedAt: new Date(),
        })
        .where(eq(mailboxes.id, id))
        .run();
      changes?.mailbox(row);
      return require(id);
    },

    link(ownerId: string, settings: LinkSettings): MailboxRow {
      const at = new Date();
      const row: MailboxRow = {
        id: randomUUID(),
        ownerId,
        source: 'imap',
        address: settings.address.toLowerCase(),
        name: settings.name,
        signature: null,
        domainId: null,
        aliases: [],
        quotaBytes: null,
        usedBytes: 0,
        imap: settings.imap,
        smtp: settings.smtp,
        username: settings.username,
        password: secrets.seal(settings.password),
        linkError: null,
        ...UNCHECKED,
        createdAt: at,
        updatedAt: at,
      };
      database.transaction(() => {
        database.insert(mailboxes).values(row).run();
        // Its drafts stay here until they are sent, and there once thrown away.
        emails.createFolders(row.id, [
          { role: 'drafts', name: 'Drafts' },
          { role: 'trash', name: 'Trash' },
        ]);
      });
      void activity?.record({
        level: 'info',
        action: 'mail:mailbox-linked',
        accountId: ownerId,
        details: { mailboxId: row.id, address: row.address },
      });
      changes?.mailbox(row, 'created');
      return row;
    },

    relink(
      row: MailboxRow,
      settings: Omit<LinkSettings, 'password'> & { password?: string },
    ): MailboxRow {
      database
        .update(mailboxes)
        .set({
          address: settings.address.toLowerCase(),
          name: settings.name,
          imap: settings.imap,
          smtp: settings.smtp,
          username: settings.username,
          ...(settings.password ? { password: secrets.seal(settings.password) } : {}),
          linkError: null,
          signInRefused: false,
          failingSince: null,
          failingNotified: false,
          updatedAt: new Date(),
        })
        .where(eq(mailboxes.id, row.id))
        .run();
      onDeleted?.(row.id);
      changes?.mailbox(row);
      return require(row.id);
    },

    /** How its server last answered: `error`, or `null` when it works. */
    setLinkState(id: string, error: string | null, refused: boolean, at: Date): void {
      const row = find(id);
      if (!row) return;
      database
        .update(mailboxes)
        .set({
          linkError: error,
          signInRefused: error !== null && refused,
          failingSince: error === null ? null : (row.failingSince ?? at),
          failingNotified: error !== null && row.failingNotified,
        })
        .where(eq(mailboxes.id, id))
        .run();
      if (row.linkError !== error) changes?.mailbox(row);
    },

    /** Where checking for new mail stands. */
    recordCheck(
      id: string,
      check: Partial<
        Pick<
          MailboxRow,
          'triedAt' | 'checkedAt' | 'inboxUidValidity' | 'inboxUidNext' | 'failingNotified'
        >
      >,
    ): void {
      database.update(mailboxes).set(check).where(eq(mailboxes.id, id)).run();
    },

    update(id: string, change: { name?: string | null; signature?: string | null }): MailboxRow {
      require(id);
      database
        .update(mailboxes)
        .set({
          ...(change.name !== undefined ? { name: change.name } : {}),
          ...(change.signature !== undefined ? { signature: change.signature } : {}),
          updatedAt: new Date(),
        })
        .where(eq(mailboxes.id, id))
        .run();
      const row = require(id);
      changes?.mailbox(row);
      return row;
    },

    async delete(id: string, actorId: string | null): Promise<void> {
      await remove(require(id), actorId);
    },

    async deleteOwnedBy(ownerId: string): Promise<void> {
      for (const row of this.owned(ownerId)) await remove(row, ownerId, false);
    },

    /**
     * The hosted mailbox mail to `address` goes to: its own, an alias's, or the postmaster's of
     * the domain for `postmaster@` and `abuse@`. `undefined`: no such address here.
     */
    recipient(address: string): MailboxRow | undefined {
      const found = hostedOf(address);
      if (found) return found;
      if (!POSTMASTER_LOCAL_PARTS.includes(localPartOf(address))) return undefined;
      const domain = domains().findByName(domainOf(address));
      return domain?.postmasterMailboxId ? find(domain.postmasterMailboxId) : undefined;
    },

    /** Whether the server receives mail for this domain (a domain of its own). */
    receivesFor(domain: string): boolean {
      return domains().findByName(domain) !== undefined;
    },

    countsByDomain(): Map<string, number> {
      return new Map(
        database
          .select({ domainId: mailboxes.domainId, count: sql<number>`count(*)` })
          .from(mailboxes)
          .where(isNotNull(mailboxes.domainId))
          .groupBy(mailboxes.domainId)
          .all()
          .map(({ domainId, count }) => [domainId ?? '', Number(count)]),
      );
    },

    /** The addresses a mailbox may send from: its own, and its aliases. */
    sendingAddresses(row: MailboxRow): string[] {
      return [row.address, ...row.aliases];
    },
  };
}

export type MailboxService = ReturnType<typeof createMailboxService>;
