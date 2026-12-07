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
	`checked_at` integer,
	`verified_at` integer,
	`failing_since` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `domains_name_unique` ON `domains` (`name`);--> statement-breakpoint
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
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mailboxes_owner_index` ON `mailboxes` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `mailboxes_hosted_address_index` ON `mailboxes` (`address`) WHERE "mailboxes"."source" = 'hosted';--> statement-breakpoint
CREATE TABLE `messages` (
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
	`scheduled_at` integer,
	`scheduled_by` text,
	`unsubscribe` text,
	`reply_to_message` text,
	`forward_of` text,
	`trashed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_folder_date_index` ON `messages` (`mailbox_id`,`folder_id`,`date`);--> statement-breakpoint
CREATE INDEX `messages_mailbox_date_index` ON `messages` (`mailbox_id`,`date`);--> statement-breakpoint
CREATE INDEX `messages_thread_index` ON `messages` (`mailbox_id`,`thread_id`);--> statement-breakpoint
CREATE INDEX `messages_message_id_index` ON `messages` (`mailbox_id`,`message_id`);--> statement-breakpoint
CREATE INDEX `messages_scheduled_index` ON `messages` (`scheduled_at`);--> statement-breakpoint
CREATE INDEX `messages_trashed_index` ON `messages` (`trashed_at`);--> statement-breakpoint
CREATE TABLE `outbound_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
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
	`smtp_port` integer NOT NULL,
	`max_message_bytes` integer NOT NULL,
	`daily_recipient_limit` integer NOT NULL,
	`blocklists` text NOT NULL,
	`spamhaus_key` text,
	`rspamd_url` text,
	`clamd_address` text,
	`certificate_source` text NOT NULL,
	`certificate` text NOT NULL,
	`certificate_key` text NOT NULL,
	`updated_at` integer
);
