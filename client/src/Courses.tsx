// 课程区（第 1.5 批）：货架 / 课程详情（单元 + 遮盖三模式）/ 自定义导入
// 四步向导 / 按课程顺序的混合学习会话。课程只是对基座的有序引用，
// 进度与全局一份，评分走统一通道 gradeItem。
import {
useInfiniteQuery,
useMutation,
useQuery,
useQueryClient,
} from "@tanstack/react-query";
import {
Archive,
Award,
ArrowDown,
ArrowUp,
AudioLines,
Blocks,
BookOpen,
BookOpenText,
Braces,
Check,
ChevronRight,
Compass,
Download,
GraduationCap,
Headphones,
Layers,
ListChecks,
MessagesSquare,
NotebookPen,
Briefcase,
Network,
Pencil,
Link2,
Mic,
MoreHorizontal,
PenLine,
Play,
Plus,
Puzzle,
Search,
Shapes,
Target,
Trash2,
Undo2,
Upload,
X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { FinishPlanner, finishText, formatDateZh } from "./Dashboard";
import type { PracticeMode } from "./Practice";
import type { QuizScope } from "./Quiz";
import {
FiveStepSession,
fiveStepEntry,
type FiveStepKind,
} from "./FiveStep";
import { storageGet, storageSet } from "./session";
import {
DEFAULT_IMPORT_COURSE_NAME,
IMPORT_GUIDE_SECTIONS,
IMPORT_SPEC_BY_TYPE,
MATERIAL_TYPE_SPECS,
WORDLIST_TYPE_SPECS,
isWordlistType,
resolveImportCourseName,
type ImportMode,
} from "../../server/src/import-templates";
import { TaskPractice, classifyTask } from "./TaskPractice";
import type { FiveStepItem } from "./FiveStep";
import { StarButton, type StarKind } from "./StarButton";
import {
Badge,
EmptyState,
ErrorState,
Loading,
NavHeader,
OptionSheet,
PickerButton,
ProgressBar,
SectionTitle,
COURSE_TYPE_LABELS,
TOPIC_LABELS,
usePrimaryAccent,
todayLocal,
tzOffsetMinutes,
} from "./shared";

const FIELDS = actionFields<typeof Actions>();

export type Course = ApiResponse<typeof api, "listCourses">["courses"][number];
type CourseDetail = ApiResponse<typeof api, "getCourseDetail">;
type Preview = ApiResponse<typeof api, "previewCourseImport">;

const COVER_COLORS: Record<string, string> = {
  blue: "#0a84ff",
  green: "#30b158",
  teal: "#12a5a5",
  indigo: "#5e5ce6",
  purple: "#bf5af2",
  pink: "#ff375f",
  orange: "#ff9500",
  red: "#ff453a",
};
const COLOR_OPTIONS = Object.keys(COVER_COLORS);
const ICONS: Record<string, typeof BookOpen> = {
  book: BookOpen,
  compass: Compass,
  layers: Layers,
  target: Target,
  blocks: Blocks,
  link: Link2,
  braces: Braces,
  graduation: GraduationCap,
  pen: PenLine,
  audio: AudioLines,
  puzzle: Puzzle,
  shapes: Shapes,
  mic: Mic,
  reading: BookOpenText,
  headphones: Headphones,
  messages: MessagesSquare,
  checklist: ListChecks,
  notebook: NotebookPen,
  briefcase: Briefcase,
  network: Network,
};
const ICON_OPTIONS = Object.keys(ICONS);
const COLOR_LABELS: Record<string, string> = {
  blue: "蓝色",
  green: "绿色",
  teal: "青色",
  indigo: "靛蓝",
  purple: "紫色",
  pink: "粉色",
  orange: "橙色",
  red: "红色",
};
const ICON_LABELS: Record<string, string> = {
  book: "书本",
  compass: "指南针",
  layers: "分层",
  target: "目标",
  blocks: "积木",
  link: "链接",
  braces: "括号",
  graduation: "毕业帽",
  pen: "钢笔",
  audio: "声波",
  puzzle: "拼图",
  shapes: "形状",
  mic: "麦克风",
  reading: "阅读",
  headphones: "耳机",
  messages: "对话",
  checklist: "清单",
  notebook: "纠错本",
  briefcase: "公文包",
  network: "网络",
};

/** 课程设置/导入向导的轻量选择：文字按钮 + 底部弹层，无原生下拉。 */
function SheetPicker({
  label,
  value,
  options,
  onPick,
  ariaLabel,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; hint?: string }[];
  onPick: (value: string) => void;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const valueLabel =
    options.find((o) => o.value === value)?.label ?? value;
  return (
    <div className="block text-sm font-medium">
      <span className="mb-1 block">{label}</span>
      <PickerButton
        valueLabel={valueLabel}
        ariaLabel={ariaLabel ?? `${label}：${valueLabel}，点按切换`}
        onClick={() => setOpen(true)}
      />
      {open && (
        <OptionSheet
          title={ariaLabel ?? label}
          value={value}
          options={options}
          onPick={onPick}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function Cover({ course, size = 52 }: { course: Course; size?: number }) {
  const Icon = ICONS[course.coverIcon] ?? BookOpen;
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-[14px] text-white"
      style={{
        width: size,
        height: size,
        backgroundColor: COVER_COLORS[course.coverColor] ?? COVER_COLORS.blue,
      }}
    >
      <Icon size={Math.round(size * 0.52)} />
    </span>
  );
}

/** 来源二分标签：底座组课为主，导入只做材料，词表匹配次要。 */
export const SOURCE_LABELS: Record<string, string> = {
  builtin: "内置切片",
  rule: "底座规则课",
  snapshot: "底座组课",
  material: "导入材料",
  wordlist: "词表匹配",
};
export function courseSourceLabel(course: Course): string {
  return SOURCE_LABELS[course.sourceKind] ?? "我的课程";
}

/** 类型标签按实际构成：纯句型课标「句型」不标「词块/词汇」。 */
export function courseTypeLabel(course: Course): string {
  const k = course.kinds;
  if (k.pattern > 0 && k.word === 0 && k.chunk === 0 && k.custom === 0) return "句型";
  if (k.chunk > 0 && k.word === 0 && k.pattern === 0 && k.custom === 0) return "词块";
  return COURSE_TYPE_LABELS[course.courseType] ?? "词汇";
}

function finishLabel(course: Course): string {
  if (course.total === 0) return "暂无条目";
  if (course.remaining <= 0) return "已全部学完";
  if (course.dailyAmount <= 0) return "每日 0 · 不推算完成日期";
  return `每日 ${course.dailyAmount} · ${finishText(course.remaining, course.dailyAmount)}${course.finishDate ? `（${formatDateZh(course.finishDate)}）` : ""}`;
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// 删除课程改撤销提示：先隐藏、6 秒后才真正删引用，期间可撤销。
// 注册表在模块级，详情页删除后回货架仍能撤销；不弹二次确认。
const pendingDeletes = new Map<string, { id: string; name: string; timer: number }>();
const pendingListeners = new Set<() => void>();
function notifyPendingDeletes() {
  pendingListeners.forEach((fn) => fn());
}
function scheduleCourseDelete(
  course: { id: string; name: string },
  after: () => void,
) {
  if (pendingDeletes.has(course.id)) return;
  const timer = window.setTimeout(() => {
    pendingDeletes.delete(course.id);
    notifyPendingDeletes();
    void api
      .deleteCourse({ courseId: course.id })
      .catch(() => undefined)
      .then(after);
  }, 6000);
  pendingDeletes.set(course.id, { id: course.id, name: course.name, timer });
  notifyPendingDeletes();
}
function cancelCourseDelete(id: string) {
  const pending = pendingDeletes.get(id);
  if (!pending) return;
  window.clearTimeout(pending.timer);
  pendingDeletes.delete(id);
  notifyPendingDeletes();
}
function usePendingDeletes() {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    pendingListeners.add(listener);
    return () => {
      pendingListeners.delete(listener);
    };
  }, []);
  return [...pendingDeletes.values()];
}

// ---------- 货架 ----------
// 对标视频的教材货架：一屏一个主任务。当前课程大卡 + 大按钮继续学习；
// 我的课程是简单列表行，管理动作收进行尾 … 菜单；内置课程分段小行，
// 未加入只显示「加入」。每日量/完成日期/掌握数等数字移到课程详情设置。

// 货架形态：主线卡 + 在学支线 ≤2 + 推荐支线 + 我的课程（组课/导入）。
// 技能课只认 courseType=skill + courseRole=course + skillChain
// 四链（阅读/听力/口语/写作），不认课名；training/guide 按
// courseRole 隐藏/归档。已删技能课默认不复活，显式重建出对账。
const SKILL_CHAINS = [
  { chain: "reading", label: "阅读", stage: "读→选→查→述→收" },
  { chain: "listening", label: "听力", stage: "听→写→查→跟→述" },
  { chain: "speaking", label: "口语", stage: "备→说→评→重说" },
  { chain: "writing", label: "写作", stage: "纲→写→查→改" },
] as const;
const isSkillCourse = (c: Course) =>
  c.courseType === "skill" &&
  c.courseRole === "course" &&
  SKILL_CHAINS.some((x) => x.chain === c.skillChain);

const BUILTIN_TABS = [
  { key: "level", label: "分层", groups: ["默认", "CEFR 分层"] },
  { key: "goal", label: "目标", groups: ["目标画像"] },
  { key: "chunk", label: "词块句型", groups: ["词块与句型"] },
] as const;

/** 课程页三段：课程（货架+诊断）/ 练习（测验+专项）/ 知识（拼读/句法专栏，音标表在拼读内）。
 *  当前课程卡常驻顶部为一屏主任务，分段在其下切换，每段滚动都短。 */
export type CoursesSegment = "shelf" | "practice" | "knowledge";
const COURSES_SEGMENTS: { key: CoursesSegment; label: string }[] = [
  { key: "shelf", label: "课程" },
  { key: "practice", label: "练习" },
  { key: "knowledge", label: "知识" },
];

export function CourseShelf({
  segment,
  onSegmentChange,
  practiceArea,
  knowledgeArea,
  diagnosticEntry,
  onOpenCourse,
  onStartCourse,
  onImport,
  onCreateBase,
}: {
  segment: CoursesSegment;
  onSegmentChange: (segment: CoursesSegment) => void;
  practiceArea: ReactNode;
  knowledgeArea: ReactNode;
  diagnosticEntry: ReactNode;
  onOpenCourse: (courseId: string) => void;
  onStartCourse: (courseId: string) => void;
  onImport: (mode: ImportMode) => void;
  onCreateBase: () => void;
}) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const data = useQuery({
    queryKey: ["courses", today],
    queryFn: () =>
      api.listCourses({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
  });
  const [showArchived, setShowArchived] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const [newName, setNewName] = useState("");
  const [newNameError, setNewNameError] = useState("");
  const [notice, setNotice] = useState("");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [courseSearch, setCourseSearch] = useState("");
  const [undoAction, setUndoAction] = useState<{ label: string; run: () => void } | null>(null);
  useEffect(() => {
    if (!notice || undoAction || /失败/.test(notice)) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice, undoAction]);
  const pending = usePendingDeletes();
  const [builtinTab, setBuiltinTab] = useState<(typeof BUILTIN_TABS)[number]["key"]>("level");
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["courses"] });
    queryClient.invalidateQueries({ queryKey: ["home"] });
  };
  const rebuildSkills = useMutation({
    mutationFn: async () => await api.rebuildSkillCourses({ localDate: today }),
    onSuccess: (res) => {
      setNotice(
        `技能课已重建：${res.courses.map((c) => `${c.name} ${c.after} 条`).join(" · ")}（重建前已存快照，当前课「${res.currentCourseName}」与在学每日合计 ${res.activeDailyTotal} 不变）`,
      );
      invalidate();
    },
    onError: (e) => setNotice(`重建失败：${e.message}`),
  });
  const setCurrent = useMutation({
    mutationFn: (courseId: string) => api.setCurrentCourse({ courseId }),
    onSuccess: () => {
      setNotice("已设为当前课程");
      setMenuId(null);
      invalidate();
    },
    onError: (e) => setNotice(`切换失败：${e.message}`),
  });
  const update = useMutation({
    mutationFn: (args: Parameters<typeof api.updateCourse>[0]) =>
      api.updateCourse(args),
    onSuccess: invalidate,
    onError: (e) => setNotice(`更新失败：${e.message}`),
  });
  const reorder = useMutation({
    mutationFn: (args: { courseId: string; direction: "up" | "down" }) =>
      api.reorderCourse(args),
    onSuccess: invalidate,
  });
  const exportCourse = useMutation({
    mutationFn: (courseId: string) => api.exportCourse({ courseId }),
    onSuccess: (res) => downloadText(res.filename, res.json),
    onError: (e) => setNotice(`导出失败：${e.message}`),
  });
  const createCourse = useMutation({
    mutationFn: (name: string) =>
      api.createCustomCourse({ name, courseType: "vocabulary", active: false }),
    onSuccess: (res) => {
      setShowNew(false);
      setShowEmpty(false);
      setNewName("");
      invalidate();
      onOpenCourse(res.courseId);
    },
    onError: (e) => setNewNameError(`新建失败：${e.message}`),
  });
  const archiveWithUndo = (course: Course) => {
    const next = !course.archived;
    update.mutate(
      { courseId: course.id, archived: next },
      {
        onSuccess: () => {
          setNotice(next ? `已归档「${course.name}」：不进今日队列，仍可主动复习；设为当前会自动取消归档。` : `已取消归档「${course.name}」。`);
          setUndoAction({
            label: "撤销",
            run: () => {
              update.mutate({ courseId: course.id, archived: !next });
              setUndoAction(null);
              setNotice("");
            },
          });
        },
      },
    );
  };

  if (data.isPending) {
    return (
      <div className="px-4 pb-28 pt-safe sm:px-6 md:pb-12 lg:px-8">
        <Loading text="正在打开课程…" />
      </div>
    );
  }
  if (data.error) {
    return (
      <div className="px-4 pb-28 pt-safe sm:px-6 md:pb-12 lg:px-8">
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      </div>
    );
  }
  const courses = data.data.courses.filter(
    (c) => !pending.some((p) => p.id === c.id),
  );
  const current =
    courses.find((c) => c.id === data.data.currentCourseId && !c.archived && c.courseRole === "course") ??
    courses.find((c) => !c.archived && c.courseRole === "course");
  const mine = courses.filter(
    (c) =>
      !c.archived &&
      c.courseRole === "course" &&
      c.id !== current?.id &&
      !isSkillCourse(c) &&
      c.type === "custom",
  );
  const skillCourses = SKILL_CHAINS.map((def, i) => {
    const course = courses.find(
      (c) => isSkillCourse(c) && c.skillChain === def.chain && !c.archived && c.id !== current?.id,
    );
    return course ? { course, stage: def.stage, order: i + 1 } : null;
  }).filter((x): x is NonNullable<typeof x> => x !== null);
  const tab = BUILTIN_TABS.find((t) => t.key === builtinTab) ?? BUILTIN_TABS[0];
  const builtin = courses.filter(
    (c) =>
      !c.archived &&
      c.type === "builtin" &&
      c.id !== current?.id &&
      (tab.groups as readonly string[]).includes(c.group),
  );
  const archived = courses.filter((c) => c.archived);
  // 货架常显：主线（当前卡）+ 在学支线 ≤2 + 推荐支线 ≤2；
  // 其余全部折叠。不自动加入在学、不改每日量，只是呈现顺序。
  const skillOrder = new Map<string, number>(SKILL_CHAINS.map((c, i) => [c.chain, i]));
  const activeBranches = courses
    .filter(
      (c) =>
        !c.archived &&
        c.courseRole === "course" &&
        c.id !== current?.id &&
        c.active,
    )
    .sort(
      (a, b) =>
        (skillOrder.get(a.skillChain ?? "") ?? 999) - (skillOrder.get(b.skillChain ?? "") ?? 999),
    );
  const activeBranchIds = new Set(activeBranches.map((c) => c.id));
  const recommended = skillCourses
    .filter(
      ({ course }) =>
        !course.active &&
        !activeBranchIds.has(course.id) &&
        course.percent < 100,
    )
    .slice(0, 2)
    .map(({ course }) => course);
  const branchIds = new Set([
    ...activeBranchIds,
    ...recommended.map((c) => c.id),
  ]);
  const imported = mine.filter((c) => !branchIds.has(c.id));
  const skillRest = skillCourses.filter(({ course }) => !branchIds.has(course.id));
  const training = courses.filter((c) => c.courseRole === "training" && !c.archived);
  const restCount = skillRest.length + training.length + archived.length;
  const searchResults = courseSearch.trim()
    ? courses.filter((c) => c.name.toLowerCase().includes(courseSearch.trim().toLowerCase()))
    : [];
  // 换主线「我的课程」：组课/导入/技能等自定义课都可直接设主线。
  const mainlineMine = courses.filter(
    (c) =>
      !c.archived &&
      c.type === "custom" &&
      c.courseRole === "course" &&
      c.id !== current?.id,
  );

  const menuButton =
    "inline-flex min-h-11 items-center gap-1 rounded-[10px] bg-[var(--fill)] px-3 py-2 text-sm font-medium";
  const rowMenu = (course: Course) =>
    menuId === course.id ? (
      <div
        className="flex flex-wrap gap-2 px-4 pb-3.5"
        role="group"
        aria-label={`${course.name} 的管理菜单`}
      >
        <button type="button" className={menuButton} aria-label={`开始学习 ${course.name}`} onClick={() => onStartCourse(course.id)}>
          <Play size={14} /> 开始学习
        </button>
        {course.id !== current?.id && course.courseRole === "course" && (
          <button type="button" className={menuButton} aria-label={`把 ${course.name} 设为当前课程`} onClick={() => setCurrent.mutate(course.id)}>
            设为当前
          </button>
        )}
        {course.courseRole === "course" && !course.archived && (
          <button
            type="button"
            className={menuButton}
            aria-pressed={course.active}
            aria-label={`${course.active ? "移出在学" : "加入在学"} ${course.name}`}
            onClick={() => update.mutate({ courseId: course.id, active: !course.active })}
          >
            {course.active ? "移出在学" : "加入在学"}
          </button>
        )}
        <button type="button" className={menuButton} aria-label={`上移课程 ${course.name}`} onClick={() => reorder.mutate({ courseId: course.id, direction: "up" })}>
          <ArrowUp size={14} /> 上移
        </button>
        <button type="button" className={menuButton} aria-label={`下移课程 ${course.name}`} onClick={() => reorder.mutate({ courseId: course.id, direction: "down" })}>
          <ArrowDown size={14} /> 下移
        </button>
        <button
          type="button"
          className={menuButton}
          aria-label={`${course.archived ? "取消归档" : "归档"}课程 ${course.name}`}
          onClick={() => archiveWithUndo(course)}
        >
          <Archive size={14} /> {course.archived ? "取消归档" : "归档"}
        </button>
        <button type="button" className={menuButton} aria-label={`导出课程 ${course.name} 为 JSON`} onClick={() => exportCourse.mutate(course.id)}>
          <Download size={14} /> 导出
        </button>
        {course.type === "custom" && (
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1 rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-sm font-medium text-[var(--danger)]"
            aria-label={`删除课程 ${course.name}，可撤销`}
            onClick={() => {
              setMenuId(null);
              scheduleCourseDelete(course, invalidate);
            }}
          >
            <Trash2 size={14} /> 删除
          </button>
        )}
      </div>
    ) : null;

  const listRow = (course: Course, subtitle?: string) => (
    <li key={course.id}>
      <div className="flex items-center gap-1 pr-1">
        <button
          type="button"
          onClick={() => onOpenCourse(course.id)}
          aria-label={`查看课程 ${course.name}，已学 ${course.learned}/${course.total}，进度 ${course.percent}%`}
          className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left"
        >
          <Cover course={course} size={42} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 font-semibold">
              <span className="truncate">{course.name}</span>
              {course.active && !course.archived && (
                <Badge tone="accent">在学</Badge>
              )}
              {course.archived && <Badge>已归档</Badge>}
            </span>
            {subtitle && (
              <span className="block truncate text-[13px] text-[var(--dim)]">
                {subtitle}
              </span>
            )}
            <span className="mt-1.5 block">
              <ProgressBar value={course.learned} total={course.total} />
            </span>
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--dim)]">
            {course.percent}%
          </span>
          <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
        </button>
        <button
          type="button"
          aria-label={`直接开始学习 ${course.name}`}
          onClick={() => onStartCourse(course.id)}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <Play size={18} />
        </button>
        <button
          type="button"
          aria-label={`${course.name} 的更多操作`}
          aria-expanded={menuId === course.id}
          onClick={() => setMenuId(menuId === course.id ? null : course.id)}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
        >
          <MoreHorizontal size={20} />
        </button>
      </div>
      {rowMenu(course)}
    </li>
  );


  // 换主线行：每行直接「设为主线」，内置与我的课程共用。
  const mainlineRow = (course: Course, subtitle: string) => (
    <li key={course.id} className="flex items-center gap-1 pr-2">
      <button
        type="button"
        onClick={() => onOpenCourse(course.id)}
        aria-label={`查看课程 ${course.name}，共 ${course.total} 条，进度 ${course.percent}%`}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left"
      >
        <Cover course={course} size={38} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{course.name}</span>
          <span className="block truncate text-[13px] text-[var(--dim)]">
            {subtitle}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`直接开始学习 ${course.name}`}
        onClick={() => onStartCourse(course.id)}
        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
      >
        <Play size={18} />
      </button>
      <button
        type="button"
        aria-label={`把 ${course.name} 设为主线`}
        onClick={() => setCurrent.mutate(course.id)}
        className="min-h-11 shrink-0 rounded-full bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--accent)]"
      >
        设为主线
      </button>
    </li>
  );

  return (
    <div className="mx-auto w-full max-w-[860px] px-4 pb-28 pt-safe sm:px-6 md:pb-12 lg:px-8">
      <div className="flex items-end justify-between gap-3 pt-1">
        <h1 className="large-title">课程</h1>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          aria-expanded={showNew}
          aria-label="新建课程：从底座组课或导入材料"
          className="inline-flex min-h-12 shrink-0 items-center gap-1 rounded-[14px] bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--on-accent)]"
        >
          <Plus size={17} /> 新建课程
        </button>
      </div>
      {showNew && (
        <section
          className="mt-3 rounded-[20px] bg-[var(--surface)] p-4"
          aria-label="新建课程二选一"
        >
          <button
            type="button"
            onClick={onCreateBase}
            aria-label="从底座组课：筛选或搜索勾选词、词块、句型组一门课"
            className="flex min-h-14 w-full items-center gap-3 rounded-[16px] bg-[var(--accent)] px-4 py-3 text-left text-[var(--on-accent)]"
          >
            <Layers size={22} className="shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-bold">从底座组课</span>
              <span className="block text-[13px] opacity-85">
                词 / 词块 / 句型按层级、主题、目标、生词错词筛选或搜索勾选，只建引用
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => onImport("material")}
            aria-label="导入材料：短文、情景对话、句子、技能任务、混合"
            className="mt-2 flex min-h-14 w-full items-center gap-3 rounded-[16px] bg-[var(--fill)] px-4 py-3 text-left"
          >
            <Upload size={20} className="shrink-0 text-[var(--accent)]" />
            <span className="min-w-0 flex-1">
              <span className="block font-bold">导入材料</span>
              <span className="block text-[13px] text-[var(--dim)]">
                底座没有的才导入：短文 / 对话 / 句子 / 技能任务 / 混合
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-[var(--tertiary)]" />
          </button>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onImport("wordlist")}
              aria-label="词表匹配：粘贴外部词表自动匹配底座"
              className="inline-flex min-h-11 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 py-2 text-sm font-medium text-[var(--dim)]"
            >
              词表匹配（有现成词表时）
            </button>
            <button
              type="button"
              onClick={() => setShowEmpty((v) => !v)}
              aria-expanded={showEmpty}
              aria-label="建一门空课，之后查词添加"
              className="inline-flex min-h-11 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 py-2 text-sm font-medium text-[var(--dim)]"
            >
              建空课
            </button>
          </div>
        </section>
      )}
      {showNew && showEmpty && (
        <form
          className="mt-3 rounded-[20px] bg-[var(--surface)] p-4"
          aria-label="新建空课"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newName.trim();
            if (!name) {
              setNewNameError("先给课程起个名字");
              return;
            }
            setNewNameError("");
            createCourse.mutate(name);
          }}
        >
          <label className="block text-sm font-medium">
            新课程名（先建空课）
            <input
              {...FIELDS.createCustomCourse.name}
              aria-label="新课程名"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="如：中考高频词"
              className="mt-1 min-h-11 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          {newNameError && (
            <p role="alert" className="mt-1.5 text-sm text-[var(--danger)]">
              {newNameError}
            </p>
          )}
          <p className="mt-1.5 text-[13px] text-[var(--dim)]">
            建好后在课程详情「查词添加」从底座挑词、词块、句型，或导入材料/词表匹配追加。
          </p>
          <button
            type="submit"
            disabled={createCourse.isPending}
            className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {createCourse.isPending ? "新建中…" : "创建空课"}
          </button>
        </form>
      )}
      {pending.map((p) => (
        <p
          key={p.id}
          role="status"
          className="mt-3 flex items-center gap-3 rounded-[14px] bg-[var(--danger-soft)] px-3.5 py-2.5 text-sm text-[var(--danger)]"
        >
          <span className="min-w-0 flex-1">
            已删除「{p.name}」
          </span>
          <button
            type="button"
            aria-label={`撤销删除课程 ${p.name}`}
            onClick={() => cancelCourseDelete(p.id)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold"
          >
            <Undo2 size={15} /> 撤销删除
          </button>
        </p>
      ))}
      {notice && (
        <p role="status" className="mt-3 flex items-center gap-3 rounded-[14px] bg-[var(--accent-soft)] px-3.5 py-2.5 text-sm text-[var(--accent)]">
          <span className="min-w-0 flex-1">{notice}</span>
          {undoAction && (
            <button
              type="button"
              onClick={undoAction.run}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold"
            >
              <Undo2 size={15} /> {undoAction.label}
            </button>
          )}
        </p>
      )}

      {current && (
        <section aria-label="当前课程" className="mt-4 rounded-[20px] bg-[var(--surface)] p-5">
          <button
            type="button"
            onClick={() => onOpenCourse(current.id)}
            aria-label={`当前课程 ${current.name}，查看详情`}
            className="flex w-full items-center gap-3.5 text-left"
          >
            <Cover course={current} size={58} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-lg font-bold">
                <span className="truncate">{current.name}</span>
                <Badge tone="accent">主线</Badge>
              </span>
              <span className="mt-0.5 block text-sm text-[var(--dim)]">
                已学 {current.learned.toLocaleString()} / {current.total.toLocaleString()} · {current.percent}%
                {current.due > 0 && ` · 到期 ${current.due}`}
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-[var(--tertiary)]" />
          </button>
          <div className="mt-3.5">
            <ProgressBar value={current.learned} total={current.total} />
          </div>
          <button
            type="button"
            onClick={() => onStartCourse(current.id)}
            aria-label={`继续学习 ${current.name}`}
            className="mt-4 flex min-h-14 w-full items-center justify-center gap-1.5 rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
          >
            <Play size={18} /> 继续学习
          </button>
        </section>
      )}

      <div
        className="mt-5 flex rounded-[12px] bg-[var(--fill)] p-1"
        role="group"
        aria-label="课程页分区"
      >
        {COURSES_SEGMENTS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={segment === t.key}
            aria-label={`课程页${t.label}区`}
            onClick={() => onSegmentChange(t.key)}
            className={`min-h-11 flex-1 rounded-[9px] px-2 py-1.5 text-[15px] font-medium ${
              segment === t.key
                ? "bg-[var(--segmented-selected)] font-semibold shadow-sm"
                : "text-[var(--dim)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {segment === "practice" && practiceArea}
      {segment === "knowledge" && knowledgeArea}
      {segment === "shelf" && (
        <>
      <label className="mt-4 flex min-h-12 items-center gap-2 rounded-[14px] bg-[var(--surface)] px-3.5">
        <Search size={17} className="shrink-0 text-[var(--tertiary)]" />
        <input
          aria-label="搜索课程"
          value={courseSearch}
          onChange={(e) => setCourseSearch(e.target.value)}
          placeholder="搜索课程名（含归档与训练区）"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-[16px] outline-none"
        />
        {courseSearch && (
          <button type="button" aria-label="清空课程搜索" onClick={() => setCourseSearch("")} className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]">
            <X size={17} />
          </button>
        )}
      </label>
      {courseSearch.trim() ? (
        <section aria-label="课程搜索结果" className="mt-4">
          <SectionTitle>搜索结果（{searchResults.length}）</SectionTitle>
          {searchResults.length > 0 ? (
            <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
              {searchResults.map((course) =>
                listRow(course, `${course.courseRole === "training" ? "训练区 · " : course.courseRole === "guide" ? "导学 · " : ""}${courseSourceLabel(course)} · ${courseTypeLabel(course)}课 · 每日 ${course.dailyAmount}`),
              )}
            </ul>
          ) : (
            <p className="rounded-[20px] bg-[var(--surface)] px-4 py-4 text-sm text-[var(--dim)]">没有名字含「{courseSearch.trim()}」的课程。</p>
          )}
        </section>
      ) : (
        <>
      <p className="mt-4 text-[13px] text-[var(--dim)]">
        主线 = 今日主课 · 在学支线计入负荷 · 推荐支线想学再加入
      </p>
      {activeBranches.length > 0 && (
        <section aria-label="在学支线" className="mt-4">
          <SectionTitle>在学支线</SectionTitle>
          <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
            {activeBranches.map((course) => {
              const def = SKILL_CHAINS.find((c) => c.chain === course.skillChain);
              return listRow(
                course,
                `支线${def ? ` · ${def.stage}` : ""} · 每日 ${course.dailyAmount}`,
              );
            })}
          </ul>
        </section>
      )}
      {recommended.length > 0 && (
        <section aria-label="推荐支线" className="mt-4">
          <SectionTitle>推荐支线</SectionTitle>
          <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
            {recommended.map((course) => {
              const def = SKILL_CHAINS.find((c) => c.chain === course.skillChain);
              return listRow(
                course,
                `支线${def ? ` · ${def.stage}` : ""}`,
              );
            })}
          </ul>
        </section>
      )}
      {skillCourses.length < 4 && (
        <section aria-label="重建技能课" className="mt-4 rounded-[20px] bg-[var(--surface)] p-4">
          <p className="font-semibold">技能课 {skillCourses.length}/4</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            阅读 24 短文 · 听力 24 脚本 · 口语 24 话题场景卡 · 写作 20 题目卡。已删的不会自动恢复，点这里显式重建（先存快照，不动主线进度）。
          </p>
          <button
            type="button"
            disabled={rebuildSkills.isPending}
            onClick={() => rebuildSkills.mutate()}
            aria-label="重建四门技能课"
            className="mt-3 min-h-11 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)] disabled:opacity-50"
          >
            {rebuildSkills.isPending ? "重建中…" : "重建技能课"}
          </button>
        </section>
      )}
      {imported.length > 0 && (
        <section aria-label="我的课程" className="mt-4">
          <SectionTitle>我的课程</SectionTitle>
          <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
            {imported.map((course) =>
              listRow(
                course,
                `${courseSourceLabel(course)} · ${courseTypeLabel(course)}课 · 每日 ${course.dailyAmount}`,
              ),
            )}
          </ul>
        </section>
      )}
      <section aria-label="换主线" className="mt-7">
        <SectionTitle>换主线</SectionTitle>
        <p className="-mt-1 mb-2.5 text-[13px] text-[var(--dim)]">
          任何课都可作主线：底座组课、导入材料、技能课、内置切片都行，选一门即可
        </p>
        {mainlineMine.length > 0 && (
          <>
            <p className="mb-1.5 text-sm font-semibold">我的课程</p>
            <ul className="mb-3 divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
              {mainlineMine.map((course) =>
                mainlineRow(
                  course,
                  `${courseTypeLabel(course)}课 · ${course.total.toLocaleString()} 条 · 已学 ${course.percent}%${course.active ? " · 在学" : ""}`,
                ),
              )}
            </ul>
            <p className="mb-1.5 text-sm font-semibold">内置课程</p>
          </>
        )}
        <div className="mb-2.5 flex rounded-[12px] bg-[var(--fill)] p-1" role="group" aria-label="换主线分类">
          {BUILTIN_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={builtinTab === t.key}
              onClick={() => setBuiltinTab(t.key)}
              className={`min-h-11 flex-1 rounded-[9px] px-2 py-1.5 text-sm font-medium ${
                builtinTab === t.key ? "bg-[var(--segmented-selected)] font-semibold shadow-sm" : "text-[var(--dim)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {builtin.length > 0 ? (
          <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
            {builtin.map((course) =>
              mainlineRow(
                course,
                `${course.total.toLocaleString()} 条 · 已学 ${course.percent}%`,
              ),
            )}
          </ul>
        ) : (
          <p className="rounded-[20px] bg-[var(--surface)] px-4 py-4 text-sm text-[var(--dim)]">
            这一组已是主线
          </p>
        )}
      </section>

      <button
        type="button"
        onClick={() => setShowAll((v) => !v)}
        aria-expanded={showAll}
        aria-label={showAll ? "收起更多课程" : `展开更多课程（技能其余、训练区与归档），共 ${restCount} 门`}
        className="mt-6 flex min-h-12 w-full items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold"
      >
        <span>更多课程 · 技能其余 / 训练区 / 归档（{restCount}）</span>
        <ChevronRight
          size={18}
          className={`shrink-0 text-[var(--tertiary)] transition-transform ${showAll ? "rotate-90" : ""}`}
        />
      </button>
      {showAll && (
        <>
      {skillRest.length > 0 && (
        <section aria-label="技能课" className="mt-7">
          <SectionTitle>技能课</SectionTitle>
          <p className="-mt-1 mb-2.5 text-[13px] text-[var(--dim)]">
            阅读 → 听力 → 口语 → 写作，材料任务直接练；拼读/构词/造句在知识五表练
          </p>
          <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
            {skillRest.map(({ course, stage, order }) =>
              listRow(course, `第 ${order} 步 · ${stage}`),
            )}
          </ul>
        </section>
      )}

      {training.length > 0 && (
        <section aria-label="法表训练区" className="mt-7">
          <SectionTitle>法表训练区</SectionTitle>
          <p className="-mt-1 mb-2.5 text-[13px] text-[var(--dim)]">
            拼读 / 构词 / 造句的判分容器，日常从知识专栏进入；这里可看详情、导出与归档，不设主线不计负荷。
          </p>
          <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
            {training.map((course) => listRow(course, `训练区 · 每日 ${course.dailyAmount}`))}
          </ul>
        </section>
      )}
      {archived.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
            className="mt-7 min-h-11 text-sm font-semibold text-[var(--accent)]"
          >
            {showArchived ? "隐藏已归档" : `已归档（${archived.length}）`}
          </button>
          {showArchived && (
            <>
            <p className="mb-2 text-[13px] leading-relaxed text-[var(--dim)]">
              已归档 · 不进今日队列，可主动复习；设为当前课程会自动取消归档并加入在学。
            </p>
            <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)]">
              {archived.map((course) =>
                listRow(
                  course,
                  course.archivedInto
                    ? `已并入 ${course.archivedInto}`
                    : undefined,
                ),
              )}
            </ul>
            </>
          )}
        </>
      )}
        </>
      )}
      {diagnosticEntry}
        </>
      )}
        </>
      )}
    </div>
  );
}

// ---------- 从底座组课（主路） ----------
// 底座有的不导入：词/词块/句型按条件筛选或搜索勾选直接提取引用。
// 线性三步：①选内容（预设一键命中，自己挑折叠在次级）②看清单
// （命中大字、构成拆解、可排除/恢复）③成课（命名/分单元/固定或
// 动态一句话说清）。底部常驻栏全程显示已选数 + 查看清单 + 生成
// 课程，选了词任何时刻都知道点哪里成课；预设点选后零配置可直接
// 生成（默认命名/分单元/每日量已备好）。
// 选择模型（用户实测回归：勾选 3 条却显示已选 400）：已选 = 我勾
// 的。筛选条件只决定浏览范围，默认只收勾选；整包必须显式点「整包
// 加入」（预设包点选即整包并明示），可撤销整包只留勾选。计数永远
// 拆清：已勾选 X · 整包 Y · 合计 Z，勾选已在包内不重复计并标示。

type BaseKind = "word" | "chunk" | "pattern";
type BaseStatus = "all" | "unlearned" | "learned" | "newBook" | "wrong";
interface BaseRule {
  version: 1;
  useFilter: boolean;
  kinds: BaseKind[];
  cefr: string[];
  topics: string[];
  categories: string[];
  goals: string[];
  minValue: number;
  status: BaseStatus;
  query: string;
  picked: { kind: BaseKind; itemId: string }[];
  excluded: { kind: BaseKind; itemId: string }[];
  unitSize: number;
  limit: number;
}

const BASE_KIND_OPTIONS: { value: BaseKind; label: string }[] = [
  { value: "word", label: "词" },
  { value: "chunk", label: "词块" },
  { value: "pattern", label: "句型" },
];
const BASE_GOAL_OPTIONS = ["备考", "职场", "口语", "学术"];
const BASE_STATUS_OPTIONS: { value: BaseStatus; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "unlearned", label: "未学" },
  { value: "learned", label: "已学" },
  { value: "newBook", label: "生词本" },
  { value: "wrong", label: "错词" },
];

interface BasePreset {
  key: string;
  label: string;
  sub: string;
  color: string;
  icon: typeof BookOpen;
  name: string;
  kinds: BaseKind[];
  cefr: string[];
  goals: string[];
  status: BaseStatus;
  mode: "rule" | "snapshot";
}

/** 常用包置顶：一点即命中，条数由服务端实时算（生词/错词随进度变）。 */
const BASE_PRESETS: BasePreset[] = [
  { key: "zhongkao", label: "中考词汇", sub: "A1–B1 · 备考词", color: "#0a84ff", icon: GraduationCap, name: "中考词汇", kinds: ["word"], cefr: ["A1", "A2", "B1"], goals: ["备考"], status: "all", mode: "snapshot" },
  { key: "gaokao", label: "高考词汇", sub: "A2–B2 · 备考词", color: "#5e5ce6", icon: BookOpen, name: "高考词汇", kinds: ["word"], cefr: ["A2", "B1", "B2"], goals: ["备考"], status: "all", mode: "snapshot" },
  { key: "cet", label: "四六级词汇", sub: "B1–C1 · 学术", color: "#bf5af2", icon: Award, name: "四六级词汇", kinds: ["word"], cefr: ["B1", "B2", "C1"], goals: ["备考", "学术"], status: "all", mode: "snapshot" },
  { key: "workplace", label: "职场英语", sub: "B1–B2 · 职场词", color: "#ff9500", icon: Briefcase, name: "职场英语", kinds: ["word"], cefr: ["B1", "B2"], goals: ["职场"], status: "all", mode: "snapshot" },
  { key: "speaking", label: "日常口语", sub: "A1–A2 · 口语词", color: "#30b158", icon: MessagesSquare, name: "日常口语词", kinds: ["word"], cefr: ["A1", "A2"], goals: ["口语"], status: "all", mode: "snapshot" },
  { key: "chunks", label: "常用词块", sub: "A1–B1 · 搭配短语", color: "#12a5a5", icon: Blocks, name: "常用词块", kinds: ["chunk"], cefr: ["A1", "A2", "B1"], goals: [], status: "all", mode: "snapshot" },
  { key: "newBook", label: "我的生词", sub: "随学随减 · 动态", color: "#ff375f", icon: NotebookPen, name: "我的生词本", kinds: ["word", "chunk", "pattern"], cefr: [], goals: [], status: "newBook", mode: "rule" },
  { key: "wrong", label: "我的错词", sub: "答错汇集 · 动态", color: "#ff453a", icon: Target, name: "我的错词", kinds: ["word", "chunk", "pattern"], cefr: [], goals: [], status: "wrong", mode: "rule" },
];

function presetRule(preset: BasePreset): BaseRule {
  return {
    version: 1,
    useFilter: true,
    kinds: preset.kinds,
    cefr: preset.cefr,
    topics: [],
    categories: [],
    goals: preset.goals,
    minValue: 0,
    status: preset.status,
    query: "",
    picked: [],
    excluded: [],
    unitSize: 20,
    limit: 0,
  };
}

export function BaseCourseWizard({
  onBack,
  backLabel = "返回课程",
  onDone,
  onStart,
}: {
  onBack: () => void;
  backLabel?: string;
  onDone: (courseId: string) => void;
  onStart?: (courseId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const primaryAccent = usePrimaryAccent();
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);
  // 初始零选中：没点预设、没开筛选、没勾选时已选就是 0，不预填一包。
  const [kinds, setKinds] = useState<BaseKind[]>(["word"]);
  const [cefr, setCefr] = useState<string[]>(["A1", "A2", "B1"]);
  const [goals, setGoals] = useState<string[]>(["备考"]);
  const [topics, setTopics] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [status, setStatus] = useState<BaseStatus>("all");
  const [minValue, setMinValue] = useState(0);
  const [query, setQuery] = useState("");
  // 整包是否已加入（rule.useFilter）：默认否，只收勾选。filterTouched
  // 记录用户是否动过筛选条件——没动过时搜索跨类型、也不报整包数。
  const [packIncluded, setPackIncluded] = useState(false);
  const [filterTouched, setFilterTouched] = useState(false);
  const [picked, setPicked] = useState<
    Map<string, { kind: BaseKind; itemId: string; title: string }>
  >(new Map());
  const [excluded, setExcluded] = useState<
    Map<string, { kind: BaseKind; itemId: string; title: string }>
  >(new Map());
  const [unitSize, setUnitSize] = useState(20);
  const [limit, setLimit] = useState(0);
  const [daily, setDaily] = useState("12");
  const [mode, setMode] = useState<"rule" | "snapshot">("snapshot");
  const [setCurrent, setSetCurrent] = useState(false);
  const [notice, setNotice] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [report, setReport] = useState<{
    courseId: string;
    total: number;
    learned: number;
    units: number;
    isRule: boolean;
  } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(searchQuery.trim()),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    if (step === 3 && nameError) nameInputRef.current?.focus();
    // 只在切步时滚动/聚焦，nameError 变化不重复抢焦点。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const rule: BaseRule = useMemo(
    () => ({
      version: 1,
      useFilter: packIncluded,
      kinds,
      cefr,
      topics,
      categories,
      goals,
      minValue,
      status,
      query: query.trim(),
      picked: [...picked.values()].map(({ kind, itemId }) => ({ kind, itemId })),
      excluded: [...excluded.values()].map(({ kind, itemId }) => ({ kind, itemId })),
      unitSize,
      limit,
    }),
    [packIncluded, kinds, cefr, topics, categories, goals, minValue, status, query, picked, excluded, unitSize, limit],
  );
  const [debouncedRule, setDebouncedRule] = useState(rule);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedRule(rule), 200);
    return () => window.clearTimeout(timer);
  }, [rule]);

  const preview = useQuery({
    queryKey: ["base-preview", JSON.stringify(debouncedRule)],
    queryFn: () => api.previewBaseCourse({ rule: debouncedRule }),
  });
  // 预设卡条数：一次批量算，点选前就知道每包多少条。
  const presetCounts = useQuery({
    queryKey: ["base-preset-counts"],
    queryFn: () =>
      api.previewBasePresets({ rules: BASE_PRESETS.map(presetRule) }),
    staleTime: 60_000,
  });
  // 搜索勾选跟随类型选择：动过筛选条件后只搜已选类型（选句型就只
  // 出句型），没动过时跨词/词块/句型全部搜。勾选默认就是全部已选，
  // 整包加入后勾选与整包取并集、已在包内不重复计。
  const searchRule: BaseRule = useMemo(
    () => ({
      version: 1,
      useFilter: true,
      kinds: filterTouched || packIncluded ? kinds : ["word", "chunk", "pattern"],
      cefr: [],
      topics: [],
      categories: [],
      goals: [],
      minValue: 0,
      status: "all",
      query: debouncedSearch,
      picked: [],
      excluded: [],
      unitSize: 20,
      limit: 0,
    }),
    [debouncedSearch, filterTouched, packIncluded, kinds],
  );
  const search = useQuery({
    queryKey: [
      "base-search",
      JSON.stringify(searchRule),
      packIncluded ? JSON.stringify(debouncedRule) : "",
    ],
    queryFn: () =>
      api.previewBaseCourse({
        rule: searchRule,
        // 整包已加入时给搜索行标示「已在包内」。
        ...(packIncluded ? { packRule: debouncedRule } : {}),
      }),
    enabled: debouncedSearch.length > 0,
  });

  const create = useMutation({
    mutationFn: () =>
      api.createBaseCourse({
        name: name.trim(),
        rule,
        mode,
        dailyAmount: Math.max(1, Math.min(200, Number(daily) || 12)),
        setCurrent,
      }),
    onSuccess: (res) => {
      setReport(res);
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["base-preset-counts"] });
    },
    onError: (e) => {
      setNotice(`生成失败：${e.message}`);
      setStep(3);
    },
  });

  const toggleIn = <T,>(list: T[], value: T): T[] =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  /** 手动改筛选条件 = 不再是某个预设包；勾选/排除不取消预设（并集/删减）。
   *  改条件只改浏览范围，绝不自动把整包计入已选。 */
  const touchFilter = () => {
    setSelectedPreset(null);
    setFilterTouched(true);
  };

  /** 显式整包加入：点了才把符合条件的整包计入已选。 */
  const addPack = () => {
    setFilterTouched(true);
    setPackIncluded(true);
    setNotice("");
  };
  /** 撤销整包：只保留我勾选的，筛选条件保留可再整包加入。 */
  const undoPack = () => {
    setPackIncluded(false);
    setSelectedPreset(null);
    setNotice("");
  };

  const applyPreset = (preset: BasePreset) => {
    setSelectedPreset(preset.key);
    setName(preset.name);
    setNameError("");
    setKinds(preset.kinds);
    setCefr(preset.cefr);
    setGoals(preset.goals);
    setTopics([]);
    setCategories([]);
    setStatus(preset.status);
    setMinValue(0);
    setQuery("");
    // 预设包点选即整包加入（明确动作，界面明示条数，可撤销整包）。
    setPackIncluded(true);
    setFilterTouched(true);
    setLimit(0);
    setMode(preset.mode);
    setExcluded(new Map());
    setNotice("");
    // 已勾选的保留并集加入，清单步会拆解构成。
  };

  const togglePicked = (item: { kind: BaseKind; itemId: string; title: string }) => {
    const key = `${item.kind}:${item.itemId}`;
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, item);
      return next;
    });
    // 勾选即加入：若此前被排除，恢复。
    setExcluded((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  };

  /** 清单行点击 = 最终收/不收：收着的点掉即排除（含取消勾选），已排除可恢复。 */
  const excludeItem = (item: { kind: BaseKind; itemId: string; title: string }) => {
    const key = `${item.kind}:${item.itemId}`;
    setPicked((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
    setExcluded((prev) => new Map(prev).set(key, item));
  };
  const restoreItem = (key: string) =>
    setExcluded((prev) => {
      const next = new Map(prev);
      next.delete(key);
      return next;
    });

  const presetTotal =
    selectedPreset && picked.size === 0 && excluded.size === 0
      ? presetCounts.data?.totals[
          BASE_PRESETS.findIndex((p) => p.key === selectedPreset)
        ]
      : undefined;
  const total = preview.data?.total ?? presetTotal ?? 0;
  const learned = preview.data?.learned ?? 0;
  // 计数三拆：已勾选 X · 整包 Y · 合计 Z（Z = X − 已在包内 + Y）。
  const pickedCount = picked.size;
  const pickedInPackCount = packIncluded
    ? (preview.data?.pickedInPack.length ?? 0)
    : 0;
  const packCount = packIncluded
    ? Math.max(0, total - (preview.data?.pickedExtra ?? 0))
    : 0;
  const splitText = packIncluded
    ? `已勾选 ${pickedCount} 条${pickedInPackCount > 0 ? `（${pickedInPackCount} 条已在包内）` : ""} · 整包 ${packCount.toLocaleString()} 条 · 合计 ${total.toLocaleString()} 条`
    : `已勾选 ${pickedCount} 条 · 合计 ${total.toLocaleString()} 条`;
  const selectedPresetLabel = BASE_PRESETS.find(
    (p) => p.key === selectedPreset,
  )?.label;
  const counting = preview.isFetching && preview.data === undefined && presetTotal === undefined;
  const units = total > 0 ? Math.ceil(total / unitSize) : 0;
  const recommendedMode: "rule" | "snapshot" =
    status === "newBook" || status === "wrong" ? "rule" : "snapshot";

  const generate = () => {
    if (total === 0 || create.isPending) return;
    if (!name.trim()) {
      setNameError("先给课程起个名字");
      setStep(3);
      return;
    }
    if (mode === "snapshot" && total > 5000) {
      setNotice(
        `固定清单最多收 5,000 条（当前 ${total.toLocaleString()} 条）：改「动态更新」，或回第 1 步加条件 / 设上限收窄。`,
      );
      setStep(3);
      return;
    }
    setNotice("");
    create.mutate();
  };

  const chipCls = (active: boolean) =>
    `min-h-11 w-full rounded-full px-2 py-2 text-sm ${
      active
        ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
        : "bg-[var(--fill)] font-medium"
    }`;
  const chipGrid = (
    label: string,
    cols: string,
    children: ReactNode,
  ) => (
    <div className="mt-3.5">
      <p className="text-sm font-medium">{label}</p>
      <div className={`mt-1.5 grid ${cols} gap-1.5`} role="group" aria-label={label}>
        {children}
      </div>
    </div>
  );

  if (report) {
    return (
      <div className="mx-auto w-full max-w-[860px] px-4 pb-16 sm:px-6 lg:px-8">
        <NavHeader title="从底座组课" backLabel={backLabel} onBack={onBack} />
        <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green-fill)] text-white">
            <Check size={28} />
          </span>
          <p className="mt-3 text-lg font-semibold">
            {report.isRule ? "规则课" : "课程"}「{name.trim()}」已生成
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            共 {report.total.toLocaleString()} 条 · 已学 {report.learned.toLocaleString()} ·{" "}
            {report.units} 个单元
            {report.isRule
              ? " · 内容随底座与你的进度动态更新"
              : " · 清单已固定，可在课内查词添加增删"}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {onStart && (
              <button
                type="button"
                onClick={() => onStart(report.courseId)}
                className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
              >
                <Play size={16} /> 直接开始学习
              </button>
            )}
            <button
              type="button"
              onClick={() => onDone(report.courseId)}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold"
            >
              打开课程
            </button>
            <button
              type="button"
              onClick={onBack}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-4 py-3 font-semibold"
            >
              回课程货架
            </button>
          </div>
        </section>
      </div>
    );
  }

  const stepLabels = ["选内容", "看清单", "成课"] as const;

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-24px)] w-full max-w-[860px] flex-col px-4 sm:px-6 lg:px-8">
      <NavHeader title="从底座组课" backLabel={backLabel} onBack={onBack} />
      {/* 三步指示：已走过的步可点回，未选内容时不能跳清单/成课。 */}
      <ol className="mt-3 grid grid-cols-3 gap-1.5" aria-label="组课步骤">
        {stepLabels.map((label, i) => {
          const n = (i + 1) as 1 | 2 | 3;
          const active = step === n;
          const reachable = n === 1 || total > 0 || step > n;
          return (
            <li key={label}>
              <button
                type="button"
                disabled={!reachable}
                aria-current={active ? "step" : undefined}
                aria-label={`第 ${n} 步 ${label}${active ? "（当前）" : ""}`}
                onClick={() => setStep(n)}
                className={`min-h-11 w-full rounded-full px-2 py-2 text-sm ${
                  active
                    ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                    : "bg-[var(--fill)] font-medium disabled:opacity-45"
                }`}
              >
                {n} {label}
              </button>
            </li>
          );
        })}
      </ol>
      {notice && (
        <p role="alert" className="mt-3 rounded-[16px] bg-[var(--amber-soft)] p-3.5 text-sm text-[var(--amber)]">
          {notice}
        </p>
      )}

      <div className="flex-1 pb-4">
        {step === 1 && (
          <>
            <h2 className="mt-4 text-xl font-bold">选一包，或自己挑</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">
              点一包 = 整包加入，下方直接生成课程；自己挑默认只收勾选的。
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4" role="group" aria-label="常用包">
              {BASE_PRESETS.map((preset, i) => {
                const selected = selectedPreset === preset.key;
                const count = presetCounts.data?.totals[i];
                const Icon = preset.icon;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`选${preset.label}${count !== undefined ? `，${count} 条` : ""}`}
                    onClick={() => applyPreset(preset)}
                    className={`relative rounded-[20px] bg-[var(--surface)] p-3 text-left ${
                      selected ? "ring-2 ring-[var(--accent)]" : ""
                    }`}
                  >
                    {selected && (
                      <span className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                        <Check size={14} />
                      </span>
                    )}
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 items-center justify-center rounded-[10px] text-white"
                      style={{ background: preset.color }}
                    >
                      <Icon size={20} />
                    </span>
                    <span className="mt-1.5 block text-[16px] font-bold leading-snug">
                      {preset.label}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] leading-snug text-[var(--dim)]">
                      {preset.sub}
                      <span className="ml-1.5 font-semibold text-[var(--accent)]">
                        {count === undefined
                          ? "… 条"
                          : count === 0
                            ? "暂无"
                            : `${count.toLocaleString()} 条`}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {packIncluded && selectedPresetLabel && (
              <div
                className="mt-2.5 flex items-center gap-2 rounded-[14px] bg-[var(--accent-soft)] px-3.5 py-2"
                role="status"
              >
                <p className="min-w-0 flex-1 text-sm font-medium">
                  已整包加入「{selectedPresetLabel}」{packCount.toLocaleString()} 条
                  {pickedCount > 0 ? ` · 已勾选 ${pickedCount} 条` : ""}
                </p>
                <button
                  type="button"
                  aria-label="撤销整包，只保留勾选的条目"
                  onClick={undoPack}
                  className="min-h-11 shrink-0 rounded-full bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold text-[var(--accent)]"
                >
                  撤销整包
                </button>
              </div>
            )}

            <section className="mt-3 rounded-[20px] bg-[var(--surface)]" aria-label="自己挑">
              <button
                type="button"
                aria-expanded={customOpen}
                aria-label={customOpen ? "收起自己挑" : "展开自己挑：筛选或搜索勾选"}
                onClick={() => setCustomOpen((v) => !v)}
                className="flex min-h-14 w-full items-center gap-2.5 px-5 py-3 text-left"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--fill)] text-[var(--accent)]">
                  <Search size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">自己挑</span>
                  <span className="block truncate text-[13px] text-[var(--dim)]">
                    {packIncluded && !selectedPresetLabel
                      ? `整包已加入 ${packCount.toLocaleString()} 条${pickedCount > 0 ? ` · 已勾选 ${pickedCount} 条` : ""}`
                      : pickedCount > 0
                        ? `已勾选 ${pickedCount} 条`
                        : "搜索逐条勾选，或按条件整包加入"}
                  </span>
                </span>
                <ChevronRight
                  size={18}
                  className={`shrink-0 text-[var(--dim)] transition-transform ${customOpen ? "rotate-90" : ""}`}
                />
              </button>
              {customOpen && (
                <div className="px-5 pb-5">
                  <p className="text-sm font-semibold">
                    按条件浏览
                    <span className="ml-2 font-normal text-[var(--dim)]">
                      筛选只决定浏览范围，不会自动加入
                    </span>
                  </p>
                  {(
                    <>
                      {chipGrid("类型（可混合）", "grid-cols-3", <>
                        {BASE_KIND_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={kinds.includes(option.value)}
                            aria-label={`${kinds.includes(option.value) ? "取消" : "加入"}${option.label}`}
                            onClick={() => {
                              const next = toggleIn(kinds, option.value);
                              if (next.length > 0) {
                                touchFilter();
                                setKinds(next);
                                // 类型专属条件随类型走：去掉词就清目标/
                                // 主题/价值，去掉词块+句型就清类别，
                                // 不留看不见的残留条件误导命中。
                                if (!next.includes("word")) {
                                  setGoals([]);
                                  setTopics([]);
                                  setMinValue(0);
                                }
                                if (
                                  !next.includes("chunk") &&
                                  !next.includes("pattern")
                                ) {
                                  setCategories([]);
                                }
                              }
                            }}
                            className={chipCls(kinds.includes(option.value))}
                          >
                            {option.label}
                          </button>
                        ))}
                      </>)}
                      {chipGrid("CEFR 层级", "grid-cols-6", <>
                        {CEFR_FILTERS.filter(Boolean).map((level) => (
                          <button
                            key={level}
                            type="button"
                            aria-pressed={cefr.includes(level)}
                            aria-label={`${cefr.includes(level) ? "取消" : "加入"} ${level} 层级`}
                            onClick={() => {
                              touchFilter();
                              setCefr(toggleIn(cefr, level));
                            }}
                            className={chipCls(cefr.includes(level))}
                          >
                            {level}
                          </button>
                        ))}
                      </>)}
                      {kinds.includes("word") &&
                        chipGrid("考试 / 目标（只筛词）", "grid-cols-4", <>
                          {BASE_GOAL_OPTIONS.map((goal) => (
                            <button
                              key={goal}
                              type="button"
                              aria-pressed={goals.includes(goal)}
                              aria-label={`${goals.includes(goal) ? "取消" : "加入"}${goal}目标`}
                              onClick={() => {
                                touchFilter();
                                setGoals(toggleIn(goals, goal));
                              }}
                              className={chipCls(goals.includes(goal))}
                            >
                              {goal}
                            </button>
                          ))}
                        </>)}
                      {chipGrid("状态", "grid-cols-5", <>
                        {BASE_STATUS_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={status === option.value}
                            aria-label={`只看${option.label}`}
                            onClick={() => {
                              touchFilter();
                              setStatus(option.value);
                              if (option.value === "newBook" || option.value === "wrong") {
                                setMode("rule");
                              }
                            }}
                            className={chipCls(status === option.value)}
                          >
                            {option.label}
                          </button>
                        ))}
                      </>)}
                      {/* 整包显式化：符合条件多少条明示，点了整包加入才
                          计入已选；已加入可撤销整包只留勾选。 */}
                      <div className="mt-3 rounded-[14px] bg-[var(--fill)] px-3.5 py-2.5">
                        {preview.error ? (
                          <p role="alert" className="text-sm text-[var(--danger)]">
                            预览失败：{preview.error.message}
                          </p>
                        ) : packIncluded ? (
                          <div className="flex items-center gap-2">
                            <p className="min-w-0 flex-1 text-sm" role="status">
                              <span className="font-semibold">
                                整包已加入 {packCount.toLocaleString()} 条
                              </span>
                              <span className="block text-[13px] text-[var(--dim)]">
                                {splitText}
                              </span>
                            </p>
                            <button
                              type="button"
                              aria-label="撤销整包，只保留勾选的条目"
                              onClick={undoPack}
                              className="min-h-11 shrink-0 rounded-full bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold text-[var(--accent)]"
                            >
                              撤销整包
                            </button>
                          </div>
                        ) : !filterTouched ? (
                          <p className="text-sm text-[var(--dim)]" role="status">
                            还没选整包：直接搜索勾选，或调上面的条件后整包加入。
                            {pickedCount > 0 ? ` ${splitText}。` : ""}
                          </p>
                        ) : (
                          <div className="flex items-center gap-2">
                            <p className="min-w-0 flex-1 text-sm" role="status">
                              {preview.data ? (
                                <>
                                  <span className="font-semibold">
                                    符合条件 {preview.data.filterTotal.toLocaleString()} 条
                                  </span>
                                  <span className="block text-[13px] text-[var(--dim)]">
                                    词 {preview.data.filterCounts.word.toLocaleString()} · 词块{" "}
                                    {preview.data.filterCounts.chunk.toLocaleString()} · 句型{" "}
                                    {preview.data.filterCounts.pattern.toLocaleString()}
                                    {pickedCount > 0 ? ` · ${splitText}` : " · 还未加入"}
                                  </span>
                                </>
                              ) : (
                                "正在计算符合条件条数…"
                              )}
                            </p>
                            <button
                              type="button"
                              disabled={!preview.data || preview.data.filterTotal === 0}
                              aria-label={
                                preview.data
                                  ? `整包加入符合条件的 ${preview.data.filterTotal} 条`
                                  : "整包加入"
                              }
                              onClick={addPack}
                              className="min-h-11 shrink-0 rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40"
                            >
                              {preview.data
                                ? limit > 0 && preview.data.filterTotal > limit
                                  ? `整包加入（上限 ${limit} 条）`
                                  : `整包加入（${preview.data.filterTotal.toLocaleString()} 条）`
                                : "整包加入"}
                            </button>
                          </div>
                        )}
                      </div>
                      <details className="mt-3.5">
                        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--accent)]">
                          更多筛选（主题 / 类别 / 价值 / 关键词 / 上限）
                        </summary>
                        {kinds.includes("word") &&
                          (preview.data?.topics.length ?? 0) > 0 &&
                          chipGrid("主题（只筛词）", "grid-cols-3 sm:grid-cols-5", <>
                            {(preview.data?.topics ?? []).map((topic) => (
                              <button
                                key={topic.value}
                                type="button"
                                aria-pressed={topics.includes(topic.value)}
                                aria-label={`${topics.includes(topic.value) ? "取消" : "加入"}主题${topic.label}，${topic.count} 词`}
                                onClick={() => {
                                  touchFilter();
                                  setTopics(toggleIn(topics, topic.value));
                                }}
                                className={chipCls(topics.includes(topic.value))}
                              >
                                {topic.label}
                              </button>
                            ))}
                          </>)}
                        {(kinds.includes("chunk") || kinds.includes("pattern")) &&
                          (preview.data?.categories.length ?? 0) > 0 &&
                          chipGrid("类别（只筛词块 / 句型）", "grid-cols-3 sm:grid-cols-4", <>
                            {(preview.data?.categories ?? []).map((category) => (
                              <button
                                key={category.value}
                                type="button"
                                aria-pressed={categories.includes(category.value)}
                                aria-label={`${categories.includes(category.value) ? "取消" : "加入"}类别${category.value}，${category.count} 条`}
                                onClick={() => {
                                  touchFilter();
                                  setCategories(toggleIn(categories, category.value));
                                }}
                                className={chipCls(categories.includes(category.value))}
                              >
                                {category.value}
                              </button>
                            ))}
                          </>)}
                        {kinds.includes("word") &&
                          chipGrid("价值分（词频权重，只筛词）", "grid-cols-4", <>
                            {[0, 7, 9, 11].map((value) => (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={minValue === value}
                                aria-label={value === 0 ? "价值分不限" : `价值分至少 ${value}`}
                                onClick={() => {
                                  touchFilter();
                                  setMinValue(value);
                                }}
                                className={chipCls(minValue === value)}
                              >
                                {value === 0 ? "不限" : `≥${value}`}
                              </button>
                            ))}
                          </>)}
                        <label className="mt-3.5 flex items-center gap-2 rounded-[12px] bg-[var(--fill)] px-3">
                          <Search size={17} className="shrink-0 text-[var(--dim)]" />
                          <input
                            aria-label="关键词筛选，英文或中文"
                            value={query}
                            onChange={(e) => {
                              touchFilter();
                              setQuery(e.target.value);
                            }}
                            placeholder="关键词筛选（可选），如 protect / 保护"
                            className="min-h-12 min-w-0 flex-1 bg-transparent text-[16px] outline-none"
                          />
                          {query && (
                            <button
                              type="button"
                              aria-label="清空关键词筛选"
                              onClick={() => {
                                touchFilter();
                                setQuery("");
                              }}
                              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
                            >
                              <X size={16} />
                            </button>
                          )}
                        </label>
                        {chipGrid("命中上限", "grid-cols-5", <>
                          {[0, 100, 300, 500, 1000].map((value) => (
                            <button
                              key={value}
                              type="button"
                              aria-pressed={limit === value}
                              aria-label={value === 0 ? "命中不限量" : `最多收 ${value} 条`}
                              onClick={() => {
                                touchFilter();
                                setLimit(value);
                              }}
                              className={chipCls(limit === value)}
                            >
                              {value === 0 ? "不限" : `${value}`}
                            </button>
                          ))}
                        </>)}
                      </details>
                    </>
                  )}

                  <p className="mt-4 text-sm font-medium">
                    搜索勾选
                    <span className="ml-2 font-normal text-[var(--dim)]">
                      {filterTouched || packIncluded
                        ? `只搜已选类型（${kinds.map((k) => CANDIDATE_KIND_LABELS[k]).join("+")}）${packIncluded ? "，勾选额外加入、已在包内不重复计" : "，勾几条就收几条"}`
                        : "跨词 / 词块 / 句型搜，勾几条就收几条"}
                    </span>
                  </p>
                  <label className="mt-2 flex items-center gap-2 rounded-[12px] bg-[var(--fill)] px-3">
                    <Search size={17} className="shrink-0 text-[var(--dim)]" />
                    <input
                      aria-label="搜索词、词块、句型勾选加入"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜英文或中文，如 take off / 保护"
                      className="min-h-12 min-w-0 flex-1 bg-transparent text-[16px] outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        aria-label="清空搜索勾选"
                        onClick={() => setSearchQuery("")}
                        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
                      >
                        <X size={16} />
                      </button>
                    )}
                  </label>
                  {picked.size > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5" aria-label="已勾选条目">
                      {[...picked.entries()].map(([key, item]) => {
                        const inPack =
                          packIncluded &&
                          (preview.data?.pickedInPack.includes(key) ?? false);
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-label={`取消勾选 ${item.title}${inPack ? "（已在整包内）" : ""}`}
                            onClick={() => togglePicked(item)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[13px] font-medium text-[var(--accent)]"
                          >
                            {item.title}
                            {inPack ? " · 已在包内" : ""} <X size={13} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {debouncedSearch &&
                    (search.isPending ? (
                      <p className="py-4 text-center text-sm text-[var(--dim)]">正在查找…</p>
                    ) : search.error ? (
                      <p role="alert" className="py-4 text-center text-sm text-[var(--danger)]">
                        查找失败：{search.error.message}
                      </p>
                    ) : (search.data?.sample.length ?? 0) === 0 ? (
                      <p className="py-4 text-center text-sm text-[var(--dim)]">
                        没找到，换个关键词试试。
                      </p>
                    ) : (
                      <ul className="mt-1 divide-y-[0.5px] divide-[var(--border)]">
                        {(search.data?.sample ?? []).map((item) => {
                          const key = `${item.kind}:${item.itemId}`;
                          const isPicked = picked.has(key);
                          const inPack = packIncluded && item.inPack;
                          return (
                            <li key={key}>
                              <button
                                type="button"
                                aria-pressed={isPicked}
                                aria-label={`${isPicked ? "取消勾选" : "勾选加入"} ${item.title}${inPack ? "（已在整包内，不重复计）" : ""}`}
                                onClick={() =>
                                  togglePicked({ kind: item.kind, itemId: item.itemId, title: item.title })
                                }
                                className="flex min-h-12 w-full items-center gap-2.5 py-2.5 text-left"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                                    isPicked
                                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                                      : inPack
                                        ? "bg-[var(--green-soft)] text-[var(--green)]"
                                        : "bg-[var(--fill)] text-transparent"
                                  }`}
                                >
                                  <Check size={14} />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="headword block truncate text-[16px] font-semibold leading-snug">
                                    {item.title}
                                  </span>
                                  <span className="block truncate text-[13px] text-[var(--dim)]">
                                    {item.meaningsZh || "（无释义）"}
                                  </span>
                                </span>
                                <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--dim)]">
                                  {CANDIDATE_KIND_LABELS[item.kind]} · {item.cefr}
                                  {item.learned ? " · 已学" : ""}
                                  {inPack ? " · 已在包内" : ""}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ))}
                </div>
              )}
            </section>
          </>
        )}

        {step === 2 && (
          <>
            <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 text-center" aria-label="清单构成">
              <p className="text-sm text-[var(--dim)]">这门课将收</p>
              <p className="mt-0.5 text-4xl font-bold leading-tight" role="status">
                {counting ? "…" : total.toLocaleString()}
                <span className="ml-1 text-lg font-semibold">条</span>
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {preview.error
                  ? `预览失败：${preview.error.message}`
                  : `已学 ${learned.toLocaleString()} · 词 ${preview.data?.counts.word ?? 0} / 词块 ${preview.data?.counts.chunk ?? 0} / 句型 ${preview.data?.counts.pattern ?? 0} · 约 ${units} 个单元`}
              </p>
              {preview.data && (
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--dim)]" role="status">
                  {splitText}
                  {preview.data.excludedApplied > 0 &&
                    ` · 已排除 ${preview.data.excludedApplied} 条`}
                  {packIncluded && limit > 0 && ` · 整包上限 ${limit} 条`}
                </p>
              )}
              {preview.data?.summary && (
                <p className="mt-0.5 text-[13px] text-[var(--dim)]">{preview.data.summary}</p>
              )}
            </section>

            {total === 0 && !counting && (
              <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5 text-center">
                <p className="font-semibold">还没有条目</p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                  {status === "newBook"
                    ? "生词本还是空的：学习时标「不认识」的词会出现在这里。"
                    : status === "wrong"
                      ? "还没有错词：答错的条目会自动汇集到这里。"
                      : "回第 1 步选一包，或放宽筛选、搜索勾选几条。"}
                </p>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="mt-3 min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
                >
                  回去选内容
                </button>
              </section>
            )}

            {(preview.data?.sample.length ?? 0) > 0 && (
              <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5" aria-label="清单明细">
                <p className="text-sm font-medium">
                  清单
                  <span className="ml-2 font-normal text-[var(--dim)]">
                    点一行可去掉不要的
                  </span>
                </p>
                <ul className="mt-1 divide-y-[0.5px] divide-[var(--border)]">
                  {(preview.data?.sample ?? []).map((item) => {
                    const key = `${item.kind}:${item.itemId}`;
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          aria-pressed={true}
                          aria-label={`去掉 ${item.title}`}
                          onClick={() =>
                            excludeItem({ kind: item.kind, itemId: item.itemId, title: item.title })
                          }
                          className="flex min-h-12 w-full items-center gap-2.5 py-2.5 text-left"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]"
                          >
                            <Check size={14} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="headword block truncate text-[16px] font-semibold leading-snug">
                              {item.title}
                              {(primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk) && (
                                <span className="ipa ml-1.5 text-[12px] font-normal text-[var(--dim)]">
                                  {primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk}
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-[13px] text-[var(--dim)]">
                              {item.meaningsZh || "（无释义）"}
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-0.5">
                            <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--dim)]">
                              {CANDIDATE_KIND_LABELS[item.kind]} · {item.cefr}
                              {picked.has(key) && packIncluded && item.inPack
                                ? " · 勾选·已在包内"
                                : picked.has(key)
                                  ? " · 勾选"
                                  : packIncluded && item.inPack
                                    ? " · 整包"
                                    : ""}
                            </span>
                            {item.learned && (
                              <span className="text-[11px] font-medium text-[var(--green)]">已学</span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {total > (preview.data?.sample.length ?? 0) && (
                  <p className="mt-1 text-[13px] text-[var(--dim)]">
                    每类先显示一部分（共 {preview.data?.sample.length} 条），生成时收全 {total.toLocaleString()} 条。
                  </p>
                )}
              </section>
            )}

            {excluded.size > 0 && (
              <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5" aria-label="已排除条目">
                <p className="text-sm font-medium">
                  已排除 {excluded.size} 条
                  <span className="ml-2 font-normal text-[var(--dim)]">点一下恢复</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[...excluded.entries()].map(([key, item]) => (
                    <button
                      key={key}
                      type="button"
                      aria-label={`恢复加入 ${item.title}`}
                      onClick={() => restoreItem(key)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[13px] font-medium text-[var(--dim)] line-through"
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="mt-4 text-xl font-bold">给它起个名，就能生成</h2>
            <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5" aria-label="成课设置">
              <label className="block text-sm font-medium">
                课程名
                <input
                  {...FIELDS.createBaseCourse.name}
                  ref={nameInputRef}
                  aria-label="课程名"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameError("");
                  }}
                  placeholder="如：中考词汇"
                  className="mt-1 min-h-12 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                />
              </label>
              {nameError && (
                <p role="alert" className="mt-1.5 text-sm text-[var(--danger)]">
                  {nameError}
                </p>
              )}
              <p className="mt-2 text-sm text-[var(--dim)]" role="status">
                {splitText} · 已学 {learned.toLocaleString()} · 约 {units} 个单元
              </p>
              {chipGrid("自动分单元（每单元条数）", "grid-cols-4", <>
                {[10, 20, 30, 50].map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={unitSize === size}
                    aria-label={`每单元 ${size} 条`}
                    onClick={() => setUnitSize(size)}
                    className={chipCls(unitSize === size)}
                  >
                    {size} 条
                  </button>
                ))}
              </>)}
              <div className="mt-3.5 flex flex-wrap items-end gap-3">
                <label className="block text-sm font-medium">
                  每日量（条）
                  <input
                    aria-label="每日量"
                    inputMode="numeric"
                    value={daily}
                    onChange={(e) => setDaily(e.target.value.replace(/[^0-9]/g, ""))}
                    className="mt-1 min-h-11 w-24 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                </label>
                <button
                  type="button"
                  aria-pressed={setCurrent}
                  aria-label="生成后设为当前课程并加入在学"
                  onClick={() => setSetCurrent((v) => !v)}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm ${
                    setCurrent
                      ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                      : "bg-[var(--fill)] font-medium"
                  }`}
                >
                  设为当前课程
                </button>
              </div>
            </section>

            <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5" aria-label="生成方式">
              <p className="text-sm font-medium">这门课之后怎么变？</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2" role="group" aria-label="固定清单或动态更新">
                <button
                  type="button"
                  aria-pressed={mode === "snapshot"}
                  aria-label="固定清单：就这批条目，之后可增删"
                  onClick={() => setMode("snapshot")}
                  className={`min-h-14 rounded-[14px] px-4 py-3 text-left ${
                    mode === "snapshot" ? "bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "bg-[var(--fill)]"
                  }`}
                >
                  <span className="block font-bold">
                    固定清单{recommendedMode === "snapshot" ? " · 推荐" : ""}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-[var(--dim)]">
                    就这 {total.toLocaleString()} 条，之后可查词添加、删条目。
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "rule"}
                  aria-label="动态更新：保存条件，内容随进度变"
                  onClick={() => setMode("rule")}
                  className={`min-h-14 rounded-[14px] px-4 py-3 text-left ${
                    mode === "rule" ? "bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "bg-[var(--fill)]"
                  }`}
                >
                  <span className="block font-bold">
                    动态更新{recommendedMode === "rule" ? " · 推荐" : ""}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-[var(--dim)]">
                    {packIncluded
                      ? "保存整包条件，生词 / 错词变了课跟着变；不能手动增删，可转固定。"
                      : "只勾选时与固定清单相同；整包加入后保存条件动态更新。"}
                  </span>
                </button>
              </div>
              {mode === "snapshot" && total > 5000 && (
                <p role="alert" className="mt-2 text-sm text-[var(--amber)]">
                  固定清单最多 5,000 条：改「动态更新」，或回第 1 步收窄条件。
                </p>
              )}
              <p className="mt-3 text-[13px] leading-relaxed text-[var(--dim)]">
                只建底座引用，不复制词条、不动已有进度；默认不加入在学、不抢主线。点下方「生成课程」完成。
              </p>
            </section>
          </>
        )}
      </div>

      {/* 常驻底部栏：已选数 + 查看清单 + 生成课程，任何一步都在。 */}
      <div className="material hairline-t sticky bottom-0 -mx-4 px-4 pb-safe pt-2.5 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex items-stretch gap-2">
          <div
            className="flex min-w-[76px] flex-col items-center justify-center rounded-[14px] bg-[var(--fill)] px-2 py-1.5"
            role="status"
            aria-label={`已选合计 ${total} 条：${splitText}`}
          >
            <span className="whitespace-nowrap text-[10px] font-medium leading-tight text-[var(--dim)]">
              {packIncluded && pickedCount > 0
                ? `勾选${pickedCount}·整包${packCount.toLocaleString()}`
                : packIncluded
                  ? "整包已选"
                  : "已勾选"}
            </span>
            <span className="text-[17px] font-bold leading-tight">
              {counting ? "…" : `${total.toLocaleString()} 条`}
            </span>
          </div>
          <button
            type="button"
            aria-label={step === 2 ? "返回选内容" : "查看清单"}
            onClick={() => setStep(step === 2 ? 1 : 2)}
            className="min-h-14 shrink-0 whitespace-nowrap rounded-[14px] bg-[var(--fill)] px-3.5 py-3 font-semibold"
          >
            {step === 2 ? "选内容" : "查看清单"}
          </button>
          <button
            type="button"
            disabled={create.isPending || total === 0}
            aria-label={`生成课程${name.trim() ? `「${name.trim()}」` : ""}，共 ${total} 条`}
            onClick={generate}
            className="min-h-14 min-w-0 flex-1 whitespace-nowrap rounded-[14px] bg-[var(--accent)] px-2 py-3 text-[16px] font-semibold text-[var(--on-accent)] disabled:opacity-40"
          >
            {create.isPending
              ? "生成中…"
              : total === 0
                ? "先选内容"
                : `生成课程（${total.toLocaleString()} 条）`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- 课内查词添加 ----------

type CandidateKind = "word" | "chunk" | "pattern";
const CANDIDATE_KIND_LABELS: Record<CandidateKind, string> = {
  word: "词",
  chunk: "词块",
  pattern: "句型",
};
const CEFR_FILTERS = ["", "A1", "A2", "B1", "B2", "C1", "C2"];

/**
 * 自定义课内自行查找添加：跨词/词块/句型搜索或按层级、主题浏览，
 * 点选多条批量加入当前单元，也可逐条一键加入；已在课内不可重复加。
 * 只加引用不动全局进度，加入后留在面板可继续加，可撤销整批。
 */
function CourseSearchPanel({
  courseId,
  courseName,
  unitId,
  unitTitle,
  onClose,
}: {
  courseId: string;
  courseName: string;
  unitId: string;
  unitTitle: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const primaryAccent = usePrimaryAccent();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [kind, setKind] = useState<"all" | CandidateKind>("all");
  const [cefr, setCefr] = useState("");
  const [facet, setFacet] = useState("");
  const [selected, setSelected] = useState<
    Map<string, { kind: CandidateKind; itemId: string; title: string }>
  >(new Map());
  const [notice, setNotice] = useState("");
  const [undoItems, setUndoItems] = useState<
    { kind: CandidateKind; itemId: string }[] | null
  >(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const search = useInfiniteQuery({
    queryKey: [
      "course-candidates",
      courseId,
      debouncedQuery,
      kind,
      cefr,
      facet,
    ],
    queryFn: ({ pageParam }) =>
      api.searchCourseCandidates({
        courseId,
        query: debouncedQuery,
        kind,
        cefr,
        facet,
        page: pageParam,
        pageSize: 30,
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      pages.length * 30 < last.total ? pages.length : undefined,
  });
  const firstPage = search.data?.pages[0];
  const items = search.data?.pages.flatMap((p) => p.items) ?? [];
  const total = firstPage?.total ?? 0;
  const counts = firstPage?.counts;
  const facets = firstPage?.facets ?? [];

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["course-detail"] });
    queryClient.invalidateQueries({ queryKey: ["courses"] });
    queryClient.invalidateQueries({ queryKey: ["home"] });
    queryClient.invalidateQueries({ queryKey: ["course-candidates"] });
  };
  const add = useMutation({
    mutationFn: (toAdd: { kind: CandidateKind; itemId: string }[]) =>
      api.addItemsToCourse({
        courseId,
        ...(unitId ? { unitId } : {}),
        items: toAdd,
      }),
    onSuccess: (res) => {
      invalidate();
      setSelected((prev) => {
        const next = new Map(prev);
        for (const a of res.added) next.delete(`${a.kind}:${a.itemId}`);
        return next;
      });
      setNotice(
        res.added.length > 0
          ? `已加入 ${res.added.length} 条到「${unitTitle}」${res.skipped > 0 ? `，${res.skipped} 条已在课内跳过` : ""}，可继续加`
          : "选中的都已在课内，没有重复加入",
      );
      setUndoItems(res.added.length > 0 ? res.added : null);
    },
    onError: (e) => {
      setNotice(`加入失败：${e.message}`);
      setUndoItems(null);
    },
  });
  const undo = useMutation({
    mutationFn: (toRemove: { kind: CandidateKind; itemId: string }[]) =>
      api.removeCourseItems({ courseId, items: toRemove }),
    onSuccess: (res) => {
      invalidate();
      setNotice(`已撤销，移除 ${res.removed} 条引用，进度不动`);
      setUndoItems(null);
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });
  const busy = add.isPending || undo.isPending;

  const toggleSelect = (item: (typeof items)[number]) => {
    if (item.inCourse) return;
    const key = `${item.kind}:${item.itemId}`;
    if (!selected.has(key) && selected.size >= 200) {
      setNotice("一次最多选 200 条，先加入这一批再继续选。");
      return;
    }
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, { kind: item.kind, itemId: item.itemId, title: item.title });
      return next;
    });
  };

  const chipCls = (active: boolean) =>
    `min-h-11 shrink-0 rounded-full px-3.5 py-2 text-sm font-medium ${
      active
        ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
        : "bg-[var(--fill)]"
    }`;

  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`查词添加，加入 ${courseName} 的 ${unitTitle}`}
      onClick={onClose}
    >
      <div
        className="sheet-enter flex max-h-[92dvh] w-full max-w-[640px] flex-col rounded-t-[20px] bg-[var(--surface)] sm:max-h-[86dvh] sm:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-5 pb-2 pt-4">
          <h3 className="min-w-0 flex-1 truncate text-[17px] font-semibold">
            查词添加
            <span className="ml-2 text-sm font-normal text-[var(--dim)]">
              加入「{unitTitle}」
            </span>
          </h3>
          <button
            type="button"
            aria-label="关闭查词添加"
            onClick={onClose}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill)]"
          >
            <X size={18} />
          </button>
        </div>
        <div className="px-5">
          <label className="flex items-center gap-2 rounded-[12px] bg-[var(--fill)] px-3">
            <Search size={17} className="shrink-0 text-[var(--dim)]" />
            <input
              {...FIELDS.searchCourseCandidates.query}
              aria-label="搜索词、词块、句型，英文或中文"
              value={query}
              autoFocus
              placeholder="搜英文或中文，如 protect / 保护 / take off"
              onChange={(e) => setQuery(e.target.value)}
              className="min-h-12 min-w-0 flex-1 bg-transparent text-[16px] outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
                className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
              >
                <X size={16} />
              </button>
            )}
          </label>
          <div
            className="-mx-5 mt-2.5 flex gap-2 overflow-x-auto px-5 pb-1"
            role="group"
            aria-label="类型筛选"
          >
            {(
              [
                { value: "all", label: "全部" },
                { value: "word", label: "词" },
                { value: "chunk", label: "词块" },
                { value: "pattern", label: "句型" },
              ] as { value: "all" | CandidateKind; label: string }[]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={kind === option.value}
                aria-label={`只看${option.label}${
                  option.value !== "all" && counts
                    ? `，${counts[option.value].toLocaleString()} 条`
                    : ""
                }`}
                onClick={() => {
                  setKind(option.value);
                  setFacet("");
                }}
                className={chipCls(kind === option.value)}
              >
                {option.label}
                {option.value !== "all" && counts && (
                  <span className="opacity-75">
                    {" "}
                    {counts[option.value].toLocaleString()}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div
            className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1"
            role="group"
            aria-label="层级筛选"
          >
            {CEFR_FILTERS.map((level) => (
              <button
                key={level || "all"}
                type="button"
                aria-pressed={cefr === level}
                aria-label={level ? `只看 ${level} 层级` : "全部层级"}
                onClick={() => setCefr(level)}
                className={chipCls(cefr === level)}
              >
                {level || "全部层级"}
              </button>
            ))}
          </div>
          {kind !== "all" && facets.length > 0 && (
            <div
              className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1"
              role="group"
              aria-label={kind === "word" ? "主题筛选" : "类别筛选"}
            >
              <button
                type="button"
                aria-pressed={facet === ""}
                aria-label={kind === "word" ? "全部主题" : "全部类别"}
                onClick={() => setFacet("")}
                className={chipCls(facet === "")}
              >
                {kind === "word" ? "全部主题" : "全部类别"}
              </button>
              {facets.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={facet === f}
                  aria-label={`只看${kind === "word" ? (TOPIC_LABELS[f] ?? f) : f}`}
                  onClick={() => setFacet(facet === f ? "" : f)}
                  className={chipCls(facet === f)}
                >
                  {kind === "word" ? (TOPIC_LABELS[f] ?? f) : f}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2">
          {search.isPending ? (
            <p className="py-8 text-center text-sm text-[var(--dim)]">
              正在查找…
            </p>
          ) : search.error ? (
            <p role="alert" className="py-8 text-center text-sm text-[var(--danger)]">
              查找失败：{search.error.message}
              <button
                type="button"
                onClick={() => search.refetch()}
                className="ml-2 min-h-11 font-semibold text-[var(--accent)]"
              >
                重试
              </button>
            </p>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm leading-relaxed text-[var(--dim)]">
              没找到匹配的条目。
              <br />
              换个关键词，或放宽类型 / 层级筛选。
            </p>
          ) : (
            <>
              <p className="py-2 text-[13px] text-[var(--dim)]" role="status">
                共 {total.toLocaleString()} 条 · 点行多选后批量加入，或逐条点「加入」
              </p>
              <ul className="divide-y-[0.5px] divide-[var(--border)]">
                {items.map((item) => {
                  const key = `${item.kind}:${item.itemId}`;
                  const isSelected = selected.has(key);
                  return (
                    <li
                      key={key}
                      className={`flex items-center gap-1 rounded-[12px] ${
                        isSelected ? "bg-[var(--accent-soft)]" : ""
                      } ${item.inCourse ? "opacity-55" : ""}`}
                    >
                      <button
                        type="button"
                        disabled={item.inCourse}
                        aria-pressed={isSelected}
                        aria-label={
                          item.inCourse
                            ? `${item.title} 已在课内`
                            : `${isSelected ? "取消选中" : "选中"} ${item.title}`
                        }
                        onClick={() => toggleSelect(item)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2.5 text-left"
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                            isSelected
                              ? "bg-[var(--accent)] text-[var(--on-accent)]"
                              : "bg-[var(--fill)] text-transparent"
                          }`}
                        >
                          <Check size={14} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="headword block truncate text-[16px] font-semibold leading-snug">
                            {item.title}
                            {(primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk) && (
                              <span className="ipa ml-1.5 text-[12px] font-normal text-[var(--dim)]">
                                {primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk}
                              </span>
                            )}
                          </span>
                          <span className="block truncate text-[13px] leading-snug text-[var(--dim)]">
                            {item.meaningsZh || "（无释义）"}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-0.5">
                          <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--dim)]">
                            {CANDIDATE_KIND_LABELS[item.kind]}
                            {item.cefr ? ` · ${item.cefr}` : ""}
                          </span>
                          {item.inCourse ? (
                            <span className="text-[11px] font-medium text-[var(--dim)]">
                              已在课内
                            </span>
                          ) : item.learned ? (
                            <span className="text-[11px] font-medium text-[var(--green)]">
                              已学
                            </span>
                          ) : null}
                        </span>
                      </button>
                      {!item.inCourse && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`把 ${item.title} 加入 ${unitTitle}`}
                          onClick={() =>
                            add.mutate([{ kind: item.kind, itemId: item.itemId }])
                          }
                          className="inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-full bg-[var(--accent-soft)] px-3 py-2 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
                        >
                          <Plus size={14} /> 加入
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {search.hasNextPage && (
                <button
                  type="button"
                  disabled={search.isFetchingNextPage}
                  onClick={() => search.fetchNextPage()}
                  aria-label={`加载更多，已显示 ${items.length} 条，共 ${total} 条`}
                  className="mt-2 min-h-12 w-full rounded-[14px] bg-[var(--fill)] py-3 text-sm font-semibold disabled:opacity-50"
                >
                  {search.isFetchingNextPage
                    ? "加载中…"
                    : `加载更多（${items.length} / ${total.toLocaleString()}）`}
                </button>
              )}
            </>
          )}
        </div>

        <div className="border-t-[0.5px] border-[var(--border)] px-5 pb-safe pt-3">
          {notice && (
            <p
              role="status"
              className="mb-2 flex items-center gap-3 rounded-[12px] bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--accent)]"
            >
              <span className="min-w-0 flex-1">{notice}</span>
              {undoItems && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => undo.mutate(undoItems)}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold disabled:opacity-50"
                >
                  <Undo2 size={15} /> 撤销
                </button>
              )}
            </p>
          )}
          <div className="flex items-center gap-2 pb-3">
            <span className="min-w-0 flex-1 text-sm text-[var(--dim)]">
              {selected.size > 0
                ? `已选 ${selected.size} 条`
                : "未选中条目"}
            </span>
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => setSelected(new Map())}
                className="min-h-11 shrink-0 rounded-full bg-[var(--fill)] px-3.5 py-2 text-sm font-medium"
              >
                清空
              </button>
            )}
            <button
              type="button"
              disabled={busy || selected.size === 0}
              aria-label={`把选中的 ${selected.size} 条加入 ${unitTitle}`}
              onClick={() =>
                add.mutate(
                  [...selected.values()].map(({ kind: k, itemId }) => ({
                    kind: k,
                    itemId,
                  })),
                )
              }
              className="min-h-12 shrink-0 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-40"
            >
              {add.isPending ? "加入中…" : `加入所选（${selected.size}）`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- 课程详情 ----------

type MaskMode = "none" | "word" | "meaning";
const MASK_LABELS: { value: MaskMode; label: string }[] = [
  { value: "none", label: "无遮盖" },
  { value: "word", label: "遮单词" },
  { value: "meaning", label: "遮中文" },
];

export function CourseDetailView({
  courseId,
  onBack,
  backLabel = "返回课程",
  onStart,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
  onQuizScope,
  onOpenPractice,
  onOpenReading,
  onOpenReference,
  onImportAppend,
}: {
  courseId: string;
  onBack: () => void;
  backLabel?: string;
  onStart: (courseId: string) => void;
  onOpenWord: (id: number) => void;
  onOpenChunk: (id: string) => void;
  onOpenPattern: (id: string) => void;
  onQuizScope?: (scope: QuizScope) => void;
  onOpenPractice?: (mode: PracticeMode, scope: QuizScope) => void;
  /** 阅读课内直开分级短文材料（可带篇目）。 */
  onOpenReading?: (articleId?: string) => void;
  /** 课程/训练区 → 知识五表互链。 */
  onOpenReference?: (
    kind: "phonics" | "wordform" | "syntax" | "function" | "connectors",
  ) => void;
  /** 拼读解码规则讲授链回拼读专栏锚点。 */
  onOpenModules?: (kind: "phonics" | "grammar") => void;
  /** 自定义课追加：导入材料/词表匹配（查词添加为主路，在详情内）。 */
  onImportAppend?: (courseId: string, name: string) => void;
}) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const [unitId, setUnitId] = useState<string | undefined>(
    () => storageGet(`course-unit-${courseId}`) ?? undefined,
  );
  const [mask, setMask] = useState<MaskMode>(
    () => (storageGet("course-mask") as MaskMode) || "none",
  );
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [editingUnit, setEditingUnit] = useState(false);
  const primaryAccent = usePrimaryAccent();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [extraItems, setExtraItems] = useState<CourseDetail["items"]>([]);
  const [unitFilter, setUnitFilter] = useState("");
  const selectedChipRef = useRef<HTMLButtonElement | null>(null);
  const [unitDraft, setUnitDraft] = useState("");
  const [undoAction, setUndoAction] = useState<{ label: string; run: () => void } | null>(null);
  useEffect(() => {
    if (!notice || undoAction || /失败/.test(notice)) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice, undoAction]);
  const data = useQuery({
    queryKey: ["course-detail", courseId, unitId ?? "", today],
    queryFn: () =>
      api.getCourseDetail({
        courseId,
        ...(unitId ? { unitId } : {}),
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const courseToday = useQuery({
    queryKey: ["course-today", courseId, today],
    queryFn: () =>
      api.getCourseToday({
        courseId,
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  // ⭐优先清单只认概念注册表（构词法表筛选视图下发），不硬编码第二份。
  const isWordformTraining =
    data.data?.course.courseRole === "training" && !data.data?.course.skillChain;
  const priorityTable = useQuery({
    queryKey: ["reference-table", "wordform", today],
    queryFn: () =>
      api.getReferenceTable({
        kind: "wordform",
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    enabled: Boolean(isWordformTraining),
  });
  const priorityRows =
    priorityTable.data?.sections.find((sec) => sec.id === "wordform-priority")
      ?.rows ?? [];
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["course-detail"] });
    queryClient.invalidateQueries({ queryKey: ["courses"] });
    queryClient.invalidateQueries({ queryKey: ["home"] });
  };
  const update = useMutation({
    mutationFn: (args: Parameters<typeof api.updateCourse>[0]) =>
      api.updateCourse(args),
    onSuccess: () => {
      setNotice("已保存");
      invalidate();
    },
    onError: (e) => setNotice(`保存失败：${e.message}`),
  });
  const setCurrent = useMutation({
    mutationFn: () => api.setCurrentCourse({ courseId }),
    onSuccess: () => {
      setNotice("已设为当前课程。");
      invalidate();
    },
    onError: (e) => setNotice(`切换失败：${e.message}`),
  });
  const remove = () => {
    if (!course) return;
    scheduleCourseDelete(course, invalidate);
    onBack();
  };
  const undoImport = useMutation({
    mutationFn: (batchId: string) => api.undoCourseImport({ batchId }),
    onSuccess: (res) => {
      setNotice(`导入已撤销 · 删除自定义 ${res.removedCustom} · 保留 ${res.keptCustom}${res.courseDeleted ? "" : " · 后加条目与课程保留"}`);
      invalidate();
      if (res.courseDeleted) onBack();
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });
  const repairBase = useMutation({
    mutationFn: () => api.repairCourseBaseRefs({ courseId }),
    onSuccess: (res) => {
      setNotice(
        `对账完成：${res.repointed} 条改回底座引用` +
          (res.deduped > 0 ? ` · 去重 ${res.deduped}` : "") +
          (res.meaningFixed > 0 ? ` · 释义恢复底座 ${res.meaningFixed}` : "") +
          (res.progressMerged > 0 ? ` · 进度合并 ${res.progressMerged}` : "") +
          ` · 仍为自定义扩展 ${res.remainingCustom} 条（底座确实没有）`,
      );
      if (res.batchId) {
        const batchId = res.batchId;
        setUndoAction({
          label: "撤销修复",
          run: () => {
            api
              .undoCourseBaseRepair({ batchId })
              .then(() => {
                setNotice("对账修复已撤销，恢复原引用。");
                setUndoAction(null);
                invalidate();
              })
              .catch((e: Error) => setNotice(`撤销修复失败：${e.message}`));
          },
        });
      }
      invalidate();
    },
    onError: (e) => setNotice(`对账失败：${e.message}`),
  });
  const exportCourse = useMutation({
    mutationFn: () => api.exportCourse({ courseId }),
    onSuccess: (res) => downloadText(res.filename, res.json),
    onError: (e) => setNotice(`导出失败：${e.message}`),
  });
  const loadMoreItems = useMutation({
    mutationFn: async (offset: number) =>
      api.getCourseDetail({
        courseId,
        ...(unitId ? { unitId } : {}),
        itemOffset: offset,
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    onSuccess: (res) => setExtraItems((prev) => [...prev, ...res.items]),
    onError: (e) => setNotice(`加载失败：${e.message}`),
  });
  const freezeRule = useMutation({
    mutationFn: () => api.freezeRuleCourse({ courseId }),
    onSuccess: (res) => {
      setNotice(`已转快照课：固定 ${res.total} 条 · ${res.units} 个单元，现在可查词添加增删。`);
      invalidate();
    },
    onError: (e) => setNotice(`转快照失败：${e.message}`),
  });
  const removeItem = useMutation({
    mutationFn: (item: { kind: string; itemId: string; title: string }) =>
      api.removeCourseItem({
        courseId,
        kind: item.kind as "word" | "chunk" | "pattern" | "custom",
        itemId: item.itemId,
      }),
    onSuccess: (res, item) => {
      setNotice(`已从本课移除「${item.title}」，只删引用，进度保留。`);
      setUndoAction({
        label: "撤销",
        run: () => {
          api
            .addItemToCourse({
              courseId,
              kind: item.kind as "word" | "chunk" | "pattern" | "custom",
              itemId: item.itemId,
              ...(res.unitId ? { unitId: res.unitId } : {}),
            })
            .then(() => {
              setNotice("");
              setUndoAction(null);
              invalidate();
            })
            .catch((e: Error) => setNotice(`恢复失败：${e.message}`));
        },
      });
      invalidate();
    },
    onError: (e) => setNotice(`移除失败：${e.message}`),
  });
  const renameUnit = useMutation({
    mutationFn: (args: { unitId: string; title: string }) =>
      api.renameCourseUnit({ courseId, ...args }),
    onSuccess: () => {
      setEditingUnit(false);
      setNotice("单元已改名");
      invalidate();
    },
    onError: (e) => setNotice(`改名失败：${e.message}`),
  });

  const detail: CourseDetail | undefined = data.data;
  const course = detail?.course;
  const [dailyLocal, setDailyLocal] = useState<number | null>(null);
  const dailySaveTimer = useRef<number | null>(null);
  const [nameDraft, setNameDraft] = useState<string>("");
  const nameDirtyRef = useRef(false);
  useEffect(() => {
    if (course && !nameDirtyRef.current) setNameDraft(course.name);
  }, [courseId, course?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    if (dailySaveTimer.current) window.clearTimeout(dailySaveTimer.current);
  }, []);
  useEffect(() => {
    setDailyLocal(null);
  }, [courseId]);
  const dailyShown = dailyLocal ?? course?.dailyAmount ?? 12;
  useEffect(() => {
    selectedChipRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [detail?.selectedUnitId]);
  const changeDaily = (daily: number) => {
    setDailyLocal(daily);
    if (dailySaveTimer.current) window.clearTimeout(dailySaveTimer.current);
    dailySaveTimer.current = window.setTimeout(() => {
      update.mutate({ courseId, dailyAmount: daily });
    }, 500);
  };

  const openItem = (item: CourseDetail["items"][number]) => {
    if (item.articleId && onOpenReading) onOpenReading(item.articleId);
    else if (item.kind === "word") onOpenWord(Number(item.itemId));
    else if (item.kind === "chunk") onOpenChunk(item.itemId);
    else if (item.kind === "pattern") onOpenPattern(item.itemId);
  };

  return (
    <div className="mx-auto w-full max-w-[860px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader
        title="课程"
        backLabel={backLabel}
        onBack={onBack}
        right={
          <button
            type="button"
            aria-label="课程设置"
            aria-expanded={showSettings}
            onClick={() => setShowSettings((v) => !v)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--accent)]"
          >
            <MoreHorizontal size={22} />
          </button>
        }
      />
      {data.isPending ? (
        <Loading text="正在打开课程…" />
      ) : data.error || !detail || !course ? (
        <ErrorState
          message={data.error?.message ?? "课程不存在"}
          onRetry={() => data.refetch()}
        />
      ) : (
        <>
          <section aria-label="课程概览" className="mt-4 rounded-[20px] bg-[var(--surface)] p-5">
            <div className="flex items-center gap-3.5">
              <Cover course={course} size={54} />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-bold leading-tight">{course.name}</h2>
                <p className="mt-0.5 text-sm text-[var(--dim)]">
                  {courseSourceLabel(course)} · {courseTypeLabel(course)}课
                  {course.courseRole === "training" ? " · 法表训练区" : ""} · 已学 {course.learned.toLocaleString()} / {course.total.toLocaleString()} · {course.percent}%
                  {course.due > 0 && ` · 到期 ${course.due}`}
                </p>
                {course.isRule && course.ruleSummary && (
                  <p className="mt-0.5 text-[13px] text-[var(--dim)]">
                    规则：{course.ruleSummary} · 动态更新
                  </p>
                )}
              </div>
            </div>
            <div className="mt-3.5">
              <ProgressBar value={course.learned} total={course.total} />
            </div>
            {courseToday.data && courseToday.data.taskTotal === 0 ? (
              <p className="mt-4 rounded-[16px] bg-[var(--fill)] px-5 py-3.5 text-center text-[15px] font-semibold text-[var(--dim)]" role="status">
                {courseToday.data.emptyReason ?? "今日没有待学任务"}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => onStart(course.id)}
                aria-label={`开始学习 ${course.name}，本组 ${courseToday.data?.queueTotal ?? ""} 条${courseToday.data && courseToday.data.dueBatches > 1 ? `，到期分 ${courseToday.data.dueBatches} 组` : ""}`}
                className="mt-4 flex min-h-14 w-full items-center justify-center gap-1.5 rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
              >
                <Play size={18} /> 开始学习{courseToday.data ? ` · 本组 ${courseToday.data.queueTotal} 条` : ""}
                {courseToday.data && courseToday.data.dueBatches > 1
                  ? `（到期分 ${courseToday.data.dueBatches} 组）`
                  : ""}
              </button>
            )}
            {onQuizScope && (
              <button
                type="button"
                disabled={(detail.units.find((u) => u.id === detail.selectedUnitId)?.total ?? 0) === 0}
                onClick={() =>
                  onQuizScope({
                    kind: "course",
                    courseId: course.id,
                    ...(detail.selectedUnitId
                      ? { unitId: detail.selectedUnitId }
                      : {}),
                  })
                }
                aria-label="按当前单元范围去测验中心"
                className="mt-2 min-h-11 w-full rounded-[14px] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)]"
              >
                测验当前单元 ›
              </button>
            )}
            {onOpenPractice && (
              <div className="mt-2 flex flex-wrap items-center gap-2" aria-label="专项练习当前单元">
                <span className="text-sm font-medium text-[var(--dim)]">专项练习</span>
                {(
                  [
                    { mode: "listen", label: "随身听" },
                    { mode: "dictation", label: "听写" },
                    { mode: "match", label: "对对碰" },
                  ] as { mode: PracticeMode; label: string }[]
                ).map(({ mode, label }) => (
                  <button
                    key={mode}
                    type="button"
                    aria-label={`按当前单元范围${label}`}
                    onClick={() =>
                      onOpenPractice(mode, {
                        kind: "course",
                        courseId: course.id,
                        ...(detail.selectedUnitId
                          ? { unitId: detail.selectedUnitId }
                          : {}),
                      })
                    }
                    className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-semibold"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </section>

          {detail.baseRepair.matchable + detail.baseRepair.meaningOverrides > 0 && (
            <section
              className="mt-4 rounded-[20px] bg-[var(--amber-soft)] p-4"
              aria-label="底座对账"
            >
              <p className="text-sm font-semibold text-[var(--amber)]">
                底座对账：{detail.baseRepair.matchable} 条自定义条目能匹配底座
                {detail.baseRepair.meaningOverrides > 0 &&
                  `，${detail.baseRepair.meaningOverrides} 条释义被词表覆盖`}
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
                改回底座引用后显示底座音标/释义/拼读并共用全局进度，词表释义保留为课内备注，进度合并保留，可撤销。
                {detail.baseRepair.examples.length > 0 &&
                  ` 如 ${detail.baseRepair.examples.map((e) => `${e.term}→${e.matchedTitle}`).join("、")}。`}
              </p>
              <button
                type="button"
                disabled={repairBase.isPending}
                onClick={() => repairBase.mutate()}
                aria-label={`把 ${course.name} 中能匹配底座的自定义条目改回底座引用`}
                className="mt-2.5 min-h-11 rounded-[12px] bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
              >
                {repairBase.isPending ? "对账中…" : "对账修复，改回底座"}
              </button>
            </section>
          )}
          {course.archived && (
            <p role="status" className="mt-4 rounded-[16px] bg-[var(--amber-soft)] px-4 py-3 text-sm leading-relaxed text-[var(--amber)]">
              已归档 · 不进今日队列，可主动复习。设为当前课程会自动取消归档并加入在学。
              {course.archivedInto && <>这门旧课内容已并入 {course.archivedInto}，条目与进度保留，可在新课继续学。</>}
            </p>
          )}
          {course.id === "goal-备考" && (
            <section aria-label="导学要点" className="mt-4 rounded-[20px] bg-[var(--surface)] p-5">
              <h3 className="font-semibold">导学要点</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
                <li>按词频分层推进：高频先行，同词只学一次，进度全局一份。</li>
                <li>词块整块记、句型记槽位：搭配与框架比单词更省考场时间。</li>
                <li>生词本优先抽查，熟词本 30/60 天确认；错题进错误日志每日重做 3 条。</li>
                <li>拼读/构词/造句查知识五表，阅读听力口语写作走技能课支线。</li>
              </ul>
            </section>
          )}
          {course.skillChain === "reading" && course.courseRole === "course" && onOpenReading && (
            <button
              type="button"
              onClick={() => onOpenReading()}
              aria-label="打开分级短文材料，24 篇按覆盖率推荐"
              className="mt-4 flex min-h-12 w-full items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>24 篇短文已入下方单元 · 材料列表</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}
          {course.courseRole === "training" && course.skillChain === "generic" && onOpenReference && (
            <button
              type="button"
              onClick={() => onOpenReference("phonics")}
              aria-label="打开拼读法查规则与音标表"
              className="mt-4 flex min-h-12 w-full items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>查拼读法 · 本容器只练判型切分</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}
          {course.courseRole === "training" && !course.skillChain && onOpenReference && (
            <button
              type="button"
              onClick={() => onOpenReference("wordform")}
              aria-label="打开构词法查词缀与词根"
              className="mt-4 flex min-h-12 w-full items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>查构词法（筛选后 412 标签库 · 拆词五步 · 易混附录）</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}
          {course.courseRole === "training" && course.skillChain === "syntax" && onOpenReference && (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenReference("syntax")}
                aria-label="打开造句法"
                className="flex min-h-12 items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
              >
                <span>查造句法</span>
                <ChevronRight size={17} className="shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onOpenReference("function")}
                aria-label="打开功能词表"
                className="flex min-h-12 items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
              >
                <span>查功能词表</span>
                <ChevronRight size={17} className="shrink-0" />
              </button>
            </div>
          )}
          {course.skillChain === "writing" && course.courseRole === "course" && onOpenReference && (
            <button
              type="button"
              onClick={() => onOpenReference("connectors")}
              aria-label="打开连接词表"
              className="mt-4 flex min-h-12 w-full items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>查连接词表（写作只引用）</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}

          {course.courseRole === "training" && !course.skillChain && priorityRows.length > 0 && (
            <section aria-label="优先掌握清单" className="mt-4 rounded-[20px] bg-[var(--surface)] p-5">
              <h3 className="font-semibold">⭐优先掌握（筛选视图）</h3>
              <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
                {priorityRows.map((row) => (
                  <li key={row.term}>
                    <span className="font-semibold text-[var(--dim)]">{row.term}</span> {row.note}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[13px] text-[var(--dim)]">36 词根按语义场学，⭐高频前移；同根只学一次。</p>
            </section>
          )}

          {notice && (
            <p role="status" className="mt-3 flex items-center gap-3 rounded-[16px] bg-[var(--accent-soft)] p-3.5 text-sm text-[var(--accent)]">
              <span className="min-w-0 flex-1">{notice}</span>
              {undoAction && (
                <button
                  type="button"
                  onClick={undoAction.run}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold"
                >
                  <Undo2 size={15} /> {undoAction.label}
                </button>
              )}
            </p>
          )}

          {showSettings && (
          <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5" aria-label="课程设置">
            <h3 className="font-semibold">课程设置</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
              {course.group} · {course.unitCount} 单元
              {course.kinds.custom > 0 && ` · 自定义 ${course.kinds.custom}`}
              {course.reference > 0 && ` · 查阅 ${course.reference}（不计每日量）`} · 已掌握 {course.mastered} ·
              熟词本 {course.known} · 生词本 {course.newBook}
              {course.due > 0 && ` · 到期 ${course.due}`}
              <br />
              {finishLabel(course)} · {course.mode === "sync" ? "按单元同步" : "按每日量队列"}
            </p>
            {course.type === "builtin" && (
              <p className="mt-2 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-sm leading-relaxed text-[var(--dim)]">
                内置课按底座规则生成，课名、条目与单元不可改；每日量、模式与封面可改。想自由增删条目，请从底座组一门自己的课。
              </p>
            )}
            {course.isRule && (
              <p className="mt-2 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-sm leading-relaxed text-[var(--dim)]">
                规则课按筛选条件动态生成（{course.ruleSummary ?? "底座条件"}），条目随底座与进度更新，不可手动增删。想固定清单并自由编辑，转快照即可，进度不变。
              </p>
            )}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {course.type === "custom" && (
                <label className="block text-sm font-medium">
                  课程名
                  <input
                    {...FIELDS.updateCourse.name}
                    aria-label="课程名"
                    value={nameDraft}
                    onChange={(e) => { nameDirtyRef.current = true; setNameDraft(e.target.value); }}
                    onBlur={() => {
                      const name = nameDraft.trim();
                      nameDirtyRef.current = false;
                      if (!name) { setNameDraft(course.name); setNotice("课程名不能为空，已恢复原名。"); return; }
                      if (name !== course.name) update.mutate({ courseId, name });
                    }}
                    className="mt-1 min-h-11 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                </label>
              )}
              <div className="block text-sm font-medium sm:col-span-2">
                <span className="mb-1 block">每日量与完成推算</span>
                <FinishPlanner
                  remaining={course.remaining}
                  daily={dailyShown}
                  minDaily={0}
                  maxDaily={200}
                  unitLabel="条"
                  onDailyChange={changeDaily}
                />
                <span className="mt-1 block text-xs font-normal text-[var(--dim)]">
                  每日量 0 = 暂停
                </span>
              </div>
              <SheetPicker
                label="学习模式"
                value={course.mode}
                options={[
                  { value: "quota", label: "按每日量队列推进" },
                  { value: "sync", label: "按单元同步推进" },
                ]}
                onPick={(v) =>
                  update.mutate({
                    courseId,
                    mode: v as "sync" | "quota",
                  })
                }
              />
              <SheetPicker
                label="封面颜色"
                value={course.coverColor}
                options={COLOR_OPTIONS.map((c) => ({
                  value: c,
                  label: COLOR_LABELS[c] ?? c,
                }))}
                onPick={(v) => update.mutate({ courseId, coverColor: v })}
              />
              <SheetPicker
                label="封面图标"
                value={course.coverIcon}
                options={ICON_OPTIONS.map((c) => ({
                  value: c,
                  label: ICON_LABELS[c] ?? c,
                }))}
                onPick={(v) => update.mutate({ courseId, coverIcon: v })}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {course.courseRole === "course" && (
                <button
                  type="button"
                  onClick={() => setCurrent.mutate()}
                  className="min-h-11 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)]"
                >
                  {course.archived ? "设为当前课程（自动取消归档）" : "设为当前课程"}
                </button>
              )}
              {course.isRule && (
                <button
                  type="button"
                  disabled={freezeRule.isPending}
                  onClick={() => freezeRule.mutate()}
                  aria-label={`把规则课 ${course.name} 转为快照课`}
                  className="inline-flex min-h-11 items-center gap-1 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
                >
                  {freezeRule.isPending ? "转换中…" : "转快照课"}
                </button>
              )}
              {course.type === "custom" && !course.isRule && onImportAppend && (
                <button
                  type="button"
                  onClick={() => onImportAppend(course.id, course.name)}
                  aria-label={`向 ${course.name} 导入材料或词表匹配追加`}
                  className="inline-flex min-h-11 items-center gap-1 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)]"
                >
                  <Upload size={15} /> 导入材料 / 词表匹配
                </button>
              )}
              <button
                type="button"
                onClick={() => exportCourse.mutate()}
                className="inline-flex min-h-11 items-center gap-1 rounded-[12px] bg-[var(--fill)] px-4 py-2.5 text-sm font-semibold"
              >
                <Download size={15} /> 导出 JSON
              </button>
              {course.courseRole === "course" && !course.archived && (
                <button
                  type="button"
                  aria-pressed={course.active}
                  onClick={() => update.mutate({ courseId, active: !course.active })}
                  className="min-h-11 rounded-[12px] bg-[var(--fill)] px-4 py-2.5 text-sm font-medium"
                >
                  {course.active ? "移出在学" : "加入在学"}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !course.archived;
                  update.mutate(
                    { courseId, archived: next },
                    {
                      onSuccess: () => {
                        setNotice(next ? "已归档：不进今日队列，仍可主动复习；设为当前会自动取消归档。" : "已取消归档。");
                        setUndoAction({
                          label: "撤销",
                          run: () => {
                            update.mutate({ courseId, archived: !next });
                            setUndoAction(null);
                            setNotice("");
                          },
                        });
                      },
                    },
                  );
                }}
                className="min-h-11 rounded-[12px] bg-[var(--fill)] px-4 py-2.5 text-sm font-medium"
              >
                {course.archived ? "取消归档" : "归档课程"}
              </button>
              {detail.importBatchId && (
                <button
                  type="button"
                  onClick={() => undoImport.mutate(detail.importBatchId as string)}
                  className="inline-flex min-h-11 items-center gap-1 rounded-[12px] bg-[var(--amber-soft)] px-4 py-2.5 text-sm font-medium text-[var(--amber)]"
                >
                  <Undo2 size={15} /> 撤销本次导入
                </button>
              )}
              {course.type === "custom" && (
                <button
                  type="button"
                  onClick={remove}
                  aria-label={`删除课程 ${course.name}，回货架可撤销`}
                  className="inline-flex min-h-11 items-center gap-1 rounded-[12px] bg-[var(--danger-soft)] px-4 py-2.5 text-sm font-medium text-[var(--danger)]"
                >
                  <Trash2 size={15} /> 删除课程
                </button>
              )}
            </div>
          </section>
          )}

          <section className="mt-5" aria-label="单元列表">
            {detail.units.length > 30 && (
              <label className="mb-2 flex min-h-11 items-center gap-2 rounded-[12px] bg-[var(--surface)] px-3">
                <Search size={15} className="shrink-0 text-[var(--tertiary)]" />
                <input
                  aria-label="筛选单元"
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                  placeholder={`筛选 ${detail.units.length} 个单元（如：第 12 单元）`}
                  className="min-h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none"
                />
              </label>
            )}
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
              {detail.units.filter((u) => !unitFilter.trim() || u.title.includes(unitFilter.trim()) || u.id === detail.selectedUnitId).map((unit) => {
                const selected = unit.id === detail.selectedUnitId;
                return (
                  <button
                    key={unit.id}
                    ref={selected ? selectedChipRef : undefined}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${unit.title}，已学 ${unit.learned}/${unit.total}${unit.reference > 0 ? `，查阅 ${unit.reference} 条` : ""}${unit.due > 0 ? `，到期 ${unit.due}` : ""}`}
                    onClick={() => {
                      setUnitId(unit.id);
                      storageSet(`course-unit-${courseId}`, unit.id);
                      setRevealed(new Set());
                      setExtraItems([]);
                      setExpandedKey(null);
                    }}
                    className={`min-h-11 shrink-0 rounded-full px-3.5 py-2 text-[13px] font-medium ${
                      selected
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "bg-[var(--surface)]"
                    }`}
                  >
                    {unit.title}
                    <span className={selected ? " opacity-80" : " text-[var(--dim)]"}>
                      {unit.total > 0
                        ? ` ${unit.learned}/${unit.total}`
                        : unit.reference > 0
                          ? ` 查阅 ${unit.reference}`
                          : " 空"}
                      {unit.total > 0 && unit.reference > 0 && ` · 查${unit.reference}`}
                      {unit.due > 0 && ` · 到期 ${unit.due}`}
                    </span>
                  </button>
                );
              })}
            </div>
            {course.type === "custom" && !course.isRule && detail.selectedUnitId && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {editingUnit ? (
                  <form
                    className="flex flex-1 items-center gap-2"
                    aria-label="单元改名"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const title = unitDraft.trim();
                      if (title) {
                        renameUnit.mutate({ unitId: detail.selectedUnitId, title });
                      }
                    }}
                  >
                    <input
                      {...FIELDS.renameCourseUnit.title}
                      aria-label="单元名"
                      value={unitDraft}
                      onChange={(e) => setUnitDraft(e.target.value)}
                      className="min-h-11 min-w-0 flex-1 rounded-[12px] bg-[var(--surface)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                    />
                    <button
                      type="submit"
                      disabled={renameUnit.isPending}
                      className="min-h-11 shrink-0 rounded-full bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingUnit(false)}
                      className="min-h-11 shrink-0 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-medium"
                    >
                      取消
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-label={`查词添加：搜索词、词块、句型加入当前单元 ${detail.units.find((u) => u.id === detail.selectedUnitId)?.title ?? ""}`}
                      onClick={() => setShowSearch(true)}
                      className="inline-flex min-h-11 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)]"
                    >
                      <Search size={14} /> 查词添加
                    </button>
                    {onImportAppend && (
                      <button
                        type="button"
                        aria-label={`向 ${course.name} 导入材料或词表匹配追加`}
                        onClick={() => onImportAppend(course.id, course.name)}
                        className="inline-flex min-h-11 items-center gap-1 rounded-full bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold text-[var(--dim)]"
                      >
                        <Upload size={14} /> 导入材料
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`给当前单元改名，当前 ${detail.units.find((u) => u.id === detail.selectedUnitId)?.title ?? ""}`}
                      onClick={() => {
                        setUnitDraft(
                          detail.units.find((u) => u.id === detail.selectedUnitId)?.title ?? "",
                        );
                        setEditingUnit(true);
                      }}
                      className="inline-flex min-h-11 items-center gap-1 rounded-full bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--dim)]"
                    >
                      <Pencil size={14} /> 单元改名
                    </button>
                  </>
                )}
              </div>
            )}
          </section>

          <CourseBadges key={courseId} courseId={courseId} mode="list" />
          <section className="mt-3" aria-label="单元条目">
            <div className="mb-2 flex items-center justify-end">
              <div className="flex rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="遮盖模式">
                {MASK_LABELS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    aria-pressed={mask === m.value}
                    onClick={() => {
                      setMask(m.value);
                      storageSet("course-mask", m.value);
                      setRevealed(new Set());
                    }}
                    className={`min-h-9 rounded-[8px] px-3 py-1 text-[13px] font-medium ${
                      mask === m.value
                        ? "bg-[var(--segmented-selected)] font-semibold shadow-sm"
                        : "text-[var(--dim)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[20px] bg-[var(--surface)] px-4">
              {[...detail.items, ...extraItems].map((item) => {
                const key = `${item.kind}:${item.itemId}`;
                const isRevealed = mask === "none" || revealed.has(key);
                const hideWord = mask === "word" && !isRevealed;
                const hideMeaning = mask === "meaning" && !isRevealed;
                const dotColor =
                  item.confidence === "high"
                    ? "var(--green-fill)"
                    : item.confidence === "midHigh"
                      ? "var(--accent)"
                      : item.confidence === "midLow"
                        ? "var(--amber-fill)"
                        : item.confidence === "low"
                          ? "var(--danger-fill)"
                          : item.familiarity === "known"
                            ? "var(--green-fill)"
                            : item.familiarity === "new"
                              ? "var(--danger-fill)"
                              : "var(--fill-strong)";
                const stateLabel =
                  item.confidence === "high"
                    ? "太熟了"
                    : item.confidence === "midHigh"
                      ? "认识"
                      : item.confidence === "midLow"
                        ? "不确定"
                        : item.confidence === "low"
                          ? "不认识"
                          : item.familiarity === "known"
                            ? "熟词本"
                            : item.familiarity === "new"
                              ? "生词本"
                              : "未标记";
                return (
                  <li key={key}>
                    <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={
                        hideWord || hideMeaning
                          ? `揭晓 ${hideWord ? "单词" : item.title} 的${hideWord ? "拼写" : "中文"}`
                          : mask !== "none"
                            ? `遮回 ${item.title}`
                            : item.kind === "custom" && !item.articleId
                              ? `${expandedKey === key ? "收起" : "展开"} ${item.title} 详情，${stateLabel}`
                              : `查看 ${item.title} 详解，${stateLabel}`
                      }
                      onClick={() => {
                        if (mask !== "none" && !isRevealed) {
                          setRevealed((prev) => new Set(prev).add(key));
                        } else if (mask !== "none" && isRevealed) {
                          setRevealed((prev) => {
                            const next = new Set(prev);
                            next.delete(key);
                            return next;
                          });
                        } else if (item.kind !== "custom" || item.articleId) {
                          openItem(item);
                        } else {
                          setExpandedKey(expandedKey === key ? null : key);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left"
                    >
                      <span
                        aria-hidden="true"
                        title={stateLabel}
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="headword block truncate text-[17px] font-semibold leading-snug">
                          {hideWord ? "••••••" : item.title}
                          {(item.itemType === "rule" || item.itemType === "root") && (
                            <span className="ml-1.5 rounded-full bg-[var(--fill)] px-1.5 py-0.5 align-middle text-[11px] font-medium text-[var(--dim)]">
                              查阅
                            </span>
                          )}
                        </span>
                        {!hideWord && (primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk) && (
                          <span className="ipa block truncate text-[12px] leading-snug text-[var(--dim)]">
                            {primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk}
                          </span>
                        )}
                      </span>
                      <span className="max-w-[44%] shrink-0 text-right">
                        <span className="block truncate text-sm text-[var(--dim)]">
                          {hideMeaning ? "点揭晓" : item.meaningsZh || "（无释义）"}
                        </span>
                        {isRevealed && item.note && (
                          <span className="block truncate text-[12px] text-[var(--tertiary)]">
                            {item.note}
                          </span>
                        )}
                      </span>
                    </button>
                    <StarButton
                      kind={item.kind as StarKind}
                      id={item.itemId}
                      starred={item.starred}
                      title={hideWord ? "•••" : item.title}
                    />
                    {course.type === "custom" && !course.isRule && (
                      <button
                        type="button"
                        aria-label={
                          hideWord
                            ? "从本课移除这一条，只删引用不动进度"
                            : `从本课移除 ${item.title}，只删引用不动进度`
                        }
                        onClick={() =>
                          removeItem.mutate({
                            kind: item.kind,
                            itemId: item.itemId,
                            title: item.title,
                          })
                        }
                        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--danger)]"
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                    </div>
                    {expandedKey === key && item.kind === "custom" && (
                      <div className="pb-3 pl-5 pr-2 text-sm leading-relaxed text-[var(--dim)]">
                        <p className="whitespace-pre-wrap">{item.meaningsZh || "（无说明）"}</p>
                        {item.note && <p className="mt-1 whitespace-pre-wrap">备注：{item.note}</p>}
                        {item.exampleEn && <p className="headword mt-1">{item.exampleEn}</p>}
                        {item.exampleZh && <p>{item.exampleZh}</p>}
                        {(item.itemType || item.taskType || item.skillChain) && (
                          <p className="mt-1 text-[12px] text-[var(--tertiary)]">
                            {[item.itemType, item.taskType, item.skillChain].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {detail.itemsTotal > detail.items.length + extraItems.length && (
              <button
                type="button"
                disabled={loadMoreItems.isPending}
                onClick={() => loadMoreItems.mutate(detail.items.length + extraItems.length)}
                aria-label={`加载更多条目，已显示 ${detail.items.length + extraItems.length} 条，共 ${detail.itemsTotal} 条`}
                className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--surface)] px-4 py-3 font-semibold text-[var(--accent)] disabled:opacity-50"
              >
                {loadMoreItems.isPending ? "加载中…" : `加载更多（${detail.items.length + extraItems.length} / ${detail.itemsTotal}）`}
              </button>
            )}
            {detail.items.length === 0 && (
              <EmptyState
                title="这个单元还没有条目"
                hint={
                  course.isRule
                    ? "当前条件没有命中条目（生词/错词规则课会随学习增减）；转快照或新建组课调整条件。"
                    : course.type === "custom"
                      ? "查词添加从底座挑词、词块、句型加入（主路），或导入材料 / 词表匹配追加。"
                      : undefined
                }
                action={
                  course.type === "custom" && !course.isRule ? (
                    <span className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowSearch(true)}
                        aria-label={`查词添加：搜索词、词块、句型加入 ${course.name} 当前单元`}
                        className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
                      >
                        <Search size={16} /> 查词添加
                      </button>
                      {onImportAppend && (
                        <button
                          type="button"
                          onClick={() => onImportAppend(course.id, course.name)}
                          aria-label={`向 ${course.name} 导入材料或词表匹配追加`}
                          className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--accent-soft)] px-5 py-3 font-semibold text-[var(--dim)]"
                        >
                          <Upload size={16} /> 导入材料
                        </button>
                      )}
                    </span>
                  ) : undefined
                }
              />
            )}
          </section>
          {showSearch && course.type === "custom" && !course.isRule && (
            <CourseSearchPanel
              courseId={course.id}
              courseName={course.name}
              unitId={detail.selectedUnitId}
              unitTitle={
                detail.units.find((u) => u.id === detail.selectedUnitId)
                  ?.title ?? "未分组"
              }
              onClose={() => setShowSearch(false)}
            />
          )}
        </>
      )}
    </div>
  );
}

// ---------- 导入材料 / 词表匹配向导（辅路） ----------
// 底座组课为主；这里只补底座没有的材料（短文/对话/句子/技能/
// 混合），词汇/词块降为次要的词表匹配。旧七型导出仍可导入。

type ImportCourseType =
  | "vocabulary" | "chunk" | "sentence" | "passage" | "dialogue" | "mixed" | "skill";

type UnmatchedChoice = { action: "skip" | "custom" | "match"; matchId?: string };

const MATCH_VIA_LABELS: Record<string, string> = {
  normalized: "写法归一",
  spelling: "美英拼写",
  inflection: "词形归一",
  alternative: "备选词形",
};

export function CourseImportWizard({
  onBack,
  backLabel = "返回课程",
  onDone,
  onStart,
  appendTo,
  initialMode = "material",
}: {
  onBack: () => void;
  backLabel?: string;
  onDone: (courseId: string) => void;
  onStart?: (courseId: string) => void;
  /** 追加模式：条目进已有课程，不新建、不改名。 */
  appendTo?: { courseId: string; name: string };
  /** 入口二分：material 导入材料（辅）/ wordlist 词表匹配（次要）。 */
  initialMode?: ImportMode;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState<"all" | "matched" | "unmatched" | "duplicate">("all");
  const [choices, setChoices] = useState<Record<number, UnmatchedChoice>>({});
  const [name, setName] = useState("");
  // 手填优先：用户改过课程名后，文件首行/文件名/示例不再自动覆盖。
  const [nameTouched, setNameTouched] = useState(false);
  const nameTouchedRef = useRef(false);
  const autoName = (value: string) => {
    if (!nameTouchedRef.current && value.trim()) {
      setName((prev) => prev || value.trim());
    }
  };
  // 最终课名：手填 > 文件首行/JSON name > 默认，常显回显。
  const effectiveName = resolveImportCourseName(name, preview?.name ?? "");
  const [coverColor, setCoverColor] = useState("blue");
  const [coverIcon, setCoverIcon] = useState("book");
  const [daily, setDaily] = useState("12");
  const [mode, setMode] = useState<"sync" | "quota">("quota");
  const [unitMode, setUnitMode] = useState<"headings" | "everyN" | "none">("headings");
  const [unitSize, setUnitSize] = useState("20");
  const [setCurrent, setSetCurrent] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>(initialMode);
  const [courseType, setCourseType] = useState<ImportCourseType>(
    initialMode === "wordlist" ? "vocabulary" : "passage",
  );
  const switchImportMode = (next: ImportMode) => {
    setImportMode(next);
    if (next === "wordlist" && !isWordlistType(courseType)) {
      setCourseType("vocabulary");
    }
    if (next === "material" && isWordlistType(courseType)) {
      setCourseType("passage");
    }
  };
  const importTitle = appendTo
    ? `追加到「${appendTo.name}」`
    : importMode === "wordlist"
      ? "词表匹配"
      : "导入材料";
  const [notice, setNotice] = useState("");
  const [trial, setTrial] = useState<FiveStepItem | null>(null);
  const [report, setReport] = useState<{
    courseId: string;
    batchId: string;
    name: string;
    report: Record<string, number>;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef("");
  textRef.current = text;

  const previewMutation = useMutation({
    mutationFn: (t: string) =>
      api.previewCourseImport({
        text: t,
        courseType,
        ...(appendTo ? { targetCourseId: appendTo.courseId } : {}),
      }),
    onSuccess: (res, t) => {
      if (t !== textRef.current) return; // stale parse for older text
      setPreview(res);
      if (res.name) autoName(res.name as string);
      if (!appendTo) {
        if (res.dailyAmount) setDaily(String(Math.max(1, Math.min(200, res.dailyAmount))));
        if (res.mode === "sync" || res.mode === "quota") setMode(res.mode);
        if (res.coverColor) setCoverColor(res.coverColor);
        if (res.coverIcon) setCoverIcon(res.coverIcon);
      }
      const initial: Record<number, UnmatchedChoice> = {};
      for (const e of res.entries) {
        if (e.status === "unmatched") initial[e.index] = { action: "custom" };
      }
      setChoices(initial);
      setNotice("");
    },
    onError: (e) => setNotice(`解析失败：${e.message}`),
  });

  // Paste/upload -> auto-parse preview. No 「解析」tap: two steps total
  // （粘贴 → 确认创建）, everything else has a sensible default.
  useEffect(() => {
    if (report) return;
    if (text.trim().length === 0) {
      setPreview(null);
      if (text.length > 0) setNotice("内容是空的，粘贴材料或词表后自动解析。");
      return;
    }
    const timer = window.setTimeout(() => previewMutation.mutate(text), 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, report, courseType]);

  const commit = useMutation({
    mutationFn: () => {
      if (!preview) throw new Error("先粘贴内容");
      const decisions = preview.entries.map((e) => {
        const typed = {
          itemType: e.itemType as
            | "word" | "rule" | "task" | "frame" | "root"
            | "sentence" | "passage" | "dialogue",
          taskType: (e.taskType ?? undefined) as
            | "shadowing" | "speaking" | "writing" | "phonics" | "confusable"
            | "longSentence" | "listening" | "generic" | "morphology"
            | "sentence" | "passage" | "dialogue"
            | "reading" | "syntax" | "function" | "connectors" | undefined,
          skillChain: (e.skillChain ?? undefined) as
            | "reading" | "listening" | "speaking" | "writing"
            | "syntax" | "function" | "connectors" | "generic" | undefined,
          ipaUk: e.ipaUk || undefined,
          ipaUs: e.ipaUs || undefined,
          exampleEn: e.exampleEn || undefined,
          exampleZh: e.exampleZh || undefined,
          note: e.note || undefined,
          payloadJson: e.payloadJson,
        };
        if (e.status === "duplicate") {
          return { term: e.term, meaning: e.meaning, unitTitle: e.unitTitle, action: "skip" as const, ...typed };
        }
        if (e.status === "matched") {
          return {
            term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
            action: "auto" as const,
            ...(e.matchedKind && e.matchedId
              ? { matchKind: e.matchedKind, matchId: e.matchedId }
              : {}),
            ...typed,
          };
        }
        const choice = choices[e.index] ?? { action: "custom" as const };
        if (choice.action === "match" && choice.matchId) {
          return {
            term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
            action: "match" as const, matchKind: "word", matchId: choice.matchId,
            ...typed,
          };
        }
        return {
          term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
          action: choice.action === "skip" ? ("skip" as const) : ("custom" as const),
          ...typed,
        };
      });
      if (!appendTo && preview.rule && preview.sourceKind === "rule") {
        // 规则课导出再导入：恢复动态规则，不降级成快照。
        return api.createBaseCourse({
          name: effectiveName,
          rule: preview.rule as never,
          mode: "rule",
          dailyAmount: Math.max(1, Math.min(200, Number(daily) || 12)),
          setCurrent,
        }).then((res) => ({
          courseId: res.courseId,
          batchId: "",
          report: { total: res.total, imported: res.total, matched: res.total, createdCustom: 0, reusedCustom: 0, skipped: 0, units: res.units },
        }));
      }
      if (appendTo) {
        return api.appendCourseImport({
          courseId: appendTo.courseId,
          decisions,
        }).then((res) => ({
          courseId: res.courseId,
          batchId: res.batchId ?? "",
          report: res.report,
        }));
      }
      return api.commitCourseImport({
        name: effectiveName,
        coverColor,
        coverIcon,
        dailyAmount: Math.max(1, Math.min(200, Number(daily) || 12)),
        mode,
        unitMode,
        unitSize: Math.max(1, Math.min(200, Number(unitSize) || 20)),
        setCurrent,
        active: setCurrent,
        courseType,
        skillChain: (preview.skillChain ?? undefined) as
          | "reading" | "listening" | "speaking" | "writing"
          | "syntax" | "function" | "connectors" | "generic" | undefined,
        decisions,
      });
    },
    onSuccess: (res) => {
      setReport({ ...res, name: appendTo?.name ?? effectiveName });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`导入失败：${e.message}`),
  });
  const undo = useMutation({
    mutationFn: (batchId: string) => api.undoCourseImport({ batchId }),
    onSuccess: () => {
      setNotice("本次导入已撤销，课程与引用已删除，已有进度不受影响。");
      setReport(null);
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });

  const demoImport = useMutation({
    mutationFn: async () => {
      const spec = IMPORT_SPEC_BY_TYPE[courseType];
      const parsed = await api.previewCourseImport({
        text: spec.templateTxt, courseType,
      });
      const decisions = parsed.entries
        .filter((e) => e.status !== "duplicate")
        .map((e) => ({
          term: e.term, meaning: e.meaning, unitTitle: e.unitTitle,
          action: e.status === "matched" ? ("auto" as const) : ("custom" as const),
          ...(e.matchedKind && e.matchedId
            ? { matchKind: e.matchedKind, matchId: e.matchedId }
            : {}),
          itemType: e.itemType as
            | "word" | "rule" | "task" | "frame" | "root"
            | "sentence" | "passage" | "dialogue",
          taskType: (e.taskType ?? undefined) as never,
          skillChain: (e.skillChain ?? undefined) as never,
          ipaUk: e.ipaUk || undefined,
          ipaUs: e.ipaUs || undefined,
          exampleEn: e.exampleEn || undefined,
          exampleZh: e.exampleZh || undefined,
          note: e.note || undefined,
          payloadJson: e.payloadJson,
        }));
      return api.commitCourseImport({
        name: spec.demoName,
        coverColor: "teal",
        coverIcon: "book",
        dailyAmount: 2,
        mode: "sync",
        unitMode: "headings",
        unitSize: 20,
        setCurrent: false,
        active: false,
        courseType,
        skillChain: (parsed.skillChain ?? undefined) as never,
        decisions,
      });
    },
    onSuccess: (res) => {
      setReport({ ...res, name: IMPORT_SPEC_BY_TYPE[courseType].demoName });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`示例导入失败：${e.message}`),
  });

  const summary = preview?.summary;
  const unmatched = preview?.entries.filter((e) => e.status === "unmatched") ?? [];
  const importableCount = useMemo(() => {
    if (!preview) return 0;
    return preview.entries.filter((e) => {
      if (e.status === "duplicate") return false;
      if (e.status === "matched") return true;
      return (choices[e.index]?.action ?? "custom") !== "skip";
    }).length;
  }, [preview, choices]);
  const finishDays = Math.ceil(importableCount / Math.max(1, Number(daily) || 12));

  if (report) {
    return (
      <div className="mx-auto w-full max-w-[860px] px-4 pb-16 sm:px-6 lg:px-8">
        <NavHeader title={importTitle} backLabel={backLabel} onBack={onBack} />
        <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green-fill)] text-white">
            <Check size={28} />
          </span>
          <p className="mt-3 text-lg font-semibold">
            {appendTo ? `已追加到「${report.name}」` : `课程「${report.name}」已生成`}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            共 {report.report.total} 条 · 导入 {report.report.imported} 条（匹配底座{" "}
            {report.report.matched} · 新建自定义 {report.report.createdCustom} ·
            复用自定义 {report.report.reusedCustom}）· 跳过 {report.report.skipped} ·{" "}
            {report.report.units} 个单元
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {onStart && (
              <button
                type="button"
                onClick={() => onStart(report.courseId)}
                className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
              >
                <Play size={16} /> 直接开始学习
              </button>
            )}
            <button
              type="button"
              onClick={() => onDone(report.courseId)}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold"
            >
              打开课程
            </button>
            {report.batchId && (
              <button
                type="button"
                onClick={() => undo.mutate(report.batchId)}
                className="inline-flex min-h-12 items-center gap-1 rounded-[14px] bg-[var(--amber-soft)] px-4 py-3 font-semibold text-[var(--amber)]"
              >
                <Undo2 size={16} /> 撤销本次导入
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-4 py-3 font-semibold"
            >
              回课程货架
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[860px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader title={importTitle} backLabel={backLabel} onBack={onBack} />
      <h2 className="mt-4 text-xl font-bold">{importTitle}</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {importMode === "wordlist"
          ? "粘贴外部词表，自动匹配底座只建引用；未匹配才建自定义扩展。自己挑词组课请回货架「从底座组课」。"
          : "只导入底座没有的材料：短文、情景对话、句子、技能任务、混合。词/词块请从底座组课。"}
      </p>
      {notice && (
        <p role="alert" className="mt-3 rounded-[16px] bg-[var(--amber-soft)] p-3.5 text-sm text-[var(--amber)]">
          {notice}
        </p>
      )}
      <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5" aria-label="导入类型">
        <div
          className="flex rounded-[12px] bg-[var(--fill)] p-1"
          role="group"
          aria-label="导入入口二分"
        >
          {(
            [
              { value: "material", label: "导入材料" },
              { value: "wordlist", label: "词表匹配" },
            ] as { value: ImportMode; label: string }[]
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={importMode === option.value}
              aria-label={`${option.label}${option.value === "wordlist" ? "，次要入口" : ""}`}
              onClick={() => switchImportMode(option.value)}
              className={`min-h-11 flex-1 rounded-[9px] px-2 py-1.5 text-[15px] font-medium ${
                importMode === option.value
                  ? "bg-[var(--segmented-selected)] font-semibold shadow-sm"
                  : "text-[var(--dim)]"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm font-medium">
          {importMode === "wordlist" ? "词表类型" : "材料类型"}
        </p>
        <div
          className={`mt-2 grid gap-2 ${importMode === "wordlist" ? "grid-cols-2" : "grid-cols-3 sm:grid-cols-5"}`}
          role="group"
          aria-label="选择导入类型"
        >
          {(importMode === "wordlist" ? WORDLIST_TYPE_SPECS : MATERIAL_TYPE_SPECS).map((t) => (
            <button
              key={t.value}
              type="button"
              aria-pressed={courseType === t.value}
              aria-label={`${t.label}课，${t.hint}`}
              onClick={() => setCourseType(t.value)}
              className={`min-h-12 rounded-[12px] px-2 py-2 text-sm ${courseType === t.value ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "bg-[var(--fill)] font-medium"}`}
            >
              {t.label}
              <span className="block text-[11px] font-normal text-[var(--dim)]">{t.hint}</span>
            </button>
          ))}
        </div>
        {appendTo ? (
          <p className="mt-3 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-sm">
            追加到课程「{appendTo.name}」，不改课名与每日量
          </p>
        ) : (
          <label className="mt-3 block text-sm font-medium">
            课程名
            <input
              {...FIELDS.commitCourseImport.name}
              aria-label="课程名"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
                nameTouchedRef.current = true;
              }}
              placeholder={`留空默认「${DEFAULT_IMPORT_COURSE_NAME}」`}
              className="mt-1 min-h-11 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            <span className="mt-1 block text-[13px] font-normal text-[var(--dim)]">
              将创建：{effectiveName}
              {nameTouched && name.trim()
                ? "（手填）"
                : preview?.name
                  ? "（文件首行/JSON）"
                  : `（留空默认「${DEFAULT_IMPORT_COURSE_NAME}」，文件首行可写「课程名：xxx」）`}
            </span>
          </label>
        )}
        {preview && preview.suggestedType !== courseType && (
          <p role="status" className="mt-3 flex flex-wrap items-center gap-2 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm text-[var(--amber)]">
            <span>
              内容更像「{COURSE_TYPE_LABELS[preview.suggestedType] ?? preview.suggestedType}」
              {isWordlistType(preview.suggestedType) ? "，走词表匹配" : "材料"}
            </span>
            <button
              type="button"
              onClick={() => {
                const suggested = preview.suggestedType as ImportCourseType;
                setImportMode(isWordlistType(suggested) ? "wordlist" : "material");
                setCourseType(suggested);
              }}
              aria-label={`改用${COURSE_TYPE_LABELS[preview.suggestedType] ?? ""}类型重新解析`}
              className="min-h-11 rounded-full bg-[var(--surface)] px-3.5 py-1.5 font-semibold text-[var(--accent)]"
            >
              改用该类型
            </button>
          </p>
        )}
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
          {IMPORT_SPEC_BY_TYPE[courseType].chooseWhen}
          <span className="block">{IMPORT_SPEC_BY_TYPE[courseType].practice}</span>
        </p>
        <ul className="mt-2 space-y-1 text-sm leading-relaxed text-[var(--dim)]" aria-label="字段规范">
          {IMPORT_SPEC_BY_TYPE[courseType].fields.map((f) => (
            <li key={f}>· {f}</li>
          ))}
        </ul>
        <details className="mt-2 text-sm text-[var(--dim)]">
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-[var(--accent)]">
            导入规范（一页）
          </summary>
          <div className="space-y-3 pb-2">
            {IMPORT_GUIDE_SECTIONS.map((sec) => (
              <div key={sec.title}>
                <p className="font-semibold text-[var(--text)]">{sec.title}</p>
                {sec.lines.map((line) => (
                  <p key={line} className="mt-0.5 leading-relaxed">{line}</p>
                ))}
              </div>
            ))}
            <p className="leading-relaxed">
              文件：.txt / .md / .csv / .tsv / .json（导出 v3，兼容旧七型 v2/v1，词汇/词块型自动走词表匹配）。CSV 引号内逗号不切分；Markdown 列表、加粗、表格行可直接粘贴。
            </p>
          </div>
        </details>
      </section>
      <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5">
        <label htmlFor="import-text" className="mt-3 block text-sm font-medium">
          {importMode === "wordlist" ? "词表文本" : "材料文本"}
        </label>
        <textarea
          {...FIELDS.previewCourseImport.text}
          id="import-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={10}
          placeholder={"课程名：中考高频词\n# Unit 1\nprotect 保护\nearth 地球\nsave,拯救"}
          className="headword mt-1.5 w-full rounded-[16px] bg-[var(--fill)] p-3.5 text-[15px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
        />
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,.csv,.tsv,.json,text/plain,text/markdown,application/json"
          aria-label="上传词表文件"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setText(await file.text());
            autoName(file.name.replace(/\.[^.]+$/, ""));
            setNotice("解析中…");
          }}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--fill)] px-4 py-3 font-semibold"
          >
            <Upload size={16} /> 上传文件
          </button>
          {(["txt", "md", "json"] as const).map((ext) => (
            <button
              key={ext}
              type="button"
              aria-label={`下载${IMPORT_SPEC_BY_TYPE[courseType].label}课 .${ext} 模板`}
              onClick={() =>
                downloadText(
                  `course-import-${courseType}-template.${ext}`,
                  ext === "txt"
                    ? IMPORT_SPEC_BY_TYPE[courseType].templateTxt
                    : ext === "md"
                      ? IMPORT_SPEC_BY_TYPE[courseType].templateMd
                      : IMPORT_SPEC_BY_TYPE[courseType].templateJson,
                )
              }
              className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--fill)] px-4 py-3 font-semibold"
            >
              <Download size={16} /> .{ext} 模板
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setText(IMPORT_SPEC_BY_TYPE[courseType].templateTxt);
              if (!appendTo) autoName(IMPORT_SPEC_BY_TYPE[courseType].demoName);
            }}
            className="min-h-12 rounded-[14px] bg-[var(--fill)] px-4 py-3 font-semibold"
          >
            填入示例
          </button>
          {!appendTo && (
          <button
            type="button"
            disabled={demoImport.isPending}
            onClick={() => demoImport.mutate()}
            aria-label={`一键导入${IMPORT_SPEC_BY_TYPE[courseType].demoName}演示课，可撤销`}
            className="min-h-12 rounded-[14px] bg-[var(--accent-soft)] px-4 py-3 font-semibold text-[var(--accent)] disabled:opacity-50"
          >
            {demoImport.isPending ? "导入中…" : "示例一键导入"}
          </button>
          )}
          {previewMutation.isPending && (
            <span className="inline-flex min-h-12 items-center text-sm text-[var(--dim)]" aria-live="polite">
              解析中…
            </span>
          )}
        </div>
      </section>

      {preview && summary && (
        <>
          <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5" aria-label="导入预览">
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                ["总数", summary.total],
                ["匹配底座", summary.matchedBase],
                ["未匹配建扩展", summary.unmatched],
                ["重复", summary.duplicate],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[16px] bg-[var(--fill)] px-2 py-3">
                  <p className="text-xl font-bold tabular-nums">{value}</p>
                  <p className="text-xs text-[var(--dim)]">{label}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm" aria-label="最终课程名">
              {appendTo ? (
                <>追加到课程「{appendTo.name}」</>
              ) : (
                <>
                  将创建课程「{effectiveName}」
                  <span className="text-[var(--dim)]">（首屏可改名）</span>
                </>
              )}
            </p>
            {preview.errors.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-[12px] bg-[var(--danger-soft)] px-3 py-2.5 text-sm text-[var(--danger)]" aria-label="解析错误">
                {preview.errors.slice(0, 8).map((err, i) => (
                  <li key={i}>第 {err.line} 行：{err.message}</li>
                ))}
                {preview.errors.length > 8 && (
                  <li>另有 {preview.errors.length - 8} 处错误</li>
                )}
              </ul>
            )}
            {preview.warnings.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2.5 text-sm text-[var(--amber)]" aria-label="解析警告">
                {preview.warnings.slice(0, 6).map((w, i) => (
                  <li key={i}>第 {w.line} 行：{w.message}</li>
                ))}
                {preview.warnings.length > 6 && (
                  <li>另有 {preview.warnings.length - 6} 条警告（能导入，支架较弱）</li>
                )}
              </ul>
            )}
            <div className="mt-3 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-sm" aria-label="结构预览">
              {[...new Set(preview.entries.map((e) => e.unitTitle || "未分单元"))].map((unit) => {
                const rows = preview.entries.filter((e) => (e.unitTitle || "未分单元") === unit);
                const kinds = [...new Set(rows.map((e) => e.skillChain ?? e.itemType))].join("/");
                return (
                  <p key={unit} className="leading-relaxed">
                    {unit} · {rows.length} 条 · {kinds}
                    <span className="block truncate text-[var(--dim)]">
                      {rows.slice(0, 4).map((e) => e.term).join("、")}
                      {rows.length > 4 ? "…" : ""}
                    </span>
                  </p>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="试练预览中的第一条"
              onClick={() => {
                const e = preview.entries.find((x) => x.status !== "duplicate");
                if (!e) return;
                setTrial({
                  kind: "custom",
                  id: `trial-${e.index}`,
                  title: e.term,
                  meaningsZh: e.meaning,
                  ipaUk: e.ipaUk, ipaUs: e.ipaUs, cefr: "",
                  unitTitle: e.unitTitle,
                  itemType: e.itemType,
                  taskType: e.taskType,
                  skillChain: e.skillChain,
                  payloadJson: e.payloadJson,
                  exampleEn: e.exampleEn, exampleZh: e.exampleZh,
                  isNew: true, suggestedDepth: "D2",
                  progress: null, gradePreviews: [],
                });
              }}
              className="mt-3 min-h-11 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
            >
              试练一条
            </button>
            {trial && (
              <div className="mt-3 rounded-[16px] bg-[var(--fill)] p-4" aria-label="试练">
                <p className="text-sm text-[var(--dim)]">试练 · 不记账</p>
                {classifyTask(trial) ? (
                  <TaskPractice
                    key={trial.id}
                    item={trial}
                    type={classifyTask(trial) as NonNullable<ReturnType<typeof classifyTask>>}
                    onComplete={() => {
                      setTrial(null);
                      setNotice("试练完成，未记账。确认无误后点生成课程。");
                    }}
                  />
                ) : (
                  <div>
                    <p className="headword mt-2 text-xl font-bold">{trial.title}</p>
                    <p className="mt-1 text-[var(--dim)]">{trial.meaningsZh || "（无释义）"}</p>
                    {trial.exampleEn && (
                      <p className="headword mt-1">{trial.exampleEn}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setTrial(null);
                        setNotice("试练完成，未记账。确认无误后点生成课程。");
                      }}
                      className="mt-3 min-h-11 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
                    >
                      完成试练
                    </button>
                  </div>
                )}
              </div>
            )}
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              {COURSE_TYPE_LABELS[courseType]}课 · 导入 {importableCount} 条 · 约 {finishDays} 天 · {summary.units} 单元
              {summary.matchedCustom > 0 && ` · 已有自定义扩展 ${summary.matchedCustom}（底座无此条）`}
              {summary.inCourse > 0 && ` · 已在课内 ${summary.inCourse}`}
              {summary.learned > 0 && ` · 已学 ${summary.learned}`}
              {summary.inOtherCourses > 0 && ` · 已在其他课程 ${summary.inOtherCourses}`}
            </p>
          </section>

          <details className="mt-3 rounded-[20px] bg-[var(--surface)] px-5 py-2">
            <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-[var(--accent)]">
              条目预览
            </summary>
            <div className="flex flex-wrap gap-2 pb-2" role="group" aria-label="预览筛选">
              {(
                [
                  ["all", "全部"],
                  ["matched", "已匹配"],
                  ["unmatched", "未匹配"],
                  ["duplicate", "重复"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm font-medium ${
                    filter === value
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "bg-[var(--fill)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <ul className="mb-3 max-h-[420px] divide-y-[0.5px] divide-[var(--border)] overflow-y-auto">
              {preview.entries
                .filter((e) => filter === "all" || e.status === filter)
                .slice(0, 500)
                .map((e) => (
                  <li key={e.index} className="flex items-center gap-2 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="headword block truncate font-semibold">{e.term}</span>
                      <span className="block truncate text-[13px] text-[var(--dim)]">
                        {e.unitTitle && `${e.unitTitle} · `}
                        {e.meaning || "（无导入释义）"}
                        {e.learned && " · 已学过"}
                        {e.inOtherCourses > 0 && ` · 已在 ${e.inOtherCourses} 门其他课程`}
                      </span>
                    </span>
                    <Badge
                      tone={
                        e.status === "matched"
                          ? "accent"
                          : e.status === "unmatched"
                            ? "amber"
                            : "danger"
                      }
                    >
                      {e.status === "duplicate"
                        ? "重复"
                        : e.inCourse
                          ? "已在课内"
                          : e.status === "matched" && e.matchedKind === "custom"
                            ? "已有自定义扩展"
                            : e.status === "matched"
                              ? `已匹配底座 ${e.matchedTitle}${e.matchVia && e.matchVia !== "exact" ? `（${MATCH_VIA_LABELS[e.matchVia] ?? e.matchVia}）` : ""}`
                              : "未匹配·建扩展"}
                    </Badge>
                  </li>
                ))}
            </ul>
          </details>

          {unmatched.length > 0 && (
            <details className="mt-3 rounded-[20px] bg-[var(--surface)] px-5 py-2">
              <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-[var(--accent)]">
                未匹配处理
              </summary>
              <div className="flex flex-wrap gap-2 pb-2">
                <button
                  type="button"
                  onClick={() =>
                    setChoices(
                      Object.fromEntries(unmatched.map((e) => [e.index, { action: "custom" as const }])),
                    )
                  }
                  className="min-h-11 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)]"
                >
                  全部建自定义词条
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setChoices(
                      Object.fromEntries(unmatched.map((e) => [e.index, { action: "skip" as const }])),
                    )
                  }
                  className="min-h-11 rounded-[12px] bg-[var(--fill)] px-4 py-2.5 text-sm font-medium"
                >
                  全部跳过
                </button>
              </div>
              <ul className="grid gap-3 pb-4">
                {unmatched.map((e) => {
                  const choice = choices[e.index] ?? { action: "custom" as const };
                  return (
                    <li key={e.index} className="rounded-[16px] bg-[var(--fill)] p-4">
                      <p className="headword font-semibold">
                        {e.term}
                        {e.meaning && (
                          <span className="ml-2 text-sm font-normal text-[var(--dim)]">{e.meaning}</span>
                        )}
                      </p>
                      {e.unitTitle && (
                        <p className="text-[13px] text-[var(--dim)]">{e.unitTitle}</p>
                      )}
                      <div className="mt-2">
                        <SheetPicker
                          label="处理方式"
                          ariaLabel={`${e.term} 的处理方式`}
                          value={choice.action}
                          options={[
                            { value: "custom", label: "建为自定义词条" },
                            { value: "skip", label: "跳过" },
                            ...(e.candidates.length > 0
                              ? [{ value: "match", label: "手动匹配基座候选" }]
                              : []),
                          ]}
                          onPick={(v) => {
                            const action = v as UnmatchedChoice["action"];
                            setChoices((prev) => ({
                              ...prev,
                              [e.index]: {
                                action,
                                matchId:
                                  action === "match"
                                    ? (e.candidates[0] ? String(e.candidates[0].id) : undefined)
                                    : undefined,
                              },
                            }));
                          }}
                        />
                      </div>
                      {choice.action === "match" && e.candidates.length > 0 && (
                        <div className="mt-2">
                          <SheetPicker
                            label="匹配到"
                            ariaLabel={`${e.term} 匹配到的基座词`}
                            value={choice.matchId ?? String(e.candidates[0]?.id ?? "")}
                            options={e.candidates.map((c) => ({
                              value: String(c.id),
                              label: `${c.word}（${c.cefr}）`,
                              hint: c.meaningsZh,
                            }))}
                            onPick={(v) =>
                              setChoices((prev) => ({
                                ...prev,
                                [e.index]: { action: "match", matchId: v },
                              }))
                            }
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          {!appendTo && (
          <details className="mt-3 rounded-[20px] bg-[var(--surface)] px-5 py-2">
            <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-[var(--accent)]">
              结构与计划（已给默认值，可改）
            </summary>
            <div className="grid gap-3 pb-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                每日量（条）
                <input
                  value={daily}
                  onChange={(e) => setDaily(e.target.value.replace(/[^0-9]/g, ""))}
                  inputMode="numeric"
                  aria-label="每日量"
                  className="mt-1 min-h-11 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                />
              </label>
              <SheetPicker
                label="单元切分"
                value={unitMode}
                options={[
                  { value: "headings", label: "按 # 标题分单元" },
                  { value: "everyN", label: "每 N 条一单元" },
                  { value: "none", label: "不分单元" },
                ]}
                onPick={(v) => setUnitMode(v as typeof unitMode)}
              />
              {unitMode === "everyN" && (
                <label className="block text-sm font-medium">
                  每单元条数
                  <input
                    value={unitSize}
                    onChange={(e) => setUnitSize(e.target.value.replace(/[^0-9]/g, ""))}
                    inputMode="numeric"
                    aria-label="每单元条数"
                    className="mt-1 min-h-11 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none"
                  />
                </label>
              )}
              <SheetPicker
                label="学习模式"
                value={mode}
                options={[
                  { value: "quota", label: "按每日量队列推进" },
                  { value: "sync", label: "按单元同步推进" },
                ]}
                onPick={(v) => setMode(v as typeof mode)}
              />
              <SheetPicker
                label="封面颜色"
                value={coverColor}
                options={COLOR_OPTIONS.map((c) => ({
                  value: c,
                  label: COLOR_LABELS[c] ?? c,
                }))}
                onPick={setCoverColor}
              />
              <SheetPicker
                label="封面图标"
                value={coverIcon}
                options={ICON_OPTIONS.map((c) => ({
                  value: c,
                  label: ICON_LABELS[c] ?? c,
                }))}
                onPick={setCoverIcon}
              />
              <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium">
                <input
                  type="checkbox"
                  aria-label="导入后设为当前课程"
                  checked={setCurrent}
                  onChange={(e) => setSetCurrent(e.target.checked)}
                  className="h-5 w-5 accent-[var(--accent)]"
                />
                导入后设为当前课程（默认不抢主线）
              </label>
            </div>
          </details>
          )}

          <div className="material hairline-t sticky bottom-0 -mx-4 mt-4 px-4 pb-safe pt-2.5 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
            <button
              type="button"
              disabled={commit.isPending || importableCount === 0}
              onClick={() => commit.mutate()}
              className="min-h-14 w-full rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)] disabled:opacity-50"
            >
              {commit.isPending
                ? "生成中…"
                : appendTo
                  ? `确认追加到「${appendTo.name}」（${importableCount} 条）`
                  : `确认创建「${effectiveName}」（${importableCount} 条）`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- 按课程顺序的混合学习会话（五步闭环） ----------

/**
 * 单元/整课徽章（克制版）：挂载时幂等检查一次。celebrate 只显示
 * 本次新获，list 显示本课全部已获。只发徽章，不改进度。
 */
function CourseBadges({ courseId, mode }: { courseId: string; mode: "celebrate" | "list" }) {
  const check = useMutation({
    mutationFn: () => api.checkCourseBadges({ courseId, localDate: todayLocal() }),
  });
  const ranRef = useRef(false);
  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;
    check.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);
  const badges = mode === "celebrate" ? (check.data?.newBadges ?? []) : (check.data?.badges ?? []);
  if (badges.length === 0) return null;
  if (mode === "celebrate") {
    return (
      <p role="status" className="mx-auto mt-3 flex w-fit items-center gap-1.5 rounded-full bg-[var(--amber-soft)] px-3.5 py-1.5 text-sm font-semibold text-[var(--amber)]">
        <Award size={16} />
        {badges.map((b) => b.title).join(" · ")}
      </p>
    );
  }
  return (
    <p className="mt-3 flex flex-wrap items-center gap-1.5 text-sm text-[var(--dim)]" aria-label={`已获徽章 ${badges.length} 枚`}>
      <Award size={16} className="text-[var(--amber-fill)]" />
      {badges.map((b) => (
        <span key={b.id} className="rounded-full bg-[var(--amber-soft)] px-2.5 py-1 text-[13px] font-medium text-[var(--amber)]">
          {b.title}
        </span>
      ))}
    </p>
  );
}

export function CourseStudy({
  courseId,
  nonce,
  paused = false,
  onExit,
  exitLabel = "退出课程学习",
  onAgain,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  courseId: string;
  nonce: number;
  paused?: boolean;
  onExit: () => void;
  exitLabel?: string;
  onAgain: () => void;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const today = todayLocal();
  const [onlyCourseReview, setOnlyCourseReview] = useState(
    () => storageGet("course-only-review") !== "0",
  );
  const queue = useQuery({
    queryKey: ["course-queue", courseId, nonce, onlyCourseReview],
    queryFn: () =>
      api.getCourseQueue({
        courseId,
        onlyCourseReview,
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    staleTime: Infinity,
  });
  const wrap = "mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[980px] lg:px-8";
  if (queue.error) {
    return (
      <div className={wrap}>
        <NavHeader title="课程学习" backLabel={exitLabel} onBack={onExit} />
        <ErrorState message={queue.error.message} onRetry={() => queue.refetch()} />
      </div>
    );
  }
  return (
    <FiveStepSession
      key={`${courseId}-${nonce}-${onlyCourseReview ? "course" : "global"}`}
      sessionKey={`five-course-${courseId}-${onlyCourseReview ? "course" : "global"}-v2`}
      title="课程学习"
      backLabel={exitLabel}
      paused={paused}
      initialEntries={
        queue.data
          ? queue.data.items.map((item) =>
              fiveStepEntry({
                kind: item.kind as FiveStepKind,
                id: item.itemId,
                title: item.title,
                meaningsZh: item.meaningsZh,
                ipaUk: item.ipaUk,
                ipaUs: item.ipaUs,
                cefr: item.cefr,
                facet: item.facet,
                unitTitle: item.unitTitle,
                note: item.note,
                itemType: item.itemType,
                taskType: item.taskType,
                skillChain: item.skillChain ?? null,
                payloadJson: item.payloadJson,
                exampleEn: item.exampleEn,
                exampleZh: item.exampleZh,
                example2En: item.example2En,
                example2Zh: item.example2Zh,
                isNew: item.isNew,
                suggestedDepth: item.suggestedDepth,
                progress: item.progress,
                gradePreviews: item.gradePreviews,
                detail: null,
              }),
            )
          : null
      }
      emptyState={
        <EmptyState
          title="这门课程暂时没有要学的条目"
          hint={
            !queue.data
              ? "正在取队列…"
              : queue.data.dailyAmount <= 0
                ? "本课每日量为 0，先去课程详情调每日量"
                : queue.data.remainingNew <= 0 && queue.data.dueInCourse <= 0
                  ? "本课已学完且没有到期复习"
                  : queue.data.loadPlan.isReviewDay && !queue.data.loadPlan.overridden
                    ? "今天是复习日，只复习不推新词"
                    : queue.data.todayNewLearned >= queue.data.loadPlan.plannedNew && queue.data.loadPlan.plannedNew > 0
                      ? `今日新词 ${queue.data.loadPlan.plannedNew} 条已学完，明天继续`
                      : queue.data.loadPlan.reason || "当前单元没有可学的新条目，可去课程详情换单元看看"
          }
          action={
            <button
              type="button"
              onClick={onExit}
              className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
            >
              回到课程
            </button>
          }
        />
      }
      doneTitle="这一组学完了"
      doneExtra={<CourseBadges courseId={courseId} mode="celebrate" />}
      doneHint=""
      againLabel="再来一组"
      onExit={onExit}
      onAgain={onAgain}
      onOpenWord={onOpenWord}
      onOpenChunk={onOpenChunk}
      onOpenPattern={onOpenPattern}
      extraControls={({ index, resetSession }) => (
        <label className="mt-2 flex min-h-11 items-center gap-2.5 text-sm text-[var(--dim)]">
          <input
            type="checkbox"
            aria-label="复习只看本课到期"
            checked={onlyCourseReview}
            disabled={index > 0}
            onChange={(event) => {
              resetSession();
              storageSet(
                "course-only-review",
                event.target.checked ? "1" : "0",
              );
              setOnlyCourseReview(event.target.checked);
            }}
            className="h-5 w-5 accent-[var(--accent)]"
          />
          复习只看本课到期
        </label>
      )}
      onGrade={(entry, grade, sentence, responseMs, depth, extra) =>
        api.gradeItem({
          kind: entry.item.kind,
          id: entry.item.id,
          grade,
          mode: "course",
          depth,
          ...(responseMs != null ? { responseMs } : {}),
          ...(sentence ? { sentence } : {}),
          ...(entry.requeues > 0 ? { requeue: true } : {}),
          ...(extra?.spokeCorrect ? { spokeCorrect: true } : {}),
          ...(extra?.mistakes?.length ? { mistakes: extra.mistakes } : {}),
          ...(extra?.taskMeta ? { taskMeta: extra.taskMeta } : {}),
          ...(extra?.taskErrors?.length ? { taskErrors: extra.taskErrors } : {}),
          localDate: today,
          tzOffsetMinutes: tzOffsetMinutes(),
        })
      }
    />
  );
}
