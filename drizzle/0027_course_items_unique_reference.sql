-- 同课同条目只引用一次：先合并重复行的备注/释义覆盖到保留行（最早 id），再删重复行，最后建唯一索引。
UPDATE course_items
SET note = COALESCE(note, (
  SELECT dup.note FROM course_items dup
  WHERE dup.course_id = course_items.course_id
    AND dup.kind = course_items.kind
    AND dup.item_id = course_items.item_id
    AND dup.note IS NOT NULL
  ORDER BY dup.id ASC LIMIT 1
)),
meaning_override = COALESCE(meaning_override, (
  SELECT dup.meaning_override FROM course_items dup
  WHERE dup.course_id = course_items.course_id
    AND dup.kind = course_items.kind
    AND dup.item_id = course_items.item_id
    AND dup.meaning_override IS NOT NULL
  ORDER BY dup.id ASC LIMIT 1
))
WHERE id IN (
  SELECT MIN(id) FROM course_items GROUP BY course_id, kind, item_id
);
--> statement-breakpoint
DELETE FROM course_items
WHERE id NOT IN (
  SELECT MIN(id) FROM course_items GROUP BY course_id, kind, item_id
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS course_items_course_kind_item_unique
ON course_items (course_id, kind, item_id);
