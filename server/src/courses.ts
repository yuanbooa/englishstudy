// 课程区核心（第 1.5 批）：词库是基座，课程只是对基座条目的有序引用。
// 内置课程由规则生成引用清单（与自定义课程同构呈现），自定义课程的引用
// 落在 course_units/course_items。进度永远只有全局一份：课程进度 =
// 引用与全局 progress 的交集实时计算，同词多课只学一次、各课都算数。
import type { Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import {
CHUNK_CATEGORY_ORDER,
PATTERN_CATEGORY_ORDER,
confidenceOf,
isDue,
loadSettings,
shiftDate,
type AnyProgressRow,
} from "./core";
import { CEFR_LEVELS, GOAL_TOPIC_BOOST, cefrIndex, dataset } from "./dataset";
import { TOPIC_LABELS, classifyCustomItem, isReferenceItemType, reconcileCourseClassification, reconcileItemClassification, type CourseType, type ItemType, type TaskType } from "./item-types";
import type { SkillChain } from "./skill-flow";
import { clearCourseTombstones } from "./tombstones";
import {
contentHash,
parseTypedImport,
type ImportCourseType,
} from "./typed-import";
import * as schema from "./schema";

export type RefKind = "word" | "chunk" | "pattern" | "custom";

export interface CourseRef {
kind: RefKind;
itemId: string;
unitId: string;
unitTitle: string;
sortOrder: number;
note: string | null;
meaningOverride: string | null;
}

export type CourseRow = typeof schema.courses.$inferSelect;

const UNIT_SIZE = 20;

interface BuiltinDef {
id: string;
name: string;
group: string;
coverColor: string;
coverIcon: string;
daily: number;
}

export const BUILTIN_COURSES: BuiltinDef[] = [
{
id: "builtin-default",
name: "我的当前队列",
group: "默认",
coverColor: "blue",
coverIcon: "compass",
daily: 12,
},
...CEFR_LEVELS.map((level, i) => ({
id: `cefr-${level}`,
name: `CEFR ${level} 词层`,
group: "CEFR 分层",
coverColor: ["green", "teal", "blue", "indigo", "purple", "pink"][i]?? "blue",
coverIcon: "layers",
daily: 12,
})),
...["备考", "职场", "口语", "学术"].map((goal, i) => ({
id: `goal-${goal}`,
name: `${goal}目标课`,
group: "目标画像",
coverColor: ["orange", "blue", "green", "purple"][i]?? "blue",
coverIcon: "target",
daily: 12,
})),
{
id: "builtin-chunks",
name: "词块课",
group: "词块与句型",
coverColor: "teal",
coverIcon: "blocks",
daily: 5,
},
{
id: "patterns-collocation",
name: "搭配句型课",
group: "词块与句型",
coverColor: "indigo",
coverIcon: "link",
daily: 5,
},
{
id: "patterns-grammar",
name: "语法句型课",
group: "词块与句型",
coverColor: "purple",
coverIcon: "braces",
daily: 5,
},
];

/** 内置课程行懒创建（只增不改）：老用户无感，当前 CEFR 队列即默认课。 */
export async function ensureBuiltinCourses(ctx: Ctx): Promise<void> {
const db = ctx.db<typeof schema>();
await loadSettings(ctx);
const existing = await db.select().from(schema.courses);
const have = new Set(existing.map((r) => r.id));
// 课程审核修复：句型课与词块课同属 chunk 类型（负荷/标签口径一致），
// 存量行在此对齐，只改类型不碰每日量/模式/进度。
for (const row of existing) {
const def = BUILTIN_COURSES.find((d) => d.id === row.id);
if (!def) continue;
const wantType = def.id === "builtin-chunks" || def.id.startsWith("patterns-") ? "chunk" : "vocabulary";
if (row.courseType !== wantType) {
await db.update(schema.courses).set({ courseType: wantType }).where(eq(schema.courses.id, row.id));
}
}
const now = new Date();
for (const [i, def] of BUILTIN_COURSES.entries()) {
if (have.has(def.id)) continue;
await db.insert(schema.courses).values({
id: def.id,
name: def.name,
type: "builtin",
builtinKey: def.id,
courseType: def.id === "builtin-chunks" || def.id.startsWith("patterns-") ? "chunk" : "vocabulary",
sourceKind: "builtin",
courseRole: "course",
coverColor: def.coverColor,
coverIcon: def.coverIcon,
dailyAmount: def.daily,
mode: "quota",
sortOrder: i,
archived: 0,
active: def.id === "builtin-default"? 1: 0,
createdAt: now,
updatedAt: now,
});
}
}


/** 起始层/目标画像派生真值（批3 双真值收口）：只认当前课、在学
 * CEFR/目标课与最近诊断建议，不再读 settings 旧字段。 */
export async function derivedProfile(ctx: Ctx): Promise<{ startCefr: string; goalProfile: string }> {
  const db = ctx.db<typeof schema>();
  const settings = await loadSettings(ctx);
  const rows = await db.select().from(schema.courses);
  const currentId = settings.currentCourseId ?? "";
  let startCefr: string | null = null;
  let goalProfile: string | null = null;
  if (currentId.startsWith("cefr-")) startCefr = currentId.slice(5);
  if (currentId.startsWith("goal-")) goalProfile = currentId.slice(5);
  if (!startCefr) {
    const activeCefr = CEFR_LEVELS.find((level) =>
      rows.some((r) => r.id === `cefr-${level}` && r.active !== 0 && r.archived === 0));
    if (activeCefr) startCefr = activeCefr;
  }
  if (!goalProfile) {
    const activeGoal = ["备考", "职场", "口语", "学术"].find((goal) =>
      rows.some((r) => r.id === `goal-${goal}` && r.active !== 0 && r.archived === 0));
    if (activeGoal) goalProfile = activeGoal;
  }
  if (!startCefr) {
    const diag = await db.select().from(schema.diagnosticResults)
      .orderBy(desc(schema.diagnosticResults.id)).limit(1);
    if (diag[0]?.suggestedStart) startCefr = diag[0].suggestedStart;
  }
  return { startCefr: startCefr ?? "A1", goalProfile: goalProfile ?? "未定" };
}

export async function getCourseRow(
ctx: Ctx,
courseId: string,
): Promise<CourseRow> {
await ensureBuiltinCourses(ctx);
const db = ctx.db<typeof schema>();
const rows = await db
.select()
.from(schema.courses)
.where(eq(schema.courses.id, courseId));
const row = rows[0];
if (!row) throw new Error("没有这门课程");
return row;
}

function withUnits(
refs: { kind: RefKind; itemId: string}[],
unitSize = UNIT_SIZE,
): CourseRef[] {
return refs.map((r, i) => {
const unitIndex = Math.floor(i / unitSize);
const start = unitIndex * unitSize + 1;
const end = Math.min(refs.length, start + unitSize - 1);
return {
...r,
unitId: `u${unitIndex}`,
unitTitle: `第 ${unitIndex + 1} 单元 · ${start}–${end}`,
sortOrder: i,
note: null,
meaningOverride: null,
};
});
}

/** 内置课引用清单：规则生成，顺序即学习顺序。 */
export async function builtinRefs(
key: string,
profile: { startCefr: string; goalProfile: string },
): Promise<CourseRef[]> {
const { words, chunks, patterns} = await dataset();
if (key === "builtin-default") {
const startIdx = cefrIndex(profile.startCefr);
const boost = new Set(GOAL_TOPIC_BOOST[profile.goalProfile] ?? []);
const list = words
.filter((w) => cefrIndex(w.cefr) >= startIdx)
.sort(
(a, b) =>
cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
b.valueScore + (boost.has(b.topic)? 2: 0) -
(a.valueScore + (boost.has(a.topic)? 2: 0)) ||
a.queueNo - b.queueNo,
);
return withUnits(list.map((w) => ({ kind: "word" as const, itemId: String(w.id)})));
}
if (key.startsWith("cefr-")) {
const level = key.slice(5);
const list = words
.filter((w) => w.cefr === level)
.sort((a, b) => b.valueScore - a.valueScore || a.queueNo - b.queueNo);
return withUnits(list.map((w) => ({ kind: "word" as const, itemId: String(w.id)})));
}
if (key.startsWith("goal-")) {
const goal = key.slice(5);
const topics = new Set(GOAL_TOPIC_BOOST[goal]?? []);
const list = words
.filter((w) => topics.has(w.topic))
.sort(
(a, b) =>
cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
b.valueScore - a.valueScore ||
a.queueNo - b.queueNo,
);
return withUnits(list.map((w) => ({ kind: "word" as const, itemId: String(w.id)})));
}
if (key === "builtin-chunks") {
const rank = (c: string) => {
const i = CHUNK_CATEGORY_ORDER.indexOf(c);
return i < 0? CHUNK_CATEGORY_ORDER.length: i;
};
const list = [...chunks].sort(
(a, b) =>
rank(a.category) - rank(b.category) ||
(a.variantOf? 1: 0) - (b.variantOf? 1: 0) ||
cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
a.chunk.localeCompare(b.chunk),
);
return withUnits(list.map((c) => ({ kind: "chunk" as const, itemId: c.id})));
}
if (key === "patterns-collocation" || key === "patterns-grammar") {
const group = key === "patterns-collocation"? "搭配句型": "语法句型";
const order = group === "搭配句型"? CHUNK_CATEGORY_ORDER: PATTERN_CATEGORY_ORDER;
const rank = (c: string) => {
const i = order.indexOf(c);
return i < 0? order.length: i;
};
const list = patterns
.filter((p) => p.group === group)
.sort(
(a, b) =>
rank(a.category) - rank(b.category) ||
cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
a.pattern.localeCompare(b.pattern),
);
return withUnits(list.map((p) => ({ kind: "pattern" as const, itemId: p.id})));
}
return [];
}

// ---------- 底座组课：条件筛选 + 搜索勾选，规则/快照二选一 ----------
// 底座有的不导入：词/词块/句型直接从基座提取引用（音标/释义/例句/
// 拼读/全局进度全保留）。规则课把筛选条件存 courses.rule_json，引用
// 每次按条件动态生成（同内置切片，进度口径一致）；快照课把命中清单
// 固化为 course_items，之后条件变化不影响本课。筛选语义为交集：
// 主题/目标/价值分只筛词（启用时词块/句型不命中），类别只筛词块/
// 句型（启用时词不命中）；picked 为搜索勾选的固定加入（并集），
// excluded 为预览里取消勾选的条目。状态筛选随进度动态变化：
// 生词本/错词规则课会随学习自动增减，这是规则课的预期行为。

export type BaseKind = "word" | "chunk" | "pattern";
export type BaseStatus = "all" | "unlearned" | "learned" | "newBook" | "wrong";

export interface BaseCourseRule {
  version: 1;
  /**
   * 整包是否已加入：筛选条件本身只决定浏览范围，默认只收 picked
   * 勾选；用户点了「整包加入」或预设包才为真，整包并入总数。
   */
  useFilter: boolean;
  kinds: BaseKind[];
  cefr: string[];
  topics: string[];
  categories: string[];
  goals: string[];
  minValue: number;
  status: BaseStatus;
  query: string;
  picked: { kind: BaseKind; itemId: string }[];
  excluded: { kind: BaseKind; itemId: string }[];
  unitSize: number;
  /** 命中上限（0 = 不限），排序后截取。 */
  limit: number;
}

export const BASE_GOALS = ["备考", "职场", "口语", "学术"] as const;
export const BASE_STATUS_LABELS: Record<BaseStatus, string> = {
  all: "全部状态",
  unlearned: "未学",
  learned: "已学",
  newBook: "生词本",
  wrong: "错词",
};

const BASE_KINDS: BaseKind[] = ["word", "chunk", "pattern"];

function cleanStringList(value: unknown, max: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const v = item.trim().slice(0, maxLen);
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

function cleanPicked(
  value: unknown,
): { kind: BaseKind; itemId: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { kind: BaseKind; itemId: string }[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { kind?: unknown; itemId?: unknown };
    const kind = row.kind;
    const itemId = typeof row.itemId === "string" ? row.itemId.trim() : "";
    if (
      (kind !== "word" && kind !== "chunk" && kind !== "pattern") ||
      !itemId ||
      itemId.length > 80
    ) {
      continue;
    }
    const key = `${kind}:${itemId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, itemId });
    if (out.length >= 2000) break;
  }
  return out;
}

/** 规则归一化：客户端/导出文件/旧数据传什么都收敛成合法规则。 */
export function normalizeBaseRule(input: unknown): BaseCourseRule {
  const raw = (input && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;
  const kinds = cleanStringList(raw.kinds, 3, 10).filter((k): k is BaseKind =>
    BASE_KINDS.includes(k as BaseKind),
  );
  const status = raw.status;
  const num = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return {
    version: 1,
    useFilter: raw.useFilter !== false,
    kinds: kinds.length > 0 ? kinds : ["word"],
    cefr: cleanStringList(raw.cefr, 6, 4).filter((level) =>
      (CEFR_LEVELS as readonly string[]).includes(level),
    ),
    topics: cleanStringList(raw.topics, 19, 30),
    categories: cleanStringList(raw.categories, 40, 30),
    goals: cleanStringList(raw.goals, 4, 10).filter((goal) =>
      (BASE_GOALS as readonly string[]).includes(goal),
    ),
    minValue: Math.max(0, Math.min(18, num(raw.minValue, 0))),
    status:
      status === "unlearned" ||
      status === "learned" ||
      status === "newBook" ||
      status === "wrong"
        ? status
        : "all",
    query: typeof raw.query === "string" ? raw.query.trim().slice(0, 80) : "",
    picked: cleanPicked(raw.picked),
    excluded: cleanPicked(raw.excluded),
    unitSize: Math.max(5, Math.min(100, Math.round(num(raw.unitSize, 20)))),
    limit: Math.max(0, Math.min(12000, Math.round(num(raw.limit, 0)))),
  };
}

export function parseBaseRule(ruleJson: string | null): BaseCourseRule | null {
  if (!ruleJson) return null;
  try {
    return normalizeBaseRule(JSON.parse(ruleJson) as unknown);
  } catch {
    return null;
  }
}

/** 规则一句话摘要（货架/详情明示这门课怎么组出来的）。 */
export function describeBaseRule(rule: BaseCourseRule): string {
  const kindLabels: Record<BaseKind, string> = {
    word: "词",
    chunk: "词块",
    pattern: "句型",
  };
  const parts: string[] = [];
  if (rule.useFilter) {
    parts.push(rule.kinds.map((k) => kindLabels[k]).join("+"));
    if (rule.cefr.length > 0) parts.push(rule.cefr.join("/"));
    // 目标/主题/价值只筛词，类别只筛词块/句型：类型没选就不报，
    // 免得残留条件让摘要与实际命中对不上。
    if (rule.kinds.includes("word")) {
      if (rule.goals.length > 0) parts.push(`${rule.goals.join("/")}目标`);
      if (rule.topics.length > 0) {
        parts.push(
          rule.topics.map((t) => TOPIC_LABELS[t] ?? t).join("/"),
        );
      }
      if (rule.minValue > 0) parts.push(`价值≥${rule.minValue}`);
    }
    if (
      (rule.kinds.includes("chunk") || rule.kinds.includes("pattern")) &&
      rule.categories.length > 0
    ) {
      parts.push(rule.categories.join("/"));
    }
    if (rule.status !== "all") parts.push(BASE_STATUS_LABELS[rule.status]);
    if (rule.query) parts.push(`含「${rule.query}」`);
    if (rule.limit > 0) parts.push(`上限 ${rule.limit}`);
  }
  if (rule.picked.length > 0) parts.push(`勾选 ${rule.picked.length} 条`);
  if (rule.excluded.length > 0) parts.push(`排除 ${rule.excluded.length} 条`);
  return parts.join(" · ") || "底座全部条目";
}

export interface BaseCandidate {
  kind: BaseKind;
  itemId: string;
  title: string;
  ipaUk: string;
  ipaUs: string;
  cefr: string;
  meaningsZh: string;
  facet: string;
  valueScore: number;
  learned: boolean;
  /** 是否在当前筛选条件整包内（整包未加入时仅作浏览标示，不计入总数）。 */
  inPack: boolean;
}

export interface BaseRuleResult {
  refs: CourseRef[];
  total: number;
  /**
   * 符合筛选条件的整包条数（未叠加勾选/排除/上限）。useFilter 关
   * （整包未加入）时也照常算，供界面明示「符合条件 N 条」；但它
   * 不计入 total——默认只收勾选，点了整包加入才并入。
   */
  filterTotal: number;
  /** 整包三类构成（同 filterTotal 口径）。 */
  filterCounts: Record<BaseKind, number>;
  /** 勾选里已在整包内的条目键（kind:itemId），标示用、不重复计数。 */
  pickedInFilter: string[];
  /** 勾选里不在已加入集合内、靠并集额外加入的条数。 */
  pickedExtra: number;
  /** 排除实际删掉的条数（勾选条目不被排除）。 */
  excludedApplied: number;
  learned: number;
  counts: Record<BaseKind, number>;
  /** 命中清单前 sampleLimit 条展示行（预览用，含已学标示）。 */
  sample: BaseCandidate[];
  topics: { value: string; label: string; count: number }[];
  categories: { value: string; count: number }[];
}

/**
 * 按规则从底座提取引用。只读：不写引用、不动进度。
 * 排序：类型（词→词块→句型）→ CEFR → 价值分/类别序 → 队列号/标题，
 * 与内置切片同一学习顺序口径。
 */
export async function evaluateBaseRule(
  ctx: Ctx,
  ruleInput: BaseCourseRule,
  mapsInput?: ProgressMaps,
  sampleLimit = 60,
): Promise<BaseRuleResult> {
  const rule = normalizeBaseRule(ruleInput);
  const maps = mapsInput ?? (await loadProgressMaps(ctx));
  const data = await dataset();
  const goalTopics = new Set<string>();
  for (const goal of rule.goals) {
    for (const topic of GOAL_TOPIC_BOOST[goal] ?? []) goalTopics.add(topic);
  }

  let wrongSet: Set<string> | null = null;
  if (rule.status === "wrong") {
    wrongSet = new Set<string>();
    const db = ctx.db<typeof schema>();
    const rows = await db
      .select({ kind: schema.errorLog.kind, itemId: schema.errorLog.itemId })
      .from(schema.errorLog)
      .where(eq(schema.errorLog.resolved, 0));
    for (const row of rows) wrongSet.add(`${row.kind}:${row.itemId}`);
  }

  interface Row extends BaseCandidate {
    topic: string;
    category: string;
    order: number;
    extra: string;
  }
  const categoryRank = (order: string[], name: string) => {
    const i = order.indexOf(name);
    return i < 0 ? order.length : i;
  };
  const rows: Row[] = [
    ...data.words.map((w) => ({
      kind: "word" as const,
      itemId: String(w.id),
      title: w.word,
      ipaUk: w.ipaUk,
      ipaUs: w.ipaUs,
      cefr: w.cefr,
      meaningsZh: w.meaningsZh,
      facet: w.topic,
      topic: w.topic,
      category: "",
      valueScore: w.valueScore,
      order: w.queueNo,
      extra: w.wordType,
      learned: isLearnedRef({ kind: "word", itemId: String(w.id) }, maps),
      inPack: false,
    })),
    ...data.chunks.map((c) => ({
      kind: "chunk" as const,
      itemId: c.id,
      title: c.chunk,
      ipaUk: c.ipaUk,
      ipaUs: c.ipaUs,
      cefr: c.cefr,
      meaningsZh: c.meaningsZh,
      facet: c.category,
      topic: "",
      category: c.category,
      valueScore: 0,
      order: categoryRank(CHUNK_CATEGORY_ORDER, c.category) * 100000,
      extra: `${c.subcategory} ${c.chunkType}`,
      learned: isLearnedRef({ kind: "chunk", itemId: c.id }, maps),
      inPack: false,
    })),
    ...data.patterns.map((p) => ({
      kind: "pattern" as const,
      itemId: p.id,
      title: p.pattern,
      ipaUk: "",
      ipaUs: "",
      cefr: p.cefr,
      meaningsZh: p.meaningsZh,
      facet: p.category,
      topic: "",
      category: p.category,
      valueScore: 0,
      order:
        (p.group === "搭配句型" ? 0 : 1000000) +
        categoryRank(
          p.group === "搭配句型" ? CHUNK_CATEGORY_ORDER : PATTERN_CATEGORY_ORDER,
          p.category,
        ) *
          100000,
      extra: `${p.group} ${p.subcategory}`,
      learned: isLearnedRef({ kind: "pattern", itemId: p.id }, maps),
      inPack: false,
    })),
  ];
  const byKey = new Map(rows.map((r) => [`${r.kind}:${r.itemId}`, r]));

  const statusOk = (row: Row): boolean => {
    if (rule.status === "all") return true;
    const p = progressOf(row, maps);
    if (rule.status === "learned") return row.learned;
    if (rule.status === "unlearned") return !row.learned;
    if (rule.status === "newBook") return p?.familiarity === "new";
    // wrong：只认未解决错误（批2）；历史 wrongCount 已解决不永久挂错词课。
    return wrongSet?.has(`${row.kind}:${row.itemId}`) ?? false;
  };
  const query = rule.query.toLowerCase();
  const filterOk = (row: Row): boolean => {
    if (!rule.kinds.includes(row.kind)) return false;
    if (rule.cefr.length > 0 && !rule.cefr.includes(row.cefr)) return false;
    // 类型专属筛选只作用于本类，绝不整类排除其他类型：目标/主题/
    // 价值只筛词（界面已标注「只筛词」），类别只筛词块/句型。
    // 旧逻辑把「有目标筛选」当成「只留词」，默认残留的备考目标会
    // 让自己挑里选了词块/句型也一条不出。
    if (row.kind === "word") {
      if (rule.topics.length > 0 && !rule.topics.includes(row.topic)) {
        return false;
      }
      if (rule.goals.length > 0 && !goalTopics.has(row.topic)) return false;
      if (rule.minValue > 0 && row.valueScore < rule.minValue) return false;
    } else if (
      rule.categories.length > 0 &&
      !rule.categories.includes(row.category)
    ) {
      return false;
    }
    if (
      query &&
      !row.title.toLowerCase().includes(query) &&
      !row.meaningsZh.includes(rule.query) &&
      !row.facet.includes(rule.query) &&
      !row.extra.includes(rule.query)
    ) {
      return false;
    }
    return statusOk(row);
  };

  // 选择模型：筛选条件只决定浏览范围，整包默认不加入——filterMatched
  // 永远算（供明示符合条件条数/已在包内标示），只有 useFilter 为真
  // （用户点了整包加入或预设包）才并入 matched 计入总数。勾选与整包
  // 取并集，已在包内的勾选不重复计数。
  const filterMatched = new Map<string, Row>();
  for (const row of rows) {
    if (filterOk(row)) filterMatched.set(`${row.kind}:${row.itemId}`, row);
  }
  const filterTotal = filterMatched.size;
  const filterCounts: Record<BaseKind, number> = { word: 0, chunk: 0, pattern: 0 };
  for (const row of filterMatched.values()) filterCounts[row.kind] += 1;
  const pickedKeys = new Set<string>();
  const pickedInFilter: string[] = [];
  const matched = rule.useFilter
    ? new Map(filterMatched)
    : new Map<string, Row>();
  let pickedExtra = 0;
  for (const picked of rule.picked) {
    const key = `${picked.kind}:${picked.itemId}`;
    const row = byKey.get(key);
    if (row) {
      if (filterMatched.has(key)) pickedInFilter.push(key);
      if (!matched.has(key)) pickedExtra += 1;
      matched.set(key, row);
      pickedKeys.add(key);
    }
  }
  let excludedApplied = 0;
  for (const excluded of rule.excluded) {
    const key = `${excluded.kind}:${excluded.itemId}`;
    if (!pickedKeys.has(key) && matched.delete(key)) excludedApplied += 1;
  }

  const kindOrder: Record<BaseKind, number> = { word: 0, chunk: 1, pattern: 2 };
  const sorted = [...matched.values()].sort(
    (a, b) =>
      kindOrder[a.kind] - kindOrder[b.kind] ||
      cefrIndex(a.cefr) - cefrIndex(b.cefr) ||
      b.valueScore - a.valueScore ||
      a.order - b.order ||
      a.title.localeCompare(b.title),
  );
  // 上限按类型构成比例分配（最大余数法，每类至少 1 条）：旧逻辑
  // 按词→词块→句型顺序截断，混合设上限时词块/句型会被整类挤掉。
  const capped = ((): Row[] => {
    if (rule.limit <= 0 || sorted.length <= rule.limit) return sorted;
    const byKind = new Map<BaseKind, Row[]>();
    for (const row of sorted) {
      const list = byKind.get(row.kind) ?? [];
      list.push(row);
      byKind.set(row.kind, list);
    }
    if (byKind.size <= 1) return sorted.slice(0, rule.limit);
    const kinds = [...byKind.keys()];
    const quota = new Map<BaseKind, number>();
    let assigned = 0;
    const remainders: { kind: BaseKind; frac: number }[] = [];
    for (const kind of kinds) {
      const exact = (rule.limit * (byKind.get(kind)?.length ?? 0)) / sorted.length;
      const base = Math.max(1, Math.floor(exact));
      quota.set(kind, base);
      assigned += base;
      remainders.push({ kind, frac: exact - Math.floor(exact) });
    }
    remainders.sort((a, b) => b.frac - a.frac);
    for (const { kind } of remainders) {
      if (assigned >= rule.limit) break;
      if ((quota.get(kind) ?? 0) < (byKind.get(kind)?.length ?? 0)) {
        quota.set(kind, (quota.get(kind) ?? 0) + 1);
        assigned += 1;
      }
    }
    while (assigned > rule.limit) {
      // 每类至少 1 条的保底可能超限，从配额最大的一类扣回。
      const kind = kinds.reduce((a, b) =>
        (quota.get(a) ?? 0) >= (quota.get(b) ?? 0) ? a : b,
      );
      if ((quota.get(kind) ?? 0) <= 1) break;
      quota.set(kind, (quota.get(kind) ?? 0) - 1);
      assigned -= 1;
    }
    const keep = new Set<string>();
    for (const kind of kinds) {
      for (const row of (byKind.get(kind) ?? []).slice(0, quota.get(kind) ?? 0)) {
        keep.add(`${row.kind}:${row.itemId}`);
      }
    }
    return sorted.filter((row) => keep.has(`${row.kind}:${row.itemId}`));
  })();
  const counts: Record<BaseKind, number> = { word: 0, chunk: 0, pattern: 0 };
  let learned = 0;
  for (const row of capped) {
    counts[row.kind] += 1;
    if (row.learned) learned += 1;
  }

  // 预览样本按类配额分组呈现：旧逻辑取排序前 N 条，混合时全是词，
  // 词块/句型在清单里根本看不见。类内：有关键词时精确/前缀命中
  // 优先（搜索勾选靠它浮出 take off 这类词块），否则学习顺序。
  const sampleRows = ((): Row[] => {
    if (sampleLimit <= 0) return [];
    const rank = (row: Row): number => {
      if (!query) return 0;
      const title = row.title.toLowerCase();
      return title === query ? 0 : title.startsWith(query) ? 1 : title.includes(query) ? 2 : 3;
    };
    const byKind = new Map<BaseKind, Row[]>();
    for (const row of capped) {
      const list = byKind.get(row.kind) ?? [];
      list.push(row);
      byKind.set(row.kind, list);
    }
    for (const list of byKind.values()) {
      if (query) {
        list.sort((a, b) => rank(a) - rank(b) || a.title.length - b.title.length);
      }
    }
    const kinds = BASE_KINDS.filter((k) => (byKind.get(k)?.length ?? 0) > 0);
    if (kinds.length <= 1) {
      const only = kinds[0];
      return (only ? (byKind.get(only) ?? []) : capped).slice(0, sampleLimit);
    }
    const quota = Math.ceil(sampleLimit / kinds.length);
    const taken = new Map<BaseKind, number>();
    let totalTaken = 0;
    for (const kind of kinds) {
      const n = Math.min(quota, byKind.get(kind)?.length ?? 0);
      taken.set(kind, n);
      totalTaken += n;
    }
    // 配额没用满（某类条数少）时把余量补给其他类，样本仍凑满上限。
    for (const kind of kinds) {
      if (totalTaken >= sampleLimit) break;
      const room = (byKind.get(kind)?.length ?? 0) - (taken.get(kind) ?? 0);
      const add = Math.min(room, sampleLimit - totalTaken);
      taken.set(kind, (taken.get(kind) ?? 0) + add);
      totalTaken += add;
    }
    return kinds.flatMap((kind) =>
      (byKind.get(kind) ?? []).slice(0, taken.get(kind) ?? 0),
    );
  })();

  const topicCounts = new Map<string, number>();
  for (const w of data.words) {
    topicCounts.set(w.topic, (topicCounts.get(w.topic) ?? 0) + 1);
  }
  const categoryCounts = new Map<string, number>();
  for (const c of data.chunks) {
    categoryCounts.set(c.category, (categoryCounts.get(c.category) ?? 0) + 1);
  }
  for (const p of data.patterns) {
    categoryCounts.set(p.category, (categoryCounts.get(p.category) ?? 0) + 1);
  }

  return {
    refs: withUnits(
      capped.map((row) => ({ kind: row.kind, itemId: row.itemId })),
      rule.unitSize,
    ),
    total: capped.length,
    filterTotal,
    filterCounts,
    pickedInFilter,
    pickedExtra,
    excludedApplied,
    learned,
    counts,
    sample: sampleRows.map((row) => ({
      kind: row.kind,
      itemId: row.itemId,
      title: row.title,
      ipaUk: row.ipaUk,
      ipaUs: row.ipaUs,
      cefr: row.cefr,
      meaningsZh: row.meaningsZh,
      facet: row.facet,
      valueScore: row.valueScore,
      learned: row.learned,
      inPack: filterMatched.has(`${row.kind}:${row.itemId}`),
    })),
    topics: [...topicCounts.entries()]
      .map(([value, count]) => ({
        value,
        label: TOPIC_LABELS[value] ?? value,
        count,
      }))
      .sort((a, b) => b.count - a.count),
    categories: [...categoryCounts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count),
  };
}

/** 一门课程的全部有序引用（内置规则生成 / 自定义读 course_items）。 */
export async function courseRefs(
ctx: Ctx,
course: CourseRow,
maps?: ProgressMaps,
profile?: { startCefr: string; goalProfile: string },
): Promise<CourseRef[]> {
if (course.type === "builtin" && course.builtinKey) {
return builtinRefs(course.builtinKey, profile ?? (await derivedProfile(ctx)));
}
// 规则课：引用按筛选条件动态生成，不落 course_items，口径同内置。
const rule = parseBaseRule(course.ruleJson);
if (rule) {
const result = await evaluateBaseRule(ctx, rule, maps, 0);
return result.refs;
}
const db = ctx.db<typeof schema>();
const units = await db
.select()
.from(schema.courseUnits)
.where(eq(schema.courseUnits.courseId, course.id))
.orderBy(asc(schema.courseUnits.sortOrder));
const unitTitle = new Map(units.map((u) => [u.id, u.title]));
const items = await db
.select()
.from(schema.courseItems)
.where(eq(schema.courseItems.courseId, course.id))
.orderBy(asc(schema.courseItems.sortOrder), asc(schema.courseItems.id));
return items.map((it) => ({
kind: it.kind,
itemId: it.itemId,
unitId: it.unitId?? "u0",
unitTitle: (it.unitId && unitTitle.get(it.unitId)) || "全部条目",
sortOrder: it.sortOrder,
note: it.note,
meaningOverride: it.meaningOverride,
}));
}

export interface ProgressMaps {
word: Map<number, AnyProgressRow>;
chunk: Map<string, AnyProgressRow>;
pattern: Map<string, AnyProgressRow>;
custom: Map<string, AnyProgressRow>;
customItems: Map<string, typeof schema.customItems.$inferSelect>;
/** 已完成阅读的短文 articleId（reading_records）：短文条目完成度口径。 */
readArticleIds: Set<string>;
}

export async function loadProgressMaps(ctx: Ctx): Promise<ProgressMaps> {
const db = ctx.db<typeof schema>();
const [wp, cp, pp, xp, xi, rr] = await Promise.all([
db.select().from(schema.wordProgress),
db.select().from(schema.chunkProgress),
db.select().from(schema.patternProgress),
db.select().from(schema.customProgress),
db.select().from(schema.customItems),
db.select({ articleId: schema.readingRecords.articleId }).from(schema.readingRecords),
]);
return {
word: new Map(wp.map((p) => [p.wordId, p])),
chunk: new Map(cp.map((p) => [p.chunkId, p])),
pattern: new Map(pp.map((p) => [p.patternId, p])),
custom: new Map(xp.map((p) => [p.customId, p])),
customItems: new Map(xi.map((p) => [p.id, p])),
readArticleIds: new Set(rr.map((r) => r.articleId)),
};
}

export function progressOf(
ref: { kind: RefKind; itemId: string},
maps: ProgressMaps,
): AnyProgressRow | undefined {
if (ref.kind === "word") return maps.word.get(Number(ref.itemId));
if (ref.kind === "chunk") return maps.chunk.get(ref.itemId);
if (ref.kind === "pattern") return maps.pattern.get(ref.itemId);
return maps.custom.get(ref.itemId);
}

/**
 * 查阅引用（rule/root 自定义条目）：陈述性参考，不进学习队列、
 * 不计每日量、不进进度分母。队列/汇总/徽章/测验范围统一用它排除。
 */
export function isReferenceRef(
ref: { kind: RefKind; itemId: string },
maps: ProgressMaps,
): boolean {
if (ref.kind !== "custom") return false;
return isReferenceItemType(maps.customItems.get(ref.itemId)?.itemType);
}

export const isLearned = (p: AnyProgressRow | undefined): boolean =>
Boolean(p && (p.reps > 0 || p.familiarity === "known"));
export const isUnlearned = (p: AnyProgressRow | undefined): boolean =>
!p || (p.reps === 0 && p.familiarity!== "known");

/**
 * 引用级已学口径：短文条目读过（reading_records 有记录）即算完成，
 * 与五步结算 reps>0 同等计入课程进度；旧 reading_records 兼容。
 */
export function isLearnedRef(
ref: { kind: RefKind; itemId: string },
maps: ProgressMaps,
): boolean {
const item = ref.kind === "custom" ? maps.customItems.get(ref.itemId) : undefined;
const prog = progressOf(ref, maps);
// 短文身份统一（批3）：custom 进度为完成真值，reading_records 只记
// 活动；有进度行时以进度判定（主旨答错 reps>0 但未 mastered 不算
// 完成），无进度行的旧记录才回退 reading_records 兼容。
if (item?.itemType === "passage" && prog) {
return prog.familiarity === "known" && (prog.status === "mastered" || prog.reps > 0);
}
if (isLearned(prog)) return true;
if (ref.kind !== "custom") return false;
if (!item || item.itemType !== "passage" || !item.payloadJson) return false;
try {
const payload = JSON.parse(item.payloadJson) as { articleId?: string };
return Boolean(payload.articleId && maps.readArticleIds.has(payload.articleId));
} catch {
return false;
}
}

export interface CourseSummary {
total: number;
learned: number;
known: number;
mastered: number;
newBook: number;
due: number;
remaining: number;
percent: number;
unitCount: number;
finishDate: string | null;
kinds: Record<RefKind, number>;
// 查阅条目数（rule/root）：不进 total/percent/每日量，详情单列。
reference: number;
}

/** 课程进度 = 引用 ∩ 全局进度，实时计算，不落任何副本。 */
export function summarizeRefs(
refs: CourseRef[],
maps: ProgressMaps,
dailyAmount: number,
localDate: string,
dueBefore: Date,
): CourseSummary {
let learned = 0;
let known = 0;
let mastered = 0;
let newBook = 0;
let due = 0;
let reference = 0;
const kinds: Record<RefKind, number> = { word: 0, chunk: 0, pattern: 0, custom: 0};
const units = new Set<string>();
const seenRefs = new Set<string>();
const uniqueRefs = refs.filter((ref) => {
const key = `${ref.kind}:${ref.itemId}`;
if (seenRefs.has(key)) return false;
seenRefs.add(key);
return true;
});
for (const ref of uniqueRefs) {
units.add(ref.unitId);
// 查阅条目（rule/root）不进进度分母与每日量，只计数单列。
if (isReferenceRef(ref, maps)) {
reference += 1;
continue;
}
kinds[ref.kind] += 1;
const p = progressOf(ref, maps);
if (isLearnedRef(ref, maps)) learned += 1;
if (p?.familiarity === "known") known += 1;
if (p?.familiarity === "known" && p.status === "mastered") mastered += 1;
if (p?.familiarity === "new") newBook += 1;
if (isDue(p, dueBefore)) due += 1;
}
const total = uniqueRefs.length - reference;
const remaining = total - learned;
// 完成日期口径（与客户端 Dashboard 推算共用）：今天算第 1 天，
// 还需天数 = ceil(剩余未学 / 每日量)，预计学完日 = 今天 + 天数 - 1。
// 每日量为 0（暂停推进）不推算，finishDate 为 null 由界面明示。
const days =
remaining <= 0 || dailyAmount <= 0
? 0
: Math.ceil(remaining / dailyAmount);
return {
total,
learned,
known,
mastered,
newBook,
due,
remaining,
percent: total > 0? Math.round((learned / total) * 1000) / 10: 0,
unitCount: units.size,
finishDate:
total === 0 || dailyAmount <= 0
? null
: remaining <= 0
? localDate
: shiftDate(localDate, days - 1),
kinds,
reference,
};
}

export async function courseSummary(
ctx: Ctx,
course: CourseRow,
maps: ProgressMaps,
localDate: string,
dueBefore: Date,
profile?: { startCefr: string; goalProfile: string },
): Promise<CourseSummary> {
const refs = await courseRefs(ctx, course, maps, profile);
return summarizeRefs(refs, maps, course.dailyAmount, localDate, dueBefore);
}

export interface RefDisplay {
title: string;
ipaUk: string;
ipaUs: string;
cefr: string;
meaningsZh: string;
exampleEn: string;
exampleZh: string;
example2En: string;
example2Zh: string;
facet: string;
valueScore: number;
}

/** 引用 → 基座条目展示（自定义词条读基座扩展区）。 */
export async function resolveRefDisplay(
ref: CourseRef,
maps: ProgressMaps,
): Promise<RefDisplay | null> {
const { wordById, chunkById, patternById} = await dataset();
if (ref.kind === "word") {
const w = wordById.get(Number(ref.itemId));
if (!w) return null;
return {
title: w.word,
ipaUk: w.ipaUk,
ipaUs: w.ipaUs,
cefr: w.cefr,
meaningsZh: ref.meaningOverride || w.meaningsZh,
exampleEn: w.example1En,
exampleZh: w.example1Zh,
example2En: w.example2En,
example2Zh: w.example2Zh,
facet: w.topic,
valueScore: w.valueScore,
};
}
if (ref.kind === "chunk") {
const c = chunkById.get(ref.itemId);
if (!c) return null;
return {
title: c.chunk,
ipaUk: c.ipaUk,
ipaUs: c.ipaUs,
cefr: c.cefr,
meaningsZh: ref.meaningOverride || c.meaningsZh,
exampleEn: c.example1En,
exampleZh: c.example1Zh,
example2En: c.example2En,
example2Zh: c.example2Zh,
facet: c.category,
valueScore: 0,
};
}
if (ref.kind === "pattern") {
const p = patternById.get(ref.itemId);
if (!p) return null;
return {
title: p.pattern,
ipaUk: "",
ipaUs: "",
cefr: p.cefr,
meaningsZh: ref.meaningOverride || p.meaningsZh,
exampleEn: p.example1En,
exampleZh: p.example1Zh,
example2En: p.example2En,
example2Zh: p.example2Zh,
facet: `${p.group} · ${p.category}`,
valueScore: 0,
};
}
const x = maps.customItems.get(ref.itemId);
if (!x) return null;
return {
title: x.word,
ipaUk: x.ipaUk,
ipaUs: x.ipaUs,
cefr: "自定义",
meaningsZh: ref.meaningOverride || x.meaningsZh,
exampleEn: x.exampleEn,
exampleZh: x.exampleZh,
example2En: "",
example2Zh: "",
facet:
x.itemType === "sentence" ? "句子"
: x.itemType === "passage" ? "短文"
: x.itemType === "dialogue" ? "情景对话"
: "自定义词条",
valueScore: 0,
};
}

// ---------- 自定义导入：解析 → 预览 → 处理未匹配 → 生成 ----------

export interface ImportEntry {
index: number;
unitTitle: string;
term: string;
meaning: string;
kindHint: string;
itemIdHint: string;
status: "matched" | "unmatched" | "duplicate";
matchedKind: RefKind | null;
matchedId: string | null;
matchedTitle: string;
matchVia: MatchVia;
inCourse: boolean;
learned: boolean;
inOtherCourses: number;
candidates: { id: number; word: string; cefr: string; meaningsZh: string}[];
itemType: ItemType;
taskType: TaskType | null;
skillChain: SkillChain | null;
ipaUk: string;
ipaUs: string;
exampleEn: string;
exampleZh: string;
note: string;
payloadJson: string | null;
line: number;
}

export interface ParsedImport {
name: string;
entries: { unitTitle: string; term: string; meaning: string; kindHint: string; itemIdHint: string}[];
}

function parseTextLine(line: string): { term: string; meaning: string} | null {
const raw = line.trim().replace(/^[-*•\d.)、\s]+/, "").trim();
if (!raw) return null;
// 制表符 / 逗号分隔（CSV 首个逗号；引号包裹简单处理）
const tabParts = raw.split("\t").map((s) => s.trim()).filter(Boolean);
if (tabParts.length >= 2) {
return { term: (tabParts[0]?? "").replace(/^"|"$/g, ""), meaning: tabParts.slice(1).join(" ")};
}
const comma = raw.match(/^"?([^",]+)"?\s*,\s*(.+)$/);
if (comma && /[一-鿿]/.test(comma[2]?? "")) {
return { term: (comma[1]?? "").trim(), meaning: (comma[2]?? "").trim()};
}
const dash = raw.match(/^(.+?)\s+[-—–:：]\s+(.+)$/);
if (dash && /[一-鿿]/.test(dash[2]?? "")) {
return { term: (dash[1]?? "").trim(), meaning: (dash[2]?? "").trim()};
}
// 英文词/短语 + 空格 + 中文释义
const mixed = raw.match(/^([A-Za-z][^一-鿿]*?)\s+([一-鿿].*)$/);
if (mixed) {
return { term: (mixed[1]?? "").trim(), meaning: (mixed[2]?? "").trim()};
}
return { term: raw, meaning: ""};
}

export function parseImportText(text: string): ParsedImport {
const trimmed = text.trim();
if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
try {
const data = JSON.parse(trimmed) as unknown;
const root = (Array.isArray(data)? { items: data}: data) as {
name?: string;
title?: string;
units?: { title?: string; name?: string; items?: unknown[]}[];
items?: unknown[];
};
const entries: ParsedImport["entries"] = [];
const pushItem = (unitTitle: string, item: unknown) => {
if (typeof item === "string") {
const parsed = parseTextLine(item);
if (parsed) entries.push({ unitTitle, term: parsed.term, meaning: parsed.meaning, kindHint: "", itemIdHint: ""});
return;
}
if (item && typeof item === "object") {
const o = item as Record<string, unknown>;
const term = String(o.term?? o.word?? o.title?? o.chunk?? o.pattern?? "").trim();
if (!term) return;
entries.push({
unitTitle,
term,
meaning: String(o.meaning?? o.meaningsZh?? o.zh?? "").trim(),
kindHint: String(o.kind?? "").trim(),
itemIdHint: String(o.itemId?? o.id?? "").trim(),
});
}
};
for (const unit of root.units?? []) {
const title = String(unit.title?? unit.name?? "单元").trim() || "单元";
for (const item of unit.items?? []) pushItem(title, item);
}
for (const item of root.items?? []) pushItem("", item);
return { name: String(root.name?? root.title?? "").trim(), entries};
} catch {
// 不是合法 JSON 就按文本解析，不静默失败
}
}
const entries: ParsedImport["entries"] = [];
let unitTitle = "";
for (const line of text.split(/\r?\n/)) {
const t = line.trim();
if (!t) continue;
const heading =
t.match(/^#{1,3}\s+(.+)$/)??
t.match(/^(unit\s*\d+.*)$/i)??
t.match(/^$/);
if (heading) {
unitTitle = (heading[1]?? "").trim();
continue;
}
const parsed = parseTextLine(t);
if (parsed && parsed.term) {
entries.push({ unitTitle, term: parsed.term, meaning: parsed.meaning, kindHint: "", itemIdHint: ""});
}
}
return { name: "", entries};
}

function editDistance(a: string, b: string): number {
const m = a.length;
const n = b.length;
if (Math.abs(m - n) > 2) return 99;
const dp = Array.from({ length: m + 1}, (_, i) => i);
for (let j = 1; j <= n; j++) {
let prev = dp[0]?? 0;
dp[0] = j;
for (let i = 1; i <= m; i++) {
const cur = dp[i]?? 0;
dp[i] = Math.min(
(dp[i]?? 0) + 1,
(dp[i - 1]?? 0) + 1,
prev + (a[i - 1] === b[j - 1]? 0: 1),
);
prev = cur;
}
}
return dp[m]?? 99;
}

function stemCandidates(term: string): string[] {
const t = term.toLowerCase();
const out = new Set<string>();
const rules: [RegExp, string][] = [
[/ies$/, "y"],
[/ied$/, "y"],
[/ing$/, ""],
[/ing$/, "e"],
[/ed$/, ""],
[/ed$/, "e"],
[/es$/, ""],
[/s$/, ""],
[/er$/, ""],
[/est$/, ""],
[/ly$/, ""],
[/ness$/, ""],
[/ment$/, ""],
[/tion$/, "te"],
[/ation$/, "ate"],
];
for (const [re, rep] of rules) {
if (re.test(t)) out.add(t.replace(re, rep));
}
// 双写辅音还原 running -> run
const dbl = t.match(/^(.+)([bcdfghjklmnpqrstvwxz])\2(ing|ed|er|est)$/);
if (dbl) out.add(`${dbl[1]}${dbl[2]}`);
return [...out].filter((s) => s.length >= 2);
}


// ---------- 底座匹配器（词表匹配真值：预览/落库/存量对账共用一份） ----------
// 底座是英式拼写（colour/metre/organise）、词块带占位符（pick up...），
// 外部词表常见美式拼写、复数/过去式/-ing、连字符/空格差异、斜杠备选
// （level / elevation）。只做屈折与拼写归一，不做派生归一（charger 不
// 归 charge、spacing 归 space 是 -ing 屈折）；归一后必须在底座真实
// 存在才算匹配，预览明示 via，绝不凭相似度乱配。

export type MatchVia =
  | "exact" | "normalized" | "spelling" | "inflection" | "alternative" | "custom" | "";

export interface BaseMatch {
  kind: "word" | "chunk" | "pattern";
  itemId: string;
  title: string;
  via: Exclude<MatchVia, "custom" | "">;
}

interface BaseEntry { kind: BaseMatch["kind"]; itemId: string; title: string }

export interface BaseIndex {
  exact: Map<string, BaseEntry[]>;
  normalized: Map<string, BaseEntry[]>;
  squashed: Map<string, BaseEntry[]>;
}

/** 归一键：小写、弯引号、连字符→空格、去尾占位符/标点、折叠空格。 */
export function normalizeMatchKey(term: string): string {
  let t = term.trim().toLowerCase().replace(/[’‘]/g, "'");
  t = t.replace(/[-–—]/g, " ");
  t = t.replace(/(\.\.\.|…)+[?!]?$/, "").trim();
  // 词块占位尾巴：sb/sth/someone/something/oneself/doing 等
  t = t.replace(/\s+(sb|sth|someone|something|oneself|doing|to do|doing sth|sb\/sth)$/, "");
  t = t.replace(/[.,;:!?]+$/, "").trim();
  return t.replace(/\s+/g, " ");
}

export async function buildBaseIndex(): Promise<BaseIndex> {
  const { words, chunks, patterns } = await dataset();
  const exact = new Map<string, BaseEntry[]>();
  const normalized = new Map<string, BaseEntry[]>();
  const squashed = new Map<string, BaseEntry[]>();
  const push = (map: Map<string, BaseEntry[]>, key: string, e: BaseEntry) => {
    if (!key) return;
    const list = map.get(key);
    if (list) { if (!list.some((x) => x.kind === e.kind && x.itemId === e.itemId)) list.push(e); }
    else map.set(key, [e]);
  };
  const add = (e: BaseEntry) => {
    push(exact, e.title.toLowerCase(), e);
    const nk = normalizeMatchKey(e.title);
    push(normalized, nk, e);
    push(squashed, nk.replace(/ /g, ""), e);
  };
  for (const w of words) add({ kind: "word", itemId: String(w.id), title: w.word });
  for (const c of chunks) add({ kind: "chunk", itemId: c.id, title: c.chunk });
  for (const p of patterns) add({ kind: "pattern", itemId: p.id, title: p.pattern });
  return { exact, normalized, squashed };
}

const KIND_ORDER: Record<string, BaseMatch["kind"][]> = {
  chunk: ["chunk", "pattern", "word"],
  pattern: ["pattern", "chunk", "word"],
  word: ["word", "chunk", "pattern"],
};

function pickByKind(
  list: BaseEntry[] | undefined,
  kindHint: string,
  via: BaseMatch["via"],
): BaseMatch | null {
  if (!list || list.length === 0) return null;
  const order = KIND_ORDER[kindHint] ?? KIND_ORDER.word ?? ["word", "chunk", "pattern"];
  for (const kind of order) {
    const hit = list.find((e) => e.kind === kind);
    if (hit) return { ...hit, via };
  }
  const first = list[0];
  return first ? { ...first, via } : null;
}

/** 美英拼写互转候选（单 token）：生成后须底座真实存在才命中。 */
function spellingVariants(token: string): string[] {
  const out = new Set<string>();
  const rules: [RegExp, string][] = [
    [/ization$/, "isation"], [/isation$/, "ization"],
    [/ize$/, "ise"], [/ise$/, "ize"],
    [/yze$/, "yse"], [/yse$/, "yze"],
    [/or$/, "our"], [/our$/, "or"],
    [/er$/, "re"], [/re$/, "er"],
    [/og$/, "ogue"], [/ogue$/, "og"],
    [/am$/, "amme"], [/amme$/, "am"],
    [/ense$/, "ence"], [/ence$/, "ense"],
    [/ae/, "e"], [/oe/, "e"],
    // 单 l 双写：traveling->travelling / canceled->cancelled
    [/([^aeiou])l(ing|ed|er|est)$/, "$1ll$2"],
    [/ll(ing|ed|er|est)$/, "l$1"],
  ];
  for (const [re, rep] of rules) {
    if (re.test(token)) out.add(token.replace(re, rep));
  }
  return [...out].filter((s) => s !== token && s.length >= 2);
}

const IRREGULAR: Record<string, string> = {
  children: "child", men: "man", women: "woman", feet: "foot", teeth: "tooth",
  mice: "mouse", geese: "goose", people: "person", went: "go", gone: "go",
  better: "good", best: "good", worse: "bad", worst: "bad", took: "take",
  taken: "take", bought: "buy", brought: "bring", thought: "think",
  taught: "teach", caught: "catch", sold: "sell", told: "tell", found: "find",
  left: "leave", felt: "feel", kept: "keep", slept: "sleep", met: "meet",
  paid: "pay", said: "say", made: "make", came: "come", gave: "give",
  given: "give", saw: "see", seen: "see", did: "do", done: "do", had: "have",
  was: "be", were: "be", been: "be", wrote: "write", written: "write",
  spoke: "speak", spoken: "speak", broke: "break", broken: "break",
  chose: "choose", chosen: "choose", drove: "drive", driven: "drive",
  ate: "eat", eaten: "eat", fell: "fall", fallen: "fall", forgot: "forget",
  got: "get", gotten: "get", grew: "grow", grown: "grow", knew: "know",
  known: "know", ran: "run", sang: "sing", sat: "sit", stood: "stand",
  understood: "understand", won: "win", wore: "wear", worn: "wear",
  lives: "life", wives: "wife", knives: "knife", leaves: "leaf",
  wolves: "wolf", halves: "half", shelves: "shelf",
};

/** 屈折变体候选（单 token）：复数/过去式/-ing/比较级归原形。 */
function inflectionVariants(token: string): string[] {
  const out = new Set<string>();
  const irr = IRREGULAR[token];
  if (irr) out.add(irr);
  const rules: [RegExp, string][] = [
    [/ies$/, "y"], [/ied$/, "y"],
    [/ing$/, ""], [/ing$/, "e"],
    [/ed$/, ""], [/ed$/, "e"],
    [/ves$/, "f"], [/ves$/, "fe"],
    [/es$/, ""], [/s$/, ""],
    [/ier$/, "y"], [/iest$/, "y"],
    [/men$/, "man"],
  ];
  for (const [re, rep] of rules) {
    if (re.test(token)) {
      // -s 归一不碰 ss/us/is 结尾原形（business/status/analysis）
      if (re.source === "s$" && /(ss|us|is)$/.test(token)) continue;
      out.add(token.replace(re, rep));
    }
  }
  // 比较级只认短词（larger/faster），防 charger 这类施事名词误归 charge。
  if (token.length <= 6 && /(er|est)$/.test(token)) {
    out.add(token.replace(/(er|est)$/, ""));
    out.add(token.replace(/(er|est)$/, "e"));
  }
  // 双写辅音还原 running->run / bigger->big / stopped->stop
  const dbl = token.match(/^(.+)([bcdfghjklmnpqrstvwxz])\2(ing|ed|er|est)$/);
  if (dbl) out.add(`${dbl[1]}${dbl[2]}`);
  return [...out].filter((s) => s !== token && s.length >= 2);
}

/** 对短语逐 token 生成变体（首/尾 token 优先，单 token 全量）。 */
function phraseVariants(term: string, fn: (t: string) => string[]): string[] {
  const tokens = term.split(" ");
  const out = new Set<string>();
  const idxs = tokens.length === 1
    ? [0]
    : [...new Set([tokens.length - 1, 0, ...tokens.map((_, i) => i)])];
  for (const i of idxs) {
    const token = tokens[i] ?? "";
    for (const v of fn(token)) {
      const next = [...tokens];
      next[i] = v;
      out.add(next.join(" "));
    }
  }
  return [...out];
}

/**
 * 词表条目 → 底座引用。优先级：精确 > 归一（连字符/占位符/粘连）>
 * 美英拼写 > 屈折变体；斜杠/括号备选逐个走同一管线。无命中返回 null，
 * 调用方才考虑已有自定义扩展或新建扩展。
 */
export function matchBaseTerm(
  index: BaseIndex,
  rawTerm: string,
  kindHint = "",
): BaseMatch | null {
  const term = rawTerm.trim().replace(/\s+/g, " ");
  if (!term) return null;
  const alternatives: { text: string; via: BaseMatch["via"] | null }[] = [
    { text: term, via: null },
  ];
  // 斜杠备选 level / elevation、括号备选 sign (signature)
  if (term.includes("/")) {
    for (const part of term.split("/")) {
      const p = part.trim();
      if (p && p !== term) alternatives.push({ text: p, via: "alternative" });
    }
  }
  const paren = term.replace(/\s*\([^)]*\)\s*/g, " ").trim().replace(/\s+/g, " ");
  if (paren && paren !== term) alternatives.push({ text: paren, via: "alternative" });

  for (const alt of alternatives) {
    const lower = alt.text.toLowerCase();
    const exact = pickByKind(index.exact.get(lower), kindHint, alt.via ?? "exact");
    if (exact) return exact;
    const nk = normalizeMatchKey(alt.text);
    const norm = pickByKind(index.normalized.get(nk), kindHint, alt.via ?? "normalized");
    if (norm) return norm;
    const squash = pickByKind(
      index.squashed.get(nk.replace(/ /g, "")),
      kindHint,
      alt.via ?? "normalized",
    );
    if (squash) return squash;
    for (const v of phraseVariants(nk, spellingVariants)) {
      const hit = pickByKind(index.normalized.get(v), kindHint, alt.via ?? "spelling")
        ?? pickByKind(index.exact.get(v), kindHint, alt.via ?? "spelling");
      if (hit) return hit;
    }
    for (const v of phraseVariants(nk, inflectionVariants)) {
      const hit = pickByKind(index.normalized.get(v), kindHint, alt.via ?? "inflection")
        ?? pickByKind(index.exact.get(v), kindHint, alt.via ?? "inflection");
      // 屈折后再叠一层拼写（organized -> organise）
      if (hit) return hit;
      for (const sv of phraseVariants(v, spellingVariants)) {
        const shit = pickByKind(index.normalized.get(sv), kindHint, alt.via ?? "inflection");
        if (shit) return shit;
      }
    }
  }
  return null;
}

export async function importPreview(
ctx: Ctx,
text: string,
courseType: ImportCourseType = "vocabulary",
targetCourseId?: string,
): Promise<{ name: string; courseType: ImportCourseType; suggestedType: ImportCourseType; skillChain: SkillChain | null; rule: Record<string, unknown> | null; sourceKind: string | null; dailyAmount: number | null; mode: string | null; coverColor: string | null; coverIcon: string | null; errors: { line: number; message: string }[]; warnings: { line: number; message: string }[]; entries: ImportEntry[]; summary: { total: number; matched: number; matchedBase: number; matchedCustom: number; unmatched: number; duplicate: number; learned: number; inOtherCourses: number; inCourse: number; units: number; errors: number; warnings: number } }> {
const parsed = parseTypedImport(text, courseType);
const { words, chunks, patterns} = await dataset();
const baseIndex = await buildBaseIndex();
const maps = await loadProgressMaps(ctx);
const db = ctx.db<typeof schema>();
const existingItems = await db.select().from(schema.courseItems);
const refCount = new Map<string, number>();
for (const it of existingItems) {
const key = `${it.kind}:${it.itemId}`;
refCount.set(key, (refCount.get(key)?? 0) + 1);
}
const wordByName = new Map<string, (typeof words)[number]>();
for (const w of words) {
const k = w.word.toLowerCase();
if (!wordByName.has(k)) wordByName.set(k, w);
}
const targetRefs = new Set(
targetCourseId
? existingItems.filter((it) => it.courseId === targetCourseId).map((it) => `${it.kind}:${it.itemId}`)
: [],
);
const customByName = new Map(
[...maps.customItems.values()].map((x) => [x.word.toLowerCase(), x]),
);
const customByHash = new Map(
[...maps.customItems.values()]
.filter((x) => x.contentHash)
.map((x) => [x.contentHash as string, x]),
);
const seen = new Set<string>();
const entries: ImportEntry[] = [];
let candidateBudget = 300;
for (const [index, e] of parsed.entries.entries()) {
const termKey = e.term.toLowerCase();
let matchedKind: RefKind | null = null;
let matchedId: string | null = null;
let matchedTitle = "";
let matchVia: MatchVia = "";
// 导出 JSON 带 kind+itemId 时按引用精确匹配
if (e.kindHint && e.itemIdHint) {
if (e.kindHint === "word" && words.some((w) => String(w.id) === e.itemIdHint)) {
matchedKind = "word"; matchedId = e.itemIdHint;
} else if (e.kindHint === "chunk" && chunks.some((c) => c.id === e.itemIdHint)) {
matchedKind = "chunk"; matchedId = e.itemIdHint;
} else if (e.kindHint === "pattern" && patterns.some((p) => p.id === e.itemIdHint)) {
matchedKind = "pattern"; matchedId = e.itemIdHint;
} else if (e.kindHint === "custom" && maps.customItems.has(e.itemIdHint)) {
// 旧导出里的自定义条目若如今能匹配底座，优先底座引用，不复活重复条目。
const base = !e.payload && (e.itemType === "word" || e.itemType === "frame")
? matchBaseTerm(baseIndex, e.term, "")
: null;
if (base) {
matchedKind = base.kind; matchedId = base.itemId; matchedTitle = base.title; matchVia = base.via;
} else {
matchedKind = "custom"; matchedId = e.itemIdHint;
}
}
if (matchedKind && !matchedTitle) { matchedTitle = e.term; matchVia = matchedKind === "custom" ? "custom" : "exact"; }
}
if (!matchedKind && e.payload) {
const x = customByHash.get(contentHash(e.itemType, e.term, e.payload));
if (x) { matchedKind = "custom"; matchedId = x.id; matchedTitle = x.word; matchVia = "custom"; }
}
if (!matchedKind && !e.payload && (e.itemType === "word" || e.itemType === "frame")) {
// 底座优先（含变体归一），已有自定义扩展只作兜底——旧逻辑建的
// 重复自定义条目不能再抢在底座前面被计成「匹配」。
const base = matchBaseTerm(baseIndex, e.term, e.kindHint);
if (base) {
matchedKind = base.kind; matchedId = base.itemId; matchedTitle = base.title; matchVia = base.via;
} else {
const x = customByName.get(termKey);
if (x) {
matchedKind = "custom"; matchedId = x.id; matchedTitle = x.word; matchVia = "custom";
}
}
}
const dedupeKey = e.payload
? `hash:${contentHash(e.itemType, e.term, e.payload)}`
: matchedKind && matchedId? `${matchedKind}:${matchedId}`: `term:${termKey}`;
const duplicate = seen.has(dedupeKey);
seen.add(dedupeKey);
const learned =
matchedKind && matchedId
? isLearned(progressOf({ kind: matchedKind, itemId: matchedId}, maps))
: false;
const candidates: ImportEntry["candidates"] = [];
if (!matchedKind && !e.payload && e.itemType === "word" && candidateBudget > 0) {
candidateBudget -= 1;
const found = new Map<number, (typeof words)[number]>();
for (const stem of stemCandidates(e.term)) {
const w = wordByName.get(stem);
if (w) found.set(w.id, w);
}
// 词族包含该词形 / 拼写相近（同首字母，编辑距离 ≤2）
const first = termKey[0]?? "";
for (const w of words) {
if (found.size >= 5) break;
const name = w.word.toLowerCase();
if (name[0]!== first) continue;
if (w.wordFamily.toLowerCase().includes(termKey) || editDistance(termKey, name) <= 2) {
found.set(w.id, w);
}
}
for (const w of [...found.values()].slice(0, 5)) {
candidates.push({ id: w.id, word: w.word, cefr: w.cefr, meaningsZh: w.meaningsZh});
}
}
entries.push({
index,
unitTitle: e.unitTitle,
term: e.term,
meaning: e.meaning,
kindHint: e.kindHint,
itemIdHint: e.itemIdHint,
status: duplicate? "duplicate": matchedKind? "matched": "unmatched",
matchedKind,
matchedId,
matchedTitle,
matchVia,
inCourse: matchedKind && matchedId ? targetRefs.has(`${matchedKind}:${matchedId}`) : false,
learned,
inOtherCourses:
matchedKind && matchedId
? (refCount.get(`${matchedKind}:${matchedId}`)?? 0)
: 0,
candidates,
itemType: e.itemType,
taskType: e.taskType,
skillChain: e.skillChain,
ipaUk: e.ipaUk,
ipaUs: e.ipaUs,
exampleEn: e.exampleEn,
exampleZh: e.exampleZh,
note: e.note,
payloadJson: e.payload ? JSON.stringify(e.payload) : null,
line: e.line,
});
}
// 导出再导入：底座匹配条目释义以底座为准，不再报「没有中文释义」假警告。
const matchedLines = new Set(entries.filter((e) => e.status === "matched" && e.matchedKind !== "custom").map((e) => e.line));
const warnings = parsed.warnings.filter((w) => !(matchedLines.has(w.line) && w.message.includes("没有中文释义")));
const summary = {
total: entries.length,
matched: entries.filter((e) => e.status === "matched" && e.matchedKind !== "custom").length,
matchedBase: entries.filter((e) => e.status === "matched" && e.matchedKind !== "custom").length,
matchedCustom: entries.filter((e) => e.status === "matched" && e.matchedKind === "custom").length,
inCourse: entries.filter((e) => e.inCourse && e.status !== "duplicate").length,
unmatched: entries.filter((e) => e.status === "unmatched").length,
duplicate: entries.filter((e) => e.status === "duplicate").length,
learned: entries.filter((e) => e.learned && e.status!== "duplicate").length,
inOtherCourses: entries.filter((e) => e.inOtherCourses > 0 && e.status!== "duplicate").length,
units: new Set(entries.map((e) => e.unitTitle).filter(Boolean)).size,
errors: parsed.errors.length,
warnings: warnings.length,
};
return {
name: parsed.name,
courseType,
suggestedType: parsed.suggestedType,
skillChain: parsed.skillChain,
rule: parsed.rule ?? null,
sourceKind: parsed.sourceKind ?? null,
dailyAmount: parsed.dailyAmount ?? null,
mode: parsed.mode ?? null,
coverColor: parsed.coverColor ?? null,
coverIcon: parsed.coverIcon ?? null,
errors: parsed.errors,
warnings,
entries,
summary,
};
}

export interface ImportDecision {
term: string;
meaning: string;
unitTitle: string;
action: "auto" | "skip" | "custom" | "match";
matchKind?: string;
matchId?: string;
ipaUk?: string;
ipaUs?: string;
exampleEn?: string;
exampleZh?: string;
// 课内用法备注（course_items.note）：匹配基座的条目把课程里的用法
// 说明放这里，释义仍显示基座内容，不做 meaningOverride 覆盖。
note?: string;
// 类型化导入：显式条目类型 + 结构化载荷（句子/短文/对话）。
itemType?: ItemType;
taskType?: TaskType | null;
skillChain?: SkillChain | null;
payloadJson?: string | null;
}

const uid = (prefix: string) =>
`${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** 引用存在性校验（课程审核）：底座/自定义条目必须真实存在，
 *  防手改决策或旧预览写出悬空引用（总条数有、详情无）。 */
export async function refExists(
  kind: string,
  itemId: string,
  customIds: Set<string>,
): Promise<boolean> {
  const { wordById, chunkById, patternById } = await dataset();
  if (kind === "word") return wordById.has(Number(itemId));
  if (kind === "chunk") return chunkById.has(itemId);
  if (kind === "pattern") return patternById.has(itemId);
  if (kind === "custom") return customIds.has(itemId);
  return false;
}

function validPayloadJson(raw: string | null | undefined): boolean {
  if (!raw) return true;
  try { JSON.parse(raw); return true; } catch { return false; }
}

/** 生成自定义课程：只写引用与新建自定义词条，不动任何已有进度。 */
export async function importCommit(
ctx: Ctx,
args: {
name: string;
coverColor: string;
coverIcon: string;
dailyAmount: number;
mode: "sync" | "quota";
unitMode: "headings" | "everyN" | "none";
unitSize: number;
decisions: ImportDecision[];
setCurrent: boolean;
// 是否加入在学（计入负荷）。导入向导默认加入；预置课程可先不加入，
// 用户想学再加。缺省 true 保持旧行为。
active?: boolean;
courseType?: CourseType;
courseRole?: "course" | "training" | "guide";
skillChain?: SkillChain | null;
/** 显式手动导入：清除同名删除墓碑。自动预置/重构不传，墓碑生效。 */
explicit?: boolean;
},
): Promise<{ courseId: string; batchId: string; report: { total: number; imported: number; matched: number; createdCustom: number; reusedCustom: number; skipped: number; units: number } }> {
const db = ctx.db<typeof schema>();
const maps = await loadProgressMaps(ctx);
const baseIndex = await buildBaseIndex();
// 词表匹配落库复核：词汇/词块/混合型里能匹配底座的条目只建引用，
// 不信任客户端决策（旧预览/手改决策把底座词建成自定义也要纠正）。
const wordlistRematch =
!args.courseType || args.courseType === "vocabulary" || args.courseType === "chunk" || args.courseType === "mixed";
const customByName = new Map(
[...maps.customItems.values()].map((x) => [x.word.toLowerCase(), x]),
);
const customByHash = new Map(
[...maps.customItems.values()]
.filter((x) => x.contentHash)
.map((x) => [x.contentHash as string, x]),
);
const customIds = new Set(maps.customItems.keys());
const courseId = uid("course");
const batchId = uid("import");
const now = new Date();
const existingCourses = await db.select({ sortOrder: schema.courses.sortOrder}).from(schema.courses);
const maxSort = existingCourses.reduce((m, r) => Math.max(m, r.sortOrder), 0);
const courseCls = reconcileCourseClassification({
type: "custom", courseType: args.courseType ?? "vocabulary",
courseRole: args.courseRole ?? "course", skillChain: args.skillChain ?? null,
sourceKind: args.courseType === "sentence" || args.courseType === "passage" || args.courseType === "dialogue" || args.courseType === "skill" || args.courseType === "mixed" ? "material" : "wordlist",
ruleJson: null,
});
await db.insert(schema.courses).values({
id: courseId,
name: args.name,
type: "custom",
builtinKey: null,
courseType: courseCls.courseType,
// 来源二分：词汇/词块导入是词表匹配（只建引用），其余是导入材料。
sourceKind: courseCls.sourceKind as "material" | "wordlist",
courseRole: courseCls.courseRole as "course" | "training" | "guide",
skillChain: courseCls.skillChain as SkillChain | null,
coverColor: args.coverColor,
coverIcon: args.coverIcon,
dailyAmount: args.dailyAmount,
mode: args.mode,
sortOrder: maxSort + 1,
archived: 0,
active: args.active === false ? 0 : 1,
createdAt: now,
updatedAt: now,
});

// 先解析每条决策为引用（或跳过），再按单元模式切分
interface Resolved { kind: RefKind; itemId: string; unitTitle: string; meaning: string; note: string | null}
const resolved: Resolved[] = [];
const createdCustomIds: string[] = [];
const seenRefs = new Set<string>();
let skipped = 0;
let createdCustom = 0;
let reusedCustom = 0;
let matched = 0;
for (const d of args.decisions) {
if (d.action === "skip") { skipped += 1; continue;}
if (!validPayloadJson(d.payloadJson)) { skipped += 1; continue;}
let kind: RefKind | null = null;
let itemId: string | null = null;
const rematchable =
wordlistRematch && !d.payloadJson &&
(!d.itemType || d.itemType === "word" || d.itemType === "frame");
const baseHit = rematchable ? matchBaseTerm(baseIndex, d.term, "") : null;
if (baseHit && (d.action === "custom" || d.matchKind === "custom" || !d.matchId)) {
kind = baseHit.kind; itemId = baseHit.itemId; matched += 1;
} else if ((d.action === "match" || d.action === "auto") && d.matchKind && d.matchId) {
if (!(await refExists(d.matchKind, d.matchId, customIds))) { skipped += 1; continue; }
kind = d.matchKind as RefKind;
itemId = d.matchId;
if (d.action === "auto" && kind !== "custom") matched += 1;
} else if (d.action === "custom") {
const payload = d.payloadJson ? JSON.parse(d.payloadJson) as unknown : null;
const hash = payload && d.itemType ? contentHash(d.itemType, d.term, payload) : null;
const existing = hash
? customByHash.get(hash)
: d.itemType === "sentence" || d.itemType === "passage" || d.itemType === "dialogue"
? undefined
: customByName.get(d.term.toLowerCase());
if (existing) {
kind = "custom"; itemId = existing.id; reusedCustom += 1;
} else {
const id = uid("custom");
const cls = classifyCustomItem(d.term, d.unitTitle);
const rawItemType = d.itemType ?? cls.itemType;
const rawTaskType =
d.taskType ??
(rawItemType === "sentence" || rawItemType === "passage" || rawItemType === "dialogue"
? rawItemType
: d.itemType ? null : cls.taskType);
const rec = reconcileItemClassification({ itemType: rawItemType, taskType: rawTaskType, skillChain: d.skillChain ?? null });
const itemType = rec.itemType;
const taskType = rec.taskType;
await db.insert(schema.customItems).values({
id,
word: d.term,
ipaUk: d.ipaUk?? "",
ipaUs: d.ipaUs ?? "",
meaningsZh: d.meaning,
exampleEn: d.exampleEn?? "",
exampleZh: d.exampleZh?? "",
sourceCourseId: courseId,
itemType,
taskType,
payloadJson: d.payloadJson ?? null,
contentHash: hash,
skillChain: rec.skillChain as SkillChain | null,
createdAt: now,
});
createdCustomIds.push(id);
createdCustom += 1;
kind = "custom"; itemId = id;
const row = {
id, word: d.term, ipaUk: d.ipaUk?? "", ipaUs: d.ipaUs ?? "",
meaningsZh: d.meaning, exampleEn: d.exampleEn?? "",
exampleZh: d.exampleZh?? "", sourceCourseId: courseId,
itemType, taskType, payloadJson: d.payloadJson ?? null,
contentHash: hash, skillChain: rec.skillChain as SkillChain | null, createdAt: now,
};
customByName.set(d.term.toLowerCase(), row);
if (hash) customByHash.set(hash, row);
}
} else {
const base = matchBaseTerm(baseIndex, d.term, "");
const x = customByName.get(d.term.toLowerCase());
if (base) { kind = base.kind; itemId = base.itemId; matched += 1; }
else if (x) { kind = "custom"; itemId = x.id; }
else { skipped += 1; continue;}
}
if (!kind ||!itemId) { skipped += 1; continue;}
const refKey = `${kind}:${itemId}`;
if (seenRefs.has(refKey)) { skipped += 1; continue;}
seenRefs.add(refKey);
resolved.push({ kind, itemId, unitTitle: d.unitTitle, meaning: d.meaning, note: d.note?.trim() ? d.note.trim() : kind !== "custom" && d.meaning.trim() ? `词表释义：${d.meaning.trim()}` : null});
}

if (resolved.length === 0) {
await db.delete(schema.courses).where(eq(schema.courses.id, courseId));
throw new Error("全部跳过，未建课");
}
if (args.explicit) await clearCourseTombstones(ctx, [args.name]);
// 单元切分
const unitTitles: string[] = [];
const unitOf = (r: Resolved, i: number): string => {
if (args.unitMode === "none") return "全部条目";
if (args.unitMode === "everyN") {
const size = Math.max(1, args.unitSize);
const u = Math.floor(i / size);
return `第 ${u + 1} 单元 · ${u * size + 1}–${Math.min(resolved.length, (u + 1) * size)}`;
}
return r.unitTitle.trim() || "未分单元";
};
const unitIdByTitle = new Map<string, string>();
for (const [i, r] of resolved.entries()) {
const title = unitOf(r, i);
if (!unitIdByTitle.has(title)) {
const id = `${courseId}-u${unitTitles.length}`;
unitIdByTitle.set(title, id);
unitTitles.push(title);
await db.insert(schema.courseUnits).values({
id, courseId, title, sortOrder: unitTitles.length - 1,
});
}
}
for (const [i, r] of resolved.entries()) {
await db.insert(schema.courseItems).values({
courseId,
unitId: unitIdByTitle.get(unitOf(r, i))?? null,
kind: r.kind,
itemId: r.itemId,
sortOrder: i,
note: r.note,
// 底座引用显示底座音标/释义/拼读，词表释义只进课内备注，不覆盖。
meaningOverride: null,
}).onConflictDoNothing();
}
const report = {
total: args.decisions.length,
imported: resolved.length,
matched,
createdCustom,
reusedCustom,
skipped,
units: unitTitles.length,
};
await db.insert(schema.importBatches).values({
id: batchId,
courseId,
summaryJson: JSON.stringify({ ...report, addedRefKeys: resolved.map((r) => `${r.kind}:${r.itemId}`), addedUnitIds: [...unitIdByTitle.values()] }),
createdCustomIdsJson: JSON.stringify(createdCustomIds),
undone: 0,
createdAt: now,
});
if (args.setCurrent) {
await loadSettings(ctx);
await db
.update(schema.settings)
.set({ currentCourseId: courseId, updatedAt: now})
.where(eq(schema.settings.id, 1));
}
return { courseId, batchId, report};
}

/**
 * 向已有自定义课程追加单元（预置课扩充）：只追加标题不存在的单元，
 * 已有引用去重不重复加；不动课程每日量/在学/当前设置与任何进度。
 * 导入批次 summary 标 append + addedUnitIds，撤销只删追加部分。
 */
export async function appendImportToCourse(
  ctx: Ctx,
  courseId: string,
  decisions: ImportDecision[],
  opts?: { forceNewUnits?: boolean },
): Promise<{
  batchId: string | null;
  report: { total: number; imported: number; matched: number; createdCustom: number; reusedCustom: number; skipped: number; units: number };
}> {
  const db = ctx.db<typeof schema>();
  const existingUnits = await db
    .select()
    .from(schema.courseUnits)
    .where(eq(schema.courseUnits.courseId, courseId))
    .orderBy(asc(schema.courseUnits.sortOrder));
  const existingTitles = new Set(existingUnits.map((u) => u.title));
  // 用户导入追加 forceNewUnits：同名单元也建新单元行，撤销时整批
  // 只删追加的单元与引用，不误伤原有同名单元。
  const fresh = opts?.forceNewUnits
    ? decisions
    : decisions.filter((d) => !existingTitles.has(d.unitTitle.trim()));
  const empty = { total: decisions.length, imported: 0, matched: 0, createdCustom: 0, reusedCustom: 0, skipped: decisions.length, units: 0 };
  if (fresh.length === 0) return { batchId: null, report: empty };

  const maps = await loadProgressMaps(ctx);
  const baseIndex = await buildBaseIndex();
  const courseRow = (
    await db.select().from(schema.courses).where(eq(schema.courses.id, courseId))
  )[0];
  const wordlistRematch =
    !courseRow ||
    courseRow.courseType === "vocabulary" ||
    courseRow.courseType === "chunk" ||
    courseRow.courseType === "mixed";
  const customByName = new Map(
    [...maps.customItems.values()].map((x) => [x.word.toLowerCase(), x]),
  );
  const customByHash = new Map(
    [...maps.customItems.values()]
      .filter((x) => x.contentHash)
      .map((x) => [x.contentHash as string, x]),
  );
  const customIds = new Set(maps.customItems.keys());
  const existingItems = await db
    .select()
    .from(schema.courseItems)
    .where(eq(schema.courseItems.courseId, courseId));
  const seenRefs = new Set(existingItems.map((r) => `${r.kind}:${r.itemId}`));
  const maxItemSort = existingItems.reduce((m, r) => Math.max(m, r.sortOrder), -1);
  const maxUnitSort = existingUnits.reduce((m, u) => Math.max(m, u.sortOrder), -1);
  const batchId = uid("import");
  const now = new Date();

  interface Resolved { kind: RefKind; itemId: string; unitTitle: string; meaning: string; note: string | null }
  const resolved: Resolved[] = [];
  const createdCustomIds: string[] = [];
  let skipped = decisions.length - fresh.length;
  let createdCustom = 0;
  let reusedCustom = 0;
  let matched = 0;
  for (const d of fresh) {
    if (d.action === "skip") { skipped += 1; continue; }
    if (!validPayloadJson(d.payloadJson)) { skipped += 1; continue; }
    let kind: RefKind | null = null;
    let itemId: string | null = null;
    const rematchable =
      wordlistRematch && !d.payloadJson &&
      (!d.itemType || d.itemType === "word" || d.itemType === "frame");
    const baseHit = rematchable ? matchBaseTerm(baseIndex, d.term, "") : null;
    if (baseHit && (d.action === "custom" || d.matchKind === "custom" || !d.matchId)) {
      kind = baseHit.kind; itemId = baseHit.itemId; matched += 1;
    } else if ((d.action === "match" || d.action === "auto") && d.matchKind && d.matchId) {
      if (!(await refExists(d.matchKind, d.matchId, customIds))) { skipped += 1; continue; }
      kind = d.matchKind as RefKind;
      itemId = d.matchId;
      if (d.action === "auto" && kind !== "custom") matched += 1;
    } else if (d.action === "custom") {
      const payload = d.payloadJson ? JSON.parse(d.payloadJson) as unknown : null;
      const hash = payload && d.itemType ? contentHash(d.itemType, d.term, payload) : null;
      const existing = hash
        ? customByHash.get(hash)
        : d.itemType === "sentence" || d.itemType === "passage" || d.itemType === "dialogue"
          ? undefined
          : customByName.get(d.term.toLowerCase());
      if (existing) {
        kind = "custom"; itemId = existing.id; reusedCustom += 1;
      } else {
        const id = uid("custom");
        const cls = classifyCustomItem(d.term, d.unitTitle);
        const rawItemType = d.itemType ?? cls.itemType;
        const rawTaskType =
          d.taskType ??
          (rawItemType === "sentence" || rawItemType === "passage" || rawItemType === "dialogue"
            ? rawItemType
            : d.itemType ? null : cls.taskType);
        const rec = reconcileItemClassification({ itemType: rawItemType, taskType: rawTaskType, skillChain: d.skillChain ?? null });
        const itemType = rec.itemType;
        const taskType = rec.taskType;
        await db.insert(schema.customItems).values({
          id,
          word: d.term,
          ipaUk: d.ipaUk ?? "",
          ipaUs: d.ipaUs ?? "",
          meaningsZh: d.meaning,
          exampleEn: d.exampleEn ?? "",
          exampleZh: d.exampleZh ?? "",
          sourceCourseId: courseId,
          itemType,
          taskType,
          payloadJson: d.payloadJson ?? null,
          contentHash: hash,
          skillChain: rec.skillChain as SkillChain | null,
          createdAt: now,
        });
        createdCustomIds.push(id);
        createdCustom += 1;
        kind = "custom"; itemId = id;
        const row = {
          id, word: d.term, ipaUk: d.ipaUk ?? "", ipaUs: d.ipaUs ?? "",
          meaningsZh: d.meaning, exampleEn: d.exampleEn ?? "",
          exampleZh: d.exampleZh ?? "", sourceCourseId: courseId,
          itemType, taskType, payloadJson: d.payloadJson ?? null,
          contentHash: hash, skillChain: rec.skillChain as SkillChain | null, createdAt: now,
        };
        customByName.set(d.term.toLowerCase(), row);
        if (hash) customByHash.set(hash, row);
      }
    } else {
      const base = matchBaseTerm(baseIndex, d.term, "");
      const x = customByName.get(d.term.toLowerCase());
      if (base) { kind = base.kind; itemId = base.itemId; matched += 1; }
      else if (x) { kind = "custom"; itemId = x.id; }
      else { skipped += 1; continue; }
    }
    if (!kind || !itemId) { skipped += 1; continue; }
    const refKey = `${kind}:${itemId}`;
    if (seenRefs.has(refKey)) { skipped += 1; continue; }
    seenRefs.add(refKey);
    // 与新建导入同口径：词表释义进课内备注，底座释义不被覆盖。
    resolved.push({ kind, itemId, unitTitle: d.unitTitle, meaning: d.meaning, note: d.note?.trim() ? d.note.trim() : kind !== "custom" && d.meaning.trim() ? `词表释义：${d.meaning.trim()}` : null });
  }

  if (resolved.length === 0) {
    return { batchId: null, report: { total: decisions.length, imported: 0, matched, createdCustom, reusedCustom, skipped, units: 0 } };
  }
  const unitIdByTitle = new Map<string, string>();
  const addedUnitIds: string[] = [];
  for (const r of resolved) {
    const title = r.unitTitle.trim() || "未分单元";
    if (!unitIdByTitle.has(title)) {
      const id = `${courseId}-u${Date.now().toString(36)}-${addedUnitIds.length}`;
      unitIdByTitle.set(title, id);
      addedUnitIds.push(id);
      await db.insert(schema.courseUnits).values({
        id, courseId, title, sortOrder: maxUnitSort + 1 + addedUnitIds.length - 1,
      });
    }
  }
  for (const [i, r] of resolved.entries()) {
    await db.insert(schema.courseItems).values({
      courseId,
      unitId: unitIdByTitle.get(r.unitTitle.trim() || "未分单元") ?? null,
      kind: r.kind,
      itemId: r.itemId,
      sortOrder: maxItemSort + 1 + i,
      note: r.note,
      meaningOverride: null,
    }).onConflictDoNothing();
  }
  const report = {
    total: decisions.length,
    imported: resolved.length,
    matched,
    createdCustom,
    reusedCustom,
    skipped,
    units: addedUnitIds.length,
  };
  await db.insert(schema.importBatches).values({
    id: batchId,
    courseId,
    summaryJson: JSON.stringify({ ...report, append: true, addedUnitIds, addedRefKeys: resolved.map((r) => `${r.kind}:${r.itemId}`) }),
    createdCustomIdsJson: JSON.stringify(createdCustomIds),
    undone: 0,
    createdAt: now,
  });
  return { batchId, report };
}


// ---------- 存量对账：旧逻辑建的重复自定义条目改回底座引用 ----------
// 只动指定课程的引用行：能匹配底座的 custom(word/frame) 引用改为
// 底座引用，custom 进度合并进底座进度（保留更强一方），底座引用上
// 的 meaningOverride 清除并转课内备注。自定义条目与原进度不删，
// 变更清单存 import_batches.summary，撤销按清单原样恢复。

export interface BaseRepairPlan {
  courseId: string;
  customRefs: number;
  matchable: number;
  meaningOverrides: number;
  examples: { term: string; matchedTitle: string; via: string }[];
}

interface RepairChange {
  itemRowId: number;
  fromKind: string;
  fromItemId: string;
  toKind: string;
  toItemId: string;
  unitId: string | null;
  sortOrder: number;
  note: string | null;
  meaningOverride: string | null;
  removed: boolean;
}

async function repairCandidates(ctx: Ctx, courseId: string) {
  const db = ctx.db<typeof schema>();
  const maps = await loadProgressMaps(ctx);
  const baseIndex = await buildBaseIndex();
  const items = await db
    .select()
    .from(schema.courseItems)
    .where(eq(schema.courseItems.courseId, courseId))
    .orderBy(asc(schema.courseItems.sortOrder));
  const plans: {
    row: (typeof items)[number];
    match: BaseMatch;
    term: string;
  }[] = [];
  let customRefs = 0;
  for (const row of items) {
    if (row.kind !== "custom") continue;
    const custom = maps.customItems.get(row.itemId);
    if (!custom) continue;
    if (custom.itemType !== "word" && custom.itemType !== "frame") continue;
    if (custom.payloadJson) continue;
    customRefs += 1;
    const match = matchBaseTerm(baseIndex, custom.word, "");
    if (match) plans.push({ row, match, term: custom.word });
  }
  const meaningOverrides = items.filter(
    (r) => r.kind !== "custom" && r.meaningOverride,
  ).length;
  return { db, maps, items, plans, customRefs, meaningOverrides };
}

export async function courseBaseRepairPlan(
  ctx: Ctx,
  courseId: string,
): Promise<BaseRepairPlan> {
  const { plans, customRefs, meaningOverrides } = await repairCandidates(ctx, courseId);
  return {
    courseId,
    customRefs,
    matchable: plans.length,
    meaningOverrides,
    examples: plans.slice(0, 8).map((p) => ({
      term: p.term,
      matchedTitle: p.match.title,
      via: p.match.via,
    })),
  };
}

type ProgressRow = AnyProgressRow;

function mergeProgress(
  base: ProgressRow | undefined,
  custom: ProgressRow | undefined,
): Record<string, unknown> | null {
  if (!custom || (custom.reps === 0 && !custom.familiarity && !custom.starred)) {
    return null;
  }
  if (!base) {
    return {
      status: custom.status, ease: custom.ease, intervalDays: custom.intervalDays,
      reps: custom.reps, lapses: custom.lapses,
      correctCount: custom.correctCount, wrongCount: custom.wrongCount,
      starred: custom.starred, familiarity: custom.familiarity,
      confidence: custom.confidence, dueAt: custom.dueAt,
      scheduleVersion: custom.scheduleVersion,
      firstLearnedAt: custom.firstLearnedAt, lastReviewedAt: custom.lastReviewedAt,
    };
  }
  const confRank: Record<string, number> = { low: 0, midLow: 1, midHigh: 2, high: 3 };
  const confidence =
    (confRank[custom.confidence ?? ""] ?? -1) > (confRank[base.confidence ?? ""] ?? -1)
      ? custom.confidence
      : base.confidence;
  const minDate = (a: Date | null, b: Date | null) =>
    a && b ? (a < b ? a : b) : (a ?? b);
  const maxDate = (a: Date | null, b: Date | null) =>
    a && b ? (a > b ? a : b) : (a ?? b);
  return {
    status: base.reps >= custom.reps ? base.status : custom.status,
    ease: Math.min(base.ease, custom.ease),
    intervalDays: Math.max(base.intervalDays, custom.intervalDays),
    reps: Math.max(base.reps, custom.reps),
    lapses: base.lapses + custom.lapses,
    correctCount: base.correctCount + custom.correctCount,
    wrongCount: base.wrongCount + custom.wrongCount,
    starred: base.starred || custom.starred ? 1 : 0,
    familiarity:
      base.familiarity === "known" || custom.familiarity === "known"
        ? "known"
        : (base.familiarity ?? custom.familiarity),
    confidence,
    dueAt: minDate(base.dueAt, custom.dueAt),
    scheduleVersion: Math.max(base.scheduleVersion, custom.scheduleVersion),
    firstLearnedAt: minDate(base.firstLearnedAt, custom.firstLearnedAt),
    lastReviewedAt: maxDate(base.lastReviewedAt, custom.lastReviewedAt),
  };
}

export async function repairCourseBaseRefs(
  ctx: Ctx,
  courseId: string,
): Promise<{
  batchId: string | null;
  repointed: number;
  deduped: number;
  meaningFixed: number;
  progressMerged: number;
  remainingCustom: number;
}> {
  const { db, maps, items, plans, customRefs } = await repairCandidates(ctx, courseId);
  const overrideRows = items.filter((r) => r.kind !== "custom" && r.meaningOverride);
  if (plans.length === 0 && overrideRows.length === 0) {
    return {
      batchId: null, repointed: 0, deduped: 0, meaningFixed: 0,
      progressMerged: 0, remainingCustom: customRefs,
    };
  }
  const now = new Date();
  const changes: RepairChange[] = [];
  const progressSnapshots: {
    kind: string; itemId: string; before: Record<string, unknown> | null;
  }[] = [];
  const existingRefs = new Set(items.map((r) => `${r.kind}:${r.itemId}`));
  let repointed = 0;
  let deduped = 0;
  let progressMerged = 0;

  for (const plan of plans) {
    const { row, match } = plan;
    const targetKey = `${match.kind}:${match.itemId}`;
    const custom = maps.customItems.get(row.itemId);
    const note =
      row.note ??
      (custom?.meaningsZh ? `词表释义：${custom.meaningsZh}` : null);
    if (existingRefs.has(targetKey)) {
      // 底座条目已在本课：删重复自定义引用（清单记录，撤销可恢复）。
      changes.push({
        itemRowId: row.id, fromKind: row.kind, fromItemId: row.itemId,
        toKind: match.kind, toItemId: match.itemId, unitId: row.unitId,
        sortOrder: row.sortOrder, note: row.note,
        meaningOverride: row.meaningOverride, removed: true,
      });
      await db.delete(schema.courseItems).where(eq(schema.courseItems.id, row.id));
      deduped += 1;
    } else {
      changes.push({
        itemRowId: row.id, fromKind: row.kind, fromItemId: row.itemId,
        toKind: match.kind, toItemId: match.itemId, unitId: row.unitId,
        sortOrder: row.sortOrder, note: row.note,
        meaningOverride: row.meaningOverride, removed: false,
      });
      await db
        .update(schema.courseItems)
        .set({ kind: match.kind, itemId: match.itemId, note, meaningOverride: null })
        .where(eq(schema.courseItems.id, row.id));
      existingRefs.add(targetKey);
      repointed += 1;
    }
    // 进度合并：custom 进度并入底座（原 custom 进度保留不删）。
    const customProgress = maps.custom.get(row.itemId);
    const baseProgress =
      match.kind === "word"
        ? maps.word.get(Number(match.itemId))
        : match.kind === "chunk"
          ? maps.chunk.get(match.itemId)
          : maps.pattern.get(match.itemId);
    const merged = mergeProgress(baseProgress, customProgress);
    if (merged) {
      progressSnapshots.push({
        kind: match.kind,
        itemId: match.itemId,
        before: baseProgress
          ? (JSON.parse(JSON.stringify(baseProgress)) as Record<string, unknown>)
          : null,
      });
      const values = { ...merged, updatedAt: now };
      if (match.kind === "word") {
        const wordId = Number(match.itemId);
        if (baseProgress) {
          await db.update(schema.wordProgress).set(values)
            .where(eq(schema.wordProgress.wordId, wordId));
        } else {
          await db.insert(schema.wordProgress).values({ wordId, ...values });
        }
        maps.word.set(wordId, { ...baseProgress, ...merged } as ProgressRow);
      } else if (match.kind === "chunk") {
        if (baseProgress) {
          await db.update(schema.chunkProgress).set(values)
            .where(eq(schema.chunkProgress.chunkId, match.itemId));
        } else {
          await db.insert(schema.chunkProgress).values({ chunkId: match.itemId, ...values });
        }
        maps.chunk.set(match.itemId, { ...baseProgress, ...merged } as ProgressRow);
      } else {
        if (baseProgress) {
          await db.update(schema.patternProgress).set(values)
            .where(eq(schema.patternProgress.patternId, match.itemId));
        } else {
          await db.insert(schema.patternProgress).values({ patternId: match.itemId, ...values });
        }
        maps.pattern.set(match.itemId, { ...baseProgress, ...merged } as ProgressRow);
      }
      progressMerged += 1;
    }
  }

  let meaningFixed = 0;
  for (const row of overrideRows) {
    changes.push({
      itemRowId: row.id, fromKind: row.kind, fromItemId: row.itemId,
      toKind: row.kind, toItemId: row.itemId, unitId: row.unitId,
      sortOrder: row.sortOrder, note: row.note,
      meaningOverride: row.meaningOverride, removed: false,
    });
    await db
      .update(schema.courseItems)
      .set({
        meaningOverride: null,
        note: row.note ?? `词表释义：${row.meaningOverride}`,
      })
      .where(eq(schema.courseItems.id, row.id));
    meaningFixed += 1;
  }

  const batchId = uid("repair");
  await db.insert(schema.importBatches).values({
    id: batchId,
    courseId,
    summaryJson: JSON.stringify({
      repair: true, repointed, deduped, meaningFixed, progressMerged,
      changes, progressSnapshots,
    }),
    createdCustomIdsJson: "[]",
    undone: 0,
    createdAt: now,
  });
  return {
    batchId, repointed, deduped, meaningFixed, progressMerged,
    remainingCustom: customRefs - plans.length,
  };
}

/** 撤销对账修复：按变更清单恢复引用与底座进度快照。 */
export async function undoCourseBaseRepair(
  ctx: Ctx,
  batchId: string,
): Promise<{ restored: number }> {
  const db = ctx.db<typeof schema>();
  const batch = (
    await db.select().from(schema.importBatches)
      .where(eq(schema.importBatches.id, batchId))
  )[0];
  if (!batch) throw new Error("没有这个修复批次");
  if (batch.undone !== 0) throw new Error("这次修复已经撤销过了");
  const summary = JSON.parse(batch.summaryJson) as {
    repair?: boolean;
    changes?: RepairChange[];
    progressSnapshots?: {
      kind: string; itemId: string; before: Record<string, unknown> | null;
    }[];
  };
  if (!summary.repair) throw new Error("这不是对账修复批次");
  let restored = 0;
  for (const change of [...(summary.changes ?? [])].reverse()) {
    if (change.removed) {
      await db.insert(schema.courseItems).values({
        courseId: batch.courseId,
        unitId: change.unitId,
        kind: change.fromKind as RefKind,
        itemId: change.fromItemId,
        sortOrder: change.sortOrder,
        note: change.note,
        meaningOverride: change.meaningOverride,
      }).onConflictDoNothing();
    } else {
      await db
        .update(schema.courseItems)
        .set({
          kind: change.fromKind as RefKind,
          itemId: change.fromItemId,
          note: change.note,
          meaningOverride: change.meaningOverride,
        })
        .where(eq(schema.courseItems.id, change.itemRowId));
    }
    restored += 1;
  }
  for (const snap of [...(summary.progressSnapshots ?? [])].reverse()) {
    const before = snap.before
      ? {
          ...snap.before,
          dueAt: snap.before.dueAt ? new Date(snap.before.dueAt as string) : null,
          firstLearnedAt: snap.before.firstLearnedAt
            ? new Date(snap.before.firstLearnedAt as string) : null,
          lastReviewedAt: snap.before.lastReviewedAt
            ? new Date(snap.before.lastReviewedAt as string) : null,
          updatedAt: new Date(),
        }
      : null;
    if (snap.kind === "word") {
      const wordId = Number(snap.itemId);
      if (before) {
        const { wordId: _w, depth: _d, ...rest } = before as Record<string, unknown>;
        await db.update(schema.wordProgress).set(rest)
          .where(eq(schema.wordProgress.wordId, wordId));
      } else {
        await db.delete(schema.wordProgress)
          .where(eq(schema.wordProgress.wordId, wordId));
      }
    } else if (snap.kind === "chunk") {
      if (before) {
        const { chunkId: _c, ...rest } = before as Record<string, unknown>;
        await db.update(schema.chunkProgress).set(rest)
          .where(eq(schema.chunkProgress.chunkId, snap.itemId));
      } else {
        await db.delete(schema.chunkProgress)
          .where(eq(schema.chunkProgress.chunkId, snap.itemId));
      }
    } else if (snap.kind === "pattern") {
      if (before) {
        const { patternId: _p, ...rest } = before as Record<string, unknown>;
        await db.update(schema.patternProgress).set(rest)
          .where(eq(schema.patternProgress.patternId, snap.itemId));
      } else {
        await db.delete(schema.patternProgress)
          .where(eq(schema.patternProgress.patternId, snap.itemId));
      }
    }
  }
  await db.update(schema.importBatches).set({ undone: 1 })
    .where(eq(schema.importBatches.id, batchId));
  return { restored };
}

export { confidenceOf};
