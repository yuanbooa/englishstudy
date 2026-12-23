// 词根词缀体系数据（2026-12-21）：用户上传五张图谱（小学生启蒙 /
// 中学生进阶 / 高频词缀 / 高频词根 36 / 大学生学术词根词缀）原创重组，
// 不照搬版式与营销语。五图去重结论：启蒙 10 ⊂ 进阶 16、学术 22 ⊂
// 高频 36，全集正好 36 个词根；分层只决定学习顺序与 ⭐优先清单，
// 同一词根只建一条。stage = 首次出现的阶段（启蒙 10 + 进阶新增 8 +
// 学术新增 12 + 高频补全 6 = 36）。本文件为纯数据，服务端建课与
// 客户端判分练习共用同一份真值。

export type RootStage = "启蒙" | "进阶" | "学术" | "高频补全";

export interface RootDef {
  /** 词根写法，如 "vis/vid"；首段为锚点匹配用主形。 */
  root: string;
  meaning: string;
  stage: RootStage;
  /** ⭐优先掌握（高频 10 词根 / 学术优先组）。 */
  priority?: boolean;
  /** 词族 4 词：[词, 中文]；首词为课程锚点引用（走基座）。 */
  family: [string, string][];
}

export const ROOTS: RootDef[] = [
  // ---- 启蒙 10 小词根 ----
  { root: "act", meaning: "做，行动", stage: "启蒙", priority: true, family: [["action", "行动"], ["active", "积极的"], ["react", "反应"], ["activity", "活动"]] },
  { root: "form", meaning: "形状，形成", stage: "启蒙", priority: true, family: [["form", "形式"], ["reform", "改革"], ["transform", "转变"], ["formation", "形成"]] },
  { root: "port", meaning: "搬运，带来", stage: "启蒙", priority: true, family: [["transport", "运输"], ["import", "进口"], ["export", "出口"], ["portable", "便携的"]] },
  { root: "vis/vid", meaning: "看", stage: "启蒙", family: [["visible", "可见的"], ["vision", "视力"], ["video", "视频"], ["evidence", "证据"]] },
  { root: "dict", meaning: "说，讲", stage: "启蒙", priority: true, family: [["predict", "预测"], ["dictionary", "词典"], ["contradict", "反驳"], ["dictate", "口述；命令"]] },
  { root: "script", meaning: "写", stage: "启蒙", family: [["describe", "描述"], ["manuscript", "手稿"], ["inscribe", "刻写"], ["subscribe", "订阅"]] },
  { root: "struct", meaning: "建造，构建", stage: "启蒙", priority: true, family: [["structure", "结构"], ["construct", "建造"], ["instruct", "指导"], ["destruction", "破坏"]] },
  { root: "mot/move", meaning: "移动", stage: "启蒙", family: [["motion", "运动"], ["move", "移动"], ["remove", "移除"], ["promote", "促进"]] },
  { root: "bio", meaning: "生命", stage: "启蒙", priority: true, family: [["biology", "生物学"], ["biography", "传记"], ["antibiotic", "抗生素"], ["biologist", "生物学家"]] },
  { root: "geo", meaning: "地球，土地", stage: "启蒙", family: [["geography", "地理"], ["geology", "地质学"], ["geometry", "几何"], ["geologist", "地质学家"]] },
  // ---- 进阶新增 8（进阶 16 = 启蒙 8 + 本组 8）----
  { root: "spect", meaning: "看，观察", stage: "进阶", priority: true, family: [["inspect", "检查"], ["respect", "尊重"], ["spectator", "观众"], ["aspect", "方面"]] },
  { root: "tract", meaning: "拉，拖，引", stage: "进阶", priority: true, family: [["attract", "吸引"], ["extract", "提取"], ["contract", "合同；收缩"], ["tractor", "拖拉机"]] },
  { root: "ject", meaning: "投，扔", stage: "进阶", priority: true, family: [["project", "项目；投射"], ["reject", "拒绝"], ["inject", "注射"], ["object", "物体；反对"]] },
  { root: "cred", meaning: "相信，信任", stage: "进阶", priority: true, family: [["credit", "信用"], ["credible", "可信的"], ["incredible", "难以置信的"], ["credential", "证书；资历"]] },
  { root: "gen", meaning: "产生，生成，种类", stage: "进阶", priority: true, family: [["generate", "产生"], ["general", "一般的"], ["generation", "一代"], ["genetic", "遗传的"]] },
  { root: "ten/tain", meaning: "持有，保持", stage: "进阶", family: [["retain", "保留"], ["contain", "包含"], ["maintain", "维持"], ["obtain", "获得"]] },
  { root: "fer", meaning: "携带，带来", stage: "进阶", family: [["transfer", "转移"], ["refer", "提及"], ["prefer", "更喜欢"], ["offer", "提供"]] },
  { root: "grad/gress", meaning: "步，行进", stage: "进阶", family: [["gradual", "逐渐的"], ["progress", "进步"], ["graduate", "毕业"], ["congress", "国会；大会"]] },
  // ---- 学术新增 12（学术 22 = 已学 10 + 本组 12）----
  { root: "vert/vers", meaning: "转，变", stage: "学术", family: [["convert", "转变"], ["version", "版本"], ["reverse", "逆转"], ["diverse", "多样的"]] },
  { root: "rupt", meaning: "打破，中断", stage: "学术", family: [["interrupt", "打断"], ["erupt", "爆发"], ["bankrupt", "破产"], ["disrupt", "扰乱"]] },
  { root: "therm", meaning: "热", stage: "学术", family: [["thermal", "热的"], ["thermometer", "温度计"], ["thermodynamics", "热力学"], ["thermostat", "恒温器"]] },
  { root: "micro", meaning: "微小", stage: "学术", family: [["microscope", "显微镜"], ["microscopic", "微观的"], ["microphone", "麦克风"], ["microbe", "微生物"]] },
  { root: "photo", meaning: "光", stage: "学术", family: [["photograph", "照片"], ["photosynthesis", "光合作用"], ["photocopy", "复印"], ["photographer", "摄影师"]] },
  { root: "chron", meaning: "时间", stage: "学术", family: [["chronology", "年表"], ["chronic", "慢性的"], ["chronological", "按时间顺序的"], ["chronicle", "编年史"]] },
  { root: "psych", meaning: "心理，精神", stage: "学术", priority: true, family: [["psychology", "心理学"], ["psychological", "心理的"], ["psychiatry", "精神病学"], ["psychologist", "心理学家"]] },
  { root: "graph", meaning: "写，记录，图", stage: "学术", priority: true, family: [["graphic", "图表的"], ["paragraph", "段落"], ["geography", "地理"], ["biography", "传记"]] },
  { root: "phon", meaning: "声音", stage: "学术", family: [["telephone", "电话"], ["microphone", "麦克风"], ["symphony", "交响乐"], ["phonetic", "语音的"]] },
  { root: "tele", meaning: "远距离", stage: "学术", family: [["television", "电视"], ["telephone", "电话"], ["telescope", "望远镜"], ["telegraph", "电报"]] },
  { root: "scope", meaning: "看，观察工具", stage: "学术", family: [["telescope", "望远镜"], ["microscope", "显微镜"], ["scope", "范围；视野"]] },
  { root: "log/-logy", meaning: "言说；学科", stage: "学术", family: [["logic", "逻辑"], ["dialogue", "对话"], ["biology", "生物学"], ["sociology", "社会学"]] },
  // ---- 高频补全 6（高频 36 = 前三阶段 30 + 本组 6）----
  { root: "mit/miss", meaning: "送，放出", stage: "高频补全", family: [["permit", "允许"], ["submit", "提交"], ["transmit", "传输"], ["mission", "任务"]] },
  { root: "duc/duct", meaning: "引导", stage: "高频补全", family: [["educate", "教育"], ["produce", "生产"], ["conduct", "进行；行为"], ["introduction", "介绍"]] },
  { root: "pos/pon", meaning: "放置", stage: "高频补全", family: [["position", "位置"], ["compose", "组成"], ["postpone", "推迟"], ["deposit", "存款；沉积"]] },
  { root: "press", meaning: "压", stage: "高频补全", family: [["pressure", "压力"], ["compress", "压缩"], ["impress", "给…留下印象"], ["depress", "使沮丧"]] },
  { root: "fac/fect", meaning: "做，制造", stage: "高频补全", family: [["factory", "工厂"], ["effect", "效果"], ["perfect", "完美的"], ["manufacture", "制造"]] },
  { root: "sens/sent", meaning: "感觉", stage: "高频补全", family: [["sense", "感觉"], ["sensitive", "敏感的"], ["consent", "同意"], ["sensation", "感觉；轰动"]] },
];

// ---- 词缀分组（已有单条目在构词法课，此处按系统分组整理，不重复建单条）----

export interface AffixGroup {
  title: string;
  note: string;
  items: { affix: string; meaning: string; example: string }[];
}

export const AFFIX_GROUPS: AffixGroup[] = [
  {
    title: "启蒙10词缀",
    note: "前缀在前面改意思，后缀在后面改词性。先认这 10 个，单词树就长得起来。",
    items: [
      { affix: "un-", meaning: "不", example: "unhappy" },
      { affix: "re-", meaning: "再；回", example: "rewrite" },
      { affix: "pre-", meaning: "预先；在前", example: "preview" },
      { affix: "mis-", meaning: "错误地", example: "mistake" },
      { affix: "over-", meaning: "过度；在上", example: "oversleep" },
      { affix: "-er", meaning: "做…的人/物", example: "teacher" },
      { affix: "-ful", meaning: "充满…的", example: "helpful" },
      { affix: "-less", meaning: "无…的", example: "helpless" },
      { affix: "-y", meaning: "有…的（形容词）", example: "sunny" },
      { affix: "-ly", meaning: "…地（副词）", example: "slowly" },
    ],
  },
  {
    title: "学术前缀·关系与方向",
    note: "学术 16 前缀前半：位置、方向与关系。读文献先拆前缀，词义方向先定一半。",
    items: [
      { affix: "inter-", meaning: "在…之间", example: "international" },
      { affix: "trans-", meaning: "穿越；转变", example: "transform" },
      { affix: "sub-", meaning: "在…下；次级", example: "subordinate" },
      { affix: "super-", meaning: "超过；更高级", example: "superior" },
      { affix: "post-", meaning: "在…之后", example: "postgraduate" },
      { affix: "pre-", meaning: "在…之前", example: "predict" },
      { affix: "co-/com-/con-", meaning: "共同；一起", example: "cooperate" },
      { affix: "de-", meaning: "向下；去除", example: "decrease" },
    ],
  },
  {
    title: "学术前缀·数量程度与立场",
    note: "学术 16 前缀后半：数量、大小、程度与立场。hyper-/hypo- 成对记（过高/过低）。",
    items: [
      { affix: "multi-", meaning: "多个", example: "multicultural" },
      { affix: "mono-", meaning: "单一", example: "monologue" },
      { affix: "anti-", meaning: "反对；抗", example: "antibiotic" },
      { affix: "auto-", meaning: "自己；自动", example: "autonomous" },
      { affix: "micro-", meaning: "微小", example: "microscope" },
      { affix: "macro-", meaning: "宏大", example: "macroeconomics" },
      { affix: "hyper-", meaning: "过度；超级", example: "hypertension" },
      { affix: "hypo-", meaning: "低下；缺乏", example: "hypothesis" },
    ],
  },
  {
    title: "后缀·名词",
    note: "后缀决定词性：这一组把词变成名词（人、事、概念）。学术表达靠名词化。",
    items: [
      { affix: "-tion/-sion", meaning: "行为；过程", example: "production" },
      { affix: "-ment", meaning: "结果；状态", example: "development" },
      { affix: "-ity", meaning: "性质；状态", example: "productivity" },
      { affix: "-ness", meaning: "性质；状态", example: "kindness" },
      { affix: "-ism", meaning: "主义；体系", example: "mechanism" },
      { affix: "-ist", meaning: "人；专家", example: "scientist" },
      { affix: "-logy", meaning: "学科；研究", example: "psychology" },
      { affix: "-graphy", meaning: "记录；描述", example: "photography" },
    ],
  },
  {
    title: "后缀·形容词",
    note: "这一组把词变成形容词（特征、性质）。-ful 与 -less 是反义对：充满 vs 无。",
    items: [
      { affix: "-ive", meaning: "有…性的", example: "active" },
      { affix: "-al", meaning: "…的", example: "cultural" },
      { affix: "-ic", meaning: "…的（学术）", example: "scientific" },
      { affix: "-ous", meaning: "充满…的", example: "dangerous" },
      { affix: "-able/-ible", meaning: "可…的", example: "acceptable" },
      { affix: "-ful", meaning: "充满…的", example: "careful" },
      { affix: "-less", meaning: "无…的", example: "careless" },
      { affix: "-y", meaning: "有…的", example: "healthy" },
    ],
  },
  {
    title: "后缀·动词与副词",
    note: "动词后缀表示「使…」；副词后缀 -ly 表示方式，-ward(s) 表示方向。",
    items: [
      { affix: "-ize/-ise", meaning: "使…化", example: "organise" },
      { affix: "-ify", meaning: "使…", example: "simplify" },
      { affix: "-ate", meaning: "使；成为", example: "activate" },
      { affix: "-en", meaning: "使…", example: "strengthen" },
      { affix: "-ly", meaning: "…地", example: "logically" },
      { affix: "-ward/-wards", meaning: "向…", example: "forward" },
    ],
  },
  {
    title: "否定前缀辨析",
    note: "in-/im-/il-/ir- 是同一个否定前缀的不同拼写：l 前用 il-，r 前用 ir-，b/m/p 前用 im-，其余 in-。un- 多用于形容词与动词，in- 多用于拉丁来源形容词。",
    items: [
      { affix: "un-", meaning: "不；相反", example: "unhappy" },
      { affix: "in-", meaning: "不；非", example: "incorrect" },
      { affix: "im-", meaning: "不（b/m/p 前）", example: "impossible" },
      { affix: "il-", meaning: "不（l 前）", example: "illegal" },
      { affix: "ir-", meaning: "不（r 前）", example: "irregular" },
      { affix: "dis-", meaning: "不；分离", example: "disagree" },
      { affix: "non-", meaning: "非；不", example: "non-stop" },
      { affix: "anti-", meaning: "反对；抗", example: "antibody" },
    ],
  },
];

// ---- 单词树 / 拆词链（启蒙 4 树 + 进阶 6 家族）----

export interface WordTree {
  base: string;
  baseMeaning: string;
  branches: { affix: string; word: string; meaning: string; pos: string }[];
}

export const WORD_TREES: WordTree[] = [
  { base: "help", baseMeaning: "帮助", branches: [
    { affix: "-ful", word: "helpful", meaning: "有帮助的", pos: "形容词" },
    { affix: "-less", word: "helpless", meaning: "无助的", pos: "形容词" },
    { affix: "-er", word: "helper", meaning: "帮手", pos: "名词" },
  ]},
  { base: "play", baseMeaning: "玩；播放", branches: [
    { affix: "-er", word: "player", meaning: "玩家；播放器", pos: "名词" },
    { affix: "-ground", word: "playground", meaning: "操场；游乐场", pos: "名词" },
  ]},
  { base: "happy", baseMeaning: "高兴的", branches: [
    { affix: "un-", word: "unhappy", meaning: "不高兴的", pos: "形容词" },
    { affix: "-ly", word: "happily", meaning: "高兴地", pos: "副词" },
    { affix: "-ness", word: "happiness", meaning: "幸福", pos: "名词" },
  ]},
  { base: "write", baseMeaning: "写", branches: [
    { affix: "-er", word: "writer", meaning: "作家", pos: "名词" },
    { affix: "re-", word: "rewrite", meaning: "重写", pos: "动词" },
    { affix: "-ing", word: "writing", meaning: "写作", pos: "名词" },
  ]},
  { base: "act", baseMeaning: "做，行动", branches: [
    { affix: "-ion", word: "action", meaning: "行动", pos: "名词" },
    { affix: "-ive", word: "active", meaning: "积极的", pos: "形容词" },
    { affix: "-ivity", word: "activity", meaning: "活动", pos: "名词" },
    { affix: "re-", word: "react", meaning: "反应", pos: "动词" },
  ]},
  { base: "create", baseMeaning: "创造", branches: [
    { affix: "-ive", word: "creative", meaning: "有创造力的", pos: "形容词" },
    { affix: "-ivity", word: "creativity", meaning: "创造力", pos: "名词" },
    { affix: "-ion", word: "creation", meaning: "创造；作品", pos: "名词" },
  ]},
  { base: "decide", baseMeaning: "决定", branches: [
    { affix: "-sion", word: "decision", meaning: "决定", pos: "名词" },
    { affix: "-sive", word: "decisive", meaning: "决定性的", pos: "形容词" },
    { affix: "-d", word: "decided", meaning: "已决定的", pos: "形容词" },
  ]},
  { base: "move", baseMeaning: "移动", branches: [
    { affix: "-ment", word: "movement", meaning: "运动；移动", pos: "名词" },
    { affix: "re-", word: "remove", meaning: "移除", pos: "动词" },
    { affix: "-ing", word: "moving", meaning: "移动的；动人的", pos: "形容词" },
  ]},
  { base: "possible", baseMeaning: "可能的", branches: [
    { affix: "im-", word: "impossible", meaning: "不可能的", pos: "形容词" },
    { affix: "-ility", word: "possibility", meaning: "可能性", pos: "名词" },
    { affix: "-ly", word: "possibly", meaning: "可能地", pos: "副词" },
  ]},
  { base: "care", baseMeaning: "关心；小心", branches: [
    { affix: "-ful", word: "careful", meaning: "小心的", pos: "形容词" },
    { affix: "-less", word: "careless", meaning: "粗心的", pos: "形容词" },
    { affix: "-fully", word: "carefully", meaning: "小心地", pos: "副词" },
  ]},
];

// ---- 猜词拆解单份真值：查面阶梯（concepts GUESS_LADDER 派生）与
// 练面题库共用本表，不再双份维护（2026-12-23 知识专栏审核）。----

export interface GuessWord {
  word: string;
  /** 猜词阶梯：透明 / 半透明 / 假拆解警示（有机整合批 1）。 */
  level?: "透明" | "半透明" | "假拆解警示";
  parts: string;
  prefix: string;
  root: string;
  suffix: string;
  pos: string;
  meaning: string;
  explain: string;
}

export const GUESS_BANK: GuessWord[] = [
  { word: "international", level: "透明", parts: "inter- + nation + -al", root: "nation", prefix: "inter-", suffix: "-al", pos: "形容词", meaning: "国际的", explain: "inter- 在…之间 + nation 国家 + -al 形容词后缀" },
  { word: "microscopic", level: "半透明", parts: "micro- + scope + -ic", root: "scope", prefix: "micro-", suffix: "-ic", pos: "形容词", meaning: "微观的", explain: "micro- 微小 + scope 看 + -ic 形容词后缀" },
  { word: "incredible", level: "半透明", parts: "in- + cred + -ible", root: "cred", prefix: "in-", suffix: "-ible", pos: "形容词", meaning: "难以置信的", explain: "in- 不 + cred 相信 + -ible 可…的" },
  { word: "transformation", level: "半透明", parts: "trans- + form + -ation", root: "form", prefix: "trans-", suffix: "-ation", pos: "名词", meaning: "转变；变革", explain: "trans- 跨越/转变 + form 形状 + -ation 名词后缀" },
  { word: "unhappy", level: "透明", parts: "un- + happy", root: "happy", prefix: "un-", suffix: "无", pos: "形容词", meaning: "不高兴的", explain: "un- 不 + happy 高兴的" },
  { word: "impossible", level: "半透明", parts: "im- + possible", root: "possible", prefix: "im-", suffix: "无", pos: "形容词", meaning: "不可能的", explain: "im- 不（p 前）+ possible 可能的" },
  { word: "predict", level: "透明", parts: "pre- + dict", root: "dict", prefix: "pre-", suffix: "无", pos: "动词", meaning: "预测", explain: "pre- 预先 + dict 说 = 预先说" },
  { word: "transport", level: "透明", parts: "trans- + port", root: "port", prefix: "trans-", suffix: "无", pos: "动词/名词", meaning: "运输", explain: "trans- 跨越 + port 搬运 = 运过去" },
  { word: "biology", level: "透明", parts: "bio + -logy", root: "bio", prefix: "无", suffix: "-logy", pos: "名词", meaning: "生物学", explain: "bio 生命 + -logy 学科" },
  { word: "telephone", level: "透明", parts: "tele- + phon", root: "phon", prefix: "tele-", suffix: "无", pos: "名词", meaning: "电话", explain: "tele- 远距离 + phon 声音" },
  { word: "helpful", level: "透明", parts: "help + -ful", root: "help", prefix: "无", suffix: "-ful", pos: "形容词", meaning: "有帮助的", explain: "help 帮助 + -ful 充满…的" },
  { word: "careless", level: "半透明", parts: "care + -less", root: "care", prefix: "无", suffix: "-less", pos: "形容词", meaning: "粗心的", explain: "care 小心 + -less 无…的 = 不小心" },
  { word: "understand", level: "假拆解警示", parts: "≠ under + stand", root: "不可拆", prefix: "不可拆", suffix: "不可拆", pos: "动词", meaning: "理解", explain: "词源与站立无关，整记不拆" },
  { word: "butterfly", level: "假拆解警示", parts: "≠ butter + fly", root: "不可拆", prefix: "不可拆", suffix: "不可拆", pos: "名词", meaning: "蝴蝶", explain: "复合形但义不可推，整记" },
  { word: "carpet", level: "假拆解警示", parts: "≠ car + pet", root: "不可拆", prefix: "不可拆", suffix: "不可拆", pos: "名词", meaning: "地毯", explain: "假朋友拆分，整记" },
  { word: "invaluable", level: "假拆解警示", parts: "in- ≠ 否定", root: "value", prefix: "in-（加强）", suffix: "-able", pos: "形容词", meaning: "极宝贵的", explain: "in- 在此表加强，与 valuable 方向相反，整记" },
  { word: "inflammable", level: "假拆解警示", parts: "in- ≠ 否定", root: "flame", prefix: "in-（加强）", suffix: "-able", pos: "形容词", meaning: "易燃的", explain: "与 flammable 同义，安全标识整记" },
  { word: "candidate", level: "假拆解警示", parts: "≠ can + did + ate", root: "不可拆", prefix: "不可拆", suffix: "不可拆", pos: "名词", meaning: "候选人", explain: "源于 candid 白袍，整记" },
];

/** 猜词五步（阅读/学术推断共用一套）。 */
export const GUESS_STEPS = [
  "识别前缀（看方向：否定/时间/位置）",
  "找到词根（定核心义）",
  "识别后缀（定词性）",
  "判断词性（名/动/形/副）",
  "推测词义并代入语境验证",
] as const;

/** 按词查所属词根：词族命中优先，其次词根主形为词首且词长大于词根。 */
export function rootForWord(word: string): RootDef | null {
  const w = word.toLowerCase();
  for (const r of ROOTS) {
    if (r.family.some(([f]) => f === w)) return r;
  }
  for (const r of ROOTS) {
    const forms = r.root.split("/").map((s) => s.replace("-", ""));
    if (forms.some((f) => f.length >= 3 && w.startsWith(f) && w.length > f.length + 1)) {
      return r;
    }
  }
  return null;
}
