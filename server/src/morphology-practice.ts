// 构词法五种练习（P2 有机融合）：题目只从 P1 筛选后的标签库与
// 11,000 底座生成——未命中底座的生僻词不进题池，-ed/-ing 只做
// 题池审计确认的 12 对固定语境小题组，不为凑题量加回底座外对子
// （disappointing/satisfying 等单边词一律不出现）。
//
// 出题顺序：生词本真词优先，其次核心层、常用层（补充层默认不出
// 题，拆词猜义可筛选开启）；一组内核心层占多数且排在常用层前。
// 判分不另建账：客户端走现有 logQuiz 统一通道（词题答对只记计数、
// 答错进生词本提前抽查；标签题走 knowledge 口径只记测验与错题），
// 答错按部件归因（morph-root/prefix/suffix/ed-ing）进现有错误日志。
// 拆词猜义归因细化到部件：干扰项按部件对照构造（同词根异前缀→
// 前缀误判、同词缀异词根→词根误判、同词根异后缀→后缀误判），
// 逐选项带归因与错题文案；无法定位具体部件的干扰项回退所属标签
// 类型。词族补全不露标签形：给核心义+语境句挖空选家族词。
import type { Word } from "./dataset";
import {
  morphLabelSummary,
  type MorphEntry,
  type MorphLabel,
  type MorphLabelSummary,
  type MorphPart,
  type MorphRegistry,
  type MorphTier,
} from "./morphology";

export type MorphPracticeType = "split" | "root" | "family" | "suffix" | "ed-ing";
export type MorphAttribution =
  | "morph-root"
  | "morph-prefix"
  | "morph-suffix"
  | "morph-ed-ing";
export type MorphPracticeSource = "newbook" | MorphTier;

export const MORPH_PRACTICE_TITLES: Record<MorphPracticeType, string> = {
  split: "拆词猜义",
  root: "词根认义",
  family: "词族补全",
  suffix: "后缀判词性",
  "ed-ing": "-ed/-ing 情感方向",
};

/**
 * -ed/-ing 固定 12 对（题池审计 2026-12-22 实测：两词都在底座、
 * 释义均标 adj.、情感方向干净）。aged/ageing 非情感方向已排除；
 * disappointed/satisfied 等只有 -ed 单边在底座，不凑对子。
 */
export const ED_ING_PAIRS: readonly (readonly [string, string])[] = [
  ["bored", "boring"],
  ["excited", "exciting"],
  ["interested", "interesting"],
  ["tired", "tiring"],
  ["frightened", "frightening"],
  ["moved", "moving"],
  ["relaxed", "relaxing"],
  ["surprised", "surprising"],
  ["amazed", "amazing"],
  ["amused", "amusing"],
  ["annoyed", "annoying"],
  ["embarrassed", "embarrassing"],
];

export interface MorphPracticeQuestion {
  id: string;
  type: MorphPracticeType;
  attribution: MorphAttribution;
  tier: MorphTier;
  source: MorphPracticeSource;
  prompt: string;
  promptSub: string;
  contextZh: string;
  options: string[];
  /**
   * 逐选项归因（与 options 平行）：选错时按所选干扰项对应的部件
   * 误判记账；答案项与无法定位部件的干扰项为题目级归因（所属
   * 标签类型回退）。作答前不渲染。
   */
  optionAttributions: MorphAttribution[];
  /** 逐选项错题文案（与 options 平行，点名具体部件）。 */
  optionErrorWrongTexts: string[];
  /** 客户端即时判分字段（与选步/测验同一例外口径，作答前不渲染）。 */
  answerIndex: number;
  explain: string;
  label: MorphLabelSummary | null;
  breakdown: MorphPart[];
  mnemonic: string;
  baseWordId: number | null;
  word: string;
  gradeKind: "word" | "knowledge";
  gradeItemId: string;
  errorTitle: string;
  errorCorrectText: string;
  errorWrongText: string;
}

export interface MorphPoolStat {
  type: MorphPracticeType;
  title: string;
  /** 可出题条目数（词族为「标签×家族词」对数，-ed/-ing 为对数）。 */
  size: number;
  core: number;
  common: number;
  supplement: number;
  note: string;
}

function hashSeedText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function morphSeededShuffle<T>(values: T[], seedText: string): T[] {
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

const truncate = (s: string, max = 280) =>
  s.length > max ? `${s.slice(0, max - 1)}…` : s;

/** 书中释义去词性前缀：n.拖拉机 → 拖拉机。 */
export function cleanMorphDefinition(definition: string): string {
  return definition.replace(/^[a-z./&]+\s*/i, "").trim();
}

function firstMeaningZh(word: Word): string {
  const first = (word.meaningsZh.split("|")[0] ?? word.meaningsZh).trim();
  return cleanMorphDefinition(first);
}

/** 标签形主形：stru（struct）→ stru；-tion → -tion。 */
function primaryForm(form: string): string {
  return (form.split(/[（(]/)[0] ?? form).trim();
}

/** 标签形里的拉丁词干（判干扰项是否同族用）。 */
function formTokens(form: string): string[] {
  return (form.toLowerCase().match(/[a-z]+/g) ?? []).filter((t) => t.length >= 3);
}

function attributionOf(label: MorphLabel): MorphAttribution {
  return label.type === "root"
    ? "morph-root"
    : label.type === "prefix"
      ? "morph-prefix"
      : "morph-suffix";
}

/** 非拆词题型：逐选项归因统一为题目级归因。 */
function uniformOptionMeta(
  attribution: MorphAttribution,
  errorWrongText: string,
  options: string[],
): Pick<MorphPracticeQuestion, "optionAttributions" | "optionErrorWrongTexts"> {
  return {
    optionAttributions: options.map(() => attribution),
    optionErrorWrongTexts: options.map(() => errorWrongText),
  };
}

interface Candidate {
  key: string;
  tier: MorphTier;
  newbook: boolean;
  /** 同组去重键（同词/同标签一组只出一题）。 */
  dedupeKey: string;
  make: () => MorphPracticeQuestion;
}

interface PracticeContext {
  registry: MorphRegistry;
  words: Word[];
  wordById: Map<number, Word>;
  wordByName: Map<string, Word>;
  newBookWordIds: Set<number>;
  seed: string;
}

function labelHasNewBook(label: MorphLabel, newBook: Set<number>): boolean {
  return label.entries.some((e) => newBook.has(e.baseWordId));
}

function familyWordIds(label: MorphLabel): number[] {
  const ids = new Set<number>();
  for (const e of label.entries) {
    ids.add(e.baseWordId);
    for (const d of e.derivatives) ids.add(d.baseWordId);
  }
  return [...ids];
}

// ---------- 1. 拆词猜义 ----------
// 题池：核心+常用层标注中拆解部件 ≥2 的词条（单部件拆不开义，
// 不出题）；补充层默认不出，includeSupplement 开启后排在最后。
//
// 干扰项按部件对照构造，归因细化到具体部件：
// - 前缀对照：同词根、同后缀、异前缀词的释义（选它 = 前缀义误判）
// - 词根对照：同前缀或同后缀、异词根词的释义（选它 = 词根义误判）
// - 后缀对照：同词根、同前缀、异后缀词的释义（选它 = 后缀义误判）
// 每种角色至多一个对照干扰项；对照不足时用同标签类型/同 CEFR 的
// 普通干扰项补齐，归因回退所属标签类型（无法定位具体部件）。
type SplitRole = "prefix" | "root" | "suffix";
const SPLIT_ROLE_NAME: Record<SplitRole, string> = {
  prefix: "前缀",
  root: "词根",
  suffix: "后缀",
};
const SPLIT_ROLE_ATTRIBUTION: Record<SplitRole, MorphAttribution> = {
  prefix: "morph-prefix",
  root: "morph-root",
  suffix: "morph-suffix",
};
const SPLIT_CONTRAST_DESC: Record<SplitRole, string> = {
  prefix: "同词根异前缀",
  root: "同词缀异词根",
  suffix: "同词根异后缀",
};

function normalizedPart(part: string): string {
  return part
    .toLowerCase()
    .split(/[（(]/)[0]
    ?.replace(/[^a-z]/g, "") ?? "";
}

function partsByRole(entry: MorphEntry): Record<SplitRole, Set<string>> {
  const byRole: Record<SplitRole, Set<string>> = {
    prefix: new Set(),
    root: new Set(),
    suffix: new Set(),
  };
  for (const p of entry.breakdown) {
    if (p.role === "other") continue;
    const norm = normalizedPart(p.part);
    if (norm) byRole[p.role].add(norm);
  }
  return byRole;
}

function splitCandidates(
  ctx: PracticeContext,
  includeSupplement: boolean,
): Candidate[] {
  const pool: { label: MorphLabel; entry: MorphEntry }[] = [];
  for (const label of ctx.registry.labels) {
    if (label.tier === "supplement" && !includeSupplement) continue;
    for (const entry of label.entries) {
      if (entry.breakdown.length >= 2 && cleanMorphDefinition(entry.definition)) {
        pool.push({ label, entry });
      }
    }
  }
  const poolRoles = pool.map((p) => partsByRole(p.entry));
  return pool.map(({ label, entry }, poolIndex) => {
    const base = ctx.wordById.get(entry.baseWordId);
    const word = base?.word ?? entry.word;
    return {
      key: `split:${label.id}:${entry.n}`,
      tier: label.tier,
      newbook: ctx.newBookWordIds.has(entry.baseWordId),
      dedupeKey: `word:${entry.baseWordId}`,
      make: (): MorphPracticeQuestion => {
        const answer = cleanMorphDefinition(entry.definition);
        const fallbackWrongText = truncate(
          `拆词猜义选错：${word}（${label.form}）部件义没推出整词义`,
        );
        interface Distractor {
          text: string;
          attribution: MorphAttribution;
          wrongText: string;
        }
        const distractors: Distractor[] = [];
        const usableText = (text: string) =>
          Boolean(text) &&
          text !== answer &&
          !distractors.some((d) => d.text === text) &&
          !text.includes(answer) &&
          !answer.includes(text);
        const shuffled = morphSeededShuffle(
          pool
            .map((p, i) => ({ ...p, roles: poolRoles[i] as Record<SplitRole, Set<string>> }))
            .filter(
              (p) =>
                p.entry.baseWordId !== entry.baseWordId &&
                cleanMorphDefinition(p.entry.definition) !== answer,
            ),
          `${ctx.seed}:split-opt:${label.id}:${entry.n}`,
        );
        // 同 CEFR 优先（对照与普通干扰项共用排序键）。
        const cefrScore = (p: { entry: MorphEntry }) =>
          ctx.wordById.get(p.entry.baseWordId)?.cefr === base?.cefr ? 0 : 1;
        const targetRoles = poolRoles[poolIndex] as Record<SplitRole, Set<string>>;
        const intersects = (a: Set<string>, b: Set<string>) =>
          [...a].some((x) => b.has(x));
        const sameSet = (a: Set<string>, b: Set<string>) =>
          a.size === b.size && [...a].every((x) => b.has(x));
        const contrastRole = (
          other: Record<SplitRole, Set<string>>,
        ): SplitRole | null => {
          const shareRoot = intersects(targetRoles.root, other.root);
          const samePrefix = sameSet(targetRoles.prefix, other.prefix);
          const sameSuffix = sameSet(targetRoles.suffix, other.suffix);
          if (
            shareRoot &&
            sameSuffix &&
            !samePrefix &&
            targetRoles.prefix.size > 0
          ) {
            return "prefix";
          }
          if (
            shareRoot &&
            samePrefix &&
            !sameSuffix &&
            targetRoles.suffix.size > 0
          ) {
            return "suffix";
          }
          if (
            !shareRoot &&
            targetRoles.root.size > 0 &&
            (intersects(targetRoles.prefix, other.prefix) ||
              intersects(targetRoles.suffix, other.suffix))
          ) {
            return "root";
          }
          return null;
        };
        const specificPart = (role: SplitRole) => {
          const parts = entry.breakdown.filter((p) => p.role === role);
          // 同角色多部件时取最长的有义部件（如 ignorant 的词根
          // gnor 而非连接成分 i），点名真正的核心部件。
          const meaningful = parts.filter(
            (p) => p.gloss.trim() && p.gloss.trim() !== "构词成分",
          );
          const candidates = meaningful.length > 0 ? meaningful : parts;
          return [...candidates].sort(
            (a, b) => normalizedPart(b.part).length - normalizedPart(a.part).length,
          )[0];
        };
        // 1) 部件对照干扰项：目标词具备的每种角色至多一个。
        const rolesPresent = (["root", "prefix", "suffix"] as SplitRole[]).filter(
          (role) => targetRoles[role].size > 0,
        );
        for (const role of rolesPresent) {
          if (distractors.length >= 3) break;
          const candidates = shuffled
            .filter((p) => contrastRole(p.roles) === role)
            .sort((a, b) => cefrScore(a) - cefrScore(b));
          for (const p of candidates) {
            const text = cleanMorphDefinition(p.entry.definition);
            if (!usableText(text)) continue;
            const part = specificPart(role);
            distractors.push({
              text,
              attribution: SPLIT_ROLE_ATTRIBUTION[role],
              wrongText: truncate(
                `拆词猜义选错：${word} 的${SPLIT_ROLE_NAME[role]} ${part?.part ?? ""}${part?.gloss && part.gloss.trim() !== "构词成分" ? `（${part.gloss}）` : ""} 没推出整词义（选了${SPLIT_CONTRAST_DESC[role]}词的释义）`,
              ),
            });
            break;
          }
        }
        // 2) 普通干扰项补齐：同标签类型、同 CEFR 优先，归因回退
        // 所属标签类型（无法定位具体部件）。
        const fallbackPool = [...shuffled].sort((a, b) => {
          const score = (p: { label: MorphLabel; entry: MorphEntry }) =>
            (p.label.type === label.type ? 0 : 2) + cefrScore(p);
          return score(a) - score(b);
        });
        for (const p of fallbackPool) {
          if (distractors.length >= 3) break;
          const text = cleanMorphDefinition(p.entry.definition);
          if (!usableText(text)) continue;
          distractors.push({
            text,
            attribution: attributionOf(label),
            wrongText: fallbackWrongText,
          });
        }
        const optionMeta = morphSeededShuffle(
          [
            {
              text: answer,
              attribution: attributionOf(label),
              wrongText: fallbackWrongText,
            },
            ...distractors,
          ],
          `${ctx.seed}:split-shuffle:${label.id}:${entry.n}`,
        );
        const options = optionMeta.map((o) => o.text);
        const roleName = {
          prefix: "前缀",
          root: "词根",
          suffix: "后缀",
          other: "构词成分",
        } as const;
        const partsText = entry.breakdown
          .map((p) => `${p.part}（${p.gloss || roleName[p.role]}）`)
          .join(" + ");
        return {
          id: `split:${label.id}:${entry.n}`,
          type: "split",
          attribution: attributionOf(label),
          tier: label.tier,
          source: ctx.newBookWordIds.has(entry.baseWordId)
            ? "newbook"
            : label.tier,
          prompt: word,
          promptSub: "看拆解部件，猜整词义",
          contextZh: "",
          options,
          optionAttributions: optionMeta.map((o) => o.attribution),
          optionErrorWrongTexts: optionMeta.map((o) => o.wrongText),
          answerIndex: options.indexOf(answer),
          explain: `${word} · ${entry.definition}。${partsText} = ${answer}。所属${label.type === "root" ? "词根" : label.type === "prefix" ? "前缀" : "后缀"} ${label.form}${label.meaningZh ? `（${label.meaningZh}）` : ""}。`,
          label: morphLabelSummary(label),
          breakdown: entry.breakdown,
          mnemonic: entry.mnemonic,
          baseWordId: entry.baseWordId,
          word,
          gradeKind: "word",
          gradeItemId: String(entry.baseWordId),
          errorTitle: word,
          errorCorrectText: truncate(
            `${word} · ${entry.definition}。${partsText}`,
          ),
          errorWrongText: fallbackWrongText,
        };
      },
    };
  });
}

// ---------- 2. 词根认义 ----------
// 题池：核心+常用层词根标签（补充层成员太少、干扰项质量差，不出题）。
function rootCandidates(ctx: PracticeContext): Candidate[] {
  const roots = ctx.registry.labels.filter(
    (l) => l.type === "root" && l.tier !== "supplement" && l.meaningZh.trim(),
  );
  return roots.map((label) => ({
    key: `root:${label.id}`,
    tier: label.tier,
    newbook: labelHasNewBook(label, ctx.newBookWordIds),
    dedupeKey: `label:${label.id}`,
    make: (): MorphPracticeQuestion => {
      const answer = label.meaningZh.trim();
      const distractors: string[] = [];
      const shuffled = morphSeededShuffle(
        roots.filter((l) => l.id !== label.id && l.meaningZh.trim() !== answer),
        `${ctx.seed}:root-opt:${label.id}`,
      );
      // 干扰项优先同语义场。
      shuffled.sort(
        (a, b) =>
          (a.group === label.group ? 0 : 1) - (b.group === label.group ? 0 : 1),
      );
      for (const l of shuffled) {
        const text = l.meaningZh.trim();
        if (text && !distractors.includes(text)) distractors.push(text);
        if (distractors.length >= 3) break;
      }
      const options = morphSeededShuffle(
        [answer, ...distractors],
        `${ctx.seed}:root-shuffle:${label.id}`,
      );
      const family = label.entries
        .slice(0, 4)
        .map((e) => `${e.word} ${cleanMorphDefinition(e.definition)}`)
        .join(" · ");
      const errorWrongText = truncate(`词根认义选错：${label.form} 的核心义`);
      return {
        id: `root:${label.id}`,
        type: "root",
        attribution: "morph-root",
        tier: label.tier,
        source: labelHasNewBook(label, ctx.newBookWordIds)
          ? "newbook"
          : label.tier,
        prompt: label.form,
        promptSub: `${label.group} · 这个词根的核心义是？`,
        contextZh: "",
        options,
        ...uniformOptionMeta("morph-root", errorWrongText, options),
        answerIndex: options.indexOf(answer),
        explain: `词根 ${label.form} = ${answer}${label.meaningEn ? `（${label.meaningEn}）` : ""}。词族：${family}。`,
        label: morphLabelSummary(label),
        breakdown: [],
        mnemonic: "",
        baseWordId: null,
        word: primaryForm(label.form),
        gradeKind: "knowledge",
        gradeItemId: `morph:${label.id}`,
        errorTitle: primaryForm(label.form).replace(/^-|-$/g, ""),
        errorCorrectText: truncate(
          `词根 ${label.form} = ${answer}。词族：${family}`,
        ),
        errorWrongText,
      };
    },
  }));
}

// ---------- 3. 词族补全 ----------
// 题池：底座成员 ≥3 的标签 × 家族词（编号词条 + 派生词族，全部
// 底座内）。题面去字形匹配：不给标签形、不给给定家族词，改为
// 词根/词缀核心义提示 + 答案词底座例句完整句挖空 + 中文语境，
// 考意义推导选家族词；标签形答后才揭示。干扰项为同标签家族外
// 真实底座词（同 CEFR/同词性优先，排除同义与形似同族词，保证
// 答案唯一）。例句挖空口径与测验 cloze 一致（常见变形一并挖空、
// 派生词露词干的句子不用）；无可用语境句的对子不进题池，如实
// 缩小不凑数（当前 1668 对全部有可用语境句）。
function blankOutWord(
  sentence: string,
  word: string,
): string | null {
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const forms = [
    word,
    `${word}s`, `${word}es`, `${word}ed`, `${word}ing`, `${word}d`,
    ...(word.endsWith("e")
      ? [`${word.slice(0, -1)}ing`, `${word.slice(0, -1)}ed`]
      : []),
    ...(word.endsWith("y")
      ? [`${word.slice(0, -1)}ies`, `${word.slice(0, -1)}ied`]
      : []),
  ].sort((a, b) => b.length - a.length);
  const re = new RegExp(`\\b(?:${forms.map(esc).join("|")})\\b`, "gi");
  if (!re.test(sentence)) return null;
  const blanked = sentence.replace(re, "＿＿＿＿");
  const stem = word.toLowerCase();
  const leaks = (blanked.match(/[A-Za-z][A-Za-z'-]*/g) ?? []).some(
    (tok) => tok.toLowerCase().startsWith(stem) && tok.length > stem.length,
  );
  return leaks || new RegExp(`\\b${esc(word)}\\b`, "i").test(blanked)
    ? null
    : blanked;
}

function familyCloze(
  w: Word,
): { blanked: string; en: string; zh: string } | null {
  const blanked1 = w.example1En ? blankOutWord(w.example1En, w.word) : null;
  if (blanked1) return { blanked: blanked1, en: w.example1En, zh: w.example1Zh };
  const blanked2 = w.example2En ? blankOutWord(w.example2En, w.word) : null;
  if (blanked2) return { blanked: blanked2, en: w.example2En, zh: w.example2Zh };
  return null;
}

/** 核心义提示（不露标签形）：有核心义给核心义，无则给功能组。 */
function familyCoreHint(label: MorphLabel): string {
  const typeName =
    label.type === "root" ? "词根" : label.type === "prefix" ? "前缀" : "后缀";
  if (label.meaningZh.trim()) return `${typeName}核心义：${label.meaningZh.trim()}`;
  if (label.type === "suffix") {
    const pos = SUFFIX_POS[label.group];
    return pos ? `后缀功能：产出${pos}` : `后缀功能：${label.group}`;
  }
  return `${typeName}功能：${label.group}`;
}

function firstPosOf(w: Word): string {
  return w.meaningsZh.match(/^([a-z]+)\./i)?.[1]?.toLowerCase() ?? "";
}

function sensesOf(w: Word): string[] {
  return w.meaningsZh
    .split("|")
    .map((s) => cleanMorphDefinition(s.trim()))
    .filter(Boolean);
}

function familyCandidates(ctx: PracticeContext): Candidate[] {
  const labels = ctx.registry.labels.filter((l) => l.memberCount >= 3);
  const candidates: Candidate[] = [];
  for (const label of labels) {
    const familyIds = familyWordIds(label);
    if (familyIds.length < 3) continue;
    for (const answerId of familyIds) {
      const answerWord = ctx.wordById.get(answerId);
      if (!answerWord) continue;
      const cloze = familyCloze(answerWord);
      if (!cloze || !cloze.zh) continue;
      candidates.push({
        key: `family:${label.id}:${answerId}`,
        tier: label.tier,
        // 生词本真词 = 被补的答案词本身在生词本，不稀释优先口径。
        newbook: ctx.newBookWordIds.has(answerId),
        dedupeKey: `label:${label.id}`,
        make: (): MorphPracticeQuestion => {
          const familySet = new Set(familyIds);
          const tokens = formTokens(label.form);
          const looksSameFamily = (w: Word) => {
            const name = w.word.toLowerCase();
            if (label.type === "prefix") {
              return tokens.some((t) => name.startsWith(t));
            }
            if (label.type === "suffix") {
              return tokens.some((t) => name.endsWith(t));
            }
            return tokens.some((t) => name.includes(t));
          };
          const answerSenses = sensesOf(answerWord);
          const synonymNames = new Set(
            answerWord.synonyms
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          );
          const sentenceTokens = new Set(
            (cloze.en.toLowerCase().match(/[a-z][a-z'-]*/g) ?? []),
          );
          // 答案唯一：排除与答案释义重合或共享实义汉字的近义干扰
          // 项（如 fine 的语境里 great 也成立），以及同义关系词。
          const stopChars = new Set("的了是人事物个种等之与和或不有无为以于在");
          const hanChars = (s: string) =>
            new Set(
              [...s].filter((c) => /[\u4e00-\u9fff]/.test(c) && !stopChars.has(c)),
            );
          const answerHan = new Set(answerSenses.flatMap((s) => [...hanChars(s)]));
          const senseOverlaps = (w: Word) =>
            w.synonyms
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .includes(answerWord.word.toLowerCase()) ||
            sensesOf(w).some(
              (sense) =>
                answerSenses.some(
                  (a) =>
                    sense === a ||
                    (sense.length >= 2 && a.includes(sense)) ||
                    (a.length >= 2 && sense.includes(a)),
                ) || [...hanChars(sense)].some((c) => answerHan.has(c)),
            );
          const distractorPool = ctx.words.filter(
            (w) =>
              !familySet.has(w.id) &&
              /^[a-z]+$/.test(w.word) &&
              !looksSameFamily(w) &&
              !synonymNames.has(w.word.toLowerCase()) &&
              !sentenceTokens.has(w.word.toLowerCase()) &&
              !senseOverlaps(w),
          );
          const shuffled = morphSeededShuffle(
            distractorPool,
            `${ctx.seed}:family-opt:${label.id}:${answerId}`,
          );
          const answerPos = firstPosOf(answerWord);
          shuffled.sort((a, b) => {
            const score = (w: Word) =>
              (w.cefr === answerWord.cefr ? 0 : 2) +
              (firstPosOf(w) === answerPos ? 0 : 1);
            return score(a) - score(b);
          });
          const distractors = shuffled.slice(0, 3).map((w) => w.word);
          const options = morphSeededShuffle(
            [answerWord.word, ...distractors],
            `${ctx.seed}:family-shuffle:${label.id}:${answerId}`,
          );
          const familyText = familyIds
            .slice(0, 8)
            .map((id) => ctx.wordById.get(id)?.word ?? "")
            .filter(Boolean)
            .join(" / ");
          const typeName =
            label.type === "root" ? "词根" : label.type === "prefix" ? "前缀" : "后缀";
          const coreHint = familyCoreHint(label);
          const errorWrongText = truncate(
            `词族补全选错：${coreHint}，语境句中应选${typeName} ${label.form} 家族词 ${answerWord.word}`,
          );
          return {
            id: `family:${label.id}:${answerId}`,
            type: "family",
            attribution: attributionOf(label),
            tier: label.tier,
            source: ctx.newBookWordIds.has(answerId) ? "newbook" : label.tier,
            prompt: cloze.blanked,
            promptSub: `${coreHint} · 结合中文语境选家族词`,
            contextZh: cloze.zh,
            options,
            ...uniformOptionMeta(attributionOf(label), errorWrongText, options),
            answerIndex: options.indexOf(answerWord.word),
            explain: `${answerWord.word} · ${firstMeaningZh(answerWord)}，属${typeName} ${label.form}${label.meaningZh ? `（${label.meaningZh}）` : ""}家族。原句：${cloze.en}（${cloze.zh}）家族：${familyText}。`,
            label: morphLabelSummary(label),
            breakdown: [],
            mnemonic: "",
            baseWordId: answerId,
            word: answerWord.word,
            gradeKind: "word",
            gradeItemId: String(answerId),
            errorTitle: answerWord.word,
            errorCorrectText: truncate(
              `${answerWord.word} · ${firstMeaningZh(answerWord)}（${typeName} ${label.form} 家族：${familyText}）`,
            ),
            errorWrongText,
          };
        },
      });
    }
  }
  return candidates;
}

// ---------- 4. 后缀判词性 ----------
// 题池：核心+常用层后缀中产出词性明确者（变名词/形容词/动词/副词）；
// 「其他」组与同形多词性的 -y（名词/形容词两标签）遮根后有歧义，
// 不出题。
const SUFFIX_POS: Record<string, string> = {
  变名词: "名词",
  变形容词: "形容词",
  变动词: "动词",
  变副词: "副词",
};

function suffixCandidates(ctx: PracticeContext): Candidate[] {
  const suffixes = ctx.registry.labels.filter((l) => l.type === "suffix");
  const groupsByForm = new Map<string, Set<string>>();
  for (const l of suffixes) {
    const key = l.form.toLowerCase().replace(/[^a-z/]/g, "");
    const set = groupsByForm.get(key) ?? new Set<string>();
    set.add(l.group);
    groupsByForm.set(key, set);
  }
  const eligible = suffixes.filter((l) => {
    if (l.tier === "supplement") return false;
    if (!SUFFIX_POS[l.group]) return false;
    const key = l.form.toLowerCase().replace(/[^a-z/]/g, "");
    return (groupsByForm.get(key)?.size ?? 0) <= 1;
  });
  return eligible.map((label) => ({
    key: `suffix:${label.id}`,
    tier: label.tier,
    newbook: labelHasNewBook(label, ctx.newBookWordIds),
    dedupeKey: `label:${label.id}`,
    make: (): MorphPracticeQuestion => {
      const answer = SUFFIX_POS[label.group] as string;
      const options = morphSeededShuffle(
        ["名词", "动词", "形容词", "副词"],
        `${ctx.seed}:suffix-shuffle:${label.id}`,
      );
      const examples = label.entries
        .slice(0, 3)
        .map((e) => `${e.word} ${cleanMorphDefinition(e.definition)}`)
        .join(" · ");
      const errorWrongText = truncate(
        `后缀判词性选错：${label.form} 产出的词性`,
      );
      return {
        id: `suffix:${label.id}`,
        type: "suffix",
        attribution: "morph-suffix",
        tier: label.tier,
        source: labelHasNewBook(label, ctx.newBookWordIds)
          ? "newbook"
          : label.tier,
        prompt: `____ ${label.form}`,
        promptSub: "遮住词根，只看后缀：它产出的词性是？",
        contextZh: "",
        options,
        ...uniformOptionMeta("morph-suffix", errorWrongText, options),
        answerIndex: options.indexOf(answer),
        explain: `后缀 ${label.form}${label.meaningZh ? `（${label.meaningZh}）` : ""} 产出${answer}。例：${examples}。`,
        label: morphLabelSummary(label),
        breakdown: [],
        mnemonic: "",
        baseWordId: null,
        word: label.form,
        gradeKind: "knowledge",
        gradeItemId: `morph:${label.id}`,
        errorTitle: primaryForm(label.form).replace(/^-|-$/g, ""),
        errorCorrectText: truncate(
          `后缀 ${label.form} 产出${answer}。例：${examples}`,
        ),
        errorWrongText,
      };
    },
  }));
}

// ---------- 5. -ed/-ing 情感方向（12 对固定小题组） ----------
// 题干用底座例句挖空（moved/moving 例句本身是形容词语境）；
// 每对一题，方向由种子决定，生词本中的一侧优先作目标词。
function edIngCandidates(ctx: PracticeContext): Candidate[] {
  const candidates: Candidate[] = [];
  for (const [edName, ingName] of ED_ING_PAIRS) {
    const ed = ctx.wordByName.get(edName);
    const ing = ctx.wordByName.get(ingName);
    if (!ed || !ing) continue;
    const clozeOf = (w: Word) =>
      w.example1En.replace(new RegExp(`\\b${w.word}\\b`, "i"), "____");
    if (!clozeOf(ed).includes("____") || !clozeOf(ing).includes("____")) {
      continue;
    }
    const edInBook = ctx.newBookWordIds.has(ed.id);
    const ingInBook = ctx.newBookWordIds.has(ing.id);
    candidates.push({
      key: `ed-ing:${edName}/${ingName}`,
      tier: "core",
      newbook: edInBook || ingInBook,
      dedupeKey: `pair:${edName}/${ingName}`,
      make: (): MorphPracticeQuestion => {
        const targetIsEd =
          edInBook !== ingInBook
            ? edInBook
            : hashSeedText(`${ctx.seed}:ed-ing:${edName}`) % 2 === 0;
        const target = targetIsEd ? ed : ing;
        const other = targetIsEd ? ing : ed;
        const options = morphSeededShuffle(
          [ed.word, ing.word],
          `${ctx.seed}:ed-ing-shuffle:${edName}`,
        );
        const errorWrongText = truncate(
          `-ed/-ing 方向选错：${ed.word} / ${ing.word} 语境`,
        );
        return {
          id: `ed-ing:${edName}/${ingName}`,
          type: "ed-ing",
          attribution: "morph-ed-ing",
          tier: "core",
          source: edInBook || ingInBook ? "newbook" : "core",
          prompt: clozeOf(target),
          promptSub: "感受者用 -ed，刺激源用 -ing：选对方向",
          contextZh: target.example1Zh,
          options,
          ...uniformOptionMeta("morph-ed-ing", errorWrongText, options),
          answerIndex: options.indexOf(target.word),
          explain: `${target.word} · ${firstMeaningZh(target)}。${ed.word} 是感受者的感受，${ing.word} 是刺激源的性质（${other.word} · ${firstMeaningZh(other)}）。原句：${target.example1En}`,
          label: null,
          breakdown: [],
          mnemonic: "",
          baseWordId: target.id,
          word: target.word,
          gradeKind: "word",
          gradeItemId: String(target.id),
          errorTitle: target.word,
          errorCorrectText: truncate(
            `${target.word} · ${firstMeaningZh(target)}（${ed.word} 感受者 / ${ing.word} 刺激源）`,
          ),
          errorWrongText,
        };
      },
    });
  }
  return candidates;
}

function candidatesFor(
  ctx: PracticeContext,
  type: MorphPracticeType,
  includeSupplement: boolean,
): Candidate[] {
  switch (type) {
    case "split":
      return splitCandidates(ctx, includeSupplement);
    case "root":
      return rootCandidates(ctx);
    case "family":
      return familyCandidates(ctx);
    case "suffix":
      return suffixCandidates(ctx);
    case "ed-ing":
      return edIngCandidates(ctx);
  }
}

const POOL_NOTES: Record<MorphPracticeType, string> = {
  split:
    "核心+常用层标注中拆解部件 ≥2 的词条；补充层默认不出题，可开启。单部件词条拆不开义，不进题池。干扰项按部件对照构造，选错按所选干扰项归因到具体部件（无法定位时回退所属标签）。",
  root: "核心+常用层词根标签；补充层词根不出题。干扰项优先同语义场。",
  family:
    "底座成员 ≥3 的标签 × 家族词（编号词条+派生词族，全部底座内）；题面不露标签形，给核心义+例句挖空+中文语境选家族词，干扰项为家族外真实底座词。",
  suffix:
    "核心+常用层后缀中产出词性明确者；补充层、「其他」组与同形多词性的 -y 不出题。",
  "ed-ing":
    "12 对固定题组：底座内情感方向干净的对子只有这 12 对，单边词不凑对子、不加底座外词。",
};

/** 五种题型实际题池（与审计口径对账的数字来源）。 */
export function morphologyPracticePools(
  registry: MorphRegistry,
  words: Word[],
  wordById: Map<number, Word>,
): MorphPoolStat[] {
  const ctx: PracticeContext = {
    registry,
    words,
    wordById,
    wordByName: new Map(words.map((w) => [w.word, w])),
    newBookWordIds: new Set(),
    seed: "pools",
  };
  const types: MorphPracticeType[] = ["split", "root", "family", "suffix", "ed-ing"];
  return types.map((type) => {
    const candidates = candidatesFor(ctx, type, false);
    return {
      type,
      title: MORPH_PRACTICE_TITLES[type],
      size: candidates.length,
      core: candidates.filter((c) => c.tier === "core").length,
      common: candidates.filter((c) => c.tier === "common").length,
      supplement: candidates.filter((c) => c.tier === "supplement").length,
      note: POOL_NOTES[type],
    };
  });
}

/**
 * 组一组题：生词本真词优先 → 核心层（占多数）→ 常用层 → 补充层
 * （仅拆词猜义开启时）。同词/同标签一组只出一题。
 */
export function buildMorphologyPracticeSet(args: {
  registry: MorphRegistry;
  words: Word[];
  wordById: Map<number, Word>;
  type: MorphPracticeType;
  seed: string;
  count: number;
  includeSupplement: boolean;
  newBookWordIds: Set<number>;
}): {
  pool: MorphPoolStat;
  sourceCounts: { newbook: number; core: number; common: number; supplement: number };
  questions: MorphPracticeQuestion[];
} {
  const ctx: PracticeContext = {
    registry: args.registry,
    words: args.words,
    wordById: args.wordById,
    wordByName: new Map(args.words.map((w) => [w.word, w])),
    newBookWordIds: args.newBookWordIds,
    seed: args.seed,
  };
  const candidates = candidatesFor(ctx, args.type, args.includeSupplement);
  const pool: MorphPoolStat = {
    type: args.type,
    title: MORPH_PRACTICE_TITLES[args.type],
    size: candidates.length,
    core: candidates.filter((c) => c.tier === "core").length,
    common: candidates.filter((c) => c.tier === "common").length,
    supplement: candidates.filter((c) => c.tier === "supplement").length,
    note: POOL_NOTES[args.type],
  };

  const shuffled = morphSeededShuffle(
    candidates,
    `${args.seed}:${args.type}:pool`,
  );
  const buckets: Record<MorphPracticeSource, Candidate[]> = {
    newbook: shuffled.filter((c) => c.newbook),
    core: shuffled.filter((c) => !c.newbook && c.tier === "core"),
    common: shuffled.filter((c) => !c.newbook && c.tier === "common"),
    supplement: shuffled.filter((c) => !c.newbook && c.tier === "supplement"),
  };
  const picked: Record<MorphPracticeSource, Candidate[]> = {
    newbook: [],
    core: [],
    common: [],
    supplement: [],
  };
  const usedDedupe = new Set<string>();
  const take = (bucket: MorphPracticeSource, n: number) => {
    for (const c of buckets[bucket]) {
      if (picked[bucket].length >= n) break;
      if (usedDedupe.has(c.dedupeKey)) continue;
      usedDedupe.add(c.dedupeKey);
      picked[bucket].push(c);
    }
  };
  const totalPicked = () =>
    picked.newbook.length + picked.core.length + picked.common.length + picked.supplement.length;

  take("newbook", args.count);
  const remaining = args.count - picked.newbook.length;
  if (remaining > 0) {
    if (args.type === "split" && args.includeSupplement) {
      const coreQuota = Math.ceil(remaining / 2);
      const commonQuota = Math.ceil(remaining / 4);
      take("core", coreQuota);
      take("common", commonQuota);
      take("supplement", remaining - coreQuota - commonQuota);
    } else {
      const coreQuota = Math.ceil((remaining * 5) / 8);
      take("core", coreQuota);
      take("common", remaining - coreQuota);
    }
    // 配额桶不足时按优先顺序补齐。
    for (const bucket of ["core", "common", "supplement", "newbook"] as const) {
      if (totalPicked() >= args.count) break;
      take(bucket, picked[bucket].length + (args.count - totalPicked()));
    }
  }

  const ordered = [
    ...picked.newbook,
    ...picked.core,
    ...picked.common,
    ...picked.supplement,
  ].slice(0, args.count);
  return {
    pool,
    sourceCounts: {
      newbook: picked.newbook.length,
      core: picked.core.length,
      common: picked.common.length,
      supplement: picked.supplement.length,
    },
    questions: ordered.map((c) => c.make()),
  };
}
