ALTER TABLE word_progress ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE chunk_progress ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE pattern_progress ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
DELETE FROM module_progress WHERE module_id = 'phonics-14';
