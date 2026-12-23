ALTER TABLE courses ADD COLUMN course_type text NOT NULL DEFAULT 'vocabulary';
--> statement-breakpoint
ALTER TABLE courses ADD COLUMN course_role text NOT NULL DEFAULT 'course';
--> statement-breakpoint
ALTER TABLE custom_items ADD COLUMN payload_json text;
--> statement-breakpoint
ALTER TABLE custom_items ADD COLUMN content_hash text;
--> statement-breakpoint
CREATE INDEX idx_custom_items_content_hash ON custom_items (content_hash);
--> statement-breakpoint
UPDATE courses SET course_type = 'skill' WHERE name IN ('拼读解码课', '构词与猜词', '句法与造句', '阅读课', '听力课', '口语产出', '写作课', '备考导学', '构词法课', '词根词缀课', '功能词课', '句法骨架课', '口语话题课', '场景应用课', '词汇系统课', '词块句型课', '纠错与错误日志课', '学习方法与复盘课');
--> statement-breakpoint
UPDATE courses SET course_type = 'chunk' WHERE builtin_key = 'builtin-chunks';
--> statement-breakpoint
UPDATE courses SET course_role = 'training' WHERE name IN ('拼读解码课', '构词与猜词', '句法与造句');
--> statement-breakpoint
UPDATE courses SET course_role = 'guide' WHERE name = '备考导学';
