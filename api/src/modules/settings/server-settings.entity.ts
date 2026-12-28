import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { MailServerChecks } from './server-checks';

/**
 * The mail server's settings: one row (`SERVER_SETTINGS_ID`), written at the first start.
 * Secrets (the relay's password, the certificate's key) are sealed.
 */
export const serverSettings = sqliteTable('server_settings', {
  id: text().primaryKey(),
  hostname: text(),
  outbound: text().$type<'direct' | 'relay'>().notNull(),
  relayHost: text(),
  relayPort: integer(),
  relaySecurity: text().$type<'tls' | 'starttls' | 'none'>(),
  relayUsername: text(),
  relayPassword: text(),
  ipv4Only: integer({ mode: 'boolean' }).notNull(),
  /** Every account may add domains of its own. */
  accountDomains: integer({ mode: 'boolean' }).notNull().default(true),
  smtpPort: integer().notNull(),
  maxEmailBytes: integer().notNull(),
  dailyRecipientLimit: integer().notNull(),
  blocklists: text({ mode: 'json' }).$type<string[]>().notNull(),
  /** Hosts of the server's own network that linked mailboxes may use. */
  allowedHosts: text({ mode: 'json' }).$type<string[]>().notNull(),
  certificateSource: text().$type<'self-signed' | 'custom'>().notNull(),
  certificate: text().notNull(),
  certificateKey: text().notNull(),
  /** The last result of the server's checks, with its date. */
  checks: text({ mode: 'json' }).$type<MailServerChecks>(),
  updatedAt: integer({ mode: 'timestamp_ms' }),
});

export const SERVER_SETTINGS_ID = 'server';
