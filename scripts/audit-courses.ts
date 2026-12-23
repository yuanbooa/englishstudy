#!/usr/bin/env bun
/**
 * 课程专栏全量审计（只读，内存库）：课程盘点 / 引用完整性 / 内容质量 /
 * 进度记账 / 关联逻辑出数。bun scripts/audit-courses.ts [--json]
 * 不碰用户数据：全部 action 跑在内存 SQLite（迁移全量）上。
 */
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";
import { dataset } from "../server/src/dataset";
import {
  BUILTIN_COURSES, builtinRefs, courseRefs, loadProgressMaps,
  resolveRefDisplay, summarizeRefs, isReferenceRef,
} from "../server/src/courses";
import { PRESET_COURSES } from "../server/src/preset-courses";
import { BOOK_COURSES } from "../server/src/book-courses";
import { SKILL_COURSE_DEFS } from "../server/src/skill-courses";
import { ROOTS_UNITS } from "../server/src/roots-course";
import { ARTICLES } from "../server/src/articles";

const ROOT = join(import.meta.dir, "..");
const TODAY = "2026-12-23";
const TZ = -480;
const out: Record<string, unknown> = {};
const issues: { sev: string; area: string; detail: string }[] = [];
const issue = (sev: string, area: string, detail: string) =>
  issues.push({ sev, area, detail });

function makeEnv() {
  const sqlite = new Database(":memory:");
  for (const f of readdirSync(join(ROOT, "drizzle")).filter((x) => x.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(ROOT, "drizzle", f), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
  }
  const rawDb = drizzle(sqlite, { schema });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = new Proxy(rawDb, {
    get(target, prop, receiver) {
      if (prop === "batch") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return async (stmts: any[]) => {
          const res = [];
          for (const s of stmts) res.push(await s);
          return res;
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const ctx = { db: () => db, invalidateQueries: () => {}, slug: "audit", invocationId: "audit", spaceDir: ROOT };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const action = (Actions as Record<string, any>)[name];
    const parsed = action.request.parse(args);
    return action.response.parse(await action.handler(ctx, parsed));
  };
  return { sqlite, ctx, call };
}

const ds = await dataset();
const complete = (s: string) => /[.!?…]["'”’)]?$/.test(s.trim());
const hasZh = (s: string) => /[一-鿿]/.test(s);

// ---------- 1. 内置课盘点 + 引用完整性 + 内容质量 ----------
{
  const rows: Record<string, unknown>[] = [];
  const sets = new Map<string, Set<string>>();
  for (const def of BUILTIN_COURSES) {
    const refs = await builtinRefs(def.id, { startCefr: "A1", goalProfile: "未定" });
    const keys = refs.map((r) => `${r.kind}:${r.itemId}`);
    sets.set(def.id, new Set(keys));
    const units = new Set(refs.map((r) => r.unitId));
    const unitSizes = [...units].map((u) => refs.filter((r) => r.unitId === u).length);
    let missing = 0, emptyMeaning = 0, emptyEx = 0, incompleteEx = 0, emptyZh = 0, emptyIpaUs = 0;
    const env0 = makeEnv();
    const maps = await loadProgressMaps(env0.ctx as never);
    for (const ref of refs) {
      const d = await resolveRefDisplay(ref, maps);
      if (!d) { missing += 1; continue; }
      if (!d.meaningsZh.trim()) emptyMeaning += 1;
      if (!d.exampleEn.trim()) emptyEx += 1;
      else if (!complete(d.exampleEn)) incompleteEx += 1;
      if (!hasZh(d.exampleZh)) emptyZh += 1;
      if (ref.kind !== "pattern" && !d.ipaUs.trim()) emptyIpaUs += 1;
    }
    rows.push({
      id: def.id, name: def.name, group: def.group, total: refs.length,
      units: units.size, unitSizeMin: Math.min(...unitSizes), unitSizeMax: Math.max(...unitSizes),
      dup: keys.length - new Set(keys).size, missing, emptyMeaning, emptyEx,
      incompleteEx, emptyZh, emptyIpaUs,
      kinds: Object.fromEntries(["word", "chunk", "pattern"].map((k) => [k, refs.filter((r) => r.kind === k).length])),
    });
    if (missing) issue("高", "引用", `${def.name} ${missing} 条引用底座不存在（假链接）`);
    if (keys.length !== new Set(keys).size) issue("中", "引用", `${def.name} 课内重复引用`);
  }
  out.builtin = rows;
  // 跨课重叠（有意切片 vs 误重复判读）
  const overlap: Record<string, number> = {};
  const ids = [...sets.keys()];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = sets.get(ids[i]!)!, b = sets.get(ids[j]!)!;
      let n = 0;
      for (const k of a) if (b.has(k)) n += 1;
      if (n) overlap[`${ids[i]}∩${ids[j]}`] = n;
    }
  }
  out.builtinOverlap = overlap;
  // CEFR 六层并集 = 底座？目标课并集/交集
  const cefrUnion = new Set<string>();
  for (const id of ids.filter((x) => x.startsWith("cefr-"))) for (const k of sets.get(id)!) cefrUnion.add(k);
  out.cefrUnion = cefrUnion.size;
  const goalUnion = new Set<string>();
  for (const id of ids.filter((x) => x.startsWith("goal-"))) for (const k of sets.get(id)!) goalUnion.add(k);
  out.goalUnion = goalUnion.size;
  // 默认队列随起始层变化
  const defByStart: Record<string, number> = {};
  for (const lvl of ["A1", "A2", "B1", "B2", "C1", "C2"]) {
    defByStart[lvl] = (await builtinRefs("builtin-default", { startCefr: lvl, goalProfile: "未定" })).length;
  }
  out.defaultByStart = defByStart;
  const defByGoal: Record<string, number> = {};
  for (const g of ["备考", "职场", "口语", "学术"]) {
    defByGoal[g] = (await builtinRefs("builtin-default", { startCefr: "A1", goalProfile: g })).length;
  }
  out.defaultByGoal = defByGoal;
}

// ---------- 2. 静态课程定义盘点（预置/全书/技能/词根） ----------
{
  const stat = (name: string, units: { title: string; items?: unknown[]; entries?: unknown[] }[]) => ({
    name, units: units.length,
    items: units.reduce((n, u) => n + (u.items ?? u.entries ?? []).length, 0),
    emptyUnits: units.filter((u) => (u.items ?? u.entries ?? []).length === 0).map((u) => u.title),
    dupUnitTitles: units.map((u) => u.title).filter((t, i, a) => a.indexOf(t) !== i),
  });
  out.presetDefs = PRESET_COURSES.map((c) => stat(c.name, c.units as never));
  out.bookDefs = BOOK_COURSES.map((c) => stat(c.name, c.units as never));
  out.skillDefs = SKILL_COURSE_DEFS.map((c) => ({
    ...stat(c.name, c.units as never), chain: c.chain,
    itemTypes: [...new Set(c.units.flatMap((u) => u.items.map((i) => i.itemType)))],
    taskTypes: [...new Set(c.units.flatMap((u) => u.items.map((i) => i.taskType ?? "null")))],
  }));
  out.rootsDefs = stat("词根词缀课", ROOTS_UNITS as never);
  out.articles = ARTICLES.length;
  // 技能课材料与短文对账：阅读/听力 payload articleId
  const articleIds = new Set(ARTICLES.map((a) => a.id));
  const payloadArticleIds: string[] = [];
  for (const c of SKILL_COURSE_DEFS) {
    for (const u of c.units) for (const i of u.items) {
      const p = (i as { payload?: { articleId?: string } }).payload;
      if (p?.articleId) payloadArticleIds.push(`${c.name}:${p.articleId}`);
    }
  }
  out.skillArticleRefs = {
    total: payloadArticleIds.length,
    missing: payloadArticleIds.filter((x) => !articleIds.has(x.split(":")[1]!)),
    dup: payloadArticleIds.length - new Set(payloadArticleIds).size,
  };
}

// ---------- 3. 全种子落库：货架盘点 + 引用/孤儿/空单元 ----------
const env = makeEnv();
{
  const t0 = performance.now();
  const preset = await env.call("importPresetCourses");
  const book = await env.call("importBookCourses");
  const roots = await env.call("importRootsCourse");
  const restructure = await env.call("restructureCourses");
  const skills = await env.call("rebuildSkillCourses", { localDate: TODAY });
  out.seedMs = Math.round(performance.now() - t0);
  out.seedReports = {
    preset: preset.courses.map((c: never) => c),
    book: book.courses.map((c: { name: string; kind: string; report: unknown }) => ({ name: c.name, kind: c.kind, report: c.report })),
    roots: { already: roots.already, units: roots.units, report: roots.report },
    restructure: {
      already: restructure.already, created: restructure.createdCourses,
      archived: restructure.archivedCourses, copied: restructure.copiedRefs,
      deduped: restructure.dedupedRefs, training: restructure.trainingCourses,
      targets: restructure.targets,
    },
    skills: skills.courses,
  };
  // 幂等复跑
  const preset2 = await env.call("importPresetCourses");
  const book2 = await env.call("importBookCourses");
  const roots2 = await env.call("importRootsCourse");
  const restructure2 = await env.call("restructureCourses");
  out.seedIdempotent = {
    presetAlready: preset2.courses.map((c: { already: boolean }) => c.already),
    bookReports: book2.courses.map((c: { name: string; report: { imported: number } | null }) => `${c.name}:${c.report?.imported ?? "null"}`),
    rootsAlready: roots2.already,
    restructureAlready: restructure2.already,
  };

  const t1 = performance.now();
  const shelf = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  out.listCoursesMs = Math.round(performance.now() - t1);
  out.shelf = {
    total: shelf.courses.length, currentCourseId: shelf.currentCourseId,
    activeDailyTotal: shelf.activeDailyTotal,
    byRole: Object.fromEntries(["course", "training", "guide"].map((r) => [r, shelf.courses.filter((c: { courseRole: string }) => c.courseRole === r).length])),
    byType: Object.fromEntries([...new Set(shelf.courses.map((c: { type: string }) => c.type))].map((t) => [t, shelf.courses.filter((c: { type: string }) => c.type === t).length])),
    bySource: Object.fromEntries([...new Set(shelf.courses.map((c: { sourceKind: string }) => c.sourceKind))].map((t) => [t, shelf.courses.filter((c: { sourceKind: string }) => c.sourceKind === t).length])),
    archived: shelf.courses.filter((c: { archived: boolean }) => c.archived).map((c: { name: string }) => c.name),
    active: shelf.courses.filter((c: { active: boolean; archived: boolean }) => c.active && !c.archived).map((c: { name: string; dailyAmount: number }) => `${c.name}:${c.dailyAmount}`),
    dupNames: shelf.courses.map((c: { name: string }) => c.name).filter((n: string, i: number, a: string[]) => a.indexOf(n) !== i),
    empty: shelf.courses.filter((c: { total: number; reference: number }) => c.total === 0 && c.reference === 0).map((c: { name: string }) => c.name),
    referenceOnly: shelf.courses.filter((c: { total: number; reference: number }) => c.total === 0 && c.reference > 0).map((c: { name: string; reference: number }) => `${c.name}:${c.reference}`),
    rows: shelf.courses.map((c: Record<string, unknown>) => ({
      name: c.name, type: c.type, role: c.courseRole, chain: c.skillChain,
      courseType: c.courseType, source: c.sourceKind, total: c.total,
      reference: c.reference, units: c.unitCount, daily: c.dailyAmount,
      mode: c.mode, active: c.active, archived: c.archived, kinds: c.kinds,
    })),
  };
  if (out.shelf && (out.shelf as { dupNames: string[] }).dupNames.length) {
    issue("中", "盘点", `同名课程: ${(out.shelf as { dupNames: string[] }).dupNames.join(",")}`);
  }

  // 每课引用全量：缺失/重复/空单元/内容质量（自定义条目）
  const maps = await loadProgressMaps(env.ctx as never);
  const courseRows = env.sqlite.query("SELECT * FROM courses").all() as Record<string, unknown>[];
  const perCourse: Record<string, unknown>[] = [];
  for (const row of courseRows) {
    // courseRefs 需要 camelCase 行：经 listCourses id 反查用 getCourseDetail 太重，
    // 直接构造最小行（courseRefs 只读 type/builtinKey/ruleJson/id）
    const fake = {
      id: row.id, type: row.type, builtinKey: row.builtin_key,
      ruleJson: row.rule_json,
    } as never;
    const refs = await courseRefs(env.ctx as never, fake, maps);
    const keys = refs.map((r) => `${r.kind}:${r.itemId}`);
    let missing = 0;
    const missingSample: string[] = [];
    for (const ref of refs) {
      const d = await resolveRefDisplay(ref, maps);
      if (!d) { missing += 1; if (missingSample.length < 5) missingSample.push(`${ref.kind}:${ref.itemId}`); }
    }
    const dbUnits = env.sqlite.query("SELECT id,title FROM course_units WHERE course_id=?").all(row.id) as { id: string; title: string }[];
    const usedUnits = new Set(refs.map((r) => r.unitId));
    const emptyUnits = dbUnits.filter((u) => !usedUnits.has(u.id)).map((u) => u.title);
    const orphanUnitRefs = refs.filter((r) => row.type === "custom" && !dbUnits.some((u) => u.id === r.unitId)).length;
    perCourse.push({
      name: row.name, refs: refs.length, dup: keys.length - new Set(keys).size,
      missing, missingSample, dbUnits: dbUnits.length, emptyUnits, orphanUnitRefs,
      reference: refs.filter((r) => isReferenceRef(r, maps)).length,
    });
    if (missing) issue("高", "引用", `${row.name} ${missing} 条引用不存在: ${missingSample.join(",")}`);
    if (keys.length !== new Set(keys).size) issue("中", "引用", `${row.name} 课内重复引用 ${keys.length - new Set(keys).size}`);
    if (orphanUnitRefs) issue("中", "引用", `${row.name} ${orphanUnitRefs} 条引用指向不存在的单元`);
  }
  out.perCourseRefs = perCourse;

  // 自定义条目全量内容质量 + 孤儿
  const customs = env.sqlite.query("SELECT * FROM custom_items").all() as Record<string, string>[];
  const referenced = new Set(
    (env.sqlite.query("SELECT item_id FROM course_items WHERE kind='custom'").all() as { item_id: string }[]).map((r) => r.item_id),
  );
  const byItemType: Record<string, number> = {};
  for (const c of customs) byItemType[c.item_type!] = (byItemType[c.item_type!] ?? 0) + 1;
  const payloadBad: string[] = [];
  const sentenceIncomplete: string[] = [];
  const sentenceNoZh: string[] = [];
  for (const c of customs) {
    if (c.payload_json) {
      try { JSON.parse(c.payload_json); } catch { payloadBad.push(c.word!); }
    }
    if (c.item_type === "sentence") {
      let en = c.word!, zh = c.meanings_zh!;
      try {
        const p = JSON.parse(c.payload_json ?? "{}") as { en?: string; zh?: string };
        en = p.en ?? en; zh = p.zh ?? zh;
      } catch { /* counted above */ }
      if (!complete(en)) sentenceIncomplete.push(en.slice(0, 60));
      if (!hasZh(zh)) sentenceNoZh.push(en.slice(0, 60));
    }
  }
  out.customItems = {
    total: customs.length, byItemType,
    orphan: customs.filter((c) => !referenced.has(c.id!)).length,
    orphanSample: customs.filter((c) => !referenced.has(c.id!)).slice(0, 10).map((c) => `${c.item_type}:${c.word}`),
    emptyMeaning: customs.filter((c) => !c.meanings_zh?.trim()).length,
    emptyMeaningSample: customs.filter((c) => !c.meanings_zh?.trim()).slice(0, 10).map((c) => `${c.item_type}:${c.word}`),
    wordTypeNoIpaUs: customs.filter((c) => c.item_type === "word" && !c.ipa_us?.trim()).length,
    wordTypeNoExample: customs.filter((c) => c.item_type === "word" && !c.example_en?.trim()).length,
    payloadBad, sentenceIncomplete: sentenceIncomplete.slice(0, 10),
    sentenceIncompleteCount: sentenceIncomplete.length,
    sentenceNoZh: sentenceNoZh.slice(0, 10), sentenceNoZhCount: sentenceNoZh.length,
    dupWordLower: (() => {
      const m = new Map<string, number>();
      for (const c of customs) m.set(c.word!.toLowerCase(), (m.get(c.word!.toLowerCase()) ?? 0) + 1);
      return [...m].filter(([, n]) => n > 1).slice(0, 15);
    })(),
    // 自定义词条与底座同名（应走引用却建了扩展）
    sameAsBaseWord: customs.filter((c) => c.item_type === "word" &&
      ds.words.some((w) => w.word.toLowerCase() === c.word!.toLowerCase())).map((c) => c.word),
  };
  // course_items 指向不存在条目（全 kind）
  const items = env.sqlite.query("SELECT kind,item_id,course_id FROM course_items").all() as { kind: string; item_id: string; course_id: string }[];
  const wordIds = new Set(ds.words.map((w) => String(w.id)));
  const chunkIds = new Set(ds.chunks.map((c) => c.id));
  const patternIds = new Set(ds.patterns.map((p) => p.id));
  const customIds = new Set(customs.map((c) => c.id));
  const dangling = items.filter((i) =>
    i.kind === "word" ? !wordIds.has(i.item_id)
    : i.kind === "chunk" ? !chunkIds.has(i.item_id)
    : i.kind === "pattern" ? !patternIds.has(i.item_id)
    : !customIds.has(i.item_id));
  out.courseItems = { total: items.length, dangling: dangling.slice(0, 10), danglingCount: dangling.length };
  if (dangling.length) issue("高", "引用", `course_items 悬空引用 ${dangling.length}`);
}

// ---------- 4. 队列/今日一致性（空进度 + 部分进度） ----------
{
  const shelf = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
  const rows: Record<string, unknown>[] = [];
  for (const c of shelf.courses as { id: string; name: string; total: number; dailyAmount: number; archived: boolean }[]) {
    if (c.archived) continue;
    const q = await env.call("getCourseQueue", { courseId: c.id, localDate: TODAY, tzOffsetMinutes: TZ });
    const t = await env.call("getCourseToday", { courseId: c.id, localDate: TODAY, tzOffsetMinutes: TZ });
    const detail = await env.call("getCourseDetail", { courseId: c.id, localDate: TODAY, tzOffsetMinutes: TZ });
    const unitTotal = detail.units.reduce((n: number, u: { total: number }) => n + u.total, 0);
    const unitLearned = detail.units.reduce((n: number, u: { learned: number }) => n + u.learned, 0);
    rows.push({
      name: c.name, total: c.total, unitTotal, unitLearned,
      queueItems: q.items.length, queueNew: q.items.filter((i: { isNew: boolean }) => i.isNew).length,
      todayNew: t.todayNew, queueTotal: t.queueTotal, taskTotal: t.taskTotal,
      emptyReason: t.emptyReason,
      mismatch: [
        unitTotal !== c.total ? `单元合计${unitTotal}≠总数${c.total}` : "",
        q.items.length !== t.queueTotal ? `队列${q.items.length}≠今日queueTotal${t.queueTotal}` : "",
      ].filter(Boolean),
    });
  }
  out.queueToday = rows;
  for (const r of rows) {
    const m = r.mismatch as string[];
    if (m.length) issue("中", "关联", `${r.name}: ${m.join("; ")}`);
  }
}

// ---------- 5. 行为探针（记账/导入/删除/归档/排序/导出备份） ----------
{
  const probe: Record<string, unknown> = {};
  const tryCall = async (e: ReturnType<typeof makeEnv>, name: string, args: Record<string, unknown> = {}) => {
    try { return { ok: true, value: await e.call(name, args) }; }
    catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  };

  // 5a 建课悬空引用 + 重名 + 排序碰撞
  {
    const e = makeEnv();
    const a = await tryCall(e, "createCustomCourse", { name: "探针课", item: { kind: "word", itemId: "999999" } });
    probe.createDanglingItem = a;
    if (a.ok) issue("高", "引用", "createCustomCourse 不校验条目存在，悬空引用计入总数但详情不可见");
    const b = await e.call("createCustomCourse", { name: "探针课" });
    const dup = await tryCall(e, "createCustomCourse", { name: "探针课" });
    probe.duplicateNameCourses = { created: Boolean(b.courseId), duplicateRejected: !dup.ok };
    if (dup.ok) issue("中", "盘点", "同名未归档课程可重复创建，按课名识别的逻辑会歧义");
    // 排序：删一门再建，sortOrder = rows.length+100 是否碰撞
    const c1 = await e.call("createCustomCourse", { name: "排序1" });
    await e.call("deleteCourse", { courseId: c1.courseId });
    const c2 = await e.call("createCustomCourse", { name: "排序2" });
    const sorts = e.sqlite.query("SELECT name,sort_order FROM courses WHERE type='custom'").all();
    probe.sortOrders = sorts;
    void c2;
    // reorder 相邻但跨组/等值
    const before = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const firstCustom = before.courses.find((c: { type: string }) => c.type === "custom");
    await e.call("reorderCourse", { courseId: firstCustom.id, direction: "up" });
    const after = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    probe.reorderUpFirstCustom = {
      beforeIdx: before.courses.findIndex((c: { id: string }) => c.id === firstCustom.id),
      afterIdx: after.courses.findIndex((c: { id: string }) => c.id === firstCustom.id),
    };
  }

  // 5b 归档当前课 / 设当前为归档·训练·空课 / 改名内置静默
  {
    const e = makeEnv();
    await e.call("importPresetCourses");
    await e.call("restructureCourses");
    const shelf = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const currentId = shelf.currentCourseId;
    const archiveTry = await tryCall(e, "updateCourse", { courseId: currentId, archived: true });
    probe.archiveCurrentRejected = !archiveTry.ok;
    const shelf2 = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const todayArchived = await tryCall(e, "getCourseToday", { courseId: currentId, localDate: TODAY, tzOffsetMinutes: TZ });
    probe.archiveCurrent = {
      currentId, stillCurrent: shelf2.currentCourseId,
      currentArchived: shelf2.courses.find((c: { id: string }) => c.id === currentId)?.archived,
      todayOk: todayArchived.ok,
    };
    if (archiveTry.ok && shelf2.currentCourseId === currentId) issue("高", "关联", "归档当前课后 settings 仍指向已归档课，今日页与货架口径分裂");
    const training = shelf.courses.find((c: { courseRole: string }) => c.courseRole === "training");
    if (training) {
      const r = await tryCall(e, "setCurrentCourse", { courseId: training.id });
      probe.setCurrentTraining = { name: training.name, ok: r.ok };
      if (r.ok) issue("中", "关联", `训练区容器「${training.name}」可设为当前主线`);
    }
    const empty = await e.call("createCustomCourse", { name: "空课探针", active: false });
    const rEmpty = await tryCall(e, "setCurrentCourse", { courseId: empty.courseId });
    probe.setCurrentEmpty = { ok: rEmpty.ok };
    const renameBuiltin = await tryCall(e, "updateCourse", { courseId: "cefr-A1", name: "改名探针" });
    const shelf3 = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    probe.renameBuiltin = {
      ok: renameBuiltin.ok,
      nameAfter: shelf3.courses.find((c: { id: string }) => c.id === "cefr-A1")?.name,
    };
    if (renameBuiltin.ok && probe.renameBuiltin && (probe.renameBuiltin as { nameAfter: string }).nameAfter !== "改名探针") {
      issue("低", "体验", "updateCourse 改内置课名返回 ok 但静默不改");
    }
    // 归档课加入在学是否计负荷
    const archivedCourse = shelf3.courses.find((c: { archived: boolean }) => c.archived);
    if (archivedCourse) {
      const rArch = await tryCall(e, "updateCourse", { courseId: archivedCourse.id, active: true });
      probe.archivedActiveRejected = !rArch.ok;
      const shelf4 = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
      probe.archivedActive = {
        name: archivedCourse.name,
        activeDailyTotal: shelf4.activeDailyTotal,
        row: shelf4.courses.find((c: { id: string }) => c.id === archivedCourse.id),
      };
    }
    // 训练区加入在学计入 activeDailyTotal？
    if (training) {
      const rTrain = await tryCall(e, "updateCourse", { courseId: training.id, active: true });
      probe.trainingActiveRejected = !rTrain.ok;
      const shelf5 = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
      probe.trainingActiveDaily = shelf5.activeDailyTotal;
    }
  }

  // 5c 同词多课单账本 + 删课保进度 + 墓碑
  {
    const e = makeEnv();
    const w = ds.words[0]!;
    const cA = await e.call("createCustomCourse", { name: "账本A", item: { kind: "word", itemId: String(w.id) } });
    const cB = await e.call("createCustomCourse", { name: "账本B", item: { kind: "word", itemId: String(w.id) } });
    await e.call("gradeItem", { kind: "word", id: String(w.id), grade: "good", mode: "course", localDate: TODAY, tzOffsetMinutes: TZ });
    const shelf = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const rowsAB = shelf.courses.filter((c: { id: string }) => [cA.courseId, cB.courseId].includes(c.id))
      .map((c: { name: string; learned: number; total: number; percent: number }) => `${c.name}:${c.learned}/${c.total}=${c.percent}%`);
    const logs = e.sqlite.query("SELECT COUNT(*) n FROM review_log").get() as { n: number };
    probe.singleLedger = { rowsAB, reviewLogs: logs.n };
    await e.call("deleteCourse", { courseId: cA.courseId });
    const prog = e.sqlite.query("SELECT reps FROM word_progress WHERE word_id=?").get(w.id) as { reps: number } | null;
    const tomb = e.sqlite.query("SELECT COUNT(*) n FROM deletion_tombstones").get() as { n: number };
    probe.deleteKeepsProgress = { reps: prog?.reps, tombstones: tomb.n };
    const badge = await e.call("checkCourseBadges", { courseId: cB.courseId, localDate: TODAY });
    probe.badgeComplete = badge;
  }

  // 5d 词表匹配导入：底座/变体/未知/重复/释义覆盖
  {
    const e = makeEnv();
    const text = ["protect 保护", "arrivals 到达", "take off 起飞", "protect 保护二", "zzqxwunknown 未知词", "color 颜色"].join("\n");
    const preview = await e.call("previewCourseImport", { text, courseType: "vocabulary" });
    probe.wordlistPreview = {
      summary: preview.summary,
      entries: preview.entries.map((x: Record<string, unknown>) => `${x.term}:${x.status}:${x.matchedTitle}:${x.matchVia}`),
    };
    const decisions = preview.entries.map((x: Record<string, unknown>) => ({
      term: x.term, meaning: x.meaning, unitTitle: x.unitTitle,
      action: x.status === "duplicate" ? "skip" : x.status === "matched" ? "auto" : "custom",
      ...(x.matchedKind && x.matchedId ? { matchKind: x.matchedKind, matchId: x.matchedId } : {}),
      itemType: x.itemType, taskType: x.taskType ?? undefined,
      skillChain: x.skillChain ?? undefined, payloadJson: x.payloadJson,
    }));
    const commit = await e.call("commitCourseImport", { name: "词表探针", courseType: "vocabulary", decisions });
    const detail = await e.call("getCourseDetail", { courseId: commit.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    probe.wordlistCommit = {
      report: commit.report,
      items: detail.items.map((i: Record<string, unknown>) => `${i.kind}:${i.title}:${i.meaningsZh}:note=${i.note}`),
      baseRepair: detail.baseRepair,
    };
    // 同词表再导入一门：自定义扩展复用？
    const commit2 = await e.call("commitCourseImport", { name: "词表探针2", courseType: "vocabulary", decisions });
    probe.wordlistCommit2 = commit2.report;
    const customs = e.sqlite.query("SELECT word,ipa_us,example_en FROM custom_items").all();
    probe.wordlistCustoms = customs;
  }

  // 5e 句子型导入完整句/译文校验 + 内容去重跨课
  {
    const e = makeEnv();
    const text = [
      "I protect my family every day. | 我每天保护家人。",
      "No punctuation sentence | 没有句号",
      "Only English here.",
      "I protect my family every day. | 我每天保护家人。",
    ].join("\n");
    const preview = await e.call("previewCourseImport", { text, courseType: "sentence" });
    probe.sentencePreview = {
      summary: preview.summary, errors: preview.errors, warnings: preview.warnings,
      entries: preview.entries.map((x: Record<string, unknown>) => `${x.term}:${x.status}`),
    };
    const decisions = preview.entries.map((x: Record<string, unknown>) => ({
      term: x.term, meaning: x.meaning, unitTitle: x.unitTitle,
      action: x.status === "duplicate" ? "skip" : x.status === "matched" ? "auto" : "custom",
      ...(x.matchedKind && x.matchedId ? { matchKind: x.matchedKind, matchId: x.matchedId } : {}),
      itemType: x.itemType, taskType: x.taskType ?? undefined,
      skillChain: x.skillChain ?? undefined, payloadJson: x.payloadJson,
    }));
    const commit = await e.call("commitCourseImport", { name: "句子探针", courseType: "sentence", decisions });
    const commit2 = await e.call("commitCourseImport", { name: "句子探针2", courseType: "sentence", decisions });
    probe.sentenceCommit = { first: commit.report, second: commit2.report };
    const q = await e.call("getCourseQueue", { courseId: commit.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    probe.sentenceQueue = q.items.map((i: Record<string, unknown>) => `${i.title}|${i.meaningsZh}|${i.exampleEn}`);
  }

  // 5f 导出往返（自定义/规则/内置/训练）+ 备份恢复往返
  {
    const e = makeEnv();
    const rule = {
      version: 1, useFilter: false, kinds: ["word", "pattern"], cefr: [], topics: [],
      categories: [], goals: [], minValue: 0, status: "all", query: "",
      picked: [
        { kind: "word", itemId: String(ds.words[0]!.id) },
        { kind: "pattern", itemId: ds.patterns[0]!.id },
        { kind: "word", itemId: "999999" },
      ],
      excluded: [], unitSize: 20, limit: 0,
    };
    const preview = await e.call("previewBaseCourse", { rule });
    const created = await e.call("createBaseCourse", { name: "规则探针", rule, mode: "rule" });
    probe.rulePickedInvalid = { previewTotal: preview.total, createdTotal: created.total };
    const shelf = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const ruleRow = shelf.courses.find((c: { id: string }) => c.id === created.courseId);
    probe.ruleCourseType = { courseType: ruleRow.courseType, loadCoefficient: ruleRow.loadCoefficient, total: ruleRow.total };
    const exported = await tryCall(e, "exportCourse", { courseId: created.courseId });
    probe.exportRule = exported.ok
      ? { filename: (exported.value as { filename: string }).filename, jsonHead: (exported.value as { json: string }).json.slice(0, 400) }
      : exported;
    if (exported.ok) {
      const e2 = makeEnv();
      const prev2 = await tryCall(e2, "previewCourseImport", { text: (exported.value as { json: string }).json, courseType: "mixed" });
      probe.exportRuleReimportPreview = prev2.ok
        ? { summary: (prev2.value as { summary: unknown }).summary, courseType: (prev2.value as { courseType: string }).courseType }
        : prev2;
    }
    const exportedBuiltin = await tryCall(e, "exportCourse", { courseId: "builtin-chunks" });
    probe.exportBuiltin = exportedBuiltin.ok
      ? { jsonLen: (exportedBuiltin.value as { json: string }).json.length }
      : exportedBuiltin;
    // 备份往返
    await e.call("gradeItem", { kind: "word", id: String(ds.words[0]!.id), grade: "good", mode: "course", localDate: TODAY, tzOffsetMinutes: TZ });
    const backup = await e.call("exportProgressData", { localDate: TODAY });
    const e3 = makeEnv();
    const restore = await tryCall(e3, "restoreBackup", { json: backup.json, localDate: TODAY });
    probe.backupRestore = restore.ok ? { ok: true } : restore;
    if (restore.ok) {
      const shelf3 = await e3.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
      probe.backupRestoreCourses = shelf3.courses
        .filter((c: { type: string }) => c.type === "custom")
        .map((c: { name: string; total: number; learned: number; isRule: boolean }) => `${c.name}:${c.learned}/${c.total}:rule=${c.isRule}`);
    }
  }

  // 5g 大单元详情截断 + 测验课程范围空池
  {
    const e = makeEnv();
    const decisions = ds.words.slice(0, 600).map((w) => ({
      term: w.word, meaning: "", unitTitle: "大单元", action: "auto",
    }));
    const commit = await e.call("commitCourseImport", {
      name: "大单元探针", courseType: "vocabulary", unitMode: "headings", decisions,
    });
    const detail = await e.call("getCourseDetail", { courseId: commit.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    const detail2 = await e.call("getCourseDetail", { courseId: commit.courseId, itemOffset: detail.items.length, localDate: TODAY, tzOffsetMinutes: TZ });
    probe.bigUnit = {
      report: commit.report, unitTotal: detail.units[0]?.total,
      detailItems: detail.items.length, itemsTotal: detail.itemsTotal,
      page2Items: detail2.items.length, page2Offset: detail2.itemsOffset,
    };
    if (detail.itemsTotal !== 600 || detail2.items.length !== 100) {
      issue("中", "体验", "大单元详情分页契约不完整");
    }
    const empty = await e.call("createCustomCourse", { name: "空池探针", active: false });
    const quiz = await tryCall(e, "getQuiz", {
      type: "meaning", count: 5, scope: { kind: "course", courseId: empty.courseId },
    });
    probe.quizEmptyCourse = quiz.ok
      ? { questions: (quiz.value as { questions: unknown[] }).questions.length }
      : quiz;
  }

  // 5h 多规则课 listCourses 性能
  {
    const e = makeEnv();
    for (let i = 0; i < 10; i++) {
      await e.call("createBaseCourse", {
        name: `规则性能${i}`, mode: "rule",
        rule: {
          version: 1, useFilter: true, kinds: ["word", "chunk", "pattern"],
          cefr: ["A1", "A2"], topics: [], categories: [], goals: [],
          minValue: 0, status: "all", query: "", picked: [], excluded: [],
          unitSize: 20, limit: 0,
        },
      });
    }
    const t = performance.now();
    const shelf = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    probe.listCourses10RuleMs = { ms: Math.round(performance.now() - t), courses: shelf.courses.length };
  }

  // 5i 追加导入释义覆盖 vs 新建导入备注 + bogus match 悬空
  {
    const e = makeEnv();
    const empty = await e.call("createCustomCourse", { name: "追加探针", active: false });
    const preview = await e.call("previewCourseImport", {
      text: "protect 词表义保护", courseType: "vocabulary", targetCourseId: empty.courseId,
    });
    const decisions = preview.entries.map((x: Record<string, unknown>) => ({
      term: x.term, meaning: x.meaning, unitTitle: x.unitTitle, action: "auto",
      matchKind: x.matchedKind, matchId: x.matchedId, itemType: x.itemType,
    }));
    await e.call("appendCourseImport", { courseId: empty.courseId, decisions });
    const detail = await e.call("getCourseDetail", { courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    const q = await e.call("getCourseQueue", { courseId: empty.courseId, localDate: TODAY, tzOffsetMinutes: TZ });
    probe.appendMeaningOverride = {
      detailMeaning: detail.items[0]?.meaningsZh, detailNote: detail.items[0]?.note,
      queueMeaning: q.items[0]?.meaningsZh, baseRepair: detail.baseRepair,
    };
    if (detail.baseRepair.meaningOverrides > 0) {
      issue("高", "内容", "appendCourseImport 把词表释义写成 meaningOverride 覆盖底座（新建导入只进备注），追加后立刻触发底座对账");
    }
    const bogus = await tryCall(e, "commitCourseImport", {
      name: "bogus探针", courseType: "vocabulary",
      decisions: [{ term: "whatever", meaning: "x", unitTitle: "", action: "match", matchKind: "word", matchId: "999999" }],
    });
    probe.bogusMatch = bogus.ok ? { ok: true, report: (bogus.value as { report: unknown }).report } : bogus;
    if (bogus.ok) issue("高", "引用", "commitCourseImport 不校验 matchKind/matchId 存在，bogus 决策建悬空引用");
    const bogusKind = await tryCall(e, "commitCourseImport", {
      name: "bogusKind探针", courseType: "vocabulary",
      decisions: [{ term: "whatever2", meaning: "x", unitTitle: "", action: "match", matchKind: "nonsense", matchId: "1" }],
    });
    probe.bogusMatchKind = bogusKind.ok ? { ok: true } : bogusKind;
  }

  // 5j 导出规则课再导入是否仍为规则课 + 撤销导入误删后来添加
  {
    const e = makeEnv();
    const created = await e.call("createBaseCourse", {
      name: "导出规则探针", mode: "rule",
      rule: {
        version: 1, useFilter: true, kinds: ["word"], cefr: ["A1"], topics: [],
        categories: [], goals: [], minValue: 0, status: "all", query: "",
        picked: [], excluded: [], unitSize: 20, limit: 5,
      },
    });
    const exported = await e.call("exportCourse", { courseId: created.courseId });
    const e2 = makeEnv();
    const prev = await e2.call("previewCourseImport", { text: exported.json, courseType: "mixed" });
    const decisions = prev.entries.map((x: Record<string, unknown>) => ({
      term: x.term, meaning: x.meaning, unitTitle: x.unitTitle,
      action: x.status === "duplicate" ? "skip" : x.status === "matched" ? "auto" : "custom",
      ...(x.matchedKind && x.matchedId ? { matchKind: x.matchedKind, matchId: x.matchedId } : {}),
      itemType: x.itemType, payloadJson: x.payloadJson,
    }));
    const commit = await e2.call("commitCourseImport", {
      name: prev.name || "导出规则探针", courseType: prev.courseType, decisions,
    });
    const shelf2 = await e2.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const row2 = shelf2.courses.find((c: { id: string }) => c.id === commit.courseId);
    // 客户端向导按 preview.rule 恢复动态规则；此处验 preview 透传。
    probe.exportRuleRoundtrip = {
      previewWarnings: prev.warnings, previewRule: Boolean(prev.rule),
      previewSourceKind: prev.sourceKind, snapshotIsRule: row2.isRule,
      totalAfter: row2.total,
    };
    if (!prev.rule || prev.sourceKind !== "rule") issue("中", "关联", "规则课导出预览未透传 rule/sourceKind，向导无法恢复动态规则");

    const e3 = makeEnv();
    const imp = await e3.call("commitCourseImport", {
      name: "撤销探针", courseType: "vocabulary",
      decisions: [{ term: "protect", meaning: "保护", unitTitle: "", action: "auto" }],
    });
    await e3.call("addItemToCourse", {
      courseId: imp.courseId, kind: "word", itemId: String(ds.words[10]!.id),
    });
    await e3.call("undoCourseImport", { batchId: imp.batchId });
    const shelf3 = await e3.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const kept = shelf3.courses.find((c: { id: string }) => c.id === imp.courseId);
    probe.undoImportAfterAdd = { courseKept: Boolean(kept), totalAfter: kept?.total };
    if (!kept || kept.total !== 1) {
      issue("中", "记账", "撤销导入误删导入后手动添加的条目");
    }
  }

  // 5k 徽章短文口径 vs 课程进度口径
  {
    const e = makeEnv();
    await e.call("rebuildSkillCourses", { localDate: TODAY });
    const shelf = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const reading = shelf.courses.find((c: { name: string }) => c.name === "阅读课");
    const detail = await e.call("getCourseDetail", { courseId: reading.id, localDate: TODAY, tzOffsetMinutes: TZ });
    const first = detail.items[0];
    // 模拟主旨答错：reps>0 但未 mastered（gradeItem again）
    await e.call("gradeItem", {
      kind: "custom", id: first.itemId, grade: "again", mode: "course",
      localDate: TODAY, tzOffsetMinutes: TZ,
    });
    const shelf2 = await e.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const reading2 = shelf2.courses.find((c: { id: string }) => c.id === reading.id);
    probe.passageLearnedAfterAgain = { learned: reading2.learned, total: reading2.total };
  }

  // 5l 货架可见性模拟（复刻 Courses.tsx 分组）
  {
    const shelf = await env.call("listCourses", { localDate: TODAY, tzOffsetMinutes: TZ });
    const courses = shelf.courses as Record<string, unknown>[];
    const current = courses.find((c) => c.id === shelf.currentCourseId && !c.archived)
      ?? courses.find((c) => !c.archived);
    const skillChains = ["reading", "listening", "speaking", "writing"];
    const isSkill = (c: Record<string, unknown>) =>
      c.courseType === "skill" && c.courseRole === "course" && skillChains.includes(c.skillChain as string);
    const visible = new Set<string>();
    if (current) visible.add(current.id as string);
    const activeBranches = courses.filter((c) => !c.archived && c.courseRole === "course" && c.id !== current?.id && c.active);
    for (const c of activeBranches) visible.add(c.id as string);
    const skillCourses = skillChains.map((chain) =>
      courses.find((c) => isSkill(c) && c.skillChain === chain && !c.archived && c.id !== current?.id),
    ).filter(Boolean) as Record<string, unknown>[];
    const recommended = skillCourses.filter((c) => !c.active && !visible.has(c.id as string) && (c.percent as number) < 100).slice(0, 2);
    for (const c of recommended) visible.add(c.id as string);
    const mine = courses.filter((c) => !c.archived && c.courseRole === "course" && c.id !== current?.id && !isSkill(c) && c.type === "custom");
    for (const c of mine) if (!visible.has(c.id as string)) visible.add(c.id as string);
    // 换主线：我的课程 + 内置三 tab（全部内置）
    for (const c of courses.filter((c) => !c.archived && c.type === "custom" && c.courseRole === "course")) visible.add(c.id as string);
    for (const c of courses.filter((c) => !c.archived && c.type === "builtin")) visible.add(c.id as string);
    // 更多课程展开：skillRest + training + archived
    for (const c of skillCourses) visible.add(c.id as string);
    for (const c of courses.filter((c) => c.courseRole === "training" && !c.archived)) visible.add(c.id as string);
    for (const c of courses.filter((c) => c.archived)) visible.add(c.id as string);
    const invisible = courses.filter((c) => !visible.has(c.id as string))
      .map((c) => `${c.name}(${c.courseRole}/${c.archived ? "archived" : "active"})`);
    probe.shelfInvisible = invisible;
    if (invisible.length) issue("中", "盘点", `货架不可见课程: ${invisible.join(", ")}`);
    probe.shelfRestCountLabel = {
      skillRest: skillCourses.filter((c) => !visible.has(c.id as string)).length,
      archived: courses.filter((c) => c.archived).length,
      totalCourses: courses.length,
    };
  }

  out.probe = probe;
}

// ---------- 6. 课程治理待决策（孤儿/同名/记音）治理后盘点 ----------
{
  const before = await env.call("getGovernancePreview", { localDate: TODAY });
  const report = await env.call("applyCourseGovernanceDecisions", { localDate: TODAY });
  const after = await env.call("getGovernancePreview", { localDate: TODAY });
  const again = await env.call("applyCourseGovernanceDecisions", { localDate: TODAY });
  out.courseGovernance = {
    before: { orphans: before.orphanItems, sameNameCards: before.sameNameCards },
    report: {
      orphansDeleted: report.orphansDeleted,
      orphansRetained: report.orphansRetained,
      sameNameGroups: report.sameNameMerged.length,
      sameNameTitles: report.sameNameMerged.map((g: { title: string }) => g.title),
      ipaNotesUpdated: report.ipaNotesUpdated,
    },
    after: { orphans: after.orphanItems, sameNameCards: after.sameNameCards },
    idempotent: {
      orphansDeleted: again.orphansDeleted,
      sameNameGroups: again.sameNameMerged.length,
      ipaNotesUpdated: again.ipaNotesUpdated,
    },
  };
  if (after.sameNameCards.count !== 0) issue("中", "治理", `治理后同名卡仍 ${after.sameNameCards.count} 组`);
  if (after.orphanItems.deletable !== 0) issue("中", "治理", `治理后可删孤儿仍 ${after.orphanItems.deletable} 条`);
}

out.issues = issues;
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(out, null, 1));
} else {
  console.log(JSON.stringify(out, null, 1).slice(0, 30000));
  console.log("\nISSUES:", JSON.stringify(issues, null, 1));
}
