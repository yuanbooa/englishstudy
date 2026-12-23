import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import * as schema from "./schema";
import {
CEFR_LEVELS,
cefrIndex,
dataset,
defaultDepth,
type Chunk,
type SentencePattern,
type Word,
} from "./dataset";
import {
type AnyProgressRow,
CHUNK_CATEGORY_ORDER,
type Confidence,
PATTERN_CATEGORY_ORDER,
applyGrade,
applyManualMark,
chunkDetail,
chunkHeadVerb,
chunkOut,
confidenceOf,
dayStartUtc,
displayChunkMeanings,
dueBeforeFor,
enrichWord,
familiarityForGrade,
formalCheckRows,
gradeEnum,
gradeEventType,
gradePreviewShape,
gradePreviews,
intervalLabel,
isDue,
isLegacySchedule,
isScheduled,
legacyAlignmentPlan,
libraryItemShape,
loadSettings,
localDate,
manualPreviews,
newWordCandidates,
patternDetail,
patternOut,
progressOut,
progressShape,
saveSentence,
sentenceMap,
settingsOut,
settingsShape,
shiftDate,
shuffle,
srsStateOf,
streakFrom,
todayCounts,
tzOffsetMinutes,
withSentence,
wordDetail
} from "./core";
import {
BUILTIN_COURSES,
courseRefs,
describeBaseRule,
evaluateBaseRule,
normalizeBaseRule,
parseBaseRule,
isReferenceRef,
courseSummary,
derivedProfile,
ensureBuiltinCourses,
getCourseRow,
appendImportToCourse,
importCommit,
importPreview,
courseBaseRepairPlan,
repairCourseBaseRefs,
undoCourseBaseRepair,
isLearnedRef,
loadProgressMaps,
refExists,
progressOf,
resolveRefDisplay,
summarizeRefs,
type CourseRef,
type CourseRow,
type CourseSummary,
} from "./courses";
import { ARTICLES } from "./articles";
import {
BACKUP_VERSION,
RESET_CLEAR_TABLES,
cleanupStaleSessions,
collectBackup,
latestBackupSnapshot,
previewBackup,
restoreBackup,
undoRestore,
} from "./backup";
import { importPresetCourses as importPresetCoursesCore } from "./preset-courses";
import { importBookCourses as importBookCoursesCore } from "./book-courses";
import { importRootsCourse as importRootsCourseCore } from "./roots-course";
import { rootForWord } from "./roots-data";
import {
ARCHIVED_COURSE_MAP,
confusablePracticeItems,
normalizeReferenceKind,
referencePracticeItems,
referencePracticeState,
referenceTable,
restructureCourses as restructureCoursesCore,
type ReferenceKind,
} from "./restructure";
import { COURSE_TYPE_LOAD, isReferenceItemType, reconcileCourseClassification, reconcileItemClassification, type CourseType } from "./item-types";
import { sanitizePayload, type ImportCourseType } from "./typed-import";
import { rebuildSkillCourses as rebuildSkillCoursesCore } from "./skill-courses";
import {
applyCourseGovernance, findSameNameGroups, listOrphans,
} from "./course-governance";
import { clearCourseTombstones, recordCourseTombstone } from "./tombstones";
import {
ERROR_TYPE_LABELS,
itemTitleCorrect,
lemmaCandidates,
markActive,
recordError,
scanActiveFromText,
textUsesItem,
tokenize,
} from "./p0";
import {
SKILL_CHAINS,
chainForErrorType,
chainForTaskType,
scaffoldLevel,
} from "./skill-flow";
import {
morphLabelSummary,
morphologyRegistry,
searchMorphology,
} from "./morphology";
import {
buildMorphologyPracticeSet,
ED_ING_PAIRS,
morphologyPracticePools,
} from "./morphology-practice";


// ---------- 统一评分通道（地基）：四类条目共用调度/日志/撤销 ----------
// 旧分类型评分/队列动作已下线（治理批）；课程学习与自定义词条
// 统一走 gradeItem，队列统一走 getCourseQueue。所有结果写同一生熟模型 + review_log，一本账。
export type GradeKind = "word" | "chunk" | "pattern" | "custom";

// ---------- 撤销副作用日记（批1 P0 账本） ----------
// prev_state_json v2：{__undoV:2, progress, side}。side 只记本次评分
// 真正改动的错误日志/主动标记/造句/任务产出与被清草稿，撤销时逐项
// 回到评分前；旧格式（裸 progress / null）继续兼容，只回滚进度。
interface UndoSideState {
  sentence: Record<string, unknown> | null;
  active: Record<string, unknown>[];
  errors: Record<string, unknown>[];
  drafts: Record<string, unknown>[];
  doneIds: number[];
}
async function captureUndoSide(ctx: Ctx, kind: GradeKind, itemId: string): Promise<UndoSideState> {
  const db = ctx.db<typeof schema>();
  const [sentence] = await db.select().from(schema.userSentences)
    .where(and(eq(schema.userSentences.kind, kind), eq(schema.userSentences.itemId, itemId)));
  const active = await db.select().from(schema.activeMarks);
  const errors = await db.select().from(schema.errorLog)
    .where(and(eq(schema.errorLog.kind, kind), eq(schema.errorLog.itemId, itemId)));
  const outputs = await db.select().from(schema.taskOutputs)
    .where(eq(schema.taskOutputs.itemId, itemId));
  return {
    sentence: (sentence as unknown as Record<string, unknown>) ?? null,
    active: active as unknown as Record<string, unknown>[],
    errors: errors as unknown as Record<string, unknown>[],
    drafts: outputs.filter((o) => o.status === "draft") as unknown as Record<string, unknown>[],
    doneIds: outputs.filter((o) => o.status === "done").map((o) => o.id),
  };
}
async function finishUndoJournal(
  ctx: Ctx, logId: number, kind: GradeKind, itemId: string,
  progress: unknown, before: UndoSideState,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const after = await captureUndoSide(ctx, kind, itemId);
  const keyOf = (r: Record<string, unknown>) => `${r.kind}:${r.itemId}`;
  const beforeActive = new Map(before.active.map((r) => [keyOf(r), r]));
  const activeChanges = after.active
    .filter((r) => JSON.stringify(beforeActive.get(keyOf(r)) ?? null) !== JSON.stringify(r))
    .map((r) => ({ kind: r.kind, itemId: r.itemId, prev: beforeActive.get(keyOf(r)) ?? null }));
  const beforeErrors = new Map(before.errors.map((r) => [r.id as number, r]));
  const errorChanges = after.errors
    .filter((r) => JSON.stringify(beforeErrors.get(r.id as number) ?? null) !== JSON.stringify(r))
    .map((r) => ({ id: r.id, prev: beforeErrors.get(r.id as number) ?? null }));
  const side = {
    sentencePrev: before.sentence,
    sentenceChanged: JSON.stringify(before.sentence) !== JSON.stringify(after.sentence),
    activeChanges,
    errorChanges,
    draftPrev: before.drafts,
    doneIds: after.doneIds.filter((id) => !before.doneIds.includes(id)),
  };
  await db.update(schema.reviewLog)
    .set({ prevStateJson: JSON.stringify({ __undoV: 2, progress: progress ?? null, side }) })
    .where(eq(schema.reviewLog.id, logId));
}

/** 到期 custom 行（批1 口径统一）：只算仍存在且非查阅型（rule/root）的条目。 */
async function dueCustomProgress(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const items = await db.select().from(schema.customItems);
  const eligible = new Set(items.filter((i) => !isReferenceItemType(i.itemType)).map((i) => i.id));
  return (await db.select().from(schema.customProgress)).filter((r) => eligible.has(r.customId));
}

/** 会话失效（批3）：删课/重建/删条目清对应会话，不留脱钩快照。 */
async function clearCourseSessions(ctx: Ctx, courseIds: string[], itemKeys: string[] = []): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.sessionState);
  let cleared = 0;
  for (const row of rows) {
    const hitCourse = courseIds.some((id) => row.key.includes(id) || row.stateJson.includes(`"courseId":"${id}"`) || row.stateJson.includes(`"courseId": "${id}"`));
    const hitItem = itemKeys.some((k) => row.stateJson.includes(k));
    if (hitCourse || hitItem) {
      await db.delete(schema.sessionState).where(eq(schema.sessionState.key, row.key));
      cleared += 1;
    }
  }
  return cleared;
}

async function gradeItemCore(
  ctx: Ctx,
  args: {
    kind: GradeKind;
    id: string;
    grade: z.infer<typeof gradeEnum>;
    mode: string;
    depth?: "D1" | "D2" | "D3";
    responseMs?: number;
    sentence?: string;
    requeue?: boolean;
    spokeCorrect?: boolean;
    mistakes?: string[];
    // 第 3 批任务课真练习：产出元数据 + 逐题错误明细（规则编号/辨析），
    // 结算仍走本通道一本账，产出另记 task_outputs 供周复盘计数。
    taskMeta?: {
      type: "shadowing" | "speaking" | "writing" | "phonics" | "confusable" | "longSentence" | "listening" | "generic" | "morphology" | "sentence" | "passage" | "dialogue" | "reading" | "syntax" | "function" | "connectors";
      seconds?: number;
      words?: number;
      sentences?: number;
      checklist?: string[];
    };
    taskErrors?: { errorType: string; wrongText: string; correctText: string }[];
    localDate: string;
    tzOffsetMinutes?: number;
  },
) {
  const db = ctx.db<typeof schema>();
  const { wordById, chunkById, patternById } = await dataset();
  let cefr: string | undefined;
  let wordDepth: "D1" | "D2" | "D3" = "D2";
  let itemTitle = args.id;
  let itemCorrect = args.id;
  let customItemType: string | null = null;
  if (args.kind === "word") {
    const word = wordById.get(Number(args.id));
    if (!word) throw new Error("词库中没有这个词");
    cefr = word.cefr;
    wordDepth = defaultDepth(word.valueScore);
    itemTitle = word.word;
    itemCorrect = `${word.word} · ${word.meaningsZh}`;
  } else if (args.kind === "chunk") {
    const chunk = chunkById.get(args.id);
    if (!chunk) throw new Error("词块库中没有这一条");
    cefr = chunk.cefr;
    itemTitle = chunk.chunk;
    itemCorrect = `${chunk.chunk} · ${chunk.meaningsZh}`;
  } else if (args.kind === "pattern") {
    const pattern = patternById.get(args.id);
    if (!pattern) throw new Error("句型库中没有这一条");
    cefr = pattern.cefr;
    itemTitle = pattern.pattern;
    itemCorrect = `${pattern.pattern} · ${pattern.meaningsZh}`;
  } else {
    const rows = await db
      .select()
      .from(schema.customItems)
      .where(eq(schema.customItems.id, args.id));
    if (!rows[0]) throw new Error("自定义词条不存在");
    itemTitle = rows[0].word;
    itemCorrect = `${rows[0].word} · ${rows[0].meaningsZh}`;
    customItemType = rows[0].itemType;
  }
  const prevRows =
    args.kind === "word"
      ? await db.select().from(schema.wordProgress).where(eq(schema.wordProgress.wordId, Number(args.id)))
      : args.kind === "chunk"
        ? await db.select().from(schema.chunkProgress).where(eq(schema.chunkProgress.chunkId, args.id))
        : args.kind === "pattern"
          ? await db.select().from(schema.patternProgress).where(eq(schema.patternProgress.patternId, args.id))
          : await db.select().from(schema.customProgress).where(eq(schema.customProgress.customId, args.id));
  const prev = prevRows[0] as AnyProgressRow | undefined;
  const undoBefore = await captureUndoSide(ctx, args.kind, args.id);
  const now = new Date();
  const srs = applyGrade(srsStateOf(prev), args.grade, now, args.responseMs ?? null, cefr);
  const correct = args.grade === "again" ? 0 : 1;
  const eventType = gradeEventType(
    prev,
    dueBeforeFor(args.localDate, args.tzOffsetMinutes),
    args.requeue,
  );
  // 间隔推进口径统一：只有首学与到期正式抽查（check）推进间隔。
  // 提前练习/同组巩固评记得·秒懂只记熟悉度与正确记录，间隔、到期日
  // 与 ease 原样保留（与 quiz 答对只记计数同一口径，不偷跑到期日）；
  // 评忘了·模糊仍回退提前抽查（与 quiz 答错进生词本同一口径）。
  // 已有进度不回溯，只改今后判定。
  const keepSchedule =
    (eventType === "practice" || eventType === "requeue") &&
    (args.grade === "good" || args.grade === "easy") &&
    Boolean(prev?.dueAt);
  const keptIntervalDays = prev?.intervalDays ?? 0;
  // 短文/对话按完成度记账，不强塞四级 SRS 到期（方案第三批）。
  const noSrs = customItemType === "passage" || customItemType === "dialogue";
  const noSrsPassed = noSrs && (args.grade === "good" || args.grade === "easy");
  const common = {
    status: noSrs ? (noSrsPassed ? ("mastered" as const) : prev?.status === "mastered" ? ("mastered" as const) : ("learning" as const)) : srs.status,
    ease: keepSchedule && prev ? prev.ease : srs.ease,
    intervalDays: noSrs ? (prev?.intervalDays ?? 0) : keepSchedule ? keptIntervalDays : srs.intervalDays,
    reps: srs.reps,
    lapses: srs.lapses,
    correctCount: (prev?.correctCount ?? 0) + correct,
    wrongCount: (prev?.wrongCount ?? 0) + (1 - correct),
    starred: prev?.starred ?? 0,
    familiarity: noSrs ? (noSrsPassed ? ("known" as const) : prev?.familiarity === "known" && prev?.status === "mastered" ? ("known" as const) : ("new" as const)) : familiarityForGrade(args.grade),
    confidence: noSrs ? (noSrsPassed ? (prev?.confidence ?? ("midHigh" as const)) : ("midLow" as const)) : srs.confidence,
    dueAt: noSrs ? null : keepSchedule && prev?.dueAt ? prev.dueAt : srs.dueAt,
    scheduleVersion: 1,
    firstLearnedAt: prev?.firstLearnedAt ?? now,
    lastReviewedAt: now,
    updatedAt: now,
  };
  let saved: AnyProgressRow | undefined;
  if (args.kind === "word") {
    const values = {
      wordId: Number(args.id),
      depth: args.depth ?? (prev && "depth" in prev ? prev.depth : wordDepth),
      ...common,
    };
    [saved] = prev
      ? await db.update(schema.wordProgress).set(values).where(eq(schema.wordProgress.wordId, Number(args.id))).returning()
      : await db.insert(schema.wordProgress).values(values).returning();
  } else if (args.kind === "chunk") {
    const values = { chunkId: args.id, ...common };
    [saved] = prev
      ? await db.update(schema.chunkProgress).set(values).where(eq(schema.chunkProgress.chunkId, args.id)).returning()
      : await db.insert(schema.chunkProgress).values(values).returning();
  } else if (args.kind === "pattern") {
    const values = { patternId: args.id, ...common };
    [saved] = prev
      ? await db.update(schema.patternProgress).set(values).where(eq(schema.patternProgress.patternId, args.id)).returning()
      : await db.insert(schema.patternProgress).values(values).returning();
  } else {
    const values = { customId: args.id, ...common };
    [saved] = prev
      ? await db.update(schema.customProgress).set(values).where(eq(schema.customProgress.customId, args.id)).returning()
      : await db.insert(schema.customProgress).values(values).returning();
  }
  const [log] = await db
    .insert(schema.reviewLog)
    .values({
      kind: args.kind,
      itemId: args.id,
      mode: args.mode,
      grade: args.grade,
      correct,
      responseMs: args.responseMs ?? null,
      prevIntervalDays: prev?.intervalDays ?? 0,
      intervalDays: noSrs
        ? (prev?.intervalDays ?? 0)
        : keepSchedule
          ? keptIntervalDays
          : srs.intervalDays,
      prevConfidence: confidenceOf(prev),
      confidence: noSrs ? (prev?.confidence ?? "midHigh") : srs.confidence,
      prevStateJson: JSON.stringify(prev ?? null),
      eventType,
      prevDueAt: prev?.dueAt ?? null,
      localDate: args.localDate,
    })
    .returning({ id: schema.reviewLog.id });
  await saveSentence(ctx, args.kind, args.id, args.sentence);
  // P0 主动词：造句用过 / 跟读说对自动点亮；步内错误与「忘了」汇入错误日志。
  if (args.sentence?.trim() && textUsesItem(args.sentence, itemTitle)) {
    await markActive(ctx, args.kind, args.id, "sentence");
  }
  if (args.spokeCorrect) await markActive(ctx, args.kind, args.id, "speaking");
  // 任务产出自由文本（写作/通用/口语转写）扫描已学词点亮主动，与复述同口径。
  if (
    args.sentence?.trim() &&
    args.taskMeta &&
    ["writing", "generic", "speaking", "passage", "dialogue", "sentence", "reading", "syntax", "function", "connectors"].includes(args.taskMeta.type)
  ) {
    await scanActiveFromText(
      ctx,
      args.sentence,
      args.taskMeta.type === "speaking" || args.taskMeta.type === "dialogue"
        ? "speaking"
        : "writing",
    );
  }
  // 任务产出落账 + 清草稿（草稿只在未结算时存在）。
  if (args.taskMeta) {
    const now2 = new Date();
    await db.insert(schema.taskOutputs).values({
      itemId: args.id,
      taskType: args.taskMeta.type,
      status: "done",
      text: (args.sentence ?? "").slice(0, 4000),
      words: args.taskMeta.words ?? 0,
      sentences: args.taskMeta.sentences ?? 0,
      seconds: args.taskMeta.seconds ?? 0,
      checklistJson: JSON.stringify(args.taskMeta.checklist ?? []),
      localDate: args.localDate,
      createdAt: now2,
      updatedAt: now2,
    });
    await db
      .delete(schema.taskOutputs)
      .where(
        and(
          eq(schema.taskOutputs.itemId, args.id),
          eq(schema.taskOutputs.status, "draft"),
        ),
      );
  }
  for (const e of args.taskErrors ?? []) {
    await recordError(ctx, {
      kind: args.kind, itemId: args.id, title: itemTitle,
      correctText: e.correctText, errorType: e.errorType,
      sourceMode: args.mode, localDate: args.localDate,
      wrongText: e.wrongText,
    });
  }
  const mistakeTypes = [...new Set(args.mistakes ?? [])];
  for (const t of mistakeTypes) {
    await recordError(ctx, {
      kind: args.kind, itemId: args.id, title: itemTitle, correctText: itemCorrect,
      errorType: t, sourceMode: args.mode, localDate: args.localDate,
      wrongText: `${ERROR_TYPE_LABELS[t] ?? t}出错`,
    });
  }
  if (args.grade === "again" && mistakeTypes.length === 0) {
    await recordError(ctx, {
      kind: args.kind, itemId: args.id, title: itemTitle, correctText: itemCorrect,
      errorType: "again", sourceMode: args.mode, localDate: args.localDate,
      wrongText: "结算忘了",
    });
  }
  if (log?.id) await finishUndoJournal(ctx, log.id, args.kind, args.id, prev ?? null, undoBefore);
  ctx.invalidateQueries();
  return {
    progress: progressOut(saved) as z.infer<typeof progressShape>,
    nextLabel: noSrs
      ? "已完成"
      : keepSchedule
        ? "提前练习不改变复习日期"
        : intervalLabel(srs.intervalDays),
    logId: log?.id ?? 0,
    // 结算后条目未到期：紧接着再评（同组巩固）属提前练习，预览按
    // 提前练习口径（记得/秒懂复习日不变），与实际判定一致。
    gradePreviews: gradePreviews(srsStateOf(saved), cefr, !noSrs),
  };
}



/**
 * 起始层/目标画像随选课同步：选 CEFR 课同步 startCefr，选目标课
 * 同步 goalProfile。「我的」只读展示，不再有第二套开关。
 */
function profileSyncForCourse(courseId: string): {
  startCefr?: string;
  goalProfile?: string;
} {
  if (courseId.startsWith("cefr-")) {
    const level = courseId.slice(5);
    if ((CEFR_LEVELS as readonly string[]).includes(level)) {
      return { startCefr: level };
    }
  }
  if (courseId.startsWith("goal-")) {
    const goal = courseId.slice(5);
    if (["备考", "职场", "口语", "学术"].includes(goal)) {
      return { goalProfile: goal };
    }
  }
  return {};
}

/** 同名课程守卫（课程审核）：多处逻辑按课名识别（预置幂等/墓碑/技能重建），
 *  未归档同名课只允许一门；归档同名不挡新建。 */
async function assertCourseNameAvailable(
  ctx: Ctx, name: string, excludeId?: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.courses)
    .where(eq(schema.courses.name, name.trim()));
  if (rows.some((r) => r.archived === 0 && r.id !== excludeId)) {
    throw new Error(`已有同名课程「${name.trim()}」，请换个名字或先归档旧课`);
  }
}

const courseOutShape = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  group: z.string(),
  coverColor: z.string(),
  coverIcon: z.string(),
  dailyAmount: z.number(),
  mode: z.string(),
  archived: z.boolean(),
  active: z.boolean(),
  total: z.number(),
  learned: z.number(),
  known: z.number(),
  mastered: z.number(),
  newBook: z.number(),
  due: z.number(),
  remaining: z.number(),
  percent: z.number(),
  unitCount: z.number(),
  finishDate: z.string().nullable(),
  kinds: z.object({
    word: z.number(),
    chunk: z.number(),
    pattern: z.number(),
    custom: z.number(),
  }),
  // 查阅条目数（rule/root）：不进 total/percent/每日量。
  reference: z.number(),
  // 已归档旧课的内容去向（重构映射）；非归档旧课为 null。
  archivedInto: z.string().nullable(),
  courseType: z.string(),
  courseRole: z.string(),
  skillChain: z.string().nullable(),
  loadCoefficient: z.number(),
  // 来源二分（迁移 0026）：builtin/rule/snapshot/material/wordlist；
  // isRule 时条目按筛选条件动态生成，ruleSummary 明示组课条件。
  sourceKind: z.string(),
  isRule: z.boolean(),
  ruleSummary: z.string().nullable(),
});


// 底座组课筛选条件（规则课存 courses.rule_json，快照课生成时用）。
const basePickedSchema = z.object({
  kind: z.enum(["word", "chunk", "pattern"]),
  itemId: z.string().min(1).max(80),
});
const baseRuleSchema = z.object({
  version: z.literal(1).default(1),
  useFilter: z.boolean().default(true),
  kinds: z.array(z.enum(["word", "chunk", "pattern"])).min(1).max(3),
  cefr: z.array(z.string().max(4)).max(6).default([]),
  topics: z.array(z.string().max(30)).max(19).default([]),
  categories: z.array(z.string().max(30)).max(40).default([]),
  goals: z.array(z.string().max(10)).max(4).default([]),
  minValue: z.number().min(0).max(18).default(0),
  status: z
    .enum(["all", "unlearned", "learned", "newBook", "wrong"])
    .default("all"),
  query: z.string().max(80).default(""),
  picked: z.array(basePickedSchema).max(2000).default([]),
  excluded: z.array(basePickedSchema).max(2000).default([]),
  unitSize: z.number().int().min(5).max(100).default(20),
  limit: z.number().int().min(0).max(12000).default(0),
});

// 导入逐条决策（新建导入与导入追加共用同一 schema）。
const importDecisionSchema = z.object({
  term: z.string().min(1).max(500),
  meaning: z.string().max(2000).default(""),
  unitTitle: z.string().max(120).default(""),
  action: z.enum(["auto", "skip", "custom", "match"]),
  matchKind: z.string().max(20).optional(),
  matchId: z.string().max(80).optional(),
  ipaUk: z.string().max(80).optional(),
  ipaUs: z.string().max(80).optional(),
  exampleEn: z.string().max(2000).optional(),
  exampleZh: z.string().max(2000).optional(),
  note: z.string().max(2000).optional(),
  itemType: z
    .enum(["word", "rule", "task", "frame", "root", "sentence", "passage", "dialogue"])
    .optional(),
  taskType: z
    .enum(["shadowing", "speaking", "writing", "phonics", "confusable", "longSentence", "listening", "generic", "morphology", "sentence", "passage", "dialogue", "reading", "syntax", "function", "connectors"])
    .nullable()
    .optional(),
  skillChain: z
    .enum(["reading", "listening", "speaking", "writing", "syntax", "function", "connectors", "generic"])
    .nullable()
    .optional(),
  payloadJson: z.string().max(30000).nullable().optional(),
});
const importReportShape = z.object({
  total: z.number(),
  imported: z.number(),
  matched: z.number(),
  createdCustom: z.number(),
  reusedCustom: z.number(),
  skipped: z.number(),
  units: z.number(),
});

function courseOut(course: CourseRow, summary: CourseSummary) {
  return {
    id: course.id,
    name: course.name,
    type: course.type,
    group:
      course.type === "builtin"
        ? (BUILTIN_COURSES.find((b) => b.id === course.builtinKey)?.group ?? "内置课程")
        : "我的课程",
    coverColor: course.coverColor,
    coverIcon: course.coverIcon,
    dailyAmount: course.dailyAmount,
    mode: course.mode,
    archived: course.archived !== 0,
    active: course.active !== 0,
    ...summary,
    archivedInto:
      course.archived !== 0 ? (ARCHIVED_COURSE_MAP[course.name] ?? null) : null,
    courseType: course.courseType,
    courseRole: course.courseRole,
    skillChain: course.skillChain ?? null,
    loadCoefficient: COURSE_TYPE_LOAD[course.courseType as CourseType] ?? 1,
    sourceKind: course.sourceKind ?? "snapshot",
    isRule: Boolean(parseBaseRule(course.ruleJson)),
    ruleSummary: (() => {
      const rule = parseBaseRule(course.ruleJson);
      return rule ? describeBaseRule(rule) : null;
    })(),
  };
}

/** 规则课条目动态生成：手动增删/追加/改单元名前先转快照。 */
function assertNotRuleCourse(course: CourseRow) {
  if (parseBaseRule(course.ruleJson)) {
    throw new Error(
      "规则课按筛选条件动态生成，条目不可手动增删；先在课程设置转快照，或从底座新建一门组课",
    );
  }
}

// ---------- 音素详情卡 / 互动音标表（内容批，只读） ----------
// canonical 符号为英式 RP 44 音素；美式按对应关系检索：/ɒ/→/ɑː/、
// /əʊ/→/oʊ/、/ɜː/→/ɝː/、弱读 -er→/ɚ/，英式三合元音类 /ɪə eə ʊə/
// 在美式是元音 + 卷舌 /r/ 的序列。例词真值来自 phonicsByWordId 的
// 音节音素序列，位置按该序列的首/中/尾判定，不靠拼写猜。
const PHONEME_SYMBOLS = [
  "iː", "ɪ", "e", "æ", "ɑː", "ɒ", "ɔː", "ʊ", "uː", "ʌ", "ɜː", "ə",
  "eɪ", "aɪ", "ɔɪ", "aʊ", "əʊ", "ɪə", "eə", "ʊə",
  "p", "b", "t", "d", "k", "ɡ", "tʃ", "dʒ", "f", "v", "θ", "ð",
  "s", "z", "ʃ", "ʒ", "h", "m", "n", "ŋ", "l", "r", "w", "j",
] as const;

function phonemePatterns(
  symbol: string,
  accent: "en-GB" | "en-US",
): string[][] {
  if (accent === "en-US") {
    switch (symbol) {
      case "ɒ": return [["ɑː"], ["ɑ"]];
      case "əʊ": return [["oʊ"], ["əʊ"]];
      case "ɜː": return [["ɝː"], ["ɝ"], ["ɜː"]];
      case "ə": return [["ə"], ["ɚ"]];
      case "ɑː": return [["ɑː"], ["ɑ"]];
      case "ɔː": return [["ɔː"], ["ɔ"]];
      case "ɪə": return [["ɪ", "r"], ["ɪə"]];
      case "eə": return [["e", "r"], ["eə"]];
      case "ʊə": return [["ʊ", "r"], ["ʊə"]];
      default: return [[symbol]];
    }
  }
  return [[symbol]];
}

/** 词的扁平音素序列（主口音记录；无音节时回退另一口音）。 */
function wordPhonemeSeq(
  phonics: { uk: { syllables: { phonemes: string[] }[] }; us: { syllables: { phonemes: string[] }[] } } | undefined,
  accent: "en-GB" | "en-US",
): string[] {
  if (!phonics) return [];
  const primary = accent === "en-GB" ? phonics.uk : phonics.us;
  const other = accent === "en-GB" ? phonics.us : phonics.uk;
  const record = primary.syllables.length > 0 ? primary : other;
  return record.syllables.flatMap((s) => s.phonemes);
}

/** 命中位置集合：0 词首 / 1 词中 / 2 词尾（单音素词首尾同现）。 */
function phonemePositions(seq: string[], patterns: string[][]): Set<number> {
  const out = new Set<number>();
  for (const pattern of patterns) {
    for (let i = 0; i + pattern.length <= seq.length; i++) {
      if (pattern.every((p, j) => seq[i + j] === p)) {
        if (i === 0) out.add(0);
        if (i + pattern.length === seq.length) out.add(2);
        if (i > 0 && i + pattern.length < seq.length) out.add(1);
      }
    }
  }
  return out;
}

const phonemeExampleShape = z.object({
  id: z.number(),
  word: z.string(),
  ipaUk: z.string(),
  ipaUs: z.string(),
  cefr: z.string(),
  meaningsZh: z.string(),
  grapheme: z.string(),
  familiarity: z.string().nullable(),
  confidence: z.string().nullable(),
  learned: z.boolean(),
});


// ---------- P0：分级短文 + 错误日志周复盘 + 主动词 ----------
const FUNCTION_WORDS = new Set("the a an and or but if then else when while of at by for with about into through after over between out against during without before under around among i you he she it we they me him her us them my your his its our their this that these those am is are was were be been being have has had do does did will would shall should can could may might must not no yes so as than too very just also to in on from up down off into onto upon per via within without across behind beyond plus except but what who whom whose which where why how all any both each few more most other some such only own same then once here there again further now one two first mei tom anna chen li na sara priya mr mrs wang".split(" "));

async function learnedWordNames(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const { wordById } = await dataset();
  const wp = await db.select().from(schema.wordProgress);
  const names = new Set<string>();
  for (const p of wp) {
    if (p.reps > 0 || p.familiarity === "known") {
      const w = wordById.get(p.wordId);
      if (w) names.add(w.word.toLowerCase());
    }
  }
  return names;
}

function articleCoverage(article: (typeof ARTICLES)[number], learned: Set<string>) {
  let total = 0;
  let known = 0;
  const unknown = new Map<string, number>();
  for (const [en] of article.sentences) {
    for (const tok of tokenize(en)) {
      // 已认识只算实词：功能词与人名不进分母、不冒充已学。
      if (FUNCTION_WORDS.has(tok)) continue;
      total += 1;
      const cands = lemmaCandidates(tok);
      if (cands.some((c) => learned.has(c))) known += 1;
      else unknown.set(tok, (unknown.get(tok) ?? 0) + 1);
    }
  }
  return {
    wordCount: article.sentences.reduce((a, [en]) => a + tokenize(en).length, 0),
    knownPct: total ? Math.round((known / total) * 100) : 0,
    unknownTop: [...unknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w]) => w),
  };
}

function weekStartOf(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // 周一=0
  return shiftDate(dateStr, -dow);
}

interface WeekStats {
  weekStart: string; weekEnd: string; activeDays: number;
  newWordAccuracy: number | null; accuracy: number | null;
  hardCount: number; hardRate: number | null; answeredCount: number;
  readingMinutes: number; readingCount: number; listeningMinutes: number;
  speakingCount: number; writingCount: number; retention: number | null;
  light: string; suggestion: string; suggestedDaily: number | null;
}

async function computeWeek(ctx: Ctx, weekStart: string, today: string, currentDaily: number | null): Promise<WeekStats> {
  const db = ctx.db<typeof schema>();
  const weekEnd = shiftDate(weekStart, 6);
  const inWeek = (d: string) => d >= weekStart && d <= weekEnd;
  const log = (await db.select().from(schema.reviewLog)).filter((r) => inWeek(r.localDate));
  const reading = (await db.select().from(schema.readingRecords)).filter((r) => inWeek(r.localDate));
  const activeDates = new Set<string>([
    ...log.filter((r) => r.mode !== "manual" && r.mode !== "diagnostic" && r.eventType !== "manual").map((r) => r.localDate),
    ...reading.map((r) => r.localDate),
  ]);
  // 模糊（hard）不计答对（批2），单列 hardCount/hardRate。
  const rate = (rows: typeof log) => rows.length ? Math.round((rows.filter((r) => r.grade === "good" || r.grade === "easy").length / rows.length) * 100) : null;
  const firstRows = log.filter((r) => r.eventType === "first");
  const accRows = log.filter((r) => ["first", "check", "quiz"].includes(r.eventType ?? "") && r.mode !== "reading");
  const checkRows = log.filter((r) => r.eventType === "check");
  const accuracy = rate(accRows);
  const quizCount = (t: string) => log.filter((r) => r.mode === `quiz:${t}`).length;
  const sentences = await db.select().from(schema.userSentences);
  const sentenceCount = sentences.filter((s) => inWeek(s.updatedAt.toISOString().slice(0, 10))).length;
  // 任务课产出（第 3 批）：口语次数、写作句数（产出句数，userSentences
  // 已按每条目 1 句计入 sentenceCount，这里只补多出的句数避免重复）、
  // 听力分钟（听力任务 + 影子跟读计时）。
  const taskDone = (await db.select().from(schema.taskOutputs))
    .filter((r) => r.status === "done" && inWeek(r.localDate));
  const taskSpeaking = taskDone.filter(
    (r) => r.taskType === "speaking" || r.taskType === "dialogue",
  ).length;
  // 短文不双记：同日同篇已有 reading_records 时，任务产出不再重复计篇数/分钟。
  const readingKeys = new Set(reading.map((r) => `${r.articleId}:${r.localDate}`));
  const taskPassage = taskDone.filter((r) => r.taskType === "passage" &&
    !(r.itemId.startsWith("passage-article-") && readingKeys.has(`${r.itemId.slice("passage-article-".length)}:${r.localDate}`)));
  const taskPassageMinutes = taskPassage.reduce((a, r) => a + r.seconds / 60, 0);
  const taskWritingExtra = taskDone
    .filter((r) => r.taskType === "writing" || r.taskType === "generic")
    .reduce((a, r) => a + Math.max(0, r.sentences - 1), 0);
  const taskListeningMinutes = taskDone
    .filter(
      (r) =>
        r.taskType === "listening" ||
        r.taskType === "shadowing" ||
        r.taskType === "dialogue" ||
        r.taskType === "sentence",
    )
    .reduce((a, r) => a + r.seconds / 60, 0);
  let retellBoxes = 0;
  let voiceRetell = 0;
  for (const r of reading) {
    voiceRetell += r.voiceRetell;
    try {
      const obj = JSON.parse(r.retellJson) as Record<string, string>;
      retellBoxes += Object.values(obj).filter((v) => typeof v === "string" && v.trim()).length;
    } catch { /* 旧记录忽略 */ }
  }
  const isCurrent = weekStart === weekStartOf(today);
  let noLearn3 = false;
  if (isCurrent) {
    const allLog = await db.select().from(schema.reviewLog);
    const allReading = await db.select().from(schema.readingRecords);
    const dates = new Set([...allLog.map((r) => r.localDate), ...allReading.map((r) => r.localDate)]);
    noLearn3 = [0, 1, 2].every((i) => !dates.has(shiftDate(today, -i))) && dates.size > 0;
  }
  // 红黄绿只认正确率（与连续未学）：只有阅读等活动、没有答题数据时
  // 不判灯、不减量，避免无证据误减。
  let light = "none";
  if (noLearn3 || (accuracy !== null && accuracy < 70)) light = "red";
  else if (accuracy !== null && accuracy >= 85) light = "green";
  else if (accuracy !== null) light = "yellow";
  let suggestion = "保持当前每日量";
  let suggestedDaily: number | null = null;
  if (currentDaily !== null && currentDaily > 0) {
    if (light === "red") { suggestion = "暂停新词 2–3 天，只复习到期"; suggestedDaily = 0; }
    else if (light === "yellow") { suggestion = "减新词 30%，或材料降半级，先稳住正确率"; suggestedDaily = Math.max(1, Math.ceil(currentDaily * 0.7)); }
    else if (light === "green") { suggestion = "状态很好，保持当前每日量，可微增或读挑战级短文"; }
    else { suggestion = "数据还少，先学起来，下周再判定"; }
  }
  return {
    weekStart, weekEnd, activeDays: activeDates.size,
    newWordAccuracy: rate(firstRows), accuracy,
    hardCount: accRows.filter((r) => r.grade === "hard").length,
    hardRate: accRows.length ? Math.round((accRows.filter((r) => r.grade === "hard").length / accRows.length) * 100) : null,
    answeredCount: accRows.length,
    readingMinutes: Math.round((reading.reduce((a, r) => a + r.minutes, 0) + taskPassageMinutes) * 10) / 10,
    readingCount: reading.length + taskPassage.length,
    listeningMinutes: Math.round(((quizCount("listening") + quizCount("dictation") + quizCount("listen")) * 0.5 + taskListeningMinutes) * 10) / 10,
    speakingCount: quizCount("speaking") + voiceRetell + taskSpeaking,
    writingCount: quizCount("writing") + sentenceCount + retellBoxes + taskWritingExtra,
    retention: checkRows.length ? Math.round((checkRows.filter((r) => r.grade === "good" || r.grade === "easy").length / checkRows.length) * 100) : null,
    light, suggestion, suggestedDaily,
  };
}

const weekShape = z.object({
  weekStart: z.string(), weekEnd: z.string(), activeDays: z.number(),
  newWordAccuracy: z.number().nullable(), accuracy: z.number().nullable(),
  hardCount: z.number(), hardRate: z.number().nullable(), answeredCount: z.number(),
  readingMinutes: z.number(), readingCount: z.number(), listeningMinutes: z.number(),
  speakingCount: z.number(), writingCount: z.number(), retention: z.number().nullable(),
  light: z.string(), suggestion: z.string(), suggestedDaily: z.number().nullable(),
});



// ---------- 第 4 批：阶段评估 / 负荷联动 / 徽章 / 拼读生词 ----------
// 阶段评估复用诊断抽样池（diagnosticWordIds/ChunkIds + 句型库），
// 只读抽样、服务端判分，绝不写进度/排期（一本账只多一条活动日志）。
// 负荷联动只调「今日新词数」，不改课程每日量：复习日 0、到期过载
// 按阈值下调，今日覆盖一键恢复原量；与周复盘红黄绿同一方向
// （黄减 30%/红暂停是改每日量，本联动是当日临时量，不冲突叠加改账）。

function hashSeedText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(values: T[], seedText: string): T[] {
  const arr = [...values];
  let seed = hashSeedText(seedText) || 1;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = tmp;
  }
  return arr;
}

/** 累计有效学习天数：有真实学习活动（非手动/诊断）的不同日期数。 */
async function activeLearningDays(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const log = await db
    .select({ localDate: schema.reviewLog.localDate, mode: schema.reviewLog.mode, eventType: schema.reviewLog.eventType })
    .from(schema.reviewLog);
  const reading = await db
    .select({ localDate: schema.readingRecords.localDate })
    .from(schema.readingRecords);
  const dates = new Set<string>();
  for (const r of log) {
    if (r.mode === "manual" || r.mode === "diagnostic" || r.eventType === "manual" || r.eventType === "diagnostic") continue;
    dates.add(r.localDate);
  }
  for (const r of reading) dates.add(r.localDate);
  return dates.size;
}

const ASSESSMENT_MILESTONES = [30, 60, 90] as const;

interface AssessmentQuestion {
  id: string;
  section: "word" | "chunk" | "pattern" | "listening";
  sectionLabel: string;
  prompt: string;
  promptSub: string;
  speakText: string;
  options: string[];
  answer: string;
  cefr: string;
}

const firstMeaning = (raw: string) => (raw.split("|")[0] ?? raw).trim();

/** 全部义项集合（去词性前缀归一）：干扰项任一义项与题面首义相同即双解，排除。 */
const allSenseSet = (raw: string): Set<string> =>
  new Set(
    raw
      .split("|")
      .map((x) => x.trim().replace(/^([a-zA-Z]+\.\s*)+/, "").trim().toLowerCase())
      .filter(Boolean),
  );
const firstSenseKey = (raw: string): string =>
  firstMeaning(raw).replace(/^([a-zA-Z]+\.\s*)+/, "").trim().toLowerCase();
/** 干扰释义去重 + 排除任一义项与答案首义重合（防双解/重复选项）。 */
function uniqueSenseDistractors<T>(
  pool: T[],
  answerRaw: string,
  rawOf: (item: T) => string,
  count = 3,
): string[] {
  const answerKey = firstSenseKey(answerRaw);
  const seen = new Set([answerKey]);
  const out: string[] = [];
  for (const item of pool) {
    const raw = rawOf(item);
    if (allSenseSet(raw).has(answerKey)) continue;
    const text = firstMeaning(raw);
    const key = firstSenseKey(raw);
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= count) break;
  }
  return out;
}

async function buildAssessmentQuestions(seed: string): Promise<AssessmentQuestion[]> {
  const { words, wordById, chunkById, patterns, diagnosticWordIds, diagnosticChunkIds } =
    await dataset();
  const questions: AssessmentQuestion[] = [];
  const diagWords = diagnosticWordIds
    .map((id) => wordById.get(id))
    .filter((w): w is Word => Boolean(w));
  // 单词 12：每 CEFR 层抽 2（诊断池分层），看英文选中文。
  for (const cefr of CEFR_LEVELS) {
    const pool = diagWords.filter((w) => w.cefr === cefr);
    const picked = seededShuffle(pool, `${seed}:word:${cefr}`).slice(0, 2);
    for (const w of picked) {
      const answer = firstMeaning(w.meaningsZh);
      const distractors = uniqueSenseDistractors(
        seededShuffle(pool.filter((o) => o.id !== w.id), `${seed}:word-opt:${w.id}`),
        w.meaningsZh,
        (o) => o.meaningsZh,
      );
      questions.push({
        id: `word:${w.id}`,
        section: "word",
        sectionLabel: "单词",
        prompt: w.word,
        promptSub: `${w.cefr} · 选正确释义`,
        speakText: "",
        options: seededShuffle([answer, ...distractors], `${seed}:word-shuffle:${w.id}`),
        answer,
        cefr: w.cefr,
      });
    }
  }
  // 词块 6：诊断词块池抽样，看词块选释义。
  const diagChunks = diagnosticChunkIds
    .map((id) => chunkById.get(id))
    .filter((c): c is Chunk => Boolean(c));
  for (const c of seededShuffle(diagChunks, `${seed}:chunk`).slice(0, 6)) {
    const answer = firstMeaning(displayChunkMeanings(c.meaningsZh));
    const distractors = uniqueSenseDistractors(
      seededShuffle(diagChunks.filter((o) => o.id !== c.id), `${seed}:chunk-opt:${c.id}`),
      displayChunkMeanings(c.meaningsZh),
      (o) => displayChunkMeanings(o.meaningsZh),
    );
    questions.push({
      id: `chunk:${c.id}`,
      section: "chunk",
      sectionLabel: "词块",
      prompt: c.chunk,
      promptSub: `${c.cefr} · 选正确释义`,
      speakText: "",
      options: seededShuffle([answer, ...distractors], `${seed}:chunk-shuffle:${c.id}`),
      answer,
      cefr: c.cefr,
    });
  }
  // 句型 6：搭配/语法各 3，看框架选释义。
  for (const group of ["搭配句型", "语法句型"] as const) {
    const pool = patterns.filter((p) => p.group === group);
    for (const pat of seededShuffle(pool, `${seed}:pattern:${group}`).slice(0, 3)) {
      const answer = firstMeaning(displayChunkMeanings(pat.meaningsZh));
      const distractors = uniqueSenseDistractors(
        seededShuffle(pool.filter((o) => o.id !== pat.id), `${seed}:pattern-opt:${pat.id}`),
        displayChunkMeanings(pat.meaningsZh),
        (o) => displayChunkMeanings(o.meaningsZh),
      );
      questions.push({
        id: `pattern:${pat.id}`,
        section: "pattern",
        sectionLabel: "句型",
        prompt: pat.pattern,
        promptSub: `${group} · ${pat.cefr} · 选正确释义`,
        speakText: "",
        options: seededShuffle([answer, ...distractors], `${seed}:pattern-shuffle:${pat.id}`),
        answer,
        cefr: pat.cefr,
      });
    }
  }
  // 听力 6：听发音选释义（词形不下发到题干，speakText 供 TTS 朗读；
  // 无 TTS 时客户端明示并以音标降级，不假装听力）。
  // 听力词与单词题不重叠：单词题已暴露词形+释义，同词再听等于送分。
  const wordQuestionIds = new Set(
    questions.filter((q) => q.section === "word").map((q) => Number(q.id.slice(5))),
  );
  const listeningPool = seededShuffle(
    diagWords.filter((w) => !wordQuestionIds.has(w.id)),
    `${seed}:listening`,
  ).slice(0, 6);
  for (const w of listeningPool) {
    const answer = firstMeaning(w.meaningsZh);
    const distractors = uniqueSenseDistractors(
      seededShuffle(diagWords.filter((o) => o.id !== w.id), `${seed}:listening-opt:${w.id}`),
      w.meaningsZh,
      (o) => o.meaningsZh,
    );
    questions.push({
      id: `listening:${w.id}`,
      section: "listening",
      sectionLabel: "听力",
      prompt: "",
      // 题面不给音标：音标能反推词形，削弱听力测量（无 TTS 时客户端明示降级）。
      promptSub: "听发音选释义",
      speakText: w.word,
      options: seededShuffle([answer, ...distractors], `${seed}:listening-shuffle:${w.id}`),
      answer,
      cefr: w.cefr,
    });
  }
  void words;
  return questions;
}

const assessmentSectionShape = z.object({
  section: z.string(),
  label: z.string(),
  total: z.number(),
  correct: z.number(),
  pct: z.number(),
});
const assessmentReportShape = z.object({
  id: z.number(),
  milestone: z.number(),
  localDate: z.string(),
  activeDays: z.number(),
  total: z.number(),
  correct: z.number(),
  scorePct: z.number(),
  estimatedKnown: z.number(),
  suggestedStart: z.string(),
  sections: z.array(assessmentSectionShape),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  recommendation: z.string(),
  suggestedCourseName: z.string().nullable(),
});

function assessmentReportOut(row: typeof schema.stageAssessments.$inferSelect) {
  const parseArr = <T,>(json: string): T[] => {
    try {
      const v = JSON.parse(json) as unknown;
      return Array.isArray(v) ? (v as T[]) : [];
    } catch {
      return [];
    }
  };
  return {
    id: row.id,
    milestone: row.milestone,
    localDate: row.localDate,
    activeDays: row.activeDays,
    total: row.total,
    correct: row.correct,
    scorePct: row.scorePct,
    estimatedKnown: row.estimatedKnown,
    suggestedStart: row.suggestedStart,
    sections: parseArr<z.infer<typeof assessmentSectionShape>>(row.sectionsJson),
    strengths: parseArr<string>(row.strengthsJson),
    weaknesses: parseArr<string>(row.weaknessesJson),
    recommendation: row.recommendation,
    suggestedCourseName: row.suggestedCourseName ?? null,
  };
}

/** 负荷联动：只算今日新词临时量，不改课程每日量。 */
function dailyLoadPlan(args: {
  localDate: string;
  reviewWeekday: number | null;
  loadOverrideDate: string | null;
  dailyAmount: number;
  freshAvailable: number;
  due: number;
  reviewCap: number;
}) {
  const baseNew = Math.min(args.dailyAmount, args.freshAvailable);
  const overridden = args.loadOverrideDate === args.localDate;
  const weekday = new Date(`${args.localDate}T00:00:00Z`).getUTCDay();
  const isReviewDay = args.reviewWeekday !== null && args.reviewWeekday === weekday;
  // 到期过载阈值：到期超过单组复习上限（默认 40）即过载，
  // 超得越多减得越多：>2 倍上限暂停新词，>上限减半（向上取整保底 1，
  // 每日量本身为 0 时仍为 0）。与周复盘黄减 30%/红暂停同方向。
  const cap = Math.max(1, args.reviewCap);
  const overloaded = args.due > cap;
  let plannedNew = baseNew;
  let reason = "";
  if (!overridden && isReviewDay && baseNew > 0) {
    plannedNew = 0;
    reason = "今天是复习日，只复习不推新词";
  } else if (!overridden && overloaded && baseNew > 0) {
    plannedNew = args.due > cap * 2 ? 0 : Math.max(1, Math.ceil(baseNew / 2));
    reason =
      plannedNew === 0
        ? `到期 ${args.due} 条过载，今天暂停新词先清复习`
        : `到期 ${args.due} 条过载，今日新词 ${baseNew} → ${plannedNew}`;
  }
  return {
    baseNew,
    plannedNew,
    isReviewDay,
    overloaded,
    overridden,
    reduced: plannedNew < baseNew,
    reason,
  };
}

/** 今日已首学（本课内、eventType=first 去重）：今日新词额度扣减真值。 */
async function firstLearnedToday(ctx: Ctx, refs: CourseRef[], localDate: string): Promise<number> {
  const db = ctx.db<typeof schema>();
  const inCourse = new Set(refs.map((r) => `${r.kind}:${r.itemId}`));
  const logs = await db.select().from(schema.reviewLog)
    .where(and(eq(schema.reviewLog.localDate, localDate), eq(schema.reviewLog.eventType, "first")));
  return new Set(logs.map((l) => `${l.kind}:${l.itemId}`).filter((k) => inCourse.has(k))).size;
}

const loadPlanShape = z.object({
  baseNew: z.number(),
  plannedNew: z.number(),
  isReviewDay: z.boolean(),
  overloaded: z.boolean(),
  overridden: z.boolean(),
  reduced: z.boolean(),
  reason: z.string(),
});

/** 单元/整课徽章：已学口径与课程一致，幂等只发一次。 */
async function awardBadges(ctx: Ctx, courseId: string, localDate: string) {
  const db = ctx.db<typeof schema>();
  const course = await getCourseRow(ctx, courseId);
  const refs = await courseRefs(ctx, course);
  const maps = await loadProgressMaps(ctx);
  const unitMap = new Map<string, { title: string; total: number; learned: number }>();
  let learnedTotal = 0;
  let eligibleTotal = 0;
  const seenRefs = new Set<string>();
  for (const ref of refs) {
    // 查阅条目（rule/root）不进徽章分母，单元学完口径与队列一致。
    if (isReferenceRef(ref, maps)) continue;
    const key = `${ref.kind}:${ref.itemId}`;
    if (seenRefs.has(key)) continue;
    seenRefs.add(key);
    eligibleTotal += 1;
    const unit = unitMap.get(ref.unitId) ?? { title: ref.unitTitle, total: 0, learned: 0 };
    unit.total += 1;
    if (isLearnedRef(ref, maps)) {
      unit.learned += 1;
      learnedTotal += 1;
    }
    unitMap.set(ref.unitId, unit);
  }
  const existing = new Set(
    (await db.select().from(schema.badges).where(eq(schema.badges.courseId, courseId))).map((b) => b.id),
  );
  const fresh: { id: string; courseId: string; unitId: string | null; title: string; earnedLocalDate: string }[] = [];
  for (const [unitId, unit] of unitMap) {
    if (unit.total > 0 && unit.learned >= unit.total) {
      const id = `${courseId}:${unitId}`;
      if (!existing.has(id)) {
        fresh.push({ id, courseId, unitId, title: `${course.name} · ${unit.title}`, earnedLocalDate: localDate });
      }
    }
  }
  if (eligibleTotal > 0 && learnedTotal >= eligibleTotal) {
    const id = `${courseId}:complete`;
    if (!existing.has(id)) {
      fresh.push({ id, courseId, unitId: null, title: `${course.name} · 整课完成`, earnedLocalDate: localDate });
    }
  }
  for (const badge of fresh) {
    await db.insert(schema.badges).values({ ...badge, createdAt: new Date() });
  }
  const all = await db
    .select()
    .from(schema.badges)
    .where(eq(schema.badges.courseId, courseId))
    .orderBy(asc(schema.badges.createdAt));
  return {
    newBadges: fresh.map((b) => ({ id: b.id, title: b.title, unitId: b.unitId })),
    badges: all.map((b) => ({
      id: b.id, title: b.title, unitId: b.unitId, earnedLocalDate: b.earnedLocalDate,
    })),
  };
}


// ---------- 构词法注册表形状（P1 融合，只读标注层） ----------
const morphLabelSummaryShape = z.object({
  id: z.string(),
  type: z.enum(["root", "prefix", "suffix"]),
  seq: z.number(),
  title: z.string(),
  form: z.string(),
  meaningEn: z.string(),
  meaningZh: z.string(),
  group: z.string(),
  star: z.boolean(),
  category: z.string(),
  entryCount: z.number(),
  memberCount: z.number(),
  tier: z.enum(["core", "common", "supplement"]),
  cefrRange: z.string(),
});
const morphEntryShape = z.object({
  n: z.number(),
  word: z.string(),
  phonetic: z.string(),
  definition: z.string(),
  breakdown: z.array(
    z.object({
      part: z.string(),
      gloss: z.string(),
      role: z.enum(["prefix", "root", "suffix", "other"]),
    }),
  ),
  mnemonic: z.string(),
  derivatives: z.array(
    z.object({
      raw: z.string(),
      word: z.string(),
      baseWordId: z.number().nullable(),
    }),
  ),
  note: z.string(),
  baseWordId: z.number(),
  matchTier: z.number(),
  baseIpaUk: z.string(),
  baseIpaUs: z.string(),
  baseMeaningsZh: z.string(),
});

// ---------- 构词法五种练习形状（P2 融合，判分走 logQuiz 一本账） ----------
const morphPracticeTypeShape = z.enum([
  "split", "root", "family", "suffix", "ed-ing",
]);
const morphPoolShape = z.object({
  type: morphPracticeTypeShape,
  title: z.string(),
  size: z.number(),
  core: z.number(),
  common: z.number(),
  supplement: z.number(),
  note: z.string(),
});
const morphQuestionShape = z.object({
  id: z.string(),
  type: morphPracticeTypeShape,
  attribution: z.enum([
    "morph-root", "morph-prefix", "morph-suffix", "morph-ed-ing",
  ]),
  tier: z.enum(["core", "common", "supplement"]),
  source: z.enum(["newbook", "core", "common", "supplement"]),
  prompt: z.string(),
  promptSub: z.string(),
  contextZh: z.string(),
  options: z.array(z.string()),
  optionAttributions: z.array(
    z.enum(["morph-root", "morph-prefix", "morph-suffix", "morph-ed-ing"]),
  ),
  optionErrorWrongTexts: z.array(z.string()),
  answerIndex: z.number(),
  explain: z.string(),
  label: morphLabelSummaryShape.nullable(),
  breakdown: z.array(
    z.object({
      part: z.string(),
      gloss: z.string(),
      role: z.enum(["prefix", "root", "suffix", "other"]),
    }),
  ),
  mnemonic: z.string(),
  baseWordId: z.number().nullable(),
  word: z.string(),
  gradeKind: z.enum(["word", "knowledge"]),
  gradeItemId: z.string(),
  errorTitle: z.string(),
  errorCorrectText: z.string(),
  errorWrongText: z.string(),
});

export const Actions = {
  getHome: defineAction({
    description:
      "今日总览：到期复习数（含词块/句型到期）、今日新词/复习/词块/句型/测验完成量、连续学习天数、学习总量（含句型生/熟计数）、诊断状态与下一批新词预览。",
    request: z.object({ localDate, tzOffsetMinutes }),
    response: z.object({
      settings: settingsShape,
      dueWords: z.number(),
      dueCustom: z.number(),
      dueChunks: z.number(),
      duePatterns: z.number(),
      newRemainingToday: z.number(),
      today: z.object({
        newLearned: z.number(),
        reviews: z.number(),
        chunks: z.number(),
        patterns: z.number(),
        quiz: z.number(),
        quizCorrect: z.number(),
      }),
      streak: z.number(),
      learnedWords: z.number(),
      knownWords: z.number(),
      masteredWords: z.number(),
      newBookWords: z.number(),
      knownBookWords: z.number(),
      newBookChunks: z.number(),
      knownBookChunks: z.number(),
      chunksStarted: z.number(),
      newBookPatterns: z.number(),
      knownBookPatterns: z.number(),
      patternsStarted: z.number(),
      collocationPatternsStarted: z.number(),
      grammarPatternsStarted: z.number(),
      totalWords: z.number(),
      totalChunks: z.number(),
      totalPatterns: z.number(),
      totalCollocationPatterns: z.number(),
      totalGrammarPatterns: z.number(),
      diagnostic: z
        .object({
          takenLocalDate: z.string(),
          correct: z.number(),
          total: z.number(),
          estimatedKnown: z.number(),
          suggestedStart: z.string(),
        })
        .nullable(),
      diagnosticInProgress: z.number(),
      nextNew: z.array(
        z.object({
          id: z.number(),
          word: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          topic: z.string(),
          meaningsZh: z.string(),
          valueScore: z.number(),
          depth: z.string(),
          familiarity: z.string().nullable(),
          confidence: z.string().nullable(),
          legacySchedule: z.boolean(),
          dueAt: z.string().nullable(),
        }),
      ),
      chunkDailyRemaining: z.number(),
      patternDailyRemaining: z.number(),
      legacyScheduleTotal: z.number(),
      activeWords: z.number(),
      activeTotal: z.number(),
      // 复习日历：未来 30 天到期（今天含逾期，与到期队列同一判定），
      // 按词/词块/句型拆分；点某天的清单走 getDueDay。
      forecast30: z.array(
        z.object({
          date: z.string(),
          due: z.number(),
          words: z.number(),
          chunks: z.number(),
          patterns: z.number(),
          custom: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // 跨天失效的会话快照顺手清掉，保留今日会话可续原位置。
      await cleanupStaleSessions(ctx, args.localDate);
      const settings = await loadSettings(ctx);
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const wp = await db.select().from(schema.wordProgress);
      const { words, chunks, chunkById, patterns, patternById } = await dataset();
      // Progress rows for chunks removed from the library (old 588-only ids)
      // never count toward books/due/started; overlapping ids keep theirs.
      const cp = (await db.select().from(schema.chunkProgress)).filter((p) =>
        chunkById.has(p.chunkId),
      );
      const dueWords = wp.filter(
        (p) => isDue(p, dueBefore),
      ).length;
      const dueChunks = cp.filter(
        (p) => isDue(p, dueBefore),
      ).length;
      const pp = (await db.select().from(schema.patternProgress)).filter((p) =>
        patternById.has(p.patternId),
      );
      const duePatterns = pp.filter(
        (p) => isDue(p, dueBefore),
      ).length;
      const cup = await dueCustomProgress(ctx);
      const dueCustom = cup.filter((p) => isDue(p, dueBefore)).length;
      const profile = await derivedProfile(ctx);
      await ensureBuiltinCourses(ctx);
      const courseRows = await db.select().from(schema.courses);
      const dailyOf = (id: string, fallback: number) =>
        courseRows.find((c) => c.id === id)?.dailyAmount ?? fallback;
      const currentDaily = dailyOf(settings.currentCourseId ?? "builtin-default", 12);
      const today = await todayCounts(ctx, args.localDate);
      const logDates = await db
        .select({ localDate: schema.reviewLog.localDate, mode: schema.reviewLog.mode })
        .from(schema.reviewLog)
        .orderBy(desc(schema.reviewLog.localDate))
        .limit(2000);
      const streak = streakFrom(
        new Set(logDates.filter((r) => r.mode !== "manual" && r.mode !== "diagnostic").map((r) => r.localDate)),
        args.localDate,
      );
      const diagRows = await db
        .select()
        .from(schema.diagnosticResults)
        .orderBy(desc(schema.diagnosticResults.id))
        .limit(1);
      const stateRows = await db
        .select()
        .from(schema.diagnosticState)
        .where(eq(schema.diagnosticState.id, 1));
      let inProgress = 0;
      if (stateRows[0]) {
        try {
          const parsed = JSON.parse(stateRows[0].answersJson) as unknown[];
          inProgress = Array.isArray(parsed) ? parsed.length : 0;
        } catch {
          inProgress = 0;
        }
      }
      const candidates = newWordCandidates(
        words,
        new Map(wp.map((p) => [p.wordId, p])),
        profile.startCefr,
        profile.goalProfile,
      );
      return {
        settings: settingsOut(settings, profile),
        dueWords,
        dueChunks,
        duePatterns,
        dueCustom,
        newRemainingToday: Math.max(0, currentDaily - today.newLearned),
        today,
        streak,
        learnedWords: wp.filter((p) => p.reps > 0 || p.familiarity === "known").length,
        knownWords: wp.filter((p) => p.familiarity === "known").length,
        masteredWords: wp.filter((p) => p.familiarity === "known" && p.status === "mastered").length,
        newBookWords: wp.filter((p) => p.familiarity === "new").length,
        knownBookWords: wp.filter((p) => p.familiarity === "known").length,
        newBookChunks: cp.filter((p) => p.familiarity === "new").length,
        knownBookChunks: cp.filter((p) => p.familiarity === "known").length,
        chunksStarted: cp.filter((p) => p.reps > 0 || p.familiarity === "known").length,
        newBookPatterns: pp.filter((p) => p.familiarity === "new").length,
        knownBookPatterns: pp.filter((p) => p.familiarity === "known").length,
        patternsStarted: pp.filter((p) => p.reps > 0 || p.familiarity === "known").length,
        collocationPatternsStarted: pp.filter(
          (p) =>
            patternById.get(p.patternId)?.group === "搭配句型" &&
            (p.reps > 0 || p.familiarity === "known"),
        ).length,
        grammarPatternsStarted: pp.filter(
          (p) =>
            patternById.get(p.patternId)?.group === "语法句型" &&
            (p.reps > 0 || p.familiarity === "known"),
        ).length,
        totalWords: words.length,
        totalChunks: chunks.length,
        totalPatterns: patterns.length,
        totalCollocationPatterns: patterns.filter((pat) => pat.group === "搭配句型").length,
        totalGrammarPatterns: patterns.filter((pat) => pat.group === "语法句型").length,
        diagnostic: diagRows[0]
          ? {
              takenLocalDate: diagRows[0].takenLocalDate,
              correct: diagRows[0].correct,
              total: diagRows[0].total,
              estimatedKnown: diagRows[0].estimatedKnown,
              suggestedStart: diagRows[0].suggestedStart,
            }
          : null,
        diagnosticInProgress: inProgress,
        nextNew: candidates.slice(0, 6).map((w) => ({
          id: w.id,
          word: w.word,
          ipaUk: w.ipaUk,
          ipaUs: w.ipaUs,
          cefr: w.cefr,
          topic: w.topic,
          meaningsZh: w.meaningsZh,
          valueScore: w.valueScore,
          depth: defaultDepth(w.valueScore),
          familiarity: wp.find((p) => p.wordId === w.id)?.familiarity ?? null,
          confidence: confidenceOf(wp.find((p) => p.wordId === w.id)),
          legacySchedule: isLegacySchedule(wp.find((p) => p.wordId === w.id)),
          dueAt: wp.find((p) => p.wordId === w.id)?.dueAt?.toISOString() ?? null,
        })),
        chunkDailyRemaining: Math.max(0, dailyOf("builtin-chunks", 5) - today.chunks),
        patternDailyRemaining: Math.max(0, dailyOf("patterns-collocation", 5) + dailyOf("patterns-grammar", 5) - today.patterns),
        legacyScheduleTotal:
          wp.filter(isLegacySchedule).length +
          cp.filter(isLegacySchedule).length +
          pp.filter(isLegacySchedule).length +
          cup.filter(isLegacySchedule).length,
        activeWords: (await db.select().from(schema.activeMarks)).filter((m) => m.kind === "word").length,
        activeTotal: (await db.select().from(schema.activeMarks)).length,
        forecast30: Array.from({ length: 30 }, (_, i) => {
          const date = shiftDate(args.localDate, i);
          const tz = args.tzOffsetMinutes ?? 0;
          const inBucket = (p: AnyProgressRow) => {
            if (!isScheduled(p) || !p.dueAt) return false;
            const dueLocalDate = new Date(p.dueAt.getTime() - tz * 60000)
              .toISOString()
              .slice(0, 10);
            return i === 0 ? dueLocalDate <= date : dueLocalDate === date;
          };
          const wordsDue = wp.filter(inBucket).length;
          const chunksDue = cp.filter(inBucket).length;
          const patternsDue = pp.filter(inBucket).length;
          const customDue = cup.filter(inBucket).length;
          return {
            date,
            due: wordsDue + chunksDue + patternsDue + customDue,
            words: wordsDue,
            chunks: chunksDue,
            patterns: patternsDue,
            custom: customDue,
          };
        }),
      };
    },
  }),

  updateSettings: defineAction({
    description:
      "更新学习设置：每日分钟预算、单组复习上限（一次复习组取到期项的上限，默认 40，改后下一组立即生效）、主攻口音（en-GB 英音 / en-US 美音）、自然拼读拆分开关、五步闭环学习强度（auto 按深度或固定 D1/D2/D3）、读步开关与学步自动朗读开关（默认开）、每周复习日（0 周日…6 周六，null 不设，当天只复习不推新词）、负荷联动今日覆盖日期（一键恢复原量）与例句成分标注开关。每日量只认课程（改课程 dailyAmount），dailyNew/chunkDaily/patternDaily 为旧字段仅兼容旧备份导入；起始层/目标画像随选 CEFR/目标课自动同步。",
    request: z.object({
      dailyNew: z.number().int().min(1).max(60).optional(),
      dailyMinutes: z.number().int().min(5).max(300).optional(),
      reviewCap: z.number().int().min(10).max(400).optional(),
      chunkDaily: z.number().int().min(0).max(40).optional(),
      patternDaily: z.number().int().min(0).max(40).optional(),
      startCefr: z.enum(CEFR_LEVELS).optional(),
      goalProfile: z.enum(["未定", "备考", "职场", "口语", "学术"]).optional(),
      accent: z.enum(["en-GB", "en-US"]).optional(),
      phonicsEnabled: z.boolean().optional(),
      currentCourseId: z.string().max(80).nullable().optional(),
      learningIntensity: z.enum(["auto", "D1", "D2", "D3"]).optional(),
      readStepEnabled: z.boolean().optional(),
      autoReadEnabled: z.boolean().optional(),
      reviewWeekday: z.number().int().min(0).max(6).nullable().optional(),
      loadOverrideDate: localDate.nullable().optional(),
      sentenceParseEnabled: z.boolean().optional(),
    }),
    response: z.object({ settings: settingsShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await loadSettings(ctx);
      // 旧每日量/起始层/目标字段停读停写（批3 双真值收口）：只认课程与派生画像。
      const { phonicsEnabled, readStepEnabled, autoReadEnabled, sentenceParseEnabled, dailyNew: _dn, chunkDaily: _cd, patternDaily: _pd, startCefr: _sc, goalProfile: _gp, ...rest } = args;
      const [updated] = await db
        .update(schema.settings)
        .set({
          ...rest,
          ...(phonicsEnabled !== undefined
            ? { phonicsEnabled: phonicsEnabled ? 1 : 0 }
            : {}),
          ...(readStepEnabled !== undefined
            ? { readStepEnabled: readStepEnabled ? 1 : 0 }
            : {}),
          ...(autoReadEnabled !== undefined
            ? { autoReadEnabled: autoReadEnabled ? 1 : 0 }
            : {}),
          ...(sentenceParseEnabled !== undefined
            ? { sentenceParseEnabled: sentenceParseEnabled ? 1 : 0 }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.settings.id, 1))
        .returning();
      ctx.invalidateQueries();
      return { settings: settingsOut(updated ?? (await loadSettings(ctx)), await derivedProfile(ctx)) };
    },
  }),


  setWordState: defineAction({
    description:
      "统一生熟度标识（详情页底部四格）：unknown 忘了进生词本（低置信，1–3 天后抽查）、unsure 模糊进生词本（中低，3–5 天）、known 记得进熟词本待确认（中高，30 天起）、master 秒懂进熟词本已确认（高，60 天起）、star 旧版生词标记（中低，3 天）、unstar/unmark 移出本子不改变已排抽查日、depth 调深度、reset 重置。流转记日志可撤销。",
    request: z.object({
      wordId: z.number().int().positive(),
      action: z.enum(["known", "master", "star", "unstar", "unmark", "reset", "depth", "unknown", "unsure"]),
      depth: z.enum(["D1", "D2", "D3"]).optional(),
      localDate: localDate.optional(),
      context: z.enum(["learn", "review", "manual"]).optional(),
    }),
    response: z.object({
      progress: progressShape.nullable(),
      logId: z.number(),
      gradePreviews: gradePreviewShape,
      manualPreviews: gradePreviewShape,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { wordById } = await dataset();
      const word = wordById.get(args.wordId);
      if (!word) throw new Error("词库中没有这个词");
      const existing = await db
        .select()
        .from(schema.wordProgress)
        .where(eq(schema.wordProgress.wordId, args.wordId));
      const prev = existing[0];
      const now = new Date();
      const logTransition = async (
        grade: string,
        next?: { intervalDays: number; confidence: Confidence | null },
      ) => {
        if (!args.localDate) return 0;
        const [log] = await db
          .insert(schema.reviewLog)
          .values({
            kind: "word",
            itemId: String(args.wordId),
            mode: args.context ?? "manual",
            grade,
            correct: grade === "master" || grade === "known" ? 1 : 0,
            prevIntervalDays: prev?.intervalDays ?? 0,
            intervalDays: next?.intervalDays ?? prev?.intervalDays ?? 0,
            prevConfidence: confidenceOf(prev),
            confidence: next?.confidence ?? null,
            prevStateJson: JSON.stringify(prev ?? null),
            eventType: "manual",
            prevDueAt: prev?.dueAt ?? null,
            localDate: args.localDate,
          })
          .returning({ id: schema.reviewLog.id });
        return log?.id ?? 0;
      };
      if (args.action === "reset") {
        const logId = await logTransition("reset", {
          intervalDays: 0,
          confidence: null,
        });
        await db
          .delete(schema.wordProgress)
          .where(eq(schema.wordProgress.wordId, args.wordId));
        ctx.invalidateQueries();
        return {
          progress: null,
          logId,
          gradePreviews: gradePreviews(srsStateOf(null), word.cefr),
          manualPreviews: manualPreviews(null, word.cefr),
        };
      }
      const base = {
        wordId: args.wordId,
        status: prev?.status ?? ("learning" as const),
        depth: prev?.depth ?? defaultDepth(word.valueScore),
        ease: prev?.ease ?? 2.5,
        intervalDays: prev?.intervalDays ?? 0,
        reps: prev?.reps ?? 0,
        lapses: prev?.lapses ?? 0,
        correctCount: prev?.correctCount ?? 0,
        wrongCount: prev?.wrongCount ?? 0,
        starred: prev?.starred ?? 0,
        familiarity: prev?.familiarity ?? null,
        confidence: confidenceOf(prev),
        dueAt: prev?.dueAt ?? null,
        scheduleVersion: prev?.scheduleVersion ?? 0,
        firstLearnedAt: prev?.firstLearnedAt ?? null,
        lastReviewedAt: prev?.lastReviewedAt ?? null,
        updatedAt: now,
      };
      if (args.action === "depth") {
        if (args.depth) base.depth = args.depth;
      } else {
        applyManualMark(base, args.action, now, word.cefr);
      }
      const [saved] = prev
        ? await db
            .update(schema.wordProgress)
            .set(base)
            .where(eq(schema.wordProgress.wordId, args.wordId))
            .returning()
        : await db.insert(schema.wordProgress).values(base).returning();
      const logId =
        args.action === "depth"
          ? 0
          : await logTransition(args.action, {
              intervalDays: base.intervalDays,
              confidence: base.confidence,
            });
      ctx.invalidateQueries();
      return {
        progress: progressOut(saved),
        logId,
        gradePreviews: gradePreviews(srsStateOf(saved), word.cefr),
        manualPreviews: manualPreviews(saved, word.cefr),
      };
    },
  }),

  getWord: defineAction({
    description: "取一个单词的完整词条（释义、双例句、搭配、词族、方法处方）、学习进度与底部四格间隔预览。",
    request: z.object({ wordId: z.number().int().positive() }),
    response: z.object({
      word: wordDetail,
      progress: progressShape.nullable(),
      gradePreviews: gradePreviewShape,
      manualPreviews: gradePreviewShape,
      active: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { wordById } = await dataset();
      const word = wordById.get(args.wordId);
      if (!word) throw new Error("词库中没有这个词");
      const rows = await db
        .select()
        .from(schema.wordProgress)
        .where(eq(schema.wordProgress.wordId, args.wordId));
      const sentences = await sentenceMap(ctx, "word");
      return {
        word: await enrichWord(word),
        progress: withSentence(progressOut(rows[0]), sentences.get(String(args.wordId))),
        gradePreviews: gradePreviews(srsStateOf(rows[0]), word.cefr),
        manualPreviews: manualPreviews(rows[0], word.cefr),
        active: (await db.select().from(schema.activeMarks).where(and(eq(schema.activeMarks.kind, "word"), eq(schema.activeMarks.itemId, String(args.wordId))))).length > 0,
      };
    },
  }),

  getPhonemeExamples: defineAction({
    description:
      "音素详情卡举一反三：按 RP 44 音素符号（accent 决定英/美对应检索，如美式 /ɒ/ 查 /ɑː/、/əʊ/ 查 /oʊ/、/ɪə/ 查 /ɪr/ 序列）从拼读数据检索含该音素的词，按词首/词中/词尾分组、价值分排序，每组至多 5 个，带生熟状态；grapheme 可只看某拼写组合的例词。只读不记账。",
    request: z.object({
      symbol: z.string().min(1).max(4),
      accent: z.enum(["en-GB", "en-US"]).default("en-GB"),
      grapheme: z.string().max(12).optional(),
    }),
    response: z.object({
      symbol: z.string(),
      total: z.number(),
      learned: z.number(),
      groups: z.array(
        z.object({
          position: z.enum(["initial", "medial", "final"]),
          items: z.array(phonemeExampleShape),
        }),
      ),
    }),
    async handler(ctx, args) {
      if (!(PHONEME_SYMBOLS as readonly string[]).includes(args.symbol)) {
        throw new Error("不是 44 音素之一");
      }
      const db = ctx.db<typeof schema>();
      const { words, phonicsByWordId } = await dataset();
      const wp = await db.select().from(schema.wordProgress);
      const progress = new Map(wp.map((p) => [p.wordId, p]));
      const patterns = phonemePatterns(args.symbol, args.accent);
      const variantSet = new Set(patterns.flat());
      // 拼写过滤候选：a-e 的字母块是 a（e 静音）、ve 的是 v、kn 的
      // 可能是 kn 或 n——候选放宽但仍要求该块确实读出目标音素。
      const g = (args.grapheme ?? "").toLowerCase();
      const graphemeCandidates = g
        ? new Set([
            g,
            g.replace(/-/g, ""),
            g.split("-")[0] ?? g,
            // a-e→a、ve→v、our→ou（美式 r 单独成块）、ear→ea
            g.length >= 2 ? g.slice(0, -1) : g,
            g.replace(/[^a-z]/g, "").slice(0, 1),
          ])
        : null;
      interface Hit {
        word: Word;
        positions: Set<number>;
        grapheme: string;
      }
      const hits: Hit[] = [];
      let total = 0;
      let learned = 0;
      for (const w of words) {
        const phonics = phonicsByWordId.get(w.id);
        const seq = wordPhonemeSeq(phonics, args.accent);
        if (seq.length === 0) continue;
        const positions = phonemePositions(seq, patterns);
        if (positions.size === 0) continue;
        const p = progress.get(w.id);
        const isLearned = Boolean(
          p && (p.reps > 0 || p.familiarity === "known"),
        );
        total += 1;
        if (isLearned) learned += 1;
        const record =
          args.accent === "en-GB"
            ? phonics && phonics.uk.syllables.length > 0
              ? phonics.uk
              : phonics?.us
            : phonics && phonics.us.syllables.length > 0
              ? phonics.us
              : phonics?.uk;
        const units = record?.units ?? [];
        const hitUnit = units.find(
          (u) =>
            u.phonemes.some((ph) => variantSet.has(ph)) &&
            (!graphemeCandidates ||
              graphemeCandidates.has(u.grapheme.toLowerCase())),
        );
        if (graphemeCandidates && !hitUnit) continue;
        hits.push({ word: w, positions, grapheme: hitUnit?.grapheme ?? "" });
      }
      hits.sort(
        (a, b) =>
          b.word.valueScore - a.word.valueScore ||
          a.word.queueNo - b.word.queueNo,
      );
      const used = new Set<number>();
      const groupOf = (position: number) =>
        hits
          .filter((h) => h.positions.has(position) && !used.has(h.word.id))
          .slice(0, 5)
          .map((h) => {
            used.add(h.word.id);
            const p = progress.get(h.word.id);
            return {
              id: h.word.id,
              word: h.word.word,
              ipaUk: h.word.ipaUk,
              ipaUs: h.word.ipaUs,
              cefr: h.word.cefr,
              meaningsZh: (h.word.meaningsZh.split("|")[0] ?? "").trim(),
              grapheme: h.grapheme,
              familiarity: p?.familiarity ?? null,
              confidence: confidenceOf(p),
              learned: Boolean(p && (p.reps > 0 || p.familiarity === "known")),
            };
          });
      return {
        symbol: args.symbol,
        total,
        learned,
        groups: [
          { position: "initial" as const, items: groupOf(0) },
          { position: "medial" as const, items: groupOf(1) },
          { position: "final" as const, items: groupOf(2) },
        ],
      };
    },
  }),

  getPhonemeStats: defineAction({
    description:
      "互动音标表已学标记：44 音素各自在词库中出现于多少词、其中已学（reps>0 或熟词本，与课程已学同口径）多少词，按 accent 的英/美对应关系统计。只读不打卡。",
    request: z.object({
      accent: z.enum(["en-GB", "en-US"]).default("en-GB"),
    }),
    response: z.object({
      stats: z.array(
        z.object({
          symbol: z.string(),
          total: z.number(),
          learned: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { words, phonicsByWordId } = await dataset();
      const wp = await db.select().from(schema.wordProgress);
      const progress = new Map(wp.map((p) => [p.wordId, p]));
      const seqs = words.map((w) => ({
        id: w.id,
        seq: wordPhonemeSeq(phonicsByWordId.get(w.id), args.accent),
      }));
      return {
        stats: PHONEME_SYMBOLS.map((symbol) => {
          const patterns = phonemePatterns(symbol, args.accent);
          let total = 0;
          let learned = 0;
          for (const { id, seq } of seqs) {
            if (seq.length === 0) continue;
            if (phonemePositions(seq, patterns).size === 0) continue;
            total += 1;
            const p = progress.get(id);
            if (p && (p.reps > 0 || p.familiarity === "known")) learned += 1;
          }
          return { symbol, total, learned };
        }),
      };
    },
  }),

  browseLibrary: defineAction({
    description:
      "统一词库浏览：单词 11,000 / 词块 1,100 / 句型 400 共用骨架。句型分搭配句型 300（沿用词块分类）与语法句型 100 两组，patternGroup 可只看一组。section 为空返回三库生熟/到期计数（含句型两组拆分）与分组统计（单词按 CEFR 层、词块按六大类别、句型按组别+类别）；section=group 返回某分组内分页条目（词块按核心动词家族聚合）；section=flat 按生熟本、跨库搜索（英文框架/中文/pattern）、CEFR、主题/类别、词块类型、句型组别、状态、深度与排序筛选分页，生词本/熟词本默认按抽查日临近排序、逾期置顶。",
    request: z.object({
      kind: z.enum(["word", "chunk", "pattern"]),
      book: z.enum(["all", "newbook", "knownbook"]).default("all"),
      query: z.string().max(80).default(""),
      cefr: z.string().max(4).default(""),
      facet: z.string().max(30).default(""),
      status: z
        .enum(["all", "new", "learned", "learning", "review", "unmarked", "due", "pending", "active"])
        .default("all"),
      depth: z.enum(["", "D1", "D2", "D3"]).default(""),
      chunkType: z.string().max(10).default(""),
      patternGroup: z.enum(["", "搭配句型", "语法句型"]).default(""),
      sort: z.enum(["queue", "due", "alpha", "value"]).default("queue"),
      section: z.enum(["", "group", "flat"]).default(""),
      groupKey: z.string().max(40).default(""),
      localDate: localDate.optional(),
      tzOffsetMinutes,
      page: z.number().int().min(0).max(1000).default(0),
      pageSize: z.number().int().min(5).max(60).default(30),
    }),
    response: z.object({
      startCefr: z.string(),
      counts: z.object({
        wordTotal: z.number(),
        wordNewBook: z.number(),
        wordKnownBook: z.number(),
        wordDue: z.number(),
        wordPending: z.number(),
        chunkTotal: z.number(),
        chunkNewBook: z.number(),
        chunkKnownBook: z.number(),
        chunkDue: z.number(),
        chunkPending: z.number(),
        patternTotal: z.number(),
        patternNewBook: z.number(),
        patternKnownBook: z.number(),
        patternDue: z.number(),
        patternPending: z.number(),
        collocationPatternTotal: z.number(),
        collocationPatternNewBook: z.number(),
        collocationPatternKnownBook: z.number(),
        collocationPatternDue: z.number(),
        collocationPatternPending: z.number(),
        grammarPatternTotal: z.number(),
        grammarPatternNewBook: z.number(),
        grammarPatternKnownBook: z.number(),
        grammarPatternDue: z.number(),
        grammarPatternPending: z.number(),
      }),
      groups: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          total: z.number(),
          newBook: z.number(),
          knownBook: z.number(),
          learned: z.number(),
          due: z.number(),
        }),
      ),
      total: z.number(),
      items: z.array(libraryItemShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const wp = await db.select().from(schema.wordProgress);
      const cp = await db.select().from(schema.chunkProgress);
      const pp = await db.select().from(schema.patternProgress);
      const activeSet = new Set((await db.select().from(schema.activeMarks)).map((m) => `${m.kind}:${m.itemId}`));
      const wordProgress = new Map(wp.map((p) => [p.wordId, p]));
      const chunkProgress = new Map(cp.map((p) => [p.chunkId, p]));
      const patternProgress = new Map(pp.map((p) => [p.patternId, p]));
      const { words, chunks, chunkById, patterns } = await dataset();
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);

      interface Entry {
        kind: "word" | "chunk" | "pattern";
        id: string;
        title: string;
        ipaUk: string;
        ipaUs: string;
        cefr: string;
        meaningsZh: string;
        pattern: string;
        facet: string;
        subcategory: string;
        chunkType: string;
        patternGroup: string;
        variantOfTitle: string;
        headVerb: string;
        valueScore: number;
        depth: string;
        queueNo: number;
        status: string;
        reps: number;
        familiarity: string | null;
        confidence: string | null;
        storedConfidence: string | null;
        intervalDays: number;
        legacySchedule: boolean;
        dueAt: Date | null;
        due: boolean;
        starred: boolean;
        active: boolean;
      }
      const entryDue = (p: AnyProgressRow | undefined): boolean =>
        isDue(p, dueBefore);
      const wordEntries: Entry[] = words.map((w) => {
        const p = wordProgress.get(w.id);
        return {
          kind: "word",
          id: String(w.id),
          title: w.word,
          ipaUk: w.ipaUk,
          ipaUs: w.ipaUs,
          cefr: w.cefr,
          meaningsZh: w.meaningsZh,
          pattern: "",
          facet: w.topic,
          subcategory: w.wordType,
          chunkType: "",
          patternGroup: "",
          variantOfTitle: "",
          headVerb: "",
          valueScore: w.valueScore,
          depth: p?.depth ?? defaultDepth(w.valueScore),
          queueNo: w.queueNo,
          status: p?.status ?? "new",
          reps: p?.reps ?? 0,
          familiarity: p?.familiarity ?? null,
          confidence: confidenceOf(p),
          storedConfidence: p?.confidence ?? null,
          intervalDays: p?.intervalDays ?? 0,
          legacySchedule: isLegacySchedule(p),
          dueAt: p?.dueAt ?? null,
          due: entryDue(p),
          starred: (p?.starred ?? 0) !== 0,
          active: activeSet.has(`word:${w.id}`),
        };
      });
      const chunkEntries: Entry[] = chunks.map((c) => {
        const p = chunkProgress.get(c.id);
        return {
          kind: "chunk",
          id: c.id,
          title: c.chunk,
          ipaUk: c.ipaUk,
          ipaUs: c.ipaUs,
          cefr: c.cefr,
          meaningsZh: displayChunkMeanings(c.meaningsZh),
          pattern: c.pattern,
          facet: c.category,
          subcategory: c.subcategory,
          chunkType: c.chunkType,
          patternGroup: "",
          variantOfTitle: c.variantOf
            ? (chunkById.get(c.variantOf)?.chunk ?? "")
            : "",
          headVerb: chunkHeadVerb(c.chunk),
          valueScore: 0,
          depth: "",
          queueNo: 0,
          status: p?.status ?? "new",
          reps: p?.reps ?? 0,
          familiarity: p?.familiarity ?? null,
          confidence: confidenceOf(p),
          storedConfidence: p?.confidence ?? null,
          intervalDays: p?.intervalDays ?? 0,
          legacySchedule: isLegacySchedule(p),
          dueAt: p?.dueAt ?? null,
          due: entryDue(p),
          starred: (p?.starred ?? 0) !== 0,
          active: activeSet.has(`chunk:${c.id}`),
        };
      });
      const patternEntries: Entry[] = patterns.map((pat) => {
        const p = patternProgress.get(pat.id);
        return {
          kind: "pattern",
          id: pat.id,
          title: pat.pattern,
          ipaUk: "",
          ipaUs: "",
          cefr: pat.cefr,
          meaningsZh: displayChunkMeanings(pat.meaningsZh),
          pattern: pat.pattern,
          facet: pat.category,
          subcategory: pat.subcategory,
          chunkType: "",
          patternGroup: pat.group,
          variantOfTitle: "",
          headVerb: "",
          valueScore: 0,
          depth: "",
          queueNo: 0,
          status: p?.status ?? "new",
          reps: p?.reps ?? 0,
          familiarity: p?.familiarity ?? null,
          confidence: confidenceOf(p),
          storedConfidence: p?.confidence ?? null,
          intervalDays: p?.intervalDays ?? 0,
          legacySchedule: isLegacySchedule(p),
          dueAt: p?.dueAt ?? null,
          due: entryDue(p),
          starred: (p?.starred ?? 0) !== 0,
          active: activeSet.has(`pattern:${pat.id}`),
        };
      });
      const entriesOf = (kind: "word" | "chunk" | "pattern") =>
        kind === "word"
          ? wordEntries
          : kind === "chunk"
            ? chunkEntries
            : patternEntries;
      const countOf = (list: Entry[]) => ({
        total: list.length,
        newBook: list.filter((e) => e.familiarity === "new").length,
        knownBook: list.filter((e) => e.familiarity === "known").length,
        due: list.filter((e) => e.due).length,
        pending: list.filter((e) => e.familiarity === "new" && !e.due).length,
      });
      const wordCounts = countOf(wordEntries);
      const chunkCounts = countOf(chunkEntries);
      const patternCounts = countOf(patternEntries);
      const collocationCounts = countOf(
        patternEntries.filter((e) => e.patternGroup === "搭配句型"),
      );
      const grammarCounts = countOf(
        patternEntries.filter((e) => e.patternGroup === "语法句型"),
      );

      const groupStats = (list: Entry[]) => ({
        total: list.length,
        newBook: list.filter((e) => e.familiarity === "new").length,
        knownBook: list.filter((e) => e.familiarity === "known").length,
        learned: list.filter(
          (e) => e.reps > 0 || e.familiarity === "known",
        ).length,
        due: list.filter((e) => e.due).length,
      });
      const groups =
        args.kind === "word"
          ? CEFR_LEVELS.map((level) => ({
              key: level,
              label: level,
              ...groupStats(wordEntries.filter((e) => e.cefr === level)),
            }))
          : args.kind === "pattern"
            ? (
                [
                  ["搭配句型", CHUNK_CATEGORY_ORDER],
                  ["语法句型", PATTERN_CATEGORY_ORDER],
                ] as const
              )
                .filter(
                  ([group]) => !args.patternGroup || args.patternGroup === group,
                )
                .flatMap(([group, order]) =>
                  [
                    ...order,
                    ...[
                      ...new Set(
                        patterns
                          .filter((pat) => pat.group === group)
                          .map((pat) => pat.category),
                      ),
                    ].filter((name) => !order.includes(name)),
                  ].map((name) => ({
                    key: `${group}|${name}`,
                    label: args.patternGroup ? name : `${group} · ${name}`,
                    ...groupStats(
                      patternEntries.filter(
                        (e) => e.patternGroup === group && e.facet === name,
                      ),
                    ),
                  })),
                )
                .filter((g) => g.total > 0)
            : [
              ...CHUNK_CATEGORY_ORDER,
              ...[...new Set(chunks.map((c) => c.category))].filter(
                (name) => !CHUNK_CATEGORY_ORDER.includes(name),
              ),
            ]
              .map((name) => ({
                key: name,
                label: name,
                ...groupStats(chunkEntries.filter((e) => e.facet === name)),
              }))
              .filter((g) => g.total > 0);

      const rawQuery = args.query.trim();
      const q = rawQuery.toLowerCase();
      const facetValid =
        args.facet !== "" &&
        entriesOf(args.kind).some(
          (e) =>
            e.facet === args.facet &&
            (args.kind !== "pattern" ||
              !args.patternGroup ||
              e.patternGroup === args.patternGroup),
        );
      const matches = (e: Entry): boolean => {
        if (args.book === "newbook" && e.familiarity !== "new") return false;
        if (args.book === "knownbook" && e.familiarity !== "known")
          return false;
        if (args.cefr && e.cefr !== args.cefr) return false;
        if (facetValid && e.facet !== args.facet) return false;
        if (args.depth && e.kind === "word" && e.depth !== args.depth)
          return false;
        if (args.chunkType && e.kind === "chunk" && e.chunkType !== args.chunkType)
          return false;
        if (
          args.patternGroup &&
          e.kind === "pattern" &&
          e.patternGroup !== args.patternGroup
        )
          return false;
        if (args.status === "new") {
          if (!(e.reps === 0 && e.familiarity !== "known")) return false;
        } else if (args.status === "learned") {
          // 已学口径与课程进度/今日数字行一致：评分过或已进熟词本。
          if (!(e.reps > 0 || e.familiarity === "known")) return false;
        } else if (args.status === "unmarked") {
          if (e.familiarity) return false;
        } else if (args.status === "due") {
          if (!e.due) return false;
        } else if (args.status === "active") {
          if (!e.active) return false;
        } else if (args.status === "pending") {
          if (!(e.familiarity === "new" && !e.due)) return false;
        } else if (args.status !== "all") {
          if (e.status !== args.status) return false;
        }
        if (q) {
          const hit =
            e.title.toLowerCase().includes(q) ||
            e.pattern.toLowerCase().includes(q) ||
            e.meaningsZh.includes(rawQuery) ||
            e.facet.includes(rawQuery) ||
            e.subcategory.includes(rawQuery) ||
            e.chunkType.includes(rawQuery) ||
            e.patternGroup.includes(rawQuery);
          if (!hit) return false;
        }
        return true;
      };

      const categoryRank = (name: string) => {
        const i = CHUNK_CATEGORY_ORDER.indexOf(name);
        return i < 0 ? CHUNK_CATEGORY_ORDER.length : i;
      };
      const queueCompare = (a: Entry, b: Entry): number => {
        if (a.kind === "word") return a.queueNo - b.queueNo;
        if (a.kind === "pattern") {
          const groupRank = (e: Entry) =>
            e.patternGroup === "搭配句型" ? 0 : 1;
          const rank = (e: Entry) => {
            const order =
              e.patternGroup === "搭配句型"
                ? CHUNK_CATEGORY_ORDER
                : PATTERN_CATEGORY_ORDER;
            const i = order.indexOf(e.facet);
            return i < 0 ? order.length : i;
          };
          return (
            groupRank(a) - groupRank(b) ||
            rank(a) - rank(b) ||
            cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
            a.title.localeCompare(b.title)
          );
        }
        // Chunks: category order, then core-verb family aggregation so
        // take/get/make… chunks sit together, then CEFR, then title.
        return (
          categoryRank(a.facet) - categoryRank(b.facet) ||
          (a.headVerb ? 0 : 1) - (b.headVerb ? 0 : 1) ||
          a.headVerb.localeCompare(b.headVerb) ||
          cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
          a.title.localeCompare(b.title)
        );
      };
      // Inside a book the main line is the check date: overdue first.
      const effectiveSort =
        args.book !== "all" && args.sort === "queue" ? "due" : args.sort;
      const compare = (a: Entry, b: Entry): number => {
        if (q && effectiveSort === "queue") {
          const rank = (e: Entry) =>
            e.title.toLowerCase() === q
              ? 0
              : e.title.toLowerCase().startsWith(q)
                ? 1
                : 2;
          const d = rank(a) - rank(b);
          if (d !== 0) return d;
        }
        if (effectiveSort === "due") {
          const at = a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
          const bt = b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
          return at - bt || queueCompare(a, b);
        }
        if (effectiveSort === "alpha")
          return a.title.toLowerCase().localeCompare(b.title.toLowerCase());
        if (effectiveSort === "value" && a.kind === "word")
          return b.valueScore - a.valueScore || a.queueNo - b.queueNo;
        return queueCompare(a, b);
      };

      let matched: Entry[] = [];
      if (args.section === "group") {
        matched = entriesOf(args.kind)
          .filter((e) => {
            const inGroup =
              args.kind === "word"
                ? e.cefr === args.groupKey
                : args.kind === "pattern"
                  ? `${e.patternGroup}|${e.facet}` === args.groupKey
                  : e.facet === args.groupKey;
            return inGroup && matches(e);
          })
          .sort(compare);
      } else if (args.section === "flat") {
        matched = entriesOf(args.kind).filter(matches).sort(compare);
      }
      const page = matched.slice(
        args.page * args.pageSize,
        (args.page + 1) * args.pageSize,
      );
      return {
        startCefr: (await derivedProfile(ctx)).startCefr,
        counts: {
          wordTotal: wordCounts.total,
          wordNewBook: wordCounts.newBook,
          wordKnownBook: wordCounts.knownBook,
          wordDue: wordCounts.due,
          wordPending: wordCounts.pending,
          chunkTotal: chunkCounts.total,
          chunkNewBook: chunkCounts.newBook,
          chunkKnownBook: chunkCounts.knownBook,
          chunkDue: chunkCounts.due,
          chunkPending: chunkCounts.pending,
          patternTotal: patternCounts.total,
          patternNewBook: patternCounts.newBook,
          patternKnownBook: patternCounts.knownBook,
          patternDue: patternCounts.due,
          patternPending: patternCounts.pending,
          collocationPatternTotal: collocationCounts.total,
          collocationPatternNewBook: collocationCounts.newBook,
          collocationPatternKnownBook: collocationCounts.knownBook,
          collocationPatternDue: collocationCounts.due,
          collocationPatternPending: collocationCounts.pending,
          grammarPatternTotal: grammarCounts.total,
          grammarPatternNewBook: grammarCounts.newBook,
          grammarPatternKnownBook: grammarCounts.knownBook,
          grammarPatternDue: grammarCounts.due,
          grammarPatternPending: grammarCounts.pending,
        },
        groups,
        total: matched.length,
        items: page.map((e) => ({
          kind: e.kind,
          id: e.id,
          title: e.title,
          ipaUk: e.ipaUk,
          ipaUs: e.ipaUs,
          cefr: e.cefr,
          meaningsZh: e.meaningsZh,
          pattern: e.pattern,
          facet: e.facet,
          subcategory: e.subcategory,
          chunkType: e.chunkType,
          patternGroup: e.patternGroup,
          variantOfTitle: e.variantOfTitle,
          headVerb: e.headVerb,
          valueScore: e.valueScore,
          depth: e.depth,
          status: e.status,
          familiarity: e.familiarity,
          confidence: e.confidence,
          storedConfidence: e.storedConfidence,
          intervalDays: e.intervalDays,
          legacySchedule: e.legacySchedule,
          dueAt: e.dueAt ? e.dueAt.toISOString() : null,
          // Overdue/due follow the shared scheduled definition even when
          // the item was removed from its book (familiarity null).
          overdue: Boolean(
            e.due &&
              e.dueAt &&
              e.dueAt <
                (args.localDate
                  ? dayStartUtc(args.localDate, args.tzOffsetMinutes ?? 0)
                  : new Date()),
          ),
          due: e.due,
          starred: e.starred,
          active: e.active,
        })),
      };
    },
  }),


  setChunkState: defineAction({
    description:
      "统一词块生熟度标识（详情页底部四格，与单词同一套置信度规则）：unknown 忘了进生词本（低，1–3 天）、unsure 模糊进生词本（中低，3–5 天）、known 记得进熟词本待确认（中高，30 天起）、master 秒懂已确认（高，60 天起）、star 旧版生词标记（中低，3 天）、unstar/unmark 移出不改变已排抽查日、reset 重置。流转记日志可撤销。",
    request: z.object({
      chunkId: z.string().min(1).max(80),
      action: z.enum(["known", "master", "star", "unstar", "unmark", "reset", "unknown", "unsure"]),
      localDate: localDate.optional(),
      context: z.enum(["chunk", "manual"]).optional(),
    }),
    response: z.object({
      progress: progressShape.nullable(),
      logId: z.number(),
      gradePreviews: gradePreviewShape,
      manualPreviews: gradePreviewShape,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { chunkById } = await dataset();
      const chunk = chunkById.get(args.chunkId);
      if (!chunk) throw new Error("词块库中没有这一条");
      const existing = await db
        .select()
        .from(schema.chunkProgress)
        .where(eq(schema.chunkProgress.chunkId, args.chunkId));
      const prev = existing[0];
      const now = new Date();
      const logTransition = async (
        grade: string,
        next?: { intervalDays: number; confidence: Confidence | null },
      ) => {
        if (!args.localDate) return 0;
        const [log] = await db
          .insert(schema.reviewLog)
          .values({
            kind: "chunk",
            itemId: args.chunkId,
            mode: args.context ?? "manual",
            grade,
            correct: grade === "master" || grade === "known" ? 1 : 0,
            prevIntervalDays: prev?.intervalDays ?? 0,
            intervalDays: next?.intervalDays ?? prev?.intervalDays ?? 0,
            prevConfidence: confidenceOf(prev),
            confidence: next?.confidence ?? null,
            prevStateJson: JSON.stringify(prev ?? null),
            eventType: "manual",
            prevDueAt: prev?.dueAt ?? null,
            localDate: args.localDate,
          })
          .returning({ id: schema.reviewLog.id });
        return log?.id ?? 0;
      };
      if (args.action === "reset") {
        const logId = await logTransition("reset", {
          intervalDays: 0,
          confidence: null,
        });
        await db
          .delete(schema.chunkProgress)
          .where(eq(schema.chunkProgress.chunkId, args.chunkId));
        ctx.invalidateQueries();
        return {
          progress: null,
          logId,
          gradePreviews: gradePreviews(srsStateOf(null), chunk.cefr),
          manualPreviews: manualPreviews(null, chunk.cefr),
        };
      }
      const base = {
        chunkId: args.chunkId,
        status: prev?.status ?? ("learning" as const),
        ease: prev?.ease ?? 2.5,
        intervalDays: prev?.intervalDays ?? 0,
        reps: prev?.reps ?? 0,
        lapses: prev?.lapses ?? 0,
        correctCount: prev?.correctCount ?? 0,
        wrongCount: prev?.wrongCount ?? 0,
        starred: prev?.starred ?? 0,
        familiarity: prev?.familiarity ?? null,
        confidence: confidenceOf(prev),
        dueAt: prev?.dueAt ?? null,
        scheduleVersion: prev?.scheduleVersion ?? 0,
        firstLearnedAt: prev?.firstLearnedAt ?? null,
        lastReviewedAt: prev?.lastReviewedAt ?? null,
        updatedAt: now,
      };
      applyManualMark(base, args.action, now, chunk.cefr);
      const [saved] = prev
        ? await db
            .update(schema.chunkProgress)
            .set(base)
            .where(eq(schema.chunkProgress.chunkId, args.chunkId))
            .returning()
        : await db.insert(schema.chunkProgress).values(base).returning();
      const logId = await logTransition(args.action, {
        intervalDays: base.intervalDays,
        confidence: base.confidence,
      });
      ctx.invalidateQueries();
      return {
        progress: progressOut(saved),
        logId,
        gradePreviews: gradePreviews(srsStateOf(saved), chunk.cefr),
        manualPreviews: manualPreviews(saved, chunk.cefr),
      };
    },
  }),

  getChunk: defineAction({
    description: "取一个词块的完整条目（pattern、双例句、搭配、提示）、学习进度与底部四格间隔预览。",
    request: z.object({ chunkId: z.string().min(1).max(80) }),
    response: z.object({
      chunk: chunkDetail,
      progress: progressShape.nullable(),
      gradePreviews: gradePreviewShape,
      manualPreviews: gradePreviewShape,
      active: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { chunkById } = await dataset();
      const chunk = chunkById.get(args.chunkId);
      if (!chunk) throw new Error("词块库中没有这一条");
      const rows = await db
        .select()
        .from(schema.chunkProgress)
        .where(eq(schema.chunkProgress.chunkId, args.chunkId));
      const sentences = await sentenceMap(ctx, "chunk");
      return {
        chunk: await chunkOut(chunk),
        progress: withSentence(progressOut(rows[0]), sentences.get(args.chunkId)),
        gradePreviews: gradePreviews(srsStateOf(rows[0]), chunk.cefr),
        manualPreviews: manualPreviews(rows[0], chunk.cefr),
        active: (await db.select().from(schema.activeMarks).where(and(eq(schema.activeMarks.kind, "chunk"), eq(schema.activeMarks.itemId, args.chunkId)))).length > 0,
      };
    },
  }),


  setPatternState: defineAction({
    description:
      "统一句型生熟度标识（详情页底部四格，与单词/词块同一套置信度规则）：unknown 忘了进生词本（低，1–3 天）、unsure 模糊进生词本（中低，3–5 天）、known 记得进熟词本待确认（中高，30 天起）、master 秒懂已确认（高，60 天起）、star 旧版生词标记（中低，3 天）、unstar/unmark 移出不改变已排抽查日、reset 重置。流转记日志可撤销。",
    request: z.object({
      patternId: z.string().min(1).max(80),
      action: z.enum(["known", "master", "star", "unstar", "unmark", "reset", "unknown", "unsure"]),
      localDate: localDate.optional(),
      context: z.enum(["pattern", "manual"]).optional(),
    }),
    response: z.object({
      progress: progressShape.nullable(),
      logId: z.number(),
      gradePreviews: gradePreviewShape,
      manualPreviews: gradePreviewShape,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { patternById } = await dataset();
      const pattern = patternById.get(args.patternId);
      if (!pattern) throw new Error("句型库中没有这一条");
      const existing = await db
        .select()
        .from(schema.patternProgress)
        .where(eq(schema.patternProgress.patternId, args.patternId));
      const prev = existing[0];
      const now = new Date();
      const logTransition = async (
        grade: string,
        next?: { intervalDays: number; confidence: Confidence | null },
      ) => {
        if (!args.localDate) return 0;
        const [log] = await db
          .insert(schema.reviewLog)
          .values({
            kind: "pattern",
            itemId: args.patternId,
            mode: args.context ?? "manual",
            grade,
            correct: grade === "master" || grade === "known" ? 1 : 0,
            prevIntervalDays: prev?.intervalDays ?? 0,
            intervalDays: next?.intervalDays ?? prev?.intervalDays ?? 0,
            prevConfidence: confidenceOf(prev),
            confidence: next?.confidence ?? null,
            prevStateJson: JSON.stringify(prev ?? null),
            eventType: "manual",
            prevDueAt: prev?.dueAt ?? null,
            localDate: args.localDate,
          })
          .returning({ id: schema.reviewLog.id });
        return log?.id ?? 0;
      };
      if (args.action === "reset") {
        const logId = await logTransition("reset", {
          intervalDays: 0,
          confidence: null,
        });
        await db
          .delete(schema.patternProgress)
          .where(eq(schema.patternProgress.patternId, args.patternId));
        ctx.invalidateQueries();
        return {
          progress: null,
          logId,
          gradePreviews: gradePreviews(srsStateOf(null), pattern.cefr),
          manualPreviews: manualPreviews(null, pattern.cefr),
        };
      }
      const base = {
        patternId: args.patternId,
        status: prev?.status ?? ("learning" as const),
        ease: prev?.ease ?? 2.5,
        intervalDays: prev?.intervalDays ?? 0,
        reps: prev?.reps ?? 0,
        lapses: prev?.lapses ?? 0,
        correctCount: prev?.correctCount ?? 0,
        wrongCount: prev?.wrongCount ?? 0,
        starred: prev?.starred ?? 0,
        familiarity: prev?.familiarity ?? null,
        confidence: confidenceOf(prev),
        dueAt: prev?.dueAt ?? null,
        scheduleVersion: prev?.scheduleVersion ?? 0,
        firstLearnedAt: prev?.firstLearnedAt ?? null,
        lastReviewedAt: prev?.lastReviewedAt ?? null,
        updatedAt: now,
      };
      applyManualMark(base, args.action, now, pattern.cefr);
      const [saved] = prev
        ? await db
            .update(schema.patternProgress)
            .set(base)
            .where(eq(schema.patternProgress.patternId, args.patternId))
            .returning()
        : await db.insert(schema.patternProgress).values(base).returning();
      const logId = await logTransition(args.action, {
        intervalDays: base.intervalDays,
        confidence: base.confidence,
      });
      ctx.invalidateQueries();
      return {
        progress: progressOut(saved),
        logId,
        gradePreviews: gradePreviews(srsStateOf(saved), pattern.cefr),
        manualPreviews: manualPreviews(saved, pattern.cefr),
      };
    },
  }),

  getPattern: defineAction({
    description: "取一个句型的完整条目（搭配句型/语法句型组别、框架、双例句、搭配、提示、头词链接）、学习进度与底部四格间隔预览。",
    request: z.object({ patternId: z.string().min(1).max(80) }),
    response: z.object({
      pattern: patternDetail,
      progress: progressShape.nullable(),
      gradePreviews: gradePreviewShape,
      manualPreviews: gradePreviewShape,
      active: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { patternById } = await dataset();
      const pattern = patternById.get(args.patternId);
      if (!pattern) throw new Error("句型库中没有这一条");
      const rows = await db
        .select()
        .from(schema.patternProgress)
        .where(eq(schema.patternProgress.patternId, args.patternId));
      const sentences = await sentenceMap(ctx, "pattern");
      return {
        pattern: await patternOut(pattern),
        progress: withSentence(progressOut(rows[0]), sentences.get(args.patternId)),
        gradePreviews: gradePreviews(srsStateOf(rows[0]), pattern.cefr),
        manualPreviews: manualPreviews(rows[0], pattern.cefr),
        active: (await db.select().from(schema.activeMarks).where(and(eq(schema.activeMarks.kind, "pattern"), eq(schema.activeMarks.itemId, args.patternId)))).length > 0,
      };
    },
  }),

  getDiagnostic: defineAction({
    description:
      "取入口诊断题：180 个分层抽样词（每 CEFR 层 30 个）与 30 条词块 pattern 题，并带回已保存的作答进度。",
    request: z.object({}),
    response: z.object({
      items: z.array(
        z.object({
          wordId: z.number(),
          word: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          topic: z.string(),
          meaningsZh: z.string(),
        }),
      ),
      savedAnswers: z.array(
        z.object({
          wordId: z.number(),
          rating: z.string(),
          correct: z.boolean().nullable(),
        }),
      ),
      lastChunkCheck: z
        .object({
          takenLocalDate: z.string(),
          can: z.number(),
          total: z.number(),
          suggestedChunkDaily: z.number(),
        })
        .nullable(),
      chunkItems: z.array(
        z.object({
          chunkId: z.string(),
          chunk: z.string(),
          category: z.string(),
          chunkType: z.string(),
          pattern: z.string(),
          meaningsZh: z.string(),
          example1En: z.string(),
          example1Zh: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const { wordById, chunkById, diagnosticWordIds, diagnosticChunkIds } = await dataset();
      const items = diagnosticWordIds
        .map((id) => wordById.get(id))
        .filter((w): w is Word => Boolean(w))
        .map((w) => ({
          wordId: w.id,
          word: w.word,
          ipaUk: w.ipaUk,
          ipaUs: w.ipaUs,
          cefr: w.cefr,
          topic: w.topic,
          meaningsZh: w.meaningsZh,
        }));
      const chunkItems = diagnosticChunkIds
        .map((id) => chunkById.get(id))
        .filter((c): c is Chunk => Boolean(c))
        .map((c) => ({
          chunkId: c.id,
          chunk: c.chunk,
          category: c.category,
          chunkType: c.chunkType,
          pattern: c.pattern,
          meaningsZh: displayChunkMeanings(c.meaningsZh),
          example1En: c.example1En,
          example1Zh: c.example1Zh,
        }));
      const stateRows = await db
        .select()
        .from(schema.diagnosticState)
        .where(eq(schema.diagnosticState.id, 1));
      let savedAnswers: { wordId: number; rating: string; correct: boolean | null }[] = [];
      if (stateRows[0]) {
        try {
          const parsed = JSON.parse(stateRows[0].answersJson) as typeof savedAnswers;
          if (Array.isArray(parsed)) savedAnswers = parsed;
        } catch {
          savedAnswers = [];
        }
      }
      const chunkCheckRows = await db
        .select()
        .from(schema.diagnosticChunkResults)
        .orderBy(desc(schema.diagnosticChunkResults.id))
        .limit(1);
      const last = chunkCheckRows[0];
      return {
        items,
        savedAnswers,
        chunkItems,
        lastChunkCheck: last
          ? {
              takenLocalDate: last.takenLocalDate,
              can: last.can,
              total: last.total,
              suggestedChunkDaily: last.suggestedChunkDaily,
            }
          : null,
      };
    },
  }),

  saveDiagnosticProgress: defineAction({
    description: "保存入口诊断的作答进度，中断后可继续。",
    request: z.object({
      answers: z
        .array(
          z.object({
            wordId: z.number().int().positive(),
            rating: z.enum(["会", "眼熟", "不会"]),
            correct: z.boolean().nullable(),
          }),
        )
        .max(180),
    }),
    response: z.object({ saved: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const existing = await db
        .select()
        .from(schema.diagnosticState)
        .where(eq(schema.diagnosticState.id, 1));
      if (existing[0]) {
        await db
          .update(schema.diagnosticState)
          .set({ answersJson: JSON.stringify(args.answers), updatedAt: now })
          .where(eq(schema.diagnosticState.id, 1));
      } else {
        await db.insert(schema.diagnosticState).values({
          id: 1,
          answersJson: JSON.stringify(args.answers),
          updatedAt: now,
        });
      }
      return { saved: args.answers.length };
    },
  }),

  submitDiagnostic: defineAction({
    description:
      "提交入口诊断：按 CEFR 层算正确率、估算已识词量、给出建议起始层；markKnown 开启时按文案落库——会且答对进熟词本待确认（中高，30 天后抽查），眼熟或会但没说对进生词本（模糊，3–5 天），不会进生词本（忘了，1–3 天）；已评分过的词不覆盖。",
    request: z.object({
      answers: z
        .array(
          z.object({
            wordId: z.number().int().positive(),
            rating: z.enum(["会", "眼熟", "不会"]),
            correct: z.boolean(),
          }),
        )
        .min(1)
        .max(180),
      markKnown: z.boolean().default(true),
      localDate,
    }),
    response: z.object({
      total: z.number(),
      correct: z.number(),
      estimatedKnown: z.number(),
      suggestedStart: z.string(),
      perLevel: z.array(
        z.object({
          cefr: z.string(),
          total: z.number(),
          correct: z.number(),
          accuracy: z.number(),
          libraryTotal: z.number(),
          estimatedKnown: z.number(),
        }),
      ),
      markedKnown: z.number(),
      markedNew: z.number(),
      skipped: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { words, wordById } = await dataset();
      // 服务端去重（后答覆盖先答）+ 完整性：每层至少 10 题才估层，
      // 否则只答一层全对会误报 C2。客户端正常流程答满 180。
      const dedupedAnswers = [...new Map(args.answers.map((a) => [a.wordId, a])).values()]
        .filter((a) => wordById.has(a.wordId));
      const perLevelCount = new Map<string, number>();
      for (const a of dedupedAnswers) {
        const cefr = wordById.get(a.wordId)?.cefr ?? "";
        perLevelCount.set(cefr, (perLevelCount.get(cefr) ?? 0) + 1);
      }
      if (CEFR_LEVELS.some((cefr) => (perLevelCount.get(cefr) ?? 0) < 10)) {
        throw new Error("诊断题未答完：每层至少答 10 题才能估算起始层");
      }
      const libraryTotals = new Map<string, number>();
      for (const w of words) libraryTotals.set(w.cefr, (libraryTotals.get(w.cefr) ?? 0) + 1);
      const perLevelMap = new Map<string, { total: number; correct: number }>();
      let correctTotal = 0;
      for (const a of dedupedAnswers) {
        const w = wordById.get(a.wordId);
        if (!w) continue;
        const entry = perLevelMap.get(w.cefr) ?? { total: 0, correct: 0 };
        entry.total += 1;
        if (a.correct) {
          entry.correct += 1;
          correctTotal += 1;
        }
        perLevelMap.set(w.cefr, entry);
      }
      const perLevel = CEFR_LEVELS.map((cefr) => {
        const entry = perLevelMap.get(cefr) ?? { total: 0, correct: 0 };
        const libraryTotal = libraryTotals.get(cefr) ?? 0;
        const accuracy = entry.total ? entry.correct / entry.total : 0;
        return {
          cefr,
          total: entry.total,
          correct: entry.correct,
          accuracy: Math.round(accuracy * 1000) / 1000,
          libraryTotal,
          estimatedKnown: Math.round(accuracy * libraryTotal),
        };
      });
      const estimatedKnown = perLevel.reduce((sum, l) => sum + l.estimatedKnown, 0);
      const suggested =
        perLevel.find((l) => l.total > 0 && l.accuracy < 0.85)?.cefr ?? "C2";
      await db.insert(schema.diagnosticResults).values({
        takenLocalDate: args.localDate,
        total: dedupedAnswers.length,
        correct: correctTotal,
        estimatedKnown,
        suggestedStart: suggested,
        perLevelJson: JSON.stringify(perLevel),
      });
      // 答错回流（批1）：诊断答错入错误日志，与 markKnown 开关无关。
      for (const a of dedupedAnswers) {
        if (a.correct) continue;
        const w = wordById.get(a.wordId);
        if (!w) continue;
        await recordError(ctx, {
          kind: "word", itemId: String(a.wordId), title: w.word,
          correctText: `${w.word} · ${w.meaningsZh}`, errorType: "meaning",
          sourceMode: "diagnostic", localDate: args.localDate,
          wrongText: `诊断${a.rating}但答错`,
        });
      }
      let markedKnown = 0;
      let markedNew = 0;
      let skipped = 0;
      if (args.markKnown) {
        const now = new Date();
        for (const a of dedupedAnswers) {
          const w = wordById.get(a.wordId);
          if (!w) continue;
          const existing = await db
            .select()
            .from(schema.wordProgress)
            .where(eq(schema.wordProgress.wordId, a.wordId));
          const prev = existing[0];
          // Already graded through study: diagnostic never overwrites a
          // live schedule. Un-graded marks are refreshed by the fresher
          // diagnostic evidence.
          if (prev && prev.reps > 0) {
            skipped += 1;
            continue;
          }
          const grade =
            a.rating === "会" && a.correct
              ? ("good" as const)
              : a.rating === "不会"
                ? ("again" as const)
                : ("hard" as const);
          const srs = applyGrade(srsStateOf(prev), grade, now, null, w.cefr);
          const values = {
            wordId: a.wordId,
            status: srs.status,
            depth: prev?.depth ?? defaultDepth(w.valueScore),
            ease: prev?.ease ?? 2.5,
            intervalDays: srs.intervalDays,
            // Not yet studied: reps stays 0 so 生词本 words still enter
            // the new-word queue first and 熟词本 words wait for check.
            reps: 0,
            lapses: prev?.lapses ?? 0,
            correctCount: prev?.correctCount ?? 0,
            wrongCount: prev?.wrongCount ?? 0,
            starred: prev?.starred ?? 0,
            familiarity: familiarityForGrade(grade),
            confidence: srs.confidence,
            dueAt: srs.dueAt,
            scheduleVersion: 1,
            firstLearnedAt:
              grade === "good" ? (prev?.firstLearnedAt ?? now) : (prev?.firstLearnedAt ?? null),
            lastReviewedAt: now,
            updatedAt: now,
          };
          if (prev) {
            await db
              .update(schema.wordProgress)
              .set(values)
              .where(eq(schema.wordProgress.wordId, a.wordId));
          } else {
            await db.insert(schema.wordProgress).values(values);
          }
          await db.insert(schema.reviewLog).values({
            kind: "word",
            itemId: String(a.wordId),
            mode: "diagnostic",
            grade,
            correct: a.correct ? 1 : 0,
            prevIntervalDays: prev?.intervalDays ?? 0,
            intervalDays: srs.intervalDays,
            prevConfidence: confidenceOf(prev),
            confidence: srs.confidence,
            prevStateJson: JSON.stringify(prev ?? null),
            eventType: "diagnostic",
            prevDueAt: prev?.dueAt ?? null,
            localDate: args.localDate,
          });
          if (grade === "good") markedKnown += 1;
          else markedNew += 1;
        }
      }
      await db
        .update(schema.diagnosticState)
        .set({ answersJson: "[]", updatedAt: new Date() })
        .where(eq(schema.diagnosticState.id, 1));
      ctx.invalidateQueries();
      return {
        total: dedupedAnswers.length,
        correct: correctTotal,
        estimatedKnown,
        suggestedStart: suggested,
        perLevel,
        markedKnown,
        markedNew,
        skipped,
      };
    },
  }),

  submitChunkDiagnostic: defineAction({
    description:
      "保存词块 pattern 自检（30 条）结果并给出词块课每日量建议（currentChunkDaily 为词块课当前每日量）；还不能造句且未练过的词块进生词本（模糊，3–5 天）优先排进词块队列，已练过的不覆盖。",
    request: z.object({
      answers: z
        .array(z.object({ chunkId: z.string().min(1).max(80), can: z.boolean() }))
        .min(1)
        .max(30),
      localDate,
    }),
    response: z.object({
      can: z.number(),
      total: z.number(),
      suggestedChunkDaily: z.number(),
      currentChunkDaily: z.number(),
      markedNew: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // 当前每日量只认词块课，不再读旧全局 chunkDaily。
      const chunkCourse = await getCourseRow(ctx, "builtin-chunks");
      const { chunkById } = await dataset();
      const valid = [...new Map(args.answers.map((a) => [a.chunkId, a])).values()]
        .filter((a) => chunkById.has(a.chunkId));
      if (valid.length < 15) {
        throw new Error("词块自检未答完：至少答 15 条才能给出每日量建议");
      }
      const can = valid.filter((a) => a.can).length;
      const total = valid.length;
      const suggestedChunkDaily = can <= 9 ? 8 : can <= 19 ? 5 : 3;
      await db.insert(schema.diagnosticChunkResults).values({
        takenLocalDate: args.localDate,
        can,
        total,
        suggestedChunkDaily,
        answersJson: JSON.stringify(valid),
      });
      for (const a of valid) {
        if (a.can) continue;
        const chunk = chunkById.get(a.chunkId);
        if (!chunk) continue;
        await recordError(ctx, {
          kind: "chunk", itemId: a.chunkId, title: chunk.chunk,
          correctText: `${chunk.chunk} · ${chunk.meaningsZh}`, errorType: "chunk",
          sourceMode: "diagnostic", localDate: args.localDate,
          wrongText: "词块自检还不能造句",
        });
      }
      let markedNew = 0;
      const now = new Date();
      for (const a of valid) {
        if (a.can) continue;
        const chunk = chunkById.get(a.chunkId);
        if (!chunk) continue;
        const existing = await db
          .select()
          .from(schema.chunkProgress)
          .where(eq(schema.chunkProgress.chunkId, a.chunkId));
        const prev = existing[0];
        if (prev && (prev.reps > 0 || prev.familiarity === "known")) continue;
        const srs = applyGrade(srsStateOf(prev), "hard", now, null, chunk.cefr);
        const values = {
          chunkId: a.chunkId,
          status: "learning" as const,
          ease: prev?.ease ?? 2.5,
          intervalDays: srs.intervalDays,
          reps: 0,
          lapses: prev?.lapses ?? 0,
          correctCount: prev?.correctCount ?? 0,
          wrongCount: prev?.wrongCount ?? 0,
          starred: prev?.starred ?? 0,
          familiarity: "new" as const,
          confidence: srs.confidence,
          dueAt: srs.dueAt,
          scheduleVersion: 1,
          firstLearnedAt: prev?.firstLearnedAt ?? null,
          lastReviewedAt: now,
          updatedAt: now,
        };
        if (prev) {
          await db
            .update(schema.chunkProgress)
            .set(values)
            .where(eq(schema.chunkProgress.chunkId, a.chunkId));
        } else {
          await db.insert(schema.chunkProgress).values(values);
        }
        await db.insert(schema.reviewLog).values({
          kind: "chunk",
          itemId: a.chunkId,
          mode: "diagnostic",
          grade: "hard",
          correct: 0,
          prevIntervalDays: prev?.intervalDays ?? 0,
          intervalDays: srs.intervalDays,
          prevConfidence: confidenceOf(prev),
          confidence: srs.confidence,
          prevStateJson: JSON.stringify(prev ?? null),
          eventType: "diagnostic",
          prevDueAt: prev?.dueAt ?? null,
          localDate: args.localDate,
        });
        markedNew += 1;
      }
      ctx.invalidateQueries();
      return {
        can,
        total,
        suggestedChunkDaily,
        currentChunkDaily: chunkCourse.dailyAmount,
        markedNew,
      };
    },
  }),

  getQuiz: defineAction({
    description:
      "生成一组测验题：释义选择、中文选词（看中文选英文，干扰项同层同主题并排除同义/近形）、读词填空（中文释义+发音，键盘补全单词）、拼写、例句填空、词块句型（词块 1,100 与句型 400 混排），或输入输出组——听力跟读、阅读理解、口语复述与写作造句。scope 可限定范围（全部词库/生词本/熟词本/某课程/某课程某单元）：题目只从范围内抽（含课程里的自定义词条），范围太小时干扰项从全库放宽但题目不越界并在 scopeNote 明示；全部词库时已学池不足用起始层队列热身。冲刺总测由客户端混排本动作多组题与知识题。",
    request: z.object({
      type: z.enum([
        "meaning",
        "zh2en",
        "readfill",
        "spelling",
        "cloze",
        "chunk",
        "listening",
        "reading",
        "speaking",
        "writing",
      ]),
      count: z.number().int().min(3).max(30).default(10),
      scope: z
        .object({
          kind: z.enum(["all", "newbook", "knownbook", "course"]),
          courseId: z.string().max(80).optional(),
          unitId: z.string().max(120).optional(),
        })
        .optional(),
    }),
    response: z.object({
      scopeNote: z.string(),
      questions: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          prompt: z.string(),
          promptSub: z.string(),
          options: z.array(z.string()),
          answerIndex: z.number(),
          answerText: z.string(),
          explanation: z.string(),
          section: z.string(),
          speakText: z.string(),
          referenceText: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const { words, wordById, chunks, chunkById, patterns, patternById } = await dataset();
      const firstSense = (m: string) => (m.split("|")[0] ?? m).trim();
      // Option texts are deduplicated after normalization: two identical
      // options with only one marked correct must never appear.
      const normalizeOption = (t: string) =>
        t.trim().toLowerCase().replace(/\s+/g, " ").replace(/[。.!！?？]+$/, "");
      const uniqueDistractors = (answer: string, candidates: string[], count = 3) => {
        const seen = new Set([normalizeOption(answer)]);
        const out: string[] = [];
        for (const c of candidates) {
          const key = normalizeOption(c);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          out.push(c);
          if (out.length >= count) break;
        }
        return out;
      };
      const questions: {
        kind: string;
        itemId: string;
        prompt: string;
        promptSub: string;
        options: string[];
        answerIndex: number;
        answerText: string;
        explanation: string;
        section: string;
        speakText: string;
        referenceText: string;
      }[] = [];
      const sectionOf = (kind: string) =>
        args.type === "listening"
          ? "听力"
          : args.type === "reading"
            ? "阅读"
            : args.type === "speaking"
              ? "口语"
              : args.type === "writing"
                ? "写作"
                : kind === "word" || kind === "custom"
                  ? "词汇"
                  : "词块句型";
      let scopeNote = "";

      // 范围选择：题目只从范围内抽。课程范围含自定义词条；
      // 生/熟词本按 familiarity 过滤；干扰项可放宽到全库（见各题型）。
      const scope = args.scope;
      const scoped = Boolean(scope && scope.kind !== "all");
      let scopeLabel = "全部词库";
      let scopedKeys: Set<string> | null = null;
      if (scope?.kind === "course" && scope.courseId) {
        const course = await getCourseRow(ctx, scope.courseId);
        const refs = await courseRefs(ctx, course);
        const quizMaps = await loadProgressMaps(ctx);
        const inUnit = (scope.unitId
          ? refs.filter((r) => r.unitId === scope.unitId)
          : refs
        ).filter((r) => !isReferenceRef(r, quizMaps));
        scopedKeys = new Set(inUnit.map((r) => `${r.kind}:${r.itemId}`));
        const unitTitle = inUnit[0]?.unitTitle;
        scopeLabel =
          scope.unitId && unitTitle
            ? `课程「${course.name}」${unitTitle}`
            : `课程「${course.name}」`;
      } else if (scope?.kind === "newbook") {
        scopeLabel = "生词本";
      } else if (scope?.kind === "knownbook") {
        scopeLabel = "熟词本";
      }
      const inScope = (
        kind: string,
        id: string,
        familiarity?: string | null,
      ): boolean => {
        if (!scoped || !scope) return true;
        if (scope.kind === "newbook") return familiarity === "new";
        if (scope.kind === "knownbook") return familiarity === "known";
        return scopedKeys?.has(`${kind}:${id}`) ?? false;
      };

      if (args.type === "chunk") {
        const cp = await db.select().from(schema.chunkProgress);
        const pp = await db.select().from(schema.patternProgress);
        const isLearned = (p: AnyProgressRow) =>
          p.reps > 0 || p.familiarity === "known";
        const learnedChunks = cp
          .filter(isLearned)
          .map((p) => chunkById.get(p.chunkId))
          .filter((c): c is Chunk => Boolean(c));
        const learnedPatterns = pp
          .filter((p) => patternById.has(p.patternId) && isLearned(p))
          .map((p) => patternById.get(p.patternId))
          .filter((pat): pat is SentencePattern => Boolean(pat));
        const learnedTotal = learnedChunks.length + learnedPatterns.length;
        const useLearned = learnedTotal >= 8;
        const chunkFam = new Map(cp.map((p) => [p.chunkId, p.familiarity]));
        const patternFam = new Map(pp.map((p) => [p.patternId, p.familiarity]));
        const chunkPool = scoped
          ? chunks.filter((c) => inScope("chunk", c.id, chunkFam.get(c.id)))
          : useLearned
            ? learnedChunks
            : chunks;
        const patternPool = scoped
          ? patterns.filter((pat) =>
              inScope("pattern", pat.id, patternFam.get(pat.id)),
            )
          : useLearned
            ? learnedPatterns
            : patterns;
        if (scoped && chunkPool.length + patternPool.length === 0) {
          return {
            scopeNote: `${scopeLabel} 里没有词块/句型，换个范围`,
            questions: [],
          };
        }
        scopeNote = scoped
          ? `${scopeLabel} · 词块 ${chunkPool.length} · 句型 ${patternPool.length}`
          : useLearned
            ? `已学词块 ${learnedChunks.length} · 句型 ${learnedPatterns.length}`
            : "词块库 + 句型库";
        // Guarantee both kinds appear when both pools are available, so
        // 「词块句型」 never degenerates into chunk-only questions.
        let patternCount = Math.round(
          (args.count * patternPool.length) /
            Math.max(1, chunkPool.length + patternPool.length),
        );
        if (patternPool.length > 0 && chunkPool.length > 0 && args.count >= 5) {
          patternCount = Math.min(args.count - 2, Math.max(2, patternCount));
        } else if (patternPool.length === 0) {
          patternCount = 0;
        } else if (chunkPool.length === 0) {
          patternCount = args.count;
        }
        patternCount = Math.min(patternCount, patternPool.length);
        let chunkCount = Math.min(args.count - patternCount, chunkPool.length);
        // 一类题池不足时另一类补齐到请求题量，不无故少题。
        if (patternCount + chunkCount < args.count) {
          patternCount = Math.min(
            patternPool.length,
            patternCount + (args.count - patternCount - chunkCount),
          );
          chunkCount = Math.min(
            chunkPool.length,
            args.count - patternCount,
          );
        }
        // Within patterns keep both groups present in warmup pools.
        const pickedPatterns: SentencePattern[] = [];
        if (patternCount > 0) {
          const collocation = shuffle(patternPool.filter((pat) => pat.group === "搭配句型"));
          const grammar = shuffle(patternPool.filter((pat) => pat.group === "语法句型"));
          if (collocation.length && grammar.length && patternCount >= 2) {
            pickedPatterns.push(collocation[0] as SentencePattern, grammar[0] as SentencePattern);
          }
          const rest = shuffle(
            patternPool.filter((pat) => !pickedPatterns.includes(pat)),
          );
          pickedPatterns.push(...rest.slice(0, patternCount - pickedPatterns.length));
        }
        const pickedChunks = shuffle(chunkPool).slice(0, chunkCount);
        type Picked =
          | { kind: "chunk"; chunk: Chunk }
          | { kind: "pattern"; pattern: SentencePattern };
        const picked: Picked[] = shuffle([
          ...pickedChunks.map((chunk): Picked => ({ kind: "chunk", chunk })),
          ...pickedPatterns.map((pattern): Picked => ({ kind: "pattern", pattern })),
        ]);
        for (const item of picked) {
          if (item.kind === "pattern") {
            const pat = item.pattern;
            const usable = (x: SentencePattern) =>
              x.id !== pat.id &&
              !allSenseSet(displayChunkMeanings(x.meaningsZh)).has(
                firstSenseKey(displayChunkMeanings(pat.meaningsZh)),
              );
            const distractors = uniqueDistractors(pat.pattern, [
              ...shuffle(patterns.filter((x) => usable(x) && x.group === pat.group && x.category === pat.category)),
              ...shuffle(patterns.filter((x) => usable(x) && x.group === pat.group && x.category !== pat.category)),
              ...shuffle(patterns.filter((x) => usable(x) && x.group !== pat.group)),
            ].map((x) => x.pattern));
            if (distractors.length < 3) continue;
            const options = shuffle([pat.pattern, ...distractors]);
            questions.push({
              kind: "pattern",
              itemId: pat.id,
              // 释义括号里偶有英文用法示例含答案本身，遮掉防泄题。
              prompt: firstSense(displayChunkMeanings(pat.meaningsZh)).replace(
                new RegExp(pat.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
                "＿＿＿＿",
              ),
              promptSub: pat.example1Zh ? `例：${pat.example1Zh}` : pat.category,
              options,
              answerIndex: options.indexOf(pat.pattern),
              answerText: pat.pattern,
              explanation: `${pat.pattern}：${displayChunkMeanings(pat.meaningsZh)}。${pat.example1En}（${pat.example1Zh}）${pat.tipZh ? ` ${pat.tipZh}` : ""}`,
              section: sectionOf("pattern"),
              speakText: "",
              referenceText: pat.example1En,
            });
            continue;
          }
          const c = item.chunk;
          // Distractors: same learning type first, then same category;
          // never the item's own main/variant (a little vs a little bit
          // would both be right) and never an identical meaning.
          const related = new Set(
            [c.variantOf, ...chunks.filter((x) => x.variantOf === c.id).map((x) => x.id)].filter(Boolean),
          );
          const usable = (x: Chunk) =>
            x.id !== c.id &&
            !related.has(x.id) &&
            !allSenseSet(displayChunkMeanings(x.meaningsZh)).has(
              firstSenseKey(displayChunkMeanings(c.meaningsZh)),
            );
          const distractors = uniqueDistractors(c.chunk, [
            ...shuffle(chunks.filter((x) => usable(x) && x.chunkType === c.chunkType)),
            ...shuffle(
              chunks.filter(
                (x) => usable(x) && x.chunkType !== c.chunkType && x.category === c.category,
              ),
            ),
            ...shuffle(chunks.filter((x) => usable(x))),
          ].map((x) => x.chunk));
          if (distractors.length < 3) continue;
          const options = shuffle([c.chunk, ...distractors]);
          // Question form follows the chunk type: frames are completed,
          // social formulas are chosen for a situation, the rest are
          // meaning -> chunk with the pattern as the production cue.
          // 句型提示里若含词块本身必须遮掉，否则选项里直接露答案。
          const escapedChunk = c.chunk.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const blankedPattern = c.pattern.replace(
            new RegExp(escapedChunk, "gi"),
            "＿＿＿＿",
          );
          const patternLeaks = new RegExp(escapedChunk, "i").test(blankedPattern);
          const promptSub =
            c.chunkType === "社交套话"
              ? c.example1Zh
                ? `例：${c.example1Zh}`
                : ""
              : blankedPattern !== c.pattern && !patternLeaks
                ? blankedPattern
                : "";
          questions.push({
            kind: "chunk",
            itemId: c.id,
            prompt: firstSense(displayChunkMeanings(c.meaningsZh)).replace(
              new RegExp(escapedChunk, "gi"),
              "＿＿＿＿",
            ),
            promptSub,
            options,
            answerIndex: options.indexOf(c.chunk),
            answerText: c.chunk,
            explanation: `${c.chunk}：${displayChunkMeanings(c.meaningsZh)}。${c.example1En}（${c.example1Zh}）`,
            section: sectionOf("chunk"),
            speakText: "",
            referenceText: c.example1En,
          });
        }
        return { scopeNote, questions };
      }


      if (args.type === "speaking" || args.type === "writing") {
        // 输入输出·输出组：中文提示 + 词块/句型框架，参考句展开后自评。
        // 只保存造句与自评，不假装自动批改（客户端明示）。
        const cp = await db.select().from(schema.chunkProgress);
        const pp = await db.select().from(schema.patternProgress);
        const isLearned = (row: AnyProgressRow) =>
          row.reps > 0 || row.familiarity === "known";
        const learnedChunks = cp
          .filter(isLearned)
          .map((row) => chunkById.get(row.chunkId))
          .filter((c): c is Chunk => Boolean(c));
        const learnedPatterns = pp
          .filter((row) => patternById.has(row.patternId) && isLearned(row))
          .map((row) => patternById.get(row.patternId))
          .filter((pat): pat is SentencePattern => Boolean(pat));
        const useLearned = learnedChunks.length + learnedPatterns.length >= 6;
        const chunkFam = new Map(cp.map((p) => [p.chunkId, p.familiarity]));
        const patternFam = new Map(pp.map((p) => [p.patternId, p.familiarity]));
        const chunkPool = scoped
          ? chunks.filter((c) => inScope("chunk", c.id, chunkFam.get(c.id)))
          : useLearned
            ? learnedChunks
            : chunks;
        const patternPool = scoped
          ? patterns.filter((pat) =>
              inScope("pattern", pat.id, patternFam.get(pat.id)),
            )
          : useLearned
            ? learnedPatterns
            : patterns;
        if (scoped && chunkPool.length + patternPool.length === 0) {
          return {
            scopeNote: `${scopeLabel} 里没有词块/句型，换个范围`,
            questions: [],
          };
        }
        scopeNote = scoped
          ? `${scopeLabel} · 词块 ${chunkPool.length} · 句型 ${patternPool.length}`
          : useLearned
            ? "已学词块与句型"
            : "词块库 + 句型库";
        type Picked =
          | { kind: "chunk"; chunk: Chunk }
          | { kind: "pattern"; pattern: SentencePattern };
        let patternCount = Math.min(
          patternPool.length,
          Math.max(1, Math.round(args.count / 2)),
        );
        let chunkTake = Math.min(chunkPool.length, args.count - patternCount);
        if (patternCount + chunkTake < args.count) {
          patternCount = Math.min(patternPool.length, args.count - chunkTake);
          chunkTake = Math.min(chunkPool.length, args.count - patternCount);
        }
        const picked: Picked[] = shuffle([
          ...shuffle(chunkPool)
            .slice(0, Math.max(0, chunkTake))
            .map((chunk): Picked => ({ kind: "chunk", chunk })),
          ...shuffle(patternPool)
            .slice(0, patternCount)
            .map((pattern): Picked => ({ kind: "pattern", pattern })),
        ]);
        for (const item of picked) {
          if (questions.length >= args.count) break;
          const isPattern = item.kind === "pattern";
          const frame = isPattern ? item.pattern.pattern : item.chunk.chunk;
          const patternText = isPattern ? item.pattern.pattern : item.chunk.pattern;
          const meaning = isPattern
            ? displayChunkMeanings(item.pattern.meaningsZh)
            : displayChunkMeanings(item.chunk.meaningsZh);
          const exampleEn = isPattern ? item.pattern.example1En : item.chunk.example1En;
          const exampleZh = isPattern ? item.pattern.example1Zh : item.chunk.example1Zh;
          questions.push({
            kind: item.kind,
            itemId: isPattern ? item.pattern.id : item.chunk.id,
            prompt: exampleZh,
            promptSub: `${patternText}（${firstSense(meaning)}）`,
            options: [],
            answerIndex: -1,
            answerText: exampleEn,
            explanation: `${frame}：${meaning}。参考句 ${exampleEn}（${exampleZh}）`,
            section: sectionOf(item.kind),
            speakText: exampleEn,
            referenceText: exampleEn,
          });
        }
        return { scopeNote, questions };
      }

      // 单词类题型统一池：基座词 + 自定义词条（课程范围时自定义词
      // 也能出题，记账走 custom 进度表，与全局一份进度）。
      interface QuizWord {
        kind: "word" | "custom";
        itemId: string;
        word: string;
        ipaUk: string;
        ipaUs: string;
        cefr: string;
        topic: string;
        wordType: string;
        meaningsZh: string;
        example1En: string;
        example1Zh: string;
        example2En: string;
        example2Zh: string;
        tipZh: string;
      }
      const wp = await db.select().from(schema.wordProgress);
      const xp = await db.select().from(schema.customProgress);
      const xi = await db.select().from(schema.customItems);
      const wordProg = new Map(wp.map((row) => [row.wordId, row]));
      const customProg = new Map(xp.map((row) => [row.customId, row]));
      const toQuizWord = (w: Word): QuizWord => ({
        kind: "word",
        itemId: String(w.id),
        word: w.word,
        ipaUk: w.ipaUk,
        ipaUs: w.ipaUs,
        cefr: w.cefr,
        topic: w.topic,
        wordType: w.wordType,
        meaningsZh: w.meaningsZh,
        example1En: w.example1En,
        example1Zh: w.example1Zh,
        example2En: w.example2En,
        example2Zh: w.example2Zh,
        tipZh: w.tipZh,
      });
      const customWords: QuizWord[] = xi
        // 只有词条型自定义条目进单词题池：句子/短文/对话/任务/规则卡
        // 的 word 字段是标题或长文本，当单词出题是名实不符。
        .filter((x) => x.itemType === "word" && firstSense(x.meaningsZh))
        .map((x) => ({
          kind: "custom",
          itemId: x.id,
          word: x.word,
          ipaUk: x.ipaUk,
          ipaUs: x.ipaUs,
          cefr: "自定义",
          topic: "自定义",
          wordType: "",
          meaningsZh: x.meaningsZh,
          example1En: x.exampleEn,
          example1Zh: x.exampleZh,
          example2En: "",
          example2Zh: "",
          tipZh: "",
        }));
      const progOf = (w: QuizWord) =>
        w.kind === "word"
          ? wordProg.get(Number(w.itemId))
          : customProg.get(w.itemId);
      const isLearnedQW = (w: QuizWord) => {
        const row = progOf(w);
        return Boolean(row && (row.reps > 0 || row.familiarity === "known"));
      };

      let pool: QuizWord[];
      if (scoped) {
        const scopedPool = [...words.map(toQuizWord), ...customWords].filter(
          (w) => inScope(w.kind, w.itemId, progOf(w)?.familiarity),
        );
        if (scopedPool.length === 0) {
          return {
            scopeNote: `${scopeLabel} 里没有可出题的单词，换个范围`,
            questions: [],
          };
        }
        // 课程范围已学够多时优先测已学（复习向），否则整课/整单元测
        // （预习向）；生/熟词本本身就是标记池，整池出题。
        const learnedScoped = scopedPool.filter(isLearnedQW);
        const preferLearned =
          scope?.kind === "course" && learnedScoped.length >= 12;
        pool = preferLearned ? learnedScoped : scopedPool;
        const noDistractors =
          args.type === "readfill" || args.type === "spelling";
        scopeNote = `${scopeLabel} · ${scopedPool.length} 词${preferLearned ? ` · 已学 ${learnedScoped.length}` : ""}${scopedPool.length < 4 && !noDistractors ? " · 干扰项放宽" : ""}`;
      } else {
        const learnedWords = wp
          .filter((row) => row.reps > 0 || row.familiarity === "known")
          .sort((a, b) => b.wrongCount - a.wrongCount)
          .map((row) => wordById.get(row.wordId))
          .filter((w): w is Word => Boolean(w));
        if (learnedWords.length >= 12) {
          pool = learnedWords.map(toQuizWord);
          scopeNote = `已学 ${learnedWords.length} 词`;
        } else {
          pool = newWordCandidates(
            words,
            new Map(wp.map((row) => [row.wordId, row])),
            (await derivedProfile(ctx)).startCefr,
            (await derivedProfile(ctx)).goalProfile,
          )
            .slice(0, 300)
            .map(toQuizWord);
          scopeNote = `${(await derivedProfile(ctx)).startCefr} 层队列`;
        }
      }
      const ipaOf = (w: QuizWord) =>
        settings.accent === "en-US" ? w.ipaUs || w.ipaUk : w.ipaUk || w.ipaUs;

      // 干扰项：同层同主题优先、范围内优先；排除同义（任一义项重合）
      // 与近形（编辑距离 ≤1，如 affect/effect 不互为干扰，避免双解）。
      const senseSet = (m: string) =>
        new Set(m.split("|").map((x) => normalizeOption(x)).filter(Boolean));
      const nearForm = (a: string, b: string): boolean => {
        const x = a.toLowerCase();
        const y = b.toLowerCase();
        if (x === y) return true;
        if (Math.abs(x.length - y.length) > 1) return false;
        let i = 0;
        let j = 0;
        let diff = 0;
        while (i < x.length && j < y.length) {
          if (x[i] === y[j]) {
            i += 1;
            j += 1;
          } else {
            diff += 1;
            if (diff > 1) return false;
            if (x.length > y.length) i += 1;
            else if (y.length > x.length) j += 1;
            else {
              i += 1;
              j += 1;
            }
          }
        }
        return diff + (x.length - i) + (y.length - j) <= 1;
      };
      const globalWords = words.map(toQuizWord);
      const wordDistractors = (w: QuizWord): string[] => {
        const senses = senseSet(w.meaningsZh);
        const usable = (x: QuizWord) =>
          !(x.kind === w.kind && x.itemId === w.itemId) &&
          x.word.toLowerCase() !== w.word.toLowerCase() &&
          !nearForm(x.word, w.word) &&
          ![...senseSet(x.meaningsZh)].some((sense) => senses.has(sense));
        return uniqueDistractors(w.word, [
          ...shuffle(pool.filter((x) => usable(x) && x.cefr === w.cefr && x.topic === w.topic)),
          ...shuffle(pool.filter((x) => usable(x))),
          ...shuffle(globalWords.filter((x) => usable(x) && x.cefr === w.cefr && x.topic === w.topic)),
          ...shuffle(globalWords.filter((x) => usable(x) && x.cefr === w.cefr && x.wordType === w.wordType && w.wordType !== "")),
          ...shuffle(globalWords.filter((x) => usable(x) && x.cefr === w.cefr)),
          ...shuffle(globalWords.filter(usable)),
        ].map((x) => x.word));
      };
      const meaningDistractors = (w: QuizWord): string[] => {
        const senses = senseSet(w.meaningsZh);
        const usable = (x: QuizWord) =>
          !(x.kind === w.kind && x.itemId === w.itemId) &&
          firstSense(x.meaningsZh) !== firstSense(w.meaningsZh) &&
          !senses.has(normalizeOption(firstSense(x.meaningsZh)));
        return uniqueDistractors(firstSense(w.meaningsZh), [
          ...shuffle(pool.filter((x) => usable(x) && x.cefr === w.cefr && x.topic === w.topic)),
          ...shuffle(pool.filter((x) => usable(x))),
          ...shuffle(globalWords.filter((x) => usable(x) && x.cefr === w.cefr && x.topic === w.topic)),
          ...shuffle(globalWords.filter((x) => usable(x) && x.cefr === w.cefr)),
          ...shuffle(globalWords.filter(usable)),
        ].map((x) => firstSense(x.meaningsZh)));
      };

      const blankOut = (sentence: string, word: string): string | null => {
        const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        // 常见变形一并挖空：make→making、happy→happies/happied 等，
        // 否则这些词永远进不了填空/拼写例句池。
        const forms = [
          word,
          `${word}s`, `${word}es`, `${word}ed`, `${word}ing`, `${word}d`,
          ...(word.endsWith("e") ? [`${word.slice(0, -1)}ing`, `${word.slice(0, -1)}ed`] : []),
          ...(word.endsWith("y") ? [`${word.slice(0, -1)}ies`, `${word.slice(0, -1)}ied`] : []),
        ].sort((a, b) => b.length - a.length);
        const re = new RegExp(`\\b(?:${forms.map(esc).join("|")})\\b`, "gi");
        if (!re.test(sentence)) return null;
        const blanked = sentence.replace(re, "＿＿＿＿");
        // Answer must not remain visible elsewhere in the sentence,
        // including inside a longer derived word (duck/ducklings).
        const stem = word.toLowerCase();
        const leaks = (blanked.match(/[A-Za-z][A-Za-z'-]*/g) ?? []).some(
          (tok) => tok.toLowerCase().startsWith(stem) && tok.length > stem.length,
        );
        return leaks || new RegExp(`\\b${esc(word)}\\b`, "i").test(blanked)
          ? null
          : blanked;
      };

      for (const w of shuffle(pool)) {
        if (questions.length >= args.count) break;
        if (!firstSense(w.meaningsZh)) continue;
        if (args.type === "meaning") {
          const distractors = meaningDistractors(w);
          if (distractors.length < 3) continue;
          const options = shuffle([firstSense(w.meaningsZh), ...distractors]);
          questions.push({
            kind: w.kind,
            itemId: w.itemId,
            prompt: w.word,
            promptSub: [ipaOf(w), w.cefr].filter(Boolean).join(" · "),
            options,
            answerIndex: options.indexOf(firstSense(w.meaningsZh)),
            answerText: firstSense(w.meaningsZh),
            explanation: `${w.word} ${w.meaningsZh}。${w.example1En}（${w.example1Zh}）`,
            section: sectionOf(w.kind),
            speakText: "",
            referenceText: w.example1En,
          });
        } else if (args.type === "zh2en") {
          // 中文选词：看中文释义选英文单词。
          const distractors = wordDistractors(w);
          if (distractors.length < 3) continue;
          const options = shuffle([w.word, ...distractors]);
          questions.push({
            kind: w.kind,
            itemId: w.itemId,
            prompt: firstSense(w.meaningsZh),
            promptSub: w.cefr,
            options,
            answerIndex: options.indexOf(w.word),
            answerText: w.word,
            explanation: `${w.word} ${ipaOf(w)}：${w.meaningsZh}。${w.example1En}（${w.example1Zh}）`,
            section: sectionOf(w.kind),
            speakText: w.word,
            referenceText: w.example1En,
          });
        } else if (args.type === "readfill") {
          // 读词填空：中文释义 + 发音键，键盘补全单词（首字母提示
          // 由客户端按难度开关渲染，答案不进题面文本）。
          if (!/^[a-zA-Z][a-zA-Z'-]*$/.test(w.word)) continue;
          questions.push({
            kind: w.kind,
            itemId: w.itemId,
            prompt: firstSense(w.meaningsZh),
            promptSub: `${w.cefr} · ${w.word.replace(/[^a-zA-Z]/g, "").length} 个字母`,
            options: [],
            answerIndex: -1,
            answerText: w.word,
            explanation: `${w.word} ${ipaOf(w)}：${w.meaningsZh}。${w.example1En}（${w.example1Zh}）`,
            section: sectionOf(w.kind),
            speakText: w.word,
            referenceText: w.example1En,
          });
        } else if (args.type === "spelling") {
          if (!/^[a-zA-Z][a-zA-Z'-]*$/.test(w.word)) continue;
          const blanked = w.example1En ? blankOut(w.example1En, w.word) : null;
          questions.push({
            kind: w.kind,
            itemId: w.itemId,
            prompt: firstSense(w.meaningsZh),
            promptSub: `${[ipaOf(w), w.cefr].filter(Boolean).join(" · ")}${blanked ? `\n${blanked}` : ""}`,
            options: [],
            answerIndex: -1,
            answerText: w.word,
            explanation: `${w.word} ${ipaOf(w)}：${w.meaningsZh}`,
            section: sectionOf(w.kind),
            speakText: "",
            referenceText: w.example1En,
          });
        } else if (args.type === "listening" || args.type === "reading") {
          // 输入组：听力只给音频（题面不露英文），阅读给例句选中文理解。
          // 材料就是词库例句，不假装有分级读物/听力材料库。
          if (!w.example1En || !w.example1Zh) continue;
          const distractors = uniqueDistractors(
            w.example1Zh,
            shuffle(
              words.filter(
                (x) =>
                  String(x.id) !== w.itemId &&
                  x.example1Zh &&
                  x.example1Zh !== w.example1Zh &&
                  Math.abs(x.example1Zh.length - w.example1Zh.length) <= 12,
              ),
            ).map((x) => x.example1Zh),
          );
          if (distractors.length < 3) continue;
          const options = shuffle([w.example1Zh, ...distractors]);
          questions.push({
            kind: w.kind,
            itemId: w.itemId,
            prompt:
              args.type === "listening" ? "听例句选意思" : w.example1En,
            promptSub: w.cefr,
            options,
            answerIndex: options.indexOf(w.example1Zh),
            answerText: w.example1Zh,
            explanation: `${w.example1En}（${w.example1Zh}）${w.word}：${w.meaningsZh}`,
            section: sectionOf(w.kind),
            speakText: w.example1En,
            referenceText: w.example1En,
          });
        } else {
          const blanked1 = w.example1En ? blankOut(w.example1En, w.word) : null;
          const blanked2 = blanked1 || !w.example2En ? null : blankOut(w.example2En, w.word);
          const blanked = blanked1 ?? blanked2;
          if (!blanked) continue;
          // Chinese hint must translate the sentence actually blanked.
          const blankedZh = blanked1 ? w.example1Zh : w.example2Zh;
          const blankedEn = blanked1 ? w.example1En : w.example2En;
          const distractors = wordDistractors(w);
          if (distractors.length < 3) continue;
          const options = shuffle([w.word, ...distractors]);
          questions.push({
            kind: w.kind,
            itemId: w.itemId,
            prompt: blanked,
            promptSub: blankedZh,
            options,
            answerIndex: options.indexOf(w.word),
            answerText: w.word,
            explanation: `${w.word}：${w.meaningsZh}。${blankedEn}（${blankedZh}）${w.tipZh ? ` ${w.tipZh}` : ""}`,
            section: sectionOf(w.kind),
            speakText: "",
            referenceText: blankedEn,
          });
        }
      }
      return { scopeNote, questions };
    },
  }),

  logQuiz: defineAction({
    description:
      "记录一道测验或专项练习题（单词/词块/句型/自定义词条/冲刺知识题，含中文选词/读词填空、输入输出自评与随身听/听写/对对碰，quizType 分别为 listen/dictation/match；构词法五种练习 quizType 为 morph-root/morph-prefix/morph-suffix/morph-ed-ing 按部件归因，标签题 kind=knowledge itemId=morph:<标签id>）：答对只记对错计数、不延长间隔；答错自动进生词本提前抽查（自定义词条进其生词本），知识题计入今日测验与统计测验正确率但不进生词本（错题回专栏查阅）；口语写作造句随题保存。",
    request: z.object({
      kind: z.enum(["word", "chunk", "pattern", "custom", "knowledge"]),
      itemId: z.string().min(1).max(80),
      // 枚举白名单：任意字符串不得进错误日志归因（无标签/无筛选）。
      quizType: z.enum([
        "meaning", "zh2en", "readfill", "spelling", "cloze", "chunk",
        "listening", "reading", "speaking", "writing", "mixed",
        "listen", "dictation", "match", "knowledge",
        "morph-root", "morph-prefix", "morph-suffix", "morph-ed-ing",
      ]),
      correct: z.boolean(),
      localDate,
      // 单题作答幂等键：同一题重试/双击/恢复重发只记一次账。
      idempotencyKey: z.string().min(1).max(120).optional(),
      sentence: z.string().max(500).optional(),
      // 构词法练习错题明细（归因题面/正解），不传时用条目默认文本。
      errorTitle: z.string().min(1).max(80).optional(),
      errorCorrectText: z.string().min(1).max(300).optional(),
      errorWrongText: z.string().min(1).max(300).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      reflow: z.string(),
      duplicate: z.boolean().default(false),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.idempotencyKey) {
        const dup = (await db.select({ id: schema.reviewLog.id })
          .from(schema.reviewLog)
          .where(eq(schema.reviewLog.idempotencyKey, args.idempotencyKey)))[0];
        if (dup) return { ok: true, reflow: "", duplicate: true };
      }
      if (args.kind === "knowledge") {
        if (
          !/^(phonics-([1-9]|1[0-3])|grammar-([1-9]|[12][0-9]|30)|morph:(root|prefix|suffix)-\d+)$/.test(
            args.itemId,
          )
        ) {
          throw new Error("知识题条目不在专栏中");
        }
        if (args.itemId.startsWith("morph:")) {
          const registry = await morphologyRegistry();
          if (!registry.byId.has(args.itemId.slice("morph:".length))) {
            throw new Error("知识题条目不在专栏中");
          }
        }
        await db.insert(schema.reviewLog).values({
          kind: "knowledge",
          itemId: args.itemId,
          mode: `quiz:${args.quizType}`,
          grade: args.correct ? "good" : "again",
          correct: args.correct ? 1 : 0,
          prevIntervalDays: null,
          intervalDays: null,
          prevConfidence: null,
          confidence: null,
          prevStateJson: null,
          eventType: "quiz",
          idempotencyKey: args.idempotencyKey ?? null,
          prevDueAt: null,
          localDate: args.localDate,
        });
        if (!args.correct) {
          await recordError(ctx, {
            kind: "knowledge", itemId: args.itemId,
            title: args.errorTitle ?? args.itemId,
            correctText: args.errorCorrectText ?? "回专栏对应条目查阅",
            errorType: args.quizType,
            sourceMode: `quiz:${args.quizType}`, localDate: args.localDate,
            wrongText:
              args.errorWrongText ??
              `${ERROR_TYPE_LABELS[args.quizType] ?? args.quizType}答错`,
          });
        }
        ctx.invalidateQueries();
        return {
          ok: true,
          duplicate: false,
          reflow: args.correct
            ? "知识题已计入测验统计"
            : "知识题已计入测验统计，错题回专栏对应条目查阅（不进生词本）",
        };
      }
      const { wordById, chunkById, patternById } = await dataset();
      const cefr =
        args.kind === "word"
          ? wordById.get(Number(args.itemId))?.cefr
          : args.kind === "chunk"
            ? chunkById.get(args.itemId)?.cefr
            : args.kind === "pattern"
              ? patternById.get(args.itemId)?.cefr
              : undefined;
      if (args.kind === "custom") {
        const rows = await db
          .select()
          .from(schema.customItems)
          .where(eq(schema.customItems.id, args.itemId));
        if (!rows[0]) throw new Error("测验条目不在库中");
      } else if (!cefr) {
        throw new Error("测验条目不在库中");
      }
      const undoBefore = await captureUndoSide(ctx, args.kind, args.itemId);
      if (args.sentence?.trim()) {
        await saveSentence(ctx, args.kind, args.itemId, args.sentence);
      }
      const prev =
        args.kind === "word"
          ? (
              await db
                .select()
                .from(schema.wordProgress)
                .where(eq(schema.wordProgress.wordId, Number(args.itemId)))
            )[0]
          : args.kind === "chunk"
            ? (
                await db
                  .select()
                  .from(schema.chunkProgress)
                  .where(eq(schema.chunkProgress.chunkId, args.itemId))
              )[0]
            : args.kind === "pattern"
              ? (
                  await db
                    .select()
                    .from(schema.patternProgress)
                    .where(eq(schema.patternProgress.patternId, args.itemId))
                )[0]
              : (
                  await db
                    .select()
                    .from(schema.customProgress)
                    .where(eq(schema.customProgress.customId, args.itemId))
                )[0];
      const now = new Date();
      let reflow = "";
      let nextInterval = prev?.intervalDays ?? 0;
      let nextConfidence: Confidence | null = confidenceOf(prev);
      let grade = args.correct ? "good" : "again";
      if (args.correct) {
        // Correct: counter only, interval/familiarity untouched. No row
        // is created for a warmup guess.
        if (prev) {
          if (args.kind === "word") {
            await db
              .update(schema.wordProgress)
              .set({ correctCount: sql`${schema.wordProgress.correctCount} + 1` })
              .where(eq(schema.wordProgress.wordId, Number(args.itemId)));
          } else if (args.kind === "chunk") {
            await db
              .update(schema.chunkProgress)
              .set({ correctCount: sql`${schema.chunkProgress.correctCount} + 1` })
              .where(eq(schema.chunkProgress.chunkId, args.itemId));
          } else if (args.kind === "pattern") {
            await db
              .update(schema.patternProgress)
              .set({ correctCount: sql`${schema.patternProgress.correctCount} + 1` })
              .where(eq(schema.patternProgress.patternId, args.itemId));
          } else {
            await db
              .update(schema.customProgress)
              .set({ correctCount: sql`${schema.customProgress.correctCount} + 1` })
              .where(eq(schema.customProgress.customId, args.itemId));
          }
        }
      } else {
        const unlearned = !prev || (prev.reps === 0 && prev.familiarity !== "known");
        grade = unlearned || prev?.familiarity === "known" ? "hard" : "again";
        const srs = applyGrade(
          srsStateOf(prev),
          grade as "again" | "hard",
          now,
          null,
          cefr,
        );
        nextInterval = srs.intervalDays;
        nextConfidence = srs.confidence;
        const common = {
          status: unlearned ? ("learning" as const) : srs.status,
          ease: srs.ease,
          intervalDays: srs.intervalDays,
          // Unlearned warmup items keep reps 0 so they still go through
          // the learning queue; learned items count this as a check.
          reps: unlearned ? 0 : srs.reps,
          lapses:
            (prev?.lapses ?? 0) +
            (!unlearned && prev?.familiarity === "known" ? 1 : 0) +
            (!unlearned && grade === "again" && prev?.familiarity !== "known" ? 1 : 0),
          correctCount: prev?.correctCount ?? 0,
          wrongCount: (prev?.wrongCount ?? 0) + 1,
          starred: prev?.starred ?? 0,
          familiarity: "new" as const,
          confidence: srs.confidence,
          dueAt: srs.dueAt,
          scheduleVersion: 1,
          firstLearnedAt: prev?.firstLearnedAt ?? (unlearned ? null : now),
          lastReviewedAt: now,
          updatedAt: now,
        };
        if (args.kind === "word") {
          const values = {
            wordId: Number(args.itemId),
            depth:
              prev && "depth" in prev
                ? prev.depth
                : defaultDepth(wordById.get(Number(args.itemId))?.valueScore ?? 0),
            ...common,
          };
          if (prev) {
            await db
              .update(schema.wordProgress)
              .set(values)
              .where(eq(schema.wordProgress.wordId, Number(args.itemId)));
          } else {
            await db.insert(schema.wordProgress).values(values);
          }
        } else if (args.kind === "chunk") {
          const values = { chunkId: args.itemId, ...common };
          if (prev) {
            await db
              .update(schema.chunkProgress)
              .set(values)
              .where(eq(schema.chunkProgress.chunkId, args.itemId));
          } else {
            await db.insert(schema.chunkProgress).values(values);
          }
        } else if (args.kind === "pattern") {
          const values = { patternId: args.itemId, ...common };
          if (prev) {
            await db
              .update(schema.patternProgress)
              .set(values)
              .where(eq(schema.patternProgress.patternId, args.itemId));
          } else {
            await db.insert(schema.patternProgress).values(values);
          }
        } else {
          const values = { customId: args.itemId, ...common };
          if (prev) {
            await db
              .update(schema.customProgress)
              .set(values)
              .where(eq(schema.customProgress.customId, args.itemId));
          } else {
            await db.insert(schema.customProgress).values(values);
          }
        }
        // 未学条目 reps 仍为 0、走新词队列，不是到期抽查队列，文案如实区分。
        reflow = unlearned
          ? `已进生词本（${grade === "hard" ? "模糊" : "忘了"}），新词队列优先学它`
          : `已进生词本（${grade === "hard" ? "模糊" : "忘了"}），${Math.round(srs.intervalDays)} 天后抽查`;
      }
      const [quizLog] = await db.insert(schema.reviewLog).values({
        kind: args.kind,
        itemId: args.itemId,
        mode: `quiz:${args.quizType}`,
        grade,
        correct: args.correct ? 1 : 0,
        prevIntervalDays: prev?.intervalDays ?? 0,
        intervalDays: nextInterval,
        prevConfidence: confidenceOf(prev),
        confidence: nextConfidence,
        prevStateJson: JSON.stringify(prev ?? null),
        eventType: "quiz",
        idempotencyKey: args.idempotencyKey ?? null,
        prevDueAt: prev?.dueAt ?? null,
        localDate: args.localDate,
      }).returning({ id: schema.reviewLog.id });
      // P0：答错汇入错误日志；口语说对 / 造句用过点亮主动。
      const tc = await itemTitleCorrect(ctx, args.kind, args.itemId);
      if (!args.correct) {
        await recordError(ctx, {
          kind: args.kind, itemId: args.itemId,
          title: args.errorTitle ?? tc.title,
          correctText: args.errorCorrectText ?? tc.correctText,
          errorType: args.quizType,
          sourceMode: `quiz:${args.quizType}`, localDate: args.localDate,
          wrongText:
            args.errorWrongText ??
            `${ERROR_TYPE_LABELS[args.quizType] ?? args.quizType}答错`,
        });
      }
      // 主动点亮要真产出：口语自评对但没留下任何文本不点亮；
      // 写作自评「还不能」即使句子含目标词也不点亮。
      if (args.correct && args.quizType === "speaking" && args.sentence?.trim()) {
        await markActive(ctx, args.kind, args.itemId, "speaking");
      }
      if (
        args.correct &&
        args.sentence?.trim() &&
        textUsesItem(args.sentence, tc.title)
      ) {
        await markActive(ctx, args.kind, args.itemId, "sentence");
      }
      if (quizLog?.id) await finishUndoJournal(ctx, quizLog.id, args.kind, args.itemId, prev ?? null, undoBefore);
      ctx.invalidateQueries();
      return { ok: true, reflow, duplicate: false };
    },
  }),

  getPracticeSet: defineAction({
    description:
      "专项练习取词（随身听/听写/对对碰共用）：按范围（全部词库/生词本/熟词本/某课程/某课程某单元）取条目，顺序为到期优先→生词本→课程顺序（全部词库时其后按新词队列价值分），含自定义词条与词块；句型只进随身听（听写/对对碰不取槽位句型并在说明中明示）。对对碰自动去重同词与同释义。只取词不写进度，记账走 logQuiz（quizType=listen/dictation/match）。",
    request: z.object({
      mode: z.enum(["listen", "dictation", "match"]),
      count: z.number().int().min(2).max(60).default(10),
      shuffle: z.boolean().default(false),
      localDate,
      tzOffsetMinutes,
      scope: z
        .object({
          kind: z.enum(["all", "newbook", "knownbook", "course"]),
          courseId: z.string().max(80).optional(),
          unitId: z.string().max(120).optional(),
        })
        .optional(),
    }),
    response: z.object({
      scopeNote: z.string(),
      scopeLabel: z.string(),
      totalInScope: z.number(),
      items: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          word: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          meaningsZh: z.string(),
          meaning: z.string(),
          exampleEn: z.string(),
          exampleZh: z.string(),
          cefr: z.string(),
          familiarity: z.string().nullable(),
          due: z.boolean(),
          syllables: z.array(z.string()),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const { words, wordById, chunkById, patternById, phonicsByWordId } =
        await dataset();
      const firstSense = (m: string) => (m.split("|")[0] ?? m).trim();
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes ?? 0);
      const wp = await db.select().from(schema.wordProgress);
      const cp = await db.select().from(schema.chunkProgress);
      const pp = await db.select().from(schema.patternProgress);
      const xp = await db.select().from(schema.customProgress);
      const xi = await db.select().from(schema.customItems);
      const wordProg = new Map(wp.map((r) => [r.wordId, r]));
      const chunkProg = new Map(cp.map((r) => [r.chunkId, r]));
      const patternProg = new Map(pp.map((r) => [r.patternId, r]));
      const customProg = new Map(xp.map((r) => [r.customId, r]));
      const customById = new Map(xi.map((r) => [r.id, r]));

      interface PracticeItem {
        kind: string;
        itemId: string;
        word: string;
        ipaUk: string;
        ipaUs: string;
        meaningsZh: string;
        meaning: string;
        exampleEn: string;
        exampleZh: string;
        cefr: string;
        familiarity: string | null;
        due: boolean;
        syllables: string[];
        tier: number;
        dueMs: number;
        order: number;
      }
      const progOf = (kind: string, itemId: string): AnyProgressRow | undefined =>
        kind === "word"
          ? wordProg.get(Number(itemId))
          : kind === "chunk"
            ? chunkProg.get(itemId)
            : kind === "pattern"
              ? patternProg.get(itemId)
              : customProg.get(itemId);
      const build = (
        kind: string,
        itemId: string,
        order: number,
        meaningOverride?: string | null,
      ): PracticeItem | null => {
        const prog = progOf(kind, itemId);
        const due = isDue(prog, dueBefore);
        const tier = due ? 0 : prog?.familiarity === "new" ? 1 : 2;
        const base = {
          kind,
          itemId,
          familiarity: prog?.familiarity ?? null,
          due,
          tier,
          dueMs: prog?.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER,
          order,
        };
        if (kind === "word") {
          const w = wordById.get(Number(itemId));
          if (!w || !firstSense(w.meaningsZh)) return null;
          const phonics = phonicsByWordId.get(w.id);
          const record = settings.accent === "en-US" ? phonics?.us : phonics?.uk;
          return {
            ...base,
            word: w.word,
            ipaUk: w.ipaUk,
            ipaUs: w.ipaUs,
            meaningsZh: meaningOverride || w.meaningsZh,
            meaning: firstSense(meaningOverride || w.meaningsZh),
            exampleEn: w.example1En,
            exampleZh: w.example1Zh,
            cefr: w.cefr,
            syllables: (record?.syllables ?? []).map((s) => s.text),
          };
        }
        if (kind === "chunk") {
          const c = chunkById.get(itemId);
          if (!c) return null;
          const meanings = displayChunkMeanings(c.meaningsZh);
          if (!firstSense(meanings)) return null;
          return {
            ...base,
            word: c.chunk,
            ipaUk: c.ipaUk,
            ipaUs: c.ipaUs,
            meaningsZh: meaningOverride || meanings,
            meaning: firstSense(meaningOverride || meanings),
            exampleEn: c.example1En,
            exampleZh: c.example1Zh,
            cefr: c.cefr,
            syllables: [],
          };
        }
        if (kind === "pattern") {
          if (args.mode !== "listen") return null;
          const pat = patternById.get(itemId);
          if (!pat) return null;
          const meanings = displayChunkMeanings(pat.meaningsZh);
          if (!firstSense(meanings)) return null;
          return {
            ...base,
            word: pat.pattern,
            ipaUk: "",
            ipaUs: "",
            meaningsZh: meaningOverride || meanings,
            meaning: firstSense(meaningOverride || meanings),
            exampleEn: pat.example1En,
            exampleZh: pat.example1Zh,
            cefr: pat.cefr,
            syllables: [],
          };
        }
        const x = customById.get(itemId);
        // 只有词条型进专项练习：查阅卡/任务/句子/短文/对话的 word
        // 字段是标题或长文本，听写/配对会名实不符。
        if (!x || x.itemType !== "word" || !firstSense(x.meaningsZh)) return null;
        return {
          ...base,
          word: x.word,
          ipaUk: x.ipaUk,
          ipaUs: x.ipaUs,
          meaningsZh: meaningOverride || x.meaningsZh,
          meaning: firstSense(meaningOverride || x.meaningsZh),
          exampleEn: x.exampleEn,
          exampleZh: x.exampleZh,
          cefr: "自定义",
          syllables: [],
        };
      };

      const scope = args.scope;
      let scopeLabel = "全部词库";
      let pool: PracticeItem[] = [];
      let skippedPatterns = 0;
      if (scope?.kind === "course" && scope.courseId) {
        const course = await getCourseRow(ctx, scope.courseId);
        const refs = await courseRefs(ctx, course);
        const inUnit = scope.unitId
          ? refs.filter((r) => r.unitId === scope.unitId)
          : refs;
        scopeLabel =
          scope.unitId && inUnit[0]?.unitTitle
            ? `课程「${course.name}」${inUnit[0].unitTitle}`
            : `课程「${course.name}」`;
        const seen = new Set<string>();
        inUnit.forEach((ref, i) => {
          const key = `${ref.kind}:${ref.itemId}`;
          if (seen.has(key)) return;
          seen.add(key);
          if (ref.kind === "pattern" && args.mode !== "listen") {
            skippedPatterns += 1;
            return;
          }
          const item = build(ref.kind, ref.itemId, i, ref.meaningOverride);
          if (item) pool.push(item);
        });
      } else if (scope?.kind === "newbook" || scope?.kind === "knownbook") {
        const want = scope.kind === "newbook" ? "new" : "known";
        scopeLabel = scope.kind === "newbook" ? "生词本" : "熟词本";
        let order = 0;
        for (const r of wp) {
          if (r.familiarity !== want) continue;
          const item = build("word", String(r.wordId), order++);
          if (item) pool.push(item);
        }
        for (const r of xp) {
          if (r.familiarity !== want) continue;
          const item = build("custom", r.customId, order++);
          if (item) pool.push(item);
        }
        for (const r of cp) {
          if (r.familiarity !== want) continue;
          const item = build("chunk", r.chunkId, order++);
          if (item) pool.push(item);
        }
        if (args.mode === "listen") {
          for (const r of pp) {
            if (r.familiarity !== want) continue;
            const item = build("pattern", r.patternId, order++);
            if (item) pool.push(item);
          }
        } else {
          skippedPatterns = pp.filter((r) => r.familiarity === want).length;
        }
      } else {
        // 全部词库：到期/生词本（含词块句型）打头，其后新词队列顺序，
        // 再补已学词与词块，保证任何阶段都有可练的队列。
        let order = 0;
        const seen = new Set<string>();
        const push = (item: PracticeItem | null) => {
          if (!item) return;
          const key = `${item.kind}:${item.itemId}`;
          if (seen.has(key)) return;
          seen.add(key);
          pool.push(item);
        };
        for (const r of wp) {
          if (isDue(r, dueBefore) || r.familiarity === "new") {
            push(build("word", String(r.wordId), order++));
          }
        }
        for (const r of xp) {
          if (isDue(r, dueBefore) || r.familiarity === "new") {
            push(build("custom", r.customId, order++));
          }
        }
        for (const r of cp) {
          if (isDue(r, dueBefore) || r.familiarity === "new") {
            push(build("chunk", r.chunkId, order++));
          }
        }
        if (args.mode === "listen") {
          for (const r of pp) {
            if (isDue(r, dueBefore) || r.familiarity === "new") {
              push(build("pattern", r.patternId, order++));
            }
          }
        }
        // 热身候选：新词队列与词块（听力含句型）按 4:1 交织进候选池，
        // 否则 400 上限被单词填满、词块永远进不了全部范围专项练习。
        const { chunks: allChunks, patterns: allPatterns } = await dataset();
        const profile = await derivedProfile(ctx);
        const wordCand = newWordCandidates(words, wordProg, profile.startCefr, profile.goalProfile);
        const chunkCand = allChunks.filter((c) => !chunkProg.has(c.id));
        const patternCand = args.mode === "listen"
          ? allPatterns.filter((pat) => !patternProg.has(pat.id))
          : [];
        let wi = 0;
        let ci = 0;
        let pi = 0;
        while (pool.length < 400 && (wi < wordCand.length || ci < chunkCand.length || pi < patternCand.length)) {
          for (let k = 0; k < 4 && wi < wordCand.length && pool.length < 400; k++) {
            const w = wordCand[wi++];
            if (w) push(build("word", String(w.id), order++));
          }
          const c = chunkCand[ci++];
          if (c && pool.length < 400) push(build("chunk", c.id, order++));
          const pat = patternCand[pi++];
          if (pat && pool.length < 400) push(build("pattern", pat.id, order++));
          if (wi >= wordCand.length && ci >= chunkCand.length && pi >= patternCand.length) break;
        }
        if (pool.length < args.count) {
          for (const w of words) {
            push(build("word", String(w.id), order++));
            if (pool.length >= 400) break;
          }
        }
      }

      pool.sort(
        (a, b) =>
          a.tier - b.tier ||
          (a.tier === 0 ? a.dueMs - b.dueMs : 0) ||
          a.order - b.order,
      );
      if (args.mode === "match") {
        // 对对碰一局内同词/同释义只能出现一次，否则配对有双解。
        const seenWord = new Set<string>();
        const seenMeaning = new Set<string>();
        pool = pool.filter((item) => {
          const w = item.word.trim().toLowerCase();
          // 卡面释义去词性前缀展示，去重也按展示文本，否则视觉双解。
          const m = item.meaning
            .replace(/^([a-zA-Z]+\.\s*)+/, "")
            .trim()
            .toLowerCase();
          if (seenWord.has(w) || seenMeaning.has(m)) return false;
          seenWord.add(w);
          seenMeaning.add(m);
          return true;
        });
      }
      const totalInScope = pool.length;
      // 洗牌只在优先层内：到期层恒在生词层前、生词层恒在普通层前，
      // 换一局/换词不把优先级洗掉。
      const picked = (
        args.shuffle
          ? [0, 1, 2].flatMap((tier) => shuffle(pool.filter((i) => i.tier === tier)))
          : pool
      ).slice(0, args.count);
      const modeLabel =
        args.mode === "listen" ? "随身听" : args.mode === "dictation" ? "听写" : "对对碰";
      const scopeNote =
        totalInScope === 0
          ? `${scopeLabel} 里没有可练条目，换个范围`
          : scope?.kind === "course" || scope?.kind === "newbook" || scope?.kind === "knownbook"
            ? `${scopeLabel} · ${totalInScope} 条${skippedPatterns > 0 ? ` · ${skippedPatterns} 条句型不进${modeLabel}` : ""}`
            : `${scopeLabel} · 本轮候选池 ${totalInScope} 条（到期/生词优先）${skippedPatterns > 0 ? ` · ${skippedPatterns} 条句型不进${modeLabel}` : ""}`;
      return {
        scopeNote,
        scopeLabel,
        totalInScope,
        items: picked.map(({ tier: _tier, dueMs: _dueMs, order: _order, ...rest }) => rest),
      };
    },
  }),

  getStats: defineAction({
    description:
      "学习统计：各 CEFR 层进度、状态分布、近 14 天活动（按条目去重，同组再现不重复计）、未来 7 天到期预测（与今日到期同一判定）、各置信档正式抽查通过率（不含首学/同组再现/手动/测验）与诊断记录。",
    request: z.object({ localDate, tzOffsetMinutes }),
    response: z.object({
      perCefr: z.array(
        z.object({
          cefr: z.string(),
          total: z.number(),
          started: z.number(),
          knownOrMastered: z.number(),
        }),
      ),
      statusCounts: z.array(z.object({ status: z.string(), count: z.number() })),
      depthCounts: z.array(z.object({ depth: z.string(), count: z.number() })),
      last14Days: z.array(
        z.object({
          date: z.string(),
          learn: z.number(),
          review: z.number(),
          chunk: z.number(),
          pattern: z.number(),
          quiz: z.number(),
        }),
      ),
      forecast7: z.array(z.object({ date: z.string(), due: z.number() })),
      totals: z.object({
        learnedWords: z.number(),
        knownWords: z.number(),
        masteredWords: z.number(),
        starredWords: z.number(),
        newBookWords: z.number(),
        knownBookWords: z.number(),
        newBookChunks: z.number(),
        knownBookChunks: z.number(),
        chunksStarted: z.number(),
        totalChunks: z.number(),
        chunksKnownOrMastered: z.number(),
        newBookPatterns: z.number(),
        knownBookPatterns: z.number(),
        patternsStarted: z.number(),
        totalPatterns: z.number(),
        collocationPatternsStarted: z.number(),
        totalCollocationPatterns: z.number(),
        grammarPatternsStarted: z.number(),
        totalGrammarPatterns: z.number(),
        patternsKnownOrMastered: z.number(),
        totalReviews: z.number(),
        reviewAccuracy: z.number().nullable(),
        quizAccuracy: z.number().nullable(),
        streak: z.number(),
        // 任务课进度：自定义条目已学/总数 + 任务产出次数（口语/写作拆分）。
        taskLearned: z.number(),
        taskTotal: z.number(),
        taskOutputs: z.number(),
        taskSpeaking: z.number(),
        taskWriting: z.number(),
      }),
      diagnostics: z.array(
        z.object({
          takenLocalDate: z.string(),
          correct: z.number(),
          total: z.number(),
          estimatedKnown: z.number(),
          suggestedStart: z.string(),
        }),
      ),
      checkStats: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          total: z.number(),
          passed: z.number(),
          rate: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { words, wordById, chunkById, patterns, patternById } = await dataset();
      const wp = await db.select().from(schema.wordProgress);
      const cp = (await db.select().from(schema.chunkProgress)).filter((p) =>
        chunkById.has(p.chunkId),
      );
      const pp = (await db.select().from(schema.patternProgress)).filter((p) =>
        patternById.has(p.patternId),
      );
      // 已学口径全应用一份：reps>0 或熟词本。仅收藏/手动标记生词建的
      // reps=0 行不算已开始，避免 CEFR 已开始数与已学单词数对不上账。
      const learnedWp = wp.filter((p) => p.reps > 0 || p.familiarity === "known");
      const perCefr = CEFR_LEVELS.map((cefr) => {
        const total = words.filter((w) => w.cefr === cefr).length;
        let started = 0;
        let knownOrMastered = 0;
        for (const p of learnedWp) {
          if (wordById.get(p.wordId)?.cefr !== cefr) continue;
          started += 1;
          if (p.familiarity === "known") knownOrMastered += 1;
        }
        return { cefr, total, started, knownOrMastered };
      });
      const statusCounts = ["learning", "review", "mastered"].map((status) => ({
        status,
        count: learnedWp.filter((p) => p.status === status).length,
      }));
      const depthCounts = ["D1", "D2", "D3"].map((depth) => ({
        depth,
        count: learnedWp.filter((p) => p.depth === depth).length,
      }));
      const log = await db
        .select()
        .from(schema.reviewLog)
        .orderBy(asc(schema.reviewLog.localDate));
      const last14Days = Array.from({ length: 14 }, (_, i) => {
        const date = shiftDate(args.localDate, i - 13);
        const rows = log.filter(
          (r) =>
            r.localDate === date &&
            r.eventType !== "manual" &&
            r.eventType !== "diagnostic" &&
            r.mode !== "manual" &&
            r.mode !== "diagnostic",
        );
        const distinct = (mode: string) =>
          new Set(rows.filter((r) => r.mode === mode).map((r) => `${r.kind}:${r.itemId}`)).size;
        return {
          date,
          learn: distinct("learn"),
          review: distinct("review"),
          chunk: distinct("chunk"),
          pattern: distinct("pattern"),
          quiz: rows.filter((r) => r.mode.startsWith("quiz")).length,
        };
      });
      const tz = args.tzOffsetMinutes ?? 0;
      const localDateOf = (d: Date) =>
        new Date(d.getTime() - tz * 60000).toISOString().slice(0, 10);
      const cupStats = await dueCustomProgress(ctx);
      const forecast7 = Array.from({ length: 7 }, (_, i) => {
        const date = shiftDate(args.localDate, i);
        const countDue = (p: AnyProgressRow) => {
          if (!isScheduled(p) || !p.dueAt) return false;
          const dueLocalDate = localDateOf(p.dueAt);
          // Today bucket = overdue + due today, exactly the home due
          // count (same isScheduled + day boundary definition).
          return i === 0 ? dueLocalDate <= date : dueLocalDate === date;
        };
        return {
          date,
          due:
            wp.filter(countDue).length +
            cp.filter(countDue).length +
            pp.filter(countDue).length +
            cupStats.filter(countDue).length,
        };
      });
      const quizRows = log.filter((r) => r.mode.startsWith("quiz"));
      const accuracy = (rows: typeof log) =>
        rows.length
          ? Math.round((rows.filter((r) => r.correct === 1).length / rows.length) * 1000) / 1000
          : null;
      const checkRows = formalCheckRows(log, tz);
      const bucket = (key: string, label: string, rows: typeof checkRows) => ({
        key,
        label,
        total: rows.length,
        passed: rows.filter((r) => r.grade === "good" || r.grade === "easy").length,
        rate: rows.length
          ? Math.round(
              (rows.filter((r) => r.grade === "good" || r.grade === "easy").length /
                rows.length) *
                1000,
            ) / 1000
          : null,
      });
      const checkStats = [
        bucket("low", "低置信抽查（忘了 · 1–3 天）", checkRows.filter((r) => r.prevConfidence === "low")),
        bucket("midLow", "中低置信抽查（模糊/手动生词 · 3–5 天）", checkRows.filter((r) => r.prevConfidence === "midLow")),
        bucket("midHigh", "中高置信抽查（记得 · 30 天起）", checkRows.filter((r) => r.prevConfidence === "midHigh")),
        bucket(
          "known30",
          "其中：熟词本 30 天抽查",
          checkRows.filter((r) => r.prevConfidence === "midHigh" && r.prevIntervalDays === 30),
        ),
        bucket("high", "高置信抽查（秒懂 · 60 天起）", checkRows.filter((r) => r.prevConfidence === "high")),
      ];
      const diagnostics = await db
        .select()
        .from(schema.diagnosticResults)
        .orderBy(desc(schema.diagnosticResults.id))
        .limit(10);
      const customRows = await db.select().from(schema.customItems);
      const customProg = await db.select().from(schema.customProgress);
      const taskDoneRows = (await db.select().from(schema.taskOutputs))
        .filter((r) => r.status === "done");
      return {
        perCefr,
        statusCounts,
        depthCounts,
        last14Days,
        forecast7,
        totals: {
          learnedWords: wp.filter((p) => p.reps > 0 || p.familiarity === "known").length,
          knownWords: wp.filter((p) => p.familiarity === "known").length,
          masteredWords: wp.filter((p) => p.familiarity === "known" && p.status === "mastered").length,
          starredWords: wp.filter((p) => p.starred !== 0).length,
          newBookWords: wp.filter((p) => p.familiarity === "new").length,
          knownBookWords: wp.filter((p) => p.familiarity === "known").length,
          newBookChunks: cp.filter((p) => p.familiarity === "new").length,
          knownBookChunks: cp.filter((p) => p.familiarity === "known").length,
          chunksStarted: cp.filter((p) => p.reps > 0 || p.familiarity === "known").length,
          totalChunks: chunkById.size,
          chunksKnownOrMastered: cp.filter((p) => p.familiarity === "known").length,
          newBookPatterns: pp.filter((p) => p.familiarity === "new").length,
          knownBookPatterns: pp.filter((p) => p.familiarity === "known").length,
          patternsStarted: pp.filter((p) => p.reps > 0 || p.familiarity === "known").length,
          totalPatterns: patternById.size,
          collocationPatternsStarted: pp.filter(
            (p) =>
              patternById.get(p.patternId)?.group === "搭配句型" &&
              (p.reps > 0 || p.familiarity === "known"),
          ).length,
          totalCollocationPatterns: patterns.filter((pat) => pat.group === "搭配句型").length,
          grammarPatternsStarted: pp.filter(
            (p) =>
              patternById.get(p.patternId)?.group === "语法句型" &&
              (p.reps > 0 || p.familiarity === "known"),
          ).length,
          totalGrammarPatterns: patterns.filter((pat) => pat.group === "语法句型").length,
          patternsKnownOrMastered: pp.filter((p) => p.familiarity === "known").length,
          // totalReviews/reviewAccuracy now mean formal checks and their
          // pass rate （记得/秒懂占比）, matching the checkStats口径.
          totalReviews: checkRows.length,
          reviewAccuracy: checkRows.length
            ? Math.round(
                (checkRows.filter((r) => r.grade === "good" || r.grade === "easy").length /
                  checkRows.length) *
                  1000,
              ) / 1000
            : null,
          quizAccuracy: accuracy(quizRows),
          streak: streakFrom(
            new Set(
              log
                .filter((r) => r.mode !== "manual" && r.mode !== "diagnostic")
                .map((r) => r.localDate),
            ),
            args.localDate,
          ),
          taskLearned: customProg.filter(
            (p) => p.reps > 0 || p.familiarity === "known",
          ).length,
          taskTotal: customRows.length,
          taskOutputs: taskDoneRows.length,
          taskSpeaking: taskDoneRows.filter((r) => r.taskType === "speaking").length,
          taskWriting: taskDoneRows.filter((r) => r.taskType === "writing").length,
        },
        checkStats,
        diagnostics: diagnostics.map((d) => ({
          takenLocalDate: d.takenLocalDate,
          correct: d.correct,
          total: d.total,
          estimatedKnown: d.estimatedKnown,
          suggestedStart: d.suggestedStart,
        })),
      };
    },
  }),


  undoGrade: defineAction({
    description:
      "撤销一次评分：仅限该条目最新一条评分（词/词块/句型/自定义），按评分前快照恢复进度并回滚错误日志、主动标记、造句与任务产出副作用，删除这条学习日志。",
    request: z.object({ logId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.reviewLog)
        .where(eq(schema.reviewLog.id, args.logId));
      const log = rows[0];
      if (!log || log.prevStateJson == null) throw new Error("这条评分无法撤销");
      if (!["word", "chunk", "pattern", "custom"].includes(log.kind)) {
        throw new Error("这条记录不是可撤销的评分");
      }
      const later = await db.select({ id: schema.reviewLog.id }).from(schema.reviewLog)
        .where(and(eq(schema.reviewLog.kind, log.kind), eq(schema.reviewLog.itemId, log.itemId), gt(schema.reviewLog.id, log.id)))
        .limit(1);
      if (later.length > 0) throw new Error("只能撤销该条目最新一次评分");
      const parsed = JSON.parse(log.prevStateJson) as Record<string, unknown> | null;
      const journal = parsed && parsed.__undoV === 2 ? parsed : null;
      const prev = (journal ? (journal.progress as Record<string, unknown> | null) : parsed) ?? null;
      const side = journal ? (journal.side as Record<string, unknown>) : null;
      const revive = (v: unknown) =>
        typeof v === "string" || typeof v === "number" ? new Date(v) : null;
      if (log.kind === "word") {
        const wordId = Number(log.itemId);
        await db
          .delete(schema.wordProgress)
          .where(eq(schema.wordProgress.wordId, wordId));
        if (prev) {
          await db.insert(schema.wordProgress).values({
            wordId,
            status: prev.status as "learning" | "review" | "mastered" | "known",
            depth: prev.depth as "D1" | "D2" | "D3",
            ease: prev.ease as number,
            intervalDays: prev.intervalDays as number,
            reps: prev.reps as number,
            lapses: prev.lapses as number,
            correctCount: prev.correctCount as number,
            wrongCount: prev.wrongCount as number,
            starred: prev.starred as number,
            familiarity: (prev.familiarity as "new" | "known" | null) ?? null,
            confidence: (prev.confidence as Confidence | null) ?? null,
            dueAt: revive(prev.dueAt),
            scheduleVersion: (prev.scheduleVersion as number) ?? 0,
            firstLearnedAt: revive(prev.firstLearnedAt),
            lastReviewedAt: revive(prev.lastReviewedAt),
            updatedAt: revive(prev.updatedAt) ?? new Date(),
          });
        }
      } else if (log.kind === "pattern") {
        await db
          .delete(schema.patternProgress)
          .where(eq(schema.patternProgress.patternId, log.itemId));
        if (prev) {
          await db.insert(schema.patternProgress).values({
            patternId: log.itemId,
            status: prev.status as "learning" | "review" | "mastered" | "known",
            ease: prev.ease as number,
            intervalDays: prev.intervalDays as number,
            reps: prev.reps as number,
            lapses: prev.lapses as number,
            correctCount: prev.correctCount as number,
            wrongCount: prev.wrongCount as number,
            starred: prev.starred as number,
            familiarity: (prev.familiarity as "new" | "known" | null) ?? null,
            confidence: (prev.confidence as Confidence | null) ?? null,
            dueAt: revive(prev.dueAt),
            scheduleVersion: (prev.scheduleVersion as number) ?? 0,
            firstLearnedAt: revive(prev.firstLearnedAt),
            lastReviewedAt: revive(prev.lastReviewedAt),
            updatedAt: revive(prev.updatedAt) ?? new Date(),
          });
        }
      } else if (log.kind === "custom") {
        await db
          .delete(schema.customProgress)
          .where(eq(schema.customProgress.customId, log.itemId));
        if (prev) {
          await db.insert(schema.customProgress).values({
            customId: log.itemId,
            status: prev.status as "learning" | "review" | "mastered" | "known",
            ease: prev.ease as number,
            intervalDays: prev.intervalDays as number,
            reps: prev.reps as number,
            lapses: prev.lapses as number,
            correctCount: prev.correctCount as number,
            wrongCount: prev.wrongCount as number,
            starred: prev.starred as number,
            familiarity: (prev.familiarity as "new" | "known" | null) ?? null,
            confidence: (prev.confidence as Confidence | null) ?? null,
            dueAt: revive(prev.dueAt),
            scheduleVersion: (prev.scheduleVersion as number) ?? 0,
            firstLearnedAt: revive(prev.firstLearnedAt),
            lastReviewedAt: revive(prev.lastReviewedAt),
            updatedAt: revive(prev.updatedAt) ?? new Date(),
          });
        }
      } else if (log.kind === "chunk") {
        await db
          .delete(schema.chunkProgress)
          .where(eq(schema.chunkProgress.chunkId, log.itemId));
        if (prev) {
          await db.insert(schema.chunkProgress).values({
            chunkId: log.itemId,
            status: prev.status as "learning" | "review" | "mastered" | "known",
            ease: prev.ease as number,
            intervalDays: prev.intervalDays as number,
            reps: prev.reps as number,
            lapses: prev.lapses as number,
            correctCount: prev.correctCount as number,
            wrongCount: prev.wrongCount as number,
            starred: prev.starred as number,
            familiarity: (prev.familiarity as "new" | "known" | null) ?? null,
            confidence: (prev.confidence as Confidence | null) ?? null,
            dueAt: revive(prev.dueAt),
            scheduleVersion: (prev.scheduleVersion as number) ?? 0,
            firstLearnedAt: revive(prev.firstLearnedAt),
            lastReviewedAt: revive(prev.lastReviewedAt),
            updatedAt: revive(prev.updatedAt) ?? new Date(),
          });
        }
      }
      // 副作用回滚（v2 日记）：错误日志/主动标记/造句/任务产出+草稿。
      if (side) {
        const reviveDate = (v: unknown) => typeof v === "string" || typeof v === "number" ? new Date(v) : new Date();
        for (const ch of (side.errorChanges as { id: number; prev: Record<string, unknown> | null }[]) ?? []) {
          if (!ch.prev) {
            await db.delete(schema.errorLog).where(eq(schema.errorLog.id, ch.id));
          } else {
            const e = ch.prev;
            await db.update(schema.errorLog).set({
              title: e.title as string, wrongText: e.wrongText as string,
              correctText: e.correctText as string, errorType: e.errorType as string,
              layer: e.layer as "A" | "B" | "C", sourceMode: e.sourceMode as string,
              localDate: e.localDate as string, stage: e.stage as number,
              dueDate: e.dueDate as string, resolved: e.resolved as number,
              hitCount: e.hitCount as number, updatedAt: reviveDate(e.updatedAt),
            }).where(eq(schema.errorLog.id, ch.id));
          }
        }
        for (const ch of (side.activeChanges as { kind: GradeKind; itemId: string; prev: Record<string, unknown> | null }[]) ?? []) {
          await db.delete(schema.activeMarks)
            .where(and(eq(schema.activeMarks.kind, ch.kind), eq(schema.activeMarks.itemId, ch.itemId)));
          if (ch.prev) {
            await db.insert(schema.activeMarks).values({
              kind: ch.kind, itemId: ch.itemId, source: ch.prev.source as string,
              useCount: ch.prev.useCount as number,
              firstAt: reviveDate(ch.prev.firstAt), lastAt: reviveDate(ch.prev.lastAt),
            });
          }
        }
        if (side.sentenceChanged) {
          await db.delete(schema.userSentences)
            .where(and(eq(schema.userSentences.kind, log.kind as GradeKind), eq(schema.userSentences.itemId, log.itemId)));
          const sp = side.sentencePrev as Record<string, unknown> | null;
          if (sp) {
            await db.insert(schema.userSentences).values({
              kind: log.kind as GradeKind, itemId: log.itemId,
              sentence: sp.sentence as string, updatedAt: reviveDate(sp.updatedAt),
            });
          }
        }
        for (const id of (side.doneIds as number[]) ?? []) {
          await db.delete(schema.taskOutputs).where(eq(schema.taskOutputs.id, id));
        }
        for (const d of (side.draftPrev as Record<string, unknown>[]) ?? []) {
          const exists = await db.select({ id: schema.taskOutputs.id }).from(schema.taskOutputs)
            .where(eq(schema.taskOutputs.id, d.id as number));
          if (exists.length === 0) {
            await db.insert(schema.taskOutputs).values({
              id: d.id as number, itemId: d.itemId as string,
              taskType: d.taskType as never, status: "draft",
              text: d.text as string, words: d.words as number,
              sentences: d.sentences as number, seconds: d.seconds as number,
              checklistJson: d.checklistJson as string, localDate: d.localDate as string,
              createdAt: reviveDate(d.createdAt), updatedAt: reviveDate(d.updatedAt),
            });
          }
        }
      }
      await db.delete(schema.reviewLog).where(eq(schema.reviewLog.id, args.logId));
      // 旧格式日志无日记：任务结算撤销兜底删同条目同日最近产出。
      if (!side && log.kind === "custom") {
        const outs = await db
          .select()
          .from(schema.taskOutputs)
          .where(and(
            eq(schema.taskOutputs.itemId, log.itemId),
            eq(schema.taskOutputs.status, "done"),
            eq(schema.taskOutputs.localDate, log.localDate),
          ))
          .orderBy(desc(schema.taskOutputs.id))
          .limit(1);
        if (outs[0]) {
          await db.delete(schema.taskOutputs).where(eq(schema.taskOutputs.id, outs[0].id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getCourse: defineAction({
    description:
      "弹性 180 天计划与知识专栏状态：计划起始日（可空、不锁天）与已进行天数、拼读 13 课/句法 30 项已看/已练状态、近 14 天每日正式抽查通过数（模糊不算通过，不含首学/同组再现/测验，与统计页同口径）与到期/逾期积压（周复盘红黄绿建议）、已学词/词块/句型累计（对照阶段目标约 1900/460/310）。",
    request: z.object({ localDate, tzOffsetMinutes }),
    response: z.object({
      startedLocalDate: z.string().nullable(),
      currentDay: z.number().nullable(),
      recentDaily: z.array(
        z.object({
          localDate: z.string(),
          answered: z.number(),
          correct: z.number(),
        }),
      ),
      dueTotal: z.number(),
      overdueTotal: z.number(),
      learnedWords: z.number(),
      chunksStarted: z.number(),
      patternsStarted: z.number(),
      modules: z.array(
        z.object({
          moduleId: z.string(),
          // unseen | seen | practiced.
          status: z.string(),
          practicedLocalDate: z.string().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const stateRows = await db
        .select()
        .from(schema.courseState)
        .where(eq(schema.courseState.id, 1));
      const startedLocalDate = stateRows[0]?.startedLocalDate ?? null;
      let currentDay: number | null = null;
      if (startedLocalDate) {
        const start = new Date(`${startedLocalDate}T00:00:00Z`).getTime();
        const today = new Date(`${args.localDate}T00:00:00Z`).getTime();
        const diff = Math.floor((today - start) / 86400000) + 1;
        currentDay = Math.max(1, diff);
      }
      // Weekly review口径 = stats口径: formal checks only, passing =
      // 记得/秒懂 (模糊 does not pass); first learning, same-session
      // requeues, quizzes, manual marks and diagnostics never mix in.
      const logRows = await db.select().from(schema.reviewLog);
      const checks = formalCheckRows(logRows, args.tzOffsetMinutes ?? 0);
      const recentDaily = Array.from({ length: 14 }, (_, i) => {
        const date = shiftDate(args.localDate, i - 13);
        const rows = checks.filter((r) => r.localDate === date);
        return {
          localDate: date,
          answered: rows.length,
          correct: rows.filter((r) => r.grade === "good" || r.grade === "easy").length,
        };
      });
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const { chunkById, patternById } = await dataset();
      const wp = await db.select().from(schema.wordProgress);
      const cp = (await db.select().from(schema.chunkProgress)).filter((p) =>
        chunkById.has(p.chunkId),
      );
      const pp = (await db.select().from(schema.patternProgress)).filter((p) =>
        patternById.has(p.patternId),
      );
      const cupCourse = await dueCustomProgress(ctx);
      return {
        startedLocalDate,
        currentDay,
        recentDaily,
        dueTotal:
          wp.filter((p) => isDue(p, dueBefore)).length +
          cp.filter((p) => isDue(p, dueBefore)).length +
          pp.filter((p) => isDue(p, dueBefore)).length +
          cupCourse.filter((p) => isDue(p, dueBefore)).length,
        overdueTotal: (() => {
          const todayStart = dayStartUtc(args.localDate, args.tzOffsetMinutes ?? 0);
          const overdue = (p: AnyProgressRow) =>
            isScheduled(p) && p.dueAt != null && p.dueAt < todayStart;
          return (
            wp.filter(overdue).length +
            cp.filter(overdue).length +
            pp.filter(overdue).length +
            cupCourse.filter(overdue).length
          );
        })(),
        learnedWords: wp.filter(
          (p) => p.reps > 0 || p.familiarity === "known",
        ).length,
        chunksStarted: cp.filter(
          (p) => p.reps > 0 || p.familiarity === "known",
        ).length,
        patternsStarted: pp.filter(
          (p) => p.reps > 0 || p.familiarity === "known",
        ).length,
        modules: (await db.select().from(schema.moduleProgress))
          .filter((r) => r.moduleId !== "phonics-14")
          .map((r) => ({
          moduleId: r.moduleId,
          // Migration 0013 normalized legacy values
          // (completed->practiced, skipped/partial->seen).
          status:
            r.status === "practiced"
              ? "practiced"
              : r.status === "seen"
                ? "seen"
                : "unseen",
          practicedLocalDate: r.completedLocalDate,
        })),
      };
    },
  }),

  startCourse: defineAction({
    description:
      "记录弹性 180 天参考计划起始日（已有则保持原起始日；不锁课时、不催补课，只作节奏参考）。",
    request: z.object({ localDate }),
    response: z.object({
      startedLocalDate: z.string(),
      alreadyStarted: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.courseState)
        .where(eq(schema.courseState.id, 1));
      if (existing[0]) {
        return {
          startedLocalDate: existing[0].startedLocalDate,
          alreadyStarted: true,
        };
      }
      await db.insert(schema.courseState).values({
        id: 1,
        startedLocalDate: args.localDate,
      });
      ctx.invalidateQueries();
      return { startedLocalDate: args.localDate, alreadyStarted: false };
    },
  }),

  setModuleProgress: defineAction({
    description:
      "记录知识专栏一课（拼读 phonics-1..13 / 句法 grammar-1..30）的轻量状态：seen=打开看过，practiced=练过（朗读词表或启动练习时自动记录）；只升级不降级，任意顺序，不影响单词/词块/句型进度。",
    request: z.object({
      moduleId: z
        .string()
        .regex(/^(phonics-([1-9]|1[0-3])|grammar-([1-9]|[12][0-9]|30))$/),
      event: z.enum(["seen", "practiced"]),
      localDate,
    }),
    response: z.object({
      moduleId: z.string(),
      status: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.moduleProgress)
        .where(eq(schema.moduleProgress.moduleId, args.moduleId));
      const prev = existing[0];
      // Only upgrade: practiced never falls back to seen.
      const status =
        prev?.status === "practiced" || args.event === "practiced"
          ? "practiced"
          : "seen";
      const completedLocalDate =
        status === "practiced"
          ? (prev?.completedLocalDate ?? args.localDate)
          : (prev?.completedLocalDate ?? null);
      if (prev) {
        if (prev.status !== status) {
          await db
            .update(schema.moduleProgress)
            .set({ status, completedLocalDate, updatedAt: new Date() })
            .where(eq(schema.moduleProgress.moduleId, args.moduleId));
        }
      } else {
        await db.insert(schema.moduleProgress).values({
          moduleId: args.moduleId,
          status,
          completedLocalDate,
        });
      }
      ctx.invalidateQueries();
      return { moduleId: args.moduleId, status };
    },
  }),

  resetPlanStart: defineAction({
    description:
      "重置弹性 180 天参考计划的起始日记录（只清起始日，知识专栏已看/已练状态与全部学习进度保留）。",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.courseState);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getLegacySchedulePreview: defineAction({
    description:
      "预览旧排期（新模型前的间隔/置信度）对齐新模型的影响：总条数、按单词/词块/句型拆分、抽查日提前/延后/不变/立即到期条数、换本条数与示例。只预览，不改任何数据。",
    request: z.object({ localDate, tzOffsetMinutes }),
    response: z.object({
      total: z.number(),
      words: z.number(),
      chunks: z.number(),
      patterns: z.number(),
      earlier: z.number(),
      later: z.number(),
      same: z.number(),
      immediateDue: z.number(),
      bookMoves: z.number(),
      samples: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          title: z.string(),
          confidence: z.string(),
          familiarity: z.string().nullable(),
          alignedFamiliarity: z.string().nullable(),
          currentIntervalDays: z.number(),
          currentDueAt: z.string(),
          alignedIntervalDays: z.number(),
          alignedDueAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const plan = await legacyAlignmentPlan(ctx);
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const count = (kind: string) => plan.filter((e) => e.kind === kind).length;
      return {
        total: plan.length,
        words: count("word"),
        chunks: count("chunk"),
        patterns: count("pattern"),
        earlier: plan.filter(
          (e) => e.row.dueAt && e.alignedDueAt < e.row.dueAt,
        ).length,
        later: plan.filter(
          (e) => e.row.dueAt && e.alignedDueAt > e.row.dueAt,
        ).length,
        same: plan.filter(
          (e) =>
            e.row.dueAt && e.alignedDueAt.getTime() === e.row.dueAt.getTime(),
        ).length,
        immediateDue: plan.filter((e) => e.alignedDueAt < dueBefore).length,
        bookMoves: plan.filter(
          (e) => e.alignedFamiliarity !== (e.row.familiarity ?? null),
        ).length,
        samples: plan.slice(0, 8).map((e) => ({
          kind: e.kind,
          itemId: e.itemId,
          title: e.title,
          confidence: e.confidence,
          familiarity: e.row.familiarity ?? null,
          alignedFamiliarity: e.alignedFamiliarity,
          currentIntervalDays: e.row.intervalDays,
          currentDueAt: (e.row.dueAt as Date).toISOString(),
          alignedIntervalDays: e.alignedIntervalDays,
          alignedDueAt: e.alignedDueAt.toISOString(),
        })),
      };
    },
  }),

  alignLegacySchedules: defineAction({
    description:
      "用户确认后一次性把旧排期对齐新模型：保留原决策日，只把间隔换算为当前置信档标准间隔；每条写手动日志保存对齐前快照，可整批撤销。confirm 必须为 true。",
    request: z.object({ localDate, confirm: z.literal(true) }),
    response: z.object({
      aligned: z.number(),
      batchId: z.string(),
      logIds: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const plan = await legacyAlignmentPlan(ctx);
      const now = new Date();
      const batchId = `legacy-${now.getTime()}`;
      const logIds: number[] = [];
      for (const e of plan) {
        const common = {
          status:
            e.confidence === "high"
              ? ("mastered" as const)
              : e.confidence === "low"
                ? ("learning" as const)
                : ("review" as const),
          intervalDays: e.alignedIntervalDays,
          starred: e.row.starred,
          familiarity: e.alignedFamiliarity,
          confidence: e.alignedFamiliarity ? e.confidence : null,
          dueAt: e.alignedDueAt,
          scheduleVersion: 1,
          updatedAt: now,
        };
        if (e.kind === "word") {
          await db
            .update(schema.wordProgress)
            .set(common)
            .where(eq(schema.wordProgress.wordId, Number(e.itemId)));
        } else if (e.kind === "chunk") {
          await db
            .update(schema.chunkProgress)
            .set(common)
            .where(eq(schema.chunkProgress.chunkId, e.itemId));
        } else {
          await db
            .update(schema.patternProgress)
            .set(common)
            .where(eq(schema.patternProgress.patternId, e.itemId));
        }
        const [log] = await db
          .insert(schema.reviewLog)
          .values({
            kind: e.kind,
            itemId: e.itemId,
            mode: "manual",
            grade: `align-legacy:${batchId}`,
            correct:
              e.confidence === "midHigh" || e.confidence === "high" ? 1 : 0,
            prevIntervalDays: e.row.intervalDays,
            intervalDays: e.alignedIntervalDays,
            prevConfidence: e.row.confidence ?? null,
            confidence: common.confidence,
            prevStateJson: JSON.stringify(e.row),
            eventType: "manual",
            prevDueAt: e.row.dueAt,
            localDate: args.localDate,
          })
          .returning({ id: schema.reviewLog.id });
        if (log) logIds.push(log.id);
      }
      ctx.invalidateQueries();
      return { aligned: plan.length, batchId, logIds };
    },
  }),

  undoLegacyAlignment: defineAction({
    description:
      "整批撤销一次旧排期对齐：按对齐日志的快照逐条恢复；对齐后已被重新评分/流转的条目跳过不覆盖，并报告跳过条数。",
    request: z.object({
      logIds: z.array(z.number().int().positive()).max(5000),
    }),
    response: z.object({ restored: z.number(), skipped: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let restored = 0;
      let skipped = 0;
      for (const logId of args.logIds) {
        const rows = await db
          .select()
          .from(schema.reviewLog)
          .where(eq(schema.reviewLog.id, logId));
        const log = rows[0];
        if (!log || !log.grade.startsWith("align-legacy:")) {
          skipped += 1;
          continue;
        }
        const later = await db
          .select({ id: schema.reviewLog.id })
          .from(schema.reviewLog)
          .where(
            and(
              eq(schema.reviewLog.kind, log.kind),
              eq(schema.reviewLog.itemId, log.itemId),
              gt(schema.reviewLog.id, log.id),
            ),
          );
        if (later.length > 0 || !log.prevStateJson) {
          skipped += 1;
          continue;
        }
        let prev: Record<string, unknown> | null = null;
        try {
          prev = JSON.parse(log.prevStateJson) as Record<string, unknown> | null;
        } catch {
          prev = null;
        }
        if (!prev) {
          skipped += 1;
          continue;
        }
        const revive = (v: unknown) =>
          typeof v === "string" ? new Date(v) : null;
        const common = {
          status: prev.status as "learning" | "review" | "mastered" | "known",
          ease: prev.ease as number,
          intervalDays: prev.intervalDays as number,
          reps: prev.reps as number,
          lapses: prev.lapses as number,
          correctCount: prev.correctCount as number,
          wrongCount: prev.wrongCount as number,
          starred: prev.starred as number,
          familiarity: (prev.familiarity as "new" | "known" | null) ?? null,
          confidence: (prev.confidence as Confidence | null) ?? null,
          dueAt: revive(prev.dueAt),
          scheduleVersion: (prev.scheduleVersion as number) ?? 0,
          firstLearnedAt: revive(prev.firstLearnedAt),
          lastReviewedAt: revive(prev.lastReviewedAt),
          updatedAt: revive(prev.updatedAt) ?? new Date(),
        };
        if (log.kind === "word") {
          await db
            .update(schema.wordProgress)
            .set({
              ...common,
              depth: (prev.depth as "D1" | "D2" | "D3") ?? "D2",
            })
            .where(eq(schema.wordProgress.wordId, Number(log.itemId)));
        } else if (log.kind === "chunk") {
          await db
            .update(schema.chunkProgress)
            .set(common)
            .where(eq(schema.chunkProgress.chunkId, log.itemId));
        } else if (log.kind === "pattern") {
          await db
            .update(schema.patternProgress)
            .set(common)
            .where(eq(schema.patternProgress.patternId, log.itemId));
        } else {
          skipped += 1;
          continue;
        }
        await db.delete(schema.reviewLog).where(eq(schema.reviewLog.id, log.id));
        restored += 1;
      }
      ctx.invalidateQueries();
      return { restored, skipped };
    },
  }),


  getGovernancePreview: defineAction({
    description: "治理清单预览（只读）：孤儿自定义条目（无课程引用，分可删=无任何进度/标记、保留=有进度并标注来源）、同名话题/场景卡待合并组、已删课程的导入批次、过期备份快照、重复课程引用与分类轴矛盾，逐类计数并列样本；清理前先看这里。",
    request: z.object({ localDate }),
    response: z.object({
      orphanItems: z.object({ count: z.number(), withProgress: z.number(), deletable: z.number(), retained: z.number(), sample: z.array(z.object({ id: z.string(), title: z.string(), itemType: z.string(), hasProgress: z.boolean(), sourceLabel: z.string() })) }),
      sameNameCards: z.object({ count: z.number(), sample: z.array(z.string()) }),
      deletedBatches: z.object({ count: z.number(), sample: z.array(z.string()) }),
      expiredSnapshots: z.object({ count: z.number(), sample: z.array(z.object({ id: z.string(), label: z.string(), createdAt: z.string() })) }),
      duplicateRefs: z.number(),
      classificationFixes: z.object({ count: z.number(), sample: z.array(z.string()) }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [items, refs, courses, batches, snapshots, orphanInfos] = await Promise.all([
        db.select().from(schema.customItems), db.select().from(schema.courseItems),
        db.select().from(schema.courses), db.select().from(schema.importBatches),
        db.select().from(schema.backupSnapshots).orderBy(desc(schema.backupSnapshots.createdAt)),
        listOrphans(ctx),
      ]);
      const sameNameGroups = findSameNameGroups(items, refs, courses);
      const courseIds = new Set(courses.map((c) => c.id));
      const deletedBatches = batches.filter((b) => !courseIds.has(b.courseId));
      const cutoff = new Date(`${args.localDate}T00:00:00Z`).getTime() - 30 * 86400000;
      const latestLive = snapshots.find((x) => x.undone === 0);
      const expired = snapshots.filter((x) => x.undone !== 0 || (x.id !== latestLive?.id && x.createdAt.getTime() < cutoff));
      const refKeys = new Map<string, number>();
      for (const r of refs) refKeys.set(`${r.courseId}:${r.kind}:${r.itemId}`, (refKeys.get(`${r.courseId}:${r.kind}:${r.itemId}`) ?? 0) + 1);
      const duplicateRefs = [...refKeys.values()].reduce((a, n) => a + Math.max(0, n - 1), 0);
      const fixes: string[] = [];
      for (const c of courses) {
        const rec = reconcileCourseClassification(c);
        if (rec.reasons.length) fixes.push(`课程「${c.name}」：${rec.reasons.join("；")}`);
      }
      for (const i of items) {
        const rec = reconcileItemClassification(i);
        if (rec.reasons.length) fixes.push(`条目「${i.word}」：${rec.reasons.join("；")}`);
      }
      return {
        orphanItems: {
          count: orphanInfos.length,
          withProgress: orphanInfos.filter((o) => o.hasProgress).length,
          deletable: orphanInfos.filter((o) => !o.hasProgress).length,
          retained: orphanInfos.filter((o) => o.hasProgress).length,
          sample: orphanInfos.slice(0, 50).map((o) => ({ id: o.item.id, title: o.item.word, itemType: o.item.itemType, hasProgress: o.hasProgress, sourceLabel: o.sourceLabel })),
        },
        sameNameCards: {
          count: sameNameGroups.length,
          sample: sameNameGroups.slice(0, 20).map((g) => g.title),
        },
        deletedBatches: { count: deletedBatches.length, sample: deletedBatches.slice(0, 20).map((b) => b.id) },
        expiredSnapshots: {
          count: expired.length,
          sample: expired.slice(0, 20).map((x) => ({ id: x.id, label: x.label, createdAt: x.createdAt.toISOString() })),
        },
        duplicateRefs,
        classificationFixes: { count: fixes.length, sample: fixes.slice(0, 50) },
      };
    },
  }),

  applyGovernanceCleanup: defineAction({
    description: "执行治理清理（先存全量快照可整批撤销）：按所选类别删无任何进度/标记的孤儿条目（有进度的孤儿保留并标注来源旧课，绝不连进度删）、已删课程批次、过期快照、重复引用，或校正分类轴；不选的类别不动。",
    request: z.object({
      localDate,
      categories: z.array(z.enum(["orphans", "deletedBatches", "expiredSnapshots", "duplicateRefs", "classification"])).min(1).max(5),
    }),
    response: z.object({
      snapshotId: z.string(), orphans: z.number(), orphansRetained: z.number(), deletedBatches: z.number(),
      expiredSnapshots: z.number(), duplicateRefs: z.number(), classification: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { payload } = await collectBackup(ctx, args.localDate);
      const snapshotId = `snap-gov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await db.insert(schema.backupSnapshots).values({
        id: snapshotId, label: `治理清理前快照 ${args.localDate}`,
        payloadJson: JSON.stringify(payload), undone: 0, createdAt: new Date(),
      });
      const result = { snapshotId, orphans: 0, orphansRetained: 0, deletedBatches: 0, expiredSnapshots: 0, duplicateRefs: 0, classification: 0 };
      const cats = new Set(args.categories);
      if (cats.has("orphans")) {
        // 定版口径：无任何进度/标记才删；有进度的保留并标注来源旧课。
        for (const orphan of await listOrphans(ctx)) {
          if (orphan.hasProgress) {
            result.orphansRetained += 1;
            if (!orphan.item.meaningsZh.startsWith("【保留条目")) {
              await db.update(schema.customItems).set({
                meaningsZh: `【保留条目 · ${orphan.sourceLabel} · 有学习进度未删】${orphan.item.meaningsZh}`,
              }).where(eq(schema.customItems.id, orphan.item.id));
            }
            continue;
          }
          await db.delete(schema.customProgress).where(eq(schema.customProgress.customId, orphan.item.id));
          await db.delete(schema.taskOutputs).where(eq(schema.taskOutputs.itemId, orphan.item.id));
          await db.delete(schema.customItems).where(eq(schema.customItems.id, orphan.item.id));
          result.orphans += 1;
        }
      }
      if (cats.has("deletedBatches")) {
        const courseIds = new Set((await db.select({ id: schema.courses.id }).from(schema.courses)).map((c) => c.id));
        const dead = (await db.select().from(schema.importBatches)).filter((b) => !courseIds.has(b.courseId));
        for (const b of dead) await db.delete(schema.importBatches).where(eq(schema.importBatches.id, b.id));
        result.deletedBatches = dead.length;
      }
      if (cats.has("expiredSnapshots")) {
        const snapshots = await db.select().from(schema.backupSnapshots).orderBy(desc(schema.backupSnapshots.createdAt));
        const cutoff = new Date(`${args.localDate}T00:00:00Z`).getTime() - 30 * 86400000;
        const latestLive = snapshots.find((x) => x.undone === 0 && x.id !== snapshotId);
        const expired = snapshots.filter((x) => x.id !== snapshotId && (x.undone !== 0 || (x.id !== latestLive?.id && x.createdAt.getTime() < cutoff)));
        for (const x of expired) await db.delete(schema.backupSnapshots).where(eq(schema.backupSnapshots.id, x.id));
        result.expiredSnapshots = expired.length;
      }
      if (cats.has("duplicateRefs")) {
        const refs = await db.select().from(schema.courseItems).orderBy(asc(schema.courseItems.id));
        const seen = new Set<string>();
        for (const r of refs) {
          const key = `${r.courseId}:${r.kind}:${r.itemId}`;
          if (seen.has(key)) {
            await db.delete(schema.courseItems).where(eq(schema.courseItems.id, r.id));
            result.duplicateRefs += 1;
          } else seen.add(key);
        }
      }
      if (cats.has("classification")) {
        for (const c of await db.select().from(schema.courses)) {
          const rec = reconcileCourseClassification(c);
          if (!rec.reasons.length) continue;
          await db.update(schema.courses).set({
            courseType: rec.courseType, courseRole: rec.courseRole as typeof c.courseRole,
            skillChain: rec.skillChain as typeof c.skillChain,
            sourceKind: rec.sourceKind as typeof c.sourceKind, updatedAt: new Date(),
          }).where(eq(schema.courses.id, c.id));
          result.classification += 1;
        }
        for (const i of await db.select().from(schema.customItems)) {
          const rec = reconcileItemClassification(i);
          if (!rec.reasons.length) continue;
          await db.update(schema.customItems).set({
            itemType: rec.itemType, taskType: rec.taskType,
            skillChain: rec.skillChain as typeof i.skillChain,
          }).where(eq(schema.customItems.id, i.id));
          result.classification += 1;
        }
      }
      ctx.invalidateQueries();
      return result;
    },
  }),

  applyCourseGovernanceDecisions: defineAction({
    description: "课程专栏审核待决策治理（先存全量快照可整批撤销，幂等）：同名话题/场景卡以现行口语产出卡为准合并旧课进度（熟悉度取高、复习日期取近、错误记录归属新卡）后清理旧卡；孤儿自定义条目无任何进度/标记的删除、有进度的保留并标注来源旧课；系统预置课存量注释英式记音改美式记音（英美对照双写保留）。返回逐项报告。",
    request: z.object({ localDate }),
    response: z.object({
      snapshotId: z.string(),
      orphansDeleted: z.number(),
      orphansRetained: z.number(),
      retainedSample: z.array(z.string()),
      sameNameMerged: z.array(z.object({
        title: z.string(), keepCourseName: z.string(),
        oldCourseNames: z.array(z.string()), hadProgress: z.boolean(),
        errorsMoved: z.number(), outcome: z.enum(["merged", "cleaned"]),
      })),
      ipaNotesUpdated: z.number(),
    }),
    async handler(ctx, args) {
      return applyCourseGovernance(ctx, args.localDate);
    },
  }),

  exportProgressData: defineAction({
    description:
      "导出全部个人学习数据为 JSON 备份（带版本号与导出时间）：设置、全部课程/单元/引用、自定义词条与进度、单词/词块/句型进度、复习日志、诊断、造句、错误日志、阅读记录、主动标记、周复盘调整、导入批次、知识专栏、任务产出与草稿、阶段评估、单元徽章与会话快照（标注含会话）；不含内置词库与恢复前快照本身。",
    request: z.object({ localDate }),
    response: z.object({
      filename: z.string(),
      json: z.string(),
      version: z.number(),
      counts: z.record(z.string(), z.number()),
    }),
    async handler(ctx, args) {
      const { payload, counts } = await collectBackup(ctx, args.localDate);
      return {
        filename: `english-learning-backup-${args.localDate}.json`,
        json: JSON.stringify(payload, null, 2),
        version: BACKUP_VERSION,
        counts,
      };
    },
  }),

  previewBackup: defineAction({
    description:
      "恢复导入预览：解析备份 JSON（旧版无新表字段兼容），返回版本号、导出时间、各表条数与与现有数据的冲突数，不写任何数据。",
    request: z.object({ json: z.string().min(2).max(30000000) }),
    response: z.object({
      version: z.number(),
      legacy: z.boolean(),
      exportedAt: z.string(),
      exportedLocalDate: z.string(),
      includesSessionState: z.boolean(),
      totalRows: z.number(),
      totalConflicts: z.number(),
      tables: z.array(z.object({
        key: z.string(), label: z.string(), count: z.number(), conflicts: z.number(),
      })),
    }),
    async handler(ctx, args) {
      return previewBackup(ctx, args.json);
    },
  }),

  restoreBackup: defineAction({
    description:
      "恢复导入备份（合并，不删备份里没有的现有行）：恢复前自动快照可整批撤销；strategy=skip 跳过已存在（默认）、overwrite 覆盖已有进度与设置；旧版备份兼容。",
    request: z.object({
      json: z.string().min(2).max(30000000),
      strategy: z.enum(["skip", "overwrite"]).default("skip"),
      localDate,
    }),
    response: z.object({
      snapshotId: z.string(),
      version: z.number(),
      legacy: z.boolean(),
      inserted: z.number(),
      overwritten: z.number(),
      skipped: z.number(),
      tables: z.array(z.object({
        key: z.string(), label: z.string(),
        inserted: z.number(), overwritten: z.number(), skipped: z.number(),
      })),
    }),
    async handler(ctx, args) {
      return restoreBackup(ctx, args.json, args.strategy, args.localDate);
    },
  }),

  undoRestore: defineAction({
    description: "撤销上次恢复导入：用恢复前自动快照整表替换，回到恢复前原状。",
    request: z.object({ snapshotId: z.string().min(1).max(80) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      return undoRestore(ctx, args.snapshotId);
    },
  }),

  getLatestBackupSnapshot: defineAction({
    description: "取最近一份未撤销的恢复前快照（有则界面显示撤销恢复入口）。",
    request: z.object({}),
    response: z.object({
      snapshot: z.object({
        id: z.string(), label: z.string(), createdAt: z.string(),
      }).nullable(),
    }),
    async handler(ctx) {
      return { snapshot: await latestBackupSnapshot(ctx) };
    },
  }),

  resetProgress: defineAction({
    description:
      "清空学习进度与记录：单词/词块/句型/自定义进度、复习日志、诊断、造句、知识专栏、错误日志、阅读记录、主动标记、周复盘调整、任务产出与草稿、阶段评估、单元徽章、会话快照与弹性计划；保留课程结构、自定义词条本体、导入批次与学习设置。",
    request: z.object({ confirm: z.literal(true) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      // 清空范围由备份注册表驱动（backup.ts TABLE_REGISTRY 的
      // reset=clear），新增表登记时必须同时决定清空去向。
      const statements = RESET_CLEAR_TABLES.map((t) => db.delete(t.table));
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  // ---------- 地基：统一评分 / 收藏 / 会话持久化 ----------

  gradeItem: defineAction({
    description:
      "统一评分通道：kind=word/chunk/pattern/custom 共用置信调度与日志（忘了 1–3 天/模糊 3–5 天进生词本，记得 30→60→90→135→180、秒懂 60→120→180 进熟词本），课程学习与自定义词条走这里，mode 记账来源（learn/review/chunk/pattern/course）。只有首学与到期正式抽查推进间隔；提前练习/同组巩固评记得·秒懂只记熟悉度与正确记录、不改变复习日期（与 quiz 答对同一口径），评忘了·模糊仍回退提前抽查。任务课真练习带 taskMeta/taskErrors：产出记 task_outputs 供周复盘，逐题错误进错误日志，写作产出扫描点亮主动词。",
    request: z.object({
      kind: z.enum(["word", "chunk", "pattern", "custom"]),
      id: z.string().min(1).max(80),
      grade: gradeEnum,
      mode: z.enum(["learn", "review", "chunk", "pattern", "course"]).default("course"),
      depth: z.enum(["D1", "D2", "D3"]).optional(),
      responseMs: z.number().int().min(0).max(3600000).optional(),
      sentence: z.string().max(4000).optional(),
      requeue: z.boolean().optional(),
      spokeCorrect: z.boolean().optional(),
      mistakes: z.array(z.enum(["choose", "spell", "read", "write"])).max(4).optional(),
      taskMeta: z.object({
        type: z.enum(["shadowing", "speaking", "writing", "phonics", "confusable", "longSentence", "listening", "generic", "morphology", "sentence", "passage", "dialogue", "reading", "syntax", "function", "connectors"]),
        seconds: z.number().int().min(0).max(86400).optional(),
        words: z.number().int().min(0).max(10000).optional(),
        sentences: z.number().int().min(0).max(1000).optional(),
        checklist: z.array(z.string().max(60)).max(12).optional(),
      }).optional(),
      taskErrors: z.array(z.object({
        errorType: z.enum(["phonics", "confusable", "longSentence", "speaking", "writing", "task", "morphology", "sentence", "passage", "dialogue", "reading", "listening", "syntax", "function", "connectors"]),
        wrongText: z.string().max(300),
        correctText: z.string().max(300),
      })).max(8).optional(),
      localDate,
      tzOffsetMinutes,
    }),
    response: z.object({
      progress: progressShape,
      nextLabel: z.string(),
      logId: z.number(),
      gradePreviews: gradePreviewShape,
    }),
    async handler(ctx, args) {
      return gradeItemCore(ctx, args);
    },
  }),

  getTaskDraft: defineAction({
    description:
      "取任务条目的未结算草稿与上次产出（旧作重写对照）：草稿含文本与自查勾选，上次产出含日期/词数/文本；都没有返回 null。",
    request: z.object({ itemId: z.string().min(1).max(80) }),
    response: z.object({
      draft: z.object({
        text: z.string(), checklist: z.array(z.string()), updatedAt: z.string(),
      }).nullable(),
      lastDone: z.object({
        text: z.string(), words: z.number(), sentences: z.number(),
        seconds: z.number(), localDate: z.string(),
      }).nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.taskOutputs)
        .where(eq(schema.taskOutputs.itemId, args.itemId))
        .orderBy(desc(schema.taskOutputs.id));
      const draft = rows.find((r) => r.status === "draft");
      const done = rows.find((r) => r.status === "done" && r.text.trim());
      let checklist: string[] = [];
      try {
        const parsed = JSON.parse(draft?.checklistJson ?? "[]") as unknown;
        if (Array.isArray(parsed)) checklist = parsed.filter((v): v is string => typeof v === "string");
      } catch { /* 草稿勾选损坏则当未勾 */ }
      return {
        draft: draft
          ? { text: draft.text, checklist, updatedAt: draft.updatedAt.toISOString() }
          : null,
        lastDone: done
          ? {
              text: done.text, words: done.words, sentences: done.sentences,
              seconds: done.seconds, localDate: done.localDate,
            }
          : null,
      };
    },
  }),

  saveTaskDraft: defineAction({
    description:
      "自动保存任务草稿（写作/通用产出文本与自查勾选，每条目一份，结算后自动清除）；空文本且无勾选则删草稿。",
    request: z.object({
      itemId: z.string().min(1).max(80),
      taskType: z.enum(["shadowing", "speaking", "writing", "phonics", "confusable", "longSentence", "listening", "generic", "morphology", "sentence", "passage", "dialogue", "reading", "syntax", "function", "connectors"]),
      text: z.string().max(4000),
      checklist: z.array(z.string().max(60)).max(12).default([]),
      localDate,
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = (await db
        .select()
        .from(schema.taskOutputs)
        .where(and(
          eq(schema.taskOutputs.itemId, args.itemId),
          eq(schema.taskOutputs.status, "draft"),
        )))[0];
      if (!args.text.trim() && args.checklist.length === 0) {
        if (existing) {
          await db.delete(schema.taskOutputs).where(eq(schema.taskOutputs.id, existing.id));
        }
        return { ok: true };
      }
      const now = new Date();
      const values = {
        itemId: args.itemId, taskType: args.taskType, status: "draft" as const,
        text: args.text, checklistJson: JSON.stringify(args.checklist),
        localDate: args.localDate, updatedAt: now,
      };
      if (existing) {
        await db.update(schema.taskOutputs).set(values).where(eq(schema.taskOutputs.id, existing.id));
      } else {
        await db.insert(schema.taskOutputs).values({ ...values, createdAt: now });
      }
      return { ok: true };
    },
  }),

  getSkillFlowState: defineAction({
    description:
      "技能流程脚手架状态：按阅读/听力/口语/写作/造句/功能词/连接词/通用八链统计历史完成次数与未解决错题，算脚手架渐隐档位（0 完整/1 半隐/2 自立，完成≥3 半隐、≥8 且错题≤2 自立、错题≥4 不升档）；材料轮换与支架撤除都由它驱动，用户不选难度。只读不记账。",
    request: z.object({}),
    response: z.object({
      chains: z.array(
        z.object({
          chain: z.string(),
          done: z.number(),
          unresolvedErrors: z.number(),
          scaffold: z.number(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const outputs = await db.select().from(schema.taskOutputs);
      const errors = await db.select().from(schema.errorLog);
      const done = new Map<string, number>();
      for (const row of outputs) {
        if (row.status !== "done") continue;
        const chain = chainForTaskType(row.taskType);
        if (chain) done.set(chain, (done.get(chain) ?? 0) + 1);
      }
      const unresolved = new Map<string, number>();
      for (const row of errors) {
        if (row.resolved !== 0) continue;
        const chain = chainForErrorType(row.errorType);
        if (chain) unresolved.set(chain, (unresolved.get(chain) ?? 0) + 1);
      }
      return {
        chains: SKILL_CHAINS.map((chain) => {
          const d = done.get(chain) ?? 0;
          const e = unresolved.get(chain) ?? 0;
          return {
            chain,
            done: d,
            unresolvedErrors: e,
            scaffold: scaffoldLevel(d, e),
          };
        }),
      };
    },
  }),

  setItemStarred: defineAction({
    description:
      "收藏星标开关（与生熟本独立）：只写 starred 列，不改变 familiarity/置信/抽查排期；未学条目收藏会建一条 reps=0 的进度行，不进生熟本、不进到期队列。",
    request: z.object({
      kind: z.enum(["word", "chunk", "pattern", "custom"]),
      id: z.string().min(1).max(80),
      starred: z.boolean(),
    }),
    response: z.object({
      starred: z.boolean(),
      progress: progressShape.nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const value = args.starred ? 1 : 0;
      let saved: AnyProgressRow | undefined;
      if (args.kind === "word") {
        const wordId = Number(args.id);
        const { wordById } = await dataset();
        const word = wordById.get(wordId);
        if (!word) throw new Error("词库中没有这个词");
        const prev = (await db.select().from(schema.wordProgress).where(eq(schema.wordProgress.wordId, wordId)))[0];
        [saved] = prev
          ? await db.update(schema.wordProgress).set({ starred: value, updatedAt: now }).where(eq(schema.wordProgress.wordId, wordId)).returning()
          : await db.insert(schema.wordProgress).values({ wordId, depth: defaultDepth(word.valueScore), starred: value, updatedAt: now }).returning();
      } else if (args.kind === "chunk") {
        const prev = (await db.select().from(schema.chunkProgress).where(eq(schema.chunkProgress.chunkId, args.id)))[0];
        [saved] = prev
          ? await db.update(schema.chunkProgress).set({ starred: value, updatedAt: now }).where(eq(schema.chunkProgress.chunkId, args.id)).returning()
          : await db.insert(schema.chunkProgress).values({ chunkId: args.id, starred: value, updatedAt: now }).returning();
      } else if (args.kind === "pattern") {
        const prev = (await db.select().from(schema.patternProgress).where(eq(schema.patternProgress.patternId, args.id)))[0];
        [saved] = prev
          ? await db.update(schema.patternProgress).set({ starred: value, updatedAt: now }).where(eq(schema.patternProgress.patternId, args.id)).returning()
          : await db.insert(schema.patternProgress).values({ patternId: args.id, starred: value, updatedAt: now }).returning();
      } else {
        const prev = (await db.select().from(schema.customProgress).where(eq(schema.customProgress.customId, args.id)))[0];
        [saved] = prev
          ? await db.update(schema.customProgress).set({ starred: value, updatedAt: now }).where(eq(schema.customProgress.customId, args.id)).returning()
          : await db.insert(schema.customProgress).values({ customId: args.id, starred: value, updatedAt: now }).returning();
      }
      ctx.invalidateQueries();
      return { starred: args.starred, progress: progressOut(saved) };
    },
  }),

  getSessionState: defineAction({
    description: "取学习/复习/测验会话快照（队列+位置+已答），刷新后恢复原位置；无快照返回 null。",
    request: z.object({ key: z.string().min(1).max(80) }),
    response: z.object({
      stateJson: z.string().nullable(),
      updatedAt: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.sessionState)
        .where(eq(schema.sessionState.key, args.key));
      const row = rows[0];
      // 恢复校验：会话指向的课程已删则清掉不恢复（批3）。
      if (row) {
        let staleCourseId: string | null = null;
        const five = args.key.match(/^five-course-(.+)-(course|global)-v2$/);
        if (five?.[1]) staleCourseId = five[1];
        if (!staleCourseId) {
          try {
            const parsed = JSON.parse(row.stateJson) as Record<string, unknown>;
            const scope = parsed.scope as Record<string, unknown> | undefined;
            const cid = (parsed.courseId as string) ?? (scope?.courseId as string) ?? null;
            if (cid) staleCourseId = cid;
          } catch { /* 非 JSON 快照原样返回 */ }
        }
        if (staleCourseId) {
          const courseRow = (await db.select().from(schema.courses)
            .where(eq(schema.courses.id, staleCourseId)))[0];
          if (!courseRow) {
            await db.delete(schema.sessionState).where(eq(schema.sessionState.key, args.key));
            return { stateJson: null, updatedAt: null };
          }
          // 五步会话恢复校验条目仍在课内（批3）：已删条目过滤，
          // 当前条目被删则前进到下一条，全删则清会话。
          if (five) {
            try {
              const parsed = JSON.parse(row.stateJson) as {
                entries?: { item?: { kind?: string; id?: string }; flow?: { completedGrade?: string | null } }[];
                index?: number; viewingIndex?: number | null;
              };
              if (Array.isArray(parsed.entries)) {
                const refs = await courseRefs(ctx, courseRow);
                const inCourse = new Set(refs.map((r) => `${r.kind}:${r.itemId}`));
                const kept = parsed.entries.filter((e) =>
                  e.flow?.completedGrade || inCourse.has(`${e.item?.kind}:${e.item?.id}`));
                if (kept.length === 0) {
                  await db.delete(schema.sessionState).where(eq(schema.sessionState.key, args.key));
                  return { stateJson: null, updatedAt: null };
                }
                if (kept.length !== parsed.entries.length) {
                  const oldIndex = parsed.index ?? 0;
                  const removedBefore = parsed.entries.slice(0, oldIndex)
                    .filter((e) => !kept.includes(e)).length;
                  parsed.entries = kept;
                  parsed.index = Math.min(Math.max(0, oldIndex - removedBefore), kept.length - 1);
                  parsed.viewingIndex = null;
                  const stateJson = JSON.stringify(parsed);
                  await db.update(schema.sessionState)
                    .set({ stateJson, updatedAt: new Date() })
                    .where(eq(schema.sessionState.key, args.key));
                  return { stateJson, updatedAt: new Date().toISOString() };
                }
              }
            } catch { /* 快照损坏交客户端失效处理 */ }
          }
        }
      }
      return {
        stateJson: row?.stateJson ?? null,
        updatedAt: row ? row.updatedAt.toISOString() : null,
      };
    },
  }),

  saveSessionState: defineAction({
    description: "保存学习/复习/测验会话快照（队列+位置+已答），供刷新恢复。",
    request: z.object({
      key: z.string().min(1).max(80),
      stateJson: z.string().max(2500000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const existing = await db
        .select({ key: schema.sessionState.key })
        .from(schema.sessionState)
        .where(eq(schema.sessionState.key, args.key));
      if (existing[0]) {
        await db
          .update(schema.sessionState)
          .set({ stateJson: args.stateJson, updatedAt: now })
          .where(eq(schema.sessionState.key, args.key));
      } else {
        await db.insert(schema.sessionState).values({
          key: args.key,
          stateJson: args.stateJson,
          updatedAt: now,
        });
      }
      return { ok: true };
    },
  }),

  clearSessionState: defineAction({
    description: "清除会话快照（学完一组或明确开始新一组时）。",
    request: z.object({ key: z.string().min(1).max(80) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.sessionState)
        .where(eq(schema.sessionState.key, args.key));
      return { ok: true };
    },
  }),


  getStepOptions: defineAction({
    description:
      "五步闭环「选」步出题：单词/词块/自定义词条看英文选中文（干扰项同 CEFR 同主题或同类优先），句型按中文与例句提示选正确槽位框架（同组同类优先）。只出题不记账，结算统一走 gradeItem。",
    request: z.object({
      kind: z.enum(["word", "chunk", "pattern", "custom"]),
      id: z.string().min(1).max(80),
      answerMeaning: z.string().max(500).optional(),
    }),
    response: z.object({
      prompt: z.string(),
      promptSub: z.string(),
      options: z.array(z.string()),
      answerIndex: z.number(),
      answerText: z.string(),
      explanation: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { words, wordById, chunks, chunkById, patterns, patternById } =
        await dataset();
      const firstSense = (m: string) => (m.split("|")[0] ?? m).trim();
      const normalize = (t: string) =>
        t.trim().toLowerCase().replace(/\s+/g, " ").replace(/[。.!！?？]+$/, "");
      const uniqueDistractors = (answer: string, candidates: string[]) => {
        const seen = new Set([normalize(answer)]);
        const out: string[] = [];
        for (const c of candidates) {
          const key = normalize(c);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          out.push(c);
          if (out.length >= 3) break;
        }
        return out;
      };
      const finish = (
        prompt: string,
        promptSub: string,
        answer: string,
        distractors: string[],
        explanation: string,
      ) => {
        const options = shuffle([answer, ...distractors]);
        return {
          prompt,
          promptSub,
          options,
          answerIndex: options.indexOf(answer),
          answerText: answer,
          explanation,
        };
      };

      if (args.kind === "word") {
        const w = wordById.get(Number(args.id));
        if (!w) throw new Error("词库中没有这个词");
        const answer = firstSense(args.answerMeaning?.trim() || w.meaningsZh);
        // A distractor that matches another sense of the same word would
        // also be correct — exclude every sense of the target.
        const targetSenses = new Set(
          w.meaningsZh.split("|").map((s) => normalize(s)),
        );
        const usable = (x: Word) =>
          x.id !== w.id &&
          firstSense(x.meaningsZh) !== answer &&
          !targetSenses.has(normalize(firstSense(x.meaningsZh)));
        const distractors = uniqueDistractors(answer, [
          ...shuffle(words.filter((x) => usable(x) && x.cefr === w.cefr && x.topic === w.topic)),
          ...shuffle(words.filter((x) => usable(x) && x.cefr === w.cefr && x.topic !== w.topic)),
          ...shuffle(words.filter((x) => usable(x) && x.cefr !== w.cefr)),
        ].map((x) => firstSense(x.meaningsZh)));
        return finish(
          w.word,
          w.cefr,
          answer,
          distractors,
          `${w.word}：${args.answerMeaning?.trim() || w.meaningsZh}。${w.example1En}（${w.example1Zh}）`,
        );
      }
      if (args.kind === "chunk") {
        const c = chunkById.get(args.id);
        if (!c) throw new Error("词块库中没有这一条");
        const answer = firstSense(
          displayChunkMeanings(args.answerMeaning?.trim() || c.meaningsZh),
        );
        const related = new Set(
          [c.variantOf, ...chunks.filter((x) => x.variantOf === c.id).map((x) => x.id)].filter(Boolean),
        );
        const targetSenses = new Set(
          displayChunkMeanings(c.meaningsZh)
            .split("|")
            .map((s) => normalize(s)),
        );
        const usable = (x: Chunk) =>
          x.id !== c.id &&
          !related.has(x.id) &&
          firstSense(displayChunkMeanings(x.meaningsZh)) !== answer &&
          !targetSenses.has(
            normalize(firstSense(displayChunkMeanings(x.meaningsZh))),
          );
        const distractors = uniqueDistractors(answer, [
          ...shuffle(chunks.filter((x) => usable(x) && x.category === c.category && x.subcategory === c.subcategory)),
          ...shuffle(chunks.filter((x) => usable(x) && x.category === c.category && x.subcategory !== c.subcategory)),
          ...shuffle(chunks.filter((x) => usable(x) && x.cefr === c.cefr)),
          ...shuffle(chunks.filter(usable)),
        ].map((x) => firstSense(displayChunkMeanings(x.meaningsZh))));
        return finish(
          c.chunk,
          `${c.cefr} · ${c.category}`,
          answer,
          distractors,
          `${c.chunk}：${displayChunkMeanings(args.answerMeaning?.trim() || c.meaningsZh)}。${c.example1En}（${c.example1Zh}）`,
        );
      }
      if (args.kind === "pattern") {
        const pat = patternById.get(args.id);
        if (!pat) throw new Error("句型库中没有这一条");
        const meaning = displayChunkMeanings(args.answerMeaning?.trim() || pat.meaningsZh);
        const usable = (x: SentencePattern) =>
          x.id !== pat.id &&
          !allSenseSet(displayChunkMeanings(x.meaningsZh)).has(firstSenseKey(meaning));
        const distractors = uniqueDistractors(pat.pattern, [
          ...shuffle(patterns.filter((x) => usable(x) && x.group === pat.group && x.category === pat.category)),
          ...shuffle(patterns.filter((x) => usable(x) && x.group === pat.group && x.category !== pat.category)),
          ...shuffle(patterns.filter((x) => usable(x) && x.group !== pat.group)),
        ].map((x) => x.pattern));
        return finish(
          firstSense(meaning),
          pat.example1Zh ? `例：${pat.example1Zh}` : "",
          pat.pattern,
          distractors,
          `${pat.pattern}：${meaning}。${pat.example1En}（${pat.example1Zh}）`,
        );
      }
      const customRows = await db.select().from(schema.customItems);
      const item = customRows.find((x) => x.id === args.id);
      if (!item) throw new Error("自定义词条不存在");
      const answer = firstSense(args.answerMeaning?.trim() || item.meaningsZh);
      if (!answer) {
        return {
          prompt: item.word,
          promptSub: "",
          options: [],
          answerIndex: -1,
          answerText: "",
          explanation: "",
        };
      }
      const distractors = uniqueDistractors(answer, [
        ...shuffle(customRows.filter((x) => x.id !== item.id && x.itemType === "word" && firstSense(x.meaningsZh) !== answer)).map((x) => firstSense(x.meaningsZh)),
        ...shuffle(words.filter((x) => firstSense(x.meaningsZh) !== answer)).map((x) => firstSense(x.meaningsZh)),
      ]);
      return finish(
        item.word,
        "自定义",
        answer,
        distractors,
        `${item.word}：${args.answerMeaning?.trim() || item.meaningsZh}${item.exampleEn ? `。${item.exampleEn}（${item.exampleZh}）` : ""}`,
      );
    },
  }),

  getDueDay: defineAction({
    description:
      "复习日历某一天的到期清单与练习队列：今天含逾期、未来某天只含当天到期（与今日到期/forecast30 同一判定）；传 courseId 时只看该课程引用内的到期项（今日页日历口径随当前课程），不传为全局。items 为分组清单（上限 120 条，truncated 明示），queue 为五步练习卡（上限 80 条，今天走正式复习推进间隔；未来为提前练习，评记得·秒懂不改变复习日期、不算正式抽查，评忘了·模糊回退提前抽查）。",
    request: z.object({
      date: localDate,
      courseId: z.string().min(1).max(80).optional(),
      localDate,
      tzOffsetMinutes,
    }),
    response: z.object({
      date: z.string(),
      isToday: z.boolean(),
      counts: z.object({
        words: z.number(),
        chunks: z.number(),
        patterns: z.number(),
        custom: z.number(),
        total: z.number(),
      }),
      truncated: z.boolean(),
      queueCount: z.number(),
      batchCount: z.number(),
      remainingAfterBatch: z.number(),
      items: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          title: z.string(),
          meaningsZh: z.string(),
          cefr: z.string(),
          familiarity: z.string().nullable(),
          confidence: z.string().nullable(),
          dueAt: z.string().nullable(),
        }),
      ),
      queue: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          title: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
          exampleEn: z.string(),
          exampleZh: z.string(),
          example2En: z.string(),
          example2Zh: z.string(),
          facet: z.string(),
          note: z.string().nullable(),
          unitTitle: z.string(),
          itemType: z.string().nullable(),
          taskType: z.string().nullable(),
          skillChain: z.string().nullable(),
          payloadJson: z.string().nullable(),
          isNew: z.boolean(),
          suggestedDepth: z.string(),
          progress: progressShape.nullable(),
          gradePreviews: gradePreviewShape,
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const maps = await loadProgressMaps(ctx);
      const tz = args.tzOffsetMinutes ?? 0;
      const isToday = args.date <= args.localDate;
      const inBucket = (row: AnyProgressRow) => {
        if (!isScheduled(row) || !row.dueAt) return false;
        const dueLocalDate = new Date(row.dueAt.getTime() - tz * 60000)
          .toISOString()
          .slice(0, 10);
        return isToday ? dueLocalDate <= args.localDate : dueLocalDate === args.date;
      };
      type Ref = { kind: "word" | "chunk" | "pattern" | "custom"; itemId: string };
      let refs: Ref[];
      if (args.courseId) {
        // 课程口径：只取本课引用内的到期项，与今日任务/日历同一范围。
        const course = await getCourseRow(ctx, args.courseId);
        const courseRefList = await courseRefs(ctx, course);
        const seen = new Set<string>();
        refs = [];
        for (const ref of courseRefList) {
          if (isReferenceRef(ref, maps)) continue;
          const key = `${ref.kind}:${ref.itemId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const row = progressOf(ref, maps);
          if (row && inBucket(row)) refs.push({ kind: ref.kind, itemId: ref.itemId });
        }
      } else {
        refs = [
          ...[...maps.word.entries()]
            .filter(([, row]) => inBucket(row))
            .map(([id]): Ref => ({ kind: "word", itemId: String(id) })),
          ...[...maps.chunk.entries()]
            .filter(([, row]) => inBucket(row))
            .map(([id]): Ref => ({ kind: "chunk", itemId: id })),
          ...[...maps.pattern.entries()]
            .filter(([, row]) => inBucket(row))
            .map(([id]): Ref => ({ kind: "pattern", itemId: id })),
          ...[...maps.custom.entries()]
            .filter(([id, row]) => inBucket(row) && !isReferenceItemType(maps.customItems.get(id)?.itemType))
            .map(([id]): Ref => ({ kind: "custom", itemId: id })),
        ];
      }
      const progOf = (ref: Ref) => progressOf(ref, maps);
      // 与复习队列同序：生词本优先，再按到期时间。
      refs.sort(
        (a, b) =>
          (progOf(a)?.familiarity === "new" ? 0 : 1) -
            (progOf(b)?.familiarity === "new" ? 0 : 1) ||
          (progOf(a)?.dueAt?.getTime() ?? 0) -
            (progOf(b)?.dueAt?.getTime() ?? 0),
      );
      const counts = {
        words: refs.filter((r) => r.kind === "word").length,
        chunks: refs.filter((r) => r.kind === "chunk").length,
        patterns: refs.filter((r) => r.kind === "pattern").length,
        custom: refs.filter((r) => r.kind === "custom").length,
        total: refs.length,
      };
      const items = [];
      for (const ref of refs.slice(0, 120)) {
        const display = await resolveRefDisplay(
          { ...ref, unitId: "", unitTitle: "", sortOrder: 0, note: null, meaningOverride: null },
          maps,
        );
        if (!display) continue;
        const row = progOf(ref);
        items.push({
          kind: ref.kind,
          itemId: ref.itemId,
          title: display.title,
          meaningsZh: display.meaningsZh,
          cefr: display.cefr,
          familiarity: row?.familiarity ?? null,
          confidence: confidenceOf(row),
          dueAt: row?.dueAt ? row.dueAt.toISOString() : null,
        });
      }
      const sentenceRows = await db.select().from(schema.userSentences);
      const sentenceByKey = new Map(
        sentenceRows.map((r) => [`${r.kind}:${r.itemId}`, r.sentence]),
      );
      const queue = [];
      for (const ref of refs.slice(0, 80)) {
        const display = await resolveRefDisplay(
          { ...ref, unitId: "", unitTitle: "", sortOrder: 0, note: null, meaningOverride: null },
          maps,
        );
        if (!display) continue;
        const row = progOf(ref);
        queue.push({
          kind: ref.kind,
          itemId: ref.itemId,
          title: display.title,
          ipaUk: display.ipaUk,
          ipaUs: display.ipaUs,
          cefr: display.cefr,
          meaningsZh: display.meaningsZh,
          exampleEn: display.exampleEn,
          exampleZh: display.exampleZh,
          example2En: display.example2En,
          example2Zh: display.example2Zh,
          facet: display.facet,
          note: null,
          unitTitle: isToday ? "今日到期" : `${args.date} 到期 · 提前练习`,
          itemType:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.itemType ?? null)
              : null,
          taskType:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.taskType ?? null)
              : null,
          skillChain:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.skillChain ?? null)
              : null,
          payloadJson:
            ref.kind === "custom"
              ? sanitizePayload(maps.customItems.get(ref.itemId)?.payloadJson ?? null)
              : null,
          isNew: false,
          suggestedDepth:
            row && "depth" in row && typeof row.depth === "string"
              ? row.depth
              : ref.kind === "word"
                ? defaultDepth(display.valueScore)
                : "D2",
          progress: withSentence(
            progressOut(row),
            sentenceByKey.get(`${ref.kind}:${ref.itemId}`),
          ),
          // 未来日 = 提前练习：记得/秒懂预览为复习日不变。
          gradePreviews: gradePreviews(srsStateOf(row), display.cefr, !isToday),
        });
      }
      return {
        date: args.date,
        isToday,
        counts,
        truncated: refs.length > 120,
        queueCount: queue.length,
        batchCount: refs.length > 0 ? Math.ceil(refs.length / 80) : 0,
        remainingAfterBatch: Math.max(0, refs.length - queue.length),
        items,
        queue,
      };
    },
  }),

  listCourseUnits: defineAction({
    description:
      "某课程的单元清单（测验范围选单元用）：单元 id/标题/总数/已学，口径与课程详情一致。",
    request: z.object({ courseId: z.string().min(1).max(80) }),
    response: z.object({
      courseName: z.string(),
      units: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          total: z.number(),
          learned: z.number(),
          reference: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const refs = await courseRefs(ctx, course);
      const maps = await loadProgressMaps(ctx);
      const unitMap = new Map<
        string,
        { id: string; title: string; total: number; learned: number; reference: number }
      >();
      for (const ref of refs) {
        const unit = unitMap.get(ref.unitId) ?? {
          id: ref.unitId,
          title: ref.unitTitle,
          total: 0,
          learned: 0,
          reference: 0,
        };
        if (isReferenceRef(ref, maps)) {
          unit.reference += 1;
        } else {
          unit.total += 1;
          if (isLearnedRef(ref, maps)) unit.learned += 1;
        }
        unitMap.set(ref.unitId, unit);
      }
      return { courseName: course.name, units: [...unitMap.values()] };
    },
  }),

  // ---------- 课程区：货架 / 详情 / 队列 / 导入导出 ----------

  listCourses: defineAction({
    description:
      "课程货架：内置课（默认队列/CEFR 分层/目标画像/词块/句型）与自定义课程，含总数/已学/已掌握/生词本/到期/进度%/预计完成日期（引用与全局进度交集实时计算）、当前课程与在学课程每日量汇总。",
    request: z.object({ localDate, tzOffsetMinutes }),
    response: z.object({
      courses: z.array(courseOutShape),
      currentCourseId: z.string(),
      activeDailyTotal: z.number(),
    }),
    async handler(ctx, args) {
      await ensureBuiltinCourses(ctx);
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const rows = await db
        .select()
        .from(schema.courses)
        .orderBy(asc(schema.courses.sortOrder), asc(schema.courses.createdAt));
      const maps = await loadProgressMaps(ctx);
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const profile = await derivedProfile(ctx);
      const courses = [];
      for (const row of rows) {
        const summary = await courseSummary(ctx, row, maps, args.localDate, dueBefore, profile);
        courses.push(courseOut(row, summary));
      }
      const currentCourseId = settings.currentCourseId ?? "builtin-default";
      return {
        courses,
        currentCourseId,
        activeDailyTotal: rows
          .filter((r) => r.active !== 0 && r.archived === 0 && r.courseRole === "course")
          .reduce((sum, r) => sum + r.dailyAmount, 0),
      };
    },
  }),

  getCourseDetail: defineAction({
    description:
      "课程详情：课程汇总、单元列表（每单元总数/已学/到期）与选中单元的条目（基座引用+生熟/收藏/到期状态，课内释义覆盖只在本课显示）。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      unitId: z.string().max(120).optional(),
      itemOffset: z.number().int().min(0).max(100000).optional(),
      localDate,
      tzOffsetMinutes,
    }),
    response: z.object({
      course: courseOutShape,
      units: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          total: z.number(),
          learned: z.number(),
          due: z.number(),
          reference: z.number(),
        }),
      ),
      selectedUnitId: z.string(),
      items: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          title: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
          note: z.string().nullable(),
          familiarity: z.string().nullable(),
          confidence: z.string().nullable(),
          starred: z.boolean(),
          learned: z.boolean(),
          dueAt: z.string().nullable(),
          itemType: z.string().nullable(),
          taskType: z.string().nullable(),
          skillChain: z.string().nullable(),
          articleId: z.string().nullable(),
          exampleEn: z.string(),
          exampleZh: z.string(),
        }),
      ),
      itemsTotal: z.number(),
      itemsOffset: z.number(),
      importBatchId: z.string().nullable(),
      baseRepair: z.object({
        customRefs: z.number(),
        matchable: z.number(),
        meaningOverrides: z.number(),
        examples: z.array(
          z.object({ term: z.string(), matchedTitle: z.string(), via: z.string() }),
        ),
      }),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const refs = await courseRefs(ctx, course);
      const maps = await loadProgressMaps(ctx);
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const summary = summarizeRefs(refs, maps, course.dailyAmount, args.localDate, dueBefore);
      const unitMap = new Map<string, { id: string; title: string; total: number; learned: number; due: number; reference: number }>();
      // 自定义课空单元也显示（新建空课的默认单元可改名/追加落点）。
      if (course.type === "custom") {
        const dbUnits = await ctx.db<typeof schema>()
          .select()
          .from(schema.courseUnits)
          .where(eq(schema.courseUnits.courseId, course.id))
          .orderBy(asc(schema.courseUnits.sortOrder));
        for (const u of dbUnits) {
          unitMap.set(u.id, { id: u.id, title: u.title, total: 0, learned: 0, due: 0, reference: 0 });
        }
      }
      for (const ref of refs) {
        const unit = unitMap.get(ref.unitId) ?? {
          id: ref.unitId, title: ref.unitTitle, total: 0, learned: 0, due: 0, reference: 0,
        };
        if (isReferenceRef(ref, maps)) {
          unit.reference += 1;
        } else {
          unit.total += 1;
          const p = progressOf(ref, maps);
          if (isLearnedRef(ref, maps)) unit.learned += 1;
          if (isDue(p, dueBefore)) unit.due += 1;
        }
        unitMap.set(ref.unitId, unit);
      }
      // 有内容的课不显示空单元（旧方法单元等）；空课保留默认单元。
      const units = [...unitMap.values()].filter(
        (u) => refs.length === 0 || u.total > 0 || u.reference > 0,
      );
      // 默认选第一个还有未学条目的单元（同步推进的当前单元）
      const defaultUnit =
        units.find((u) => u.learned < u.total)?.id ?? units[0]?.id ?? "";
      const selectedUnitId =
        args.unitId && unitMap.has(args.unitId) ? args.unitId : defaultUnit;
      const unitRefs = refs.filter((r) => r.unitId === selectedUnitId);
      const itemsOffset = Math.min(args.itemOffset ?? 0, unitRefs.length);
      const items = [];
      for (const ref of unitRefs.slice(itemsOffset, itemsOffset + 500)) {
        const display = await resolveRefDisplay(ref, maps);
        if (!display) continue;
        const p = progressOf(ref, maps);
        items.push({
          kind: ref.kind,
          itemId: ref.itemId,
          title: display.title,
          ipaUk: display.ipaUk,
          ipaUs: display.ipaUs,
          cefr: display.cefr,
          meaningsZh: display.meaningsZh,
          note: ref.note,
          familiarity: p?.familiarity ?? null,
          confidence: confidenceOf(p),
          starred: (p?.starred ?? 0) !== 0,
          learned: isLearnedRef(ref, maps),
          dueAt: p?.dueAt ? p.dueAt.toISOString() : null,
          itemType:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.itemType ?? null)
              : null,
          taskType:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.taskType ?? null)
              : null,
          skillChain:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.skillChain ?? null)
              : null,
          articleId: (() => {
            const payloadJson = ref.kind === "custom"
              ? maps.customItems.get(ref.itemId)?.payloadJson
              : null;
            if (!payloadJson) return null;
            try {
              const payload = JSON.parse(payloadJson) as { articleId?: string };
              return payload.articleId ?? null;
            } catch {
              return null;
            }
          })(),
          exampleEn: display.exampleEn,
          exampleZh: display.exampleZh,
        });
      }
      const db = ctx.db<typeof schema>();
      const batches = await db
        .select()
        .from(schema.importBatches)
        .where(eq(schema.importBatches.courseId, course.id))
        .orderBy(desc(schema.importBatches.createdAt));
      const batch = batches.find((b) => b.undone === 0);
      const repairPlan = course.type === "custom"
        ? await courseBaseRepairPlan(ctx, course.id)
        : { customRefs: 0, matchable: 0, meaningOverrides: 0, examples: [] };
      return {
        course: courseOut(course, summary),
        units,
        selectedUnitId,
        items,
        itemsTotal: unitRefs.length,
        itemsOffset,
        importBatchId: batch?.id ?? null,
        baseRepair: {
          customRefs: repairPlan.customRefs,
          matchable: repairPlan.matchable,
          meaningOverrides: repairPlan.meaningOverrides,
          examples: repairPlan.examples,
        },
      };
    },
  }),

  updateCourse: defineAction({
    description:
      "更新课程设置：名称/每日量（每日量真值在此）/学习模式（sync 按单元同步推进、quota 按每日量队列推进）/封面颜色与图标/归档/在学标记。加入在学 CEFR/目标课时自动同步起始层/目标画像。内置课不可改名。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      name: z.string().trim().min(1).max(60).optional(),
      dailyAmount: z.number().int().min(0).max(200).optional(),
      mode: z.enum(["sync", "quota"]).optional(),
      coverColor: z.string().max(20).optional(),
      coverIcon: z.string().max(20).optional(),
      archived: z.boolean().optional(),
      active: z.boolean().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const db = ctx.db<typeof schema>();
      const { courseId, archived, active, name, ...rest } = args;
      if (name !== undefined && course.type !== "custom" && name !== course.name) {
        throw new Error("内置课程不能改名");
      }
      if (name !== undefined && course.type === "custom" && name !== course.name) {
        await assertCourseNameAvailable(ctx, name, courseId);
      }
      if (archived === true) {
        const settings = await loadSettings(ctx);
        if (settings.currentCourseId === courseId) {
          throw new Error("这是当前主线课，先切换主线再归档");
        }
      }
      if (active === true && course.courseRole !== "course") {
        throw new Error("训练/导学容器不计入在学负荷，请从知识专栏进入练习");
      }
      if (active === true && course.archived !== 0 && archived !== false) {
        throw new Error("已归档课程先取消归档再加入在学");
      }
      // 加入在学 CEFR/目标课时同步起始层/目标画像（只读展示的真值）。
      if (active === true) {
        const sync = profileSyncForCourse(courseId);
        if (sync.startCefr || sync.goalProfile) {
          await loadSettings(ctx);
          await db
            .update(schema.settings)
            .set({ ...sync, updatedAt: new Date() })
            .where(eq(schema.settings.id, 1));
        }
      }
      await db
        .update(schema.courses)
        .set({
          ...rest,
          ...(name !== undefined && course.type === "custom" ? { name } : {}),
          ...(archived !== undefined ? { archived: archived ? 1 : 0 } : {}),
          ...(active !== undefined ? { active: active ? 1 : 0 } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.courses.id, courseId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reorderCourse: defineAction({
    description: "课程货架排序：与相邻课程交换位置（direction=up/down）。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      direction: z.enum(["up", "down"]),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ensureBuiltinCourses(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.courses)
        .orderBy(asc(schema.courses.sortOrder), asc(schema.courses.createdAt));
      // 只与同组相邻课交换（内置同组/自定义同角色同归档态），
      // 避免跨组交换后货架上看不出移动；同 sortOrder 先按现序重排。
      const self = rows.find((r) => r.id === args.courseId);
      if (!self) return { ok: true };
      const cohort = rows.filter((r) =>
        self.type === "builtin"
          ? r.type === "builtin"
          : r.type === "custom" && r.courseRole === self.courseRole && r.archived === self.archived);
      const index = cohort.findIndex((r) => r.id === args.courseId);
      const swapIndex = args.direction === "up" ? index - 1 : index + 1;
      const current = cohort[index];
      const neighbor = cohort[swapIndex];
      if (!current || !neighbor) return { ok: true };
      const now = new Date();
      if (current.sortOrder === neighbor.sortOrder) {
        const base = Math.min(...cohort.map((r) => r.sortOrder));
        for (const [i, r] of cohort.entries()) {
          await db.update(schema.courses).set({ sortOrder: base + i, updatedAt: now }).where(eq(schema.courses.id, r.id));
        }
        const a = cohort[index]; const b = cohort[swapIndex];
        if (a && b) {
          await db.batch([
            db.update(schema.courses).set({ sortOrder: base + swapIndex, updatedAt: now }).where(eq(schema.courses.id, a.id)),
            db.update(schema.courses).set({ sortOrder: base + index, updatedAt: now }).where(eq(schema.courses.id, b.id)),
          ]);
        }
      } else {
        await db.batch([
          db.update(schema.courses).set({ sortOrder: neighbor.sortOrder, updatedAt: now }).where(eq(schema.courses.id, current.id)),
          db.update(schema.courses).set({ sortOrder: current.sortOrder, updatedAt: now }).where(eq(schema.courses.id, neighbor.id)),
        ]);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteCourse: defineAction({
    description:
      "删除自定义课程：只删课程与引用，不删全局进度与自定义词条，并写删除墓碑（自动导入/重构默认不复活，显式重建技能课或手动导入同名课才清除）。内置课程请用归档。",
    request: z.object({ courseId: z.string().min(1).max(80) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type === "builtin") throw new Error("内置课程不能删除，可以归档");
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      // 删除墓碑：自动导入/重构默认不复活，显式重建/手动导入才清除。
      await recordCourseTombstone(ctx, course);
      await db.batch([
        db.delete(schema.courseItems).where(eq(schema.courseItems.courseId, course.id)),
        db.delete(schema.courseUnits).where(eq(schema.courseUnits.courseId, course.id)),
        db.delete(schema.courses).where(eq(schema.courses.id, course.id)),
      ]);
      if (settings.currentCourseId === course.id) {
        await db
          .update(schema.settings)
          .set({ currentCourseId: null, updatedAt: new Date() })
          .where(eq(schema.settings.id, 1));
      }
      await clearCourseSessions(ctx, [course.id]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setCurrentCourse: defineAction({
    description: "切换当前课程（今日主课，今日页顶部课程卡）；选 CEFR 课同步起始层、选目标课同步目标画像，并自动加入在学、取消归档；传 null 回到默认内置队列课。",
    request: z.object({ courseId: z.string().max(80).nullable() }),
    response: z.object({ currentCourseId: z.string() }),
    async handler(ctx, args) {
      if (args.courseId) {
        const target = await getCourseRow(ctx, args.courseId);
        if (target.courseRole !== "course") {
          throw new Error("训练/导学容器不能设为当前主线，请从知识专栏进入练习");
        }
      }
      const db = ctx.db<typeof schema>();
      await loadSettings(ctx);
      await db
        .update(schema.settings)
        .set({
          currentCourseId: args.courseId,
          // 选 CEFR/目标课为当前课时同步起始层/目标画像。
          ...(args.courseId ? profileSyncForCourse(args.courseId) : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.settings.id, 1));
      if (args.courseId) {
        await db
          .update(schema.courses)
          .set({ active: 1, archived: 0, updatedAt: new Date() })
          .where(eq(schema.courses.id, args.courseId));
      }
      ctx.invalidateQueries();
      return { currentCourseId: args.courseId ?? "builtin-default" };
    },
  }),

  getCourseQueue: defineAction({
    description:
      "按课程顺序取一组混合学习卡（词/词块/句型/自定义）：本课到期抽查优先，再按引用顺序取未学新条目（每日量为课程级；sync 模式只从当前单元取）。onlyCourseReview=false 时全局到期项排在最前。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      limit: z.number().int().min(1).max(200).optional(),
      onlyCourseReview: z.boolean().optional(),
      localDate,
      tzOffsetMinutes,
    }),
    response: z.object({
      courseName: z.string(),
      dailyAmount: z.number(),
      dueInCourse: z.number(),
      dueGlobal: z.number(),
      todayNewLearned: z.number(),
      remainingNew: z.number(),
      queueDue: z.number(),
      dueBatches: z.number(),
      loadPlan: loadPlanShape,
      items: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          title: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
          exampleEn: z.string(),
          exampleZh: z.string(),
          example2En: z.string(),
          example2Zh: z.string(),
          facet: z.string(),
          note: z.string().nullable(),
          unitTitle: z.string(),
          itemType: z.string().nullable(),
          taskType: z.string().nullable(),
          skillChain: z.string().nullable(),
          payloadJson: z.string().nullable(),
          isNew: z.boolean(),
          suggestedDepth: z.string(),
          progress: progressShape.nullable(),
          gradePreviews: gradePreviewShape,
        }),
      ),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const allRefs = await courseRefs(ctx, course);
      const seenRefKeys = new Set<string>();
      const refs = allRefs.filter((r) => {
        const k = `${r.kind}:${r.itemId}`;
        if (seenRefKeys.has(k)) return false;
        seenRefKeys.add(k);
        return true;
      });
      const maps = await loadProgressMaps(ctx);
      const db = ctx.db<typeof schema>();
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const inCourse = new Set(refs.map((r) => `${r.kind}:${r.itemId}`));
      // 查阅条目（rule/root）不进学习队列、不计每日量。
      const dueRefs = refs.filter(
        (r) => !isReferenceRef(r, maps) && isDue(progressOf(r, maps), dueBefore),
      );
      // 全局到期（不在本课）：可选排在最前
      const globalDue: CourseRef[] = [];
      if (args.onlyCourseReview === false) {
        const pushGlobal = (kind: CourseRef["kind"], id: string, p: AnyProgressRow) => {
          if (!inCourse.has(`${kind}:${id}`) && isDue(p, dueBefore)) {
            globalDue.push({ kind, itemId: id, unitId: "", unitTitle: "全局到期", sortOrder: -1, note: null, meaningOverride: null });
          }
        };
        for (const [id, p] of maps.word) pushGlobal("word", String(id), p);
        for (const [id, p] of maps.chunk) pushGlobal("chunk", id, p);
        for (const [id, p] of maps.pattern) pushGlobal("pattern", id, p);
        for (const [id, p] of maps.custom) {
          if (!isReferenceItemType(maps.customItems.get(id)?.itemType)) {
            pushGlobal("custom", id, p);
          }
        }
        globalDue.sort(
          (a, b) =>
            (progressOf(a, maps)?.dueAt?.getTime() ?? 0) -
            (progressOf(b, maps)?.dueAt?.getTime() ?? 0),
        );
      }
      let fresh = refs.filter((r) => {
        if (isReferenceRef(r, maps)) return false;
        if (isLearnedRef(r, maps)) return false;
        const p = progressOf(r, maps);
        return !p || (p.reps === 0 && p.familiarity !== "known");
      });
      if (course.mode === "sync" && fresh.length > 0) {
        const currentUnit = fresh[0]?.unitId;
        fresh = fresh.filter((r) => r.unitId === currentUnit);
      }
      // 负荷联动：复习日/到期过载只调今日新词临时量，不改每日量；
      // 显式 limit 视为调用方明确要的量，不受联动下调。
      const settings = await loadSettings(ctx);
      const loadPlan = dailyLoadPlan({
        localDate: args.localDate,
        reviewWeekday: settings.reviewWeekday ?? null,
        loadOverrideDate: settings.loadOverrideDate ?? null,
        dailyAmount: course.dailyAmount,
        freshAvailable: fresh.length,
        due: dueRefs.length,
        reviewCap: settings.reviewCap,
      });
      const todayNewLearned = await firstLearnedToday(ctx, refs, args.localDate);
      const remainingNew = Math.max(0, loadPlan.plannedNew - todayNewLearned);
      const freshLimit = args.limit ?? remainingNew;
      // 单组复习上限（默认 40）：一组队列里到期项（全局+本课）封顶，
      // 超出的到期项留到下一组，不再一组塞满。
      const dueBudget = Math.max(1, settings.reviewCap);
      const globalPicked = globalDue.slice(0, dueBudget);
      const courseDuePicked = dueRefs.slice(
        0,
        Math.max(0, dueBudget - globalPicked.length),
      );
      const picked = [
        ...globalPicked.map((r) => ({ ref: r, isNew: false })),
        ...courseDuePicked.map((r) => ({ ref: r, isNew: false })),
        ...fresh.slice(0, freshLimit).map((r) => ({ ref: r, isNew: true })),
      ];
      const sentenceRows = await db.select().from(schema.userSentences);
      const sentenceByKey = new Map(
        sentenceRows.map((r) => [`${r.kind}:${r.itemId}`, r.sentence]),
      );
      const items = [];
      for (const { ref, isNew } of picked) {
        const display = await resolveRefDisplay(ref, maps);
        if (!display) continue;
        const p = progressOf(ref, maps);
        items.push({
          kind: ref.kind,
          itemId: ref.itemId,
          title: display.title,
          ipaUk: display.ipaUk,
          ipaUs: display.ipaUs,
          cefr: display.cefr,
          meaningsZh: display.meaningsZh,
          exampleEn: display.exampleEn,
          exampleZh: display.exampleZh,
          example2En: display.example2En,
          example2Zh: display.example2Zh,
          facet: display.facet,
          note: ref.note,
          unitTitle: ref.unitTitle,
          itemType:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.itemType ?? null)
              : null,
          taskType:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.taskType ?? null)
              : null,
          skillChain:
            ref.kind === "custom"
              ? (maps.customItems.get(ref.itemId)?.skillChain ?? null)
              : null,
          payloadJson:
            ref.kind === "custom"
              ? sanitizePayload(maps.customItems.get(ref.itemId)?.payloadJson ?? null)
              : null,
          isNew,
          suggestedDepth:
            p && "depth" in p && typeof p.depth === "string"
              ? p.depth
              : ref.kind === "word"
                ? defaultDepth(display.valueScore)
                : "D2",
          progress: withSentence(
            progressOut(p),
            sentenceByKey.get(`${ref.kind}:${ref.itemId}`),
          ),
          gradePreviews: gradePreviews(srsStateOf(p), display.cefr),
        });
      }
      const dueGlobal =
        [...maps.word.values(), ...maps.chunk.values(), ...maps.pattern.values()]
          .filter((p) => isDue(p, dueBefore)).length +
        [...maps.custom.entries()].filter(
          ([id, p]) =>
            isDue(p, dueBefore) &&
            !isReferenceItemType(maps.customItems.get(id)?.itemType),
        ).length;
      return {
        courseName: course.name,
        dailyAmount: course.dailyAmount,
        dueInCourse: dueRefs.length,
        dueGlobal,
        todayNewLearned,
        remainingNew,
        queueDue: globalPicked.length + courseDuePicked.length,
        dueBatches: Math.ceil((globalDue.length + dueRefs.length) / dueBudget) || 0,
        loadPlan,
        items,
      };
    },
  }),


  getCourseToday: defineAction({
    description:
      "今日页课程口径：当前课程今日新词数（与课程队列同一取法：sync 只看当前单元、每日量封顶）、本课到期数、今日已学（本课条目今日五步结算去重，不含测验/手动）、本课未来 30 天到期预测。词库是底座、练习以课程为准，今日数字全部只算本课引用与全局进度的交集。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      localDate,
      tzOffsetMinutes,
    }),
    response: z.object({
      courseId: z.string(),
      courseName: z.string(),
      todayNew: z.number(),
      todayNewLearned: z.number(),
      due: z.number(),
      queueDue: z.number(),
      queueTotal: z.number(),
      dueBatches: z.number(),
      taskTotal: z.number(),
      emptyReason: z.string(),
      activeCourseCount: z.number(),
      otherActiveDaily: z.number(),
      todayLearned: z.number(),
      loadPlan: loadPlanShape,
      reviewWeekday: z.number().nullable(),
      forecast30: z.array(
        z.object({
          date: z.string(),
          due: z.number(),
          words: z.number(),
          chunks: z.number(),
          patterns: z.number(),
          custom: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const refs = await courseRefs(ctx, course);
      const maps = await loadProgressMaps(ctx);
      const dueBefore = dueBeforeFor(args.localDate, args.tzOffsetMinutes);
      const summary = summarizeRefs(refs, maps, course.dailyAmount, args.localDate, dueBefore);
      // 今日新词与 getCourseQueue 同一取法，保证任务行数字与点开的队列一致。
      let fresh = refs.filter((r) => {
        if (isReferenceRef(r, maps)) return false;
        const p = progressOf(r, maps);
        return !p || (p.reps === 0 && p.familiarity !== "known");
      });
      if (course.mode === "sync" && fresh.length > 0) {
        const currentUnit = fresh[0]?.unitId;
        fresh = fresh.filter((r) => r.unitId === currentUnit);
      }
      const settings = await loadSettings(ctx);
      const loadPlan = dailyLoadPlan({
        localDate: args.localDate,
        reviewWeekday: settings.reviewWeekday ?? null,
        loadOverrideDate: settings.loadOverrideDate ?? null,
        dailyAmount: course.dailyAmount,
        freshAvailable: fresh.length,
        due: summary.due,
        reviewCap: settings.reviewCap,
      });
      const todayNewLearned = await firstLearnedToday(ctx, refs, args.localDate);
      const todayNew = Math.max(0, loadPlan.plannedNew - todayNewLearned);
      // 今日已学：本课条目今日五步结算（首学/复习/课程/词块/句型）去重。
      const inCourse = new Set(refs.map((r) => `${r.kind}:${r.itemId}`));
      const db = ctx.db<typeof schema>();
      const logs = await db
        .select()
        .from(schema.reviewLog)
        .where(eq(schema.reviewLog.localDate, args.localDate));
      const learnedToday = new Set<string>();
      for (const log of logs) {
        if (!["learn", "course", "review", "chunk", "pattern"].includes(log.mode)) continue;
        const key = `${log.kind}:${log.itemId}`;
        if (inCourse.has(key)) learnedToday.add(key);
      }
      // 本课 30 天到期预测（今天含逾期，与 getDueDay courseId 同一判定）。
      const tz = args.tzOffsetMinutes ?? 0;
      const seen = new Set<string>();
      const dueRows: { kind: string; dueLocalDate: string }[] = [];
      for (const ref of refs) {
        if (isReferenceRef(ref, maps)) continue;
        const key = `${ref.kind}:${ref.itemId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const row = progressOf(ref, maps);
        if (!row || !isScheduled(row) || !row.dueAt) continue;
        dueRows.push({
          kind: ref.kind,
          dueLocalDate: new Date(row.dueAt.getTime() - tz * 60000)
            .toISOString()
            .slice(0, 10),
        });
      }
      const forecast30 = Array.from({ length: 30 }, (_, i) => {
        const date = shiftDate(args.localDate, i);
        const inDay = dueRows.filter((r) =>
          i === 0 ? r.dueLocalDate <= date : r.dueLocalDate === date,
        );
        return {
          date,
          due: inDay.length,
          words: inDay.filter((r) => r.kind === "word").length,
          chunks: inDay.filter((r) => r.kind === "chunk").length,
          patterns: inDay.filter((r) => r.kind === "pattern").length,
          custom: inDay.filter((r) => r.kind === "custom").length,
        };
      });
      const queueDue = Math.min(summary.due, Math.max(1, settings.reviewCap));
      const taskTotal = todayNew + summary.due;
      const allCourses = await db.select().from(schema.courses);
      const activeCourses = allCourses.filter((c) => c.active !== 0 && c.archived === 0 && c.courseRole === "course");
      const emptyReason = taskTotal > 0 ? ""
        : loadPlan.isReviewDay && !loadPlan.overridden ? "今天是复习日，且本课没有到期复习"
        : course.dailyAmount <= 0 ? "本课每日量为 0，先去课程详情调每日量"
        : summary.total === 0 ? "本课还没有条目，先查词添加或导入材料"
        : summary.remaining <= 0 ? "本课已学完且没有到期复习"
        : todayNewLearned >= loadPlan.plannedNew && loadPlan.plannedNew > 0 ? `今日新词 ${loadPlan.plannedNew} 条已学完，明天继续`
        : loadPlan.reason || "今天本课没有新词和到期复习";
      return {
        courseId: course.id,
        courseName: course.name,
        todayNew,
        todayNewLearned,
        due: summary.due,
        queueDue,
        queueTotal: todayNew + queueDue,
        dueBatches: summary.due > 0 ? Math.ceil(summary.due / Math.max(1, settings.reviewCap)) : 0,
        taskTotal,
        emptyReason,
        activeCourseCount: activeCourses.length,
        otherActiveDaily: activeCourses.filter((c) => c.id !== course.id).reduce((a, c) => a + c.dailyAmount, 0),
        todayLearned: learnedToday.size,
        loadPlan,
        reviewWeekday: settings.reviewWeekday ?? null,
        forecast30,
      };
    },
  }),

  createCustomCourse: defineAction({
    description:
      "新建一门我的课程（命名建空课，可同时把词库详情里的一条加入）：只写课程、默认单元与引用，不动全局进度；active=false 时不加入在学不计负荷，之后课内查词添加（底座为主），或导入材料/词表匹配追加。组课请用 createBaseCourse。",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      courseType: z
        .enum(["vocabulary", "chunk", "sentence", "passage", "dialogue", "mixed", "skill"])
        .default("vocabulary"),
      active: z.boolean().default(true),
      item: z
        .object({
          kind: z.enum(["word", "chunk", "pattern", "custom"]),
          itemId: z.string().min(1).max(80),
        })
        .optional(),
    }),
    response: z.object({ courseId: z.string(), added: z.boolean() }),
    async handler(ctx, args) {
      await assertCourseNameAvailable(ctx, args.name);
      if (args.item) {
        const maps = await loadProgressMaps(ctx);
        if (!(await refExists(args.item.kind, args.item.itemId, new Set(maps.customItems.keys())))) {
          throw new Error("词库中没有这一条，未建课");
        }
      }
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const courseId = `course-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const rows = await db.select().from(schema.courses);
      await db.insert(schema.courses).values({
        id: courseId,
        name: args.name,
        type: "custom",
        builtinKey: null,
        sourceKind: "snapshot",
        coverColor: "blue",
        coverIcon: "book",
        dailyAmount: 12,
        mode: "quota",
        courseType: args.courseType,
        skillChain: args.courseType === "skill" ? "generic" : null,
        sortOrder: rows.reduce((m, r) => Math.max(m, r.sortOrder), 0) + 1,
        archived: 0,
        active: args.active ? 1 : 0,
        createdAt: now,
        updatedAt: now,
      });
      // 空课也建默认单元：详情可改单元名，词库加入/导入追加有落点。
      const unitId = `${courseId}-unit-1`;
      await db.insert(schema.courseUnits).values({
        id: unitId,
        courseId,
        title: "未分组",
        sortOrder: 0,
      });
      let added = false;
      if (args.item) {
        await db.insert(schema.courseItems).values({
          courseId,
          unitId,
          kind: args.item.kind,
          itemId: args.item.itemId,
          sortOrder: 0,
        }).onConflictDoNothing();
        added = true;
      }
      // 同名新建清墓碑（批3）：显式建课即复活意愿。
      await clearCourseTombstones(ctx, [args.name]);
      ctx.invalidateQueries();
      return { courseId, added };
    },
  }),

  previewBaseCourse: defineAction({
    description:
      "底座组课预览（主路，只读）：筛选条件只决定浏览范围，默认只收搜索勾选 picked，rule.useFilter 为真（整包加入/预设包）才把符合条件的整包并入总数；返回合计总数、符合条件整包条数与构成、勾选额外/已在包内拆解、已学数、前 60 条清单（已学/已在包内标示）与主题类别筛选项。可传 packRule 给搜索结果标示已在整包内。底座有的不导入，只建引用。",
    request: z.object({
      rule: baseRuleSchema,
      // 已加入整包的规则（搜索预览用）：样本行据此标示已在包内。
      packRule: baseRuleSchema.optional(),
    }),
    response: z.object({
      total: z.number(),
      filterTotal: z.number(),
      filterCounts: z.object({
        word: z.number(),
        chunk: z.number(),
        pattern: z.number(),
      }),
      pickedExtra: z.number(),
      pickedInPack: z.array(z.string()),
      excludedApplied: z.number(),
      learned: z.number(),
      counts: z.object({
        word: z.number(),
        chunk: z.number(),
        pattern: z.number(),
      }),
      summary: z.string(),
      sample: z.array(
        z.object({
          kind: z.enum(["word", "chunk", "pattern"]),
          itemId: z.string(),
          title: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
          facet: z.string(),
          valueScore: z.number(),
          learned: z.boolean(),
          inPack: z.boolean(),
        }),
      ),
      topics: z.array(
        z.object({ value: z.string(), label: z.string(), count: z.number() }),
      ),
      categories: z.array(
        z.object({ value: z.string(), count: z.number() }),
      ),
    }),
    async handler(ctx, args) {
      const rule = normalizeBaseRule(args.rule);
      const result = await evaluateBaseRule(ctx, rule);
      let sample = result.sample;
      let pickedInPack = rule.useFilter ? result.pickedInFilter : [];
      if (args.packRule) {
        const packRule = normalizeBaseRule(args.packRule);
        if (packRule.useFilter) {
          const pack = await evaluateBaseRule(ctx, packRule, undefined, 0);
          const packKeys = new Set(
            pack.refs.map((ref) => `${ref.kind}:${ref.itemId}`),
          );
          sample = result.sample.map((item) => ({
            ...item,
            inPack: packKeys.has(`${item.kind}:${item.itemId}`),
          }));
          pickedInPack = rule.picked
            .map((p) => `${p.kind}:${p.itemId}`)
            .filter((key) => packKeys.has(key));
        }
      }
      return {
        total: result.total,
        filterTotal: result.filterTotal,
        filterCounts: result.filterCounts,
        pickedExtra: result.pickedExtra,
        pickedInPack,
        excludedApplied: result.excludedApplied,
        learned: result.learned,
        counts: result.counts,
        summary: describeBaseRule(rule),
        sample,
        topics: result.topics,
        categories: result.categories,
      };
    },
  }),

  previewBasePresets: defineAction({
    description:
      "底座组课常用包条数（只读）：批量算多条组课规则各自的命中总数，供预设卡点选前明示条数；与 previewBaseCourse 同一筛选口径，不写任何数据。",
    request: z.object({ rules: z.array(baseRuleSchema).min(1).max(12) }),
    response: z.object({ totals: z.array(z.number()) }),
    async handler(ctx, args) {
      const maps = await loadProgressMaps(ctx);
      const totals: number[] = [];
      for (const raw of args.rules) {
        const result = await evaluateBaseRule(ctx, normalizeBaseRule(raw), maps, 0);
        totals.push(result.total);
      }
      return { totals };
    },
  }),

  createBaseCourse: defineAction({
    description:
      "从底座组课生成课程（主路）：mode=rule 保存筛选条件为动态规则课（内容随底座/进度更新，口径同内置切片）；mode=snapshot 把当前命中清单固化为引用快照并自动分单元。只建引用不复制词条、不动全局进度；默认不加入在学不抢主线，setCurrent 时设为当前并加入在学。",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      rule: baseRuleSchema,
      mode: z.enum(["rule", "snapshot"]),
      dailyAmount: z.number().int().min(1).max(200).default(12),
      setCurrent: z.boolean().default(false),
    }),
    response: z.object({
      courseId: z.string(),
      total: z.number(),
      learned: z.number(),
      units: z.number(),
      isRule: z.boolean(),
    }),
    async handler(ctx, args) {
      await assertCourseNameAvailable(ctx, args.name);
      const rule = normalizeBaseRule(args.rule);
      const result = await evaluateBaseRule(ctx, rule, undefined, 0);
      if (result.total === 0) {
        throw new Error("当前条件没有命中条目，放宽筛选或先勾选几条再生成");
      }
      if (args.mode === "snapshot" && result.total > 5000) {
        throw new Error(
          `快照课命中 ${result.total} 条太多了：加条件/设上限收窄，或改用规则课（动态生成不限量）`,
        );
      }
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const courseId = `course-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const rows = await db.select({ sortOrder: schema.courses.sortOrder }).from(schema.courses);
      const maxSort = rows.reduce((m, r) => Math.max(m, r.sortOrder), 0);
      const courseType =
        rule.kinds.length === 1 && rule.kinds[0] === "word"
          ? "vocabulary"
          : rule.kinds.length === 1 && (rule.kinds[0] === "chunk" || rule.kinds[0] === "pattern")
            ? "chunk"
            : "mixed";
      await db.insert(schema.courses).values({
        id: courseId,
        name: args.name,
        type: "custom",
        builtinKey: null,
        courseType,
        sourceKind: args.mode === "rule" ? "rule" : "snapshot",
        ruleJson: args.mode === "rule" ? JSON.stringify(rule) : null,
        courseRole: "course",
        coverColor: "blue",
        coverIcon: "layers",
        dailyAmount: args.dailyAmount,
        mode: "quota",
        sortOrder: maxSort + 1,
        archived: 0,
        active: args.setCurrent ? 1 : 0,
        createdAt: now,
        updatedAt: now,
      });
      let units = 0;
      if (args.mode === "snapshot") {
        // 批量多行插入：几千条引用逐条 await 会让生成等十几秒。
        const unitIds = new Map<string, string>();
        const unitRows: (typeof schema.courseUnits.$inferInsert)[] = [];
        for (const ref of result.refs) {
          if (!unitIds.has(ref.unitId)) {
            const unitId = `${courseId}-${ref.unitId}`;
            unitIds.set(ref.unitId, unitId);
            unitRows.push({
              id: unitId,
              courseId,
              title: ref.unitTitle,
              sortOrder: unitIds.size - 1,
            });
          }
        }
        units = unitIds.size;
        if (unitRows.length > 0) {
          await db.insert(schema.courseUnits).values(unitRows);
        }
        for (let i = 0; i < result.refs.length; i += 200) {
          await db.insert(schema.courseItems).values(
            result.refs.slice(i, i + 200).map((ref) => ({
              courseId,
              unitId: unitIds.get(ref.unitId) ?? null,
              kind: ref.kind,
              itemId: ref.itemId,
              sortOrder: ref.sortOrder,
            })),
          ).onConflictDoNothing();
        }
      } else {
        units = new Set(result.refs.map((r) => r.unitId)).size;
      }
      if (args.setCurrent) {
        await loadSettings(ctx);
        await db
          .update(schema.settings)
          .set({ currentCourseId: courseId, updatedAt: new Date() })
          .where(eq(schema.settings.id, 1));
      }
      await clearCourseTombstones(ctx, [args.name]);
      ctx.invalidateQueries();
      return {
        courseId,
        total: result.total,
        learned: result.learned,
        units,
        isRule: args.mode === "rule",
      };
    },
  }),

  freezeRuleCourse: defineAction({
    description:
      "把规则课转为快照课：把当前动态命中的清单固化为单元+引用，清除筛选条件，之后可查词添加/删条目/导入材料追加；条目与全局进度不变。",
    request: z.object({ courseId: z.string().min(1).max(80) }),
    response: z.object({
      ok: z.boolean(),
      total: z.number(),
      units: z.number(),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const rule = parseBaseRule(course.ruleJson);
      if (!rule) throw new Error("这不是规则课，无需转快照");
      const refs = await courseRefs(ctx, course);
      if (refs.length > 5000) {
        throw new Error(
          `当前命中 ${refs.length} 条太多了，先在组课时加条件/设上限，或保持规则课`,
        );
      }
      const db = ctx.db<typeof schema>();
      const unitIds = new Map<string, string>();
      const unitRows: (typeof schema.courseUnits.$inferInsert)[] = [];
      for (const ref of refs) {
        if (!unitIds.has(ref.unitId)) {
          const unitId = `${course.id}-${ref.unitId}`;
          unitIds.set(ref.unitId, unitId);
          unitRows.push({
            id: unitId,
            courseId: course.id,
            title: ref.unitTitle,
            sortOrder: unitIds.size - 1,
          });
        }
      }
      if (unitRows.length > 0) {
        await db.insert(schema.courseUnits).values(unitRows);
      }
      for (let i = 0; i < refs.length; i += 200) {
        await db.insert(schema.courseItems).values(
          refs.slice(i, i + 200).map((ref) => ({
            courseId: course.id,
            unitId: unitIds.get(ref.unitId) ?? null,
            kind: ref.kind,
            itemId: ref.itemId,
            sortOrder: ref.sortOrder,
          })),
        ).onConflictDoNothing();
      }
      await db
        .update(schema.courses)
        .set({ ruleJson: null, sourceKind: "snapshot", updatedAt: new Date() })
        .where(eq(schema.courses.id, course.id));
      ctx.invalidateQueries();
      return { ok: true, total: refs.length, units: unitIds.size };
    },
  }),

  addItemToCourse: defineAction({
    description:
      "把词库里的一条（单词/词块/句型/自定义）加入一门我的课程：只加引用、去重，不复制词条与进度；内置课程按规则生成不可手动加入。词库详情「加入课程」用。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      kind: z.enum(["word", "chunk", "pattern", "custom"]),
      itemId: z.string().min(1).max(80),
      // 指定落入单元（删条目撤销恢复原单元用）；缺省落最后一个单元。
      unitId: z.string().min(1).max(120).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      alreadyIn: z.boolean(),
      courseName: z.string(),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按规则生成，请加入我的课程");
      }
      assertNotRuleCourse(course);
      // 校验条目真实存在于底座，避免悬空引用。
      const { wordById, chunkById, patternById } = await dataset();
      const db = ctx.db<typeof schema>();
      const exists =
        args.kind === "word"
          ? wordById.has(Number(args.itemId))
          : args.kind === "chunk"
            ? chunkById.has(args.itemId)
            : args.kind === "pattern"
              ? patternById.has(args.itemId)
              : (await db.select().from(schema.customItems).where(eq(schema.customItems.id, args.itemId))).length > 0;
      if (!exists) throw new Error("词库中没有这一条");
      const items = await db
        .select()
        .from(schema.courseItems)
        .where(eq(schema.courseItems.courseId, course.id));
      if (items.some((i) => i.kind === args.kind && i.itemId === args.itemId)) {
        return { ok: true, alreadyIn: true, courseName: course.name };
      }
      const units = await db
        .select()
        .from(schema.courseUnits)
        .where(eq(schema.courseUnits.courseId, course.id))
        .orderBy(asc(schema.courseUnits.sortOrder));
      let unitId =
        (args.unitId && units.some((u) => u.id === args.unitId)
          ? args.unitId
          : undefined) ?? units[units.length - 1]?.id;
      if (!unitId) {
        unitId = `${course.id}-unit-${Date.now().toString(36)}`;
        await db.insert(schema.courseUnits).values({
          id: unitId,
          courseId: course.id,
          title: "未分组",
          sortOrder: 0,
        });
      }
      await db.insert(schema.courseItems).values({
        courseId: course.id,
        unitId,
        kind: args.kind,
        itemId: args.itemId,
        sortOrder: items.reduce((m, i) => Math.max(m, i.sortOrder), -1) + 1,
      }).onConflictDoNothing();
      ctx.invalidateQueries();
      return { ok: true, alreadyIn: false, courseName: course.name };
    },
  }),

  searchCourseCandidates: defineAction({
    description:
      "课内查词添加的候选搜索：在一门我的课程里跨词库 11,000 词 + 1,100 词块 + 400 句型按关键词（英文/中文）查找，可按类型（全部/词/词块/句型）、CEFR 层级与主题/类别筛选浏览；每条标示是否已在课内与是否已学，附三类命中计数。只读，不写引用与进度；内置课程按规则生成不开放。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      query: z.string().max(80).default(""),
      kind: z.enum(["all", "word", "chunk", "pattern"]).default("all"),
      cefr: z.string().max(4).default(""),
      facet: z.string().max(30).default(""),
      page: z.number().int().min(0).max(1000).default(0),
      pageSize: z.number().int().min(5).max(60).default(30),
    }),
    response: z.object({
      total: z.number(),
      counts: z.object({
        word: z.number(),
        chunk: z.number(),
        pattern: z.number(),
      }),
      facets: z.array(z.string()),
      items: z.array(
        z.object({
          kind: z.enum(["word", "chunk", "pattern"]),
          itemId: z.string(),
          title: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
          facet: z.string(),
          inCourse: z.boolean(),
          learned: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按词库规则生成，不开放查词添加；请从底座组一门自己的课");
      }
      assertNotRuleCourse(course);
      const db = ctx.db<typeof schema>();
      const [existing, maps, data] = await Promise.all([
        db
          .select()
          .from(schema.courseItems)
          .where(eq(schema.courseItems.courseId, course.id)),
        loadProgressMaps(ctx),
        dataset(),
      ]);
      const inCourseSet = new Set(existing.map((i) => `${i.kind}:${i.itemId}`));
      interface Candidate {
        kind: "word" | "chunk" | "pattern";
        itemId: string;
        title: string;
        ipaUk: string;
        ipaUs: string;
        cefr: string;
        meaningsZh: string;
        facet: string;
        extra: string;
        order: number;
      }
      const categoryRank = (order: string[], name: string) => {
        const i = order.indexOf(name);
        return i < 0 ? order.length : i;
      };
      const candidates: Candidate[] = [
        ...data.words.map((w) => ({
          kind: "word" as const,
          itemId: String(w.id),
          title: w.word,
          ipaUk: w.ipaUk,
          ipaUs: w.ipaUs,
          cefr: w.cefr,
          meaningsZh: w.meaningsZh,
          facet: w.topic,
          extra: w.wordType,
          order: w.queueNo,
        })),
        ...data.chunks.map((c) => ({
          kind: "chunk" as const,
          itemId: c.id,
          title: c.chunk,
          ipaUk: c.ipaUk,
          ipaUs: c.ipaUs,
          cefr: c.cefr,
          meaningsZh: displayChunkMeanings(c.meaningsZh),
          facet: c.category,
          extra: `${c.subcategory} ${c.chunkType}`,
          order: categoryRank(CHUNK_CATEGORY_ORDER, c.category) * 100000,
        })),
        ...data.patterns.map((p) => ({
          kind: "pattern" as const,
          itemId: p.id,
          title: p.pattern,
          ipaUk: "",
          ipaUs: "",
          cefr: p.cefr,
          meaningsZh: displayChunkMeanings(p.meaningsZh),
          facet: p.category,
          extra: `${p.group} ${p.subcategory}`,
          order:
            (p.group === "搭配句型" ? 0 : 1000000) +
            categoryRank(
              p.group === "搭配句型" ? CHUNK_CATEGORY_ORDER : PATTERN_CATEGORY_ORDER,
              p.category,
            ) *
              100000,
        })),
      ];
      const rawQuery = args.query.trim();
      const q = rawQuery.toLowerCase();
      const matchesQuery = (c: Candidate): boolean => {
        if (args.cefr && c.cefr !== args.cefr) return false;
        if (!q) return true;
        return (
          c.title.toLowerCase().includes(q) ||
          c.meaningsZh.includes(rawQuery) ||
          c.facet.includes(rawQuery) ||
          c.extra.includes(rawQuery)
        );
      };
      const counts = { word: 0, chunk: 0, pattern: 0 };
      for (const c of candidates) {
        if (matchesQuery(c)) counts[c.kind] += 1;
      }
      // 主题/类别筛选项只随所选类型给出（全部时不筛类别）。
      const facets =
        args.kind === "all"
          ? []
          : [
              ...new Set(
                candidates.filter((c) => c.kind === args.kind).map((c) => c.facet),
              ),
            ].filter(Boolean);
      if (args.kind === "chunk") {
        facets.sort(
          (a, b) =>
            categoryRank(CHUNK_CATEGORY_ORDER, a) -
            categoryRank(CHUNK_CATEGORY_ORDER, b),
        );
      }
      const kindOrder = { word: 0, chunk: 1, pattern: 2 } as const;
      const rank = (c: Candidate): number => {
        if (!q) return 0;
        const title = c.title.toLowerCase();
        return title === q ? 0 : title.startsWith(q) ? 1 : 2;
      };
      const matched = candidates
        .filter(
          (c) =>
            (args.kind === "all" || c.kind === args.kind) &&
            (!args.facet || args.kind === "all" || c.facet === args.facet) &&
            matchesQuery(c),
        )
        .sort(
          (a, b) =>
            rank(a) - rank(b) ||
            cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
            kindOrder[a.kind] - kindOrder[b.kind] ||
            a.order - b.order ||
            a.title.localeCompare(b.title),
        );
      const page = matched.slice(
        args.page * args.pageSize,
        (args.page + 1) * args.pageSize,
      );
      return {
        total: matched.length,
        counts,
        facets,
        items: page.map((c) => ({
          kind: c.kind,
          itemId: c.itemId,
          title: c.title,
          ipaUk: c.ipaUk,
          ipaUs: c.ipaUs,
          cefr: c.cefr,
          meaningsZh: c.meaningsZh,
          facet: c.facet,
          inCourse: inCourseSet.has(`${c.kind}:${c.itemId}`),
          learned: isLearnedRef({ kind: c.kind, itemId: c.itemId }, maps),
        })),
      };
    },
  }),

  addItemsToCourse: defineAction({
    description:
      "把查词选中的多条（词/词块/句型）批量加入一门我的课程的指定单元：只加引用、逐条去重（已在课内跳过并计数），不复制词条、不动全局进度（同词多课只学一次）；返回实际加入清单供撤销。内置课程不可加入。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      unitId: z.string().min(1).max(120).optional(),
      items: z
        .array(
          z.object({
            kind: z.enum(["word", "chunk", "pattern"]),
            itemId: z.string().min(1).max(80),
          }),
        )
        .min(1)
        .max(200),
    }),
    response: z.object({
      added: z.array(
        z.object({
          kind: z.enum(["word", "chunk", "pattern"]),
          itemId: z.string(),
        }),
      ),
      skipped: z.number(),
      unitId: z.string(),
      courseName: z.string(),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按规则生成，请加入我的课程");
      }
      assertNotRuleCourse(course);
      const { wordById, chunkById, patternById } = await dataset();
      const db = ctx.db<typeof schema>();
      const seen = new Set<string>();
      const wanted = args.items.filter((i) => {
        const key = `${i.kind}:${i.itemId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      for (const item of wanted) {
        const exists =
          item.kind === "word"
            ? wordById.has(Number(item.itemId))
            : item.kind === "chunk"
              ? chunkById.has(item.itemId)
              : patternById.has(item.itemId);
        if (!exists) throw new Error("词库中没有这一条");
      }
      const existing = await db
        .select()
        .from(schema.courseItems)
        .where(eq(schema.courseItems.courseId, course.id));
      const existingSet = new Set(existing.map((i) => `${i.kind}:${i.itemId}`));
      const toAdd = wanted.filter(
        (i) => !existingSet.has(`${i.kind}:${i.itemId}`),
      );
      const units = await db
        .select()
        .from(schema.courseUnits)
        .where(eq(schema.courseUnits.courseId, course.id))
        .orderBy(asc(schema.courseUnits.sortOrder));
      let unitId =
        (args.unitId && units.some((u) => u.id === args.unitId)
          ? args.unitId
          : undefined) ?? units[units.length - 1]?.id;
      if (!unitId) {
        unitId = `${course.id}-unit-${Date.now().toString(36)}`;
        await db.insert(schema.courseUnits).values({
          id: unitId,
          courseId: course.id,
          title: "未分组",
          sortOrder: 0,
        });
      }
      let sortOrder =
        existing.reduce((max, i) => Math.max(max, i.sortOrder), -1) + 1;
      for (const item of toAdd) {
        await db.insert(schema.courseItems).values({
          courseId: course.id,
          unitId,
          kind: item.kind,
          itemId: item.itemId,
          sortOrder: sortOrder++,
        }).onConflictDoNothing();
      }
      ctx.invalidateQueries();
      return {
        added: toAdd,
        skipped: wanted.length - toAdd.length,
        unitId,
        courseName: course.name,
      };
    },
  }),

  removeCourseItems: defineAction({
    description:
      "从一门我的课程批量移除多条引用（查词添加的撤销用）：只删课内引用，不删词条、不动全局进度。内置课程不可删条目。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      items: z
        .array(
          z.object({
            kind: z.enum(["word", "chunk", "pattern", "custom"]),
            itemId: z.string().min(1).max(80),
          }),
        )
        .min(1)
        .max(200),
    }),
    response: z.object({ ok: z.boolean(), removed: z.number() }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按词库规则生成，条目不可删；想自由编辑请从底座组一门自己的课");
      }
      assertNotRuleCourse(course);
      const db = ctx.db<typeof schema>();
      let removed = 0;
      for (const item of args.items) {
        const rows = await db
          .select({ id: schema.courseItems.id })
          .from(schema.courseItems)
          .where(
            and(
              eq(schema.courseItems.courseId, course.id),
              eq(schema.courseItems.kind, item.kind),
              eq(schema.courseItems.itemId, item.itemId),
            ),
          );
        if (rows.length === 0) continue;
        await db
          .delete(schema.courseItems)
          .where(
            and(
              eq(schema.courseItems.courseId, course.id),
              eq(schema.courseItems.kind, item.kind),
              eq(schema.courseItems.itemId, item.itemId),
            ),
          );
        removed += rows.length;
      }
      if (removed > 0) await clearCourseSessions(ctx, [course.id], args.items.map((i) => `${i.kind}:${i.itemId}`));
      ctx.invalidateQueries();
      return { ok: true, removed };
    },
  }),

  removeCourseItem: defineAction({
    description:
      "从一门我的课程移除一条：只删课内引用，不删词条、不动全局进度与生熟本（同词在其他课与词库照常）；返回原单元 id 供撤销恢复。内置课程按规则生成不可删条目。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      kind: z.enum(["word", "chunk", "pattern", "custom"]),
      itemId: z.string().min(1).max(80),
    }),
    response: z.object({
      ok: z.boolean(),
      removed: z.number(),
      unitId: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按词库规则生成，条目不可删；想自由编辑请从底座组一门自己的课");
      }
      assertNotRuleCourse(course);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.courseItems)
        .where(
          and(
            eq(schema.courseItems.courseId, course.id),
            eq(schema.courseItems.kind, args.kind),
            eq(schema.courseItems.itemId, args.itemId),
          ),
        );
      if (rows.length === 0) return { ok: true, removed: 0, unitId: null };
      await db
        .delete(schema.courseItems)
        .where(
          and(
            eq(schema.courseItems.courseId, course.id),
            eq(schema.courseItems.kind, args.kind),
            eq(schema.courseItems.itemId, args.itemId),
          ),
        );
      await clearCourseSessions(ctx, [course.id], [`${args.kind}:${args.itemId}`]);
      ctx.invalidateQueries();
      return { ok: true, removed: rows.length, unitId: rows[0]?.unitId ?? null };
    },
  }),

  renameCourseUnit: defineAction({
    description:
      "给一门我的课程的单元改名：只改单元标题，不动条目与进度。内置课程单元按规则生成不可改名。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      unitId: z.string().min(1).max(120),
      title: z.string().trim().min(1).max(120),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按词库规则生成，单元不可改名；想自由编辑请从底座组一门自己的课");
      }
      assertNotRuleCourse(course);
      const db = ctx.db<typeof schema>();
      const units = await db
        .select()
        .from(schema.courseUnits)
        .where(
          and(
            eq(schema.courseUnits.id, args.unitId),
            eq(schema.courseUnits.courseId, course.id),
          ),
        );
      if (units.length === 0) throw new Error("单元不存在");
      await db
        .update(schema.courseUnits)
        .set({ title: args.title })
        .where(eq(schema.courseUnits.id, args.unitId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  appendCourseImport: defineAction({
    description:
      "把导入预览的条目追加进一门已有的我的课程（如新建空课）：新建单元行承载追加内容、已有引用去重，只写引用与新建条目，不动课程名/每日量/在学/当前与任何进度；返回可撤销批次，撤销只删追加部分。内置课程不可追加。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      decisions: z.array(importDecisionSchema).min(1).max(8000),
    }),
    response: z.object({
      courseId: z.string(),
      batchId: z.string().nullable(),
      report: importReportShape,
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") {
        throw new Error("内置课程按词库规则生成不可追加；请导入到一门自己的课");
      }
      assertNotRuleCourse(course);
      const result = await appendImportToCourse(ctx, course.id, args.decisions, {
        forceNewUnits: true,
      });
      ctx.invalidateQueries();
      return { courseId: course.id, ...result };
    },
  }),

  previewCourseImport: defineAction({
    description:
      "导入材料/词表匹配解析预览：材料只收短文/情景对话/句子/技能任务/混合，词汇/词块为次要的词表匹配（粘贴外部词表自动匹配底座只建引用、未匹配建自定义扩展）；解析文本/Markdown/CSV/JSON（旧七型导出 v3/v2/v1 兼容，词汇/词块型自动走词表匹配），返回逐条匹配状态、校验错误与警告行号、去重与已学计数；自动识别只给 suggestedType 建议，须用户确认。",
    request: z.object({
      text: z.string().min(1).max(400000),
      courseType: z
        .enum(["vocabulary", "chunk", "sentence", "passage", "dialogue", "mixed", "skill"])
        .default("vocabulary"),
      targetCourseId: z.string().max(80).optional(),
    }),
    response: z.object({
      name: z.string(),
      courseType: z.string(),
      suggestedType: z.string(),
      skillChain: z.string().nullable(),
      rule: z.record(z.string(), z.unknown()).nullable(),
      sourceKind: z.string().nullable(),
      dailyAmount: z.number().nullable(),
      mode: z.string().nullable(),
      coverColor: z.string().nullable(),
      coverIcon: z.string().nullable(),
      errors: z.array(z.object({ line: z.number(), message: z.string() })),
      warnings: z.array(z.object({ line: z.number(), message: z.string() })),
      summary: z.object({
        total: z.number(),
        matched: z.number(),
        matchedBase: z.number(),
        matchedCustom: z.number(),
        unmatched: z.number(),
        duplicate: z.number(),
        learned: z.number(),
        inOtherCourses: z.number(),
        inCourse: z.number(),
        units: z.number(),
        errors: z.number(),
        warnings: z.number(),
      }),
      entries: z.array(
        z.object({
          index: z.number(),
          unitTitle: z.string(),
          term: z.string(),
          meaning: z.string(),
          kindHint: z.string(),
          itemIdHint: z.string(),
          status: z.string(),
          matchedKind: z.string().nullable(),
          matchedId: z.string().nullable(),
          matchedTitle: z.string(),
          matchVia: z.string(),
          inCourse: z.boolean(),
          learned: z.boolean(),
          inOtherCourses: z.number(),
          candidates: z.array(
            z.object({
              id: z.number(),
              word: z.string(),
              cefr: z.string(),
              meaningsZh: z.string(),
            }),
          ),
          itemType: z.string(),
          taskType: z.string().nullable(),
          skillChain: z.string().nullable(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          exampleEn: z.string(),
          exampleZh: z.string(),
          note: z.string(),
          payloadJson: z.string().nullable(),
          line: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      return importPreview(ctx, args.text, args.courseType as ImportCourseType, args.targetCourseId);
    },
  }),

  commitCourseImport: defineAction({
    description:
      "导入材料/词表匹配确认生成：材料五型（短文/情景对话/句子/技能任务/混合）带结构化载荷与内容哈希去重，词汇/词块走词表匹配只建底座引用（未匹配建自定义扩展、复用不重复建）；只写引用与新建条目，不动已有进度，默认不设当前不加入在学不抢主线；手动导入清除同名删除墓碑；返回报告与可撤销批次。",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      coverColor: z.string().max(20).default("blue"),
      coverIcon: z.string().max(20).default("book"),
      dailyAmount: z.number().int().min(1).max(200).default(12),
      mode: z.enum(["sync", "quota"]).default("quota"),
      unitMode: z.enum(["headings", "everyN", "none"]).default("headings"),
      unitSize: z.number().int().min(1).max(200).default(20),
      setCurrent: z.boolean().default(false),
      active: z.boolean().default(false),
      courseType: z
        .enum(["vocabulary", "chunk", "sentence", "passage", "dialogue", "mixed", "skill"])
        .default("vocabulary"),
      skillChain: z
        .enum(["reading", "listening", "speaking", "writing", "syntax", "function", "connectors", "generic"])
        .nullable()
        .optional(),
      decisions: z.array(importDecisionSchema).min(1).max(8000),
    }),
    response: z.object({
      courseId: z.string(),
      batchId: z.string(),
      report: importReportShape,
    }),
    async handler(ctx, args) {
      await assertCourseNameAvailable(ctx, args.name);
      const result = await importCommit(ctx, {
        ...args,
        active: args.active || args.setCurrent,
        explicit: true,
      });
      ctx.invalidateQueries();
      return result;
    },
  }),

  importPresetCourses: defineAction({
    description:
      "【内部治理·种子导入，知识判分池为空时界面有显式入口】导入六门预置课程（写作课/拼读解码课/构词法课/功能词课/口语话题课/阅读课）：匹配基座词块句型单词的条目走引用（说明进课内备注），规则/任务/框架条目建自定义词条；全部 sync 按单元推进、不设当前、不加入在学。幂等：已有同名课程逐门跳过；导入批次可撤销，不动现有进度与备考设置。",
    request: z.object({}),
    response: z.object({
      courses: z.array(
        z.object({
          name: z.string(),
          already: z.boolean(),
          courseId: z.string().nullable(),
          batchId: z.string().nullable(),
          units: z.number(),
          report: z
            .object({
              total: z.number(),
              imported: z.number(),
              matched: z.number(),
              createdCustom: z.number(),
              reusedCustom: z.number(),
              skipped: z.number(),
              units: z.number(),
            })
            .nullable(),
        }),
      ),
    }),
    async handler(ctx) {
      const result = await importPresetCoursesCore(ctx);
      ctx.invalidateQueries();
      return result;
    },
  }),

  importBookCourses: defineAction({
    description:
      "【内部治理·种子导入，界面无入口】导入《90天》全书分类课程：现有六门（拼读解码/构词法/功能词/口语话题/阅读/写作）只追加扩充单元，新建词汇系统/词块句型/句法骨架/听力/纠错与错误日志/学习方法与复盘/场景应用七门；匹配基座走引用、任务规则条目建自定义；全部 sync、不设当前、不加入在学。幂等：已有单元跳过、引用去重；导入批次可撤销，不动现有进度与备考设置。",
    request: z.object({}),
    response: z.object({
      courses: z.array(
        z.object({
          name: z.string(),
          kind: z.string(),
          courseId: z.string().nullable(),
          batchId: z.string().nullable(),
          units: z.number(),
          report: z
            .object({
              total: z.number(),
              imported: z.number(),
              matched: z.number(),
              createdCustom: z.number(),
              reusedCustom: z.number(),
              skipped: z.number(),
              units: z.number(),
            })
            .nullable(),
        }),
      ),
    }),
    async handler(ctx) {
      const result = await importBookCoursesCore(ctx);
      ctx.invalidateQueries();
      return result;
    },
  }),

  importRootsCourse: defineAction({
    description:
      "【内部治理·种子导入，界面无入口】导入词根词缀课（五张词根词缀图谱原创重组）：36 词根按启蒙10/进阶8/学术12/高频补全6分层，每根自定义卡+词族锚点引用基座，另含学术16前缀与后缀按词性分组、单词树10棵、猜词拆解8条；sync 每日8、不设当前、不加入在学不计负荷。幂等：已存在只追加缺失单元，导入批次可撤销，不动现有进度与备考设置。",
    request: z.object({}),
    response: z.object({
      name: z.string(),
      already: z.boolean(),
      courseId: z.string().nullable(),
      batchId: z.string().nullable(),
      units: z.number(),
      roots: z.number(),
      report: z
        .object({
          total: z.number(),
          imported: z.number(),
          matched: z.number(),
          createdCustom: z.number(),
          reusedCustom: z.number(),
          skipped: z.number(),
          units: z.number(),
        })
        .nullable(),
    }),
    async handler(ctx) {
      const result = await importRootsCourseCore(ctx);
      ctx.invalidateQueries();
      return result;
    },
  }),

  restructureCourses: defineAction({
    description:
      "【内部治理·一次性重构，知识判分池为空时界面显式导入后调用】重构+内容有机整合（幂等）：三面孔合并与五表落地后，按概念注册表有机整合——词缀功能/词性分组、36词根语义场、拼读一条链、句子生成链、听说读写阶梯；只改单元名/移引用/去重，条目 id 与进度保留，首跑备考每日12唯一在学、复跑不冲用户后加入的在学支线（恢复唯一在学走 restoreExamSoleActive），删除候选只列清单保留归档；尊重删除墓碑不复活。",
    request: z.object({}),
    response: z.object({
      already: z.boolean(),
      createdCourses: z.array(z.string()),
      archivedCourses: z.array(z.string()),
      copiedRefs: z.number(),
      dedupedRefs: z.number(),
      referenceOnlyRefs: z.number(),
      reclassified: z.number(),
      targets: z.array(
        z.object({
          name: z.string(),
          total: z.number(),
          reference: z.number(),
          units: z.number(),
        }),
      ),
      activeCourses: z.array(z.string()),
      currentCourseName: z.string(),
      passageItems: z.number(),
      passageRefs: z.number(),
      trainingCourses: z.array(z.string()),
      guideArchived: z.boolean(),
      organic: z.object({
        renamedUnits: z.number(),
        movedRefs: z.number(),
        dedupedRefs: z.number(),
        deletionCandidates: z.array(z.string()),
      }),
    }),
    async handler(ctx) {
      const result = await restructureCoursesCore(ctx);
      ctx.invalidateQueries();
      return result;
    },
  }),

  getReferenceTable: defineAction({
    description:
      "知识五表（查+练一体）：拼读法/构词法/造句法/功能词表/连接词表分组对照内容（单份真值，含例句译文、标签库未收徽标与词块库逻辑连接双向关联引用分区）+ 训练区到期数与已学进度徽章；旧 confusable/method kind 兼容映射到构词法。",
    request: z.object({
      kind: z.enum([
        "phonics", "wordform", "syntax", "function", "connectors",
        "confusable", "method",
      ]),
      localDate: localDate.optional(),
      tzOffsetMinutes,
    }),
    response: z.object({
      title: z.string(),
      subtitle: z.string(),
      sections: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          note: z.string(),
          rows: z.array(
            z.object({
              term: z.string(),
              note: z.string(),
              example: z.string(),
              exampleZh: z.string().optional(),
              badge: z.string().optional(),
              refKind: z.literal("chunk").optional(),
              refId: z.string().optional(),
              refSection: z.string().optional(),
              refAnchor: z.string().optional(),
            }),
          ),
        }),
      ),
      practice: z.object({
        courseId: z.string().nullable(),
        courseName: z.string(),
        practiceLabel: z.string(),
        due: z.number(),
        learned: z.number(),
        total: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const kind = normalizeReferenceKind(args.kind);
      const table = await referenceTable(kind);
      const practice = await referencePracticeState(
        ctx,
        kind,
        args.localDate ?? "2026-12-21",
        args.tzOffsetMinutes,
      );
      return { ...table, practice };
    },
  }),

  getReferencePractice: defineAction({
    description:
      "知识五表判分取条（练面）：按表从训练区容器取一组判分条目，到期→未学→其余层级顺序保留、同层内洗牌（未结算重进不恒定同一组），条目与进度同一份账，结算走 gradeItem；不传 kind 时为构词法易混附录辨析。",
    request: z.object({
      kind: z
        .enum(["phonics", "wordform", "syntax", "function", "connectors", "confusable"])
        .optional(),
      localDate,
      tzOffsetMinutes,
      limit: z.number().int().min(1).max(20).default(8),
    }),
    response: z.object({
      items: z.array(
        z.object({
          kind: z.string(),
          itemId: z.string(),
          title: z.string(),
          ipaUk: z.string(),
          ipaUs: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
          exampleEn: z.string(),
          exampleZh: z.string(),
          example2En: z.string(),
          example2Zh: z.string(),
          facet: z.string(),
          note: z.string().nullable(),
          unitTitle: z.string(),
          itemType: z.string().nullable(),
          taskType: z.string().nullable(),
          skillChain: z.string().nullable(),
          payloadJson: z.string().nullable(),
          isNew: z.boolean(),
          suggestedDepth: z.string(),
          progress: progressShape.nullable(),
          gradePreviews: gradePreviewShape,
        }),
      ),
    }),
    async handler(ctx, args) {
      const items =
        !args.kind || args.kind === "confusable"
          ? await confusablePracticeItems(ctx, args.localDate, args.tzOffsetMinutes, args.limit)
          : await referencePracticeItems(
              ctx,
              args.kind as ReferenceKind,
              args.localDate,
              args.tzOffsetMinutes,
              args.limit,
            );
      return {
        items: items.map((item) => ({
          ...item,
          payloadJson: sanitizePayload(item.payloadJson ?? null),
        })),
      };
    },
  }),

  getMorphologyLibrary: defineAction({
    description:
      "构词法标签库索引：源 465 标签按底座成员数筛选分层后保留的标签摘要（成员数/层级/CEFR 范围）与分组计数、筛选前后对照统计，供构词法专栏三库浏览；只读标注层，不记账。",
    request: z.object({}),
    response: z.object({
      stats: z.object({
        labelCount: z.number(),
        rootCount: z.number(),
        prefixCount: z.number(),
        suffixCount: z.number(),
        starCount: z.number(),
        entryCount: z.number(),
        derivativeCount: z.number(),
        hitEntries: z.number(),
        hitWords: z.number(),
        sourceLabelCount: z.number(),
        filteredLabels: z.number(),
        sourceEntryCount: z.number(),
        filteredEntries: z.number(),
        sourceDerivativeCount: z.number(),
        filteredDerivatives: z.number(),
        tierLabelCounts: z.object({
          core: z.number(),
          common: z.number(),
          supplement: z.number(),
        }),
        groups: z.array(
          z.object({
            type: z.enum(["root", "prefix", "suffix"]),
            group: z.string(),
            count: z.number(),
          }),
        ),
      }),
      labels: z.array(morphLabelSummaryShape),
    }),
    async handler() {
      const registry = await morphologyRegistry();
      const { matchTierCounts: _matchTierCounts, ...stats } = registry.stats;
      return {
        stats,
        labels: registry.labels.map(morphLabelSummary),
      };
    },
  }),

  getMorphologyLabel: defineAction({
    description:
      "构词法标签详情：词源、保留词条色块拆解（前缀/词根/后缀角色）、联想、派生词族；词条与派生词全部命中底座、带 baseWordId 可跳单词详情，生僻词已筛选不展示。",
    request: z.object({ labelId: z.string().min(1).max(40) }),
    response: z.object({
      label: morphLabelSummaryShape.extend({
        etymology: z.string(),
        book: z.number(),
        page: z.number(),
        entries: z.array(morphEntryShape),
      }),
    }),
    async handler(_ctx, args) {
      const registry = await morphologyRegistry();
      const label = registry.byId.get(args.labelId);
      if (!label) throw new Error("构词法标签库中没有这个标签");
      return {
        label: {
          ...morphLabelSummary(label),
          etymology: label.etymology,
          book: label.book,
          page: label.page,
          entries: label.entries,
        },
      };
    },
  }),

  searchMorphology: defineAction({
    description:
      "构词法专栏搜索：按标签形/标题/中文义与词条词头/释义跨词根、前缀、后缀三库查找，返回所属标签与命中词条（命中底座带 baseWordId）。",
    request: z.object({ query: z.string().trim().max(60) }),
    response: z.object({
      hits: z.array(
        z.object({
          label: morphLabelSummaryShape,
          entryWord: z.string().nullable(),
          entryDefinition: z.string(),
          baseWordId: z.number().nullable(),
          matched: z.string(),
        }),
      ),
    }),
    async handler(_ctx, args) {
      const registry = await morphologyRegistry();
      return { hits: searchMorphology(registry, args.query) };
    },
  }),

  getWordMorphology: defineAction({
    description:
      "单词构词拆解标注：该底座词命中的全部标签拆解（部件色块角色/联想/所属标签）与同标签家族词（底座内成员可跳详情）；未命中返回空数组，详情页不显示拆解区、不硬拆。",
    request: z.object({ wordId: z.number().int().positive() }),
    response: z.object({
      annotations: z.array(
        z.object({
          label: morphLabelSummaryShape,
          entry: morphEntryShape,
          family: z.array(
            z.object({
              wordId: z.number(),
              word: z.string(),
              cefr: z.string(),
              meaningsZh: z.string(),
              via: z.enum(["entry", "derivative"]),
            }),
          ),
          familyTotal: z.number(),
        }),
      ),
    }),
    async handler(_ctx, args) {
      const registry = await morphologyRegistry();
      return {
        annotations: registry.annotationsByWordId.get(args.wordId) ?? [],
      };
    },
  }),

  getMorphologyPracticePools: defineAction({
    description:
      "构词法五种练习题池：拆词猜义/词根认义/词族补全/后缀判词性/-ed-ing 各自可出题条目数与核心/常用/补充构成及出题边界说明，-ed-ing 附 12 对固定清单；只读不记账。",
    request: z.object({}),
    response: z.object({
      pools: z.array(morphPoolShape),
      edIngPairs: z.array(
        z.object({ ed: z.string(), ing: z.string() }),
      ),
    }),
    async handler() {
      const registry = await morphologyRegistry();
      const { words, wordById } = await dataset();
      return {
        pools: morphologyPracticePools(registry, words, wordById),
        edIngPairs: ED_ING_PAIRS.map(([ed, ing]) => ({ ed, ing })),
      };
    },
  }),

  getMorphologyPracticeSet: defineAction({
    description:
      "构词法练习组题（拆词猜义/词根认义/词族补全/后缀判词性/-ed-ing 12 对语境小题组）：生词本真词优先、核心层占多数排前、常用层其次，补充层默认不出题（拆词猜义可开启）；拆词干扰项按部件对照构造、逐选项归因到具体部件，词族补全不露标签形、给核心义+语境句挖空选家族词；只出题不记账，判分走 logQuiz 同一本账、答错按部件归因进错误日志。",
    request: z.object({
      type: morphPracticeTypeShape,
      seed: z.string().min(1).max(80),
      count: z.number().int().min(1).max(12).default(8),
      includeSupplement: z.boolean().default(false),
    }),
    response: z.object({
      pool: morphPoolShape,
      sourceCounts: z.object({
        newbook: z.number(),
        core: z.number(),
        common: z.number(),
        supplement: z.number(),
      }),
      questions: z.array(morphQuestionShape),
    }),
    async handler(ctx, args) {
      const registry = await morphologyRegistry();
      const { words, wordById } = await dataset();
      const db = ctx.db<typeof schema>();
      const wp = await db.select().from(schema.wordProgress);
      const newBookWordIds = new Set(
        wp.filter((r) => r.familiarity === "new").map((r) => r.wordId),
      );
      return buildMorphologyPracticeSet({
        registry,
        words,
        wordById,
        type: args.type,
        seed: args.seed,
        count: args.type === "ed-ing" ? Math.min(args.count, 12) : args.count,
        includeSupplement: args.includeSupplement,
        newBookWordIds,
      });
    },
  }),

  undoCourseImport: defineAction({
    description:
      "撤销一次导入：只删本批写入的引用（导入后手动添加的条目与课程壳保留，删空才删课）；本次新建的自定义词条若未被其他课程引用且没有学习进度一并删除，已有进度保留。全局进度不动。",
    request: z.object({ batchId: z.string().min(1).max(80) }),
    response: z.object({
      ok: z.boolean(),
      removedCustom: z.number(),
      keptCustom: z.number(),
      courseDeleted: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const batches = await db
        .select()
        .from(schema.importBatches)
        .where(eq(schema.importBatches.id, args.batchId));
      const batch = batches[0];
      if (!batch) throw new Error("没有这个导入批次");
      if (batch.undone !== 0) throw new Error("这次导入已经撤销过了");
      if (batch.summaryJson.includes('"repair":true')) {
        throw new Error("这是对账修复批次，请用撤销修复恢复");
      }
      const createdIds = JSON.parse(batch.createdCustomIdsJson) as string[];
      // 撤销只删本批写入的引用（addedRefKeys）：导入后手动添加的条目
      // 与课程壳保留；旧批次无清单时若条目数超过导入数则拒绝整课删，
      // 避免误删后加内容。追加批次同理只删本批引用、空单元再删。
      let summary: {
        append?: boolean;
        addedUnitIds?: string[];
        addedRefKeys?: string[];
        imported?: number;
      } = {};
      try { summary = JSON.parse(batch.summaryJson) as typeof summary; } catch { /* 旧批次 */ }
      const addedRefKeys = Array.isArray(summary.addedRefKeys) ? summary.addedRefKeys : null;
      const courseItems = await db.select().from(schema.courseItems)
        .where(eq(schema.courseItems.courseId, batch.courseId));
      let courseDeleted = false;
      if (addedRefKeys) {
        const keySet = new Set(addedRefKeys);
        for (const item of courseItems) {
          if (keySet.has(`${item.kind}:${item.itemId}`)) {
            await db.delete(schema.courseItems).where(eq(schema.courseItems.id, item.id));
          }
        }
        const remaining = await db.select().from(schema.courseItems)
          .where(eq(schema.courseItems.courseId, batch.courseId));
        const units = await db.select().from(schema.courseUnits)
          .where(eq(schema.courseUnits.courseId, batch.courseId));
        const usedUnits = new Set(remaining.map((r) => r.unitId));
        for (const unit of units) {
          const wasAdded = !summary.addedUnitIds || summary.addedUnitIds.includes(unit.id);
          if (wasAdded && !usedUnits.has(unit.id)) {
            await db.delete(schema.courseUnits).where(eq(schema.courseUnits.id, unit.id));
          }
        }
        if (!summary.append && remaining.length === 0) {
          await db.delete(schema.courseUnits).where(eq(schema.courseUnits.courseId, batch.courseId));
          await db.delete(schema.courses).where(eq(schema.courses.id, batch.courseId));
          courseDeleted = true;
        }
      } else if (summary.append && Array.isArray(summary.addedUnitIds)) {
        const appendUnitIds = summary.addedUnitIds;
        if (appendUnitIds.length > 0) {
          const inUnits = courseItems.filter((i) => i.unitId && appendUnitIds.includes(i.unitId));
          if (typeof summary.imported === "number" && inUnits.length > summary.imported) {
            throw new Error("追加单元里已有后来添加的条目，撤销会误删；请先移走后加条目再撤销");
          }
          await db.batch([
            db.delete(schema.courseItems).where(inArray(schema.courseItems.unitId, appendUnitIds)),
            db.delete(schema.courseUnits).where(inArray(schema.courseUnits.id, appendUnitIds)),
          ]);
        }
      } else {
        if (typeof summary.imported === "number" && courseItems.length > summary.imported) {
          throw new Error("这门课导入后已有手动添加的条目，撤销导入会误删；请先移走后加条目，或直接删课");
        }
        await db.batch([
          db.delete(schema.courseItems).where(eq(schema.courseItems.courseId, batch.courseId)),
          db.delete(schema.courseUnits).where(eq(schema.courseUnits.courseId, batch.courseId)),
          db.delete(schema.courses).where(eq(schema.courses.id, batch.courseId)),
        ]);
        courseDeleted = true;
      }
      const settings = await loadSettings(ctx);
      if (courseDeleted && settings.currentCourseId === batch.courseId) {
        await db
          .update(schema.settings)
          .set({ currentCourseId: null, updatedAt: new Date() })
          .where(eq(schema.settings.id, 1));
      }
      let removedCustom = 0;
      let keptCustom = 0;
      const remainingRefs = await db.select().from(schema.courseItems);
      for (const customId of createdIds) {
        const referenced = remainingRefs.some(
          (r) => r.kind === "custom" && r.itemId === customId,
        );
        const progress = (
          await db
            .select()
            .from(schema.customProgress)
            .where(eq(schema.customProgress.customId, customId))
        )[0];
        if (!referenced && (!progress || progress.reps === 0)) {
          await db.delete(schema.customProgress).where(eq(schema.customProgress.customId, customId));
          await db.delete(schema.customItems).where(eq(schema.customItems.id, customId));
          removedCustom += 1;
        } else {
          keptCustom += 1;
        }
      }
      await db
        .update(schema.importBatches)
        .set({ undone: 1 })
        .where(eq(schema.importBatches.id, batch.id));
      ctx.invalidateQueries();
      return { ok: true, removedCustom, keptCustom, courseDeleted };
    },
  }),

  repairCourseBaseRefs: defineAction({
    description:
      "存量对账修复：把指定课程里能匹配底座的自定义词条引用改为底座引用（词形变体/美英拼写归一，进度合并保留更强一方），清除底座引用上的词表释义覆盖转课内备注；自定义条目不删，整批可撤销。",
    request: z.object({ courseId: z.string().min(1).max(80) }),
    response: z.object({
      batchId: z.string().nullable(),
      repointed: z.number(),
      deduped: z.number(),
      meaningFixed: z.number(),
      progressMerged: z.number(),
      remainingCustom: z.number(),
    }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      if (course.type !== "custom") throw new Error("内置课程引用由底座规则生成，无需对账");
      const result = await repairCourseBaseRefs(ctx, course.id);
      ctx.invalidateQueries();
      return result;
    },
  }),

  undoCourseBaseRepair: defineAction({
    description:
      "撤销一次存量对账修复：按变更清单恢复原自定义引用、词表释义覆盖与底座进度快照。",
    request: z.object({ batchId: z.string().min(1).max(80) }),
    response: z.object({ restored: z.number() }),
    async handler(ctx, args) {
      const result = await undoCourseBaseRepair(ctx, args.batchId);
      ctx.invalidateQueries();
      return result;
    },
  }),

  exportCourse: defineAction({
    description:
      "导出课程为 JSON v3：含课程类型/技能链/来源/组课规则、引用与自定义条目类型/taskType/skillChain/结构化载荷，不含个人进度；再导入（词汇/词块走词表匹配、其余走导入材料）得到同构课程，兼容 v2/v1 导出与纯词表。",
    request: z.object({ courseId: z.string().min(1).max(80) }),
    response: z.object({ filename: z.string(), json: z.string() }),
    async handler(ctx, args) {
      const course = await getCourseRow(ctx, args.courseId);
      const refs = await courseRefs(ctx, course);
      const maps = await loadProgressMaps(ctx);
      const units: { title: string; items: Record<string, unknown>[] }[] = [];
      const byUnit = new Map<string, (typeof units)[number]>();
      for (const ref of refs) {
        let unit = byUnit.get(ref.unitId);
        if (!unit) {
          unit = { title: ref.unitTitle, items: [] };
          byUnit.set(ref.unitId, unit);
          units.push(unit);
        }
        const display = await resolveRefDisplay(ref, maps);
        if (!display) continue;
        const item: Record<string, unknown> = {
          kind: ref.kind,
          itemId: ref.itemId,
          term: display.title,
        };
        if (ref.kind === "custom") {
          const custom = maps.customItems.get(ref.itemId);
          if (custom) {
            item.meaning = custom.meaningsZh;
            item.itemType = custom.itemType;
            if (custom.taskType) item.taskType = custom.taskType;
            if (custom.skillChain) item.skillChain = custom.skillChain;
            if (custom.ipaUk) item.ipaUk = custom.ipaUk;
            if (custom.ipaUs) item.ipaUs = custom.ipaUs;
            if (custom.exampleEn) item.exampleEn = custom.exampleEn;
            if (custom.exampleZh) item.exampleZh = custom.exampleZh;
            if (custom.payloadJson) {
              try {
                item.payload = JSON.parse(custom.payloadJson) as unknown;
              } catch {
                /* 载荷损坏时只导引用 */
              }
            }
          }
        } else if (ref.meaningOverride) {
          item.meaning = ref.meaningOverride;
        }
        if (ref.note) item.note = ref.note;
        unit.items.push(item);
      }
      const rule = parseBaseRule(course.ruleJson);
      const payload = {
        app: "ying-yu-dan-ci-xue-xi-ying-yong",
        kind: "course",
        version: 3,
        courseType: course.courseType,
        skillChain: course.skillChain ?? null,
        // 来源与组课规则随导出走；旧版导入忽略未知字段，按条目清单
        // 走词表匹配/材料路径生成同构快照课，内容不丢。
        sourceKind: course.sourceKind ?? "snapshot",
        ...(rule ? { rule } : {}),
        name: course.name,
        dailyAmount: course.dailyAmount,
        mode: course.mode,
        coverColor: course.coverColor,
        coverIcon: course.coverIcon,
        units,
      };
      return {
        filename: `${course.name.replace(/[\\/:*?"<>|]/g, "_")}.course.json`,
        json: JSON.stringify(payload, null, 2),
      };
    },
  }),

  getArticles: defineAction({
    description: "分级短文列表（入门/进阶/挑战各 8 篇、共 24 篇原创）：按已学实时算已认识覆盖率，理解率 70–90% 的推荐篇置顶，带阅读次数。",
    request: z.object({ localDate }),
    response: z.object({
      articles: z.array(z.object({
        id: z.string(), title: z.string(), titleZh: z.string(), level: z.string(),
        topic: z.string(), wordCount: z.number(), knownPct: z.number(),
        recommended: z.boolean(), readCount: z.number(), unknownTop: z.array(z.string()),
      })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const learned = await learnedWordNames(ctx);
      const records = await db.select().from(schema.readingRecords);
      const readCount = new Map<string, number>();
      for (const r of records) readCount.set(r.articleId, (readCount.get(r.articleId) ?? 0) + 1);
      const list = ARTICLES.map((a) => {
        const cov = articleCoverage(a, learned);
        return {
          id: a.id, title: a.title, titleZh: a.titleZh, level: a.level, topic: a.topic,
          wordCount: cov.wordCount, knownPct: cov.knownPct,
          recommended: cov.knownPct >= 70 && cov.knownPct <= 90,
          readCount: readCount.get(a.id) ?? 0, unknownTop: cov.unknownTop,
        };
      });
      const levelRank = (l: string) => (l === "入门" ? 0 : l === "进阶" ? 1 : 2);
      list.sort((x, y) => {
        if (x.recommended !== y.recommended) return x.recommended ? -1 : 1;
        if (x.recommended) return Math.abs(x.knownPct - 80) - Math.abs(y.knownPct - 80);
        return levelRank(x.level) - levelRank(y.level) || y.knownPct - x.knownPct;
      });
      return { articles: list };
    },
  }),

  getArticle: defineAction({
    description: "取一篇分级短文逐句内容：英文词已标注基座词条（点词查义/进生词本）、逐句中文与泛读主旨题（答案不下发，提交时服务端判）。",
    request: z.object({ articleId: z.string().min(1).max(60) }),
    response: z.object({
      id: z.string(), title: z.string(), titleZh: z.string(), level: z.string(), topic: z.string(),
      knownPct: z.number(), wordCount: z.number(),
      sentences: z.array(z.object({
        en: z.string(), zh: z.string(),
        tokens: z.array(z.object({
          text: z.string(), wordId: z.number().nullable(), word: z.string(),
          ipaUk: z.string(), meaningsZh: z.string(), familiarity: z.string().nullable(), active: z.boolean(),
        })),
      })),
      gistQuestion: z.string(), gistOptions: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const article = ARTICLES.find((a) => a.id === args.articleId);
      if (!article) throw new Error("短文不存在");
      const db = ctx.db<typeof schema>();
      const { words } = await dataset();
      const byName = new Map(words.map((w) => [w.word.toLowerCase(), w]));
      const wp = new Map((await db.select().from(schema.wordProgress)).map((p) => [p.wordId, p]));
      const activeSet = new Set((await db.select().from(schema.activeMarks)).filter((m) => m.kind === "word").map((m) => m.itemId));
      const learned = await learnedWordNames(ctx);
      const cov = articleCoverage(article, learned);
      return {
        id: article.id, title: article.title, titleZh: article.titleZh,
        level: article.level, topic: article.topic,
        knownPct: cov.knownPct, wordCount: cov.wordCount,
        sentences: article.sentences.map(([en, zh]) => ({
          en, zh,
          tokens: (en.match(/[A-Za-z]+(?:'[A-Za-z]+)?|[^A-Za-z]+/g) ?? []).map((text) => {
            if (!/^[A-Za-z]/.test(text)) {
              return { text, wordId: null, word: "", ipaUk: "", meaningsZh: "", familiarity: null, active: false };
            }
            const hit = lemmaCandidates(text).map((c) => byName.get(c)).find(Boolean);
            return {
              text,
              wordId: hit?.id ?? null,
              word: hit?.word ?? "",
              ipaUk: hit?.ipaUk ?? "",
              meaningsZh: hit?.meaningsZh ?? "",
              familiarity: hit ? (wp.get(hit.id)?.familiarity ?? null) : null,
              active: hit ? activeSet.has(String(hit.id)) : false,
            };
          }),
        })),
        gistQuestion: article.gist.question,
        gistOptions: article.gist.options,
      };
    },
  }),

  completeReading: defineAction({
    description: "完成一篇短文阅读：保存复述四格/泛读主旨答题与阅读分钟，记一条阅读活动供周复盘；主旨答错入错误日志且短文不置 mastered；相同提交防重复；复述文本里用到的已学词自动点亮主动。",
    request: z.object({
      articleId: z.string().min(1).max(60),
      mode: z.enum(["intensive", "extensive"]),
      minutes: z.number().min(0).max(240),
      retell: z.object({
        topic: z.string().max(500).default(""), key: z.string().max(500).default(""),
        example: z.string().max(500).default(""), conclusion: z.string().max(500).default(""),
      }).optional(),
      gistChoice: z.number().int().min(0).max(5).optional(),
      voiceRetell: z.boolean().optional(),
      // SkillFlow 结算走 gradeItem 记错误/进度时传 false，避免双记（批1/批3）。
      recordGistError: z.boolean().default(true),
      recordProgress: z.boolean().default(true),
      localDate,
    }),
    response: z.object({
      ok: z.boolean(), gistCorrect: z.boolean().nullable(), activeLit: z.number(),
      duplicate: z.boolean(),
      weekReadingCount: z.number(), weekReadingMinutes: z.number(),
    }),
    async handler(ctx, args) {
      const article = ARTICLES.find((a) => a.id === args.articleId);
      if (!article) throw new Error("短文不存在");
      const db = ctx.db<typeof schema>();
      const gistCorrect = args.gistChoice === undefined ? null : args.gistChoice === article.gist.answer;
      const retellJson = JSON.stringify(args.retell ?? {});
      // 防重复提交（批2）：同日同篇同模式同复述同主旨结果视为重复，不再记账。
      const existing = (await db.select().from(schema.readingRecords)
        .where(and(eq(schema.readingRecords.articleId, args.articleId), eq(schema.readingRecords.localDate, args.localDate))))
        .find((r) => r.mode === args.mode && r.retellJson === retellJson &&
          r.gistCorrect === (gistCorrect === null ? null : gistCorrect ? 1 : 0) &&
          r.voiceRetell === (args.voiceRetell ? 1 : 0));
      const ws = weekStartOf(args.localDate);
      const we = shiftDate(ws, 6);
      const weekOf = async () => {
        const rows = (await db.select().from(schema.readingRecords))
          .filter((r) => r.localDate >= ws && r.localDate <= we);
        return {
          weekReadingCount: rows.length,
          weekReadingMinutes: Math.round(rows.reduce((a, r) => a + r.minutes, 0) * 10) / 10,
        };
      };
      if (existing) {
        return { ok: true, gistCorrect, activeLit: 0, duplicate: true, ...(await weekOf()) };
      }
      await db.insert(schema.readingRecords).values({
        articleId: args.articleId, mode: args.mode, minutes: args.minutes,
        retellJson,
        gistCorrect: gistCorrect === null ? null : gistCorrect ? 1 : 0,
        voiceRetell: args.voiceRetell ? 1 : 0,
        localDate: args.localDate, createdAt: new Date(),
      });
      await db.insert(schema.reviewLog).values({
        kind: "knowledge", itemId: args.articleId, mode: "reading",
        grade: gistCorrect === false ? "hard" : "good",
        correct: gistCorrect === false ? 0 : 1,
        eventType: "practice", localDate: args.localDate,
      });
      const passageId = `passage-article-${args.articleId}`;
      if (gistCorrect === false && args.recordGistError) {
        await recordError(ctx, {
          kind: "custom", itemId: passageId, title: article.titleZh,
          correctText: `${article.titleZh} · ${article.gist.question}`,
          errorType: "reading", sourceMode: "reading", localDate: args.localDate,
          wrongText: article.gist.options[args.gistChoice ?? -1] ?? "主旨选错",
        });
      }
      // 短文完成真值 = custom 进度（批3 身份统一）；主旨答错不置 mastered。
      if (args.recordProgress) {
        const passageItem = (await db.select().from(schema.customItems)
          .where(eq(schema.customItems.id, passageId)))[0];
        if (passageItem) {
          const prev = (await db.select().from(schema.customProgress)
            .where(eq(schema.customProgress.customId, passageId)))[0];
          const now = new Date();
          const passed = gistCorrect !== false;
          const alreadyMastered = prev?.status === "mastered" && prev?.familiarity === "known";
          const values = {
            customId: passageId,
            status: passed || alreadyMastered ? ("mastered" as const) : ("learning" as const),
            ease: prev?.ease ?? 2.5,
            intervalDays: prev?.intervalDays ?? 0,
            reps: (prev?.reps ?? 0) + 1,
            lapses: prev?.lapses ?? 0,
            correctCount: (prev?.correctCount ?? 0) + (passed ? 1 : 0),
            wrongCount: (prev?.wrongCount ?? 0) + (passed ? 0 : 1),
            starred: prev?.starred ?? 0,
            familiarity: passed || alreadyMastered ? ("known" as const) : ("new" as const),
            confidence: passed || alreadyMastered ? (prev?.confidence ?? ("midHigh" as const)) : ("midLow" as const),
            dueAt: null,
            scheduleVersion: 1,
            firstLearnedAt: prev?.firstLearnedAt ?? now,
            lastReviewedAt: now,
            updatedAt: now,
          };
          if (prev) {
            await db.update(schema.customProgress).set(values)
              .where(eq(schema.customProgress.customId, passageId));
          } else {
            await db.insert(schema.customProgress).values(values);
          }
        }
      }
      const retellText = args.retell ? Object.values(args.retell).join(" ") : "";
      const activeLit = await scanActiveFromText(ctx, retellText, "retell");
      ctx.invalidateQueries();
      return { ok: true, gistCorrect, activeLit, duplicate: false, ...(await weekOf()) };
    },
  }),

  checkArticleGist: defineAction({
    description:
      "分级短文主旨题即时判分（阅读/听力流程用）：答案不下发，选完才回对错；只判分不记账，完成记录走 completeReading/gradeItem。",
    request: z.object({
      articleId: z.string().min(1).max(60),
      choice: z.number().int().min(0).max(10),
    }),
    response: z.object({ correct: z.boolean() }),
    async handler(_ctx, args) {
      const article = ARTICLES.find((a) => a.id === args.articleId);
      if (!article) throw new Error("短文不存在");
      return { correct: article.gist.answer === args.choice };
    },
  }),

  checkItemGist: defineAction({
    description:
      "短文条目主旨题服务端判分：载荷下发时已剥离答案，选完才回对错，作答前界面无答案。",
    request: z.object({
      itemId: z.string().min(1).max(120),
      choice: z.number().int().min(0).max(10),
    }),
    response: z.object({ correct: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const row = (await db
        .select()
        .from(schema.customItems)
        .where(eq(schema.customItems.id, args.itemId)))[0];
      if (!row?.payloadJson) throw new Error("短文条目不存在");
      const payload = JSON.parse(row.payloadJson) as {
        gist?: { answerIndex?: number };
      };
      return { correct: payload.gist?.answerIndex === args.choice };
    },
  }),

  completeShadowing: defineAction({
    description: "完成一次短文影子跟读：记 task_outputs（shadowing）与一条活动日志，时长计入周复盘听力分钟，返回本周听力分钟累计；录音不落库、不评分。",
    request: z.object({
      articleId: z.string().min(1).max(60),
      seconds: z.number().int().min(1).max(86400),
      sentencesDone: z.number().int().min(0).max(1000),
      grade: gradeEnum,
      localDate,
    }),
    response: z.object({
      ok: z.boolean(),
      weekListeningMinutes: z.number(),
    }),
    async handler(ctx, args) {
      const article = ARTICLES.find((a) => a.id === args.articleId);
      if (!article) throw new Error("短文不存在");
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await db.insert(schema.taskOutputs).values({
        itemId: args.articleId,
        taskType: "shadowing",
        status: "done",
        text: "",
        words: 0,
        sentences: args.sentencesDone,
        seconds: args.seconds,
        checklistJson: "[]",
        localDate: args.localDate,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.reviewLog).values({
        kind: "knowledge", itemId: args.articleId, mode: "shadowing",
        grade: args.grade, correct: args.grade === "again" ? 0 : 1,
        eventType: "practice", localDate: args.localDate,
      });
      const week = await computeWeek(ctx, weekStartOf(args.localDate), args.localDate, null);
      ctx.invalidateQueries();
      return { ok: true, weekListeningMinutes: week.listeningMinutes };
    },
  }),

  getTodayLoop: defineAction({
    description: "今日闭环一行入口数据：今日错误重做条数（与错误日志每日 3 条同口径）、推荐短文 1 篇（覆盖率 70–90% 优先、未读优先）、本周复盘红黄绿状态。",
    request: z.object({ localDate }),
    response: z.object({
      errorRedoCount: z.number(),
      errorUnresolved: z.number(),
      article: z.object({
        id: z.string(), titleZh: z.string(), level: z.string(),
        knownPct: z.number(), recommended: z.boolean(),
      }).nullable(),
      weekLight: z.string(),
      weekSuggestion: z.string(),
      activeDays: z.number(),
      dueMilestone: z.number().nullable(),
      nextMilestone: z.number().nullable(),
      lastAssessment: z.object({
        milestone: z.number(), localDate: z.string(), scorePct: z.number(),
      }).nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const allErrors = await db.select().from(schema.errorLog);
      const unresolved = allErrors.filter((e) => e.resolved === 0);
      // 每日 3 条只取到期（批1 门禁），未到期不提前重做。
      const errorRedoCount = Math.min(3, unresolved.filter((e) => e.dueDate <= args.localDate).length);
      const learned = await learnedWordNames(ctx);
      const records = await db.select().from(schema.readingRecords);
      const readCount = new Map<string, number>();
      for (const r of records) readCount.set(r.articleId, (readCount.get(r.articleId) ?? 0) + 1);
      const levelRank = (l: string) => (l === "入门" ? 0 : l === "进阶" ? 1 : 2);
      const list = ARTICLES.map((a) => {
        const cov = articleCoverage(a, learned);
        return {
          id: a.id, titleZh: a.titleZh, level: a.level, knownPct: cov.knownPct,
          recommended: cov.knownPct >= 70 && cov.knownPct <= 90,
          readCount: readCount.get(a.id) ?? 0,
        };
      }).sort((x, y) => {
        if (x.recommended !== y.recommended) return x.recommended ? -1 : 1;
        const xUnread = x.readCount === 0 ? 0 : 1;
        const yUnread = y.readCount === 0 ? 0 : 1;
        if (xUnread !== yUnread) return xUnread - yUnread;
        if (x.recommended) return Math.abs(x.knownPct - 80) - Math.abs(y.knownPct - 80);
        return levelRank(x.level) - levelRank(y.level) || y.knownPct - x.knownPct;
      });
      const top = list[0];
      let currentDaily: number | null = null;
      if (settings.currentCourseId) {
        try {
          currentDaily = (await getCourseRow(ctx, settings.currentCourseId)).dailyAmount;
        } catch { /* 当前课程已删则不判调量 */ }
      }
      const week = await computeWeek(ctx, weekStartOf(args.localDate), args.localDate, currentDaily);
      const activeDays = await activeLearningDays(ctx);
      const assessmentRows = await db
        .select()
        .from(schema.stageAssessments)
        .orderBy(desc(schema.stageAssessments.id));
      const doneMilestones = new Set(assessmentRows.map((r) => r.milestone));
      const dueMilestone =
        ASSESSMENT_MILESTONES.find((m) => activeDays >= m && !doneMilestones.has(m)) ?? null;
      const nextMilestone =
        ASSESSMENT_MILESTONES.find((m) => activeDays < m) ?? null;
      const last = assessmentRows[0];
      return {
        errorRedoCount,
        errorUnresolved: unresolved.length,
        article: top
          ? { id: top.id, titleZh: top.titleZh, level: top.level, knownPct: top.knownPct, recommended: top.recommended }
          : null,
        weekLight: week.light,
        weekSuggestion: week.suggestion,
        activeDays,
        dueMilestone,
        nextMilestone,
        lastAssessment: last
          ? { milestone: last.milestone, localDate: last.localDate, scorePct: last.scorePct }
          : null,
      };
    },
  }),

  getReviewCenter: defineAction({
    description: "错误日志与周复盘：每日 3 条待重做（先 A 后 B）、全部未解决错误分层计数、本周与历史周数字（有效天数/正确率/阅读听力口语写作/保持率）红黄绿判定与建议、识别/主动双数字（全局与当前课程口径）。",
    request: z.object({ localDate }),
    response: z.object({
      today3: z.array(z.object({
        id: z.number(), kind: z.string(), itemId: z.string(), title: z.string(),
        wrongText: z.string(), correctText: z.string(), errorType: z.string(),
        errorLabel: z.string(), layer: z.string(), localDate: z.string(),
        dueDate: z.string(), stage: z.number(), hitCount: z.number(), resolved: z.boolean(),
      })),
      errors: z.array(z.object({
        id: z.number(), kind: z.string(), itemId: z.string(), title: z.string(),
        wrongText: z.string(), correctText: z.string(), errorType: z.string(),
        errorLabel: z.string(), layer: z.string(), localDate: z.string(),
        dueDate: z.string(), stage: z.number(), hitCount: z.number(), resolved: z.boolean(),
      })),
      layerCounts: z.object({ A: z.number(), B: z.number(), C: z.number(), resolved: z.number() }),
      week: weekShape,
      history: z.array(weekShape),
      active: z.object({
        globalLearned: z.number(), globalActive: z.number(),
        courseName: z.string(), courseLearned: z.number(), courseActive: z.number(), courseTotal: z.number(),
      }),
      adjustment: z.object({
        id: z.number(), prevDaily: z.number(), newDaily: z.number(), suggestion: z.string(),
      }).nullable(),
      currentDaily: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      await ensureBuiltinCourses(ctx);
      let currentDaily: number | null = null;
      let courseName = "";
      let courseLearned = 0;
      let courseActive = 0;
      let courseTotal = 0;
      const activeRows = await db.select().from(schema.activeMarks);
      const activeSet = new Set(activeRows.map((m) => `${m.kind}:${m.itemId}`));
      if (settings.currentCourseId) {
        try {
          const course = await getCourseRow(ctx, settings.currentCourseId);
          currentDaily = course.dailyAmount;
          courseName = course.name;
          const refs = await courseRefs(ctx, course);
          const maps = await loadProgressMaps(ctx);
          courseTotal = refs.length;
          for (const ref of refs) {
            const p = progressOf(ref, maps);
            if (p && (p.reps > 0 || p.familiarity === "known")) courseLearned += 1;
            if (activeSet.has(`${ref.kind}:${ref.itemId}`)) courseActive += 1;
          }
        } catch { /* 当前课程已删则只显示全局 */ }
      }
      const allErrors = await db.select().from(schema.errorLog).orderBy(desc(schema.errorLog.id));
      const layerRank = (l: string) => (l === "A" ? 0 : l === "B" ? 1 : 2);
      const unresolved = allErrors.filter((e) => e.resolved === 0)
        .sort((a, b) => layerRank(a.layer) - layerRank(b.layer) || a.dueDate.localeCompare(b.dueDate) || b.id - a.id);
      const due = unresolved.filter((e) => e.dueDate <= args.localDate);
      const today3rows = due.slice(0, 3);
      const errOut = (e: (typeof allErrors)[number]) => ({
        id: e.id, kind: e.kind, itemId: e.itemId, title: e.title,
        wrongText: e.wrongText, correctText: e.correctText, errorType: e.errorType,
        errorLabel: ERROR_TYPE_LABELS[e.errorType] ?? e.errorType, layer: e.layer,
        localDate: e.localDate, dueDate: e.dueDate, stage: e.stage,
        hitCount: e.hitCount, resolved: e.resolved !== 0,
      });
      const wp = await db.select().from(schema.wordProgress);
      const cp = await db.select().from(schema.chunkProgress);
      const pp = await db.select().from(schema.patternProgress);
      const learnedCount = [...wp, ...cp, ...pp].filter((p) => p.reps > 0 || p.familiarity === "known").length;
      const thisWeek = weekStartOf(args.localDate);
      const week = await computeWeek(ctx, thisWeek, args.localDate, currentDaily);
      const history: WeekStats[] = [];
      for (let i = 1; i <= 4; i++) {
        history.push(await computeWeek(ctx, shiftDate(thisWeek, -7 * i), args.localDate, currentDaily));
      }
      const adj = (await db.select().from(schema.weeklyAdjustments)
        .where(and(eq(schema.weeklyAdjustments.weekStart, thisWeek), eq(schema.weeklyAdjustments.undone, 0)))
        .orderBy(desc(schema.weeklyAdjustments.id)))[0];
      return {
        today3: today3rows.map(errOut),
        errors: [...unresolved, ...allErrors.filter((e) => e.resolved !== 0).slice(0, 20)].map(errOut),
        layerCounts: {
          A: unresolved.filter((e) => e.layer === "A").length,
          B: unresolved.filter((e) => e.layer === "B").length,
          C: unresolved.filter((e) => e.layer === "C").length,
          resolved: allErrors.filter((e) => e.resolved !== 0).length,
        },
        week, history,
        active: {
          globalLearned: learnedCount, globalActive: activeRows.length,
          courseName, courseLearned, courseActive, courseTotal,
        },
        adjustment: adj ? { id: adj.id, prevDaily: adj.prevDaily, newDaily: adj.newDaily, suggestion: adj.suggestion } : null,
        currentDaily,
      };
    },
  }),

  updateErrorLayer: defineAction({
    description: "手动改错误日志分层（A 影响理解 / B 影响自然 / C 小错）。",
    request: z.object({ id: z.number().int().positive(), layer: z.enum(["A", "B", "C"]) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.update(schema.errorLog).set({ layer: args.layer, updatedAt: new Date() })
        .where(eq(schema.errorLog.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reviewError: defineAction({
    description: "重做一条错误日志：改对按 1/3/7/14/30 天节奏推进、走完划掉；改错回到第 1 天重排。",
    request: z.object({ id: z.number().int().positive(), correct: z.boolean(), localDate }),
    response: z.object({ ok: z.boolean(), resolved: z.boolean(), nextDue: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const row = (await db.select().from(schema.errorLog).where(eq(schema.errorLog.id, args.id)))[0];
      if (!row) throw new Error("错误记录不存在");
      if (row.resolved !== 0) throw new Error("这条错误已解决");
      if (row.dueDate > args.localDate) throw new Error(`未到期，${row.dueDate} 再重做`);
      const intervals = [1, 3, 7, 14, 30];
      if (!args.correct) {
        const due = shiftDate(args.localDate, 1);
        await db.update(schema.errorLog)
          .set({ stage: 0, dueDate: due, hitCount: row.hitCount + 1, updatedAt: new Date() })
          .where(eq(schema.errorLog.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, resolved: false, nextDue: due };
      }
      const nextStage = row.stage + 1;
      if (nextStage >= intervals.length) {
        await db.update(schema.errorLog)
          .set({ stage: nextStage, resolved: 1, updatedAt: new Date() })
          .where(eq(schema.errorLog.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, resolved: true, nextDue: null };
      }
      const due = shiftDate(args.localDate, intervals[nextStage] as number);
      await db.update(schema.errorLog)
        .set({ stage: nextStage, dueDate: due, updatedAt: new Date() })
        .where(eq(schema.errorLog.id, args.id));
      ctx.invalidateQueries();
      return { ok: true, resolved: false, nextDue: due };
    },
  }),

  applyWeeklySuggestion: defineAction({
    description: "一键应用本周复盘建议到当前课程每日量（服务端按红黄绿计算），记录原值可撤销。",
    request: z.object({ localDate }),
    response: z.object({ ok: z.boolean(), prevDaily: z.number(), newDaily: z.number(), suggestion: z.string(), adjustmentId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      if (!settings.currentCourseId) throw new Error("暂无当前课程");
      const course = await getCourseRow(ctx, settings.currentCourseId);
      const week = await computeWeek(ctx, weekStartOf(args.localDate), args.localDate, course.dailyAmount);
      // 服务端拦截：绿灯保持计划、暂无判定都不减量，不只靠界面藏按钮。
      if (week.light === "green") throw new Error("本周绿灯，保持当前每日量，无需减量");
      if (week.light !== "yellow" && week.light !== "red") throw new Error("本周数据还少，暂不调整每日量");
      if (week.suggestedDaily === null || week.suggestedDaily >= course.dailyAmount) {
        throw new Error("本周无需调整每日量");
      }
      const existing = (await db.select().from(schema.weeklyAdjustments)
        .where(and(eq(schema.weeklyAdjustments.weekStart, week.weekStart), eq(schema.weeklyAdjustments.undone, 0)))
        .orderBy(desc(schema.weeklyAdjustments.id)))[0];
      if (existing) throw new Error("本周建议已应用，可先撤销再重新应用");
      const [adj] = await db.insert(schema.weeklyAdjustments).values({
        weekStart: week.weekStart, courseId: course.id,
        prevDaily: course.dailyAmount, newDaily: week.suggestedDaily,
        suggestion: week.suggestion, undone: 0, createdAt: new Date(),
      }).returning({ id: schema.weeklyAdjustments.id });
      await db.update(schema.courses)
        .set({ dailyAmount: week.suggestedDaily, updatedAt: new Date() })
        .where(eq(schema.courses.id, course.id));
      ctx.invalidateQueries();
      return { ok: true, prevDaily: course.dailyAmount, newDaily: week.suggestedDaily, suggestion: week.suggestion, adjustmentId: adj?.id ?? 0 };
    },
  }),

  undoWeeklySuggestion: defineAction({
    description: "撤销周复盘建议应用，恢复当前课程原每日量。",
    request: z.object({ adjustmentId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), restoredDaily: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const adj = (await db.select().from(schema.weeklyAdjustments)
        .where(eq(schema.weeklyAdjustments.id, args.adjustmentId)))[0];
      if (!adj || adj.undone !== 0) throw new Error("这条调整已撤销或不存在");
      await db.update(schema.courses)
        .set({ dailyAmount: adj.prevDaily, updatedAt: new Date() })
        .where(eq(schema.courses.id, adj.courseId));
      await db.update(schema.weeklyAdjustments).set({ undone: 1 })
        .where(eq(schema.weeklyAdjustments.id, adj.id));
      ctx.invalidateQueries();
      return { ok: true, restoredDaily: adj.prevDaily };
    },
  }),

  // ---------- 第 4 批：阶段评估 / 徽章 / 拼读生词 ----------
  getStageAssessment: defineAction({
    description:
      "取阶段评估题（30/60/90 有效学习天触发，也可手动）：复用诊断抽样池，单词12（每CEFR层2）+词块6+句型6+听力6共30题，答案不下发；带累计有效天数、待做里程碑与历史报告。只读不改进度排期。",
    request: z.object({
      milestone: z.number().int().min(0).max(3650).optional(),
      seed: z.string().min(1).max(80).optional(),
      localDate,
    }),
    response: z.object({
      activeDays: z.number(),
      milestone: z.number(),
      seed: z.string(),
      dueMilestone: z.number().nullable(),
      nextMilestone: z.number().nullable(),
      questions: z.array(z.object({
        id: z.string(), section: z.string(), sectionLabel: z.string(),
        prompt: z.string(), promptSub: z.string(), speakText: z.string(),
        options: z.array(z.string()),
      })),
      history: z.array(assessmentReportShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const activeDays = await activeLearningDays(ctx);
      const rows = await db
        .select()
        .from(schema.stageAssessments)
        .orderBy(desc(schema.stageAssessments.id));
      const done = new Set(rows.map((r) => r.milestone));
      const dueMilestone =
        ASSESSMENT_MILESTONES.find((m) => activeDays >= m && !done.has(m)) ?? null;
      const nextMilestone = ASSESSMENT_MILESTONES.find((m) => activeDays < m) ?? null;
      const milestone = args.milestone ?? dueMilestone ?? nextMilestone ?? 90;
      const seed = args.seed ?? `${milestone}:${args.localDate}`;
      const questions = await buildAssessmentQuestions(seed);
      return {
        activeDays,
        milestone,
        seed,
        dueMilestone,
        nextMilestone,
        questions: questions.map((q) => ({
          id: q.id, section: q.section, sectionLabel: q.sectionLabel,
          prompt: q.prompt, promptSub: q.promptSub, speakText: q.speakText,
          options: q.options,
        })),
        history: rows.map(assessmentReportOut),
      };
    },
  }),

  submitStageAssessment: defineAction({
    description:
      "提交阶段评估：服务端按同一种子重建题目判分，出阶段报告（总分/四板块/估识词量/建议层/强弱项/建议继续减量或补技能课）并落表可回看、与上次对比；不改任何进度与排期，只记一条活动日志。",
    request: z.object({
      milestone: z.number().int().min(0).max(3650),
      seed: z.string().min(1).max(80),
      localDate,
      answers: z.array(z.object({
        id: z.string().min(1).max(80),
        choice: z.string().max(300),
      })).min(1).max(40),
    }),
    response: z.object({
      report: assessmentReportShape,
      previous: assessmentReportShape.nullable(),
      scoreDelta: z.number().nullable(),
      estimatedDelta: z.number().nullable(),
      review: z.array(z.object({
        id: z.string(), sectionLabel: z.string(), prompt: z.string(),
        speakText: z.string(), choice: z.string(), answer: z.string(),
        correct: z.boolean(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const questions = await buildAssessmentQuestions(args.seed);
      const choiceById = new Map(args.answers.map((a) => [a.id, a.choice]));
      if (questions.some((q) => !choiceById.has(q.id))) {
        throw new Error("阶段评估未答完：答完全部题目再提交");
      }
      // 同 seed 重复提交（双击/重试/恢复重发）只出第一份报告，
      // 不重复回流错题、不重复记活动日志。
      const assessmentKey = `assessment:${args.seed}`;
      const dupLog = (await db.select().from(schema.reviewLog)
        .where(eq(schema.reviewLog.idempotencyKey, assessmentKey)))[0];
      if (dupLog) {
        const rows = await db.select().from(schema.stageAssessments)
          .orderBy(desc(schema.stageAssessments.id));
        const existing = rows.find(
          (r) => r.milestone === args.milestone && r.localDate === args.localDate,
        ) ?? rows[0];
        if (existing) {
          const prevRow = rows.find((r) => r.id < existing.id) ?? null;
          const review = questions.map((q) => {
            const choice = choiceById.get(q.id) ?? "";
            return {
              id: q.id, sectionLabel: q.sectionLabel,
              prompt: q.prompt || q.speakText, speakText: q.speakText,
              choice, answer: q.answer, correct: choice === q.answer,
            };
          });
          return {
            report: assessmentReportOut(existing),
            previous: prevRow ? assessmentReportOut(prevRow) : null,
            scoreDelta: prevRow ? existing.scorePct - prevRow.scorePct : null,
            estimatedDelta: prevRow ? existing.estimatedKnown - prevRow.estimatedKnown : null,
            review,
          };
        }
      }
      const review = questions.map((q) => {
        const choice = choiceById.get(q.id) ?? "";
        return {
          id: q.id, sectionLabel: q.sectionLabel,
          prompt: q.prompt || q.speakText, speakText: q.speakText,
          choice, answer: q.answer, correct: choice === q.answer,
        };
      });
      const correct = review.filter((r) => r.correct).length;
      const total = questions.length;
      const scorePct = total ? Math.round((correct / total) * 100) : 0;
      const sectionLabels: Record<string, string> = {
        word: "单词", chunk: "词块", pattern: "句型", listening: "听力",
      };
      const sections = (["word", "chunk", "pattern", "listening"] as const).map((section) => {
        const qs = questions.filter((q) => q.section === section);
        const ok = qs.filter((q) => choiceById.get(q.id) === q.answer).length;
        return {
          section, label: sectionLabels[section] ?? section,
          total: qs.length, correct: ok,
          pct: qs.length ? Math.round((ok / qs.length) * 100) : 0,
        };
      });
      // 估识词量：单词板块按 CEFR 层正确率 × 该层词库量（与入口诊断同口径）。
      const { words } = await dataset();
      const libraryTotals = new Map<string, number>();
      for (const w of words) libraryTotals.set(w.cefr, (libraryTotals.get(w.cefr) ?? 0) + 1);
      let estimatedKnown = 0;
      let suggestedStart = "C2";
      for (const cefr of CEFR_LEVELS) {
        const qs = questions.filter((q) => q.section === "word" && q.cefr === cefr);
        const ok = qs.filter((q) => choiceById.get(q.id) === q.answer).length;
        const accuracy = qs.length ? ok / qs.length : 0;
        estimatedKnown += Math.round(accuracy * (libraryTotals.get(cefr) ?? 0));
        if (suggestedStart === "C2" && qs.length > 0 && accuracy < 0.85) {
          suggestedStart = cefr;
        }
      }
      const strengths = sections.filter((s) => s.pct >= 80).map((s) => s.label);
      const weaknesses = sections.filter((s) => s.pct < 60).map((s) => s.label);
      const weakest = [...sections].sort((a, b) => a.pct - b.pct)[0];
      const courseFor: Record<string, string> = {
        word: "构词与猜词", chunk: "句法与造句",
        pattern: "句法与造句", listening: "听力课",
      };
      let recommendation: string;
      let suggestedCourseName: string | null = null;
      if (scorePct >= 85) {
        recommendation = "继续当前节奏，可微增每日量或读挑战级短文";
      } else if (scorePct >= 70) {
        recommendation = `继续当前每日量，先补${weakest?.label ?? "弱项"}`;
        suggestedCourseName = weakest ? (courseFor[weakest.section] ?? null) : null;
      } else {
        recommendation = `建议减新词约 30% 先稳正确率，并补${weakest?.label ?? "弱项"}（每日量去课程详情改，不自动改）`;
        suggestedCourseName = weakest ? (courseFor[weakest.section] ?? null) : null;
      }
      recommendation += "（估识词量按每层 2 题粗估，只看趋势）";
      const activeDays = await activeLearningDays(ctx);
      const previousRow = (await db
        .select()
        .from(schema.stageAssessments)
        .orderBy(desc(schema.stageAssessments.id)))[0];
      const [inserted] = await db
        .insert(schema.stageAssessments)
        .values({
          milestone: args.milestone,
          localDate: args.localDate,
          activeDays,
          total, correct, scorePct, estimatedKnown, suggestedStart,
          sectionsJson: JSON.stringify(sections),
          strengthsJson: JSON.stringify(strengths),
          weaknessesJson: JSON.stringify(weaknesses),
          recommendation,
          suggestedCourseName,
          createdAt: new Date(),
        })
        .returning();
      if (!inserted) throw new Error("阶段报告保存失败");
      // 答错回流（批1）：逐题错答入错误日志，不改进度排期。
      for (const q of questions) {
        const choice = choiceById.get(q.id) ?? "";
        if (choice === q.answer) continue;
        const [rawKind, ...rest] = q.id.split(":");
        const itemId = rest.join(":");
        const kind = rawKind === "listening" ? "word" : (rawKind ?? "");
        if (!["word", "chunk", "pattern"].includes(kind) || !itemId) continue;
        const tc = await itemTitleCorrect(ctx, kind as GradeKind, itemId);
        await recordError(ctx, {
          kind, itemId, title: tc.title, correctText: tc.correctText,
          errorType: q.section === "listening" ? "listening" : q.section === "chunk" ? "chunk" : "meaning",
          sourceMode: "assessment", localDate: args.localDate,
          wrongText: choice ? `阶段评估选了「${choice}」` : "阶段评估未作答",
        });
      }
      await db.insert(schema.reviewLog).values({
        kind: "knowledge",
        itemId: `stage-${args.milestone}`,
        mode: "assessment",
        grade: scorePct >= 70 ? "good" : "hard",
        correct: scorePct >= 70 ? 1 : 0,
        eventType: "practice",
        idempotencyKey: assessmentKey,
        localDate: args.localDate,
      });
      ctx.invalidateQueries();
      const previous = previousRow ? assessmentReportOut(previousRow) : null;
      return {
        report: assessmentReportOut(inserted),
        previous,
        scoreDelta: previous ? scorePct - previous.scorePct : null,
        estimatedDelta: previous ? estimatedKnown - previous.estimatedKnown : null,
        review,
      };
    },
  }),

  // 【内部治理·一次性状态对齐，界面无入口】负荷漂移修复：把备考
  // 目标课恢复为当前主课唯一在学每日 12，其余课程移出在学。只改
  // courses.active/archived/daily_amount 与 settings 当前课/目标
  // 画像；全部进度、课程结构与引用、删除墓碑一律不动（移出在学
  // 不是删除，不写墓碑、可随时再加入）。改动前先存全量快照，
  // 可用 undoRestore 整批撤销；已对齐时幂等不写不存快照。
  restoreExamSoleActive: defineAction({
    description:
      "【内部治理·一次性状态对齐，界面无入口】恢复备考目标课为当前主课唯一在学每日12条：改动前先存全量备份快照，其余在学课程只移出在学（课程与全部进度保留、不写删除墓碑、可再加入），目标画像同步为备考；已对齐时幂等不改。返回快照 id、移出清单与在学每日合计。",
    request: z.object({ localDate }),
    response: z.object({
      snapshotId: z.string(),
      alreadyAligned: z.boolean(),
      currentCourseId: z.string(),
      currentCourseName: z.string(),
      dailyAmount: z.number(),
      deactivated: z.array(z.object({
        id: z.string(), name: z.string(), dailyAmount: z.number(),
      })),
      activeDailyTotal: z.number(),
    }),
    async handler(ctx, args) {
      await ensureBuiltinCourses(ctx);
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const rows = await db.select().from(schema.courses);
      const exam = rows.find((r) => r.id === "goal-备考");
      if (!exam) throw new Error("没有备考目标课，无法对齐");
      const others = rows.filter((r) => r.id !== exam.id && r.active !== 0);
      const alreadyAligned =
        settings.currentCourseId === exam.id &&
        exam.active !== 0 &&
        exam.archived === 0 &&
        exam.dailyAmount === 12 &&
        others.length === 0;
      if (alreadyAligned) {
        return {
          snapshotId: "",
          alreadyAligned: true,
          currentCourseId: exam.id,
          currentCourseName: exam.name,
          dailyAmount: exam.dailyAmount,
          deactivated: [],
          activeDailyTotal: exam.dailyAmount,
        };
      }
      const { payload } = await collectBackup(ctx, args.localDate);
      const snapshotId = `snap-exam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await db.insert(schema.backupSnapshots).values({
        id: snapshotId,
        label: `恢复备考唯一在学前快照 ${args.localDate}`,
        payloadJson: JSON.stringify(payload),
        undone: 0,
        createdAt: new Date(),
      });
      const now = new Date();
      await db
        .update(schema.courses)
        .set({ active: 1, archived: 0, dailyAmount: 12, updatedAt: now })
        .where(eq(schema.courses.id, exam.id));
      for (const other of others) {
        await db
          .update(schema.courses)
          .set({ active: 0, updatedAt: now })
          .where(eq(schema.courses.id, other.id));
      }
      await db
        .update(schema.settings)
        .set({
          currentCourseId: exam.id,
          goalProfile: "备考",
          updatedAt: now,
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return {
        snapshotId,
        alreadyAligned: false,
        currentCourseId: exam.id,
        currentCourseName: exam.name,
        dailyAmount: 12,
        deactivated: others.map((r) => ({
          id: r.id, name: r.name, dailyAmount: r.dailyAmount,
        })),
        activeDailyTotal: 12,
      };
    },
  }),

  rebuildSkillCourses: defineAction({
    description:
      "显式重建四门技能课（阅读/听力/口语/写作）：先存备份快照、清除四门删除墓碑，再把每门替换为能力阶梯×材料任务（阅读24短文/听力24脚本/口语24话题场景卡/写作20题目卡，结构化 payload+显式 skillChain，纯方法条目不进队列）；条目 id 确定性保留进度，不改当前课/在学/既有每日量，新建课不加入在学不抢主线；返回对账报告。自动导入与重构不会调用它，已删课程默认不复活。",
    request: z.object({ localDate }),
    response: z.object({
      snapshotId: z.string(),
      tombstonesCleared: z.number(),
      courses: z.array(z.object({
        name: z.string(), chain: z.string(), courseId: z.string(),
        created: z.boolean(), before: z.number(), after: z.number(),
        removedRefs: z.number(),
      })),
      currentCourseName: z.string(),
      activeDailyTotal: z.number(),
    }),
    async handler(ctx, args) {
      const result = await rebuildSkillCoursesCore(ctx, args.localDate);
      await clearCourseSessions(ctx, result.courses.map((c) => c.courseId));
      ctx.invalidateQueries();
      return result;
    },
  }),

  joinSuggestedCourse: defineAction({
    description:
      "一键把建议技能课加入在学（不存在先幂等导入预置/全书课）：只加在学不设当前、不改每日量与备考主课。",
    request: z.object({ courseName: z.string().trim().min(1).max(60) }),
    response: z.object({
      courseId: z.string(), courseName: z.string(), alreadyActive: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let course = (await db.select().from(schema.courses))
        .find((c) => c.name === args.courseName && c.archived === 0);
      if (!course) {
        // 显式一键加入：清除该课墓碑；技能课缺失走显式重建（新材料任务版），
        // 其余走重构补齐。
        await clearCourseTombstones(ctx, [args.courseName]);
        if (["阅读课", "听力课", "口语产出", "写作课"].includes(args.courseName)) {
          await rebuildSkillCoursesCore(ctx, "2026-12-21");
        } else {
          await restructureCoursesCore(ctx);
        }
        course = (await db.select().from(schema.courses))
          .find((c) => c.name === args.courseName && c.archived === 0);
      }
      if (!course) throw new Error(`没有找到「${args.courseName}」`);
      const alreadyActive = course.active !== 0;
      if (!alreadyActive) {
        await db
          .update(schema.courses)
          .set({ active: 1, updatedAt: new Date() })
          .where(eq(schema.courses.id, course.id));
        ctx.invalidateQueries();
      }
      return { courseId: course.id, courseName: course.name, alreadyActive };
    },
  }),

  checkCourseBadges: defineAction({
    description:
      "结算课程单元/整课完成徽章（克制版）：单元全部已学或整课学完时幂等发徽章，返回本次新得与本课全部徽章；只发徽章不改进度。",
    request: z.object({
      courseId: z.string().min(1).max(80),
      localDate,
    }),
    response: z.object({
      newBadges: z.array(z.object({
        id: z.string(), title: z.string(), unitId: z.string().nullable(),
      })),
      badges: z.array(z.object({
        id: z.string(), title: z.string(), unitId: z.string().nullable(),
        earnedLocalDate: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const result = await awardBadges(ctx, args.courseId, args.localDate);
      if (result.newBadges.length > 0) ctx.invalidateQueries();
      return result;
    },
  }),

  getPhonicsSeedWords: defineAction({
    description:
      "拼读判型生词种子：优先抽用户生词本真实生词（带拼读数据），按随机种子打乱并给出每个词的主音节类型与切分；生词不足时明示数量，客户端用题库补齐。只读不记账。",
    request: z.object({
      seed: z.string().min(1).max(80),
      count: z.number().int().min(1).max(20).default(8),
    }),
    response: z.object({
      words: z.array(z.object({
        wordId: z.number(), word: z.string(), meaningsZh: z.string(),
        syllableType: z.string(), syllables: z.string(),
      })),
      newBookTotal: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const { wordById, phonicsByWordId } = await dataset();
      const typeLabel: Record<string, string> = {
        closed: "闭音节短元音", open: "开音节长元音", vce: "magic e",
        vowelTeam: "元音组合", rControlled: "r 控制音节",
        consonantLe: "辅音 + le",
      };
      const wp = await db.select().from(schema.wordProgress);
      const candidates = wp
        .filter((p) => p.familiarity === "new")
        .map((p) => wordById.get(p.wordId))
        .filter((w): w is Word => Boolean(w))
        .filter((w) => /^[a-z]+$/.test(w.word))
        .map((w) => {
          const phonics = phonicsByWordId.get(w.id);
          const record =
            settings.accent === "en-GB"
              ? (phonics?.uk.syllables.length ? phonics.uk : phonics?.us)
              : (phonics?.us.syllables.length ? phonics.us : phonics?.uk);
          const syllables = record?.syllables ?? [];
          // 主音节 = 重读音节（stress 1），无标记取第一个有类型的。
          const main =
            syllables.find((s) => s.stress === 1 && typeLabel[s.type]) ??
            syllables.find((s) => typeLabel[s.type]);
          return main
            ? {
                wordId: w.id, word: w.word,
                meaningsZh: firstMeaning(w.meaningsZh),
                syllableType: typeLabel[main.type] as string,
                syllables: syllables.map((s) => s.text).join("-"),
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return {
        words: seededShuffle(candidates, `phonics-seed:${args.seed}`).slice(0, args.count),
        newBookTotal: candidates.length,
      };
    },
  }),


  getMorphologySeedWords: defineAction({
    description:
      "猜词拆解生词种子：优先抽用户生词本中能拆出 36 词根之一的真实生词（带词根与词族），不足时用错误日志里的词补；按随机种子打乱。只读不记账，客户端题库补齐剩余题目。",
    request: z.object({
      seed: z.string().min(1).max(80),
      count: z.number().int().min(1).max(20).default(6),
    }),
    response: z.object({
      words: z.array(z.object({
        wordId: z.number(), word: z.string(), meaningsZh: z.string(),
        root: z.string(), rootMeaning: z.string(), family: z.array(z.string()),
        source: z.string(),
      })),
      newBookTotal: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { wordById, words } = await dataset();
      const byName = new Map(words.map((w) => [w.word.toLowerCase(), w]));
      const seen = new Set<number>();
      const candidates: {
        wordId: number; word: string; meaningsZh: string;
        root: string; rootMeaning: string; family: string[]; source: string;
      }[] = [];
      const push = (word: Word | undefined, source: string) => {
        if (!word || seen.has(word.id) || !/^[a-z]+$/.test(word.word)) return;
        const root = rootForWord(word.word);
        if (!root) return;
        seen.add(word.id);
        candidates.push({
          wordId: word.id,
          word: word.word,
          meaningsZh: firstMeaning(word.meaningsZh),
          root: root.root,
          rootMeaning: root.meaning,
          family: root.family.map(([f]) => f),
          source,
        });
      };
      const wp = await db.select().from(schema.wordProgress);
      for (const row of wp) {
        if (row.familiarity === "new") push(wordById.get(row.wordId), "生词本");
      }
      const newBookTotal = candidates.length;
      if (candidates.length < args.count) {
        const errors = await db.select().from(schema.errorLog);
        for (const e of errors) {
          if (e.kind === "word") push(byName.get(e.title.toLowerCase()), "错误日志");
        }
      }
      return {
        words: seededShuffle(candidates, `morphology-seed:${args.seed}`).slice(0, args.count),
        newBookTotal,
      };
    },
  }),
} satisfies ActionsModule;
