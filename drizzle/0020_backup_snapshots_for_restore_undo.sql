CREATE TABLE backup_snapshots (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
