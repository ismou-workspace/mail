import type { MailPreferences } from '@ismou-workspace/mail-contracts/api';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Each account's mail preferences. */
export const preferences = sqliteTable('preferences', {
  accountId: text().primaryKey(),
  data: text({ mode: 'json' }).$type<MailPreferences>().notNull(),
});
