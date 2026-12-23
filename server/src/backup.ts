// 数据安全收口（第 1 批）：全量备份导出 / 恢复导入 / 整批撤销。
// 备份覆盖全部个人表（课程结构、自定义条目、进度、日志、诊断、
// 错误日志、阅读记录、主动标记、周复盘调整、导入批次、知识专栏、
// 任务产出、阶段评估、单元徽章、会话快照），带版本号与导出时间；
// 旧版备份（无 version、无新表字段）兼容导入不报错。恢复为合并
// 语义：跳过已存在（默认）或覆盖已有进度，不删除备份里没有的
// 现有行；恢复前自动存快照到 backup_snapshots，撤销时整表替换
// 回恢复前原状。
//
// 治理批门禁：TABLE_REGISTRY 是全部个人表的登记真值——每张表必须
// 登记备份去向（进备份 / 设置单行 / 豁免并注明理由）与清空去向
// （清 / 留并注明理由）。新增 schema 表未登记，回归测试即失败；
// 导出、恢复、撤销、清空全部由注册表驱动，不再手写表清单。
import type { Ctx } from "@hatch/space-sdk";
import { and, desc, eq, getTableColumns } from "drizzle-orm";
import { loadSettings, settingsOut } from "./core";
import * as schema from "./schema";

export const BACKUP_VERSION = 2;
const APP_ID = "ying-yu-dan-ci-xue-xi-ying-yong";

type Row = Record<string, unknown>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any;

export interface TableSpec {
  key: string;
  label: string;
  table: AnyTable;
  keyFields: string[];
  /** backup = 进导出/恢复；settings = 设置单行单独处理；exempt = 豁免。 */
  backup: "backup" | "settings" | "exempt";
  /** clear = 清空进度时删；keep = 保留（结构/设置/快照）。 */
  reset: "clear" | "keep";
  /** 豁免或保留的理由（backup=exempt / reset=keep 时必填）。 */
  reason?: string;
}

// 顺序即恢复插入顺序（课程结构在引用之前）；撤销替换时逆序删除。
// settings 与 backupSnapshots 不参与表级恢复顺序，登记在末尾。
export const TABLE_REGISTRY: TableSpec[] = [
  { key: "courses", label: "课程", table: schema.courses, keyFields: ["id"], backup: "backup", reset: "keep", reason: "课程结构，清空只清进度" },
  { key: "courseUnits", label: "课程单元", table: schema.courseUnits, keyFields: ["id"], backup: "backup", reset: "keep", reason: "课程结构" },
  { key: "customItems", label: "自定义词条", table: schema.customItems, keyFields: ["id"], backup: "backup", reset: "keep", reason: "基座扩展本体，清空只清其进度" },
  { key: "courseItems", label: "课程引用", table: schema.courseItems, keyFields: ["id"], backup: "backup", reset: "keep", reason: "课程结构" },
  { key: "importBatches", label: "导入批次", table: schema.importBatches, keyFields: ["id"], backup: "backup", reset: "keep", reason: "导入撤销凭证，清空后仍可撤销导入" },
  { key: "wordProgress", label: "单词进度", table: schema.wordProgress, keyFields: ["wordId"], backup: "backup", reset: "clear" },
  { key: "chunkProgress", label: "词块进度", table: schema.chunkProgress, keyFields: ["chunkId"], backup: "backup", reset: "clear" },
  { key: "patternProgress", label: "句型进度", table: schema.patternProgress, keyFields: ["patternId"], backup: "backup", reset: "clear" },
  { key: "customProgress", label: "自定义进度", table: schema.customProgress, keyFields: ["customId"], backup: "backup", reset: "clear" },
  { key: "reviewLog", label: "复习日志", table: schema.reviewLog, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "diagnosticState", label: "诊断进度", table: schema.diagnosticState, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "diagnosticResults", label: "诊断结果", table: schema.diagnosticResults, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "diagnosticChunkResults", label: "词块诊断", table: schema.diagnosticChunkResults, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "userSentences", label: "自造句子", table: schema.userSentences, keyFields: ["kind", "itemId"], backup: "backup", reset: "clear" },
  { key: "courseState", label: "弹性计划", table: schema.courseState, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "courseLessons", label: "旧课时记录", table: schema.courseLessons, keyFields: ["day"], backup: "backup", reset: "clear" },
  { key: "moduleProgress", label: "知识专栏", table: schema.moduleProgress, keyFields: ["moduleId"], backup: "backup", reset: "clear" },
  { key: "errorLog", label: "错误日志", table: schema.errorLog, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "readingRecords", label: "阅读记录", table: schema.readingRecords, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "activeMarks", label: "主动标记", table: schema.activeMarks, keyFields: ["kind", "itemId"], backup: "backup", reset: "clear" },
  { key: "weeklyAdjustments", label: "周复盘调整", table: schema.weeklyAdjustments, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "sessionState", label: "会话快照", table: schema.sessionState, keyFields: ["key"], backup: "backup", reset: "clear" },
  { key: "taskOutputs", label: "任务产出与草稿", table: schema.taskOutputs, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "stageAssessments", label: "阶段评估", table: schema.stageAssessments, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "badges", label: "单元徽章", table: schema.badges, keyFields: ["id"], backup: "backup", reset: "clear" },
  { key: "deletionTombstones", label: "删除墓碑", table: schema.deletionTombstones, keyFields: ["id"], backup: "backup", reset: "keep", reason: "删除意图，清空进度不复活已删课程" },
  { key: "settings", label: "设置", table: schema.settings, keyFields: ["id"], backup: "settings", reset: "keep", reason: "单行设置，清空保留偏好" },
  { key: "backupSnapshots", label: "恢复前快照", table: schema.backupSnapshots, keyFields: ["id"], backup: "exempt", reset: "keep", reason: "快照本身即全量备份 payload，进备份会递归膨胀；清空保留以便撤销恢复" },
];

const BACKUP_TABLES: TableSpec[] = TABLE_REGISTRY.filter(
  (t) => t.backup === "backup",
);

/** 清空进度要删的表（注册表驱动，与 resetProgress 动作共用）。 */
export const RESET_CLEAR_TABLES: TableSpec[] = TABLE_REGISTRY.filter(
  (t) => t.reset === "clear",
);

/** 备份覆盖矩阵（门禁与文档共用）：每张个人表的备份/清空去向。 */
export function backupCoverageMatrix(): {
  key: string;
  label: string;
  backup: TableSpec["backup"];
  reset: TableSpec["reset"];
  reason: string;
}[] {
  return TABLE_REGISTRY.map((t) => ({
    key: t.key,
    label: t.label,
    backup: t.backup,
    reset: t.reset,
    reason: t.reason ?? "",
  }));
}

// timestamp_ms 列：JSON 里是 ISO 字符串，写回时转 Date。
const DATE_FIELDS = new Set([
  "dueAt", "firstLearnedAt", "lastReviewedAt", "updatedAt", "createdAt",
  "firstAt", "lastAt", "prevDueAt", "deletedAt",
]);

function columnsOf(spec: TableSpec): Record<string, AnyTable> {
  return getTableColumns(spec.table) as Record<string, AnyTable>;
}

/** 自增键表自然键（批3）：跨库恢复按自然键对账，自增 id 重映射不撞行。 */
const NATURAL_KEYS: Record<string, string[]> = {
  courseItems: ["courseId", "kind", "itemId"],
  reviewLog: ["kind", "itemId", "mode", "grade", "localDate", "createdAt", "eventType"],
  diagnosticResults: ["takenLocalDate", "total", "correct", "estimatedKnown", "suggestedStart", "perLevelJson", "createdAt"],
  diagnosticChunkResults: ["takenLocalDate", "can", "total", "suggestedChunkDaily", "answersJson", "createdAt"],
  errorLog: ["kind", "itemId", "errorType", "localDate", "stage", "hitCount", "createdAt"],
  readingRecords: ["articleId", "mode", "localDate", "retellJson", "gistCorrect", "createdAt"],
  weeklyAdjustments: ["weekStart", "courseId", "prevDaily", "newDaily", "suggestion", "createdAt"],
  taskOutputs: ["itemId", "taskType", "status", "localDate", "text", "createdAt"],
  stageAssessments: ["milestone", "localDate", "total", "correct", "scorePct", "createdAt"],
};
const AUTOINCREMENT_TABLES = new Set(Object.keys(NATURAL_KEYS));
function naturalFields(spec: TableSpec): string[] {
  return NATURAL_KEYS[spec.key] ?? spec.keyFields;
}
function keyOf(spec: TableSpec, row: Row): string {
  return naturalFields(spec).map((f) => {
    const v = row[f];
    return v instanceof Date ? v.toISOString() : String(v ?? "");
  }).join("\u0000");
}

/** 只保留表内已知列（旧备份缺新列走数据库默认，新备份多余字段丢弃）。 */
function sanitizeRow(spec: TableSpec, row: Row): Row {
  const cols = columnsOf(spec);
  const out: Row = {};
  for (const field of Object.keys(cols)) {
    const value = row[field];
    if (value === undefined) continue;
    if (DATE_FIELDS.has(field) && value !== null) {
      const date = value instanceof Date ? value : new Date(value as string | number);
      out[field] = Number.isNaN(date.getTime()) ? null : date;
    } else {
      out[field] = value;
    }
  }
  return out;
}

export interface BackupPayload {
  app: string;
  kind: "backup";
  version: number;
  exportedLocalDate: string;
  exportedAt: string;
  includesSessionState: boolean;
  settings: Row;
  [key: string]: unknown;
}

export async function collectBackup(
  ctx: Ctx,
  localDate: string,
): Promise<{ payload: BackupPayload; counts: Record<string, number> }> {
  const db = ctx.db<typeof schema>();
  const settings = await loadSettings(ctx);
  const payload: BackupPayload = {
    app: APP_ID,
    kind: "backup",
    version: BACKUP_VERSION,
    exportedLocalDate: localDate,
    exportedAt: new Date().toISOString(),
    // 含未完成学习/测验会话快照，恢复后可续原位置；跨天自动失效。
    includesSessionState: true,
    settings: settingsOut(settings) as unknown as Row,
  };
  const counts: Record<string, number> = { settings: 1 };
  for (const spec of BACKUP_TABLES) {
    const rows = (await db.select().from(spec.table)) as Row[];
    if (spec.key === "reviewLog") {
      rows.sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
    }
    payload[spec.key] = rows;
    counts[spec.key] = rows.length;
  }
  return { payload, counts };
}

interface ParsedBackup {
  version: number;
  legacy: boolean;
  exportedAt: string;
  exportedLocalDate: string;
  includesSessionState: boolean;
  settings: Row | null;
  tables: Map<string, Row[]>;
}

export function parseBackup(json: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("不是有效的 JSON 文件，请选应用导出的备份 JSON");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("备份文件格式不对，请选应用导出的备份 JSON");
  }
  const obj = raw as Row;
  if (obj.kind === "course") {
    throw new Error("这是课程导出文件，不是进度备份；课程请在课程页导入");
  }
  if (obj.app !== undefined && obj.app !== APP_ID) {
    throw new Error("这不是本应用的备份文件");
  }
  const version = typeof obj.version === "number" ? obj.version : 1;
  const tables = new Map<string, Row[]>();
  for (const spec of BACKUP_TABLES) {
    const value = obj[spec.key];
    if (value === undefined || value === null) {
      // 旧版备份没有新表字段：按空表处理，兼容导入。
      tables.set(spec.key, []);
      continue;
    }
    if (!Array.isArray(value)) {
      throw new Error(`备份里 ${spec.label} 字段格式不对`);
    }
    const rows: Row[] = [];
    const seen = new Map<string, Row>();
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error(`备份里 ${spec.label} 有一行格式不对`);
      }
      const row = item as Row;
      // 备份内同键重复：后一条为准，避免主键冲突中断恢复。
      seen.set(keyOf(spec, row), row);
    }
    rows.push(...seen.values());
    tables.set(spec.key, rows);
  }
  let settings: Row | null = null;
  if (obj.settings && typeof obj.settings === "object") {
    settings = (Array.isArray(obj.settings)
      ? (obj.settings[0] as Row | undefined)
      : (obj.settings as Row)) ?? null;
  }
  return {
    version,
    legacy: version < BACKUP_VERSION,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : "",
    exportedLocalDate:
      typeof obj.exportedLocalDate === "string" ? obj.exportedLocalDate : "",
    includesSessionState:
      obj.includesSessionState === true || (tables.get("sessionState")?.length ?? 0) > 0,
    settings,
    tables,
  };
}

async function existingKeys(ctx: Ctx, spec: TableSpec): Promise<Set<string>> {
  const db = ctx.db<typeof schema>();
  const cols = columnsOf(spec);
  const selection: Record<string, AnyTable> = {};
  for (const field of naturalFields(spec)) selection[field] = cols[field];
  if (cols.id) selection.id = cols.id;
  const rows = (await db.select(selection).from(spec.table)) as Row[];
  return new Set(rows.map((r) => keyOf(spec, r)));
}

export interface BackupTablePreview {
  key: string;
  label: string;
  count: number;
  conflicts: number;
}

export async function previewBackup(ctx: Ctx, json: string) {
  const parsed = parseBackup(json);
  const db = ctx.db<typeof schema>();
  const tables: BackupTablePreview[] = [
    {
      key: "settings",
      label: "设置",
      count: parsed.settings ? 1 : 0,
      conflicts: parsed.settings ? 1 : 0,
    },
  ];
  // 旧备份不绕墓碑（批3）：当前已删课程名在备份里出现也不复活，
  // 其单元/引用/批次一并跳过。
  const tombstonedNames = new Set(
    (await db.select().from(schema.deletionTombstones))
      .filter((t) => t.scope === "course").map((t) => t.courseName.trim()),
  );
  const blockedCourseIds = new Set<string>();
  for (const row of parsed.tables.get("courses") ?? []) {
    if (tombstonedNames.has(String(row.name ?? "").trim())) blockedCourseIds.add(String(row.id));
  }
  for (const spec of BACKUP_TABLES) {
    let rows = parsed.tables.get(spec.key) ?? [];
    if (blockedCourseIds.size > 0) {
      if (spec.key === "courses") rows = rows.filter((r) => !blockedCourseIds.has(String(r.id)));
      else if (["courseUnits", "courseItems", "importBatches"].includes(spec.key)) {
        rows = rows.filter((r) => !blockedCourseIds.has(String(r.courseId)));
      }
    }
    let conflicts = 0;
    if (rows.length > 0) {
      const existing = await existingKeys(ctx, spec);
      conflicts = rows.filter((r) => existing.has(keyOf(spec, r))).length;
    }
    tables.push({ key: spec.key, label: spec.label, count: rows.length, conflicts });
  }
  return {
    version: parsed.version,
    legacy: parsed.legacy,
    exportedAt: parsed.exportedAt,
    exportedLocalDate: parsed.exportedLocalDate,
    includesSessionState: parsed.includesSessionState,
    totalRows: tables.reduce((a, t) => a + t.count, 0),
    totalConflicts: tables.reduce((a, t) => a + t.conflicts, 0),
    tables,
  };
}

const SETTINGS_NUMBER_FIELDS = ["dailyMinutes", "reviewCap"] as const;
const SETTINGS_BOOL_FIELDS = [
  "phonicsEnabled", "readStepEnabled", "autoReadEnabled", "sentenceParseEnabled",
] as const;

async function applySettings(ctx: Ctx, settings: Row | null): Promise<boolean> {
  if (!settings) return false;
  const db = ctx.db<typeof schema>();
  await loadSettings(ctx);
  const set: Row = { updatedAt: new Date() };
  for (const field of SETTINGS_NUMBER_FIELDS) {
    if (typeof settings[field] === "number") set[field] = settings[field];
  }
  for (const field of SETTINGS_BOOL_FIELDS) {
    const v = settings[field];
    if (typeof v === "boolean") set[field] = v ? 1 : 0;
    else if (typeof v === "number") set[field] = v ? 1 : 0;
  }
  // 旧每日量/起始层/目标停读（批3）：每日量认课程，画像由课程/诊断派生。
  if (settings.accent === "en-GB" || settings.accent === "en-US") {
    set.accent = settings.accent;
  }
  if (
    settings.learningIntensity === "auto" ||
    settings.learningIntensity === "D1" ||
    settings.learningIntensity === "D2" ||
    settings.learningIntensity === "D3"
  ) {
    set.learningIntensity = settings.learningIntensity;
  }
  if (typeof settings.currentCourseId === "string" || settings.currentCourseId === null) {
    set.currentCourseId = settings.currentCourseId;
  }
  if (
    settings.reviewWeekday === null ||
    (typeof settings.reviewWeekday === "number" &&
      settings.reviewWeekday >= 0 && settings.reviewWeekday <= 6)
  ) {
    set.reviewWeekday = settings.reviewWeekday;
  }
  if (typeof settings.loadOverrideDate === "string" || settings.loadOverrideDate === null) {
    set.loadOverrideDate = settings.loadOverrideDate;
  }
  await db.update(schema.settings).set(set).where(eq(schema.settings.id, 1));
  return true;
}

async function insertRows(ctx: Ctx, spec: TableSpec, rows: Row[], remapIds = false): Promise<void> {
  const db = ctx.db<typeof schema>();
  const clean = rows.map((r) => {
    const row = sanitizeRow(spec, r);
    if (remapIds && AUTOINCREMENT_TABLES.has(spec.key)) delete row.id;
    return row;
  });
  for (let i = 0; i < clean.length; i += 100) {
    await db.insert(spec.table).values(clean.slice(i, i + 100));
  }
}

async function updateRows(ctx: Ctx, spec: TableSpec, rows: Row[]): Promise<void> {
  const db = ctx.db<typeof schema>();
  const cols = columnsOf(spec);
  const existingRows = (await db.select().from(spec.table)) as Row[];
  const byNatural = new Map(existingRows.map((r) => [keyOf(spec, r), r]));
  for (const row of rows) {
    const clean = sanitizeRow(spec, row);
    const existing = byNatural.get(keyOf(spec, row));
    if (AUTOINCREMENT_TABLES.has(spec.key) && existing) {
      delete clean.id;
      await db.update(spec.table).set(clean).where(eq(cols.id, existing.id as never));
    } else {
      const where = and(...spec.keyFields.map((f) => eq(cols[f], row[f] as never)));
      await db.update(spec.table).set(clean).where(where);
    }
  }
}

export interface BackupTableResult {
  key: string;
  label: string;
  inserted: number;
  overwritten: number;
  skipped: number;
}

/**
 * 恢复导入（合并）：先自动快照当前全部数据，再按策略写入。
 * skip = 已存在跳过（默认）；overwrite = 已存在覆盖为备份值。
 * 两种策略都不删除备份里没有的现有行。
 */
export async function restoreBackup(
  ctx: Ctx,
  json: string,
  strategy: "skip" | "overwrite",
  localDate: string,
) {
  const parsed = parseBackup(json);
  const db = ctx.db<typeof schema>();
  // 恢复前自动快照，整批可撤销。
  const { payload } = await collectBackup(ctx, localDate);
  const snapshotId = `snap-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await db.insert(schema.backupSnapshots).values({
    id: snapshotId,
    label: `恢复前快照 ${localDate}`,
    payloadJson: JSON.stringify(payload),
    undone: 0,
    createdAt: new Date(),
  });
  // 只留最近 3 份快照，避免日志大时无限膨胀。
  const snapshots = await db
    .select({ id: schema.backupSnapshots.id })
    .from(schema.backupSnapshots)
    .orderBy(desc(schema.backupSnapshots.createdAt));
  for (const old of snapshots.slice(3)) {
    await db
      .delete(schema.backupSnapshots)
      .where(eq(schema.backupSnapshots.id, old.id));
  }

  const tables: BackupTableResult[] = [];
  // 设置：skip 时不动现有设置，overwrite 时应用备份设置。
  if (parsed.settings && strategy === "overwrite") {
    await applySettings(ctx, parsed.settings);
    tables.push({ key: "settings", label: "设置", inserted: 0, overwritten: 1, skipped: 0 });
  } else {
    tables.push({
      key: "settings",
      label: "设置",
      inserted: 0,
      overwritten: 0,
      skipped: parsed.settings ? 1 : 0,
    });
  }
  // 旧备份不绕墓碑（批3）：当前已删课程名在备份里出现也不复活，
  // 其单元/引用/批次一并跳过。
  const tombstonedNames = new Set(
    (await db.select().from(schema.deletionTombstones))
      .filter((t) => t.scope === "course").map((t) => t.courseName.trim()),
  );
  const blockedCourseIds = new Set<string>();
  for (const row of parsed.tables.get("courses") ?? []) {
    if (tombstonedNames.has(String(row.name ?? "").trim())) blockedCourseIds.add(String(row.id));
  }
  for (const spec of BACKUP_TABLES) {
    let rows = parsed.tables.get(spec.key) ?? [];
    let blocked = 0;
    if (blockedCourseIds.size > 0) {
      const before = rows.length;
      if (spec.key === "courses") rows = rows.filter((r) => !blockedCourseIds.has(String(r.id)));
      else if (["courseUnits", "courseItems", "importBatches"].includes(spec.key)) {
        rows = rows.filter((r) => !blockedCourseIds.has(String(r.courseId)));
      }
      blocked = before - rows.length;
    }
    if (rows.length === 0) {
      tables.push({ key: spec.key, label: spec.label, inserted: 0, overwritten: 0, skipped: blocked });
      continue;
    }
    const existing = await existingKeys(ctx, spec);
    const fresh = rows.filter((r) => !existing.has(keyOf(spec, r)));
    const clash = rows.filter((r) => existing.has(keyOf(spec, r)));
    await insertRows(ctx, spec, fresh, true);
    let overwritten = 0;
    let skipped = 0;
    if (strategy === "overwrite") {
      await updateRows(ctx, spec, clash);
      overwritten = clash.length;
    } else {
      skipped = clash.length;
    }
    skipped += blocked;
    tables.push({
      key: spec.key,
      label: spec.label,
      inserted: fresh.length,
      overwritten,
      skipped,
    });
  }
  ctx.invalidateQueries();
  return {
    snapshotId,
    version: parsed.version,
    legacy: parsed.legacy,
    inserted: tables.reduce((a, t) => a + t.inserted, 0),
    overwritten: tables.reduce((a, t) => a + t.overwritten, 0),
    skipped: tables.reduce((a, t) => a + t.skipped, 0),
    tables,
  };
}

/** 撤销恢复：用恢复前快照整表替换，回到恢复前原状。 */
export async function undoRestore(ctx: Ctx, snapshotId: string) {
  const db = ctx.db<typeof schema>();
  const row = (
    await db
      .select()
      .from(schema.backupSnapshots)
      .where(eq(schema.backupSnapshots.id, snapshotId))
  )[0];
  if (!row || row.undone !== 0) throw new Error("这份恢复前快照已撤销或不存在");
  const parsed = parseBackup(row.payloadJson);
  for (const spec of [...BACKUP_TABLES].reverse()) {
    await db.delete(spec.table);
  }
  for (const spec of BACKUP_TABLES) {
    await insertRows(ctx, spec, parsed.tables.get(spec.key) ?? []);
  }
  await applySettings(ctx, parsed.settings);
  await db
    .update(schema.backupSnapshots)
    .set({ undone: 1 })
    .where(eq(schema.backupSnapshots.id, snapshotId));
  ctx.invalidateQueries();
  return { ok: true };
}

export async function latestBackupSnapshot(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const row = (
    await db
      .select()
      .from(schema.backupSnapshots)
      .where(eq(schema.backupSnapshots.undone, 0))
      .orderBy(desc(schema.backupSnapshots.createdAt))
  )[0];
  if (!row) return null;
  return {
    id: row.id,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 清理跨天失效的会话快照，保留今日会话（应用打开时调用）。 */
export async function cleanupStaleSessions(ctx: Ctx, localDate: string) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.sessionState);
  let removed = 0;
  for (const row of rows) {
    let keep = false;
    try {
      const parsed = JSON.parse(row.stateJson) as { localDate?: unknown };
      keep = parsed?.localDate === localDate;
    } catch {
      keep = false;
    }
    if (!keep) {
      await db
        .delete(schema.sessionState)
        .where(eq(schema.sessionState.key, row.key));
      removed += 1;
    }
  }
  return removed;
}
