import type {
  Email,
  MailAddress,
  MailAttachment,
  MailAuthentication,
  MailDelivery,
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
 * The emails the app keeps, as read from their bytes (which lie in the store): what lists
 * show and filter on. An email lies in one folder.
 */
export const emails = sqliteTable(
  'emails',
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
    /** Its `From` was proven on receiving: what an invitation in it is trusted on. */
    senderVerified: integer({ mode: 'boolean' }).notNull().default(false),
    scheduledAt: integer({ mode: 'timestamp_ms' }),
    /** The account that scheduled it (its sender): set with `scheduledAt`. */
    scheduledBy: text(),
    /** With `scheduledAt`: held for the undo time, rather than scheduled. */
    held: integer({ mode: 'boolean' }).notNull().default(false),
    /** Why its scheduled sending failed: it is a draft again. */
    sendError: text(),
    /** What is still to deliver, or failed: kept here, the queue forgets. */
    delivery: text({ mode: 'json' }).$type<MailDelivery | null>(),
    /** Found at delivery: someone asks something of the mailbox's owner. */
    expectsReply: integer({ mode: 'boolean' }).notNull().default(false),
    /** How to leave the list it came from: the address, and how it is used. */
    unsubscribe: text(),
    unsubscribeKind: text().$type<NonNullable<Email['unsubscribe']>['kind']>(),
    /** A draft's links: the email it answers, the one it forwards. */
    replyToEmail: text(),
    forwardOf: text(),
    /** When it went to the trash or the spam: deleted for good 30 days later. */
    trashedAt: integer({ mode: 'timestamp_ms' }),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('emails_folder_date_index').on(table.mailboxId, table.folderId, table.date),
    index('emails_mailbox_date_index').on(table.mailboxId, table.date),
    index('emails_thread_index').on(table.mailboxId, table.threadId),
    index('emails_message_id_index').on(table.mailboxId, table.messageId),
    index('emails_scheduled_index').on(table.scheduledAt),
    index('emails_trashed_index').on(table.trashedAt),
  ],
);
