import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mailboxes } from './mailbox.entity';

/** What each account keeps for itself of a mailbox it reads (shared ones too). */
export const mailboxViews = sqliteTable(
  'mailbox_views',
  {
    mailboxId: text()
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    accountId: text().notNull(),
    /** Listed in "All inboxes". */
    visible: integer({ mode: 'boolean' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.mailboxId, table.accountId] })],
);
