import type { MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The mail domains: the platform's (no owner) and accounts' own. Each signs what it sends with
 * its DKIM key (sealed), and is `verified` once every record mail providers require checks.
 *
 * A name is set up once; until then, several accounts may claim it (pending): the first to
 * publish its own DKIM key, which proves it holds the DNS, keeps it, and the others go.
 */
export const domains = sqliteTable(
  'domains',
  {
    id: text().primaryKey(),
    name: text().notNull(),
    /** The account it belongs to; `null`: the platform's. */
    ownerId: text(),
    status: text().$type<'pending' | 'verified' | 'degraded'>().notNull(),
    addressPolicy: text().$type<'administrators' | 'everyone'>().notNull(),
    postmasterMailboxId: text(),
    dkimSelector: text().notNull(),
    dkimPrivateKey: text().notNull(),
    dkimPublicKey: text().notNull(),
    /** A new key waiting for its record (a rotation): it takes over once published. */
    nextDkimSelector: text(),
    nextDkimPrivateKey: text(),
    nextDkimPublicKey: text(),
    records: text({ mode: 'json' }).$type<MailDnsRecord[]>().notNull(),
    /** The zone's name servers, as last checked: where its DNS is managed. */
    nameServers: text({ mode: 'json' }).$type<string[]>(),
    checkedAt: integer({ mode: 'timestamp_ms' }),
    verifiedAt: integer({ mode: 'timestamp_ms' }),
    failingSince: integer({ mode: 'timestamp_ms' }),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('domains_name_index').on(table.name),
    index('domains_owner_index').on(table.ownerId),
  ],
);
