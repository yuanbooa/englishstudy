// 自定义条目显式类型（治理批）：custom_items.item_type / task_type 的
// 分类真值。规则表是数据，服务端建条目、客户端任务分发兜底、迁移
// 0023 回填 SQL、回归测试共用同一份口径；改规则先改这里，再同步
// 迁移回填（已应用的迁移不改，新规则只影响新建条目与标题兜底）。
//
// item_type：word 词条 / rule 规则卡 / task 任务 / frame 框架句型 /
// root 词根卡。task_type：任务练习类型，null = 不走任务练习、走五步
// （词条/框架/部分规则卡）。分发优先级：存量 task_type > item_type
// 明确非任务 > 标题规则兜底（旧备份恢复的无类型行靠兜底，行为不变）。

export type ItemType =
  | "word" | "rule" | "task" | "frame" | "root"
  | "sentence" | "passage" | "dialogue";

/** 课程类型：材料五型 + 词表匹配两型（skill=技能任务，旧七型兼容）。 */
export type CourseType =
  | "vocabulary" | "chunk" | "sentence" | "passage" | "dialogue" | "mixed" | "skill";

export const COURSE_TYPE_LABELS: Record<CourseType, string> = {
  vocabulary: "词汇", chunk: "词块", sentence: "句子", passage: "短文",
  dialogue: "情景对话", mixed: "混合", skill: "技能",
};

/** 词库主题中文名（底座组课筛选/规则摘要与客户端共用单一真值）。 */
export const TOPIC_LABELS: Record<string, string> = {
  daily: "日常", society: "社会", thinking: "思维", nature: "自然",
  health: "健康", emotion: "情感", work: "工作", economy: "经济",
  government: "政府", science: "科学", education: "教育", travel: "旅行",
  technology: "科技", arts: "艺术", city: "城市", sport: "运动",
  media: "媒体", environment: "环境", history: "历史",
};

/** 负荷系数：每日量按类型加权（短文/对话一条顶多条词）。 */
export const COURSE_TYPE_LOAD: Record<CourseType, number> = {
  vocabulary: 1, chunk: 1.5, sentence: 2, passage: 6, dialogue: 4, mixed: 2, skill: 1,
};
export type TaskType =
  | "shadowing"
  | "speaking"
  | "writing"
  | "phonics"
  | "confusable"
  | "longSentence"
  | "listening"
  | "generic"
  | "morphology"
  | "sentence"
  | "passage"
  | "dialogue"
  // 技能流程链（skill-flow.ts 分发，分类规则不产出，只作产出记账类型）
  | "reading"
  | "syntax"
  | "function"
  | "connectors";

export interface ItemClassification {
  itemType: ItemType;
  taskType: TaskType | null;
}

/**
 * 查阅条目（知识=查）：rule 规则卡 / root 词根卡是陈述性参考，
 * 不进学习队列、不计每日量、不进课程进度分母；只在课程详情与
 * 知识总表里随查随用。task/word/frame 才是学习队列条目。
 */
export function isReferenceItemType(itemType: string | null | undefined): boolean {
  return itemType === "rule" || itemType === "root";
}

export const CONFUSABLE_TITLES = [
  "affect 与 effect", "borrow 与 lend", "say 与 tell", "hear 与 listen to",
  "look / see / watch", "bring 与 take", "come 与 go", "job 与 work",
  "house 与 home", "travel 与 trip", "price 与 cost", "win 与 beat",
  "remember 与 remind", "learn 与 study", "speak 与 talk",
  "beside 与 besides", "later 与 latter", "economic 与 economical",
  "historic 与 historical", "arrive / reach / get to", "cost、spend 与 take",
] as const;

// 构词法/词根：前缀命中或包含命中 → morphology 判分练习。
export const MORPHOLOGY_PREFIXES = [
  "词根", "词族树", "猜词拆解", "拆词链", "猜词五步", "构词推断",
  "学科词族", "易混提醒", "⭐优先", "启蒙10词缀", "学术前缀", "后缀·",
  "否定前缀",
] as const;
export const MORPHOLOGY_CONTAINS = [
  "词族意识", "词族扩展", "猜词三步", "构词猜词",
] as const;
// morphology 里属于词根卡 / 规则卡的子集（其余为任务）。
// 三面孔重构（2026-12-21）：词族树/拆词链/学科词族是判分任务
// （给词干选派生词），不是查阅卡，归 task；词根卡与⭐优先清单
// 是陈述性参考（知识=查），归 root，不进学习队列。
export const ROOT_PREFIXES = ["词根", "⭐优先10词根"] as const;
export const MORPHOLOGY_RULE_PREFIXES = [
  "易混提醒", "启蒙10词缀", "学术前缀", "后缀·", "否定前缀", "⭐优先10词缀",
] as const;

export const PHONICS_KEYWORDS = [
  "伪词", "判型", "切分", "解码", "拼读", "不发音", "重音", "ough",
  "音节", "元音", "辅音", "连读", "弱读", "音素",
] as const;
// 拼读分支里标题是规则名（规则卡）还是练习任务。
export const PHONICS_TASK_KEYWORDS = ["练习", "训练", "任务", "自测", "判型"] as const;

export const WRITING_EARLY_KEYWORDS = ["造句", "各造", "扩展一句", "从句合并"] as const;

export const LONG_SENTENCE_KEYWORDS = [
  "长句拆解", "找主干", "去修饰", "从句", "五大句型", "底层公式",
  "修饰槽位", "名词扩展", "非谓语", "指代",
] as const;

export const SHADOWING_KEYWORDS = ["影子跟读", "跟读复述"] as const;

export const SPEAKING_PREFIXES = ["话题：", "场景："] as const;
export const SPEAKING_KEYWORDS = [
  "口语", "录音", "自由说", "即兴", "完整表达", "复述", "对话", "闲聊",
  "面试", "会议发言", "课堂提问", "电话", "留言", "点餐", "问路",
  "看病", "购物", "道歉", "机场", "餐厅", "酒店", "社交", "串说",
  "1分钟观点",
] as const;
export const SPEAKING_SUFFIXES = ["观点"] as const;

export const WRITING_KEYWORDS = [
  "写作", "邮件", "段落", "主题句", "证据句", "解释句", "收束句",
  "三段式", "观点文", "让步句", "举例论证", "摘要", "会议纪要",
  "每日5句", "旧作", "六问", "改写", "造句", "纠错", "主谓一致",
  "时态一致", "状态动词", "搭配固定", "冠词", "PEEL", "填空自测",
  "替换", "转换", "变形", "串段", "词段落", "词短文", "词观点文",
  "词综合",
] as const;
export const WRITING_UNIT_KEYWORDS = ["写作", "PEEL", "邮件", "观点文", "输出爬坡"] as const;

export const LISTENING_KEYWORDS = ["精听", "泛听", "听写", "听力", "听不懂"] as const;

const hasAny = (text: string, keywords: readonly string[]) =>
  keywords.some((k) => text.includes(k));
const hasPrefix = (text: string, prefixes: readonly string[]) =>
  prefixes.some((p) => text.startsWith(p));

/**
 * 按标题（+所在单元）分类自定义条目。与治理批之前客户端
 * TaskPractice.classifyTask 的标题规则逐条等价，只多给出 itemType；
 * 回归测试以全部预置课自定义标题 + 合成用例锁定等价性。
 */
export function classifyCustomItem(
  rawTitle: string,
  unitTitle = "",
): ItemClassification {
  const title = rawTitle.trim();
  const unit = unitTitle ?? "";
  if ((CONFUSABLE_TITLES as readonly string[]).includes(title)) {
    return { itemType: "task", taskType: "confusable" };
  }
  if (
    hasPrefix(title, MORPHOLOGY_PREFIXES) ||
    hasAny(title, MORPHOLOGY_CONTAINS)
  ) {
    const itemType: ItemType = hasPrefix(title, ROOT_PREFIXES)
      ? "root"
      : hasPrefix(title, MORPHOLOGY_RULE_PREFIXES)
        ? "rule"
        : "task";
    return { itemType, taskType: "morphology" };
  }
  if (!/[一-鿿]/.test(title)) {
    // 英文标题：拼读字母组（ai / ay 等）是判型任务（规则讲授在
    // 拼读专栏查，课程里只留判型）；词缀/辨析组是规则卡（查阅，
    // 不进队列）；带省略号或多词短语是框架；单词是词条。
    if (title !== "a / an" && /^[a-z]{1,3}( \/ [a-z]{1,3})+$/.test(title)) {
      return { itemType: "task", taskType: "phonics" };
    }
    if (title.includes("...") || title.includes("…")) {
      return { itemType: "frame", taskType: null };
    }
    if (
      (title.startsWith("-") || title.endsWith("-")) &&
      !title.includes(" ") &&
      title.length <= 7 &&
      /^[a-z-]+$/.test(title)
    ) {
      return { itemType: "rule", taskType: null };
    }
    if (title.includes(" / ")) return { itemType: "rule", taskType: null };
    if (title.includes(" ")) return { itemType: "frame", taskType: null };
    return { itemType: "word", taskType: null };
  }
  if (hasAny(title, PHONICS_KEYWORDS)) {
    // 拼读条目在课程里一律是判型/切分/归因任务（规则讲授链回
    // 拼读专栏锚点查），不再有 rule 型拼读卡占学习队列。
    return { itemType: "task", taskType: "phonics" };
  }
  if (hasAny(title, WRITING_EARLY_KEYWORDS)) {
    return { itemType: "task", taskType: "writing" };
  }
  if (hasAny(title, LONG_SENTENCE_KEYWORDS)) {
    return { itemType: "task", taskType: "longSentence" };
  }
  if (hasAny(title, SHADOWING_KEYWORDS)) {
    return { itemType: "task", taskType: "shadowing" };
  }
  if (
    hasPrefix(title, SPEAKING_PREFIXES) ||
    hasAny(title, SPEAKING_KEYWORDS) ||
    SPEAKING_SUFFIXES.some((s) => title.endsWith(s))
  ) {
    return { itemType: "task", taskType: "speaking" };
  }
  if (hasAny(title, WRITING_KEYWORDS) || hasAny(unit, WRITING_UNIT_KEYWORDS)) {
    return { itemType: "task", taskType: "writing" };
  }
  if (hasAny(title, LISTENING_KEYWORDS)) {
    return { itemType: "task", taskType: "listening" };
  }
  return { itemType: "task", taskType: "generic" };
}

/** 分类轴对账校正（批3）：itemType/taskType/skillChain 确定性纠偏。 */
export function reconcileItemClassification(input: {
  itemType: string; taskType: string | null; skillChain: string | null;
}): { itemType: ItemType; taskType: TaskType | null; skillChain: string | null; reasons: string[] } {
  const reasons: string[] = [];
  let itemType = input.itemType as ItemType;
  let taskType = input.taskType as TaskType | null;
  let skillChain = input.skillChain;
  const setTask = (t: TaskType | null) => { if (taskType !== t) { reasons.push(`taskType ${taskType ?? "空"}→${t ?? "空"}`); taskType = t; } };
  const setChain = (c: string | null) => { if (skillChain !== c) { reasons.push(`skillChain ${skillChain ?? "空"}→${c ?? "空"}`); skillChain = c; } };
  if (itemType === "passage") { if (taskType !== "passage" && taskType !== "reading") setTask("passage"); setChain("reading"); }
  else if (itemType === "dialogue") { setTask("dialogue"); setChain("speaking"); }
  else if (itemType === "sentence") { setTask("sentence"); if (!skillChain) setChain("syntax"); }
  else if (itemType === "word" || itemType === "frame") { setTask(null); setChain(null); }
  else if (itemType === "rule" || itemType === "root") { if (taskType !== null && taskType !== "morphology") setTask("morphology"); setChain(null); }
  else if (itemType === "task") {
    if (!taskType) setTask("generic");
    if (!skillChain && taskType) {
      const chainByTask: Record<string, string> = {
        speaking: "speaking", dialogue: "speaking", writing: "writing",
        listening: "listening", shadowing: "listening", passage: "reading",
        reading: "reading", longSentence: "syntax", syntax: "syntax",
        function: "function", connectors: "connectors",
      };
      if (chainByTask[taskType]) setChain(chainByTask[taskType] as string);
    }
  } else { itemType = "word"; setTask(null); setChain(null); reasons.push("未知 itemType→word"); }
  return { itemType, taskType, skillChain, reasons };
}

/** 课程分类轴对账：type/courseType/courseRole/skillChain/sourceKind/ruleJson。 */
export function reconcileCourseClassification(input: {
  type: string; courseType: string; courseRole: string;
  skillChain: string | null; sourceKind: string; ruleJson: string | null;
}): { courseType: CourseType; courseRole: string; skillChain: string | null; sourceKind: string; reasons: string[] } {
  const reasons: string[] = [];
  let courseType = input.courseType as CourseType;
  let courseRole = input.courseRole;
  let skillChain = input.skillChain;
  let sourceKind = input.sourceKind;
  if (!["vocabulary", "chunk", "sentence", "passage", "dialogue", "mixed", "skill"].includes(courseType)) {
    reasons.push(`courseType ${courseType}→mixed`); courseType = "mixed";
  }
  if (input.type === "builtin") {
    if (sourceKind !== "builtin") { reasons.push(`sourceKind ${sourceKind}→builtin`); sourceKind = "builtin"; }
    if (courseRole !== "course") { reasons.push(`courseRole ${courseRole}→course`); courseRole = "course"; }
  } else if (input.ruleJson) {
    if (sourceKind !== "rule") { reasons.push(`sourceKind ${sourceKind}→rule`); sourceKind = "rule"; }
  } else if (sourceKind === "rule" || sourceKind === "builtin") {
    reasons.push(`sourceKind ${sourceKind}→snapshot`); sourceKind = "snapshot";
  }
  if (courseType === "skill" && !skillChain) { reasons.push("skillChain 空→generic"); skillChain = "generic"; }
  if (courseType !== "skill" && courseType !== "mixed" && skillChain) {
    reasons.push(`skillChain ${skillChain}→空（非技能/混合课）`); skillChain = null;
  }
  if (!["course", "training", "guide"].includes(courseRole)) { reasons.push(`courseRole ${courseRole}→course`); courseRole = "course"; }
  return { courseType, courseRole, skillChain, sourceKind, reasons };
}
