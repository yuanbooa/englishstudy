// 「词根词缀课」（2026-12-21）：五张词根词缀图谱原创重组为分层课程。
// 与构词法课分工：构词法课已有 30 前后缀单条 + 易混 + 连接词，本课补
// 「词根」一半与词缀系统分组，不重复建单条前后缀。36 词根按首次出现
// 阶段分单元（启蒙 10 / 进阶新增 8 / 学术新增 12 / 高频补全 6），
// 每根一条自定义卡（核心义 + 词族 4 词）+ 一条词族锚点词引用基座
// （进度全局一份，同词多课只学一次）；词缀按系统分组、单词树 10 棵、
// 猜词拆解 8 条均为判分任务条目。全部 sync、每日 8、不设当前、
// 不加入在学不计负荷；幂等追加缺失单元，导入批次可撤销。
import type { Ctx } from "@hatch/space-sdk";
import { eq } from "drizzle-orm";
import {
appendImportToCourse,
importCommit,
type ImportDecision,
} from "./courses";
import { dataset } from "./dataset";
import { AFFIX_GROUPS, GUESS_BANK, ROOTS, WORD_TREES, type RootDef } from "./roots-data";
import * as schema from "./schema";
import { tombstonedCourseNames } from "./tombstones";
import type { PresetEntry, PresetUnit } from "./writing-course";

export const ROOTS_COURSE_NAME = "词根词缀课";

const m = (term: string, note: string): PresetEntry => ({ term, note });
const c = (term: string, note: string, exampleEn?: string): PresetEntry => ({
  term,
  note,
  exampleEn,
  custom: true,
});

function rootEntries(roots: RootDef[]): PresetEntry[] {
  const out: PresetEntry[] = [];
  for (const r of roots) {
    const familyText = r.family.map(([w, zh]) => `${w} ${zh}`).join(" · ");
    out.push(
      c(
        `词根 ${r.root}`,
        `${r.priority ? "⭐优先 · " : ""}${r.stage}阶段 · 核心义「${r.meaning}」。词族：${familyText}。记法：先记核心义，再用词族 4 词互相验证，阅读遇生词先找这个词根。`,
        r.family.map(([w]) => w).join(", "),
      ),
    );
    const anchor = r.family[0];
    if (anchor) {
      out.push(
        m(anchor[0], `词根 ${r.root}（${r.meaning}）的词族锚点：${familyText}。`),
      );
    }
  }
  return out;
}

function affixEntry(title: string): PresetEntry {
  const group = AFFIX_GROUPS.find((g) => g.title === title);
  if (!group) throw new Error(`词缀分组缺失：${title}`);
  return c(
    group.title,
    `${group.note} ${group.items.map((i) => `${i.affix} ${i.meaning}（${i.example}）`).join("；")}。`,
    group.items.map((i) => i.example).join(", "),
  );
}

const byStage = (stage: RootDef["stage"]) => ROOTS.filter((r) => r.stage === stage);

export const ROOTS_UNITS: PresetUnit[] = [
  {
    title: "Unit 1 启蒙·10小词根 ⭐",
    entries: [
      ...rootEntries(byStage("启蒙")),
      affixEntry("启蒙10词缀"),
    ],
  },
  {
    title: "Unit 2 进阶·8词根与拆词链",
    entries: [
      ...rootEntries(byStage("进阶")),
      c(
        "拆词链6家族",
        "从一个词联想到一串：act→action/active/activity，create→creative/creativity，decide→decision/decisive，move→movement/remove，possible→impossible/possibility，care→careful/careless/carefully。动词、名词、形容词、副词成链记，不孤立背。",
        "act, create, decide, move, possible, care",
      ),
      c(
        "猜词五步",
        "考试阅读猜词：①看前缀判方向（如 un- 不）②找词根定核心义（如 spect 看）③认后缀定词性（如 -tion 名词）④判断词性排除选项⑤代入语境验证。猜不出先标下，读完再查，不卡在一词。",
        "unhappy, inspect, information",
      ),
      c(
        "易混提醒 un- 与 in-",
        "都表示否定：un- 多用于形容词/动词（unhappy, unlock），in-/im-/il-/ir- 多用于拉丁来源形容词（incorrect, impossible, illegal, irregular），拼写随首字母变，意思相同。",
        "unhappy, impossible, illegal, irregular",
      ),
      c(
        "易混提醒 -tion 与 -sion",
        "都是名词后缀：-tion 用于大多数词（information, education），-sion 常用于以 -de/-se 结尾的词（decision, discussion）。先认词性是名词，再记拼写。",
        "information, decision",
      ),
      c(
        "易混提醒 -ful 与 -less",
        "反义后缀对：-ful 充满…的（careful 小心的），-less 无…的（careless 粗心的）。同一词干加不同后缀，意思正好相反。",
        "careful, careless, helpful, helpless",
      ),
    ],
  },
  {
    title: "Unit 3 学术·12词根",
    entries: rootEntries(byStage("学术")),
  },
  {
    title: "Unit 4 学术词缀系统",
    entries: [
      affixEntry("学术前缀·关系与方向"),
      affixEntry("学术前缀·数量程度与立场"),
      affixEntry("后缀·名词"),
      affixEntry("后缀·形容词"),
      affixEntry("后缀·动词与副词"),
      c(
        "构词推断五步",
        "学术阅读构词推断：①识别前缀看方向 ②找到词根定核心义 ③识别后缀定词性 ④判断词性（名/动/形/副）⑤推测词义代入句子验证。例：international = inter- 之间 + nation 国家 + -al 形容词 = 国际的。",
        "international, microscopic, credibility, transformation",
      ),
      c(
        "学科词族示例",
        "一个词根派生一个学科的词汇网络：bio→biology/biological/biologist，psych→psychology/psychological/psychiatry，graph→graphic/paragraph/photograph，struct→structure/construct/reconstruct/infrastructure。结合专业语境学，理解更深入。",
        "biology, psychology, graphic, structure",
      ),
    ],
  },
  {
    title: "Unit 5 高频补全·6词根与优先清单",
    entries: [
      ...rootEntries(byStage("高频补全")),
      affixEntry("否定前缀辨析"),
      c(
        "⭐优先10词缀",
        "最值得先掌握的 10 个词缀：un- 不、re- 再次、dis- 否定、in- 非、pre- 在前、-tion 名词、-ment 名词、-able 形容词、-ly 副词、-ive 形容词。高频出现，先记意思再连词族。",
        "unhappy, rewrite, disagree, incorrect, preview, action, movement, readable, quickly, active",
      ),
      c(
        "⭐优先10词根",
        "最值得先掌握的 10 组词根：act 做、form 形状、port 搬运、spect 看、dict 说、tract 拉、struct 建造、ject 投、cred 相信、gen 产生。覆盖大量常用词，先攻这 10 组。",
        "act, form, port, spect, dict, tract, struct, ject, cred, gen",
      ),
    ],
  },
  {
    title: "Unit 6 词族树练习",
    entries: WORD_TREES.map((tree) =>
      c(
        `词族树 ${tree.base}`,
        `词干 ${tree.base}（${tree.baseMeaning}）长出：${tree.branches.map((b) => `${b.word} ${b.meaning}（${b.affix}，${b.pos}）`).join(" · ")}。加上不同词缀变出新单词，先想词缀意思再选词。`,
        tree.branches.map((b) => b.word).join(", "),
      ),
    ),
  },
  {
    title: "Unit 7 猜词训练",
    entries: GUESS_BANK.slice(0, 8).map((g) =>
      c(
        `猜词拆解 ${g.word}`,
        `拆解：${g.parts}。${g.explain}，是${g.pos}，意思「${g.meaning}」。练法：先拆前缀/词根/后缀，再判词性，最后推词义代入语境验证；优先抽你的生词本真词同法拆。`,
        g.word,
      ),
    ),
  },
];

export interface RootsImportResult {
  name: string;
  already: boolean;
  courseId: string | null;
  batchId: string | null;
  units: number;
  roots: number;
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
 * 导入词根词缀课（幂等）：不存在则新建，已存在只追加缺失单元；
 * 锚点词匹配基座走引用，查不到降级自定义保证零跳过（同课已有
 * 引用去重除外）。不设当前、不加入在学、不动备考与任何进度。
 */
export async function importRootsCourse(ctx: Ctx): Promise<RootsImportResult> {
  const db = ctx.db<typeof schema>();
  const { words, chunks, patterns } = await dataset();
  const baseTitles = new Set<string>([
    ...words.map((w) => w.word.toLowerCase()),
    ...chunks.map((ch) => ch.chunk.toLowerCase()),
    ...patterns.map((p) => p.pattern.toLowerCase()),
  ]);
  const decisions: ImportDecision[] = [];
  for (const unit of ROOTS_UNITS) {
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
    .select({ id: schema.courses.id })
    .from(schema.courses)
    .where(eq(schema.courses.name, ROOTS_COURSE_NAME));
  const existingId = existing[0]?.id;
  if (!existingId && (await tombstonedCourseNames(ctx)).has(ROOTS_COURSE_NAME)) {
    return {
      name: ROOTS_COURSE_NAME, already: true, courseId: null, batchId: null,
      units: ROOTS_UNITS.length, roots: ROOTS.length, report: null,
    };
  }
  if (existingId) {
    const appended = await appendImportToCourse(ctx, existingId, decisions);
    return {
      name: ROOTS_COURSE_NAME,
      already: appended.report.imported === 0,
      courseId: existingId,
      batchId: appended.batchId,
      units: ROOTS_UNITS.length,
      roots: ROOTS.length,
      report: appended.report,
    };
  }
  const created = await importCommit(ctx, {
    name: ROOTS_COURSE_NAME,
    coverColor: "purple",
    coverIcon: "network",
    dailyAmount: 8,
    mode: "sync",
    unitMode: "headings",
    unitSize: 20,
    decisions,
    setCurrent: false,
    active: false,
    courseType: "skill",
  });
  return {
    name: ROOTS_COURSE_NAME,
    already: false,
    courseId: created.courseId,
    batchId: created.batchId,
    units: ROOTS_UNITS.length,
    roots: ROOTS.length,
    report: created.report,
  };
}
