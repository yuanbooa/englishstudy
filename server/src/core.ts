// 共享核心（地基拆分）：形状、置信调度、到期口径、队列候选、手动流转、
// 词条富化与日志记账。actions.ts 只留处理器，courses.ts 复用同一套口径。
import { z, type Ctx } from "@hatch/space-sdk";
import { and, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
GOAL_TOPIC_BOOST,
cefrIndex,
dataset,
type Chunk,
type SentencePattern,
type Word,
} from "./dataset";
import { rootForWord } from "./roots-data";

// ---------- shared shapes ----------

/** Precomputed phonics record (see dataset.ts / phonics-data.ts). */
export interface PhonicsRecordShape {
  irregular: boolean;
  syllables: {
    text: string;
    kinds: string;
    phonemes: string[];
    stress: number;
    coreStart: number;
    coreEnd: number;
    type: string;
  }[];
  units:
    | {
        grapheme: string;
        phonemes: string[];
        syllable: number;
        kind: "consonant" | "vowel" | "silent";
        rule: string | null;
      }[]
    | null;
  alt: PhonicsRecordShape | null;
}

export const phonicsRecordShape: z.ZodType<PhonicsRecordShape> = z.lazy(() =>
  z.object({
    irregular: z.boolean(),
    syllables: z.array(
      z.object({
        text: z.string(),
        kinds: z.string(),
        phonemes: z.array(z.string()),
        stress: z.number(),
        coreStart: z.number(),
        coreEnd: z.number(),
        type: z.string(),
      }),
    ),
    units: z
      .array(
        z.object({
          grapheme: z.string(),
          phonemes: z.array(z.string()),
          syllable: z.number(),
          kind: z.enum(["consonant", "vowel", "silent"]),
          rule: z.string().nullable(),
        }),
      )
      .nullable(),
    alt: phonicsRecordShape.nullable(),
  }),
);

export const EMPTY_PHONICS: PhonicsRecordShape = {
  irregular: true,
  syllables: [],
  units: null,
  alt: null,
};

export const wordDetail = z.object({
  id: z.number(),
  word: z.string(),
  ipaUk: z.string(),
  ipaUs: z.string(),
  cefr: z.string(),
  topic: z.string(),
  meaningsZh: z.string(),
  definitionEn: z.string(),
  example1En: z.string(),
  example1Zh: z.string(),
  example2En: z.string(),
  example2Zh: z.string(),
  collocations: z.string(),
  wordFamily: z.string(),
  synonyms: z.string(),
  antonyms: z.string(),
  tipZh: z.string(),
  wordType: z.string(),
  methodPrimary: z.string(),
  methodSecondary: z.string(),
  methodNote: z.string(),
  queueNo: z.number(),
  valueScore: z.number(),
  phonics: z.object({ uk: phonicsRecordShape, us: phonicsRecordShape }),
  familyWords: z.array(
    z.object({
      id: z.number(),
      word: z.string(),
      pos: z.string(),
      cefr: z.string(),
      topic: z.string(),
      valueScore: z.number(),
      meaningsZh: z.string(),
    }),
  ),
  /** 词根词族一行：所属 36 词根之一 + 同根词 chips 互跳；无则 null。 */
  rootFamily: z
    .object({
      root: z.string(),
      meaning: z.string(),
      stage: z.string(),
      words: z.array(
        z.object({
          id: z.number(),
          word: z.string(),
          cefr: z.string(),
          meaningsZh: z.string(),
        }),
      ),
    })
    .nullable(),
  synonymsResolved: z.array(
    z.object({ id: z.number(), word: z.string(), cefr: z.string() }),
  ),
  antonymsResolved: z.array(
    z.object({ id: z.number(), word: z.string(), cefr: z.string() }),
  ),
  relatedChunks: z.array(
    z.object({
      id: z.string(),
      chunk: z.string(),
      pattern: z.string(),
      meaningsZh: z.string(),
      cefr: z.string(),
      category: z.string(),
      chunkType: z.string(),
    }),
  ),
  /** Sentence patterns headed by / containing this word (agree -> agree to do). */
  relatedPatterns: z.array(
    z.object({
      id: z.string(),
      pattern: z.string(),
      meaningsZh: z.string(),
      cefr: z.string(),
      category: z.string(),
      group: z.string(),
      subcategory: z.string(),
    }),
  ),
});

export const chunkDetail = z.object({
  id: z.string(),
  chunk: z.string(),
  ipaUk: z.string(),
  ipaUs: z.string(),
  cefr: z.string(),
  category: z.string(),
  subcategory: z.string(),
  meaningsZh: z.string(),
  definitionEn: z.string(),
  example1En: z.string(),
  example1Zh: z.string(),
  example2En: z.string(),
  example2Zh: z.string(),
  collocations: z.string(),
  pattern: z.string(),
  synonyms: z.string(),
  antonyms: z.string(),
  tipZh: z.string(),
  chunkType: z.string(),
  variantOf: z.string(),
  /** Main/variant cross-links so near-duplicates are learned once. */
  variants: z.array(
    z.object({
      id: z.string(),
      chunk: z.string(),
      pattern: z.string(),
      meaningsZh: z.string(),
      cefr: z.string(),
      relation: z.enum(["main", "variant"]),
    }),
  ),
  phonics: z.object({
    uk: z.array(
      z.object({ text: z.string(), record: phonicsRecordShape.nullable() }),
    ),
    us: z.array(
      z.object({ text: z.string(), record: phonicsRecordShape.nullable() }),
    ),
  }),
  /** 交叉索引：同头词的相关句型/词块（详情页一行 chips 互跳）。 */
  relatedPatterns: z.array(
    z.object({
      id: z.string(), pattern: z.string(), meaningsZh: z.string(),
      cefr: z.string(), group: z.string(),
    }),
  ),
  relatedChunks: z.array(
    z.object({
      id: z.string(), chunk: z.string(), meaningsZh: z.string(), cefr: z.string(),
    }),
  ),
  /** Head words resolved in the 11,000-word library (reverse link). */
  headWords: z.array(
    z.object({ id: z.number(), word: z.string(), cefr: z.string() }),
  ),
});

export const patternDetail = z.object({
  id: z.string(),
  pattern: z.string(),
  cefr: z.string(),
  category: z.string(),
  group: z.string(),
  subcategory: z.string(),
  collocations: z.string(),
  meaningsZh: z.string(),
  definitionEn: z.string(),
  example1En: z.string(),
  example1Zh: z.string(),
  example2En: z.string(),
  example2Zh: z.string(),
  tipZh: z.string(),
  phonics: z.object({
    uk: z.array(
      z.object({ text: z.string(), record: phonicsRecordShape.nullable() }),
    ),
    us: z.array(
      z.object({ text: z.string(), record: phonicsRecordShape.nullable() }),
    ),
  }),
  /** 交叉索引：同头词的相关句型/词块（详情页一行 chips 互跳）。 */
  relatedPatterns: z.array(
    z.object({
      id: z.string(), pattern: z.string(), meaningsZh: z.string(),
      cefr: z.string(), group: z.string(),
    }),
  ),
  relatedChunks: z.array(
    z.object({
      id: z.string(), chunk: z.string(), meaningsZh: z.string(), cefr: z.string(),
    }),
  ),
  headWords: z.array(
    z.object({ id: z.number(), word: z.string(), cefr: z.string() }),
  ),
});

export const progressShape = z.object({
  status: z.string(),
  depth: z.string(),
  ease: z.number(),
  intervalDays: z.number(),
  reps: z.number(),
  lapses: z.number(),
  correctCount: z.number(),
  wrongCount: z.number(),
  starred: z.boolean(),
  familiarity: z.string().nullable(),
  confidence: z.string().nullable(),
  storedConfidence: z.string().nullable(),
  legacySchedule: z.boolean(),
  scheduleVersion: z.number(),
  dueAt: z.string().nullable(),
  lastReviewedAt: z.string().nullable(),
  mySentence: z.string().nullable(),
});

export const settingsShape = z.object({
  dailyNew: z.number(),
  dailyMinutes: z.number(),
  reviewCap: z.number(),
  chunkDaily: z.number(),
  patternDaily: z.number(),
  startCefr: z.string(),
  goalProfile: z.string(),
  accent: z.enum(["en-GB", "en-US"]),
  phonicsEnabled: z.boolean(),
  currentCourseId: z.string().nullable(),
  learningIntensity: z.enum(["auto", "D1", "D2", "D3"]),
  readStepEnabled: z.boolean(),
  autoReadEnabled: z.boolean(),
  reviewWeekday: z.number().nullable(),
  loadOverrideDate: z.string().nullable(),
  sentenceParseEnabled: z.boolean(),
});

export const gradeEnum = z.enum(["again", "hard", "good", "easy"]);
export const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Client timezone offset (Date.getTimezoneOffset) for day-boundary due checks. */
export const tzOffsetMinutes = z.number().int().min(-840).max(840).optional();

/** Unified 词库 row: words and chunks share one list skeleton. */
export const libraryItemShape = z.object({
  kind: z.enum(["word", "chunk", "pattern"]),
  id: z.string(),
  title: z.string(),
  ipaUk: z.string(),
  ipaUs: z.string(),
  cefr: z.string(),
  meaningsZh: z.string(),
  pattern: z.string(),
  facet: z.string(),
  subcategory: z.string(),
  chunkType: z.string(),
  /** 搭配句型 / 语法句型 for pattern rows, "" otherwise. */
  patternGroup: z.string(),
  variantOfTitle: z.string(),
  headVerb: z.string(),
  valueScore: z.number(),
  depth: z.string(),
  status: z.string(),
  familiarity: z.string().nullable(),
  confidence: z.string().nullable(),
  storedConfidence: z.string().nullable(),
  intervalDays: z.number(),
  legacySchedule: z.boolean(),
  dueAt: z.string().nullable(),
  overdue: z.boolean(),
  due: z.boolean(),
  starred: z.boolean(),
  active: z.boolean(),
});

/** Chunk categories in learning-path order (not alphabetical). */
export const CHUNK_CATEGORY_ORDER = [
  "功能表达",
  "动词短语",
  "场景表达",
  "逻辑连接",
  "名词词组",
  "副词词组",
];

/** 语法句型 categories in learning-path order. 搭配句型 reuses the chunk
 *  taxonomy (CHUNK_CATEGORY_ORDER) for its categories. */
export const PATTERN_CATEGORY_ORDER = [
  "动词+to do",
  "动词+doing",
  "动词+宾语+to do",
  "动词+宾语+doing",
  "It句型",
  "比较句型",
  "其他句型",
];

/** Core verbs whose chunks aggregate as a family inside a category. */
export const CORE_VERBS = new Set([
  "take", "get", "make", "have", "go", "do", "come", "put", "keep",
  "give", "bring", "set", "look", "turn", "run", "break", "hold",
  "pay", "see", "work", "bring", "carry", "catch", "draw", "fall",
  "find", "follow", "leave", "let", "live", "lose", "meet", "move",
  "pass", "pick", "play", "point", "pull", "reach", "read", "send",
  "show", "sit", "speak", "stand", "stay", "stop", "talk", "tell",
  "think", "try", "use", "walk", "watch", "write",
]);

export function chunkHeadVerb(chunk: string): string {
  const first = chunk.toLowerCase().match(/[a-z']+/)?.[0] ?? "";
  return CORE_VERBS.has(first) ? first : "";
}

export type WordProgressRow = typeof schema.wordProgress.$inferSelect;
export type ChunkProgressRow = typeof schema.chunkProgress.$inferSelect;
export type PatternProgressRow = typeof schema.patternProgress.$inferSelect;
export type CustomProgressRow = typeof schema.customProgress.$inferSelect;
export type AnyProgressRow = WordProgressRow | ChunkProgressRow | PatternProgressRow | CustomProgressRow;

export type Confidence = "low" | "midLow" | "midHigh" | "high";

/** Stored confidence, or a derivation for legacy rows written before tiers. */
export function confidenceOf(
  p: AnyProgressRow | undefined | null,
): Confidence | null {
  if (!p) return null;
  if (p.confidence) return p.confidence;
  if (p.familiarity === "new") return p.status === "learning" ? "low" : "midLow";
  if (p.familiarity === "known")
    return p.status === "mastered" || p.status === "known" ? "high" : "midHigh";
  return null;
}

export const STANDARD_INTERVALS: Record<Confidence, number[]> = {
  low: [1, 2, 3],
  midLow: [3, 4, 5],
  midHigh: [30, 60, 90, 135, 180],
  high: [60, 120, 180],
};

/**
 * A pre-P1 schedule whose stored interval/confidence does not match the
 * current confidence model. Rows already written by the current model
 * (scheduleVersion 1), and pre-P1 rows that happen to match it exactly
 * (e.g. 记得 30 天 with stored confidence), are not legacy. Nothing is
 * rewritten on read — alignment is an explicit, confirmed action.
 */
export function isLegacySchedule(p: AnyProgressRow | undefined | null): boolean {
  if (!p || !p.dueAt || p.scheduleVersion >= 1) return false;
  const interval = Math.round(p.intervalDays);
  if (p.familiarity) {
    if (!p.confidence) return true;
    return !STANDARD_INTERVALS[p.confidence].includes(interval);
  }
  const anyStandard = new Set(Object.values(STANDARD_INTERVALS).flat());
  return !anyStandard.has(interval);
}

export function progressOut(
  p: AnyProgressRow | undefined | null,
): z.infer<typeof progressShape> | null {
  if (!p) return null;
  return {
    status: p.status,
    depth: "depth" in p ? p.depth : "D2",
    ease: p.ease,
    intervalDays: p.intervalDays,
    reps: p.reps,
    lapses: p.lapses,
    correctCount: p.correctCount,
    wrongCount: p.wrongCount,
    starred: p.starred !== 0,
    familiarity: p.familiarity ?? null,
    confidence: confidenceOf(p),
    storedConfidence: p.confidence ?? null,
    legacySchedule: isLegacySchedule(p),
    scheduleVersion: p.scheduleVersion,
    dueAt: p.dueAt ? p.dueAt.toISOString() : null,
    lastReviewedAt: p.lastReviewedAt ? p.lastReviewedAt.toISOString() : null,
    mySentence: null,
  };
}

export async function loadSettings(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  if (rows[0]) return rows[0];
  const [inserted] = await db
    .insert(schema.settings)
    .values({ id: 1 })
    .returning();
  if (!inserted) throw new Error("settings 初始化失败");
  return inserted;
}

export function settingsOut(s: typeof schema.settings.$inferSelect, profile?: { startCefr: string; goalProfile: string }) {
  return {
    dailyNew: s.dailyNew,
    dailyMinutes: s.dailyMinutes,
    reviewCap: s.reviewCap,
    chunkDaily: s.chunkDaily,
    patternDaily: s.patternDaily,
    startCefr: profile?.startCefr ?? s.startCefr,
    goalProfile: profile?.goalProfile ?? s.goalProfile,
    accent: s.accent,
    phonicsEnabled: s.phonicsEnabled !== 0,
    currentCourseId: s.currentCourseId ?? null,
    learningIntensity: s.learningIntensity ?? "auto",
    readStepEnabled: (s.readStepEnabled ?? 1) !== 0,
    autoReadEnabled: (s.autoReadEnabled ?? 1) !== 0,
    reviewWeekday: s.reviewWeekday ?? null,
    loadOverrideDate: s.loadOverrideDate ?? null,
    sentenceParseEnabled: (s.sentenceParseEnabled ?? 0) !== 0,
  };
}

// ---------- confidence-tier scheduling ----------
//
// One decision scale, four confidence tiers, each with its own check
// interval (words and chunks share the rules; existing due dates are never
// rewritten in bulk — new rules apply from the next decision):
//   忘了 again  low    0–30%   生词本        1–3 days
//   模糊 hard   midLow 40–60%  生词本        3–5 days
//   记得   good   midHigh 70–85% 熟词本·待确认 30 → 60 → 90 → 135 → 180
//   秒懂 easy   high   90–100% 熟词本·已确认 60 → 120 → 180（标准档表）
// 只有首学与到期正式抽查推进/回退间隔；提前练习（未到期再评）评
// 记得/秒懂只记熟悉度与正确记录，不改变复习日期（与 quiz 答对只记
// 计数同一口径），评忘了/模糊仍回退提前抽查（与 quiz 答错进生词本
// 同一口径）。同组巩固（requeue）同提前练习。
// Manual 加入生词本 counts as 模糊 (midLow, 3 days). Reaction time is the
// pre-reveal recall latency only; the client locks it at reveal so the
// preview the learner sees is the interval actually scheduled.

export interface SrsState {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  wrongCount: number;
}

export const CONFIDENCE_FOR_GRADE: Record<string, Confidence> = {
  again: "low",
  hard: "midLow",
  good: "midHigh",
  easy: "high",
};

/** 记得 ladder: first 30, then 60, 90, then ~1.5x growth capped at 180. */
export function goodInterval(prevInterval: number): number {
  if (prevInterval < 30) return 30;
  if (prevInterval < 60) return 60;
  if (prevInterval < 90) return 90;
  return Math.min(180, Math.round(prevInterval * 1.5));
}

/**
 * 秒懂 ladder, aligned to the standard high-tier table [60, 120, 180]:
 * the next standard rung above the previous interval. A 90-day （记得）
 * or 135-day row graded 秒懂 lands on 120 / 180 — never the off-table
 * 135 (= 90 × 1.5) the old ×1.5 step produced. Monotonic over every
 * previous interval, capped at 180; existing rows are not rewritten.
 */
export function easyInterval(prevInterval: number): number {
  if (prevInterval < 60) return 60;
  if (prevInterval < 120) return 120;
  return 180;
}

export function applyGrade(
  prev: SrsState,
  grade: z.infer<typeof gradeEnum>,
  now: Date,
  responseMs?: number | null,
  cefr?: string,
) {
  let { ease, intervalDays, reps, lapses } = prev;
  const isNew = reps === 0;
  const fast = responseMs != null && responseMs <= 6000;
  const slow = responseMs != null && responseMs >= 25000;
  const failureHistory = lapses >= 1 || prev.wrongCount >= 2;
  if (grade === "again") {
    // 1–3 days: slow / repeated failure / hard (C1+) words pull to 1,
    // fast or first failure pushes to 3, otherwise 2.
    let days = 2;
    if (fast) days += 1;
    if (slow) days -= 1;
    if (isNew || (lapses === 0 && prev.wrongCount === 0)) days += 1;
    if (lapses >= 2 || prev.wrongCount >= 3) days -= 1;
    if (cefr === "C1" || cefr === "C2") days -= 1;
    intervalDays = Math.min(3, Math.max(1, days));
    lapses += isNew ? 0 : 1;
    ease = Math.max(1.3, ease - 0.2);
  } else if (grade === "hard") {
    // 3–5 days: fast 5, slow 3, otherwise 4; failure history pulls down.
    let days = fast ? 5 : slow ? 3 : 4;
    if (failureHistory) days -= 1;
    intervalDays = Math.min(5, Math.max(3, days));
    ease = Math.max(1.3, ease - 0.15);
  } else if (grade === "good") {
    intervalDays = goodInterval(prev.intervalDays);
    if (fast) ease = Math.min(3.0, ease + 0.05);
    if (slow) ease = Math.max(1.3, ease - 0.05);
  } else {
    intervalDays = easyInterval(prev.intervalDays);
    ease = Math.min(3.0, ease + 0.15);
  }
  reps += 1;
  const dueAt = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000);
  const status: "learning" | "review" | "mastered" =
    grade === "easy" ? "mastered" : grade === "again" ? "learning" : "review";
  return {
    ease,
    intervalDays,
    reps,
    lapses,
    dueAt,
    status,
    confidence: CONFIDENCE_FOR_GRADE[grade] ?? ("midLow" as Confidence),
  };
}

export function intervalLabel(intervalDays: number): string {
  return `${Math.round(intervalDays)} 天后抽查`;
}

/**
 * Preview of the next interval for each grade, shown under the decision
 * buttons. fast/slow variants let the client show the exact interval for
 * the locked pre-reveal reaction time; label/intervalDays are the base
 * (mid-speed or unmeasured) variant. Same applyGrade as the real grading,
 * so preview and actual due date always agree.
 *
 * `practice` = early practice on an already-learned, not-yet-due item
 * (or a same-session requeue): 记得/秒懂 only record familiarity and do
 * not move the review date, so their preview says 复习日不变 with the
 * current interval kept; 忘了/模糊 still retreat to an earlier check.
 */
export function gradePreviews(prev: SrsState, cefr?: string, practice = false) {
  const now = new Date();
  return (["again", "hard", "good", "easy"] as const).map((g) => {
    const base = applyGrade({ ...prev }, g, now, null, cefr);
    const fast = applyGrade({ ...prev }, g, now, 2000, cefr);
    const slow = applyGrade({ ...prev }, g, now, 40000, cefr);
    if (practice && (g === "good" || g === "easy")) {
      return {
        grade: g,
        label: "复习日不变",
        fastLabel: "复习日不变",
        slowLabel: "复习日不变",
        intervalDays: prev.intervalDays,
        fastIntervalDays: prev.intervalDays,
        slowIntervalDays: prev.intervalDays,
        confidence: base.confidence,
      };
    }
    return {
      grade: g,
      label: intervalLabel(base.intervalDays),
      fastLabel: intervalLabel(fast.intervalDays),
      slowLabel: intervalLabel(slow.intervalDays),
      intervalDays: base.intervalDays,
      fastIntervalDays: fast.intervalDays,
      slowIntervalDays: slow.intervalDays,
      confidence: base.confidence,
    };
  });
}

export const gradePreviewShape = z.array(
  z.object({
    grade: z.string(),
    label: z.string(),
    fastLabel: z.string(),
    slowLabel: z.string(),
    intervalDays: z.number(),
    fastIntervalDays: z.number(),
    slowIntervalDays: z.number(),
    confidence: z.string(),
  }),
);

export function srsStateOf(
  p: AnyProgressRow | undefined | null,
): SrsState {
  return p
    ? {
        ease: p.ease,
        intervalDays: p.intervalDays,
        reps: p.reps,
        lapses: p.lapses,
        wrongCount: p.wrongCount,
      }
    : { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, wrongCount: 0 };
}

// ---------- due determination (single source of truth) ----------
//
// Day-granularity SRS: an item is due when it is scheduled (graded at
// least once, or in 熟词本 awaiting its check) and its check date falls
// before the start of the learner's tomorrow. Home counts, review /
// chunk / pattern queues, library due groups and the 7-day forecast all
// use isDue/isScheduled with the same dueBefore boundary, so the numbers
// can never disagree. Removing an item from its book keeps the scheduled
// check (familiarity null, dueAt kept) — it still enters the queue on
// its date, and list rows show 未标记 + 抽查日 for that state.

export function dayStartUtc(dateStr: string, tzOffset = 0): Date {
  return new Date(Date.parse(`${dateStr}T00:00:00Z`) + tzOffset * 60000);
}

/** Start of the learner's tomorrow; due = scheduled with dueAt before it. */
export function dueBeforeFor(localDateStr?: string, tzOffset?: number): Date {
  if (!localDateStr) return new Date();
  return dayStartUtc(shiftDate(localDateStr, 1), tzOffset ?? 0);
}

export function isScheduled(p: AnyProgressRow | undefined | null): boolean {
  return Boolean(
    p &&
      p.status !== "known" &&
      (p.reps > 0 || p.familiarity === "known") &&
      p.dueAt,
  );
}

export function isDue(
  p: AnyProgressRow | undefined | null,
  dueBefore: Date,
): boolean {
  return Boolean(isScheduled(p) && p?.dueAt && p.dueAt < dueBefore);
}

export function isOverdue(
  p: AnyProgressRow | undefined | null,
  localDateStr?: string,
  tzOffset?: number,
): boolean {
  if (!isScheduled(p) || !p?.dueAt) return false;
  const todayStart = localDateStr
    ? dayStartUtc(localDateStr, tzOffset ?? 0)
    : new Date();
  return p.dueAt < todayStart;
}

export type LogEventType =
  | "first"
  | "check"
  | "requeue"
  | "practice"
  | "manual"
  | "quiz"
  | "diagnostic";

/** Semantic event for a grading: formal check only when the item was due. */
export function gradeEventType(
  prev: AnyProgressRow | undefined | null,
  dueBefore: Date,
  requeue?: boolean,
): LogEventType {
  if (requeue) return "requeue";
  if (prev && isDue(prev, dueBefore)) return "check";
  if (!prev || (prev.reps === 0 && prev.familiarity !== "known"))
    return "first";
  return "practice";
}

export async function saveSentence(
  ctx: Ctx,
  kind: "word" | "chunk" | "pattern" | "custom",
  itemId: string,
  sentence?: string,
): Promise<void> {
  // 写作任务产出可达 300 词（约 2000 字符），上限与 gradeItem 对齐。
  const text = sentence?.trim().slice(0, 4000);
  if (!text) return;
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select()
    .from(schema.userSentences)
    .where(
      and(
        eq(schema.userSentences.kind, kind),
        eq(schema.userSentences.itemId, itemId),
      ),
    );
  if (existing[0]) {
    await db
      .update(schema.userSentences)
      .set({ sentence: text, updatedAt: new Date() })
      .where(
        and(
          eq(schema.userSentences.kind, kind),
          eq(schema.userSentences.itemId, itemId),
        ),
      );
  } else {
    await db
      .insert(schema.userSentences)
      .values({ kind, itemId, sentence: text, updatedAt: new Date() });
  }
}

export async function sentenceMap(
  ctx: Ctx,
  kind: "word" | "chunk" | "pattern" | "custom",
): Promise<Map<string, string>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.userSentences)
    .where(eq(schema.userSentences.kind, kind));
  return new Map(rows.map((r) => [r.itemId, r.sentence]));
}

export function withSentence<T extends { mySentence: string | null }>(
  progress: T | null,
  sentence: string | undefined,
): T | null {
  if (!progress) return progress;
  return { ...progress, mySentence: sentence ?? null };
}

// ---------- word enrichment: family / syn-ant links / related chunks ----------

export interface WordIndex {
  byName: Map<string, Word>;
  chunksByToken: Map<string, Chunk[]>;
  patternsByToken: Map<string, SentencePattern[]>;
}

/** Slot / function tokens never count as a pattern's head word. */
export const HEAD_SKIP = new Set([
  "something", "somebody", "someone", "doing", "do", "adj", "a", "b",
  "one's", "oneself", "be", "is", "are", "was", "were", "it", "there",
  "the", "an", "to", "of", "for", "with", "on", "in", "at", "by", "from",
  "as", "that", "than",
]);

export function phraseTokens(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .split(/[^a-z'-]+/)
    .filter((tok) => tok.length >= 2);
}

export let wordIndexCache: Promise<WordIndex> | null = null;

export function wordIndex(): Promise<WordIndex> {
  if (!wordIndexCache) {
    wordIndexCache = dataset().then(({ words, chunks, patterns }) => {
      const byName = new Map<string, Word>();
      for (const w of words) {
        const key = w.word.toLowerCase();
        if (!byName.has(key)) byName.set(key, w);
      }
      const chunksByToken = new Map<string, Chunk[]>();
      for (const c of chunks) {
        const tokens = new Set(
          `${c.chunk} ${c.pattern}`
            .toLowerCase()
            .split(/[^a-z'-]+/)
            .filter((t) => t.length >= 2),
        );
        for (const t of tokens) {
          const list = chunksByToken.get(t) ?? [];
          list.push(c);
          chunksByToken.set(t, list);
        }
      }
      const patternsByToken = new Map<string, SentencePattern[]>();
      for (const pat of patterns) {
        for (const tok of new Set(phraseTokens(pat.pattern))) {
          const list = patternsByToken.get(tok) ?? [];
          list.push(pat);
          patternsByToken.set(tok, list);
        }
      }
      return { byName, chunksByToken, patternsByToken };
    });
  }
  return wordIndexCache;
}

/** Attach resolved word-family links, syn/ant links and related chunks. */
export async function enrichWord(word: Word): Promise<z.infer<typeof wordDetail>> {
  const { byName, chunksByToken, patternsByToken } = await wordIndex();
  const { phonicsByWordId } = await dataset();
  const familyWords: z.infer<typeof wordDetail>["familyWords"] = [];
  for (const part of word.wordFamily.split(";")) {
    const m = part.trim().match(/^([A-Za-z][A-Za-z' -]*?)(?:\s*\(([^)]+)\))?$/);
    if (!m) continue;
    const name = (m[1] ?? "").trim();
    const linked = byName.get(name.toLowerCase());
    if (!linked || linked.id === word.id) continue;
    if (familyWords.some((f) => f.id === linked.id)) continue;
    familyWords.push({
      id: linked.id,
      word: linked.word,
      pos: (m[2] ?? "").trim(),
      cefr: linked.cefr,
      topic: linked.topic,
      valueScore: linked.valueScore,
      meaningsZh: linked.meaningsZh,
    });
  }
  const resolveList = (raw: string) =>
    raw
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .flatMap((name) => {
        const linked = byName.get(name.toLowerCase());
        return linked && linked.id !== word.id
          ? [{ id: linked.id, word: linked.word, cefr: linked.cefr }]
          : [];
      })
      .slice(0, 8);
  const related = (chunksByToken.get(word.word.toLowerCase()) ?? [])
    .slice()
    .sort((a, b) => {
      const score = (c: Chunk) =>
        (c.chunk.toLowerCase().startsWith(word.word.toLowerCase()) ? 0 : 1) +
        cefrIndex(c.cefr) / 10;
      return score(a) - score(b);
    })
    .slice(0, 6)
    .map((c) => ({
      id: c.id,
      chunk: c.chunk,
      pattern: c.pattern,
      meaningsZh: displayChunkMeanings(c.meaningsZh),
      cefr: c.cefr,
      category: c.category,
      chunkType: c.chunkType,
    }));
  // Patterns headed by this word first (agree -> agree with / agree on
  // something [搭配句型], agree to do [语法句型]), then patterns merely
  // containing it. Cap each group separately so the 300 搭配 never crowd
  // out the 100 语法 (and vice versa) in the word-detail tab.
  const patternScore = (pat: SentencePattern) =>
    (phraseTokens(pat.pattern).find((tok) => !HEAD_SKIP.has(tok)) ===
    word.word.toLowerCase()
      ? 0
      : 1) +
    cefrIndex(pat.cefr) / 10;
  const sortedPatterns = (patternsByToken.get(word.word.toLowerCase()) ?? [])
    .slice()
    .sort(
      (a, b) =>
        patternScore(a) - patternScore(b) ||
        a.pattern.localeCompare(b.pattern),
    );
  const relatedPatterns = [
    ...sortedPatterns.filter((pat) => pat.group === "搭配句型").slice(0, 5),
    ...sortedPatterns.filter((pat) => pat.group === "语法句型").slice(0, 5),
  ]
    .sort(
      (a, b) =>
        patternScore(a) - patternScore(b) ||
        a.pattern.localeCompare(b.pattern),
    )
    .map((pat) => ({
      id: pat.id,
      pattern: pat.pattern,
      meaningsZh: displayChunkMeanings(pat.meaningsZh),
      cefr: pat.cefr,
      category: pat.category,
      group: pat.group,
      subcategory: pat.subcategory,
    }));
  const rootDef = rootForWord(word.word);
  const rootFamily = rootDef
    ? {
        root: rootDef.root,
        meaning: rootDef.meaning,
        stage: rootDef.stage,
        words: rootDef.family
          .filter(([f]) => f !== word.word.toLowerCase())
          .flatMap(([f, zh]) => {
            const linked = byName.get(f);
            return linked && linked.id !== word.id
              ? [{ id: linked.id, word: linked.word, cefr: linked.cefr, meaningsZh: zh }]
              : [];
          })
          .slice(0, 4),
      }
    : null;
  return {
    ...word,
    rootFamily: rootFamily && rootFamily.words.length > 0 ? rootFamily : null,
    phonics: phonicsByWordId.get(word.id) ?? {
      uk: EMPTY_PHONICS,
      us: EMPTY_PHONICS,
    },
    familyWords,
    synonymsResolved: resolveList(word.synonyms),
    antonymsResolved: resolveList(word.antonyms),
    relatedChunks: related,
    relatedPatterns,
  };
}

/**
 * Head words of a chunk/pattern phrase, resolved in the word library for
 * the reverse link (keep an eye out for something -> keep, eye). Slot and
 * function tokens are skipped; at most two, in phrase order.
 */
export async function headWordsOf(
  phrase: string,
): Promise<{ id: number; word: string; cefr: string }[]> {
  const { byName } = await wordIndex();
  const out: { id: number; word: string; cefr: string }[] = [];
  for (const tok of phraseTokens(phrase)) {
    if (HEAD_SKIP.has(tok)) continue;
    const linked = byName.get(tok);
    if (!linked || out.some((h) => h.id === linked.id)) continue;
    out.push({ id: linked.id, word: linked.word, cefr: linked.cefr });
    if (out.length >= 2) break;
  }
  return out;
}

/**
 * Chunk meanings carry inconsistent POS prefixes in the source library
 * (phr. 754 / n. 86 / adv. 75 / none 184). The data keeps the original for
 * traceability; every display surface strips the prefix and shows the
 * chunk type instead, so 句型框/社交套话 never read as "phr. …".
 */
export function displayChunkMeanings(meaningsZh: string): string {
  return meaningsZh
    .split("|")
    .map((sense) => sense.trim().replace(/^(phr|n|adv|prep|adj|v)\.\s+/, ""))
    .join(" | ");
}


/**
 * 交叉索引：以短语头词（跳过槽位/功能词）查同头词的词块与句型，
 * 供词块↔句型↔动词详情页一行 chips 互跳；排除自身，各至多 6 条，
 * 头词开头的优先、CEFR 低的优先。
 */
export async function relatedForPhrase(
  phrase: string,
  exclude: { chunkId?: string; patternId?: string } = {},
) {
  const { chunksByToken, patternsByToken } = await wordIndex();
  const heads = phraseTokens(phrase).filter((t) => !HEAD_SKIP.has(t)).slice(0, 2);
  const chunkMap = new Map<string, Chunk>();
  const patternMap = new Map<string, SentencePattern>();
  for (const head of heads) {
    for (const c of chunksByToken.get(head) ?? []) {
      if (c.id !== exclude.chunkId) chunkMap.set(c.id, c);
    }
    for (const pat of patternsByToken.get(head) ?? []) {
      if (pat.id !== exclude.patternId) patternMap.set(pat.id, pat);
    }
  }
  const headScore = (text: string) =>
    heads.some((h) => text.toLowerCase().startsWith(h)) ? 0 : 1;
  return {
    relatedChunks: [...chunkMap.values()]
      .sort((a, b) => headScore(a.chunk) - headScore(b.chunk) || cefrIndex(a.cefr) - cefrIndex(b.cefr) || a.chunk.localeCompare(b.chunk))
      .slice(0, 6)
      .map((c) => ({ id: c.id, chunk: c.chunk, meaningsZh: displayChunkMeanings(c.meaningsZh), cefr: c.cefr })),
    relatedPatterns: [...patternMap.values()]
      .sort((a, b) => headScore(a.pattern) - headScore(b.pattern) || cefrIndex(a.cefr) - cefrIndex(b.cefr) || a.pattern.localeCompare(b.pattern))
      .slice(0, 6)
      .map((pat) => ({ id: pat.id, pattern: pat.pattern, meaningsZh: displayChunkMeanings(pat.meaningsZh), cefr: pat.cefr, group: pat.group })),
  };
}

/** Chunk detail with phonics parts and main/variant cross-links attached. */
export async function chunkOut(
  chunk: Chunk,
): Promise<z.infer<typeof chunkDetail>> {
  const { phonicsByChunkId, chunks, chunkById } = await dataset();
  const variants: z.infer<typeof chunkDetail>["variants"] = [];
  if (chunk.variantOf) {
    const main = chunkById.get(chunk.variantOf);
    if (main) {
      variants.push({
        id: main.id,
        chunk: main.chunk,
        pattern: main.pattern,
        meaningsZh: displayChunkMeanings(main.meaningsZh),
        cefr: main.cefr,
        relation: "main",
      });
    }
  }
  for (const c of chunks) {
    if (c.variantOf === chunk.id) {
      variants.push({
        id: c.id,
        chunk: c.chunk,
        pattern: c.pattern,
        meaningsZh: displayChunkMeanings(c.meaningsZh),
        cefr: c.cefr,
        relation: "variant",
      });
    }
  }
  return {
    ...chunk,
    meaningsZh: displayChunkMeanings(chunk.meaningsZh),
    variants,
    phonics: phonicsByChunkId.get(chunk.id) ?? { uk: [], us: [] },
    ...(await relatedForPhrase(chunk.chunk, { chunkId: chunk.id })),
    headWords: await headWordsOf(chunk.chunk),
  };
}

/** Sentence-pattern detail with phonics parts and head-word links. */
export async function patternOut(
  pattern: SentencePattern,
): Promise<z.infer<typeof patternDetail>> {
  const { phonicsByPatternId } = await dataset();
  return {
    ...pattern,
    meaningsZh: displayChunkMeanings(pattern.meaningsZh),
    phonics: phonicsByPatternId.get(pattern.id) ?? { uk: [], us: [] },
    ...(await relatedForPhrase(pattern.pattern, { patternId: pattern.id })),
    headWords: await headWordsOf(pattern.pattern),
  };
}

// ---------- date helpers (localDate strings from the client) ----------

export function shiftDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function streakFrom(dates: Set<string>, today: string): number {
  let cursor = dates.has(today) ? today : shiftDate(today, -1);
  let streak = 0;
  while (dates.has(cursor)) {
    streak += 1;
    cursor = shiftDate(cursor, -1);
  }
  return streak;
}

export async function todayCounts(ctx: Ctx, today: string) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.reviewLog)
    .where(eq(schema.reviewLog.localDate, today));
  // Distinct items per category: a same-session requeue （同组巩固） is a
  // second grade on the same item and must not inflate today's counts.
  const newWords = new Set<string>();
  const reviewWords = new Set<string>();
  const chunkItems = new Set<string>();
  const patternItems = new Set<string>();
  let quiz = 0;
  let quizCorrect = 0;
  for (const r of rows) {
    if (r.eventType === "manual" || r.eventType === "diagnostic") continue;
    if ((r.mode === "learn" || r.mode === "course") && (r.kind === "word" || r.kind === "custom")) newWords.add(`${r.kind}:${r.itemId}`);
    else if (r.mode === "review") reviewWords.add(r.itemId);
    else if (r.mode === "chunk" || (r.mode === "course" && r.kind === "chunk")) chunkItems.add(r.itemId);
    else if (r.mode === "pattern" || (r.mode === "course" && r.kind === "pattern")) patternItems.add(r.itemId);
    else if (r.mode.startsWith("quiz")) {
      quiz += 1;
      if (r.correct === 1) quizCorrect += 1;
    }
  }
  return {
    newLearned: newWords.size,
    reviews: reviewWords.size,
    chunks: chunkItems.size,
    patterns: patternItems.size,
    quiz,
    quizCorrect,
  };
}

/**
 * Daily chunk/pattern allowance (P1 closure): due checks always come
 * first and may exceed the daily target when there is a backlog; new
 * items only fill what is left of today's target after today's
 * practice and the due queue. `extra` is the explicit 加练一组 entry
 * (one more group beyond the target); an explicit `limit` caps the
 * whole group. Daily setting 0 means due-only unless extra is chosen.
 */
export function dailyAllowance(
  dailySetting: number,
  todayDone: number,
  dueCount: number,
  extra: boolean,
  limit?: number,
): { dueCap: number; freshAllowance: number; dailyRemaining: number } {
  const dailyRemaining = Math.max(0, dailySetting - todayDone);
  if (limit !== undefined) {
    return {
      dueCap: limit,
      freshAllowance: Math.max(0, limit - Math.min(dueCount, limit)),
      dailyRemaining,
    };
  }
  if (extra) {
    return {
      dueCap: dueCount,
      freshAllowance: dailySetting > 0 ? dailySetting : 5,
      dailyRemaining,
    };
  }
  return {
    dueCap: dueCount,
    freshAllowance: Math.max(0, dailySetting - todayDone - dueCount),
    dailyRemaining,
  };
}

/**
 * New-word candidates. A word is still "new" when it has no progress row, or
 * when its row is only a 生词本 mark / depth choice (reps 0, no due date) —
 * marking a word as 生词 must never bury it from the queue. Unlearned 生词本
 * words come first, then the CEFR-layer + value-score queue.
 */
export function newWordCandidates(
  words: Word[],
  progress: Map<number, WordProgressRow>,
  startCefr: string,
  goalProfile: string,
): Word[] {
  const startIdx = cefrIndex(startCefr);
  const boost = new Set(GOAL_TOPIC_BOOST[goalProfile] ?? []);
  const isUnlearned = (w: Word) => {
    const p = progress.get(w.id);
    // reps 0 = never graded. A manual 生词本 mark carries a 3-day check
    // date but must still be learned first, so dueAt does not exclude it;
    // 熟词本 words are the only reps-0 rows kept out of the new queue.
    return !p || (p.reps === 0 && p.familiarity !== "known");
  };
  return words
    .filter((w) => isUnlearned(w) && (progress.get(w.id)?.familiarity === "new" || cefrIndex(w.cefr) >= startIdx))
    .sort((a, b) => {
      const aBook = progress.get(a.id)?.familiarity === "new" ? 0 : 1;
      const bBook = progress.get(b.id)?.familiarity === "new" ? 0 : 1;
      if (aBook !== bBook) return aBook - bBook;
      const layer = cefrIndex(a.cefr) - cefrIndex(b.cefr);
      if (layer !== 0) return layer;
      const score = (w: Word) => w.valueScore + (boost.has(w.topic) ? 2 : 0);
      return score(b) - score(a) || a.queueNo - b.queueNo;
    });
}

/** Familiarity transition shared by grading and manual marking. */
export function familiarityForGrade(grade: string): "new" | "known" {
  return grade === "again" || grade === "hard" ? "new" : "known";
}

export interface ManualState {
  status: "learning" | "review" | "mastered" | "known";
  intervalDays: number;
  reps: number;
  starred: number;
  familiarity: "new" | "known" | null;
  confidence: Confidence | null;
  dueAt: Date | null;
  scheduleVersion: number;
  firstLearnedAt: Date | null;
}

/**
 * Manual marks write the same confidence tiers as grading — the detail
 * page's bottom four grades map here: unknown = 忘了 (low, 1–3 days),
 * unsure = 模糊 (midLow, 3–5 days), known = 记得 (midHigh, 30-day
 * ladder), master = 秒懂 (high, 60-day ladder). Boundary rules (P1):
 *  - tapping the current tier again extends the schedule from today
 *    (next ladder step / at least the current interval);
 *  - upgrading never shortens the existing check date （秒懂 cannot
 *    cut a long interval back to 60 days);
 *  - downgrading never postpones the existing check date.
 * Removing a mark (unstar/unmark) never moves the scheduled check and
 * keeps scheduleVersion, so a legacy schedule stays labelled legacy.
 */
export const CONFIDENCE_RANK: Record<Confidence, number> = {
  low: 0,
  midLow: 1,
  midHigh: 2,
  high: 3,
};

export function applyManualMark(
  base: ManualState & { ease: number; lapses: number; wrongCount: number },
  action: "star" | "unstar" | "known" | "master" | "unmark" | "unknown" | "unsure",
  now: Date,
  cefr?: string,
): void {
  const day = 24 * 60 * 60 * 1000;
  if (action === "unstar" || action === "unmark") {
    base.familiarity = null;
    base.confidence = null;
    if (base.status === "mastered" || base.status === "known") base.status = "review";
    // dueAt / intervalDays / scheduleVersion deliberately unchanged.
    return;
  }
  const targetConfidence: Confidence =
    action === "unknown"
      ? "low"
      : action === "unsure" || action === "star"
        ? "midLow"
        : action === "known"
          ? "midHigh"
          : "high";
  const prevConfidence = base.confidence;
  const prevInterval = base.intervalDays;
  const prevDueAt = base.dueAt;
  let targetInterval: number;
  if (action === "unknown" || action === "unsure") {
    targetInterval = applyGrade(
      {
        ease: base.ease,
        intervalDays: base.intervalDays,
        reps: base.reps,
        lapses: base.lapses,
        wrongCount: base.wrongCount,
      },
      action === "unknown" ? "again" : "hard",
      now,
      null,
      cefr,
    ).intervalDays;
  } else if (action === "star") {
    targetInterval = 3;
  } else if (action === "known") {
    targetInterval = goodInterval(prevInterval);
  } else {
    targetInterval = easyInterval(prevInterval);
  }
  let dueAt = new Date(now.getTime() + targetInterval * day);
  const prevRank = prevConfidence ? CONFIDENCE_RANK[prevConfidence] : null;
  const targetRank = CONFIDENCE_RANK[targetConfidence];
  if (prevDueAt && prevRank !== null) {
    if (targetRank >= prevRank) {
      // Same tier （延排期） or upgrade: never move the check earlier,
      // and same-tier keeps at least the current interval length.
      if (targetRank === prevRank) {
        dueAt = new Date(
          Math.max(dueAt.getTime(), now.getTime() + prevInterval * day),
        );
      }
      if (prevDueAt > dueAt) dueAt = prevDueAt;
    } else if (prevDueAt > now && prevDueAt < dueAt) {
      // Downgrade: keep the sooner existing check date.
      dueAt = prevDueAt;
    }
  }
  base.familiarity = targetRank <= 1 ? "new" : "known";
  base.confidence = targetConfidence;
  base.status =
    action === "master"
      ? "mastered"
      : action === "unknown"
        ? "learning"
        : base.reps > 0 || base.familiarity === "known"
          ? "review"
          : "learning";
  base.dueAt = dueAt;
  base.intervalDays = Math.max(
    1,
    Math.ceil((dueAt.getTime() - now.getTime()) / day),
  );
  base.scheduleVersion = 1;
  if (base.familiarity === "known") {
    base.firstLearnedAt = base.firstLearnedAt ?? now;
  }
}

/**
 * Exact manual-transition previews for the detail page's four tiles,
 * simulated with applyManualMark so the days shown (including
 * current-tier extension and downgrade caps) are the days scheduled.
 */
export function manualPreviews(
  prev: AnyProgressRow | undefined | null,
  cefr?: string,
) {
  const now = new Date();
  const actions = [
    ["again", "unknown"],
    ["hard", "unsure"],
    ["good", "known"],
    ["easy", "master"],
  ] as const;
  return actions.map(([grade, action]) => {
    const base: ManualState & { ease: number; lapses: number; wrongCount: number } = {
      status: prev?.status ?? "learning",
      intervalDays: prev?.intervalDays ?? 0,
      reps: prev?.reps ?? 0,
      starred: prev?.starred ?? 0,
      familiarity: prev?.familiarity ?? null,
      confidence: confidenceOf(prev),
      dueAt: prev?.dueAt ?? null,
      scheduleVersion: prev?.scheduleVersion ?? 0,
      firstLearnedAt: prev?.firstLearnedAt ?? null,
      ease: prev?.ease ?? 2.5,
      lapses: prev?.lapses ?? 0,
      wrongCount: prev?.wrongCount ?? 0,
    };
    applyManualMark(base, action, now, cefr);
    const label = intervalLabel(base.intervalDays);
    return {
      grade,
      label,
      fastLabel: label,
      slowLabel: label,
      intervalDays: base.intervalDays,
      fastIntervalDays: base.intervalDays,
      slowIntervalDays: base.intervalDays,
      confidence: base.confidence ?? "midLow",
    };
  });
}

// 洗牌熵源用 crypto：部分运行时每请求 Math.random 种子恒定，
// 同一题池每次取条会得到同一排列（五表判分重进恒定同一组）。
// crypto 不可用时回退 Math.random 并混入时间戳。
const randomBelow = (n: number): number => {
  const cryptoObj = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObj?.getRandomValues) {
    const buf = new Uint32Array(1);
    cryptoObj.getRandomValues(buf);
    return (buf[0] as number) % n;
  }
  return Math.floor(((Math.random() + (Date.now() % 1000) / 1000) % 1) * n);
};

export const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
};

export type ReviewLogRow = typeof schema.reviewLog.$inferSelect;

/**
 * Formal checks only — the single口径 shared by stats and the weekly
 * review. New rows carry eventType; legacy rows are inferred from the
 * previous scheduling event's due date, which excludes first learning,
 * same-session requeues, early practice, manual marks, diagnostics and
 * quizzes. Passing means 记得/秒懂； 模糊 does not pass.
 */
export function formalCheckRows(log: ReviewLogRow[], tzOffsetMinutes: number): ReviewLogRow[] {
  const formalCheckIds = new Set<number>();
  const prevDueByItem = new Map<string, number>();
  const chronological = [...log].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id,
  );
  for (const r of chronological) {
    const key = `${r.kind}:${r.itemId}`;
    const isGrade =
      (r.mode === "review" || r.mode === "chunk" || r.mode === "pattern" || r.mode === "course") &&
      ["again", "hard", "good", "easy"].includes(r.grade);
    if (isGrade) {
      if (r.eventType) {
        if (r.eventType === "check") formalCheckIds.add(r.id);
      } else {
        const prevDue = prevDueByItem.get(key);
        const dayEnd = dayStartUtc(shiftDate(r.localDate, 1), tzOffsetMinutes).getTime();
        if (prevDue != null && prevDue < dayEnd && (r.prevIntervalDays ?? 0) > 0) {
          formalCheckIds.add(r.id);
        }
      }
    }
    const schedules =
      (r.intervalDays ?? 0) > 0 &&
      !["unstar", "unmark", "reset", "depth"].includes(r.grade) &&
      !(r.mode.startsWith("quiz") && r.correct === 1) &&
      // Early practice / requeue 记得·秒懂 keeps the existing due date;
      // its logged interval is the kept interval, not a new schedule
      // starting today, so it must not move the inferred due date.
      !(
        (r.eventType === "practice" || r.eventType === "requeue") &&
        (r.grade === "good" || r.grade === "easy")
      );
    if (schedules) {
      prevDueByItem.set(
        key,
        r.createdAt.getTime() + (r.intervalDays ?? 0) * 24 * 60 * 60 * 1000,
      );
    }
  }
  return log.filter(
    (r) =>
      formalCheckIds.has(r.id) &&
      r.prevConfidence != null &&
      ["again", "hard", "good", "easy"].includes(r.grade),
  );
}


export interface LegacyPlanEntry {
  kind: "word" | "chunk" | "pattern";
  itemId: string;
  title: string;
  row: AnyProgressRow;
  confidence: Confidence;
  alignedFamiliarity: "new" | "known" | null;
  alignedIntervalDays: number;
  alignedDueAt: Date;
}

/**
 * One-time legacy alignment plan (never applied silently): each legacy
 * row keeps its original decision date (lastReviewedAt, else
 * dueAt - interval) and only the interval is re-expressed in the
 * current confidence model — e.g. 熟词本 2 天 -> 记得 30 天，
 * 已确认 45 天 -> 秒懂 60 天. Familiarity follows the stored/effective
 * confidence; rows removed from their book stay removed.
 */
export async function legacyAlignmentPlan(ctx: Ctx): Promise<LegacyPlanEntry[]> {
  const db = ctx.db<typeof schema>();
  const { wordById, chunkById, patternById } = await dataset();
  const day = 24 * 60 * 60 * 1000;
  const entries: LegacyPlanEntry[] = [];
  const add = (
    kind: LegacyPlanEntry["kind"],
    itemId: string,
    title: string,
    row: AnyProgressRow,
    cefr?: string,
  ) => {
    if (!isLegacySchedule(row) || !row.dueAt) return;
    const confidence: Confidence =
      confidenceOf(row) ??
      (row.intervalDays >= 30 ? "high" : row.intervalDays >= 3 ? "midLow" : "low");
    const prevInterval = Math.round(row.intervalDays);
    let alignedIntervalDays: number;
    if (STANDARD_INTERVALS[confidence].includes(prevInterval)) {
      alignedIntervalDays = prevInterval;
    } else if (confidence === "low" || confidence === "midLow") {
      alignedIntervalDays = applyGrade(
        srsStateOf(row),
        confidence === "low" ? "again" : "hard",
        new Date(),
        null,
        cefr,
      ).intervalDays;
    } else {
      alignedIntervalDays =
        STANDARD_INTERVALS[confidence].find((n) => n >= prevInterval) ??
        STANDARD_INTERVALS[confidence][STANDARD_INTERVALS[confidence].length - 1] ??
        prevInterval;
    }
    const decisionAt =
      row.lastReviewedAt ??
      new Date(row.dueAt.getTime() - prevInterval * day);
    entries.push({
      kind,
      itemId,
      title,
      row,
      confidence,
      alignedFamiliarity: row.familiarity
        ? confidence === "low" || confidence === "midLow"
          ? "new"
          : "known"
        : null,
      alignedIntervalDays,
      alignedDueAt: new Date(decisionAt.getTime() + alignedIntervalDays * day),
    });
  };
  for (const row of await db.select().from(schema.wordProgress)) {
    const w = wordById.get(row.wordId);
    if (w) add("word", String(row.wordId), w.word, row, w.cefr);
  }
  for (const row of await db.select().from(schema.chunkProgress)) {
    const c = chunkById.get(row.chunkId);
    if (c) add("chunk", row.chunkId, c.chunk, row, c.cefr);
  }
  for (const row of await db.select().from(schema.patternProgress)) {
    const pat = patternById.get(row.patternId);
    if (pat) add("pattern", row.patternId, pat.pattern, row, pat.cefr);
  }
  return entries.sort(
    (a, b) => (a.row.dueAt?.getTime() ?? 0) - (b.row.dueAt?.getTime() ?? 0),
  );
}
