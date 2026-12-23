ALTER TABLE courses ADD COLUMN rule_json text;
--> statement-breakpoint
ALTER TABLE courses ADD COLUMN source_kind text NOT NULL DEFAULT 'snapshot';
--> statement-breakpoint
UPDATE courses SET source_kind = 'builtin' WHERE type = 'builtin';
--> statement-breakpoint
UPDATE courses SET source_kind = 'material'
WHERE type = 'custom'
  AND course_type IN ('sentence', 'passage', 'dialogue', 'skill', 'mixed');
