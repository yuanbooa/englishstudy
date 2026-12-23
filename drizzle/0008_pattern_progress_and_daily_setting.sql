CREATE TABLE pattern_progress (
  pattern_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'learning',
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  starred INTEGER NOT NULL DEFAULT 0,
  familiarity TEXT,
  confidence TEXT,
  due_at INTEGER,
  first_learned_at INTEGER,
  last_reviewed_at INTEGER,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN pattern_daily INTEGER NOT NULL DEFAULT 5;
