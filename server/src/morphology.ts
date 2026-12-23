// 构词法注册表（P1 有机融合）：源数据 465 标签（247 词根 / 113 前缀 /
// 105 后缀）、1724 词条、6019 派生词，作为底座词的一个维度挂载，
// 不是第二套学习账：不建学习条目、不动全局进度/生熟本/调度。
//
// 筛选原则（用户定版）：清洗数据只对齐 11,000 词库——词条与派生词
// 只保留三档匹配命中底座的，未命中的生僻词一律不进应用（标签详情
// 也不展示）；词源段与联想句只随保留标签/词条走。成员数 = 标签词条
// 命中底座的唯一词数；成员=0 的标签不进专栏，其余按成员数分层：
// 核心层（⭐高频或成员≥5）/ 常用层（2–4）/ 补充层（=1），专栏默认
// 展示核心+常用，补充层筛选可见。组内按层级、⭐、成员数排序。
//
// 挂载口径与数据对账审计一致（三档）：
//   1 精确：词条词头与底座 word 逐字相同；
//   2 归一：大小写/连字符/撇号去除 + 英美拼写归一后相同；
//   3 词形还原：屈折还原（复数/过去式/-ing/比较级）后命中，
//     派生剥离（-ly/-ness 等）不计，避免误判覆盖。
// 命中词条的拆解部件/所属标签/联想挂到底座词；同一底座词多标签
// 命中全部保留。派生词同口径只保留命中底座者（家族展示可点跳）。
import { dataset, type Word } from "./dataset";
import { MORPHOLOGY_B64 } from "./morphology-data";

export type MorphLabelType = "root" | "prefix" | "suffix";
export type MorphPartRole = "prefix" | "root" | "suffix" | "other";
/** 标签层级：core 核心（⭐或成员≥5）/ common 常用（2–4）/ supplement 补充（=1）。 */
export type MorphTier = "core" | "common" | "supplement";

export interface MorphPart {
  part: string;
  gloss: string;
  role: MorphPartRole;
}

export interface MorphEntry {
  n: number;
  word: string;
  phonetic: string;
  definition: string;
  breakdown: MorphPart[];
  mnemonic: string;
  derivatives: { raw: string; word: string; baseWordId: number }[];
  note: string;
  /** 三档匹配命中的底座词 id（筛选后词条必命中）。 */
  baseWordId: number;
  /** 命中档位 1 精确 / 2 归一 / 3 词形还原。 */
  matchTier: number;
  /** 底座真值音标/释义（展示以底座为准，书中 phonetic 只作溯源）。 */
  baseIpaUk: string;
  baseIpaUs: string;
  baseMeaningsZh: string;
}

export interface MorphLabel {
  id: string;
  type: MorphLabelType;
  seq: number;
  title: string;
  form: string;
  meaningEn: string;
  meaningZh: string;
  group: string;
  star: boolean;
  category: string;
  etymology: string;
  book: number;
  page: number;
  entries: MorphEntry[];
  /** 底座内成员数：词条命中底座的唯一词数（分层门槛）。 */
  memberCount: number;
  tier: MorphTier;
  /** 成员（含派生词族）覆盖的 CEFR 范围，如 B1–C1。 */
  cefrRange: string;
}

export interface MorphLabelSummary {
  id: string;
  type: MorphLabelType;
  seq: number;
  title: string;
  form: string;
  meaningEn: string;
  meaningZh: string;
  group: string;
  star: boolean;
  category: string;
  /** 筛选后保留的词条条数（全部命中底座）。 */
  entryCount: number;
  memberCount: number;
  tier: MorphTier;
  cefrRange: string;
}

export interface MorphFamilyWord {
  wordId: number;
  word: string;
  cefr: string;
  meaningsZh: string;
  /** entry = 本标签编号词条；derivative = 派生词族。 */
  via: "entry" | "derivative";
}

export interface MorphAnnotation {
  label: MorphLabelSummary;
  entry: MorphEntry;
  family: MorphFamilyWord[];
  familyTotal: number;
}

export interface MorphRegistry {
  labels: MorphLabel[];
  byId: Map<string, MorphLabel>;
  /** 底座词 id -> 全部标注（多标签命中全部保留）。 */
  annotationsByWordId: Map<number, MorphAnnotation[]>;
  stats: {
    /** 筛选后保留：标签/三库/⭐/词条/派生词。 */
    labelCount: number;
    rootCount: number;
    prefixCount: number;
    suffixCount: number;
    starCount: number;
    entryCount: number;
    derivativeCount: number;
    /** 命中词条条次 / 唯一底座词数。 */
    hitEntries: number;
    hitWords: number;
    /** 筛选前源规模与筛掉量（零命中标签/生僻词条/生僻派生词）。 */
    sourceLabelCount: number;
    filteredLabels: number;
    sourceEntryCount: number;
    filteredEntries: number;
    sourceDerivativeCount: number;
    filteredDerivatives: number;
    /** 三层标签数。 */
    tierLabelCounts: { core: number; common: number; supplement: number };
    matchTierCounts: [number, number, number];
    groups: { type: MorphLabelType; group: string; count: number }[];
  };
}

/** 分组顺序：词根按语义场、前缀按功能、后缀按产出词性。 */
export const MORPH_GROUPS: Record<MorphLabelType, string[]> = {
  root: ["动作与过程", "感知与言说", "持有与移动", "生命与自然", "学科与工具", "其他"],
  prefix: ["否定与反向", "时间与顺序", "位置与方向", "程度与数量", "关系与立场", "其他"],
  suffix: ["变名词", "变形容词", "变动词", "变副词", "其他"],
};

interface RawPart {
  part: string;
  gloss: string;
}
interface RawEntry {
  n: number;
  word: string;
  phonetic: string;
  definition: string;
  breakdown: RawPart[];
  mnemonic: string;
  derivatives: string[];
  note: string;
}
interface RawLabel {
  id: string;
  type: MorphLabelType;
  seq: number;
  title: string;
  form: string;
  meaningEn: string;
  meaningZh: string;
  group: string;
  star: boolean;
  category: string;
  etymology: string;
  entries: RawEntry[];
  book: number;
  page: number;
}

/** 归一匹配键：大小写/连字符/撇号/空格/点去除 + 英美拼写归一。 */
export function morphNormKey(s: string): string {
  let x = s.trim().toLowerCase().replace(/[-'’\s.]/g, "");
  x = x.replace(/isations/g, "izations").replace(/isation/g, "ization");
  if (x.endsWith("ising")) x = `${x.slice(0, -5)}izing`;
  else if (x.endsWith("ised")) x = `${x.slice(0, -4)}ized`;
  else if (x.endsWith("ise")) x = `${x.slice(0, -3)}ize`;
  x = x.replace(/our/g, "or").replace(/ae/g, "e").replace(/oe/g, "e");
  if (x === "programme") x = "program";
  if (x === "cheque") x = "check";
  if (x === "grey") x = "gray";
  return x;
}

/** 屈折还原候选（复数/过去式/-ing/比较级，含双写与去 e 还原）。 */
export function morphLemmaCandidates(word: string): string[] {
  const x = word.toLowerCase();
  const out = new Set<string>();
  const add = (s: string) => {
    if (s.length >= 2) out.add(s);
  };
  const undouble = (b: string) => {
    if (b.length > 2 && b[b.length - 1] === b[b.length - 2]) {
      add(b.slice(0, -1));
    }
  };
  if (x.endsWith("ies")) add(`${x.slice(0, -3)}y`);
  if (x.endsWith("ied")) add(`${x.slice(0, -3)}y`);
  if (x.endsWith("es")) {
    add(x.slice(0, -2));
    add(x.slice(0, -1));
  } else if (x.endsWith("s") && !x.endsWith("ss")) {
    add(x.slice(0, -1));
  }
  if (x.endsWith("ing")) {
    const b = x.slice(0, -3);
    add(b);
    add(`${b}e`);
    undouble(b);
  }
  if (x.endsWith("ed")) {
    const b = x.slice(0, -2);
    add(b);
    add(`${b}e`);
    add(x.slice(0, -1));
    undouble(b);
  }
  if (x.endsWith("est")) {
    const b = x.slice(0, -3);
    add(b);
    add(`${b}e`);
    if (b.endsWith("i")) add(`${b.slice(0, -1)}y`);
    undouble(b);
  } else if (x.endsWith("er")) {
    const b = x.slice(0, -2);
    add(b);
    add(`${b}e`);
    if (b.endsWith("i")) add(`${b.slice(0, -1)}y`);
    undouble(b);
  }
  return [...out];
}

export interface MorphMatch {
  tier: 1 | 2 | 3;
  base: Word;
}

/** 三档匹配器：精确 → 归一 → 词形还原。 */
export function createMorphMatcher(words: Word[]) {
  const exact = new Map(words.map((w) => [w.word, w]));
  const byNorm = new Map<string, Word>();
  for (const w of words) {
    const k = morphNormKey(w.word);
    if (!byNorm.has(k)) byNorm.set(k, w);
  }
  return (word: string): MorphMatch | null => {
    const e = exact.get(word);
    if (e) return { tier: 1, base: e };
    const n = byNorm.get(morphNormKey(word));
    if (n) return { tier: 2, base: n };
    for (const cand of morphLemmaCandidates(word)) {
      const b = exact.get(cand) ?? byNorm.get(morphNormKey(cand));
      if (b) return { tier: 3, base: b };
    }
    return null;
  };
}

/** 部件角色：决定色块颜色。前缀琥珀 / 词根青绿 / 后缀砖红。 */
export function morphPartRoles(
  labelType: MorphLabelType,
  form: string,
  parts: RawPart[],
): MorphPartRole[] {
  const formBase = form.replace(/[-/（）()\s]/g, "").toLowerCase();
  return parts.map((p, i) => {
    const clean = p.part.replace(/[^A-Za-z]/g, "").toLowerCase();
    if (/后缀/.test(p.gloss)) return "suffix";
    if (/前缀/.test(p.gloss)) return "prefix";
    if (labelType === "prefix" && i === 0) return "prefix";
    if (labelType === "suffix" && i === parts.length - 1) return "suffix";
    if (
      labelType === "root" &&
      clean &&
      (formBase.includes(clean) || clean.includes(formBase.slice(0, 3)))
    ) {
      return "root";
    }
    if (i === 0 && parts.length > 1) return "prefix";
    if (i === parts.length - 1 && parts.length > 1) return "suffix";
    return "root";
  });
}

export function morphLabelSummary(label: MorphLabel): MorphLabelSummary {
  return {
    id: label.id,
    type: label.type,
    seq: label.seq,
    title: label.title,
    form: label.form,
    meaningEn: label.meaningEn,
    meaningZh: label.meaningZh,
    group: label.group,
    star: label.star,
    category: label.category,
    entryCount: label.entries.length,
    memberCount: label.memberCount,
    tier: label.tier,
    cefrRange: label.cefrRange,
  };
}

/** 同标签家族：编号词条 + 派生词中命中底座者，去重、排除自身。 */
function familyOf(
  label: MorphLabel,
  selfWordId: number,
  wordById: Map<number, Word>,
): MorphFamilyWord[] {
  const seen = new Set<number>([selfWordId]);
  const out: MorphFamilyWord[] = [];
  const push = (wordId: number, via: "entry" | "derivative") => {
    if (seen.has(wordId)) return;
    const w = wordById.get(wordId);
    if (!w) return;
    seen.add(wordId);
    out.push({
      wordId: w.id,
      word: w.word,
      cefr: w.cefr,
      meaningsZh: w.meaningsZh,
      via,
    });
  };
  for (const e of label.entries) push(e.baseWordId, "entry");
  for (const e of label.entries) {
    for (const d of e.derivatives) push(d.baseWordId, "derivative");
  }
  return out;
}

let cache: Promise<MorphRegistry> | null = null;

async function decode(): Promise<MorphRegistry> {
  const bin = atob(MORPHOLOGY_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const raw = JSON.parse(
    await new Response(stream).text(),
  ) as RawLabel[];
  const { words, wordById } = await dataset();
  const match = createMorphMatcher(words);

  const matchTierCounts: [number, number, number] = [0, 0, 0];
  let hitEntries = 0;
  let filteredEntries = 0;
  let sourceDerivativeCount = 0;
  let filteredDerivatives = 0;
  const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"];

  // 筛选：只保留命中底座的词条与派生词；成员=0 的标签不进专栏。
  const labels: MorphLabel[] = [];
  for (const l of raw) {
    const entries: MorphEntry[] = [];
    for (const e of l.entries) {
      sourceDerivativeCount += e.derivatives.length;
      const m = match(e.word);
      if (!m) {
        filteredEntries++;
        filteredDerivatives += e.derivatives.length;
        continue;
      }
      hitEntries++;
      matchTierCounts[m.tier - 1] = (matchTierCounts[m.tier - 1] ?? 0) + 1;
      const roles = morphPartRoles(l.type, l.form, e.breakdown);
      const derivatives: MorphEntry["derivatives"] = [];
      for (const rawText of e.derivatives) {
        const head = rawText.split(/\s+/)[0] ?? "";
        const dm = match(head);
        if (!dm) {
          filteredDerivatives++;
          continue;
        }
        derivatives.push({ raw: rawText, word: head, baseWordId: dm.base.id });
      }
      entries.push({
        n: e.n,
        word: e.word,
        phonetic: e.phonetic,
        definition: e.definition,
        breakdown: e.breakdown.map((part, i) => ({
          part: part.part,
          gloss: part.gloss,
          role: roles[i] ?? "other",
        })),
        mnemonic: e.mnemonic,
        derivatives,
        note: e.note,
        baseWordId: m.base.id,
        matchTier: m.tier,
        baseIpaUk: m.base.ipaUk,
        baseIpaUs: m.base.ipaUs,
        baseMeaningsZh: m.base.meaningsZh,
      });
    }
    const memberIds = new Set(entries.map((e) => e.baseWordId));
    if (memberIds.size === 0) continue;
    const memberCount = memberIds.size;
    const tier: MorphTier =
      l.star || memberCount >= 5
        ? "core"
        : memberCount >= 2
          ? "common"
          : "supplement";
    const cefrIdx = new Set<number>();
    const collectCefr = (wordId: number) => {
      const w = wordById.get(wordId);
      const i = w ? CEFR_ORDER.indexOf(w.cefr) : -1;
      if (i >= 0) cefrIdx.add(i);
    };
    for (const e of entries) {
      collectCefr(e.baseWordId);
      for (const d of e.derivatives) collectCefr(d.baseWordId);
    }
    const lo = Math.min(...cefrIdx);
    const hi = Math.max(...cefrIdx);
    labels.push({
      id: l.id,
      type: l.type,
      seq: l.seq,
      title: l.title,
      form: l.form,
      meaningEn: l.meaningEn,
      meaningZh: l.meaningZh,
      group: l.group,
      star: l.star,
      category: l.category,
      etymology: l.etymology,
      book: l.book,
      page: l.page,
      entries,
      memberCount,
      tier,
      cefrRange:
        lo === hi
          ? (CEFR_ORDER[lo] ?? "")
          : `${CEFR_ORDER[lo]}–${CEFR_ORDER[hi]}`,
    });
  }
  // 组内排序：层级（核心>常用>补充）→ ⭐ → 成员数 → 序号；
  // 三库与分组顺序保持语义场/功能/产出词性原序。
  const tierRank = { core: 0, common: 1, supplement: 2 } as const;
  const typeOrder = { root: 0, prefix: 1, suffix: 2 } as const;
  labels.sort(
    (a, b) =>
      typeOrder[a.type] - typeOrder[b.type] ||
      MORPH_GROUPS[a.type].indexOf(a.group) -
        MORPH_GROUPS[b.type].indexOf(b.group) ||
      tierRank[a.tier] - tierRank[b.tier] ||
      Number(b.star) - Number(a.star) ||
      b.memberCount - a.memberCount ||
      a.seq - b.seq,
  );

  const annotationsByWordId = new Map<number, MorphAnnotation[]>();
  for (const label of labels) {
    const summary = morphLabelSummary(label);
    const seenBase = new Set<number>();
    for (const entry of label.entries) {
      // 同标签同底座词多条书中词条（labor/labored、sole/sole）标注只挂一次。
      if (seenBase.has(entry.baseWordId)) continue;
      seenBase.add(entry.baseWordId);
      const family = familyOf(label, entry.baseWordId, wordById);
      const list = annotationsByWordId.get(entry.baseWordId) ?? [];
      list.push({
        label: summary,
        entry,
        family: family.slice(0, 24),
        familyTotal: family.length,
      });
      annotationsByWordId.set(entry.baseWordId, list);
    }
  }
  // 多标注排序：⭐标签优先，其次词根 > 前缀 > 后缀，再按序号。
  const typeRank = { root: 0, prefix: 1, suffix: 2 } as const;
  for (const list of annotationsByWordId.values()) {
    list.sort(
      (a, b) =>
        Number(b.label.star) - Number(a.label.star) ||
        typeRank[a.label.type] - typeRank[b.label.type] ||
        a.label.seq - b.label.seq,
    );
  }

  const groups: MorphRegistry["stats"]["groups"] = [];
  for (const type of ["root", "prefix", "suffix"] as const) {
    for (const group of MORPH_GROUPS[type]) {
      groups.push({
        type,
        group,
        count: labels.filter((l) => l.type === type && l.group === group)
          .length,
      });
    }
  }

  return {
    labels,
    byId: new Map(labels.map((l) => [l.id, l])),
    annotationsByWordId,
    stats: {
      labelCount: labels.length,
      rootCount: labels.filter((l) => l.type === "root").length,
      prefixCount: labels.filter((l) => l.type === "prefix").length,
      suffixCount: labels.filter((l) => l.type === "suffix").length,
      starCount: labels.filter((l) => l.star).length,
      entryCount: labels.reduce((a, l) => a + l.entries.length, 0),
      derivativeCount: labels.reduce(
        (a, l) => a + l.entries.reduce((x, e) => x + e.derivatives.length, 0),
        0,
      ),
      hitEntries,
      hitWords: annotationsByWordId.size,
      sourceLabelCount: raw.length,
      filteredLabels: raw.length - labels.length,
      sourceEntryCount: hitEntries + filteredEntries,
      filteredEntries,
      sourceDerivativeCount,
      filteredDerivatives,
      tierLabelCounts: {
        core: labels.filter((l) => l.tier === "core").length,
        common: labels.filter((l) => l.tier === "common").length,
        supplement: labels.filter((l) => l.tier === "supplement").length,
      },
      matchTierCounts,
      groups,
    },
  };
}

/** 注册表解码一次、进程内共享（与 dataset() 同口径）。 */
export function morphologyRegistry(): Promise<MorphRegistry> {
  if (!cache) cache = decode();
  return cache;
}

export interface MorphSearchHit {
  label: MorphLabelSummary;
  /** 命中的词条词头；标签本身命中时为 null。 */
  entryWord: string | null;
  entryDefinition: string;
  baseWordId: number | null;
  matched: string;
}

/** 专栏搜索：标签形/标题/中文义 + 词条词头/释义，跨三库。 */
export function searchMorphology(
  registry: MorphRegistry,
  query: string,
  limit = 60,
): MorphSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: MorphSearchHit[] = [];
  for (const label of registry.labels) {
    const summary = morphLabelSummary(label);
    if (
      label.form.toLowerCase().includes(q) ||
      label.title.toLowerCase().includes(q) ||
      label.meaningZh.includes(query.trim()) ||
      label.meaningEn.toLowerCase().includes(q)
    ) {
      hits.push({
        label: summary,
        entryWord: null,
        entryDefinition: "",
        baseWordId: null,
        matched: label.title,
      });
    }
    for (const entry of label.entries) {
      if (
        entry.word.toLowerCase().includes(q) ||
        entry.definition.includes(query.trim())
      ) {
        hits.push({
          label: summary,
          entryWord: entry.word,
          entryDefinition: entry.definition,
          baseWordId: entry.baseWordId,
          matched: entry.word,
        });
      }
      if (hits.length >= limit) return hits;
    }
    if (hits.length >= limit) return hits;
  }
  return hits;
}
