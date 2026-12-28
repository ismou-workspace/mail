import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mailboxes } from '../mailboxes/mailbox.entity';

/** The emails carrying an invitation that Calendar hasn't been asked about yet. */
export const invitationQueue = sqliteTable(
  'invitation_queue',
  {
    emailId: text().primaryKey(),
    mailboxId: text()
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    attempts: integer().notNull().default(0),
    nextAt: integer({ mode: 'timestamp_ms' }).notNull(),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('invitation_queue_next_index').on(table.nextAt)],
);

/** The `calendar.invitation`s sent already: asked again, they are not sent twice. */
export const sentInvitations = sqliteTable(
  'sent_invitations',
  {
    ownerId: text().notNull(),
    providerId: text().notNull(),
    invitationId: text().notNull(),
    sentAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.providerId, table.invitationId] })],
);
