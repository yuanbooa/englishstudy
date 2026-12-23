UPDATE module_progress SET status = 'practiced' WHERE status = 'completed';
--> statement-breakpoint
UPDATE module_progress SET status = 'seen' WHERE status = 'skipped' OR (status = 'pending' AND self_check_json <> '[]');
--> statement-breakpoint
UPDATE module_progress SET status = 'unseen' WHERE status = 'pending';
