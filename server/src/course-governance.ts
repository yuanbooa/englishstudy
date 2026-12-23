// 课程专栏审核待决策治理（2026-12-23，用户授权按推荐处理）：
// 1. 孤儿自定义条目：无任何进度/标记的批量删除；有进度的保留并
//    标注来源旧课（治理预览计数同步分可删/保留）。
// 2. 同名话题/场景卡：以现行口语产出卡为准，旧课同名卡进度合并
//    （熟悉度取高、复习日期取近、错误/日志/产出归属新卡）后清理。
// 4. 预置课注释英式记音改美式记音；确属英美对照处保留双写标注。
// 全部操作先存全量备份快照（undoRestore 可整批撤销），幂等可重跑；
// 不新增学习条目、不清全局账本（合并只搬运归属与计数）。
import type { Ctx } from "@hatch/space-sdk";
import { and, eq } from "drizzle-orm";
import { collectBackup } from "./backup";
import * as schema from "./schema";

type CustomItem = typeof schema.customItems.$inferSelect;
type CustomProgress = typeof schema.customProgress.$inferSelect;
type CourseRow = typeof schema.courses.$inferSelect;
type CourseRefRow = typeof schema.courseItems.$inferSelect;

export interface OrphanInfo {
  item: CustomItem;
  hasProgress: boolean;
  sourceLabel: string;
}

export interface SameNameGroup {
  title: string;
  keepId: string;
  keepCourseName: string;
  oldIds: string[];
  oldCourseNames: string[];
}

/** 进度行是否带真实进度/标记（默认空行不算）。 */
export function progressRowHasState(row: CustomProgress | undefined): boolean {
  if (!row) return false;
  return (
    row.reps > 0 || row.correctCount > 0 || row.wrongCount > 0 ||
    row.lapses > 0 || row.starred !== 0 || row.familiarity !== null ||
    row.confidence !== null || row.dueAt !== null ||
    row.intervalDays > 0 || row.status !== "learning" ||
    row.firstLearnedAt !== null || row.lastReviewedAt !== null
  );
}

/** 哪些自定义条目带进度/标记：进度、生熟/收藏、错误、主动、造句、产出、日志任一。 */
export async function customIdsWithProgress(ctx: Ctx): Promise<Set<string>> {
  const db = ctx.db<typeof schema>();
  const [prog, errors, active, sentences, outputs, logs] = await Promise.all([
    db.select().from(schema.customProgress),
    db.select({ itemId: schema.errorLog.itemId }).from(schema.errorLog)
      .where(eq(schema.errorLog.kind, "custom")),
    db.select({ itemId: schema.activeMarks.itemId }).from(schema.activeMarks)
      .where(eq(schema.activeMarks.kind, "custom")),
    db.select({ itemId: schema.userSentences.itemId }).from(schema.userSentences)
      .where(eq(schema.userSentences.kind, "custom")),
    db.select().from(schema.taskOutputs),
    db.select({ itemId: schema.reviewLog.itemId }).from(schema.reviewLog)
      .where(eq(schema.reviewLog.kind, "custom")),
  ]);
  const ids = new Set<string>();
  for (const row of prog) if (progressRowHasState(row)) ids.add(row.customId);
  for (const row of errors) ids.add(row.itemId);
  for (const row of active) ids.add(row.itemId);
  for (const row of sentences) ids.add(row.itemId);
  for (const row of outputs) {
    if (row.status === "done" || row.text.trim()) ids.add(row.itemId);
  }
  for (const row of logs) ids.add(row.itemId);
  return ids;
}

export function orphanSourceLabel(
  item: CustomItem,
  courseById: Map<string, CourseRow>,
): string {
  const src = item.sourceCourseId ? courseById.get(item.sourceCourseId) : undefined;
  if (!src) return "来源旧课未知";
  return src.archived !== 0
    ? `来源旧课「${src.name}」`
    : `来源「${src.name}」（重建前旧条目）`;
}

export async function listOrphans(ctx: Ctx): Promise<OrphanInfo[]> {
  const db = ctx.db<typeof schema>();
  const [items, refs, courses, withProgress] = await Promise.all([
    db.select().from(schema.customItems),
    db.select().from(schema.courseItems),
    db.select().from(schema.courses),
    customIdsWithProgress(ctx),
  ]);
  const referenced = new Set(
    refs.filter((r) => r.kind === "custom").map((r) => r.itemId),
  );
  const courseById = new Map(courses.map((c) => [c.id, c]));
  return items
    .filter((i) => !referenced.has(i.id))
    .map((item) => ({
      item,
      hasProgress: withProgress.has(item.id),
      sourceLabel: orphanSourceLabel(item, courseById),
    }));
}

/**
 * 同名话题/场景卡分组：现行卡 = 未归档口语课引用（skill-speaking-*
 * 优先）；旧卡 = 只被归档课引用或已无引用的同名卡。组内出现其他
 * 未归档引用时整组跳过（不擅自合并用户自己的同名卡）。
 */
export function findSameNameGroups(
  items: CustomItem[],
  refs: CourseRefRow[],
  courses: CourseRow[],
): SameNameGroup[] {
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const refsByItem = new Map<string, CourseRefRow[]>();
  for (const r of refs) {
    if (r.kind !== "custom") continue;
    refsByItem.set(r.itemId, [...(refsByItem.get(r.itemId) ?? []), r]);
  }
  const byTitle = new Map<string, CustomItem[]>();
  for (const item of items) {
    const title = item.word.trim();
    if (!/^(话题|场景)：/.test(title)) continue;
    byTitle.set(title, [...(byTitle.get(title) ?? []), item]);
  }
  const groups: SameNameGroup[] = [];
  for (const [title, group] of byTitle) {
    if (group.length < 2) continue;
    const keepCandidates = group.filter((item) =>
      (refsByItem.get(item.id) ?? []).some((r) => {
        const course = courseById.get(r.courseId);
        return course && course.archived === 0 &&
          (course.skillChain === "speaking" || course.name === "口语产出");
      }),
    );
    const keep =
      keepCandidates.find((i) => i.id.startsWith("skill-speaking-")) ??
      (keepCandidates.length === 1 ? keepCandidates[0] : undefined);
    if (!keep) continue;
    const olds: CustomItem[] = [];
    let blocked = false;
    for (const item of group) {
      if (item.id === keep.id) continue;
      const itemRefs = refsByItem.get(item.id) ?? [];
      const onlyArchived = itemRefs.every(
        (r) => (courseById.get(r.courseId)?.archived ?? 1) !== 0,
      );
      if (!onlyArchived) { blocked = true; break; }
      olds.push(item);
    }
    if (blocked || olds.length === 0) continue;
    const keepRef = (refsByItem.get(keep.id) ?? [])
      .map((r) => courseById.get(r.courseId))
      .find((c) => c && c.archived === 0);
    groups.push({
      title,
      keepId: keep.id,
      keepCourseName: keepRef?.name ?? "口语产出",
      oldIds: olds.map((i) => i.id),
      oldCourseNames: [...new Set(olds.flatMap((i) =>
        (refsByItem.get(i.id) ?? [])
          .map((r) => courseById.get(r.courseId)?.name)
          .filter((n): n is string => Boolean(n)),
      ))],
    });
  }
  return groups.sort((a, b) => a.title.localeCompare(b.title, "zh"));
}

const CONFIDENCE_RANK: Record<string, number> = {
  low: 0, midLow: 1, midHigh: 2, high: 3,
};
const STATUS_RANK: Record<string, number> = {
  learning: 0, review: 1, mastered: 2, known: 3,
};

/** 两份自定义进度合并：熟悉度/置信/状态取高，复习日期取近，计数相加。 */
export function mergeProgressRows(
  keep: CustomProgress | undefined,
  old: CustomProgress | undefined,
  keepId: string,
): CustomProgress | null {
  if (!keep && !old) return null;
  if (!keep) return old ? { ...old, customId: keepId } : null;
  if (!old) return keep;
  const familiarity =
    keep.familiarity === "known" || old.familiarity === "known"
      ? "known"
      : keep.familiarity === "new" || old.familiarity === "new"
        ? "new"
        : null;
  const confidence =
    (CONFIDENCE_RANK[keep.confidence ?? ""] ?? -1) >=
      (CONFIDENCE_RANK[old.confidence ?? ""] ?? -1)
      ? keep.confidence
      : old.confidence;
  const status =
    (STATUS_RANK[keep.status] ?? 0) >= (STATUS_RANK[old.status] ?? 0)
      ? keep.status
      : old.status;
  const dueAt =
    keep.dueAt && old.dueAt
      ? new Date(Math.min(keep.dueAt.getTime(), old.dueAt.getTime()))
      : (keep.dueAt ?? old.dueAt);
  const firstLearnedAt =
    keep.firstLearnedAt && old.firstLearnedAt
      ? new Date(Math.min(keep.firstLearnedAt.getTime(), old.firstLearnedAt.getTime()))
      : (keep.firstLearnedAt ?? old.firstLearnedAt);
  const lastReviewedAt =
    keep.lastReviewedAt && old.lastReviewedAt
      ? new Date(Math.max(keep.lastReviewedAt.getTime(), old.lastReviewedAt.getTime()))
      : (keep.lastReviewedAt ?? old.lastReviewedAt);
  return {
    customId: keepId,
    status,
    // ease 取更保守（小）的一份，避免合并后间隔虚高。
    ease: Math.min(keep.ease, old.ease),
    intervalDays: Math.max(keep.intervalDays, old.intervalDays),
    reps: keep.reps + old.reps,
    lapses: keep.lapses + old.lapses,
    correctCount: keep.correctCount + old.correctCount,
    wrongCount: keep.wrongCount + old.wrongCount,
    starred: keep.starred !== 0 || old.starred !== 0 ? 1 : 0,
    familiarity,
    confidence,
    dueAt,
    scheduleVersion: Math.max(keep.scheduleVersion, old.scheduleVersion),
    firstLearnedAt,
    lastReviewedAt,
    updatedAt: new Date(),
  };
}

/**
 * 说明文字英式记音 → 美式记音（与底座 ipaUs 记法一致：保留长音符）。
 * 已标注「英」的对照片段不动（双写保留）；整词特例按底座 ipaUs。
 */
const WHOLE_TOKEN_US: [string, string][] = [
  ["/hɑːt/", "/hɑːrt/"], // heart
  ["/ˈɑːnsə/", "/ˈænsər/"], // answer
  ["/ˈθʌrə/", "/ˈθɜːroʊ/"], // thorough（底座 ipaUs）
  ["/ˈbʌrə/", "/ˈbɜːroʊ/"], // borough（同 thorough 读法）
  ["/hɑːf/", "/hæf/"], // half
  ["/kɒf/", "/kɔːf/"], // cough（底座 ipaUs）
];

/** 已知旧注释整句替换（与 preset/book 静态定义现行文案一致）。 */
const EXACT_NOTE_REPLACEMENTS: [string, string][] = [
  [
    "元音+辅音结尾（CVC）：a/e/i/o/u 读短音 /æ e ɪ ɒ ʌ/。",
    "元音+辅音结尾（CVC）：a/e/i/o/u 读短音 /æ e ɪ ɑː ʌ/（hot 的 o 美式 /ɑː/，英式 /ɒ/）。",
  ],
  [
    "短音与长音成对记：/ɪ iː/ /e æ/ /ʌ ɑː/ /ɒ ɔː/ /ʊ uː/ /ə ɜː/。先分清长短，再记拼写。",
    "美式记音成对记：/ɪ iː/ /e æ/ /ʌ ɑː/ /ɔː/ /ʊ uː/ /ə ɝː/（hot 的 o 美式 /ɑː/，英式 /ɒ/）。先分清长短，再记拼写。",
  ],
  [
    "/eɪ aɪ ɔɪ/ 向 /ɪ/ 滑，/əʊ aʊ/ 向 /ʊ/ 滑，/ɪə eə ʊə/ 向 /ə/ 滑。滑动不到位是听不懂的常见原因。",
    "/eɪ aɪ ɔɪ/ 向 /ɪ/ 滑，/oʊ aʊ/ 向 /ʊ/ 滑；英式 /ɪə eə ʊə/ 在美式读元音 + /r/（near /nɪr/、care /ker/、tour /tʊr/）。滑动不到位是听不懂的常见原因。",
  ],
];

export function americanizeNoteIpa(text: string): string {
  if (!text) return text;
  for (const [from, to] of EXACT_NOTE_REPLACEMENTS) {
    if (text === from) return to;
  }
  // 按句读切分：含「英」的片段是英美对照讲解，整段保留双写。
  return text
    .split(/(?<=[。；;])/)
    .map((segment) => {
      if (segment.includes("英")) return segment;
      let out = segment;
      // thorough/borough 的底座 ipaUs 本身含 /ɜː/，整词保护不误改。
      out = out.split("/ˈθɜːroʊ/").join("\u0001THOROUGH\u0001")
        .split("/ˈbɜːroʊ/").join("\u0001BOROUGH\u0001");
      for (const [from, to] of WHOLE_TOKEN_US) out = out.split(from).join(to);
      out = out
        .split("əʊ").join("oʊ")
        .split("ɒ").join("ɑː")
        .split("ɪə").join("ɪr")
        .split("eə").join("er")
        .split("ʊə").join("ʊr")
        .split("ɜː").join("ɝː");
      // r 控制与非重读 -er 的卷舌标注（只改已知规则表述，不动整词 IPA）。
      out = out
        .split("ar 读 /ɑː/").join("ar 读 /ɑːr/")
        .split("ar /ɑː/").join("ar /ɑːr/")
        .split("or 读 /ɔː/").join("or 读 /ɔːr/")
        .split("or /ɔː/").join("or /ɔːr/")
        .split("非重读读 /ə/").join("非重读读 /ɚ/");
      return out.split("\u0001THOROUGH\u0001").join("/ˈθɜːroʊ/")
        .split("\u0001BOROUGH\u0001").join("/ˈbɜːroʊ/");
    })
    .join("");
}

export interface CourseGovernanceReport {
  snapshotId: string;
  orphansDeleted: number;
  orphansRetained: number;
  retainedSample: string[];
  sameNameMerged: {
    title: string;
    keepCourseName: string;
    oldCourseNames: string[];
    hadProgress: boolean;
    errorsMoved: number;
    outcome: "merged" | "cleaned";
  }[];
  ipaNotesUpdated: number;
}

/**
 * 执行课程治理待决策（幂等）：先快照，再同名合并、孤儿处置、
 * 存量注释记音更新。重复执行时各项为 0/保留数不变，不再删数据。
 */
export async function applyCourseGovernance(
  ctx: Ctx,
  localDate: string,
): Promise<CourseGovernanceReport> {
  const db = ctx.db<typeof schema>();
  const { payload } = await collectBackup(ctx, localDate);
  const snapshotId =
    `snap-course-gov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(schema.backupSnapshots).values({
    id: snapshotId,
    label: `课程治理前快照 ${localDate}`,
    payloadJson: JSON.stringify(payload),
    undone: 0,
    createdAt: new Date(),
  });

  // ---- 2. 同名话题/场景卡合并（先于孤儿处置，旧卡进度先搬走） ----
  const [items0, refs0, courses0] = await Promise.all([
    db.select().from(schema.customItems),
    db.select().from(schema.courseItems),
    db.select().from(schema.courses),
  ]);
  const groups = findSameNameGroups(items0, refs0, courses0);
  const sameNameMerged: CourseGovernanceReport["sameNameMerged"] = [];
  for (const group of groups) {
    let hadProgress = false;
    let errorsMoved = 0;
    for (const oldId of group.oldIds) {
      const [keepProg] = await db.select().from(schema.customProgress)
        .where(eq(schema.customProgress.customId, group.keepId));
      const [oldProg] = await db.select().from(schema.customProgress)
        .where(eq(schema.customProgress.customId, oldId));
      if (progressRowHasState(oldProg)) hadProgress = true;
      const merged = mergeProgressRows(keepProg, oldProg, group.keepId);
      if (merged) {
        if (keepProg) {
          await db.update(schema.customProgress)
            .set({ ...merged, customId: group.keepId })
            .where(eq(schema.customProgress.customId, group.keepId));
        } else {
          await db.insert(schema.customProgress).values(merged);
        }
      }
      await db.delete(schema.customProgress)
        .where(eq(schema.customProgress.customId, oldId));

      // 错误/日志归属新卡（记录全保留，不合并删行）。
      const oldErrors = await db.select({ id: schema.errorLog.id })
        .from(schema.errorLog)
        .where(and(eq(schema.errorLog.kind, "custom"), eq(schema.errorLog.itemId, oldId)));
      errorsMoved += oldErrors.length;
      if (oldErrors.length) hadProgress = true;
      await db.update(schema.errorLog).set({ itemId: group.keepId })
        .where(and(eq(schema.errorLog.kind, "custom"), eq(schema.errorLog.itemId, oldId)));
      await db.update(schema.reviewLog).set({ itemId: group.keepId })
        .where(and(eq(schema.reviewLog.kind, "custom"), eq(schema.reviewLog.itemId, oldId)));

      // 主动标记合并计数；造句两份都在时拼接保留；产出全搬（草稿保留较新一份）。
      const [keepMark] = await db.select().from(schema.activeMarks)
        .where(and(eq(schema.activeMarks.kind, "custom"), eq(schema.activeMarks.itemId, group.keepId)));
      const [oldMark] = await db.select().from(schema.activeMarks)
        .where(and(eq(schema.activeMarks.kind, "custom"), eq(schema.activeMarks.itemId, oldId)));
      if (oldMark) {
        hadProgress = true;
        if (keepMark) {
          await db.update(schema.activeMarks).set({
            useCount: keepMark.useCount + oldMark.useCount,
            firstAt: new Date(Math.min(keepMark.firstAt.getTime(), oldMark.firstAt.getTime())),
            lastAt: new Date(Math.max(keepMark.lastAt.getTime(), oldMark.lastAt.getTime())),
          }).where(and(eq(schema.activeMarks.kind, "custom"), eq(schema.activeMarks.itemId, group.keepId)));
          await db.delete(schema.activeMarks)
            .where(and(eq(schema.activeMarks.kind, "custom"), eq(schema.activeMarks.itemId, oldId)));
        } else {
          await db.update(schema.activeMarks).set({ itemId: group.keepId })
            .where(and(eq(schema.activeMarks.kind, "custom"), eq(schema.activeMarks.itemId, oldId)));
        }
      }
      const [keepSentence] = await db.select().from(schema.userSentences)
        .where(and(eq(schema.userSentences.kind, "custom"), eq(schema.userSentences.itemId, group.keepId)));
      const [oldSentence] = await db.select().from(schema.userSentences)
        .where(and(eq(schema.userSentences.kind, "custom"), eq(schema.userSentences.itemId, oldId)));
      if (oldSentence) {
        hadProgress = true;
        if (!keepSentence) {
          await db.update(schema.userSentences).set({ itemId: group.keepId })
            .where(and(eq(schema.userSentences.kind, "custom"), eq(schema.userSentences.itemId, oldId)));
        } else {
          if (!keepSentence.sentence.includes(oldSentence.sentence)) {
            await db.update(schema.userSentences).set({
              sentence: `${keepSentence.sentence} / ${oldSentence.sentence}`.slice(0, 4000),
              updatedAt: new Date(),
            }).where(and(eq(schema.userSentences.kind, "custom"), eq(schema.userSentences.itemId, group.keepId)));
          }
          await db.delete(schema.userSentences)
            .where(and(eq(schema.userSentences.kind, "custom"), eq(schema.userSentences.itemId, oldId)));
        }
      }
      const outputs = await db.select().from(schema.taskOutputs)
        .where(eq(schema.taskOutputs.itemId, oldId));
      if (outputs.some((o) => o.status === "done" || o.text.trim())) hadProgress = true;
      const keepDrafts = await db.select().from(schema.taskOutputs)
        .where(and(eq(schema.taskOutputs.itemId, group.keepId), eq(schema.taskOutputs.status, "draft")));
      for (const output of outputs) {
        if (output.status === "draft" && keepDrafts.length > 0) {
          // 两份草稿只留较新一份的正文（旧草稿并入时不丢字：拼接）。
          const keepDraft = keepDrafts[0];
          if (keepDraft && output.text.trim() &&
              !keepDraft.text.includes(output.text.trim())) {
            await db.update(schema.taskOutputs).set({
              text: `${keepDraft.text}\n${output.text}`.slice(0, 20000),
              updatedAt: new Date(),
            }).where(eq(schema.taskOutputs.id, keepDraft.id));
          }
          await db.delete(schema.taskOutputs).where(eq(schema.taskOutputs.id, output.id));
        } else {
          await db.update(schema.taskOutputs).set({ itemId: group.keepId })
            .where(eq(schema.taskOutputs.id, output.id));
        }
      }

      // 旧卡引用（归档旧课）与本体清理；全局账本已搬到新卡。
      await db.delete(schema.courseItems)
        .where(and(eq(schema.courseItems.kind, "custom"), eq(schema.courseItems.itemId, oldId)));
      await db.delete(schema.customItems).where(eq(schema.customItems.id, oldId));
    }
    sameNameMerged.push({
      title: group.title,
      keepCourseName: group.keepCourseName,
      oldCourseNames: group.oldCourseNames,
      hadProgress,
      errorsMoved,
      outcome: hadProgress ? "merged" : "cleaned",
    });
  }

  // ---- 1. 孤儿处置：无进度删，有进度保留并标注来源 ----
  const orphans = await listOrphans(ctx);
  let orphansDeleted = 0;
  const retained: OrphanInfo[] = [];
  for (const orphan of orphans) {
    if (orphan.hasProgress) {
      retained.push(orphan);
      if (!orphan.item.meaningsZh.startsWith("【保留条目")) {
        await db.update(schema.customItems).set({
          meaningsZh:
            `【保留条目 · ${orphan.sourceLabel} · 有学习进度未删】${orphan.item.meaningsZh}`,
        }).where(eq(schema.customItems.id, orphan.item.id));
      }
      continue;
    }
    // 无任何进度/标记：只删本体与可能的空进度行/空草稿。
    await db.delete(schema.customProgress)
      .where(eq(schema.customProgress.customId, orphan.item.id));
    await db.delete(schema.taskOutputs)
      .where(eq(schema.taskOutputs.itemId, orphan.item.id));
    await db.delete(schema.customItems)
      .where(eq(schema.customItems.id, orphan.item.id));
    orphansDeleted += 1;
  }

  // ---- 4. 存量注释记音：只动系统预置/全书/技能/训练课的课内
  // 备注与条目说明，用户自建课程注释不改。 ----
  const SYSTEM_COURSE_NAMES = new Set([
    "写作课", "拼读解码课", "构词法课", "功能词课", "口语话题课", "阅读课",
    "词汇系统课", "词块句型课", "句法骨架课", "听力课", "纠错与错误日志课",
    "学习方法与复盘课", "场景应用课", "词根词缀课", "构词与猜词",
    "句法与造句", "口语产出", "备考导学",
  ]);
  const systemCourseIds = new Set(
    courses0.filter((c) => SYSTEM_COURSE_NAMES.has(c.name)).map((c) => c.id),
  );
  let ipaNotesUpdated = 0;
  const allRefs = await db.select().from(schema.courseItems);
  const systemItemIds = new Set(
    allRefs
      .filter((r) => r.kind === "custom" && systemCourseIds.has(r.courseId))
      .map((r) => r.itemId),
  );
  for (const ref of allRefs.filter((r) => systemCourseIds.has(r.courseId))) {
    if (!ref.note) continue;
    const next = americanizeNoteIpa(ref.note);
    if (next !== ref.note) {
      await db.update(schema.courseItems).set({ note: next })
        .where(eq(schema.courseItems.id, ref.id));
      ipaNotesUpdated += 1;
    }
    if (ref.meaningOverride) {
      const nextOverride = americanizeNoteIpa(ref.meaningOverride);
      if (nextOverride !== ref.meaningOverride) {
        await db.update(schema.courseItems).set({ meaningOverride: nextOverride })
          .where(eq(schema.courseItems.id, ref.id));
        ipaNotesUpdated += 1;
      }
    }
  }
  for (const item of await db.select().from(schema.customItems)) {
    if (!systemItemIds.has(item.id) &&
        !(item.sourceCourseId && systemCourseIds.has(item.sourceCourseId))) {
      continue;
    }
    const nextMeaning = americanizeNoteIpa(item.meaningsZh);
    const nextExampleZh = americanizeNoteIpa(item.exampleZh);
    if (nextMeaning !== item.meaningsZh || nextExampleZh !== item.exampleZh) {
      await db.update(schema.customItems).set({
        meaningsZh: nextMeaning,
        exampleZh: nextExampleZh,
      }).where(eq(schema.customItems.id, item.id));
      ipaNotesUpdated += 1;
    }
  }

  ctx.invalidateQueries();
  return {
    snapshotId,
    orphansDeleted,
    orphansRetained: retained.length,
    retainedSample: retained.slice(0, 20).map(
      (o) => `${o.item.word}（${o.sourceLabel}）`,
    ),
    sameNameMerged,
    ipaNotesUpdated,
  };
}
