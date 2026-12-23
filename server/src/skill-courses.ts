// 技能课重做（2026-12-21）：用户删掉旧技能课内容后，按能力阶梯 ×
// 材料任务重新策展。只留阅读/听力/口语/写作四门，每条都是真材料/
// 真任务（结构化 payload + 显式 skill_chain/task_type），纯方法条目
// 不进队列——方法只作流程步骤提示（四/五步不变）。
// 重建走显式动作 rebuildSkillCourses：先备份快照、清四门墓碑、出
// 对账报告；自动导入/重构不调用本文件，已删课程默认不复活。
import type { Ctx } from "@hatch/space-sdk";
import { asc, eq } from "drizzle-orm";
import { ARTICLES } from "./articles";
import { collectBackup } from "./backup";
import { contentHash } from "./typed-import";
import { clearCourseTombstones } from "./tombstones";
import * as schema from "./schema";

export type SkillCourseChain = "reading" | "listening" | "speaking" | "writing";

export interface SkillCourseItemDef {
  id: string;
  title: string;
  meaning: string;
  exampleEn: string;
  itemType: "task" | "passage";
  taskType: SkillCourseChain | "passage";
  payload: Record<string, unknown>;
}

export interface SkillCourseDef {
  name: string;
  chain: SkillCourseChain;
  coverColor: string;
  coverIcon: string;
  dailyAmount: number;
  units: { title: string; items: SkillCourseItemDef[] }[];
}

const READING_FOCUS = ["主旨定位", "细节定位", "指代追踪", "段落逻辑", "猜词回收", "复述压缩"];
const LISTENING_FOCUS = ["盲听主旨", "关键词听写", "连读弱读", "影子跟读", "脱稿复述", "漏听归因"];

function readingDef(): SkillCourseDef {
  const byLevel = (level: string) => ARTICLES.filter((a) => a.level === level);
  const unit = (title: string, level: string, offset: number) => ({
    title,
    items: byLevel(level).map((a, i): SkillCourseItemDef => {
      const focus = READING_FOCUS[(i + offset) % READING_FOCUS.length] ?? "主旨定位";
      return {
        id: `passage-article-${a.id}`,
        title: `${a.title} · ${a.titleZh}`,
        meaning: `${a.level} · ${a.topic} · 焦点：${focus}`,
        exampleEn: a.sentences[0]?.[0] ?? "",
        itemType: "passage",
        taskType: "passage",
        payload: {
          chain: "reading",
          articleId: a.id,
          title: a.title,
          titleZh: a.titleZh,
          level: a.level,
          topic: a.topic,
          focus,
          sentences: a.sentences.map(([en, zh]) => ({ en, zh })),
          gist: { question: a.gist.question, options: a.gist.options, answerIndex: a.gist.answer },
          retellSlots: ["主题", "关键细节", "转折或例子", "我的感受"],
        },
      };
    }),
  });
  return {
    name: "阅读课", chain: "reading", coverColor: "orange", coverIcon: "reading", dailyAmount: 2,
    units: [
      unit("Unit 1 入门短文·精读焦点", "入门", 0),
      unit("Unit 2 进阶短文·泛读焦点", "进阶", 2),
      unit("Unit 3 挑战短文·篇章焦点", "挑战", 4),
    ],
  };
}

function listeningDef(): SkillCourseDef {
  const byLevel = (level: string) => ARTICLES.filter((a) => a.level === level);
  const unit = (title: string, level: string, offset: number, take: number) => ({
    title,
    items: byLevel(level).map((a, i): SkillCourseItemDef => {
      const focus = LISTENING_FOCUS[(i + offset) % LISTENING_FOCUS.length] ?? "盲听主旨";
      const script = a.sentences.slice(0, take).map(([en, zh]) => ({ en, zh }));
      return {
        id: `skill-listening-${a.id}`,
        title: `听力材料 · ${a.titleZh}`,
        meaning: `${a.level} · ${a.topic} · 焦点：${focus}（TTS 朗读脚本）`,
        exampleEn: script[0]?.en ?? "",
        itemType: "task",
        taskType: "listening",
        payload: {
          chain: "listening",
          articleId: a.id,
          title: a.title,
          titleZh: a.titleZh,
          level: a.level,
          topic: a.topic,
          focus,
          sentences: script,
          script: script.map((s) => s.en),
          gist: { question: a.gist.question, options: a.gist.options, answerIndex: a.gist.answer },
        },
      };
    }),
  });
  return {
    name: "听力课", chain: "listening", coverColor: "blue", coverIcon: "headphones", dailyAmount: 2,
    units: [
      unit("Unit 1 精听·入门脚本", "入门", 0, 6),
      unit("Unit 2 连读影子·进阶脚本", "进阶", 2, 8),
      unit("Unit 3 泛听复述·挑战脚本", "挑战", 4, 10),
    ],
  };
}

interface SpeakingCard {
  title: string; prompt: string; outline: string[]; chunks: string[];
  seconds: number; scenePrompts?: string[];
}

const SPEAKING_UNITS: { title: string; cards: SpeakingCard[] }[] = [
  {
    title: "Unit 1 爬坡·30秒说清",
    cards: [
      { title: "话题：自我介绍", prompt: "Introduce yourself in 30 seconds.", outline: ["名字家乡", "工作学习", "爱好", "一句目标"], chunks: ["I come from…", "I work as…", "In my free time…", "My goal is…"], seconds: 30 },
      { title: "话题：我的日常", prompt: "Talk about your daily routine.", outline: ["起床", "工作学习", "晚上", "周末"], chunks: ["I usually…", "After that…", "In the evening…", "On weekends…"], seconds: 30 },
      { title: "话题：我的家乡", prompt: "Describe your hometown.", outline: ["在哪", "什么样", "喜欢之处", "变化"], chunks: ["My hometown is…", "It is famous for…", "What I like most is…"], seconds: 45 },
      { title: "话题：一次旅行", prompt: "Talk about a trip you remember.", outline: ["去过哪", "难忘瞬间", "学到什么", "下次计划"], chunks: ["Last year I went to…", "I will never forget…", "Next time I want to…"], seconds: 45 },
      { title: "话题：健康习惯", prompt: "How do you stay healthy?", outline: ["观点", "吃什么", "运动例子", "结论"], chunks: ["In my opinion…", "For example…", "So I try to…"], seconds: 45 },
      { title: "话题：学习英语", prompt: "Why and how do you learn English?", outline: ["为什么学", "怎么学", "困难", "目标"], chunks: ["I learn English because…", "Every day I…", "The hardest part is…"], seconds: 45 },
    ],
  },
  {
    title: "Unit 2 观点·1分钟说清",
    cards: [
      { title: "话题：手机利弊", prompt: "Are phones good or bad for us?", outline: ["立场", "好处例子", "坏处让步", "结论"], chunks: ["On the one hand…", "On the other hand…", "Overall, I think…"], seconds: 60 },
      { title: "话题：远程工作", prompt: "Would you like to work from home?", outline: ["立场", "理由", "例子", "结论"], chunks: ["I would prefer… because…", "For instance…", "That is why…"], seconds: 60 },
      { title: "话题：城市生活", prompt: "Is city life better than country life?", outline: ["立场", "方便", "问题", "愿望"], chunks: ["Living in… is…", "However…", "I hope…"], seconds: 60 },
      { title: "话题：读书的价值", prompt: "Why is reading important?", outline: ["观点", "例子", "解释", "结论"], chunks: ["Reading helps me…", "A good example is…", "In short…"], seconds: 60 },
      { title: "话题：运动与坚持", prompt: "How can people keep exercising?", outline: ["问题", "小步开始", "例子", "结论"], chunks: ["The key is to…", "Start small, for example…", "Little by little…"], seconds: 60 },
      { title: "话题：时间与金钱", prompt: "Which is more important, time or money?", outline: ["立场", "理由", "反例让步", "结论"], chunks: ["I believe… matters more because…", "Although money can…", "In the end…"], seconds: 60 },
    ],
  },
  {
    title: "Unit 3 场景·生活任务",
    cards: [
      { title: "场景：点餐", prompt: "Order food and a drink at a restaurant.", outline: ["问候", "点主菜", "点饮料", "结账"], chunks: ["Could I have…?", "I would like…", "The bill, please."], seconds: 45, scenePrompts: ["Good evening. Are you ready to order?", "Would you like anything to drink?", "Is there anything else I can get you?"] },
      { title: "场景：问路", prompt: "Ask the way to the station.", outline: ["礼貌开口", "问方向", "确认距离", "道谢"], chunks: ["Excuse me, how can I get to…?", "Is it far from here?", "Thank you very much."], seconds: 45, scenePrompts: ["Excuse me, can I help you?", "It is about ten minutes on foot. Anything else?", "You are welcome. Have a nice day!"] },
      { title: "场景：购物退换", prompt: "Return a shirt that does not fit.", outline: ["说明问题", "出示小票", "换尺码", "确认"], chunks: ["This does not fit me.", "Do you have a smaller size?", "Here is my receipt."], seconds: 45, scenePrompts: ["Hello, can I help you find something?", "What size are you looking for?", "Sure, do you have the receipt?"] },
      { title: "场景：看病", prompt: "Describe your symptoms to a doctor.", outline: ["症状", "持续时间", "吃过药吗", "问建议"], chunks: ["I have had a headache since…", "It hurts when I…", "What should I do?"], seconds: 60, scenePrompts: ["What seems to be the problem?", "How long have you felt this way?", "Take this medicine twice a day."] },
      { title: "场景：酒店入住", prompt: "Check in at a hotel.", outline: ["报名字", "出示证件", "问早餐", "问房间"], chunks: ["I have a reservation under…", "Is breakfast included?", "Which floor is my room on?"], seconds: 45, scenePrompts: ["Good afternoon. How can I help you?", "Could I see your passport, please?", "Your room is on the third floor."] },
      { title: "场景：机场出行", prompt: "Check in for a flight and ask for a window seat.", outline: ["出示票证", "选座位", "问登机口", "道谢"], chunks: ["Here is my ticket.", "A window seat, please.", "When does boarding start?"], seconds: 45, scenePrompts: ["May I see your ticket and passport?", "Would you like a window or an aisle seat?", "Boarding starts in thirty minutes."] },
    ],
  },
  {
    title: "Unit 4 场景·工作社交",
    cards: [
      { title: "场景：电话留言", prompt: "Leave a message for a colleague.", outline: ["自报家门", "找谁", "留言内容", "回电号码"], chunks: ["This is… speaking.", "Could you tell him…?", "Please call me back at…"], seconds: 45, scenePrompts: ["Hello, who is speaking, please?", "He is not here right now. Can I take a message?", "I will tell him to call you back."] },
      { title: "场景：会议发言", prompt: "Give your opinion in a meeting.", outline: ["立场", "理由", "例子", "建议"], chunks: ["In my view…", "The main reason is…", "I suggest we…"], seconds: 60, scenePrompts: ["What do you think about this plan?", "Could you give us an example?", "So what do you suggest we do next?"] },
      { title: "场景：面试自述", prompt: "Tell an interviewer about yourself.", outline: ["背景", "强项例子", "为什么适合", "提问"], chunks: ["I have worked as… for…", "I am good at…", "One example is…"], seconds: 90, scenePrompts: ["Tell me about yourself.", "What are you good at?", "Do you have any questions for us?"] },
      { title: "场景：道歉感谢", prompt: "Apologize for being late and thank your friend.", outline: ["道歉", "原因", "补救", "感谢"], chunks: ["I am really sorry for…", "It happened because…", "Thank you for waiting."], seconds: 45, scenePrompts: ["I was waiting for you for an hour.", "It is okay. What happened?", "Thank you for telling me."] },
      { title: "场景：请同事帮忙", prompt: "Ask a colleague for help with a report.", outline: ["先尝试", "具体问题", "请求", "感谢"], chunks: ["I have tried…, but…", "Could you show me how to…?", "I really appreciate it."], seconds: 45, scenePrompts: ["Sure, what is the problem?", "Have you checked the numbers first?", "Let us look at it together."] },
      { title: "话题：自由表达2分钟", prompt: "Talk freely about anything you care about for two minutes.", outline: ["主题句", "展开例子", "转折", "收束"], chunks: ["Today I want to talk about…", "What surprised me was…", "That is why I…"], seconds: 120 },
    ],
  },
];

function speakingDef(): SkillCourseDef {
  let n = 0;
  return {
    name: "口语产出", chain: "speaking", coverColor: "green", coverIcon: "mic", dailyAmount: 2,
    units: SPEAKING_UNITS.map((unit) => ({
      title: unit.title,
      items: unit.cards.map((card): SkillCourseItemDef => {
        n += 1;
        return {
          id: `skill-speaking-${String(n).padStart(2, "0")}`,
          title: card.title,
          meaning: card.prompt,
          exampleEn: card.chunks[0] ?? "",
          itemType: "task",
          taskType: "speaking",
          payload: {
            chain: "speaking",
            prompt: card.prompt,
            outline: card.outline.join(" → "),
            outlineSlots: card.outline,
            chunks: card.chunks,
            seconds: card.seconds,
            ...(card.scenePrompts ? { scenePrompts: card.scenePrompts } : {}),
            checklist: ["说满时长", "提纲齐全", "用上词块", "结尾收束"],
          },
        };
      }),
    })),
  };
}

interface WritingCard {
  title: string; genre: string; prompt: string;
  slots: { label: string; starter: string }[];
  toolbox: string[]; targetWords: number; checklist: string[];
}

const WRITING_UNITS: { title: string; cards: WritingCard[] }[] = [
  {
    title: "Unit 1 句子·写对一句",
    cards: [
      { title: "写作：每日5句", genre: "句子", prompt: "Write five sentences about today.", slots: [{ label: "句1·早上", starter: "This morning I…" }, { label: "句2·工作学习", starter: "At work/school I…" }, { label: "句3·一件小事", starter: "Then I…" }, { label: "句4·感受", starter: "I felt… because…" }, { label: "句5·明天", starter: "Tomorrow I will…" }], toolbox: ["because", "then", "after that", "so"], targetWords: 40, checklist: ["主谓一致", "时态", "句末标点"] },
      { title: "写作：过去的一天", genre: "句子", prompt: "Write about yesterday in the past tense.", slots: [{ label: "开头", starter: "Yesterday I…" }, { label: "经过", starter: "After that, I…" }, { label: "难忘点", starter: "The best moment was…" }, { label: "结尾", starter: "I went to bed feeling…" }], toolbox: ["first", "then", "finally", "because"], targetWords: 50, checklist: ["过去式", "主谓一致", "连接词"] },
      { title: "写作：明天的计划", genre: "句子", prompt: "Write your plan for tomorrow.", slots: [{ label: "早上", starter: "Tomorrow morning I am going to…" }, { label: "白天", starter: "During the day I will…" }, { label: "晚上", starter: "In the evening I plan to…" }, { label: "目标", starter: "My goal is to…" }], toolbox: ["be going to", "will", "plan to", "so that"], targetWords: 50, checklist: ["将来表达", "主谓一致", "拼写"] },
      { title: "写作：比较两样东西", genre: "句子", prompt: "Compare two things you know well.", slots: [{ label: "主题句", starter: "… and … are different in several ways." }, { label: "比较1", starter: "… is … than …, but…" }, { label: "比较2", starter: "On the other hand…" }, { label: "结论", starter: "For me, … is better because…" }], toolbox: ["than", "however", "on the other hand", "because"], targetWords: 60, checklist: ["比较级", "冠词", "连接词"] },
    ],
  },
  {
    title: "Unit 2 PEEL·段落骨架",
    cards: [
      { title: "写作：PEEL·学习", genre: "PEEL段落", prompt: "Learning a little every day works. Write a PEEL paragraph.", slots: [{ label: "观点", starter: "Learning a little every day is effective because…" }, { label: "例子", starter: "For example,…" }, { label: "解释", starter: "This helps me…" }, { label: "收束", starter: "So I will…" }], toolbox: ["For example,", "This means", "As a result,", "So"], targetWords: 70, checklist: ["观点句", "例子具体", "解释回扣观点"] },
      { title: "写作：PEEL·健康", genre: "PEEL段落", prompt: "Exercise keeps us healthy. Write a PEEL paragraph.", slots: [{ label: "观点", starter: "Regular exercise is important because…" }, { label: "例子", starter: "For instance,…" }, { label: "解释", starter: "This shows that…" }, { label: "收束", starter: "In short,…" }], toolbox: ["For instance,", "In addition,", "In short,"], targetWords: 70, checklist: ["观点句", "连接词", "主谓一致"] },
      { title: "写作：PEEL·城市", genre: "PEEL段落", prompt: "City life is convenient. Write a PEEL paragraph.", slots: [{ label: "观点", starter: "Living in a city is convenient because…" }, { label: "例子", starter: "For example, I can…" }, { label: "解释", starter: "This saves me…" }, { label: "收束", starter: "That is why…" }], toolbox: ["For example,", "However,", "That is why"], targetWords: 70, checklist: ["观点句", "例子具体", "冠词"] },
      { title: "写作：PEEL·科技", genre: "PEEL段落", prompt: "Phones change how we learn. Write a PEEL paragraph.", slots: [{ label: "观点", starter: "Phones have changed learning because…" }, { label: "例子", starter: "For example,…" }, { label: "解释", starter: "However, this also means…" }, { label: "收束", starter: "Overall,…" }], toolbox: ["However,", "Overall,", "because"], targetWords: 80, checklist: ["让步", "连接词", "时态"] },
    ],
  },
  {
    title: "Unit 3 邮件与问题·说清事情",
    cards: [
      { title: "写作：请假邮件", genre: "邮件", prompt: "Write an email asking for one day off.", slots: [{ label: "目的", starter: "I am writing to ask for…" }, { label: "原因时间", starter: "I need to… on…" }, { label: "交接", starter: "I have finished… and… will help." }, { label: "落款", starter: "Thank you for your understanding. Best regards" }], toolbox: ["I am writing to", "Could you please", "Thank you for"], targetWords: 60, checklist: ["目的先行", "时间明确", "礼貌请求"] },
      { title: "写作：确认会议邮件", genre: "邮件", prompt: "Confirm a meeting time and place by email.", slots: [{ label: "目的", starter: "I am writing to confirm…" }, { label: "时间地点", starter: "The meeting is at… in…" }, { label: "准备事项", starter: "Please bring…" }, { label: "落款", starter: "See you then. Best regards" }], toolbox: ["confirm", "Please bring", "See you then"], targetWords: 50, checklist: ["时间地点齐", "目的先行", "拼写"] },
      { title: "写作：描述一个故障", genre: "问题描述", prompt: "Describe a problem with a device or app.", slots: [{ label: "现象", starter: "The problem is that…" }, { label: "何时发生", starter: "When I…, it…" }, { label: "已试方法", starter: "I have tried…, but…" }, { label: "期望", starter: "Could you help me…?" }], toolbox: ["The problem is that", "I have tried", "but"], targetWords: 70, checklist: ["现象具体", "已试方法", "请求明确"] },
      { title: "写作：求助短文", genre: "问题描述", prompt: "Ask for help with something you are learning.", slots: [{ label: "背景", starter: "I am learning… and I…" }, { label: "卡点", starter: "The hardest part is…" }, { label: "已尝试", starter: "I have tried…" }, { label: "请求", starter: "Could you give me some advice on…?" }], toolbox: ["The hardest part is", "advice on", "Could you"], targetWords: 70, checklist: ["卡点具体", "请求明确", "冠词"] },
    ],
  },
  {
    title: "Unit 4 观点文·说清立场",
    cards: [
      { title: "写作：观点文·手机", genre: "观点文", prompt: "Should students use phones in class?", slots: [{ label: "立场", starter: "In my opinion,…" }, { label: "理由例子", starter: "First,… For example,…" }, { label: "让步", starter: "Although…, I still…" }, { label: "结论", starter: "In conclusion,…" }], toolbox: ["In my opinion,", "First,", "Although", "In conclusion,"], targetWords: 100, checklist: ["立场明确", "让步句", "连接词"] },
      { title: "写作：观点文·远程工作", genre: "观点文", prompt: "Is working from home better?", slots: [{ label: "立场", starter: "I believe working from home is…" }, { label: "理由例子", starter: "One reason is… For instance,…" }, { label: "让步", starter: "On the other hand,…" }, { label: "结论", starter: "Overall,…" }], toolbox: ["One reason is", "On the other hand,", "Overall,"], targetWords: 100, checklist: ["立场明确", "例子", "主谓一致"] },
      { title: "写作：观点文·读书", genre: "观点文", prompt: "Is reading still important today?", slots: [{ label: "立场", starter: "Reading is still important because…" }, { label: "理由例子", starter: "For example,…" }, { label: "让步", starter: "Some people say…, but…" }, { label: "结论", starter: "In short,…" }], toolbox: ["because", "but", "In short,"], targetWords: 100, checklist: ["立场明确", "反驳", "连接词"] },
      { title: "写作：观点文·运动", genre: "观点文", prompt: "Should everyone exercise every day?", slots: [{ label: "立场", starter: "Everyone should… because…" }, { label: "理由例子", starter: "First,…" }, { label: "让步", starter: "Although busy people…, they can…" }, { label: "结论", starter: "In conclusion,…" }], toolbox: ["First,", "Although", "In conclusion,"], targetWords: 100, checklist: ["立场明确", "让步句", "时态"] },
    ],
  },
  {
    title: "Unit 5 摘要纠错·爬坡产出",
    cards: [
      { title: "写作：短文摘要", genre: "摘要", prompt: "Summarize a short passage you read recently.", slots: [{ label: "主题", starter: "The passage is mainly about…" }, { label: "要点1", starter: "First, the writer says…" }, { label: "要点2", starter: "Then…" }, { label: "结论", starter: "In the end,…" }], toolbox: ["mainly about", "First,", "In the end,"], targetWords: 80, checklist: ["不抄原句", "要点齐", "时态一致"] },
      { title: "写作：会议纪要", genre: "纪要", prompt: "Write short meeting notes: decisions and next steps.", slots: [{ label: "主题时间", starter: "We met on… to discuss…" }, { label: "决定", starter: "We decided to…" }, { label: "分工", starter: "… will… by…" }, { label: "下次", starter: "The next meeting is…" }], toolbox: ["decided to", "will", "by"], targetWords: 70, checklist: ["决定明确", "分工到人", "时间明确"] },
      { title: "写作：纠错重写", genre: "纠错", prompt: "Rewrite an old piece and fix its mistakes.", slots: [{ label: "重写段1", starter: "" }, { label: "重写段2", starter: "" }, { label: "改了什么", starter: "I fixed… because…" }], toolbox: ["I fixed", "because", "instead of"], targetWords: 80, checklist: ["主谓一致", "时态", "冠词", "搭配"] },
      { title: "写作：150词综合", genre: "综合", prompt: "Write 150 words about a goal and your plan.", slots: [{ label: "目标", starter: "My goal is to…" }, { label: "为什么", starter: "This matters to me because…" }, { label: "计划", starter: "Every day I will… First,… Then,…" }, { label: "困难与应对", starter: "Although… may be hard, I will…" }, { label: "收束", starter: "In conclusion,…" }], toolbox: ["First,", "Then,", "Although", "In conclusion,"], targetWords: 150, checklist: ["词数达标", "连接词", "让步句", "拼写"] },
    ],
  },
];

function writingDef(): SkillCourseDef {
  let n = 0;
  return {
    name: "写作课", chain: "writing", coverColor: "pink", coverIcon: "pen", dailyAmount: 2,
    units: WRITING_UNITS.map((unit) => ({
      title: unit.title,
      items: unit.cards.map((card): SkillCourseItemDef => {
        n += 1;
        return {
          id: `skill-writing-${String(n).padStart(2, "0")}`,
          title: card.title,
          meaning: card.prompt,
          exampleEn: card.slots[0]?.starter ?? "",
          itemType: "task",
          taskType: "writing",
          payload: {
            chain: "writing",
            genre: card.genre,
            prompt: card.prompt,
            slots: card.slots,
            toolbox: card.toolbox,
            targetWords: card.targetWords,
            checklist: card.checklist,
          },
        };
      }),
    })),
  };
}

export const SKILL_COURSE_DEFS: SkillCourseDef[] = [
  readingDef(), listeningDef(), speakingDef(), writingDef(),
];

export interface RebuildSkillReport {
  snapshotId: string;
  tombstonesCleared: number;
  courses: {
    name: string; chain: SkillCourseChain; courseId: string;
    created: boolean; before: number; after: number; removedRefs: number;
  }[];
  /** 主线零变化对账：当前课与在学每日量合计（重建前后同值由调用方核对）。 */
  currentCourseName: string;
  activeDailyTotal: number;
}

/**
 * 显式重建四门技能课：备份快照 → 清墓碑 → 每门替换为材料任务
 * 单元（条目 id 确定性，进度保留；旧方法条目引用移除、条目本体
 * 与进度不删）。不改当前课、不改在学与既有每日量（新建课每日 2、
 * 不加入在学，不抢主线）。
 */
export async function rebuildSkillCourses(
  ctx: Ctx,
  localDate: string,
): Promise<RebuildSkillReport> {
  const db = ctx.db<typeof schema>();
  const { payload } = await collectBackup(ctx, localDate);
  const snapshotId = `snap-skill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(schema.backupSnapshots).values({
    id: snapshotId,
    label: `重建技能课前快照 ${localDate}`,
    payloadJson: JSON.stringify(payload),
    undone: 0,
    createdAt: new Date(),
  });
  const tombstonesCleared = await clearCourseTombstones(
    ctx, SKILL_COURSE_DEFS.map((d) => d.name),
  );
  const now = new Date();
  const report: RebuildSkillReport["courses"] = [];

  for (const def of SKILL_COURSE_DEFS) {
    const rows = await db.select().from(schema.courses);
    const existing =
      rows.find((c) => c.name === def.name && c.archived === 0) ??
      rows.find((c) => c.skillChain === def.chain && c.courseType === "skill" && c.courseRole === "course" && c.archived === 0) ??
      rows.find((c) => c.name === def.name);
    const beforeRefs = existing
      ? await db.select().from(schema.courseItems).where(eq(schema.courseItems.courseId, existing.id))
      : [];
    const newIds = new Set(def.units.flatMap((u) => u.items.map((i) => i.id)));
    const removedRefs = beforeRefs.filter((r) => !newIds.has(r.itemId)).length;

    let courseId = existing?.id ?? "";
    let created = false;
    if (!existing) {
      const maxSort = rows.reduce((m, r) => Math.max(m, r.sortOrder), 0);
      courseId = `course-skill-${def.chain}`;
      // id 撞名（旧课删后同 id 残留不可能，防御性换随机后缀）
      if (rows.some((c) => c.id === courseId)) {
        courseId = `${courseId}-${Math.random().toString(36).slice(2, 6)}`;
      }
      await db.insert(schema.courses).values({
        id: courseId,
        name: def.name,
        type: "custom",
        builtinKey: null,
        courseType: "skill",
        sourceKind: "material",
        courseRole: "course",
        skillChain: def.chain,
        coverColor: def.coverColor,
        coverIcon: def.coverIcon,
        dailyAmount: def.dailyAmount,
        mode: "sync",
        sortOrder: maxSort + 1,
        archived: 0,
        active: 0,
        createdAt: now,
        updatedAt: now,
      });
      created = true;
    } else {
      await db
        .update(schema.courses)
        .set({
          name: def.name,
          courseType: "skill",
          courseRole: "course",
          skillChain: def.chain,
          coverColor: def.coverColor,
          coverIcon: def.coverIcon,
          mode: "sync",
          archived: 0,
          updatedAt: now,
        })
        .where(eq(schema.courses.id, courseId));
      await db.delete(schema.courseItems).where(eq(schema.courseItems.courseId, courseId));
      await db.delete(schema.courseUnits).where(eq(schema.courseUnits.courseId, courseId));
    }

    let sort = 0;
    for (const [unitIndex, unit] of def.units.entries()) {
      const unitId = `${courseId}-u${unitIndex}`;
      await db.insert(schema.courseUnits).values({
        id: unitId, courseId, title: unit.title, sortOrder: unitIndex,
      });
      for (const item of unit.items) {
        const payloadJson = JSON.stringify(item.payload);
        const hash = contentHash(item.itemType, item.title, item.payload);
        const existingItem = (
          await db.select().from(schema.customItems).where(eq(schema.customItems.id, item.id))
        )[0];
        if (!existingItem) {
          await db.insert(schema.customItems).values({
            id: item.id,
            word: item.title,
            ipaUk: "",
            ipaUs: "",
            meaningsZh: item.meaning,
            exampleEn: item.exampleEn,
            exampleZh: "",
            sourceCourseId: courseId,
            itemType: item.itemType,
            taskType: item.taskType,
            payloadJson,
            contentHash: hash,
            skillChain: def.chain,
            createdAt: now,
          });
        } else {
          await db
            .update(schema.customItems)
            .set({
              word: item.title,
              meaningsZh: item.meaning,
              exampleEn: item.exampleEn,
              itemType: item.itemType,
              taskType: item.taskType,
              payloadJson,
              contentHash: hash,
              skillChain: def.chain,
            })
            .where(eq(schema.customItems.id, item.id));
        }
        await db.insert(schema.courseItems).values({
          courseId, unitId, kind: "custom", itemId: item.id,
          sortOrder: sort, note: null, meaningOverride: null,
        }).onConflictDoNothing();
        sort += 1;
      }
    }
    report.push({
      name: def.name, chain: def.chain, courseId, created,
      before: beforeRefs.length, after: sort, removedRefs,
    });
  }

  const settingsRows = await db.select().from(schema.settings);
  const courseRows = await db
    .select()
    .from(schema.courses)
    .orderBy(asc(schema.courses.sortOrder));
  const current = courseRows.find((c) => c.id === settingsRows[0]?.currentCourseId);
  return {
    snapshotId,
    tombstonesCleared,
    courses: report,
    currentCourseName: current?.name ?? "我的当前队列",
    activeDailyTotal: courseRows
      .filter((c) => c.active !== 0 && c.archived === 0)
      .reduce((sum, c) => sum + c.dailyAmount, 0),
  };
}
