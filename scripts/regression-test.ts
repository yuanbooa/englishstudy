#!/usr/bin/env bun
/**
 * 记账不变量回归测试（治理批）。构建前可跑：bun run test
 *
 * 全部用例跑在内存 SQLite 上（按序执行 drizzle 全部迁移），通过
 * 真实 action handler + 纯函数验证，不碰用户数据、不联网。
 * 覆盖：已学口径、到期判定、今日已学、课程进度交集（同词多课
 * 只算一次）、负荷联动（复习日/过载减量/恢复）、周复盘计数、
 * 错误日志分层与每日 3 条、主动点亮、导入/恢复撤销、评分撤销、
 * 题面答案字段、备份覆盖门禁、条目类型回填、索引、旧入口零调用、
 * hooks 静态审计、治理修复（备考唯一在学/弃用下线/session 跨天）。\n * 任一失败退出码非 0。
 *
 * 答案字段口径：诊断/阶段评估/短文主旨服务端判分，题面不含答案
 * 字段（硬断言）；选步/测验/错误重做为客户端即时判分（满长自动判、
 * 先写后揭晓），payload 含判分字段但界面作答前不渲染——测试把这
 * 一例外显式钉住（一致性断言），改判分方式时必须同步改这里与
 * README/DATA-PLAN 的说明。
 */
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { getTableName, is } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";
import {
  applyGrade, confidenceOf, dailyAllowance, dueBeforeFor, easyInterval,
  familiarityForGrade, goodInterval, gradePreviews, isDue, isLegacySchedule,
  isOverdue, isScheduled, shiftDate, streakFrom,
  type AnyProgressRow, type SrsState,
} from "../server/src/core";
import { isLearned, isUnlearned, summarizeRefs, type ProgressMaps } from "../server/src/courses";
import { layerFor, lemmaCandidates, textUsesItem } from "../server/src/p0";
import { classifyCustomItem } from "../server/src/item-types";
import {
  detectSkillChain, oneLineHint, scaffoldLevel,
} from "../server/src/skill-flow";
import { TABLE_REGISTRY, backupCoverageMatrix } from "../server/src/backup";
import { dataset } from "../server/src/dataset";
import {
  openPackStore, PackUserError, userFacingPackMessage,
} from "../client/src/word-audio-storage";
import { PRESET_COURSES } from "../server/src/preset-courses";
import { BOOK_COURSES } from "../server/src/book-courses";
import { ROOTS_UNITS } from "../server/src/roots-course";
import {
  CONCEPTS, CONCEPT_EXAMPLES, DELETION_CANDIDATES, GUESS_LADDER,
  LOGIC_CHUNK_ANCHORS, UNLISTED_METHOD_BADGE, conceptsForTable,
  registrySections, validateConcepts,
} from "../server/src/concepts";
import {
  morphologyRegistry, searchMorphology,
} from "../server/src/morphology";
import {
  GRAMMAR_LESSONS, KNOWLEDGE_QUESTIONS, PHONICS_LESSONS,
} from "../client/src/modules-data";
import { GUESS_BANK } from "../server/src/roots-data";
import { americanizeNoteIpa, mergeProgressRows } from "../server/src/course-governance";

const ROOT = join(import.meta.dir, "..");
const TODAY = "2026-12-21"; // 周一
const TZ = -480; // UTC+8 的 getTimezoneOffset

let passed = 0;
let failed = 0;
const failures: string[] = [];
let currentGroup = "";
function group(name: string) {
  currentGroup = name;
  console.log(`\n## ${name}`);
}
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(`${currentGroup} / ${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq<T>(name: string, actual: T, expected: T) {
  check(name, Object.is(actual, expected), `期望 ${String(expected)}，实际 ${String(actual)}`);
}

// ---------- 内存库 + 假 ctx ----------
const migrationFiles = readdirSync(join(ROOT, "drizzle"))
  .filter((f) => f.endsWith(".sql"))
  .sort();
function applyMigrations(sqlite: Database, upto?: string) {
  for (const f of migrationFiles) {
    if (upto && f > upto) continue;
    const sql = readFileSync(join(ROOT, "drizzle", f), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
  }
}

interface TestEnv {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  sqlite: Database;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  call: (name: string, args?: Record<string, unknown>) => Promise<any>;
}

function makeEnv(upto?: string): TestEnv {
  const sqlite = new Database(":memory:");
  applyMigrations(sqlite, upto);
  const rawDb = drizzle(sqlite, { schema });
  // ctx.db 契约含 batch；bun-sqlite drizzle 无 batch，测试侧补齐语义。
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = new Proxy(rawDb, {
    get(target, prop, receiver) {
      if (prop === "batch") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return async (stmts: any[]) => {
          const out = [];
          for (const s of stmts) out.push(await s);
          return out;
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const ctx = {
    db: () => db,
    invalidateQueries: () => {},
    slug: "regression-test",
    invocationId: "test",
    spaceDir: ROOT,
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const action = (Actions as Record<string, any>)[name];
    if (!action) throw new Error(`动作不存在: ${name}`);
    const parsed = action.request.parse(args);
    const result = await action.handler(ctx, parsed);
    return action.response.parse(result);
  };
  return { ctx, db, sqlite, call };
}

function progressRow(partial: Partial<AnyProgressRow>): AnyProgressRow {
  return {
    status: "review", ease: 2.5, intervalDays: 30, reps: 1, lapses: 0,
    correctCount: 1, wrongCount: 0, starred: 0, familiarity: "known",
    confidence: "midHigh", dueAt: null, scheduleVersion: 1,
    firstLearnedAt: null, lastReviewedAt: null, updatedAt: new Date(),
    ...partial,
  } as AnyProgressRow;
}

const { words } = await dataset();
const simpleWords = words.filter((w) => /^[a-z]{4,8}$/.test(w.word));
const W = (i: number) => simpleWords[i] as (typeof words)[number];

// ---------- 1. 调度纯函数（表驱动） ----------
group("调度间隔 applyGrade");
{
  const now = new Date("2026-12-21T04:00:00Z");
  const base: SrsState = { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, wrongCount: 0 };
  const old: SrsState = { ease: 2.5, intervalDays: 30, reps: 3, lapses: 0, wrongCount: 0 };
  const cases: [string, SrsState, "again" | "hard" | "good" | "easy", number | null, string | undefined, number][] = [
    ["新词忘了", base, "again", null, undefined, 3],
    ["新词忘了快答封顶3", base, "again", 2000, undefined, 3],
    ["旧词首错忘了", old, "again", null, undefined, 3],
    ["旧词首错快答封顶3", old, "again", 2000, undefined, 3],
    ["旧词首错慢答", old, "again", 40000, undefined, 2],
    ["有失败史忘了", { ...old, lapses: 1 }, "again", null, undefined, 2],
    ["有失败史慢答", { ...old, lapses: 1 }, "again", 40000, undefined, 1],
    ["屡错慢答C1保底1", { ...old, lapses: 2, wrongCount: 3 }, "again", 40000, "C1", 1],
    ["模糊快答", old, "hard", 2000, undefined, 5],
    ["模糊中速", old, "hard", null, undefined, 4],
    ["模糊慢答", old, "hard", 40000, undefined, 3],
    ["模糊有失败史", { ...old, lapses: 1 }, "hard", null, undefined, 3],
    ["记得首档30", base, "good", null, undefined, 30],
    ["记得30→60", { ...old, intervalDays: 30 }, "good", null, undefined, 60],
    ["记得60→90", { ...old, intervalDays: 60 }, "good", null, undefined, 90],
    ["记得90→135", { ...old, intervalDays: 90 }, "good", null, undefined, 135],
    ["记得封顶180", { ...old, intervalDays: 180 }, "good", null, undefined, 180],
    ["秒懂首档60", base, "easy", null, undefined, 60],
    ["秒懂60→120", { ...old, intervalDays: 60 }, "easy", null, undefined, 120],
    ["秒懂90→120标准档", { ...old, intervalDays: 90 }, "easy", null, undefined, 120],
    ["秒懂120→180", { ...old, intervalDays: 120 }, "easy", null, undefined, 180],
    ["秒懂135→180标准档", { ...old, intervalDays: 135 }, "easy", null, undefined, 180],
    ["秒懂封顶180", { ...old, intervalDays: 180 }, "easy", null, undefined, 180],
  ];
  for (const [name, prev, grade, ms, cefr, want] of cases) {
    eq(name, applyGrade({ ...prev }, grade, now, ms, cefr).intervalDays, want);
  }
  eq("忘了进生词本", familiarityForGrade("again"), "new");
  eq("模糊进生词本", familiarityForGrade("hard"), "new");
  eq("记得进熟词本", familiarityForGrade("good"), "known");
  eq("秒懂进熟词本", familiarityForGrade("easy"), "known");
  // 预览与实际同源
  for (const p of gradePreviews(old)) {
    eq(
      `预览一致 ${p.grade}`,
      p.intervalDays,
      applyGrade({ ...old }, p.grade as "again", now, null).intervalDays,
    );
  }
  // 旧行置信推导
  eq("旧行生词learning→low", confidenceOf(progressRow({ confidence: null, familiarity: "new", status: "learning" })), "low");
  eq("旧行生词review→midLow", confidenceOf(progressRow({ confidence: null, familiarity: "new", status: "review" })), "midLow");
  eq("旧行熟词review→midHigh", confidenceOf(progressRow({ confidence: null, familiarity: "known", status: "review" })), "midHigh");
  eq("旧行熟词mastered→high", confidenceOf(progressRow({ confidence: null, familiarity: "known", status: "mastered" })), "high");
  eq("无行置信null", confidenceOf(null), null);
  // 旧排期识别
  check("新模型行非旧排期", !isLegacySchedule(progressRow({ scheduleVersion: 1, intervalDays: 7 })));
  check("旧行间隔不合档=旧排期", isLegacySchedule(progressRow({ scheduleVersion: 0, intervalDays: 7, dueAt: now })));
  check("旧行合档非旧排期", !isLegacySchedule(progressRow({ scheduleVersion: 0, intervalDays: 30, dueAt: now })));
}

// ---------- 2. 到期判定 + 已学口径 ----------
group("到期判定与已学口径");
{
  const dueBefore = dueBeforeFor(TODAY, TZ); // 明天 00:00 CST = 今天 16:00 UTC
  const at = (iso: string) => new Date(iso);
  const cases: [string, AnyProgressRow | null, boolean, boolean][] = [
    // [名称, 行, isDue, isOverdue]
    ["昨日到期", progressRow({ dueAt: at("2026-12-20T04:00:00Z") }), true, true],
    ["今日上午到期", progressRow({ dueAt: at("2026-12-21T02:00:00Z") }), true, false],
    ["今日深夜到期", progressRow({ dueAt: at("2026-12-21T15:59:00Z") }), true, false],
    ["明日零点后到期", progressRow({ dueAt: at("2026-12-21T16:30:00Z") }), false, false],
    ["熟词本待确认 reps0", progressRow({ reps: 0, familiarity: "known", dueAt: at("2026-12-20T04:00:00Z") }), true, true],
    ["生词标记 reps0 不进到期", progressRow({ reps: 0, familiarity: "new", status: "learning", dueAt: at("2026-12-20T04:00:00Z") }), false, false],
    ["status known 不到期", progressRow({ status: "known", reps: 5, dueAt: at("2026-12-20T04:00:00Z") }), false, false],
    ["仅收藏无排期", progressRow({ reps: 0, familiarity: null, confidence: null, starred: 1, dueAt: null }), false, false],
    ["无行", null, false, false],
  ];
  for (const [name, row, wantDue, wantOverdue] of cases) {
    eq(`${name} isDue`, isDue(row, dueBefore), wantDue);
    eq(`${name} isOverdue`, isOverdue(row, TODAY, TZ), wantOverdue);
  }
  check("边界 dueAt==dueBefore 不算到期", !isDue(progressRow({ dueAt: dueBefore }), dueBefore));
  check("isScheduled 熟词本 reps0", isScheduled(progressRow({ reps: 0, familiarity: "known", dueAt: at("2026-12-25T00:00:00Z") })));
  // 已学口径：reps>0 或熟词本
  eq("已学 reps>0", isLearned(progressRow({ reps: 1, familiarity: "new" })), true);
  eq("已学 熟词本 reps0", isLearned(progressRow({ reps: 0, familiarity: "known" })), true);
  eq("未学 生词标记 reps0", isLearned(progressRow({ reps: 0, familiarity: "new" })), false);
  eq("未学 仅收藏", isLearned(progressRow({ reps: 0, familiarity: null, starred: 1 })), false);
  eq("未学 无行", isLearned(undefined), false);
  eq("isUnlearned 与 isLearned 互补", isUnlearned(progressRow({ reps: 0, familiarity: "new" })), true);
  // 日期工具
  eq("shiftDate 跨月", shiftDate("2026-12-31", 1), "2027-01-01");
  eq("streak 含今日", streakFrom(new Set(["2026-12-19", "2026-12-20", "2026-12-21"]), TODAY), 3);
  eq("streak 今日未学从昨日算", streakFrom(new Set(["2026-12-19", "2026-12-20"]), TODAY), 2);
  eq("streak 断档", streakFrom(new Set(["2026-12-18"]), TODAY), 0);
}

// ---------- 3. 每日配额 ----------
group("每日配额 dailyAllowance");
{
  const cases: [string, Parameters<typeof dailyAllowance>, { dueCap: number; freshAllowance: number }][] = [
    ["全新一天", [12, 0, 0, false], { dueCap: 0, freshAllowance: 12 }],
    ["已学5到期3", [12, 5, 3, false], { dueCap: 3, freshAllowance: 4 }],
    ["到期超额新词0", [12, 0, 20, false], { dueCap: 20, freshAllowance: 0 }],
    ["加练一组", [12, 12, 2, true], { dueCap: 2, freshAllowance: 12 }],
    ["每日0只复习", [0, 0, 3, false], { dueCap: 3, freshAllowance: 0 }],
    ["显式limit封顶", [12, 0, 20, false, 10], { dueCap: 10, freshAllowance: 0 }],
    ["显式limit留新词", [12, 0, 3, false, 10], { dueCap: 10, freshAllowance: 7 }],
  ];
  for (const [name, args, want] of cases) {
    const got = dailyAllowance(...args);
    eq(`${name} dueCap`, got.dueCap, want.dueCap);
    eq(`${name} fresh`, got.freshAllowance, want.freshAllowance);
  }
}

// ---------- 4. 条目类型分类（表驱动） ----------
group("条目类型 classifyCustomItem");
{
  const cases: [string, string, string, string | null][] = [
    // [标题, 单元, itemType, taskType]
    ["affect 与 effect", "", "task", "confusable"],
    ["词根 cred", "", "root", "morphology"],
    ["词族树 act", "", "task", "morphology"], // 三面孔：词族树是判分任务不是查阅卡
    ["学术前缀 inter-", "", "rule", "morphology"],
    ["猜词拆解 international", "", "task", "morphology"],
    ["ai / ay", "", "task", "phonics"], // 判型任务，规则讲授在拼读专栏查
    ["a / an", "", "rule", null],
    ["un-", "", "rule", null],
    ["-tion", "", "rule", null],
    ["have / has", "", "rule", null],
    ["It is important to...", "", "frame", null],
    ["look forward to", "", "frame", null],
    ["serendipity", "", "word", null],
    ["闭音节短元音", "", "task", "phonics"],
    ["伪词判型训练", "", "task", "phonics"],
    ["用新词造句", "", "task", "writing"],
    ["长句拆解：找主干", "", "task", "longSentence"],
    ["影子跟读30秒", "", "task", "shadowing"],
    ["话题：我的家乡", "", "task", "speaking"],
    ["1分钟观点表达", "", "task", "speaking"],
    ["PEEL 段落写作", "", "task", "writing"],
    ["精听训练", "", "task", "listening"],
    ["每日复盘清单", "", "task", "generic"],
    ["自由产出", "Unit 3 写作输出", "task", "writing"],
    ["自由产出", "Unit 3 综合", "task", "generic"],
  ];
  for (const [title, unit, itemType, taskType] of cases) {
    const got = classifyCustomItem(title, unit);
    eq(`「${title}」itemType`, got.itemType, itemType);
    eq(`「${title}」taskType`, got.taskType, taskType);
  }
  // 主动词文本匹配
  check("屈折还原 went→go", lemmaCandidates("went").includes("go"));
  check("屈折还原 studies→study", lemmaCandidates("studies").includes("study"));
  check("文本用到词块", textUsesItem("I depend on my friend.", "depend on"));
  check("文本没用到词块", !textUsesItem("I like my friend.", "depend on"));
  // 错误分层
  eq("拼写 C 层", layerFor("spelling", "word"), "C");
  eq("句型 A 层", layerFor("cloze", "pattern"), "A");
  eq("搭配 B 层", layerFor("chunk", "chunk"), "B");
  eq("未知归 B 层", layerFor("whatever", "word"), "B");
}

// ---------- 5. 评分记账 + 撤销 + 收藏独立 + 主动点亮 ----------
group("评分记账与撤销");
{
  const env = makeEnv();
  const w1 = W(10);
  const g1 = await env.call("gradeItem", {
    kind: "word", id: String(w1.id), grade: "again", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("忘了进生词本", g1.progress.familiarity, "new");
  eq("忘了低置信", g1.progress.confidence, "low");
  check("忘了间隔1-3天", g1.progress.intervalDays >= 1 && g1.progress.intervalDays <= 3);
  let log = await env.db.select().from(schema.reviewLog);
  eq("首学事件 first", log[0].eventType, "first");
  // 未到期再评记得 = 提前练习：只记熟悉度，不改变复习日期/间隔
  const g2 = await env.call("gradeItem", {
    kind: "word", id: String(w1.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("提前练习记得进熟词本", g2.progress.familiarity, "known");
  eq("提前练习记得间隔不变", g2.progress.intervalDays, g1.progress.intervalDays);
  eq("提前练习记得到期日不变", g2.progress.dueAt, g1.progress.dueAt);
  eq("提前练习结算文案", g2.nextLabel, "提前练习不改变复习日期");
  log = await env.db.select().from(schema.reviewLog);
  eq("未到期再评 practice", log[1].eventType, "practice");
  // 模拟到期后正式抽查评模糊 → 回生词本
  await env.db.update(schema.wordProgress)
    .set({ dueAt: new Date("2026-12-20T04:00:00Z") });
  const g3 = await env.call("gradeItem", {
    kind: "word", id: String(w1.id), grade: "hard", mode: "review",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("抽查模糊回生词本", g3.progress.familiarity, "new");
  check("模糊间隔3-5天", g3.progress.intervalDays >= 3 && g3.progress.intervalDays <= 5);
  log = await env.db.select().from(schema.reviewLog);
  eq("到期评 check", log[2].eventType, "check");
  // 撤销抽查评分 → 恢复熟词本与抽查前间隔，日志删一条
  await env.call("undoGrade", { logId: g3.logId });
  let rows = await env.db.select().from(schema.wordProgress);
  eq("撤销后回熟词本", rows[0].familiarity, "known");
  eq("撤销后间隔恢复", rows[0].intervalDays, g1.progress.intervalDays);
  eq("撤销后日志2条", (await env.db.select().from(schema.reviewLog)).length, 2);
  let threw = false;
  try { await env.call("undoGrade", { logId: g3.logId }); } catch { threw = true; }
  check("重复撤销报错", threw);
  // 撤销首学 → 进度行消失
  await env.call("undoGrade", { logId: g2.logId });
  await env.call("undoGrade", { logId: g1.logId });
  rows = await env.db.select().from(schema.wordProgress);
  eq("撤销首学后无进度行", rows.length, 0);

  // 收藏与生熟独立
  const w2 = W(11);
  const homeBefore = await env.call("getHome", { localDate: TODAY, tzOffsetMinutes: TZ });
  await env.call("setItemStarred", { kind: "word", id: String(w2.id), starred: true });
  const homeAfter = await env.call("getHome", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("收藏不算已学", homeAfter.learnedWords, homeBefore.learnedWords);
  eq("收藏不进生词本", homeAfter.newBookWords, homeBefore.newBookWords);
  const g4 = await env.call("gradeItem", {
    kind: "word", id: String(w2.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("评分不写收藏", g4.progress.starred, true);

  // 主动点亮：五步造句点亮本条目；写作产出扫描点亮文中已学词，
  // 未学词不点亮。
  const wA = W(12);
  const wB = W(13);
  const wC = W(14);
  await env.call("gradeItem", {
    kind: "word", id: String(wA.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  await env.call("gradeItem", {
    kind: "word", id: String(wB.id), grade: "good", mode: "course",
    sentence: `I often ${wB.word} every day.`,
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  let marks = await env.db.select().from(schema.activeMarks);
  check("造句点亮本条目", marks.some((m: { itemId: string }) => m.itemId === String(wB.id)));
  const course = await env.call("commitCourseImport", {
    name: "主动扫描课", dailyAmount: 5, mode: "sync", unitMode: "none",
    setCurrent: false, active: false,
    decisions: [{ term: "PEEL 段落写作", meaning: "说明", unitTitle: "", action: "custom" }],
  });
  void course;
  const writingItem = (await env.db.select().from(schema.customItems))[0];
  await env.call("gradeItem", {
    kind: "custom", id: writingItem.id, grade: "good", mode: "course",
    sentence: `I often ${wA.word} and ${wC.word} every day.`,
    taskMeta: { type: "writing", words: 8, sentences: 1 },
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  marks = await env.db.select().from(schema.activeMarks);
  check("写作扫描点亮已学词", marks.some((m: { itemId: string }) => m.itemId === String(wA.id)));
  check("写作扫描不点亮未学词", !marks.some((m: { itemId: string }) => m.itemId === String(wC.id)));
  // 跟读说对点亮本条目
  const wD = W(15);
  await env.call("gradeItem", {
    kind: "word", id: String(wD.id), grade: "good", mode: "course",
    spokeCorrect: true, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const marks2 = await env.db.select().from(schema.activeMarks);
  check("跟读说对点亮", marks2.some((m: { itemId: string }) => m.itemId === String(wD.id)));
}

// ---------- 6. 课程交集 + 今日已学 ----------
group("课程进度交集与今日已学");
{
  const env = makeEnv();
  const shared = W(20);
  const onlyA = W(21);
  const onlyB = W(22);
  const mk = (name: string, terms: string[]) =>
    env.call("commitCourseImport", {
      name, dailyAmount: 12, mode: "quota", unitMode: "none",
      setCurrent: false, active: true,
      decisions: terms.map((term) => ({ term, meaning: "", unitTitle: "", action: "auto" })),
    });
  const courseA = await mk("测试课A", [shared.word, onlyA.word, shared.word]);
  eq("同课重复引用去重", courseA.report.imported, 2);
  const courseB = await mk("测试课B", [shared.word, onlyB.word]);
  await env.call("gradeItem", {
    kind: "word", id: String(shared.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const list = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const a = list.courses.find((c: { id: string }) => c.id === courseA.courseId);
  const b = list.courses.find((c: { id: string }) => c.id === courseB.courseId);
  eq("同词多课 A 已学1", a.learned, 1);
  eq("同词多课 B 已学1", b.learned, 1);
  const home = await env.call("getHome", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("全局已学只算一次", home.learnedWords, 1);

  // 今日已学：本课结算去重，同组巩固不重复计，手动标记不计
  await env.call("gradeItem", {
    kind: "word", id: String(onlyA.id), grade: "hard", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  await env.call("gradeItem", {
    kind: "word", id: String(onlyA.id), grade: "good", mode: "course", requeue: true,
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const todayA = await env.call("getCourseToday", {
    courseId: courseA.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("今日已学去重=2", todayA.todayLearned, 2);
  const todayB = await env.call("getCourseToday", {
    courseId: courseB.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("今日已学按本课交集=1", todayB.todayLearned, 1);
  // summarizeRefs 纯函数交集
  const maps: ProgressMaps = {
    word: new Map([[shared.id, progressRow({ reps: 1 })]]),
    chunk: new Map(), pattern: new Map(), custom: new Map(), customItems: new Map(),
  };
  const summary = summarizeRefs(
    [
      { kind: "word", itemId: String(shared.id), unitId: "u1", unitTitle: "U1", sortOrder: 0, note: null, meaningOverride: null },
      { kind: "word", itemId: String(onlyA.id), unitId: "u1", unitTitle: "U1", sortOrder: 1, note: null, meaningOverride: null },
    ],
    maps, 12, TODAY, dueBeforeFor(TODAY, TZ),
  );
  eq("summarizeRefs 已学", summary.learned, 1);
  eq("summarizeRefs 剩余", summary.remaining, 1);
  eq("summarizeRefs 完成日=今天+0", summary.finishDate, TODAY);
}

// ---------- 7. 负荷联动 ----------
group("负荷联动（复习日/过载/恢复）");
{
  const env = makeEnv();
  const terms = Array.from({ length: 60 }, (_, i) => `zztest${i}word`);
  const course = await env.call("commitCourseImport", {
    name: "负荷测试课", dailyAmount: 12, mode: "quota", unitMode: "none",
    setCurrent: true, active: true,
    decisions: terms.map((term) => ({ term, meaning: "测试", unitTitle: "", action: "custom" })),
  });
  const todayOf = () =>
    env.call("getCourseToday", { courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
  let t = await todayOf();
  eq("正常日新词12", t.todayNew, 12);
  eq("正常日未减量", t.loadPlan.reduced, false);
  // 复习日（2026-12-21 周一 = 1）
  eq("2026-12-21 是周一", new Date(`${TODAY}T00:00:00Z`).getUTCDay(), 1);
  await env.call("updateSettings", { reviewWeekday: 1 });
  t = await todayOf();
  eq("复习日新词0", t.todayNew, 0);
  eq("复习日标记", t.loadPlan.isReviewDay, true);
  check("复习日原因明示", t.loadPlan.reason.includes("复习日"));
  const queue = await env.call("getCourseQueue", {
    courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("复习日队列无新词", queue.items.filter((i: { isNew: boolean }) => i.isNew).length, 0);
  // 一键恢复原量（今日覆盖）
  await env.call("updateSettings", { loadOverrideDate: TODAY });
  t = await todayOf();
  eq("覆盖后恢复12", t.todayNew, 12);
  eq("覆盖标记", t.loadPlan.overridden, true);
  // 过载：单组上限调到 10，造 11 条到期 → 减半；21 条 → 暂停
  await env.call("updateSettings", { reviewWeekday: null, loadOverrideDate: null, reviewCap: 10 });
  const items = await env.db.select().from(schema.customItems);
  const seedDue = async (n: number) => {
    await env.db.delete(schema.customProgress);
    for (const item of items.slice(0, n)) {
      await env.db.insert(schema.customProgress).values({
        customId: item.id, status: "review", reps: 1, familiarity: "new",
        confidence: "midLow", intervalDays: 3,
        dueAt: new Date("2026-12-20T04:00:00Z"), scheduleVersion: 1,
        updatedAt: new Date(),
      });
    }
  };
  await seedDue(11);
  t = await todayOf();
  eq("到期11>上限10 过载", t.loadPlan.overloaded, true);
  eq("过载减半 12→6", t.todayNew, 6);
  await seedDue(21);
  t = await todayOf();
  eq("到期21>2倍上限 暂停新词", t.todayNew, 0);
  check("过载原因明示", t.loadPlan.reason.includes("过载"));
  await env.call("updateSettings", { loadOverrideDate: TODAY });
  t = await todayOf();
  eq("过载可一键恢复", t.todayNew, 12);
  // 每日量本身从未被联动改动
  const courseRow = (await env.db.select().from(schema.courses))[0];
  eq("课程每日量不变", courseRow.dailyAmount, 12);
}

// ---------- 8. 周复盘计数 + 红黄绿 ----------
group("周复盘计数");
{
  const env = makeEnv();
  const db = env.db;
  // 阅读：2 篇共 10 分钟，复述 1 格，语音复述 1 次
  await db.insert(schema.readingRecords).values([
    { articleId: "a1", mode: "intensive", minutes: 6.5, retellJson: JSON.stringify({ who: "x", what: "" }), voiceRetell: 1, localDate: TODAY },
    { articleId: "a2", mode: "extensive", minutes: 3.5, retellJson: "{}", voiceRetell: 0, localDate: "2026-12-22" },
    { articleId: "a3", mode: "intensive", minutes: 99, retellJson: "{}", voiceRetell: 0, localDate: "2026-12-14" },
  ]);
  // 任务产出：口语2 / 写作3句 / 通用2句 / 听力600秒 / 跟读300秒 / 草稿不计
  await db.insert(schema.taskOutputs).values([
    { itemId: "t1", taskType: "speaking", status: "done", seconds: 60, localDate: TODAY },
    { itemId: "t2", taskType: "speaking", status: "done", seconds: 60, localDate: TODAY },
    { itemId: "t3", taskType: "speaking", status: "draft", seconds: 60, localDate: TODAY },
    { itemId: "t4", taskType: "writing", status: "done", sentences: 3, localDate: TODAY },
    { itemId: "t5", taskType: "generic", status: "done", sentences: 2, localDate: TODAY },
    { itemId: "t6", taskType: "listening", status: "done", seconds: 600, localDate: TODAY },
    { itemId: "t7", taskType: "shadowing", status: "done", seconds: 300, localDate: TODAY },
  ]);
  // 测验日志：口语1 / 写作1 / 听力2 / 听写1
  const logRow = (mode: string) => ({
    kind: "word", itemId: "1", mode, grade: "good", correct: 1,
    eventType: "quiz", localDate: TODAY,
  });
  await db.insert(schema.reviewLog).values([
    logRow("quiz:speaking"), logRow("quiz:writing"),
    logRow("quiz:listening"), logRow("quiz:listening"), logRow("quiz:dictation"),
  ]);
  await db.insert(schema.userSentences).values({
    kind: "word", itemId: "1", sentence: "A test sentence.",
    updatedAt: new Date("2026-12-22T04:00:00Z"),
  });
  const center = await env.call("getReviewCenter", { localDate: TODAY });
  eq("周阅读分钟", center.week.readingMinutes, 10);
  eq("周阅读篇数", center.week.readingCount, 2);
  eq("周听力分钟(题1.5+任务15)", center.week.listeningMinutes, 16.5);
  eq("周口语次数(题1+语音1+任务2)", center.week.speakingCount, 4);
  eq("周写作句数(题1+造句1+复述1+任务多出3)", center.week.writingCount, 6);
  eq("周起始周一", center.week.weekStart, TODAY);
}
group("周复盘红黄绿与调量");
{
  const seedWeek = async (correctOf10: number) => {
    const env = makeEnv();
    const course = await env.call("commitCourseImport", {
      name: "周复盘课", dailyAmount: 12, mode: "quota", unitMode: "none",
      setCurrent: true, active: true,
      decisions: [{ term: "zzweekword", meaning: "x", unitTitle: "", action: "custom" }],
    });
    for (let i = 0; i < 10; i++) {
      await env.db.insert(schema.reviewLog).values({
        kind: "word", itemId: String(i), mode: "course",
        grade: i < correctOf10 ? "good" : "again",
        correct: i < correctOf10 ? 1 : 0, eventType: "first", localDate: TODAY,
      });
    }
    return { env, course };
  };
  const green = await seedWeek(9);
  let center = await green.env.call("getReviewCenter", { localDate: TODAY });
  eq("正确率90绿灯", center.week.light, "green");
  eq("绿灯不减量", center.week.suggestedDaily, null);
  let threw = false;
  try { await green.env.call("applyWeeklySuggestion", { localDate: TODAY }); } catch { threw = true; }
  check("绿灯服务端拦截减量", threw);

  const yellow = await seedWeek(8);
  center = await yellow.env.call("getReviewCenter", { localDate: TODAY });
  eq("正确率80黄灯", center.week.light, "yellow");
  eq("黄灯建议减30%→9", center.week.suggestedDaily, 9);
  const applied = await yellow.env.call("applyWeeklySuggestion", { localDate: TODAY });
  eq("应用建议 12→9", applied.newDaily, 9);
  const undone = await yellow.env.call("undoWeeklySuggestion", { adjustmentId: applied.adjustmentId });
  eq("撤销恢复12", undone.restoredDaily, 12);

  const red = await seedWeek(6);
  center = await red.env.call("getReviewCenter", { localDate: TODAY });
  eq("正确率60红灯", center.week.light, "red");
  eq("红灯建议暂停0", center.week.suggestedDaily, 0);

  const none = makeEnv();
  await none.db.insert(schema.readingRecords).values({
    articleId: "a1", mode: "intensive", minutes: 5, retellJson: "{}",
    voiceRetell: 0, localDate: TODAY,
  });
  center = await none.call("getReviewCenter", { localDate: TODAY });
  eq("无答题数据不判灯", center.week.light, "none");
}

// ---------- 9. 错误日志分层/每日3条/重做节奏 ----------
group("错误日志");
{
  const env = makeEnv();
  const w = W(30);
  // 步内错误入日志：拼步 C 层
  await env.call("gradeItem", {
    kind: "word", id: String(w.id), grade: "hard", mode: "course",
    mistakes: ["spell"], localDate: TODAY, tzOffsetMinutes: TZ,
  });
  // 忘了且无步内错误 → again 错误
  const w2 = W(31);
  await env.call("gradeItem", {
    kind: "word", id: String(w2.id), grade: "again", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  // 任务逐题错误：拼读判型 B 层
  const course = await env.call("commitCourseImport", {
    name: "错误日志课", dailyAmount: 5, mode: "sync", unitMode: "none",
    setCurrent: false, active: false,
    decisions: [{ term: "伪词判型训练", meaning: "说明", unitTitle: "", action: "custom" }],
  });
  const custom = (await env.db.select().from(schema.customItems))[0];
  eq("建条目写入 task_type", custom.taskType, "phonics");
  await env.call("gradeItem", {
    kind: "custom", id: custom.id, grade: "hard", mode: "course",
    taskMeta: { type: "phonics", seconds: 120 },
    taskErrors: [{ errorType: "phonics", wrongText: "闭音节", correctText: "开音节 PH-CVC" }],
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  let errors = await env.db.select().from(schema.errorLog);
  eq("错误日志3条", errors.length, 3);
  eq("拼步错误 C 层", errors.find((e: { errorType: string }) => e.errorType === "spell")?.layer, "C");
  eq("判型错误 B 层", errors.find((e: { errorType: string }) => e.errorType === "phonics")?.layer, "B");
  check("错误 due 明日", errors.every((e: { dueDate: string }) => e.dueDate === "2026-12-22"));
  // 同条目同类型重复 → 累 hitCount 不新增
  await env.call("gradeItem", {
    kind: "word", id: String(w.id), grade: "hard", mode: "course",
    mistakes: ["spell"], localDate: TODAY, tzOffsetMinutes: TZ,
  });
  errors = await env.db.select().from(schema.errorLog);
  eq("重复错误不新增行", errors.length, 3);
  eq("重复错误 hitCount=2", errors.find((e: { errorType: string }) => e.errorType === "spell")?.hitCount, 2);
  // 任务产出入账（周复盘听力/口语来源）
  const outs = await env.db.select().from(schema.taskOutputs);
  eq("任务产出1条", outs.filter((o: { status: string }) => o.status === "done").length, 1);
  void course;

  // 每日 3 条排序：到期优先、先 A 后 B
  const env2 = makeEnv();
  const seed = (layer: string, dueDate: string, title: string) =>
    env2.db.insert(schema.errorLog).values({
      kind: "word", itemId: title, title, errorType: "meaning", layer,
      localDate: "2026-12-18", stage: 0, dueDate, resolved: 0, hitCount: 1,
    });
  await seed("A", "2026-12-20", "A到期");
  await seed("B", "2026-12-19", "B到期");
  await seed("C", "2026-12-19", "C到期");
  await seed("A", "2026-12-25", "A未来");
  await seed("B", "2026-12-18", "B更早");
  await env2.db.insert(schema.errorLog).values({
    kind: "word", itemId: "done", title: "已解决", errorType: "meaning",
    layer: "A", localDate: "2026-12-18", stage: 5, dueDate: "2026-12-18",
    resolved: 1, hitCount: 1,
  });
  const center = await env2.call("getReviewCenter", { localDate: TODAY });
  eq("每日3条", center.today3.length, 3);
  eq("每日3条顺序 A→B更早→B到期", center.today3.map((e: { title: string }) => e.title).join(","), "A到期,B更早,B到期");
  eq("分层计数 A", center.layerCounts.A, 2);
  eq("分层计数 resolved", center.layerCounts.resolved, 1);
  const loop = await env2.call("getTodayLoop", { localDate: TODAY });
  eq("今日闭环错误数同口径", loop.errorRedoCount, 3);

  // 重做节奏 1/3/7/14/30 → 解决；改错回第 1 天；未到期门禁（批1）
  const target = center.today3[0];
  const future = center.errors.find((e: { title: string }) => e.title === "A未来");
  let earlyThrew = false;
  try {
    await env2.call("reviewError", { id: future.id, correct: true, localDate: TODAY });
  } catch { earlyThrew = true; }
  check("未到期重做被门禁拒绝", earlyThrew);
  let r = await env2.call("reviewError", { id: target.id, correct: false, localDate: TODAY });
  eq("改错回+1天", r.nextDue, "2026-12-22");
  const dues: (string | null)[] = [];
  let redoDate = "2026-12-22";
  for (let i = 0; i < 5; i++) {
    r = await env2.call("reviewError", { id: target.id, correct: true, localDate: redoDate });
    dues.push(r.nextDue);
    if (r.nextDue) redoDate = r.nextDue;
  }
  eq("改对节奏 +3/+7/+14/+30/解决", dues.join(","), "2026-12-25,2027-01-01,2027-01-15,2027-02-14,");
  eq("走完 resolved", r.resolved, true);
  let resolvedThrew = false;
  try {
    await env2.call("reviewError", { id: target.id, correct: true, localDate: "2027-03-01" });
  } catch { resolvedThrew = true; }
  check("已解决重做被拒绝", resolvedThrew);
}

// ---------- 10. 导入撤销 + 备份恢复撤销 ----------
group("导入与恢复撤销");
{
  const env = makeEnv();
  const w = W(40);
  await env.call("gradeItem", {
    kind: "word", id: String(w.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const imported = await env.call("commitCourseImport", {
    name: "撤销测试课", dailyAmount: 5, mode: "quota", unitMode: "none",
    setCurrent: false, active: false,
    decisions: [
      { term: w.word, meaning: "", unitTitle: "", action: "auto" },
      { term: "zzundoone", meaning: "一", unitTitle: "", action: "custom" },
      { term: "zzundotwo", meaning: "二", unitTitle: "", action: "custom" },
    ],
  });
  eq("导入新建自定义2", imported.report.createdCustom, 2);
  // 给一个自定义条目记进度，撤销时应保留
  const customs = await env.db.select().from(schema.customItems);
  const keep = customs.find((c: { word: string }) => c.word === "zzundoone");
  await env.call("gradeItem", {
    kind: "custom", id: keep.id, grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const undone = await env.call("undoCourseImport", { batchId: imported.batchId });
  eq("撤销删无进度自定义1", undone.removedCustom, 1);
  eq("撤销留有进度自定义1", undone.keptCustom, 1);
  eq("撤销后课程消失", (await env.db.select().from(schema.courses)).length, 0);
  eq("撤销不动基座进度", (await env.db.select().from(schema.wordProgress)).length, 1);

  // 备份导出覆盖全部登记表（含任务产出/评估/徽章）
  await env.db.insert(schema.taskOutputs).values({
    itemId: "x", taskType: "writing", status: "done", sentences: 2, localDate: TODAY,
  });
  await env.db.insert(schema.stageAssessments).values({
    milestone: 30, localDate: TODAY, activeDays: 30, total: 30, correct: 24,
    scorePct: 80, estimatedKnown: 1200, suggestedStart: "A2",
  });
  await env.db.insert(schema.badges).values({
    id: "c1:u1", courseId: "c1", unitId: "u1", title: "单元徽章", earnedLocalDate: TODAY,
  });
  const exported = await env.call("exportProgressData", { localDate: TODAY });
  const payload = JSON.parse(exported.json) as Record<string, unknown>;
  const backupKeys = TABLE_REGISTRY.filter((t) => t.backup === "backup").map((t) => t.key);
  for (const key of backupKeys) {
    check(`备份含 ${key}`, Array.isArray(payload[key]));
  }
  check("备份含 settings", typeof payload.settings === "object" && payload.settings !== null);
  check("备份不含恢复前快照", !("backupSnapshots" in payload));
  eq("备份 counts 任务产出", exported.counts.taskOutputs, 1);
  eq("备份 counts 阶段评估", exported.counts.stageAssessments, 1);
  eq("备份 counts 徽章", exported.counts.badges, 1);

  // 恢复 skip 不覆盖 / overwrite 覆盖 / 撤销恢复回原状
  await env.db.update(schema.wordProgress).set({ intervalDays: 99, familiarity: "new" });
  const preview = await env.call("previewBackup", { json: exported.json });
  check("预览冲突数>0", preview.totalConflicts > 0);
  const skipped = await env.call("restoreBackup", {
    json: exported.json, strategy: "skip", localDate: TODAY,
  });
  let row = (await env.db.select().from(schema.wordProgress))[0];
  eq("skip 不覆盖现有进度", row.intervalDays, 99);
  const overwritten = await env.call("restoreBackup", {
    json: exported.json, strategy: "overwrite", localDate: TODAY,
  });
  row = (await env.db.select().from(schema.wordProgress))[0];
  eq("overwrite 恢复备份值", row.intervalDays, 30);
  await env.call("undoRestore", { snapshotId: overwritten.snapshotId });
  row = (await env.db.select().from(schema.wordProgress))[0];
  eq("撤销恢复回恢复前原状", row.intervalDays, 99);
  void skipped;

  // 旧版备份（无新表字段/无 version）兼容
  const legacy = { ...payload };
  delete legacy.version;
  for (const k of ["taskOutputs", "stageAssessments", "badges", "sessionState", "errorLog"]) {
    delete legacy[k];
  }
  const legacyPreview = await env.call("previewBackup", { json: JSON.stringify(legacy) });
  eq("旧备份标 legacy", legacyPreview.legacy, true);
  const legacyRestore = await env.call("restoreBackup", {
    json: JSON.stringify(legacy), strategy: "skip", localDate: TODAY,
  });
  check("旧备份可恢复", typeof legacyRestore.snapshotId === "string");
}

// ---------- 11. 备份覆盖门禁 + 清空口径 ----------
group("备份覆盖门禁");
{
  const schemaTables = Object.values(schema)
    .filter((v) => is(v, SQLiteTable))
    .map((v) => getTableName(v as SQLiteTable));
  const registered = TABLE_REGISTRY.map((t) => getTableName(t.table as SQLiteTable));
  eq("schema 表数", schemaTables.length, registered.length);
  for (const name of schemaTables) {
    check(`表 ${name} 已登记`, registered.includes(name));
  }
  for (const t of TABLE_REGISTRY) {
    if (t.backup === "exempt") check(`${t.key} 豁免有理由`, Boolean(t.reason));
    if (t.reset === "keep") check(`${t.key} 清空保留有理由`, Boolean(t.reason));
  }
  console.log("  覆盖矩阵:");
  for (const row of backupCoverageMatrix()) {
    console.log(`    ${row.key.padEnd(24)} 备份=${row.backup.padEnd(8)} 清空=${row.reset.padEnd(5)} ${row.reason}`);
  }
  // 清空口径：clear 表空、keep 表留
  const env = makeEnv();
  const course = await env.call("commitCourseImport", {
    name: "清空测试课", dailyAmount: 5, mode: "quota", unitMode: "none",
    setCurrent: true, active: true,
    decisions: [{ term: "zzresetword", meaning: "x", unitTitle: "", action: "custom" }],
  });
  const w = W(50);
  await env.call("gradeItem", {
    kind: "word", id: String(w.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  await env.db.insert(schema.backupSnapshots).values({
    id: "snap-test", label: "t", payloadJson: "{}", undone: 0,
  });
  await env.call("resetProgress", { confirm: true });
  eq("清空后单词进度空", (await env.db.select().from(schema.wordProgress)).length, 0);
  eq("清空后日志空", (await env.db.select().from(schema.reviewLog)).length, 0);
  eq("清空保留课程", (await env.db.select().from(schema.courses)).length, 1);
  eq("清空保留自定义词条", (await env.db.select().from(schema.customItems)).length, 1);
  eq("清空保留导入批次", (await env.db.select().from(schema.importBatches)).length, 1);
  eq("清空保留恢复快照", (await env.db.select().from(schema.backupSnapshots)).length, 1);
  const settings = (await env.db.select().from(schema.settings))[0];
  eq("清空保留当前课程设置", settings.currentCourseId, course.courseId);
}

// ---------- 12. 类型回填 + 索引 + 数据无损 ----------
group("条目类型回填（迁移0023）");
{
  const sqlite = new Database(":memory:");
  applyMigrations(sqlite, "0022_stage_assessment_review_day_badges.sql");
  const entries: { term: string; unit: string }[] = [];
  const addUnits = (units: { title: string; entries: { term: string; custom?: boolean }[] }[]) => {
    for (const u of units) {
      for (const e of u.entries) if (e.custom) entries.push({ term: e.term, unit: u.title });
    }
  };
  for (const c of PRESET_COURSES) addUnits(c.units);
  for (const c of BOOK_COURSES) addUnits(c.units);
  addUnits(ROOTS_UNITS);
  // 合成用户标题
  entries.push(
    { term: "serendipity", unit: "" },
    { term: "look forward to", unit: "" },
    { term: "我的生词本复习", unit: "" },
    { term: "⭐重点句型", unit: "" },
  );
  sqlite.exec(
    "INSERT INTO courses (id, name, type, created_at, updated_at) VALUES ('c-test', '回填测试', 'custom', 0, 0)",
  );
  const unitIds = new Map<string, string>();
  entries.forEach((e, i) => {
    if (!unitIds.has(e.unit)) {
      const uid = `u-${unitIds.size}`;
      unitIds.set(e.unit, uid);
      sqlite.exec(
        `INSERT INTO course_units (id, course_id, title, sort_order) VALUES ('${uid}', 'c-test', '${e.unit.replace(/'/g, "''")}', ${unitIds.size})`,
      );
    }
    sqlite.exec(
      `INSERT INTO custom_items (id, word, meanings_zh, created_at) VALUES ('ci-${i}', '${e.term.replace(/'/g, "''")}', '说明', 0)`,
    );
    sqlite.exec(
      `INSERT INTO course_items (course_id, unit_id, kind, item_id, sort_order) VALUES ('c-test', '${unitIds.get(e.unit)}', 'custom', 'ci-${i}', ${i})`,
    );
  });
  const before = sqlite.query("SELECT COUNT(*) AS n FROM custom_items").get() as { n: number };
  // 应用 0023
  const sql0023 = readFileSync(
    join(ROOT, "drizzle", "0023_custom_item_types_and_indexes.sql"), "utf8",
  );
  for (const stmt of sql0023.split("--> statement-breakpoint")) {
    if (stmt.trim()) sqlite.exec(stmt);
  }
  const after = sqlite.query("SELECT COUNT(*) AS n FROM custom_items").get() as { n: number };
  eq("回填后条目数无损", after.n, before.n);
  const rows = sqlite
    .query("SELECT id, word, item_type, task_type FROM custom_items")
    .all() as { id: string; word: string; item_type: string; task_type: string | null }[];
  const dist = new Map<string, number>();
  let mismatches = 0;
  let reclassified = 0;
  rows.forEach((row, i) => {
    const entry = entries[i] as { term: string; unit: string };
    const want = classifyCustomItem(entry.term, entry.unit);
    if (row.item_type !== want.itemType || row.task_type !== want.taskType) {
      // 三面孔重分类（2026-12-21）：0023 回填是历史口径，词族树/
      // 拆词链/学科词族与拼读判型卡后归 task；存量行由
      // restructureCourses 同步。这类不一致是预期内的，单独计数。
      const isReclassify =
        want.itemType === "task" &&
        ((row.item_type === "root" &&
          (entry.term.startsWith("词族树") ||
            entry.term.startsWith("拆词链") ||
            entry.term.startsWith("学科词族"))) ||
          (row.item_type === "rule" && row.task_type === "phonics"));
      if (isReclassify) {
        reclassified += 1;
      } else {
        mismatches += 1;
        if (mismatches <= 5) {
          console.log(`  回填不一致 「${entry.term}」单元「${entry.unit}」SQL=${row.item_type}/${row.task_type} JS=${want.itemType}/${want.taskType}`);
        }
      }
    }
    const key = `${row.item_type}/${row.task_type ?? "-"}`;
    dist.set(key, (dist.get(key) ?? 0) + 1);
  });
  eq(`回填与分类函数一致（${rows.length} 条，重分类除外）`, mismatches, 0);
  eq("三面孔重分类条数（词族树10+拆词链1+学科1+拼读判型47）", reclassified, 59);
  console.log(`  类型分布: ${[...dist.entries()].sort().map(([k, v]) => `${k}=${v}`).join(" ")}`);
  const indexes = (
    sqlite.query("SELECT name FROM sqlite_master WHERE type='index'").all() as { name: string }[]
  ).map((r) => r.name);
  for (const idx of [
    "course_items_course_idx", "course_items_kind_item_idx",
    "review_log_date_idx", "review_log_kind_item_idx",
    "error_log_resolved_due_idx", "error_log_kind_item_type_idx",
    "task_outputs_item_idx", "task_outputs_date_status_idx",
  ]) {
    check(`索引 ${idx}`, indexes.includes(idx));
  }
}

// ---------- 13. 预置课导入幂等 + 类型落库 ----------
group("预置课导入与类型落库");
{
  const env = makeEnv();
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("importRootsCourse");
  const courses1 = await env.db.select().from(schema.courses);
  eq("预置课共14门", courses1.length, 14);
  check("预置课不加入在学", courses1.every((c: { active: number }) => c.active === 0));
  const settings = (await env.db.select().from(schema.settings))[0];
  eq("预置课不抢当前", settings?.currentCourseId ?? null, null);
  const customs = await env.db.select().from(schema.customItems);
  check("自定义条目都有 itemType", customs.every((c: { itemType: string }) => Boolean(c.itemType)));
  const taskTyped = customs.filter((c: { taskType: string | null }) => c.taskType);
  check("任务条目有 taskType", taskTyped.length > 300, `实际 ${taskTyped.length}`);
  // 幂等复跑
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("importRootsCourse");
  eq("复跑不重复建课", (await env.db.select().from(schema.courses)).length, 14);
  eq("复跑不重复建条目", (await env.db.select().from(schema.customItems)).length, customs.length);
  // 队列下发显式类型
  const roots = courses1.find((c: { name: string }) => c.name === "词根词缀课");
  const queue = await env.call("getCourseQueue", {
    courseId: roots.id, limit: 20, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const customInQueue = queue.items.filter((i: { kind: string }) => i.kind === "custom");
  check(
    "队列自定义条目带类型",
    customInQueue.every((i: { itemType: string | null }) => i.itemType !== null),
  );
  check(
    "查阅条目（rule/root）不进学习队列",
    queue.items.every(
      (i: { itemType: string | null }) =>
        i.itemType !== "rule" && i.itemType !== "root",
    ) && queue.items.length > 0,
  );
}

// ---------- 14. 题面答案字段 ----------
group("题面答案字段");
{
  const env = makeEnv();
  const deepKeys = (value: unknown, acc: string[] = []): string[] => {
    if (Array.isArray(value)) value.forEach((v) => deepKeys(v, acc));
    else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        acc.push(k);
        deepKeys(v, acc);
      }
    }
    return acc;
  };
  const diagnostic = await env.call("getDiagnostic");
  check(
    "诊断题面无答案索引字段（释义为自评后揭晓，界面先遮）",
    !deepKeys([...diagnostic.items, ...diagnostic.chunkItems]).some((k) =>
      /answer|correctIndex/i.test(k),
    ),
  );
  const stage = await env.call("getStageAssessment", { localDate: TODAY });
  check(
    "阶段评估题面无答案字段",
    !deepKeys(stage.questions).some((k) => /answer|correct/i.test(k)),
  );
  const articles = await env.call("getArticles", { localDate: TODAY });
  const first = articles.articles[0];
  const article = await env.call("getArticle", { articleId: first.id });
  check("短文主旨选项下发", article.gistOptions.length >= 2);
  check(
    "短文题面无主旨答案字段",
    !deepKeys(article).some((k) => /gistAnswer|answerIndex|correctIndex/i.test(k)),
  );
  // 客户端即时判分例外（显式钉住一致性，界面作答前不渲染）
  const quiz = await env.call("getQuiz", { type: "meaning", count: 5 });
  check("测验题数", quiz.questions.length > 0);
  check(
    "测验判分字段一致（客户端判分例外）",
    quiz.questions.every(
      (q: { options: string[]; answerIndex: number; answerText: string }) =>
        q.options[q.answerIndex] === q.answerText,
    ),
  );
  const w = W(60);
  const step = await env.call("getStepOptions", { kind: "word", id: String(w.id) });
  check(
    "选步判分字段一致（客户端判分例外）",
    step.options[step.answerIndex] === step.answerText,
  );
}

// ---------- 15. 旧入口客户端零调用 ----------
group("旧入口零调用");
{
  const clientDir = join(ROOT, "client", "src");
  const files = readdirSync(clientDir).filter((f) => /\.tsx?$/.test(f));
  const banned = [
    "api.gradeWord", "api.gradeChunk", "api.gradePattern",
    "api.getStudyQueue", "api.getChunkQueue", "api.getPatternQueue",
    '"getStudyQueue"', '"getChunkQueue"', '"getPatternQueue"',
  ];
  for (const f of files) {
    const text = readFileSync(join(clientDir, f), "utf8");
    for (const b of banned) {
      check(`${f} 无 ${b}`, !text.includes(b));
    }
  }
  check("Study.tsx 已删", !existsSync(join(clientDir, "Study.tsx")));
}

// ---------- 16. hooks 静态审计 ----------
group("hooks 静态审计");
{
  // 规则：hook 调用不得出现在条件/循环/三元/逻辑分支内，也不得
  // 出现在同一函数顶层 early return 之后（React #310 根因类）。
  const HOOK = /^use[A-Z]/;
  const clientDir = join(ROOT, "client", "src");
  const files = readdirSync(clientDir).filter((f) => /\.tsx?$/.test(f));
  let violations = 0;
  let hookCalls = 0;
  for (const f of files) {
    const text = readFileSync(join(clientDir, f), "utf8");
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visitFunction = (fn: ts.FunctionLikeDeclaration) => {
      if (!fn.body || !ts.isBlock(fn.body)) return;
      let sawEarlyReturn = false;
      const walk = (node: ts.Node, conditional: boolean, topLevel: boolean) => {
        if (ts.isCallExpression(node)) {
          const callee = node.expression;
          const name = ts.isIdentifier(callee)
            ? callee.text
            : ts.isPropertyAccessExpression(callee)
              ? callee.name.text
              : "";
          if (HOOK.test(name)) {
            hookCalls += 1;
            if (conditional || (topLevel && sawEarlyReturn)) {
              violations += 1;
              const pos = sf.getLineAndCharacterOfPosition(node.getStart());
              console.log(`  hooks 违规 ${f}:${pos.line + 1} ${name}`);
            }
          }
        }
        const isConditionalNode =
          ts.isIfStatement(node) || ts.isConditionalExpression(node) ||
          ts.isForStatement(node) || ts.isForInStatement(node) ||
          ts.isForOfStatement(node) || ts.isWhileStatement(node) ||
          ts.isDoStatement(node) || ts.isCaseClause(node) ||
          (ts.isBinaryExpression(node) &&
            [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]
              .includes(node.operatorToken.kind));
        node.forEachChild((child) => {
          // 嵌套函数单独审计，不继承外层条件
          if (ts.isFunctionLike(child)) {
            visitFunction(child as ts.FunctionLikeDeclaration);
            return;
          }
          walk(child, conditional || isConditionalNode, false);
        });
      };
      for (const stmt of fn.body.statements) {
        if (ts.isFunctionLike(stmt)) {
          visitFunction(stmt as ts.FunctionLikeDeclaration);
          continue;
        }
        walk(stmt, false, true);
        if (
          ts.isReturnStatement(stmt) ||
          (ts.isIfStatement(stmt) &&
            (ts.isReturnStatement(stmt.thenStatement) ||
              (ts.isBlock(stmt.thenStatement) &&
                stmt.thenStatement.statements.some((s) => ts.isReturnStatement(s)))))
        ) {
          sawEarlyReturn = true;
        }
      }
    };
    const visitAll = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) {
        visitFunction(node as ts.FunctionLikeDeclaration);
        return;
      }
      node.forEachChild(visitAll);
    };
    visitAll(sf);
  }
  check(`hooks 调用 ${hookCalls} 处无条件违规`, violations === 0, `违规 ${violations}`);
}


// ---------- 17. 三面孔重构（三批一次做完） ----------
group("三面孔重构");
{
  const env = makeEnv();
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("importRootsCourse");
  await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const customsBefore = (await env.db.select().from(schema.customItems)).length;
  const refsBefore = (await env.db.select().from(schema.courseItems)).length;
  eq("重构前自定义条目 483", customsBefore, 483);
  eq("重构前引用 678", refsBefore, 678);
  // 模拟存量旧类型行（0023 回填口径）：词族树 root、拼读判型 rule。
  env.sqlite.exec(
    "UPDATE custom_items SET item_type='root' WHERE word LIKE '词族树%'",
  );
  env.sqlite.exec(
    "UPDATE custom_items SET item_type='rule' WHERE task_type='phonics' AND item_type='task'",
  );
  // 用户现状：备考主课每日 12 在学 + 写作误加在学（首跑收口）。
  env.sqlite.exec(
    "UPDATE courses SET active=1, daily_amount=12 WHERE id='goal-备考'",
  );
  env.sqlite.exec("UPDATE courses SET active=1 WHERE name='写作课'");
  env.sqlite.exec(
    "INSERT INTO settings (id, current_course_id, updated_at) VALUES (1, 'goal-备考', 0) ON CONFLICT(id) DO UPDATE SET current_course_id='goal-备考'",
  );
  // 先学一条易混 + 一条词根锚点词，验证进度映射保留。
  const confusable = (await env.db.select().from(schema.customItems)).find(
    (x: { word: string }) => x.word === "affect 与 effect",
  );
  await env.call("gradeItem", {
    kind: "custom", id: confusable.id, grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });

  const report = await env.call("restructureCourses");
  eq("首跑非 already", report.already, false);
  eq("新建合并/导学课 4 门", report.createdCourses.length, 4);
  eq("归档旧课 11 门（含备考导学）", report.archivedCourses.length, 11);
  eq("复制引用 370", report.copiedRefs, 370);
  eq("去重引用 21（连接词20+There be1）", report.dedupedRefs, 21);
  eq("只进参考面 31（易混20+分组词缀11）", report.referenceOnlyRefs, 31);
  check("存量类型重分类 >0", report.reclassified >= 57, `实际 ${report.reclassified}`);
  // 条目级对账：678 = 复制370 + 去重21 + 参考31 + 原技能课220 + 方法36
  eq(
    "引用守恒对账 678",
    report.copiedRefs + report.dedupedRefs + report.referenceOnlyRefs + 220 + 36,
    refsBefore,
  );
  // 五表重构新增单独报账：24 篇短文条目 + 24 引用，存量 483/1048 守恒。
  eq("短文条目新增 24", report.passageItems, 24);
  eq("短文引用新增 24", report.passageRefs, 24);
  eq(
    "自定义条目 483+24",
    (await env.db.select().from(schema.customItems)).length,
    507,
  );
  eq(
    "引用只增不删 1048+24",
    (await env.db.select().from(schema.courseItems)).length,
    1072,
  );
  eq("导学已归档", report.guideArchived, true);
  eq(
    "训练区三容器",
    report.trainingCourses.join(","),
    "拼读解码课,构词与猜词,句法与造句",
  );
  eq("备考唯一在学每日12", report.activeCourses.join(","), "备考目标课·每日12");
  eq("当前课仍备考", report.currentCourseName, "备考目标课");

  const list = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const byName = new Map(list.courses.map((c: { name: string }) => [c.name, c]));
  for (const name of ["拼读解码课", "构词与猜词", "句法与造句", "阅读课", "听力课", "口语产出", "写作课"]) {
    check(`技能池 ${name} 在架`, Boolean(byName.get(name)) && !byName.get(name).archived);
  }
  eq("构词与猜词队列条目 63", byName.get("构词与猜词").total, 63);
  eq("构词与猜词查阅 67", byName.get("构词与猜词").reference, 67);
  eq("句法与造句 86+查10", byName.get("句法与造句").total + byName.get("句法与造句").reference, 96);
  eq("口语产出 56", byName.get("口语产出").total, 56);
  eq("写作课含连接词 113", byName.get("写作课").total, 113);
  eq("备考导学 55 且已归档", byName.get("备考导学").total, 55);
  eq("备考导学 archived", byName.get("备考导学").archived, true);
  eq("备考导学 role=guide", byName.get("备考导学").courseRole, "guide");
  for (const name of ["拼读解码课", "构词与猜词", "句法与造句"]) {
    eq(`${name} role=training`, byName.get(name).courseRole, "training");
  }
  for (const name of ["阅读课", "听力课", "口语产出", "写作课"]) {
    eq(`${name} role=course`, byName.get(name).courseRole, "course");
  }
  for (const name of ["构词法课", "词根词缀课", "功能词课", "句法骨架课", "口语话题课", "场景应用课", "词汇系统课", "词块句型课", "纠错与错误日志课", "学习方法与复盘课"]) {
    const c = byName.get(name);
    check(`旧课 ${name} 归档且有去向`, Boolean(c?.archived && c?.archivedInto));
  }
  // 进度映射：易混已学在归档课可达，条目进度行未动。
  const archivedDetail = await env.call("getCourseDetail", {
    courseId: byName.get("构词法课").id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("归档课进度可达（已学1）", archivedDetail.course.learned, 1);
  // 合并课队列无查阅条目、单元顺序正确。
  const merged = byName.get("构词与猜词");
  const queue = await env.call("getCourseQueue", {
    courseId: merged.id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check(
    "合并课队列无 rule/root",
    queue.items.length > 0 &&
      queue.items.every((i: { itemType: string | null }) => i.itemType !== "rule" && i.itemType !== "root"),
  );
  const mergedDetail = await env.call("getCourseDetail", {
    courseId: merged.id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq(
    "合并课单元序",
    mergedDetail.units.map((u: { title: string }) => u.title).join("|"),
    "Unit 1 拆词五步与原理|Unit 2 前缀·功能分组|Unit 3 词根·语义场（上）|Unit 4 词根·语义场（下）|Unit 5 后缀·词性变换|Unit 6 词族树|Unit 7 猜词阶梯实战",
  );
  // 写作课连接词单元在连接逻辑之后。
  const writingDetail = await env.call("getCourseDetail", {
    courseId: byName.get("写作课").id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const writingTitles = writingDetail.units.map((u: { title: string }) => u.title);
  check(
    "写作阶梯句子→PEEL→连接产出→篇章→纠错→爬坡，连接清单移附录",
    writingTitles.indexOf("Unit 1 句子·先写对一句") === 0 &&
      writingTitles.indexOf("Unit 2 PEEL·段落骨架") === 1 &&
      writingTitles.indexOf("附录·连接词顺序（查连接词表）") >
        writingTitles.indexOf("Unit 10 爬坡·5句到300词"),
    writingTitles.join("|"),
  );
  check(
    "有机整合报告含删除候选清单",
    report.organic.deletionCandidates.length >= 5,
  );
  // 参考表内容单份真值。
  const wordform = await env.call("getReferenceTable", { kind: "wordform" });
  const rootRows = wordform.sections
    .filter((sec: { title: string }) => sec.title.startsWith("词根·"))
    .reduce((n: number, sec: { rows: unknown[] }) => n + sec.rows.length, 0);
  eq("构词总表 36 词根", rootRows, 36);
  const connectors = await env.call("getReferenceTable", { kind: "connectors" });
  eq(
    "连接词表查面 100 行（本体 55 + 逻辑连接引用分区 45，练习行已移出查面）",
    connectors.sections.reduce((n: number, sec: { rows: unknown[] }) => n + sec.rows.length, 0),
    100,
  );
  const logicSection = connectors.sections.find(
    (sec: { id: string }) => sec.id === "connectors-logic-chunks",
  );
  eq("逻辑连接引用分区 45 块", logicSection?.rows.length, 45);
  check(
    "逻辑连接行标注词块且带 refId/锚点",
    logicSection.rows.every(
      (r: { badge?: string; refKind?: string; refId?: string; refAnchor?: string }) =>
        r.badge === "词块" && r.refKind === "chunk" && r.refId && r.refAnchor,
    ),
  );
  check(
    "连接词搜索可达 and so on/as soon as/except for",
    ["and so on", "as soon as", "except for"].every((term) =>
      logicSection.rows.some((r: { term: string }) => r.term === term),
    ),
  );
  const confusableTable = await env.call("getReferenceTable", { kind: "confusable" });
  eq("易混兼容映射构词法", confusableTable.title, "构词法");
  const appendixRows = confusableTable.sections
    .filter((sec: { title: string }) => sec.title.startsWith("附录·易混"))
    .reduce((n: number, sec: { rows: unknown[] }) => n + sec.rows.length, 0);
  eq("易混附录词形+用法 20 组", appendixRows, 20);
  // 五表查+练：每表有分组与判分池，方法说明已删（映射构词法）。
  for (const kind of ["phonics", "wordform", "syntax", "function", "connectors"]) {
    const table = await env.call("getReferenceTable", {
      kind, localDate: TODAY, tzOffsetMinutes: TZ,
    });
    check(`五表 ${kind} 有分组`, table.sections.length > 0);
    check(`五表 ${kind} 判分池非空`, table.practice.total > 0, `total=${table.practice.total}`);
    const items = await env.call("getReferencePractice", {
      kind, localDate: TODAY, tzOffsetMinutes: TZ, limit: 4,
    });
    check(`五表 ${kind} 判分取条`, items.items.length > 0);
  }
  const methodTable = await env.call("getReferenceTable", { kind: "method" });
  eq("方法说明已删（映射构词法）", methodTable.title, "构词法");
  // 阅读课重排：7 单元序 + 短文完成度（旧 reading_records 兼容）。
  const readingDetail = await env.call("getCourseDetail", {
    courseId: byName.get("阅读课").id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq(
    "阅读课单元序",
    readingDetail.units.map((u: { title: string }) => u.title).join("|"),
    "Unit 1 工具箱·精读示范|Unit 2 入门短文·精读焦点|Unit 3 工具箱·泛读复述猜词|Unit 4 进阶短文·泛读焦点|Unit 5 工具箱·篇章长句|Unit 6 挑战短文·篇章焦点|Unit 7 新闻与技术文档",
  );
  const articles = await env.call("getArticles", { localDate: TODAY });
  await env.call("completeReading", {
    articleId: articles.articles[0].id, mode: "intensive", minutes: 5,
    gistChoice: 0, localDate: TODAY,
  });
  const readingAfter = await env.call("getCourseDetail", {
    courseId: byName.get("阅读课").id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check("短文完成计入阅读课进度", readingAfter.course.learned >= 1);
  const practice = await env.call("getReferencePractice", {
    localDate: TODAY, tzOffsetMinutes: TZ, limit: 6,
  });
  eq("易混判分取 6 组", practice.items.length, 6);
  check(
    "易混判分条目类型",
    practice.items.every((i: { taskType: string | null }) => i.taskType === "confusable"),
  );
  // 专项范围选纯查阅单元（高频前缀）取不到题，不拿参考卡出题。
  const prefixUnit = mergedDetail.units.find(
    (u: { title: string }) => u.title === "Unit 2 前缀·功能分组",
  );
  const practiceSet = await env.call("getPracticeSet", {
    mode: "match", count: 8, localDate: TODAY, tzOffsetMinutes: TZ,
    scope: { kind: "course", courseId: merged.id, unitId: prefixUnit.id },
  });
  eq("纯查阅单元专项取词 0", practiceSet.totalInScope, 0);
  // 幂等复跑：不重复复制；用户后加入的支线不被冲掉。
  env.sqlite.exec("UPDATE courses SET active=1 WHERE name='构词与猜词'");
  const rerun = await env.call("restructureCourses");
  eq("复跑 already", rerun.already, true);
  eq("复跑零复制", rerun.copiedRefs, 0);
  check(
    "复跑保留用户支线在学",
    rerun.activeCourses.some((n: string) => n.startsWith("构词与猜词")),
  );
  // 备份格式不变且含合并课。
  const backup = await env.call("exportProgressData", { localDate: TODAY });
  const payload = JSON.parse(backup.json);
  check(
    "备份含合并课与归档课",
    JSON.stringify(payload).includes("构词与猜词") &&
      JSON.stringify(payload).includes("构词法课"),
  );
}


// ---------- 18. 类型化导入六型全链路 ----------
group("类型化导入");
{
  const env = makeEnv();
  await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const samples: { type: string; text: string; itemType: string }[] = [
    { type: "vocabulary", text: "# Unit 1\nprotect 保护\nearth 地球", itemType: "word" },
    { type: "chunk", text: "# Unit 1\ntake part in | 参加 | We take part in it.", itemType: "frame" },
    { type: "sentence", text: "# Unit 1\nI have lived here for years. | 我在这里住了多年。 | 现在完成时", itemType: "sentence" },
    {
      type: "passage",
      text: "# Unit 1\n## A Trip\nAnna took a train to the sea. She walked and felt calm.\n中文：安娜坐火车去海边。她散步，感到平静。\n主旨题：What is it about?\n选项：A trip | A recipe\n答案：A",
      itemType: "passage",
    },
    {
      type: "dialogue",
      text: "# Unit 1\n## Café\nA: Good morning. | 早上好。\nB: A cup of tea, please. | 请给我一杯茶。",
      itemType: "dialogue",
    },
    {
      type: "mixed",
      text: "# Unit 1\n## 词汇\nprotect 保护\n## 句子\nI have lived here for years. | 我在这里住了多年。",
      itemType: "sentence",
    },
  ];
  for (const sample of samples) {
    const preview = await env.call("previewCourseImport", {
      text: sample.text, courseType: sample.type,
    });
    check(`${sample.type} 预览有条目`, preview.entries.length > 0);
    eq(`${sample.type} 预览无错误`, preview.errors.length, 0);
    check(
      `${sample.type} 条目类型`,
      preview.entries.some((e: { itemType: string }) => e.itemType === sample.itemType),
    );
    const decisions = preview.entries.map((e: any) => ({
      term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
      action: e.status === "duplicate" ? "skip" : e.status === "matched" ? "auto" : "custom",
      ...(e.matchedKind && e.matchedId
        ? { matchKind: e.matchedKind, matchId: e.matchedId }
        : {}),
      itemType: e.itemType, payloadJson: e.payloadJson,
    }));
    const committed = await env.call("commitCourseImport", {
      name: `样本-${sample.type}`, coverColor: "blue", coverIcon: "book",
      dailyAmount: 5, mode: "quota", unitMode: "headings", unitSize: 20,
      setCurrent: false, active: false, courseType: sample.type, decisions,
    });
    check(`${sample.type} 生成导入条目`, committed.report.imported > 0);
    const list = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const course = list.courses.find((c: any) => c.id === committed.courseId);
    eq(`${sample.type} course_type`, course.courseType, sample.type);
    eq(`${sample.type} 不抢主线（未在学）`, course.active, false);
    check(`${sample.type} 负荷系数`, course.loadCoefficient >= 1);
    const queue = await env.call("getCourseQueue", {
      courseId: committed.courseId, localDate: TODAY, tzOffsetMinutes: TZ, limit: 10,
    });
    check(`${sample.type} 队列有条目`, queue.items.length > 0);
    if (sample.type === "passage") {
      const item = queue.items.find((i: any) => i.itemType === "passage");
      check("短文载荷不含主旨答案", Boolean(item) && !String(item.payloadJson).includes("answerIndex"));
      const gist = await env.call("checkItemGist", { itemId: item.itemId, choice: 0 });
      eq("主旨服务端判分", gist.correct, true);
    }
    // 练习记账：结算队列首条（类型化带 taskMeta）。
    const first = queue.items[0];
    const taskType = ["sentence", "passage", "dialogue"].includes(first.itemType)
      ? first.itemType
      : null;
    await env.call("gradeItem", {
      kind: first.kind, id: first.itemId, grade: "good", mode: "course",
      ...(taskType
        ? { taskMeta: { type: taskType, seconds: 60, words: 5, sentences: 2, checklist: [] } }
        : {}),
      localDate: TODAY, tzOffsetMinutes: TZ,
    });
    // 导出 v3 → 再导入 → 撤销。
    const exported = await env.call("exportCourse", { courseId: committed.courseId });
    const payload = JSON.parse(exported.json);
    eq(`${sample.type} 导出 v3`, payload.version, 3);
    eq(`${sample.type} 导出类型`, payload.courseType, sample.type);
    const rePreview = await env.call("previewCourseImport", {
      text: exported.json, courseType: sample.type,
    });
    check(`${sample.type} 再导入预览`, rePreview.entries.length > 0);
    const undo = await env.call("undoCourseImport", { batchId: committed.batchId });
    eq(`${sample.type} 撤销`, undo.ok, true);
  }
  // 校验错误行号 + 自动识别建议 + v1 兼容。
  const bad = await env.call("previewCourseImport", {
    text: "# Unit 1\n## Café\nA: Only one line. | 只有一句。",
    courseType: "dialogue",
  });
  check("对话校验错误带行号", bad.errors.length > 0 && bad.errors[0].line >= 1);
  const suggested = await env.call("previewCourseImport", {
    text: "A: Good morning. | 早上好。\nB: A cup of tea, please. | 请给我一杯茶。",
    courseType: "vocabulary",
  });
  eq("自动识别建议对话", suggested.suggestedType, "dialogue");
  const v1 = JSON.stringify({
    app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 1,
    name: "旧导出", units: [{ title: "Unit 1", items: [{ kind: "word", itemId: "1", term: "protect", meaning: "保护" }] }],
  });
  const v1Preview = await env.call("previewCourseImport", {
    text: v1, courseType: "vocabulary",
  });
  check("v1 导出兼容预览", v1Preview.entries.length === 1);
  // 备份含新列。
  const backup = await env.call("exportProgressData", { localDate: TODAY });
  check(
    "备份含 courseType/payload 字段",
    backup.json.includes("courseType") || backup.json.includes("course_type"),
  );
}


// ---------- 19. 内容有机整合门禁（批 0–5） ----------
group("内容有机整合门禁");
{
  const issues = validateConcepts();
  check("概念注册表门禁零问题", issues.length === 0, issues.join("；"));
  // 2026-12-23 知识专栏审核：造句法 relatedPatterns id 存在且标签=句型原文；
  // 猜词单份真值全在底座，阶梯与题库同源同数。
  {
    const ds = await dataset();
    const patternById = new Map(ds.patterns.map((p) => [p.id, p.pattern]));
    const badRefs = GRAMMAR_LESSONS.flatMap((l) =>
      (l.relatedPatterns ?? [])
        .filter((r) => patternById.get(r.id) !== r.label)
        .map((r) => `${l.id}:${r.id}`),
    );
    check("造句法关联句型 id/标签与底座一致", badRefs.length === 0, badRefs.join(","));
    const wordSet = new Set(ds.words.map((w) => w.word.toLowerCase()));
    const guessMiss = GUESS_BANK.filter((g) => !wordSet.has(g.word)).map((g) => g.word);
    check("猜词题库全在 11000 底座", guessMiss.length === 0, guessMiss.join(","));
    eq("猜词阶梯与题库同源同数", GUESS_LADDER.length, GUESS_BANK.length);
    // 2026-12-23 待决策四项：①未收徽标 11 ②例句覆盖 ③测验补题 ④逻辑块锚点。
    const badgedRows = registrySections("wordform")
      .flatMap((s) => s.rows)
      .filter((r) => r.badge === UNLISTED_METHOD_BADGE);
    eq("方法层标签库未收徽标 11 行", badgedRows.length, 11);
    eq("显式例句补齐 92 条", Object.keys(CONCEPT_EXAMPLES).length, 92);
    for (const kind of ["phonics", "wordform", "syntax", "function", "connectors"] as const) {
      const cs = conceptsForTable(kind);
      eq(
        `五表 ${kind} 例句覆盖率 100%`,
        cs.filter((c) => c.example.trim()).length,
        cs.length,
      );
    }
    eq("知识测验总题数 76", KNOWLEDGE_QUESTIONS.length, 76);
    const covered = new Set(KNOWLEDGE_QUESTIONS.map((q) => q.moduleId));
    const uncovered = [...PHONICS_LESSONS, ...GRAMMAR_LESSONS]
      .filter((l) => l.id !== "phonics-story" && !covered.has(l.id))
      .map((l) => l.id);
    check("拼读13课+造句30课测验全覆盖", uncovered.length === 0, uncovered.join(","));
    check(
      "知识题选项无重复且答案位有效",
      KNOWLEDGE_QUESTIONS.every(
        (q) =>
          new Set(q.options).size === q.options.length &&
          q.answerIndex >= 0 &&
          q.answerIndex < q.options.length &&
          q.explanation.trim().length > 0,
      ),
    );
    const logicChunks = ds.chunks.filter((c) => c.chunkType === "逻辑连接");
    eq("词块库逻辑连接 45 块", logicChunks.length, 45);
    const anchorMiss = logicChunks
      .filter((c) => !(c.chunk in LOGIC_CHUNK_ANCHORS))
      .map((c) => c.chunk);
    check("逻辑连接块锚点全登记", anchorMiss.length === 0, anchorMiss.join(","));
  }
  check("概念总数 >300", CONCEPTS.length > 300, `实际 ${CONCEPTS.length}`);
  eq("删除候选清单不静默删", DELETION_CANDIDATES.length >= 5, true);
  for (const level of ["透明", "半透明", "假拆解警示"]) {
    check(
      `猜词阶梯含${level}`,
      GUESS_LADDER.some((g) => g.level === level),
    );
  }
  // 五表结构：链头 + 无重复行（validate 已查），此处钉关键分组。
  const wf = registrySections("wordform").map((x) => x.title);
  check("构词法前缀功能分组", wf.includes("前缀·否定与反向") && wf.includes("前缀·关系与立场"));
  check("构词法后缀词性分组", wf.includes("后缀·变名词") && wf.includes("后缀·变副词"));
  check("构词法词根语义场", wf.some((t) => t.startsWith("词根·")));
  check("构词法⭐筛选视图单份", wf.filter((t) => t.includes("⭐")).length === 1);
  const ph = registrySections("phonics").map((x) => x.title);
  check("拼读一条链顺序", ph[0] === "拼读一条链" && ph.some((t) => t.includes("连读")));
  const sy = registrySections("syntax").map((x) => x.title);
  check("造句法30项地图前置", sy[1]?.startsWith("0 30项") === true, sy.join("|"));
  const cn = registrySections("connectors");
  check("连接词举例独立组", cn.some((x) => x.title === "举例（独立组）"));
  check(
    "连接词三维标注",
    cn.flatMap((x) => x.rows).some((r) => r.note.includes("语法") || r.note.includes("连词·") || r.note.includes("介词短语·")),
  );

  // 课程阶梯实走：听力/口语/句法单元序 + 判分池显式 owner。
  const env = makeEnv();
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("importRootsCourse");
  await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  env.sqlite.exec("UPDATE courses SET active=1, daily_amount=12 WHERE id='goal-备考'");
  const report = await env.call("restructureCourses");
  eq("有机整合备考唯一在学每日12", report.activeCourses.join(","), "备考目标课·每日12");
  const list = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const byName = new Map(list.courses.map((c: { name: string }) => [c.name, c]));
  const detailOf = async (name: string) =>
    env.call("getCourseDetail", {
      courseId: byName.get(name).id, localDate: TODAY, tzOffsetMinutes: TZ,
    });
  const listening = await detailOf("听力课");
  eq(
    "听力阶梯精听→连读→影子→泛听→自测",
    listening.units.map((u: { title: string }) => u.title).join("|"),
    "Unit 1 精听|Unit 2 连读弱读（查拼读法）|Unit 3 影子跟读|Unit 4 泛听|Unit 5 自测",
  );
  const speaking = await detailOf("口语产出");
  const speakingTitles = speaking.units.map((u: { title: string }) => u.title);
  check(
    "口语爬坡主轴+话题场景交错",
    speakingTitles[0].includes("爬坡主轴") &&
      speakingTitles[1].includes("话题") &&
      speakingTitles[2].includes("场景"),
    speakingTitles.join("|"),
  );
  const syntaxDetail = await detailOf("句法与造句");
  eq(
    "句法30项地图第一单元",
    syntaxDetail.units[0].title,
    "Unit 1 30项地图与六问",
  );
  // 判分池显式 owner：造句/功能两池不重叠且合计=容器判分条目。
  const syntaxTable = await env.call("getReferenceTable", {
    kind: "syntax", localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const functionTable = await env.call("getReferenceTable", {
    kind: "function", localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check("造句判分池非空", syntaxTable.practice.total > 0);
  check("功能判分池非空", functionTable.practice.total > 0);
  // 幂等复跑：有机整合零改名零去重，引用守恒。
  const refsBefore = (await env.db.select().from(schema.courseItems)).length;
  const rerun = await env.call("restructureCourses");
  eq("有机复跑零改名", rerun.organic.renamedUnits, 0);
  eq("有机复跑引用守恒", (await env.db.select().from(schema.courseItems)).length, refsBefore);
  // 备份恢复不破：导出含新单元名。
  const backup = await env.call("exportProgressData", { localDate: TODAY });
  check("备份含有机整合单元名", backup.json.includes("词根·语义场"));
}


// ---------- 技能流程自动化（四/五步，方法嵌入流程） ----------
group("技能流程自动化");
{
  const item = (partial: Record<string, unknown>) => ({
    kind: "custom", id: "x", title: "", meaningsZh: "", exampleEn: "",
    itemType: null, taskType: null, unitTitle: null, ...partial,
  }) as never;
  eq("阅读方法条目→阅读链", detectSkillChain(item({ title: "精读五步", taskType: "generic" })), "reading");
  eq("短文条目→阅读链", detectSkillChain(item({ title: "短文", itemType: "passage" })), "reading");
  eq("听力方法条目→听力链", detectSkillChain(item({ title: "精听流程", taskType: "listening" })), "listening");
  eq("口语爬坡→口语链", detectSkillChain(item({ title: "爬坡四级标准", taskType: "speaking" })), "speaking");
  eq("对话条目→口语链", detectSkillChain(item({ title: "点餐", itemType: "dialogue" })), "speaking");
  eq("写作框架引用→写作链", detectSkillChain(item({
    kind: "pattern", title: "In my opinion, …", unitTitle: "Unit 1 观点文 PEEL",
  })), "writing");
  eq("功能词引用→功能链", detectSkillChain(item({
    kind: "chunk", title: "there is", unitTitle: "be 系统与 there be",
  })), "function");
  eq("连接词引用→连接链", detectSkillChain(item({
    kind: "chunk", title: "however", unitTitle: "Unit 3 转折对比",
  })), "connectors");
  eq("长句→造句链", detectSkillChain(item({ title: "长句主干", taskType: "longSentence" })), "syntax");
  eq("拼读保留原判分", detectSkillChain(item({ title: "拼读判型", taskType: "phonics" })), null);
  eq("构词保留原判分", detectSkillChain(item({ title: "猜词拆解", taskType: "morphology" })), null);
  eq("易混保留原判分", detectSkillChain(item({ title: "易混辨析", taskType: "confusable" })), null);
  eq("主线普通词不误判", detectSkillChain(item({ kind: "word", title: "apple" })), null);
  eq("主线词块不误判", detectSkillChain(item({
    kind: "chunk", title: "a lot of", unitTitle: "Unit 1 日常",
  })), null);
  eq("句子条目→通用题", detectSkillChain(item({ title: "句子", itemType: "sentence" })), "generic");
  eq("脚手架新手完整", scaffoldLevel(0, 0), 0);
  eq("脚手架3次半隐", scaffoldLevel(3, 1), 1);
  eq("脚手架8次自立", scaffoldLevel(8, 2), 2);
  eq("错题压档不自立", scaffoldLevel(8, 5), 0);
  check("方法提示一句话", oneLineHint("第一句。第二句很长很长。", "").length <= 10);
  check("方法提示截断长文", oneLineHint("长".repeat(200), "").length <= 73);

  const env = makeEnv();
  const initial = await env.call("getSkillFlowState");
  eq("技能链状态八链", initial.chains.length, 8);
  check("初始脚手架完整", initial.chains.every((c: { scaffold: number }) => c.scaffold === 0));
  // 主旨服务端判分：题面不含答案，check 只回对错。
  const articles = await env.call("getArticles", { localDate: TODAY });
  const firstArticle = articles.articles[0];
  const detail = await env.call("getArticle", { articleId: firstArticle.id });
  check("短文题面无主旨答案字段", !("gistAnswer" in detail));
  const wrongChoice = (detail.gistOptions.length - 1);
  const gistCheck = await env.call("checkArticleGist", {
    articleId: firstArticle.id, choice: wrongChoice,
  });
  check("主旨判分只回布尔", typeof gistCheck.correct === "boolean");
  // 新 taskMeta/taskErrors 类型入账：产出+错题+主动词+脚手架计数。
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("importRootsCourse");
  await env.call("restructureCourses");
  const courses = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const readingCourse = courses.courses.find((c: { name: string }) => c.name === "阅读课");
  const queue = await env.call("getCourseQueue", {
    courseId: readingCourse.id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check("阅读课首组有条目", queue.items.length > 0);
  eq("阅读课首条即阅读链", detectSkillChain(queue.items[0]), "reading");
  const target = queue.items[0];
  await env.call("gradeItem", {
    kind: target.kind, id: target.itemId, grade: "hard", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
    sentence: "This passage is about learning English every day.",
    taskMeta: {
      type: "reading", seconds: 180, words: 9, sentences: 5,
      checklist: ["读", "选", "查", "述", "收"],
    },
    taskErrors: [{
      errorType: "reading", wrongText: "主旨选错", correctText: "回看首尾句",
    }],
  });
  const outputs = await env.db.select().from(schema.taskOutputs);
  check("阅读产出入账", outputs.some((o: { taskType: string }) => o.taskType === "reading"));
  const errors = await env.db.select().from(schema.errorLog);
  check("阅读错题入日志", errors.some((e: { errorType: string }) => e.errorType === "reading"));
  const after = await env.call("getSkillFlowState");
  const readingChain = after.chains.find((c: { chain: string }) => c.chain === "reading");
  eq("阅读链完成计数", readingChain.done, 1);
  eq("阅读链未解决错题", readingChain.unresolvedErrors, 1);
  // 四门技能课首组第一条都是材料真练习链（非方法说明页）。
  for (const [name, chain] of [
    ["听力课", "listening"], ["口语产出", "speaking"], ["写作课", "writing"],
  ] as const) {
    const course = courses.courses.find((c: { name: string }) => c.name === name);
    const q = await env.call("getCourseQueue", {
      courseId: course.id, localDate: TODAY, tzOffsetMinutes: TZ,
    });
    eq(`${name}首条即${chain}链`, detectSkillChain(q.items[0]), chain);
  }
}

// ---------- 21. 技能课重做 + 七型导入 + 墓碑防复活 ----------
group("技能课重做与七型导入");
{
  const { IMPORT_TYPE_SPECS } = await import("../server/src/import-templates");
  const { parseTypedImport, sanitizePayload } = await import("../server/src/typed-import");
  // 七型模板 txt/md/json 自解析零 error。
  for (const spec of IMPORT_TYPE_SPECS) {
    for (const [ext, text] of [["txt", spec.templateTxt], ["md", spec.templateMd], ["json", spec.templateJson]] as const) {
      const parsed = parseTypedImport(text, spec.value);
      check(`${spec.value} ${ext} 模板自解析零错误`, parsed.errors.length === 0,
        parsed.errors.map((e) => `L${e.line} ${e.message}`).join("；"));
      check(`${spec.value} ${ext} 模板有条目`, parsed.entries.length > 0);
    }
  }
  // 字段修复：词块例句、词汇音标/例句、真 CSV、Markdown 表格。
  const chunkParsed = parseTypedImport(
    "take part in | 参加 | We take part in the game. | 我们参加比赛。", "chunk");
  eq("词块例句落 exampleEn", chunkParsed.entries[0]?.exampleEn, "We take part in the game.");
  const vocabParsed = parseTypedImport(
    "protect | 保护 | /prəˈtekt/ | We protect the earth. | 我们保护地球。", "vocabulary");
  eq("词汇音标字段", vocabParsed.entries[0]?.ipaUk, "/prəˈtekt/");
  eq("词汇例句字段", vocabParsed.entries[0]?.exampleEn, "We protect the earth.");
  const csvParsed = parseTypedImport(
    '"I have lived here, for years.",我住这里多年了', "sentence");
  eq("真 CSV 引号逗号不切分", csvParsed.entries[0]?.term, "I have lived here, for years.");
  const mdParsed = parseTypedImport(
    "| 词 | 释义 |\n| --- | --- |\n| **earth** | 地球 |", "vocabulary");
  check("Markdown 表格解析", mdParsed.entries.some((e) => e.term === "earth"));
  // 技能任务四子型 payload + 显式 chain 分发优先于标题。
  const skillParsed = parseTypedImport(
    IMPORT_TYPE_SPECS.find((s) => s.value === "skill")?.templateTxt ?? "", "skill");
  eq("技能模板四任务", skillParsed.entries.length, 4);
  eq("技能任务链序", skillParsed.entries.map((e) => e.skillChain).join(","),
    "reading,listening,speaking,writing");
  check("口语 payload 提纲词块", Boolean(
    (skillParsed.entries[2]?.payload as { chunks?: string[] })?.chunks?.length));
  check("写作 payload 槽位词数", Boolean(
    (skillParsed.entries[3]?.payload as { targetWords?: number })?.targetWords));
  eq("显式 chain 优先标题", detectSkillChain({
    kind: "custom", title: "话题：随便", unitTitle: "", itemType: "task",
    taskType: "speaking", skillChain: "writing",
  } as never), "writing");
  check("sanitize 递归剥答案",
    !JSON.stringify(sanitizePayload({ gist: { answerIndex: 1 }, a: [{ answerIndex: 2 }] }))
      .includes("answerIndex"));
  // 警告层：无释义/短文无主旨题是警告不是错误。
  const warnParsed = parseTypedImport("zzqqxx", "vocabulary");
  check("无释义警告", warnParsed.warnings.length > 0 && warnParsed.errors.length === 0);

  // 重建四门 + 对账 + 首组真材料 + 主线不变。
  const env = makeEnv();
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("restructureCourses");
  const before = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const rebuilt = await env.call("rebuildSkillCourses", { localDate: TODAY });
  eq("重建四门", rebuilt.courses.length, 4);
  eq("重建条数 24/24/24/20",
    rebuilt.courses.map((c: { after: number }) => c.after).join(","), "24,24,24,20");
  check("重建快照存在", Boolean(rebuilt.snapshotId));
  eq("重建不改当前课", rebuilt.currentCourseName,
    before.courses.find((c: { id: string }) => c.id === before.currentCourseId)?.name);
  eq("重建不改在学合计", rebuilt.activeDailyTotal, before.activeDailyTotal);
  const after = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  for (const [name, chain] of [
    ["阅读课", "reading"], ["听力课", "listening"],
    ["口语产出", "speaking"], ["写作课", "writing"],
  ] as const) {
    const course = after.courses.find((c: { name: string }) => c.name === name);
    eq(`${name} skillChain`, course.skillChain, chain);
    const q = await env.call("getCourseQueue", {
      courseId: course.id, localDate: TODAY, tzOffsetMinutes: TZ, limit: 5,
    });
    check(`${name} 首组真材料`, q.items.length > 0 &&
      q.items.every((i: { skillChain: string }) => i.skillChain === chain));
    check(`${name} 首组无答案下发`,
      q.items.every((i: { payloadJson: string | null }) =>
        !String(i.payloadJson ?? "").includes("answerIndex")));
    eq(`${name} 首条链`, detectSkillChain(q.items[0]), chain);
  }
  // 重构/全书导入不把旧方法条目塞回重建课。
  await env.call("importBookCourses");
  await env.call("restructureCourses");
  const again = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("重构后阅读仍24",
    again.courses.find((c: { name: string }) => c.name === "阅读课").total, 24);
  eq("重构后写作仍20",
    again.courses.find((c: { name: string }) => c.name === "写作课").total, 20);

  // 七型往返：模板导入→导出 v3→再导入同构。
  for (const spec of IMPORT_TYPE_SPECS) {
    const preview = await env.call("previewCourseImport", {
      text: spec.templateTxt, courseType: spec.value,
    });
    const decisions = preview.entries
      .filter((e: { status: string }) => e.status !== "duplicate")
      .map((e: any) => ({
        term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
        action: e.status === "matched" ? "auto" : "custom",
        ...(e.matchedKind && e.matchedId
          ? { matchKind: e.matchedKind, matchId: e.matchedId } : {}),
        itemType: e.itemType, taskType: e.taskType ?? undefined,
        skillChain: e.skillChain ?? undefined,
        ipaUk: e.ipaUk || undefined, ipaUs: e.ipaUs || undefined,
        exampleEn: e.exampleEn || undefined, exampleZh: e.exampleZh || undefined,
        note: e.note || undefined, payloadJson: e.payloadJson,
      }));
    const committed = await env.call("commitCourseImport", {
      name: spec.demoName, coverColor: "teal", coverIcon: "book",
      dailyAmount: 2, mode: "sync", unitMode: "headings", unitSize: 20,
      setCurrent: false, active: false, courseType: spec.value,
      skillChain: preview.skillChain ?? undefined, decisions,
    });
    check(`${spec.value} 演示课导入`, committed.report.imported > 0);
    const exported = await env.call("exportCourse", { courseId: committed.courseId });
    const payload = JSON.parse(exported.json);
    eq(`${spec.value} 导出 v3`, payload.version, 3);
    const rePreview = await env.call("previewCourseImport", {
      text: exported.json, courseType: spec.value,
    });
    eq(`${spec.value} 再导入条数同构`, rePreview.entries.length, preview.entries.length);
    const undo = await env.call("undoCourseImport", { batchId: committed.batchId });
    eq(`${spec.value} 演示课可撤销`, undo.ok, true);
  }

  // 墓碑：删除后自动导入/重构不复活，显式重建恢复。
  const listNow = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const listening = listNow.courses.find((c: { name: string }) => c.name === "听力课");
  await env.call("deleteCourse", { courseId: listening.id });
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("restructureCourses");
  const afterDelete = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  check("删除听力课不复活",
    !afterDelete.courses.some((c: { name: string; archived: boolean }) =>
      c.name === "听力课" && !c.archived));
  const backup = await env.call("exportProgressData", { localDate: TODAY });
  check("备份含删除墓碑", backup.json.includes("deletionTombstones"));
  const rebuilt2 = await env.call("rebuildSkillCourses", { localDate: TODAY });
  check("显式重建清墓碑", rebuilt2.tombstonesCleared >= 1);
  const restored = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("显式重建恢复听力24",
    restored.courses.find((c: { name: string }) => c.name === "听力课")?.total, 24);
}


// ---------- 治理修复：备考唯一在学 + 发布面收口 + 冷启动 ----------
group("治理修复（备考唯一在学/弃用下线/session跨天）");
{
  // 发布面：6 个弃用队列/评分动作已下线，统一走 gradeItem/课程队列。
  for (const name of [
    "getStudyQueue", "gradeWord", "getChunkQueue",
    "gradeChunk", "getPatternQueue", "gradePattern",
  ]) {
    check(`弃用动作已下线 ${name}`, !(name in Actions));
  }
  // 一次性治理/种子动作保留但标内部（新装种子与显式重建链仍需要）。
  const actionsText = readFileSync(join(ROOT, "server", "src", "actions.ts"), "utf8");
  for (const name of [
    "importPresetCourses", "importBookCourses",
    "importRootsCourse", "restructureCourses", "restoreExamSoleActive",
  ]) {
    const at = actionsText.indexOf(`${name}: defineAction`);
    check(`治理动作标内部 ${name}`,
      at >= 0 && actionsText.slice(at, at + 400).includes("内部治理"));
  }
  // 门禁名实：package.json test 指向本脚本，build 前置跑 test。
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  eq("package.json test 脚本", pkg.scripts?.test, "bun scripts/regression-test.ts");
  check("build 前置 test", String(pkg.scripts?.build ?? "").startsWith("bun run test &&"));
  // 冷启动文案与首屏口径标注（静态门禁，防回退）。
  const appText = readFileSync(join(ROOT, "client", "src", "App.tsx"), "utf8");
  const readingText = readFileSync(join(ROOT, "client", "src", "Reading.tsx"), "utf8");
  check("今日短文低覆盖标入门起步", appText.includes("入门起步"));
  check("阅读列表低覆盖标入门起步", readingText.includes("入门起步"));
  check("首屏本课/全局口径标注",
    appText.includes("本课已学") && appText.includes("全局已学单词"));
  check("超载逐门拆分+移出其他在学对齐入口",
    appText.includes("load.breakdown") && appText.includes("移出其他在学（进度保留）"));

  // session 跨天清理实测：昨日与损坏快照清掉，今日快照保留可续。
  const envS = makeEnv();
  await envS.call("saveSessionState", {
    key: "stale", stateJson: JSON.stringify({ localDate: "2026-12-20", pos: 3 }),
  });
  await envS.call("saveSessionState", {
    key: "today", stateJson: JSON.stringify({ localDate: TODAY, pos: 5 }),
  });
  await envS.call("saveSessionState", { key: "corrupt", stateJson: "{not-json" });
  await envS.call("getHome", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("跨天 session 已清理",
    (await envS.call("getSessionState", { key: "stale" })).stateJson, null);
  eq("损坏 session 已清理",
    (await envS.call("getSessionState", { key: "corrupt" })).stateJson, null);
  check("今日 session 保留",
    String((await envS.call("getSessionState", { key: "today" })).stateJson)
      .includes('"pos":5'));

  // 恢复备考唯一在学：四门在学漂移 → 备考当前唯一在学每日12，
  // 其余移出在学，进度/课程数不变，快照可撤销，复跑幂等。
  const env = makeEnv();
  await env.call("importPresetCourses");
  await env.call("rebuildSkillCourses", { localDate: TODAY });
  const word = W(0);
  await env.call("setWordState", {
    wordId: word.id, action: "known", localDate: TODAY, context: "manual",
  });
  // 真实漂移态：默认队列已移出在学，A1 为当前课。
  await env.call("updateCourse", { courseId: "builtin-default", active: false });
  await env.call("setCurrentCourse", { courseId: "cefr-A1" });
  await env.call("updateCourse", { courseId: "goal-备考", active: true });
  const drift = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  for (const name of ["写作课", "口语产出"]) {
    const c = drift.courses.find((x: { name: string }) => x.name === name);
    await env.call("updateCourse", { courseId: c.id, active: true });
  }
  const before = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("漂移态当前课 A1", before.currentCourseId, "cefr-A1");
  eq("漂移态四门在学",
    before.courses.filter((c: { active: boolean; archived: boolean }) =>
      c.active && !c.archived).length, 4);
  const backupBefore = await env.call("exportProgressData", { localDate: TODAY });
  const preview = await env.call("previewBackup", { json: backupBefore.json });
  check("旧备份仍可预览导入", preview.version >= 1);
  const aligned = await env.call("restoreExamSoleActive", { localDate: TODAY });
  eq("对齐后当前备考", aligned.currentCourseId, "goal-备考");
  eq("备考每日12", aligned.dailyAmount, 12);
  eq("在学合计12", aligned.activeDailyTotal, 12);
  check("对齐存快照", Boolean(aligned.snapshotId));
  eq("移出三门", aligned.deactivated.length, 3);
  check("移出含 A1/写作/口语",
    ["CEFR A1 词层", "写作课", "口语产出"].every((n) =>
      aligned.deactivated.some((d: { name: string }) => d.name === n)));
  const after = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("对齐后当前课备考", after.currentCourseId, "goal-备考");
  const actives = after.courses.filter(
    (c: { active: boolean; archived: boolean }) => c.active && !c.archived);
  eq("唯一在学", actives.length, 1);
  eq("唯一在学是备考", actives[0]?.id, "goal-备考");
  eq("课程数不变", after.courses.length, before.courses.length);
  const wordAfter = await env.call("getWord", { wordId: word.id });
  eq("进度保留（熟词本）", wordAfter.progress?.familiarity, "known");
  const snap = await env.call("getLatestBackupSnapshot");
  eq("最新快照是对齐前快照", snap.snapshot?.id, aligned.snapshotId);
  const rerun = await env.call("restoreExamSoleActive", { localDate: TODAY });
  eq("复跑幂等已对齐", rerun.alreadyAligned, true);
  eq("复跑不存新快照", rerun.snapshotId, "");
}


// ---------- 23. 命名常显 + 换主线含导入课 + 编辑补全 ----------
group("命名/主线/编辑补全");
{
  const { IMPORT_TYPE_SPECS, resolveImportCourseName, DEFAULT_IMPORT_COURSE_NAME } =
    await import("../server/src/import-templates");
  const { parseTypedImport } = await import("../server/src/typed-import");
  // 七型命名：txt/md 首行「课程名：」与 JSON name 一致。
  for (const spec of IMPORT_TYPE_SPECS) {
    const jsonName = JSON.parse(spec.templateJson).name as string;
    eq(`${spec.value} txt 首行课程名`, parseTypedImport(spec.templateTxt, spec.value).name, jsonName);
    eq(`${spec.value} md 首行课程名`, parseTypedImport(spec.templateMd, spec.value).name, jsonName);
    eq(`${spec.value} JSON 课程名`, parseTypedImport(spec.templateJson, spec.value).name, jsonName);
  }
  // 命名四路：手填 > 文件首行 > JSON > 默认。
  eq("命名手填优先", resolveImportCourseName("手填课", "文件课"), "手填课");
  const fileNamed = parseTypedImport("课程名：文件课\n# Unit 1\nprotect 保护", "vocabulary");
  eq("命名文件首行", fileNamed.name, "文件课");
  eq("首行不进条目", fileNamed.entries.length, 1);
  eq("命名文件路", resolveImportCourseName("", fileNamed.name), "文件课");
  eq("命名默认", resolveImportCourseName("", ""), DEFAULT_IMPORT_COURSE_NAME);
  eq("无命名行 name 空", parseTypedImport("protect 保护", "vocabulary").name, "");

  const env = makeEnv();
  const decisionsOf = (preview: any) =>
    preview.entries
      .filter((e: any) => e.status !== "duplicate")
      .map((e: any) => ({
        term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
        action: e.status === "matched" ? "auto" : "custom",
        ...(e.matchedKind && e.matchedId
          ? { matchKind: e.matchedKind, matchId: e.matchedId } : {}),
        itemType: e.itemType, taskType: e.taskType ?? undefined,
        skillChain: e.skillChain ?? undefined,
        ipaUk: e.ipaUk || undefined, ipaUs: e.ipaUs || undefined,
        exampleEn: e.exampleEn || undefined, exampleZh: e.exampleZh || undefined,
        note: e.note || undefined, payloadJson: e.payloadJson,
      }));
  // 新建空课：不加入在学、默认单元可见。
  const empty = await env.call("createCustomCourse", {
    name: "我的空课", courseType: "vocabulary", active: false,
  });
  const shelf1 = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const emptyRow = shelf1.courses.find((c: any) => c.id === empty.courseId);
  eq("空课不加入在学", emptyRow.active, false);
  eq("空课总数0", emptyRow.total, 0);
  const detail1 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("空课默认单元", detail1.units.length, 1);
  eq("空课默认单元名", detail1.units[0]?.title, "未分组");
  // 导入追加 + 撤销只删追加。
  const prev = await env.call("previewCourseImport", {
    text: "课程名：不改名\n# Unit 1\nprotect 保护\nearth 地球",
    courseType: "vocabulary",
  });
  const appended = await env.call("appendCourseImport", {
    courseId: empty.courseId, decisions: decisionsOf(prev),
  });
  eq("追加导入2条", appended.report.imported, 2);
  const detail2 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("追加后总数2", detail2.course.total, 2);
  eq("追加不改课名", detail2.course.name, "我的空课");
  const undoAppend = await env.call("undoCourseImport", { batchId: appended.batchId });
  eq("追加可撤销", undoAppend.ok, true);
  const detail3 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("撤销追加回空课", detail3.course.total, 0);
  // 再追加 + 单元改名。
  await env.call("appendCourseImport", {
    courseId: empty.courseId, decisions: decisionsOf(prev),
  });
  const detail4 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const unit = detail4.units.find((u: any) => u.total > 0);
  await env.call("renameCourseUnit", {
    courseId: empty.courseId, unitId: unit.id, title: "环保主题",
  });
  const detail5 = await env.call("getCourseDetail", {
    courseId: empty.courseId, unitId: unit.id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check("单元改名生效", detail5.units.some((u: any) => u.title === "环保主题"));
  // 删条目只删引用：全局进度与他课引用保留。
  const protect = words.find((w) => w.word === "protect") as (typeof words)[number];
  await env.call("setWordState", {
    wordId: protect.id, action: "known", localDate: TODAY, context: "manual",
  });
  const other = await env.call("createCustomCourse", { name: "另一门课", active: false });
  await env.call("addItemToCourse", {
    courseId: other.courseId, kind: "word", itemId: String(protect.id),
  });
  const removed = await env.call("removeCourseItem", {
    courseId: empty.courseId, kind: "word", itemId: String(protect.id),
  });
  eq("删条目1条", removed.removed, 1);
  const detail6 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("删后本课剩1", detail6.course.total, 1);
  const wordAfter = await env.call("getWord", { wordId: protect.id });
  eq("删条目进度保留", wordAfter.progress?.familiarity, "known");
  const otherDetail = await env.call("getCourseDetail", {
    courseId: other.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("他课引用保留", otherDetail.course.total, 1);
  eq("他课已学口径保留", otherDetail.course.learned, 1);
  // 撤销恢复原单元。
  await env.call("addItemToCourse", {
    courseId: empty.courseId, kind: "word", itemId: String(protect.id),
    unitId: removed.unitId,
  });
  const detail7 = await env.call("getCourseDetail", {
    courseId: empty.courseId, unitId: unit.id, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("撤销恢复原单元", detail7.items.length, 2);
  // 内置课不可删条目/改单元/追加。
  for (const [label, name, args] of [
    ["内置删条目拒绝", "removeCourseItem", { courseId: "cefr-A1", kind: "word", itemId: String(protect.id) }],
    ["内置单元改名拒绝", "renameCourseUnit", { courseId: "cefr-A1", unitId: "x", title: "y" }],
    ["内置追加拒绝", "appendCourseImport", { courseId: "cefr-A1", decisions: decisionsOf(prev) }],
  ] as const) {
    let threw = false;
    try { await env.call(name, args as Record<string, unknown>); } catch { threw = true; }
    check(label, threw);
  }
  // 导入课设主线：今日口径只算本课。
  const prev2 = await env.call("previewCourseImport", {
    text: "# Unit 1\nprotect 保护\nearth 地球\nsave 拯救",
    courseType: "vocabulary",
  });
  const imported = await env.call("commitCourseImport", {
    name: "导入主线课", dailyAmount: 2, mode: "quota", unitMode: "headings",
    unitSize: 20, setCurrent: false, active: false,
    courseType: "vocabulary", decisions: decisionsOf(prev2),
  });
  await env.call("setCurrentCourse", { courseId: imported.courseId });
  const shelf2 = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("导入课成主线", shelf2.currentCourseId, imported.courseId);
  eq("主线自动在学",
    shelf2.courses.find((c: any) => c.id === imported.courseId).active, true);
  const today = await env.call("getCourseToday", {
    courseId: imported.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("今日口径课名", today.courseName, "导入主线课");
  check("今日新词不超每日量", today.todayNew <= 2, `todayNew=${today.todayNew}`);
}

// ---------- 24. 课内查词添加（词/词块/句型搜索+批量加入+撤销） ----------
group("课内查词添加");
{
  const { chunks, patterns } = await dataset();
  const env = makeEnv();
  const empty = await env.call("createCustomCourse", {
    name: "中考词汇", courseType: "vocabulary", active: false,
  });
  const detail0 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const unitId = detail0.selectedUnitId as string;
  check("空课有落点单元", Boolean(unitId));
  const protect = words.find((w) => w.word === "protect") as (typeof words)[number];
  const chunk0 = chunks[0] as (typeof chunks)[number];
  const pattern0 = patterns[0] as (typeof patterns)[number];

  // 三类英文搜索都命中，且计数分开报。
  const wordSearch = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: "protect", kind: "all",
  });
  check("搜词命中", wordSearch.items.some(
    (i: any) => i.kind === "word" && i.itemId === String(protect.id)));
  check("搜词计数", wordSearch.counts.word >= 1);
  const chunkSearch = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: chunk0.chunk, kind: "chunk",
  });
  check("搜词块命中", chunkSearch.items.some(
    (i: any) => i.kind === "chunk" && i.itemId === chunk0.id));
  check("词块筛选只出词块",
    chunkSearch.items.every((i: any) => i.kind === "chunk"));
  const patternSearch = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: pattern0.pattern, kind: "pattern",
  });
  check("搜句型命中", patternSearch.items.some(
    (i: any) => i.kind === "pattern" && i.itemId === pattern0.id));
  // 中文搜索 + 层级/主题浏览筛选。
  const zh = (protect.meaningsZh.match(/[\u4e00-\u9fff]{2}/) ?? ["保护"])[0];
  const zhSearch = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: zh, kind: "word",
  });
  check("中文搜词有结果", zhSearch.total > 0, `zh=${zh} total=${zhSearch.total}`);
  const a1 = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: "", kind: "word", cefr: "A1",
  });
  check("A1 浏览有结果", a1.total > 0);
  check("A1 浏览全是 A1", a1.items.every((i: any) => i.cefr === "A1"));
  check("词主题筛选项下发", a1.facets.includes("education"));
  const edu = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: "", kind: "word", facet: "education",
  });
  check("主题筛选生效",
    edu.total > 0 && edu.items.every((i: any) => i.facet === "education"));

  // 加入前先有全局进度：批量加入只加引用，进度原样。
  await env.call("setWordState", {
    wordId: protect.id, action: "known", localDate: TODAY, context: "manual",
  });
  const batch = [
    { kind: "word", itemId: String(protect.id) },
    { kind: "chunk", itemId: chunk0.id },
    { kind: "pattern", itemId: pattern0.id },
  ];
  const added = await env.call("addItemsToCourse", {
    courseId: empty.courseId, unitId, items: batch,
  });
  eq("批量加入3条", added.added.length, 3);
  eq("批量加入无跳过", added.skipped, 0);
  eq("加入落当前单元", added.unitId, unitId);
  const detail1 = await env.call("getCourseDetail", {
    courseId: empty.courseId, unitId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("当前单元3条", detail1.items.length, 3);
  eq("已学只算原有进度", detail1.course.learned, 1);
  const wordAfter = await env.call("getWord", { wordId: protect.id });
  eq("加入不动全局进度", wordAfter.progress?.familiarity, "known");

  // 已在课内标示 + 重复加入拦截。
  const again = await env.call("searchCourseCandidates", {
    courseId: empty.courseId, query: "protect", kind: "word",
  });
  eq("已在课内标示",
    again.items.find((i: any) => i.itemId === String(protect.id))?.inCourse,
    true);
  const dup = await env.call("addItemsToCourse", {
    courseId: empty.courseId, unitId, items: batch,
  });
  eq("重复加入全跳过", dup.added.length, 0);
  eq("重复跳过计数", dup.skipped, 3);
  const detail2 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("重复加入总数不变", detail2.course.total, 3);

  // 撤销整批：只删引用，进度保留。
  const undone = await env.call("removeCourseItems", {
    courseId: empty.courseId, items: added.added,
  });
  eq("撤销移除3条", undone.removed, 3);
  const detail3 = await env.call("getCourseDetail", {
    courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("撤销后回空课", detail3.course.total, 0);
  const wordKept = await env.call("getWord", { wordId: protect.id });
  eq("撤销不动进度", wordKept.progress?.familiarity, "known");

  // 内置课不开放 + 不存在条目拒绝。
  for (const [label, name, args] of [
    ["内置查词拒绝", "searchCourseCandidates",
      { courseId: "cefr-A1", query: "protect", kind: "all" }],
    ["内置批量加入拒绝", "addItemsToCourse",
      { courseId: "cefr-A1", items: batch }],
    ["内置批量移除拒绝", "removeCourseItems",
      { courseId: "cefr-A1", items: batch }],
    ["不存在条目拒绝", "addItemsToCourse",
      { courseId: empty.courseId, items: [{ kind: "word", itemId: "99999999" }] }],
  ] as const) {
    let threw = false;
    try { await env.call(name, args as Record<string, unknown>); } catch { threw = true; }
    check(label, threw);
  }
}


// ---------- 25. 底座组课为主 + 导入只做材料（重构） ----------
group("底座组课与导入二分");
{
  const { MATERIAL_TYPE_SPECS, WORDLIST_TYPE_SPECS } = await import(
    "../server/src/import-templates"
  );
  const { GOAL_TOPIC_BOOST } = await import("../server/src/dataset");
  eq("材料五型", MATERIAL_TYPE_SPECS.length, 5);
  eq("词表匹配两型", WORDLIST_TYPE_SPECS.length, 2);
  check(
    "材料不含词汇/词块",
    MATERIAL_TYPE_SPECS.every(
      (s) => s.value !== "vocabulary" && s.value !== "chunk",
    ),
  );

  const env = makeEnv();
  const baseRule = (patch: Record<string, unknown> = {}) => ({
    version: 1, useFilter: true, kinds: ["word"], cefr: [], topics: [],
    categories: [], goals: [], minValue: 0, status: "all", query: "",
    picked: [], excluded: [], unitSize: 20, limit: 0, ...patch,
  });

  // 中考向预设命中数与底座独立计算一致。
  const zhongkaoRule = baseRule({
    cefr: ["A1", "A2", "B1"], goals: ["备考"],
  });
  const expectedZhongkao = words.filter(
    (w) =>
      ["A1", "A2", "B1"].includes(w.cefr) &&
      (GOAL_TOPIC_BOOST["备考"] ?? []).includes(w.topic),
  ).length;
  const preview = await env.call("previewBaseCourse", { rule: zhongkaoRule });
  eq("中考向命中数", preview.total, expectedZhongkao);
  eq("中考向全是词", preview.counts.word, expectedZhongkao);
  check("预览清单有已学标示字段", preview.sample.length > 0 &&
    typeof preview.sample[0].learned === "boolean");
  check("预览下发主题筛选项", preview.topics.length >= 10);
  check("预览下发类别筛选项", preview.categories.length >= 5);

  // 预设卡批量条数与逐条预览同口径（中考/高考/四六级/职场/口语/词块）。
  const presetRules = [
    zhongkaoRule,
    baseRule({ cefr: ["A2", "B1", "B2"], goals: ["备考"] }),
    baseRule({ cefr: ["B1", "B2", "C1"], goals: ["备考", "学术"] }),
    baseRule({ cefr: ["B1", "B2"], goals: ["职场"] }),
    baseRule({ cefr: ["A1", "A2"], goals: ["口语"] }),
    baseRule({ kinds: ["chunk"], cefr: ["A1", "A2", "B1"] }),
  ];
  const presetTotals = await env.call("previewBasePresets", { rules: presetRules });
  eq("预设条数个数", presetTotals.totals.length, presetRules.length);
  eq("预设中考条数同预览", presetTotals.totals[0], expectedZhongkao);
  for (let i = 1; i < presetRules.length; i++) {
    const single = await env.call("previewBaseCourse", { rule: presetRules[i] });
    eq(`预设${i}条数同预览`, presetTotals.totals[i], single.total);
    check(`预设${i}有命中`, single.total > 0);
  }
  // 构成拆解：条件命中 + 勾选额外 − 已排除 = 总数（无上限时）。
  const protectWord = words.find((w) => w.word === "protect") as (typeof words)[number];
  const breakdown = await env.call("previewBaseCourse", {
    rule: baseRule({
      cefr: ["A1", "A2", "B1"], goals: ["备考"],
      picked: [{ kind: "word", itemId: String(protectWord.id) }],
      excluded: [{ kind: "word", itemId: String(protectWord.id) }],
    }),
  });
  eq("拆解条件命中", breakdown.filterTotal, expectedZhongkao);
  check("勾选不被排除", breakdown.sample.some(
    (i: any) => i.kind === "word" && i.itemId === String(protectWord.id),
  ) || breakdown.total >= expectedZhongkao);
  eq("拆解恒等式", breakdown.filterTotal + breakdown.pickedExtra - breakdown.excludedApplied, breakdown.total);

  // 混合类型 + 上限 + 勾选并集 + 排除。
  const protect = words.find((w) => w.word === "protect") as (typeof words)[number];
  const mixed = await env.call("previewBaseCourse", {
    rule: baseRule({
      kinds: ["word", "chunk", "pattern"], cefr: ["A1"], limit: 30,
    }),
  });
  eq("混合上限截取", mixed.total, 30);
  // 自己挑类型筛选（用户实测回归）：默认残留的备考目标只筛词，
  // 绝不整类排除词块/句型；只选词块/句型必须出对应类型，
  // 混合清单样本三类都看得见，搜索按类型过滤、精确命中浮顶。
  {
    const { chunks, patterns } = await dataset();
    const chunkA1B1 = chunks.filter((c) => ["A1", "A2", "B1"].includes(c.cefr)).length;
    const patternA1B1 = patterns.filter((x) => ["A1", "A2", "B1"].includes(x.cefr)).length;
    const addChunk = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["word", "chunk"], cefr: ["A1", "A2", "B1"], goals: ["备考"] }),
    });
    eq("加词块后词仍按备考筛", addChunk.counts.word, expectedZhongkao);
    eq("加词块后词块全出", addChunk.counts.chunk, chunkA1B1);
    check("混合样本含词块", addChunk.sample.some((i: any) => i.kind === "chunk"));
    const onlyChunk = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["chunk"], cefr: ["A1", "A2", "B1"], goals: ["备考"] }),
    });
    eq("只选词块总数", onlyChunk.total, chunkA1B1);
    check("只选词块样本全词块", onlyChunk.sample.length > 0 &&
      onlyChunk.sample.every((i: any) => i.kind === "chunk"));
    const onlyPattern = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["pattern"], cefr: ["A1", "A2", "B1"], goals: ["备考"] }),
    });
    eq("只选句型总数", onlyPattern.total, patternA1B1);
    check("只选句型样本全句型", onlyPattern.sample.length > 0 &&
      onlyPattern.sample.every((i: any) => i.kind === "pattern"));
    const allChunk = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["chunk"] }),
    });
    eq("词块全层级=底座1100", allChunk.total, chunks.length);
    const allPattern = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["pattern"] }),
    });
    eq("句型全层级=底座400", allPattern.total, patterns.length);
    const mixedAll = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["word", "chunk", "pattern"], cefr: ["A1", "A2", "B1"] }),
    });
    eq("混合构成恒等", mixedAll.counts.word + mixedAll.counts.chunk + mixedAll.counts.pattern, mixedAll.total);
    for (const kind of ["word", "chunk", "pattern"]) {
      check(`混合样本含${kind}`, mixedAll.sample.some((i: any) => i.kind === kind));
    }
    // 类别筛选只筛词块/句型，不整类排除词（对称残留）。
    const someCategory = chunks[0]?.category as string;
    const catMixed = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["word", "chunk"], cefr: ["A1"], categories: [someCategory] }),
    });
    check("类别筛选不排除词", catMixed.counts.word > 0);
    check("类别筛选词块只留该类", catMixed.sample
      .filter((i: any) => i.kind === "chunk")
      .every((i: any) => i.facet === someCategory));
    // 混合上限按比例分配，不被词整类挤掉。
    const limited = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["word", "chunk", "pattern"], cefr: ["A1", "A2", "B1"], limit: 100 }),
    });
    eq("混合上限总数", limited.total, 100);
    check("混合上限含词块句型", limited.counts.chunk > 0 && limited.counts.pattern > 0);
    // 搜索按类型过滤 + 精确命中浮顶。
    const searchChunk = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["chunk"], query: "take" }),
    });
    check("搜词块只出词块", searchChunk.total > 0 &&
      searchChunk.sample.every((i: any) => i.kind === "chunk"));
    const searchExact = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["word", "chunk", "pattern"], query: "take off" }),
    });
    eq("搜take off命中词块", searchExact.counts.chunk, 1);
    check("搜take off样本首条即词块", searchExact.sample[0]?.title === "take off");
    // 勾选词块+句型成课引用类型正确。
    const aChunk = chunks[0] as (typeof chunks)[number];
    const aPattern = patterns[0] as (typeof patterns)[number];
    const pickedCourse = await env.call("createBaseCourse", {
      name: "勾选词块句型", mode: "snapshot", dailyAmount: 12,
      rule: baseRule({
        useFilter: false,
        picked: [
          { kind: "chunk", itemId: aChunk.id },
          { kind: "pattern", itemId: aPattern.id },
        ],
      }),
    });
    eq("勾选成课总数", pickedCourse.total, 2);
    // 构成计数含勾选额外条目，三类之和恒等于总数。
    const withPicked = await env.call("previewBaseCourse", {
      rule: baseRule({
        kinds: ["word"], cefr: ["A1"], goals: ["备考"],
        picked: [
          { kind: "chunk", itemId: aChunk.id },
          { kind: "pattern", itemId: aPattern.id },
        ],
      }),
    });
    eq("勾选额外计入构成", withPicked.counts.chunk + withPicked.counts.pattern, 2);
    eq("构成三类和=总数",
      withPicked.counts.word + withPicked.counts.chunk + withPicked.counts.pattern,
      withPicked.total);
    const pickedDetail = await env.call("getCourseDetail", {
      courseId: pickedCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
    });
    check("勾选引用类型正确",
      pickedDetail.items.some((i: any) => i.kind === "chunk" && i.itemId === aChunk.id) &&
      pickedDetail.items.some((i: any) => i.kind === "pattern" && i.itemId === aPattern.id));
  }
  const pickedOnly = await env.call("previewBaseCourse", {
    rule: baseRule({
      useFilter: false,
      picked: [{ kind: "word", itemId: String(protect.id) }],
    }),
  });
  eq("只收勾选", pickedOnly.total, 1);
  eq("勾选条目正确", pickedOnly.sample[0].title, "protect");

  // 选择模型（用户截图回归：自己挑句型搜索勾选 3 条，却显示已选
  // 400）：筛选只决定浏览范围，默认只收勾选；整包显式加入才计入，
  // 勾选已在包内不重复计，撤销整包只留勾选。
  {
    const { patterns } = await dataset();
    const threePatterns = patterns.slice(0, 3).map((x) => ({
      kind: "pattern", itemId: x.id,
    }));
    // 只勾 3 条：合计就是 3，符合条件 400 只作浏览明示不计入。
    const pickedThree = await env.call("previewBaseCourse", {
      rule: baseRule({
        useFilter: false, kinds: ["pattern"], picked: threePatterns,
      }),
    });
    eq("勾选3条合计3", pickedThree.total, 3);
    eq("符合条件句型400不计入", pickedThree.filterTotal, patterns.length);
    eq("符合条件构成句型", pickedThree.filterCounts.pattern, patterns.length);
    eq("未整包加入无已在包内", pickedThree.pickedInPack.length, 0);
    const pickedThreeCourse = await env.call("createBaseCourse", {
      name: "勾选三句型", mode: "snapshot", dailyAmount: 12,
      rule: baseRule({
        useFilter: false, kinds: ["pattern"], picked: threePatterns,
      }),
    });
    eq("只勾3生成3条课", pickedThreeCourse.total, 3);
    // 整包加入 400：勾选的 3 条已在包内，不重复计数。
    const packAll = await env.call("previewBaseCourse", {
      rule: baseRule({
        useFilter: true, kinds: ["pattern"], picked: threePatterns,
      }),
    });
    eq("整包加入400", packAll.total, patterns.length);
    eq("整包内勾选不额外计", packAll.pickedExtra, 0);
    eq("勾选已在包内3条", packAll.pickedInPack.length, 3);
    // 整包 + 包外额外勾选：去重后 401。
    const packPlus = await env.call("previewBaseCourse", {
      rule: baseRule({
        useFilter: true, kinds: ["pattern"],
        picked: [...threePatterns, { kind: "word", itemId: String(protect.id) }],
      }),
    });
    eq("整包加额外勾选401", packPlus.total, patterns.length + 1);
    eq("额外勾选1条", packPlus.pickedExtra, 1);
    eq("包内勾选仍3条", packPlus.pickedInPack.length, 3);
    // 撤销整包：回到只收勾选的 4 条。
    const undoPack = await env.call("previewBaseCourse", {
      rule: baseRule({
        useFilter: false, kinds: ["pattern"],
        picked: [...threePatterns, { kind: "word", itemId: String(protect.id) }],
      }),
    });
    eq("撤销整包只留勾选", undoPack.total, 4);
    // 搜索行已在包内标示：带整包规则时句型行标 inPack，换词包则不标。
    const searchInPack = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["pattern"], query: "agree to do" }),
      packRule: baseRule({ useFilter: true, kinds: ["pattern"] }),
    });
    check("搜索行标示已在包内",
      searchInPack.sample.length > 0 &&
      searchInPack.sample.every((i: any) => i.inPack === true));
    const searchNotInPack = await env.call("previewBaseCourse", {
      rule: baseRule({ kinds: ["pattern"], query: "agree to do" }),
      packRule: baseRule({ useFilter: true, kinds: ["word"], cefr: ["A1"] }),
    });
    check("不在整包内不标示",
      searchNotInPack.sample.length > 0 &&
      searchNotInPack.sample.every((i: any) => i.inPack === false));
    // 预设整包不变：整包加入时符合条件 = 合计（无勾选/排除）。
    eq("预设整包符合条件等于合计", preview.filterTotal, preview.total);
  }
  const excludedPreview = await env.call("previewBaseCourse", {
    rule: baseRule({
      query: "protect",
      excluded: [{ kind: "word", itemId: String(protect.id) }],
    }),
  });
  check(
    "排除生效",
    !excludedPreview.sample.some(
      (i: any) => i.kind === "word" && i.itemId === String(protect.id),
    ),
  );

  // 快照课：只建引用、自动分单元、进度不变、之后条件变化不影响。
  await env.call("setWordState", {
    wordId: protect.id, action: "known", localDate: TODAY, context: "manual",
  });
  const snapshot = await env.call("createBaseCourse", {
    name: "中考词汇", rule: zhongkaoRule, mode: "snapshot", dailyAmount: 12,
  });
  eq("快照总数", snapshot.total, expectedZhongkao);
  check("快照自动分单元", snapshot.units > 1);
  const snapDetail = await env.call("getCourseDetail", {
    courseId: snapshot.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("快照详情总数", snapDetail.course.total, expectedZhongkao);
  eq("快照来源", snapDetail.course.sourceKind, "snapshot");
  eq("快照非规则课", snapDetail.course.isRule, false);
  const protectAfter = await env.call("getWord", { wordId: protect.id });
  eq("组课不动全局进度", protectAfter.progress?.familiarity, "known");
  // 再标一个命中词为生词，快照总数不变（清单已固定）。
  const another = words.find(
    (w) => ["A1", "A2", "B1"].includes(w.cefr) &&
      (GOAL_TOPIC_BOOST["备考"] ?? []).includes(w.topic) && w.id !== protect.id,
  ) as (typeof words)[number];
  await env.call("setWordState", {
    wordId: another.id, action: "unknown", localDate: TODAY, context: "manual",
  });
  const snapDetail2 = await env.call("getCourseDetail", {
    courseId: snapshot.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("快照不变", snapDetail2.course.total, expectedZhongkao);

  // 规则课：生词本动态更新，进度口径同内置（引用∩全局进度）。
  const ruleCourse = await env.call("createBaseCourse", {
    name: "我的生词本",
    rule: baseRule({
      kinds: ["word", "chunk", "pattern"], status: "newBook",
    }),
    mode: "rule", dailyAmount: 12,
  });
  eq("规则课生成", ruleCourse.isRule, true);
  const ruleDetail = await env.call("getCourseDetail", {
    courseId: ruleCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("规则课来源", ruleDetail.course.sourceKind, "rule");
  check("规则课摘要明示", String(ruleDetail.course.ruleSummary).includes("生词本"));
  const ruleTotalBefore = ruleDetail.course.total as number;
  check("生词规则课含刚标生词", ruleTotalBefore >= 1);
  const third = words.find(
    (w) => w.id !== protect.id && w.id !== another.id,
  ) as (typeof words)[number];
  await env.call("setWordState", {
    wordId: third.id, action: "unknown", localDate: TODAY, context: "manual",
  });
  const ruleDetail2 = await env.call("getCourseDetail", {
    courseId: ruleCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("规则课动态更新", ruleDetail2.course.total, ruleTotalBefore + 1);
  // 学会后离开生词规则课（动态增减是预期行为）。
  await env.call("setWordState", {
    wordId: third.id, action: "known", localDate: TODAY, context: "manual",
  });
  const ruleDetail3 = await env.call("getCourseDetail", {
    courseId: ruleCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("规则课学会后减一", ruleDetail3.course.total, ruleTotalBefore);

  // 规则课手动增删/追加被拒；转快照后可编辑且总数不变。
  for (const [label, name, args] of [
    ["规则课查词拒绝", "searchCourseCandidates",
      { courseId: ruleCourse.courseId, query: "protect", kind: "all" }],
    ["规则课批量加入拒绝", "addItemsToCourse",
      { courseId: ruleCourse.courseId, items: [{ kind: "word", itemId: String(protect.id) }] }],
    ["规则课删条目拒绝", "removeCourseItem",
      { courseId: ruleCourse.courseId, kind: "word", itemId: String(another.id) }],
  ] as const) {
    let threw = false;
    try { await env.call(name, args as Record<string, unknown>); } catch { threw = true; }
    check(label, threw);
  }
  const frozen = await env.call("freezeRuleCourse", {
    courseId: ruleCourse.courseId,
  });
  eq("转快照总数不变", frozen.total, ruleTotalBefore);
  const frozenDetail = await env.call("getCourseDetail", {
    courseId: ruleCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("转快照后来源", frozenDetail.course.sourceKind, "snapshot");
  eq("转快照后非规则", frozenDetail.course.isRule, false);
  eq("转快照后总数", frozenDetail.course.total, ruleTotalBefore);

  // 错词状态：答错进错误日志后规则预览命中。
  const wrongWord = words.find(
    (w) => w.id !== protect.id && w.id !== another.id && w.id !== third.id,
  ) as (typeof words)[number];
  await env.call("gradeItem", {
    kind: "word", id: String(wrongWord.id), grade: "again", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const wrongPreview = await env.call("previewBaseCourse", {
    rule: baseRule({ status: "wrong", query: wrongWord.word }),
  });
  check(
    "错词筛选命中",
    wrongPreview.sample.some(
      (i: any) => i.kind === "word" && i.itemId === String(wrongWord.id),
    ),
  );

  // 词表匹配：匹配底座只建引用不建自定义；未匹配建一次、复用不重复。
  const decisionsOf = (preview: any) =>
    preview.entries.map((e: any) => ({
      term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
      action: e.status === "duplicate" ? "skip" : e.status === "matched" ? "auto" : "custom",
      ...(e.matchedKind && e.matchedId
        ? { matchKind: e.matchedKind, matchId: e.matchedId }
        : {}),
      itemType: e.itemType, payloadJson: e.payloadJson,
    }));
  const listText = "# Unit 1\nprotect 保护\nearth 地球\nzzqqxxnotaword 不存在的词";
  const listPreview = await env.call("previewCourseImport", {
    text: listText, courseType: "vocabulary",
  });
  const matchedCourse = await env.call("commitCourseImport", {
    name: "外部词表", coverColor: "blue", coverIcon: "book",
    dailyAmount: 5, mode: "quota", unitMode: "headings", unitSize: 20,
    setCurrent: false, active: false, courseType: "vocabulary",
    decisions: decisionsOf(listPreview),
  });
  eq("词表匹配底座2条", matchedCourse.report.matched, 2);
  eq("词表未匹配建自定义1条", matchedCourse.report.createdCustom, 1);
  const matchedDetail = await env.call("getCourseDetail", {
    courseId: matchedCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("词表课来源", matchedDetail.course.sourceKind, "wordlist");
  eq("词表课总数", matchedDetail.course.total, 3);
  const customCountBefore = (await env.db.select().from(schema.customItems)).length;
  const listPreview2 = await env.call("previewCourseImport", {
    text: listText, courseType: "vocabulary",
  });
  const matchedCourse2 = await env.call("commitCourseImport", {
    name: "外部词表二", coverColor: "blue", coverIcon: "book",
    dailyAmount: 5, mode: "quota", unitMode: "headings", unitSize: 20,
    setCurrent: false, active: false, courseType: "vocabulary",
    decisions: decisionsOf(listPreview2),
  });
  eq("词表再导入不新建自定义", matchedCourse2.report.createdCustom, 0);
  eq(
    "自定义条目总数不变",
    (await env.db.select().from(schema.customItems)).length,
    customCountBefore,
  );

  // 词表匹配健壮性：大小写/空格/词性音标尾巴/美英拼写/词形变体/
  // 连字符空格/斜杠备选都归一到底座，预览明示 via，落库只建引用。
  const variantText = [
    "# Unit 1",
    "PROTECT v. 保护",
    "education /ˌedʒuˈkeɪʃn/ n. 教育",
    "color 颜色",
    "meter 计价器",
    "arrivals 到达",
    "delayed 延误的",
    "utilities 水电费",
    "check in 入住登记",
    "pick up 取回",
    "level / elevation 标高",
    "baggage claim 行李提取",
    "protect 保护",
  ].join("\n");
  const variantPreview = await env.call("previewCourseImport", {
    text: variantText, courseType: "vocabulary",
  });
  eq("变体预览匹配底座10条", variantPreview.summary.matchedBase, 10);
  eq("变体预览未匹配1条", variantPreview.summary.unmatched, 1);
  eq("变体预览重复1条", variantPreview.summary.duplicate, 1);
  const viaOf = (term: string) =>
    variantPreview.entries.find((e: any) => e.term === term)?.matchVia;
  eq("color美英拼写归一", viaOf("color"), "spelling");
  eq("arrivals词形归一", viaOf("arrivals"), "inflection");
  eq("check in写法归一", viaOf("check in"), "normalized");
  eq("斜杠备选归一", viaOf("level / elevation"), "alternative");
  const customBeforeVariant = (await env.db.select().from(schema.customItems)).length;
  const variantCourse = await env.call("commitCourseImport", {
    name: "变体词表", coverColor: "blue", coverIcon: "book",
    dailyAmount: 5, mode: "quota", unitMode: "headings", unitSize: 20,
    setCurrent: false, active: false, courseType: "vocabulary",
    decisions: decisionsOf(variantPreview),
  });
  eq("变体落库匹配底座10条", variantCourse.report.matched, 10);
  eq("变体落库只建1个扩展", variantCourse.report.createdCustom, 1);
  eq(
    "变体落库自定义只多1",
    (await env.db.select().from(schema.customItems)).length,
    customBeforeVariant + 1,
  );
  const variantItems = (await env.db.select().from(schema.courseItems))
    .filter((r: any) => r.courseId === variantCourse.courseId);
  check(
    "变体引用全指向底座或唯一扩展",
    variantItems.filter((r: any) => r.kind !== "custom").length === 10 &&
      variantItems.filter((r: any) => r.kind === "custom").length === 1,
  );
  check(
    "底座引用无释义覆盖",
    variantItems.every((r: any) => !r.meaningOverride),
  );
  check(
    "词表释义进课内备注",
    variantItems.some((r: any) => (r.note ?? "").includes("词表释义")),
  );
  const variantDetail = await env.call("getCourseDetail", {
    courseId: variantCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check(
    "详情显示底座释义非词表覆盖",
    variantDetail.items.some(
      (i: any) => i.title === "colour" && i.meaningsZh.includes("颜色") && i.ipaUk.length > 0,
    ),
  );
  // 落库复核：客户端把底座词决策成 custom 也强制转底座引用。
  const rematchCourse = await env.call("commitCourseImport", {
    name: "复核词表", coverColor: "blue", coverIcon: "book",
    dailyAmount: 5, mode: "quota", unitMode: "headings", unitSize: 20,
    setCurrent: false, active: false, courseType: "vocabulary",
    decisions: [
      { term: "environment", meaning: "环境", unitTitle: "U1", action: "custom", itemType: "word" },
      { term: "rules", meaning: "规定", unitTitle: "U1", action: "custom", itemType: "word" },
    ],
  });
  eq("落库复核转底座2条", rematchCourse.report.matched, 2);
  eq("落库复核不建自定义", rematchCourse.report.createdCustom, 0);
  // 追加预览已在课内标记。
  const appendPreview = await env.call("previewCourseImport", {
    text: "environment 环境\nzzqqxx 无",
    courseType: "vocabulary",
    targetCourseId: rematchCourse.courseId,
  });
  eq("追加预览已在课内1条", appendPreview.summary.inCourse, 1);

  // 存量对账：模拟旧逻辑建的重复自定义 + 释义覆盖，修复后改底座、
  // 进度合并，撤销恢复原样，自定义条目不删。
  const legacyCustomId = "custom-legacy-color";
  await env.db.insert(schema.customItems).values({
    id: legacyCustomId, word: "color", meaningsZh: "颜色",
    itemType: "word", sourceCourseId: rematchCourse.courseId,
  });
  await env.db.insert(schema.courseItems).values({
    courseId: rematchCourse.courseId, unitId: null, kind: "custom",
    itemId: legacyCustomId, sortOrder: 99,
  });
  await env.db.insert(schema.customProgress).values({
    customId: legacyCustomId, status: "review", reps: 3,
    correctCount: 3, familiarity: "known", confidence: "midHigh",
    intervalDays: 30,
  });
  const legacyDetail = await env.call("getCourseDetail", {
    courseId: rematchCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("对账计划可匹配1条", legacyDetail.baseRepair.matchable, 1);
  const repair = await env.call("repairCourseBaseRefs", {
    courseId: rematchCourse.courseId,
  });
  eq("对账改回底座1条", repair.repointed, 1);
  eq("对账进度合并1条", repair.progressMerged, 1);
  const colourWord = words.find((w) => w.word === "colour") as (typeof words)[number];
  const colourProgress = (await env.db.select().from(schema.wordProgress))
    .find((r: any) => r.wordId === colourWord.id);
  check(
    "对账后底座进度保留",
    Boolean(colourProgress) && colourProgress.reps >= 3 &&
      colourProgress.familiarity === "known",
  );
  check(
    "对账不删自定义条目",
    (await env.db.select().from(schema.customItems))
      .some((r: any) => r.id === legacyCustomId),
  );
  const undoRepair = await env.call("undoCourseBaseRepair", {
    batchId: repair.batchId,
  });
  check("对账撤销恢复", undoRepair.restored >= 1);
  check(
    "撤销后自定义引用回来",
    (await env.db.select().from(schema.courseItems)).some(
      (r: any) => r.courseId === rematchCourse.courseId && r.kind === "custom" && r.itemId === legacyCustomId,
    ),
  );

  // 旧七型导出兼容：词汇课导出 JSON 再导入走词表匹配同构；
  // 规则课导出带 rule 字段，条目清单可再导入。
  const exported = await env.call("exportCourse", {
    courseId: matchedCourse.courseId,
  });
  const payload = JSON.parse(exported.json);
  eq("导出带来源", payload.sourceKind, "wordlist");
  const rePreview = await env.call("previewCourseImport", {
    text: exported.json, courseType: "vocabulary",
  });
  eq("旧导出再导入条数", rePreview.entries.length, 3);
  const ruleExportCourse = await env.call("createBaseCourse", {
    name: "规则导出课",
    rule: baseRule({ cefr: ["A1"], limit: 5 }),
    mode: "rule", dailyAmount: 5,
  });
  const ruleExported = await env.call("exportCourse", {
    courseId: ruleExportCourse.courseId,
  });
  const rulePayload = JSON.parse(ruleExported.json);
  check("规则课导出带规则", Boolean(rulePayload.rule));
  eq("规则课导出带来源", rulePayload.sourceKind, "rule");

  // 材料课来源标记 + 备份含 rule_json。
  const passagePreview = await env.call("previewCourseImport", {
    text: "# Unit 1\n## A Trip\nAnna took a train to the sea. She walked and felt calm.\n中文：安娜坐火车去海边。她散步，感到平静。",
    courseType: "passage",
  });
  const passageCourse = await env.call("commitCourseImport", {
    name: "我的短文", coverColor: "blue", coverIcon: "book",
    dailyAmount: 2, mode: "quota", unitMode: "headings", unitSize: 20,
    setCurrent: false, active: false, courseType: "passage",
    decisions: decisionsOf(passagePreview),
  });
  const passageDetail = await env.call("getCourseDetail", {
    courseId: passageCourse.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("材料课来源", passageDetail.course.sourceKind, "material");
  const backup = await env.call("exportProgressData", { localDate: TODAY });
  check("备份含 ruleJson", backup.json.includes("ruleJson"));
  check("备份含 sourceKind", backup.json.includes("sourceKind"));
}

// ---------- 批1：P0 账本与泄漏 ----------
group("批1 撤销账本与答错回流");
{
  const env = makeEnv();
  const w = W(300);
  const g = await env.call("gradeItem", {
    kind: "word", id: String(w.id), grade: "hard", mode: "course",
    mistakes: ["spell"], sentence: `I use ${w.word} every day.`,
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("评分产生错误行", (await env.db.select().from(schema.errorLog)).length, 1);
  check("造句点亮主动", (await env.db.select().from(schema.activeMarks)).length >= 1);
  eq("造句已保存", (await env.db.select().from(schema.userSentences)).length, 1);
  await env.call("undoGrade", { logId: g.logId });
  eq("撤销回滚进度", (await env.db.select().from(schema.wordProgress)).length, 0);
  eq("撤销回滚错误日志", (await env.db.select().from(schema.errorLog)).length, 0);
  eq("撤销回滚主动标记", (await env.db.select().from(schema.activeMarks)).length, 0);
  eq("撤销回滚造句", (await env.db.select().from(schema.userSentences)).length, 0);

  // 非最新评分不可撤销
  const w2 = W(301);
  const g1 = await env.call("gradeItem", {
    kind: "word", id: String(w2.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  await env.call("gradeItem", {
    kind: "word", id: String(w2.id), grade: "hard", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  let threw = false;
  try { await env.call("undoGrade", { logId: g1.logId }); } catch { threw = true; }
  check("非最新评分撤销被拒", threw);
  eq("被拒后进度不变", (await env.db.select().from(schema.wordProgress))[0].confidence, "midLow");

  // kind 白名单：knowledge 日志不可撤销、不误伤词块进度
  await env.db.insert(schema.reviewLog).values({
    kind: "knowledge", itemId: "a01", mode: "reading", grade: "hard",
    correct: 0, prevStateJson: "{}", localDate: TODAY,
  });
  const kLog = (await env.db.select().from(schema.reviewLog)).at(-1);
  threw = false;
  try { await env.call("undoGrade", { logId: kLog.id }); } catch { threw = true; }
  check("knowledge 日志撤销被拒", threw);
  eq("词块进度未被误伤", (await env.db.select().from(schema.chunkProgress)).length, 0);
}
{
  // 到期口径统一计入 custom：今日/统计/课程/日历/队列一致
  const env = makeEnv();
  const course = await env.call("commitCourseImport", {
    name: "到期口径课", dailyAmount: 5, mode: "quota", unitMode: "none",
    setCurrent: false, active: true,
    decisions: [{ term: "zzduecustom", meaning: "到期自定义", unitTitle: "", action: "custom" }],
  });
  const item = (await env.db.select().from(schema.customItems))[0];
  await env.db.insert(schema.customProgress).values({
    customId: item.id, status: "review", reps: 1, familiarity: "new",
    confidence: "midLow", dueAt: new Date("2026-12-20T00:00:00Z"), scheduleVersion: 1,
  });
  const home = await env.call("getHome", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("今日 dueCustom=1", home.dueCustom, 1);
  eq("forecast30 首日含 custom", home.forecast30[0].custom, 1);
  const stats = await env.call("getStats", { localDate: TODAY, tzOffsetMinutes: TZ });
  check("统计 forecast7 首日含 custom", stats.forecast7[0].due >= 1);
  const list = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  eq("课程 due 含 custom", list.courses.find((c: any) => c.id === course.courseId).due, 1);
  const today = await env.call("getCourseToday", {
    courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("课程今日 due 含 custom", today.due, 1);
  const day = await env.call("getDueDay", {
    date: TODAY, courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("日历 counts.custom=1", day.counts.custom, 1);
  const queue = await env.call("getCourseQueue", {
    courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("队列 dueInCourse 含 custom", queue.dueInCourse, 1);
}
{
  // 阅读主旨答错入错误日志、不置 mastered；重复提交防重复
  const env = makeEnv();
  await env.db.insert(schema.customItems).values({
    id: "passage-article-a01-morning-market", word: "清晨的市场",
    itemType: "passage", taskType: "passage", skillChain: "reading",
  });
  const wrong = await env.call("completeReading", {
    articleId: "a01-morning-market", mode: "extensive", minutes: 4,
    gistChoice: 1, localDate: TODAY,
  });
  eq("主旨答错判定", wrong.gistCorrect, false);
  const errs = await env.db.select().from(schema.errorLog);
  eq("主旨答错入错误日志", errs.length, 1);
  const prog = (await env.db.select().from(schema.customProgress))
    .find((p: any) => p.customId === "passage-article-a01-morning-market");
  check("答错不置 mastered", !prog || prog.status !== "mastered");
  const dup = await env.call("completeReading", {
    articleId: "a01-morning-market", mode: "extensive", minutes: 9,
    gistChoice: 1, localDate: TODAY,
  });
  eq("相同提交判重复", dup.duplicate, true);
  eq("重复不新增阅读记录", (await env.db.select().from(schema.readingRecords)).length, 1);
  eq("重复不新增错误行", (await env.db.select().from(schema.errorLog)).length, 1);
  const again = await env.call("completeReading", {
    articleId: "a01-morning-market", mode: "extensive", minutes: 4,
    gistChoice: 0, retell: { topic: "市场", key: "", example: "", conclusion: "" },
    localDate: TODAY,
  });
  eq("不同提交非重复", again.duplicate, false);
  eq("答对后 mastered", (await env.db.select().from(schema.customProgress))
    .find((p: any) => p.customId === "passage-article-a01-morning-market").status, "mastered");
}
{
  // 诊断/词块诊断答错入错误日志（完整提交：每层≥10/词块≥15）
  const env = makeEnv();
  const { diagnosticWordIds, diagnosticChunkIds, chunks } = await dataset();
  await env.call("submitDiagnostic", {
    answers: diagnosticWordIds.map((wordId: number, i: number) => ({
      wordId, rating: "会", correct: i !== 0,
    })),
    markKnown: false, localDate: TODAY,
  });
  let errs = await env.db.select().from(schema.errorLog);
  eq("诊断答错入错误日志", errs.filter((e: any) => e.sourceMode === "diagnostic").length, 1);
  await env.call("submitChunkDiagnostic", {
    answers: diagnosticChunkIds.map((chunkId: string, i: number) => ({
      chunkId, can: i !== 0,
    })),
    localDate: TODAY,
  });
  errs = await env.db.select().from(schema.errorLog);
  eq("词块诊断答错入错误日志", errs.filter((e: any) => e.kind === "chunk").length, 1);
}

// ---------- 批2：口径与流程 ----------
group("批2 今日配额与周复盘口径");
{
  // 今日新词扣今日已学：学满每日量后队列不再给新词
  const env = makeEnv();
  const terms = [W(320), W(321), W(322), W(323)];
  const course = await env.call("commitCourseImport", {
    name: "配额课", dailyAmount: 2, mode: "quota", unitMode: "none",
    setCurrent: false, active: true,
    decisions: terms.map((t) => ({ term: t.word, meaning: "", unitTitle: "", action: "auto" })),
  });
  let queue = await env.call("getCourseQueue", {
    courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("首组新词=每日量", queue.items.length, 2);
  for (const t of terms.slice(0, 2)) {
    await env.call("gradeItem", {
      kind: "word", id: String(t.id), grade: "good", mode: "course",
      localDate: TODAY, tzOffsetMinutes: TZ,
    });
  }
  queue = await env.call("getCourseQueue", {
    courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("今日已学满后无新词", queue.items.length, 0);
  eq("队列报今日已学新词", queue.todayNewLearned, 2);
  eq("队列剩余新词 0", queue.remainingNew, 0);
  const today = await env.call("getCourseToday", {
    courseId: course.courseId, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("今日行新词 0", today.todayNew, 0);
  eq("今日任务 0", today.taskTotal, 0);
  check("任务 0 明示原因", typeof today.emptyReason === "string" && today.emptyReason.length > 0);
}
{
  // 周复盘：模糊不计答对、单列
  const env = makeEnv();
  const seed = (grade: string, itemId: string) =>
    env.db.insert(schema.reviewLog).values({
      kind: "word", itemId, mode: "course", grade,
      correct: grade === "again" ? 0 : 1, eventType: "check", localDate: TODAY,
    });
  await seed("good", "1"); await seed("easy", "2");
  await seed("hard", "3"); await seed("again", "4");
  const center = await env.call("getReviewCenter", { localDate: TODAY });
  eq("周复盘模糊单列计数", center.week.hardCount, 1);
  check("周复盘正确率不含模糊", center.week.accuracy === 50, `实际 ${center.week.accuracy}`);
}
{
  // 规则课错词只认未解决错误
  const env = makeEnv();
  const w = W(330);
  await env.call("gradeItem", {
    kind: "word", id: String(w.id), grade: "hard", mode: "course",
    mistakes: ["spell"], localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const rule = {
    version: 1, useFilter: true, kinds: ["word"], cefr: [], topics: [],
    categories: [], goals: [], minValue: 0, status: "wrong", query: "",
    picked: [], excluded: [], unitSize: 20, limit: 0,
  };
  const preview1 = await env.call("previewBaseCourse", { rule });
  check("未解决错词进规则课", preview1.total >= 1);
  await env.db.update(schema.errorLog).set({ resolved: 1 });
  const preview2 = await env.call("previewBaseCourse", { rule });
  eq("已解决错词出规则课", preview2.total, 0);
}

// ---------- 批3：连接处治理 ----------
group("批3 会话失效与治理清理");
{
  const env = makeEnv();
  const course = await env.call("createCustomCourse", { name: "会话课", active: false });
  await env.call("saveSessionState", {
    key: `five-course-${course.courseId}-course-v2`,
    stateJson: JSON.stringify({ entries: [], index: 0 }),
  });
  await env.call("saveSessionState", { key: "unrelated-key", stateJson: "{}" });
  await env.call("deleteCourse", { courseId: course.courseId });
  const gone = await env.call("getSessionState", {
    key: `five-course-${course.courseId}-course-v2`,
  });
  eq("删课清对应会话", gone.stateJson, null);
  const kept = await env.call("getSessionState", { key: "unrelated-key" });
  check("无关会话保留", kept.stateJson !== null);
  // 同名新建清墓碑
  check("删课写墓碑", (await env.db.select().from(schema.deletionTombstones)).length >= 1);
  await env.call("createCustomCourse", { name: "会话课", active: false });
  eq("同名新建清墓碑",
    (await env.db.select().from(schema.deletionTombstones))
      .filter((t: any) => t.courseName === "会话课").length, 0);
}
{
  // 恢复校验：会话条目已不在课内则过滤
  const env = makeEnv();
  const wIn = W(340); const wOut = W(341);
  const course = await env.call("commitCourseImport", {
    name: "恢复校验课", dailyAmount: 5, mode: "quota", unitMode: "none",
    setCurrent: false, active: false,
    decisions: [{ term: wIn.word, meaning: "", unitTitle: "", action: "auto" }],
  });
  await env.call("saveSessionState", {
    key: `five-course-${course.courseId}-course-v2`,
    stateJson: JSON.stringify({
      entries: [
        { item: { kind: "word", id: String(wOut.id) }, flow: {} },
        { item: { kind: "word", id: String(wIn.id) }, flow: {} },
      ],
      index: 0, viewingIndex: null,
    }),
  });
  const restored = await env.call("getSessionState", {
    key: `five-course-${course.courseId}-course-v2`,
  });
  const parsed = JSON.parse(restored.stateJson);
  eq("已删条目被过滤", parsed.entries.length, 1);
  eq("保留课内条目", parsed.entries[0].item.id, String(wIn.id));
}
{
  // 治理预览 + 清理 + 撤销；引用中条目永不算孤儿
  const env = makeEnv();
  const course = await env.call("commitCourseImport", {
    name: "治理课", dailyAmount: 5, mode: "quota", unitMode: "none",
    setCurrent: false, active: false,
    decisions: [{ term: "zzkeptcustom", meaning: "保留", unitTitle: "", action: "custom" }],
  });
  void course;
  await env.db.insert(schema.customItems).values({
    id: "orphan-1", word: "zzorphan", meaningsZh: "孤儿",
  });
  await env.db.insert(schema.customProgress).values({
    customId: "orphan-1", status: "review", reps: 2, familiarity: "new",
  });
  await env.db.insert(schema.customItems).values({
    id: "orphan-2", word: "zzorphan2", meaningsZh: "无进度孤儿",
  });
  await env.db.insert(schema.importBatches).values({
    id: "batch-dead", courseId: "course-gone", summaryJson: "{}",
    createdCustomIdsJson: "[]", undone: 0,
  });
  const preview = await env.call("getGovernancePreview", { localDate: TODAY });
  eq("预览孤儿 2", preview.orphanItems.count, 2);
  eq("预览孤儿带进度 1", preview.orphanItems.withProgress, 1);
  eq("预览孤儿可删 1", preview.orphanItems.deletable, 1);
  eq("预览孤儿保留 1", preview.orphanItems.retained, 1);
  eq("预览已删批次 1", preview.deletedBatches.count, 1);
  const cleaned = await env.call("applyGovernanceCleanup", {
    localDate: TODAY, categories: ["orphans", "deletedBatches"],
  });
  eq("清理无进度孤儿 1", cleaned.orphans, 1);
  eq("保留有进度孤儿 1", cleaned.orphansRetained, 1);
  eq("清理批次 1", cleaned.deletedBatches, 1);
  check("引用中条目保留",
    (await env.db.select().from(schema.customItems)).some((i: any) => i.word === "zzkeptcustom"));
  check("无进度孤儿已删",
    !(await env.db.select().from(schema.customItems)).some((i: any) => i.id === "orphan-2"));
  const keptOrphan = (await env.db.select().from(schema.customItems))
    .find((i: any) => i.id === "orphan-1");
  check("有进度孤儿保留并标注来源",
    Boolean(keptOrphan) && keptOrphan.meaningsZh.startsWith("【保留条目"));
  await env.call("undoRestore", { snapshotId: cleaned.snapshotId });
  check("撤销恢复无进度孤儿",
    (await env.db.select().from(schema.customItems)).some((i: any) => i.id === "orphan-2"));
  check("撤销恢复批次",
    (await env.db.select().from(schema.importBatches)).some((b: any) => b.id === "batch-dead"));
}
{
  // course_items 唯一约束 + 重复添加不崩
  const env = makeEnv();
  const idx = env.sqlite
    .query("SELECT name FROM sqlite_master WHERE type='index' AND name='course_items_course_kind_item_unique'")
    .all();
  eq("唯一索引存在", idx.length, 1);
  const w = W(350);
  const course = await env.call("createCustomCourse", {
    name: "唯一课", active: false, item: { kind: "word", itemId: String(w.id) },
  });
  await env.db.insert(schema.courseItems).values({
    courseId: course.courseId, kind: "word", itemId: String(w.id), sortOrder: 9,
  }).onConflictDoNothing();
  eq("重复引用不新增",
    (await env.db.select().from(schema.courseItems))
      .filter((r: any) => r.courseId === course.courseId).length, 1);
}
{
  // 导入全 skip 不建空课
  const env = makeEnv();
  let threw = false;
  try {
    await env.call("commitCourseImport", {
      name: "全跳过课", dailyAmount: 5, mode: "quota", unitMode: "none",
      setCurrent: false, active: false,
      decisions: [{ term: "zzskipme", meaning: "", unitTitle: "", action: "skip" }],
    });
  } catch { threw = true; }
  check("全 skip 导入被拒", threw);
  eq("全 skip 不建课", (await env.db.select().from(schema.courses)).length, 0);
}
{
  // 旧备份不绕墓碑 + 自增键自然键重映射
  const envA = makeEnv();
  const course = await envA.call("commitCourseImport", {
    name: "墓碑课", dailyAmount: 5, mode: "quota", unitMode: "none",
    setCurrent: false, active: false,
    decisions: [{ term: W(360).word, meaning: "", unitTitle: "", action: "auto" }],
  });
  void course;
  const exported = await envA.call("exportProgressData", { localDate: TODAY });
  const envB = makeEnv();
  const c2 = await envB.call("createCustomCourse", { name: "墓碑课", active: false });
  await envB.call("deleteCourse", { courseId: c2.courseId });
  await envB.call("restoreBackup", {
    json: exported.json, strategy: "skip", localDate: TODAY,
  });
  eq("旧备份不复活已删课",
    (await envB.db.select().from(schema.courses))
      .filter((c: any) => c.name === "墓碑课").length, 0);
}
// ---------- 已移除功能门禁 ----------
group("已移除功能门禁");
{
  const removedPage = ["Voice", "Translate"].join("");
  const removedEngine = ["translate", "-engine"].join("");
  const removedBrand = ["Vox", "Nexus"].join("");
  const removedApi = ["Trans", "lator"].join("");
  check("已移除页面文件不存在", !existsSync(join(ROOT, "client/src", `${removedPage}.tsx`)));
  check("已移除引擎文件不存在", !existsSync(join(ROOT, "client/src", `${removedEngine}.ts`)));
  const appText = readFileSync(join(ROOT, "client/src/App.tsx"), "utf8");
  const areasText = readFileSync(join(ROOT, "client/src/CourseAreas.tsx"), "utf8");
  const actionsText = readFileSync(join(ROOT, "server/src/actions.ts"), "utf8");
  check("今日与课程练习无已移除入口",
    !appText.includes(removedPage) && !areasText.includes(removedPage)
    && !appText.includes(removedBrand) && !areasText.includes(removedBrand));
  check("服务端无已移除动作与引擎残留",
    !actionsText.includes(["save", "Translated", "Sentence"].join(""))
    && !actionsText.includes(["match", "Sentence", "Words"].join(""))
    && !actionsText.includes(removedBrand) && !actionsText.includes(removedApi));
  const skillFlow = readFileSync(join(ROOT, "client/src/SkillFlow.tsx"), "utf8");
  const speech = readFileSync(join(ROOT, "client/src/speech.tsx"), "utf8");
  check("口语识别保留", skillFlow.includes("SpeechRecognition"));
  check("单词与句子朗读保留", speech.includes("export function speakWord") && speech.includes("export function speakSentence"));

  // 空壳清理迁移：同名空课删除，已有句子的同名课保留为普通课程。
  const migration = readFileSync(
    join(ROOT, "drizzle/0028_remove_empty_voice_translation_course_shell.sql"), "utf8");
  const shellName = migration.match(/name = '([^']+)'/)?.[1] ?? "";
  const sqlite = new Database(":memory:");
  applyMigrations(sqlite, "0027_course_items_unique_reference.sql");
  sqlite.exec(`
    INSERT INTO courses (id, name, type, course_type, created_at, updated_at) VALUES
      ('shell-empty', '${shellName}', 'custom', 'sentence', 0, 0),
      ('shell-kept', '${shellName}', 'custom', 'sentence', 0, 0);
    INSERT INTO course_units (id, course_id, title) VALUES
      ('shell-empty-unit', 'shell-empty', '空单元'),
      ('shell-kept-unit', 'shell-kept', '保留单元');
    INSERT INTO course_items (course_id, unit_id, kind, item_id)
      VALUES ('shell-kept', 'shell-kept-unit', 'custom', 'kept-item');
    INSERT INTO settings (id, current_course_id, updated_at) VALUES (1, 'shell-empty', 0);
  `);
  for (const stmt of migration.split("--> statement-breakpoint")) {
    if (stmt.trim()) sqlite.exec(stmt);
  }
  const remaining = sqlite.query("SELECT id FROM courses ORDER BY id").all() as { id: string }[];
  eq("空壳课删除且有内容课保留", remaining.map((r) => r.id).join(","), "shell-kept");
  const units = sqlite.query("SELECT id FROM course_units ORDER BY id").all() as { id: string }[];
  eq("空壳单元删除且保留单元不动", units.map((r) => r.id).join(","), "shell-kept-unit");
  const current = sqlite.query("SELECT current_course_id AS id FROM settings WHERE id = 1").get() as { id: string | null };
  eq("当前课指向空壳时清空", current.id, null);
  sqlite.close();
}

{
  // 静态门禁：泄漏遮盖与会话键含范围
  const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
  const five = read("client/src/FiveStep.tsx");
  check("五步回看学读步遮盖", /learn/.test(five) && /read/.test(five) && five.includes("previous"));
  const review = read("client/src/ReviewCenter.tsx");
  check("错误重做详解作答后才现", review.includes("revealed"));
  const practice = read("client/src/Practice.tsx");
  check("纯听 aria 去词形", practice.includes("标记当前条目不熟"));
  check("对对碰会话键含范围", practice.includes("practice-match-"));
  check("听写会话键含范围", practice.includes("practice-dictation-"));
  check("随身听会话键含范围", practice.includes("practice-listen-"));
  const reading = read("client/src/Reading.tsx");
  check("阅读会话按篇保存", reading.includes("reading-${articleId}") || reading.includes("reading-"));
  const quiz = read("client/src/Quiz.tsx");
  check("冲刺计时入快照", quiz.includes("remainSec"));
  const app = read("client/src/App.tsx");
  check("今日行明示多在学口径", app.includes("今日行只算本课"));
  check("到期分批明示", app.includes("分 {dueBatches} 组") || app.includes("dueBatches"));
  const me = read("client/src/Me.tsx");
  check("治理清理 UI 先预览", me.includes("预览清理清单"));
}
{
  // 美式音标门禁（CMU 交叉校验）：符号白名单、重音合法、审计报告
  // 哈希与当前 ipaUs 一致、覆盖/归一一致不低于审计基线。
  group("美式音标与 TTS 选音");
  const { words: allWords, chunks: allChunks } = await dataset();
  const whitelist = new Set(
    " ./;abdefhijklmnoprstuvwzæðŋɑɔəɚɜɝɡɪʃʊʌʒˈˌː̬θ".split(""),
  );
  const ipaProblems: string[] = [];
  for (const item of [
    ...allWords.map((w) => ({ key: w.word, ipaUs: w.ipaUs })),
    ...allChunks.map((c) => ({ key: c.id, ipaUs: c.ipaUs })),
  ]) {
    if (!item.ipaUs.trim()) ipaProblems.push(`${item.key}: ipaUs 为空`);
    for (const ch of item.ipaUs) {
      if (!whitelist.has(ch)) ipaProblems.push(`${item.key}: 白名单外符号 ${ch}`);
    }
    if (/ɒ|əʊ/.test(item.ipaUs)) ipaProblems.push(`${item.key}: 英式符号泄漏`);
    if (/(?<![aeɔ])ɪər/.test(item.ipaUs) || /(?<![aɪɔ])eər/.test(item.ipaUs)) {
      ipaProblems.push(`${item.key}: ɪər/eər 记音`);
    }
    for (const variant of item.ipaUs.split(";")) {
      if (/[ˈˌ]\s*$/.test(variant) || /[ˈˌ][ˈˌ]/.test(variant)) {
        ipaProblems.push(`${item.key}: 重音符号非法`);
      }
    }
  }
  check("ipaUs 非空/符号白名单/重音合法", ipaProblems.length === 0, ipaProblems.slice(0, 5).join("; "));
  const reportPath = join(ROOT, "scripts/us-ipa-audit-report.json");
  check("CMU 审计报告存在", existsSync(reportPath));
  if (existsSync(reportPath)) {
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256")
      .update(
        [
          ...allWords.map((w) => `${w.word}\t${w.ipaUs}`),
          ...allChunks.map((c) => `${c.id}\t${c.ipaUs}`),
        ].join("\n"),
      )
      .digest("hex");
    check("审计报告哈希与当前 ipaUs 一致（改音标须重跑 audit-us-ipa）", report.ipaHash === hash);
    check("CMU 覆盖不低于基线 10639", report.words.covered >= 10639, String(report.words.covered));
    check("归一完全一致不低于基线 8428", report.words.exact >= 8428, String(report.words.exact));
    check("归一一致率（含等价）≥99%", report.words.consistencyRate >= 0.99, String(report.words.consistencyRate));
    check(
      "实质候选全部人工复核",
      report.substantiveCandidates.every(
        (s: { disposition: string }) => s.disposition !== "未复核",
      ),
    );
    check("审计符号/校正表零错误", report.symbolErrors.length === 0 && report.correctionErrors.length === 0);
    check("校正表含真错误与变体补齐", report.corrections.byCategory["true-error"] >= 1 && report.corrections.byCategory.variant >= 1);
  }
  const speech = readFileSync(join(ROOT, "client/src/speech.tsx"), "utf8");
  check("TTS 处理 voiceschanged 异步加载", speech.includes("voiceschanged") && speech.includes("ensureVoices"));
  check("TTS 优先自然/神经网络声音", /natural\|neural/.test(speech) && speech.includes("google us english"));
  check("单词引用式语速 0.88", speech.includes("WORD_SPEAK_RATE = 0.88"));
  check("句子自然语速 0.97", speech.includes("SENTENCE_SPEAK_RATE = 0.97"));
  check("单词音频包接口含多音变体", speech.includes("WordAudioPack") && speech.includes("registerWordAudioPack") && speech.includes("variant"));
  check("预留音标母带接口且不合成单音标", speech.includes("PhonemeAudioPack") && speech.includes("speakPhoneme") && speech.includes("绝不用 TTS 合成单音标"));
  check("不接入需密钥云 TTS、不宣称缓存音频", !/azure/i.test(speech) && !speech.includes("缓存音频"));
  check("无口音声音明示降级", speech.includes("degraded") && speech.includes("不默默用英音冒充美音"));
  const meSource = readFileSync(join(ROOT, "client/src/Me.tsx"), "utf8");
  check("设置显示实际声音与单词/句子是否同一声音", meSource.includes("当前实际声音") && meSource.includes("同一声音"));
  check("设置按三层明示母带/单词包/整句状态", meSource.includes("音标母带：未安装") && meSource.includes("句子层：整句与例句用系统 TTS") && meSource.includes("WORD_AUDIO_PACK_NAME"));
  check("数据来源含 CMU 署名与版权", meSource.includes("CMU Pronouncing Dictionary") && meSource.includes("Copyright (C) 1993-2015 Carnegie Mellon University"));
  check("数据来源含 Kokoro 署名与 Apache-2.0", meSource.includes("Kokoro-82M") && meSource.includes("Apache License 2.0"));
  check("音频包下载/删除入口与降级明示", meSource.includes("下载美音单词音频包") && meSource.includes("删除美音单词音频包") && meSource.includes("未下载：美音单词与词块用设备系统声音"));
  check("慢速为同一录音保音高变速", speech.includes("playbackRate") && speech.includes("preservesPitch") && meSource.includes("保音高变速"));
  check("包内无词回退 TTS", speech.includes("tryPlayPackAudio") && speech.includes("speakTts"));
  // 美音音频包门禁：manifest 完整性（11000 词+变体+1100 词块）、
  // 分片/条目哈希、时长合法、条目 IPA 与数据集校正后 ipaUs 一致。
  {
    const { createHash } = await import("node:crypto");
    const packDir = join(ROOT, "client/src/assets/audio-us");
    const manifestPath = join(packDir, "manifest.bin");
    check("音频包 manifest 存在", existsSync(manifestPath));
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      const expectedVariants = allWords.reduce(
        (n: number, w: { ipaUs: string }) =>
          n + Math.max(0, w.ipaUs.split(";").filter((v: string) => v.trim()).length - 1),
        0,
      );
      check("音频包 id/版本/声线/格式", manifest.id === "kokoro-af-heart-us-v1" && manifest.version === 2 && manifest.voice === "af_heart" && manifest.format === "opus" && manifest.bitrateKbps === 24 && manifest.model === "kokoro-v1.0.fp16.onnx");
      check("音频包条目数齐全", manifest.counts.words === 11000 && manifest.counts.chunks === 1100 && manifest.counts.variants === expectedVariants && manifest.counts.entries === 11000 + expectedVariants + 1100 && manifest.entries.length === manifest.counts.entries,
        JSON.stringify(manifest.counts));
      const shardBufs: Buffer[] = [];
      let shardOk = true;
      for (const shard of manifest.shards) {
        const buf = readFileSync(join(packDir, shard.file));
        shardBufs.push(buf);
        if (buf.length !== shard.bytes) shardOk = false;
        if (createHash("sha256").update(buf).digest("hex") !== shard.sha256) shardOk = false;
        if (buf.subarray(0, 4).toString("latin1") !== "OggS") shardOk = false;
      }
      check("音频包分片大小/哈希/Ogg 头合法", shardOk && manifest.totalBytes === shardBufs.reduce((n, b) => n + b.length, 0));
      // 期望条目：词 id+变体、词块 id，IPA 逐字对数据集
      const expected = new Map<string, string>();
      for (const w of allWords) {
        w.ipaUs.split(";").map((v: string) => v.trim()).filter(Boolean)
          .forEach((ipa: string, vi: number) => expected.set(`word:${w.id}:${vi}`, ipa));
      }
      for (const c of allChunks) expected.set(`chunk:${c.id}:0`, c.ipaUs.trim());
      let entryProblems = 0;
      const seen = new Set<string>();
      for (const e of manifest.entries) {
        const [key, kind, id, variant, shard, offset, length, durationMs, ipa] = e;
        const mapKey = `${kind}:${id}:${variant}`;
        seen.add(mapKey);
        if (expected.get(mapKey) !== ipa) entryProblems += 1;
        if (!key || length < 300 || offset < 0) entryProblems += 1;
        const buf = shardBufs[shard];
        if (!buf || offset + length > buf.length) { entryProblems += 1; continue; }
        const slice = buf.subarray(offset, offset + length);
        if (slice.subarray(0, 4).toString("latin1") !== "OggS") entryProblems += 1;
        if (createHash("sha256").update(slice).digest("hex").slice(0, 16) !== e[11]) entryProblems += 1;
        const durOk = kind === "word" ? durationMs >= 180 && durationMs <= 2800 : durationMs >= 300 && durationMs <= 6600;
        if (!durOk) entryProblems += 1;
      }
      check("音频包条目 IPA/偏移/哈希/时长合法且无缺漏", entryProblems === 0 && seen.size === expected.size,
        `problems=${entryProblems} seen=${seen.size} expected=${expected.size}`);
      const reportPath2 = join(ROOT, "scripts/word-audio-report.json");
      check("音频包生成报告存在", existsSync(reportPath2));
      if (existsSync(reportPath2)) {
        const audioReport = JSON.parse(readFileSync(reportPath2, "utf8"));
        check("音频包音素直喂率与回退清单登记", audioReport.phonemeRate >= 0.98 && Array.isArray(audioReport.fallbacks) && audioReport.counts.entries === manifest.counts.entries,
          `rate=${audioReport.phonemeRate}`);
      }
      const packSource = readFileSync(join(ROOT, "client/src/word-audio-pack.ts"), "utf8");
      check("音频包按需下载存本机且可删除", packSource.includes("downloadWordAudioPack") && packSource.includes("deleteWordAudioPack") && packSource.includes("opusSupported"));
      const storageSource = readFileSync(join(ROOT, "client/src/word-audio-storage.ts"), "utf8");
      check("音频包存储三级降级探测（IndexedDB→Cache→在线）", storageSource.includes("indexedDB") && storageSource.includes("caches") && storageSource.includes('"online"') && storageSource.includes("probeWritable"));
      check("音频包在线播放走 Range 切片且写入失败降级", packSource.includes("Range") && packSource.includes("bytes=") && packSource.includes("StorageWriteError") && packSource.includes("userFacingPackMessage"));
      check("音频包不外泄浏览器原始报错", !packSource.includes(".message") && !meSource.includes("IDBFactory"));
      check("无持久化界面如实标注在线播放与停用", meSource.includes("启用音频包（在线播放）") && meSource.includes("当前环境不支持本地存储") && meSource.includes("停用音频包") && meSource.includes("重复播放走浏览器缓存"));
      check("音频包不进 JS bundle（仅 URL 导入）", readFileSync(join(ROOT, "client/src/word-audio-assets.ts"), "utf8").includes("manifest.bin"));
    }
  }
  // 存储降级模拟（真机沙箱拒绝 IndexedDB 的回归）：注入假环境，
  // 验证探测/启用/读写/删除路径不崩且走对降级层。
  {
    const deniedIdb = {
      open: () => {
        throw new DOMException(
          "Failed to execute 'open' on 'IDBFactory': access to the Indexed Database API is denied in this context.",
          "SecurityError",
        );
      },
    };
    const asyncDeniedIdb = {
      open: () => {
        const req: Record<string, unknown> = {
          result: null,
          error: new DOMException("denied", "SecurityError"),
          onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null,
        };
        queueMicrotask(() => (req.onerror as (() => void) | null)?.());
        return req;
      },
    };
    const deniedCaches = {
      open: async () => { throw new DOMException("denied", "SecurityError"); },
      delete: async () => false,
    };
    const fakeCaches = () => {
      const stores = new Map<string, Map<string, Blob>>();
      return {
        open: async (name: string) => {
          if (!stores.has(name)) stores.set(name, new Map());
          const entries = stores.get(name)!;
          return {
            match: async (key: string) => {
              const blob = entries.get(key);
              return blob ? new Response(blob) : undefined;
            },
            put: async (key: string, res: Response) => {
              entries.set(key, await res.blob());
            },
            delete: async (key: string) => entries.delete(key),
            keys: async () => [...entries.keys()].map((url) => ({ url })),
          };
        },
        delete: async (name: string) => stores.delete(name),
      };
    };
    const fakeIdb = () => {
      const data = new Map<string, unknown>();
      const makeReq = (result: unknown) => {
        const req: Record<string, unknown> = {
          result, error: null, onsuccess: null, onerror: null,
        };
        queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
        return req;
      };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        close: () => undefined,
        transaction: () => {
          const tx: Record<string, unknown> = {
            error: null, oncomplete: null, onerror: null, onabort: null,
            objectStore: () => ({
              get: (key: string) => makeReq(data.get(key) ?? null),
              put: (value: unknown, key: string) => {
                data.set(key, value);
                queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
              },
              delete: (key: string) => {
                data.delete(key);
                queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
              },
              getAllKeys: () => makeReq([...data.keys()]),
              clear: () => {
                data.clear();
                queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
              },
            }),
          };
          return tx;
        },
      };
      return {
        open: () => {
          const req: Record<string, unknown> = {
            result: db, error: null,
            onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null,
          };
          queueMicrotask(() => {
            (req.onupgradeneeded as (() => void) | null)?.();
            (req.onsuccess as (() => void) | null)?.();
          });
          return req;
        },
      };
    };
    const asEnv = (env: Record<string, unknown>) =>
      env as Parameters<typeof openPackStore>[0];

    // IndexedDB 可用：优先本机持久层，读写/列键/清除往返正常
    const idbStore = await openPackStore(asEnv({ indexedDB: fakeIdb(), caches: fakeCaches() }));
    check("存储探测 IndexedDB 可用走持久层", idbStore.mode === "indexeddb" && idbStore.persistent);
    await idbStore.put("shard:x", new Blob(["abc"]));
    const idbBack = await idbStore.get("shard:x");
    check("IndexedDB 层分片往返", idbBack instanceof Blob && idbBack.size === 3);
    check("IndexedDB 层列键", (await idbStore.keys()).includes("shard:x"));
    await idbStore.clear();
    check("IndexedDB 层清除", (await idbStore.keys()).length === 0);

    // IndexedDB 同步抛 SecurityError（真机报错形态）→ Cache Storage
    const cacheStore = await openPackStore(asEnv({ indexedDB: deniedIdb, caches: fakeCaches() }));
    check("IndexedDB 被拒降级 Cache Storage", cacheStore.mode === "cache" && cacheStore.persistent);
    await cacheStore.put("shard:y", new Blob(["abcd"]));
    const cacheBack = await cacheStore.get("shard:y");
    check("Cache 层分片往返", cacheBack instanceof Blob && cacheBack.size === 4);
    check("Cache 层列键还原", (await cacheStore.keys()).includes("shard:y"));
    await cacheStore.delete("shard:y");
    check("Cache 层删除", (await cacheStore.get("shard:y")) === null);
    await cacheStore.clear();

    // IndexedDB 异步报错 → 同样降级
    const asyncStore = await openPackStore(asEnv({ indexedDB: asyncDeniedIdb, caches: fakeCaches() }));
    check("IndexedDB 异步被拒降级 Cache Storage", asyncStore.mode === "cache");

    // 两者都被拒 → 无持久化在线模式，全部操作不抛错
    const onlineStore = await openPackStore(asEnv({ indexedDB: deniedIdb, caches: deniedCaches }));
    check("本地存储全被拒走在线模式", onlineStore.mode === "online" && !onlineStore.persistent);
    await onlineStore.put("shard:z", new Blob(["x"]));
    check("在线模式读写不崩且不假装已存",
      (await onlineStore.get("shard:z")) === null && (await onlineStore.keys()).length === 0);
    await onlineStore.delete("shard:z");
    await onlineStore.clear();
    check("在线模式删除/清除不崩", true);

    // 错误文案：原始英文报错换中文兜底，中文用户错误原样展示
    const raw = new DOMException(
      "Failed to execute 'open' on 'IDBFactory': access to the Indexed Database API is denied in this context.",
      "SecurityError",
    );
    const mapped = userFacingPackMessage(raw, "音频包启用失败，请检查网络后重试");
    check("原始英文报错不外泄", mapped === "音频包启用失败，请检查网络后重试" && !mapped.includes("IDBFactory"));
    check("中文用户错误原样展示",
      userFacingPackMessage(new PackUserError("音频包清单获取失败，请检查网络后重试"), "兜底") === "音频包清单获取失败，请检查网络后重试");
  }
  const phonemes = readFileSync(join(ROOT, "client/src/phonemes-data.ts"), "utf8");
  check("音素说明含记音等价与 flap t", phonemes.includes("/ɚ/ 与 /ər/ 是同一声音") && phonemes.includes("[ɾ]") && phonemes.includes("cot–caught"));
}
{
  // 源码 ZIP 与 README 新鲜度门禁
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  check("README 记最新迁移 0028", readme.includes("0028"));
  const zipPath = join(ROOT, "client/src/assets/english-learning-app-source.zip");
  check("源码 ZIP 存在", existsSync(zipPath));
  if (existsSync(zipPath)) {
    const { execSync } = await import("node:child_process");
    const listing = execSync(`python3 -c "import zipfile,sys; print('\\n'.join(zipfile.ZipFile(sys.argv[1]).namelist()))" "${zipPath}"`, { encoding: "utf8" });
    check("ZIP 含最新迁移", listing.includes("0028"));
    check("ZIP 含回归测试", listing.includes("regression-test"));
    const zipReadme = execSync(`python3 -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); n=[x for x in z.namelist() if x.endswith('README.md')][0]; print(z.read(n).decode())" "${zipPath}"`, { encoding: "utf8" });
    check("ZIP 内 README 与工作区一致", zipReadme.trim() === readme.trim());
  }
}

group("构词法标签库 P1 融合");
{
  const registry = await morphologyRegistry();
  const s = registry.stats;
  // 筛选原则：只对齐 11,000 底座，未命中生僻词不进应用。
  eq("源标签 465", s.sourceLabelCount, 465);
  eq("保留标签 412", s.labelCount, 412);
  eq("筛掉零成员标签 53", s.filteredLabels, 53);
  eq("保留词根 239", s.rootCount, 239);
  eq("保留前缀 85", s.prefixCount, 85);
  eq("保留后缀 88", s.suffixCount, 88);
  eq("保留⭐高频 35（-ed 零成员筛掉）", s.starCount, 35);
  eq("源词条 1724", s.sourceEntryCount, 1724);
  eq("保留词条 1083", s.entryCount, 1083);
  eq("筛掉生僻词条 641", s.filteredEntries, 641);
  eq("源派生词 6019", s.sourceDerivativeCount, 6019);
  eq("保留派生词 2016", s.derivativeCount, 2016);
  eq("筛掉派生词 4003", s.filteredDerivatives, 4003);
  eq("核心层 66", s.tierLabelCounts.core, 66);
  eq("常用层 250", s.tierLabelCounts.common, 250);
  eq("补充层 96", s.tierLabelCounts.supplement, 96);
  // 分组计数为筛选后实际数量
  const groupCount = (type: string, group: string) =>
    s.groups.find((g) => g.type === type && g.group === group)?.count;
  eq("词根动作与过程 52/53", groupCount("root", "动作与过程"), 52);
  eq("词根感知与言说 48/48", groupCount("root", "感知与言说"), 48);
  eq("词根持有与移动 35/35", groupCount("root", "持有与移动"), 35);
  eq("词根生命与自然 38/39", groupCount("root", "生命与自然"), 38);
  eq("词根学科与工具 31/35", groupCount("root", "学科与工具"), 31);
  eq("词根其他 35/37", groupCount("root", "其他"), 35);
  eq("前缀否定与反向 18/22", groupCount("prefix", "否定与反向"), 18);
  eq("前缀时间与顺序 8/9", groupCount("prefix", "时间与顺序"), 8);
  eq("前缀位置与方向 33/39", groupCount("prefix", "位置与方向"), 33);
  eq("前缀程度与数量 15/25", groupCount("prefix", "程度与数量"), 15);
  eq("前缀关系与立场 11/15", groupCount("prefix", "关系与立场"), 11);
  eq("前缀其他 0/3", groupCount("prefix", "其他"), 0);
  eq("后缀变名词 48/57", groupCount("suffix", "变名词"), 48);
  eq("后缀变形容词 33/41", groupCount("suffix", "变形容词"), 33);
  eq("后缀变动词 4/4", groupCount("suffix", "变动词"), 4);
  eq("后缀变副词 2/2", groupCount("suffix", "变副词"), 2);
  eq("后缀其他 1/1", groupCount("suffix", "其他"), 1);
  // 挂载对账：审计 1077 条次/997 唯一词（原始 PDF 解析口径）；
  // 应用数据集已修复连字（flourish/flexible/fine/finite/fluent/
  // fishery 等）后为 1083 条次/1001 唯一词，差异有据、钉住防漂移。
  eq("命中词条条次 1083", s.hitEntries, 1083);
  eq("唯一命中底座词 1001", s.hitWords, 1001);
  eq("三档命中 精确1073/归一5/还原5", s.matchTierCounts.join("/"), "1073/5/5");
  // 筛选完整性：保留内容全部命中底座，成员/层级/CEFR 自洽
  let clean = true;
  for (const label of registry.labels) {
    if (label.memberCount < 1 || !label.cefrRange) clean = false;
    const expectTier =
      label.star || label.memberCount >= 5
        ? "core"
        : label.memberCount >= 2
          ? "common"
          : "supplement";
    if (label.tier !== expectTier) clean = false;
    for (const e of label.entries) {
      if (!words.some((w) => w.id === e.baseWordId)) clean = false;
      for (const d of e.derivatives) {
        if (!words.some((w) => w.id === d.baseWordId)) clean = false;
      }
    }
  }
  check("保留内容全部对齐底座且分层自洽", clean);
  check("零成员标签不进专栏", !registry.byId.has("suffix-023"));
  // 组内排序：同组层级不降序
  const tierRank = { core: 0, common: 1, supplement: 2 } as const;
  let sorted = true;
  for (let i = 1; i < registry.labels.length; i++) {
    const a = registry.labels[i - 1] as (typeof registry.labels)[number];
    const b = registry.labels[i] as (typeof registry.labels)[number];
    if (a.type === b.type && a.group === b.group && tierRank[a.tier] > tierRank[b.tier]) {
      sorted = false;
    }
  }
  check("组内按层级排序", sorted);
  // 标注完整性
  let annotations = 0;
  let familyOk = true;
  for (const list of registry.annotationsByWordId.values()) {
    for (const a of list) {
      annotations++;
      if (a.entry.breakdown.length === 0) familyOk = false;
      for (const f of a.family) {
        if (!words.some((w) => w.id === f.wordId)) familyOk = false;
      }
    }
  }
  eq("标注条数=命中条次-同标签同词去重4", annotations, s.hitEntries - 4);
  check("标注部件与家族引用完整", familyOk);
  const auditorium = words.find((w) => w.word === "auditorium");
  check(
    "多标签命中全部保留",
    (registry.annotationsByWordId.get(auditorium?.id ?? -1)?.length ?? 0) >= 2,
  );
  // 动作面：索引/标签详情/搜索/单词标注
  const env = makeEnv();
  const library = await env.call("getMorphologyLibrary");
  eq("索引动作保留 412 标签", library.labels.length, 412);
  eq("索引动作挂载唯一词", library.stats.hitWords, 1001);
  eq("索引动作三层计数", library.stats.tierLabelCounts.core, 66);
  const construct = words.find((w) => w.word === "construct");
  const wordMorph = await env.call("getWordMorphology", {
    wordId: construct?.id,
  });
  check(
    "命中词 construct 有拆解标注",
    wordMorph.annotations.length >= 1 &&
      wordMorph.annotations[0].entry.breakdown.length >= 2 &&
      wordMorph.annotations[0].family.length >= 1,
  );
  const moment = words.find((w) => w.word === "moment");
  const missedMorph = await env.call("getWordMorphology", {
    wordId: moment?.id,
  });
  eq("未命中词 moment 无标注（详情不硬拆）", missedMorph.annotations.length, 0);
  const label = await env.call("getMorphologyLabel", { labelId: "root-084" });
  check(
    "标签详情含词源与词条拆解且成员/CEFR 齐全",
    label.label.etymology.length > 0 &&
      label.label.memberCount >= 1 &&
      label.label.cefrRange.length > 0 &&
      label.label.entries.some(
        (e: { word: string; baseWordId: number }) =>
          e.word === "construct" && e.baseWordId === construct?.id,
      ),
  );
  const hitsEn = searchMorphology(registry, "struct");
  check(
    "搜索 struct 命中标签与词条",
    hitsEn.some((h) => h.label.id === "root-084" && h.entryWord === null) &&
      hitsEn.some((h) => h.entryWord === "construct" && h.baseWordId !== null),
  );
  const hitsZh = await env.call("searchMorphology", { query: "建造" });
  check(
    "搜索中文义命中",
    hitsZh.hits.some(
      (h: { label: { id: string } }) => h.label.id === "root-084",
    ),
  );
  const hitsMissed = searchMorphology(registry, "amicable");
  eq("生僻词 amicable 已筛掉、搜不到", hitsMissed.length, 0);
  // 未命中词条不建学习条目：注册表只读，动作不写库
  const customCount = env.sqlite
    .query("SELECT COUNT(*) AS c FROM custom_items")
    .get() as { c: number };
  eq("构词法动作零建条目", customCount.c, 0);
}

group("构词法五种练习 P2 融合");
{
  const env = makeEnv();
  const poolsData = await env.call("getMorphologyPracticePools");
  const poolOf = (type: string) =>
    poolsData.pools.find((p: { type: string }) => p.type === type);
  // 题池与审计口径对账：1083 标注中拆词只用部件≥2 的核心+常用
  // 920（补充 86 默认不出、单部件 77 不出）；词根核心+常用 214；
  // 词族成员≥3 标签 202 个 × 家族词 = 1668 对；后缀 88 保留中
  // 核心+常用且词性明确 55（补充 30/其他 1/同形 -y 2 不出）。
  eq("拆词猜义题池 920", poolOf("split")?.size, 920);
  eq("拆词题池核心/常用", `${poolOf("split")?.core}/${poolOf("split")?.common}`, "272/648");
  eq("词根认义题池 214", poolOf("root")?.size, 214);
  eq("词根题池核心/常用", `${poolOf("root")?.core}/${poolOf("root")?.common}`, "40/174");
  eq("词族补全题池 1668 对", poolOf("family")?.size, 1668);
  eq("词族题池核心/常用", `${poolOf("family")?.core}/${poolOf("family")?.common}`, "655/1013");
  eq("后缀判词性题池 55", poolOf("suffix")?.size, 55);
  eq("后缀题池核心/常用", `${poolOf("suffix")?.core}/${poolOf("suffix")?.common}`, "14/41");
  eq("-ed/-ing 题池恰 12 对", poolOf("ed-ing")?.size, 12);
  const expectPairs = [
    "bored/boring", "excited/exciting", "interested/interesting",
    "tired/tiring", "frightened/frightening", "moved/moving",
    "relaxed/relaxing", "surprised/surprising", "amazed/amazing",
    "amused/amusing", "annoyed/annoying", "embarrassed/embarrassing",
  ];
  eq(
    "-ed/-ing 清单与审计 12 对一致",
    poolsData.edIngPairs.map((p: { ed: string; ing: string }) => `${p.ed}/${p.ing}`).join(","),
    expectPairs.join(","),
  );
  const banned = [
    "disappointing", "satisfying", "confusing", "shocking", "worrying",
    "depressing", "exhausting", "terrifying", "fascinated", "disheveled",
  ];
  check(
    "-ed/-ing 无底座外对子凑量",
    !poolsData.edIngPairs.some(
      (p: { ed: string; ing: string }) => banned.includes(p.ed) || banned.includes(p.ing),
    ),
  );

  const tierRank2 = { core: 0, common: 1, supplement: 2 } as const;
  const sets: Record<string, any> = {};
  for (const type of ["split", "root", "family", "suffix", "ed-ing"]) {
    const set = await env.call("getMorphologyPracticeSet", {
      type, seed: "p2-regression", count: type === "ed-ing" ? 12 : 8,
    });
    sets[type] = set;
    const qs = set.questions;
    eq(`${type} 组题数`, qs.length, type === "ed-ing" ? 12 : 8);
    check(
      `${type} 选项唯一且答案在选项内`,
      qs.every(
        (q: any) =>
          new Set(q.options).size === q.options.length &&
          q.answerIndex >= 0 &&
          q.answerIndex < q.options.length &&
          q.options.length >= 2,
      ),
    );
    check(
      `${type} 默认无补充层题`,
      qs.every((q: any) => q.tier !== "supplement" && q.source !== "supplement"),
    );
    check(
      `${type} 核心层占多数`,
      set.sourceCounts.core > set.sourceCounts.common,
      JSON.stringify(set.sourceCounts),
    );
    let ordered = true;
    for (let i = 1; i < qs.length; i++) {
      if (tierRank2[qs[i - 1].tier as keyof typeof tierRank2] > tierRank2[qs[i].tier as keyof typeof tierRank2]) {
        ordered = false;
      }
    }
    check(`${type} 核心层排在常用层前`, ordered);
    check(
      `${type} 归因合法`,
      qs.every((q: any) =>
        ["morph-root", "morph-prefix", "morph-suffix", "morph-ed-ing"].includes(q.attribution),
      ),
    );
  }
  check(
    "拆词猜义带拆解部件且遮整词义出题",
    sets.split.questions.every((q: any) => q.breakdown.length >= 2 && q.baseWordId !== null),
  );
  check(
    "词根认义走 knowledge 标签题",
    sets.root.questions.every(
      (q: any) => q.gradeKind === "knowledge" && q.gradeItemId.startsWith("morph:root-") && q.attribution === "morph-root",
    ),
  );
  check(
    "后缀判词性遮根露后缀且选项为四词性",
    sets.suffix.questions.every(
      (q: any) =>
        q.prompt.startsWith("____ -") &&
        q.attribution === "morph-suffix" &&
        [...q.options].sort().join("/") === ["副词", "动词", "名词", "形容词"].sort().join("/"),
    ),
  );
  check(
    "词族补全核心义+语境挖空不露标签形",
    sets.family.questions.every(
      (q: any) =>
        words.some((w) => w.id === q.baseWordId) &&
        q.prompt.includes("＿＿＿＿") &&
        q.contextZh.length > 0 &&
        !q.promptSub.includes(q.label.form) &&
        !new RegExp(`\\b${q.word}\\b`, "i").test(q.prompt),
    ),
  );
  const edWords = sets["ed-ing"].questions.flatMap((q: any) => q.options);
  check(
    "-ed/-ing 一组恰覆盖 12 对且无底座外词",
    sets["ed-ing"].questions.length === 12 &&
      expectPairs.every((pair) => {
        const [ed, ing] = pair.split("/");
        return edWords.includes(ed) && edWords.includes(ing);
      }) &&
      !edWords.some((w: string) => banned.includes(w)),
  );
  check(
    "-ed/-ing 题干为底座例句挖空语境",
    sets["ed-ing"].questions.every(
      (q: any) => q.prompt.includes("____") && q.contextZh.length > 0 && q.attribution === "morph-ed-ing",
    ),
  );

  // 补充层筛选开启：拆词题池扩到 1006，补充题排在核心/常用之后。
  const supSet = await env.call("getMorphologyPracticeSet", {
    type: "split", seed: "p2-regression", count: 8, includeSupplement: true,
  });
  eq("拆词含补充层题池 1006", supSet.pool.size, 1006);
  eq("拆词补充层候选 86", supSet.pool.supplement, 86);
  check(
    "含补充层时补充题出现且排最后",
    supSet.sourceCounts.supplement >= 1 &&
      supSet.questions[supSet.questions.length - 1].tier === "supplement",
  );

  // 生词本真词优先 + 判分同一本账 + 错题按部件归因。
  const env2 = makeEnv();
  const construct2 = words.find((w) => w.word === "construct");
  env2.sqlite.exec(
    `INSERT INTO word_progress (word_id, familiarity, updated_at) VALUES (${construct2?.id}, 'new', 0)`,
  );
  const nbSet = await env2.call("getMorphologyPracticeSet", {
    type: "split", seed: "p2-newbook", count: 8,
  });
  check(
    "生词本带标注真词优先出题并明示来源",
    nbSet.questions[0]?.word === "construct" &&
      nbSet.questions[0]?.source === "newbook" &&
      nbSet.sourceCounts.newbook >= 1,
  );
  const logWrong = async (q: any) =>
    env2.call("logQuiz", {
      kind: q.gradeKind, itemId: q.gradeItemId, quizType: q.attribution,
      correct: false, localDate: TODAY,
      errorTitle: q.errorTitle, errorCorrectText: q.errorCorrectText,
      errorWrongText: q.errorWrongText,
    });
  await logWrong(nbSet.questions[0]);
  const rootSet = await env2.call("getMorphologyPracticeSet", {
    type: "root", seed: "p2-newbook", count: 8,
  });
  await logWrong(rootSet.questions[0]);
  const suffixSet = await env2.call("getMorphologyPracticeSet", {
    type: "suffix", seed: "p2-newbook", count: 8,
  });
  await logWrong(suffixSet.questions[0]);
  const edSet = await env2.call("getMorphologyPracticeSet", {
    type: "ed-ing", seed: "p2-newbook", count: 12,
  });
  await logWrong(edSet.questions[0]);
  const errRows = env2.sqlite
    .query("SELECT kind, item_id, title, error_type, layer FROM error_log ORDER BY id")
    .all() as { kind: string; item_id: string; title: string; error_type: string; layer: string }[];
  check(
    "四类错题按部件归因进错误日志",
    errRows.length === 4 &&
      errRows.some((r) => r.title === "construct" && r.error_type.startsWith("morph-")) &&
      errRows.some((r) => r.kind === "knowledge" && r.item_id.startsWith("morph:root-") && r.error_type === "morph-root") &&
      errRows.some((r) => r.kind === "knowledge" && r.item_id.startsWith("morph:suffix-") && r.error_type === "morph-suffix") &&
      errRows.some((r) => r.error_type === "morph-ed-ing") &&
      errRows.every((r) => r.layer === "B"),
    JSON.stringify(errRows),
  );
  const edTarget = edSet.questions[0].baseWordId;
  const edProgress = env2.sqlite
    .query(`SELECT familiarity FROM word_progress WHERE word_id = ${edTarget}`)
    .get() as { familiarity: string } | null;
  eq("词题答错进生词本（logQuiz 口径）", edProgress?.familiarity, "new");
  // 答对只记计数：无进度行的词不建行、不改间隔。
  const familySet = await env2.call("getMorphologyPracticeSet", {
    type: "family", seed: "p2-newbook", count: 8,
  });
  const freshQ = familySet.questions.find(
    (q: any) =>
      !env2.sqlite.query(`SELECT word_id FROM word_progress WHERE word_id = ${q.baseWordId}`).get(),
  );
  if (freshQ) {
    await env2.call("logQuiz", {
      kind: freshQ.gradeKind, itemId: freshQ.gradeItemId,
      quizType: freshQ.attribution, correct: true, localDate: TODAY,
      errorTitle: freshQ.errorTitle,
      errorCorrectText: freshQ.errorCorrectText,
      errorWrongText: freshQ.errorWrongText,
    });
    check(
      "词题答对不建进度行、不改生熟调度",
      !env2.sqlite.query(`SELECT word_id FROM word_progress WHERE word_id = ${freshQ.baseWordId}`).get(),
    );
  }
  const customCount2 = env2.sqlite
    .query("SELECT COUNT(*) AS c FROM custom_items")
    .get() as { c: number };
  eq("五种练习零建学习条目", customCount2.c, 0);
  const center = await env2.call("getReviewCenter", { localDate: TODAY });
  check(
    "错误日志带构词归因标签可筛选",
    center.errors.some((e: any) => e.errorType === "morph-root" && e.errorLabel === "构词·词根") &&
      center.errors.some((e: any) => e.errorType === "morph-ed-ing" && e.errorLabel === "构词·-ed/-ing"),
  );
  const reviewSource = readFileSync(join(ROOT, "client/src/ReviewCenter.tsx"), "utf8");
  check(
    "错误日志可按归因筛选且回链标签详情",
    reviewSource.includes("按错误归因筛选") &&
      reviewSource.includes("morph-ed-ing") &&
      reviewSource.includes("查构词标签"),
  );
  const practiceSource = readFileSync(
    join(ROOT, "client/src/MorphologyPractice.tsx"), "utf8",
  );
  check(
    "练习入口明示 12 对固定题组与核心优先",
    practiceSource.includes("12 对固定题组") &&
      practiceSource.includes("核心层占多数排前") &&
      practiceSource.includes("生词本真词"),
  );
}

// ---------- 练习专栏审核门禁（2026-12-23） ----------
group("练习专栏审核：判分/记账/题池");
{
  const env = makeEnv();
  const w = W(400);
  // logQuiz 幂等：同键重复提交只记一次
  const first = await env.call("logQuiz", {
    kind: "word", itemId: String(w.id), quizType: "meaning", correct: false,
    idempotencyKey: "reg-quiz-1", localDate: TODAY,
  });
  const dup = await env.call("logQuiz", {
    kind: "word", itemId: String(w.id), quizType: "meaning", correct: false,
    idempotencyKey: "reg-quiz-1", localDate: TODAY,
  });
  eq("logQuiz 首次非重复", first.duplicate, false);
  eq("logQuiz 同键判重复", dup.duplicate, true);
  const prog = (await env.db.select().from(schema.wordProgress))
    .find((r: any) => r.wordId === w.id);
  eq("重复提交 wrongCount 只记一次", prog?.wrongCount, 1);
  eq("重复提交错误日志 hitCount 只记一次",
    (await env.db.select().from(schema.errorLog))[0]?.hitCount, 1);
  check("未学答错回流文案不冒充到期抽查", first.reflow.includes("新词队列"));
  // quizType 枚举白名单
  let enumRejected = false;
  try {
    await env.call("logQuiz", {
      kind: "word", itemId: String(w.id), quizType: "bogus-type",
      correct: false, localDate: TODAY,
    });
  } catch { enumRejected = true; }
  check("logQuiz 任意 quizType 被拒", enumRejected);
  // 错误日志题面刷新
  await env.call("logQuiz", {
    kind: "word", itemId: String(w.id), quizType: "meaning", correct: false,
    errorTitle: "新标题词", localDate: TODAY,
  });
  const errRow = (await env.db.select().from(schema.errorLog))[0];
  eq("recordError 刷新标题", errRow?.title, "新标题词");
  eq("recordError hitCount 累加", errRow?.hitCount, 2);
  // 主动点亮要真产出
  const w2 = W(401);
  await env.call("logQuiz", {
    kind: "word", itemId: String(w2.id), quizType: "speaking",
    correct: true, localDate: TODAY,
  });
  eq("口语自评无文本不点亮主动",
    (await env.db.select().from(schema.activeMarks)).length, 0);
  await env.call("logQuiz", {
    kind: "word", itemId: String(w2.id), quizType: "writing",
    correct: false, sentence: `I use ${w2.word} every day.`, localDate: TODAY,
  });
  eq("写作自评还不能不点亮主动",
    (await env.db.select().from(schema.activeMarks)).length, 0);
}
{
  // 诊断去重 + 完整性
  const env = makeEnv();
  const { diagnosticWordIds, diagnosticChunkIds } = await dataset();
  let partialRejected = false;
  try {
    await env.call("submitDiagnostic", {
      answers: [{ wordId: diagnosticWordIds[0], rating: "会", correct: true }],
      markKnown: false, localDate: TODAY,
    });
  } catch { partialRejected = true; }
  check("诊断未答完被拒（不误报起始层）", partialRejected);
  const answers = diagnosticWordIds.map((wordId: number) => ({
    wordId, rating: "会", correct: true,
  }));
  const res = await env.call("submitDiagnostic", {
    answers: [...answers.slice(0, 150), ...answers.slice(0, 30)],
    markKnown: false, localDate: TODAY,
  });
  eq("诊断重复 wordId 去重", res.total, 150);
  check("诊断每层 total 不超 30",
    res.perLevel.every((l: any) => l.total <= 30));
  let chunkPartialRejected = false;
  try {
    await env.call("submitChunkDiagnostic", {
      answers: [{ chunkId: diagnosticChunkIds[0], can: true }],
      localDate: TODAY,
    });
  } catch { chunkPartialRejected = true; }
  check("词块诊断未答完被拒", chunkPartialRejected);
}
{
  // 阶段评估：选项唯一、听力不露音标/不与单词题重叠、重复提交防重
  const env = makeEnv();
  const got = await env.call("getStageAssessment", {
    localDate: TODAY, seed: "reg-assessment-1",
  });
  const qs = got.questions;
  check("评估选项无重复",
    qs.every((q: any) => new Set(q.options).size === q.options.length));
  const listening = qs.filter((q: any) => q.section === "listening");
  check("评估听力题面不给音标",
    listening.every((q: any) => !/\//.test(q.promptSub)));
  const wordIds = new Set(
    qs.filter((q: any) => q.section === "word").map((q: any) => q.id.slice(5)),
  );
  check("评估听力词与单词题不重叠",
    listening.every((q: any) => !wordIds.has(q.id.slice(10))));
  const submitArgs = {
    milestone: 30, seed: "reg-assessment-1", localDate: TODAY,
    answers: qs.map((q: any) => ({ id: q.id, choice: q.options[0] })),
  };
  const r1 = await env.call("submitStageAssessment", submitArgs);
  const errCount1 = (await env.db.select().from(schema.errorLog)).length;
  const r2 = await env.call("submitStageAssessment", submitArgs);
  eq("评估重复提交同报告", r2.report.id, r1.report.id);
  eq("评估重复提交不新增报告",
    (await env.db.select().from(schema.stageAssessments)).length, 1);
  eq("评估重复提交不重复回流错题",
    (await env.db.select().from(schema.errorLog)).length, errCount1);
  check("评估估识词量标粗估", r1.report.recommendation.includes("粗估"));
}
{
  // 自定义非词条不进单词题池/专项池；词块句型小池补齐
  const env = makeEnv();
  await env.db.insert(schema.customItems).values([
    { id: "reg-passage", word: "一篇短文标题", meaningsZh: "短文释义",
      itemType: "passage", taskType: "passage" },
    { id: "reg-word", word: "regword", meaningsZh: "n. 测试词",
      itemType: "word" },
  ]);
  await env.db.insert(schema.customProgress).values([
    { customId: "reg-passage", familiarity: "new" },
    { customId: "reg-word", familiarity: "new" },
  ]);
  const quiz = await env.call("getQuiz", {
    type: "meaning", count: 10, scope: { kind: "newbook" },
  });
  check("短文条目不进单词测验池",
    quiz.questions.every((q: any) => q.itemId !== "reg-passage"));
  const practice = await env.call("getPracticeSet", {
    mode: "match", count: 10, shuffle: false,
    localDate: TODAY, tzOffsetMinutes: TZ, scope: { kind: "newbook" },
  });
  check("短文条目不进专项练习池",
    practice.items.every((i: any) => i.itemId !== "reg-passage"));
  const { chunks, patterns } = await dataset();
  for (const c of chunks.slice(0, 2)) {
    await env.db.insert(schema.chunkProgress)
      .values({ chunkId: c.id, familiarity: "new" });
  }
  for (const pat of patterns.slice(0, 10)) {
    await env.db.insert(schema.patternProgress)
      .values({ patternId: pat.id, familiarity: "new" });
  }
  const chunkQuiz = await env.call("getQuiz", {
    type: "chunk", count: 10, scope: { kind: "newbook" },
  });
  eq("词块小池由句型补齐题量", chunkQuiz.questions.length, 10);
}
{
  // 专项全部范围候选池含词块；洗牌保留优先级层
  const env = makeEnv();
  const set = await env.call("getPracticeSet", {
    mode: "listen", count: 50, shuffle: false,
    localDate: TODAY, tzOffsetMinutes: TZ, scope: { kind: "all" },
  });
  check("全部范围随身听含词块",
    set.items.some((i: any) => i.kind === "chunk"));
  check("全部范围说明标候选池", set.scopeNote.includes("候选池"));
  const dueWord = W(410);
  const newWord = W(411);
  await env.db.insert(schema.wordProgress).values([
    { wordId: dueWord.id, status: "review", reps: 1, familiarity: "new",
      confidence: "low", intervalDays: 1, scheduleVersion: 1,
      dueAt: new Date("2026-12-20T00:00:00+08:00") },
    { wordId: newWord.id, familiarity: "new", reps: 0 },
  ]);
  const match = await env.call("getPracticeSet", {
    mode: "match", count: 8, shuffle: true,
    localDate: TODAY, tzOffsetMinutes: TZ, scope: { kind: "all" },
  });
  eq("对对碰洗牌后到期词仍在首位层",
    match.items[0]?.itemId, String(dueWord.id));
  eq("对对碰洗牌后生词仍在第二层",
    match.items[1]?.itemId, String(newWord.id));
}
{
  // 词块题题面不泄答案（多轮采样）
  const env = makeEnv();
  let leaks = 0;
  for (let round = 0; round < 20; round++) {
    const r = await env.call("getQuiz", {
      type: "chunk", count: 10, scope: { kind: "all" },
    });
    for (const q of r.questions) {
      const esc = q.answerText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${esc}\\b`, "i").test(`${q.prompt} ${q.promptSub}`)) {
        leaks += 1;
      }
      if (new Set(q.options).size !== q.options.length) leaks += 1;
    }
  }
  eq("词块题面零泄题零重复选项（200 题采样）", leaks, 0);
}
{
  // 客户端静态门禁：洗牌/严格判分/口径文案防回退
  const read = (f: string) => readFileSync(join(ROOT, "client/src", f), "utf8");
  const skill = read("SkillFlow.tsx");
  check("技能课选项渲染前洗牌", skill.includes("shuffledOptions"));
  const reading = read("Reading.tsx");
  check("短文主旨展示洗牌且存原始索引", reading.includes("gistOrder"));
  const quiz = read("Quiz.tsx");
  check("冲刺总测组内去重+真实归因",
    quiz.includes("seenItems") && quiz.includes("quizType: (args.q.quizType"));
  check("冲刺总测构成按实际题量", quiz.includes("parts.join"));
  check("拼写空提交不判错", quiz.includes("!typed.trim()"));
  const review = read("ReviewCenter.tsx");
  check("错误重做严格等值+不可打字自评",
    review.includes("got === target") && review.includes("selfGrade"));
  check("错误重做给释义线索", review.includes("线索："));
  const five = read("FiveStep.tsx");
  check("读步不冒充发音评分",
    !five.includes("自动评分") && !five.includes("准确度") &&
    !five.includes("流利度") && five.includes("不是发音评分"));
  const practice = read("Practice.tsx");
  check("对对碰同侧点选不记错", practice.includes("first.side === card.side"));
  check("对对碰恢复按范围局次失效", practice.includes("restoredMatch.scopeKey"));
  const morph = read("MorphologyPractice.tsx");
  check("构词练习会话恢复+幂等键",
    morph.includes("useSessionSnapshot") && morph.includes("idempotencyKey"));
  const reference = read("Reference.tsx");
  check("五表空池有导入入口", reference.includes("导入知识练习题池"));
}


// ---------- 练习待决策五项（2026-12-23 按推荐处理） ----------
group("练习待决策：间隔口径/easy阶梯/五表洗牌/拆词归因/词族语境");
{
  // 1) 间隔推进口径统一：提前练习 good/easy 与 quiz 答对不推进，
  // 到期正式抽查才推进；提前 again 仍回退；同组巩固同提前练习。
  const env = makeEnv();
  const wa = W(500);
  const first = await env.call("gradeItem", {
    kind: "word", id: String(wa.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("首学记得间隔30", first.progress.intervalDays, 30);
  const earlyGood = await env.call("gradeItem", {
    kind: "word", id: String(wa.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("提前练习good间隔不变", earlyGood.progress.intervalDays, 30);
  eq("提前练习good到期日不变", earlyGood.progress.dueAt, first.progress.dueAt);
  eq("提前练习good记熟悉度", earlyGood.progress.familiarity, "known");
  check("提前练习good正确记录+1",
    earlyGood.progress.correctCount === first.progress.correctCount + 1);
  eq("提前练习good文案", earlyGood.nextLabel, "提前练习不改变复习日期");
  const earlyEasy = await env.call("gradeItem", {
    kind: "word", id: String(wa.id), grade: "easy", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("提前练习easy间隔不变", earlyEasy.progress.intervalDays, 30);
  eq("提前练习easy到期日不变", earlyEasy.progress.dueAt, first.progress.dueAt);
  await env.call("logQuiz", {
    kind: "word", itemId: String(wa.id), quizType: "meaning",
    correct: true, localDate: TODAY,
  });
  let rowA = (await env.db.select().from(schema.wordProgress))[0];
  eq("quiz答对间隔不变", rowA.intervalDays, 30);
  eq("quiz答对到期日不变", rowA.dueAt?.toISOString(), first.progress.dueAt);
  // 到期正式抽查才推进：30→60
  await env.db.update(schema.wordProgress)
    .set({ dueAt: new Date("2026-12-20T04:00:00Z") });
  const formal = await env.call("gradeItem", {
    kind: "word", id: String(wa.id), grade: "good", mode: "review",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("到期正式抽查good推进60", formal.progress.intervalDays, 60);
  const logsA = await env.db.select().from(schema.reviewLog);
  eq("正式抽查事件check", logsA[logsA.length - 1].eventType, "check");
  eq("提前练习事件practice",
    logsA.filter((r: any) => r.eventType === "practice").length, 2);
  // 提前练习忘了仍回退提前抽查（与 quiz 答错同一口径）
  const earlyAgain = await env.call("gradeItem", {
    kind: "word", id: String(wa.id), grade: "again", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  check("提前练习again回退1-3天",
    earlyAgain.progress.intervalDays >= 1 && earlyAgain.progress.intervalDays <= 3);
  eq("提前练习again进生词本", earlyAgain.progress.familiarity, "new");
  // 同组巩固：首学忘了后 requeue 记得不跳 30 天
  const wb = W(501);
  const bFirst = await env.call("gradeItem", {
    kind: "word", id: String(wb.id), grade: "again", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const bRequeue = await env.call("gradeItem", {
    kind: "word", id: String(wb.id), grade: "good", mode: "course",
    requeue: true, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  eq("同组巩固good间隔不变", bRequeue.progress.intervalDays, bFirst.progress.intervalDays);
  eq("同组巩固good到期日不变", bRequeue.progress.dueAt, bFirst.progress.dueAt);
  // 预览与实际一致：提前练习预览复习日不变，正式预览推进
  const practicePreviews = gradePreviews(
    { ease: 2.5, intervalDays: 30, reps: 2, lapses: 0, wrongCount: 0 },
    undefined, true,
  );
  check("提前练习预览记得/秒懂复习日不变",
    practicePreviews.filter((p) => p.grade === "good" || p.grade === "easy")
      .every((p) => p.label === "复习日不变" && p.intervalDays === 30));
  check("提前练习预览忘了仍回退",
    practicePreviews.find((p) => p.grade === "again")?.label.includes("天后抽查") === true);
  const formalPreviews = gradePreviews(
    { ease: 2.5, intervalDays: 30, reps: 2, lapses: 0, wrongCount: 0 },
  );
  eq("正式预览记得60",
    formalPreviews.find((p) => p.grade === "good")?.intervalDays, 60);
  // 未来日到期队列预览为提前练习口径
  const wc = W(502);
  const cFirst = await env.call("gradeItem", {
    kind: "word", id: String(wc.id), grade: "good", mode: "course",
    localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const futureDate = new Date(
    new Date(cFirst.progress.dueAt).getTime() - TZ * 60000,
  ).toISOString().slice(0, 10);
  const dueDay = await env.call("getDueDay", {
    date: futureDate, localDate: TODAY, tzOffsetMinutes: TZ,
  });
  const cItem = dueDay.queue.find((i: any) => i.itemId === String(wc.id));
  check("未来日队列含提前练习项", Boolean(cItem));
  check("未来日预览复习日不变",
    cItem?.gradePreviews
      .filter((p: any) => p.grade === "good" || p.grade === "easy")
      .every((p: any) => p.label === "复习日不变"));

  // 2) easy 阶梯对齐标准档 [60,120,180]：全档位枚举单调无跳档回退
  const prevLadder = [0, 1, 2, 3, 4, 5, 30, 45, 60, 90, 119, 120, 135, 180, 200];
  const easyOut = prevLadder.map((p) => easyInterval(p));
  check("easy全档位落在标准档表",
    easyOut.every((v) => [60, 120, 180].includes(v)), easyOut.join(","));
  check("easy全档位单调不回退",
    easyOut.every((v, i) => i === 0 || v >= (easyOut[i - 1] as number)));
  eq("easy prev90落下一标准档120", easyInterval(90), 120);
  eq("good阶梯30/60/90/135/180",
    [0, 30, 60, 90, 135].map((p) => goodInterval(p)).join(","),
    "30,60,90,135,180");
  // legacy 行不误判：新模型 135 行非旧排期，旧行合档非旧排期
  const nowDate = new Date("2026-12-21T04:00:00Z");
  check("新模型easy135行非legacy",
    !isLegacySchedule(progressRow({
      scheduleVersion: 1, intervalDays: 135, confidence: "high", dueAt: nowDate,
    })));
  check("旧行high120合档非legacy",
    !isLegacySchedule(progressRow({
      scheduleVersion: 0, intervalDays: 120, confidence: "high", dueAt: nowDate,
    })));
  check("旧行high135不合档为legacy",
    isLegacySchedule(progressRow({
      scheduleVersion: 0, intervalDays: 135, confidence: "high", dueAt: nowDate,
    })));
  check("旧行midHigh135合档非legacy",
    !isLegacySchedule(progressRow({
      scheduleVersion: 0, intervalDays: 135, confidence: "midHigh", dueAt: nowDate,
    })));

  // 3) 五表判分层内洗牌：层级顺序保留，未结算重进不恒定同一组，
  // 已结算进度不回退；显式退出清会话快照（静态门禁）。
  const env3 = makeEnv();
  await env3.call("importPresetCourses", {});
  await env3.call("restructureCourses", {});
  const sequences = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const practice = await env3.call("getReferencePractice", {
      kind: "wordform", localDate: TODAY, tzOffsetMinutes: TZ, limit: 8,
    });
    eq(`五表洗牌第${i + 1}组取8条`, practice.items.length, 8);
    sequences.add(practice.items.map((x: any) => x.itemId).join(","));
  }
  check("五表未结算重进不恒定同一组", sequences.size >= 3,
    `distinct=${sequences.size}`);
  const firstGroup = await env3.call("getReferencePractice", {
    kind: "wordform", localDate: TODAY, tzOffsetMinutes: TZ, limit: 8,
  });
  const dueItems = firstGroup.items.slice(0, 3);
  for (const item of dueItems) {
    await env3.call("gradeItem", {
      kind: item.kind, id: item.itemId, grade: "good", mode: "course",
      localDate: TODAY, tzOffsetMinutes: TZ,
    });
  }
  const pastMs = new Date("2026-12-20T04:00:00Z").getTime();
  for (const table of ["word_progress", "chunk_progress", "pattern_progress", "custom_progress"]) {
    env3.sqlite.exec(`UPDATE ${table} SET due_at = ${pastMs}`);
  }
  const progressBefore = JSON.stringify(
    env3.sqlite.query("SELECT * FROM custom_progress ORDER BY custom_id").all(),
  );
  for (let i = 0; i < 6; i++) {
    const practice = await env3.call("getReferencePractice", {
      kind: "wordform", localDate: TODAY, tzOffsetMinutes: TZ, limit: 8,
    });
    const headIds = new Set(practice.items.slice(0, 3).map((x: any) => x.itemId));
    check(`五表到期层优先第${i + 1}组`,
      dueItems.every((x: any) => headIds.has(x.itemId)),
      [...headIds].join(","));
    check(`五表到期层后为未学第${i + 1}组`,
      practice.items.slice(3).every((x: any) => x.isNew));
  }
  eq("五表取条不回退已结算进度",
    JSON.stringify(
      env3.sqlite.query("SELECT * FROM custom_progress ORDER BY custom_id").all(),
    ),
    progressBefore);
  const referenceSrc = readFileSync(join(ROOT, "client/src/Reference.tsx"), "utf8");
  const fiveSrc = readFileSync(join(ROOT, "client/src/FiveStep.tsx"), "utf8");
  const dashboardSrc = readFileSync(join(ROOT, "client/src/Dashboard.tsx"), "utf8");
  const sessionSrc = readFileSync(join(ROOT, "client/src/session.ts"), "utf8");
  check("五表显式退出清会话快照",
    referenceSrc.includes("clearSessionOnExit") &&
    fiveSrc.includes("clearSessionOnExit") &&
    fiveSrc.includes("await session.clear()") &&
    sessionSrc.includes("clearedRef"));
  const coreSrc = readFileSync(join(ROOT, "server/src/core.ts"), "utf8");
  check("洗牌熵源用 crypto 防每请求同种子",
    coreSrc.includes("getRandomValues"));
  check("五表每次挂载唯一取条键不命中旧缓存",
    referenceSrc.includes("mountId") &&
    referenceSrc.includes("randomUUID"));
  check("提前练习文案明示不改变复习日期",
    dashboardSrc.includes("提前练习不改变复习日期") &&
    fiveSrc.includes("提前练习不改变复习日期"));

  // 4) 拆词归因细化到部件：逐选项归因与文案一致，存在异于标签
  // 类型的部件归因，选错按所选干扰项记账进错误日志可筛选。
  const env4 = makeEnv();
  let contrastCount = 0;
  let finerThanLabel = 0;
  let mappingOk = true;
  let shapeOk = true;
  let contrastSample: { q: any; optionIndex: number } | null = null;
  const roleAttr: Record<string, string> = {
    "前缀": "morph-prefix", "词根": "morph-root", "后缀": "morph-suffix",
  };
  for (let s = 0; s < 25; s++) {
    const set = await env4.call("getMorphologyPracticeSet", {
      type: "split", seed: `split-attr-${s}`, count: 8,
    });
    for (const q of set.questions) {
      if (
        q.optionAttributions.length !== q.options.length ||
        q.optionErrorWrongTexts.length !== q.options.length ||
        q.optionAttributions[q.answerIndex] !== q.attribution
      ) shapeOk = false;
      q.options.forEach((_: string, i: number) => {
        if (i === q.answerIndex) return;
        const wrong = q.optionErrorWrongTexts[i] as string;
        const match = wrong.match(/的(前缀|词根|后缀) .+选了同/);
        if (match) {
          contrastCount += 1;
          if (q.optionAttributions[i] !== roleAttr[match[1] as string]) {
            mappingOk = false;
          }
          if (q.optionAttributions[i] !== q.attribution) finerThanLabel += 1;
          if (!contrastSample) contrastSample = { q, optionIndex: i };
        }
      });
    }
  }
  check("拆词逐选项归因形状完整", shapeOk);
  check("拆词部件对照干扰项存在", contrastCount >= 50, `contrast=${contrastCount}`);
  check("拆词归因与具体部件一致", mappingOk);
  check("拆词归因细于标签类型", finerThanLabel >= 10, `finer=${finerThanLabel}`);
  if (contrastSample) {
    const { q, optionIndex } = contrastSample as { q: any; optionIndex: number };
    await env4.call("logQuiz", {
      kind: q.gradeKind, itemId: q.gradeItemId,
      quizType: q.optionAttributions[optionIndex],
      correct: false, localDate: TODAY,
      errorTitle: q.errorTitle, errorCorrectText: q.errorCorrectText,
      errorWrongText: q.optionErrorWrongTexts[optionIndex],
    });
    const err = env4.sqlite
      .query("SELECT error_type, wrong_text FROM error_log ORDER BY id DESC LIMIT 1")
      .get() as { error_type: string; wrong_text: string };
    eq("拆词选错按部件归因记账", err.error_type, q.optionAttributions[optionIndex]);
    check("拆词错题文案点名具体部件", err.wrong_text.includes("选了同"));
    const center4 = await env4.call("getReviewCenter", { localDate: TODAY });
    check("拆词部件归因可筛选",
      center4.errors.some((e: any) => e.errorType === err.error_type));
  }
  const morphPracticeSrc = readFileSync(
    join(ROOT, "client/src/MorphologyPractice.tsx"), "utf8",
  );
  check("构词客户端按所选选项归因",
    morphPracticeSrc.includes("optionAttributions") &&
    morphPracticeSrc.includes("optionErrorWrongTexts"));

  // 5) 词族补全去字形：核心义+语境挖空，干扰项家族外真实词，
  // 题池仍 1668 对（池数已在 P2 组断言）。
  const registry = await morphologyRegistry();
  const familyNamesByLabel = new Map<string, Set<string>>();
  for (const label of registry.labels) {
    const names = new Set<string>();
    for (const e of label.entries) {
      const base = words.find((w) => w.id === e.baseWordId);
      if (base) names.add(base.word);
      for (const d of e.derivatives) {
        const dw = words.find((w) => w.id === d.baseWordId);
        if (dw) names.add(dw.word);
      }
    }
    familyNamesByLabel.set(label.id, names);
  }
  let familyOk = true;
  let familyDetail = "";
  for (let s = 0; s < 30; s++) {
    const set = await env4.call("getMorphologyPracticeSet", {
      type: "family", seed: `family-ctx-${s}`, count: 8,
    });
    for (const q of set.questions) {
      const familyNames = familyNamesByLabel.get(q.label.id) ?? new Set();
      const distractors = q.options.filter(
        (_: string, i: number) => i !== q.answerIndex,
      );
      const ok =
        q.prompt.includes("＿＿＿＿") &&
        q.contextZh.length > 0 &&
        /(核心义|功能)：/.test(q.promptSub) &&
        !q.promptSub.includes(q.label.form) &&
        !new RegExp(`\\b${q.word}\\b`, "i").test(q.prompt) &&
        q.options.length === 4 &&
        new Set(q.options).size === 4 &&
        distractors.every(
          (d: string) =>
            words.some((w) => w.word === d) && !familyNames.has(d),
        );
      if (!ok) {
        familyOk = false;
        familyDetail = JSON.stringify(q).slice(0, 300);
      }
    }
  }
  check("词族核心义语境选词且干扰项家族外", familyOk, familyDetail);
  check("词族入口文案不露标签形",
    morphPracticeSrc.includes("不露标签形"));
}


// ---------- 课程专栏审核：引用/归档/导入/货架 ----------
group("课程专栏审核：引用/归档/导入/货架");
{
  const throws = async (fn: () => Promise<unknown>) => {
    try { await fn(); return false; } catch { return true; }
  };
  // 悬空引用与重名守卫
  {
    const env = makeEnv();
    check("建课悬空条目被拒", await throws(() =>
      env.call("createCustomCourse", { name: "悬空课", item: { kind: "word", itemId: "999999" } })));
    const c = await env.call("createCustomCourse", { name: "重名课", active: false });
    check("同名未归档课程被拒", await throws(() =>
      env.call("createCustomCourse", { name: "重名课", active: false })));
    check("导入同名被拒", await throws(() =>
      env.call("commitCourseImport", {
        name: "重名课", courseType: "vocabulary",
        decisions: [{ term: "protect", meaning: "保护", unitTitle: "", action: "auto" }],
      })));
    check("改名撞已有课被拒", await throws(async () => {
      const other = await env.call("createCustomCourse", { name: "另一课", active: false });
      await env.call("updateCourse", { courseId: other.courseId, name: "重名课" });
    }));
    void c;
    check("内置课改名明示拒绝", await throws(() =>
      env.call("updateCourse", { courseId: "cefr-A1", name: "改名" })));
  }
  // bogus match / 坏 payload 不建悬空引用
  {
    const env = makeEnv();
    const bogus = await env.call("commitCourseImport", {
      name: "bogus课", courseType: "vocabulary",
      decisions: [
        { term: "protect", meaning: "保护", unitTitle: "", action: "auto" },
        { term: "whatever", meaning: "x", unitTitle: "", action: "match", matchKind: "word", matchId: "999999" },
        { term: "whatever2", meaning: "x", unitTitle: "", action: "match", matchKind: "nonsense", matchId: "1" },
        { term: "bad payload", meaning: "x", unitTitle: "", action: "custom", itemType: "sentence", payloadJson: "{bad" },
      ],
    });
    eq("bogus 决策只导入有效条目", bogus.report.imported, 1);
    const detail = await env.call("getCourseDetail", { courseId: bogus.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    eq("详情无悬空引用", detail.items.length, 1);
    eq("详情总数与条目一致", detail.itemsTotal, 1);
  }
  // 追加导入释义进备注不覆盖底座
  {
    const env = makeEnv();
    const empty = await env.call("createCustomCourse", { name: "追加课", active: false });
    const preview = await env.call("previewCourseImport", {
      text: "protect 词表义保护", courseType: "vocabulary", targetCourseId: empty.courseId,
    });
    const decisions = preview.entries.map((x: any) => ({
      term: x.term, meaning: x.meaning, unitTitle: x.unitTitle, action: "auto",
      matchKind: x.matchedKind, matchId: x.matchedId, itemType: x.itemType,
    }));
    await env.call("appendCourseImport", { courseId: empty.courseId, decisions });
    const detail = await env.call("getCourseDetail", { courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    check("追加释义进备注", String(detail.items[0]?.note ?? "").includes("词表释义"));
    eq("追加不触发释义覆盖对账", detail.baseRepair.meaningOverrides, 0);
    check("追加显示底座释义", !String(detail.items[0]?.meaningsZh ?? "").includes("词表义保护"));
  }
  // 归档当前/训练容器守卫
  {
    const env = makeEnv();
    await env.call("importPresetCourses");
    await env.call("restructureCourses");
    const shelf = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    check("归档当前主线被拒", await throws(() =>
      env.call("updateCourse", { courseId: shelf.currentCourseId, archived: true })));
    const training = shelf.courses.find((c: any) => c.courseRole === "training");
    check("训练容器存在", Boolean(training));
    check("训练容器设主线被拒", await throws(() =>
      env.call("setCurrentCourse", { courseId: training.id })));
    check("训练容器加入在学被拒", await throws(() =>
      env.call("updateCourse", { courseId: training.id, active: true })));
    const archived = shelf.courses.find((c: any) => c.archived);
    check("归档课加入在学被拒", await throws(() =>
      env.call("updateCourse", { courseId: archived.id, active: true })));
    const shelf2 = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    check("在学合计只算普通课",
      shelf2.activeDailyTotal === shelf2.courses
        .filter((c: any) => c.active && !c.archived && c.courseRole === "course")
        .reduce((a: number, c: any) => a + c.dailyAmount, 0));
    // 内置句型课类型与词块一致
    const patterns = shelf2.courses.find((c: any) => c.id === "patterns-collocation");
    eq("搭配句型课类型 chunk", patterns.courseType, "chunk");
  }
  // 大单元分页契约
  {
    const env = makeEnv();
    const { words: allWords } = await dataset();
    const decisions = allWords.slice(0, 600).map((w) => ({
      term: w.word, meaning: "", unitTitle: "大单元", action: "auto",
    }));
    const commit = await env.call("commitCourseImport", {
      name: "大单元课", courseType: "vocabulary", decisions,
    });
    const page1 = await env.call("getCourseDetail", { courseId: commit.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    eq("大单元 itemsTotal", page1.itemsTotal, 600);
    eq("大单元第一页 500", page1.items.length, 500);
    const page2 = await env.call("getCourseDetail", {
      courseId: commit.courseId, itemOffset: 500, localDate: TODAY, tzOffsetMinutes: TZ,
    });
    eq("大单元第二页 100", page2.items.length, 100);
    eq("大单元第二页 offset", page2.itemsOffset, 500);
  }
  // 句子导入警告 + 规则课导出透传 + 撤销保留后加
  {
    const env = makeEnv();
    const preview = await env.call("previewCourseImport", {
      text: "No punctuation sentence | 没有句号\nOnly English here.",
      courseType: "sentence",
    });
    check("句子缺句号警告", preview.warnings.some((w: any) => w.message.includes("句末标点")));
    check("句子缺译文警告", preview.warnings.some((w: any) => w.message.includes("中文译文")));
    check("完整句不误报句号",
      !preview.warnings.some((w: any) => w.line === 2 && w.message.includes("句末标点")));
    const created = await env.call("createBaseCourse", {
      name: "规则导出课", mode: "rule",
      rule: {
        version: 1, useFilter: true, kinds: ["word"], cefr: ["A1"], topics: [],
        categories: [], goals: [], minValue: 0, status: "all", query: "",
        picked: [], excluded: [], unitSize: 20, limit: 5,
      },
    });
    const exported = await env.call("exportCourse", { courseId: created.courseId });
    check("导出文件名用课名", exported.filename === "规则导出课.course.json");
    const env2 = makeEnv();
    const prev2 = await env2.call("previewCourseImport", { text: exported.json, courseType: "mixed" });
    check("规则课预览透传 rule", Boolean(prev2.rule) && prev2.sourceKind === "rule");
    check("底座匹配无假释义警告",
      !prev2.warnings.some((w: any) => w.message.includes("没有中文释义")));
    const imp = await env.call("commitCourseImport", {
      name: "撤销保留课", courseType: "vocabulary",
      decisions: [{ term: "protect", meaning: "保护", unitTitle: "", action: "auto" }],
    });
    const { words: allWords } = await dataset();
    await env.call("addItemToCourse", {
      courseId: imp.courseId, kind: "word", itemId: String(allWords[10]!.id),
    });
    const undo = await env.call("undoCourseImport", { batchId: imp.batchId });
    eq("撤销后课程保留", undo.courseDeleted, false);
    const shelf = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const kept = shelf.courses.find((c: any) => c.id === imp.courseId);
    eq("撤销只删本批引用", kept?.total, 1);
  }
  // 同词多课单账本 + 删课保进度（课程审核复核）
  {
    const env = makeEnv();
    const { words: allWords } = await dataset();
    const w = allWords[0]!;
    const cA = await env.call("createCustomCourse", { name: "账本甲", item: { kind: "word", itemId: String(w.id) } });
    const cB = await env.call("createCustomCourse", { name: "账本乙", item: { kind: "word", itemId: String(w.id) } });
    await env.call("gradeItem", { kind: "word", id: String(w.id), grade: "good", mode: "course", localDate: TODAY, tzOffsetMinutes: TZ });
    const shelf = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const rows = shelf.courses.filter((c: any) => [cA.courseId, cB.courseId].includes(c.id));
    check("同词多课两课都计已学", rows.every((c: any) => c.learned === 1 && c.total === 1));
    const logs = env.sqlite.query("SELECT COUNT(*) n FROM review_log").get() as { n: number };
    eq("同词多课只记一账", logs.n, 1);
    await env.call("deleteCourse", { courseId: cA.courseId });
    const prog = env.sqlite.query("SELECT reps FROM word_progress WHERE word_id=?").get(w.id) as { reps: number } | null;
    eq("删课保留全局进度", prog?.reps, 1);
  }
  // 语音翻译句子遗留课按普通句子课处理
  {
    const env = makeEnv();
    const imp = await env.call("commitCourseImport", {
      name: "语音翻译句子", courseType: "sentence",
      decisions: [{
        term: "I need a taxi to the airport.", meaning: "我需要一辆去机场的出租车。",
        unitTitle: "", action: "custom", itemType: "sentence",
        payloadJson: JSON.stringify({ en: "I need a taxi to the airport.", zh: "我需要一辆去机场的出租车。", tag: "" }),
      }],
    });
    const q = await env.call("getCourseQueue", { courseId: imp.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    eq("遗留句子课可进队列", q.items.length, 1);
  }
  // 客户端静态门禁：货架搜索/计数/详情分页/IPA/空状态
  {
    const coursesSrc = readFileSync(join(ROOT, "client/src/Courses.tsx"), "utf8");
    check("货架有课程搜索", coursesSrc.includes("搜索课程名"));
    check("货架计数标签名实相符", coursesSrc.includes("更多课程 · 技能其余 / 训练区 / 归档"));
    check("详情大单元加载更多", coursesSrc.includes("itemsTotal"));
    check("详情按主攻口音显示 IPA", coursesSrc.includes("primaryAccent"));
    check("学习空状态按原因", coursesSrc.includes("今日新词") && coursesSrc.includes("loadPlan.reason"));
    check("规则课导入恢复动态规则", coursesSrc.includes("preview.sourceKind === \"rule\""));
  }
}


// ---------- 课程治理待决策：孤儿/同名合并/归档口径/记音 ----------
group("课程治理待决策（孤儿保留/同名合并/归档/美式记音）");
{
  // 记音转换纯函数：英式改美式，对照双写保留，整词按底座 ipaUs
  eq("记音 əʊ→oʊ", americanizeNoteIpa("oa 读 /əʊ/。"), "oa 读 /oʊ/。");
  eq("记音 ɒ→ɑː", americanizeNoteIpa("o 读短音 /ɒ/。"), "o 读短音 /ɑː/。");
  eq("记音对照双写保留",
    americanizeNoteIpa("hot 的 o 美式 /ɑː/，英式 /ɒ/。"),
    "hot 的 o 美式 /ɑː/，英式 /ɒ/。");
  eq("记音 r 控制卷舌", americanizeNoteIpa("ar 读 /ɑː/，or 读 /ɔː/；重读读 /ɜː/，非重读读 /ə/。"),
    "ar 读 /ɑːr/，or 读 /ɔːr/；重读读 /ɝː/，非重读读 /ɚ/。");
  eq("记音整词 answer", americanizeNoteIpa("/ˈɑːnsə/ w 不发音。"), "/ˈænsər/ w 不发音。");
  eq("记音 thorough 底座美音不误改", americanizeNoteIpa("/ˈθɜːroʊ/ 彻底的。"), "/ˈθɜːroʊ/ 彻底的。");
  // 静态定义残留：预置/全书注释里 əʊ/ɒ 只出现在标注英式的对照处
  for (const file of ["server/src/preset-courses.ts", "server/src/book-courses.ts", "client/src/TaskPractice.tsx"]) {
    const lines = readFileSync(join(ROOT, file), "utf8").split("\n")
      .filter((l) => /əʊ|ɒ/.test(l) && !l.includes("英"));
    eq(`${file} 无未标注英式记音`, lines.length, 0);
  }
  // 进度合并纯函数：熟悉度取高、日期取近、计数相加
  const baseProg = {
    customId: "x", status: "review" as const, ease: 2.5, intervalDays: 30,
    reps: 2, lapses: 0, correctCount: 2, wrongCount: 0, starred: 0,
    familiarity: "new" as const, confidence: "midLow" as const,
    dueAt: new Date("2027-01-20T00:00:00Z"), scheduleVersion: 1,
    firstLearnedAt: new Date("2026-12-01T00:00:00Z"),
    lastReviewedAt: new Date("2026-12-20T00:00:00Z"), updatedAt: new Date(),
  };
  const mergedProg = mergeProgressRows(
    baseProg,
    { ...baseProg, customId: "old", familiarity: "known", confidence: "high",
      reps: 3, correctCount: 3, dueAt: new Date("2027-01-05T00:00:00Z") },
    "x",
  );
  eq("合并熟悉度取高", mergedProg?.familiarity, "known");
  eq("合并复习日期取近", mergedProg?.dueAt?.toISOString(), "2027-01-05T00:00:00.000Z");
  eq("合并计数相加", mergedProg?.reps, 5);

  // 全种子实测：102 孤儿 + 11 组同名，治理后计数同步且幂等
  const env = makeEnv();
  await env.call("importPresetCourses");
  await env.call("importBookCourses");
  await env.call("importRootsCourse");
  await env.call("restructureCourses");
  await env.call("rebuildSkillCourses", { localDate: TODAY });
  const preview0 = await env.call("getGovernancePreview", { localDate: TODAY });
  eq("全种子孤儿 102", preview0.orphanItems.count, 102);
  eq("全种子孤儿全可删", preview0.orphanItems.deletable, 102);
  eq("全种子同名卡 11 组", preview0.sameNameCards.count, 11);
  // 给一个孤儿与一张旧同名卡造进度/错误，验证保留与合并
  const orphanId = preview0.orphanItems.sample[0].id;
  await env.db.insert(schema.customProgress).values({
    customId: orphanId, status: "review", reps: 2, familiarity: "new",
    dueAt: new Date("2026-12-28T00:00:00Z"),
  });
  const oldCard = env.sqlite.query(
    "SELECT ci.item_id AS id FROM course_items ci JOIN courses co ON co.id=ci.course_id JOIN custom_items cu ON cu.id=ci.item_id WHERE co.name='口语话题课' AND cu.word='话题：自我介绍'",
  ).get() as { id: string };
  await env.db.insert(schema.customProgress).values({
    customId: oldCard.id, status: "review", reps: 3, correctCount: 3,
    familiarity: "known", confidence: "high", intervalDays: 30,
    dueAt: new Date("2027-01-05T00:00:00Z"),
  });
  await env.db.insert(schema.errorLog).values({
    kind: "custom", itemId: oldCard.id, title: "话题：自我介绍",
    wrongText: "说不满 30 秒", correctText: "说满 30 秒",
    errorType: "speaking", layer: "B", sourceMode: "course",
    localDate: TODAY, stage: 0, dueDate: TODAY, resolved: 0, hitCount: 1,
  });
  // 存量英式注释样本（模拟旧库课内备注）应被治理更新
  env.sqlite.exec(
    "UPDATE course_items SET note='oa 读 /əʊ/。' WHERE id=(SELECT ci.id FROM course_items ci JOIN courses co ON co.id=ci.course_id WHERE co.name='拼读解码课' LIMIT 1)",
  );
  const report = await env.call("applyCourseGovernanceDecisions", { localDate: TODAY });
  eq("治理删无进度孤儿 101", report.orphansDeleted, 101);
  eq("治理保留有进度孤儿 1", report.orphansRetained, 1);
  check("保留样本标注来源", report.retainedSample[0]?.includes("来源") ?? false);
  eq("治理同名 11 组全处理", report.sameNameMerged.length, 11);
  const selfIntro = report.sameNameMerged.find((g: any) => g.title === "话题：自我介绍");
  eq("有进度同名卡 outcome=merged", selfIntro?.outcome, "merged");
  eq("同名卡错误搬移 1", selfIntro?.errorsMoved, 1);
  eq("无进度同名卡直接清理 10",
    report.sameNameMerged.filter((g: any) => g.outcome === "cleaned").length, 10);
  check("治理更新存量记音", report.ipaNotesUpdated >= 1);
  const keepProg = env.sqlite.query(
    "SELECT familiarity, reps FROM custom_progress WHERE custom_id='skill-speaking-01'",
  ).get() as { familiarity: string; reps: number } | null;
  eq("新卡承接旧卡熟悉度", keepProg?.familiarity, "known");
  eq("新卡承接旧卡 reps", keepProg?.reps, 3);
  const movedErr = env.sqlite.query(
    "SELECT COUNT(*) n FROM error_log WHERE kind='custom' AND item_id='skill-speaking-01'",
  ).get() as { n: number };
  eq("错误记录归属新卡", movedErr.n, 1);
  const dupTitles = env.sqlite.query(
    "SELECT word, COUNT(*) n FROM custom_items WHERE word LIKE '话题：%' OR word LIKE '场景：%' GROUP BY word HAVING n>1",
  ).all() as unknown[];
  eq("同名卡清零", dupTitles.length, 0);
  const keptOrphan = env.sqlite.query(
    "SELECT meanings_zh AS m FROM custom_items WHERE id=?",
  ).get(orphanId) as { m: string } | null;
  check("保留孤儿标注来源旧课", Boolean(keptOrphan?.m.startsWith("【保留条目")));
  const noteAfter = env.sqlite.query(
    "SELECT note FROM course_items WHERE note LIKE '%oʊ%' LIMIT 1",
  ).get() as { note: string } | null;
  check("存量备注改美式记音", Boolean(noteAfter));
  // 治理后计数同步 + 幂等重跑
  const preview1 = await env.call("getGovernancePreview", { localDate: TODAY });
  eq("治理后孤儿只剩保留 1", preview1.orphanItems.count, 1);
  eq("治理后孤儿可删 0", preview1.orphanItems.deletable, 0);
  eq("治理后同名卡 0 组", preview1.sameNameCards.count, 0);
  const report2 = await env.call("applyCourseGovernanceDecisions", { localDate: TODAY });
  eq("幂等重跑删孤儿 0", report2.orphansDeleted, 0);
  eq("幂等重跑同名 0 组", report2.sameNameMerged.length, 0);
  eq("幂等重跑记音 0 处", report2.ipaNotesUpdated, 0);
  // 快照整批撤销回到治理前
  await env.call("undoRestore", { snapshotId: report.snapshotId });
  const preview2 = await env.call("getGovernancePreview", { localDate: TODAY });
  eq("撤销后孤儿回到 102", preview2.orphanItems.count, 102);
  eq("撤销后同名回到 11 组", preview2.sameNameCards.count, 11);
  // 归档口径：设为当前自动取消归档并加入在学；文案明示
  const archivedCourse = env.sqlite.query(
    "SELECT id FROM courses WHERE name='口语话题课'",
  ).get() as { id: string };
  await env.call("setCurrentCourse", { courseId: archivedCourse.id });
  const afterSet = env.sqlite.query(
    "SELECT archived, active FROM courses WHERE id=?",
  ).get(archivedCourse.id) as { archived: number; active: number };
  eq("设为当前自动取消归档", afterSet.archived, 0);
  eq("设为当前自动加入在学", afterSet.active, 1);
  const coursesSrc = readFileSync(join(ROOT, "client/src/Courses.tsx"), "utf8");
  check("归档详情明示口径",
    coursesSrc.includes("已归档 · 不进今日队列，可主动复习"));
  check("设为当前明示自动取消归档",
    coursesSrc.includes("设为当前课程（自动取消归档）"));
  const meSrc = readFileSync(join(ROOT, "client/src/Me.tsx"), "utf8");
  check("治理页有课程治理入口", meSrc.includes("执行课程治理"));
  check("治理页孤儿口径明示", meSrc.includes("有进度保留并标注来源"));
}

// ---------- 汇总 ----------
console.log(`\n==== 回归测试：通过 ${passed}，失败 ${failed} ====`);
if (failures.length > 0) {
  console.log("失败清单:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
