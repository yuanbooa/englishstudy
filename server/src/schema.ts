import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// The 11,000-word / 1,100-chunk / 400-pattern （搭配 300 + 语法 100) libraries
// ship as a built-in dataset (server/src/data.ts). These tables hold only
// the learner's own state.

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  // 每日量真值在课程（courses.daily_amount）。dailyNew/chunkDaily/
  // patternDaily 是旧全局字段，只保留兼容旧备份导入与内置课首次
  // 建行时的初始每日量，不再是真值（迁移 0018 起界面不再编辑）。
  // 退役计划（治理批定版）：不删列不删数据——旧备份恢复仍要读它们；
  // 待备份格式升 version 3 且不再需要兼容 v1/v2 时，再随迁移删列。
  dailyNew: integer("daily_new").notNull().default(12),
  dailyMinutes: integer("daily_minutes").notNull().default(45),
  // 单组复习上限：一次复习组最多取多少到期项。默认 40（迁移 0018
  // 把旧默认 80 调为 40，自定义值不动）。
  reviewCap: integer("review_cap").notNull().default(40),
  chunkDaily: integer("chunk_daily").notNull().default(5),
  // 每日句型练习条数。Column added in 0008_pattern_progress.
  patternDaily: integer("pattern_daily").notNull().default(5),
  startCefr: text("start_cefr").notNull().default("A1"),
  goalProfile: text("goal_profile").notNull().default("未定"),
  // 主攻口音：en-GB 英音 / en-US 美音。Column added in 0004_settings_accent;
  // drives card highlighting and the default TTS voice for examples.
  accent: text("accent", { enum: ["en-GB", "en-US"] })
    .notNull()
    .default("en-GB"),
  // 自然拼读拆分层开关：1 开（默认）/ 0 关。Column added in
  // 0007_settings_phonics_toggle; off restores the plain headword.
  phonicsEnabled: integer("phonics_enabled").notNull().default(1),
  // 当前课程 id（courses.id；null = 默认内置队列课）。Column added in 0015.
  currentCourseId: text("current_course_id"),
  // 五步闭环强度偏好：auto 按价值分 D1/D2/D3，或固定档位。Column added in 0016.
  learningIntensity: text("learning_intensity", {
    enum: ["auto", "D1", "D2", "D3"],
  })
    .notNull()
    .default("auto"),
  // 读步开关：0 时 D2/D3 自动跳过读步且不计跳步惩罚。Column added in 0016.
  readStepEnabled: integer("read_step_enabled").notNull().default(1),
  // 学步自动朗读开关：进入学步（新词）或展开（到期词）时自动读一遍整词，
  // 默认开。Column added in 0017.
  autoReadEnabled: integer("auto_read_enabled").notNull().default(1),
  // 每周复习日：0 周日 … 6 周六，null = 不设。当天只复习不推新词
  // （不改课程每日量）。Column added in 0022.
  reviewWeekday: integer("review_weekday"),
  // 负荷联动今日覆盖：等于今天时，复习日/到期过载减量今天不生效
  // （一键恢复原量），明天自动失效。Column added in 0022.
  loadOverrideDate: text("load_override_date"),
  // 例句成分轻标注开关（主语/谓语/宾语），默认关保持极简。0022.
  sentenceParseEnabled: integer("sentence_parse_enabled").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const wordProgress = sqliteTable("word_progress", {
  wordId: integer("word_id").primaryKey(),
  status: text("status", { enum: ["learning", "review", "mastered", "known"] })
    .notNull()
    .default("learning"),
  depth: text("depth", { enum: ["D1", "D2", "D3"] }).notNull().default("D2"),
  ease: real("ease").notNull().default(2.5),
  intervalDays: real("interval_days").notNull().default(0),
  reps: integer("reps").notNull().default(0),
  lapses: integer("lapses").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  wrongCount: integer("wrong_count").notNull().default(0),
  starred: integer("starred").notNull().default(0),
  // Unified familiarity: "new" = 生词本， "known" = 熟词本， null = 未定/普通待学.
  // Grading and manual marking write this same field. starred is the
  // independent 收藏 flag only (setItemStarred); it does not mirror
  // familiarity and grading never writes it (migration 0015 cleared the
  // old mirror values, familiarity kept the state losslessly).
  familiarity: text("familiarity", { enum: ["new", "known"] }),
  // Confidence tier tied to the last decision: low（不认识）/ midLow（不确定·手动生词）
  // / midHigh（认识）/ high（太熟了）. Null on legacy rows; derived on read.
  confidence: text("confidence", { enum: ["low", "midLow", "midHigh", "high"] }),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  // 0 = pre-P1 schedule (may be legacy), 1 = written by current model.
  scheduleVersion: integer("schedule_version").notNull().default(0),
  firstLearnedAt: integer("first_learned_at", { mode: "timestamp_ms" }),
  lastReviewedAt: integer("last_reviewed_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const chunkProgress = sqliteTable("chunk_progress", {
  chunkId: text("chunk_id").primaryKey(),
  status: text("status", { enum: ["learning", "review", "mastered", "known"] })
    .notNull()
    .default("learning"),
  ease: real("ease").notNull().default(2.5),
  intervalDays: real("interval_days").notNull().default(0),
  reps: integer("reps").notNull().default(0),
  lapses: integer("lapses").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  wrongCount: integer("wrong_count").notNull().default(0),
  starred: integer("starred").notNull().default(0),
  familiarity: text("familiarity", { enum: ["new", "known"] }),
  confidence: text("confidence", { enum: ["low", "midLow", "midHigh", "high"] }),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  // 0 = pre-P1 schedule (may be legacy), 1 = written by current model.
  scheduleVersion: integer("schedule_version").notNull().default(0),
  firstLearnedAt: integer("first_learned_at", { mode: "timestamp_ms" }),
  lastReviewedAt: integer("last_reviewed_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Patterns （搭配句型 300 + 语法句型 100, one table) share the exact
// familiarity/confidence model with words and chunks （生词本/熟词本，
// four grades, same check intervals). Migration 0009 moved the 300
// collocations' progress here from chunk_progress.
export const patternProgress = sqliteTable("pattern_progress", {
  patternId: text("pattern_id").primaryKey(),
  status: text("status", { enum: ["learning", "review", "mastered", "known"] })
    .notNull()
    .default("learning"),
  ease: real("ease").notNull().default(2.5),
  intervalDays: real("interval_days").notNull().default(0),
  reps: integer("reps").notNull().default(0),
  lapses: integer("lapses").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  wrongCount: integer("wrong_count").notNull().default(0),
  starred: integer("starred").notNull().default(0),
  familiarity: text("familiarity", { enum: ["new", "known"] }),
  confidence: text("confidence", { enum: ["low", "midLow", "midHigh", "high"] }),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  // 0 = pre-P1 schedule (may be legacy), 1 = written by current model.
  scheduleVersion: integer("schedule_version").notNull().default(0),
  firstLearnedAt: integer("first_learned_at", { mode: "timestamp_ms" }),
  lastReviewedAt: integer("last_reviewed_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const reviewLog = sqliteTable("review_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["word", "chunk", "pattern", "custom", "knowledge"] }).notNull(),
  itemId: text("item_id").notNull(),
  mode: text("mode").notNull(),
  grade: text("grade").notNull(),
  correct: integer("correct").notNull().default(0),
  responseMs: integer("response_ms"),
  // Interval/confidence before and after this decision, for per-tier
  // check pass-rate stats (e.g. the 30-day 熟词本 check).
  prevIntervalDays: real("prev_interval_days"),
  intervalDays: real("interval_days"),
  prevConfidence: text("prev_confidence"),
  confidence: text("confidence"),
  prevStateJson: text("prev_state_json"),
  // Semantic event: first 首学 / check 正式抽查 / requeue 同组巩固 /
  // practice 提前练习 / manual 手动流转 / quiz 测验 / diagnostic 诊断.
  // Null on legacy rows; stats infer formal checks for those.
  eventType: text("event_type"),
  // 客户端生成的单题作答幂等键（迁移 0029）：同一题重试/双击/恢复
  // 重发只记一次账；null = 旧客户端或非测验事件，不参与去重。
  idempotencyKey: text("idempotency_key"),
  prevDueAt: integer("prev_due_at", { mode: "timestamp_ms" }),
  localDate: text("local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const diagnosticResults = sqliteTable("diagnostic_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  takenLocalDate: text("taken_local_date").notNull(),
  total: integer("total").notNull(),
  correct: integer("correct").notNull(),
  estimatedKnown: integer("estimated_known").notNull(),
  suggestedStart: text("suggested_start").notNull(),
  perLevelJson: text("per_level_json").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const diagnosticState = sqliteTable("diagnostic_state", {
  id: integer("id").primaryKey(),
  answersJson: text("answers_json").notNull().default("[]"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// The learner's own sentence for a word/chunk/pattern, saved at grading
// time and echoed back at the next check (after reveal).
export const userSentences = sqliteTable("user_sentences", {
  kind: text("kind", { enum: ["word", "chunk", "pattern", "custom"] }).notNull(),
  itemId: text("item_id").notNull(),
  sentence: text("sentence").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Elastic 180-day reference plan: course_state records only an optional
// start date (no day locking, no make-up debt). course_lessons is the
// legacy day-lesson table kept for provenance; live module status lives
// in module_progress below. Curriculum content is static client data
// (client/src/modules-data.ts); only progress is stored.
// 退役计划（治理批定版）：course_lessons 与两处 self_check_json 不再
// 读写，只随备份导出/恢复与清空保留溯源；不删表不删数据。待备份
// 格式升 version 3 放弃 v1/v2 兼容时，再随迁移一并删除。
export const courseState = sqliteTable("course_state", {
  id: integer("id").primaryKey(),
  startedLocalDate: text("started_local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const courseLessons = sqliteTable("course_lessons", {
  day: integer("day").primaryKey(),
  status: text("status", { enum: ["completed", "skipped", "pending"] })
    .notNull()
    .default("pending"),
  // JSON array of checked self-check item indices for this lesson.
  selfCheckJson: text("self_check_json").notNull().default("[]"),
  completedLocalDate: text("completed_local_date"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const diagnosticChunkResults = sqliteTable("diagnostic_chunk_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  takenLocalDate: text("taken_local_date").notNull(),
  can: integer("can").notNull(),
  total: integer("total").notNull(),
  suggestedChunkDaily: integer("suggested_chunk_daily").notNull(),
  answersJson: text("answers_json").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Knowledge columns （拼读 13 课 / 句法 30 项）: standalone modules, any
// order, no day/week gating. Status is lightweight only: unseen -> seen
// (lesson opened) -> practiced (drill words read or practice launched);
// no manual check-in. Migration 0012 carried legacy course-lesson rows
// in; 0013 mapped completed->practiced, skipped/partial->seen,
// pending->unseen, preserving every row. self_check_json is a legacy
// column kept for provenance, no longer read or written.
export const moduleProgress = sqliteTable("module_progress", {
  moduleId: text("module_id").primaryKey(),
  status: text("status", { enum: ["practiced", "seen", "unseen"] })
    .notNull()
    .default("unseen"),
  selfCheckJson: text("self_check_json").notNull().default("[]"),
  // First practiced local date (legacy column name).
  completedLocalDate: text("completed_local_date"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});


// ---------- 课程区（第 1.5 批）：词库是基座，课程只是有序引用 ----------
// 内置课程由规则生成引用清单（builtinKey），自定义课程的引用落在
// course_units/course_items。进度永远只有全局一份：课程进度 =
// 引用与全局 progress 的交集实时计算，同词多课只学一次。

export const courses = sqliteTable("courses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: ["builtin", "custom"] }).notNull().default("custom"),
  // 内置课规则键（cefr-A1 / goal-备考 / chunks / patterns-collocation …）；
  // 自定义课为 null，引用在 course_items。
  builtinKey: text("builtin_key"),
  // 课程类型（迁移 0024）：导入七型 vocabulary/chunk/sentence/passage/
  // dialogue/mixed/skill（技能任务）；内置主线 vocabulary、词块课 chunk。
  // 负荷按类型系数加权，练习分发以条目显式类型为准。
  courseType: text("course_type", {
    enum: ["vocabulary", "chunk", "sentence", "passage", "dialogue", "mixed", "skill"],
  })
    .notNull()
    .default("vocabulary"),
  // 货架角色（迁移 0024）：course 正常列课 / training 法表判分训练区
  // 容器（货架不列课、进度徽章保留）/ guide 已归档导学。
  courseRole: text("course_role", { enum: ["course", "training", "guide"] })
    .notNull()
    .default("course"),
  // 技能链（迁移 0025）：reading/listening/speaking/writing/syntax/
  // function/connectors/generic。货架分组与推荐只认
  // course_type+course_role+skill_chain，不再按课名硬编码。
  skillChain: text("skill_chain", {
    enum: ["reading", "listening", "speaking", "writing", "syntax", "function", "connectors", "generic"],
  }),
  // 底座组课（迁移 0026）：rule_json 非空 = 规则课，引用按筛选条件
  // 动态生成（同内置切片口径，不落 course_items）；为空 = 快照/材料
  // 课，引用落在 course_items。source_kind 记来源：builtin 内置 /
  // rule 底座规则课 / snapshot 底座组课快照（含旧自定义课）/
  // material 导入材料（短文/对话/句子/技能/混合）/ wordlist 词表匹配。
  ruleJson: text("rule_json"),
  sourceKind: text("source_kind", {
    enum: ["builtin", "rule", "snapshot", "material", "wordlist"],
  })
    .notNull()
    .default("snapshot"),
  coverColor: text("cover_color").notNull().default("blue"),
  coverIcon: text("cover_icon").notNull().default("book"),
  dailyAmount: integer("daily_amount").notNull().default(12),
  mode: text("mode", { enum: ["sync", "quota"] }).notNull().default("quota"),
  sortOrder: integer("sort_order").notNull().default(0),
  archived: integer("archived").notNull().default(0),
  // 在学标记：今日页负荷汇总只算在学课程。
  active: integer("active").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const courseUnits = sqliteTable("course_units", {
  id: text("id").primaryKey(),
  courseId: text("course_id").notNull(),
  title: text("title").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const courseItems = sqliteTable("course_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseId: text("course_id").notNull(),
  unitId: text("unit_id"),
  kind: text("kind", { enum: ["word", "chunk", "pattern", "custom"] }).notNull(),
  itemId: text("item_id").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  // 课内备注 / 释义覆盖，只在本课显示，绝不回写基座。
  note: text("note"),
  meaningOverride: text("meaning_override"),
}, (t) => [
  // 同课同条目只引用一次（迁移 0027 先去重再建唯一索引）。
  uniqueIndex("course_items_course_kind_item_unique").on(t.courseId, t.kind, t.itemId),
]);

// 基座扩展：导入时基座没有、经用户确认建的自定义词条。
export const customItems = sqliteTable("custom_items", {
  id: text("id").primaryKey(),
  word: text("word").notNull(),
  ipaUk: text("ipa_uk").notNull().default(""),
  ipaUs: text("ipa_us").notNull().default(""),
  meaningsZh: text("meanings_zh").notNull().default(""),
  exampleEn: text("example_en").notNull().default(""),
  exampleZh: text("example_zh").notNull().default(""),
  sourceCourseId: text("source_course_id"),
  // 显式条目类型（迁移 0023 加列回填，分类真值 server/src/item-types.ts）：
  // word 词条 / rule 规则卡 / task 任务 / frame 框架 / root 词根卡。
  // task_type 为任务练习类型，null = 走五步。旧备份恢复的无类型行
  // 落默认 word/null，任务分发按标题规则兜底，行为不变。
  itemType: text("item_type", {
    enum: ["word", "rule", "task", "frame", "root", "sentence", "passage", "dialogue"],
  })
    .notNull()
    .default("word"),
  taskType: text("task_type", {
    enum: [
      "shadowing", "speaking", "writing", "phonics", "confusable",
      "longSentence", "listening", "generic", "morphology",
      "sentence", "passage", "dialogue",
      "reading", "syntax", "function", "connectors",
    ],
  }),
  // 结构化载荷（迁移 0024）：句子 {en,zh,tag} / 短文 {sentences,gist} /
  // 对话 {turns}；content_hash 为内容去重键（同内容复用同一条目）。
  payloadJson: text("payload_json"),
  contentHash: text("content_hash"),
  // 显式技能链（迁移 0025）：分发第一优先，标题/单元只作旧数据兜底。
  skillChain: text("skill_chain", {
    enum: ["reading", "listening", "speaking", "writing", "syntax", "function", "connectors", "generic"],
  }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 自定义词条进度：与单词/词块/句型同构的生熟模型，kind=custom 进日志。
export const customProgress = sqliteTable("custom_progress", {
  customId: text("custom_id").primaryKey(),
  status: text("status", { enum: ["learning", "review", "mastered", "known"] })
    .notNull()
    .default("learning"),
  ease: real("ease").notNull().default(2.5),
  intervalDays: real("interval_days").notNull().default(0),
  reps: integer("reps").notNull().default(0),
  lapses: integer("lapses").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  wrongCount: integer("wrong_count").notNull().default(0),
  starred: integer("starred").notNull().default(0),
  familiarity: text("familiarity", { enum: ["new", "known"] }),
  confidence: text("confidence", { enum: ["low", "midLow", "midHigh", "high"] }),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  scheduleVersion: integer("schedule_version").notNull().default(0),
  firstLearnedAt: integer("first_learned_at", { mode: "timestamp_ms" }),
  lastReviewedAt: integer("last_reviewed_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 导入批次：记录本次导入建了什么，支持整批撤销（删课程引用与
// 本次新建且未被其他课程引用的自定义词条，不动已有进度）。
export const importBatches = sqliteTable("import_batches", {
  id: text("id").primaryKey(),
  courseId: text("course_id").notNull(),
  summaryJson: text("summary_json").notNull().default("{}"),
  createdCustomIdsJson: text("created_custom_ids_json").notNull().default("[]"),
  undone: integer("undone").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 学习/复习/测验会话持久化：队列快照 + 位置 + 已答，刷新可续。
export const sessionState = sqliteTable("session_state", {
  key: text("key").primaryKey(),
  stateJson: text("state_json").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// ---------- P0：分级短文 + 错误日志周复盘 + 主动词（迁移 0019） ----------
// 主动标记：造句/复述/写作里用过、跟读说对才点亮，与生熟本独立。
export const activeMarks = sqliteTable("active_marks", {
  kind: text("kind", { enum: ["word", "chunk", "pattern", "custom"] }).notNull(),
  itemId: text("item_id").notNull(),
  source: text("source").notNull().default("sentence"),
  useCount: integer("use_count").notNull().default(1),
  firstAt: integer("first_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  lastAt: integer("last_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// 错误日志：五步/测验/专项答错自动汇入，A/B/C 分层，1/3/7/14/30 节奏重做。
export const errorLog = sqliteTable("error_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  itemId: text("item_id").notNull(),
  title: text("title").notNull(),
  wrongText: text("wrong_text").notNull().default(""),
  correctText: text("correct_text").notNull().default(""),
  errorType: text("error_type").notNull(),
  layer: text("layer", { enum: ["A", "B", "C"] }).notNull().default("B"),
  sourceMode: text("source_mode").notNull().default(""),
  localDate: text("local_date").notNull(),
  stage: integer("stage").notNull().default(0),
  dueDate: text("due_date").notNull(),
  resolved: integer("resolved").notNull().default(0),
  hitCount: integer("hit_count").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// 分级短文阅读记录：供周复盘统计阅读分钟/篇数与复述保存，不另开账。
export const readingRecords = sqliteTable("reading_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  articleId: text("article_id").notNull(),
  mode: text("mode").notNull().default("intensive"),
  minutes: real("minutes").notNull().default(0),
  retellJson: text("retell_json").notNull().default("{}"),
  gistCorrect: integer("gist_correct"),
  voiceRetell: integer("voice_retell").notNull().default(0),
  localDate: text("local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// 恢复导入前的自动快照（迁移 0020）：整批撤销恢复回原状。
// payload_json 与导出备份同格式（不含本表，避免递归）。
export const backupSnapshots = sqliteTable("backup_snapshots", {
  id: text("id").primaryKey(),
  label: text("label").notNull().default(""),
  payloadJson: text("payload_json").notNull(),
  undone: integer("undone").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// 周复盘建议一键应用记录：可撤销恢复原每日量。
export const weeklyAdjustments = sqliteTable("weekly_adjustments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  weekStart: text("week_start").notNull(),
  courseId: text("course_id").notNull(),
  prevDaily: integer("prev_daily").notNull(),
  newDaily: integer("new_daily").notNull(),
  suggestion: text("suggestion").notNull(),
  undone: integer("undone").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// ---------- 第 3 批：任务课真练习产出（迁移 0021）+ 影子跟读 ----------
// 任务条目（口语/写作/拼读判型/易混/长句/通用）的草稿与产出记录：
// draft 每条目一份（写作/通用自动保存，结算后清除），done 为每次
// 结算的产出（文本/词数/句数/秒数/自查勾选），供旧作重写对照与
// 周复盘口语次数/写作句数/听力分钟计数。录音不落库，只记秒数。
export const taskOutputs = sqliteTable("task_outputs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: text("item_id").notNull(),
  taskType: text("task_type", {
    enum: ["shadowing", "speaking", "writing", "phonics", "confusable", "longSentence", "listening", "generic", "morphology", "sentence", "passage", "dialogue", "reading", "syntax", "function", "connectors"],
  }).notNull(),
  status: text("status", { enum: ["draft", "done"] }).notNull().default("draft"),
  text: text("text").notNull().default(""),
  words: integer("words").notNull().default(0),
  sentences: integer("sentences").notNull().default(0),
  seconds: integer("seconds").notNull().default(0),
  checklistJson: text("checklist_json").notNull().default("[]"),
  localDate: text("local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// ---------- 第 4 批：阶段评估 + 单元徽章（迁移 0022） ----------
// 阶段评估只读抽样不改进度排期；报告落表可回看、与上次对比。
export const stageAssessments = sqliteTable("stage_assessments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  milestone: integer("milestone").notNull(),
  localDate: text("local_date").notNull(),
  activeDays: integer("active_days").notNull(),
  total: integer("total").notNull(),
  correct: integer("correct").notNull(),
  scorePct: integer("score_pct").notNull(),
  estimatedKnown: integer("estimated_known").notNull(),
  suggestedStart: text("suggested_start").notNull(),
  sectionsJson: text("sections_json").notNull().default("[]"),
  strengthsJson: text("strengths_json").notNull().default("[]"),
  weaknessesJson: text("weaknesses_json").notNull().default("[]"),
  recommendation: text("recommendation").notNull().default(""),
  suggestedCourseName: text("suggested_course_name"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// 单元/整课完成徽章（克制版）：id = courseId:unitId 或 courseId:complete，
// 幂等只发一次；进度口径与课程已学一致（reps>0 或熟词本）。
export const badges = sqliteTable("badges", {
  id: text("id").primaryKey(),
  courseId: text("course_id").notNull(),
  unitId: text("unit_id"),
  title: text("title").notNull(),
  earnedLocalDate: text("earned_local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// 删除墓碑（迁移 0025）：用户删掉的课程/条目默认不被预置导入、
// 全书导入、词根导入与重构自动复活；只有显式重建/手动导入才清除
// 对应墓碑。scope=course 时 item_key 为空串。
export const deletionTombstones = sqliteTable("deletion_tombstones", {
  id: text("id").primaryKey(),
  scope: text("scope", { enum: ["course", "item"] }).notNull(),
  courseName: text("course_name").notNull(),
  itemKey: text("item_key").notNull().default(""),
  title: text("title").notNull().default(""),
  courseType: text("course_type"),
  skillChain: text("skill_chain"),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
