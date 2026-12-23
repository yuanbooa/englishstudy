/**
 * 知识专栏 + 弹性计划（两件独立的事）。
 *
 * - 拼读 / 句法是基础知识内容，独立成专栏，随时查阅：只有干货知识
 *   结构（规则/公式/表格/例句，例外以条目并入），无练习项目、无进度
 *   打卡、不加入课程计划。例句可点朗读，例词可点开详情，句法条目
 *   互链句型库相关句型。
 * - 词汇 / 词块 / 句型不设课时，融入今日队列、词库三分段与生熟本；
 * - 输入输出与冲刺总测融入快速测验（见 Quiz.tsx），拼读/句法错题
 *   链回专栏对应条目查阅；
 * - 180 天只作弹性参考节奏：建议每日量与阶段目标，不锁天、不催补课。
 *
 * 目标算式（诚实标注）：新词 12/天 × 约 154 个新学日 ≈ 1,850，加已学
 * 约 1,900 识别词；词块 3/天 ≈ 460 条；句型 2/天 ≈ 310 条新学。
 * 对应稳定 A2、向 B1 过渡，不承诺流利。
 */

export const PLAN = {
  days: 180,
  daily: { newWords: 12, chunks: 3, patterns: 2, minutes: 45 },
  targets: { words: 1900, chunks: 460, patterns: 310 },
  /** 到期卡超过此数提示新词减半（约 3.5 天的新增量）。 */
  dueHalveThreshold: 60,
} as const;

export interface LessonTable {
  columns: string[];
  rows: string[][];
  /** Column whose English words open word detail (speaker reads the row). */
  exampleColumns?: number[];
  /** [UK, US] columns; the primary-accent side is highlighted + speakable. */
  accentColumns?: [number, number];
  /** Column holding a phonics lesson number, rendered as a jump link. */
  lessonColumn?: number;
}

export interface LessonPoint {
  t: string;
  d: string;
  table?: LessonTable;
  examples?: LessonExample[];
}

/** 结构示例：英文例句 + 中文 + 轻量成分标注（S/V/O/C/M、从句边界）。 */
export interface LessonExample {
  en: string;
  zh: string;
  mark?: string;
}

/** 句法条目互链的句型库条目（400 条中的真实 id）。 */
export interface RelatedPattern {
  id: string;
  label: string;
}

export type ModuleKind = "phonics" | "grammar";

export interface ModuleLesson {
  /** phonics-story（总览）/ phonics-1..13 / grammar-1..30. */
  id: string;
  kind: ModuleKind;
  /** 1-based position inside its column; 故事总览为 0。 */
  index: number;
  group: string;
  title: string;
  /** 干货知识结构：规则/公式/例词条目，例外直接并入条目。 */
  points: LessonPoint[];
  /** 相关句型（句法条目互链句型库，点开句型详情）。 */
  relatedPatterns?: RelatedPattern[];
}

export const PHONICS_GROUPS: string[] = [
  "总览",
  "音素",
  "规则",
  "音节",
  "解码",
  "词尾与例外",
];

const PHONICS_GROUP_OF = [
  "音素", "音素", "音素", "音素",
  "规则", "规则", "规则", "规则",
  "音节", "音节",
  "解码",
  "词尾与例外", "词尾与例外",
];

export const GRAMMAR_GROUPS: string[] = [
  "句型骨架",
  "动词系统",
  "否定疑问与一致",
  "扩展与连接",
  "从句与非谓语",
  "长句与篇章",
];

function grammarGroupOf(index: number): string {
  if (index < 7) return "句型骨架";
  if (index < 14) return "动词系统";
  if (index < 16) return "否定疑问与一致";
  if (index < 22) return "扩展与连接";
  if (index < 26) return "从句与非谓语";
  return "长句与篇章";
}

/**
 * 30 项最小语法：每项只留干货结构——公式、对照例句（肯定/否定/疑问或
 * 转换、禁用形/中式对照，带中文与成分标注）、相关句型互链。
 */
export const GRAMMAR: {
  title: string;
  points: LessonPoint[];
  relatedPatterns: RelatedPattern[];
}[] = [
  { title: "S+V 主谓骨架", relatedPatterns: [
      { id: "begin-to-do", label: "begin to do" },
      { id: "start-doing", label: "start doing" },
      { id: "continue-to-do", label: "continue to do" },
    ], points: [
    { t: "结构", d: "S + V（不及物动词）。句子最短也要有主语和谓语；先找谓语，再问「谁做」定主语，其余都是修饰（M）。", examples: [
      { en: "Birds fly.", zh: "鸟会飞。", mark: "S Birds · V fly" },
      { en: "He arrived late.", zh: "他迟到了。", mark: "S He · V arrived · M late" },
      { en: "The baby is sleeping.", zh: "宝宝在睡觉。", mark: "S The baby · V is sleeping" },
    ] },
    { t: "否定 / 疑问", d: "实义动词借 do/does/did；be 动词直接变形。", examples: [
      { en: "Birds do not fly at night.", zh: "鸟夜里不飞。", mark: "do not + V 原形" },
      { en: "Did he arrive late?", zh: "他迟到了吗？", mark: "Did + S + V 原形" },
      { en: "Is the baby sleeping?", zh: "宝宝在睡觉吗？", mark: "be 提前" },
    ] },
    { t: "中式对照", d: "中文可省主语，英文不行；中文「很 + 形容词」英文要 be。", examples: [
      { en: "✗ Very tired today. → ✓ I am very tired today.", zh: "今天很累。（不能省 I am）" },
      { en: "✗ He very happy. → ✓ He is very happy.", zh: "他很开心。（形容词前要有 be）" },
    ] },
  ] },
  { title: "S+V+O 动宾", relatedPatterns: [
      { id: "agree-to-something", label: "agree to something" },
      { id: "apologise-to-someone-for-something", label: "apologise to someone for something" },
      { id: "enjoy-doing", label: "enjoy doing" },
    ], points: [
    { t: "结构", d: "S + V（及物动词）+ O。宾语回答「动词 + 什么/谁」。", examples: [
      { en: "I love music.", zh: "我喜欢音乐。", mark: "S I · V love · O music" },
      { en: "She reads a book every night.", zh: "她每晚读一本书。", mark: "S She · V reads · O a book · M every night" },
      { en: "We need more time.", zh: "我们需要更多时间。", mark: "S We · V need · O more time" },
    ] },
    { t: "否定 / 疑问", d: "doesn't / Did 后动词恢复原形。", examples: [
      { en: "She doesn't read books at night.", zh: "她夜里不读书。", mark: "doesn't + read（去 -s）" },
      { en: "Do you need more time?", zh: "你需要更多时间吗？", mark: "Do + S + V 原形 + O" },
    ] },
    { t: "禁用形", d: "不及物动词（arrive、listen、wait、look）后要加介词才能带宾语。", examples: [
      { en: "✗ arrive the station → ✓ arrive at the station", zh: "到达车站" },
      { en: "✗ listen music → ✓ listen to music", zh: "听音乐" },
      { en: "✗ wait me → ✓ wait for me", zh: "等我" },
    ] },
  ] },
  { title: "S+V+C 系表（5 类系动词）", relatedPatterns: [
      { id: "be-able-to-do", label: "be able to do" },
      { id: "be-glad-to-do", label: "be glad to do" },
      { id: "be-ready-to-do", label: "be ready to do" },
      { id: "seem-to-do", label: "seem to do" },
    ], points: [
    { t: "结构", d: "S + 系动词 + C（形容词/名词）。表语说明主语「是什么、怎么样」。", examples: [
      { en: "She is happy.", zh: "她很开心。", mark: "S She · V is · C happy" },
      { en: "The food tastes delicious.", zh: "这食物尝起来很美味。", mark: "S The food · V tastes · C delicious" },
      { en: "He became a teacher.", zh: "他成了一名老师。", mark: "S He · V became · C a teacher" },
    ] },
    { t: "五类系动词", d: "be；感官 look/sound/smell/taste/feel；变化 become/get/turn；保持 stay/keep/remain；似乎 seem/appear。后接形容词，不接副词。", examples: [
      { en: "You look tired today.", zh: "你今天看起来很累。", mark: "look + adj." },
      { en: "It is getting cold.", zh: "天变冷了。", mark: "get + adj.（变化）" },
      { en: "She seems busy.", zh: "她看起来很忙。", mark: "seem + adj." },
    ] },
    { t: "否定 / 疑问与禁用形", d: "be 直接加 not / 提前；感官动词借 do。", examples: [
      { en: "She is not happy. / Is she happy?", zh: "她不开心。/ 她开心吗？" },
      { en: "✗ tastes deliciously → ✓ tastes delicious", zh: "系动词后用形容词，不用副词。" },
      { en: "✗ I feel happily. → ✓ I feel happy.", zh: "我感到开心。" },
    ] },
  ] },
  { title: "S+V+IO+DO 双宾", relatedPatterns: [
      { id: "give-someone-a-call", label: "give someone a call" },
      { id: "give-someone-a-lift", label: "give someone a lift" },
      { id: "keep-something-from-someone", label: "keep something from someone" },
    ], points: [
    { t: "结构", d: "S + V + IO（人，间接宾语）+ DO（物，直接宾语）。", examples: [
      { en: "She gave me a book.", zh: "她给了我一本书。", mark: "S She · V gave · IO me · DO a book" },
      { en: "Please send him an email.", zh: "请给他发一封邮件。", mark: "V send · IO him · DO an email" },
      { en: "My mother bought me a coat.", zh: "妈妈给我买了一件外套。", mark: "IO me · DO a coat" },
    ] },
    { t: "转换", d: "⇄ S + V + DO + to/for + IO。give/send/show/teach 用 to；buy/make/cook 用 for。", examples: [
      { en: "She gave a book to me.", zh: "她把一本书给了我。", mark: "DO + to + IO" },
      { en: "My mother bought a coat for me.", zh: "妈妈为我买了一件外套。", mark: "DO + for + IO" },
    ] },
    { t: "禁用形", d: "explain、suggest、say 不能双宾，必须用 to 引出人。", examples: [
      { en: "✗ explain me the rule → ✓ explain the rule to me", zh: "给我讲一下规则" },
      { en: "✗ suggest me a plan → ✓ suggest a plan to me", zh: "向我建议一个方案" },
    ] },
  ] },
  { title: "S+V+O+C 宾补", relatedPatterns: [
      { id: "make-someone-do-something", label: "make someone do something" },
      { id: "keep-someone-waiting", label: "keep someone waiting" },
      { id: "see-someone-doing", label: "see someone doing" },
      { id: "catch-someone-doing-something", label: "catch someone doing something" },
    ], points: [
    { t: "结构", d: "S + V + O + C。宾补补充说明宾语「是什么、怎么样、做什么」。", examples: [
      { en: "They called him Tom.", zh: "他们叫他汤姆。", mark: "O him · C Tom（him = Tom）" },
      { en: "We made him happy.", zh: "我们让他开心。", mark: "O him · C happy" },
      { en: "I saw her cross the street.", zh: "我看见她过了马路。", mark: "O her · C cross the street（原形）" },
    ] },
    { t: "判定：宾补还是双宾", d: "O = C 是宾补（him = Tom）；O ≠ C 是双宾（me ≠ a book）。", examples: [
      { en: "She gave me a book.", zh: "双宾：me ≠ a book。", mark: "IO + DO" },
      { en: "She made me a leader.", zh: "宾补：me = a leader。", mark: "O + C" },
    ] },
    { t: "常见宾补形式", d: "名词、形容词、动词原形（make/let/see 后）、doing（see/watch 后表进行）、done（表被动）。", examples: [
      { en: "Let me help you.", zh: "让我帮你。", mark: "let + O + V 原形" },
      { en: "I heard him singing.", zh: "我听见他在唱歌。", mark: "hear + O + doing" },
      { en: "Please keep the door closed.", zh: "请让门关着。", mark: "keep + O + done" },
    ] },
  ] },
  { title: "There be 存在句", relatedPatterns: [
      { id: "there-is-no-need-to-do", label: "There is no need to do" },
      { id: "there-is-no-point-in-doing", label: "There is no point in doing" },
    ], points: [
    { t: "结构", d: "There + be + 名词 + 地点/时间。be 与后面的名词一致（就近原则）。", examples: [
      { en: "There is a book on the table.", zh: "桌上有一本书。", mark: "There is + 单数名词" },
      { en: "There are two books on the table.", zh: "桌上有两本书。", mark: "There are + 复数名词" },
      { en: "There was a meeting yesterday.", zh: "昨天有个会议。", mark: "过去时 was" },
    ] },
    { t: "否定 / 疑问", d: "be 后加 not / be 提前；some 变 any。", examples: [
      { en: "There isn't any water in the bottle.", zh: "瓶子里没有水。", mark: "isn't + any" },
      { en: "Are there any questions?", zh: "有问题吗？", mark: "Are there …?" },
    ] },
    { t: "分工与中式对照", d: "There be 表存在（某处有），have 表拥有（某人有）。", examples: [
      { en: "I have a book.", zh: "我有一本书。（拥有）" },
      { en: "✗ There has a book on the table. → ✓ There is a book on the table.", zh: "桌上有一本书。（存在，不用 has）" },
    ] },
  ] },
  { title: "形式主语 it", relatedPatterns: [
      { id: "it-is-adj-for-someone-to-do", label: "It is + adj. + for someone to do" },
      { id: "it-takes-someone-some-time-to-do", label: "It takes someone some time to do" },
      { id: "its-time-to-do", label: "It's time to do" },
      { id: "it-is-worth-doing", label: "It is worth doing something" },
    ], points: [
    { t: "结构一", d: "It is + adj. + (for someone) + to do。to do 是真主语，it 只占位。", examples: [
      { en: "It is important to learn English.", zh: "学英语很重要。", mark: "It 占位 · 真主语 to learn English" },
      { en: "It is easy for me to do it.", zh: "这对我来说很容易。", mark: "for me = to do 的逻辑主语" },
    ] },
    { t: "结构二", d: "It is + adj./名词 + that 从句；It takes someone some time to do 表花费。", examples: [
      { en: "It is clear that he is right.", zh: "很明显他是对的。", mark: "真主语 that he is right" },
      { en: "It takes me 30 minutes to get to school.", zh: "我到学校要 30 分钟。", mark: "It takes + 人 + 时间 + to do" },
    ] },
    { t: "真主语后置", d: "长主语一律后置，先说 it is + 评价，再说事情本身。", examples: [
      { en: "To learn English is important. → It is important to learn English.", zh: "后置后更自然。" },
      { en: "✗ It is important learn English. → ✓ It is important to learn English.", zh: "to 不能省。" },
    ] },
  ] },
  { title: "一般现在（含三单 -s）", relatedPatterns: [
      { id: "tend-to-do-something", label: "tend to do" },
      { id: "be-used-to-ing", label: "be used to doing something" },
    ], points: [
    { t: "结构", d: "S + V（原形）；主语是第三人称单数（he/she/it/单数名词）时 V + -s/-es。", examples: [
      { en: "I work every day. / She works every day.", zh: "我每天工作。/ 她每天工作。", mark: "she → works（+ -s）" },
      { en: "Water boils at 100°C.", zh: "水在 100°C 沸腾。", mark: "事实/规律" },
      { en: "The sun rises in the east.", zh: "太阳从东方升起。", mark: "rises（+ -s）" },
    ] },
    { t: "否定 / 疑问", d: "doesn't / Does 后动词去 -s 恢复原形。", examples: [
      { en: "She doesn't work on Sundays.", zh: "她周日不工作。", mark: "doesn't + work" },
      { en: "Does she work every day?", zh: "她每天工作吗？", mark: "Does + she + work" },
    ] },
    { t: "中式对照", d: "中文动词不变形，英文三单 -s 是最常漏的一处。", examples: [
      { en: "✗ She work every day. → ✓ She works every day.", zh: "她每天工作。" },
      { en: "✗ He like music. → ✓ He likes music.", zh: "他喜欢音乐。" },
    ] },
  ] },
  { title: "一般过去", relatedPatterns: [
      { id: "used-to-do", label: "used to do" },
      { id: "manage-to-do", label: "manage to do" },
    ], points: [
    { t: "结构", d: "S + V-ed / 不规则过去式。常与 yesterday、last night、two days ago 连用。", examples: [
      { en: "I worked yesterday.", zh: "我昨天工作了。", mark: "work → worked" },
      { en: "She went home early.", zh: "她很早就回家了。", mark: "go → went（不规则）" },
      { en: "We saw a good film last night.", zh: "我们昨晚看了一部好电影。", mark: "see → saw" },
    ] },
    { t: "否定 / 疑问", d: "didn't / Did 后动词恢复原形，过去式标记只出现一次。", examples: [
      { en: "She didn't go home early.", zh: "她没有早回家。", mark: "didn't + go" },
      { en: "Did you see the film?", zh: "你看那部电影了吗？", mark: "Did + you + see" },
    ] },
    { t: "禁用形", d: "did 与过去式不能同现。", examples: [
      { en: "✗ Did she went home? → ✓ Did she go home?", zh: "她回家了吗？" },
      { en: "✗ I didn't worked. → ✓ I didn't work.", zh: "我没工作。" },
    ] },
  ] },
  { title: "将来 will / be going to", relatedPatterns: [
      { id: "be-due-to-do-something", label: "be due to do" },
      { id: "be-sure-to-do", label: "be sure to do" },
      { id: "intend-to-do-something", label: "intend to do" },
    ], points: [
    { t: "will", d: "预测、临时决定、承诺。will + 动词原形，无三单变化。", examples: [
      { en: "I will help you.", zh: "我来帮你。（刚决定）", mark: "will + help" },
      { en: "It will rain tomorrow.", zh: "明天会下雨。（预测）" },
      { en: "I won't be late again.", zh: "我不会再迟到了。（承诺，won't = will not）" },
    ] },
    { t: "be going to", d: "已有计划、或有迹象将要发生。be 随主语变。", examples: [
      { en: "We are going to travel in July.", zh: "我们打算七月去旅行。（计划）", mark: "are going to + travel" },
      { en: "Look at the clouds — it is going to rain.", zh: "看这云——要下雨了。（迹象）" },
    ] },
    { t: "疑问与对照", d: "Will you …? 表请求；Are you going to …? 问计划。", examples: [
      { en: "Will you open the window?", zh: "你能开一下窗吗？（请求）" },
      { en: "Are you going to travel this summer?", zh: "你今年夏天打算旅行吗？（计划）" },
      { en: "✗ I will to go. → ✓ I will go.", zh: "will 后不加 to。" },
    ] },
  ] },
  { title: "进行时 be + doing", relatedPatterns: [
      { id: "be-busy-doing", label: "be busy doing" },
      { id: "keep-someone-waiting", label: "keep someone waiting" },
      { id: "see-someone-doing", label: "see someone doing" },
    ], points: [
    { t: "结构", d: "S + be + V-ing。be 决定时态：am/is/are 现在进行，was/were 过去进行。", examples: [
      { en: "I am working now.", zh: "我现在正在工作。", mark: "am + working" },
      { en: "She was reading at eight last night.", zh: "她昨晚八点在看书。", mark: "was + reading（过去某时）" },
      { en: "They are playing football.", zh: "他们在踢足球。", mark: "are + playing" },
    ] },
    { t: "否定 / 疑问", d: "be 后加 not / be 提前，doing 不变。", examples: [
      { en: "I am not working now.", zh: "我现在没在工作。" },
      { en: "Are you listening to me?", zh: "你在听我说话吗？" },
    ] },
    { t: "例外：状态动词", d: "know、understand、like、want、need 表状态不用进行时。", examples: [
      { en: "✗ I am understanding you. → ✓ I understand you.", zh: "我明白你的意思。" },
      { en: "✗ She is wanting a cup of tea. → ✓ She wants a cup of tea.", zh: "她想要一杯茶。" },
    ] },
  ] },
  { title: "现在完成 have + done", relatedPatterns: [
      { id: "be-able-to-do", label: "be able to do" },
      { id: "be-made-to-do", label: "be made to do" },
    ], points: [
    { t: "结构", d: "S + have/has + 过去分词。过去发生，但与现在有关联。", examples: [
      { en: "I have seen this film before.", zh: "我以前看过这部电影。", mark: "have + seen（经历）" },
      { en: "She has lost her key.", zh: "她把钥匙弄丢了。（现在还没找到）", mark: "has + lost（结果）" },
      { en: "He has lived here for ten years.", zh: "他在这里住了十年了。（持续至今）", mark: "has lived + for 十年" },
    ] },
    { t: "否定 / 疑问与标志词", d: "haven't/hasn't + done；Have you ever …?；already、yet、ever、never、for、since 是信号。", examples: [
      { en: "Have you ever been to Beijing?", zh: "你去过北京吗？", mark: "ever + been" },
      { en: "I haven't finished yet.", zh: "我还没做完。", mark: "yet 放句尾" },
    ] },
    { t: "禁用形", d: "不与 yesterday、last night 等明确过去时间连用，那时用一般过去。", examples: [
      { en: "✗ I have seen it yesterday. → ✓ I saw it yesterday.", zh: "我昨天看见了它。" },
      { en: "✗ She has went home. → ✓ She has gone home.", zh: "她回家了。（分词 gone，不是 went）" },
    ] },
  ] },
  { title: "情态动词 8 个", relatedPatterns: [
      { id: "ought-to-do", label: "ought to do" },
      { id: "be-able-to-do", label: "be able to do" },
      { id: "be-allowed-to-do", label: "be allowed to do" },
      { id: "would-rather-someone-did", label: "would rather someone did" },
    ], points: [
    { t: "清单与结构", d: "can、could、may、might、must、should、would、will。情态 + 动词原形，无三单、无时态变形。", examples: [
      { en: "You must go now.", zh: "你现在必须走。", mark: "must + go" },
      { en: "She can swim very well.", zh: "她游泳游得很好。", mark: "can + swim（能力）" },
      { en: "You should rest more.", zh: "你应该多休息。", mark: "should + rest（建议）" },
    ] },
    { t: "否定 / 疑问", d: "情态后直接加 not / 情态提前，不借 do。", examples: [
      { en: "You must not smoke here.", zh: "这里禁止吸烟。", mark: "must not = 禁止" },
      { en: "Can you help me?", zh: "你能帮我吗？", mark: "Can + S + V 原形" },
      { en: "You don't have to go.", zh: "你不必去。（与 must not 相反）", mark: "don't have to = 不必" },
    ] },
    { t: "禁用形", d: "情态后不加 to（ought to 除外）、动词不加 -s。", examples: [
      { en: "✗ must to go / must goes → ✓ must go", zh: "必须去" },
      { en: "✗ She can swims. → ✓ She can swim.", zh: "她会游泳。" },
    ] },
  ] },
  { title: "被动语态 be + done", relatedPatterns: [
      { id: "be-allowed-to-do", label: "be allowed to do" },
      { id: "be-made-to-do", label: "be made to do" },
      { id: "be-required-to-do", label: "be required to do" },
      { id: "be-used-for-doing", label: "be used for doing" },
    ], points: [
    { t: "结构", d: "S（承受者）+ be + 过去分词（+ by 施动者）。主动的宾语变被动的主语。", examples: [
      { en: "The house was built in 1990.", zh: "这房子建于 1990 年。", mark: "was + built" },
      { en: "English is spoken in many countries.", zh: "很多国家说英语。", mark: "is + spoken" },
      { en: "The window was broken by the boy.", zh: "窗户被那男孩打破了。", mark: "was broken + by 施动者" },
    ] },
    { t: "时态在 be 上", d: "is made（现在）/ was made（过去）/ will be made（将来）/ has been made（完成）。", examples: [
      { en: "This car is made in China.", zh: "这车是中国造的。" },
      { en: "The work will be finished tomorrow.", zh: "工作明天完成。", mark: "will be + finished" },
    ] },
    { t: "禁用形与中式对照", d: "不及物动词无被动；中文「被」不等于处处用被动。", examples: [
      { en: "✗ It was happened yesterday. → ✓ It happened yesterday.", zh: "这事昨天发生了。" },
      { en: "✗ The book is belonged to me. → ✓ The book belongs to me.", zh: "这本书是我的。" },
    ] },
  ] },
  { title: "否定与疑问", relatedPatterns: [
      { id: "there-is-no-need-to-do", label: "There is no need to do" },
      { id: "refuse-to-do", label: "refuse to do" },
      { id: "fail-to-do", label: "fail to do" },
    ], points: [
    { t: "实义动词：借 do", d: "do/does/did + not + 原形；疑问把 do/does/did 提前。", examples: [
      { en: "She doesn't work here. / Does she work here?", zh: "她不在这儿工作。/ 她在这儿工作吗？", mark: "doesn't/Does + work" },
      { en: "They didn't come. / Did they come?", zh: "他们没来。/ 他们来了吗？", mark: "didn't/Did + come" },
    ] },
    { t: "be / 情态：直接变形", d: "be、情态、have（完成时）自己加 not、自己提前，不借 do。", examples: [
      { en: "Is she happy? / She isn't happy.", zh: "她开心吗？/ 她不开心。" },
      { en: "Can you swim? / I can't swim.", zh: "你会游泳吗？/ 我不会游泳。" },
      { en: "Have you finished? / I haven't finished.", zh: "你做完了吗？/ 我还没做完。" },
    ] },
    { t: "例外与中式对照", d: "疑问词作主语不倒装、不借 do；中文语序不能直译。", examples: [
      { en: "Who called you?", zh: "谁给你打的电话？", mark: "Who 作主语，不倒装" },
      { en: "✗ Who did call you? → ✓ Who called you?", zh: "同上" },
      { en: "✗ You like music?（口语可，正式用）→ ✓ Do you like music?", zh: "你喜欢音乐吗？" },
    ] },
  ] },
  { title: "主谓一致", relatedPatterns: [
      { id: "there-is-no-point-in-doing", label: "There is no point in doing" },
      { id: "range-from-a-to-b", label: "range from A to B" },
    ], points: [
    { t: "规则", d: "动词与主语中心词一致，不与邻近名词一致。先剥掉 of 短语等修饰，再看中心词。", examples: [
      { en: "The list of items is long.", zh: "这份清单很长。", mark: "中心词 list（单数）→ is" },
      { en: "The students in the classroom are quiet.", zh: "教室里的学生很安静。", mark: "中心词 students（复数）→ are" },
    ] },
    { t: "就近原则", d: "there be、either…or、neither…nor 与最近的主语一致。", examples: [
      { en: "There are two books and a pen on the desk.", zh: "桌上有两本书和一支笔。", mark: "最近 two books → are" },
      { en: "There is a pen and two books on the desk.", zh: "桌上有一支笔和两本书。", mark: "最近 a pen → is" },
      { en: "Neither you nor he is right.", zh: "你和他都不对。", mark: "最近 he → is" },
    ] },
    { t: "易错主语", d: "news、maths 看似复数实为单数；people、police 为复数；each/everyone 用单数。", examples: [
      { en: "The news is good.", zh: "这是个好消息。", mark: "news → is" },
      { en: "Everyone is here.", zh: "大家都到了。", mark: "everyone → is" },
      { en: "✗ People is coming. → ✓ People are coming.", zh: "人们来了。" },
    ] },
  ] },
  { title: "M 七槽：句子扩展", relatedPatterns: [
      { id: "by-means-of-something", label: "by means of something" },
      { id: "take-ones-time-doing", label: "take one's time doing something" },
      { id: "adj-enough-to-do", label: "adj. enough to do" },
    ], points: [
    { t: "七槽", d: "时间、地点、方式、频率、原因、目的、条件（+让步）。主干站稳后逐槽加信息，一次一槽。", examples: [
      { en: "I study English.", zh: "我学英语。", mark: "主干 S+V+O" },
      { en: "I study English carefully at school every day.", zh: "我每天在学校认真学英语。", mark: "+方式 carefully +地点 at school +频率/时间 every day" },
      { en: "I study English every day to pass the exam.", zh: "我每天学英语，为的是通过考试。", mark: "+目的 to pass the exam" },
    ] },
    { t: "逐槽扩展法", d: "先主干，再一槽一槽加；加完一槽读一遍，主干不能散。", examples: [
      { en: "She runs. → She runs in the park. → She runs in the park every morning.", zh: "她跑步。→ 她在公园跑步。→ 她每天早上在公园跑步。", mark: "主干 → +地点 → +时间" },
    ] },
    { t: "中式对照", d: "中文修饰堆在动词前，英文 M 多在主干之后。", examples: [
      { en: "✗ I every day at school study English. → ✓ I study English at school every day.", zh: "我每天在学校学英语。" },
    ] },
  ] },
  { title: "语序倾向", relatedPatterns: [
      { id: "prefer-a-to-b", label: "prefer A to B" },
      { id: "associate-a-with-b", label: "associate A with B" },
      { id: "distinguish-between-a-and-b", label: "distinguish between A and B" },
    ], points: [
    { t: "顺序", d: "S + V + O + 方式 + 地点 + 时间。时间也可前置到句首。", examples: [
      { en: "She studied English carefully at school yesterday.", zh: "她昨天在学校认真学了英语。", mark: "方式 carefully · 地点 at school · 时间 yesterday" },
      { en: "Yesterday she studied English at school.", zh: "昨天她在学校学了英语。", mark: "时间前置" },
    ] },
    { t: "频率副词位置", d: "always/usually/often 放实义动词前、be 动词后。", examples: [
      { en: "She always works hard.", zh: "她总是努力工作。", mark: "always + works" },
      { en: "She is always busy.", zh: "她总是很忙。", mark: "is + always" },
    ] },
    { t: "中式对照", d: "中文「时间—地点—动作」，英文「动作—地点—时间」。", examples: [
      { en: "✗ I yesterday at home watched TV. → ✓ I watched TV at home yesterday.", zh: "我昨天在家看电视。" },
      { en: "✗ She very much likes music. → ✓ She likes music very much.", zh: "她非常喜欢音乐。" },
    ] },
  ] },
  { title: "名词扩展六法", relatedPatterns: [
      { id: "adj-enough-to-do", label: "adj. enough to do" },
      { id: "too-adj-to-do", label: "too + adj. + to do" },
      { id: "it-is-ones-first-time-to-do", label: "It is one's first time to do something" },
    ], points: [
    { t: "六法", d: "形容词（前置）、介词短语、to do、doing、done、定语从句（后置）。后置是英文名词扩展的主力。", examples: [
      { en: "a young man", zh: "一个年轻人", mark: "形容词前置" },
      { en: "the man in the black coat", zh: "穿黑外套的男人", mark: "介词短语后置" },
      { en: "a book to read", zh: "一本要读的书", mark: "to do 后置（将来/用途）" },
      { en: "the man standing near the door", zh: "站在门边的男人", mark: "doing 后置（主动）" },
      { en: "the book written by him", zh: "他写的书", mark: "done 后置（被动）" },
    ] },
    { t: "拆解例", d: "先找主干，再看每段修饰挂在哪个名词上。", examples: [
      { en: "The young man in the black coat standing near the door is my teacher.", zh: "那个站在门边、穿黑外套的年轻人是我的老师。", mark: "主干 man is teacher · in… 与 standing… 都修饰 man" },
    ] },
    { t: "中式对照", d: "中文定语全在名词前（「……的」），英文长定语放名词后。", examples: [
      { en: "✗ the standing near the door man → ✓ the man standing near the door", zh: "站在门边的男人" },
    ] },
  ] },
  { title: "介词短语作定语/状语", relatedPatterns: [
      { id: "insist-on-doing-something", label: "insist on doing something" },
      { id: "object-to-doing-something", label: "object to doing something" },
      { id: "apologise-to-someone-for-something", label: "apologise to someone for something" },
      { id: "by-means-of-something", label: "by means of something" },
    ], points: [
    { t: "作定语", d: "修饰名词，回答「哪一个」。", examples: [
      { en: "the book on the table", zh: "桌上的那本书", mark: "on the table 修饰 book" },
      { en: "the girl with long hair", zh: "长头发的女孩", mark: "with long hair 修饰 girl" },
    ] },
    { t: "作状语", d: "修饰动作，回答「在哪/何时/怎样做」。", examples: [
      { en: "He read the book on the train.", zh: "他在火车上读了那本书。", mark: "on the train 修饰 read" },
      { en: "We went to school by bus.", zh: "我们坐公交去学校。", mark: "by bus = 方式" },
    ] },
    { t: "规则：介词后 doing", d: "介词后接名词或动词 -ing，不接原形、不接 to do。", examples: [
      { en: "Thank you for helping me.", zh: "谢谢你帮我。", mark: "for + helping" },
      { en: "✗ Thank you for help me. → ✓ Thank you for helping me.", zh: "同上" },
      { en: "He is good at playing football.", zh: "他擅长踢足球。", mark: "at + playing" },
    ] },
  ] },
  { title: "比较句", relatedPatterns: [
      { id: "as-as", label: "as ... as ..." },
      { id: "the-more-the-more", label: "the more ... the more ..." },
      { id: "prefer-a-to-b", label: "prefer A to B" },
      { id: "prefer-to-do-rather-than-do", label: "prefer to do rather than do" },
    ], points: [
    { t: "结构", d: "A + be + 比较级 + than + B。短形容词 + -er，长形容词 more + 原形。", examples: [
      { en: "He is taller than me.", zh: "他比我高。", mark: "taller + than" },
      { en: "This book is more useful than that one.", zh: "这本书比那本更有用。", mark: "more useful + than" },
      { en: "Today is colder than yesterday.", zh: "今天比昨天冷。" },
    ] },
    { t: "同级与最高级", d: "as + 原形 + as 表同级；the + 最高级 + in/of 表最高。", examples: [
      { en: "She is as tall as her mother.", zh: "她和她妈妈一样高。", mark: "as tall as" },
      { en: "He is the tallest in our class.", zh: "他是我们班最高的。", mark: "the tallest + in 范围" },
    ] },
    { t: "不规则与禁用形", d: "good→better→best，bad→worse→worst，many/much→more→most。比较级不与 more 叠用。", examples: [
      { en: "✗ more better → ✓ better", zh: "更好（双重比较是错的）" },
      { en: "✗ He is more taller than me. → ✓ He is taller than me.", zh: "他比我高。" },
    ] },
  ] },
  { title: "连接词 because / so / if / although", relatedPatterns: [
      { id: "such-that", label: "such ... that ..." },
      { id: "as-if", label: "as if ..." },
    ], points: [
    { t: "四义", d: "because 原因、so 结果、if 条件、although 让步。because/if/although 引出从句，so 连接两个主句。", examples: [
      { en: "Because he was tired, he went home.", zh: "因为他累了，所以回家了。", mark: "because 从句在前，逗号隔开" },
      { en: "He was tired, so he went home.", zh: "他累了，所以回家了。", mark: "so 前加逗号" },
      { en: "If it rains tomorrow, we will stay at home.", zh: "如果明天下雨，我们就待在家。", mark: "if 从句用现在时（主将从现）" },
      { en: "Although it was raining, they kept working.", zh: "尽管在下雨，他们还是继续工作。", mark: "although = 让步" },
    ] },
    { t: "位置互换", d: "because/if/although 从句可前可后；在前加逗号，在后不加。", examples: [
      { en: "He went home because he was tired.", zh: "他回家了，因为他累了。", mark: "because 在后，无逗号" },
    ] },
    { t: "禁用形与中式对照", d: "中文「因为…所以…」「虽然…但是…」成对，英文只用一个。", examples: [
      { en: "✗ Because he was tired, so he went home. → ✓ Because he was tired, he went home.", zh: "because 与 so 不同句连用。" },
      { en: "✗ Although it rained, but we went out. → ✓ Although it rained, we went out.", zh: "although 与 but 不同句连用。" },
    ] },
  ] },
  { title: "名词性从句", relatedPatterns: [
      { id: "see-to-it-that", label: "see to it that ..." },
      { id: "it-is-adj-for-someone-to-do", label: "It is + adj. + for someone to do" },
    ], points: [
    { t: "位置", d: "从句充当 S、O、C：that/what/whether/if + 从句，整体当一个名词用。", examples: [
      { en: "What he said is true.", zh: "他说的是真的。", mark: "What he said 作主语" },
      { en: "I think that he is right.", zh: "我认为他是对的。", mark: "that 从句作宾语（that 可省）" },
      { en: "The question is whether we can finish it.", zh: "问题是我们能否完成。", mark: "whether 从句作表语" },
    ] },
    { t: "语序", d: "从句内用陈述语序，不倒装、不借 do。", examples: [
      { en: "I know what it is.", zh: "我知道它是什么。", mark: "what + it is（陈述语序）" },
      { en: "Can you tell me where he lives?", zh: "你能告诉我他住哪吗？", mark: "where + he lives" },
    ] },
    { t: "禁用形", d: "把疑问句语序搬进从句是最常见的错。", examples: [
      { en: "✗ I know what is it. → ✓ I know what it is.", zh: "我知道它是什么。" },
      { en: "✗ Tell me where does he live. → ✓ Tell me where he lives.", zh: "告诉我他住哪。" },
    ] },
  ] },
  { title: "定语从句", relatedPatterns: [
      { id: "it-is-ones-first-time-to-do", label: "It is one's first time to do something" },
      { id: "there-is-no-need-to-do", label: "There is no need to do" },
    ], points: [
    { t: "结构", d: "名词 + 关系词 + 从句。从句修饰前面的名词，关系词在从句里充当成分。", examples: [
      { en: "The book that I bought is interesting.", zh: "我买的那本书很有趣。", mark: "that I bought 修饰 book" },
      { en: "The man who is standing there is my teacher.", zh: "站在那里的男人是我的老师。", mark: "who 作从句主语" },
      { en: "This is the house where I was born.", zh: "这是我出生的房子。", mark: "where = in which" },
    ] },
    { t: "选词", d: "人 who、物 which、人/物 that、地点 where、时间 when、所属 whose。关系词作宾语时可省略。", examples: [
      { en: "The girl whose hair is long is my sister.", zh: "长头发的女孩是我妹妹。", mark: "whose = 她的" },
      { en: "The book (that) I bought is interesting.", zh: "我买的那本书很有趣。", mark: "that 作宾语，可省" },
    ] },
    { t: "区分与中式对照", d: "定语从句修饰名词；名词性从句本身充当成分。中文「……的」在名词前，英文从句在名词后。", examples: [
      { en: "✗ the I bought book → ✓ the book that I bought", zh: "我买的那本书" },
      { en: "What he said is true.", zh: "名词性从句作主语，不修饰名词。", mark: "对照" },
    ] },
  ] },
  { title: "状语从句", relatedPatterns: [
      { id: "as-if", label: "as if ..." },
      { id: "such-that", label: "such ... that ..." },
      { id: "the-more-the-more", label: "the more ... the more ..." },
    ], points: [
    { t: "类别", d: "时间 when/while/before/after、原因 because、条件 if、让步 although、对比 while、结果 so…that。", examples: [
      { en: "When I got home, it was raining.", zh: "我到家时，正在下雨。", mark: "when 时间从句" },
      { en: "Although he was tired, he continued working.", zh: "尽管累，他还是继续工作。", mark: "although 让步" },
      { en: "He was so tired that he fell asleep at once.", zh: "他累得一下子就睡着了。", mark: "so…that 结果" },
    ] },
    { t: "位置与逗号", d: "从句在前用逗号隔开，在后不加逗号。", examples: [
      { en: "I will call you when I arrive.", zh: "我到了就给你打电话。", mark: "when 在后，无逗号" },
    ] },
    { t: "时态：主将从现", d: "时间/条件从句表将来时，从句用一般现在，主句用 will。", examples: [
      { en: "✗ I will call you when I will arrive. → ✓ I will call you when I arrive.", zh: "我到了就给你打电话。" },
      { en: "If it rains tomorrow, we will stay at home.", zh: "如果明天下雨，我们待在家。", mark: "if 从句 rains（现在时）" },
    ] },
  ] },
  { title: "非谓语三式 to do / doing / done", relatedPatterns: [
      { id: "decide-to-do", label: "decide to do" },
      { id: "enjoy-doing", label: "enjoy doing" },
      { id: "ask-someone-to-do", label: "ask someone to do" },
      { id: "see-someone-doing", label: "see someone doing" },
    ], points: [
    { t: "to do：目的、将来", d: "作目的状语、宾语、名词后置修饰；动作还没发生。", examples: [
      { en: "I came here to learn English.", zh: "我来这里学英语。", mark: "to learn = 目的" },
      { en: "I want to go home.", zh: "我想回家。", mark: "want + to do" },
      { en: "a book to read", zh: "一本要读的书", mark: "修饰 book" },
    ] },
    { t: "doing：主动、进行", d: "作主语、宾语（enjoy/finish 后）、名词修饰（= who is doing）。", examples: [
      { en: "Reading is fun.", zh: "阅读很有趣。", mark: "Reading 作主语" },
      { en: "I enjoy reading.", zh: "我喜欢阅读。", mark: "enjoy + doing" },
      { en: "the man standing there", zh: "站在那里的男人", mark: "= who is standing there" },
    ] },
    { t: "done：被动、完成", d: "修饰名词表被动（= which was done）；作宾补表状态。", examples: [
      { en: "the book written by him", zh: "他写的书", mark: "= which was written by him" },
      { en: "Please keep the door closed.", zh: "请让门关着。", mark: "closed = 被关的状态" },
    ] },
    { t: "例外：悬垂分词", d: "非谓语的逻辑主语须与主句主语一致。", examples: [
      { en: "✗ Walking home, the rain started. → ✓ Walking home, I saw the rain start.", zh: "走在回家路上，雨下起来了。（walking 的主语须是人）" },
      { en: "✗ I enjoy to read. → ✓ I enjoy reading.", zh: "enjoy 后用 doing，不用 to do。" },
    ] },
  ] },
  { title: "并列与主从复合句", relatedPatterns: [
      { id: "such-that", label: "such ... that ..." },
      { id: "as-if", label: "as if ..." },
      { id: "the-more-the-more", label: "the more ... the more ..." },
    ], points: [
    { t: "四类", d: "简单句（一套主谓）；并列句（and/but/so 连接两主句）；复合句（主句 + 从句）；并列复合句。", examples: [
      { en: "It rained.", zh: "下雨了。", mark: "简单句" },
      { en: "It rained, so we stayed home.", zh: "下雨了，所以我们待在家。", mark: "并列句 so" },
      { en: "Because it rained, we stayed home.", zh: "因为下雨，我们待在家。", mark: "复合句 because 从句" },
      { en: "It rained hard, but we went out because we had to.", zh: "雨下得大，但我们还是出去了，因为必须去。", mark: "并列 + 主从" },
    ] },
    { t: "连接词分工", d: "and 递进、but 转折、so 结果、or 选择；从属连词 because/if/when/although 引出从句。", examples: [
      { en: "He is young but experienced.", zh: "他年轻但有经验。", mark: "but 转折（共享主语）" },
    ] },
    { t: "禁用形：逗号拼接", d: "两个完整句不能只用逗号连，要加连接词或拆成两句。", examples: [
      { en: "✗ It rained, we stayed home. → ✓ It rained, so we stayed home.", zh: "下雨了，所以我们待在家。" },
      { en: "✗ He is tall, he plays basketball well. → ✓ He is tall, and he plays basketball well.", zh: "他个子高，篮球打得好。" },
    ] },
  ] },
  { title: "长句拆解六步", relatedPatterns: [
      { id: "it-is-adj-for-someone-to-do", label: "It is + adj. + for someone to do" },
      { id: "such-that", label: "such ... that ..." },
    ], points: [
    { t: "六步", d: "找谓语 → 定主干 → 切修饰 → 还原从句 → 逐层翻译 → 合成。先主干后修饰，不逐词翻译。", examples: [
      { en: "The book that you gave me yesterday is very interesting.", zh: "你昨天给我的那本书很有趣。", mark: "主干 The book is interesting · that you gave me yesterday 修饰 book" },
    ] },
    { t: "拆解例一", d: "先圈谓语，再看修饰挂在哪。", examples: [
      { en: "The young man standing near the door is my teacher.", zh: "站在门边的年轻人是我的老师。", mark: "谓语 is · 主干 man is teacher · standing… 修饰 man" },
      { en: "I think the plan that he made will work.", zh: "我认为他制定的计划会奏效。", mark: "主干 I think … · 宾语从句 the plan will work · that he made 修饰 plan" },
    ] },
    { t: "拆解例二：多层修饰", d: "逐层剥：主干 → 从句 → 短语。", examples: [
      { en: "Students who work hard every day usually get good grades in the exam.", zh: "每天努力学习的学生通常考试成绩好。", mark: "主干 Students get grades · who work hard… 修饰 Students · in the exam 状语" },
    ] },
  ] },
  { title: "造句六步", relatedPatterns: [
      { id: "it-takes-someone-some-time-to-do", label: "It takes someone some time to do" },
      { id: "too-adj-to-do", label: "too + adj. + to do" },
      { id: "adj-enough-to-do", label: "adj. enough to do" },
    ], points: [
    { t: "顺序", d: "先定主干（S+V+O/C），再加 M 七槽扩展，最后过六问自查。", examples: [
      { en: "I study English. → I study English carefully at school every day.", zh: "我学英语。→ 我每天在学校认真学英语。", mark: "主干 → +方式/地点/时间" },
    ] },
    { t: "六问自查", d: "有主语？有谓语？动词要宾语？主谓一致？时间与动词一致？语序合习惯？", examples: [
      { en: "✗ Yesterday go to school. → ✓ I went to school yesterday.", zh: "昨天去学校了。（缺主语 + 时态）" },
      { en: "✗ She don't like music. → ✓ She doesn't like music.", zh: "她不喜欢音乐。（三单一致）" },
    ] },
    { t: "由简到繁", d: "一句话只加一个新成分，加完读一遍。", examples: [
      { en: "She reads. → She reads books. → She reads books at night. → She reads interesting books at night to relax.", zh: "她读书。→ 她读些书。→ 她夜里读书。→ 她夜里读有趣的书来放松。", mark: "主干 → +O → +时间 → +定语/目的" },
    ] },
  ] },
  { title: "篇章逻辑词 + 指代追踪", relatedPatterns: [
      { id: "see-to-it-that", label: "see to it that ..." },
      { id: "range-from-a-to-b", label: "range from A to B" },
      { id: "distinguish-between-a-and-b", label: "distinguish between A and B" },
    ], points: [
    { t: "逻辑词", d: "转折 however、递进 moreover、因果 therefore、举例 for example、总结 in short。句首逻辑词后加逗号。", examples: [
      { en: "He was tired. However, he kept working.", zh: "他累了。然而，他继续工作。", mark: "However 转折" },
      { en: "It rained hard. Therefore, the match was cancelled.", zh: "雨下得大。因此比赛取消了。", mark: "Therefore 因果" },
      { en: "Many fruits are healthy. For example, apples are good for you.", zh: "很多水果有益健康。比如苹果对你好。", mark: "For example 举例" },
    ] },
    { t: "指代追踪", d: "it / this / they / such 回指前文名词或整句，逐个定位所指再翻译。", examples: [
      { en: "I bought a new phone. It is very fast.", zh: "我买了部新手机。它很快。", mark: "It = the new phone" },
      { en: "He failed the exam. This made him sad.", zh: "他考试没过。这让他很难过。", mark: "This = 没过考试这件事" },
    ] },
    { t: "段落", d: "每段一句中文概括；主题句通常在段首，其余句子是展开与例证。", examples: [
      { en: "Exercise is good for health. It makes the heart strong. It also helps us sleep well.", zh: "运动有益健康。它让心脏强壮，也帮助睡眠。", mark: "首句主题，后两句展开，It 两次回指 Exercise" },
    ] },
  ] },
];

interface PhonicsContent {
  title: string;
  points: LessonPoint[];
}

/**
 * 拼读 13 课完整内容（知识专栏基础知识，随时查阅；id 固定
 * phonics-1..13，无练习项目、无进度打卡）。口径：词库英/美 IPA 是
 * 音核、弱读与重音真值，
 * 规则只负责预测与归因；特例词整音记。20 条核心规则统一编号：
 * 1 CVC · 2 Magic E · 3 开音节 · 4 闭音节 · 5 元音组合 · 6 多音组合 ·
 * 7 R 控制 · 8 非重读 er/or/ar · 9 二合字母 · 10 ch/gh 多音 · 11 ng/nk ·
 * 12 静音字母 · 13 c/g 软硬 · 14 ck/tch/dge · 15 -tion 类词尾 ·
 * 16 -ed · 17 -s/-es · 18 schwa · 19 双写辅音 · 20 u-e 的 /j/。
 */
const PHONICS_CONTENT: PhonicsContent[] = [
  {
    title: "三边界：音素 · 音节 · 词素",
    points: [
      { t: "四个单位，四种边界", d: "音素是声音单位，音节是语音节拍，拼读块是字母组合，词素是意义单位。四者常重合，但不是一回事。", table: { columns: ["单位", "回答什么", "例"], rows: [
        ["音素", "有几个声音", "ship = /ʃ/ + /ɪ/ + /p/，sh 是一个音"],
        ["音节", "几个节拍、重音在哪", "in·for·ma·tion，重音在 ma"],
        ["拼读块", "字母怎样对应声音", "tion → /ʃən/，igh → /aɪ/"],
        ["词素", "意义怎样拼成", "inform + ation；teach + er"],
      ] } },
      { t: "音节结构：首音 + 音核 + 尾音", d: "每节恰有一个音核：元音、双元音，或成音节辅音。数音节先数音核，不数元音字母：team 的 ea 是一个核（1 节），cre·ate 的 e、a 分立（2 节），bot·tle 的 -le 成核（2 节）。" },
      { t: "重音决定元音质量", d: "ˈ 主重音、ˌ 次重音。非重读音节常弱化为 /ə/：a·bout、sup·port、prob·lem。重音移动，元音跟着变：ˈre·cord（名词）→ re·ˈcord（动词）。" },
      { t: "IPA 是真值，规则是预测", d: "规则先试读，词库 IPA 定音核数、弱读与重音，不虚构音核：different 按 IPA 两节 dif·ferent；education 英式 e·du·ca·tion、美式 ed·u·ca·tion，各跟本口音 IPA。" },
      { t: "20 条核心规则索引", d: "错读先定位规则编号，再回对应课。", table: { columns: ["编号", "规则", "落点"], lessonColumn: 2, rows: [
        ["1", "CVC 短元音", "5"], ["2", "Magic E + 例外", "5"],
        ["3", "开音节（重读）", "5"], ["4", "闭音节（重读）", "5"],
        ["5", "元音组合整体认读", "6"], ["6", "ea/oo/ou/ow 多音", "6"],
        ["7", "R 控制元音", "7"], ["8", "非重读 -er/-or/-ar 弱化", "7"],
        ["9", "sh/ch/th/ph/wh 二合字母", "4"], ["10", "ch/gh 多音", "8"],
        ["11", "ng/nk", "8"], ["12", "静音字母", "8"],
        ["13", "c/g 软硬", "8"], ["14", "ck/tch/dge", "8"],
        ["15", "-tion/-sion/-ture 词尾块", "12"], ["16", "-ed 三读", "12"],
        ["17", "-s/-es 三读", "12"], ["18", "schwa 弱读 /ə/", "7"],
        ["19", "双写辅音只读一音", "10"], ["20", "u-e 的 /j/ 保留与脱落", "5"],
      ] } },
    ],
  },
  {
    title: "44 音素全表：拼写 — 音素 — 例词",
    points: [
      { t: "12 个单元音", d: "英式库存为基准。美式对应：/ɒ/→/ɑ/、/ɜː/→/ɝ/、非重读 -er→/ɚ/；词卡双音标以主攻口音为准。点例词看详情，点喇叭朗读。", table: { columns: ["音素", "常见拼写", "例词"], exampleColumns: [2], rows: [
        ["/iː/", "ee · ea · e", "see · team · he"], ["/ɪ/", "i · y", "sit · happy"],
        ["/e/", "e · ea", "bed · head"], ["/æ/", "a", "cat · map"],
        ["/ɑː/", "ar · a", "car · father"], ["/ɒ/", "o（英）", "hot · dog"],
        ["/ɔː/", "or · au · aw", "short · law"], ["/ʊ/", "oo · u", "book · put"],
        ["/uː/", "oo · ue", "moon · blue"], ["/ʌ/", "u · o", "cup · love"],
        ["/ɜː/", "er · ir · ur", "her · bird · turn"], ["/ə/", "a · e · i · o · u", "about · problem · pencil · lemon · support"],
      ] } },
      { t: "8 个双元音", d: "双元音是滑动的一个音、一个音核。美式 /əʊ/ 写 /oʊ/；英式 /ɪə/、/eə/、/ʊə/ 在美式多读元音 + /r/。", table: { columns: ["音素", "常见拼写", "例词"], exampleColumns: [2], rows: [
        ["/eɪ/", "ai · ay · a-e", "rain · day · name"], ["/aɪ/", "i-e · igh · y", "time · night · my"],
        ["/ɔɪ/", "oi · oy", "coin · boy"], ["/aʊ/", "ou · ow", "out · now"],
        ["/əʊ/", "o · oa · ow", "go · boat · snow"], ["/ɪə/", "ear · ere", "near · here"],
        ["/eə/", "air · are", "care · hair"], ["/ʊə/", "our · ure", "tour · cure"],
      ] } },
      { t: "24 个辅音", d: "清浊配对 8 组：p/b、t/d、k/g、f/v、θ/ð、s/z、ʃ/ʒ、tʃ/dʒ——口形相同，声带振动分清浊；其余 m、n、ŋ、l、r、w、j、h 无配对。/θ/、/ð/ 是齿间音，舌尖抵上齿，与 /s/、/z/ 不混。", table: { columns: ["音素", "常见拼写", "例词"], exampleColumns: [2], rows: [
        ["/p/", "p · pp", "pat · happy"], ["/b/", "b · bb", "bat · rabbit"],
        ["/t/", "t · tt", "ten · letter"], ["/d/", "d · dd", "dog · ladder"],
        ["/k/", "c · k · ck", "cat · kite · back"], ["/ɡ/", "g · gg", "go · egg"],
        ["/tʃ/", "ch · tch", "chair · match"], ["/dʒ/", "j · g · dge", "jam · giant · bridge"],
        ["/f/", "f · ph", "fan · phone"], ["/v/", "v", "van · love"],
        ["/θ/", "th", "think · three"], ["/ð/", "th", "this · the"],
        ["/s/", "s · ss · c", "sun · class · city"], ["/z/", "z · s", "zoo · dogs"],
        ["/ʃ/", "sh · ti · ci", "ship · nation · special"], ["/ʒ/", "s · si", "vision · measure"],
        ["/h/", "h", "hat · hot"], ["/m/", "m · mm", "map · summer"],
        ["/n/", "n · nn", "net · dinner"], ["/ŋ/", "ng · n", "sing · bank"],
        ["/l/", "l · ll", "leg · bell"], ["/r/", "r · rr", "red · rabbit"],
        ["/w/", "w · wh", "wet · what"], ["/j/", "y · i · u", "yes · onion · cube"],
      ] } },
      { t: "字母名 ≠ 词中音", d: "a 的字母名 /eɪ/，cat 里 /æ/；字母数 ≠ 音素数：ship 4 字母 3 音素，night 5 字母 3 音素。" },
    ],
  },
  {
    title: "双元音：滑动的一个核",
    points: [
      { t: "组合认读（规则 5 入口）", d: "双元音组合整体作一个音核，不拆两节。", table: { columns: ["组合", "读法", "例词"], exampleColumns: [2], rows: [
        ["ai · ay", "/eɪ/", "rain · train · day"], ["igh · ie · y", "/aɪ/", "night · tie · my"],
        ["oi · oy", "/ɔɪ/", "coin · join · boy"], ["ou · ow", "/aʊ/", "out · house · now"],
        ["oa · ow · o-e", "英 /əʊ/ · 美 /oʊ/", "boat · snow · hope"], ["ear · air", "英 /ɪə/ · /eə/ · 美带 /r/", "near · care"],
      ] } },
      { t: "位置倾向", d: "ai、oi、oa 常在词中，ay、oy 常在词尾；ow 两边都可，读法分两类：now /aʊ/、snow /oʊ/（规则 6）。" },
      { t: "一核 vs 元音分立", d: "team、rain、coin 各一节；cre·ate、li·on 的相邻元音各成一核（hiatus，第 10 课）。判断看 IPA 音核，不看字母个数。" },
      { t: "y 的三职", d: "词首辅音 /j/ yes；词中/词尾元音 my /aɪ/、happy /i/；gym /ɪ/。y 作元音时就是音核。" },
    ],
  },
  {
    title: "24 辅音：清浊配对与二合字母",
    points: [
      { t: "清浊配对 8 组", d: "同口形、声带振动分清浊；词尾浊辅音不完全清化，bag ≠ back。", table: { columns: ["清", "浊", "对比"], exampleColumns: [2], rows: [
        ["/p/", "/b/", "pat · bat"], ["/t/", "/d/", "bat · bad"],
        ["/k/", "/ɡ/", "coat · goat"], ["/f/", "/v/", "fan · van"],
        ["/θ/", "/ð/", "think · this"], ["/s/", "/z/", "sue · zoo"],
        ["/ʃ/", "/ʒ/", "ship · vision"], ["/tʃ/", "/dʒ/", "chair · jam"],
      ] } },
      { t: "无配对 8 个", d: "/m/ map、/n/ net、/ŋ/ sing、/l/ leg、/r/ red、/w/ wet、/j/ yes、/h/ hat。/w/、/j/ 是滑音，作音节首不作核。" },
      { t: "规则 9 · 二合字母整体认读", d: "两个字母一个音，切分时不拆（teach·er、fin·ish、meth·od）。", table: { columns: ["组合", "读法", "例词"], exampleColumns: [2], rows: [
        ["sh", "/ʃ/", "ship · fish"], ["ch", "/tʃ/（多音见规则 10）", "chair · teach"],
        ["th", "/θ/ 或 /ð/", "think · this"], ["ph", "/f/", "phone · alphabet"],
        ["wh", "/w/（who 例外 /h/）", "what · when"], ["ng", "/ŋ/", "sing · long"],
        ["qu", "/kw/（一个块两个音）", "quick · question"],
      ] } },
      { t: "辅音丛：首音与尾音", d: "合法首音丛整体作后节首音：street /str/、se·cret、a·gree；尾音丛收尾不增节：texts、asked 各一节。" },
    ],
  },
  {
    title: "CVC · Magic E · 开闭音节（规则 1–4、20）",
    points: [
      { t: "规则 1 · CVC 短元音", d: "重读单音节里单个元音被辅音封闭，读短音：/æ/ cat、/e/ bed、/ɪ/ sit、/ɑː/ hot、/ʌ/ cup。这组短元音（checked vowels）不能在重读开音节里出现。" },
      { t: "规则 2 · Magic E", d: "V-C-e：词尾 e 不发音，前元音读字母名。只认字母名长音：care、here、cure 是 R 控制（规则 7），dance、giraffe 的 e 前元音不是字母名，不标 Magic E。", table: { columns: ["CVC", "Magic E", "变化"], exampleColumns: [0, 1], rows: [
        ["cap", "cape", "/æ/ → /eɪ/"], ["kit", "kite", "/ɪ/ → /aɪ/"],
        ["hop", "hope", "/ɑː/ → /oʊ/"], ["cut", "cute", "/ʌ/ → /juː/"],
        ["mad", "made", "/æ/ → /eɪ/"], ["them", "these", "/e/ → /iː/"],
      ] } },
      { t: "规则 2 例外 · 整词记", d: "have、give、love、come、some、done、gone 不变长；同族 become、forgive、glove、none、one。live 双读：动词 /lɪv/（例外），形容词 /laɪv/（守 Magic E）。词卡字母块对这类标「例外」。" },
      { t: "规则 3 · 开音节（以重读为前提）", d: "重读音节以元音收尾读长音：he、go、mu·sic、ti·ger、pa·per。非重读开音节多弱化，不读长音：a·bout、ba·na·na 的首节读 /ə/（规则 18）。" },
      { t: "规则 4 · 闭音节（以重读为前提）", d: "重读音节以辅音收尾、元音是 checked 短音：rab·bit、bas·ket、cab·in、lem·on、hab·it、prob·lem。V-C-V 按实际读音切：pa·per（长音开）对 cab·in（短音闭）。" },
      { t: "规则 20 · u-e 的 /j/ 保留与脱落", d: "u-e 读 /juː/ 或 /uː/，看前辅音与口音，IPA 定。", table: { columns: ["情形", "读法", "例词"], exampleColumns: [2], rows: [
        ["多数辅音后", "/juː/ 保留 /j/", "cube · cute · huge"],
        ["r / l / j 后", "/uː/ 脱落", "rule · blue · June"],
        ["t/d 后英美分化", "英 /tjuːn/ · 美 /tuːn/", "tune · duty"],
      ] } },
    ],
  },
  {
    title: "元音组合与多音（规则 5–6）",
    points: [
      { t: "规则 5 · 组合整体认读", d: "元音组合是一个音核，不逐字母拼、不拆节。", table: { columns: ["读法", "组合", "例词"], exampleColumns: [2], rows: [
        ["/iː/", "ee · ea · ie", "see · team · field"], ["/eɪ/", "ai · ay · ei", "rain · day · eight"],
        ["/oʊ/", "oa · ow · oe", "boat · snow · toe"], ["/aɪ/", "ie · igh · ye", "tie · night · dye"],
        ["/ɔɪ/", "oi · oy", "coin · boy"], ["/aʊ/", "ou · ow", "out · now"],
        ["/uː/", "oo · ue · ui", "moon · blue · fruit"], ["/ɔː/", "au · aw", "law · autumn"],
      ] } },
      { t: "规则 6 · ea 三读", d: "eat /iː/、head /e/、break /eɪ/。另有分立情形 cre·ate（e、a 两核），不算组合。" },
      { t: "规则 6 · oo / ou / ow 多音", d: "多音组合按词记、按 IPA 验证，词卡标「oo多读」等归因。", table: { columns: ["组合", "读法", "例词"], exampleColumns: [2], rows: [
        ["oo", "/uː/ · /ʊ/ · /ʌ/", "moon · book · blood"], ["ou", "/aʊ/ · /ʌ/ · /uː/ · /oʊ/", "out · young · soup · shoulder"],
        ["ow", "/aʊ/ · /oʊ/", "now · snow"], ["ie", "/aɪ/ · /iː/ · /e/", "tie · field · friend"],
      ] } },
      { t: "定读顺序", d: "先按最常见读法试读（ea→/iː/、oo→/uː/、ou→/aʊ/），再用词库音标验证；验证不过的多音词整词进生词本。" },
    ],
  },
  {
    title: "R 控制 · 弱读 schwa（规则 7、8、18）",
    points: [
      { t: "规则 7 · R 控制（重读）", d: "元音 + r 在重读音节里整体变音。美式带卷舌 /r/，英式不带（连读时除外）。", table: { columns: ["拼写", "英式", "例词"], exampleColumns: [2], rows: [
        ["ar", "/ɑː/", "car · far · star"], ["er · ir · ur", "英 /ɜː/ · 美 /ɝː/", "her · bird · turn"],
        ["or", "英 /ɔː/ · 美 /ɔːr/", "fork · short · morning"], ["are · ere · ire · ore · ure", "英 /eə/ · /ɪə/ · /aɪə/ · /ɔː/ · /ʊə/ · 美带 /r/", "care · here · fire · more · cure"],
      ] } },
      { t: "规则 8 · 非重读 -er/-or/-ar 弱化", d: "词尾非重读先弱化，不读 R 控制重音：teacher、doctor、dollar 的尾节都是 /ə/（美 /ɚ/）。in·for·ma·tion 的 for 同样弱读。判断顺序：先看重音，再看拼写。" },
      { t: "规则 18 · schwa /ə/", d: "五个元音字母在非重读位置都可弱化为 /ə/，拼写保留、读音归一。", table: { columns: ["字母", "例词", "弱读节"], exampleColumns: [1], rows: [
        ["a", "about · banana", "a·bout"], ["e", "problem · taken", "prob·lem"],
        ["i", "pencil · family", "pen·cil"], ["o", "lemon · support", "lem·on"],
        ["u", "support · suggest", "sup·port"],
      ] } },
      { t: "词组里的弱读", d: "功能词在句中弱读：a /ə/、the /ðə/、to /tə/、of /əv/、and /ənd/；实词保持重音。听力跟读时先抓实词重音。" },
      { t: "重音移动带动弱化", d: "ˈpho·to·graph → pho·ˈto·gra·phy：失去重音的元音弱化为 /ə/，拼写不变。长词读错多半错在没弱化。" },
    ],
  },
  {
    title: "静音字母 · c/g 软硬 · ch/gh（规则 10–14）",
    points: [
      { t: "规则 10 · ch 三读", d: "chair /tʃ/（常态）、school /k/（希腊来源：character、chemistry）、machine /ʃ/（法语来源：chef、champagne）。", table: { columns: ["读法", "例词"], exampleColumns: [1], rows: [
        ["/tʃ/", "chair · teach · much"], ["/k/", "school · character · chemistry"], ["/ʃ/", "machine · chef"],
      ] } },
      { t: "规则 10 · gh 多音", d: "night、high 里 gh 静音；laugh、cough 读 /f/；ghost 读 /ɡ/。ough 词族整词记（第 13 课），不套 gh 规则硬拆。" },
      { t: "规则 11 · ng/nk", d: "词尾 ng 只读 /ŋ/：sing、long。n 在 k 前读 /ŋ/：bank、think。singer /ˈsɪŋə/ 无 /ɡ/，finger /ˈfɪŋɡə/ 有 /ɡ/——词根边界决定。" },
      { t: "规则 12 · 静音字母整块记", d: "静音字母不单独成节，词卡灰显。", table: { columns: ["组合", "例词", "静音"], exampleColumns: [1], rows: [
        ["kn-", "knee · know", "k"], ["wr-", "write · wrong", "w"],
        ["-mb", "lamb · climb", "b"], ["-alk", "talk · walk", "l"],
        ["-ould", "could · would · should", "l"], ["-stle / -sten", "castle · listen", "t"],
        ["h- / s- / b-", "honest · island · debt", "h · s · b"],
      ] } },
      { t: "规则 13 · c/g 软硬", d: "c 在 e/i/y 前软化 /s/：city、cent、cycle；其余 /k/：cat、cup。g 在 e/i/y 前常软化 /dʒ/：giant、gem、gym；例外硬读 get、give、girl、gift。g 比 c 不可靠，以 IPA 为准。" },
      { t: "规则 14 · ck/tch/dge", d: "只在短元音后、音节末出现，读 /k/、/tʃ/、/dʒ/，切分不拆：back、match、bridge。长元音或组合后用 k/ch/ge：bake、coach、page。" },
    ],
  },
  {
    title: "六大音节类型（含辅音 + le 细分）",
    points: [
      { t: "六型总表", d: "按音核的拼写形态分类，判断前提是重读；类型是预测工具，读音以 IPA 为准。", table: { columns: ["类型", "形态", "例词"], exampleColumns: [2], rows: [
        ["闭音节", "元音 + 辅音收尾", "cat · rab·bit · cab·in"], ["开音节", "元音收尾（重读）", "he · mu·sic · pa·per"],
        ["Silent E", "V-C-e", "cake · time · hope"], ["元音组合", "ea/rain/igh 等一核", "team · rain · night"],
        ["R 控制", "元音 + r", "car · her · fork"], ["辅音 + le", "词尾 C-le，e 静音", "ta·ble · lit·tle · sim·ple"],
      ] } },
      { t: "三类诚实标注（不是第七型）", d: "词卡字母块另标：弱读音节 teacher 的 ter、成音节辅音 bot·tle 的 tle、例外音节 have。它们说明这一节不按六型常态读。" },
      { t: "辅音 + le 细分", d: "e 不发音、l 成核读 /əl/；切分看 le 前辅音个数。", table: { columns: ["情形", "切分", "例词"], exampleColumns: [2], rows: [
        ["单辅音 + le", "辅音前切", "ta·ble · sim·ple · cir·cle"], ["双辅音 + le", "双辅音间切", "lit·tle · bub·ble"],
        ["-ckle", "ck 不拆", "pick·le · tack·le"], ["-stle", "t 静音", "cas·tle · hus·tle"],
        ["辅音丛 + le", "丛中切，le 成节", "an·gle · hum·ble"],
      ] } },
      { t: "类型可叠加", d: "night 是元音组合 + gh 静音；care 是 R 控制 + 静音 e，不标 Magic E。归类看音核形态，静音字母另行标注。" },
    ],
  },
  {
    title: "音节划分 7 条：核 · 边界 · 例外",
    points: [
      { t: "第 1 条 · 先找音核", d: "元音/双元音/成音节辅音是核，静音 e 不是核。核数 = 音节数：make 1 节、bot·tle 2 节、in·for·ma·tion 4 节。" },
      { t: "第 2 条 · 元音分立 hiatus", d: "相邻元音各成一核时分节：cre·ate、re·act、li·on、qui·et、po·em、sci·ence。与元音组合一核（team）相对，IPA 音核数定。" },
      { t: "第 3 条 · V-CC-V 与合法首音丛", d: "两核间两辅音通常中间切、前节闭：rab·bit、bas·ket、prob·lem。但合法首音丛整体作后节首：se·cret、a·gree、com·plete、ex·tra；重读 checked 短音优先闭节收尾：ac·tiv·i·ty、fam·i·ly。" },
      { t: "规则 19 · 双写辅音", d: "双写只读一个音、切分在双写之间：sum·mer、din·ner、hap·py；加后缀同理 run·ning、big·gest。双写是前节闭音节的信号。" },
      { t: "第 4 条 · V-C-V 按实际读音", d: "单辅音先试归后节（开、长音）：mu·sic、ti·ger、pa·per、ro·bot；不成立改闭节（短音）：lem·on、riv·er、hab·it、sev·en、vis·it。借词例外 ba·na·na、ca·fe、ta·co 以词典为准。" },
      { t: "第 5 条 · 不拆固定组合", d: "sh/ch/th/ph、元音组合、R 控制、Silent E、-tion 类词尾块不拆：teach·er、fin·ish、meth·od、tel·e·phone、na·tion。" },
      { t: "第 6 条 · 词素边界优先，但不等于音节", d: "复合词保留成分边界：bed·room、foot·ball、sun·light、note·book；词缀辅助切分：un·hap·py、teach·er、kind·ness、ac·tion、beau·ti·ful。词素与音节不一致时各表一层：inform + ation 对 in·for·ma·tion。" },
      { t: "第 7 条 · 成音节辅音与压缩弱读", d: "bot·tle、but·ton、sud·den 的尾节由辅音成核。压缩弱读跟 IPA 节数，不虚构音核：comfortable = comfort·a·ble、chocolate 两节、every = ev·ery、business = busi·ness。" },
      { t: "切分对照表", d: "同一形态、不同读音、不同切分。", table: { columns: ["形态", "切分", "例词"], exampleColumns: [2], rows: [
        ["V-C-V 长音", "开音节", "pa·per · ti·ger · mu·sic"], ["V-C-V 短音", "闭音节", "cab·in · lem·on · hab·it"],
        ["V-CC-V", "辅音间切", "rab·bit · bas·ket"], ["合法丛", "丛作后节首", "se·cret · a·gree"],
        ["hiatus", "元音分核", "cre·ate · li·on · qui·et"], ["成音节辅音", "辅音成核", "bot·tle · but·ton"],
      ] } },
    ],
  },
  {
    title: "七步解码 · 重音后缀 · 转化词",
    points: [
      { t: "七步解码", d: "生词先解码再查 IPA 验证，错因定位到步。", table: { columns: ["步", "动作"], rows: [
        ["1", "找音核，估音节数"], ["2", "标固定组合：sh/ch/th/ea/igh/tion"],
        ["3", "按复合词与词素边界先切"], ["4", "V-CC-V、V-C-V、hiatus 切分"],
        ["5", "判音节类型，定元音"], ["6", "定重音，弱化非重读节"],
        ["7", "慢读合成，词典 IPA 验证"],
      ] } },
      { t: "长词演示", d: "切分、重音、弱读一次到位。", table: { columns: ["词", "切分", "重音/弱读"], exampleColumns: [0], rows: [
        ["information", "in·for·ma·tion", "主重音 ma，for/tion 弱读"], ["communication", "com·mu·ni·ca·tion", "主重音 ca"],
        ["development", "de·vel·op·ment", "主重音 vel"], ["education", "英 e·du·ca·tion · 美 ed·u·ca·tion", "主重音 ca"],
        ["international", "in·ter·na·tion·al", "次重音 in，主重音 na"], ["unbelievable", "un·be·liev·a·ble", "主重音 liev，-able 弱读"],
        ["comfortable", "comfort·a·ble", "压缩弱读三节"],
        ["pronunciation", "pro·nun·ci·a·tion", "-tion 前节重音，ci·a 分立"], ["responsibility", "re·spon·si·bil·i·ty", "-ity 前节重音"],
        ["environment", "en·vi·ron·ment", "主重音 vi"], ["vocabulary", "vo·cab·u·lar·y", "cab 闭节短音"],
        ["particularly", "par·tic·u·lar·ly", "主重音 tic，尾节弱读"],
      ] } },
      { t: "重音后缀速查", d: "后缀定重音是倾向，与 IPA 冲突以 IPA 为准。", table: { columns: ["后缀", "重音", "例词"], exampleColumns: [2], rows: [
        ["-tion / -sion / -cian", "前一节", "edu·ca·tion · vi·sion · mu·si·cian"], ["-ic", "前一节", "scien·tif·ic"],
        ["-ity", "前一节", "pos·si·bil·i·ty"], ["-ian", "前一节", "mu·si·cian"],
        ["-ee / -eer", "后缀本身", "employ·ee · engi·neer"], ["-graphy", "前移一节", "pho·to·gra·phy"],
      ] } },
      { t: "后缀例外（并入条目）", d: "television、workstation 不按 -tion 前移（词根重音）；coffee、committee、employee 的 -ee 不重读；Arabic、arithmetic 的 -ic 例外。规则预测、IPA 裁定。" },
      { t: "转化词与复合词重音", d: "名动转化重音前移/后移：ˈre·cord（名）→ re·ˈcord（动）、ˈpre·sent → pre·ˈsent，词卡显另一读法。复合词主重音多在前成分：ˈbed·room、ˈfoot·ball；前缀 un-/re- 多非重读：un·ˈhap·py、re·ˈturn。" },
    ],
  },
  {
    title: "词尾块 -tion · -ed · -s（规则 15–17）",
    points: [
      { t: "规则 15 · -tion 类词尾块整体认读", d: "词尾块是一个弱读音节，不逐字母拼。", table: { columns: ["词尾", "读法", "例词"], exampleColumns: [2], rows: [
        ["-tion", "/ʃən/", "nation · information"], ["-sion", "/ʒən/ 或 /ʃən/", "vision · tension"],
        ["-ture", "/tʃə/（美 /tʃɚ/）", "picture · nature"], ["-cian", "/ʃən/", "musician"],
        ["-cial / -tial", "/ʃəl/", "special · initial"], ["-sure", "/ʒə/", "measure · pleasure"],
      ] } },
      { t: "规则 16 · -ed 三读", d: "只在 /t/、/d/ 后增一节，其余不增节。", table: { columns: ["前音", "读法", "例词"], exampleColumns: [2], rows: [
        ["/t/ 或 /d/", "/ɪd/（增节）", "wanted · needed"], ["其他清辅音", "/t/", "looked · watched"],
        ["浊辅音或元音", "/d/", "played · lived"],
      ] } },
      { t: "规则 17 · -s/-es 三读", d: "只在咝音后增一节。", table: { columns: ["前音", "读法", "例词"], exampleColumns: [2], rows: [
        ["咝音 /s z ʃ ʒ tʃ dʒ/", "/ɪz/（增节）", "buses · watches · boxes"], ["其他清辅音", "/s/", "cats · books"],
        ["浊辅音或元音", "/z/", "dogs · plays"],
      ] } },
      { t: "加后缀拼写变化", d: "去 e：make → making；双写：big → bigger、hop → hopping（对 hope → hoping）；y 变 i：study → studied / studies。双写是短元音信号，与规则 19 同源。" },
    ],
  },
  {
    title: "ough 词族 · 特例词 · 英美差异",
    points: [
      { t: "ough 整词记，不硬拆", d: "ough 无统一读法，整词认读；词卡标「特例词 · 按整音记」。点英/美音标听对应口音，主攻侧高亮。", table: { columns: ["词", "英音", "美音"], exampleColumns: [0], accentColumns: [1, 2], rows: [
        ["though", "/ðəʊ/", "/ðoʊ/"], ["through", "/θruː/", "/θruː/"],
        ["thought", "/θɔːt/", "/θɔːt/"], ["tough", "/tʌf/", "/tʌf/"],
        ["cough", "/kɒf/", "/kɔːf/"], ["enough", "/ɪˈnʌf/", "/ɪˈnʌf/"],
        ["rough", "/rʌf/", "/rʌf/"], ["bought", "/bɔːt/", "/bɔːt/"],
        ["brought", "/brɔːt/", "/brɔːt/"], ["dough", "/dəʊ/", "/doʊ/"],
        ["plough", "/plaʊ/", "/plaʊ/"], ["draught", "/drɑːft/", "/dræft/"],
      ] } },
      { t: "draught 不是 /eɪ/", d: "draught 英 /drɑːft/、美 /dræft/（美式拼 draft），与 though 英 /ðəʊ/ · 美 /ðoʊ/ 无关；按词库 IPA 记。" },
      { t: "特例词整音记", d: "colonel /ˈkɝːnəl/、choir /ˈkwaɪr/、yacht /jɑːt/、aisle /aɪl/、two /tuː/、who /huː/、of /ʌv/、cupboard /ˈkʌbɚd/：音形不规则，不强拆字母块，整词进生词本。" },
      { t: "英美差异对照", d: "主攻口音在「我的」切换，词卡拆分、音标高亮与朗读同步跟随；另一侧保留对照。", table: { columns: ["词", "英音", "美音", "差异"], exampleColumns: [0], accentColumns: [1, 2], rows: [
        ["car", "/kɑː/", "/kɑːr/", "r 音：美卷舌"], ["hot", "/hɒt/", "/hɑːt/", "短 o 元音"],
        ["bath", "/bɑːθ/", "/bæθ/", "a 元音分化"], ["water", "/ˈwɔːtə/", "/ˈwɔːtər/", "t 闪音 + r 化"],
        ["tune", "/tjuːn/", "/tuːn/", "/j/ 脱落"], ["schedule", "/ˈʃedjuːl/", "/ˈskedʒuːl/", "sch 读法"],
        ["herb", "/hɜːb/", "/ɜːrb/", "h 静音 + 卷舌（美）"], ["tomato", "/təˈmɑːtəʊ/", "/təˈmeɪtoʊ/", "重读元音"],
        ["education", "e·du·ca·tion", "ed·u·ca·tion", "切分随 IPA"],
      ] } },
    ],
  },
];

/**
 * 拼读专栏 = 巧记故事总览（phonics-story，index 0）+ 13 条干货
 * （phonics-1..13，编号与既有互链/进度不变）。故事内容在
 * story-data.ts，渲染在 Modules.tsx 的 StoryView；points 为空。
 */
export const PHONICS_LESSONS: ModuleLesson[] = [
  {
    id: "phonics-story",
    kind: "phonics",
    index: 0,
    group: "总览",
    title: "巧记故事 · 字母王国大冒险",
    points: [],
  },
  ...PHONICS_CONTENT.map((p, i) => ({
    id: `phonics-${i + 1}`,
    kind: "phonics" as const,
    index: i + 1,
    group: PHONICS_GROUP_OF[i] ?? "规则",
    title: p.title,
    points: p.points,
  })),
];

export const GRAMMAR_LESSONS: ModuleLesson[] = GRAMMAR.map((g, i) => {
  const group = grammarGroupOf(i);
  return {
    id: `grammar-${i + 1}`,
    kind: "grammar" as const,
    index: i + 1,
    group,
    title: g.title,
    points: g.points,
    relatedPatterns: g.relatedPatterns,
  };
});

export const ALL_MODULE_LESSONS: ModuleLesson[] = [
  ...PHONICS_LESSONS,
  ...GRAMMAR_LESSONS,
];

export function moduleLessonById(id: string): ModuleLesson | undefined {
  return ALL_MODULE_LESSONS.find((l) => l.id === id);
}

/**
 * 冲刺总测知识题（拼读规则 + 句法要点）：错题不进生词本，解析里链回
 * 对应专栏课；词汇/词块/句型题仍走服务端出题并回流生词本。
 */
export interface KnowledgeQuestion {
  section: "拼读" | "句法";
  moduleId: string;
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

export const KNOWLEDGE_QUESTIONS: KnowledgeQuestion[] = [
  { section: "拼读", moduleId: "phonics-1", prompt: "cat 里的 a 读什么？", options: ["/æ/", "/eɪ/", "/ə/", "/ɑː/"], answerIndex: 0, explanation: "CVC 闭音节短元音：cat /kæt/。a 的字母名是 /eɪ/，但在 cat 里读 /æ/。" },
  { section: "拼读", moduleId: "phonics-5", prompt: "cape 与 cap 的元音区别来自哪条规则？", options: ["Magic E：词尾 e 使前元音读字母名", "双写辅音", "R 控制", "弱读 schwa"], answerIndex: 0, explanation: "cap /kæp/ → cape /keɪp/：V-C-e 中 e 不发音，前元音读长音。" },
  { section: "拼读", moduleId: "phonics-5", prompt: "have、love、come 为什么不读长元音？", options: ["Magic E 的高频例外，整词记", "它们是开音节", "词尾 e 要发音", "元音被 r 控制"], answerIndex: 0, explanation: "have /hæv/、love /lʌv/、come /kʌm/ 是 Magic E 例外，集中整词记。" },
  { section: "拼读", moduleId: "phonics-6", prompt: "head 里的 ea 读什么？", options: ["/e/", "/iː/", "/eɪ/", "/ə/"], answerIndex: 0, explanation: "ea 三读：eat /iː/、head /e/、break /eɪ/，按词记、按音标验证。" },
  { section: "拼读", moduleId: "phonics-6", prompt: "book 里的 oo 读什么？", options: ["/ʊ/", "/uː/", "/oʊ/", "/aʊ/"], answerIndex: 0, explanation: "oo 两读：moon /uː/、book /ʊ/。" },
  { section: "拼读", moduleId: "phonics-7", prompt: "teacher 词尾 -er 应该怎么读？", options: ["弱化为 /ə/", "重读 /ɜː/", "读 /er/ 两个音", "不发音"], answerIndex: 0, explanation: "非重读 -er/-or/-ar 常弱化为 /ə/：teacher、doctor、dollar。" },
  { section: "拼读", moduleId: "phonics-8", prompt: "city 里的 c 读什么？", options: ["/s/（软 c）", "/k/", "/tʃ/", "/ʃ/"], answerIndex: 0, explanation: "c 在 e/i/y 前常软化读 /s/：city、cent；get、give 的 g 是硬读例外。" },
  { section: "拼读", moduleId: "phonics-8", prompt: "sing 词尾 ng 的正确读法是？", options: ["/ŋ/，不加 /g/", "/ŋg/", "/n/", "/g/"], answerIndex: 0, explanation: "词尾 ng 只读 /ŋ/；n 在 k 前也读 /ŋ/：bank、think。" },
  { section: "拼读", moduleId: "phonics-8", prompt: "castle、listen 里哪个字母不发音？", options: ["t", "s", "l", "e"], answerIndex: 0, explanation: "-stle 与 listen 的 t 静音：castle、listen 整块记静音组合。" },
  { section: "拼读", moduleId: "phonics-10", prompt: "lemon 的正确切分是？", options: ["lem-on（闭音节短音）", "le-mon（开音节长音）", "lemo-n", "l-emon"], answerIndex: 0, explanation: "V-CV 先试不成立时改 VC-V：lem-on、riv-er、hab-it，以词典为准。" },
  { section: "拼读", moduleId: "phonics-11", prompt: "education 的重音落在哪一节？", options: ["ca（-tion 前一节）", "e（第一节）", "tion（最后一节）", "du"], answerIndex: 0, explanation: "-tion/-sion 重音在前一节：eduCAtion；-ic、-ity、-ian 同理。" },
  { section: "拼读", moduleId: "phonics-12", prompt: "looked 词尾 -ed 读什么？", options: ["/t/", "/ɪd/", "/d/", "不发音"], answerIndex: 0, explanation: "-ed 三读：/t/、/d/ 后读 /ɪd/（wanted），清辅音后 /t/（looked），浊音后 /d/（played）。" },
  { section: "拼读", moduleId: "phonics-12", prompt: "dogs 词尾 -s 读什么？", options: ["/z/", "/s/", "/ɪz/", "不发音"], answerIndex: 0, explanation: "-s 三读：咝音后 /ɪz/（buses），清辅音后 /s/（cats），浊辅音后 /z/（dogs）。" },
  { section: "拼读", moduleId: "phonics-13", prompt: "though / through / thought 的 ough 应该怎么处理？", options: ["整词认读，不硬拆 ough", "统一读 /oʊ/", "逐字母拼读", "只读 ou"], answerIndex: 0, explanation: "ough 是例外族：though /ðoʊ/、through /θruː/、thought /θɔːt/，整词记。" },
  { section: "拼读", moduleId: "phonics-1", prompt: "information 的词素边界与音节边界是？", options: ["inform + ation；in·for·ma·tion，不同", "完全相同", "没有词素边界", "tion 是两节"], answerIndex: 0, explanation: "音节≠拼读块≠词素：三套边界各表一层。" },
  { section: "拼读", moduleId: "phonics-1", prompt: "different 按词库 IPA 是几音节？", options: ["2 节 dif·ferent", "3 节 dif·fer·ent", "1 节", "4 节"], answerIndex: 0, explanation: "压缩弱读跟 IPA 音核，不虚构音节。" },
  { section: "拼读", moduleId: "phonics-2", prompt: "ship 有几个音素？", options: ["3 个", "4 个", "2 个", "5 个"], answerIndex: 0, explanation: "sh 是一个音素 /ʃ/：/ʃ/ + /ɪ/ + /p/。" },
  { section: "拼读", moduleId: "phonics-5", prompt: "rule 的 u-e 为什么没有 /j/？", options: ["r 后 /j/ 脱落", "Magic E 失效", "u 静音", "读 /rʌl/"], answerIndex: 0, explanation: "规则 20：cube 保留 /j/，rule/blue/June 脱落。" },
  { section: "拼读", moduleId: "phonics-8", prompt: "school 与 machine 的 ch 分别读？", options: ["/k/ 与 /ʃ/", "都读 /tʃ/", "/ʃ/ 与 /k/", "都读 /k/"], answerIndex: 0, explanation: "ch 三读：chair /tʃ/、school /k/、machine /ʃ/。" },
  { section: "拼读", moduleId: "phonics-9", prompt: "little 的切分是？", options: ["lit·tle（双辅音间切）", "li·ttle", "litt·le", "lit·t·le"], answerIndex: 0, explanation: "双辅音 + le 在双辅音间切，-le 成核。" },
  { section: "拼读", moduleId: "phonics-10", prompt: "create 与 team 的元音区别是？", options: ["create 元音分立两核；team 一核", "都是一核", "都是两核", "create 一核，team 两核"], answerIndex: 0, explanation: "hiatus 分核 cre·ate；元音组合 team 一核。" },
  { section: "拼读", moduleId: "phonics-10", prompt: "secret 的切分是？", options: ["se·cret（cr 合法首音丛）", "sec·ret", "secr·et", "s·ecret"], answerIndex: 0, explanation: "合法首音丛整体作后节首，前节开音节长音。" },
  { section: "拼读", moduleId: "phonics-10", prompt: "dinner 的双写 nn 怎样处理？", options: ["只读一个 /n/，切分 din·ner", "读两个 /n/", "n 静音", "不切分"], answerIndex: 0, explanation: "规则 19：双写只读一音、双写间切，是闭音节信号。" },
  { section: "拼读", moduleId: "phonics-11", prompt: "record 名词与动词的区别是？", options: ["名词 ˈre·cord，动词 re·ˈcord", "都前重音", "名词后重音，动词前重音", "拼写不同"], answerIndex: 0, explanation: "转化词重音移动，元音随之变化。" },
  { section: "拼读", moduleId: "phonics-13", prompt: "draught 的正确读音是？", options: ["英 /drɑːft/、美 /dræft/", "/dreɪt/", "/drəʊt/", "/drʌft/"], answerIndex: 0, explanation: "draught 不读 /eɪ/，ough 整词记。" },
  { section: "拼读", moduleId: "phonics-5", prompt: "伪词 splake 应读作？", options: ["/spleɪk/", "/splæk/", "/spləˈkeɪ/", "/splek/"], answerIndex: 0, explanation: "Magic E：splake 与 cake 同构。" },
  { section: "句法", moduleId: "grammar-3", prompt: "哪句正确？", options: ["The food tastes delicious.", "The food tastes deliciously.", "The food is taste delicious.", "The food tastes to delicious."], answerIndex: 0, explanation: "系动词后接形容词作表语，不用副词：tastes delicious。" },
  { section: "句法", moduleId: "grammar-4", prompt: "哪句正确？", options: ["Explain the rule to me.", "Explain me the rule.", "Explain to me the rule is.", "Explain me to the rule."], answerIndex: 0, explanation: "explain 不能用双宾结构，要用 explain something to somebody。" },
  { section: "句法", moduleId: "grammar-6", prompt: "哪句正确？", options: ["There is a book on the table.", "There has a book on the table.", "There have a book on the table.", "It has a book on the table there."], answerIndex: 0, explanation: "There be 表存在，have 表拥有：There has a book 是中式直译。" },
  { section: "句法", moduleId: "grammar-8", prompt: "哪句正确？", options: ["She works every day.", "She work every day.", "She working every day.", "She is work every day."], answerIndex: 0, explanation: "一般现在时第三人称单数动词加 -s：She works。" },
  { section: "句法", moduleId: "grammar-9", prompt: "哪句正确？", options: ["Did she go yesterday?", "Did she went yesterday?", "Does she went yesterday?", "Did she goes yesterday?"], answerIndex: 0, explanation: "did 后动词恢复原形：Did she go?" },
  { section: "句法", moduleId: "grammar-11", prompt: "哪句正确？", options: ["I understand you.", "I am understanding you.", "I understanding you.", "I am understand you."], answerIndex: 0, explanation: "状态动词不用进行时：I understand you." },
  { section: "句法", moduleId: "grammar-12", prompt: "哪句正确？", options: ["I have seen it before.", "I have seen it yesterday.", "I has seen it before.", "I have see it yesterday."], answerIndex: 0, explanation: "现在完成不与 yesterday 等明确过去时间连用。" },
  { section: "句法", moduleId: "grammar-13", prompt: "哪句正确？", options: ["You must go now.", "You must to go now.", "You must goes now.", "You must going now."], answerIndex: 0, explanation: "情态动词后接动词原形，不加 to、不加三单。" },
  { section: "句法", moduleId: "grammar-14", prompt: "哪句正确？", options: ["It happened yesterday.", "It was happened yesterday.", "It is happen yesterday.", "It was happen yesterday."], answerIndex: 0, explanation: "不及物动词不能被动：was happened 是错的。" },
  { section: "句法", moduleId: "grammar-15", prompt: "哪句正确？", options: ["Who called you?", "Who did call you?", "Who does called you?", "Whom called you?"], answerIndex: 0, explanation: "疑问词作主语不倒装：Who called you?" },
  { section: "句法", moduleId: "grammar-21", prompt: "哪句正确？", options: ["This is more useful than that.", "This is more better than that.", "This is usefuler than that.", "This is most useful than that."], answerIndex: 0, explanation: "more better 是双重比较；useful 的比较级是 more useful。" },
  { section: "句法", moduleId: "grammar-22", prompt: "哪句正确？", options: ["Because he was tired, he went home.", "Because he was tired, so he went home.", "He was tired because so he went home.", "Because tired, so home."], answerIndex: 0, explanation: "because 与 so 不能同句连用，选一个。" },
  { section: "句法", moduleId: "grammar-23", prompt: "哪句正确？", options: ["I know what it is.", "I know what is it.", "I know what it is it.", "I know what does it."], answerIndex: 0, explanation: "名词性从句内用陈述语序：what it is。" },
  { section: "句法", moduleId: "grammar-27", prompt: "哪句正确？", options: ["It rained, so we stayed home.", "It rained, we stayed home.", "It rained so, we stayed home.", "Rained, stayed home we."], answerIndex: 0, explanation: "两个完整句不能只用逗号拼接（comma splice），要加连接词。" },
  // 2026-12-23 补题：此前无题课每课 2 题（拼读 3/4 共 4 题、句法
  // 16 课共 32 题；原审核报告「造句 13 课有题」为误数，实测补题前
  // 14 课有题、16 课无题，补后拼读 13/13、造句 30/30 全覆盖），
  // 题面只考该课要点，干扰项取课文标注的真实易错点；已有题课不动。
  { section: "拼读", moduleId: "phonics-3", prompt: "rain 里的 ai 读什么、算几节？", options: ["/eɪ/，双元音一核一节", "/aɪ/，两节", "/æ/，一节", "/ɔɪ/，两节"], answerIndex: 0, explanation: "ai/ay 读 /eɪ/（rain、day），双元音组合整体作一个音核，不拆两节。" },
  { section: "拼读", moduleId: "phonics-3", prompt: "now 与 snow 的 ow 区别是？", options: ["now /aʊ/，snow 美 /oʊ/（英 /əʊ/）", "都读 /aʊ/", "都读 /oʊ/", "now /oʊ/，snow /aʊ/"], answerIndex: 0, explanation: "ow 两读：now /aʊ/、snow 美 /snoʊ/（英 /snəʊ/），按词记、看 IPA 音核。" },
  { section: "拼读", moduleId: "phonics-4", prompt: "bag 与 back 的词尾区别是？", options: ["bag 浊 /ɡ/，back 清 /k/，仍是对立", "词尾都读 /k/", "bag 读 /ŋ/", "只是拼写不同，读音相同"], answerIndex: 0, explanation: "清浊配对同口形、声带振动分清浊；词尾浊辅音不完全清化，bag ≠ back。" },
  { section: "拼读", moduleId: "phonics-4", prompt: "teacher 切成 teach·er 说明什么？", options: ["ch 是二合字母，一个音不拆", "ch 读 /k/", "t 不发音", "-er 是两节"], answerIndex: 0, explanation: "规则 9：二合字母整体认读，两个字母一个音，切分时不拆（teach·er、fin·ish）。" },
  { section: "句法", moduleId: "grammar-1", prompt: "哪句正确？", options: ["I am very tired today.", "Very tired today.", "I very tired today.", "I am very tired today is."], answerIndex: 0, explanation: "中文可省主语、说「很 + 形容词」，英文不行：要有主语 I 和 be 动词 am。" },
  { section: "句法", moduleId: "grammar-1", prompt: "The baby is sleeping. 的谓语是？", options: ["is sleeping", "baby", "is", "sleeping 是名词"], answerIndex: 0, explanation: "先找谓语再问「谁做」定主语：is sleeping 是谓语，baby 是主语。" },
  { section: "句法", moduleId: "grammar-2", prompt: "哪句正确？", options: ["Listen to music.", "Listen music.", "Listen music to.", "Listen at music."], answerIndex: 0, explanation: "listen 是不及物动词，后加介词 to 才能带宾语：listen to music。" },
  { section: "句法", moduleId: "grammar-2", prompt: "哪句正确？", options: ["We arrived at the station.", "We arrived the station.", "We arrived to the station.", "We arrived station at."], answerIndex: 0, explanation: "arrive 后加 at/in 再带地点：arrive at the station，不能直带宾语、不用 to。" },
  { section: "句法", moduleId: "grammar-5", prompt: "They called him Tom. 里的 Tom 是？", options: ["宾补，说明 him 是什么", "双宾的间接宾语", "主语", "状语"], answerIndex: 0, explanation: "O = C 是宾补（him = Tom）；O ≠ C 才是双宾（me ≠ a book）。" },
  { section: "句法", moduleId: "grammar-5", prompt: "I saw her ___ the street. 应填？", options: ["cross", "to cross", "crosses", "crossed"], answerIndex: 0, explanation: "see/make/let 后宾补用动词原形：I saw her cross the street。" },
  { section: "句法", moduleId: "grammar-7", prompt: "It is important ___ English. 应填？", options: ["to learn", "learn", "learns", "learned"], answerIndex: 0, explanation: "It is + adj. + to do，it 占位、to do 是真主语，to 不能省。" },
  { section: "句法", moduleId: "grammar-7", prompt: "It takes me 30 minutes ___ school. 应填？", options: ["to get to", "get to", "gets to", "got to"], answerIndex: 0, explanation: "It takes someone some time to do 表花费，后接 to do。" },
  { section: "句法", moduleId: "grammar-10", prompt: "I will ___ you. 应填？", options: ["help", "to help", "helps", "helping"], answerIndex: 0, explanation: "will + 动词原形，无三单变化、不加 to。" },
  { section: "句法", moduleId: "grammar-10", prompt: "Look at the clouds — it is going to rain. 用 be going to 是因为？", options: ["有迹象将要发生", "刚做的临时决定", "表承诺", "表过去习惯"], answerIndex: 0, explanation: "be going to 表已有计划或有迹象将发生；will 表预测、临时决定、承诺。" },
  { section: "句法", moduleId: "grammar-16", prompt: "The list of items ___ long. 应填？", options: ["is", "are", "be", "am"], answerIndex: 0, explanation: "动词与主语中心词 list 一致，不与邻近名词 items 一致：先剥掉 of 短语。" },
  { section: "句法", moduleId: "grammar-16", prompt: "Everyone ___ here. 应填？", options: ["is", "are", "be", "were"], answerIndex: 0, explanation: "each/everyone 用单数；news、maths 看似复数实为单数，people、police 为复数。" },
  { section: "句法", moduleId: "grammar-17", prompt: "哪句语序正确？", options: ["I study English at school every day.", "I every day at school study English.", "I study at school English every day.", "Every day English I study at school."], answerIndex: 0, explanation: "中文修饰堆在动词前，英文 M 多在主干之后：主干先站稳，再逐槽加信息。" },
  { section: "句法", moduleId: "grammar-17", prompt: "I study English every day to pass the exam. 里 to pass the exam 是哪个槽？", options: ["目的", "时间", "地点", "频率"], answerIndex: 0, explanation: "M 七槽：时间、地点、方式、频率、原因、目的、条件；to do 在此表目的。" },
  { section: "句法", moduleId: "grammar-18", prompt: "She ___ works hard. 应填？", options: ["always", "very much", "yesterday", "at school"], answerIndex: 0, explanation: "频率副词放实义动词前、be 动词后：She always works hard. / She is always busy." },
  { section: "句法", moduleId: "grammar-18", prompt: "哪句正确？", options: ["I watched TV at home yesterday.", "I yesterday at home watched TV.", "I watched yesterday TV at home.", "Yesterday watched I TV at home."], answerIndex: 0, explanation: "语序倾向 S + V + O + 方式 + 地点 + 时间；中文「时间—地点—动作」要重组。" },
  { section: "句法", moduleId: "grammar-19", prompt: "the man standing near the door 里 standing near the door 的作用是？", options: ["后置修饰 man", "作主语", "作谓语", "作宾语"], answerIndex: 0, explanation: "名词扩展六法中 doing 后置修饰名词；中文定语在名词前，英文长定语放名词后。" },
  { section: "句法", moduleId: "grammar-19", prompt: "哪句正确？", options: ["The book written by him is useful.", "The written by him book is useful.", "The book by him written is useful.", "Written the book by him useful."], answerIndex: 0, explanation: "done 后置修饰名词表被动：the book written by him（= which was written by him）。" },
  { section: "句法", moduleId: "grammar-20", prompt: "Thank you for ___ me. 应填？", options: ["helping", "help", "to help", "helps"], answerIndex: 0, explanation: "介词后接名词或动词 -ing，不接原形、不接 to do：for helping me。" },
  { section: "句法", moduleId: "grammar-20", prompt: "the book on the table 里 on the table 作？", options: ["定语，修饰 book 回答「哪一个」", "状语，修饰动作", "主语", "谓语"], answerIndex: 0, explanation: "介词短语作定语修饰名词、作状语修饰动作；此处挂在 book 上是定语。" },
  { section: "句法", moduleId: "grammar-24", prompt: "The girl ___ hair is long is my sister. 应填？", options: ["whose", "who", "which", "where"], answerIndex: 0, explanation: "所属用 whose：the girl whose hair is long；人 who、物 which、地点 where。" },
  { section: "句法", moduleId: "grammar-24", prompt: "This is the house ___ I was born. 应填？", options: ["where", "which", "who", "whose"], answerIndex: 0, explanation: "地点用 where，关系词在从句里作地点状语；which 不能直接接 I was born。" },
  { section: "句法", moduleId: "grammar-25", prompt: "I will call you when I ___. 应填？", options: ["arrive", "will arrive", "arrived", "am arrive"], answerIndex: 0, explanation: "主将从现：时间/条件从句表将来时用一般现在，主句用 will。" },
  { section: "句法", moduleId: "grammar-25", prompt: "Although he was tired, ___ 应接？", options: ["he continued working.", "but he continued working.", "so he continued working.", "continued he working."], answerIndex: 0, explanation: "although 与 but 不能同句连用，选一个；让步从句在前用逗号隔开。" },
  { section: "句法", moduleId: "grammar-26", prompt: "I enjoy ___. 应填？", options: ["reading", "to read", "read", "reads"], answerIndex: 0, explanation: "enjoy/finish 后宾语用 doing，不用 to do：I enjoy reading." },
  { section: "句法", moduleId: "grammar-26", prompt: "哪句正确？", options: ["Walking home, I saw the rain start.", "Walking home, the rain started.", "Walking home, the rain saw me.", "Walk home, the rain starting."], answerIndex: 0, explanation: "悬垂分词：非谓语的逻辑主语须与主句主语一致，walking 的主语须是人。" },
  { section: "句法", moduleId: "grammar-28", prompt: "The book that you gave me is interesting. 的主干是？", options: ["The book is interesting.", "You gave me.", "That you gave.", "The book that."], answerIndex: 0, explanation: "拆解先圈谓语、定主干，再看修饰挂在哪：that 从句修饰 book。" },
  { section: "句法", moduleId: "grammar-28", prompt: "长句拆解的第一步是？", options: ["找谓语，定主干", "逐词翻译", "先译修饰部分", "先查所有生词"], answerIndex: 0, explanation: "六步：找谓语 → 定主干 → 切修饰 → 还原从句 → 逐层翻译 → 合成。" },
  { section: "句法", moduleId: "grammar-29", prompt: "哪句正确？", options: ["I went to school yesterday.", "Yesterday go to school.", "I go to school yesterday.", "Went I yesterday school."], answerIndex: 0, explanation: "六问自查：有主语、时态与 yesterday 一致用过去式 went。" },
  { section: "句法", moduleId: "grammar-29", prompt: "「她不喜欢音乐」应说？", options: ["She doesn't like music.", "She don't like music.", "She isn't like music.", "She not like music."], answerIndex: 0, explanation: "第三人称单数否定用 doesn't + 原形；isn't like 是「不像」，意思不同。" },
  { section: "句法", moduleId: "grammar-30", prompt: "哪组标点正确？", options: ["He was tired. However, he kept working.", "He was tired. However he kept working.", "He was tired, however he kept working.", "He was tired however, he kept working."], answerIndex: 0, explanation: "句首逻辑词后加逗号；however 是副词不能只用逗号连接两个完整句。" },
  { section: "句法", moduleId: "grammar-30", prompt: "He failed the exam. This made him sad. 里 This 指？", options: ["没通过考试这件事", "he 这个人", "exam 这个单词", "sad 的状态"], answerIndex: 0, explanation: "指代追踪：it/this/they/such 回指前文名词或整句，逐个定位所指再翻译。" },
];
