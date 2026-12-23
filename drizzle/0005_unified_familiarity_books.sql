ALTER TABLE word_progress ADD COLUMN familiarity TEXT;
--> statement-breakpoint
ALTER TABLE chunk_progress ADD COLUMN familiarity TEXT;
--> statement-breakpoint
UPDATE word_progress SET familiarity = 'new' WHERE starred = 1;
--> statement-breakpoint
UPDATE chunk_progress SET familiarity = 'new' WHERE starred = 1;
--> statement-breakpoint
UPDATE word_progress SET familiarity = 'known'
WHERE familiarity IS NULL AND status IN ('mastered', 'known');
--> statement-breakpoint
UPDATE chunk_progress SET familiarity = 'known'
WHERE familiarity IS NULL AND status IN ('mastered', 'known');
--> statement-breakpoint
UPDATE word_progress SET familiarity = CASE
  WHEN (SELECT grade FROM review_log
        WHERE kind = 'word' AND item_id = CAST(word_progress.word_id AS TEXT)
          AND mode IN ('learn', 'review')
        ORDER BY id DESC LIMIT 1) IN ('again', 'hard') THEN 'new'
  ELSE 'known' END
WHERE familiarity IS NULL AND EXISTS (
  SELECT 1 FROM review_log
  WHERE kind = 'word' AND item_id = CAST(word_progress.word_id AS TEXT)
    AND mode IN ('learn', 'review'));
--> statement-breakpoint
UPDATE chunk_progress SET familiarity = CASE
  WHEN (SELECT grade FROM review_log
        WHERE kind = 'chunk' AND item_id = chunk_progress.chunk_id
          AND mode = 'chunk'
        ORDER BY id DESC LIMIT 1) IN ('again', 'hard') THEN 'new'
  ELSE 'known' END
WHERE familiarity IS NULL AND EXISTS (
  SELECT 1 FROM review_log
  WHERE kind = 'chunk' AND item_id = chunk_progress.chunk_id
    AND mode = 'chunk');
--> statement-breakpoint
UPDATE word_progress SET starred = CASE WHEN familiarity = 'new' THEN 1 ELSE 0 END;
--> statement-breakpoint
UPDATE chunk_progress SET starred = CASE WHEN familiarity = 'new' THEN 1 ELSE 0 END;
--> statement-breakpoint
UPDATE word_progress
SET status = 'mastered',
    interval_days = MAX(interval_days, 45),
    due_at = COALESCE(due_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000 + 45 * 86400000)
WHERE status = 'known';
--> statement-breakpoint
UPDATE chunk_progress
SET status = 'mastered',
    interval_days = MAX(interval_days, 45),
    due_at = COALESCE(due_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000 + 45 * 86400000)
WHERE status = 'known';
