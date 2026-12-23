import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
ChevronDown,
ChevronRight,
Flame,
GraduationCap,
Home as HomeIcon,
Library as LibraryIcon,
Play,
User,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api } from "./api";
import { ChunkDetail } from "./Chunks";
import {
BaseCourseWizard,
CourseDetailView,
CourseImportWizard,
CourseShelf,
CourseStudy,
type CoursesSegment,
} from "./Courses";
import type { ImportMode } from "../../server/src/import-templates";
import {
DiagnosticEntry,
KnowledgeArea,
OptionSheet,
PracticeArea,
} from "./CourseAreas";
import {
DueDayPanel,
DueDaySession,
ReviewCalendar,
finishText,
} from "./Dashboard";
import { ModuleLessonView, ModulesHome } from "./Modules";
import type { ModuleKind } from "./modules-data";
import { Diagnostic } from "./Diagnostic";
import { Library, WordDetail } from "./Library";
import { MorphologyLabelDetail } from "./Morphology";
import { Me } from "./Me";
import { PatternDetail } from "./Patterns";
import { PhonemeCard } from "./PhonemeCard";
import { PhonemeChart } from "./PhonemeChart";
import { PracticeSession, type PracticeMode } from "./Practice";
import { ReadingHome } from "./Reading";
import {
ReferenceSession,
ReferenceView,
type ReferenceKind,
} from "./Reference";
import { StageAssessment } from "./StageAssessment";
import { ReviewCenter } from "./ReviewCenter";
import { QuizSession, type QuizScope, type QuizType } from "./Quiz";
import {
ErrorState,
Loading,
NavHeader,
ProgressBar,
courseLoadEstimate,
setPhonicsEnabled,
setPrimaryAccent,
todayLocal,
tzOffsetMinutes,
type Home,
} from "./shared";
import { initWordAudioPack } from "./word-audio-pack";

type Tab = "today" | "courses" | "library" | "me";
// 练习统一以课程为准：没有独立于课程的新词/词块/句型队列路由，
// 五步只从课程队列（courseStudy）或本课到期日（dueDay）进入。
type Route =
  | { name: "tab" }
  | { name: "diagnostic"; from?: "courses" | "today" }
  | { name: "assessment"; milestone?: number; from?: "today" | "courses" | "me" }
  | { name: "phonemeChart"; back?: { kind: "modules"; moduleKind: ModuleKind } | { kind: "reference"; referenceKind: ReferenceKind; from?: "knowledge" | "review" | "meReview" | "course"; courseId?: string; detailFrom?: "today" | "courses" | "me" | "knowledge" } }
  | {
      name: "reading";
      from?: "today" | "courses" | "courseDetail";
      articleId?: string;
      courseId?: string;
      detailFrom?: "today" | "courses" | "me" | "knowledge";
    }
  | { name: "reviewCenter"; focus?: "errors" | "week"; from?: "today" | "me" }
  | { name: "modules"; kind: ModuleKind; courseId?: string; detailFrom?: "today" | "courses" | "me" | "knowledge" }
  | { name: "reference"; kind: ReferenceKind; anchor?: string; from?: "knowledge" | "review" | "meReview" | "course"; courseId?: string; detailFrom?: "today" | "courses" | "me" | "knowledge" }
  | { name: "referencePractice"; kind: ReferenceKind | "confusable"; nonce: number; from?: "knowledge" | "review" | "meReview" | "course"; courseId?: string; detailFrom?: "today" | "courses" | "me" | "knowledge"; anchor?: string }
  | { name: "moduleLesson"; id: string; fromReference?: ReferenceKind; referenceFrom?: "knowledge" | "review" | "meReview" | "course"; courseId?: string; detailFrom?: "today" | "courses" | "me" | "knowledge" }
  | { name: "quiz"; type: QuizType; nonce: number; scope?: QuizScope; from?: "today" | "courses" }
  | {
      name: "practice";
      mode: PracticeMode;
      nonce: number;
      scope?: QuizScope;
      from: "courses" | "today" | "course";
      courseId?: string;
      detailFrom?: "today" | "courses" | "me" | "knowledge";
    }
  | { name: "dueDay"; date: string; courseId?: string; nonce: number; from?: "today" | "courses" }
  | { name: "courseDetail"; id: string; from?: "today" | "courses" | "me" | "knowledge" }
  | { name: "courseImport"; appendTo?: { courseId: string; name: string }; mode?: ImportMode; from?: "today" | "courses"; detailFrom?: "today" | "courses" | "me" | "knowledge" }
  | { name: "baseCourse"; from?: "today" | "courses" }
  | {
      name: "courseStudy";
      id: string;
      nonce: number;
      from?: "today" | "courses" | "courseDetail";
      detailFrom?: "today" | "courses" | "me" | "knowledge";
    }
  | { name: "word"; id: number }
  | { name: "chunk"; id: string }
  | { name: "pattern"; id: string };

// 底栏四项：练习以课程为准、词库是底座，故课程排在词库前；
// 原「内容」页已拆入课程页练习/知识段，不再占一栏。
const TABS: { tab: Tab; label: string; icon: typeof HomeIcon }[] = [
  { tab: "today", label: "今日", icon: HomeIcon },
  { tab: "courses", label: "课程", icon: GraduationCap },
  { tab: "library", label: "词库", icon: LibraryIcon },
  { tab: "me", label: "我的", icon: User },
];

function dateLine(): string {
  const d = new Date();
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${weekday}`;
}

/**
 * 今日只答一件事：今天学什么。词库是数据底座，练习统一以课程为准——
 * 自上而下仅四块：当前课程卡 / 今日任务一行 / 开始学习大按钮 /
 * 本课复习日历。生熟本在词库、弹性计划在我的、词块句型本身是课程，
 * 不再在今日重复堆卡与数字。全部数字只算当前课程引用 ∩ 全局进度。
 */
function Today({
  home,
  onOpenItem,
  onOpenCourses,
  onImportCourse,
  onStartCourse,
  onOpenCourse,
  onStartDueDay,
  onOpenPracticeArea,
  onOpenReviewCenter,
  onOpenArticle,
  onOpenAssessment,
}: {
  home: Home;
  onOpenItem: (kind: "word" | "chunk" | "pattern", id: string) => void;
  onOpenCourses: () => void;
  onImportCourse: () => void;
  onStartCourse: (courseId: string) => void;
  onOpenCourse: (courseId: string) => void;
  onStartDueDay: (date: string, courseId: string) => void;
  onOpenPracticeArea: () => void;
  onOpenReviewCenter: (focus: "errors" | "week") => void;
  onOpenArticle: (articleId: string) => void;
  onOpenAssessment: (milestone?: number) => void;
}) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [switchOpen, setSwitchOpen] = useState(false);
  const queryClient = useQueryClient();
  const today = todayLocal();
  const coursesQuery = useQuery({
    queryKey: ["courses", today],
    queryFn: () =>
      api.listCourses({
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const currentCourse = coursesQuery.data?.courses.find(
    (c) => c.id === coursesQuery.data?.currentCourseId && !c.archived,
  );
  const currentCourseId = currentCourse?.id;
  const courseToday = useQuery({
    queryKey: ["course-today", currentCourseId ?? "", today],
    queryFn: () =>
      api.getCourseToday({
        courseId: currentCourseId as string,
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    enabled: Boolean(currentCourseId),
  });
  const loop = useQuery({
    queryKey: ["today-loop", today],
    queryFn: () => api.getTodayLoop({ localDate: today }),
  });
  // 切换课程后日历展开项随之重置，数字/队列/日历全部换成本课口径。
  useEffect(() => {
    setSelectedDay(null);
  }, [currentCourseId]);
  const switchCourse = useMutation({
    mutationFn: (courseId: string) => api.setCurrentCourse({ courseId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });
  const alignDaily = useMutation({
    mutationFn: (args: { courseId: string; dailyAmount: number }) =>
      api.updateCourse(args),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
      queryClient.invalidateQueries({ queryKey: ["course-detail"] });
    },
  });
  // 其他在学本身已超预算、调低本课对不齐时的一键对齐：把其他
  // 在学课移出在学（只改 active 标记，课程与进度全保留，可再加入）。
  const alignByDeactivating = useMutation({
    mutationFn: async (courseIds: string[]) => {
      for (const courseId of courseIds) {
        await api.updateCourse({ courseId, active: false });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
      queryClient.invalidateQueries({ queryKey: ["course-detail"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });

  const restoreLoad = useMutation({
    mutationFn: () => api.updateSettings({ loadOverrideDate: today }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });
  const todayNew = courseToday.data?.todayNew ?? 0;
  const loadPlan = courseToday.data?.loadPlan;
  const due = courseToday.data?.due ?? currentCourse?.due ?? 0;
  const todayLearned = courseToday.data?.todayLearned ?? 0;
  // 负荷课程口径：本课今日新词 + 其他在学课每日量 + 本课到期，
  // 与「我的」负荷汇总同一算法、同一数字。
  const load = courseLoadEstimate(home.settings, {
    currentId: currentCourseId ?? null,
    currentTodayNew: todayNew,
    due,
    courses: coursesQuery.data?.courses ?? [],
  });
  const taskTotal = courseToday.data?.taskTotal ?? todayNew + due;
  const queueTotal = courseToday.data?.queueTotal ?? taskTotal;
  const queueDue = courseToday.data?.queueDue ?? due;
  const dueBatches = courseToday.data?.dueBatches ?? 1;
  const emptyReason = courseToday.data?.emptyReason ?? null;
  const activeCourseCount = courseToday.data?.activeCourseCount ?? 1;
  const otherActiveDaily = courseToday.data?.otherActiveDaily ?? 0;
  const courseFinished =
    currentCourse !== undefined &&
    currentCourse.remaining <= 0 &&
    due === 0;

  return (
    <div className="px-4 pb-28 pt-safe sm:px-6 md:pb-12 lg:px-8">
      <div className="mx-auto w-full max-w-[760px]">
        <div className="flex items-baseline justify-between pt-0.5 sm:pt-1">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--dim)]">
            {dateLine()}
          </p>
          {home.streak > 0 && (
            <p className="flex items-center gap-1 text-sm font-semibold text-[var(--amber-fill)]">
              <Flame size={16} fill="currentColor" /> 连续 {home.streak} 天
            </p>
          )}
        </div>
        <h1 className="large-title today-title mt-0.5">今日</h1>

        {coursesQuery.isPending ? (
          <Loading text="正在打开当前课程…" />
        ) : coursesQuery.error ? (
          <ErrorState
            message={coursesQuery.error.message}
            onRetry={() => coursesQuery.refetch()}
          />
        ) : !currentCourse ? (
          <section
            className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 text-center"
            aria-label="选择课程"
          >
            <p className="text-lg font-bold">选一门课程开始</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              练习以课程为准，选好后今日只显示这门课的任务
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={onOpenCourses}
                className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
              >
                选课程
              </button>
              <button
                type="button"
                onClick={onImportCourse}
                className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold"
              >
                从底座组课
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* 1 当前课程卡（手机首屏收紧间距，使复习日历整卡落在底栏上方） */}
            <section
              className="mt-2 rounded-[20px] bg-[var(--surface)] p-3.5 sm:mt-3 sm:p-4"
              aria-label="当前课程"
            >
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-[var(--dim)]">当前课程</p>
                  <button
                    type="button"
                    onClick={() => onOpenCourse(currentCourse.id)}
                    aria-label={`打开课程详情 ${currentCourse.name}`}
                    className="flex min-h-10 max-w-full items-center gap-1 text-left text-xl font-bold sm:min-h-11"
                  >
                    <span className="truncate">{currentCourse.name}</span>
                    <ChevronRight
                      size={18}
                      className="shrink-0 text-[var(--tertiary)]"
                    />
                  </button>
                </div>
                <button
                  type="button"
                  aria-label={`切换当前课程，当前 ${currentCourse.name}`}
                  aria-haspopup="dialog"
                  onClick={() => setSwitchOpen(true)}
                  className="flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 py-2 text-[15px] font-semibold"
                >
                  切换
                  <ChevronDown size={15} className="text-[var(--dim)]" />
                </button>
                {switchOpen && (
                  <OptionSheet
                    title="切换当前课程"
                    value={currentCourse.id}
                    options={(coursesQuery.data?.courses ?? [])
                      .filter((c) => !c.archived && c.courseRole === "course")
                      .map((c) => ({
                        value: c.id,
                        label: c.name,
                        hint: `已学 ${c.learned.toLocaleString()}/${c.total.toLocaleString()} · ${c.percent}%`,
                      }))}
                    onPick={(id) => {
                      if (id !== currentCourse.id) switchCourse.mutate(id);
                    }}
                    onClose={() => setSwitchOpen(false)}
                  />
                )}
              </div>
              <div className="mt-1.5 sm:mt-2">
                <ProgressBar
                  value={currentCourse.learned}
                  total={currentCourse.total}
                />
              </div>
              <p className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm sm:mt-2">
                <span>
                  本课已学{" "}
                  <span className="font-bold tabular-nums">
                    {currentCourse.learned.toLocaleString()}/
                    {currentCourse.total.toLocaleString()}
                  </span>
                  <span className="ml-1.5 font-semibold text-[var(--accent)]">
                    {currentCourse.percent}%
                  </span>
                </span>
                <span className="text-[var(--dim)]">
                  每日 {currentCourse.dailyAmount} 条 ·{" "}
                  {finishText(
                    currentCourse.remaining,
                    currentCourse.dailyAmount,
                  )}
                </span>
              </p>
              <p className="mt-0.5 hidden text-[13px] text-[var(--dim)] sm:mt-1 sm:block">
                全局已学单词 {home.learnedWords.toLocaleString()} · 全局主动{" "}
                <span className="font-semibold text-[var(--accent)]">{home.activeWords.toLocaleString()}</span>
                （造句/复述/跟读用过才算）
              </p>
            </section>

            {/* 2 今日任务一行 + 3 开始学习 */}
            <section
              className="mt-2 rounded-[20px] bg-[var(--surface)] p-3.5 sm:mt-2.5 sm:p-4"
              aria-label="今日任务"
            >
              <p
                className="whitespace-nowrap text-center text-[15px] sm:text-[17px]"
                aria-label={`今日任务：新词 ${todayNew}，到期复习 ${due}${dueBatches > 1 ? `，本组 ${queueDue}，分 ${dueBatches} 组` : ""}，今日已学 ${todayLearned}，约 ${load.estimatedMinutes} 分钟${activeCourseCount > 1 ? `。今日行只算本课，其他在学 ${activeCourseCount - 1} 门每日共 ${otherActiveDaily} 条计入负荷` : ""}`}
              >
                新词{" "}
                <span className="font-bold tabular-nums">{todayNew}</span>
                <span className="mx-1.5 text-[var(--tertiary)]">·</span>
                到期复习{" "}
                <span className="font-bold tabular-nums">{due}</span>
                <span className="mx-1.5 text-[var(--tertiary)]">·</span>
                今日已学{" "}
                <span className="font-bold tabular-nums">{todayLearned}</span>
                <span className="ml-2 text-sm text-[var(--dim)]">
                  约 {load.estimatedMinutes} 分
                </span>
              </p>
              {dueBatches > 1 && (
                <p className="mt-0.5 text-center text-[13px] text-[var(--dim)]">
                  到期 {due} 条 · 本组 {queueDue} 条，分 {dueBatches} 组
                </p>
              )}
              {activeCourseCount > 1 && (
                <p className="mt-0.5 text-center text-[13px] text-[var(--dim)]">
                  今日行只算本课；其他在学 {activeCourseCount - 1} 门每日共 {otherActiveDaily} 条，计入负荷
                </p>
              )}
              {/* 闭环一行：错误重做 · 推荐短文 · 周复盘，直达返回回今日 */}
              <div
                className="mt-0 flex items-center justify-center sm:mt-0.5"
                role="group"
                aria-label="今日闭环入口"
              >
                <button
                  type="button"
                  onClick={() => onOpenReviewCenter("errors")}
                  aria-label={`错误重做 ${loop.data?.errorRedoCount ?? 0} 条`}
                  className="min-h-10 flex-[0.85] sm:min-h-11 whitespace-nowrap px-1 text-[12px] font-semibold text-[var(--danger)] sm:text-sm"
                >
                  错误重做{" "}
                  <span className="tabular-nums">
                    {loop.isPending ? "…" : (loop.data?.errorRedoCount ?? 0)}
                  </span>
                </button>
                <span className="text-[var(--tertiary)]" aria-hidden="true">·</span>
                <button
                  type="button"
                  disabled={!loop.data?.article}
                  onClick={() =>
                    loop.data?.article && onOpenArticle(loop.data.article.id)
                  }
                  aria-label={
                    loop.data?.article
                      ? `推荐短文 ${loop.data.article.titleZh}，${loop.data.article.level}，已认识 ${loop.data.article.knownPct}%${loop.data.article.knownPct < 70 ? "，覆盖率不足七成，入门起步" : ""}`
                      : "推荐短文"
                  }
                  className="min-h-10 min-w-0 flex-[2.1] sm:min-h-11 overflow-hidden text-ellipsis whitespace-nowrap px-1 text-center text-[12px] font-semibold text-[var(--accent)] disabled:opacity-50 sm:text-sm"
                >
                  {loop.data?.article && loop.data.article.knownPct < 70
                    ? `《${loop.data.article.titleZh}》·入门起步`
                    : `短文${loop.data?.article ? `《${loop.data.article.titleZh}》` : ""}`}
                </button>
                <span className="text-[var(--tertiary)]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenReviewCenter("week")}
                  aria-label={`周复盘，本周${loop.data?.weekLight === "green" ? "绿灯" : loop.data?.weekLight === "yellow" ? "黄灯" : loop.data?.weekLight === "red" ? "红灯" : "暂无判定"}，${loop.data?.weekSuggestion ?? ""}`}
                  className="flex min-h-10 flex-1 items-center justify-center gap-1.5 sm:min-h-11 whitespace-nowrap px-1 text-[13px] font-semibold text-[var(--dim)] sm:text-sm"
                >
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${loop.data?.weekLight === "green" ? "bg-[#34c759]" : loop.data?.weekLight === "yellow" ? "bg-[#ffcc00]" : loop.data?.weekLight === "red" ? "bg-[#ff3b30]" : "bg-[var(--fill-strong)]"}`}
                    aria-hidden="true"
                  />
                  周复盘
                  {loop.data?.weekLight === "green"
                    ? " · 绿"
                    : loop.data?.weekLight === "yellow"
                      ? " · 黄"
                      : loop.data?.weekLight === "red"
                        ? " · 红"
                        : ""}
                </button>
              </div>
              {loadPlan?.reduced && (
                <p className="mt-1 text-center text-sm text-[var(--amber)]" role="status">
                  {loadPlan.reason}
                  <button
                    type="button"
                    disabled={restoreLoad.isPending}
                    onClick={() => restoreLoad.mutate()}
                    aria-label={`恢复今日原量，新词 ${loadPlan.baseNew} 条`}
                    className="ml-1.5 min-h-11 font-semibold underline underline-offset-4 disabled:opacity-50"
                  >
                    恢复原量 {loadPlan.baseNew}
                  </button>
                </p>
              )}
              {restoreLoad.error && (
                <p className="mt-1 text-center text-sm text-[var(--danger)]">
                  恢复失败：{restoreLoad.error.message}
                </p>
              )}
              {loop.data?.dueMilestone && (
                <button
                  type="button"
                  onClick={() => onOpenAssessment(loop.data?.dueMilestone ?? undefined)}
                  aria-label={`阶段评估：已有效学习 ${loop.data.activeDays} 天，做 ${loop.data.dueMilestone} 天评估`}
                  className="mt-1 flex min-h-11 w-full items-center justify-center gap-1 text-sm font-semibold text-[var(--accent)]"
                >
                  阶段评估 · 已有效学习 {loop.data.activeDays} 天，做 {loop.data.dueMilestone} 天评估 ›
                </button>
              )}
              {load.overloaded && (
                <div
                  className="mt-1.5 text-center text-sm leading-relaxed text-[var(--amber)]"
                  role="status"
                >
                  <p>
                    负荷约 {load.estimatedMinutes} 分，超过每日{" "}
                    {home.settings.dailyMinutes} 分钟：
                    {load.breakdown
                      .map(
                        (b) =>
                          `${b.isCurrent ? "本课" : ""}「${b.name}」${b.daily} 条约 ${b.minutes} 分`,
                      )
                      .join(" · ")}
                    {due > 0
                      ? ` · 到期复习 ${due} 条约 ${load.reviewMinutes} 分`
                      : ""}
                  </p>
                  {load.alignable &&
                  load.suggestedCurrentDaily < currentCourse.dailyAmount ? (
                    <button
                      type="button"
                      disabled={alignDaily.isPending}
                      onClick={() =>
                        alignDaily.mutate({
                          courseId: currentCourse.id,
                          dailyAmount: load.suggestedCurrentDaily,
                        })
                      }
                      aria-label={`一键对齐本课每日量到 ${load.suggestedCurrentDaily} 条`}
                      className="min-h-11 font-semibold underline underline-offset-4 disabled:opacity-50"
                    >
                      一键对齐到每日 {load.suggestedCurrentDaily} 条
                    </button>
                  ) : load.otherActiveCount > 0 ? (
                    <button
                      type="button"
                      disabled={alignByDeactivating.isPending}
                      onClick={() =>
                        alignByDeactivating.mutate(
                          load.breakdown
                            .filter((b) => !b.isCurrent)
                            .map((b) => b.id),
                        )
                      }
                      aria-label="一键对齐：移出其他在学课程，进度保留"
                      className="min-h-11 font-semibold underline underline-offset-4 disabled:opacity-50"
                    >
                      一键对齐：移出其他在学（进度保留）
                    </button>
                  ) : (
                    <p>到期复习本身已超预算，先复习到期再推新词。</p>
                  )}
                </div>
              )}
              {(alignDaily.error || alignByDeactivating.error) && (
                <p className="mt-1 text-center text-sm text-[var(--danger)]">
                  对齐失败：
                  {(alignDaily.error ?? alignByDeactivating.error)?.message}
                </p>
              )}
              {taskTotal === 0 && !courseFinished ? (
                <div className="mt-3 rounded-[16px] bg-[var(--fill)] px-4 py-3.5 text-center" role="status">
                  <p className="font-semibold">{emptyReason ?? "今日没有待学任务"}</p>
                  <button
                    type="button"
                    onClick={onOpenCourses}
                    aria-label="今日无任务，去全部课程"
                    className="mt-1 min-h-11 font-semibold text-[var(--accent)] underline underline-offset-4"
                  >
                    去全部课程 ›
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    courseFinished
                      ? onOpenCourses()
                      : onStartCourse(currentCourse.id)
                  }
                  aria-label={
                    courseFinished
                      ? "本课已学完，选下一门课程"
                      : `开始学习当前课程，本组 ${queueTotal} 条（新词 ${todayNew} 条加到期复习本组 ${queueDue} 条${dueBatches > 1 ? `，到期共 ${due} 条分 ${dueBatches} 组` : ""}）`
                  }
                  className="mt-1.5 flex min-h-12 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] py-3 text-[17px] font-semibold text-[var(--on-accent)] sm:mt-3 sm:min-h-14 sm:py-3.5"
                >
                  <Play size={18} />
                  {courseFinished
                    ? "本课已学完 · 选下一门"
                    : `开始学习 · 本组 ${queueTotal} 条`}
                </button>
              )}
              <div className="mt-0 flex items-center justify-center sm:mt-0.5">
                {due > 0 && (
                  <button
                    type="button"
                    onClick={() => onStartDueDay(today, currentCourse.id)}
                    aria-label={`只复习本课到期，本组 ${queueDue} 条${dueBatches > 1 ? `，共 ${due} 条分 ${dueBatches} 组` : ""}`}
                    className="min-h-10 flex-1 px-2 text-sm font-semibold sm:min-h-11 text-[var(--danger)]"
                  >
                    复习到期 {dueBatches > 1 ? `本组 ${queueDue}/${due}` : due}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenPracticeArea}
                  aria-label={`专项练习，范围为当前课程 ${currentCourse.name}`}
                  className="min-h-10 flex-1 px-2 text-sm font-semibold sm:min-h-11 text-[var(--accent)]"
                >
                  专项练习
                </button>
                <button
                  type="button"
                  onClick={onOpenCourses}
                  aria-label="全部课程"
                  className="min-h-10 flex-1 px-2 text-sm font-semibold sm:min-h-11 text-[var(--dim)]"
                >
                  全部课程
                </button>
              </div>
            </section>


            {/* 4 本课复习日历：横向滑动看未来 30 天，整卡须落在底栏上方 */}
            <section
              className="mt-2 rounded-[20px] bg-[var(--surface)] p-3.5 sm:mt-2.5 sm:p-4"
              aria-label="复习日历"
            >
              <p className="mb-1 text-sm font-semibold sm:mb-1.5">
                复习日历
                <span className="ml-1.5 text-xs font-normal text-[var(--dim)]">
                  本课未来 30 天 · 可横向滑动
                </span>
              </p>
              {courseToday.isPending ? (
                <p className="py-2 text-sm text-[var(--dim)]">读取中…</p>
              ) : courseToday.error ? (
                <p className="py-2 text-sm text-[var(--danger)]">
                  读取失败：{courseToday.error.message}
                  <button
                    type="button"
                    onClick={() => courseToday.refetch()}
                    className="ml-2 min-h-11 font-semibold underline underline-offset-4"
                  >
                    重试
                  </button>
                </p>
              ) : (
                <>
                  <ReviewCalendar
                    compact
                    days={courseToday.data.forecast30}
                    selectedDate={selectedDay}
                    onSelect={setSelectedDay}
                  />
                  {selectedDay && (
                    <div className="mt-2">
                      <DueDayPanel
                        date={selectedDay}
                        courseId={currentCourse.id}
                        onOpenItem={(kind, itemId) => {
                          if (kind !== "custom") onOpenItem(kind, itemId);
                        }}
                        onStart={(date) =>
                          onStartDueDay(date, currentCourse.id)
                        }
                      />
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

type Detail =
  | { kind: "word"; id: number; fromLibrary: boolean }
  | { kind: "chunk"; id: string; fromLibrary: boolean }
  | { kind: "pattern"; id: string; fromLibrary: boolean }
  | { kind: "module"; id: string; fromLibrary: boolean }
  | { kind: "morphLabel"; id: string; fromLibrary: boolean }
  | { kind: "reference"; refKind: ReferenceKind; term: string; fromLibrary: boolean };

/** Tablet window (>=840px): navigation rail + master-detail. Width-driven,
 *  so split-screen / foldable resizing switches layout without losing the
 *  current word, filters or session state. */
function useIsTablet(): boolean {
  const [isTablet, setIsTablet] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 840px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 840px)");
    const onChange = () => setIsTablet(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isTablet;
}

export function App() {
  const [tab, setTab] = useState<Tab>("today");
  const [libraryPreset] = useState<{
    kind: "word" | "chunk" | "pattern";
    book: string;
    nonce: number;
  }>({ kind: "word", book: "all", nonce: 0 });
  const [route, setRoute] = useState<Route>({ name: "tab" });
  // 课程页分段与练习范围：状态留在 App，进练习/专栏/诊断会话时
  // 课程页卸载，返回仍落回原分段、原范围、原滚动位置。
  // 范围 null = 当前课程；课程详情带单元进来时显式指定。
  const [coursesSegment, setCoursesSegment] =
    useState<CoursesSegment>("shelf");
  const [practiceScope, setPracticeScope] = useState<QuizScope | null>(null);
  const [focusPracticeNonce, setFocusPracticeNonce] = useState(0);
  // 今日页直达练习区时记来源：从那里开始的会话退出回今日，不回课程页。
  const [practiceOrigin, setPracticeOrigin] = useState<"today" | null>(null);
  const coursesScrollRef = useRef(0);
  // Detail navigation is a stack: agree -> agree to do -> head word pops
  // back one level at a time, restoring each level's scroll position.
  const [detailStack, setDetailStack] = useState<
    { detail: Detail; scrollY: number; paneScroll: number }[]
  >([]);
  const detail = detailStack[detailStack.length - 1]?.detail ?? null;
  const isTablet = useIsTablet();
  const savedScrollRef = useRef(0);
  const prevStackLenRef = useRef(0);
  const today = todayLocal();
  const home = useQuery({
    queryKey: ["home", today],
    queryFn: () => api.getHome({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
  });
  const courses = useQuery({
    queryKey: ["courses", today],
    queryFn: () =>
      api.listCourses({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
  });
  const currentCourse = courses.data?.courses.find(
    (c) => c.id === courses.data?.currentCourseId && !c.archived,
  );
  // 主攻口音：settings is the source of truth; mirror it into the shared
  // store so every pronunciation row / example follows the same accent.
  const savedAccent = home.data?.settings.accent;
  useEffect(() => {
    setPrimaryAccent(savedAccent);
  }, [savedAccent]);
  const savedPhonics = home.data?.settings.phonicsEnabled;
  useEffect(() => {
    setPhonicsEnabled(savedPhonics);
  }, [savedPhonics]);
  // 美音音频包：启动只查本地已下载状态（不联网），已下载则注册
  // 离线优先播放；未下载保持系统 TTS，设置页可主动下载。
  useEffect(() => {
    initWordAudioPack();
  }, []);

  const goTab = (next: Tab) => {
    setTab(next);
    setRoute({ name: "tab" });
    setDetailStack([]);
    setPracticeOrigin(null);
  };
  // 从课程页进会话前记滚动位置；返回课程页原分段并恢复位置。
  const captureCoursesScroll = () => {
    coursesScrollRef.current = window.scrollY;
  };
  const returnToCourses = (segment: CoursesSegment) => {
    setCoursesSegment(segment);
    goTab("courses");
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        window.scrollTo(0, coursesScrollRef.current),
      ),
    );
  };
  // 按课名打开技能课：已删课程默认不复活，缺失时去课程货架走显式
  // 「重建技能课」入口（知识互链用）。
  const openCourseByName = async (name: string) => {
    const found = courses.data?.courses.find(
      (c) => c.name === name && !c.archived,
    );
    if (found) {
      setRoute({ name: "courseDetail", id: found.id, from: "knowledge" });
      return;
    }
    returnToCourses("shelf");
  };
  // Detail stack is separate from the session route: on a phone (and
  // over a study session) it overlays the origin, which stays mounted
  // hidden so search/filters/scroll and the current card survive; on a
  // tablet opened from the library it fills the right pane instead, and
  // resizing across 840px moves the same stack between the two.
  const paneScrollTop = () =>
    document.getElementById("detail-pane")?.scrollTop ?? 0;
  const pushDetail = (next: Detail) => {
    setDetailStack((stack) => {
      if (stack.length === 0) savedScrollRef.current = window.scrollY;
      const updated = stack.map((entry, i) =>
        i === stack.length - 1
          ? { ...entry, scrollY: window.scrollY, paneScroll: paneScrollTop() }
          : entry,
      );
      return [...updated, { detail: next, scrollY: 0, paneScroll: 0 }];
    });
  };
  const openWord = (id: number, fromLibrary = false) =>
    pushDetail({ kind: "word", id, fromLibrary });
  const openChunk = (id: string, fromLibrary = false) =>
    pushDetail({ kind: "chunk", id, fromLibrary });
  const openPattern = (id: string, fromLibrary = false) =>
    pushDetail({ kind: "pattern", id, fromLibrary });
  const openModule = (id: string) =>
    pushDetail({ kind: "module", id, fromLibrary: false });
  // 单词详情构词拆解 -> 所属标签详情（详情栈压一层，返回原词）。
  const openMorphLabel = (id: string, fromLibrary = false) =>
    pushDetail({ kind: "morphLabel", id, fromLibrary });
  // 词卡字母块规则标签 -> 拼读专栏对应课（详情栈覆盖，返回原卡）。
  useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id === "string" && (id.startsWith("phonics-") || id.startsWith("grammar-"))) {
        pushDetail({ kind: "module", id, fromLibrary: false });
      }
    };
    window.addEventListener("open-module-lesson", handler);
    return () => window.removeEventListener("open-module-lesson", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 详情身份芯片 -> 知识五表（功能词/连接词身份、句型反链走 module 事件）。
  useEffect(() => {
    const handler = (event: Event) => {
      const raw = (event as CustomEvent<string>).detail ?? "";
      const [kind, ...rest] = raw.split(":");
      if (["phonics", "wordform", "syntax", "function", "connectors"].includes(kind ?? "")) {
        // 详情栈覆盖打开并预填条目搜索，返回即回原详情。
        pushDetail({
          kind: "reference",
          refKind: kind as ReferenceKind,
          term: rest.join(":"),
          fromLibrary: false,
        });
      }
    };
    window.addEventListener("open-reference", handler);
    return () => window.removeEventListener("open-reference", handler);
  }, []);
  // 音素详情卡：全局弹层覆盖在会话/详情之上，底层不卸载，
  // 关闭即回原学习步或原卡，不丢状态。触发点统一 dispatch
  // open-phoneme（学步/详情字母块、拼读专栏、音标表格子）。
  const [phonemeCard, setPhonemeCard] = useState<{
    symbol: string;
    also: string[];
    accent?: "en-GB" | "en-US";
  } | null>(null);
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          symbol?: unknown;
          also?: unknown;
          accent?: unknown;
        }>
      ).detail;
      if (detail && typeof detail.symbol === "string") {
        setPhonemeCard({
          symbol: detail.symbol,
          also: Array.isArray(detail.also)
            ? detail.also.filter((s): s is string => typeof s === "string")
            : [],
          ...(detail.accent === "en-GB" || detail.accent === "en-US"
            ? { accent: detail.accent }
            : {}),
        });
      }
    };
    window.addEventListener("open-phoneme", handler);
    return () => window.removeEventListener("open-phoneme", handler);
  }, []);
  const backFromDetail = () => {
    setDetailStack((stack) => stack.slice(0, -1));
  };
  const detailInPane =
    detail?.fromLibrary === true && isTablet && route.name === "tab";
  useEffect(() => {
    const prevLen = prevStackLenRef.current;
    const len = detailStack.length;
    prevStackLenRef.current = len;
    if (len === prevLen) return;
    if (len > prevLen) {
      // Pushed a new level: start at its top (pane scrolls itself).
      if (!detailInPane) window.scrollTo(0, 0);
      const pane = document.getElementById("detail-pane");
      if (pane && detailInPane) pane.scrollTop = 0;
    } else if (len > 0) {
      // Popped back to the previous detail: restore its scroll.
      const entry = detailStack[len - 1];
      if (entry) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (detailInPane) {
              const pane = document.getElementById("detail-pane");
              if (pane) pane.scrollTop = entry.paneScroll;
            } else {
              window.scrollTo(0, entry.scrollY);
            }
          }),
        );
      }
    } else if (!isTablet || route.name !== "tab") {
      // Stack emptied: back to the origin (list / today / study card).
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          window.scrollTo(0, savedScrollRef.current),
        ),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailStack.length]);

  let sessionContent: React.ReactNode = null;
  if (route.name === "diagnostic") {
    sessionContent = (
      <Diagnostic
        onExit={() =>
          route.from === "today" ? goTab("today") : returnToCourses("shelf")
        }
        onStartLearning={() =>
          setRoute({
            name: "courseStudy",
            id: currentCourse?.id ?? "builtin-default",
            nonce: Date.now(),
            from: "today",
          })
        }
        onStartCourse={(id) =>
          setRoute({
            name: "courseStudy",
            id,
            nonce: Date.now(),
            from: route.from === "today" ? "today" : "courses",
          })
        }
      />
    );
  } else if (route.name === "assessment") {
    const assessmentFrom = route.from;
    sessionContent = (
      <StageAssessment
        milestone={route.milestone}
        onBack={() =>
          assessmentFrom === "courses"
            ? returnToCourses("shelf")
            : goTab(assessmentFrom === "me" ? "me" : "today")
        }
        onOpenCourse={(id) =>
          setRoute({ name: "courseDetail", id, from: assessmentFrom === "me" ? "me" : "today" })
        }
      />
    );
  } else if (route.name === "quiz") {
    sessionContent = (
      <QuizSession
        key={`${route.type}-${route.nonce}`}
        type={route.type}
        nonce={route.nonce}
        scope={route.scope}
        onExit={() =>
          route.from === "today" ? goTab("today") : returnToCourses("practice")
        }
        onAgain={() =>
          setRoute({
            name: "quiz",
            type: route.type,
            nonce: Date.now(),
            scope: route.scope,
            from: route.from,
          })
        }
        onOpenModule={(id) => openModule(id)}
      />
    );
  } else if (route.name === "practice") {
    const practiceRoute = route;
    sessionContent = (
      <PracticeSession
        key={`${practiceRoute.mode}-${practiceRoute.nonce}`}
        mode={practiceRoute.mode}
        scope={practiceRoute.scope}
        paused={detail !== null}
        onExit={() => {
          if (practiceRoute.from === "course" && practiceRoute.courseId) {
            setRoute({ name: "courseDetail", id: practiceRoute.courseId, from: practiceRoute.detailFrom });
          } else if (practiceRoute.from === "today") {
            goTab("today");
          } else {
            returnToCourses("practice");
          }
        }}
        onOpenWord={(id) => openWord(id)}
      />
    );
  } else if (route.name === "dueDay") {
    const dueDate = route.date;
    const dueCourseId = route.courseId;
    sessionContent = (
      <DueDaySession
        key={`${dueCourseId ?? "all"}-${dueDate}-${route.nonce}`}
        date={dueDate}
        courseId={dueCourseId}
        paused={detail !== null}
        exitLabel={route.from === "courses" ? "返回课程" : "返回今日"}
        onExit={() =>
          route.from === "courses" ? returnToCourses("shelf") : goTab("today")
        }
        onAgain={() =>
          setRoute({
            name: "dueDay",
            date: dueDate,
            courseId: dueCourseId,
            nonce: Date.now(),
            from: route.from,
          })
        }
        onOpenWord={(id) => openWord(id)}
        onOpenChunk={(id) => openChunk(id)}
        onOpenPattern={(id) => openPattern(id)}
      />
    );
  } else if (route.name === "phonemeChart") {
    const chartBack = route.back;
    sessionContent = (
      <PhonemeChart
        backLabel={
          chartBack?.kind === "modules"
            ? "返回拼读专栏"
            : chartBack?.from === "course"
              ? "返回拼读法"
              : "返回拼读法"
        }
        onBack={() =>
          chartBack?.kind === "modules"
            ? setRoute({ name: "modules", kind: chartBack.moduleKind })
            : setRoute({
                name: "reference",
                kind: chartBack?.referenceKind ?? "phonics",
                from: chartBack?.from ?? "knowledge",
                courseId: chartBack?.courseId,
                detailFrom: chartBack?.detailFrom,
              })
        }
      />
    );
  } else if (route.name === "reading") {
    const readingFrom = route.from;
    const readingCourseId = route.courseId;
    const readingDetailFrom = route.detailFrom;
    sessionContent = (
      <ReadingHome
        initialArticleId={route.articleId}
        backLabel={
          readingFrom === "today"
            ? "返回今日"
            : readingFrom === "courseDetail"
              ? "返回阅读课"
              : "返回课程"
        }
        onBack={() =>
          readingFrom === "today"
            ? goTab("today")
            : readingFrom === "courseDetail" && readingCourseId
              ? setRoute({
                  name: "courseDetail",
                  id: readingCourseId,
                  from: readingDetailFrom,
                })
              : returnToCourses(coursesSegment)
        }
        onOpenWord={(id) => openWord(id)}
      />
    );
  } else if (route.name === "reviewCenter") {
    sessionContent = (
      <div className="mx-auto w-full max-w-[760px] px-4 pb-16 sm:px-6 lg:px-8">
        <NavHeader
          title="错误日志与周复盘"
          backLabel={route.from === "me" ? "返回我的" : "返回今日"}
          onBack={() => goTab(route.from === "me" ? "me" : "today")}
        />
        <ReviewCenter
          hideTitle
          focus={route.focus}
          onOpenAnchor={(anchor) => {
            setRoute({
              name: "reference",
              kind: anchor.kind,
              anchor: anchor.anchor,
              from: "review",
            });
          }}
          onOpenItem={(kind, id) => {
            if (kind === "word") openWord(Number(id));
            else if (kind === "chunk") openChunk(id);
            else if (kind === "pattern") openPattern(id);
          }}
        />
      </div>
    );
  } else if (route.name === "modules") {
    sessionContent = (
      <ModulesHome
        key={route.kind}
        kind={route.kind}
        backLabel={route.courseId ? "返回课程详情" : "返回知识"}
        onBack={() =>
          route.courseId
            ? setRoute({
                name: "courseDetail",
                id: route.courseId,
                from: route.detailFrom,
              })
            : returnToCourses("knowledge")
        }
        onOpenLesson={(id) => openModule(id)}
        onOpenPhonemeChart={() =>
          setRoute({
            name: "phonemeChart",
            back: { kind: "modules", moduleKind: route.kind },
          })
        }
        onOpenSkillCourse={(name) => void openCourseByName(name)}
      />
    );
  } else if (route.name === "reference") {
    const referenceKind = route.kind;
    const referenceFrom = route.from;
    const referenceCourseId = route.courseId;
    const referenceDetailFrom = route.detailFrom;
    sessionContent = (
      <div className="pt-safe">
        <ReferenceView
          key={referenceKind}
          kind={referenceKind}
          anchor={route.anchor}
          backLabel={
            referenceFrom === "course"
              ? "返回课程详情"
              : referenceFrom === "review"
                ? "返回错误日志"
                : referenceFrom === "meReview"
                  ? "返回我的"
                  : "返回知识"
          }
          onBack={() =>
            referenceFrom === "course" && referenceCourseId
              ? setRoute({
                  name: "courseDetail",
                  id: referenceCourseId,
                  from: referenceDetailFrom,
                })
              : referenceFrom === "review"
                ? setRoute({ name: "reviewCenter", focus: "errors" })
                : referenceFrom === "meReview"
                  ? goTab("me")
                  : returnToCourses("knowledge")
          }
          onOpenCourseByName={(name) => void openCourseByName(name)}
          onStartPractice={(kind) =>
            setRoute({
              name: "referencePractice",
              kind,
              nonce: Date.now(),
              from: referenceFrom,
              courseId: referenceCourseId,
              detailFrom: referenceDetailFrom,
              anchor: route.anchor,
            })
          }
          onOpenModuleLesson={(_moduleKind, lessonId) =>
            setRoute({
              name: "moduleLesson",
              id: lessonId,
              fromReference: referenceKind,
              referenceFrom,
              courseId: referenceCourseId,
              detailFrom: referenceDetailFrom,
            })
          }
          onOpenPhonemeChart={() =>
            setRoute({
              name: "phonemeChart",
              back: {
                kind: "reference",
                referenceKind,
                from: referenceFrom,
                courseId: referenceCourseId,
                detailFrom: referenceDetailFrom,
              },
            })
          }
          onOpenWord={(id) => openWord(id)}
          onOpenChunk={(id) => openChunk(id)}
          onOpenPattern={(id) => openPattern(id)}
        />
      </div>
    );
  } else if (route.name === "referencePractice") {
    const practiceKind = route.kind;
    sessionContent = (
      <ReferenceSession
        key={route.nonce}
        kind={practiceKind}
        nonce={route.nonce}
        paused={detail !== null}
        onExit={() =>
          setRoute({
            name: "reference",
            kind: practiceKind === "confusable" ? "wordform" : practiceKind,
            anchor:
              practiceKind === "confusable" ? "confusable" : route.anchor,
            from: route.from ?? "knowledge",
            courseId: route.courseId,
            detailFrom: route.detailFrom,
          })
        }
        onAgain={() =>
          setRoute({
            name: "referencePractice",
            kind: practiceKind,
            nonce: Date.now(),
            from: route.from,
            courseId: route.courseId,
            detailFrom: route.detailFrom,
            anchor: route.anchor,
          })
        }
      />
    );
  } else if (route.name === "courseDetail") {
    const courseId = route.id;
    const detailFrom = route.from;
    sessionContent = (
      <div className="pt-safe">
        <CourseDetailView
          key={courseId}
          courseId={courseId}
          backLabel={
            detailFrom === "today"
              ? "返回今日"
              : detailFrom === "me"
                ? "返回我的"
                : detailFrom === "knowledge"
                  ? "返回知识"
                  : "返回课程"
          }
          onBack={() =>
            detailFrom === "knowledge"
              ? returnToCourses("knowledge")
              : goTab(
                  detailFrom === "today"
                    ? "today"
                    : detailFrom === "me"
                      ? "me"
                      : "courses",
                )
          }
          onStart={(id) =>
            setRoute({
              name: "courseStudy",
              id,
              nonce: Date.now(),
              from: "courseDetail",
              detailFrom,
            })
          }
          onOpenWord={(id) => openWord(id)}
          onOpenChunk={(id) => openChunk(id)}
          onOpenPattern={(id) => openPattern(id)}
          onQuizScope={(scope) => {
            setPracticeScope(scope);
            setCoursesSegment("practice");
            goTab("courses");
          }}
          onOpenPractice={(mode, scope) =>
            setRoute({
              name: "practice",
              mode,
              nonce: Date.now(),
              scope,
              from: "course",
              courseId,
              detailFrom,
            })
          }
          onOpenReading={(articleId) =>
            setRoute({
              name: "reading",
              from: "courseDetail",
              articleId,
              courseId,
              detailFrom,
            })
          }
          onOpenReference={(kind) =>
            setRoute({
              name: "reference",
              kind,
              from: "course",
              courseId,
              detailFrom,
            })
          }
          onOpenModules={(kind) =>
            setRoute({ name: "modules", kind, courseId, detailFrom })
          }
          onImportAppend={(courseId, name) =>
            setRoute({
              name: "courseImport",
              appendTo: { courseId, name },
              detailFrom,
            })
          }
        />
      </div>
    );
  } else if (route.name === "courseImport") {
    sessionContent = (
      <div className="pt-safe">
        <CourseImportWizard
          appendTo={route.appendTo}
          initialMode={route.mode ?? "material"}
          backLabel={
            route.appendTo
              ? "返回课程详情"
              : route.from === "today"
                ? "返回今日"
                : "返回课程"
          }
          onBack={() =>
            route.appendTo
              ? setRoute({
                  name: "courseDetail",
                  id: route.appendTo.courseId,
                  from: route.detailFrom,
                })
              : route.from === "today"
                ? goTab("today")
                : returnToCourses("shelf")
          }
          onDone={(id) =>
            setRoute({
              name: "courseDetail",
              id,
              from: route.appendTo
                ? route.detailFrom
                : route.from === "today"
                  ? "today"
                  : "courses",
            })
          }
          onStart={(id) =>
            setRoute({
              name: "courseStudy",
              id,
              nonce: Date.now(),
              from: "courseDetail",
              detailFrom: route.appendTo
                ? route.detailFrom
                : route.from === "today"
                  ? "today"
                  : "courses",
            })
          }
        />
      </div>
    );
  } else if (route.name === "baseCourse") {
    sessionContent = (
      <div className="pt-safe">
        <BaseCourseWizard
          backLabel={route.from === "today" ? "返回今日" : "返回课程"}
          onBack={() =>
            route.from === "today" ? goTab("today") : returnToCourses("shelf")
          }
          onDone={(id) =>
            setRoute({
              name: "courseDetail",
              id,
              from: route.from === "today" ? "today" : "courses",
            })
          }
          onStart={(id) =>
            setRoute({
              name: "courseStudy",
              id,
              nonce: Date.now(),
              from: "courseDetail",
              detailFrom: route.from === "today" ? "today" : "courses",
            })
          }
        />
      </div>
    );
  } else if (route.name === "courseStudy") {
    const courseId = route.id;
    const studyFrom = route.from;
    sessionContent = (
      <CourseStudy
        key={`${courseId}-${route.nonce}`}
        courseId={courseId}
        nonce={route.nonce}
        paused={detail !== null}
        exitLabel={
          studyFrom === "today"
            ? "返回今日"
            : studyFrom === "courses"
              ? "返回课程"
              : "返回课程详情"
        }
        onExit={() =>
          studyFrom === "today"
            ? goTab("today")
            : studyFrom === "courses"
              ? returnToCourses("shelf")
              : setRoute({ name: "courseDetail", id: courseId, from: route.detailFrom })
        }
        onAgain={() =>
          setRoute({
            name: "courseStudy",
            id: courseId,
            nonce: Date.now(),
            from: studyFrom,
            detailFrom: route.detailFrom,
          })
        }
        onOpenWord={(id) => openWord(id)}
        onOpenChunk={(id) => openChunk(id)}
        onOpenPattern={(id) => openPattern(id)}
      />
    );
  } else if (route.name === "moduleLesson") {
    const moduleId = route.id;
    const fromReference = route.fromReference;
    sessionContent = (
      <ModuleLessonView
        key={moduleId}
        moduleId={moduleId}
        onBack={() =>
          fromReference
            ? setRoute({
                name: "reference",
                kind: fromReference,
                from: route.referenceFrom ?? "knowledge",
                courseId: route.courseId,
                detailFrom: route.detailFrom,
              })
            : setRoute({
                name: "modules",
                kind: moduleId.startsWith("grammar") ? "grammar" : "phonics",
              })
        }
        onOpenLesson={(id) =>
          setRoute({
            name: "moduleLesson",
            id,
            fromReference,
            referenceFrom: route.referenceFrom,
            courseId: route.courseId,
            detailFrom: route.detailFrom,
          })
        }
        onOpenWord={(id) => openWord(id)}
        onOpenPattern={(id) => openPattern(id)}
      />
    );
  }


  const detailContent = detail ? (
    detail.kind === "word" ? (
      <WordDetail
        key={`word-${detail.id}`}
        wordId={detail.id}
        onBack={backFromDetail}
        onOpenWord={(id) => openWord(id, detail.fromLibrary)}
        onOpenChunk={(id) => openChunk(id, detail.fromLibrary)}
        onOpenPattern={(id) => openPattern(id, detail.fromLibrary)}
        onOpenMorphLabel={(id) => openMorphLabel(id, detail.fromLibrary)}
      />
    ) : detail.kind === "chunk" ? (
      <ChunkDetail
        key={`chunk-${detail.id}`}
        chunkId={detail.id}
        onBack={backFromDetail}
        onOpenChunk={(id) => openChunk(id, detail.fromLibrary)}
        onOpenWord={(id) => openWord(id, detail.fromLibrary)}
        onOpenPattern={(id) => openPattern(id, detail.fromLibrary)}
      />
    ) : detail.kind === "morphLabel" ? (
      <MorphologyLabelDetail
        key={`morph-${detail.id}`}
        labelId={detail.id}
        backLabel="返回单词详情"
        onBack={backFromDetail}
        onOpenWord={(id) => openWord(id, detail.fromLibrary)}
      />
    ) : detail.kind === "reference" ? (
      <ReferenceView
        key={`ref-${detail.refKind}-${detail.term}`}
        kind={detail.refKind}
        anchor={detail.term ? `term:${detail.term}` : null}
        backLabel="返回详情"
        onBack={backFromDetail}
        onOpenCourseByName={(name) => { setDetailStack([]); void openCourseByName(name); }}
        onStartPractice={(kind) => {
          setDetailStack([]);
          setRoute({ name: "referencePractice", kind, nonce: Date.now(), from: "knowledge" });
        }}
        onOpenModuleLesson={(_moduleKind, lessonId) => openModule(lessonId)}
        onOpenPhonemeChart={() => {
          setDetailStack([]);
          setRoute({ name: "phonemeChart", back: { kind: "reference", referenceKind: detail.refKind, from: "knowledge" } });
        }}
        onOpenWord={(id) => openWord(id, detail.fromLibrary)}
        onOpenChunk={(id) => openChunk(id, detail.fromLibrary)}
        onOpenPattern={(id) => openPattern(id, detail.fromLibrary)}
      />
    ) : detail.kind === "module" ? (
      <ModuleLessonView
        key={`module-${detail.id}`}
        moduleId={detail.id}
        onBack={backFromDetail}
        onOpenLesson={(id) => openModule(id)}
        onOpenWord={(id) => openWord(id, detail.fromLibrary)}
        onOpenPattern={(id) => openPattern(id, detail.fromLibrary)}
      />
    ) : (
      <PatternDetail
        key={`pattern-${detail.id}`}
        patternId={detail.id}
        onBack={backFromDetail}
        onOpenWord={(id) => openWord(id, detail.fromLibrary)}
        onOpenChunk={(id) => openChunk(id, detail.fromLibrary)}
        onOpenPattern={(id) => openPattern(id, detail.fromLibrary)}
      />
    )
  ) : null;

  let tabContent: React.ReactNode;
  if (home.isPending) {
    tabContent = (
      <div className="px-4 pt-safe sm:px-6 lg:px-8">
        <Loading text="正在打开你的词库…" />
      </div>
    );
  } else if (home.error) {
    tabContent = (
      <div className="px-4 pt-safe sm:px-6 lg:px-8">
        <ErrorState message={home.error.message} onRetry={() => home.refetch()} />
      </div>
    );
  } else if (tab === "today") {
    tabContent = (
      <Today
        home={home.data}
        onOpenItem={(kind, id) => {
          if (kind === "word") openWord(Number(id));
          else if (kind === "chunk") openChunk(id);
          else openPattern(id);
        }}
        onOpenCourses={() => goTab("courses")}
        onImportCourse={() => setRoute({ name: "baseCourse", from: "today" })}
        onStartCourse={(id) =>
          setRoute({
            name: "courseStudy",
            id,
            nonce: Date.now(),
            from: "today",
          })
        }
        onOpenCourse={(id) =>
          setRoute({ name: "courseDetail", id, from: "today" })
        }
        onStartDueDay={(date, courseId) =>
          setRoute({ name: "dueDay", date, courseId, nonce: Date.now(), from: "today" })
        }
        onOpenPracticeArea={() => {
          setPracticeScope(null);
          setCoursesSegment("practice");
          setFocusPracticeNonce(Date.now());
          goTab("courses");
          setPracticeOrigin("today");
        }}
        onOpenReviewCenter={(focus) => setRoute({ name: "reviewCenter", focus, from: "today" })}
        onOpenArticle={(articleId) =>
          setRoute({ name: "reading", from: "today", articleId })
        }
        onOpenAssessment={(milestone) =>
          setRoute({ name: "assessment", milestone, from: "today" })
        }
      />
    );
  } else if (tab === "library") {
    tabContent = (
      <div className="pt-safe">
        <Library
          key={libraryPreset.nonce}
          initialKind={libraryPreset.kind}
          initialBook={libraryPreset.book}
          onOpenWord={(id) => openWord(id, true)}
          onOpenChunk={(id) => openChunk(id, true)}
          onOpenPattern={(id) => openPattern(id, true)}
          detail={detailInPane ? detailContent : undefined}
          selectedKey={detail && detail.kind !== "reference" ? `${detail.kind}-${detail.id}` : undefined}
        />
      </div>
    );
  } else if (tab === "courses") {
    tabContent = (
      <CourseShelf
        segment={coursesSegment}
        onSegmentChange={setCoursesSegment}
        practiceArea={
          <PracticeArea
            home={home.data}
            scopeOverride={practiceScope}
            onScopeChange={setPracticeScope}
            focusPracticeNonce={focusPracticeNonce}
            onFocusHandled={() => setFocusPracticeNonce(0)}
            onOpenQuiz={(type, scope) => {
              captureCoursesScroll();
              setRoute({
                name: "quiz",
                type,
                nonce: Date.now(),
                scope,
                from: practiceOrigin === "today" ? "today" : "courses",
              });
            }}
            onOpenPractice={(mode, scope) => {
              captureCoursesScroll();
              setRoute({
                name: "practice",
                mode,
                nonce: Date.now(),
                scope,
                from: practiceOrigin === "today" ? "today" : "courses",
              });
            }}
          />
        }
        knowledgeArea={
          <KnowledgeArea
            onOpenReference={(kind) => {
              captureCoursesScroll();
              setRoute({ name: "reference", kind, from: "knowledge" });
            }}
          />
        }
        diagnosticEntry={
          <DiagnosticEntry
            home={home.data}
            onOpenDiagnostic={() => {
              captureCoursesScroll();
              setRoute({ name: "diagnostic", from: "courses" });
            }}
            onOpenAssessment={() => {
              captureCoursesScroll();
              setRoute({ name: "assessment", from: "courses" });
            }}
          />
        }
        onOpenCourse={(id) => setRoute({ name: "courseDetail", id })}
        onStartCourse={(id) =>
          setRoute({
            name: "courseStudy",
            id,
            nonce: Date.now(),
            from: "courses",
          })
        }
        onImport={(mode) => setRoute({ name: "courseImport", mode, from: "courses" })}
        onCreateBase={() => setRoute({ name: "baseCourse", from: "courses" })}
      />
    );
  } else {
    tabContent = (
      <div className="pt-safe">
        <Me
          settings={home.data.settings}
          onOpenCourse={(id) =>
            setRoute({ name: "courseDetail", id, from: "me" })
          }
          onOpenItem={(kind, id) => {
            if (kind === "word") openWord(Number(id));
            else if (kind === "chunk") openChunk(id);
            else if (kind === "pattern") openPattern(id);
          }}
          onOpenAssessment={() => setRoute({ name: "assessment", from: "me" })}
          onOpenAnchor={(anchor) => {
            setRoute({
              name: "reference",
              kind: anchor.kind,
              anchor: anchor.anchor,
              from: "meReview",
            });
          }}
        />
      </div>
    );
  }

  // 今日角标与今日页同一口径：只数当前课程内的到期项。
  const navBadge = (t: Tab) =>
    t === "today" ? (currentCourse?.due ?? 0) : 0;
  const navLabel = (t: Tab, label: string) => {
    const badge = navBadge(t);
    return badge > 0 && currentCourse
      ? `${label}，当前课程 ${currentCourse.name} 有 ${badge} 项到期复习`
      : label;
  };
  const badgeChip = (t: Tab) => {
    const badge = navBadge(t);
    return badge > 0 ? (
      <span className="absolute -right-3 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--danger-fill)] px-1 text-[11px] font-bold leading-none text-white">
        {badge > 99 ? "99+" : badge}
      </span>
    ) : null;
  };

  const showTabBar = route.name === "tab" && !detail;
  return (
    <div className="min-h-dvh-safe bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {/* Tablet navigation rail (>=840px), replaces the bottom bar */}
      <nav
        aria-label="主导航"
        className="material fixed inset-y-0 left-0 z-20 hidden w-[92px] flex-col items-center gap-1.5 border-r border-[var(--border)] pb-safe pl-safe pt-safe md:flex"
      >
        <div className="flex flex-col items-center gap-1.5 pt-6">
          {TABS.map(({ tab: t, label, icon: Icon }) => (
            <button
              key={t}
              type="button"
              aria-pressed={tab === t && route.name === "tab"}
              aria-label={navLabel(t, label)}
              onClick={() => goTab(t)}
              className={`flex min-h-16 w-[72px] flex-col items-center justify-center gap-1 rounded-[16px] text-xs font-medium ${
                tab === t && route.name === "tab"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--dim)]"
              }`}
            >
              <span className="relative">
                <Icon size={26} strokeWidth={tab === t ? 2.2 : 1.8} />
                {badgeChip(t)}
              </span>
              {label}
            </button>
          ))}
        </div>
      </nav>
      <main className="mx-auto w-full sm:max-w-[640px] md:max-w-none md:pl-[92px] lg:max-w-[1292px]">
        {sessionContent ? (
          <>
            {/* Session stays mounted under a detail overlay so the
                current card, reveal state and typed sentence survive
                a trip into a linked detail and back. */}
            <div className={detail ? "hidden" : undefined}>{sessionContent}</div>
            {detail && (
              <div className="mx-auto w-full max-w-[760px] pt-safe">{detailContent}</div>
            )}
          </>
        ) : (
          <>
            <div className={detail && !detailInPane ? "hidden" : undefined}>
              {tabContent}
            </div>
            {detail && !detailInPane && (
              <div className="mx-auto w-full max-w-[760px]">{detailContent}</div>
            )}
          </>
        )}
      </main>
      {showTabBar && (
        <nav
          aria-label="主导航"
          className="material hairline-t fixed inset-x-0 bottom-0 z-10 pb-safe md:hidden"
        >
          <div className="mx-auto grid grid-cols-4 sm:max-w-[640px]">
            {TABS.map(({ tab: t, label, icon: Icon }) => (
              <button
                key={t}
                type="button"
                aria-pressed={tab === t}
                aria-label={navLabel(t, label)}
                onClick={() => goTab(t)}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 pb-1 pt-2 text-[11px] font-medium ${
                  tab === t ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                <span className="relative">
                  <Icon size={25} strokeWidth={tab === t ? 2.2 : 1.8} />
                  {badgeChip(t)}
                </span>
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}
      {phonemeCard && (
        <PhonemeCard
          key={`${phonemeCard.symbol}-${phonemeCard.also.join(",")}-${phonemeCard.accent ?? ""}`}
          symbol={phonemeCard.symbol}
          also={phonemeCard.also}
          initialAccent={phonemeCard.accent}
          onClose={() => setPhonemeCard(null)}
          onOpenWord={(id) => {
            setPhonemeCard(null);
            openWord(id);
          }}
          onOpenLesson={(id) => {
            setPhonemeCard(null);
            openModule(id);
          }}
        />
      )}
    </div>
  );
}
