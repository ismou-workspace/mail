import type {
  MailAddress,
  MailAttachment,
  MailAuthentication,
  MailFolderRole,
} from '@ismou-workspace/mail-contracts';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mailboxes } from '../mailboxes/mailbox.entity';

/**
 * The folders the app keeps: every folder of a hosted mailbox, and the drafts of a linked one
 * (its drafts stay here until they are sent).
 */
export const folders = sqliteTable(
  'folders',
  {
    id: text().primaryKey(),
    mailboxId: text()
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    role: text().$type<MailFolderRole>(),
    parentId: text(),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('folders_mailbox_index').on(table.mailboxId)],
);

/**
 * The messages the app keeps, as read from their bytes (which lie in the store): what lists
 * show and filter on. A message lies in one folder.
 */
export const messages = sqliteTable(
  'messages',
  {
    id: text().primaryKey(),
    mailboxId: text()
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    folderId: text().notNull(),
    /** Where it was before the trash or the spam: where restoring it puts it back. */
    previousFolderId: text(),
    threadId: text().notNull(),
    messageId: text(),
    inReplyTo: text(),
    references: text({ mode: 'json' }).$type<string[]>().notNull(),
    subject: text().notNull(),
    from: text({ mode: 'json' }).$type<MailAddress | null>(),
    sender: text({ mode: 'json' }).$type<MailAddress | null>(),
    replyTo: text({ mode: 'json' }).$type<MailAddress[]>().notNull(),
    to: text({ mode: 'json' }).$type<MailAddress[]>().notNull(),
    cc: text({ mode: 'json' }).$type<MailAddress[]>().notNull(),
    bcc: text({ mode: 'json' }).$type<MailAddress[]>().notNull(),
    date: integer({ mode: 'timestamp_ms' }).notNull(),
    snippet: text().notNull(),
    size: integer().notNull(),
    seen: integer({ mode: 'boolean' }).notNull(),
    flagged: integer({ mode: 'boolean' }).notNull(),
    answered: integer({ mode: 'boolean' }).notNull(),
    draft: integer({ mode: 'boolean' }).notNull(),
    attachments: text({ mode: 'json' }).$type<MailAttachment[]>().notNull(),
    authentication: text({ mode: 'json' }).$type<MailAuthentication | null>(),
    sentBy: text(),
    scheduledAt: integer({ mode: 'timestamp_ms' }),
    /** The account that scheduled it (its sender): set with `scheduledAt`. */
    scheduledBy: text(),
    unsubscribe: text(),
    /** A draft's links: the message it answers, the one it forwards. */
    replyToMessage: text(),
    forwardOf: text(),
    /** When it went to the trash or the spam: deleted for good 30 days later. */
    trashedAt: integer({ mode: 'timestamp_ms' }),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('messages_folder_date_index').on(table.mailboxId, table.folderId, table.date),
    index('messages_mailbox_date_index').on(table.mailboxId, table.date),
    index('messages_thread_index').on(table.mailboxId, table.threadId),
    index('messages_message_id_index').on(table.mailboxId, table.messageId),
    index('messages_scheduled_index').on(table.scheduledAt),
    index('messages_trashed_index').on(table.trashedAt),
  ],
);
