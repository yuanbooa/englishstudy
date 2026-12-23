ALTER TABLE settings ADD COLUMN learning_intensity text NOT NULL DEFAULT 'auto';
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN read_step_enabled integer NOT NULL DEFAULT 1;
