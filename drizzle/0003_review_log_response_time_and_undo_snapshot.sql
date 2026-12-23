ALTER TABLE review_log ADD COLUMN response_ms integer;
--> statement-breakpoint
ALTER TABLE review_log ADD COLUMN prev_state_json text;
