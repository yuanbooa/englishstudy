// P0 共享逻辑：主动词点亮 + 错误日志汇入。记账仍走 gradeItem/logQuiz
// 一本账，这里只在同一事务语义下追加标记/日志，不改生熟排期。
import type { Ctx } from "@hatch/space-sdk";
import { and, eq } from "drizzle-orm";
import * as schema from "./schema";
import { dataset } from "./dataset";
import { shiftDate } from "./core";

export type P0Kind = "word" | "chunk" | "pattern" | "custom";

const IRREGULAR: Record<string, string> = {
  went: "go", gone: "go", goes: "go", better: "good", best: "good",
  children: "child", men: "man", women: "woman", feet: "foot", teeth: "tooth",
  took: "take", taken: "take", made: "make", said: "say", saw: "see", seen: "see",
  came: "come", gave: "give", given: "give", thought: "think", bought: "buy",
  brought: "bring", taught: "teach", caught: "catch", felt: "feel", left: "leave",
  kept: "keep", slept: "sleep", met: "meet", sat: "sit", ran: "run", wrote: "write",
  written: "write", spoke: "speak", spoken: "speak", chose: "choose", drove: "drive",
  ate: "eat", drank: "drink", began: "begin", broke: "break", forgot: "forget",
  understood: "understand", became: "become", found: "find", told: "tell",
  became_: "become", was: "be", were: "be", is: "be", are: "be", am: "be",
  has: "have", had: "have", does: "do", did: "do", done: "do",
};

/** 词形候选原形：屈折还原（-s/-es/-ies/-ed/-ing/-er/-est + 不规则表）。 */
export function lemmaCandidates(raw: string): string[] {
  const w = raw.toLowerCase().replace(/[^a-z'-]/g, "").replace(/^'+|'+$/g, "");
  if (!w) return [];
  const out = new Set<string>([w]);
  const irr = IRREGULAR[w];
  if (irr) out.add(irr);
  if (w.endsWith("'s")) out.add(w.slice(0, -2));
  if (w.endsWith("ies") && w.length > 3) out.add(`${w.slice(0, -3)}y`);
  if (w.endsWith("es") && w.length > 3) out.add(w.slice(0, -2));
  if (w.endsWith("s") && w.length > 2) out.add(w.slice(0, -1));
  if (w.endsWith("ied") && w.length > 4) out.add(`${w.slice(0, -3)}y`);
  if (w.endsWith("ed") && w.length > 3) {
    out.add(w.slice(0, -2));
    out.add(w.slice(0, -1));
    const stem = w.slice(0, -2);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) out.add(stem.slice(0, -1));
  }
  if (w.endsWith("ing") && w.length > 4) {
    out.add(w.slice(0, -3));
    out.add(`${w.slice(0, -3)}e`);
    const stem = w.slice(0, -3);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) out.add(stem.slice(0, -1));
  }
  if (w.endsWith("er") && w.length > 3) { out.add(w.slice(0, -2)); out.add(w.slice(0, -1)); }
  if (w.endsWith("est") && w.length > 4) { out.add(w.slice(0, -3)); out.add(w.slice(0, -2)); }
  if (w.endsWith("ly") && w.length > 3) out.add(w.slice(0, -2));
  return [...out];
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
}

/** 文本是否用到了该条目（词：原形匹配；词块/句型：核心词序列出现）。 */
export function textUsesItem(text: string, title: string): boolean {
  const tokens = tokenize(text);
  const lemmas = new Set(tokens.flatMap(lemmaCandidates));
  const titleTokens = tokenize(title).filter(
    (t) => !["sb", "sth", "someone", "something", "one", "a", "an", "the", "to"].includes(t),
  );
  if (titleTokens.length === 0) return false;
  if (titleTokens.length === 1) {
    const t = titleTokens[0] as string;
    return lemmas.has(t) || lemmaCandidates(t).some((c) => lemmas.has(c));
  }
  // 多词：至少核心词（前两个实词）都出现，容忍槽位替换与屈折。
  const core = titleTokens.slice(0, 3);
  return core.every((t) => lemmas.has(t) || lemmaCandidates(t).some((c) => lemmas.has(c)));
}

export async function markActive(
  ctx: Ctx,
  kind: P0Kind,
  itemId: string,
  source: string,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select()
    .from(schema.activeMarks)
    .where(and(eq(schema.activeMarks.kind, kind), eq(schema.activeMarks.itemId, itemId)));
  const now = new Date();
  if (existing[0]) {
    await db
      .update(schema.activeMarks)
      .set({ useCount: existing[0].useCount + 1, lastAt: now, source })
      .where(and(eq(schema.activeMarks.kind, kind), eq(schema.activeMarks.itemId, itemId)));
    return false;
  }
  await db.insert(schema.activeMarks).values({
    kind, itemId, source, useCount: 1, firstAt: now, lastAt: now,
  });
  return true;
}

/** 复述/写作自由文本扫描：只点亮已学条目（识别→主动），返回新点亮数。 */
export async function scanActiveFromText(
  ctx: Ctx,
  text: string,
  source: string,
): Promise<number> {
  if (!text.trim()) return 0;
  const db = ctx.db<typeof schema>();
  const { wordById, chunkById, patternById } = await dataset();
  const tokens = tokenize(text);
  const lemmas = new Set(tokens.flatMap(lemmaCandidates));
  let lit = 0;
  const wp = await db.select().from(schema.wordProgress);
  for (const p of wp) {
    if (!(p.reps > 0 || p.familiarity === "known")) continue;
    const w = wordById.get(p.wordId);
    if (w && lemmas.has(w.word.toLowerCase())) {
      if (await markActive(ctx, "word", String(p.wordId), source)) lit += 1;
    }
  }
  const cp = await db.select().from(schema.chunkProgress);
  for (const p of cp) {
    if (!(p.reps > 0 || p.familiarity === "known")) continue;
    const c = chunkById.get(p.chunkId);
    if (c && textUsesItem(text, c.chunk)) {
      if (await markActive(ctx, "chunk", p.chunkId, source)) lit += 1;
    }
  }
  const pp = await db.select().from(schema.patternProgress);
  for (const p of pp) {
    if (!(p.reps > 0 || p.familiarity === "known")) continue;
    const pat = patternById.get(p.patternId);
    if (pat && textUsesItem(text, pat.pattern)) {
      if (await markActive(ctx, "pattern", p.patternId, source)) lit += 1;
    }
  }
  return lit;
}

// ---------- 错误日志分层 ----------
// A 影响理解（句型/语序/表达）· B 影响自然（搭配/介词/释义）· C 小错（拼写/词形）
// 判不了归 B，用户可手动改层。
export function layerFor(errorType: string, kind: string): "A" | "B" | "C" {
  if (["spelling", "readfill", "dictation", "spell", "write"].includes(errorType)) return "C";
  if (kind === "pattern" || ["writing", "speaking", "chunk-quiz", "longSentence", "syntax", "connectors"].includes(errorType)) return "A";
  if (["chunk", "cloze", "match", "phonics", "confusable", "morphology", "morph-root", "morph-prefix", "morph-suffix", "morph-ed-ing", "function", "reading", "listening"].includes(errorType)) return "B";
  return "B";
}

export const ERROR_TYPE_LABELS: Record<string, string> = {
  meaning: "释义", zh2en: "选词", readfill: "词形", spelling: "拼写",
  cloze: "填空", chunk: "词块句型", listening: "听力", reading: "阅读",
  speaking: "口语", writing: "写作", mixed: "混合", listen: "随身听不熟",
  dictation: "听写", match: "配对", choose: "选步", spell: "拼步",
  read: "读步", write: "写步", again: "忘了", knowledge: "知识题",
  phonics: "拼读判型", confusable: "易混辨析", longSentence: "长句拆解", morphology: "词根词缀",
  "morph-root": "构词·词根", "morph-prefix": "构词·前缀",
  "morph-suffix": "构词·后缀", "morph-ed-ing": "构词·-ed/-ing",
  task: "任务练习",
  sentence: "句子练习", passage: "短文阅读", dialogue: "情景对话",
  syntax: "造句法", function: "功能词", connectors: "连接词",
};

export async function recordError(
  ctx: Ctx,
  args: {
    kind: string;
    itemId: string;
    title: string;
    correctText: string;
    errorType: string;
    sourceMode: string;
    localDate: string;
    wrongText?: string;
  },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const existing = (
    await db
      .select()
      .from(schema.errorLog)
      .where(
        and(
          eq(schema.errorLog.kind, args.kind),
          eq(schema.errorLog.itemId, args.itemId),
          eq(schema.errorLog.errorType, args.errorType),
          eq(schema.errorLog.resolved, 0),
        ),
      )
  )[0];
  const now = new Date();
  if (existing) {
    await db
      .update(schema.errorLog)
      .set({
        hitCount: existing.hitCount + 1,
        localDate: args.localDate,
        stage: 0,
        dueDate: shiftDate(args.localDate, 1),
        // 题面信息随最新一次错误刷新，旧标题/正解不长期残留。
        title: args.title,
        correctText: args.correctText,
        layer: layerFor(args.errorType, args.kind),
        sourceMode: args.sourceMode,
        wrongText: args.wrongText ?? existing.wrongText,
        updatedAt: now,
      })
      .where(eq(schema.errorLog.id, existing.id));
    return;
  }
  await db.insert(schema.errorLog).values({
    kind: args.kind,
    itemId: args.itemId,
    title: args.title,
    wrongText: args.wrongText ?? "",
    correctText: args.correctText,
    errorType: args.errorType,
    layer: layerFor(args.errorType, args.kind),
    sourceMode: args.sourceMode,
    localDate: args.localDate,
    stage: 0,
    dueDate: shiftDate(args.localDate, 1),
    resolved: 0,
    hitCount: 1,
    createdAt: now,
    updatedAt: now,
  });
}

export async function itemTitleCorrect(
  ctx: Ctx,
  kind: string,
  itemId: string,
): Promise<{ title: string; correctText: string }> {
  const { wordById, chunkById, patternById } = await dataset();
  if (kind === "word") {
    const w = wordById.get(Number(itemId));
    return { title: w?.word ?? itemId, correctText: w ? `${w.word} · ${w.meaningsZh}` : itemId };
  }
  if (kind === "chunk") {
    const c = chunkById.get(itemId);
    return { title: c?.chunk ?? itemId, correctText: c ? `${c.chunk} · ${c.meaningsZh}` : itemId };
  }
  if (kind === "pattern") {
    const p = patternById.get(itemId);
    return { title: p?.pattern ?? itemId, correctText: p ? `${p.pattern} · ${p.meaningsZh}` : itemId };
  }
  if (kind === "custom") {
    const db = ctx.db<typeof schema>();
    const row = (await db.select().from(schema.customItems).where(eq(schema.customItems.id, itemId)))[0];
    return { title: row?.word ?? itemId, correctText: row ? `${row.word} · ${row.meaningsZh}` : itemId };
  }
  return { title: itemId, correctText: itemId };
}
