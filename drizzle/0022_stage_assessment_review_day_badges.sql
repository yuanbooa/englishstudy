ALTER TABLE settings ADD COLUMN review_weekday integer;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN load_override_date text;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN sentence_parse_enabled integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE stage_assessments (
  id integer PRIMARY KEY AUTOINCREMENT,
  milestone integer NOT NULL,
  local_date text NOT NULL,
  active_days integer NOT NULL,
  total integer NOT NULL,
  correct integer NOT NULL,
  score_pct integer NOT NULL,
  estimated_known integer NOT NULL,
  suggested_start text NOT NULL,
  sections_json text NOT NULL DEFAULT '[]',
  strengths_json text NOT NULL DEFAULT '[]',
  weaknesses_json text NOT NULL DEFAULT '[]',
  recommendation text NOT NULL DEFAULT '',
  suggested_course_name text,
  created_at integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE badges (
  id text PRIMARY KEY,
  course_id text NOT NULL,
  unit_id text,
  title text NOT NULL,
  earned_local_date text NOT NULL,
  created_at integer NOT NULL
);
