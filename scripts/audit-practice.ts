#!/usr/bin/env bun
/**
 * 练习专栏全量审计（只读，内存库）：题池盘点 / 题面质量 / 判分记账 /
 * 关联逻辑出数。bun scripts/audit-practice.ts [--json]
 * 不碰用户数据：全部 action 跑在内存 SQLite（迁移全量）上。
 */
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";
import { dataset } from "../server/src/dataset";
import { morphologyRegistry } from "../server/src/morphology";
import {
  buildMorphologyPracticeSet, morphologyPracticePools,
} from "../server/src/morphology-practice";
import { KNOWLEDGE_QUESTIONS } from "../client/src/modules-data";
import { ARTICLES } from "../server/src/articles";
import { ERROR_TYPE_LABELS, layerFor } from "../server/src/p0";

const ROOT = join(import.meta.dir, "..");
const TODAY = "2026-12-23";
const out: Record<string, unknown> = {};
const issues: { sev: string; area: string; detail: string }[] = [];
const issue = (sev: string, area: string, detail: string) =>
  issues.push({ sev, area, detail });

// ---------- 内存库 ----------
function makeEnv() {
  const sqlite = new Database(":memory:");
  for (const f of readdirSync(join(ROOT, "drizzle")).filter((x) => x.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(ROOT, "drizzle", f), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
  }
  const rawDb = drizzle(sqlite, { schema });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = new Proxy(rawDb, {
    get(target, prop, receiver) {
      if (prop === "batch") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return async (stmts: any[]) => {
          const res = [];
          for (const s of stmts) res.push(await s);
          return res;
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const ctx = { db: () => db, invalidateQueries: () => {}, slug: "audit", invocationId: "audit", spaceDir: ROOT };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const action = (Actions as Record<string, any>)[name];
    const parsed = action.request.parse(args);
    return action.response.parse(await action.handler(ctx, parsed));
  };
  return { sqlite, call };
}

const ds = await dataset();
const firstSense = (m: string) => (m.split("|")[0] ?? m).trim();
const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ").replace(/[。.!！?？]+$/, "");
const senses = (m: string) => m.split("|").map((s) => norm(s)).filter(Boolean);

// ---------- 1. 底座题池盘点 ----------
out.base = { words: ds.words.length, chunks: ds.chunks.length, patterns: ds.patterns.length,
  diagnosticWords: ds.diagnosticWordIds.length, diagnosticChunks: ds.diagnosticChunkIds.length };
out.wordPool = {
  byCefr: Object.fromEntries(["A1","A2","B1","B2","C1","C2"].map((c) => [c, ds.words.filter((w) => w.cefr === c).length])),
  emptyMeaning: ds.words.filter((w) => !firstSense(w.meaningsZh)).length,
  emptyExample1: ds.words.filter((w) => !w.example1En || !w.example1Zh).length,
  emptyExample2: ds.words.filter((w) => !w.example2En || !w.example2Zh).length,
  emptyIpaUs: ds.words.filter((w) => !w.ipaUs).length,
  emptyIpaUk: ds.words.filter((w) => !w.ipaUk).length,
  nonAlphaWord: ds.words.filter((w) => !/^[a-zA-Z][a-zA-Z'-]*$/.test(w.word)).map((w) => w.word),
  dupWordLower: (() => { const m = new Map<string, number>(); for (const w of ds.words) m.set(w.word.toLowerCase(), (m.get(w.word.toLowerCase()) ?? 0) + 1); return [...m].filter(([, n]) => n > 1); })(),
};
// 首义重复组（meaning/zh2en/match 双解风险面）
{
  const groups = new Map<string, string[]>();
  for (const w of ds.words) {
    const k = norm(firstSense(w.meaningsZh));
    groups.set(k, [...(groups.get(k) ?? []), w.word]);
  }
  const dup = [...groups].filter(([, v]) => v.length > 1);
  out.wordFirstSenseDup = { groups: dup.length, words: dup.reduce((n, [, v]) => n + v.length, 0), sample: dup.slice(0, 15) };
}
// 例句完整句 + cloze 挖空覆盖（与 getQuiz blankOut 同口径复刻）
{
  const blankOut = (sentence: string, word: string): string | null => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}(s|es|ed|ing|d)?\\b`, "gi");
    if (!re.test(sentence)) return null;
    const blanked = sentence.replace(re, "＿＿＿＿");
    return new RegExp(`\\b${escaped}\\b`, "i").test(blanked) ? null : blanked;
  };
  let clozeOk = 0, clozeNone = 0, stemLeak = 0;
  const leakSample: string[] = [];
  for (const w of ds.words) {
    const b1 = w.example1En ? blankOut(w.example1En, w.word) : null;
    const b2 = b1 || !w.example2En ? null : blankOut(w.example2En, w.word);
    const blanked = b1 ?? b2;
    if (blanked) {
      clozeOk += 1;
      // 派生词含词干露题：blanked 里仍有以该词为前缀的更长词
      const re = new RegExp(`\\b${w.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[a-z]{2,}\\b`, "i");
      const m = blanked.match(re);
      if (m) { stemLeak += 1; if (leakSample.length < 10) leakSample.push(`${w.word}: ${m[0]} | ${blanked}`); }
    } else clozeNone += 1;
  }
  const complete = (s: string) => /[.!?…]["'”’)]?$/.test(s.trim());
  out.clozePool = { ok: clozeOk, none: clozeNone, stemLeak, leakSample };
  out.exampleComplete = {
    wordEx1Incomplete: ds.words.filter((w) => w.example1En && !complete(w.example1En)).length,
    chunkEx1Incomplete: ds.chunks.filter((c) => c.example1En && !complete(c.example1En)).length,
    patternEx1Incomplete: ds.patterns.filter((p) => p.example1En && !complete(p.example1En)).length,
  };
}
// 词块/句型：首义重复、次义与他条首义重合（干扰项双解面）、variant
{
  const audit = (items: { id: string; name: string; meaningsZh: string }[]) => {
    const firstGroups = new Map<string, string[]>();
    for (const it of items) {
      const k = norm(firstSense(it.meaningsZh));
      firstGroups.set(k, [...(firstGroups.get(k) ?? []), it.name]);
    }
    const dupFirst = [...firstGroups].filter(([, v]) => v.length > 1);
    // 次义（非首义）等于另一条首义：以首义为题面时该条作干扰项即双解
    let secondaryCollision = 0;
    const sample: string[] = [];
    for (const it of items) {
      const ss = senses(it.meaningsZh);
      for (const s of ss.slice(1)) {
        const owners = firstGroups.get(s) ?? [];
        if (owners.some((o) => o !== it.name)) {
          secondaryCollision += 1;
          if (sample.length < 10) sample.push(`${it.name} 次义「${s}」= ${owners.join("/")}`);
          break;
        }
      }
    }
    return { total: items.length, dupFirstGroups: dupFirst.length, dupFirstSample: dupFirst.slice(0, 10), secondaryCollision, sample };
  };
  out.chunkPool = { ...audit(ds.chunks.map((c) => ({ id: c.id, name: c.chunk, meaningsZh: c.meaningsZh }))),
    byType: Object.fromEntries([...new Set(ds.chunks.map((c) => c.chunkType))].map((t) => [t, ds.chunks.filter((c) => c.chunkType === t).length])),
    variants: ds.chunks.filter((c) => c.variantOf).length,
    patternContainsChunk: ds.chunks.filter((c) => c.pattern.includes(c.chunk)).length,
    emptyExample: ds.chunks.filter((c) => !c.example1En || !c.example1Zh).length };
  out.patternPool = { ...audit(ds.patterns.map((p) => ({ id: p.id, name: p.pattern, meaningsZh: p.meaningsZh }))),
    byGroup: Object.fromEntries(["搭配句型", "语法句型"].map((g) => [g, ds.patterns.filter((p) => p.group === g).length])),
    emptyExample: ds.patterns.filter((p) => !p.example1En || !p.example1Zh).length };
}
// 诊断池
{
  const diagWords = ds.diagnosticWordIds.map((id) => ds.wordById.get(id)).filter(Boolean);
  out.diagnostic = {
    words: diagWords.length,
    byCefr: Object.fromEntries(["A1","A2","B1","B2","C1","C2"].map((c) => [c, diagWords.filter((w) => w?.cefr === c).length])),
    dupIds: ds.diagnosticWordIds.length - new Set(ds.diagnosticWordIds).size,
    chunks: ds.diagnosticChunkIds.length,
    chunkDupIds: ds.diagnosticChunkIds.length - new Set(ds.diagnosticChunkIds).size,
    chunkMissing: ds.diagnosticChunkIds.filter((id) => !ds.chunkById.has(id)).length,
  };
}

// ---------- 2. 静态题库 ----------
{
  const kq = KNOWLEDGE_QUESTIONS;
  out.knowledgeQuiz = {
    total: kq.length,
    bySection: Object.fromEntries([...new Set(kq.map((q) => q.section))].map((s) => [s, kq.filter((q) => q.section === s).length])),
    answerIndexDist: Object.fromEntries([0,1,2,3].map((i) => [i, kq.filter((q) => q.answerIndex === i).length])),
    dupOptions: kq.filter((q) => new Set(q.options.map(norm)).size !== q.options.length).map((q) => q.prompt),
    optionCounts: Object.fromEntries([...new Set(kq.map((q) => q.options.length))].map((n) => [n, kq.filter((q) => q.options.length === n).length])),
    emptyExplain: kq.filter((q) => !q.explanation.trim()).length,
    modules: new Set(kq.map((q) => q.moduleId)).size,
  };
  out.articles = {
    total: ARTICLES.length,
    gistAnswerDist: Object.fromEntries([0,1,2].map((i) => [i, ARTICLES.filter((a) => a.gist.answer === i).length])),
    gistOptionCounts: Object.fromEntries([...new Set(ARTICLES.map((a) => a.gist.options.length))].map((n) => [n, ARTICLES.filter((a) => a.gist.options.length === n).length])),
    dupOptions: ARTICLES.filter((a) => new Set(a.gist.options.map(norm)).size !== a.gist.options.length).length,
  };
  // SkillFlow 静态银行答案位（源码正则：options 首项 === answer）
  const skillSrc = readFileSync(join(ROOT, "client/src/SkillFlow.tsx"), "utf8");
  const bankQs = [...skillSrc.matchAll(/\{ prompt: "((?:[^"\\]|\\.)*)", options: \[((?:[^\]])*)\], answer: "((?:[^"\\]|\\.)*)"/g)];
  const firstIsAnswer = bankQs.filter((m) => {
    const opts = [...(m[2] ?? "").matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
    return opts[0] === m[3];
  }).length;
  out.skillBanks = { clozeQuestions: bankQs.length, answerFirst: firstIsAnswer };
  if (firstIsAnswer === bankQs.length && bankQs.length > 0)
    if (!skillSrc.includes("shuffledOptions"))
      issue("高", "技能课填空", `功能词/连接词 ${bankQs.length} 题答案恒为首选项，ChoiceStep 不洗牌`);
  const readingSrc = readFileSync(join(ROOT, "client/src/Reading.tsx"), "utf8");
  if (ARTICLES.every((a) => a.gist.answer === 0))
    if (!readingSrc.includes("gistOrder") || !skillSrc.includes("shuffledOptions"))
      issue("高", "短文主旨", `${ARTICLES.length} 篇主旨答案恒为首选项，Reading/SkillFlow 不洗牌`);
}

// ---------- 3. 构词五种：多轮组题全量校验 ----------
{
  const reg = await morphologyRegistry();
  const pools = morphologyPracticePools(reg, ds.words, ds.wordById);
  out.morphPools = pools;
  const types = ["split", "root", "family", "suffix", "ed-ing"] as const;
  const stats: Record<string, unknown> = {};
  for (const type of types) {
    let dupOpt = 0, badAnswer = 0, total = 0, dupInSet = 0;
    const answerPos = [0, 0, 0, 0];
    for (let round = 0; round < 40; round++) {
      const set = buildMorphologyPracticeSet({
        registry: reg, words: ds.words, wordById: ds.wordById,
        type, seed: `audit-${round}`, count: type === "ed-ing" ? 12 : 8,
        includeSupplement: round % 2 === 0, newBookWordIds: new Set(),
      });
      const ids = set.questions.map((q) => q.gradeItemId + q.type);
      if (new Set(ids).size !== ids.length) dupInSet += 1;
      for (const q of set.questions) {
        total += 1;
        if (new Set(q.options.map(norm)).size !== q.options.length) dupOpt += 1;
        if (q.answerIndex < 0 || q.answerIndex >= q.options.length) badAnswer += 1;
        else answerPos[q.answerIndex] = (answerPos[q.answerIndex] ?? 0) + 1;
      }
    }
    stats[type] = { sampled: total, dupOpt, badAnswer, dupInSet, answerPos };
  }
  out.morphSample = stats;
}

// ---------- 4. 服务端组题：getQuiz / getPracticeSet 多轮 ----------
{
  const env = makeEnv();
  const quizTypes = ["meaning","zh2en","readfill","spelling","cloze","chunk","listening","reading","speaking","writing"] as const;
  const quizStats: Record<string, unknown> = {};
  for (const type of quizTypes) {
    let total = 0, dupOpt = 0, badAnswer = 0, short = 0, dupItem = 0, leak = 0;
    const answerPos = [0, 0, 0, 0];
    for (let round = 0; round < 12; round++) {
      const res = await env.call("getQuiz", { type, count: 10 });
      if (res.questions.length < 10) short += 1;
      const ids = res.questions.map((q: { kind: string; itemId: string }) => `${q.kind}:${q.itemId}`);
      if (new Set(ids).size !== ids.length) dupItem += 1;
      for (const q of res.questions) {
        total += 1;
        if (q.options.length > 0) {
          if (new Set(q.options.map(norm)).size !== q.options.length) dupOpt += 1;
          if (q.options[q.answerIndex] !== q.answerText) badAnswer += 1;
          else answerPos[q.answerIndex] = (answerPos[q.answerIndex] ?? 0) + 1;
        }
        // 题面泄题：prompt/promptSub 含答案原文（cloze/zh2en 等不应）
        if (["cloze", "zh2en", "chunk"].includes(type) && q.answerText &&
            new RegExp(`\\b${q.answerText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(`${q.prompt} ${q.promptSub}`)) leak += 1;
      }
    }
    quizStats[type] = { sampled: total, dupOpt, badAnswer, shortSets: short, dupItemSets: dupItem, leak, answerPos };
  }
  out.quizSampleAllScope = quizStats;

  // 空范围 / 小范围
  const emptyNew = await env.call("getQuiz", { type: "meaning", count: 10, scope: { kind: "newbook" } });
  const emptyChunk = await env.call("getQuiz", { type: "chunk", count: 10, scope: { kind: "newbook" } });
  const emptyPractice = await env.call("getPracticeSet", { mode: "match", count: 8, localDate: TODAY, tzOffsetMinutes: -480, scope: { kind: "newbook" } });
  out.emptyScope = {
    meaningNewbook: { n: emptyNew.questions.length, note: emptyNew.scopeNote },
    chunkNewbook: { n: emptyChunk.questions.length, note: emptyChunk.scopeNote },
    matchNewbook: { n: emptyPractice.items.length, note: emptyPractice.scopeNote },
  };
  // 专项三型全量范围
  const practiceStats: Record<string, unknown> = {};
  for (const mode of ["listen", "dictation", "match"] as const) {
    const res = await env.call("getPracticeSet", { mode, count: 50, localDate: TODAY, tzOffsetMinutes: -480, scope: { kind: "all" } });
    const words = res.items.map((i: { word: string }) => i.word.toLowerCase());
    const meanings = res.items.map((i: { meaning: string }) => norm(i.meaning.replace(/^([a-zA-Z]+\.\s*)+/, "")));
    practiceStats[mode] = {
      n: res.items.length, totalInScope: res.totalInScope, note: res.scopeNote,
      kinds: Object.fromEntries([...new Set(res.items.map((i: { kind: string }) => i.kind))].map((k) => [k, res.items.filter((i: { kind: string }) => i.kind === k).length])),
      dupWord: words.length - new Set(words).size,
      dupMeaningAfterStripPos: meanings.length - new Set(meanings).size,
    };
  }
  out.practiceSample = practiceStats;
}

// ---------- 5. 记账路径（内存库实测） ----------
{
  const env = makeEnv();
  const w = ds.words.find((x) => x.word === "apple") ?? ds.words[0] as (typeof ds.words)[number];
  const log = (correct: boolean, quizType = "meaning", idempotencyKey?: string) =>
    env.call("logQuiz", { kind: "word", itemId: String(w.id), quizType, correct, localDate: TODAY, ...(idempotencyKey ? { idempotencyKey } : {}) });
  await log(true);
  let rows = env.sqlite.query("SELECT correct_count, wrong_count, reps, familiarity FROM word_progress WHERE word_id=?").all(w.id) as Record<string, unknown>[];
  const afterCorrectUnlearned = { progressRows: rows.length };
  await log(false, "meaning", "audit-quiz-1");
  rows = env.sqlite.query("SELECT correct_count, wrong_count, reps, familiarity, interval_days FROM word_progress WHERE word_id=?").all(w.id) as Record<string, unknown>[];
  const afterWrong = rows[0];
  // 重复提交同一题（同幂等键）
  await log(false, "meaning", "audit-quiz-1");
  await log(false, "meaning", "audit-quiz-1");
  rows = env.sqlite.query("SELECT wrong_count FROM word_progress WHERE word_id=?").all(w.id) as Record<string, unknown>[];
  const reviewLogs = env.sqlite.query("SELECT COUNT(*) AS n FROM review_log WHERE kind='word' AND item_id=?").get(String(w.id)) as { n: number };
  const errRows = env.sqlite.query("SELECT error_type, hit_count, stage, due_date FROM error_log WHERE item_id=?").all(String(w.id));
  out.logQuizPaths = { afterCorrectUnlearned, afterWrong, wrongCountAfterTripleWrong: rows[0], reviewLogs: reviewLogs.n, errRows };
  if ((rows[0]?.wrong_count as number) >= 3)
    issue("中", "logQuiz 防重", "同幂等键重复提交仍逐次累加");
  // 任意 quizType
  try {
    await env.call("logQuiz", { kind: "word", itemId: String(w.id), quizType: "bogus-type", correct: false, localDate: TODAY });
  } catch { /* 枚举白名单拒绝即预期 */ }
  const bogus = env.sqlite.query("SELECT error_type FROM error_log WHERE error_type='bogus-type'").all();
  out.logQuizBogusType = { accepted: bogus.length > 0, label: ERROR_TYPE_LABELS["bogus-type"] ?? null, layer: layerFor("bogus-type", "word") };
  if (bogus.length) issue("中", "logQuiz quizType", "quizType 自由字符串，任意值进 error_log 且无标签/归因筛选");
  // 诊断重复提交
  const diag = await env.call("getDiagnostic", {});
  const answers = diag.items.map((i: { wordId: number }) => ({ wordId: i.wordId, rating: "不会", correct: false }));
  const dupAnswers = [...answers.slice(0, 90), ...answers.slice(0, 90)];
  const diagRes = await env.call("submitDiagnostic", { answers: dupAnswers, markKnown: true, localDate: TODAY });
  out.diagnosticDupSubmit = { submitted: dupAnswers.length, total: diagRes.total, perLevelTotals: diagRes.perLevel.map((l: { total: number }) => l.total) };
  if (diagRes.perLevel.some((l: { total: number }) => l.total > 30))
    issue("中", "诊断提交", "answers 重复 wordId 不去重：分层 total 超 30、估识与记账双计");
  // 阶段评估重复提交 + 干扰项重复
  const assess = await env.call("getStageAssessment", { localDate: TODAY, seed: "audit-seed" });
  const dupOptQ = assess.questions.filter((q: { options: string[] }) => new Set(q.options.map(norm)).size !== q.options.length);
  const assessAnswers = assess.questions.map((q: { id: string; options: string[] }) => ({ id: q.id, choice: q.options[0] ?? "" }));
  await env.call("submitStageAssessment", { milestone: 30, seed: "audit-seed", localDate: TODAY, answers: assessAnswers });
  await env.call("submitStageAssessment", { milestone: 30, seed: "audit-seed", localDate: TODAY, answers: assessAnswers });
  const assessRows = env.sqlite.query("SELECT COUNT(*) AS n FROM stage_assessments").get() as { n: number };
  out.assessment = { questions: assess.questions.length, dupOptionQuestions: dupOptQ.length, reportsAfterDupSubmit: assessRows.n,
    sections: Object.fromEntries([...new Set(assess.questions.map((q: { section: string }) => q.section))].map((s) => [s, assess.questions.filter((q: { section: string }) => q.section === s).length])) };
  if (assessRows.n > 1) issue("中", "阶段评估", "同 seed+milestone 重复提交生成多份报告并重复回流错题");
  // 五表判分池（空库：容器课未导入时）
  const refStates: Record<string, unknown> = {};
  for (const kind of ["phonics", "wordform", "syntax", "function", "connectors"] as const) {
    const t = await env.call("getReferenceTable", { kind, localDate: TODAY, tzOffsetMinutes: -480 });
    const p = await env.call("getReferencePractice", { kind, localDate: TODAY, tzOffsetMinutes: -480, limit: 8 });
    refStates[kind] = { practice: t.practice, items: p.items.length };
  }
  out.referencePoolsFreshDb = refStates;
}

out.issues = issues;
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(JSON.stringify(out, null, 2));
}
