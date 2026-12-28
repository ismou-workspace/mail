import type { MailServerEndpoint } from '@ismou-workspace/mail-contracts/api';
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * The mailboxes the app provides: those it hosts (on a domain of the platform) and those an
 * account linked over IMAP and SMTP (its password sealed). Addresses are kept in lower case.
 */
export const mailboxes = sqliteTable(
  'mailboxes',
  {
    id: text().primaryKey(),
    /** Account id (OIDC `sub`) of its owner. */
    ownerId: text().notNull(),
    source: text().$type<'hosted' | 'imap'>().notNull(),
    address: text().notNull(),
    name: text(),
    signature: text(),
    /** Hosted: its domain. */
    domainId: text(),
    /** Hosted: other addresses delivered to it, which it may send from. */
    aliases: text({ mode: 'json' }).$type<string[]>().notNull(),
    quotaBytes: integer(),
    usedBytes: integer().notNull(),
    /** Linked: its servers, the name it signs in with, its password (sealed). */
    imap: text({ mode: 'json' }).$type<MailServerEndpoint>(),
    smtp: text({ mode: 'json' }).$type<MailServerEndpoint>(),
    username: text(),
    password: text(),
    /** Linked: the last sign-in's failure. */
    linkError: text(),
    /** Linked: when its server last answered, and was last tried. */
    checkedAt: integer({ mode: 'timestamp_ms' }),
    triedAt: integer({ mode: 'timestamp_ms' }),
    /** Linked: the server refused the password: tried once an hour only. */
    signInRefused: integer({ mode: 'boolean' }).notNull().default(false),
    /** Linked: since when it stopped answering, and whether its owner was told. */
    failingSince: integer({ mode: 'timestamp_ms' }),
    failingNotified: integer({ mode: 'boolean' }).notNull().default(false),
    /** Linked: where the last check for new mail stopped. */
    inboxUidValidity: text(),
    inboxUidNext: integer(),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('mailboxes_owner_index').on(table.ownerId),
    uniqueIndex('mailboxes_hosted_address_index')
      .on(table.address)
      .where(sql`${table.source} = 'hosted'`),
  ],
);
