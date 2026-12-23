// 导入模板/示例/规范单一真值：导入向导下载、填入示例、规范页、
// 回归自解析测试共用。模型二分（底座组课为主，导入只做材料）：
// 材料五型（短文/情景对话/句子/技能任务/混合）补底座没有的；
// 词汇/词块不再是并列课程类型，降为次要的「词表匹配」——粘贴
// 外部词表自动匹配底座只建引用，未匹配才建自定义扩展。旧七型
// 导出文件仍可导入，词汇/词块型自动走词表匹配路径。每型给
// .txt/.md/.json 三种模板，示例可一键导入演示课（可撤销）。
import type { ImportCourseType } from "./typed-import";

export interface ImportTypeSpec {
  value: ImportCourseType;
  label: string;
  hint: string;
  /** 选型：什么材料选它。 */
  chooseWhen: string;
  /** 练习方式一句话。 */
  practice: string;
  /** 字段规范行。 */
  fields: string[];
  templateTxt: string;
  templateMd: string;
  templateJson: string;
  /** 示例课名（一键导入演示）。 */
  demoName: string;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

export const IMPORT_TYPE_SPECS: ImportTypeSpec[] = [
  {
    value: "vocabulary", label: "词汇表", hint: "匹配底座",
    chooseWhen: "手里有一份外部词表（如中考 1600 词）要整表入课时用词表匹配；自己挑词组课请走「从底座组课」，不用导入。",
    practice: "逐条自动匹配 11,000 词底座只建引用（音标/释义/拼读/进度全用底座的）；未匹配才建自定义词条，五步学习。",
    fields: [
      "一行一词：term | 中文释义 | 音标(可选) | 英文例句(可选) | 例句中文(可选)",
      "也认：term 中文释义 / term,中文释义（CSV 引号内逗号不切分）/ Tab 分隔",
      "# Unit 1 分单元；Markdown 列表与表格行可直接粘贴（.md）",
    ],
    templateTxt: `课程名：我的词汇课
# Unit 1 日常
protect | 保护 | /prəˈtekt/ | We should protect the earth. | 我们应该保护地球。
earth | 地球
save,拯救
# Unit 2 活动
take part in 参加
agree to do | 同意做某事
`,
    templateMd: `课程名：我的词汇课
# Unit 1 日常
- **protect** | 保护 | /prəˈtekt/ | We should protect the earth. | 我们应该保护地球。
- **earth** | 地球
- **save**,拯救

# Unit 2 活动
| 词 | 释义 |
| --- | --- |
| take part in | 参加 |
| agree to do | 同意做某事 |
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "vocabulary", name: "我的词汇课",
      units: [
        { title: "Unit 1 日常", items: [
          { term: "protect", meaning: "保护", ipaUk: "/prəˈtekt/", exampleEn: "We should protect the earth.", exampleZh: "我们应该保护地球。" },
          { term: "earth", meaning: "地球" },
          { term: "save", meaning: "拯救" },
        ] },
        { title: "Unit 2 活动", items: [
          { term: "take part in", meaning: "参加" },
          { term: "agree to do", meaning: "同意做某事" },
        ] },
      ],
    }),
    demoName: "示例·词汇课",
  },
  {
    value: "chunk", label: "词块表", hint: "匹配底座",
    chooseWhen: "手里有一份外部短语搭配表要整表入课时用词表匹配；自己挑词块组课请走「从底座组课」。",
    practice: "逐条自动匹配 1,100 词块/400 句型底座只建引用；未匹配建自定义条目，学选拼整块提取。",
    fields: [
      "一行一词块：chunk | 中文释义 | 英文例句 | 例句中文（后两可省）",
      "# Unit 1 分单元；CSV/Tab/Markdown 表格同词汇型",
    ],
    templateTxt: `课程名：我的词块课
# Unit 1 常用搭配
take part in | 参加 | We take part in the game. | 我们参加比赛。
look forward to | 期待 | I look forward to seeing you. | 我期待见到你。
depend on | 依靠 | It depends on the weather. | 这取决于天气。
`,
    templateMd: `课程名：我的词块课
# Unit 1 常用搭配
- **take part in** | 参加 | We take part in the game. | 我们参加比赛。
- **look forward to** | 期待 | I look forward to seeing you. | 我期待见到你。
- **depend on** | 依靠 | It depends on the weather. | 这取决于天气。
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "chunk", name: "我的词块课",
      units: [{ title: "Unit 1 常用搭配", items: [
        { term: "take part in", meaning: "参加", exampleEn: "We take part in the game.", exampleZh: "我们参加比赛。" },
        { term: "look forward to", meaning: "期待", exampleEn: "I look forward to seeing you.", exampleZh: "我期待见到你。" },
        { term: "depend on", meaning: "依靠", exampleEn: "It depends on the weather.", exampleZh: "这取决于天气。" },
      ] }],
    }),
    demoName: "示例·词块课",
  },
  {
    value: "sentence", label: "句子", hint: "听写语序",
    chooseWhen: "例句/句型操练：一句一条，想练听写、语序、复述。",
    practice: "听写→语序重组→跟读；进间隔复习，错句进错误日志。",
    fields: [
      "一行一句：English sentence. | 中文翻译 | 标签(可选，如时态名)",
      "CSV 须给英文句加引号：\"I have lived here, for years.\",我住这里多年了",
      "英文至少 3 个词；# Unit 1 分单元",
    ],
    templateTxt: `课程名：我的句子课
# Unit 1 时态句
I have lived here for three years. | 我在这里住了三年。 | 现在完成时
She was reading when I called. | 我打电话时她正在看书。 | 过去进行时
If it rains tomorrow, we will stay at home. | 如果明天下雨，我们就待在家里。 | 条件句
`,
    templateMd: `课程名：我的句子课
# Unit 1 时态句
- I have lived here for three years. | 我在这里住了三年。 | 现在完成时
- She was reading when I called. | 我打电话时她正在看书。 | 过去进行时
- If it rains tomorrow, we will stay at home. | 如果明天下雨，我们就待在家里。 | 条件句
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "sentence", name: "我的句子课",
      units: [{ title: "Unit 1 时态句", items: [
        { itemType: "sentence", term: "I have lived here for three years.", meaning: "我在这里住了三年。", payload: { en: "I have lived here for three years.", zh: "我在这里住了三年。", tag: "现在完成时" } },
        { itemType: "sentence", term: "She was reading when I called.", meaning: "我打电话时她正在看书。", payload: { en: "She was reading when I called.", zh: "我打电话时她正在看书。", tag: "过去进行时" } },
      ] }],
    }),
    demoName: "示例·句子课",
  },
  {
    value: "passage", label: "短文", hint: "精读复述",
    chooseWhen: "整篇阅读材料：一篇一条，逐句精读+复述。",
    practice: "读→选（主旨/细节）→查（点词）→述（四格）→收（生词回收）。",
    fields: [
      "# Unit 1 分单元；## 标题 起一篇，正文逐段写英文",
      "中文：整段中文翻译（可选，逐句对齐时遮译更准）",
      "主旨题：问题 / 选项：A | B | C / 答案：A（答案服务端判分，不下发）",
      "建议 80–300 词一篇；太短预览会警告",
    ],
    templateTxt: `课程名：我的短文课
# Unit 1 入门短文
## A Small Trip
Last spring, Anna took a train to a small town near the sea. She walked along the quiet streets and bought fresh bread from a tiny shop. In the evening, she watched the sun go down over the water. She felt calm and happy, and she promised herself to come back one day with her family.
中文：去年春天，安娜坐火车去了一个海边小镇。她走在安静的街道上，在一家小店买了新鲜面包。傍晚，她看着太阳在水面落下。她感到平静而快乐，答应自己有一天带家人再来。
主旨题：What is the passage mainly about?
选项：A small trip to a seaside town | How to bake bread | A train timetable
答案：A
`,
    templateMd: `课程名：我的短文课
# Unit 1 入门短文
## A Small Trip
Last spring, Anna took a train to a small town near the sea. She walked along the quiet streets and bought fresh bread from a tiny shop. In the evening, she watched the sun go down over the water. She felt calm and happy, and she promised herself to come back one day with her family.

中文：去年春天，安娜坐火车去了一个海边小镇。她走在安静的街道上，在一家小店买了新鲜面包。傍晚，她看着太阳在水面落下。她感到平静而快乐，答应自己有一天带家人再来。
主旨题：What is the passage mainly about?
选项：A small trip to a seaside town | How to bake bread | A train timetable
答案：A
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "passage", name: "我的短文课",
      units: [{ title: "Unit 1 入门短文", items: [
        { itemType: "passage", term: "A Small Trip", meaning: "海边小镇之旅",
          payload: {
            title: "A Small Trip",
            sentences: [
              { en: "Last spring, Anna took a train to a small town near the sea.", zh: "去年春天，安娜坐火车去了一个海边小镇。" },
              { en: "She walked along the quiet streets and bought fresh bread from a tiny shop.", zh: "她走在安静的街道上，在一家小店买了新鲜面包。" },
              { en: "In the evening, she watched the sun go down over the water.", zh: "傍晚，她看着太阳在水面落下。" },
            ],
            gist: { question: "What is the passage mainly about?", options: ["A small trip to a seaside town", "How to bake bread", "A train timetable"], answerIndex: 0 },
          } },
      ] }],
    }),
    demoName: "示例·短文课",
  },
  {
    value: "dialogue", label: "情景对话", hint: "分角色跟读",
    chooseWhen: "对话脚本：一景一条，分角色演练。",
    practice: "听→演（你演一个角色）→挖空→复述；计口语/听力。",
    fields: [
      "# Unit 1 分单元；## 场景标题 起一景",
      "轮次：A: English line. | 中文（角色名用英文，至少 2 轮，建议 4–8 轮）",
    ],
    templateTxt: `课程名：我的对话课
# Unit 1 生活场景
## At a Café
A: Good morning. What would you like? | 早上好。你想喝什么？
B: A cup of tea, please. | 请给我一杯茶。
A: Anything else? | 还需要别的吗？
B: That is all, thanks. | 就这些，谢谢。
`,
    templateMd: `课程名：我的对话课
# Unit 1 生活场景
## At a Café
- A: Good morning. What would you like? | 早上好。你想喝什么？
- B: A cup of tea, please. | 请给我一杯茶。
- A: Anything else? | 还需要别的吗？
- B: That is all, thanks. | 就这些，谢谢。
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "dialogue", name: "我的对话课",
      units: [{ title: "Unit 1 生活场景", items: [
        { itemType: "dialogue", term: "At a Café", meaning: "咖啡馆点单",
          payload: { title: "At a Café", turns: [
            { speaker: "A", en: "Good morning. What would you like?", zh: "早上好。你想喝什么？" },
            { speaker: "B", en: "A cup of tea, please.", zh: "请给我一杯茶。" },
            { speaker: "A", en: "Anything else?", zh: "还需要别的吗？" },
            { speaker: "B", en: "That is all, thanks.", zh: "就这些，谢谢。" },
          ] } },
      ] }],
    }),
    demoName: "示例·对话课",
  },
  {
    value: "skill", label: "技能任务", hint: "听说读写任务",
    chooseWhen: "自己设计的听说读写练习：一个任务一条，带材料/提纲/槽位。",
    practice: "按子型进四/五步：阅读读选查述收、听力听写查跟述、口语备说评重说、写作纲写查改。",
    fields: [
      "# Unit 1 分单元；##任务：标题 起一任务（或 ##口语任务：标题）",
      "类型：阅读/听力/口语/写作/通用（决定走哪条流程）",
      "阅读/听力：材料：英文正文或脚本（可多行）+ 中文：翻译 + 主旨题/选项/答案",
      "口语：题目：英文题 + 提纲：a → b → c + 词块：x | y + 时长：60（秒）",
      "写作：题目：英文题 + 槽位：观点=starter | 例子=starter + 工具箱：a | b + 词数：100",
      "通用：题目：+ 自查：a | b；说明：一句话提示（方法只作一步提示）",
    ],
    templateTxt: `课程名：我的技能课
# Unit 1 听说读写各一
##任务：清晨的市场（精读）
类型：阅读
材料：Every Saturday, Mei walks to the small market near her home. She buys vegetables, warm bread, and yellow flowers for her mother. The bag becomes heavy, but she walks home slowly and happily.
中文：每个星期六，小梅步行去家附近的小市场。她买蔬菜、热面包和给妈妈的黄花。袋子变重了，但她慢慢地、开心地走回家。
主旨题：这篇主要讲什么？
选项：小梅周六去市场 | 小梅开面包房 | 妈妈卖花
答案：A
##任务：听一段日常
类型：听力
材料：I usually get up at seven. After breakfast, I walk to work. In the evening, I read for twenty minutes before bed.
中文：我通常七点起床。早饭后步行上班。晚上睡前读二十分钟书。
主旨题：这段主要讲什么？
选项：日常作息 | 一次旅行 | 工作会议
答案：A
##任务：介绍我的日常
类型：口语
题目：Talk about your daily routine for one minute.
提纲：起床 → 工作学习 → 晚上 → 周末
词块：I usually… | After that… | In the evening… | On weekends…
时长：60
自查：说满时长 | 提纲齐全 | 用上词块
##任务：PEEL·每天学一点
类型：写作
题目：Learning a little every day works. Write a PEEL paragraph.
槽位：观点=Learning a little every day is effective because… | 例子=For example,… | 解释=This helps me… | 收束=So I will…
工具箱：For example, | This means | As a result, | So
词数：70
自查：观点句 | 例子具体 | 连接词
`,
    templateMd: `课程名：我的技能课
# Unit 1 听说读写各一
##任务：清晨的市场（精读）
类型：阅读
材料：Every Saturday, Mei walks to the small market near her home. She buys vegetables, warm bread, and yellow flowers for her mother. The bag becomes heavy, but she walks home slowly and happily.
中文：每个星期六，小梅步行去家附近的小市场。她买蔬菜、热面包和给妈妈的黄花。袋子变重了，但她慢慢地、开心地走回家。
主旨题：这篇主要讲什么？
选项：小梅周六去市场 | 小梅开面包房 | 妈妈卖花
答案：A

##口语任务：介绍我的日常
题目：Talk about your daily routine for one minute.
提纲：起床 → 工作学习 → 晚上 → 周末
词块：I usually… | After that… | In the evening… | On weekends…
时长：60
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "skill", skillChain: "speaking", name: "我的技能课",
      units: [{ title: "Unit 1 口语任务", items: [
        { itemType: "task", taskType: "speaking", skillChain: "speaking",
          term: "话题：介绍我的日常", meaning: "Talk about your daily routine for one minute.",
          payload: { chain: "speaking", prompt: "Talk about your daily routine for one minute.",
            outline: "起床 → 工作学习 → 晚上 → 周末",
            outlineSlots: ["起床", "工作学习", "晚上", "周末"],
            chunks: ["I usually…", "After that…", "In the evening…", "On weekends…"],
            seconds: 60, checklist: ["说满时长", "提纲齐全", "用上词块"] } },
        { itemType: "task", taskType: "writing", skillChain: "writing",
          term: "写作：PEEL·每天学一点", meaning: "Learning a little every day works.",
          payload: { chain: "writing", genre: "PEEL段落",
            prompt: "Learning a little every day works. Write a PEEL paragraph.",
            slots: [
              { label: "观点", starter: "Learning a little every day is effective because…" },
              { label: "例子", starter: "For example,…" },
              { label: "解释", starter: "This helps me…" },
              { label: "收束", starter: "So I will…" },
            ],
            toolbox: ["For example,", "This means", "As a result,", "So"],
            targetWords: 70, checklist: ["观点句", "例子具体", "连接词"] } },
      ] }],
    }),
    demoName: "示例·技能任务课",
  },
  {
    value: "mixed", label: "混合", hint: "逐条标类型",
    chooseWhen: "一门课里混词汇、句子、对话、技能任务等多种条目。",
    practice: "每条按自己的类型进对应练习；进度仍是全局一份。",
    fields: [
      "# Unit 1 分单元；## 词汇 / ## 句子 / ## 对话 / ## 技能 分段切换类型",
      "或逐条标记：[词汇] protect 保护 / [口语] 话题：我的日常（后接字段行）",
      "短文/对话段内用 ## 标题起一篇/一景，技能段用 ##任务：标题",
    ],
    templateTxt: `课程名：我的混合课
# Unit 1 综合
## 词汇
protect 保护
earth 地球
## 句子
I have lived here for three years. | 我在这里住了三年。
## 技能
##任务：介绍我的日常
类型：口语
题目：Talk about your daily routine.
提纲：起床 → 工作学习 → 晚上
词块：I usually… | After that… | In the evening…
时长：45
## 对话
## At a Café
A: Good morning. What would you like? | 早上好。你想喝什么？
B: A cup of tea, please. | 请给我一杯茶。
A: Anything else? | 还需要别的吗？
B: That is all, thanks. | 就这些，谢谢。
`,
    templateMd: `课程名：我的混合课
# Unit 1 综合
## 词汇
- protect 保护
- earth 地球

## 句子
- I have lived here for three years. | 我在这里住了三年。

## 技能
##任务：介绍我的日常
类型：口语
题目：Talk about your daily routine.
提纲：起床 → 工作学习 → 晚上
词块：I usually… | After that… | In the evening…
时长：45
`,
    templateJson: json({
      app: "ying-yu-dan-ci-xue-xi-ying-yong", kind: "course", version: 3,
      courseType: "mixed", name: "我的混合课",
      units: [{ title: "Unit 1 综合", items: [
        { term: "protect", meaning: "保护" },
        { itemType: "sentence", term: "I have lived here for three years.", meaning: "我在这里住了三年。",
          payload: { en: "I have lived here for three years.", zh: "我在这里住了三年。", tag: "" } },
        { itemType: "task", taskType: "speaking", skillChain: "speaking",
          term: "话题：介绍我的日常", meaning: "Talk about your daily routine.",
          payload: { chain: "speaking", prompt: "Talk about your daily routine.",
            outlineSlots: ["起床", "工作学习", "晚上"],
            chunks: ["I usually…", "After that…", "In the evening…"], seconds: 45 } },
      ] }],
    }),
    demoName: "示例·混合课",
  },
];

export const IMPORT_SPEC_BY_TYPE: Record<ImportCourseType, ImportTypeSpec> =
  Object.fromEntries(IMPORT_TYPE_SPECS.map((s) => [s.value, s])) as Record<ImportCourseType, ImportTypeSpec>;

/** 导入材料五型：底座没有的材料与任务才导入。 */
export const MATERIAL_TYPE_SPECS: ImportTypeSpec[] = IMPORT_TYPE_SPECS.filter(
  (spec) =>
    spec.value === "passage" ||
    spec.value === "dialogue" ||
    spec.value === "sentence" ||
    spec.value === "skill" ||
    spec.value === "mixed",
);

/** 词表匹配两型（次要入口）：外部词/词块表整表匹配底座。 */
export const WORDLIST_TYPE_SPECS: ImportTypeSpec[] = IMPORT_TYPE_SPECS.filter(
  (spec) => spec.value === "vocabulary" || spec.value === "chunk",
);

export type ImportMode = "material" | "wordlist";
export const isWordlistType = (value: string): boolean =>
  value === "vocabulary" || value === "chunk";

/** 一页规范：选型/命名单元/去重已学/答案保密/质量清单/常见错误。 */
export const IMPORT_GUIDE_SECTIONS: { title: string; lines: string[] }[] = [
  {
    title: "先想清楚：组课还是导入",
    lines: [
      "底座有的不导入：词/词块/句型在底座已有音标、释义、例句、拼读与你的全局进度，自己挑词组课走「从底座组课」（条件筛选或搜索勾选，只建引用）。",
      "导入只补底座没有的：短文=整篇精读；情景对话=分角色演；句子=听写语序；技能任务=自己设计的听说读写任务；混合=一课多型逐条标。",
      "只有手里有现成外部词表（如中考词表）整表入课时才用次要入口「词表匹配」：自动匹配底座只建引用，未匹配才建自定义扩展，预览去重可撤销。",
      "选错型预览会提示「内容更像…」，点一下即可换型/换入口重解析，不丢文本；旧七型导出文件仍可导入，词汇/词块型自动走词表匹配。",
    ],
  },
  {
    title: "命名与单元",
    lines: [
      "课程名三种给法：向导首屏手填（优先）> 文件首行「课程名：中考高频词」（txt/md，JSON 用 name 字段）> 留空默认「我的导入课程」。写清来源与级别；同名课程可并存，靠类型与封面区分。",
      "# Unit 1 主题 分单元，单元名带主题（如 Unit 2 旅行场景）；按单元同步推进时一单元约 5–20 条。",
      "条目标题即队列里看到的名字：任务标题写动作+对象（话题：我的日常 / 写作：请假邮件），不要只写「练习1」。",
    ],
  },
  {
    title: "去重与已学",
    lines: [
      "同词多课只学一次：匹配基座的条目走引用，进度全局一份；已学条目导入后直接算已学，不重复推新。",
      "同内容短文/对话/任务按内容哈希去重，复用同一条目；同课重复条目只保留一条，预览标「重复」。",
      "导入默认不设当前、不加入在学、不抢主线；想学再在货架加入在学。整批可撤销，撤销不动已有进度。",
    ],
  },
  {
    title: "答案保密",
    lines: [
      "主旨题答案只存服务端，练习作答前界面不渲染答案；不要把答案写进题目或选项文字里。",
      "句子/对话的英文在听写、遮盖、挖空模式下作答前隐藏；中文翻译可放心填，遮译由流程控制。",
    ],
  },
  {
    title: "质量清单（导入前自查）",
    lines: [
      "每条有中文释义或明确题目；短文 80 词以上且带主旨题；对话 4–8 轮；口语带提纲+词块；写作带槽位+词数。",
      "预览的红色是错误（必须改，带行号），黄色是警告（能导入但支架弱）；结构树核对单元与条数，试练一条确认练习形态。",
    ],
  },
  {
    title: "常见错误",
    lines: [
      "CSV 英文句含逗号却没加引号 → 被切成两段；改用 | 分隔或给整句加引号。",
      "短文/对话/任务忘了 ## 标题 → 正文被当词表逐行解析；每篇/每景/每任务都要 ## 起头。",
      "技能任务漏「类型：」行 → 按通用任务走；阅读/听力漏「材料：」→ 报错无法导入。",
      "把方法长文当条目导入 → 队列只做材料任务；方法写进「说明：」一句提示即可。",
    ],
  },
];

/** 导入命名优先级：手填 > 文件首行/JSON name > 默认。向导与回归共用。 */
export const DEFAULT_IMPORT_COURSE_NAME = "我的导入课程";
export function resolveImportCourseName(
  handFilled: string,
  parsedName: string,
): string {
  return handFilled.trim() || parsedName.trim() || DEFAULT_IMPORT_COURSE_NAME;
}
