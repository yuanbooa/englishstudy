// 仪表盘批：完成日期双向推算 + 复习日历（今日页 30 天 / 我的统计 7 天
// 共用同一组件）+ 到期日清单与五步练习会话。
// 推算口径与服务端 summarizeRefs 一致：今天算第 1 天，
// 还需天数 = ceil(剩余未学 / 每日量)，预计学完日 = 今天 + 天数 - 1；
// 每日量为 0 不推算。反向选目标日期：每日量 = ceil(剩余 / 含今天的天数)。
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { FiveStepSession, fiveStepEntry, type FiveStepKind } from "./FiveStep";
import {
EmptyState,
ErrorState,
Loading,
NavHeader,
todayLocal,
tzOffsetMinutes,
} from "./shared";

export interface FinishEstimate {
  days: number;
  date: string; // YYYY-MM-DD
}

function shiftLocalDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function estimateFinish(
  remaining: number,
  daily: number,
  fromDate: string = todayLocal(),
): FinishEstimate | null {
  if (remaining <= 0) return { days: 0, date: fromDate };
  if (daily <= 0) return null;
  const days = Math.ceil(remaining / daily);
  return { days, date: shiftLocalDate(fromDate, days - 1) };
}

/** 目标日期反算每日量（含今天）；目标在过去按今天算。 */
export function dailyForTarget(
  remaining: number,
  targetDate: string,
  fromDate: string = todayLocal(),
): number {
  if (remaining <= 0) return 0;
  const diff = Math.round(
    (new Date(`${targetDate}T00:00:00`).getTime() -
      new Date(`${fromDate}T00:00:00`).getTime()) /
      86400000,
  );
  return Math.ceil(remaining / Math.max(1, diff + 1));
}

export function formatDateZh(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return thisYear
    ? `${d.getMonth() + 1} 月 ${d.getDate()} 日`
    : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function finishText(
  remaining: number,
  daily: number,
  fromDate: string = todayLocal(),
): string {
  if (remaining <= 0) return "已全部学完";
  if (daily <= 0) return "每日量为 0";
  const est = estimateFinish(remaining, daily, fromDate);
  if (!est) return "每日量为 0";
  return `${est.days} 天 · ${formatDateZh(est.date)}学完`;
}

/**
 * 每日量步进 + 完成推算 + 目标日期反算，三者即时同步。
 * 父组件负责保存（自动保存/防抖），这里只报新每日量。
 */
export function FinishPlanner({
  remaining,
  daily,
  minDaily = 0,
  maxDaily = 200,
  unitLabel = "条",
  onDailyChange,
}: {
  remaining: number;
  daily: number;
  minDaily?: number;
  maxDaily?: number;
  unitLabel?: string;
  onDailyChange: (daily: number) => void;
}) {
  const today = todayLocal();
  const est = estimateFinish(remaining, daily, today);
  const clamp = (v: number) => Math.min(maxDaily, Math.max(minDaily, v));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-[var(--dim)]">每日量</span>
        <span className="inline-flex items-center overflow-hidden rounded-[10px] bg-[var(--fill)]">
          <button
            type="button"
            aria-label="每日量减少"
            disabled={daily <= minDaily}
            onClick={() => onDailyChange(clamp(daily - 1))}
            className="min-h-11 min-w-11 text-lg font-semibold text-[var(--accent)] disabled:opacity-30"
          >
            −
          </button>
          <span
            className="min-w-14 text-center text-[15px] font-semibold tabular-nums"
            aria-label={`当前每日量 ${daily} ${unitLabel}`}
          >
            {daily} {unitLabel}
          </span>
          <button
            type="button"
            aria-label="每日量增加"
            disabled={daily >= maxDaily}
            onClick={() => onDailyChange(clamp(daily + 1))}
            className="min-h-11 min-w-11 text-lg font-semibold text-[var(--accent)] disabled:opacity-30"
          >
            +
          </button>
        </span>
        <label className="inline-flex items-center gap-1.5 text-sm text-[var(--dim)]">
          目标日期
          <input
            type="date"
            aria-label="目标完成日期"
            min={today}
            value={remaining > 0 && est ? est.date : ""}
            disabled={remaining <= 0}
            onChange={(e) => {
              if (!e.target.value) return;
              onDailyChange(
                clamp(dailyForTarget(remaining, e.target.value, today)),
              );
            }}
            className="min-h-11 rounded-[10px] bg-[var(--fill)] px-2.5 py-2 text-[15px] text-[var(--text)] outline-none"
          />
        </label>
      </div>
      <p className="mt-1.5 text-sm font-medium text-[var(--accent)]" role="status">
        {remaining > 0
          ? `剩余 ${remaining.toLocaleString()} ${unitLabel} · ${finishText(remaining, daily, today)}`
          : "已全部学完"}
      </p>
    </div>
  );
}

export interface ForecastDay {
  date: string;
  due: number;
  words?: number;
  chunks?: number;
  patterns?: number;
  custom?: number;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** 复习日历条：横滑看未来到期；可点选某天（今日页），或只读（统计）。 */
export function ReviewCalendar({
  days,
  selectedDate,
  onSelect,
  compact = false,
}: {
  days: ForecastDay[];
  selectedDate?: string | null;
  onSelect?: (date: string | null) => void;
  /** 今日页手机首屏紧凑档：日期按钮略矮，整卡落在底栏上方。 */
  compact?: boolean;
}) {
  const today = todayLocal();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showHint, setShowHint] = useState(false);
  const updateHint = () => {
    const el = scrollRef.current;
    if (!el) return;
    setShowHint(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  };
  useEffect(() => {
    updateHint();
    window.addEventListener("resize", updateHint);
    return () => window.removeEventListener("resize", updateHint);
  }, [days.length]);
  return (
    <div className="relative">
    <div
      ref={scrollRef}
      onScroll={updateHint}
      className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
      role={onSelect ? "group" : undefined}
      aria-label={`未来 ${days.length} 天到期预测，今天含逾期，可横向滑动`}
    >
      {days.map((d) => {
        const date = new Date(`${d.date}T00:00:00`);
        const isToday = d.date === today;
        const selected = selectedDate === d.date;
        const label = `${isToday ? "今天（含逾期）" : formatDateZh(d.date)}到期 ${d.due} 项${d.words !== undefined ? `，单词 ${d.words}、词块 ${d.chunks ?? 0}、句型 ${d.patterns ?? 0}${d.custom ? `、自定义 ${d.custom}` : ""}` : ""}`;
        const inner = (
          <>
            <span className="block text-[12px] leading-tight">
              {isToday ? "今天" : `周${WEEKDAYS[date.getDay()]}`}
            </span>
            <span className="block text-[13px] font-semibold leading-tight">
              {date.getDate()}
            </span>
            <span
              className={`mt-0.5 block text-[15px] font-bold leading-tight tabular-nums ${
                d.due > 0
                  ? isToday
                    ? "text-[var(--danger)]"
                    : "text-[var(--amber)]"
                  : "opacity-40"
              }`}
            >
              {d.due}
            </span>
          </>
        );
        const cls = `min-w-[52px] shrink-0 rounded-[14px] px-2 ${compact ? "py-1.5" : "py-2"} text-center ${
          selected
            ? "bg-[var(--accent)] text-[var(--on-accent)] [&_*]:!text-[var(--on-accent)]"
            : "bg-[var(--fill)]"
        }`;
        return onSelect ? (
          <button
            key={d.date}
            type="button"
            aria-label={label}
            aria-pressed={selected}
            onClick={() => onSelect(selected ? null : d.date)}
            className={cls}
          >
            {inner}
          </button>
        ) : (
          <div key={d.date} className={cls} aria-label={label}>
            {inner}
          </div>
        );
      })}
    </div>
    {showHint && (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-end bg-gradient-to-l from-[var(--surface)] via-[var(--surface)]/70 to-transparent pr-0.5"
      >
        <ChevronRight size={16} className="text-[var(--dim)]" />
      </div>
    )}
    </div>
  );
}

/** 点某天展开的到期清单（分组、可点详情、一键复习/提前练习）。 */
export function DueDayPanel({
  date,
  courseId,
  onOpenItem,
  onStart,
}: {
  date: string;
  /** 传了就只看该课程内的到期项（今日页口径随当前课程）。 */
  courseId?: string;
  onOpenItem: (
    kind: "word" | "chunk" | "pattern" | "custom",
    itemId: string,
  ) => void;
  onStart: (date: string) => void;
}) {
  const today = todayLocal();
  const data = useQuery({
    queryKey: ["due-day", date, today, courseId ?? "all"],
    queryFn: () =>
      api.getDueDay({
        date,
        ...(courseId ? { courseId } : {}),
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  if (data.isPending) return <Loading />;
  if (data.error) {
    return <ErrorState message={data.error.message} onRetry={() => data.refetch()} />;
  }
  const { counts, items, truncated, isToday, queueCount, batchCount, remainingAfterBatch } = data.data;
  if (counts.total === 0) {
    return (
      <p className="py-2 text-sm text-[var(--dim)]">
        {isToday ? "今天" : formatDateZh(date)}没有到期项。
      </p>
    );
  }
  const groups: {
    kind: "word" | "chunk" | "pattern" | "custom";
    label: string;
    count: number;
  }[] = [
    { kind: "word", label: "单词", count: counts.words },
    { kind: "chunk", label: "词块", count: counts.chunks },
    { kind: "pattern", label: "句型", count: counts.patterns },
    { kind: "custom", label: "自定义", count: counts.custom },
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium">
          {isToday ? "今天" : formatDateZh(date)}到期 {counts.total} 项
          {batchCount > 1 && (
            <span className="text-[var(--dim)]"> · 本组 {queueCount}，分 {batchCount} 组</span>
          )}
        </p>
        <button
          type="button"
          onClick={() => onStart(date)}
          aria-label={
            isToday
              ? `开始复习本组 ${queueCount} 项${batchCount > 1 ? `，共 ${counts.total} 项分 ${batchCount} 组，余 ${remainingAfterBatch} 项下一组` : ""}`
              : `提前练习 ${formatDateZh(date)} 到期组，本组 ${queueCount} 项${batchCount > 1 ? `，共 ${counts.total} 项分 ${batchCount} 组` : ""}`
          }
          className="inline-flex min-h-11 items-center gap-1.5 rounded-[12px] bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]"
        >
          <Play size={15} /> {isToday ? "开始复习" : "提前练习"}{batchCount > 1 ? ` 本组 ${queueCount}` : ""}
        </button>
      </div>
      {!isToday && (
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
          提前练习不改变复习日期 · 不算正式抽查（忘了/模糊仍会提前抽查）
        </p>
      )}
      <div className="mt-2 max-h-[320px] overflow-y-auto">
        {groups
          .filter((g) => g.count > 0)
          .map((g) => (
            <div key={g.kind} className="mt-2 first:mt-0">
              <p className="text-[13px] font-semibold text-[var(--dim)]">
                {g.label} {g.count}
              </p>
              <ul className="divide-y-[0.5px] divide-[var(--border)]">
                {items
                  .filter((item) => item.kind === g.kind)
                  .map((item) => (
                    <li key={`${item.kind}-${item.itemId}`}>
                      <button
                        type="button"
                        disabled={g.kind === "custom"}
                        onClick={() => onOpenItem(g.kind, item.itemId)}
                        aria-label={
                          g.kind === "custom"
                            ? `${g.label} ${item.title}`
                            : `查看${g.label} ${item.title}`
                        }
                        className="flex min-h-11 w-full items-center gap-2 py-2 text-left"
                      >
                        <span className="headword min-w-0 shrink font-semibold">
                          {item.title}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                          {item.meaningsZh}
                        </span>
                        <span className="shrink-0 text-xs text-[var(--tertiary)]">
                          {item.cefr}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
      </div>
      {truncated && (
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          只显示前 120 项
        </p>
      )}
    </div>
  );
}

/** 到期日五步练习：今天正式复习，未来提前练习（同一评分通道）。 */
export function DueDaySession({
  date,
  courseId,
  paused = false,
  onExit,
  exitLabel = "退出复习",
  onAgain,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  date: string;
  courseId?: string;
  paused?: boolean;
  onExit: () => void;
  exitLabel?: string;
  onAgain: () => void;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const today = todayLocal();
  const isToday = date <= today;
  const queue = useQuery({
    queryKey: ["due-day-queue", date, today, courseId ?? "all"],
    queryFn: () =>
      api.getDueDay({
        date,
        ...(courseId ? { courseId } : {}),
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    staleTime: Infinity,
  });
  const wrap = "mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[980px] lg:px-8";
  if (queue.error) {
    return (
      <div className={wrap}>
        <NavHeader title="到期复习" backLabel={exitLabel} onBack={onExit} />
        <ErrorState message={queue.error.message} onRetry={() => queue.refetch()} />
      </div>
    );
  }
  return (
    <FiveStepSession
      sessionKey={`five-dueday-${courseId ?? "all"}-${date}-v2`}
      title={isToday ? "今日到期复习" : `${formatDateZh(date)}到期 · 提前练习`}
      backLabel={exitLabel}
      paused={paused}
      initialEntries={
        queue.data
          ? queue.data.queue.map((item) =>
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
                skillChain: (item as { skillChain?: string | null }).skillChain ?? null,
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
          title="这一组到期项已经清完了"
          hint=""
          action={
            <button
              type="button"
              onClick={onExit}
              className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
            >
              回到今日
            </button>
          }
        />
      }
      doneTitle="这一组到期项练完了"
      doneHint=""
      againLabel="再来一组"
      onExit={onExit}
      onAgain={onAgain}
      onOpenWord={onOpenWord}
      onOpenChunk={onOpenChunk}
      onOpenPattern={onOpenPattern}
      onGrade={(entry, grade, sentence, responseMs, depth, extra) =>
        api.gradeItem({
          kind: entry.item.kind,
          id: entry.item.id,
          grade,
          mode: "review",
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

