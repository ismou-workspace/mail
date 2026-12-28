import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mailboxes } from '../mailboxes/mailbox.entity';

/** The senders a mailbox unsubscribed from. */
export const unsubscriptions = sqliteTable(
  'unsubscriptions',
  {
    mailboxId: text()
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    /** The sender's address, in lower case. */
    sender: text().notNull(),
    at: integer({ mode: 'timestamp_ms' }).notNull(),
    /** The email asking for it, while held: cancelling its sending takes the row back. */
    emailId: text(),
  },
  (table) => [primaryKey({ columns: [table.mailboxId, table.sender] })],
);
