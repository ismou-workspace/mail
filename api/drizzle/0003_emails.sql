-- Mail keeps emails: the tables, columns and indexes named after messages take their name.
ALTER TABLE `messages` RENAME TO `emails`;--> statement-breakpoint
ALTER TABLE `emails` RENAME COLUMN `reply_to_message` TO `reply_to_email`;--> statement-breakpoint
ALTER TABLE `server_settings` RENAME COLUMN `max_message_bytes` TO `max_email_bytes`;--> statement-breakpoint
DROP INDEX `messages_folder_date_index`;--> statement-breakpoint
DROP INDEX `messages_mailbox_date_index`;--> statement-breakpoint
DROP INDEX `messages_thread_index`;--> statement-breakpoint
DROP INDEX `messages_message_id_index`;--> statement-breakpoint
DROP INDEX `messages_scheduled_index`;--> statement-breakpoint
DROP INDEX `messages_trashed_index`;--> statement-breakpoint
CREATE INDEX `emails_folder_date_index` ON `emails` (`mailbox_id`,`folder_id`,`date`);--> statement-breakpoint
CREATE INDEX `emails_mailbox_date_index` ON `emails` (`mailbox_id`,`date`);--> statement-breakpoint
CREATE INDEX `emails_thread_index` ON `emails` (`mailbox_id`,`thread_id`);--> statement-breakpoint
CREATE INDEX `emails_message_id_index` ON `emails` (`mailbox_id`,`message_id`);--> statement-breakpoint
CREATE INDEX `emails_scheduled_index` ON `emails` (`scheduled_at`);--> statement-breakpoint
CREATE INDEX `emails_trashed_index` ON `emails` (`trashed_at`);--> statement-breakpoint
-- The words of the emails the app keeps, for search: maintained by the email repository.
CREATE VIRTUAL TABLE `email_search` USING fts5(
  `email_id` UNINDEXED,
  `mailbox_id` UNINDEXED,
  `subject`,
  `sender`,
  `recipients`,
  `body`,
  tokenize = 'unicode61 remove_diacritics 2'
);--> statement-breakpoint
INSERT INTO `email_search` (`email_id`, `mailbox_id`, `subject`, `sender`, `recipients`, `body`)
  SELECT `message_id`, `mailbox_id`, `subject`, `sender`, `recipients`, `body` FROM `message_search`;--> statement-breakpoint
DROP TABLE `message_search`;
