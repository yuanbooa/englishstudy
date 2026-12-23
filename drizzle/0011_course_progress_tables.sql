CREATE TABLE course_state (
  id INTEGER PRIMARY KEY,
  started_local_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE course_lessons (
  day INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending',
  self_check_json TEXT NOT NULL DEFAULT '[]',
  completed_local_date TEXT,
  updated_at INTEGER NOT NULL
);
