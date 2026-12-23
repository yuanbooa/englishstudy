ALTER TABLE courses ADD COLUMN skill_chain text;
--> statement-breakpoint
ALTER TABLE custom_items ADD COLUMN skill_chain text;
--> statement-breakpoint
CREATE TABLE deletion_tombstones (
  id text PRIMARY KEY,
  scope text NOT NULL,
  course_name text NOT NULL,
  item_key text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  course_type text,
  skill_chain text,
  deleted_at integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX deletion_tombstones_scope_name_item
  ON deletion_tombstones (scope, course_name, item_key);
--> statement-breakpoint
UPDATE courses SET skill_chain = 'reading' WHERE name = '阅读课';
--> statement-breakpoint
UPDATE courses SET skill_chain = 'listening' WHERE name = '听力课';
--> statement-breakpoint
UPDATE courses SET skill_chain = 'speaking' WHERE name IN ('口语产出', '口语话题课', '场景应用课');
--> statement-breakpoint
UPDATE courses SET skill_chain = 'writing' WHERE name = '写作课';
--> statement-breakpoint
UPDATE courses SET skill_chain = 'syntax' WHERE name IN ('句法与造句', '句法骨架课', '功能词课');
--> statement-breakpoint
UPDATE custom_items SET skill_chain = CASE task_type
  WHEN 'reading' THEN 'reading'
  WHEN 'passage' THEN 'reading'
  WHEN 'listening' THEN 'listening'
  WHEN 'shadowing' THEN 'listening'
  WHEN 'speaking' THEN 'speaking'
  WHEN 'dialogue' THEN 'speaking'
  WHEN 'writing' THEN 'writing'
  WHEN 'syntax' THEN 'syntax'
  WHEN 'longSentence' THEN 'syntax'
  WHEN 'function' THEN 'function'
  WHEN 'connectors' THEN 'connectors'
  WHEN 'generic' THEN 'generic'
  WHEN 'sentence' THEN 'generic'
  ELSE NULL END
WHERE task_type IS NOT NULL;
