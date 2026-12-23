CREATE TABLE active_marks (
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'sentence',
  use_count INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (kind, item_id)
);
--> statement-breakpoint
CREATE TABLE error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  wrong_text TEXT NOT NULL DEFAULT '',
  correct_text TEXT NOT NULL DEFAULT '',
  error_type TEXT NOT NULL,
  layer TEXT NOT NULL DEFAULT 'B',
  source_mode TEXT NOT NULL DEFAULT '',
  local_date TEXT NOT NULL,
  stage INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE reading_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'intensive',
  minutes REAL NOT NULL DEFAULT 0,
  retell_json TEXT NOT NULL DEFAULT '{}',
  gist_correct INTEGER,
  voice_retell INTEGER NOT NULL DEFAULT 0,
  local_date TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE weekly_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_start TEXT NOT NULL,
  course_id TEXT NOT NULL,
  prev_daily INTEGER NOT NULL,
  new_daily INTEGER NOT NULL,
  suggestion TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
