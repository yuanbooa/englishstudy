// 《英语快速掌握系统：90天从拼读到自由表达》全书分类课程数据（2026-12-21）。
// 通读前言+使用说明+七篇45章+补充篇+附录后按知识分类重组：内容原创
// 改写，不照搬原文/短文/对话/例句整段；90天逐周课表只取阶段与方法，
// 不做日历锁定。与现有六门课去重合并：拼读解码/构词法/功能词/口语
// 话题/阅读/写作只追加扩充单元（appendImportToCourse，标题已存在
// 跳过、引用去重、追加批次可撤销）；未覆盖分类新建 7 门：词汇系统、
// 词块句型、句法骨架、听力、纠错与错误日志、学习方法与复盘、场景
// 应用。全部 sync、每日 5–8、不设当前、不加入在学不计负荷。
// 条目两类：知识条目（规则+例）与练习任务条目（做法+产出+自查标准）；
// 匹配基座走引用（说明进课内备注），未匹配建自定义带说明示范。
import type { Ctx } from "@hatch/space-sdk";
import { eq } from "drizzle-orm";
import {
appendImportToCourse,
importCommit,
type ImportDecision,
} from "./courses";
import { dataset } from "./dataset";
import { importPresetCourses } from "./preset-courses";
import * as schema from "./schema";
import { tombstonedCourseNames } from "./tombstones";
import type { PresetEntry, PresetUnit } from "./writing-course";

/** 引用条目：term 写基座确切标题，note 为本课用法说明。 */
const m = (term: string, note: string): PresetEntry => ({ term, note });
/** 自定义条目：规则/任务/框架，note 为说明全文，exampleEn 为示范。 */
const c = (term: string, note: string, exampleEn?: string): PresetEntry => ({
  term,
  note,
  exampleEn,
  custom: true,
});

export interface BookCourseDef {
  name: string;
  coverColor: string;
  coverIcon: string;
  dailyAmount: number;
  /** expand = 已有课只追加扩充单元；new = 新建（已存在则同样只追加缺失单元）。 */
  kind: "expand" | "new";
  units: PresetUnit[];
}

// ---------- 扩充：拼读解码课（第1–6章、附录A/B） ----------
const PHONICS_EXTRA: PresetUnit[] = [
  {
    title: "Unit 8 音素与拼写对应总览",
    entries: [
      c("音素/字母/音节三概念", "音素是最小声音单位（44个：12单元音+8双元音+24辅音），字母是书写符号，音节以元音核为中心。同一字母可读多音，同一音可多拼写。", "cat / cake / team"),
      c("12个单元音速查", "美式记音成对记：/ɪ iː/ /e æ/ /ʌ ɑː/ /ɔː/ /ʊ uː/ /ə ɝː/（hot 的 o 美式 /ɑː/，英式 /ɒ/）。先分清长短，再记拼写。", "sit-seat, full-fool"),
      c("8个双元音速查", "/eɪ aɪ ɔɪ/ 向 /ɪ/ 滑，/oʊ aʊ/ 向 /ʊ/ 滑；英式 /ɪə eə ʊə/ 在美式读元音 + /r/（near /nɪr/、care /ker/、tour /tʊr/）。滑动不到位是听不懂的常见原因。", "day, my, boy, go, now"),
      c("24个辅音清浊配对", "8组清浊对（p-b t-d k-g f-v θ-ð s-z ʃ-ʒ tʃ-dʒ）+鼻音 m n ŋ+近音 w j r l h。词尾浊辅音别读成清音。", "back-bag, safe-save"),
      c("练习：声音拼写双向连接", "做法：随机抽20个音素，写出最常见拼写；再抽20个拼写组合，读出声音。产出：错项清单。自查：双向都答对八成以上。"),
    ],
  },
  {
    title: "Unit 9 六大音节类型",
    entries: [
      c("闭音节 CVC", "元音后跟辅音收尾，元音读短音。判型先看音节结尾。", "cat, bed, sit, hot, cup"),
      c("开音节 CV", "元音在音节末尾，读字母音（长音）。", "me, go, hi, paper"),
      c("magic e 音节", "辅音+e 结尾，前面元音读长音，e 不发音。", "cake, kite, hope, cube"),
      c("元音组合音节", "两个元音字母合读一个音，先认组合再定音。", "rain, sea, boat, boy"),
      c("r 控制音节", "元音+r 读卷舌/长音：ar /ɑːr/，or /ɔːr/，er/ir/ur /ɝː/。", "car, for, her, bird"),
      c("辅音+le 音节", "词尾 -ble/-dle/-tle 自成音节，读 /bl/ /dl/ /tl/ 加弱元音。", "table, middle, little"),
      c("练习：六类判型20词", "做法：找20个生词，先标音节类型再朗读，最后查词典核对。产出：判错词+错因。自查：判型正确率八成以上。"),
    ],
  },
  {
    title: "Unit 10 七步解码流程",
    entries: [
      c("七步解码总流程", "找元音核→合并元音组合→按辅音切分→判音节类型→定元音长短→标重音→拼读验证。顺序固定，生词先解码再查词典。", "in-for-ma-tion"),
      c("音节划分要点", "两辅音间切分（hap-py），单辅音多归后一音节（pa-per）；相邻元音可能分属两音节（cre-ate）。", "happy, paper, create"),
      c("重音先行", "多音节词先定重音再读元音，非重读音节多弱化为 /ə/。重音错，整词听不懂。", "PHOtograph, phoTOgraphy"),
      c("练习：生词解码10词", "做法：阅读中圈10个生词，写切分+判型+重音后朗读，再查音频核对。产出：解码记录。自查：读对八成，错的归因到规则。"),
      c("练习：伪词限时解码", "做法：读伪词 zake/mip/nust/taib/soat 等，先判型出声。产出：录音。自查：短长元音不混，组合音读准。"),
    ],
  },
  {
    title: "Unit 11 拼读自测与结业标准",
    entries: [
      c("入学诊断五组题型", "短元音辨认/规则真词/伪词/切分/听写，每组定位一类短板。诊断只定位，不打分排名。", "sit-seat 哪个是 /sɪt/?"),
      c("结业达标线", "未见规则词读对八成、伪词读对七成，即转入真实阅读；不达标重做切分与判型训练，不硬进下一阶段。"),
      c("练习：拼读结业自测40题", "做法：五组各8题（辨认/真词/伪词/切分/听写），限时完成。产出：各组正确率。自查：对照达标线，弱组单独补练一周。"),
    ],
  },
];

// ---------- 扩充：构词法课（第30、37章） ----------
const WORDFORM_EXTRA: PresetUnit[] = [
  {
    title: "Unit 10 词根词族与猜词",
    entries: [
      c("词族意识", "同一词根派生一串词：act→action/active/actor/react。学一个词顺手认全家，阅读猜词先拆前后缀。", "act, action, active, react"),
      m("develop", "词族：develop→development/developed/developing，名词后缀 -ment。"),
      m("decide", "词族：decide→decision/decisive，动词变名词时拼写变化。"),
      c("猜词三步", "拆前后缀定词性→看上下文定方向→代入句子验证。猜不出不纠结，标下读完再查。"),
      c("练习：词族扩展10组", "做法：选10个已学词，各写3个派生词并造句1句。产出：词族表。自查：派生词词性标注正确。"),
    ],
  },
  {
    title: "Unit 11 连接词位置与标点",
    entries: [
      c("连接词位置决定标点", "because 在句中连接，句首 Because 引导从句后加逗号；however 句首后加逗号，句中前后加逗号或分号。位置错，标点就错。", "However, it rained. / It rained; however, we went."),
      c("逻辑方向先行", "先判断递进/转折/因果/让步方向再选词，方向反了整段逻辑反。阅读时连接词是路标。"),
      c("练习：连接词替换改写", "做法：取自己一段旧作，把 and/but/so 换成更准确的连接词并核对标点。产出：改写段。自查：每处逻辑关系说得出。"),
    ],
  },
];

// ---------- 扩充：功能词课（第9章） ----------
const FUNCTION_EXTRA: PresetUnit[] = [
  {
    title: "Unit 9 the/a/of/to 深度",
    entries: [
      c("the 的指称功能", "the 表示双方都知道的那一个：第二次提到、独一无二、被限定语锁定。不是所有名词前都加 the。", "I saw a dog. The dog was big."),
      c("a/an 的泛指功能", "第一次提到、任一个、职业身份用 a/an；元音音素开头用 an（看音不看字母）。", "an hour, a university"),
      c("of 的所属与部分", "of 连接整体与部分、所属与来源：a cup of tea, the end of the road。中文「的」不等于 of。", "a piece of paper"),
      c("to 的方向与不定式", "to+地点表方向，to+动词原形表目的/将来动作。分清介词 to 与不定式 to。", "go to school / want to go"),
      c("练习：功能词填空自测", "做法：遮住一段短文的 the/a/of/to/be/have/do，凭功能填回再核对。产出：错项归类。自查：填对八成以上。"),
    ],
  },
  {
    title: "Unit 10 功能词造句整合",
    entries: [
      c("be/have/do 三系统整合", "be 管状态与进行/被动，have 管完成与拥有，do 管疑问否定强调。造句先选系统再填实词。", "She is working. / She has finished. / Do you know?"),
      c("练习：功能词骨架造句", "做法：用 be/have/do/the/a/of/to 各造2句说自己的事。产出：14句。自查：逐句过句法六问。"),
    ],
  },
];

// ---------- 扩充：口语话题课（第26、34、39、43章） ----------
const SPEAKING_EXTRA: PresetUnit[] = [
  {
    title: "Unit 6 口语爬坡：30秒到2分钟",
    entries: [
      c("爬坡四级标准", "30秒说清一件事→1分钟观点+理由→2分钟观点/理由/例子/结论→5分钟自由展开。不跳级，每级录音达标再升。"),
      c("练习：30秒即兴", "做法：随机话题准备10秒，说30秒录音。产出：录音+卡顿点。自查：不停顿超过3秒、意思完整。"),
      c("练习：1分钟观点", "做法：观点句+2个理由，各配一例。产出：录音。自查：有明确观点句与连接词。"),
      c("练习：2分钟完整表达", "做法：按观点→理由→例子→结论说满2分钟。产出：录音+自评。自查：四部分齐全、结尾收束。"),
    ],
  },
  {
    title: "Unit 7 场景对话结构替换",
    entries: [
      c("场景对话五段结构", "问候→需求→澄清→确认→结束。范文不背诵，替换其中的词块与信息变成自己的版本。", "I'd like to check in, please."),
      c("练习：酒店入住替换", "做法：把入住对话的人名/天数/房型全换掉，角色互换各说一遍。产出：录音。自查：五段齐全、关键信息无误。"),
      c("练习：餐厅点餐替换", "做法：换菜品/口味/人数重说点餐对话。产出：录音。自查：需求与确认说清。"),
      c("练习：问路与确认", "做法：一人问路一人指路，复述确认路线。产出：录音。自查：方向词与地标准确。"),
    ],
  },
  {
    title: "Unit 8 从复述到自由表达",
    entries: [
      c("输出三阶段", "复述照着说（四格）→半自由换着说（替换）→自由自己说（话题库）。卡在哪一级就练哪一级。"),
      c("英文思维三阶段", "先想中文再翻译→想关键词组→直接用词块组织。训练方法是整块输出，不逐词翻译。"),
      c("练习：替换表达", "做法：取一段复述稿，换人物/时间/地点重说。产出：录音。自查：结构不变、信息全换。"),
      c("练习：话题自由说", "做法：从话题库抽1题，不写稿说2分钟。产出：录音。自查：用上3个以上词块。"),
    ],
  },
];

// ---------- 扩充：阅读课（第24、32、33、38、41章） ----------
const READING_EXTRA: PresetUnit[] = [
  {
    title: "Unit 7 阅读阶梯与选材",
    entries: [
      c("理解率选材标准", "选认识率70–90%的材料精读：太易没新词，太难抓不住主旨。应用短文页已按已学覆盖率推荐。"),
      c("精读泛读分工", "精读慢拆一篇学方法，泛读快读多篇练速度与语感；隔天轮换，不混为一谈。"),
      c("练习：选材自测", "做法：选3篇不同难度材料，各读一段标生词率。产出：适合自己的级别。自查：生词率落在10–30%。"),
    ],
  },
  {
    title: "Unit 8 篇章逻辑：段落与指代",
    entries: [
      c("段落五种功能", "引入/展开/举例/转折/总结。先判断每段功能，再读细节，文章骨架先行。"),
      c("指代追踪", "it/they/this/that 指回前文哪一名词或整句，读长句先把代词还原。", "It shows that...（it 指上文事实）"),
      c("文章压缩法", "每段压成一句→全篇压成三句→压成一句话主旨。压不出来说明没读懂。"),
      c("练习：段落功能标注", "做法：取一篇短文，逐段标功能+一句压缩。产出：骨架图。自查：压缩句连起来能复述全篇。"),
    ],
  },
  {
    title: "Unit 9 精读示范拆解法",
    entries: [
      c("精读拆解顺序", "主旨→段落骨架→长句主干→生词猜义验证→复述四格。一篇拆透胜过十篇泛读。"),
      c("练习：300词精读拆解", "做法：在知识段短文选一篇进阶，按拆解顺序做完并复述。产出：四格+生词清单。自查：主旨一句说清。"),
      c("练习：工作主题精读", "做法：选工作主题短文，标出观点/原因/例子/结论。产出：结构标注。自查：四部分定位准确。"),
      c("练习：生活主题精读", "做法：选生活主题短文，遮中文逐句跟读后复述。产出：录音。自查：复述不看原文。"),
    ],
  },
  {
    title: "Unit 10 新闻与技术文档阅读",
    entries: [
      c("新闻阅读法", "先标题导语抓5W，再跳读段首句，最后按需读细节。新闻练速度，不逐词查。"),
      c("技术文档阅读法", "先找任务与步骤编号，再读每步的动词与条件，术语查一次记入词表。文档阅读是找步骤，不是学文学。"),
      c("练习：新闻速读", "做法：选一则英文新闻，3分钟读完写一句主旨。产出：主旨句。自查：含人物事件结果。"),
      c("练习：文档找步骤", "做法：选一份英文说明，列出操作步骤与注意事项。产出：步骤清单。自查：顺序与条件无遗漏。"),
    ],
  },
];

// ---------- 扩充：写作课（第27、34、39章） ----------
const WRITING_EXTRA: PresetUnit[] = [
  {
    title: "Unit 9 范文结构模仿",
    entries: [
      c("范文模仿法", "范文不背诵：标出主题句/原因/例子/结论，保留骨架替换内容写自己的版本。"),
      c("练习：段落骨架替换", "做法：取一示范段，逐句换内容保留连接词。产出：新段落。自查：结构与原文一一对应。"),
      c("练习：邮件范文改写", "做法：把一封示范邮件换收件人/目的/时间重写。产出：邮件。自查：目的句在首段。"),
    ],
  },
  {
    title: "Unit 10 纠错例型自查",
    entries: [
      c("纠错四步", "定位错误类型→写改后句→说清规则→造一句同类正确句。只改不对规则，下次还错。"),
      c("高频错误类型", "主谓一致、时态、冠词、介词搭配、词形、中式语序。自己的错误按类型计数，专攻最高频一类。"),
      c("练习：旧作纠错10句", "做法：从旧作挑10句逐句纠错四步。产出：纠错表。自查：每句标注类型与规则。"),
    ],
  },
];

// ---------- 新建：词汇系统课（第7、8、10、36章、附录F） ----------
const VOCAB_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 频率分层学词",
    entries: [
      c("高频优先原则", "词按使用频率分层：Top100/300/500 全部主动使用，Top1000 起识别为主、主动挑核心。越常用越早学、学越深。"),
      c("识别词与主动词", "识别=看见认识，主动=造句/复述/写作里用过。只看过不算主动，应用主动标记按此口径点亮。"),
      m("receive", "词卡示范：核心义「收到」，搭配 receive a letter/an email/a call。"),
      c("练习：分层自检", "做法：抽查各层词各10个，标识别/主动/不认识。产出：自己的层级位置。自查：知道下一步学哪层。"),
    ],
  },
  {
    title: "Unit 2 词卡六步与主动处理",
    entries: [
      c("词卡六步法", "看例句猜义→记1个核心义→朗读3遍（词/例句/搭配）→记2–4搭配→造自己的句子→间隔复习。不跳步。"),
      c("词卡只写什么", "正面词+音标，背面1核心义+1例句+2搭配+1易错点。卡片越薄记得越牢，不抄词典全义。"),
      c("多义靠阅读积累", "第一天只记一个意思，第二义等阅读里再遇到时加。一次记五义等于没记。"),
      c("练习：新词六步10个", "做法：10个新词走完六步并各造一句自己的事。产出：10张薄卡。自查：不看卡说出核心义+1搭配。"),
      c("练习：搭配变形", "做法：把10个新词各换一个搭配重造句。产出：变形句。自查：搭配自然、无中式直译。"),
    ],
  },
  {
    title: "Unit 3 主题地图复习",
    entries: [
      c("分层定顺序主题定联想", "学习顺序按频率，复习联想按主题：核心动作/人物家庭/地点环境/时间数量/身体健康/购物金钱/交通旅行/天气自然等22主题成组复习。"),
      m("family", "主题锚点词：人物家庭主题，联想 father/mother/child/friend。"),
      m("travel", "主题锚点词：交通旅行主题，联想 train/ticket/hotel/street。"),
      m("health", "主题锚点词：身体健康主题，联想 body/doctor/medicine/hospital。"),
      c("练习：主题词网", "做法：选一主题写15个词并串成一段话。产出：词网+短文。自查：词与词有搭配关系不是罗列。"),
    ],
  },
  {
    title: "Unit 4 金融通用词",
    entries: [
      c("通用与专业分开", "日常金钱/职场商业/经济通用词进主词表，专业金融词选学查阅，不占主线名额。"),
      m("market", "通用金融：market 市场，搭配 job market / market price。"),
      m("budget", "通用金融：budget 预算，搭配 monthly budget / on a budget。"),
      m("salary", "通用金融：salary 薪水，搭配 monthly salary。"),
      m("price", "通用金融：price 价格，搭配 high price / price of。"),
      c("练习：金钱场景造句", "做法：用 market/budget/salary/price/cost 各造一句自己的事。产出：5句。自查：搭配准确。"),
    ],
  },
  {
    title: "Unit 5 核心词深度用法",
    entries: [
      c("核心词精讲四问", "每个高频词问四件事：核心义、常跟搭配、易错点、自己的句子。50个核心词不是50张卡，是50个用法系统。"),
      m("get", "深度用法：get+名词（得到）/get+形容词（变得）/get to（到达/开始）。"),
      m("make", "深度用法：make a decision/make sense/make sure，make 强调制造与使成。"),
      m("take", "深度用法：take care of/take part in/take time，take 强调拿取与承担。"),
      c("练习：核心词深度卡", "做法：选5个核心动词，各写3搭配+1易错+1自造句。产出：深度卡。自查：搭配能脱口而出。"),
    ],
  },
  {
    title: "Unit 6 拼写与词形规范",
    entries: [
      c("英美拼写选一种", "labor/labour、check/cheque、license/licence 选一套写到底，应用主攻口音与拼写保持一致。"),
      c("词源拆解要核对", "构词拆解逐条核对，不现编词根故事；拿不准的拆解宁可不记。"),
      c("练习：拼写一致性检查", "做法：检查自己近3篇写作的英美拼写混用并统一。产出：修正稿。自查：全篇一套拼写。"),
    ],
  },
];

// ---------- 新建：词块句型课（第11–15章、附录G） ----------
const CHUNK_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 词块是什么",
    entries: [
      c("整块输出原则", "语言由固定/半固定词块组成：make a decision、take care of。逐词翻译慢，整块提取快。"),
      c("词块六类总览", "动词词块/日常交流/逻辑表达/认知思考/学习工作/生活场景。句型是框架子类，连接词是逻辑子类，一份清单不重复学。"),
      m("make a decision", "动词词块：做决定，整块记不拆词。"),
      m("take care of", "动词词块：照顾/处理，take care of + 人/事。"),
      c("练习：词块替换造句", "做法：选5个词块各换宾语造新句。产出：5句。自查：词块内部不拆不换词。"),
    ],
  },
  {
    title: "Unit 2 核心动词词块",
    entries: [
      c("十大核心动词", "get/make/take/have/do/go/keep/put/come/look 撑起日常表达，每动词记10条词块，用简单动词说复杂意思。"),
      m("get ready", "get 词块：准备好，get ready for。"),
      m("keep in touch", "keep 词块：保持联系，keep in touch with。"),
      m("look forward to", "look 词块：期待，look forward to + 名词/动名词。"),
      c("练习：动词词块串说", "做法：选一核心动词，用其5条词块说一段话。产出：录音。自查：词块用对语境。"),
    ],
  },
  {
    title: "Unit 3 日常交流词块",
    entries: [
      c("观点与判断表达", "I think…/In my opinion…/It seems to me that… 开口先给框架，再填内容。"),
      m("In my opinion...", "观点框架：In my opinion, + 完整句。"),
      c("需求愿望意图", "I want to…/I need to…/I would like to…/I'm planning to… 礼貌程度递增。"),
      c("练习：日常功能对话", "做法：用观点/需求/建议各2个词块编一段对话并朗读。产出：录音。自查：功能表达准确。"),
    ],
  },
  {
    title: "Unit 4 逻辑表达词块",
    entries: [
      c("逻辑词块是写作骨架", "顺序/因果/转折/让步/总结词块组织段落，先定逻辑关系再选词块。"),
      m("as a result", "因果词块：因此，句首后加逗号。"),
      m("on the other hand", "转折词块：另一方面，与 on the one hand 配对。"),
      c("练习：逻辑串段", "做法：用5个不同逻辑词块写一段话。产出：段落。自查：逻辑方向无误。"),
    ],
  },
  {
    title: "Unit 5 认知与工作生活词块",
    entries: [
      c("认知思考词块", "make sense of/figure out/take into account/look into 表达思考过程，学术与职场高频。"),
      m("figure out", "认知词块：弄明白，figure out + 问题/办法。"),
      m("make sense", "认知词块：讲得通，It makes sense。"),
      c("练习：工作场景词块", "做法：用5个工作词块写会议/邮件句子。产出：5句。自查：语境贴合职场。"),
    ],
  },
  {
    title: "Unit 6 万能句型槽位替换",
    entries: [
      c("句型是可替换框架", "每个句型留槽位：框架不变，槽位换内容。每天学1个框架，替换造3句才算会。"),
      m("It is important to...", "框架句型：It is important to + 动词原形。"),
      m("I think that...", "框架句型：I think that + 完整句。"),
      c("交叉索引意识", "句型↔词块↔核心动词互相指向：学句型时找对应词块，学动词时找其词块组，不三处重复学。"),
      c("练习：框架槽位三替换", "做法：选3个框架各替换造3句。产出：9句。自查：槽位词性正确。"),
    ],
  },
];

// ---------- 新建：句法骨架课（第16–23章、附录C） ----------
const SYNTAX_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 底层公式与五大句型",
    entries: [
      c("底层公式 S+V+(O/C)+M", "主语+谓语+宾语/表语+修饰。动词决定骨架，主干有限修饰无限，长句是主干加扩展。"),
      c("五大句型", "SV / SVO / SVC / SVOO / SVOC。先判动词要什么，再搭骨架。", "She sings. / She sings a song. / She is happy."),
      c("语序决定意思", "英语靠语序表关系：The dog bit the man 与反序意思相反。中文靠语境，英文靠位置。"),
      c("练习：五大句型各造两句", "做法：每种句型造2句说自己的事并标成分。产出：10句。自查：动词与骨架匹配。"),
    ],
  },
  {
    title: "Unit 2 动词系统：时态语态情态",
    entries: [
      c("时态管时间", "主动掌握6种：一般现在/过去/将来、现在进行、现在完成、过去进行；其余认读。时态先问时间点与持续关系。"),
      c("语态管角度", "主动强调做事者，被动强调承受者：be+过去分词。报告与说明文被动高频。"),
      c("情态管态度", "can/could/may/might/must/should 表能力/可能/必须/建议，情态后接动词原形。"),
      c("练习：时态转换", "做法：取5句自己的话，改成过去与将来各一版。产出：10句。自查：时间状语同步改。"),
    ],
  },
  {
    title: "Unit 3 否定疑问与特殊结构",
    entries: [
      c("否定与疑问骨架", "be/情态直接加 not 与提前，实义动词借 do/does/did。疑问先定助动词再排语序。"),
      c("There be 存在句", "There is/are + 名词 + 地点，表示某处有某物；主谓一致看后面名词。", "There is a book on the desk."),
      c("形式主语 it", "It is + 形容词 + to do / that 从句，真主语后置，句子头轻脚重。", "It is hard to learn English well."),
      c("练习：疑问否定转换", "做法：5句肯定句各改否定与疑问。产出：10句。自查：助动词与动词形式正确。"),
    ],
  },
  {
    title: "Unit 4 句子扩展与修饰语序",
    entries: [
      c("修饰槽位 M", "时间/地点/方式/频率/原因/目的按槽位加信息，扩展不是堆砌。语序倾向：动词+对象+方式+地点+时间。"),
      c("名词扩展", "形容词前置、介词短语/定语从句后置扩展名词，先核心后修饰。"),
      c("练习：逐层扩展一句", "做法：母句逐层加方式/地点/时间/原因各一版。产出：5版句子。自查：语序自然。"),
    ],
  },
  {
    title: "Unit 5 三大从句与非谓语",
    entries: [
      c("三大从句判定", "看从句整体在主句中做什么：名词性（作主宾表）、定语（修饰名词）、状语（表时间原因条件等），不只看连接词。"),
      c("非谓语三式", "to do 表目的/将来，doing 表主动进行，done 表被动完成。非谓语是长句的压缩工具。"),
      c("练习：从句合并", "做法：把6组短句合并为含从句的长句。产出：6句。自查：连接词与逻辑匹配。"),
    ],
  },
  {
    title: "Unit 6 长句拆解与造句六步",
    entries: [
      c("长句拆解六步", "找主语→找核心谓语→定宾表→括修饰→还原代词→译主干再补修饰。拆解与造句是同一硬币两面。"),
      c("造句六步", "定主语→选动词骨架→补宾表→加修饰槽位→查时态一致→六问自查。"),
      c("练习：长句拆解3句", "做法：选3个长句标主干与修饰并翻译。产出：拆解标注。自查：主干独立成句。"),
    ],
  },
  {
    title: "Unit 7 中式表达专项",
    entries: [
      c("无生命主语", "英文爱用事作主语：The rain prevented us…/The data shows…。原因/条件/障碍/信息/事件/方法六类动词。"),
      c("有/让/把的英译重组", "中文有/让/把没有对应词，按意思重组：有→there be/have，让→let/make/allow，把→动词+宾语+补语。"),
      c("练习：中式句改写", "做法：写5句带「有/让/把」的中文并英译重组。产出：对照句。自查：不用逐词直译。"),
    ],
  },
  {
    title: "Unit 8 30项清单与六问自查",
    entries: [
      c("30项最小语法地图", "骨架7+动词9+扩展6+连接5+算法3。只保留没有它造不出句读不懂句的项目，虚拟语气等进阶再学。"),
      c("句法自查六问", "有主语吗/有谓语吗/动词要宾语吗/主谓一致吗/时态对吗/语序对吗。每次造句写作后过一遍。"),
      c("练习：六问查旧作", "做法：取旧作10句逐句六问并修正。产出：修正表。自查：错误归类计数。"),
    ],
  },
];

// ---------- 新建：听力课（第25、42章） ----------
const LISTENING_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 精听七步",
    entries: [
      c("精听流程", "听主旨→写出听到的词→对照文本标漏听→分析连读弱读→跟读模仿→脱稿再听→复述。精听解决连读/速度/只会看不会听。"),
      c("练习：精听一段", "做法：选1分钟材料走完精听流程。产出：漏听清单+复述录音。自查：脱稿能听懂八成。"),
      c("听写定位", "听写错处分三类：没听出音、听出不知义、知道但拼错。分类补练不盲目重听。"),
    ],
  },
  {
    title: "Unit 2 泛听与材料选择",
    entries: [
      c("泛听原则", "选大意能懂的材料大量听，不查词不停顿，练语感与耐力。精听泛听分工不混。"),
      c("听不懂六来源", "连读弱读/只会看不会听/速度/词块不熟/逐词翻译/材料过难。先诊断来源再选练法。"),
      c("练习：泛听30分钟", "做法：听适合材料30分钟，只记3个听懂的要点。产出：要点清单。自查：能说出大意。"),
    ],
  },
  {
    title: "Unit 3 影子跟读",
    entries: [
      c("影子跟读法", "落后原音半句同步跟读，模仿连读弱读与语调，把听与说连起来。先短片段循环再加长。"),
      c("练习：影子跟读30秒", "做法：30秒片段循环跟读5遍后录音对比。产出：对比录音。自查：连读处不卡顿。"),
      c("练习：跟读复述衔接", "做法：跟读一段后脱稿复述四格。产出：录音。自查：四格齐全。"),
    ],
  },
  {
    title: "Unit 4 连读弱读规律",
    entries: [
      c("连读四规律", "辅音+元音连读（read it）、元音+元音加滑音（go on）、辅音+辅音弱化、相同辅音合并。自己能发出的音耳朵才听得出。"),
      c("弱读规律", "功能词在句中弱读：to/of/and/can 多读弱式。听力抓实词重音，功能词靠语境补。"),
      c("练习：连读标注朗读", "做法：标一段文本的连读弱读处并朗读录音。产出：标注+录音。自查：与原音节奏接近。"),
    ],
  },
  {
    title: "Unit 5 发音训练与听力自测",
    entries: [
      c("发音为听力服务", "发音训练目标是听懂：音素对比、词重音、句重音与语调先行，不追求口音完美。"),
      c("练习：听力自测", "做法：听一段新材料，写主旨+5个细节。产出：答卷。自查：主旨正确、细节对三条以上。"),
    ],
  },
];

// ---------- 新建：纠错与错误日志课（第28、39章） ----------
const ERROR_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 纠错三层",
    entries: [
      c("A层影响理解", "句型/时态/语序等让对方听不懂的错优先修。"),
      c("B层影响自然", "搭配/介词/冠词等听得懂但不地道的错其次修。"),
      c("C层小错", "拼写/词形等小错最后修，不因小错打断表达。"),
      c("练习：错误分层", "做法：把最近10个错误按A/B/C分层。产出：分层表。自查：A层有修复计划。"),
    ],
  },
  {
    title: "Unit 2 错误日志系统",
    entries: [
      c("日志四要素", "原句/改后句/错误类型/复习日。应用答错自动汇入，每天推3条重做，先写后揭晓。"),
      c("重做节奏", "改对按1/3/7/14/30天推进走完划掉，改错回第1天。节奏固定不凭感觉。"),
      c("练习：今日错误重做", "做法：在我的页错误日志完成今日3条。产出：重做结果。自查：错的写清类型。"),
    ],
  },
  {
    title: "Unit 3 口语错误归因",
    entries: [
      c("口语错后纠", "口语先流利后准确：录音后回听标错，不边说边纠打断思路。"),
      c("练习：录音纠错", "做法：回听1分钟录音，标3处错并重说修正版。产出：修正录音。自查：同类错减少。"),
    ],
  },
  {
    title: "Unit 4 写作纠错例型",
    entries: [
      c("纠错案例读法", "每例看原句/改后/类型三件事，重点记类型规律不背句子。"),
      c("练习：自造纠错例", "做法：把自己的5个错误做成案例卡。产出：案例卡。自查：一周后重做全对。"),
    ],
  },
  {
    title: "Unit 5 错误复盘与防复发",
    entries: [
      c("高频错误专攻", "按类型计数自己的错误，每周专攻最高频一类，造句10句强化正确形式。"),
      c("练习：防复发造句", "做法：针对最高频错误类型造10句。产出：10句。自查：六问全过。"),
    ],
  },
];

// ---------- 新建：学习方法与复盘课（前言/使用说明/第6、29、35、40、44、45章、附录D） ----------
const METHOD_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 时间分配与输入输出比",
    entries: [
      c("每日模块分配", "复习先行、新词词块、阅读、听力、口语写作按比例分配；时间少按比例压缩并下调目标，不假装全做。"),
      c("输入输出比例", "输入是材料输出是转化：只输入不输出变哑巴英语，只输出没输入原地打转。每天两头都要有。"),
      c("练习：制定每日清单", "做法：按可用时间写模块分配表。产出：清单。自查：复习排在新学之前。"),
    ],
  },
  {
    title: "Unit 2 间隔复习与主动回忆",
    entries: [
      c("间隔复习原理", "遗忘先快后慢，赶在快忘时提取一次记忆最牢。应用四格评分自适应排期，原理相同。"),
      c("主动回忆", "合上书想出来才算数，看着眼熟不算。提取次数决定记忆强度。"),
      c("到期过载处理", "到期堆积时先复习减新词，红灯暂停新词只复习；负荷超预算一键对齐每日量。"),
      c("练习：主动回忆自测", "做法：遮住释义回忆20个已学词。产出：回忆率。自查：错的进生词本。"),
    ],
  },
  {
    title: "Unit 3 红黄绿与周复盘",
    entries: [
      c("红黄绿判定", "正确率≥85绿保持、70–84黄减新词30%、<70或连续3天未学红暂停新词。只看数字不凭感觉。"),
      c("周复盘八问", "有效天数/正确率/阅读量/听力量/口语次数/写作量/保持率/下周调整。应用周复盘自动填数字。"),
      c("练习：完成本周复盘", "做法：在我的页看周复盘并决定是否应用建议。产出：调整决定。自查：建议与灯色一致。"),
    ],
  },
  {
    title: "Unit 4 阶段路线与评估",
    entries: [
      c("三阶段路线", "建立核心系统→走向真实内容→真实英语与桥梁。每阶段有明确产出标准，不按日历硬赶。"),
      c("复习日概念", "每周留一天只复习不新增，机动补测。完成日期推算要计入复习日。"),
      c("阶段评估", "定期用诊断等值题测识别/主动/词块三数字，对照阶段标准定下一步。"),
      c("练习：阶段自评", "做法：记录识别/主动/已学三数字并写下一步。产出：自评卡。自查：目标可量化。"),
    ],
  },
  {
    title: "Unit 5 零基础预备与延长方案",
    entries: [
      c("零基础入口", "先拼读+生存词+基础词块再进主线，诊断低分推荐拼读解码+功能词先行。"),
      c("延长方案", "主线完成后按月延长：扩阅读听力输入、升口语写作产出、保持间隔复习不断线。"),
      c("练习：入口定位", "做法：做入口诊断并按推荐选课。产出：起始层+技能课。自查：主课与技能课分工清楚。"),
    ],
  },
  {
    title: "Unit 6 记忆遗忘与时间管理",
    entries: [
      c("记忆三形成", "接触→理解→提取，三次才成记忆。只接触不提取等于没学。"),
      c("最小版本底线", "忙时守最小版本（复习到期+少量新词），底线守住不断线，常态再恢复全量。"),
      c("练习：最小版本清单", "做法：写30分钟与10分钟两版最小清单。产出：清单。自查：忙日能直接执行。"),
    ],
  },
  {
    title: "Unit 7 每日清单与常见问题",
    entries: [
      c("每日任务清单用法", "早上看清单晚上打钩：复习/新学/阅读/听力/输出/纠错六项，清单是浓缩不是新内容。"),
      c("常见问题原则", "时间少下调目标、背了忘靠间隔提取、材料难降一级、口语卡先降时长。问题先归因再调整。"),
      c("练习：今日清单打钩", "做法：按六项清单执行并晚间打钩复盘。产出：打钩表。自查：未完成项写原因。"),
    ],
  },
];

// ---------- 新建：场景应用课（第34章场景结构跨技能任务链） ----------
const SCENE_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 生活场景任务链",
    entries: [
      c("场景五段结构", "问候→需求→澄清→确认→结束，所有生活场景共用骨架，换词块不换结构。"),
      c("练习：购物退换", "做法：编退换对话并写一句书面说明。产出：录音+句子。自查：原因与诉求说清。"),
      c("练习：看病描述", "做法：描述症状/时长/用药并确认医嘱。产出：录音。自查：关键信息齐全。"),
      c("练习：餐厅完整任务", "做法：订位→点餐→特殊要求→结账全流程说一遍。产出：录音。自查：五段齐全。"),
    ],
  },
  {
    title: "Unit 2 旅行场景任务链",
    entries: [
      c("练习：机场全流程", "做法：值机→安检问答→登机口变更确认。产出：录音。自查：时间地点数字准确。"),
      c("练习：酒店问题处理", "做法：入住后报修/换房/延迟退房各说一版。产出：录音。自查：礼貌请求句式正确。"),
      c("练习：问路与交通", "做法：问路+确认路线+购票三连。产出：录音。自查：方向与站名无误。"),
    ],
  },
  {
    title: "Unit 3 工作场景任务链",
    entries: [
      c("练习：会议发言", "做法：汇报进展/问题/下一步各两句。产出：录音。自查：结构先行有结论。"),
      c("练习：电话与留言", "做法：接听/转接/留言确认号码。产出：录音。自查：号码复述确认。"),
      c("练习：面试问答", "做法：自我介绍+经历+提问各1分钟。产出：录音。自查：例子支撑观点。"),
      c("练习：邮件跟进", "做法：会议后写跟进邮件确认决议与期限。产出：邮件。自查：目的与行动项明确。"),
    ],
  },
  {
    title: "Unit 4 学习与社交场景",
    entries: [
      c("练习：道歉与感谢", "做法：迟到道歉/受助感谢各两版（正式/随意）。产出：录音。自查：语域匹配。"),
      c("练习：课堂提问", "做法：没听懂请求重复/举例/确认理解。产出：录音。自查：提问句式准确。"),
      c("练习：社交闲聊", "做法：天气/周末/爱好三话题各聊1分钟。产出：录音。自查：能追问对方。"),
    ],
  },
];

export const BOOK_COURSES: BookCourseDef[] = [
  { name: "拼读解码课", coverColor: "teal", coverIcon: "audio", dailyAmount: 5, kind: "expand", units: PHONICS_EXTRA },
  { name: "构词法课", coverColor: "indigo", coverIcon: "puzzle", dailyAmount: 8, kind: "expand", units: WORDFORM_EXTRA },
  { name: "功能词课", coverColor: "blue", coverIcon: "shapes", dailyAmount: 6, kind: "expand", units: FUNCTION_EXTRA },
  { name: "口语话题课", coverColor: "green", coverIcon: "mic", dailyAmount: 5, kind: "expand", units: SPEAKING_EXTRA },
  { name: "阅读课", coverColor: "orange", coverIcon: "reading", dailyAmount: 5, kind: "expand", units: READING_EXTRA },
  { name: "写作课", coverColor: "pink", coverIcon: "pen", dailyAmount: 5, kind: "expand", units: WRITING_EXTRA },
  { name: "词汇系统课", coverColor: "purple", coverIcon: "layers", dailyAmount: 6, kind: "new", units: VOCAB_UNITS },
  { name: "词块句型课", coverColor: "teal", coverIcon: "blocks", dailyAmount: 6, kind: "new", units: CHUNK_UNITS },
  { name: "句法骨架课", coverColor: "indigo", coverIcon: "braces", dailyAmount: 5, kind: "new", units: SYNTAX_UNITS },
  { name: "听力课", coverColor: "blue", coverIcon: "headphones", dailyAmount: 5, kind: "new", units: LISTENING_UNITS },
  { name: "纠错与错误日志课", coverColor: "red", coverIcon: "notebook", dailyAmount: 5, kind: "new", units: ERROR_UNITS },
  { name: "学习方法与复盘课", coverColor: "green", coverIcon: "checklist", dailyAmount: 5, kind: "new", units: METHOD_UNITS },
  { name: "场景应用课", coverColor: "orange", coverIcon: "messages", dailyAmount: 5, kind: "new", units: SCENE_UNITS },
];

export interface BookImportResult {
  name: string;
  kind: string;
  courseId: string | null;
  batchId: string | null;
  units: number;
  report: {
    total: number; imported: number; matched: number;
    createdCustom: number; reusedCustom: number; skipped: number; units: number;
  } | null;
}

/**
 * 导入全书分类课程（幂等）：已有同名课只追加缺失单元（扩充），
 * 没有则新建；全部 sync、不设当前、不加入在学。匹配判定与导入
 * 预览同口径，本应匹配却查不到基座标题时降级建自定义，零跳过
 * （同课已有引用去重跳过除外）。
 */
export async function importBookCourses(
  ctx: Ctx,
): Promise<{ courses: BookImportResult[] }> {
  // 先确保六门基础预置课存在（幂等），扩充才有完整单元序列。
  await importPresetCourses(ctx);
  const db = ctx.db<typeof schema>();
  const { words, chunks, patterns } = await dataset();
  const baseTitles = new Set<string>([
    ...words.map((w) => w.word.toLowerCase()),
    ...chunks.map((ch) => ch.chunk.toLowerCase()),
    ...patterns.map((p) => p.pattern.toLowerCase()),
  ]);
  const results: BookImportResult[] = [];
  const tombstoned = await tombstonedCourseNames(ctx);
  for (const def of BOOK_COURSES) {
    if (tombstoned.has(def.name)) {
      results.push({ name: def.name, kind: def.kind, courseId: null, batchId: null, units: def.units.length, report: null });
      continue;
    }
    const decisions: ImportDecision[] = [];
    for (const unit of def.units) {
      for (const entry of unit.entries) {
        const matched = !entry.custom && baseTitles.has(entry.term.toLowerCase());
        if (matched) {
          decisions.push({
            term: entry.term,
            meaning: "",
            unitTitle: unit.title,
            action: "auto",
            note: entry.note,
          });
        } else {
          decisions.push({
            term: entry.term,
            meaning: entry.note,
            unitTitle: unit.title,
            action: "custom",
            exampleEn: entry.exampleEn ?? "",
          });
        }
      }
    }
    const existing = await db
      .select()
      .from(schema.courses)
      .where(eq(schema.courses.name, def.name));
    const existingId = existing[0]?.id;
    // 重建后的技能课（显式 skillChain）不再追加旧方法单元。
    if (existingId && existing[0]?.skillChain && ["reading", "listening", "speaking", "writing"].includes(existing[0].skillChain)) {
      results.push({ name: def.name, kind: def.kind, courseId: existingId, batchId: null, units: def.units.length, report: null });
      continue;
    }
    if (existingId) {
      const appended = await appendImportToCourse(ctx, existingId, decisions);
      results.push({
        name: def.name,
        kind: def.kind,
        courseId: existingId,
        batchId: appended.batchId,
        units: def.units.length,
        report: appended.report,
      });
    } else {
      const created = await importCommit(ctx, {
        name: def.name,
        coverColor: def.coverColor,
        coverIcon: def.coverIcon,
        dailyAmount: def.dailyAmount,
        mode: "sync",
        unitMode: "headings",
        unitSize: 20,
        decisions,
        setCurrent: false,
        active: false,
        courseType: "skill",
      });
      results.push({
        name: def.name,
        kind: def.kind,
        courseId: created.courseId,
        batchId: created.batchId,
        units: def.units.length,
        report: created.report,
      });
    }
  }
  return { courses: results };
}
