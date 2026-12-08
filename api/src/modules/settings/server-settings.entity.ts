import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The mail server's settings: one row (`SERVER_SETTINGS_ID`), written at the first start.
 * Secrets (the relay's password, the Spamhaus key, the certificate's key) are sealed.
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
  maxMessageBytes: integer().notNull(),
  dailyRecipientLimit: integer().notNull(),
  blocklists: text({ mode: 'json' }).$type<string[]>().notNull(),
  spamhausKey: text(),
  rspamdUrl: text(),
  clamdAddress: text(),
  certificateSource: text().$type<'self-signed' | 'custom'>().notNull(),
  certificate: text().notNull(),
  certificateKey: text().notNull(),
  updatedAt: integer({ mode: 'timestamp_ms' }),
});

export const SERVER_SETTINGS_ID = 'server';
