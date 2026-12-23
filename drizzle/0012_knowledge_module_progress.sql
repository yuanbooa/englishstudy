CREATE TABLE module_progress (
  module_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending',
  self_check_json TEXT NOT NULL DEFAULT '[]',
  completed_local_date TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO module_progress (module_id, status, self_check_json, completed_local_date, updated_at)
SELECT CASE day
  WHEN 1 THEN 'phonics-1' WHEN 3 THEN 'phonics-2' WHEN 5 THEN 'phonics-3'
  WHEN 8 THEN 'phonics-4' WHEN 10 THEN 'phonics-5' WHEN 12 THEN 'phonics-6'
  WHEN 15 THEN 'phonics-7' WHEN 16 THEN 'phonics-8' WHEN 18 THEN 'phonics-9'
  WHEN 20 THEN 'phonics-10' WHEN 22 THEN 'phonics-11' WHEN 24 THEN 'phonics-12'
  WHEN 25 THEN 'phonics-13' WHEN 27 THEN 'phonics-14'
  WHEN 31 THEN 'grammar-1' WHEN 33 THEN 'grammar-2' WHEN 38 THEN 'grammar-3'
  WHEN 40 THEN 'grammar-4' WHEN 45 THEN 'grammar-5' WHEN 52 THEN 'grammar-6'
  WHEN 59 THEN 'grammar-7' WHEN 66 THEN 'grammar-8' WHEN 73 THEN 'grammar-9'
  WHEN 80 THEN 'grammar-10' WHEN 87 THEN 'grammar-11' WHEN 89 THEN 'grammar-12'
  WHEN 94 THEN 'grammar-13' WHEN 96 THEN 'grammar-14' WHEN 101 THEN 'grammar-15'
  WHEN 103 THEN 'grammar-16' WHEN 108 THEN 'grammar-17' WHEN 110 THEN 'grammar-18'
  WHEN 115 THEN 'grammar-19' WHEN 117 THEN 'grammar-20' WHEN 122 THEN 'grammar-21'
  WHEN 129 THEN 'grammar-22' WHEN 136 THEN 'grammar-23' WHEN 138 THEN 'grammar-24'
  WHEN 143 THEN 'grammar-25' WHEN 150 THEN 'grammar-26' WHEN 157 THEN 'grammar-27'
  WHEN 164 THEN 'grammar-28' WHEN 171 THEN 'grammar-29' WHEN 178 THEN 'grammar-30'
END, status, self_check_json, completed_local_date, updated_at
FROM course_lessons
WHERE day IN (1,3,5,8,10,12,15,16,18,20,22,24,25,27,31,33,38,40,45,52,59,66,73,80,87,89,94,96,101,103,108,110,115,117,122,129,136,138,143,150,157,164,171,178);
