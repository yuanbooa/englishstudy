// 类型化导入解析：材料五型（句子/短文/情景对话/技能任务/混合）+
// 词表匹配两型（词汇/词块，旧七型导出兼容自动走词表匹配）。
// 解析只产出条目 + 结构化载荷 + 错误/警告行号，不写库；预览/生成在
// courses.ts。自动识别只作建议（suggestedType），向导须用户确认类型。
// 技能任务文本格式：##任务：标题 + 字段行（类型/材料/提纲/词块/槽位/
// 工具箱/词数/时长/自查/主旨题…），JSON v3 见 import-templates.ts。
import type { CourseType, ItemType, TaskType } from "./item-types";
import { isSkillChain, type SkillChain } from "./skill-flow";

export type ImportCourseType = CourseType;
export type SkillSubtype = "reading" | "listening" | "speaking" | "writing" | "generic";

export interface TypedEntry {
  unitTitle: string;
  term: string;
  meaning: string;
  kindHint: string;
  itemIdHint: string;
  itemType: ItemType;
  taskType: TaskType | null;
  skillChain: SkillChain | null;
  ipaUk: string;
  ipaUs: string;
  exampleEn: string;
  exampleZh: string;
  note: string;
  payload: Record<string, unknown> | null;
  line: number;
}

export interface TypedIssue { line: number; message: string }

export interface TypedParse {
  name: string;
  courseType: ImportCourseType | null;
  suggestedType: ImportCourseType;
  /** JSON v3 顶层 skillChain（技能课子型），文本导入为 null。 */
  skillChain: SkillChain | null;
  /** 导出 JSON 的规则课定义（再导入恢复动态规则用），文本导入为 null。 */
  rule?: Record<string, unknown> | null;
  sourceKind?: string | null;
  dailyAmount?: number | null;
  mode?: string | null;
  coverColor?: string | null;
  coverIcon?: string | null;
  entries: TypedEntry[];
  errors: TypedIssue[];
  warnings: TypedIssue[];
}

/** 内容去重键：同类型同内容复用同一自定义条目。 */
export function contentHash(itemType: string, term: string, payload: unknown): string {
  const text = `${itemType}\n${term.trim().toLowerCase()}\n${payload ? JSON.stringify(payload) : ""}`;
  let h1 = 2166136261;
  let h2 = 42424242;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  return `h${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

const TYPE_MARKERS: Record<string, ImportCourseType> = {
  词汇: "vocabulary", 单词: "vocabulary", vocabulary: "vocabulary", words: "vocabulary",
  词块: "chunk", 短语: "chunk", chunk: "chunk", chunks: "chunk",
  句子: "sentence", sentence: "sentence", sentences: "sentence",
  短文: "passage", 阅读材料: "passage", passage: "passage",
  对话: "dialogue", 情景对话: "dialogue", dialogue: "dialogue",
  技能: "skill", 技能任务: "skill", 任务: "skill", skill: "skill",
};

export const SKILL_SUBTYPE_LABELS: Record<SkillSubtype, string> = {
  reading: "阅读", listening: "听力", speaking: "口语", writing: "写作", generic: "通用",
};

const CHAIN_MARKERS: Record<string, SkillSubtype> = {
  阅读: "reading", reading: "reading",
  听力: "listening", listening: "listening",
  口语: "speaking", speaking: "speaking",
  写作: "writing", writing: "writing",
  通用: "generic", generic: "generic",
};

export function splitSentences(en: string): string[] {
  const parts = en
    .replace(/\s+/g, " ")
    .match(/[^.!?]+[.!?]+["'”’)]?|[^.!?]+$/g);
  return (parts ?? [en]).map((s) => s.trim()).filter(Boolean);
}

function splitZhSentences(zh: string): string[] {
  const parts = zh.match(/[^。！？]+[。！？]?/g);
  return (parts ?? []).map((s) => s.trim()).filter(Boolean);
}

function passagePayload(
  title: string,
  enParas: string[],
  zhParas: string[],
  gist: { question: string; options: string[]; answerIndex: number } | null,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const enSentences = enParas.flatMap(splitSentences);
  const zhSentences = zhParas.flatMap(splitZhSentences);
  return {
    title,
    paragraphs: enParas.map((en, i) => ({ en, zh: zhParas[i] ?? "" })),
    sentences: enSentences.map((en, i) => ({
      en,
      zh: zhSentences.length === enSentences.length ? (zhSentences[i] ?? "") : "",
    })),
    ...(gist ? { gist } : {}),
    ...extra,
  };
}

/** 真 CSV 一行：引号内逗号不切分，"" 转义引号。 */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Markdown 行清洗：去列表符/加粗/行内代码，表格行拆单元格。 */
function cleanMd(line: string): string {
  let t = line.trim();
  if (/^\|?[\s:|-]+\|?$/.test(t) && t.includes("-")) return "";
  if (t.startsWith("|") && t.endsWith("|")) {
    t = t.slice(1, -1).split("|").map((s) => s.trim()).join(" | ");
  }
  t = t.replace(/^[-*+•]\s+/, "").replace(/^\d+[.)、]\s*/, "");
  t = t.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
  return t.trim();
}

interface WordFields {
  term: string; meaning: string; ipaUk: string; exampleEn: string; exampleZh: string;
}

/**
 * 词汇/词块一行多字段：
 * 词汇 term | meaning | ipaUk | exampleEn | exampleZh（后三可省）
 * 词块 term | meaning | exampleEn | exampleZh
 * 也认 Tab / 真 CSV / 空格中文释义 / 破折号。
 */
/** 词表行常见尾巴：词性标记与音标不进词形（protect v. / protect /prəˈtekt/）。 */
function stripTermTail(term: string): { term: string; ipaUk: string } {
  let t = term.trim();
  let ipaUk = "";
  // protect /prəˈtekt/ v. 这类音标+词性叠尾巴剥两轮。
  for (let round = 0; round < 2; round += 1) {
    const ipa = t.match(/\s+(\/[^/]+\/|\[[^\]]+\])\s*$/);
    if (ipa) {
      ipaUk = (ipa[1] ?? "").trim();
      t = t.slice(0, ipa.index).trim();
    }
    t = t.replace(
      /\s+(v|vt|vi|n|adj|adv|prep|conj|pron|num|art|int|aux|modal|phr|abbr)\.?$/i,
      "",
    ).trim();
  }
  t = t.replace(/^[\s"'“”‘’]+|[\s"'“”‘’.,;:]+$/g, "").trim();
  return { term: t, ipaUk };
}

function parseWordFields(line: string, type: ImportCourseType): WordFields | null {
  const raw = cleanMd(line).replace(/^\d+\s+(?=[A-Za-z])/, "");
  if (!raw) return null;
  let parts: string[] | null = null;
  if (raw.includes("|")) parts = raw.split("|").map((s) => s.trim());
  else if (raw.includes("\t")) parts = raw.split("\t").map((s) => s.trim()).filter(Boolean);
  else if (raw.includes(",") && (raw.includes('"') || /[一-鿿]/.test(raw))) {
    const csv = parseCsvLine(raw);
    if (csv.length >= 2 && csv[0]) parts = csv;
  }
  if (parts && parts[0]) {
    const [rawTerm = "", meaning = "", third = "", fourth = "", fifth = ""] = parts;
    const { term, ipaUk: tailIpa } = stripTermTail(rawTerm);
    if (type === "chunk") {
      return { term, meaning, ipaUk: tailIpa, exampleEn: third, exampleZh: fourth };
    }
    // 词汇第三段像音标（/…/ 或 […]）才是 ipa，否则当例句。
    const thirdIsIpa = /^[/[]/.test(third);
    return {
      term, meaning,
      ipaUk: thirdIsIpa ? third : tailIpa,
      exampleEn: thirdIsIpa ? fourth : third,
      exampleZh: thirdIsIpa ? fifth : fourth,
    };
  }
  const dash = raw.match(/^(.+?)\s+[-—–:：]\s+(.+)$/);
  if (dash && /[一-鿿]/.test(dash[2] ?? "")) {
    const d = stripTermTail(dash[1] ?? "");
    return { term: d.term, meaning: (dash[2] ?? "").trim(), ipaUk: d.ipaUk, exampleEn: "", exampleZh: "" };
  }
  const mixed = raw.match(/^([A-Za-z][^一-鿿]*?)\s+([一-鿿].*)$/);
  if (mixed) {
    const m = stripTermTail(mixed[1] ?? "");
    return { term: m.term, meaning: (mixed[2] ?? "").trim(), ipaUk: m.ipaUk, exampleEn: "", exampleZh: "" };
  }
  const bare = stripTermTail(raw);
  return { term: bare.term, meaning: "", ipaUk: bare.ipaUk, exampleEn: "", exampleZh: "" };
}

const blankEntry = (partial: Partial<TypedEntry> & Pick<TypedEntry, "unitTitle" | "term" | "line">): TypedEntry => ({
  meaning: "", kindHint: "", itemIdHint: "", itemType: "word", taskType: null,
  skillChain: null, ipaUk: "", ipaUs: "", exampleEn: "", exampleZh: "", note: "",
  payload: null, ...partial,
});

/** 自动识别建议：只看结构信号，不替用户做决定。 */
export function suggestCourseType(text: string): ImportCourseType {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const data = JSON.parse(trimmed) as Record<string, unknown>;
      const ct = String(data.courseType ?? "");
      if (["vocabulary", "chunk", "sentence", "passage", "dialogue", "mixed", "skill"].includes(ct)) {
        return ct as ImportCourseType;
      }
      return "mixed";
    } catch {
      /* 按文本信号 */
    }
  }
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.some((l) => /^#{2,3}\s*(任务|技能)/.test(l) || /^类型[:：]\s*(阅读|听力|口语|写作|通用)/.test(l))) {
    return "skill";
  }
  const dialogueLines = lines.filter((l) => /^[A-Za-z][A-Za-z ]{0,20}[:：]\s+\S/.test(l) && /[A-Za-z]{2,}/.test(l)).length;
  if (dialogueLines >= 2 && dialogueLines >= lines.length / 3) return "dialogue";
  const longParas = lines.filter((l) => (l.match(/[A-Za-z]+/g) ?? []).length >= 25).length;
  if (longParas >= 1 && lines.some((l) => /^#{1,2}\s+/.test(l))) return "passage";
  const sentenceLines = lines.filter((l) => {
    const en = l.split("|")[0] ?? "";
    return (en.match(/[A-Za-z]+/g) ?? []).length >= 4 && /[.!?]\s*$/.test(en.trim());
  }).length;
  if (sentenceLines >= 2 && sentenceLines >= lines.length / 2) return "sentence";
  const phraseLines = lines.filter((l) => {
    const term = (l.split(/[|,\t]/)[0] ?? "").trim();
    return /^[A-Za-z][A-Za-z' -]*$/.test(term) && term.includes(" ") && term.split(" ").length <= 5;
  }).length;
  if (phraseLines >= 2 && phraseLines >= lines.length / 2) return "chunk";
  return "vocabulary";
}

const ITEM_TYPES = ["word", "rule", "task", "frame", "root", "sentence", "passage", "dialogue"];
const TASK_TYPES = [
  "shadowing", "speaking", "writing", "phonics", "confusable", "longSentence",
  "listening", "generic", "morphology", "sentence", "passage", "dialogue",
  "reading", "syntax", "function", "connectors",
];

function entryFromJson(
  unitTitle: string,
  item: unknown,
  courseType: ImportCourseType,
  line: number,
  errors: TypedIssue[],
): TypedEntry | null {
  if (typeof item === "string") {
    return entryFromTextLine(unitTitle, item, courseType === "mixed" ? "vocabulary" : courseType, line, errors);
  }
  if (!item || typeof item !== "object") {
    errors.push({ line, message: "条目不是文本或对象" });
    return null;
  }
  const o = item as Record<string, unknown>;
  const rawType = String(o.itemType ?? o.type ?? "").trim();
  const payload = (o.payload && typeof o.payload === "object")
    ? (o.payload as Record<string, unknown>)
    : null;
  const term = String(o.term ?? o.word ?? o.title ?? o.chunk ?? o.pattern ?? o.en ?? "").trim();
  if (!term && !payload) {
    errors.push({ line, message: "条目缺少 term/title" });
    return null;
  }
  // 显式 itemType 原样保留（task/rule/root 不再被压成 word/frame）。
  const itemType: ItemType = ITEM_TYPES.includes(rawType)
    ? (rawType as ItemType)
    : courseType === "sentence" ? "sentence"
    : courseType === "passage" ? "passage"
    : courseType === "dialogue" ? "dialogue"
    : courseType === "skill" ? "task"
    : courseType === "chunk" ? "frame"
    : "word";
  const rawTask = String(o.taskType ?? "").trim();
  const payloadChain = typeof payload?.chain === "string" ? payload.chain : "";
  const rawChain = String(o.skillChain ?? payloadChain).trim();
  const skillChain: SkillChain | null = isSkillChain(rawChain) ? rawChain : null;
  const taskType: TaskType | null = TASK_TYPES.includes(rawTask)
    ? (rawTask as TaskType)
    : itemType === "sentence" || itemType === "passage" || itemType === "dialogue"
      ? itemType
      : skillChain && ["reading", "listening", "speaking", "writing", "generic", "syntax", "function", "connectors"].includes(skillChain)
        ? (skillChain as TaskType)
        : null;
  let finalPayload = payload;
  if (!finalPayload && itemType === "sentence") {
    finalPayload = { en: term, zh: String(o.meaning ?? o.zh ?? ""), tag: String(o.tag ?? "") };
  }
  if (!finalPayload && itemType === "passage") {
    const en = String(o.en ?? o.text ?? "");
    finalPayload = passagePayload(term, en ? [en] : [], o.zh ? [String(o.zh)] : [], null);
  }
  if (!finalPayload && itemType === "dialogue" && Array.isArray(o.turns)) {
    finalPayload = { title: term, turns: o.turns };
  }
  if (skillChain && finalPayload && !finalPayload.chain) {
    finalPayload = { ...finalPayload, chain: skillChain };
  }
  return blankEntry({
    unitTitle,
    term: term || String(finalPayload?.title ?? "未命名"),
    meaning: String(o.meaning ?? o.meaningsZh ?? o.zh ?? "").trim(),
    kindHint: String(o.kind ?? "").trim(),
    itemIdHint: String(o.itemId ?? o.id ?? "").trim(),
    itemType, taskType, skillChain,
    ipaUk: String(o.ipaUk ?? "").trim(),
    ipaUs: String(o.ipaUs ?? "").trim(),
    exampleEn: String(o.exampleEn ?? "").trim(),
    exampleZh: String(o.exampleZh ?? "").trim(),
    note: String(o.note ?? "").trim(),
    payload: finalPayload,
    line,
  });
}

function entryFromTextLine(
  unitTitle: string,
  line: string,
  type: ImportCourseType,
  lineNo: number,
  errors: TypedIssue[],
): TypedEntry | null {
  const t = cleanMd(line);
  if (!t) return null;
  if (type === "sentence") {
    let en = "";
    let zh = "";
    let tag = "";
    if (t.includes("|")) {
      const parts = t.split("|").map((s) => s.trim());
      en = parts[0] ?? ""; zh = parts[1] ?? ""; tag = parts[2] ?? "";
    } else if (t.includes(",") && t.includes('"')) {
      const csv = parseCsvLine(t);
      en = csv[0] ?? ""; zh = csv[1] ?? ""; tag = csv[2] ?? "";
    } else {
      const parsed = parseWordFields(t, type);
      // 无译文时保留原句（含句末标点），不让词表解析剥掉句号。
      en = parsed?.meaning ? parsed.term : t;
      zh = parsed?.meaning ?? "";
    }
    if ((en.match(/[A-Za-z]+/g) ?? []).length < 3) {
      errors.push({ line: lineNo, message: `句子太短或不是英文句：${t.slice(0, 40)}` });
      return null;
    }
    return blankEntry({
      unitTitle, term: en, meaning: zh, itemType: "sentence", taskType: "sentence",
      skillChain: "generic", payload: { en, zh, tag }, line: lineNo,
    });
  }
  const parsed = parseWordFields(t, type);
  if (!parsed || !parsed.term) {
    errors.push({ line: lineNo, message: `无法解析：${t.slice(0, 40)}` });
    return null;
  }
  return blankEntry({
    unitTitle,
    term: parsed.term,
    meaning: parsed.meaning,
    kindHint: type === "chunk" ? "chunk" : "",
    itemType: type === "chunk" ? "frame" : "word",
    ipaUk: parsed.ipaUk,
    exampleEn: parsed.exampleEn,
    exampleZh: parsed.exampleZh,
    line: lineNo,
  });
}

// ---------- 技能任务块 ----------

interface SkillBlock {
  title: string;
  line: number;
  subtype: SkillSubtype;
  fields: Map<string, string[]>;
  material: string[];
}

const SKILL_FIELD_KEYS = [
  "类型", "材料", "英文", "中文", "脚本", "题目", "提纲", "词块", "槽位",
  "工具箱", "词数", "时长", "自查", "主旨题", "选项", "答案", "焦点", "说明",
];

function splitList(value: string): string[] {
  return value.split(/[|｜]/).map((s) => s.trim()).filter(Boolean);
}

function skillEntryFromBlock(
  unitTitle: string,
  block: SkillBlock,
  errors: TypedIssue[],
): TypedEntry | null {
  const get = (key: string) => (block.fields.get(key) ?? []).join("\n").trim();
  const typeText = get("类型");
  const subtype: SkillSubtype =
    CHAIN_MARKERS[typeText] ?? CHAIN_MARKERS[typeText.toLowerCase()] ?? block.subtype;
  const materialText = [get("材料"), get("英文"), get("脚本"), ...block.material]
    .filter(Boolean).join("\n").trim();
  const zhText = get("中文");
  const prompt = get("题目") || block.title;
  const gistQ = get("主旨题");
  const gistOptions = splitList(get("选项"));
  const gistAnswer = Math.max(0, "ABCDEFGH".indexOf((get("答案").trim().toUpperCase()[0] ?? "A")));
  const gist = gistQ && gistOptions.length >= 2
    ? { question: gistQ, options: gistOptions, answerIndex: gistAnswer }
    : null;
  const outline = get("提纲");
  const slots = splitList(get("槽位")).map((s) => {
    const [label = "", starter = ""] = s.split(/[=：:]/).map((x) => x.trim());
    return { label, starter };
  }).filter((s) => s.label);
  const payload: Record<string, unknown> = {
    chain: subtype,
    title: block.title,
    prompt,
    ...(get("焦点") ? { focus: get("焦点") } : {}),
    ...(outline ? { outline, outlineSlots: outline.split(/→|->/).map((s) => s.trim()).filter(Boolean) } : {}),
    ...(get("词块") ? { chunks: splitList(get("词块")) } : {}),
    ...(slots.length ? { slots } : {}),
    ...(get("工具箱") ? { toolbox: splitList(get("工具箱")) } : {}),
    ...(get("自查") ? { checklist: splitList(get("自查")) } : {}),
    ...(Number(get("词数")) > 0 ? { targetWords: Number(get("词数")) } : {}),
    ...(Number(get("时长")) > 0 ? { seconds: Number(get("时长")) } : {}),
  };
  if (subtype === "reading" || subtype === "listening") {
    if (!materialText) {
      errors.push({ line: block.line, message: `${SKILL_SUBTYPE_LABELS[subtype]}任务「${block.title}」缺少材料：字段` });
      return null;
    }
    const enParas = materialText.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const zhParas = zhText ? zhText.split(/\n+/).map((s) => s.trim()).filter(Boolean) : [];
    Object.assign(payload, passagePayload(block.title, enParas, zhParas, gist));
    payload.chain = subtype;
    if (subtype === "listening") {
      payload.script = (payload.sentences as { en: string; zh: string }[]).map((s) => s.en);
    }
  } else if (materialText) {
    payload.material = materialText;
  }
  if (gist && subtype !== "reading" && subtype !== "listening") payload.gist = gist;
  return blankEntry({
    unitTitle,
    term: block.title,
    meaning: get("说明") || prompt,
    itemType: "task",
    taskType: subtype,
    skillChain: subtype,
    exampleEn: splitSentences(materialText)[0] ?? "",
    payload,
    line: block.line,
  });
}

/** 两级校验的警告层：能导入但质量打折，预览里明示不拦截。 */
function collectWarnings(entries: TypedEntry[], courseType: ImportCourseType): TypedIssue[] {
  const warnings: TypedIssue[] = [];
  const seenTitles = new Map<string, number>();
  for (const e of entries) {
    const key = `${e.itemType}:${e.term.toLowerCase()}`;
    if (seenTitles.has(key)) {
      warnings.push({ line: e.line, message: `与第 ${seenTitles.get(key)} 行同名，导入时只保留一条` });
    } else seenTitles.set(key, e.line);
    if ((e.itemType === "word" || e.itemType === "frame") && !e.meaning && !e.payload) {
      warnings.push({ line: e.line, message: `「${e.term}」没有中文释义，匹配不到基座时将建无释义条目` });
    }
    if (e.itemType === "sentence") {
      const en = String((e.payload as { en?: string } | null)?.en ?? e.term).trim();
      const zh = String((e.payload as { zh?: string } | null)?.zh ?? e.meaning).trim();
      if (!/[.!?]["'”’)]?$/.test(en)) warnings.push({ line: e.line, message: `句子「${en.slice(0, 40)}」没有句末标点，可能不是完整句` });
      if (!/[\u4e00-\u9fff]/.test(zh)) warnings.push({ line: e.line, message: `句子「${en.slice(0, 40)}」没有中文译文` });
    }
    const gist = e.payload?.gist as { options?: string[]; answerIndex?: number } | undefined;
    if (gist && Array.isArray(gist.options)) {
      if (typeof gist.answerIndex !== "number" || gist.answerIndex < 0 || gist.answerIndex >= gist.options.length) {
        warnings.push({ line: e.line, message: `「${e.term}」主旨题答案序号超出选项范围，导入后将钳制到最后一项，请核对` });
        gist.answerIndex = Math.max(0, gist.options.length - 1);
      }
      if (new Set(gist.options.map((o) => o.trim())).size !== gist.options.length) {
        warnings.push({ line: e.line, message: `「${e.term}」主旨题有重复选项` });
      }
    }
    if (e.itemType === "passage") {
      const sentences = (e.payload?.sentences as unknown[] | undefined) ?? [];
      const words = sentences.reduce<number>(
        (n, s) => n + (((s as { en?: string }).en ?? "").match(/[A-Za-z]+/g) ?? []).length, 0,
      );
      if (words < 40) warnings.push({ line: e.line, message: `短文「${e.term}」只有约 ${words} 词，建议 80 词以上` });
      if (!e.payload?.gist) warnings.push({ line: e.line, message: `短文「${e.term}」没有主旨题，选步将只做细节题` });
      const noZh = sentences.filter((x) => !/[\u4e00-\u9fff]/.test((x as { zh?: string }).zh ?? "")).length;
      if (sentences.length > 0 && noZh > 0) warnings.push({ line: e.line, message: `短文「${e.term}」有 ${noZh}/${sentences.length} 句没有中文译文` });
    }
    if (e.itemType === "dialogue") {
      const turns = (e.payload?.turns as unknown[] | undefined) ?? [];
      if (turns.length < 4) warnings.push({ line: e.line, message: `对话「${e.term}」只有 ${turns.length} 个轮次，建议 4–8 轮` });
      const noZh = turns.filter((x) => !/[\u4e00-\u9fff]/.test((x as { zh?: string }).zh ?? "")).length;
      if (turns.length > 0 && noZh > 0) warnings.push({ line: e.line, message: `对话「${e.term}」有 ${noZh}/${turns.length} 轮没有中文译文` });
    }
    if (e.skillChain === "speaking" && !e.payload?.chunks && !e.payload?.outline) {
      warnings.push({ line: e.line, message: `口语任务「${e.term}」没有提纲/词块，备步支架较弱` });
    }
    if (e.skillChain === "writing" && !e.payload?.slots && !e.payload?.targetWords) {
      warnings.push({ line: e.line, message: `写作任务「${e.term}」没有槽位/词数，将用默认提纲` });
    }
    if (courseType === "skill" && e.itemType === "word") {
      warnings.push({ line: e.line, message: `「${e.term}」不是技能任务条目，技能课里建议用 ##任务： 格式` });
    }
  }
  if (warnings.length > 60) {
    return [...warnings.slice(0, 59), { line: 0, message: `警告较多，只显示前 59 条，其余 ${warnings.length - 59} 条已省略` }];
  }
  return warnings;
}

/**
 * 解析导入文本。courseType 为用户确认的类型；mixed 按 ## 类型标记 /
 * [类型] 前缀逐条分流（含技能任务）。# 标题分单元；短文/对话/任务
 * 用 ## 标题起一篇/一景/一任务。
 */
export function parseTypedImport(
  text: string,
  courseType: ImportCourseType,
): TypedParse {
  const suggestedType = suggestCourseType(text);
  const errors: TypedIssue[] = [];
  const entries: TypedEntry[] = [];
  const trimmed = text.trim();

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      const root = (Array.isArray(data) ? { items: data } : data) as {
        name?: string; title?: string; courseType?: string; skillChain?: string;
        rule?: Record<string, unknown> | null; sourceKind?: string;
        dailyAmount?: number; mode?: string; coverColor?: string; coverIcon?: string;
        units?: { title?: string; name?: string; items?: unknown[] }[];
        items?: unknown[];
      };
      let line = 0;
      for (const unit of root.units ?? []) {
        const title = String(unit.title ?? unit.name ?? "单元").trim() || "单元";
        for (const item of unit.items ?? []) {
          line += 1;
          const e = entryFromJson(title, item, courseType, line, errors);
          if (e) entries.push(e);
        }
      }
      for (const item of root.items ?? []) {
        line += 1;
        const e = entryFromJson("", item, courseType, line, errors);
        if (e) entries.push(e);
      }
      const rootChain: SkillChain | null = isSkillChain(root.skillChain ?? null) ? (root.skillChain as SkillChain) : null;
      return {
        name: String(root.name ?? root.title ?? "").trim(),
        courseType, suggestedType, skillChain: rootChain,
        rule: root.rule && typeof root.rule === "object" ? root.rule : null,
        sourceKind: typeof root.sourceKind === "string" ? root.sourceKind : null,
        dailyAmount: typeof root.dailyAmount === "number" ? root.dailyAmount : null,
        mode: typeof root.mode === "string" ? root.mode : null,
        coverColor: typeof root.coverColor === "string" ? root.coverColor : null,
        coverIcon: typeof root.coverIcon === "string" ? root.coverIcon : null,
        entries, errors,
        warnings: collectWarnings(entries, courseType),
      };
    } catch (e) {
      errors.push({ line: 1, message: `JSON 解析失败，按文本解析：${e instanceof Error ? e.message : ""}` });
    }
  }

  const lines = text.split(/\r?\n/);
  let parsedName = "";
  let unitTitle = "";
  let sectionType: ImportCourseType = courseType === "mixed" ? "vocabulary" : courseType;
  let block: {
    type: "passage" | "dialogue";
    title: string;
    line: number;
    enParas: string[];
    zhParas: string[];
    turns: { speaker: string; en: string; zh: string }[];
    gistQ: string;
    gistOptions: string[];
    gistAnswer: number;
  } | null = null;
  let skillBlock: SkillBlock | null = null;

  const flushSkill = () => {
    if (!skillBlock) return;
    const e = skillEntryFromBlock(unitTitle, skillBlock, errors);
    if (e) entries.push(e);
    skillBlock = null;
  };
  const flushBlock = () => {
    flushSkill();
    if (!block) return;
    if (block.type === "passage") {
      if (block.enParas.length === 0) {
        errors.push({ line: block.line, message: `短文「${block.title}」没有英文正文` });
      } else {
        const gist = block.gistQ && block.gistOptions.length >= 2
          ? { question: block.gistQ, options: block.gistOptions, answerIndex: block.gistAnswer }
          : null;
        entries.push(blankEntry({
          unitTitle, term: block.title, meaning: block.zhParas[0]?.slice(0, 60) ?? "",
          itemType: "passage", taskType: "passage", skillChain: "reading",
          payload: passagePayload(block.title, block.enParas, block.zhParas, gist),
          line: block.line,
        }));
      }
    } else if (block.turns.length < 2) {
      errors.push({ line: block.line, message: `对话「${block.title}」至少需要 2 个轮次（A: / B:）` });
    } else {
      entries.push(blankEntry({
        unitTitle, term: block.title, meaning: `${block.turns.length} 个轮次`,
        itemType: "dialogue", taskType: "dialogue", skillChain: "speaking",
        payload: { title: block.title, turns: block.turns },
        line: block.line,
      }));
    }
    block = null;
  };
  const startBlock = (type: "passage" | "dialogue", title: string, lineNo: number) => {
    flushBlock();
    block = {
      type, title: title || (type === "passage" ? "未命名短文" : "未命名对话"),
      line: lineNo, enParas: [], zhParas: [], turns: [],
      gistQ: "", gistOptions: [], gistAnswer: 0,
    };
  };
  const startSkill = (title: string, subtype: SkillSubtype, lineNo: number) => {
    flushBlock();
    skillBlock = {
      title: title || "未命名任务", line: lineNo, subtype,
      fields: new Map(), material: [],
    };
  };

  lines.forEach((rawLine, idx) => {
    const lineNo = idx + 1;
    const t = rawLine.trim();
    if (!t) return;
    // 首行课程名：txt/md 模板第一行「课程名：xxx」（JSON 用 name 字段）。
    // 只在首条条目/块之前识别，避免吞掉正文里的同名行。
    if (!parsedName && entries.length === 0 && !block && !skillBlock) {
      const nameMatch = t.match(
        /^(?:#+\s*)?(?:\*\*)?(?:课程名|课名)(?:\*\*)?\s*[:：]\s*(.+)$/,
      );
      if (nameMatch) {
        parsedName = (nameMatch[1] ?? "").replace(/\*\*/g, "").trim().slice(0, 60);
        return;
      }
    }
    // ## 标题：任务 / 类型标记 / 短文·对话标题 / 单元
    const h2 = t.match(/^#{2,3}\s*(.+)$/);
    if (h2) {
      const title = (h2[1] ?? "").trim();
      const taskMatch = title.match(/^(?:(阅读|听力|口语|写作|通用)任务|任务|技能任务)[:：]?\s*(.*)$/);
      if (taskMatch && (sectionType === "skill" || courseType === "mixed" || courseType === "skill")) {
        const subtype = CHAIN_MARKERS[taskMatch[1] ?? ""] ?? "generic";
        startSkill((taskMatch[2] ?? "").trim(), subtype, lineNo);
        sectionType = "skill";
        return;
      }
      const marker = TYPE_MARKERS[title.toLowerCase()] ?? TYPE_MARKERS[title];
      if (marker && courseType === "mixed") {
        flushBlock();
        sectionType = marker;
        return;
      }
      if (sectionType === "passage" || sectionType === "dialogue") {
        startBlock(sectionType, title, lineNo);
        return;
      }
      if (sectionType === "skill") {
        startSkill(title, "generic", lineNo);
        return;
      }
      flushBlock();
      unitTitle = title;
      return;
    }
    const h1 = t.match(/^#\s+(.+)$/) ?? t.match(/^(unit\s*\d+.*)$/i);
    if (h1) {
      flushBlock();
      unitTitle = (h1[1] ?? "").trim();
      if (courseType === "mixed") sectionType = "vocabulary";
      return;
    }
    // [句子] / [口语] 等逐条标记（混合）
    const inline = t.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (inline && courseType === "mixed") {
      const tag = (inline[1] ?? "").trim();
      const chain = CHAIN_MARKERS[tag] ?? CHAIN_MARKERS[tag.toLowerCase()];
      const marker = TYPE_MARKERS[tag.toLowerCase()] ?? TYPE_MARKERS[tag];
      const rest = (inline[2] ?? "").trim();
      if (chain) {
        sectionType = "skill";
        startSkill(rest, chain, lineNo);
        return;
      }
      if (marker) {
        if (marker === "passage" || marker === "dialogue") {
          sectionType = marker;
          startBlock(marker, rest, lineNo);
          return;
        }
        flushBlock();
        sectionType = marker;
        if (rest && marker !== "skill") {
          const e = entryFromTextLine(unitTitle, rest, marker, lineNo, errors);
          if (e) entries.push(e);
        }
        return;
      }
    }
    if (skillBlock) {
      const field = t.match(/^([^:：]{1,6})[:：]\s*(.*)$/);
      const key = field?.[1]?.trim() ?? "";
      if (field && SKILL_FIELD_KEYS.includes(key)) {
        const list = skillBlock.fields.get(key) ?? [];
        list.push((field[2] ?? "").trim());
        skillBlock.fields.set(key, list);
      } else {
        skillBlock.material.push(cleanMd(t));
      }
      return;
    }
    if (block?.type === "passage") {
      if (/^中文[:：]/.test(t)) {
        block.zhParas.push(t.replace(/^中文[:：]\s*/, ""));
      } else if (/^主旨题[:：]/.test(t)) {
        block.gistQ = t.replace(/^主旨题[:：]\s*/, "");
      } else if (/^选项[:：]/.test(t)) {
        block.gistOptions = splitList(t.replace(/^选项[:：]\s*/, ""));
      } else if (/^答案[:：]/.test(t)) {
        const a = t.replace(/^答案[:：]\s*/, "").trim().toUpperCase();
        block.gistAnswer = Math.max(0, "ABCDEFGH".indexOf(a[0] ?? "A"));
      } else {
        block.enParas.push(cleanMd(t));
      }
      return;
    }
    if (block?.type === "dialogue") {
      const turn = cleanMd(t).match(/^([A-Za-z][A-Za-z ]{0,20})[:：]\s*(.+)$/);
      if (turn) {
        const [en, zh] = (turn[2] ?? "").split("|").map((s) => s.trim());
        block.turns.push({ speaker: (turn[1] ?? "A").trim(), en: en ?? "", zh: zh ?? "" });
      } else if (/^中文[:：]/.test(t) && block.turns.length > 0) {
        const last = block.turns[block.turns.length - 1];
        if (last) last.zh = t.replace(/^中文[:：]\s*/, "");
      } else {
        errors.push({ line: lineNo, message: `对话轮次格式应为 A: 英文 | 中文：${t.slice(0, 40)}` });
      }
      return;
    }
    if (sectionType === "passage" || sectionType === "dialogue") {
      startBlock(sectionType, "", lineNo);
      if (sectionType === "passage") {
        block?.enParas.push(cleanMd(t));
      } else {
        const turn = t.match(/^([A-Za-z][A-Za-z ]{0,20})[:：]\s*(.+)$/);
        if (turn && block) {
          const [en, zh] = (turn[2] ?? "").split("|").map((s) => s.trim());
          block.turns.push({ speaker: (turn[1] ?? "A").trim(), en: en ?? "", zh: zh ?? "" });
        } else {
          errors.push({ line: lineNo, message: `对话轮次格式应为 A: 英文 | 中文：${t.slice(0, 40)}` });
        }
      }
      return;
    }
    if (sectionType === "skill") {
      errors.push({ line: lineNo, message: `技能任务须以 ##任务：标题 起条：${t.slice(0, 40)}` });
      return;
    }
    const e = entryFromTextLine(unitTitle, t, sectionType, lineNo, errors);
    if (e) entries.push(e);
  });
  flushBlock();
  if (entries.length === 0 && errors.length === 0) {
    errors.push({ line: 1, message: "没有解析到条目，检查格式或课程类型" });
  }
  return {
    name: parsedName, courseType, suggestedType, skillChain: null, entries, errors,
    warnings: collectWarnings(entries, courseType),
  };
}

/** 下发给客户端的载荷：主旨/细节题答案递归剥离（服务端判分）。 */
export function sanitizePayload(payloadJson: string | null): string | null {
  if (!payloadJson) return null;
  try {
    const payload = JSON.parse(payloadJson) as unknown;
    const strip = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(strip);
      if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (k === "answerIndex") continue;
          out[k] = strip(v);
        }
        return out;
      }
      return value;
    };
    return JSON.stringify(strip(payload));
  } catch {
    return null;
  }
}
