CREATE TABLE `app_keys` (
	`kid` text PRIMARY KEY NOT NULL,
	`private_jwk` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `app_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`account_email` text NOT NULL,
	`account_name` text NOT NULL,
	`account_avatar` text NOT NULL,
	`account_locale` text DEFAULT 'en' NOT NULL,
	`compact_rows` integer DEFAULT false NOT NULL,
	`reduced_motion` integer DEFAULT false NOT NULL,
	`notification_level` text DEFAULT 'important' NOT NULL,
	`administrator` integer DEFAULT false NOT NULL,
	`permissions` text NOT NULL,
	`id_token` text NOT NULL,
	`sid` text NOT NULL,
	`access_token` text NOT NULL,
	`refresh_token` text,
	`access_token_expires_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `app_sessions_expires_at_index` ON `app_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `app_sessions_sid_index` ON `app_sessions` (`sid`);--> statement-breakpoint
CREATE TABLE `app_sign_in_attempts` (
	`state` text PRIMARY KEY NOT NULL,
	`code_verifier` text NOT NULL,
	`return_path` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `domains` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`owner_id` text,
	`status` text NOT NULL,
	`address_policy` text NOT NULL,
	`postmaster_mailbox_id` text,
	`dkim_selector` text NOT NULL,
	`dkim_private_key` text NOT NULL,
	`dkim_public_key` text NOT NULL,
	`next_dkim_selector` text,
	`next_dkim_private_key` text,
	`next_dkim_public_key` text,
	`records` text NOT NULL,
	`name_servers` text,
	`checked_at` integer,
	`verified_at` integer,
	`failing_since` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `domains_name_index` ON `domains` (`name`);--> statement-breakpoint
CREATE INDEX `domains_owner_index` ON `domains` (`owner_id`);--> statement-breakpoint
CREATE TABLE `emails` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
	`folder_id` text NOT NULL,
	`previous_folder_id` text,
	`thread_id` text NOT NULL,
	`message_id` text,
	`in_reply_to` text,
	`references` text NOT NULL,
	`subject` text NOT NULL,
	`from` text,
	`sender` text,
	`reply_to` text NOT NULL,
	`to` text NOT NULL,
	`cc` text NOT NULL,
	`bcc` text NOT NULL,
	`date` integer NOT NULL,
	`snippet` text NOT NULL,
	`size` integer NOT NULL,
	`seen` integer NOT NULL,
	`flagged` integer NOT NULL,
	`answered` integer NOT NULL,
	`draft` integer NOT NULL,
	`attachments` text NOT NULL,
	`authentication` text,
	`sent_by` text,
	`sender_verified` integer DEFAULT false NOT NULL,
	`scheduled_at` integer,
	`scheduled_by` text,
	`held` integer DEFAULT false NOT NULL,
	`send_error` text,
	`delivery` text,
	`expects_reply` integer DEFAULT false NOT NULL,
	`unsubscribe` text,
	`unsubscribe_kind` text,
	`reply_to_email` text,
	`forward_of` text,
	`trashed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `emails_folder_date_index` ON `emails` (`mailbox_id`,`folder_id`,`date`);--> statement-breakpoint
CREATE INDEX `emails_mailbox_date_index` ON `emails` (`mailbox_id`,`date`);--> statement-breakpoint
CREATE INDEX `emails_thread_index` ON `emails` (`mailbox_id`,`thread_id`);--> statement-breakpoint
CREATE INDEX `emails_message_id_index` ON `emails` (`mailbox_id`,`message_id`);--> statement-breakpoint
CREATE INDEX `emails_scheduled_index` ON `emails` (`scheduled_at`);--> statement-breakpoint
CREATE INDEX `emails_trashed_index` ON `emails` (`trashed_at`);--> statement-breakpoint
CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
	`name` text NOT NULL,
	`role` text,
	`parent_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `folders_mailbox_index` ON `folders` (`mailbox_id`);--> statement-breakpoint
CREATE TABLE `invitation_queue` (
	`email_id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invitation_queue_next_index` ON `invitation_queue` (`next_at`);--> statement-breakpoint
CREATE TABLE `mailbox_views` (
	`mailbox_id` text NOT NULL,
	`account_id` text NOT NULL,
	`visible` integer NOT NULL,
	PRIMARY KEY(`mailbox_id`, `account_id`),
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mailboxes` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`source` text NOT NULL,
	`address` text NOT NULL,
	`name` text,
	`signature` text,
	`domain_id` text,
	`aliases` text NOT NULL,
	`quota_bytes` integer,
	`used_bytes` integer NOT NULL,
	`imap` text,
	`smtp` text,
	`username` text,
	`password` text,
	`link_error` text,
	`checked_at` integer,
	`tried_at` integer,
	`sign_in_refused` integer DEFAULT false NOT NULL,
	`failing_since` integer,
	`failing_notified` integer DEFAULT false NOT NULL,
	`inbox_uid_validity` text,
	`inbox_uid_next` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mailboxes_owner_index` ON `mailboxes` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `mailboxes_hosted_address_index` ON `mailboxes` (`address`) WHERE "mailboxes"."source" = 'hosted';--> statement-breakpoint
CREATE TABLE `outbound_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
	`email_id` text,
	`envelope_from` text NOT NULL,
	`subject` text NOT NULL,
	`attempts` integer NOT NULL,
	`next_attempt_at` integer,
	`delay_notified_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `outbound_queue_next_index` ON `outbound_queue` (`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `outbound_queue_email_index` ON `outbound_queue` (`email_id`);--> statement-breakpoint
CREATE TABLE `outbound_recipients` (
	`queue_id` text NOT NULL,
	`address` text NOT NULL,
	`state` text NOT NULL,
	`last_error` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`queue_id`, `address`),
	FOREIGN KEY (`queue_id`) REFERENCES `outbound_queue`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `preferences` (
	`account_id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `send_counts` (
	`mailbox_id` text NOT NULL,
	`day` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`mailbox_id`, `day`)
);
--> statement-breakpoint
CREATE TABLE `sent_invitations` (
	`owner_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`invitation_id` text NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `provider_id`, `invitation_id`)
);
--> statement-breakpoint
CREATE TABLE `server_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`hostname` text,
	`outbound` text NOT NULL,
	`relay_host` text,
	`relay_port` integer,
	`relay_security` text,
	`relay_username` text,
	`relay_password` text,
	`ipv4_only` integer NOT NULL,
	`account_domains` integer DEFAULT true NOT NULL,
	`smtp_port` integer NOT NULL,
	`max_email_bytes` integer NOT NULL,
	`daily_recipient_limit` integer NOT NULL,
	`blocklists` text NOT NULL,
	`allowed_hosts` text NOT NULL,
	`certificate_source` text NOT NULL,
	`certificate` text NOT NULL,
	`certificate_key` text NOT NULL,
	`checks` text,
	`updated_at` integer
);
--> statement-breakpoint
CREATE TABLE `unsubscriptions` (
	`mailbox_id` text NOT NULL,
	`sender` text NOT NULL,
	`at` integer NOT NULL,
	`email_id` text,
	PRIMARY KEY(`mailbox_id`, `sender`),
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- The words of the emails the app keeps, for search: maintained by the email repository.
CREATE VIRTUAL TABLE `email_search` USING fts5(
  `email_id` UNINDEXED,
  `mailbox_id` UNINDEXED,
  `subject`,
  `sender`,
  `recipients`,
  `body`,
  tokenize = 'unicode61 remove_diacritics 2'
);
