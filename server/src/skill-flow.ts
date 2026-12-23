// 技能流程自动化（2026-12-21）：方法不讲授、只嵌入流程。
// 本文件是纯逻辑真值，客户端分发、服务端脚手架状态、回归测试共用：
// - detectSkillChain：条目属于哪条自动练习链（材料优先，方法条目也
//   直接进材料练习，说明只作一步提示）；
// - scaffoldLevel：脚手架渐隐档位，由历史完成数与未解决错题驱动，
//   不让用户选难度（0 完整支架 / 1 半隐 / 2 自立）。

export type SkillChain =
  | "reading"
  | "listening"
  | "speaking"
  | "writing"
  | "syntax"
  | "function"
  | "connectors"
  | "generic";

export const SKILL_CHAINS: SkillChain[] = [
  "reading", "listening", "speaking", "writing",
  "syntax", "function", "connectors", "generic",
];

export interface SkillItemLike {
  kind?: string;
  title: string;
  unitTitle?: string | null;
  itemType?: string | null;
  taskType?: string | null;
  /** 显式技能链（custom_items.skill_chain / payload.chain），分发第一优先。 */
  skillChain?: string | null;
}

export function isSkillChain(value: string | null | undefined): value is SkillChain {
  return Boolean(value) && (SKILL_CHAINS as string[]).includes(value as string);
}

/** payload 里的 chain 字段（导入技能任务/重建技能课条目）。 */
export function chainFromPayload(payloadJson: string | null | undefined): SkillChain | null {
  if (!payloadJson) return null;
  try {
    const payload = JSON.parse(payloadJson) as { chain?: unknown };
    return isSkillChain(typeof payload.chain === "string" ? payload.chain : null)
      ? (payload.chain as SkillChain)
      : null;
  } catch {
    return null;
  }
}

/** 写作课单元（新旧标题）：课内词块/句型引用也走写作产出流程，不走五步。 */
const WRITING_UNIT = /^(Unit \d+ )?(句子[·骨架]|PEEL|连接产出|连接逻辑|篇章|邮件写作|观点文|问题描述|范文|纠错|输出爬坡|爬坡[·：]|附录·连接词)/;
/** 功能词表单元（句法与造句容器内）：填空整合判分。 */
const FUNCTION_UNIT = /(动词零件|名词零件|be 系统|have 系统|do 系统|情态动词|冠词|介词|代词与限定词|the\/a\/of\/to|功能词)/;
/** 连接词单元（写作课附录 / 构词法旧单元）：逻辑选词 + 串段。 */
const CONNECTOR_UNIT = /连接词|顺序先后|因果结果|转折对比|让步|目的条件|总结递进|位置标点/;
/** 造句法单元（骨架/扩展/长句）：语序 + 仿写。 */
const SYNTAX_UNIT = /(骨架|五大句型|底层公式|动词系统|扩展|修饰语序|从句|非谓语|长句|中式表达|否定疑问|30项|句法)/;

const READING_TITLE =
  /(精读|泛读|短文|阅读|复述四格|四格填法|主题句复述|关键词复述|脱稿复述|语音复述|猜词|标题首尾|主旨|细节定位|选材|段落|指代|文章压缩|新闻|技术文档|理解率|生词处理|生词回收)/;
const LISTENING_TITLE =
  /(精听|泛听|听写|听力|听不懂|连读|弱读|影子跟读|跟读复述|发音训练|漏听)/;
const SPEAKING_TITLE =
  /^(话题|场景)[：:]|口语|即兴|自由说|完整表达|爬坡|录音|对话|闲聊|面试|会议发言|点餐|问路|看病|购物|机场|酒店|电话|道歉|观点表达|替换表达|话题自由说/;
const WRITING_TITLE =
  /(写作|邮件|段落|主题句|证据句|解释句|收束句|三段式|观点文|让步句|举例论证|摘要|会议纪要|每日5句|旧作|改写|造句|纠错|PEEL|范文|连接产出|输出爬坡|请假|确认邮件)/;

/**
 * 条目 → 自动练习链。优先级：显式类型化条目（短文/对话/句子）>
 * 单元归属（写作/功能/连接/造句）> 显式 task_type > 标题关键词。
 * 返回 null = 不进技能流程（词汇五步 / 拼读判型 / 构词判分 / 易混，
 * 那些本身已是自动判分流程）。
 */
export function detectSkillChain(item: SkillItemLike): SkillChain | null {
  const title = item.title.trim();
  const unit = item.unitTitle ?? "";
  // 显式链第一优先：重建技能课与导入技能任务不再靠标题/单元猜。
  if (isSkillChain(item.skillChain)) return item.skillChain;
  if (item.itemType === "passage" || item.taskType === "passage") return "reading";
  if (item.itemType === "dialogue" || item.taskType === "dialogue") return "speaking";
  if (item.itemType === "sentence" || item.taskType === "sentence") return "generic";
  // 显式 task_type 次优先（phonics/confusable/morphology 是判分组件，不进技能链）。
  switch (item.taskType) {
    case "reading": return "reading";
    case "listening": case "shadowing": return "listening";
    case "speaking": return "speaking";
    case "writing": return "writing";
    case "syntax": case "longSentence": return "syntax";
    case "function": return "function";
    case "connectors": return "connectors";
    // generic 是存量默认值，不抢链：继续按单元/标题兜底，最后才 generic。
    case "phonics": case "confusable": case "morphology": return null;
    default: break;
  }
  // 单元归属兜底：写作课内的词块/句型引用、五表训练区条目。
  if (CONNECTOR_UNIT.test(unit) && !/PEEL/.test(unit)) return "connectors";
  if (WRITING_UNIT.test(unit)) return "writing";
  if (FUNCTION_UNIT.test(unit)) return "function";
  if (SYNTAX_UNIT.test(unit) && item.kind === "custom") return "syntax";
  switch (item.taskType) {
    case "listening":
    case "shadowing":
      return "listening";
    case "speaking":
      return "speaking";
    case "writing":
      return "writing";
    case "longSentence":
      return "syntax";
    case "phonics":
    case "confusable":
    case "morphology":
      return null;
    default:
      break;
  }
  if (item.kind !== "custom") return null;
  if (READING_TITLE.test(title) || /阅读|短文/.test(unit)) return "reading";
  if (LISTENING_TITLE.test(title) || /听力|精听|泛听|影子/.test(unit)) return "listening";
  if (SPEAKING_TITLE.test(title) || /口语|话题|场景|爬坡|自由表达/.test(unit)) return "speaking";
  if (WRITING_TITLE.test(title) || /写作|PEEL|邮件|观点文|输出爬坡/.test(unit)) return "writing";
  if (/(长句|找主干|去修饰|从句|五大句型|底层公式|修饰槽位|名词扩展|非谓语|指代还原|语序)/.test(title)) {
    return "syntax";
  }
  if (item.taskType === "generic" || item.itemType === "task") return "generic";
  return null;
}

/** task_outputs.task_type → 技能链（脚手架统计口径）。 */
export function chainForTaskType(taskType: string): SkillChain | null {
  switch (taskType) {
    case "reading":
    case "passage":
      return "reading";
    case "listening":
    case "shadowing":
      return "listening";
    case "speaking":
    case "dialogue":
      return "speaking";
    case "writing":
      return "writing";
    case "syntax":
    case "longSentence":
      return "syntax";
    case "function":
      return "function";
    case "connectors":
      return "connectors";
    case "generic":
    case "sentence":
      return "generic";
    default:
      return null;
  }
}

/** error_log.error_type → 技能链（未解决错题压支架）。 */
export function chainForErrorType(errorType: string): SkillChain | null {
  switch (errorType) {
    case "reading":
    case "passage":
      return "reading";
    case "listening":
      return "listening";
    case "speaking":
    case "dialogue":
      return "speaking";
    case "writing":
      return "writing";
    case "syntax":
    case "longSentence":
      return "syntax";
    case "function":
      return "function";
    case "connectors":
      return "connectors";
    case "task":
    case "sentence":
      return "generic";
    default:
      return null;
  }
}

/**
 * 脚手架渐隐：完成 ≥3 次半隐、≥8 次且未解决错题 ≤2 自立；
 * 未解决错题 ≥4 时不升档（错题先回收，支架不撤）。
 */
export function scaffoldLevel(done: number, unresolvedErrors: number): 0 | 1 | 2 {
  if (done >= 8 && unresolvedErrors <= 2) return 2;
  if (done >= 3 && unresolvedErrors < 4) return 1;
  return 0;
}

export const SCAFFOLD_LABELS = ["支架完整", "支架半隐", "自立练习"] as const;

/** 一句话提示：方法说明只取第一句，练习主界面不展开长文。 */
export function oneLineHint(meaningsZh: string, fallback: string): string {
  const text = meaningsZh.replace(/\s+/g, " ").trim();
  if (!text) return fallback;
  const first = text.split(/(?<=[。！？])/)[0]?.trim() ?? text;
  const clipped = first.length > 72 ? `${first.slice(0, 72)}…` : first;
  return clipped || fallback;
}
