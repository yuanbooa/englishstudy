-- 已移除语音翻译功能：只清掉没有条目的同名空壳课；已有句子的课保留为普通课程数据。
UPDATE settings
SET current_course_id = NULL
WHERE current_course_id IN (
  SELECT c.id
  FROM courses c
  WHERE c.name = '语音翻译句子'
    AND c.type = 'custom'
    AND c.course_type = 'sentence'
    AND NOT EXISTS (
      SELECT 1 FROM course_items ci WHERE ci.course_id = c.id
    )
);
--> statement-breakpoint
DELETE FROM course_units
WHERE course_id IN (
  SELECT c.id
  FROM courses c
  WHERE c.name = '语音翻译句子'
    AND c.type = 'custom'
    AND c.course_type = 'sentence'
    AND NOT EXISTS (
      SELECT 1 FROM course_items ci WHERE ci.course_id = c.id
    )
);
--> statement-breakpoint
DELETE FROM courses
WHERE name = '语音翻译句子'
  AND type = 'custom'
  AND course_type = 'sentence'
  AND NOT EXISTS (
    SELECT 1 FROM course_items ci WHERE ci.course_id = courses.id
  );
