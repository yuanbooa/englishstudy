DROP TABLE IF EXISTS entries;
--> statement-breakpoint
DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
CREATE TABLE settings (
  id INTEGER PRIMARY KEY,
  daily_new INTEGER NOT NULL DEFAULT 12,
  daily_minutes INTEGER NOT NULL DEFAULT 45,
  review_cap INTEGER NOT NULL DEFAULT 80,
  chunk_daily INTEGER NOT NULL DEFAULT 5,
  start_cefr TEXT NOT NULL DEFAULT 'A1',
  goal_profile TEXT NOT NULL DEFAULT '未定',
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE word_progress (
  word_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'learning',
  depth TEXT NOT NULL DEFAULT 'D2',
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  starred INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER,
  first_learned_at INTEGER,
  last_reviewed_at INTEGER,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE chunk_progress (
  chunk_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'learning',
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  starred INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER,
  first_learned_at INTEGER,
  last_reviewed_at INTEGER,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE review_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  grade TEXT NOT NULL,
  correct INTEGER NOT NULL DEFAULT 0,
  local_date TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX review_log_date_idx ON review_log (local_date);
--> statement-breakpoint
CREATE TABLE diagnostic_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taken_local_date TEXT NOT NULL,
  total INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  estimated_known INTEGER NOT NULL,
  suggested_start TEXT NOT NULL,
  per_level_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE diagnostic_state (
  id INTEGER PRIMARY KEY,
  answers_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
