ALTER TABLE review_log ADD COLUMN event_type TEXT;
--> statement-breakpoint
ALTER TABLE review_log ADD COLUMN prev_due_at INTEGER;
--> statement-breakpoint
CREATE TABLE user_sentences (
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  sentence TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, item_id)
);
--> statement-breakpoint
CREATE TABLE diagnostic_chunk_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taken_local_date TEXT NOT NULL,
  can INTEGER NOT NULL,
  total INTEGER NOT NULL,
  suggested_chunk_daily INTEGER NOT NULL,
  answers_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
