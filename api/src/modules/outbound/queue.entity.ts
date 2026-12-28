import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** What the server delivers to other servers: one email, its bytes in the store. */
export const outboundQueue = sqliteTable(
  'outbound_queue',
  {
    id: text().primaryKey(),
    mailboxId: text().notNull(),
    /** The email sent, which says how its delivery goes. */
    emailId: text(),
    /** The envelope's sender (bounces go back to its mailbox). */
    envelopeFrom: text().notNull(),
    subject: text().notNull(),
    attempts: integer().notNull(),
    nextAttemptAt: integer({ mode: 'timestamp_ms' }),
    /** When the sender was told that delivery is late. */
    delayNotifiedAt: integer({ mode: 'timestamp_ms' }),
    /** When every recipient got it or failed: kept a week for the administrators to see. */
    finishedAt: integer({ mode: 'timestamp_ms' }),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('outbound_queue_next_index').on(table.nextAttemptAt),
    index('outbound_queue_email_index').on(table.emailId),
  ],
);

export const outboundRecipients = sqliteTable(
  'outbound_recipients',
  {
    queueId: text()
      .notNull()
      .references(() => outboundQueue.id, { onDelete: 'cascade' }),
    address: text().notNull(),
    state: text().$type<'pending' | 'deferred' | 'delivered' | 'failed'>().notNull(),
    lastError: text(),
    updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.queueId, table.address] })],
);

/** Recipients each mailbox sent to, by day (UTC): its daily limit. */
export const sendCounts = sqliteTable(
  'send_counts',
  {
    mailboxId: text().notNull(),
    day: text().notNull(),
    count: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.mailboxId, table.day] })],
);
