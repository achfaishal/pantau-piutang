ALTER TABLE `follow_up_activities` ADD `business_date` text CHECK (`business_date` IS NULL OR (length(`business_date`) = 10 AND substr(`business_date`, 5, 1) = '-' AND substr(`business_date`, 8, 1) = '-'));--> statement-breakpoint
CREATE INDEX `follow_up_activities_business_date_root_idx` ON `follow_up_activities` (`business_date`,`supersedes_activity_id`);
