// 三面孔重构（2026-12-21，三批一次做完）：按学习逻辑而非来源批次
// 重新划分课程/知识/练习。
//
// 三面孔模型：
// - 知识 = 查：陈述性知识（规则、图谱、对照表），随查随用，
//   不排队、不计每日量。rule/root 条目与知识总表属这一面。
// - 技能课 = 学：程序性知识（看懂≠会做），有序序列 + 可判分/
//   可产出任务 + 达标线，进间隔复习与错误日志。共 7 门支线池。
// - 练习 = 练：提取引擎不拥有内容。课程决定学什么/顺序/节奏，
//   练习决定怎么提取（认/拼/用/听/说/读/综合通道）。
//
// 重构原则：零删除、旧数据无损。合并只复制引用（条目 id 不变，
// 全局进度一份、映射保留），旧课归档隐藏不物理删除，进度在
// 归档课与新课两处都可达；备份格式不变。幂等：复跑只补缺失
// 引用与归档，不重复建课、不动每日量与在学（首跑除外，见下）。
import type { Ctx } from "@hatch/space-sdk";
import { asc, eq } from "drizzle-orm";
import { importBookCourses } from "./book-courses";
import {
courseRefs,
ensureBuiltinCourses,
loadProgressMaps,
progressOf,
resolveRefDisplay,
summarizeRefs,
type CourseRef,
} from "./courses";
import { dueBeforeFor, gradeEventType, gradePreviews, isDue, loadSettings, progressOut, shuffle, srsStateOf, withSentence } from "./core";
import { CONFUSABLE_TITLES, isReferenceItemType } from "./item-types";
import { importRootsCourse } from "./roots-course";
import {
DELETION_CANDIDATES,
FUNCTION_UNIT_TITLES,
LOGIC_CHUNK_ANCHORS,
SYNTAX_UNIT_TITLES,
conceptsForTable,
registrySections,
type RegistryRow,
} from "./concepts";
import { dataset } from "./dataset";
import { ARTICLES } from "./articles";
import { contentHash } from "./typed-import";
import { tombstonedCourseNames } from "./tombstones";
import * as schema from "./schema";

/** 技能课支线池（7 门）：货架推荐顺序即此序。 */
export const SKILL_COURSE_NAMES = [
  "拼读解码课",
  "构词与猜词",
  "句法与造句",
  "阅读课",
  "听力课",
  "口语产出",
  "写作课",
] as const;

/** 法表判分训练区容器：货架不列课，知识五表「练」面直达。 */
export const TRAINING_COURSE_NAMES = ["拼读解码课", "构词与猜词", "句法与造句"] as const;

/** 货架保留的技能课（阅读/听力/口语/写作）。 */
export const SHELF_SKILL_NAMES = ["阅读课", "听力课", "口语产出", "写作课"] as const;

/** 导学课（非技能课）：五表重构后归档，要点压缩进备考课详情。 */
export const GUIDE_COURSE_NAME = "备考导学";

/** 旧课 → 去向（归档隐藏，内容并入目标；界面归档横幅与报告共用）。 */
export const ARCHIVED_COURSE_MAP: Record<string, string> = {
  "构词法课": "构词法表 + 构词训练区 · 连接词入连接词表/写作课 · 易混入构词法附录",
  "词根词缀课": "构词法表 + 构词训练区",
  "功能词课": "功能词表 + 造句法训练区",
  "句法骨架课": "造句法表 + 造句法训练区",
  "口语话题课": "口语产出（话题线）",
  "场景应用课": "口语产出（场景线）",
  "词汇系统课": "备考课详情导学要点",
  "词块句型课": "备考课详情导学要点",
  "纠错与错误日志课": "错误日志功能",
  "学习方法与复盘课": "周复盘功能",
  "备考导学": "备考课详情导学要点",
};

interface SourceSpec {
  course: string;
  units: string[];
  /** 只取这些标题的条目（自定义条目按标题，基座条目按展示名）。 */
  onlyTitles?: string[];
  /** 排除这些标题（移入知识总表等参考面，不进课程队列）。 */
  excludeTitles?: string[];
}

interface TargetUnit {
  title: string;
  sources: SourceSpec[];
}

interface TargetCourse {
  name: string;
  coverColor: string;
  coverIcon: string;
  dailyAmount: number;
  units: TargetUnit[];
  /** 已有课程的期望单元顺序（标题清单，含新单元）；不在清单的排最后。 */
  unitOrder?: string[];
}

const src = (
  course: string,
  units: string[],
  extra?: Partial<SourceSpec>,
): SourceSpec => ({ course, units, ...extra });

// 第一批：构词法 + 词根词缀 →「构词与猜词」。
// 词缀只留一份系统表：构词法 30 前后缀单条进课程（查阅行），
// 词根课的分组词缀表（启蒙10/学术16/后缀分组/否定辨析/⭐优先
// 10词缀/易混提醒）移入知识栏「构词总表」，不在课程里重复建。
// 易混 20 组移出为知识对照表（confusable 判分从对照表直达）；
// 连接词 50 + 位置标点 3 移入写作课逻辑单元（见写作课目标）。
const WORDFORM_TARGET: TargetCourse = {
  name: "构词与猜词",
  coverColor: "indigo",
  coverIcon: "puzzle",
  dailyAmount: 8,
  units: [
    {
      title: "Unit 1 拆词五步与原理",
      sources: [
        src("构词法课", ["Unit 10 词根词族与猜词"]),
        src("词根词缀课", ["Unit 2 进阶·8词根与拆词链"], { onlyTitles: ["猜词五步"] }),
        src("词根词缀课", ["Unit 4 学术词缀系统"], { onlyTitles: ["构词推断五步"] }),
      ],
    },
    {
      title: "Unit 2 前缀·功能分组",
      sources: [src("构词法课", ["Unit 1 前缀"])],
    },
    {
      title: "Unit 3 词根·语义场（上）",
      sources: [
        src("词根词缀课", ["Unit 1 启蒙·10小词根 ⭐"], { excludeTitles: ["启蒙10词缀"] }),
        src("词根词缀课", ["Unit 2 进阶·8词根与拆词链"], {
          excludeTitles: ["猜词五步", "易混提醒 un- 与 in-", "易混提醒 -tion 与 -sion", "易混提醒 -ful 与 -less"],
        }),
      ],
    },
    {
      title: "Unit 4 词根·语义场（下）",
      sources: [
        src("词根词缀课", ["Unit 3 学术·12词根"]),
        src("词根词缀课", ["Unit 5 高频补全·6词根与优先清单"], {
          excludeTitles: ["否定前缀辨析", "⭐优先10词缀"],
        }),
      ],
    },
    {
      title: "Unit 5 后缀·词性变换",
      sources: [src("构词法课", ["Unit 2 后缀"])],
    },
    {
      title: "Unit 6 词族树",
      sources: [
        src("词根词缀课", ["Unit 6 词族树练习"]),
        src("词根词缀课", ["Unit 4 学术词缀系统"], { onlyTitles: ["学科词族示例"] }),
      ],
    },
    {
      title: "Unit 7 猜词阶梯实战",
      sources: [src("词根词缀课", ["Unit 7 猜词训练"])],
    },
  ],
};

// 第二批：功能词并入句法骨架 →「句法与造句」。
// be/have/do/冠词/介词是造句的前置零件，先零件后骨架再整合；
// 功能词对照表（have/has、a/an、some/any 等 rule 卡）同时入知识栏。
const SYNTAX_TARGET: TargetCourse = {
  name: "句法与造句",
  coverColor: "indigo",
  coverIcon: "braces",
  dailyAmount: 5,
  // 句子生成链：30项地图前置→骨架→动词零件→名词零件→扩展→整合。
  // owner 显式登记在 concepts.SYNTAX/FUNCTION_UNIT_TITLES。
  units: [
    { title: "Unit 1 30项地图与六问", sources: [src("句法骨架课", ["Unit 8 30项清单与六问自查"])] },
    { title: "Unit 2 骨架·五大句型", sources: [src("句法骨架课", ["Unit 1 底层公式与五大句型"])] },
    { title: "Unit 3 动词零件·be", sources: [src("功能词课", ["Unit 1 be 系统"])] },
    { title: "Unit 4 动词零件·have", sources: [src("功能词课", ["Unit 2 have 系统"])] },
    { title: "Unit 5 动词零件·do", sources: [src("功能词课", ["Unit 3 do 系统"])] },
    { title: "Unit 6 动词零件·情态", sources: [src("功能词课", ["Unit 4 情态动词"])] },
    { title: "Unit 7 动词系统·时态语态", sources: [src("句法骨架课", ["Unit 2 动词系统：时态语态情态"])] },
    { title: "Unit 8 名词零件·冠词", sources: [src("功能词课", ["Unit 5 冠词"])] },
    { title: "Unit 9 名词零件·介词时间地点", sources: [src("功能词课", ["Unit 6 介词·时间地点"])] },
    { title: "Unit 10 名词零件·介词搭配", sources: [src("功能词课", ["Unit 7 介词搭配整块"])] },
    { title: "Unit 11 名词零件·代词限定词", sources: [src("功能词课", ["Unit 8 代词与限定词"])] },
    { title: "Unit 12 归位·the/a/of/to", sources: [src("功能词课", ["Unit 9 the/a/of/to 深度"])] },
    { title: "Unit 13 否定疑问与特殊结构", sources: [src("句法骨架课", ["Unit 3 否定疑问与特殊结构"])] },
    { title: "Unit 14 扩展·修饰语序", sources: [src("句法骨架课", ["Unit 4 句子扩展与修饰语序"])] },
    { title: "Unit 15 从句与非谓语", sources: [src("句法骨架课", ["Unit 5 三大从句与非谓语"])] },
    { title: "Unit 16 长句拆解与造句六步", sources: [src("句法骨架课", ["Unit 6 长句拆解与造句六步"])] },
    { title: "Unit 17 中式表达重组", sources: [src("句法骨架课", ["Unit 7 中式表达专项"])] },
    { title: "Unit 18 整合·功能词骨架造句", sources: [src("功能词课", ["Unit 10 功能词造句整合"])] },
  ],
};

// 第二批：口语话题 + 场景应用 →「口语产出」（话题线 + 场景线）。
const SPEAKING_TARGET: TargetCourse = {
  name: "口语产出",
  coverColor: "green",
  coverIcon: "mic",
  dailyAmount: 5,
  // 爬坡主轴 + 话题/场景按难度交错，场景只留一份任务。
  units: [
    { title: "Unit 1 爬坡主轴·30秒到2分钟", sources: [src("口语话题课", ["Unit 6 口语爬坡：30秒到2分钟"])] },
    { title: "Unit 2 话题·生活", sources: [src("口语话题课", ["Unit 1 生活话题"])] },
    { title: "Unit 3 场景·生活任务", sources: [src("场景应用课", ["Unit 1 生活场景任务链"])] },
    { title: "Unit 4 话题·工作学习", sources: [src("口语话题课", ["Unit 2 工作学习话题"])] },
    { title: "Unit 5 场景·旅行任务", sources: [src("场景应用课", ["Unit 2 旅行场景任务链"])] },
    { title: "Unit 6 话题·社会", sources: [src("口语话题课", ["Unit 3 社会话题"])] },
    { title: "Unit 7 场景·工作任务", sources: [src("场景应用课", ["Unit 3 工作场景任务链"])] },
    { title: "Unit 8 话题·观点", sources: [src("口语话题课", ["Unit 4 观点话题"])] },
    { title: "Unit 9 场景·学习社交", sources: [src("场景应用课", ["Unit 4 学习与社交场景"])] },
    { title: "Unit 10 场景·对话结构替换", sources: [src("口语话题课", ["Unit 7 场景对话结构替换"])] },
    { title: "Unit 11 场景·十场景速练", sources: [src("口语话题课", ["Unit 5 场景口语"])] },
    { title: "Unit 12 自由表达", sources: [src("口语话题课", ["Unit 8 从复述到自由表达"])] },
  ],
};

// 第二批：词汇系统 + 词块句型解散为备考导学单元（导学非技能课，
// 不进支线池、不计负荷；纠错/学习方法解散为知识「方法说明」
// 帮助页 + 已有功能引导，旧课归档，条目与进度保留在归档课）。
const GUIDE_TARGET: TargetCourse = {
  name: GUIDE_COURSE_NAME,
  coverColor: "purple",
  coverIcon: "compass",
  dailyAmount: 5,
  units: [
    { title: "导学 1 频率分层学词", sources: [src("词汇系统课", ["Unit 1 频率分层学词"])] },
    { title: "导学 2 词卡六步与主动处理", sources: [src("词汇系统课", ["Unit 2 词卡六步与主动处理"])] },
    { title: "导学 3 主题地图复习", sources: [src("词汇系统课", ["Unit 3 主题地图复习"])] },
    { title: "导学 4 金融通用词", sources: [src("词汇系统课", ["Unit 4 金融通用词"])] },
    { title: "导学 5 核心词深度用法", sources: [src("词汇系统课", ["Unit 5 核心词深度用法"])] },
    { title: "导学 6 拼写与词形规范", sources: [src("词汇系统课", ["Unit 6 拼写与词形规范"])] },
    { title: "导学 7 词块是什么", sources: [src("词块句型课", ["Unit 1 词块是什么"])] },
    { title: "导学 8 核心动词词块", sources: [src("词块句型课", ["Unit 2 核心动词词块"])] },
    { title: "导学 9 日常交流词块", sources: [src("词块句型课", ["Unit 3 日常交流词块"])] },
    { title: "导学 10 逻辑表达词块", sources: [src("词块句型课", ["Unit 4 逻辑表达词块"])] },
    { title: "导学 11 认知与工作生活词块", sources: [src("词块句型课", ["Unit 5 认知与工作生活词块"])] },
    { title: "导学 12 万能句型槽位替换", sources: [src("词块句型课", ["Unit 6 万能句型槽位替换"])] },
  ],
};

// 第一批：连接词 50 + 位置标点移入写作课逻辑单元（插在连接逻辑
// 之后、PEEL 之前），与写作课已有连接词按引用去重。
const WRITING_TARGET: TargetCourse = {
  name: "写作课",
  coverColor: "pink",
  coverIcon: "pen",
  dailyAmount: 5,
  // 句子→PEEL→连接产出→篇章→纠错→爬坡；连接词清单只引用
  // 连接词表，插入清单移附录（删除候选保留，不静默删）。
  units: [
    { title: "附录·连接词顺序（查连接词表）", sources: [src("构词法课", ["Unit 4 连接词·顺序"])] },
    { title: "附录·连接词因果（查连接词表）", sources: [src("构词法课", ["Unit 5 连接词·因果"])] },
    { title: "附录·连接词转折对比（查连接词表）", sources: [src("构词法课", ["Unit 6 连接词·转折对比"])] },
    { title: "附录·连接词让步（查连接词表）", sources: [src("构词法课", ["Unit 7 连接词·让步"])] },
    { title: "附录·连接词目的条件（查连接词表）", sources: [src("构词法课", ["Unit 8 连接词·目的与条件"])] },
    { title: "附录·连接词总结递进（查连接词表）", sources: [src("构词法课", ["Unit 9 连接词·总结与递进"])] },
    { title: "附录·连接词位置标点（查连接词表）", sources: [src("构词法课", ["Unit 11 连接词位置与标点"])] },
  ],
  unitOrder: [
    "Unit 1 句子·先写对一句",
    "Unit 2 PEEL·段落骨架",
    "Unit 3 连接产出·引用连接词表",
    "Unit 4 篇章·邮件",
    "Unit 5 篇章·观点文",
    "Unit 6 篇章·问题描述与摘要",
    "Unit 7 篇章·范文结构模仿",
    "Unit 8 纠错·高频细节",
    "Unit 9 纠错·例型自查",
    "Unit 10 爬坡·5句到300词",
    "附录·连接词顺序（查连接词表）",
    "附录·连接词因果（查连接词表）",
    "附录·连接词转折对比（查连接词表）",
    "附录·连接词让步（查连接词表）",
    "附录·连接词目的条件（查连接词表）",
    "附录·连接词总结递进（查连接词表）",
    "附录·连接词位置标点（查连接词表）",
  ],
};

// 第二批：拼读解码只留判型/切分/伪词/归因任务，规则讲授链回
// 拼读专栏锚点（详情页入口）。单元重排：任务在前，总览/自测收尾。
const PHONICS_TARGET: TargetCourse = {
  name: "拼读解码课",
  coverColor: "teal",
  coverIcon: "audio",
  dailyAmount: 5,
  units: [],
  // 拼读一条链：音素→拼写→音节→重音→例外→解码归因自测。
  unitOrder: [
    "Unit 1 音素与拼写对应",
    "Unit 2 拼写对应·元音组判型",
    "Unit 3 拼写对应·辅音组与不发音",
    "Unit 4 六大音节判型",
    "Unit 5 切分训练",
    "Unit 6 重音·后缀互链构词法",
    "Unit 7 例外整记·ough",
    "Unit 8 例外整记·高频不规则词",
    "Unit 9 七步解码流程",
    "Unit 10 错题归因",
    "Unit 11 自测与结业标准",
  ],
};

const TARGETS: TargetCourse[] = [
  WORDFORM_TARGET,
  SYNTAX_TARGET,
  SPEAKING_TARGET,
  GUIDE_TARGET,
  WRITING_TARGET,
  PHONICS_TARGET,
];

const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export interface RestructureReport {
  already: boolean;
  createdCourses: string[];
  archivedCourses: string[];
  copiedRefs: number;
  dedupedRefs: number;
  referenceOnlyRefs: number;
  reclassified: number;
  targets: { name: string; total: number; reference: number; units: number }[];
  activeCourses: string[];
  currentCourseName: string;
  /** 五表重构新增单独报账：短文条目/引用、训练区容器、导学归档。 */
  passageItems: number;
  passageRefs: number;
  trainingCourses: string[];
  guideArchived: boolean;
  /** 内容有机整合（批 0–5）：改名/移引用/去重计数 + 删除候选清单。 */
  organic: {
    renamedUnits: number;
    movedRefs: number;
    dedupedRefs: number;
    deletionCandidates: string[];
  };
}


// ---------- 内容有机整合（批 0–5）：单元改名/重排/引用去重 ----------
// 只移动引用与改单元名，条目 id 与进度不动；重复引用去重可做，
// 内容删除只列候选保留归档（concepts.DELETION_CANDIDATES）。
const ORGANIC_PLANS: Record<
  string,
  { aliases: Record<string, string>; order: string[] }
> = {
  "构词与猜词": {
    aliases: {
      "Unit 1 拆词原理": "Unit 1 拆词五步与原理",
      "Unit 2 高频前缀": "Unit 2 前缀·功能分组",
      "Unit 3 36词根·启蒙与进阶": "Unit 3 词根·语义场（上）",
      "Unit 4 36词根·学术与高频补全": "Unit 4 词根·语义场（下）",
      "Unit 5 后缀与词性": "Unit 5 后缀·词性变换",
      "Unit 7 猜词五步实战": "Unit 7 猜词阶梯实战",
    },
    order: [
      "Unit 1 拆词五步与原理", "Unit 2 前缀·功能分组",
      "Unit 3 词根·语义场（上）", "Unit 4 词根·语义场（下）",
      "Unit 5 后缀·词性变换", "Unit 6 词族树", "Unit 7 猜词阶梯实战",
    ],
  },
  "句法与造句": {
    aliases: {
      "Unit 18 30项清单与六问自查": "Unit 1 30项地图与六问",
      "Unit 1 底层公式与五大句型": "Unit 2 骨架·五大句型",
      "Unit 2 be 系统": "Unit 3 动词零件·be",
      "Unit 3 have 系统": "Unit 4 动词零件·have",
      "Unit 4 do 系统": "Unit 5 动词零件·do",
      "Unit 5 情态动词": "Unit 6 动词零件·情态",
      "Unit 6 动词系统：时态语态情态": "Unit 7 动词系统·时态语态",
      "Unit 7 冠词": "Unit 8 名词零件·冠词",
      "Unit 8 介词·时间地点": "Unit 9 名词零件·介词时间地点",
      "Unit 9 介词搭配整块": "Unit 10 名词零件·介词搭配",
      "Unit 10 代词与限定词": "Unit 11 名词零件·代词限定词",
      "Unit 11 the/a/of/to 深度": "Unit 12 归位·the/a/of/to",
      "Unit 12 否定疑问与特殊结构": "Unit 13 否定疑问与特殊结构",
      "Unit 13 句子扩展与修饰语序": "Unit 14 扩展·修饰语序",
      "Unit 14 三大从句与非谓语": "Unit 15 从句与非谓语",
      "Unit 15 长句拆解与造句六步": "Unit 16 长句拆解与造句六步",
      "Unit 16 中式表达专项": "Unit 17 中式表达重组",
      "Unit 17 功能词造句整合": "Unit 18 整合·功能词骨架造句",
    },
    order: SYNTAX_TARGET.units.map((u) => u.title),
  },
  "口语产出": {
    aliases: {
      "Unit 5 话题线·口语爬坡": "Unit 1 爬坡主轴·30秒到2分钟",
      "Unit 1 话题线·生活话题": "Unit 2 话题·生活",
      "Unit 7 场景线·生活场景任务链": "Unit 3 场景·生活任务",
      "Unit 2 话题线·工作学习话题": "Unit 4 话题·工作学习",
      "Unit 8 场景线·旅行场景任务链": "Unit 5 场景·旅行任务",
      "Unit 3 话题线·社会话题": "Unit 6 话题·社会",
      "Unit 9 场景线·工作场景任务链": "Unit 7 场景·工作任务",
      "Unit 4 话题线·观点话题": "Unit 8 话题·观点",
      "Unit 10 场景线·学习与社交场景": "Unit 9 场景·学习社交",
      "Unit 11 场景线·对话结构替换": "Unit 10 场景·对话结构替换",
      "Unit 6 场景线·场景口语": "Unit 11 场景·十场景速练",
      "Unit 12 从复述到自由表达": "Unit 12 自由表达",
    },
    order: SPEAKING_TARGET.units.map((u) => u.title),
  },
  "写作课": {
    aliases: {
      "Unit 1 句子骨架：先写对一句": "Unit 1 句子·先写对一句",
      "Unit 3 PEEL 段落：观点有骨架": "Unit 2 PEEL·段落骨架",
      "Unit 2 连接逻辑：把句子组织起来": "Unit 3 连接产出·引用连接词表",
      "Unit 4 邮件写作：目的先行": "Unit 4 篇章·邮件",
      "Unit 5 观点文：说清立场": "Unit 5 篇章·观点文",
      "Unit 6 问题描述与摘要：说清事情": "Unit 6 篇章·问题描述与摘要",
      "Unit 9 范文结构模仿": "Unit 7 篇章·范文结构模仿",
      "Unit 7 高频纠错：写对细节": "Unit 8 纠错·高频细节",
      "Unit 10 纠错例型自查": "Unit 9 纠错·例型自查",
      "Unit 8 输出爬坡：从5句到300词": "Unit 10 爬坡·5句到300词",
      "连接词·顺序": "附录·连接词顺序（查连接词表）",
      "连接词·因果": "附录·连接词因果（查连接词表）",
      "连接词·转折对比": "附录·连接词转折对比（查连接词表）",
      "连接词·让步": "附录·连接词让步（查连接词表）",
      "连接词·目的与条件": "附录·连接词目的条件（查连接词表）",
      "连接词·总结与递进": "附录·连接词总结递进（查连接词表）",
      "连接词·位置与标点": "附录·连接词位置标点（查连接词表）",
    },
    order: WRITING_TARGET.unitOrder ?? [],
  },
  "拼读解码课": {
    aliases: {
      "Unit 8 音素与拼写对应总览": "Unit 1 音素与拼写对应",
      "Unit 1 元音组判型": "Unit 2 拼写对应·元音组判型",
      "Unit 2 辅音组与不发音字母": "Unit 3 拼写对应·辅音组与不发音",
      "Unit 9 六大音节类型": "Unit 4 六大音节判型",
      "Unit 6 切分训练": "Unit 5 切分训练",
      "Unit 3 重音后缀": "Unit 6 重音·后缀互链构词法",
      "Unit 4 ough 九词": "Unit 7 例外整记·ough",
      "Unit 5 高频不规则词": "Unit 8 例外整记·高频不规则词",
      "Unit 10 七步解码流程": "Unit 9 七步解码流程",
      "Unit 7 错题归因": "Unit 10 错题归因",
      "Unit 11 拼读自测与结业标准": "Unit 11 自测与结业标准",
    },
    order: PHONICS_TARGET.unitOrder ?? [],
  },
  "阅读课": {
    aliases: {
      "Unit 1 精读示范": "Unit 1 工具箱·精读示范",
      "Unit 2 入门短文": "Unit 2 入门短文·精读焦点",
      "Unit 3 泛读与复述": "Unit 3 工具箱·泛读复述猜词",
      "Unit 4 进阶短文": "Unit 4 进阶短文·泛读焦点",
      "Unit 5 篇章逻辑与长句": "Unit 5 工具箱·篇章长句",
      "Unit 6 挑战短文": "Unit 6 挑战短文·篇章焦点",
      "Unit 7 新闻与技术文档": "Unit 7 新闻与技术文档",
    },
    order: [
      "Unit 1 工具箱·精读示范", "Unit 2 入门短文·精读焦点",
      "Unit 3 工具箱·泛读复述猜词", "Unit 4 进阶短文·泛读焦点",
      "Unit 5 工具箱·篇章长句", "Unit 6 挑战短文·篇章焦点",
      "Unit 7 新闻与技术文档",
    ],
  },
  "听力课": {
    aliases: {
      "Unit 1 精听七步": "Unit 1 精听",
      "Unit 4 连读弱读规律": "Unit 2 连读弱读（查拼读法）",
      "Unit 3 影子跟读": "Unit 3 影子跟读",
      "Unit 2 泛听与材料选择": "Unit 4 泛听",
      "Unit 5 发音训练与听力自测": "Unit 5 自测",
    },
    order: [
      "Unit 1 精听", "Unit 2 连读弱读（查拼读法）", "Unit 3 影子跟读",
      "Unit 4 泛听", "Unit 5 自测",
    ],
  },
};

async function applyOrganicIntegration(
  ctx: Ctx,
): Promise<{ renamedUnits: number; movedRefs: number; dedupedRefs: number }> {
  const db = ctx.db<typeof schema>();
  let renamedUnits = 0;
  let movedRefs = 0;
  let dedupedRefs = 0;
  const courses = await db.select().from(schema.courses);
  for (const [name, plan] of Object.entries(ORGANIC_PLANS)) {
    const course =
      courses.find((c) => c.name === name && c.archived === 0) ??
      courses.find((c) => c.name === name);
    if (!course) continue;
    const units = await db
      .select()
      .from(schema.courseUnits)
      .where(eq(schema.courseUnits.courseId, course.id));
    const byTitle = new Map(units.map((u) => [u.title, u]));
    for (const [oldTitle, newTitle] of Object.entries(plan.aliases)) {
      const oldUnit = byTitle.get(oldTitle);
      if (!oldUnit || oldTitle === newTitle) continue;
      const existing = byTitle.get(newTitle);
      if (!existing) {
        await db
          .update(schema.courseUnits)
          .set({ title: newTitle })
          .where(eq(schema.courseUnits.id, oldUnit.id));
        byTitle.delete(oldTitle);
        byTitle.set(newTitle, { ...oldUnit, title: newTitle });
        renamedUnits += 1;
      } else {
        // 新旧单元并存：引用移入新单元，旧空单元保留（删除候选）。
        const refs = await db
          .select()
          .from(schema.courseItems)
          .where(eq(schema.courseItems.courseId, course.id));
        for (const ref of refs) {
          if (ref.unitId === oldUnit.id) {
            await db
              .update(schema.courseItems)
              .set({ unitId: existing.id })
              .where(eq(schema.courseItems.id, ref.id));
            movedRefs += 1;
          }
        }
      }
    }
    // 单元序 + 条目序与计划一致；同课重复引用去重（保留最早）。
    const unitsNow = await db
      .select()
      .from(schema.courseUnits)
      .where(eq(schema.courseUnits.courseId, course.id));
    const rank = (title: string) => {
      const i = plan.order.indexOf(title);
      return i < 0 ? plan.order.length + 100 : i;
    };
    const sorted = [...unitsNow].sort(
      (a, b) => rank(a.title) - rank(b.title) || a.sortOrder - b.sortOrder,
    );
    for (const [i, unit] of sorted.entries()) {
      if (unit.sortOrder !== i) {
        await db
          .update(schema.courseUnits)
          .set({ sortOrder: i })
          .where(eq(schema.courseUnits.id, unit.id));
      }
    }
    const unitRank = new Map(sorted.map((u, i) => [u.id, i]));
    const items = await db
      .select()
      .from(schema.courseItems)
      .where(eq(schema.courseItems.courseId, course.id))
      .orderBy(asc(schema.courseItems.sortOrder), asc(schema.courseItems.id));
    const seen = new Set<string>();
    const kept: typeof items = [];
    for (const item of items) {
      const key = `${item.kind}:${item.itemId}`;
      if (seen.has(key)) {
        await db
          .delete(schema.courseItems)
          .where(eq(schema.courseItems.id, item.id));
        dedupedRefs += 1;
        continue;
      }
      seen.add(key);
      kept.push(item);
    }
    const reordered = [...kept].sort(
      (a, b) =>
        (unitRank.get(a.unitId ?? "") ?? 999) -
          (unitRank.get(b.unitId ?? "") ?? 999) ||
        a.sortOrder - b.sortOrder,
    );
    for (const [i, item] of reordered.entries()) {
      if (item.sortOrder !== i) {
        await db
          .update(schema.courseItems)
          .set({ sortOrder: i })
          .where(eq(schema.courseItems.id, item.id));
      }
    }
  }
  return { renamedUnits, movedRefs, dedupedRefs };
}

/**
 * 执行三批重构（幂等）。首跑：建合并课/导学课、复制引用、连接词
 * 入写作、旧课归档、备考唯一在学（每日量不动）。复跑只补缺失，
 * 不再强制在学（用户之后加入的支线不被冲掉）。
 */
export async function restructureCourses(ctx: Ctx): Promise<RestructureReport> {
  const db = ctx.db<typeof schema>();
  // 先确保来源课齐全（幂等导入；已有同名跳过，不动进度）。
  await importBookCourses(ctx);
  await importRootsCourse(ctx);
  await ensureBuiltinCourses(ctx);

  const allCourses = await db.select().from(schema.courses);
  const byName = new Map<string, (typeof allCourses)[number]>();
  for (const c of allCourses) {
    const prev = byName.get(c.name);
    if (!prev || (prev.archived !== 0 && c.archived === 0)) byName.set(c.name, c);
  }
  const mergedExist = ["构词与猜词", "句法与造句", "口语产出"].every(
    (name) => byName.has(name),
  );
  const oldArchived = Object.keys(ARCHIVED_COURSE_MAP).every((name) => {
    const c = byName.get(name);
    return !c || c.archived !== 0;
  });
  const guideRow = byName.get(GUIDE_COURSE_NAME);
  const guideArchivedBefore = !guideRow || guideRow.archived !== 0;
  const readingRow = byName.get("阅读课");
  const passageRefsBefore = readingRow
    ? (await db.select().from(schema.courseItems).where(eq(schema.courseItems.courseId, readingRow.id)))
        .filter((r) => r.itemId.startsWith("passage-article-")).length
    : 0;
  const already =
    mergedExist && oldArchived && guideArchivedBefore && passageRefsBefore >= ARTICLES.length;
  const firstRun = !mergedExist;

  // 条目类型对齐三面孔：词族树/拆词链/学科词族与拼读判型卡是
  // 任务不是查阅卡（分类真值 item-types.ts 已更新，存量行同步）。
  let reclassified = 0;
  const customRows = await db.select().from(schema.customItems);
  for (const row of customRows) {
    const isTreeTask =
      row.itemType === "root" &&
      (row.word.startsWith("词族树") ||
        row.word.startsWith("拆词链") ||
        row.word.startsWith("学科词族"));
    const isPhonicsTask = row.itemType === "rule" && row.taskType === "phonics";
    if (isTreeTask || isPhonicsTask) {
      await db
        .update(schema.customItems)
        .set({ itemType: "task" })
        .where(eq(schema.customItems.id, row.id));
      reclassified += 1;
    }
  }

  const maps = await loadProgressMaps(ctx);
  const titleOf = async (ref: CourseRef): Promise<string> => {
    if (ref.kind === "custom") return maps.customItems.get(ref.itemId)?.word ?? "";
    const display = await resolveRefDisplay(ref, maps);
    return display?.title ?? "";
  };

  // 来源课引用缓存（按课名）。
  const sourceRefsCache = new Map<string, CourseRef[]>();
  const sourceRefs = async (courseName: string): Promise<CourseRef[]> => {
    const cached = sourceRefsCache.get(courseName);
    if (cached) return cached;
    const course = byName.get(courseName);
    const refs = course ? await courseRefs(ctx, course) : [];
    sourceRefsCache.set(courseName, refs);
    return refs;
  };

  const tombstoned = await tombstonedCourseNames(ctx);
  const organicPre = await applyOrganicIntegration(ctx);
  const createdCourses: string[] = [];
  let copiedRefs = 0;
  let dedupedRefs = 0;
  const now = new Date();

  for (const target of TARGETS) {
    // 删除墓碑：用户删掉的目标课不被重构复活（显式重建才清除）。
    if (tombstoned.has(target.name) && !byName.has(target.name)) continue;
    // 重建后的口语/写作（条目 id skill-*）不再复制旧课引用进来。
    if (target.name === "口语产出" || target.name === "写作课") {
      const existingTarget = byName.get(target.name);
      if (existingTarget) {
        const refsNow = await db.select().from(schema.courseItems)
          .where(eq(schema.courseItems.courseId, existingTarget.id));
        if (refsNow.some((r) => r.itemId.startsWith("skill-speaking-") || r.itemId.startsWith("skill-writing-"))) continue;
      }
    }
    let course = byName.get(target.name);
    if (!course) {
      const maxSort = (await db.select({ sortOrder: schema.courses.sortOrder }).from(schema.courses))
        .reduce((m, r) => Math.max(m, r.sortOrder), 0);
      const id = uid("course");
      await db.insert(schema.courses).values({
        id,
        name: target.name,
        type: "custom",
        builtinKey: null,
        courseType: "skill",
        sourceKind: "material",
        courseRole:
          target.name === GUIDE_COURSE_NAME
            ? "guide"
            : (TRAINING_COURSE_NAMES as readonly string[]).includes(target.name)
              ? "training"
              : "course",
        coverColor: target.coverColor,
        coverIcon: target.coverIcon,
        dailyAmount: target.dailyAmount,
        mode: "sync",
        sortOrder: maxSort + 1,
        archived: 0,
        active: 0,
        createdAt: now,
        updatedAt: now,
      });
      course = (await db.select().from(schema.courses).where(eq(schema.courses.id, id)))[0];
      if (!course) throw new Error(`重构建课失败：${target.name}`);
      byName.set(target.name, course);
      createdCourses.push(target.name);
    } else if (course.archived !== 0 && firstRun && target.name !== GUIDE_COURSE_NAME) {
      // 首跑时目标课被归档则恢复可见（支线池常显）。
      await db
        .update(schema.courses)
        .set({ archived: 0, updatedAt: now })
        .where(eq(schema.courses.id, course.id));
      course = { ...course, archived: 0 };
      byName.set(target.name, course);
    }

    const existingUnits = await db
      .select()
      .from(schema.courseUnits)
      .where(eq(schema.courseUnits.courseId, course.id))
      .orderBy(asc(schema.courseUnits.sortOrder));
    const unitByTitle = new Map(existingUnits.map((u) => [u.title, u]));
    const existingItems = await db
      .select()
      .from(schema.courseItems)
      .where(eq(schema.courseItems.courseId, course.id));
    const seenRefs = new Set(existingItems.map((r) => `${r.kind}:${r.itemId}`));
    let maxItemSort = existingItems.reduce((m, r) => Math.max(m, r.sortOrder), -1);
    let maxUnitSort = existingUnits.reduce((m, u) => Math.max(m, u.sortOrder), -1);

    for (const targetUnit of target.units) {
      let unit = unitByTitle.get(targetUnit.title);
      if (!unit) {
        const id = `${course.id}-u${uid("x")}`;
        maxUnitSort += 1;
        await db.insert(schema.courseUnits).values({
          id,
          courseId: course.id,
          title: targetUnit.title,
          sortOrder: maxUnitSort,
        });
        unit = { id, courseId: course.id, title: targetUnit.title, sortOrder: maxUnitSort };
        unitByTitle.set(targetUnit.title, unit);
      }
      for (const spec of targetUnit.sources) {
        const refs = (await sourceRefs(spec.course)).filter((r) =>
          spec.units.includes(r.unitTitle),
        );
        for (const ref of refs) {
          if (spec.onlyTitles || spec.excludeTitles) {
            const title = await titleOf(ref);
            if (spec.onlyTitles && !spec.onlyTitles.includes(title)) continue;
            if (spec.excludeTitles && spec.excludeTitles.includes(title)) continue;
          }
          const key = `${ref.kind}:${ref.itemId}`;
          if (seenRefs.has(key)) {
            dedupedRefs += 1;
            continue;
          }
          seenRefs.add(key);
          maxItemSort += 1;
          await db.insert(schema.courseItems).values({
            courseId: course.id,
            unitId: unit.id,
            kind: ref.kind,
            itemId: ref.itemId,
            sortOrder: maxItemSort,
            note: ref.note,
            meaningOverride: ref.meaningOverride,
          }).onConflictDoNothing();
          copiedRefs += 1;
        }
      }
    }

    // 单元顺序对齐期望（新课按目标单元序，已有课按 unitOrder）。
    const orderTitles =
      target.unitOrder ?? target.units.map((u) => u.title);
    const unitsNow = await db
      .select()
      .from(schema.courseUnits)
      .where(eq(schema.courseUnits.courseId, course.id));
    const rank = (title: string) => {
      const i = orderTitles.indexOf(title);
      return i < 0 ? orderTitles.length + 100 : i;
    };
    const sorted = [...unitsNow].sort(
      (a, b) => rank(a.title) - rank(b.title) || a.sortOrder - b.sortOrder,
    );
    for (const [i, unit] of sorted.entries()) {
      if (unit.sortOrder !== i) {
        await db
          .update(schema.courseUnits)
          .set({ sortOrder: i })
          .where(eq(schema.courseUnits.id, unit.id));
      }
    }
    // 条目顺序与单元顺序一致（sync 队列按引用顺序推进）：按单元
    // rank + 单元内原序重排 sortOrder，引用集合不变。
    const unitRank = new Map(sorted.map((u, i) => [u.id, i]));
    const itemsNow = await db
      .select()
      .from(schema.courseItems)
      .where(eq(schema.courseItems.courseId, course.id))
      .orderBy(asc(schema.courseItems.sortOrder), asc(schema.courseItems.id));
    const reordered = [...itemsNow].sort(
      (a, b) =>
        (unitRank.get(a.unitId ?? "") ?? 999) - (unitRank.get(b.unitId ?? "") ?? 999) ||
        a.sortOrder - b.sortOrder,
    );
    for (const [i, item] of reordered.entries()) {
      if (item.sortOrder !== i) {
        await db
          .update(schema.courseItems)
          .set({ sortOrder: i })
          .where(eq(schema.courseItems.id, item.id));
      }
    }
  }

  // 旧课归档隐藏（不物理删除，进度可达；已归档的不重复计）。
  const archivedCourses: string[] = [];
  for (const name of Object.keys(ARCHIVED_COURSE_MAP)) {
    const course = byName.get(name);
    if (course && course.archived === 0) {
      await db
        .update(schema.courses)
        .set({ archived: 1, active: 0, updatedAt: now })
        .where(eq(schema.courses.id, course.id));
      archivedCourses.push(name);
    }
  }

  const five = await applyFiveTables(ctx, now);
  const organicPost = await applyOrganicIntegration(ctx);

  // 首跑收口：备考主课唯一在学、当前课不落在已归档旧课上。
  // 每日量不动（备考每日 12 保持用户设置原样）。
  const settings = await loadSettings(ctx);
  if (firstRun) {
    const exam = byName.get("备考目标课");
    const rows = await db.select().from(schema.courses);
    for (const row of rows) {
      const shouldActive = exam ? row.id === exam.id : row.active !== 0;
      if ((row.active !== 0) !== shouldActive) {
        await db
          .update(schema.courses)
          .set({ active: shouldActive ? 1 : 0, updatedAt: now })
          .where(eq(schema.courses.id, row.id));
      }
    }
    if (exam && exam.archived !== 0) {
      await db
        .update(schema.courses)
        .set({ archived: 0, updatedAt: now })
        .where(eq(schema.courses.id, exam.id));
    }
    const currentRow = rows.find((r) => r.id === settings.currentCourseId);
    if (exam && (!currentRow || currentRow.archived !== 0 || ARCHIVED_COURSE_MAP[currentRow.name])) {
      await db
        .update(schema.settings)
        .set({ currentCourseId: exam.id, goalProfile: "备考", updatedAt: now })
        .where(eq(schema.settings.id, 1));
    }
  }

  // 参考面条目计数：易混 20 + 分组词缀表等只进知识总表/对照表，
  // 不进任何课程队列（条目本体与进度保留在归档课）。
  let referenceOnlyRefs = 0;
  const wordformRefs = await sourceRefs("构词法课");
  referenceOnlyRefs += wordformRefs.filter(
    (r) => r.unitTitle === "Unit 3 易混词辨析",
  ).length;
  const rootsRefs = await sourceRefs("词根词缀课");
  for (const ref of rootsRefs) {
    const title = await titleOf(ref);
    if (
      ["启蒙10词缀", "否定前缀辨析", "⭐优先10词缀"].includes(title) ||
      title.startsWith("学术前缀") ||
      title.startsWith("后缀·") ||
      title.startsWith("易混提醒")
    ) {
      referenceOnlyRefs += 1;
    }
  }

  const freshMaps = await loadProgressMaps(ctx);
  const targets: RestructureReport["targets"] = [];
  for (const name of [...SKILL_COURSE_NAMES, GUIDE_COURSE_NAME]) {
    const course = (await db.select().from(schema.courses)).find(
      (c) => c.name === name && c.archived === 0,
    );
    if (!course) continue;
    const refs = await courseRefs(ctx, course);
    const summary = summarizeRefs(
      refs,
      freshMaps,
      course.dailyAmount,
      "2026-12-21",
      dueBeforeFor("2026-12-21", -480),
    );
    targets.push({
      name,
      total: summary.total,
      reference: summary.reference,
      units: summary.unitCount,
    });
  }
  const finalRows = await db.select().from(schema.courses);
  const finalSettings = await loadSettings(ctx);
  const current = finalRows.find((r) => r.id === finalSettings.currentCourseId);
  return {
    already,
    createdCourses,
    archivedCourses,
    copiedRefs,
    dedupedRefs,
    referenceOnlyRefs,
    reclassified,
    targets,
    activeCourses: finalRows
      .filter((r) => r.active !== 0 && r.archived === 0)
      .map((r) => `${r.name}·每日${r.dailyAmount}`),
    currentCourseName: current?.name ?? "我的当前队列",
    passageItems: five.passageItems,
    passageRefs: five.passageRefs,
    trainingCourses: five.trainingCourses,
    guideArchived: five.guideArchived,
    organic: {
      renamedUnits: organicPre.renamedUnits + organicPost.renamedUnits,
      movedRefs: organicPre.movedRefs + organicPost.movedRefs,
      dedupedRefs: organicPre.dedupedRefs + organicPost.dedupedRefs,
      deletionCandidates: DELETION_CANDIDATES.map(
        (d) => `${d.item}（${d.reason}；保留：${d.keptAs}）`,
      ),
    },
  };
}

/**
 * 五表重构落地（幂等）：训练区/导学角色同步、24 篇短文建为阅读课
 * 条目并按示范→入门→泛读→进阶→篇章→挑战→新闻重排单元。
 * 零删除：只移动引用 unit_id、新增短文条目与引用（单独报账）。
 */
async function applyFiveTables(
  ctx: Ctx,
  now: Date,
): Promise<{ passageItems: number; passageRefs: number; trainingCourses: string[]; guideArchived: boolean }> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.courses);
  const byName = new Map<string, (typeof rows)[number]>();
  for (const c of rows) {
    const prev = byName.get(c.name);
    if (!prev || (prev.archived !== 0 && c.archived === 0)) byName.set(c.name, c);
  }
  const roleOf = (name: string): "course" | "training" | "guide" =>
    name === GUIDE_COURSE_NAME
      ? "guide"
      : (TRAINING_COURSE_NAMES as readonly string[]).includes(name)
        ? "training"
        : "course";
  for (const name of [...SKILL_COURSE_NAMES, GUIDE_COURSE_NAME]) {
    const course = byName.get(name);
    if (!course) continue;
    const role = roleOf(name);
    const chainOf: Record<string, string> = {
      "阅读课": "reading", "听力课": "listening", "口语产出": "speaking",
      "写作课": "writing", "句法与造句": "syntax",
    };
    const chain = chainOf[name] ?? null;
    if (course.courseRole !== role || course.courseType !== "skill" || (chain && course.skillChain !== chain)) {
      await db
        .update(schema.courses)
        .set({
          courseRole: role, courseType: "skill", updatedAt: now,
          ...(chain ? { skillChain: chain as typeof course.skillChain } : {}),
        })
        .where(eq(schema.courses.id, course.id));
    }
  }

  let passageItems = 0;
  let passageRefs = 0;
  const reading = byName.get("阅读课");
  const readingUnitsNow = reading
    ? await db.select().from(schema.courseUnits).where(eq(schema.courseUnits.courseId, reading.id))
    : [];
  const readingRebuilt = readingUnitsNow.some((u) => u.title.includes("精读焦点"));
  if (reading && !readingRebuilt) {
    const existingItems = await db.select().from(schema.customItems);
    const itemById = new Map(existingItems.map((x) => [x.id, x]));
    for (const article of ARTICLES) {
      const id = `passage-article-${article.id}`;
      const payload = {
        articleId: article.id,
        title: article.title,
        titleZh: article.titleZh,
        level: article.level,
        topic: article.topic,
        sentences: article.sentences.map(([en, zh]) => ({ en, zh })),
        gist: {
          question: article.gist.question,
          options: article.gist.options,
          answerIndex: article.gist.answer,
        },
      };
      const hash = contentHash("passage", article.title, payload);
      const existing = itemById.get(id);
      if (!existing) {
        await db.insert(schema.customItems).values({
          id,
          word: `${article.title} · ${article.titleZh}`,
          ipaUk: "",
          ipaUs: "",
          meaningsZh: `${article.level} · ${article.topic}`,
          exampleEn: article.sentences[0]?.[0] ?? "",
          exampleZh: article.sentences[0]?.[1] ?? "",
          sourceCourseId: reading.id,
          itemType: "passage",
          taskType: "passage",
          payloadJson: JSON.stringify(payload),
          contentHash: hash,
          createdAt: now,
        });
        passageItems += 1;
      } else if (existing.itemType !== "passage" || !existing.payloadJson) {
        await db
          .update(schema.customItems)
          .set({
            itemType: "passage",
            taskType: "passage",
            payloadJson: JSON.stringify(payload),
            contentHash: hash,
          })
          .where(eq(schema.customItems.id, id));
      }
    }

    // 阅读课单元重排：旧单元引用按映射移动，短文按等级入新单元。
    const unitMap: Record<string, string> = {
      "Unit 1 精读流程": "Unit 1 工具箱·精读示范",
      "Unit 9 精读示范拆解法": "Unit 1 工具箱·精读示范",
      "Unit 2 复述四格": "Unit 3 工具箱·泛读复述猜词",
      "Unit 3 泛读抓主旨": "Unit 3 工具箱·泛读复述猜词",
      "Unit 6 与短文互练": "Unit 3 工具箱·泛读复述猜词",
      "Unit 7 阅读阶梯与选材": "Unit 3 工具箱·泛读复述猜词",
      "Unit 8 篇章逻辑：段落与指代": "Unit 5 工具箱·篇章长句",
      "Unit 5 长句拆解": "Unit 5 工具箱·篇章长句",
      "Unit 4 猜词策略": "Unit 5 工具箱·篇章长句",
      "Unit 10 新闻与技术文档阅读": "Unit 7 新闻与技术文档",
    };
    const levelUnit: Record<string, string> = {
      入门: "Unit 2 入门短文·精读焦点",
      进阶: "Unit 4 进阶短文·泛读焦点",
      挑战: "Unit 6 挑战短文·篇章焦点",
    };
    const oldUnits = await db
      .select()
      .from(schema.courseUnits)
      .where(eq(schema.courseUnits.courseId, reading.id));
    const unitIdByTitle = new Map(oldUnits.map((u) => [u.title, u.id]));
    const ensureUnit = async (title: string, sortOrder: number): Promise<string> => {
      const existingId = unitIdByTitle.get(title);
      if (existingId) return existingId;
      const id = uid("unit");
      await db.insert(schema.courseUnits).values({
        id, courseId: reading.id, title, sortOrder,
      });
      unitIdByTitle.set(title, id);
      return id;
    };
    const unitOrder = [
      "Unit 1 工具箱·精读示范", "Unit 2 入门短文·精读焦点", "Unit 3 工具箱·泛读复述猜词",
      "Unit 4 进阶短文·泛读焦点", "Unit 5 工具箱·篇章长句", "Unit 6 挑战短文·篇章焦点",
      "Unit 7 新闻与技术文档",
    ];
    for (const [i, title] of unitOrder.entries()) await ensureUnit(title, i);
    const refs = await db
      .select()
      .from(schema.courseItems)
      .where(eq(schema.courseItems.courseId, reading.id));
    const titleByUnitId = new Map(oldUnits.map((u) => [u.id, u.title]));
    const refItemIds = new Set(refs.map((r) => r.itemId));
    let sort = refs.reduce((m, r) => Math.max(m, r.sortOrder), 0);
    for (const ref of refs) {
      const oldTitle = ref.unitId ? titleByUnitId.get(ref.unitId) : undefined;
      const newTitle = oldTitle ? unitMap[oldTitle] : undefined;
      if (newTitle) {
        const newUnitId = unitIdByTitle.get(newTitle);
        if (newUnitId && newUnitId !== ref.unitId) {
          await db
            .update(schema.courseItems)
            .set({ unitId: newUnitId })
            .where(eq(schema.courseItems.id, ref.id));
        }
      }
    }
    for (const article of ARTICLES) {
      const itemId = `passage-article-${article.id}`;
      if (refItemIds.has(itemId)) continue;
      sort += 1;
      await db.insert(schema.courseItems).values({
        courseId: reading.id,
        unitId: unitIdByTitle.get(levelUnit[article.level] ?? "Unit 2 入门短文·精读焦点") ?? null,
        kind: "custom",
        itemId,
        sortOrder: sort,
        note: null,
        meaningOverride: null,
      }).onConflictDoNothing();
      passageRefs += 1;
    }
    // 单元序落地：按新单元顺序重编号引用 sortOrder（详情/队列同序）。
    const finalRefs = await db
      .select()
      .from(schema.courseItems)
      .where(eq(schema.courseItems.courseId, reading.id));
    const unitRank = new Map(
      unitOrder.map((title, i) => [unitIdByTitle.get(title), i]),
    );
    const sorted = [...finalRefs].sort(
      (a, b) =>
        (unitRank.get(a.unitId ?? "") ?? 99) - (unitRank.get(b.unitId ?? "") ?? 99) ||
        a.sortOrder - b.sortOrder,
    );
    for (const [i, ref] of sorted.entries()) {
      if (ref.sortOrder !== i + 1) {
        await db
          .update(schema.courseItems)
          .set({ sortOrder: i + 1 })
          .where(eq(schema.courseItems.id, ref.id));
      }
    }
  }
  const guide = byName.get(GUIDE_COURSE_NAME);
  return {
    passageItems,
    passageRefs,
    trainingCourses: [...TRAINING_COURSE_NAMES],
    guideArchived: !guide || guide.archived !== 0,
  };
}

// ---------- 知识五表（查+练一体，内容单份真值） ----------

export interface ReferenceSection {
  id: string;
  title: string;
  note: string;
  rows: RegistryRow[];
}

/** 知识五表：拼读法/构词法/造句法/功能词表/连接词表。 */
export type ReferenceKind =
  | "phonics"
  | "wordform"
  | "syntax"
  | "function"
  | "connectors";

/** 旧 kind 兼容：confusable→构词法附录，method 已删除→构词法。 */
export function normalizeReferenceKind(kind: string): ReferenceKind {
  if (kind === "confusable" || kind === "method") return "wordform";
  if (["phonics", "wordform", "syntax", "function", "connectors"].includes(kind)) {
    return kind as ReferenceKind;
  }
  return "wordform";
}

export const REFERENCE_META: Record<
  ReferenceKind,
  { title: string; subtitle: string; practiceLabel: string; containerName: string }
> = {
  phonics: {
    title: "拼读法",
    subtitle: "音素→拼写→音节→重音→连读弱读→例外整记",
    practiceLabel: "判型切分",
    containerName: "拼读解码课",
  },
  wordform: {
    title: "构词法",
    subtitle: "拆词五步 · 筛选后 412 标签库（源自全书 465）· 猜词阶梯",
    practiceLabel: "词族猜词",
    containerName: "构词与猜词",
  },
  syntax: {
    title: "造句法",
    subtitle: "30项地图 · 骨架→动词→名词→扩展→篇章连接",
    practiceLabel: "长句造句",
    containerName: "句法与造句",
  },
  function: {
    title: "功能词表",
    subtitle: "动词零件 be/have/do · 名词零件冠词介词代词 · the/a/of/to 归位",
    practiceLabel: "填空整合",
    containerName: "句法与造句",
  },
  connectors: {
    title: "连接词表",
    subtitle: "逻辑 · 语法身份 · 位置标点三维 · 举例独立",
    practiceLabel: "逻辑串段",
    containerName: "写作课",
  },
};

/**
 * 知识五表内容：只引用概念注册表（concepts.ts canonical），
 * 不再平行清单。查阅面不记账、不排队；「练」面走判分池。
 */
export async function referenceTable(kind: ReferenceKind): Promise<{
  title: string;
  subtitle: string;
  sections: ReferenceSection[];
}> {
  const meta = REFERENCE_META[kind];
  const sections = registrySections(kind);
  if (kind === "connectors") {
    sections.push(await logicChunkSection());
  }
  return {
    title: meta.title,
    subtitle: meta.subtitle,
    sections,
  };
}

/**
 * 词块库「逻辑连接」45 块的引用分区（双向关联，不合并两表）：
 * 释义/例句运行时引自词块库单份真值，行上标注「词块」并带
 * refId 跳词块详情；分区/锚点来自 LOGIC_CHUNK_ANCHORS 引用表。
 * 搜索可搜到 and so on / as soon as / except for 等常用块。
 */
async function logicChunkSection(): Promise<ReferenceSection> {
  const ds = await dataset();
  const sectionOf = new Map(
    conceptsForTable("connectors").map((c) => [c.name, c.section]),
  );
  const rows: RegistryRow[] = ds.chunks
    .filter((chunk) => chunk.chunkType === "逻辑连接")
    .map((chunk) => {
      const anchor = LOGIC_CHUNK_ANCHORS[chunk.chunk] ?? "";
      const section = sectionOf.get(anchor) ?? "";
      return {
        term: chunk.chunk,
        note: `${chunk.meaningsZh}｜词块·逻辑连接 → ${section}（锚点条目 ${anchor}）`,
        example: chunk.example1En,
        exampleZh: chunk.example1Zh,
        badge: "词块",
        refKind: "chunk" as const,
        refId: chunk.id,
        refSection: section,
        refAnchor: anchor,
      };
    });
  return {
    id: "connectors-logic-chunks",
    title: "词块库 · 逻辑连接（双向关联）",
    note: "词块整块记忆、连接词表查逻辑与标点，定位不同不合并：此处只引用词块库 45 块，点开进词块详情；词块详情的「知识关联」可跳回对应分区锚点。",
    rows,
  };
}

/** 五表判分池：容器课引用按表过滤（查阅卡不进判分）。 */
async function referencePool(
  ctx: Ctx,
  kind: ReferenceKind,
): Promise<{ course: typeof schema.courses.$inferSelect | null; refs: CourseRef[] }> {
  const db = ctx.db<typeof schema>();
  const meta = REFERENCE_META[kind];
  const rows = await db.select().from(schema.courses);
  const course =
    rows.find((c) => c.name === meta.containerName && c.archived === 0) ??
    rows.find((c) => c.name === meta.containerName) ??
    null;
  if (!course) return { course: null, refs: [] };
  const maps = await loadProgressMaps(ctx);
  let refs = await courseRefs(ctx, course);
  const isReference = (ref: CourseRef) => {
    if (ref.kind !== "custom") return false;
    const item = maps.customItems.get(ref.itemId);
    return Boolean(item && isReferenceItemType(item.itemType));
  };
  refs = refs.filter((ref) => !isReference(ref));
  if (kind === "syntax") {
    // 显式 owner（concepts 注册表），废弃标题关键词切分。
    refs = refs.filter((ref) => SYNTAX_UNIT_TITLES.has(ref.unitTitle));
  } else if (kind === "function") {
    refs = refs.filter((ref) => FUNCTION_UNIT_TITLES.has(ref.unitTitle));
  } else if (kind === "connectors") {
    refs = refs.filter((ref) => ref.unitTitle.includes("连接词"));
  } else if (kind === "wordform") {
    // 易混 20 组在归档构词法课里，按标题补进判分池（同 id 同账）。
    const byTitle = new Map(
      [...maps.customItems.values()].map((x) => [x.word, x]),
    );
    const have = new Set(refs.map((r) => r.itemId));
    for (const title of CONFUSABLE_TITLES) {
      const item = byTitle.get(title);
      if (item && !have.has(item.id)) {
        refs.push({
          kind: "custom",
          itemId: item.id,
          unitId: "",
          unitTitle: "附录 · 易混对照",
          sortOrder: refs.length,
          note: null,
          meaningOverride: null,
        });
      }
    }
  }
  return { course, refs };
}

/** 五表「练」面状态：容器、到期数、已学/总数（进度徽章口径）。 */
export async function referencePracticeState(
  ctx: Ctx,
  kind: ReferenceKind,
  localDate: string,
  tzOffsetMinutes: number | undefined,
) {
  const meta = REFERENCE_META[kind];
  const { course, refs } = await referencePool(ctx, kind);
  const maps = await loadProgressMaps(ctx);
  const dueBefore = dueBeforeFor(localDate, tzOffsetMinutes);
  let due = 0;
  let learned = 0;
  for (const ref of refs) {
    const p = progressOf(ref, maps);
    if (isDue(p, dueBefore)) due += 1;
    if (p && (p.reps > 0 || p.familiarity === "known")) learned += 1;
  }
  return {
    courseId: course?.id ?? null,
    courseName: meta.containerName,
    practiceLabel: meta.practiceLabel,
    due,
    learned,
    total: refs.length,
  };
}

/**
 * 五表判分取条：到期 → 未学 → 其余，层级顺序保留、同层内洗牌，
 * 未结算退出重进不再恒定同一组前 8 条；已结算条目进度不回退
 * （结算后层级自然变化）。结算走 gradeItem 一本账。
 * 答案不在取条阶段提前渲染（判分题客户端作答后才揭示说明）。
 */
export async function referencePracticeItems(
  ctx: Ctx,
  kind: ReferenceKind,
  localDate: string,
  tzOffsetMinutes: number | undefined,
  limit = 8,
) {
  const { refs } = await referencePool(ctx, kind);
  return pickPracticeItems(ctx, refs, localDate, tzOffsetMinutes, limit);
}

async function pickPracticeItems(
  ctx: Ctx,
  refs: CourseRef[],
  localDate: string,
  tzOffsetMinutes: number | undefined,
  limit: number,
) {
  const db = ctx.db<typeof schema>();
  const maps = await loadProgressMaps(ctx);
  const dueBefore = dueBeforeFor(localDate, tzOffsetMinutes);
  const rank = (ref: CourseRef) => {
    const p = progressOf(ref, maps);
    if (isDue(p, dueBefore)) return 0;
    if (!p || (p.reps === 0 && p.familiarity !== "known")) return 1;
    return 2;
  };
  // 层内洗牌：到期优先的层级顺序不变，同层随机取条。
  const picked = [0, 1, 2]
    .flatMap((tier) => shuffle(refs.filter((ref) => rank(ref) === tier)))
    .slice(0, Math.max(1, Math.min(limit, 20)));
  const sentenceRows = await db.select().from(schema.userSentences);
  const sentenceByKey = new Map(
    sentenceRows.map((r) => [`${r.kind}:${r.itemId}`, r.sentence]),
  );
  const items = [];
  for (const ref of picked) {
    const display = await resolveRefDisplay(ref, maps);
    if (!display) continue;
    const p = progressOf(ref, maps);
    const custom = ref.kind === "custom" ? maps.customItems.get(ref.itemId) : undefined;
    items.push({
      kind: ref.kind,
      itemId: ref.itemId,
      title: display.title,
      ipaUk: display.ipaUk,
      ipaUs: display.ipaUs,
      cefr: display.cefr,
      meaningsZh: display.meaningsZh,
      exampleEn: display.exampleEn,
      exampleZh: display.exampleZh,
      example2En: display.example2En,
      example2Zh: display.example2Zh,
      facet: display.facet,
      note: ref.note,
      unitTitle: ref.unitTitle,
      itemType: custom?.itemType ?? null,
      taskType: custom?.taskType ?? null,
      skillChain: custom?.skillChain ?? null,
      payloadJson: custom?.payloadJson ?? null,
      isNew: !p || (p.reps === 0 && p.familiarity !== "known"),
      suggestedDepth: "D2",
      progress: withSentence(
        progressOut(p),
        sentenceByKey.get(`${ref.kind}:${ref.itemId}`),
      ),
      // 已学未到期条目属提前练习：记得/秒懂预览为复习日不变。
      gradePreviews: gradePreviews(
        srsStateOf(p),
        display.cefr,
        gradeEventType(p, dueBefore) === "practice",
      ),
    });
  }
  return items;
}

/** 易混辨析（构词法附录判分）：兼容旧动作名。 */
export async function confusablePracticeItems(
  ctx: Ctx,
  localDate: string,
  tzOffsetMinutes: number | undefined,
  limit = 6,
) {
  const { refs } = await referencePool(ctx, "wordform");
  const confusable = refs.filter((r) => r.unitTitle.includes("易混"));
  return pickPracticeItems(
    ctx,
    confusable.length > 0 ? confusable : refs,
    localDate,
    tzOffsetMinutes,
    limit,
  );
}
