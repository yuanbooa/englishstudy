ALTER TABLE word_progress ADD COLUMN confidence text;
--> statement-breakpoint
ALTER TABLE chunk_progress ADD COLUMN confidence text;
--> statement-breakpoint
ALTER TABLE review_log ADD COLUMN prev_interval_days real;
--> statement-breakpoint
ALTER TABLE review_log ADD COLUMN interval_days real;
--> statement-breakpoint
ALTER TABLE review_log ADD COLUMN prev_confidence text;
--> statement-breakpoint
ALTER TABLE review_log ADD COLUMN confidence text;
