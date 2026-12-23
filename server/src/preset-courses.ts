// 预置课程包（2026-12-21）：六门任务型/引用型课程一次导入，每门独立
// 自定义课程。能精确匹配基座词块/句型/单词的条目走引用（进度全局一份，
// 说明进课内备注、释义显示基座内容）；规则/任务/框架条目建自定义词条
// （meaning = 说明全文，exampleEn 为示范句/例词）。全部 sync 按单元推进、
// 不设当前、不加入在学（不抢备考主课、不计负荷，想学再加），导入走
// import_batches 可整批撤销；幂等：已有同名课程跳过，不动现有进度。
// 写作课数据在 writing-course.ts（来源 your_files/写作课程数据.txt），
// 其余五门为原创策展：拼读解码/构词法/功能词/口语话题/阅读。
import type { Ctx } from "@hatch/space-sdk";
import { eq } from "drizzle-orm";
import { importCommit, type ImportDecision } from "./courses";
import { dataset } from "./dataset";
import * as schema from "./schema";
import { tombstonedCourseNames } from "./tombstones";
import {
WRITING_COURSE_NAME,
WRITING_UNITS,
type PresetEntry,
type PresetUnit,
} from "./writing-course";

/** 引用条目：term 写基座确切标题，note 为本课用法说明。 */
const m = (term: string, note: string): PresetEntry => ({ term, note });
/** 自定义条目：规则/任务/框架，note 为说明全文，exampleEn 为示范。 */
const c = (term: string, note: string, exampleEn?: string): PresetEntry => ({
  term,
  note,
  exampleEn,
  custom: true,
});

const PHONICS_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 元音组判型",
    entries: [
      c("闭音节短元音", "元音+辅音结尾（CVC）：a/e/i/o/u 读短音 /æ e ɪ ɑː ʌ/（hot 的 o 美式 /ɑː/，英式 /ɒ/）。", "cat, bed, sit, hot, cup"),
      c("开音节长元音", "元音结尾或辅音+元音：元音读字母音。", "me, go, hi, paper"),
      m("cake", "magic e：a_e 中 a 读 /eɪ/，e 不发音。"),
      c("ai / ay", "读 /eɪ/：ai 在词中，ay 在词尾。", "rain, day, wait, play"),
      m("rain", "ai 读 /eɪ/。"),
      c("ea / ee", "多读 /iː/；ea 少数读 /e/（head, bread）。", "sea, see, head, bread"),
      c("oa / ow", "oa 读 /oʊ/；ow 读 /oʊ/ 或 /aʊ/（now, how）。", "boat, low, now, how"),
      m("boat", "oa 读 /oʊ/。"),
      c("ou / ow", "ou 多读 /aʊ/，少数读 /ʌ/（touch, young）。", "out, house, touch, young"),
      c("oi / oy", "读 /ɔɪ/：oi 在词中，oy 在词尾。", "oil, boy, point, enjoy"),
      c("au / aw", "读 /ɔː/。", "autumn, law, because, draw"),
      c("er / ir / ur", "重读读 /ɝː/，非重读读 /ɚ/。", "her, bird, turn, teacher"),
      c("ar / or", "ar 读 /ɑːr/，or 读 /ɔːr/；w 后 or 读 /ɝː/（word, work）。", "car, for, word, work"),
    ],
  },
  {
    title: "Unit 2 辅音组与不发音字母",
    entries: [
      c("ch / sh / th", "ch 读 /tʃ/（school 中 /k/），sh 读 /ʃ/，th 读 /θ/ 或 /ð/。", "chair, school, ship, think, this"),
      c("ph / wh", "ph 读 /f/；wh 读 /w/，o 前读 /h/（who）。", "phone, what, who"),
      c("ck / ng / nk", "ck 读 /k/，ng 读 /ŋ/，nk 读 /ŋk/。", "back, sing, think"),
      c("不发音 k", "kn- 中 k 不发音。", "know, knee, knife"),
      m("know", "kn-：k 不发音，读 /noʊ/。"),
      c("不发音 w", "wr- 中 w 不发音。", "write, wrong, answer"),
      m("write", "wr-：w 不发音。"),
      c("不发音 b", "mb 结尾 b 不发音。", "climb, comb, thumb"),
      m("climb", "mb：b 不发音。"),
      c("不发音 t", "sten/stle 中 t 常不发音。", "listen, castle, often"),
      m("listen", "t 不发音：/ˈlɪsn/。"),
      c("不发音 h / l", "hour/honest 中 h 不发音；half/calm 中 l 不发音。", "hour, honest, half, calm"),
      m("hour", "h 不发音。"),
    ],
  },
  {
    title: "Unit 3 重音后缀",
    entries: [
      c("重音 -tion", "读 /ʃn/，重音在它前一个音节。", "education, station, information"),
      c("重音 -sion", "读 /ʒn/ 或 /ʃn/，重音在前一个音节。", "decision, television, discussion"),
      c("重音 -ic", "重音在 -ic 前一个音节。", "economic, scientific, fantastic"),
      c("重音 -ical", "重音在 -ical 前第二个音节。", "political, historical, practical"),
      c("重音 -ity", "重音在 -ity 前一个音节，常伴元音变化。", "activity, ability, university"),
      c("重音 -graphy", "重音在 -graphy 前一个音节。", "photography, geography, biography"),
      c("重音 -ology", "重音在 -ology 的 o 上。", "biology, technology, psychology"),
      c("重音 -ee / -eer", "重音在词尾。", "employee, engineer, volunteer"),
    ],
  },
  {
    title: "Unit 4 ough 九词",
    entries: [
      c("ough 九词总览", "同一拼写九种读法，逐词整记，不套规则。", "though, through, thought, tough, cough, enough, rough, bought, thorough"),
      m("though", "/ðoʊ/ 虽然。"),
      m("through", "/θruː/ 穿过。"),
      m("thought", "/θɔːt/ 想（过去式）/想法。"),
      m("tough", "/tʌf/ 坚韧的。"),
      m("cough", "/kɔːf/ 咳嗽。"),
      m("enough", "/ɪˈnʌf/ 足够。"),
      m("rough", "/rʌf/ 粗糙的。"),
      c("bought", "/bɔːt/ buy 的过去式，ough 读 /ɔːt/。", "I bought a book yesterday."),
      m("thorough", "/ˈθɜːroʊ/ 彻底的。"),
    ],
  },
  {
    title: "Unit 5 高频不规则词",
    entries: [
      c("said", "/sed/ say 的过去式，不读 /seɪd/。", "He said hello."),
      m("busy", "/ˈbɪzi/ u 读 /ɪ/。"),
      m("women", "/ˈwɪmɪn/ o 读 /ɪ/，与 woman /ˈwʊmən/ 对比。"),
      m("heart", "/hɑːrt/ ear 读 /ɑːr/。"),
      m("blood", "/blʌd/ oo 读 /ʌ/。"),
      m("island", "/ˈaɪlənd/ s 不发音。"),
      m("answer", "/ˈænsər/ w 不发音。"),
    ],
  },
  {
    title: "Unit 6 切分训练",
    entries: [
      c("切分三步法", "找元音组→按辅音切分→判开闭音节定元音，再拼读出声。", "com-pu-ter, im-por-tant"),
      c("伪词判型：闭音节", "读伪词 zab / mip / nust / fep，先判型再出声，短元音读准。", "zab, mip, nust, fep"),
      c("伪词判型：magic e", "读伪词 zake / mipe / nute，元音读字母音。", "zake, mipe, nute"),
      c("伪词判型：元音组合", "读伪词 taib / soat / foin，按组合音读。", "taib, soat, foin"),
      c("多音节切分练习", "切分并标重音后读出声核对：education / photography / important。", "education, photography, important"),
      c("限时解码10词", "找10个生词，限时3分钟切分判型朗读，卡住的记入错题归因。"),
    ],
  },
  {
    title: "Unit 7 错题归因",
    entries: [
      c("错题归因四类", "读错先归类：元音判型/不发音字母/重音位置/整词不规则，再针对练。"),
      c("元音误判复盘", "把本周元音读错的词按 ai/ea/oa/ou 分组，各读5遍。"),
      c("不发音字母复盘", "kn/wr/mb/sten 各找3词朗读。", "know, write, climb, listen"),
      c("重音错位复盘", "-tion/-ity/-graphy 词各5个，先标重音再读。"),
      c("每周解码自测", "伪词10个+生词10个朗读录音自查，错题回填归因四类。"),
    ],
  },
];

const WORDFORM_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 前缀",
    entries: [
      c("un-", "不/相反。", "unhappy, unable, unlock"),
      c("re-", "再/回。", "rewrite, return, review"),
      c("dis-", "不/分开。", "disagree, disappear, dislike"),
      c("pre-", "预先。", "preview, prepare, predict"),
      c("mis-", "错误。", "misunderstand, mistake, mislead"),
      c("over-", "过度/在上。", "overwork, overcook, overseas"),
      c("under-", "不足/在下。", "underestimate, underground, understand"),
      c("in- / im-", "不。", "incorrect, impossible, inactive"),
      c("non-", "非。", "nonstop, nonsense, nonfiction"),
      c("sub-", "下/次。", "subway, subtitle, submarine"),
      c("inter-", "之间。", "international, internet, interview"),
      c("trans-", "跨/转变。", "transport, translate, transform"),
      c("anti-", "反/抗。", "antibiotic, antisocial"),
      c("auto-", "自动。", "automatic, autopilot"),
    ],
  },
  {
    title: "Unit 2 后缀",
    entries: [
      c("-er", "做…的人/物。", "teacher, writer, computer"),
      c("-or", "做…的人。", "actor, doctor, visitor"),
      c("-tion", "动词变名词。", "education, information, decision"),
      c("-ness", "形容词变名词。", "happiness, kindness, darkness"),
      c("-ment", "动词变名词。", "development, agreement, movement"),
      c("-able", "能…的。", "comfortable, readable, available"),
      c("-ful", "充满…的。", "helpful, careful, useful"),
      c("-less", "无…的。", "careless, hopeless, useless"),
      c("-ly", "副词；少数形容词（friendly）。", "quickly, slowly, friendly"),
      c("-ity", "形容词变名词。", "activity, ability, reality"),
      c("-ize", "动词化。", "realize, organize, modernize"),
      c("-ist", "人/主义者。", "artist, scientist, tourist"),
      c("-ism", "主义/现象。", "tourism, criticism, realism"),
      c("-ous", "形容词。", "famous, dangerous, nervous"),
      c("-ive", "形容词。", "active, creative, expensive"),
      c("-ence", "名词。", "difference, experience, silence"),
    ],
  },
  {
    title: "Unit 3 易混词辨析",
    entries: [
      c("affect 与 effect", "affect 动词影响，effect 名词效果。", "The rain affected us. The effect was clear."),
      c("borrow 与 lend", "borrow 借入 from，lend 借出 to。", "I borrowed a book from him. He lent me a book."),
      c("say 与 tell", "say 说内容，tell 告诉某人。", "He said hello. He told me the news."),
      c("hear 与 listen to", "hear 听见（结果），listen to 听（动作）。", "I listened but heard nothing."),
      c("look / see / watch", "look 看向，see 看见，watch 观看动态。", "Look at me. I see a bird. We watch TV."),
      c("bring 与 take", "bring 带来（向说话人），take 带走。", "Bring me the book. Take it home."),
      c("come 与 go", "come 来（向说话人），go 去。", "Come here. Go there."),
      c("job 与 work", "job 可数工作岗位，work 不可数工作/劳动。", "I have a job. I have much work."),
      c("house 与 home", "house 房子建筑，home 家（情感/归属）。", "They bought a house. I am going home."),
      c("travel 与 trip", "travel 动词/泛指旅行，trip 一次行程。", "I love travel. We took a trip."),
      c("price 与 cost", "price 价格标签，cost 花费（动词/成本）。", "The price is high. It costs too much."),
      c("win 与 beat", "win 赢比赛/奖，beat 打败对手。", "We won the game. We beat them."),
      c("remember 与 remind", "remember 自己记得，remind 提醒别人。", "I remember it. Remind me tomorrow."),
      c("learn 与 study", "learn 学会（结果），study 学习（过程）。", "I study English to learn it well."),
      c("speak 与 talk", "speak 说语言/正式发言，talk 交谈。", "She speaks English. We talked for an hour."),
      c("beside 与 besides", "beside 在旁边，besides 此外。", "Sit beside me. Besides, it is late."),
      c("later 与 latter", "later 后来，latter 后者。", "See you later. The latter is better."),
      c("economic 与 economical", "economic 经济的（领域），economical 节省的。", "economic growth; an economical car"),
      c("historic 与 historical", "historic 有历史意义的，historical 历史上的。", "a historic day; a historical novel"),
      c("arrive / reach / get to", "arrive in/at，reach 直接跟地点，get to 口语。", "We arrived at school. We reached school. We got to school."),
    ],
  },
  {
    title: "Unit 4 连接词·顺序",
    entries: [
      m("first", "顺序：首先。"),
      m("then", "顺序：然后。"),
      m("next", "顺序：接下来。"),
      m("after that", "顺序：接着。"),
      m("finally", "顺序：最后。"),
      m("in the end", "顺序：最终。"),
      m("meanwhile", "同时：与此同时。"),
      m("at the same time", "同时。"),
    ],
  },
  {
    title: "Unit 5 连接词·因果",
    entries: [
      m("because", "原因：后跟句子。"),
      m("since", "原因：既然；也表自从。"),
      m("because of...", "原因：后跟名词。"),
      m("due to...", "原因：后跟名词，偏正式。"),
      m("therefore", "结果：副词，位置灵活。"),
      m("as a result", "结果：As a result,..."),
      m("so", "结果：口语常用。"),
      m("thus", "结果：偏正式。"),
      m("consequently", "结果：偏正式。"),
    ],
  },
  {
    title: "Unit 6 连接词·转折对比",
    entries: [
      m("but", "转折：最常用。"),
      m("however", "转折：副词，句首加逗号，不与 but 同用。"),
      m("yet", "转折：然而。"),
      m("nevertheless", "转折：尽管如此，偏正式。"),
      m("instead", "替代： instead of + 名词/doing。"),
      m("in contrast", "对比：In contrast,..."),
      m("on the other hand", "对比：与 on the one hand 成对。"),
      m("whereas", "对比：而，偏正式。"),
    ],
  },
  {
    title: "Unit 7 连接词·让步",
    entries: [
      m("although", "让步：后跟句子，不与 but 同用。"),
      m("even though...", "让步：语气强于 although。"),
      m("though", "让步：可放句尾。"),
      m("despite", "让步：后跟名词。"),
      m("in spite of...", "让步：后跟名词。"),
      m("even if...", "让步条件：即使。"),
      m("admittedly", "让步：诚然，承认一点再转折。"),
    ],
  },
  {
    title: "Unit 8 连接词·目的与条件",
    entries: [
      m("to", "目的：to + 动词原形。"),
      m("in order to...", "目的：后跟动词原形，偏正式。"),
      m("so that...", "目的：后跟句子。"),
      m("as long as...", "条件：只要。"),
      m("unless", "条件：除非。"),
      m("in case...", "条件：万一。"),
      m("if", "条件：如果。"),
      m("when", "时间/条件：当…时。"),
    ],
  },
  {
    title: "Unit 9 连接词·总结与递进",
    entries: [
      m("in conclusion", "总结：文章结尾用。"),
      m("to sum up", "总结。"),
      m("in short", "总结：简言之。"),
      m("overall", "总结：总的来说。"),
      m("in addition", "递进：In addition,..."),
      m("what's more", "递进：口语书面皆可。"),
      m("moreover", "递进：偏正式。"),
      m("furthermore", "递进：偏正式。"),
      m("for example", "举例：后跟完整句。"),
      m("such as...", "举例：后跟名词。"),
    ],
  },
];

const FUNCTION_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 be 系统",
    entries: [
      c("be 动词三形", "am/is/are 按主语选，过去式 was/were。", "I am, she is, they are; I was, they were"),
      c("be 否定与疑问", "be 后加 not；疑问把 be 提前，不用 do。", "She is not busy. Is she busy?"),
      c("There be 存在句", "There is + 单数，There are + 复数，就近原则。", "There is a book. There are two books."),
      c("be + 形容词", "系表结构：be 后接形容词，不接副词。", "I am happy. She is careful."),
      c("be going to", "计划/将要：be going to + 动词原形。", "I am going to study tonight."),
      c("be + doing 进行时", "正在：be + 动词-ing。", "She is reading now."),
      c("be + done 被动", "被…：be + 过去分词。", "The room is cleaned every day."),
    ],
  },
  {
    title: "Unit 2 have 系统",
    entries: [
      c("have / has", "第三人称单数用 has，其余 have。", "I have a car. She has a car."),
      c("have got", "口语有：have got = have。", "I have got a car."),
      c("have to", "不得不：have to + 原形；don't have to = 不必。", "I have to go. You don't have to come."),
      c("have done 现在完成", "have/has + 过去分词：经历/已完成且影响现在。", "I have finished my work."),
      c("have been doing", "一直正在：have been + doing。", "I have been learning English for a year."),
      c("have something done", "使役/遭遇：have + 宾语 + 过去分词。", "I had my hair cut."),
    ],
  },
  {
    title: "Unit 3 do 系统",
    entries: [
      c("do / does 疑问否定", "实义动词疑问否定借 do/does，后跟原形。", "Does she work here? She does not work here."),
      c("did 过去时", "did + 原形，过去式只标一次。", "Did she go yesterday?"),
      c("do 强调", "do + 原形表强调。", "I do like it."),
      c("do 与 make 搭配", "do homework/work，make a mistake/decision，整块记。", "do homework; make a decision"),
      c("do 代替动词", "避免重复：so does he。", "I like it, and so does he."),
    ],
  },
  {
    title: "Unit 4 情态动词",
    entries: [
      m("can", "能力/许可：can + 原形。"),
      m("could", "过去能力/委婉请求。"),
      m("may", "许可/可能。"),
      m("might", "可能（把握小于 may）。"),
      m("must", "必须；must not = 禁止。"),
      m("should", "应该/建议。"),
      m("will", "将要/意愿。"),
      m("would", "委婉/过去习惯：would like。"),
      m("had better do", "最好做：had better + 原形，带警告语气。"),
    ],
  },
  {
    title: "Unit 5 冠词",
    entries: [
      c("a / an", "第一次提到/泛指一个，元音音素前用 an。", "a book, an hour, a university"),
      c("the 特指", "双方都知道/第二次提到/独一无二用 the。", "I saw a dog. The dog was small."),
      c("零冠词", "泛指复数/不可数/学科球类不用冠词。", "I like music. He plays football."),
      c("固定搭配冠词", "in the morning, at night, by bus, go to school 整块记。", "in the morning; at night; by bus"),
      m("at night", "固定搭配：at night 不用 the。"),
      c("冠词自查练习", "写5句，逐个名词查 a/the/零冠词。"),
    ],
  },
  {
    title: "Unit 6 介词·时间地点",
    entries: [
      c("at / in / on 时间", "at 点钟，on 天/日期，in 月/年/季节。", "at 7, on Monday, in June"),
      c("at / in / on 地点", "at 点，in 里面/城市，on 表面。", "at the door, in Beijing, on the table"),
      c("by / until", "by 截止前完成，until 持续到。", "Finish by Friday. Wait until Friday."),
      c("for / since", "for + 时长，since + 起点。", "for two years, since 2024"),
      c("during / in", "during + 名词（期间），in + 时长（之后）。", "during the meeting, in two days"),
      m("in front of", "在…前面（外部）。"),
      m("next to", "紧挨着。"),
      m("between... and...", "在两者之间。"),
    ],
  },
  {
    title: "Unit 7 介词搭配整块",
    entries: [
      m("depend on", "依靠/取决于，整块记。"),
      m("be good at", "擅长：good at + 名词/doing。"),
      m("be interested in", "对…感兴趣：interested in + 名词/doing。"),
      m("be afraid of", "害怕：afraid of + 名词/doing。"),
      m("be proud of", "为…自豪。"),
      m("be similar to", "与…相似。"),
      m("be different from", "与…不同。"),
      m("look forward to", "期待：to 是介词，后跟 doing/名词。"),
      m("agree with", "同意某人/观点。"),
      m("listen to", "听：listen 后必须加 to 再跟对象。"),
      m("wait for", "等待。"),
      m("belong to", "属于。"),
      m("pay for", "为…付款。"),
      m("get married", "结婚：married to 某人。"),
    ],
  },
  {
    title: "Unit 8 代词与限定词",
    entries: [
      c("人称代词格", "主格 I/he，宾格 me/him，动词介词后用宾格。", "He helps me. I help him."),
      c("物主代词", "my/mine, your/yours：形容词性后跟名词，名词性单独用。", "This is my book. It is mine."),
      c("反身代词", "myself/yourself：主宾同人或强调。", "I did it myself."),
      c("some / any", "肯定句 some，疑问否定 any；请求建议用 some。", "I have some money. Do you have any?"),
      c("much / many", "much + 不可数，many + 可数复数。", "much time, many books"),
      c("few / little", "few/little 几乎没有，a few/a little 有一些。", "few friends, a little time"),
      c("each / every", "each 逐个，every 每个（整体）。", "each student, every day"),
      c("both / either / neither", "both 两者都，either 任一，neither 两者都不。", "Both are good. Neither is good."),
    ],
  },
];

const SPEAKING_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 生活话题",
    entries: [
      c("话题：自我介绍", "提纲：名字家乡→工作→爱好→一句目标。句型：I come from... / I work as... / In my free time... 练法：1分钟录音。"),
      c("话题：家庭", "提纲：成员→谁最亲近→一起做什么→感受。句型：There are... in my family. / We often... 练法：1分钟录音。"),
      c("话题：日常作息", "提纲：起床→工作学习→晚上→周末。句型：I usually... / After that... / In the evening... 练法：1分钟录音。"),
      c("话题：饮食健康", "提纲：观点→吃什么→例子→结论。句型：In my opinion... / For example... / So I... 练法：1分钟录音。"),
      c("话题：运动", "提纲：喜欢什么→多久一次→好处→计划。句型：I am good at... / It helps me... 练法：1分钟录音。"),
    ],
  },
  {
    title: "Unit 2 工作学习话题",
    entries: [
      c("话题：我的工作", "提纲：做什么→一天流程→难点→收获。句型：I am responsible for... / The hardest part is... 练法：1分钟录音。"),
      c("话题：学习英语", "提纲：为什么学→怎么学→困难→目标。句型：I learn English because... / Every day I... 练法：1分钟录音。"),
      c("话题：科技产品", "提纲：常用产品→好处→问题→看法。句型：It is useful because... / However... 练法：1分钟录音。"),
      c("话题：城市生活", "提纲：住哪→方便之处→问题→愿望。句型：Living in... is... / On the other hand... 练法：1分钟录音。"),
      c("话题：交通出行", "提纲：常用方式→优缺点→一次经历→选择。句型：I usually go by... / It takes me... 练法：1分钟录音。"),
    ],
  },
  {
    title: "Unit 3 社会话题",
    entries: [
      c("话题：环境保护", "提纲：问题→原因→我能做什么→呼吁。句型：The problem is that... / We should... 练法：1分钟录音。"),
      c("话题：教育", "提纲：观点→理由→例子→结论。句型：Education is important because... 练法：1分钟录音。"),
      c("话题：社交媒体", "提纲：好处→坏处→我的用法→结论。句型：On the one hand... on the other hand... 练法：1分钟录音。"),
      c("话题：金钱消费", "提纲：消费习惯→存钱看法→例子→结论。句型：I spend money on... / I think that... 练法：1分钟录音。"),
      c("话题：旅行", "提纲：去过哪→难忘瞬间→学到什么→下次计划。句型：Last year I went to... / I will never forget... 练法：1分钟录音。"),
    ],
  },
  {
    title: "Unit 4 观点话题",
    entries: [
      c("话题：成功", "提纲：定义→例子→关键品质→结论。句型：Success means... / What matters is... 练法：1分钟录音。"),
      c("话题：幸福", "提纲：定义→来源→例子→结论。句型：Happiness comes from... / For example... 练法：1分钟录音。"),
      c("话题：改变", "提纲：想改什么→为什么→怎么做→预期。句型：I want to change... / In order to... 练法：1分钟录音。"),
      c("话题：未来计划", "提纲：短期→长期→步骤→信心。句型：I am going to... / In five years... 练法：1分钟录音。"),
      c("话题：难忘经历", "提纲：何时何地→发生了什么→感受→收获。句型：One day... / In the end... / I learned that... 练法：1分钟录音。"),
    ],
  },
  {
    title: "Unit 5 场景口语",
    entries: [
      c("场景：点餐", "目标：点菜+忌口+结账。句型：I would like... / Could I have...? / The bill, please. 练法：1分钟录音自问自答。"),
      c("场景：问路", "目标：问地点+确认路线。句型：Excuse me, how can I get to...? / Is it far? 练法：1分钟录音自问自答。"),
      c("场景：购物退换", "目标：试穿+尺码+退换。句型：Can I try it on? / It is too big. / Can I return it? 练法：1分钟录音自问自答。"),
      c("场景：看病", "目标：描述症状+时长+用药。句型：I have a headache. / It started yesterday. 练法：1分钟录音自问自答。"),
      c("场景：酒店入住", "目标：预订确认+需求。句型：I have a reservation. / Could I have a quiet room? 练法：1分钟录音自问自答。"),
      c("场景：机场出行", "目标：值机+登机口+延误询问。句型：Where is the gate for...? / Is the flight on time? 练法：1分钟录音自问自答。"),
      c("场景：电话留言", "目标：自报家门+留言+回电。句型：This is... speaking. / Please tell him to call me back. 练法：1分钟录音。"),
      c("场景：会议发言", "目标：观点+理由+建议。句型：In my opinion... / I suggest that we... 练法：1分钟录音。"),
      c("场景：面试", "目标：自我介绍+优势+提问。句型：I have experience in... / I am good at... 练法：1分钟录音。"),
      c("场景：道歉与感谢", "目标：道歉说明+补救/致谢。句型：I am sorry for... / Thank you for your help. 练法：1分钟录音。"),
    ],
  },
];

const READING_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 精读流程",
    entries: [
      c("精读五步", "限时通读→逐句精读→生词回收→复述四格→隔天重读。用知识段「短文」精读模式练。"),
      c("限时第一遍", "不查词通读，标出不懂处，先抓大意再回头。"),
      c("逐句精读", "逐句拆主干、查生词、朗读一遍，难句抄入错误日志。"),
      c("生词处理顺序", "先猜→再查→进生词本；不影响大意的词跳过。短文点词可直接进生词本。"),
      c("精读复盘", "读完写3句：讲什么/学到什么/哪个词组要用。"),
    ],
  },
  {
    title: "Unit 2 复述四格",
    entries: [
      c("四格填法", "主题/关键信息3条/例子/结论，先填格再成段。短文精读模式有四格输入。"),
      c("主题句复述", "只用一句说清全文主题，不看原文。"),
      c("关键词复述", "只看四格关键词，串成一段话。"),
      c("脱稿复述", "合上原文，1分钟复述，录音回听。"),
      c("语音复述", "用短文复述语音转文字，检查漏了哪格。"),
    ],
  },
  {
    title: "Unit 3 泛读抓主旨",
    entries: [
      c("泛读目标", "求大意不求全懂：认识率70–90%的材料最合适。短文按覆盖率推荐，选推荐篇泛读。"),
      c("标题首尾段", "先读标题、首段、尾段，预测主旨再验证。"),
      c("主旨题做法", "选项先排除细节项与扩大范围项，再选概括项。短文泛读模式有主旨一问。"),
      c("细节定位", "题干关键词回原文定位，答案在定位句前后一句。"),
      c("泛读速度", "计时读一篇，记录词/分钟；不回读、不逐词翻译。"),
    ],
  },
  {
    title: "Unit 4 猜词策略",
    entries: [
      c("上下文猜词", "看前后句逻辑：转折/因果/举例信号决定词义方向。"),
      c("构词猜词", "拆前缀后缀词根：un-/-less/-tion 先定性再定意。配合构词法课。"),
      c("词性判断", "先判词性（名词/动词/形容词），再猜意思，排除一半选项。"),
      c("例证信号词", "for example/such as 后是例子，例子反推生词义。"),
      c("猜后验证", "把猜的词义代回原句，通顺才算猜对；查词验证后进生词本。"),
    ],
  },
  {
    title: "Unit 5 长句拆解",
    entries: [
      c("找主干", "先找主语+谓语+宾语，其余先括起来。"),
      c("去修饰", "划掉介词短语、定语从句、插入语，剩骨架再读。"),
      c("从句分层", "that/which/who/because 引导的分层标号，逐层还原。"),
      c("指代还原", "it/they/this 指谁，回前文找先行词再理解。"),
      c("长句复述", "拆完用自己的话复述长句，写进造句步。"),
    ],
  },
  {
    title: "Unit 6 与短文互练",
    entries: [
      c("短文精读任务", "知识段「短文」选推荐篇精读：逐句朗读+点词+复述四格，一篇一练。"),
      c("短文泛读任务", "选挑战级短文泛读：限时读完做主旨题，不查词。"),
      c("短文生词回收", "精读点过的生词进生词本后，在本课/备考课队列里抽查回收。"),
      c("阅读周计划", "每周精读2篇+泛读3篇，周复盘看阅读分钟与篇数。"),
    ],
  },
];

export interface PresetCourseDef {
  name: string;
  coverColor: string;
  coverIcon: string;
  dailyAmount: number;
  units: PresetUnit[];
}

export const PRESET_COURSES: PresetCourseDef[] = [
  {
    name: WRITING_COURSE_NAME,
    coverColor: "pink",
    coverIcon: "pen",
    dailyAmount: 5,
    units: WRITING_UNITS,
  },
  {
    name: "拼读解码课",
    coverColor: "teal",
    coverIcon: "audio",
    dailyAmount: 5,
    units: PHONICS_UNITS,
  },
  {
    name: "构词法课",
    coverColor: "indigo",
    coverIcon: "puzzle",
    dailyAmount: 8,
    units: WORDFORM_UNITS,
  },
  {
    name: "功能词课",
    coverColor: "blue",
    coverIcon: "shapes",
    dailyAmount: 6,
    units: FUNCTION_UNITS,
  },
  {
    name: "口语话题课",
    coverColor: "green",
    coverIcon: "mic",
    dailyAmount: 5,
    units: SPEAKING_UNITS,
  },
  {
    name: "阅读课",
    coverColor: "orange",
    coverIcon: "reading",
    dailyAmount: 5,
    units: READING_UNITS,
  },
];

export interface PresetImportResult {
  name: string;
  already: boolean;
  courseId: string | null;
  batchId: string | null;
  units: number;
  report: {
    total: number;
    imported: number;
    matched: number;
    createdCustom: number;
    reusedCustom: number;
    skipped: number;
    units: number;
  } | null;
}

/**
 * 导入六门预置课程（幂等）：已有同名课程逐门跳过，不重复建课、不动
 * 现有进度与当前课程设置。匹配判定与导入预览同口径（标题精确匹配
 * 基座单词/词块/句型）；本应匹配却查不到基座标题时降级建自定义词条，
 * 保证条目一条不丢、零跳过。
 */
export async function importPresetCourses(
  ctx: Ctx,
): Promise<{ courses: PresetImportResult[] }> {
  const db = ctx.db<typeof schema>();
  const { words, chunks, patterns } = await dataset();
  const baseTitles = new Set<string>([
    ...words.map((w) => w.word.toLowerCase()),
    ...chunks.map((ch) => ch.chunk.toLowerCase()),
    ...patterns.map((p) => p.pattern.toLowerCase()),
  ]);
  const results: PresetImportResult[] = [];
  const tombstoned = await tombstonedCourseNames(ctx);
  for (const def of PRESET_COURSES) {
    if (tombstoned.has(def.name)) {
      results.push({ name: def.name, already: true, courseId: null, batchId: null, units: def.units.length, report: null });
      continue;
    }
    const existing = await db
      .select({ id: schema.courses.id })
      .from(schema.courses)
      .where(eq(schema.courses.name, def.name));
    if (existing.length > 0) {
      results.push({
        name: def.name,
        already: true,
        courseId: existing[0]?.id ?? null,
        batchId: null,
        units: def.units.length,
        report: null,
      });
      continue;
    }
    const decisions: ImportDecision[] = [];
    for (const unit of def.units) {
      for (const entry of unit.entries) {
        const matched =
          !entry.custom && baseTitles.has(entry.term.toLowerCase());
        if (matched) {
          decisions.push({
            term: entry.term,
            // 释义显示基座内容，说明只进课内备注，不做释义覆盖。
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
    const result = await importCommit(ctx, {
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
      already: false,
      courseId: result.courseId,
      batchId: result.batchId,
      units: def.units.length,
      report: result.report,
    });
  }
  return { courses: results };
}
