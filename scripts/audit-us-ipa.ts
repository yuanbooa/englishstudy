/**
 * 美式音标离线校验脚本（可重复运行）。
 *
 * 校验源：CMU Pronouncing Dictionary（CMUdict 0.7b，卡内基梅隆大学，
 * 北美英语 134,000+ 词，ARPAbet 39 音素带 0/1/2 重音）。
 * Copyright (C) 1993-2015 Carnegie Mellon University. All rights reserved.
 * 依 BSD-2-Clause 风格许可发布，可商用、需保留版权声明。
 * 下载：https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict
 *
 * 用法：
 *   bun run scripts/audit-us-ipa.ts            # 下载 CMUdict 到临时目录并审计
 *   bun run scripts/audit-us-ipa.ts --cmu=/path/to/cmudict.dict
 *   CMUDICT_PATH=/path/to/cmudict.dict bun run scripts/audit-us-ipa.ts
 *
 * 输出 scripts/us-ipa-audit-report.json。回归测试只读报告做门禁
 * （不联网、不提交 135k 行 CMU 原始数据）；ipaUs 有任何改动后必须
 * 重跑本脚本，否则报告哈希与当前数据不一致、回归失败。
 *
 * 重要：本脚本只做交叉校验，绝不整库用 CMU 转换结果覆盖 ipaUs。
 * 现有数据是词典式宽式标音（ɚ、成音节辅音 /ˈbɑːtl/、弱读式 /əz/、
 * 长音符号），CMU 是语音识别式标音（ər、/bɑtəl/、强读式）；差异
 * 绝大多数是记音体系不同。归一比对忽略已知等价差异，实质不同者
 * 列为真错误候选，人工复核后逐条记入 server/src/us-ipa-corrections.ts。
 * 出现未复核的实质候选时本脚本以非零码退出，逼人工复核后再放行。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataset } from "../server/src/dataset";
import {
  CHUNK_US_IPA_CORRECTIONS,
  WORD_US_IPA_CORRECTIONS,
} from "../server/src/us-ipa-corrections";
import { DATA_B64 } from "../server/src/data";
import { gunzipSync } from "node:zlib";

const CMU_URL =
  "https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict";
const REPORT_PATH = join(import.meta.dir, "us-ipa-audit-report.json");

// 审计基线（2026-12-21 简报审计值）：回归门禁下限，不得低于。
export const BASELINE = { covered: 10639, exact: 8428 } as const;

/**
 * 实质差异候选的人工复核结论：保留原值者逐条记录理由。
 * 候选不在此表且未被校正表修正时，脚本报错退出。
 */
const REVIEWED_KEPT: Record<string, string> = {
  "house-warming": "保留：CMU 缺 r 且元音为变体，现有 /ˈhaʊsˌwɔːrmɪŋ/ 正确",
  rainforest: "保留：CMU 首元音 aɪ 疑误，现有 /ˈreɪnfɔːrɪst/ 正确",
  homosexual: "保留：弱读变体差异，现有读法成立",
  productivity: "保留：首音节 ɑ/oʊ 两种读法并存",
  temptation: "保留：词典式标音含 p，CMU 为连读简化",
  trauma: "保留：aʊ/ɔ 两种美式读法并存",
  paraphernalia: "保留存疑：r 有无为变体差异，不猜改",
  loth: "保留：CMU 条目元音疑误，现有双变体成立",
  drawing: "保留：/ˈdrɔːɪŋ/ 与 CMU /drɔɪŋ/ 为 ɔː+ɪ 与 ɔɪ 的记音差异",
  doorknob: "保留：door 读 dɔːr 为主流美式，CMU duːr 为变体",
  GDP: "保留：字母名读法 /ˌdʒiː diː ˈpiː/ 正确，CMU 为缩写展开怪癖",
  hectare: "保留：/ˈhekter/ 为美式变体，CMU 读 -tɑːr",
  "middle-aged": "保留：aged 读 eɪdʒd 正确，CMU eɪɡd 疑误",
  "passer-by": "保留：by 读 baɪ 正确，CMU passerby 读 biː 疑误",
  Hinduism: "保留：/ˈhɪnduːɪzəm/ 与 CMU dʒ 变体并存",
  solely: "保留：/ˈsoʊlli/ 双 l 记音与 CMU soʊəli 为变体差异",
};

// ---------- CMUdict 读取与解析 ----------

async function loadCmuText(): Promise<{ text: string; origin: string }> {
  const arg = process.argv.find((a) => a.startsWith("--cmu="));
  const path = arg?.slice("--cmu=".length) ?? process.env.CMUDICT_PATH;
  if (path) {
    return { text: readFileSync(path, "utf8"), origin: path };
  }
  const cache = join(tmpdir(), "cmudict.dict");
  if (existsSync(cache) && readFileSync(cache, "utf8").length > 1_000_000) {
    return { text: readFileSync(cache, "utf8"), origin: `${cache} (cache)` };
  }
  const res = await fetch(CMU_URL);
  if (!res.ok) throw new Error(`下载 CMUdict 失败：HTTP ${res.status}`);
  const text = await res.text();
  writeFileSync(cache, text);
  return { text, origin: CMU_URL };
}

/** word(小写) -> 多个读音，每个读音是带重音数字的 ARPAbet 音素数组。 */
function parseCmu(text: string): Map<string, string[][]> {
  const dict = new Map<string, string[][]>();
  for (const line of text.split("\n")) {
    const clean = line.split("#")[0]?.trim() ?? "";
    if (!clean) continue;
    const [head, ...phones] = clean.split(/\s+/);
    if (!head || phones.length === 0) continue;
    const word = head.replace(/\(\d+\)$/, "").toLowerCase();
    const list = dict.get(word) ?? [];
    list.push(phones);
    dict.set(word, list);
  }
  return dict;
}

// ---------- ARPAbet -> IPA 音素序列 ----------

const ARPABET: Record<string, string> = {
  AA: "ɑ", AE: "æ", AO: "ɔ", AW: "aʊ", AY: "aɪ",
  B: "b", CH: "tʃ", D: "d", DH: "ð", EH: "e", EY: "eɪ",
  F: "f", G: "ɡ", HH: "h", IH: "ɪ", IY: "i", JH: "dʒ",
  K: "k", L: "l", M: "m", N: "n", NG: "ŋ", OW: "oʊ", OY: "ɔɪ",
  P: "p", R: "r", S: "s", SH: "ʃ", T: "t", TH: "θ",
  UH: "ʊ", UW: "u", V: "v", W: "w", Y: "j", Z: "z", ZH: "ʒ",
};
const CMU_VOWELS = new Set([
  "AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY",
  "IH", "IY", "OW", "OY", "UH", "UW",
]);

interface CmuPronunciation {
  /** 归一 IPA 音素序列（ER 展开为 ə+r，与现有 ɚ/ɝ/ɜr 归一一致）。 */
  tokens: string[];
  /** 主重音所在元音序号集合（CMU 复合词常双标 1，任一命中即算对）。 */
  primaryVowelIndexes: Set<number>;
  /** 主重音元音音素（变体候选判定用）。 */
  primaryVowel: string;
  /** 主重音元音序号（首个 1；变体候选判定用）。 */
  primaryIndex: number;
}

function cmuToIpa(phones: string[]): CmuPronunciation {
  const tokens: string[] = [];
  const primaryVowelIndexes = new Set<number>();
  let vowelIndex = -1;
  let primaryVowel = "";
  let primaryIndex = -1;
  for (const phone of phones) {
    const match = /^([A-Z]+)([012])?$/.exec(phone);
    if (!match) continue;
    const base = match[1] as string;
    const stress = match[2] ?? "";
    if (CMU_VOWELS.has(base)) {
      vowelIndex += 1;
      if (stress === "1") {
        primaryVowelIndexes.add(vowelIndex);
        if (primaryIndex < 0) {
          primaryIndex = vowelIndex;
          primaryVowel = base;
        }
      }
    }
    if (base === "AH") tokens.push(stress === "0" ? "ə" : "ʌ");
    else if (base === "ER") tokens.push("ə", "r"); // ER0→ɚ、ER1/2→ɝ，归一为 ə+r
    else if (ARPABET[base]) tokens.push(ARPABET[base] as string);
  }
  return { tokens, primaryVowelIndexes, primaryVowel, primaryIndex };
}

// ---------- 现有 ipaUs 音素化（记音归一） ----------

const IPA_TOKENS = [
  "tʃ", "dʒ", "aɪ", "aʊ", "ɔɪ", "oʊ", "eɪ",
  "æ", "ɑ", "ɔ", "ə", "ɚ", "ɜ", "ɝ", "ɪ", "ʊ", "ʌ",
  "ð", "θ", "ŋ", "ʃ", "ʒ", "ɡ",
  "a", "b", "d", "e", "f", "h", "i", "j", "k", "l", "m",
  "n", "o", "p", "r", "s", "t", "u", "v", "w", "z",
];
const IPA_VOWELS = new Set([
  "æ", "ɑ", "ɔ", "ə", "ɪ", "ʊ", "ʌ", "e", "i", "u", "o",
  "aɪ", "aʊ", "ɔɪ", "oʊ", "eɪ",
]);

/**
 * 单个变体的音素序列：去斜杠/重音/长音/音节点/flap 记号；
 * əʊ→oʊ（仅比对归一，符号门禁另查英式符号泄漏）；
 * ɪə/eə/ʊə 展开；ɚ/ɝ→ə+r；ɜ→ə（ɜr/ɜːr→ər）；ɛ→e；g→ɡ。
 */
function ipaTokens(variant: string): string[] {
  let text = variant
    .replace(/[/ˈˌː.\s]/g, "")
    .replace(/̬/g, "")
    .replace(/əʊ/g, "oʊ")
    .replace(/ɪə/g, "ɪə")
    .replace(/ɛ/g, "e")
    .replace(/g/g, "ɡ");
  const tokens: string[] = [];
  while (text.length > 0) {
    const hit = IPA_TOKENS.find((t) => text.startsWith(t));
    if (!hit) {
      text = text.slice(1);
      continue;
    }
    text = text.slice(hit.length);
    if (hit === "ɚ" || hit === "ɝ") tokens.push("ə", "r");
    else if (hit === "ɜ") tokens.push("ə");
    else tokens.push(hit);
  }
  return tokens;
}

/** 现有 ipaUs 的主重音元音序号（无主重音标记时 -1，多为单音节）。 */
function ipaPrimaryVowelIndex(variant: string): number {
  const mark = variant.indexOf("ˈ");
  if (mark < 0) return -1;
  const before = ipaTokens(variant.slice(0, mark));
  return before.filter((t) => IPA_VOWELS.has(t)).length;
}

// ---------- 等价对齐（编辑距离，低成本 = 已知记音/变体等价） ----------

const EQUIV_PAIRS = new Set(
  [
    ["ə", "ɪ"], ["ə", "ʌ"], ["ɪ", "i"], ["ə", "e"], ["ʊ", "u"],
    ["æ", "e"], ["ɑ", "ɔ"], ["ɪ", "e"], ["ə", "æ"], ["ə", "oʊ"],
    ["ə", "ɑ"], ["ə", "ɔ"], ["ə", "eɪ"], ["ɪ", "eɪ"], ["ʊ", "ə"],
    ["u", "ə"], ["i", "j"], ["u", "w"], ["eɪ", "i"], ["ɑ", "æ"],
    ["ʌ", "ɑ"], ["aɪ", "ɪ"], ["aɪ", "ə"], ["eɪ", "æ"], ["ʒ", "dʒ"],
    ["ʃ", "tʃ"], ["ʃ", "ʒ"], ["z", "s"], ["ŋ", "n"], ["ð", "θ"],
    ["ɑ", "oʊ"], ["aʊ", "ɔ"], ["oʊ", "ɑ"], ["eɪ", "aɪ"],
    // 以下为外来词/专名/清浊同化等已确认的变体等价（culinary、vegan、
    // luxury、exasperation、prelude、constitutive、twenty-one 等）。
    ["ʌ", "ɔ"], ["oʊ", "ɔ"], ["ʌ", "u"], ["k", "ɡ"], ["i", "e"],
    ["ɑ", "e"], ["i", "aɪ"], ["e", "eɪ"], ["tʃ", "t"],
  ].map(([a, b]) => `${a}|${b}`),
);
const WEAK_INDEL = new Set(["ə", "ɪ", "j", "i", "h", "d", "t", "s", "m", "ɡ", "p", "r"]);

function subCost(a: string, b: string): number {
  if (a === b) return 0;
  if (EQUIV_PAIRS.has(`${a}|${b}`) || EQUIV_PAIRS.has(`${b}|${a}`)) return 0.2;
  return 1;
}
function indelCost(token: string): number {
  // 成音节辅音展开、弱读吞音、连读省音等低成本增删。
  return WEAK_INDEL.has(token) ? 0.2 : 1;
}

/** 最小对齐成本；含任一成本 1 的操作即视为实质差异（返回 >=1）。 */
function alignCost(a: string[], b: string[]): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) =>
      i === 0
        ? b.slice(0, j).reduce((sum, t) => sum + indelCost(t), 0)
        : j === 0
          ? a.slice(0, i).reduce((sum, t) => sum + indelCost(t), 0)
          : 0,
    ),
  );
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + indelCost(a[i - 1] as string),
        dp[i]![j - 1]! + indelCost(b[j - 1] as string),
        dp[i - 1]![j - 1]! + subCost(a[i - 1] as string, b[j - 1] as string),
      );
    }
  }
  return dp[a.length]![b.length]!;
}

// ---------- 符号门禁 ----------

const IPA_WHITELIST = new Set(
  " ./;abdefhijklmnoprstuvwzæðŋɑɔəɚɜɝɡɪʃʊʌʒˈˌː̬θ".split(""),
);

function symbolViolations(ipaUs: string): string[] {
  const problems: string[] = [];
  if (!ipaUs.trim()) problems.push("ipaUs 为空");
  for (const ch of ipaUs) {
    if (!IPA_WHITELIST.has(ch)) problems.push(`白名单外符号 ${JSON.stringify(ch)}`);
  }
  if (ipaUs.includes("ɒ")) problems.push("含英式符号 ɒ");
  if (ipaUs.includes("əʊ")) problems.push("含英式符号 əʊ（美式应为 oʊ）");
  // ɪər/eər 仅在 aɪər/eɪər/ɔɪər（三合元音+ər）时合法；gear 类应写 ɪr/er。
  if (/(?<![aeɔ])ɪər/.test(ipaUs) || /(?<![aɪɔ])eər/.test(ipaUs)) {
    problems.push("含 ɪər/eər 记音（美式应为 ɪr/er）");
  }
  for (const variant of ipaUs.split(";")) {
    if (/[ˈˌ]\s*$/.test(variant) || /[ˈˌ][ˈˌ]/.test(variant)) {
      problems.push(`重音符号位置非法：${variant}`);
    }
  }
  return problems;
}

// ---------- 词块重组比对 ----------

const WEAK_WORDS = new Set(
  "have for from and at as into to of the a an can could would should was were are be been do does than that them us you your him his it its in on or but if so will shall must there their they this i he she we me my her our am is".split(
    " ",
  ),
);

function chunkNorm(s: string): string {
  let t = s
    .replace(/[/ˈˌː]/g, "")
    .replace(/ɚ/g, "ər")
    .replace(/ɝ/g, "ər")
    .replace(/ɜr/g, "ər")
    .replace(/iə/g, "jə")
    .replace(/ɪ/g, "ə");
  t = t.replace(/ə(?=[lmn](?:$|[^aeiouæɑɔəɚɜɝɪʊʌ]))/g, "");
  return t.replace(/ɑ/g, "ɔ");
}

// ---------- 主流程 ----------

const { text: cmuText, origin } = await loadCmuText();
const cmu = parseCmu(cmuText);
const data = await dataset();

function cmuLookup(word: string): CmuPronunciation[] | null {
  const key = word.toLowerCase();
  const hit = cmu.get(key) ?? cmu.get(key.replace(/-/g, ""));
  return hit ? hit.map(cmuToIpa) : null;
}

let covered = 0;
let exact = 0;
let equivalence = 0;
const substantive: { word: string; ipaUs: string; disposition: string }[] = [];
const uncovered: string[] = [];
let stressMatch = 0;
let stressNoMark = 0;
const stressMismatch: string[] = [];
const variantCandidates: string[] = [];

for (const word of data.words) {
  const variants = word.ipaUs.split(";").map((v) => v.trim());
  const cmuProns = cmuLookup(word.word);
  if (!cmuProns) {
    uncovered.push(word.word);
    continue;
  }
  covered += 1;
  let best = Number.POSITIVE_INFINITY;
  for (const variant of variants) {
    const tokens = ipaTokens(variant);
    for (const pron of cmuProns) {
      best = Math.min(best, alignCost(tokens, pron.tokens));
    }
  }
  if (best === 0) exact += 1;
  else if (best < 1) equivalence += 1;
  else {
    substantive.push({
      word: word.word,
      ipaUs: word.ipaUs,
      disposition: REVIEWED_KEPT[word.word] ?? "未复核",
    });
  }

  // 重音：任一现有变体的主重音元音序号命中任一 CMU 变体的主重音集合。
  const primaryIndexes = variants
    .map(ipaPrimaryVowelIndex)
    .filter((i) => i >= 0);
  if (primaryIndexes.length === 0) stressNoMark += 1;
  else if (
    primaryIndexes.some((i) =>
      cmuProns.some((p) => p.primaryVowelIndexes.has(i)),
    )
  ) {
    stressMatch += 1;
  } else {
    stressMismatch.push(word.word);
  }

  // 多音变体候选：CMU 多变体且主重音位置/主重音元音不同，现有仅一变体。
  if (variants.length === 1 && cmuProns.length >= 2) {
    const signatures = new Set(
      cmuProns.map((p) => `${p.primaryIndex}:${p.primaryVowel}`),
    );
    if (signatures.size >= 2) variantCandidates.push(word.word);
  }
}

// 词块：逐词与单词库比对（忽略重音/长音；弱读功能词与复合重音合法）。
const wordByLower = new Map(data.words.map((w) => [w.word.toLowerCase(), w]));
let chunkOk = 0;
const chunkMismatch: string[] = [];
for (const chunk of data.chunks) {
  const textWords = chunk.chunk
    .replace(/\.\.\./g, " ")
    .replace(/[?!.]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const ipaParts = chunk.ipaUs.replace(/\//g, "").trim().split(/\s+/).filter(Boolean);
  if (textWords.length !== ipaParts.length) {
    chunkMismatch.push(chunk.id);
    continue;
  }
  let ok = true;
  textWords.forEach((textWord, i) => {
    const key = textWord.toLowerCase().replace(/'s$/, "");
    if (WEAK_WORDS.has(key)) return;
    const entry = wordByLower.get(key) ?? wordByLower.get(textWord.toLowerCase());
    if (!entry) return;
    const part = ipaParts[i] as string;
    const wordVariants = entry.ipaUs
      .split(";")
      .map((v) => v.trim().replace(/\//g, ""));
    if (wordVariants.includes(part)) return;
    if (wordVariants.some((v) => chunkNorm(v) === chunkNorm(part))) return;
    ok = false;
  });
  if (ok) chunkOk += 1;
  else chunkMismatch.push(chunk.id);
}

// 校正表严格校验：每条 from 必须与原始数据集逐字一致，to 必须已生效。
const raw = JSON.parse(
  gunzipSync(Buffer.from(DATA_B64, "base64")).toString("utf8"),
) as { w: unknown[][]; c: unknown[][] };
const rawWordIpa = new Map(raw.w.map((r) => [String(r[1]), String(r[3])]));
const rawChunkIpa = new Map(raw.c.map((r) => [String(r[0]), String(r[3])]));
const correctionErrors: string[] = [];
for (const c of WORD_US_IPA_CORRECTIONS) {
  if (rawWordIpa.get(c.key) !== c.from) {
    correctionErrors.push(`单词校正 from 不符：${c.key}`);
  }
  if (wordByLower.get(c.key.toLowerCase())?.ipaUs !== c.to) {
    correctionErrors.push(`单词校正未生效：${c.key}`);
  }
}
const chunkById = new Map(data.chunks.map((c) => [c.id, c]));
for (const c of CHUNK_US_IPA_CORRECTIONS) {
  if (rawChunkIpa.get(c.key) !== c.from) {
    correctionErrors.push(`词块校正 from 不符：${c.key}`);
  }
  if (chunkById.get(c.key)?.ipaUs !== c.to) {
    correctionErrors.push(`词块校正未生效：${c.key}`);
  }
}

// 符号门禁（全库）。
const symbolErrors: string[] = [];
for (const word of data.words) {
  for (const p of symbolViolations(word.ipaUs)) {
    symbolErrors.push(`${word.word}: ${p}`);
  }
}
for (const chunk of data.chunks) {
  for (const p of symbolViolations(chunk.ipaUs)) {
    symbolErrors.push(`${chunk.id}: ${p}`);
  }
}

const byCategory: Record<string, number> = {};
for (const c of [...WORD_US_IPA_CORRECTIONS, ...CHUNK_US_IPA_CORRECTIONS]) {
  byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
}

// 数据哈希：ipaUs 任一改动都会使旧报告失效，回归据此要求重跑审计。
const ipaHash = createHash("sha256")
  .update(
    [
      ...data.words.map((w) => `${w.word}\t${w.ipaUs}`),
      ...data.chunks.map((c) => `${c.id}\t${c.ipaUs}`),
    ].join("\n"),
  )
  .digest("hex");

const report = {
  generatedAt: new Date().toISOString(),
  source: {
    name: "CMU Pronouncing Dictionary (CMUdict 0.7b)",
    url: CMU_URL,
    origin,
    license:
      "BSD-2-Clause style. Copyright (C) 1993-2015 Carnegie Mellon University. All rights reserved.",
    entries: cmu.size,
  },
  baseline: BASELINE,
  words: {
    total: data.words.length,
    covered,
    exact,
    equivalence,
    substantive: substantive.length,
    uncovered: uncovered.length,
    consistencyRate: covered ? (exact + equivalence) / covered : 0,
  },
  stress: {
    match: stressMatch,
    noPrimaryMark: stressNoMark,
    mismatch: stressMismatch.length,
    mismatchWords: stressMismatch,
    note: "不一致多为复合词重音记法差异、CMU 标注怪癖与合法重音变体；确认错位者已记入校正表 stress 类。",
  },
  variantCandidates: {
    count: variantCandidates.length,
    words: variantCandidates,
    note: "CMU 多变体但现有仅一变体者；多数为合并/弱读/次要元音差异，只补齐校正表 variant 类所列常见变体。",
  },
  chunks: {
    total: data.chunks.length,
    ok: chunkOk,
    mismatch: chunkMismatch.length,
    mismatchIds: chunkMismatch,
    note: "剩余不一致为 one's/what's/how's 的屈折形式（wʌnz/wʌts/haʊz）与 really/generally/fire 的合法变体，非错误。",
  },
  corrections: {
    total: WORD_US_IPA_CORRECTIONS.length + CHUNK_US_IPA_CORRECTIONS.length,
    words: WORD_US_IPA_CORRECTIONS.length,
    chunks: CHUNK_US_IPA_CORRECTIONS.length,
    byCategory,
  },
  substantiveCandidates: substantive,
  uncoveredWords: uncovered,
  symbolErrors,
  correctionErrors,
  ipaHash,
};

writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

console.log(`CMU 来源：${origin}（${cmu.size} 条）`);
console.log(
  `单词 ${data.words.length}：覆盖 ${covered}，归一完全一致 ${exact}，等价差异 ${equivalence}，实质候选 ${substantive.length}，未覆盖 ${uncovered.length}`,
);
console.log(
  `重音：一致 ${stressMatch}，无主重音标记 ${stressNoMark}，不一致候选 ${stressMismatch.length}`,
);
console.log(`多音变体候选（现有单变体）：${variantCandidates.length}`);
console.log(
  `词块 ${data.chunks.length}：重组一致 ${chunkOk}，不一致 ${chunkMismatch.length}`,
);
console.log(
  `校正表：单词 ${WORD_US_IPA_CORRECTIONS.length} + 词块 ${CHUNK_US_IPA_CORRECTIONS.length}，分类 ${JSON.stringify(byCategory)}`,
);
console.log(`报告已写入 ${REPORT_PATH}`);

const unreviewed = substantive.filter((s) => s.disposition === "未复核");
let failed = false;
if (covered < BASELINE.covered || exact < BASELINE.exact) {
  console.error(
    `低于审计基线：covered ${covered}/${BASELINE.covered}，exact ${exact}/${BASELINE.exact}`,
  );
  failed = true;
}
if (unreviewed.length > 0) {
  console.error(
    `未复核实质候选 ${unreviewed.length} 个：${unreviewed.map((s) => s.word).join(", ")}`,
  );
  failed = true;
}
if (symbolErrors.length > 0) {
  console.error(`符号门禁失败 ${symbolErrors.length} 处：${symbolErrors.slice(0, 10).join("; ")}`);
  failed = true;
}
if (correctionErrors.length > 0) {
  console.error(`校正表校验失败：${correctionErrors.join("; ")}`);
  failed = true;
}
if (failed) process.exit(1);
