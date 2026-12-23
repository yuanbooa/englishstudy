ALTER TABLE settings ADD COLUMN current_course_id TEXT;
--> statement-breakpoint
UPDATE word_progress SET starred = 0;
--> statement-breakpoint
UPDATE chunk_progress SET starred = 0;
--> statement-breakpoint
UPDATE pattern_progress SET starred = 0;
--> statement-breakpoint
CREATE TABLE courses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'custom',
  builtin_key TEXT,
  cover_color TEXT NOT NULL DEFAULT 'blue',
  cover_icon TEXT NOT NULL DEFAULT 'book',
  daily_amount INTEGER NOT NULL DEFAULT 12,
  mode TEXT NOT NULL DEFAULT 'quota',
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE course_units (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE course_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL,
  unit_id TEXT,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  meaning_override TEXT
);
--> statement-breakpoint
CREATE INDEX course_items_course_idx ON course_items (course_id, sort_order);
--> statement-breakpoint
CREATE TABLE custom_items (
  id TEXT PRIMARY KEY,
  word TEXT NOT NULL,
  ipa_uk TEXT NOT NULL DEFAULT '',
  ipa_us TEXT NOT NULL DEFAULT '',
  meanings_zh TEXT NOT NULL DEFAULT '',
  example_en TEXT NOT NULL DEFAULT '',
  example_zh TEXT NOT NULL DEFAULT '',
  source_course_id TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE custom_progress (
  custom_id TEXT PRIMARY KEY,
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
  schedule_version INTEGER NOT NULL DEFAULT 0,
  first_learned_at INTEGER,
  last_reviewed_at INTEGER,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}',
  created_custom_ids_json TEXT NOT NULL DEFAULT '[]',
  undone INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE session_state (
  key TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
