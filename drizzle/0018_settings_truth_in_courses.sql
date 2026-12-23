-- 设置真值归一：每日量只认课程（全局 daily_new/chunk_daily/pattern_daily
-- 字段保留兼容旧备份导入，不再是真值，本迁移不删列、不动学习数据）。
-- 单组复习上限由旧默认 80 调为 40（与每日分钟预算匹配）；只改仍停在
-- 旧默认值的行，用户自定义过的其他值不动。
UPDATE settings SET review_cap = 40 WHERE review_cap = 80;
--> statement-breakpoint
-- 目标画像与当前所选目标课对齐：当前课是某门目标课时，goal_profile
-- 同步为该目标（此后选目标课/CEFR 课由服务端自动同步）。
UPDATE settings SET goal_profile = '备考' WHERE current_course_id = 'goal-备考';
--> statement-breakpoint
UPDATE settings SET goal_profile = '职场' WHERE current_course_id = 'goal-职场';
--> statement-breakpoint
UPDATE settings SET goal_profile = '口语' WHERE current_course_id = 'goal-口语';
--> statement-breakpoint
UPDATE settings SET goal_profile = '学术' WHERE current_course_id = 'goal-学术';
--> statement-breakpoint
-- 画像未定但已有在学目标课时，与在学目标课对齐（备考优先）。
UPDATE settings SET goal_profile = '备考' WHERE goal_profile = '未定' AND EXISTS (SELECT 1 FROM courses WHERE id = 'goal-备考' AND active = 1 AND archived = 0);
--> statement-breakpoint
UPDATE settings SET goal_profile = '职场' WHERE goal_profile = '未定' AND EXISTS (SELECT 1 FROM courses WHERE id = 'goal-职场' AND active = 1 AND archived = 0);
--> statement-breakpoint
UPDATE settings SET goal_profile = '口语' WHERE goal_profile = '未定' AND EXISTS (SELECT 1 FROM courses WHERE id = 'goal-口语' AND active = 1 AND archived = 0);
--> statement-breakpoint
UPDATE settings SET goal_profile = '学术' WHERE goal_profile = '未定' AND EXISTS (SELECT 1 FROM courses WHERE id = 'goal-学术' AND active = 1 AND archived = 0);
--> statement-breakpoint
-- 起始层与当前所选 CEFR 课对齐。
UPDATE settings SET start_cefr = substr(current_course_id, 6) WHERE current_course_id LIKE 'cefr-%';
