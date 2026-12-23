ALTER TABLE review_log ADD COLUMN idempotency_key TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX review_log_idempotency_key_unique ON review_log (idempotency_key) WHERE idempotency_key IS NOT NULL;
