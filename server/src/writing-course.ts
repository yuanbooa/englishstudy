// 写作课预置课程数据（2026-12-21）：来源 workspace/your_files/写作课程数据.txt
// （8 单元 74 条，词块句型带用法说明，段落/邮件/观点/纠错/输出为任务型条目）。
// 导入为一门自定义课程「写作课」：能精确匹配基座词块/句型/单词的走引用
// （进度全局一份，说明放课内备注 note，释义显示基座内容）；未匹配的框架
// 句型与任务/纠错条目建自定义词条（meaning = 说明全文，exampleEn 从说明
// 中拆出的英文例句）。sync 按单元推进、每日 5 条、不设当前、不加入在学，
// 不抢备考主课、不计负荷；导入走 import_batches，可整批撤销。

export interface PresetEntry {
  /** 条目标题。匹配条目写基座确切标题（如 because of... / In my opinion...），
   *  导入时按标题精确匹配引用；custom 条目即自定义词条标题。 */
  term: string;
  /** 用法说明：匹配条目进课内备注，自定义条目进释义全文。 */
  note: string;
  /** 自定义条目的英文例句（从说明拆出或按说明补的示范句）。 */
  exampleEn?: string;
  /** 强制建自定义词条：任务/纠错条目即使撞上基座单词（如 PEEL 撞 peel、
   *  say 与 tell 撞 say）也不引用，任务本身才是学习对象。 */
  custom?: boolean;
}

export interface PresetUnit {
  title: string;
  entries: PresetEntry[];
}

export const WRITING_COURSE_NAME = "写作课";

export const WRITING_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 句子骨架：先写对一句",
    entries: [
      { term: "I think that...", note: "观点句：I think that + 完整句" },
      {
        term: "It is important to...",
        note: "形式主语：It is + adj + to do",
        exampleEn: "It is important to write a little every day.",
        custom: true,
      },
      {
        term: "There is / There are...",
        note: "存在句：There be + 名词",
        exampleEn: "There is a problem with the app. There are three reasons.",
        custom: true,
      },
      {
        term: "The problem is that...",
        note: "点题句：The problem/reason/point is that...",
        exampleEn: "The problem is that I have no time to practice.",
        custom: true,
      },
      { term: "what matters is...", note: "强调句：What matters/I mean is..." },
      { term: "That's why...", note: "结果句：That's why + 结果" },
      {
        term: "If I were you, I would...",
        note: "建议句：If I were you 固定式",
        exampleEn: "If I were you, I would start with five sentences a day.",
        custom: true,
      },
      {
        term: "the more ... the more ...",
        note: "递进比较：The more..., the more...，两边都用比较级",
      },
      { term: "because of...", note: "后跟名词：Because of the rain,..." },
      { term: "although", note: "后跟句子，不与 but 同用" },
      { term: "despite", note: "后跟名词：Despite the rain,..." },
      { term: "however", note: "副词，句首加逗号，不与 but 同用" },
      { term: "in addition", note: "递进：In addition,..." },
      { term: "for example", note: "举例：后跟完整句" },
      { term: "in conclusion", note: "总结：文章结尾用" },
    ],
  },
  {
    title: "Unit 2 连接逻辑：把句子组织起来",
    entries: [
      { term: "first of all", note: "顺序：开头" },
      { term: "after that", note: "顺序：接着" },
      { term: "in the end", note: "顺序：最后" },
      { term: "as a result", note: "结果：As a result,..." },
      { term: "therefore", note: "结果：副词，位置灵活" },
      { term: "on the other hand", note: "转折：与 on the one hand 成对" },
      { term: "in contrast", note: "对比：In contrast,..." },
      { term: "even though...", note: "让步：后跟句子" },
      { term: "as long as...", note: "条件：只要" },
      { term: "in case...", note: "条件：万一" },
      { term: "in order to...", note: "目的：后跟动词原形" },
      { term: "so that...", note: "目的：后跟句子" },
      { term: "in other words", note: "换言之" },
      { term: "to sum up", note: "总结" },
      { term: "what's more", note: "递进：口语书面皆可" },
    ],
  },
  {
    title: "Unit 3 PEEL 段落：观点有骨架",
    entries: [
      {
        term: "PEEL 段落法",
        note: "Point观点→Evidence证据→Explanation解释→Link收束，一段只讲一个观点。",
        exampleEn:
          "Learning English is useful. For example, it helps me read emails at work. This helps me do my job better. So I will keep practicing.",
        custom: true,
      },
      {
        term: "主题句练习",
        note: "段首一句概括全段，后文每句都为它服务。写完检查：删掉主题句，段落还知道讲什么吗？",
        custom: true,
      },
      {
        term: "证据句练习",
        note: "用 For example / such as 给观点配一个具体例子，例子要具体到人、事、数字。",
        exampleEn: "For example, I write five sentences every morning.",
        custom: true,
      },
      {
        term: "解释句练习",
        note: "例子之后写 This means / This helps / This shows，说明例子为什么能证明观点。",
        exampleEn: "This helps me remember new words.",
        custom: true,
      },
      {
        term: "收束句练习",
        note: "段尾用 So / In short 回扣主题句，不引入新观点。",
        exampleEn: "So I will keep practicing every day.",
        custom: true,
      },
      {
        term: "三段式短文",
        note: "开头点题→中间 PEEL 两段→结尾总结，150词。逻辑词控制在5个左右，不堆砌。",
        custom: true,
      },
    ],
  },
  {
    title: "Unit 4 邮件写作：目的先行",
    entries: [
      {
        term: "I am writing to...",
        note: "邮件目的句：I am writing to ask/report/confirm...",
        exampleEn: "I am writing to ask about the meeting.",
        custom: true,
      },
      { term: "Could you please...?", note: "礼貌请求：Could you please tell me...?" },
      {
        term: "Please let me know",
        note: "请告知：Please let me know if...",
        exampleEn: "Please let me know if you can come.",
        custom: true,
      },
      {
        term: "I am looking forward to",
        note: "期待：look forward to + doing/名词",
        exampleEn: "I am looking forward to seeing you.",
        custom: true,
      },
      { term: "Thank you for...", note: "致谢收尾：Thank you for your help" },
      { term: "Best regards", note: "邮件落款", custom: true },
      {
        term: "邮件结构",
        note: "主题行写清事由→问候→目的→内容→请求→致谢落款。主题不要写 Hello，要写 Meeting on Friday。",
        exampleEn: "Meeting on Friday",
        custom: true,
      },
      {
        term: "确认邮件",
        note: "确认时间地点，请对方回复确认。",
        exampleEn: "I am writing to confirm our meeting on Friday at 10 a.m.",
        custom: true,
      },
      {
        term: "请假邮件",
        note: "说明原因+时长+工作安排+致谢，四句成篇。",
        custom: true,
      },
    ],
  },
  {
    title: "Unit 5 观点文：说清立场",
    entries: [
      { term: "In my opinion...", note: "观点：In my opinion,..." },
      { term: "From my point of view...", note: "观点：正式版" },
      { term: "It seems to me that...", note: "观点：委婉版" },
      { term: "I believe that...", note: "观点：坚定版" },
      {
        term: "on the one hand... on the other hand",
        note: "一方面：与 on the other hand 成对",
      },
      {
        term: "观点文结构",
        note: "立场一句→理由一+例子→理由二+例子→让步一句→结论。200词，逻辑词5个。",
        custom: true,
      },
      {
        term: "让步句练习",
        note: "Although / Even though 承认对方一点，再用主句坚持立场。注意不与 but 同用。",
        exampleEn: "Although it is hard, I will keep learning.",
        custom: true,
      },
      {
        term: "举例论证",
        note: "每个理由配一个生活或工作例子，例子后加解释句，不只罗列。",
        custom: true,
      },
    ],
  },
  {
    title: "Unit 6 问题描述与摘要：说清事情",
    entries: [
      {
        term: "I am writing to report...",
        note: "报告问题：I am writing to report a problem with...",
        exampleEn: "I am writing to report a problem with the app.",
        custom: true,
      },
      {
        term: "When I open the app, it stops",
        note: "问题描述句式：When I do X, Y happens",
        exampleEn: "When I open the app, it stops.",
        custom: true,
      },
      {
        term: "I tried to..., but...",
        note: "已尝试：I tried to restart it, but the problem is still there",
        exampleEn: "I tried to restart it, but the problem is still there.",
        custom: true,
      },
      {
        term: "问题描述结构",
        note: "问题→影响→已尝试的方法→请求帮助，四段各一句到两句。",
        custom: true,
      },
      {
        term: "摘要四格",
        note: "主题/关键信息3条/例子/结论，先填四格再写成段，不逐句翻译原文。",
        custom: true,
      },
      {
        term: "会议纪要",
        note: "谁决定了什么、谁负责、截止何时，三要素齐全，动词用过去时。",
        custom: true,
      },
    ],
  },
  {
    title: "Unit 7 高频纠错：写对细节",
    entries: [
      {
        term: "主谓一致",
        note: "People are（复数）；She works（三单加s）。写完逐句查主语与动词。",
        exampleEn: "People are busy. She works hard.",
        custom: true,
      },
      {
        term: "时态一致",
        note: "yesterday 用过去时；助动词后动词原形：Did she go? 不是 went。",
        exampleEn: "Did she go yesterday?",
        custom: true,
      },
      {
        term: "状态动词",
        note: "know/believe/need/understand 不用进行时",
        exampleEn: "I understand you.",
        custom: true,
      },
      {
        term: "搭配固定",
        note: "good at / married to / look forward to doing / enjoy doing / be worth doing，整块记。",
        exampleEn: "I am good at writing. It is worth doing.",
        custom: true,
      },
      {
        term: "say 与 tell",
        note: "say 说内容，tell 告诉某人",
        exampleEn: "He told me the news.",
        custom: true,
      },
      {
        term: "borrow 与 lend",
        note: "borrow 借入 from，lend 借出 to，方向相反。",
        exampleEn: "I borrowed a book from him. He lent me a book.",
        custom: true,
      },
      {
        term: "cost、spend 与 take",
        note: "物作主语 cost，人作主语 spend，时间用 It takes...",
        exampleEn: "It takes me ten minutes.",
        custom: true,
      },
      {
        term: "冠词 a the",
        note: "第一次提到 a，第二次 the；泛指复数不用冠词。",
        exampleEn: "I saw a dog. The dog was small.",
        custom: true,
      },
    ],
  },
  {
    title: "Unit 8 输出爬坡：从5句到300词",
    entries: [
      {
        term: "每日5句",
        note: "用今天学的词块句型写5句自己的事，句子完整、主谓一致、时态正确。",
        custom: true,
      },
      {
        term: "80词段落",
        note: "一个 PEEL 段落80词，主题句+证据+解释+收束。",
        custom: true,
      },
      {
        term: "150词短文",
        note: "三段式150词，逻辑词不少于5个，写完用六问自查。",
        custom: true,
      },
      {
        term: "200词观点文",
        note: "立场+两理由+让步+结论，旧作重写一遍再交。",
        custom: true,
      },
      {
        term: "300词综合",
        note: "自选主题300词：邮件/观点/问题描述任选，结构完整，改3处以内错误。",
        custom: true,
      },
      {
        term: "旧作重写",
        note: "把上周短文用本周新词块句型改一遍，至少改3处，对比前后。",
        custom: true,
      },
      {
        term: "六问自查",
        note: "有主语吗？有谓语吗？动词要宾语吗？主谓一致吗？时间与动词一致吗？语序合习惯吗？",
        custom: true,
      },
    ],
  },
];
