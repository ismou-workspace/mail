DROP INDEX `domains_name_unique`;--> statement-breakpoint
ALTER TABLE `domains` ADD `owner_id` text;--> statement-breakpoint
ALTER TABLE `domains` ADD `name_servers` text;--> statement-breakpoint
CREATE INDEX `domains_name_index` ON `domains` (`name`);--> statement-breakpoint
CREATE INDEX `domains_owner_index` ON `domains` (`owner_id`);--> statement-breakpoint
ALTER TABLE `server_settings` ADD `account_domains` integer DEFAULT true NOT NULL;