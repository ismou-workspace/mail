import type { MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The platform's mail domains: each signs what it sends with its DKIM key (sealed), and is
 * `verified` once every record mail providers require checks.
 */
export const domains = sqliteTable('domains', {
  id: text().primaryKey(),
  name: text().notNull().unique(),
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
  checkedAt: integer({ mode: 'timestamp_ms' }),
  verifiedAt: integer({ mode: 'timestamp_ms' }),
  failingSince: integer({ mode: 'timestamp_ms' }),
  createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
});
