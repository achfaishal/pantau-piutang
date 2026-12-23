CREATE TABLE `auth_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "auth_sessions_token_hash_check" CHECK(length("auth_sessions"."token_hash") = 64 AND "auth_sessions"."token_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "auth_sessions_expiry_check" CHECK("auth_sessions"."created_at" < "auth_sessions"."expires_at"),
	CONSTRAINT "auth_sessions_revocation_check" CHECK("auth_sessions"."revoked_at" IS NULL OR "auth_sessions"."revoked_at" >= "auth_sessions"."created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_sessions_token_hash_unique` ON `auth_sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `auth_sessions_user_idx` ON `auth_sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `auth_sessions_expires_idx` ON `auth_sessions` (`expires_at`);