import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronLeft, Volume2 } from "lucide-react";
import {
useCallback,
useEffect,
useRef,
useState,
type ReactNode,
} from "react";
import { api, type ApiResponse } from "./api";
import { speak } from "./speech";
import { TOPIC_LABELS as TOPIC_LABELS_ZH } from "../../server/src/item-types";
export {
  ACCENT_META,
  PronunciationRow,
  SENTENCE_SPEAK_RATE,
  SpeakButton,
  SpeakButtons,
  WORD_SPEAK_RATE,
  getPhonemeAudioPack,
  getVoiceInfo,
  getWordAudioPack,
  registerPhonemeAudioPack,
  registerWordAudioPack,
  setPhonicsEnabled,
  setPrimaryAccent,
  speak,
  speakPhoneme,
  speakQueue,
  speakSentence,
  speakSequence,
  speakWord,
  speechSupported,
  stopSpeaking,
  usePhonemeAudioPack,
  usePhonicsEnabled,
  usePrimaryAccent,
  useVoiceInfo,
  useWordAudioPack,
  type Accent,
  type PhonemeAudioPack,
  type SpeakKind,
  type SpeechPart,
  type VoiceInfo,
  type WordAudioPack,
} from "./speech";

export type Home = ApiResponse<typeof api, "getHome">;
export type Settings = Home["settings"];
// 详情形状从详情动作派生（旧队列动作已下线）。
export type Word = ApiResponse<typeof api, "getWord">["word"];
export type Chunk = ApiResponse<typeof api, "getChunk">["chunk"];
export type SentencePattern = ApiResponse<typeof api, "getPattern">["pattern"];
export type Progress = NonNullable<ApiResponse<typeof api, "getWord">["progress"]>;
export type QuizQuestion = ApiResponse<typeof api, "getQuiz">["questions"][number];
export type Stats = ApiResponse<typeof api, "getStats">;
export type Grade = "again" | "hard" | "good" | "easy";

export function tzOffsetMinutes(): number {
  return new Date().getTimezoneOffset();
}

export function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Daily load estimate for the five-step loop. Depth is behaviour now:
 * D1 学+选 ≈1.0 min, D2 学+读+选+拼 ≈2.2, D3 五步+造句 ≈3.4; auto uses
 * the D2-weighted average. Turning the read step off subtracts its time.
 * Chunk/pattern simplified loops keep their own coefficients; due review
 * uses the same depth scale at a slightly faster recall pace.
 */
export const LOAD_MINUTES = {
  depth: { D1: 1.0, D2: 2.2, D3: 3.4, auto: 2.2 },
  reviewDepth: { D1: 0.7, D2: 1.5, D3: 2.4, auto: 1.5 },
  chunk: 1.5,
  pattern: 2,
  readStep: 0.35,
};
export type LearningIntensity = "auto" | "D1" | "D2" | "D3";

export interface CourseLoadCourse {
  id: string;
  name?: string;
  dailyAmount: number;
  active: boolean;
  archived: boolean;
  total: number;
  kinds: { word: number; chunk: number; pattern: number; custom: number };
  courseType?: string;
  courseRole?: string;
  loadCoefficient?: number;
}

/** 课程类型中文名（材料五型 + 词表两型，旧七型兼容）。 */
export const COURSE_TYPE_LABELS: Record<string, string> = {
  vocabulary: "词汇",
  chunk: "词块",
  sentence: "句子",
  passage: "短文",
  dialogue: "情景对话",
  mixed: "混合",
  skill: "技能",
};

/**
 * 负荷估算只认课程口径（设置真值归一后全局每日量不再是真值）：
 * 当前课今日新词 + 其他在学课程每日量 + 本课到期复习。
 * 每条分钟数按课程条目构成加权（词/自定义走深度系数、词块 1.5、
 * 句型 2.0），到期复习走复习系数。今日页与「我的」共用本函数，
 * 两处数字一致；只用于提醒超载，不自动改任何设置。
 */
export function courseLoadEstimate(
  settings: {
    dailyMinutes: number;
    learningIntensity?: string;
    readStepEnabled?: boolean;
  },
  args: {
    currentId: string | null;
    /** 当前课今日新词（与课程队列同一取法）；未知时传每日量。 */
    currentTodayNew: number;
    /** 本课到期数。 */
    due: number;
    courses: CourseLoadCourse[];
  },
) {
  const intensity = (
    ["auto", "D1", "D2", "D3"].includes(settings.learningIntensity ?? "")
      ? settings.learningIntensity
      : "auto"
  ) as LearningIntensity;
  const readOff = settings.readStepEnabled === false && intensity !== "D1";
  const newWordPerItem = Math.max(
    0.6,
    LOAD_MINUTES.depth[intensity] - (readOff ? LOAD_MINUTES.readStep : 0),
  );
  const reviewPerItem = Math.max(
    0.5,
    LOAD_MINUTES.reviewDepth[intensity] -
      (readOff ? LOAD_MINUTES.readStep * 0.8 : 0),
  );
  const perItem = (course: CourseLoadCourse | undefined): number => {
    if (!course || course.total <= 0) return newWordPerItem;
    const k = course.kinds;
    const base =
      ((k.word + k.custom) * newWordPerItem +
        k.chunk * LOAD_MINUTES.chunk +
        k.pattern * LOAD_MINUTES.pattern) /
      course.total;
    // 类型系数：句子 2 / 短文 6 / 对话 4 / 混合 2（词块已按 kinds
    // 加权，不重复乘；词汇/技能系数 1）。
    const coef =
      course.courseType === "chunk" || course.courseType === "vocabulary" ||
      course.courseType === "skill"
        ? 1
        : (course.loadCoefficient ?? 1);
    return base * coef;
  };
  const current = args.courses.find((c) => c.id === args.currentId);
  const otherActive = args.courses.filter(
    (c) => c.active && !c.archived && c.id !== args.currentId && c.courseRole !== "training" && c.courseRole !== "guide",
  );
  const currentMinutes = args.currentTodayNew * perItem(current);
  const otherDaily = otherActive.reduce((sum, c) => sum + c.dailyAmount, 0);
  const otherMinutes = otherActive.reduce(
    (sum, c) => sum + c.dailyAmount * perItem(c),
    0,
  );
  const reviewMinutes = args.due * reviewPerItem;
  const estimatedMinutes = Math.round(
    currentMinutes + otherMinutes + reviewMinutes,
  );
  // 在学合计含当前课（今日主课）：当前课即使被移出在学也占今日负荷。
  const activeDailyTotal =
    (current && !current.archived ? current.dailyAmount : 0) + otherDaily;
  const rawSuggested = Math.floor(
    (settings.dailyMinutes - otherMinutes - reviewMinutes) / perItem(current),
  );
  const suggestedCurrentDaily = Math.max(1, rawSuggested);
  // 其他在学+到期本身已超预算时，调低当前课也对不齐：此时一键
  // 对齐改为移出其他在学（进度保留），入口不再消失。
  const alignable = rawSuggested >= 1;
  // 超载拆分：本课 + 每门其他在学课各占多少，警告逐门列明。
  const breakdown = [
    ...(current && !current.archived
      ? [{
          id: current.id,
          name: current.name ?? "本课",
          daily: args.currentTodayNew,
          minutes: Math.round(currentMinutes),
          isCurrent: true,
        }]
      : []),
    ...otherActive.map((c) => ({
      id: c.id,
      name: c.name ?? c.id,
      daily: c.dailyAmount,
      minutes: Math.round(c.dailyAmount * perItem(c)),
      isCurrent: false,
    })),
  ];
  return {
    breakdown,
    estimatedMinutes,
    currentMinutes: Math.round(currentMinutes),
    otherMinutes: Math.round(otherMinutes),
    reviewMinutes: Math.round(reviewMinutes),
    otherDaily,
    otherActiveCount: otherActive.length,
    activeDailyTotal,
    suggestedCurrentDaily,
    alignable,
    overloaded: estimatedMinutes > settings.dailyMinutes * 1.15,
    intensity,
  };
}

/** 底部弹层单选：全应用替代原生下拉，选项行 + 对勾，点遮罩/选项关闭。 */
export function OptionSheet({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: { value: string; label: string; hint?: string }[];
  value: string;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="max-h-[75dvh] w-full max-w-[520px] overflow-y-auto rounded-t-[20px] bg-[var(--surface)] pb-safe sm:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="px-5 pb-1 pt-4 text-[15px] font-semibold">{title}</p>
        <ul className="pb-3">
          {options.map((option) => (
            <li key={option.value}>
              <button
                type="button"
                aria-pressed={option.value === value}
                aria-label={`${title}：${option.label}`}
                onClick={() => {
                  onPick(option.value);
                  onClose();
                }}
                className="flex min-h-12 w-full items-center gap-2 px-5 py-2.5 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px]">
                    {option.label}
                  </span>
                  {option.hint && (
                    <span className="block text-[13px] text-[var(--dim)]">
                      {option.hint}
                    </span>
                  )}
                </span>
                {option.value === value && (
                  <Check size={18} className="shrink-0 text-[var(--accent)]" />
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * 一行轻量选择按钮（标签 + 当前值 + 下拉箭头），点开 OptionSheet。
 * 全应用选择控件统一用它，不再出现原生灰框下拉。
 */
export function PickerButton({
  label,
  valueLabel,
  onClick,
  ariaLabel,
}: {
  label?: string;
  valueLabel: string;
  onClick: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={ariaLabel ?? (label ? `${label}：${valueLabel}` : valueLabel)}
      onClick={onClick}
      className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-left text-[15px]"
    >
      {label && <span className="shrink-0 text-[var(--dim)]">{label}</span>}
      <span className="min-w-0 flex-1 truncate font-medium">{valueLabel}</span>
      <ChevronDown size={15} className="shrink-0 text-[var(--dim)]" />
    </button>
  );
}

/**
 * Recall timer: accumulates only while the card is visible and not
 * covered by a detail overlay (`paused`). Backgrounding the app or
 * opening a linked detail never counts toward fast/slow; sentence
 * typing happens after `lock()` and is never counted.
 */
export function useRecallTimer(paused: boolean) {
  const accumulatedRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const lockedRef = useRef<number | null>(null);
  const [lockedMs, setLockedMs] = useState<number | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const running = useCallback(
    () =>
      lockedRef.current === null &&
      !pausedRef.current &&
      (typeof document === "undefined" || document.visibilityState === "visible"),
    [],
  );
  const settle = useCallback(() => {
    if (startedAtRef.current !== null) {
      accumulatedRef.current += Date.now() - startedAtRef.current;
      startedAtRef.current = null;
    }
  }, []);
  const resume = useCallback(() => {
    if (running() && startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
  }, [running]);

  useEffect(() => {
    if (paused) settle();
    else resume();
  }, [paused, settle, resume]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") resume();
      else settle();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [resume, settle]);

  const reset = useCallback(() => {
    accumulatedRef.current = 0;
    lockedRef.current = null;
    setLockedMs(null);
    startedAtRef.current = null;
    resume();
  }, [resume]);
  const lock = useCallback(() => {
    if (lockedRef.current !== null) return lockedRef.current;
    settle();
    lockedRef.current = Math.round(accumulatedRef.current);
    setLockedMs(lockedRef.current);
    return lockedRef.current;
  }, [settle]);
  return { lockedMs, reset, lock };
}

export const TOPIC_LABELS: Record<string, string> = TOPIC_LABELS_ZH;

export const STATUS_LABELS: Record<string, string> = {
  new: "未学",
  learning: "学习中",
  review: "复习中",
  mastered: "熟词·已确认",
  known: "熟词·已确认",
};

export const CONFIDENCE_LABELS: Record<string, string> = {
  low: "置信低 0–30%",
  midLow: "置信中低 40–60%",
  midHigh: "置信中高 70–85%",
  high: "置信高 90–100%",
};

export const CONFIDENCE_SHORT: Record<string, string> = {
  low: "置信低",
  midLow: "置信中低",
  midHigh: "置信中高",
  high: "置信高",
};

/**
 * The four bottom grades, left to right in one row, all two characters:
 * 忘了（粉）· 模糊（黄）· 记得（蓝）· 秒懂（绿）.
 * The same pastel colors fill the 生/熟 marks, so button and mark agree.
 */
export const QUADRANT_META: {
  grade: Grade;
  label: string;
  book: string;
  confidence: string;
  tileCls: string;
  markCls: string;
}[] = [
  {
    grade: "again",
    label: "忘了",
    book: "生词本",
    confidence: "low",
    tileCls: "quad-again",
    markCls: "mark-again",
  },
  {
    grade: "hard",
    label: "模糊",
    book: "生词本",
    confidence: "midLow",
    tileCls: "quad-hard",
    markCls: "mark-hard",
  },
  {
    grade: "good",
    label: "记得",
    book: "熟词本",
    confidence: "midHigh",
    tileCls: "quad-good",
    markCls: "mark-good",
  },
  {
    grade: "easy",
    label: "秒懂",
    book: "熟词本",
    confidence: "high",
    tileCls: "quad-easy",
    markCls: "mark-easy",
  },
];

/** Confidence tier -> the two-character grade that stamps it. */
export const GRADE_LABEL_BY_CONFIDENCE: Record<string, string> = {
  low: "忘了",
  midLow: "模糊",
  midHigh: "记得",
  high: "秒懂",
};

/** Stored confidence, or the same derivation the server uses for legacy rows. */
export function effectiveConfidence(
  familiarity?: string | null,
  confidence?: string | null,
  status?: string,
): string | null {
  if (confidence) return confidence;
  if (familiarity === "new") return status === "learning" ? "low" : "midLow";
  if (familiarity === "known")
    return status === "mastered" || status === "known" ? "high" : "midHigh";
  return null;
}

function dueShortLabel(dueAt?: string | null): string {
  if (!dueAt) return "";
  const d = new Date(dueAt);
  const days = Math.round((d.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  const date = `${d.getMonth() + 1}/${d.getDate()}`;
  return days <= 0 ? `${date} 已到期` : `${date} 抽查`;
}

/**
 * 生 / 熟 state marks (pure indicator, never a button). The marked side is
 * filled with its grade color — pink/yellow for 生词本 （忘了/模糊）,
 * blue/green for 熟词本 （记得/秒懂） — the other side stays pale;
 * unmarked items show both pale.
 */
export function FamiliarityMarks({
  familiarity,
  confidence,
  status,
  dueAt,
  legacySchedule = false,
  size = "md",
  caption = false,
}: {
  familiarity?: string | null;
  confidence?: string | null;
  status?: string;
  dueAt?: string | null;
  legacySchedule?: boolean;
  size?: "sm" | "md";
  caption?: boolean;
}) {
  const conf = effectiveConfidence(familiarity, confidence, status);
  const meta = QUADRANT_META.find((q) => q.confidence === conf);
  const box =
    size === "sm"
      ? "h-6 w-6 rounded-[8px] text-xs"
      : "h-8 w-8 rounded-[10px] text-[15px]";
  const pale =
    "bg-[var(--fill)] text-[var(--tertiary)]";
  const shengCls =
    familiarity === "new" && meta ? meta.markCls : pale;
  const shuCls =
    familiarity === "known" && meta ? meta.markCls : pale;
  const legacyNote = legacySchedule ? "，旧排期（新模型前的间隔，实际抽查日为准）" : "";
  const label = !familiarity
    ? dueAt
      ? `未标记生熟，${dueDateLabel(dueAt)}，到期仍进复习队列${legacyNote}`
      : "未标记生熟"
    : `${familiarity === "new" ? "生词本" : "熟词本"}${meta ? `，评为${meta.label}` : ""}，${conf ? CONFIDENCE_LABELS[conf] : ""}${dueAt ? `，${dueDateLabel(dueAt)}` : ""}${legacyNote}`;
  // Unmarked normally needs no caption, but an item removed from its
  // book keeps its scheduled check — that date must stay visible.
  const captionText = !familiarity
    ? dueAt
      ? `未标记 · ${legacySchedule ? "旧排期 · " : ""}${dueShortLabel(dueAt)}`
      : ""
    : [
        legacySchedule ? "旧排期" : "",
        conf ? CONFIDENCE_SHORT[conf] : "",
        dueShortLabel(dueAt),
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <span
      role="img"
      aria-label={label}
      className="inline-flex shrink-0 flex-col items-end"
    >
      <span className="inline-flex gap-1.5" aria-hidden="true">
        <span
          className={`flex items-center justify-center font-bold leading-none ${box} ${shengCls}`}
        >
          生
        </span>
        <span
          className={`flex items-center justify-center font-bold leading-none ${box} ${shuCls}`}
        >
          熟
        </span>
      </span>
      {caption && captionText && (
        <span className="mt-1 whitespace-nowrap text-[12px] leading-tight text-[var(--dim)]">
          {captionText}
        </span>
      )}
    </span>
  );
}

export function dueDateLabel(dueAt?: string | null): string {
  if (!dueAt) return "";
  const d = new Date(dueAt);
  const days = Math.round((d.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  const date = d.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
  return days <= 0 ? `${date}抽查（已到期）` : `${date}抽查（${days} 天后）`;
}

/**
 * List-row state: 生/熟 marks in grade colors + book, grade, confidence and
 * check date in text. Unmarked items render nothing here (cards show the
 * pale pair at the top right instead).
 */
export function BookBadge({
  familiarity,
  status,
  dueAt,
  confidence,
  legacySchedule = false,
}: {
  familiarity?: string | null;
  status?: string;
  dueAt?: string | null;
  confidence?: string | null;
  legacySchedule?: boolean;
}) {
  if (!familiarity) {
    if (!dueAt) return null;
    return (
      <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
        <FamiliarityMarks
          familiarity={null}
          dueAt={dueAt}
          legacySchedule={legacySchedule}
          size="sm"
        />
        <span className="text-xs font-medium leading-snug text-[var(--dim)]">
          未标记{legacySchedule ? " · 旧排期" : ""} · {dueDateLabel(dueAt)} · 到期仍进复习队列
        </span>
      </span>
    );
  }
  const conf = effectiveConfidence(familiarity, confidence, status);
  const confLabel = conf ? CONFIDENCE_LABELS[conf] : "";
  const due = dueDateLabel(dueAt);
  const suffix = [legacySchedule ? "旧排期" : "", confLabel, due]
    .filter(Boolean)
    .join(" · ");
  const gradeLabel = conf ? GRADE_LABEL_BY_CONFIDENCE[conf] : "";
  const bookLabel =
    familiarity === "new"
      ? `生词本${gradeLabel ? `·${gradeLabel}` : ""}`
      : `熟词本·${status === "mastered" || status === "known" ? "已确认" : "待确认"}${gradeLabel ? `·${gradeLabel}` : ""}`;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      <FamiliarityMarks
        familiarity={familiarity}
        confidence={confidence}
        status={status}
        dueAt={dueAt}
        legacySchedule={legacySchedule}
        size="sm"
      />
      <span className="text-xs font-medium leading-snug text-[var(--dim)]">
        {bookLabel}
        {suffix ? ` · ${suffix}` : ""}
      </span>
    </span>
  );
}

/** The learner's own saved sentence, echoed after reveal at a check. */
export function PreviousSentence({ sentence }: { sentence?: string | null }) {
  if (!sentence?.trim()) return null;
  return (
    <p className="headword mb-3 rounded-[16px] bg-[var(--accent-soft)] p-3.5 text-[15px] leading-relaxed">
      <span className="font-sans text-xs font-semibold text-[var(--accent)]">
        上次你的句子
      </span>
      <span className="mt-0.5 block">{sentence.trim()}</span>
    </p>
  );
}

export const DEPTH_LABELS: Record<string, string> = {
  D1: "D1 识别",
  D2: "D2 理解",
  D3: "D3 深学",
};

export function Badge({ children, tone }: { children: ReactNode; tone?: "accent" | "danger" | "amber" }) {
  const styles =
    tone === "danger"
      ? "bg-[var(--danger-soft)] text-[var(--danger)]"
      : tone === "amber"
        ? "bg-[var(--amber-soft)] text-[var(--amber)]"
        : tone === "accent"
          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
          : "bg-[var(--fill)] text-[var(--dim)]";
  return (
    <span className={`inline-flex max-w-full items-center whitespace-normal rounded-md px-1.5 py-0.5 text-left text-xs font-semibold leading-snug ${styles}`}>
      {children}
    </span>
  );
}

export function ActiveBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 rounded-md bg-[#ff9500] px-1.5 py-0.5 text-xs font-bold leading-snug text-white">
      主动
    </span>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-baseline justify-between px-0.5">
      <h2 className="text-xl font-bold tracking-tight">{children}</h2>
      {right}
    </div>
  );
}

function parseCollocations(raw: string): { en: string; zh: string }[] {
  return raw
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [en, zh] = part.split("｜");
      return { en: (en ?? part).trim(), zh: (zh ?? "").trim() };
    });
}

interface Sense {
  pos: string;
  text: string;
  definition: string;
}

/** meaningsZh / definitionEn are parallel "|"-separated, POS-prefixed. */
function parseSenses(word: Word): Sense[] {
  const defs = word.definitionEn.split("|").map((d) => d.trim());
  return word.meaningsZh
    .split("|")
    .map((part, i) => {
      const m = part.trim().match(/^([a-z]+\.?)\s+(.+)$/);
      return {
        pos: m ? (m[1] ?? "") : "",
        text: m ? (m[2] ?? part.trim()) : part.trim(),
        definition: defs[i] ?? "",
      };
    })
    .filter((sense) => sense.text);
}

/** Highlight the headword (and its common inflections) inside an example. */
export function Highlighted({ text, word }: { text: string; word: string }) {
  const base = word.toLowerCase();
  const variants = new Set([
    base,
    `${base}s`,
    `${base}es`,
    `${base}ed`,
    `${base}ing`,
    `${base}d`,
  ]);
  if (base.endsWith("e")) {
    variants.add(`${base.slice(0, -1)}ing`);
    variants.add(`${base.slice(0, -1)}ed`);
  }
  if (base.endsWith("y")) {
    variants.add(`${base.slice(0, -1)}ies`);
    variants.add(`${base.slice(0, -1)}ied`);
  }
  const pattern = new RegExp(
    `\\b(${[...variants].sort((a, b) => b.length - a.length).join("|")})\\b`,
    "gi",
  );
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, i) =>
        variants.has(part.toLowerCase()) ? (
          <strong key={i} className="font-bold text-[var(--danger-fill)] underline decoration-2 underline-offset-4">
            {part}
          </strong>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}


// ---------- 例句成分轻标注 + 交叉索引 chips（第 4 批） ----------
// 轻标注是启发式：找第一个谓语动词（助动词/系动词/常见动词及屈折），
// 之前为主语、动词短语为谓语、之后为宾语/表语；找不到谓语就不标，
// 不硬凑。开关存 settings.sentenceParseEnabled，默认关保持极简。

const AUX_VERBS = new Set(
  "am is are was were be been being have has had do does did will would shall should can could may might must".split(" "),
);
const LINK_VERBS = new Set(
  "am is are was were be been being seem seems seemed become becomes became get gets got feel feels felt look looks looked sound sounds sounded taste tastes tasted smell smells smelled stay stays stayed remain remains remained grow grows grew turn turns turned".split(" "),
);
const COMMON_VERBS = new Set(
  ("go goes went come comes came take takes took make makes made get gets got give gives gave see sees saw know knows knew think thinks thought want wants wanted use uses used find finds found tell tells told work works worked call calls called try tries tried ask asks asked need needs needed feel feels felt become becomes became leave leaves left put puts mean means meant keep keeps kept let lets begin begins began help helps helped talk talks talked turn turns turned start starts started show shows showed hear hears heard play plays played run runs ran move moves moved live lives lived bring brings brought happen happens happened write writes wrote sit sits sat stand stands stood lose loses lost pay pays paid meet meets met continue continues continued set sets learn learns learned change changes changed lead leads led understand understands understood watch watches watched follow follows followed stop stops stopped create creates created speak speaks spoke read reads allow allows allowed add adds added spend spends spent grow grows grew open opens opened walk walks walked win wins won teach teaches taught offer offers offered remember remembers remembered consider considers considered appear appears appeared buy buys bought wait waits waited serve serves served die dies died send sends sent build builds built stay stays stayed fall falls fell cut cuts reach reaches reached kill kills killed remain remains remained love loves loved like likes liked hope hopes hoped enjoy enjoys enjoyed finish finishes finished decide decides decided agree agrees agreed disagree disagrees disagreed depend depends depended belong belongs belonged arrive arrives arrived happen happens happened matter matters mattered exist exists existed improve improves improved develop develops developed provide provides provided include includes included contain contains contained support supports supported produce produces produced choose chooses chose explain explains explained suggest suggests suggested require requires required report reports reported receive receives received return returns returned pick picks picked carry carries carried break breaks broke catch catches caught draw draws drew eat eats ate drink drinks drank sleep sleeps slept drive drives drove forget forgets forgot forgive forgives forgave hide hides hid hold holds held hurt hurts lay lays laid lend lends lent rise rises rose shake shakes shook shine shines shone sing sings sang sink sinks sank steal steals stole swim swims swam throw throws threw wake wakes woke wear wears wore").split(" "),
);

function isVerbToken(raw: string): boolean {
  const t = raw.toLowerCase().replace(/[^a-z']/g, "");
  if (!t) return false;
  if (AUX_VERBS.has(t) || COMMON_VERBS.has(t)) return true;
  if (t.endsWith("n't")) return true;
  // 规则屈折：-ed / -ing 且词干像动词（长度与元音粗筛，避免名词误判过多）
  if (/^[a-z]{3,}ed$/.test(t) || /^[a-z]{3,}ing$/.test(t)) return true;
  return false;
}

export function ParsedSentence({ text }: { text: string }) {
  const tokens = text.match(/[A-Za-z]+(?:'[A-Za-z]+)?|[^A-Za-z]+/g) ?? [text];
  const wordIdx = tokens
    .map((t, i) => (/^[A-Za-z]/.test(t) ? i : -1))
    .filter((i) => i >= 0);
  // 谓语起点：第一个动词词（跳过句首 There/It 后的系动词也算谓语）
  let verbPos = -1;
  for (let k = 0; k < wordIdx.length; k += 1) {
    const tok = tokens[wordIdx[k] as number] as string;
    if (isVerbToken(tok)) {
      verbPos = k;
      break;
    }
  }
  if (verbPos <= 0) return <>{text}</>;
  // 谓语短语：连续助动词/not/副词 + 主动词，至多延伸 3 个词
  let verbEnd = verbPos;
  while (verbEnd + 1 < wordIdx.length && verbEnd - verbPos < 3) {
    const next = (tokens[wordIdx[verbEnd + 1] as number] as string).toLowerCase();
    const cur = (tokens[wordIdx[verbEnd] as number] as string).toLowerCase();
    if (
      AUX_VERBS.has(cur) &&
      (isVerbToken(next) || next === "not" || next.endsWith("ly"))
    ) {
      verbEnd += 1;
    } else break;
  }
  const verbStartTok = wordIdx[verbPos] as number;
  const verbEndTok = wordIdx[verbEnd] as number;
  const mainVerb = (tokens[verbEndTok] as string).toLowerCase();
  const objectLabel = LINK_VERBS.has(mainVerb) ? "表语" : "宾语";
  // 祈使句 Please + 动词：Please 不是主语，不标。
  const pleasePrefix =
    verbPos === 1 &&
    (tokens[wordIdx[0] as number] as string).toLowerCase() === "please";
  const subject = pleasePrefix
    ? ""
    : tokens.slice(0, verbStartTok).join("").trim();
  const predicate = tokens.slice(verbStartTok, verbEndTok + 1).join("").trim();
  const rest = tokens.slice(verbEndTok + 1).join("").trim();
  const span = (label: string, value: string, cls: string) =>
    value ? (
      <span className="mx-0.5 inline-block align-baseline">
        <span className={`border-b-2 pb-0.5 ${cls}`}>{value}</span>
        <span className="ml-0.5 align-super font-sans text-[10px] font-semibold text-[var(--dim)]">
          {label}
        </span>
      </span>
    ) : null;
  return (
    <span aria-label={text}>
      {pleasePrefix && <span>Please </span>}
      {span("主语", subject, "border-[#007aff]")}
      {span("谓语", predicate, "border-[#ff3b30]")}
      {span(objectLabel, rest, "border-[#34c759]")}
    </span>
  );
}

export function useSentenceParse(): {
  enabled: boolean;
  toggle: () => void;
  pending: boolean;
} {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const home = useQuery({
    queryKey: ["home", today],
    queryFn: () => api.getHome({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
    staleTime: 30_000,
  });
  const enabled = home.data?.settings.sentenceParseEnabled ?? false;
  const save = useMutation({
    mutationFn: (next: boolean) => api.updateSettings({ sentenceParseEnabled: next }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
  });
  return {
    enabled,
    pending: save.isPending,
    toggle: () => {
      if (!save.isPending) save.mutate(!enabled);
    },
  };
}

export function SentenceParseToggle() {
  const { enabled, toggle, pending } = useSentenceParse();
  return (
    <button
      type="button"
      aria-pressed={enabled}
      aria-label={enabled ? "关闭例句成分标注" : "打开例句成分标注（主语谓语宾语）"}
      disabled={pending}
      onClick={toggle}
      className={`min-h-9 rounded-full px-2.5 py-1 text-[13px] font-medium disabled:opacity-50 ${
        enabled ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--fill)] text-[var(--dim)]"
      }`}
    >
      成分
    </button>
  );
}

export interface RelatedChunkChip { id: string; chunk: string; meaningsZh: string; cefr: string }
export interface RelatedPatternChip { id: string; pattern: string; meaningsZh: string; cefr: string; group: string }

/** 交叉索引一行 chips：词块↔句型↔头词互跳，点开详情返回原处（详情栈）。 */
export function RelatedChips({
  chunks = [],
  patterns = [],
  headWords = [],
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  chunks?: RelatedChunkChip[];
  patterns?: RelatedPatternChip[];
  headWords?: { id: number; word: string; cefr: string }[];
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  if (chunks.length === 0 && patterns.length === 0 && headWords.length === 0) return null;
  const chipCls =
    "headword inline-flex min-h-10 max-w-full items-center gap-1 rounded-full bg-[var(--fill)] px-3 py-1.5 text-sm font-medium";
  return (
    <div className="mt-3" aria-label="相关条目">
      <p className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--dim)]">相关</p>
      <div className="flex flex-wrap gap-1.5">
        {headWords.map((h) => (
          <button
            key={`w-${h.id}`}
            type="button"
            disabled={!onOpenWord}
            onClick={() => onOpenWord?.(h.id)}
            aria-label={`查看头词 ${h.word}`}
            className={chipCls}
          >
            <span className="truncate">{h.word}</span>
            <span className="shrink-0 text-xs text-[var(--dim)]">{h.cefr}</span>
          </button>
        ))}
        {chunks.slice(0, 4).map((c) => (
          <button
            key={`c-${c.id}`}
            type="button"
            disabled={!onOpenChunk}
            onClick={() => onOpenChunk?.(c.id)}
            aria-label={`查看相关词块 ${c.chunk}，${c.meaningsZh}`}
            className={chipCls}
          >
            <span className="shrink-0 font-sans text-[11px] font-semibold text-[var(--accent)]">词块</span>
            <span className="truncate">{c.chunk}</span>
          </button>
        ))}
        {patterns.slice(0, 4).map((pat) => (
          <button
            key={`p-${pat.id}`}
            type="button"
            disabled={!onOpenPattern}
            onClick={() => onOpenPattern?.(pat.id)}
            aria-label={`查看相关${pat.group} ${pat.pattern}，${pat.meaningsZh}`}
            className={chipCls}
          >
            <span className="shrink-0 font-sans text-[11px] font-semibold text-[var(--amber)]">句型</span>
            <span className="truncate">{pat.pattern}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ExampleBlock({
  en,
  zh,
  word,
  senseNo,
  showZh,
  parse = false,
}: {
  en: string;
  zh: string;
  word?: string;
  senseNo?: number;
  showZh: boolean;
  parse?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="headword text-[16px] leading-[1.55] md:text-[17px]">
          {senseNo !== undefined && (
            <span className="mr-2 font-sans text-[13px] font-semibold text-[var(--tertiary)]">
              {senseNo + 1}
            </span>
          )}
          {parse ? <ParsedSentence text={en} /> : word ? <Highlighted text={en} word={word} /> : en}
        </p>
        {showZh && <p className="mt-1 text-[15px] leading-relaxed text-[var(--dim)]">{zh}</p>}
      </div>
      <button
        type="button"
        aria-label={`朗读例句：${en}`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
        onClick={() => speak(en)}
      >
        <Volume2 size={16} strokeWidth={2.2} />
      </button>
    </div>
  );
}

type WordTab = "collocations" | "family" | "synonyms" | "mnemonic" | "chunks";

/**
 * Word card body: numbered senses (POS tag + bold Chinese + italic English
 * definition), an example box (target word highlighted in red, translation
 * toggleable), then pill tabs （搭配 / 词族派生 / 近反义 / 方法助记 / 词块）
 * with the first tab open. Empty tabs never render. Depth is decided
 * automatically server-side and no longer changes the card layout.
 */
export function WordBody({
  word,
  hideExamples = false,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  word: Word;
  depth?: string;
  showAll?: boolean;
  hideExamples?: boolean;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const senses = parseSenses(word);
  const collocations = parseCollocations(word.collocations);
  const [showZh, setShowZh] = useState(true);
  const sentenceParse = useSentenceParse();
  const tabs: { key: WordTab; label: string }[] = [
    ...(collocations.length ? [{ key: "collocations" as const, label: "搭配" }] : []),
    ...(word.familyWords.length || word.wordFamily
      ? [{ key: "family" as const, label: "词族派生" }]
      : []),
    ...(word.synonyms || word.antonyms
      ? [{ key: "synonyms" as const, label: "近反义" }]
      : []),
    ...(word.methodNote || word.tipZh
      ? [{ key: "mnemonic" as const, label: "方法助记" }]
      : []),
    ...(word.relatedChunks.length || word.relatedPatterns.length
      ? [
          {
            key: "chunks" as const,
            label: `搭配/句型 ${word.relatedChunks.length + word.relatedPatterns.length}`,
          },
        ]
      : []),
  ];
  const [tab, setTab] = useState<WordTab | null>(tabs[0]?.key ?? null);
  useEffect(() => {
    setShowZh(true);
    setTab(tabs[0]?.key ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.id]);

  const tabContent = (key: WordTab) => {
    if (key === "collocations") {
      return (
        <ul className="divide-y-[0.5px] divide-[var(--border)]">
          {collocations.map((c, i) => (
            <li key={i} className="flex min-h-12 items-center gap-3 py-2.5">
              <p className="min-w-0 flex-1 text-[16px]">
                <span className="headword font-semibold">
                  <Highlighted text={c.en} word={word.word} />
                </span>
                {c.zh && <span className="ml-3 text-[15px] text-[var(--dim)]">{c.zh}</span>}
              </p>
              <button
                type="button"
                aria-label={`朗读搭配 ${c.en}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
                onClick={() => speak(c.en)}
              >
                <Volume2 size={16} strokeWidth={2.2} />
              </button>
            </li>
          ))}
        </ul>
      );
    }
    if (key === "family") {
      return (
        <div>
          <ul className="divide-y-[0.5px] divide-[var(--border)]">
            <li className="flex items-center gap-2 py-2">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
              <span className="headword text-[16px] font-bold">{word.word}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                {word.meaningsZh}
              </span>
              <Badge tone="accent">{word.cefr}</Badge>
            </li>
            {word.familyWords.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  disabled={!onOpenWord}
                  onClick={() => onOpenWord?.(f.id)}
                  aria-label={`查看派生词 ${f.word}`}
                  className="flex w-full items-center gap-2 py-2 text-left disabled:cursor-default"
                >
                  <span className="headword text-[16px] font-semibold">{f.word}</span>
                  {f.pos && <span className="text-sm text-[var(--dim)]">{f.pos}</span>}
                  <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                    {f.meaningsZh}
                  </span>
                  <Badge>{TOPIC_LABELS[f.topic] ?? f.topic}</Badge>
                  <Badge tone="accent">{f.cefr}</Badge>
                  <Badge>价值 {f.valueScore}</Badge>
                </button>
              </li>
            ))}
          </ul>
          {word.familyWords.length === 0 && word.wordFamily && (
            <p className="headword py-2 text-[15px]">{word.wordFamily}</p>
          )}
        </div>
      );
    }
    if (key === "synonyms") {
      const chips = (
        label: string,
        raw: string,
        resolved: { id: number; word: string; cefr: string }[],
      ) =>
        raw ? (
          <div className="py-1.5">
            <span className="mr-2 text-xs font-semibold text-[var(--dim)]">{label}</span>
            <span className="inline-flex flex-wrap gap-1.5 align-middle">
              {raw
                .split(/[,;]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((name) => {
                  const linked = resolved.find(
                    (r) => r.word.toLowerCase() === name.toLowerCase(),
                  );
                  return linked && onOpenWord ? (
                    <button
                      key={name}
                      type="button"
                      onClick={() => onOpenWord(linked.id)}
                      aria-label={`查看单词 ${name}`}
                      className="headword rounded-full bg-[var(--fill)] px-2.5 py-1 text-sm font-medium"
                    >
                      {name} <span className="text-xs text-[var(--dim)]">{linked.cefr}</span>
                    </button>
                  ) : (
                    <span
                      key={name}
                      className="headword rounded-full bg-[var(--fill)] px-2.5 py-1 text-sm"
                    >
                      {name}
                    </span>
                  );
                })}
            </span>
          </div>
        ) : null;
      return (
        <div>
          {chips("近义", word.synonyms, word.synonymsResolved)}
          {chips("反义", word.antonyms, word.antonymsResolved)}
        </div>
      );
    }
    if (key === "mnemonic") {
      return (
        <div className="mt-2 rounded-[16px] bg-[var(--accent-soft)] p-4">
          <p className="text-sm font-semibold text-[var(--accent)]">
            {word.methodPrimary}
            {word.methodSecondary && ` + ${word.methodSecondary}`}
          </p>
          {word.methodNote && (
            <p className="mt-1 text-[15px] leading-relaxed">{word.methodNote}</p>
          )}
          {word.tipZh && (
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{word.tipZh}</p>
          )}
        </div>
      );
    }
    const patternGroupSection = (group: string) => {
      const items = word.relatedPatterns.filter((pat) => pat.group === group);
      if (items.length === 0) return null;
      return (
        <>
          <p className="pt-2 text-xs font-semibold tracking-wide text-[var(--dim)]">
            相关{group}
          </p>
          <ul className="divide-y-[0.5px] divide-[var(--border)]">
            {items.map((pat) => (
              <li key={pat.id}>
                <button
                  type="button"
                  disabled={!onOpenPattern}
                  onClick={() => onOpenPattern?.(pat.id)}
                  aria-label={`查看${group} ${pat.pattern}`}
                  className="w-full py-2.5 text-left disabled:cursor-default"
                >
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="headword text-[16px] font-semibold">
                      <PatternText pattern={pat.pattern} />
                    </span>
                    <Badge tone="accent">{group}</Badge>
                    <Badge>{pat.subcategory || pat.category}</Badge>
                    <Badge>{pat.cefr}</Badge>
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--dim)]">{pat.meaningsZh}</p>
                </button>
              </li>
            ))}
          </ul>
        </>
      );
    };
    return (
      <div>
        {patternGroupSection("搭配句型")}
        {patternGroupSection("语法句型")}
        {word.relatedChunks.length > 0 && (
          <>
            <p className="pt-3 text-xs font-semibold tracking-wide text-[var(--dim)]">
              相关词块
            </p>
            <ul className="divide-y-[0.5px] divide-[var(--border)]">
              {word.relatedChunks.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    disabled={!onOpenChunk}
                    onClick={() => onOpenChunk?.(c.id)}
                    aria-label={`查看词块 ${c.chunk}`}
                    className="w-full py-2.5 text-left disabled:cursor-default"
                  >
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="headword text-[16px] font-semibold">{c.chunk}</span>
                      {c.chunkType && <Badge tone="accent">{c.chunkType}</Badge>}
                      <Badge>{c.category}</Badge>
                      <Badge>{c.cefr}</Badge>
                    </p>
                    {c.pattern !== c.chunk && (
                      <p className="headword mt-0.5 text-sm text-[var(--amber)]">
                        <PatternText pattern={c.pattern} />
                      </p>
                    )}
                    <p className="text-sm text-[var(--dim)]">{c.meaningsZh}</p>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  };

  return (
    <div>
      {/* Senses as an iOS grouped list: number, POS pill, hairline rows */}
      <div>
        {senses.map((sense, i) => (
          <div
            key={i}
            className={`flex items-start gap-3 py-3.5 ${i > 0 ? "hairline-t" : "pt-1"}`}
          >
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[13px] font-semibold text-[var(--dim)]"
            >
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                {sense.pos && (
                  <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[13px] font-semibold italic leading-snug text-[var(--accent)]">
                    {sense.pos}
                  </span>
                )}
                <span className="text-[17px] font-semibold leading-relaxed">{sense.text}</span>
              </p>
              {sense.definition && (
                <p className="headword mt-1 text-[15px] italic leading-relaxed text-[var(--dim)]">
                  {sense.definition}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      {word.rootFamily && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label={`词根 ${word.rootFamily.root} 词族`}>
          <span className="text-[13px] font-semibold text-[var(--dim)]">
            词根 <span className="headword text-[var(--accent)]">{word.rootFamily.root}</span>
            {" · "}{word.rootFamily.meaning}
          </span>
          {word.rootFamily.words.map((f) => (
            <button
              key={f.id}
              type="button"
              disabled={!onOpenWord}
              onClick={() => onOpenWord?.(f.id)}
              aria-label={`查看同根词 ${f.word}，${f.meaningsZh}`}
              className="headword min-h-10 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-sm font-medium text-[var(--accent)] disabled:opacity-60"
            >
              {f.word}
            </button>
          ))}
        </div>
      )}

      <RelatedChips
        chunks={word.relatedChunks}
        patterns={word.relatedPatterns}
        onOpenWord={onOpenWord}
        onOpenChunk={onOpenChunk}
        onOpenPattern={onOpenPattern}
      />

      {/* Example + detail tabs: stacked on phone, two columns on large
          tablet where the card is wide enough for both. */}
      <div className={hideExamples ? "" : "@3xl:grid @3xl:grid-cols-2 @3xl:items-start @3xl:gap-6"}>
      {!hideExamples && (
      <div className="mt-4 rounded-[16px] bg-[var(--surface-alt)] p-4 @3xl:mt-5">
        <div className="mb-2 flex min-h-9 items-center justify-between gap-3">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--dim)]">例句</p>
          <span className="ml-auto"><SentenceParseToggle /></span>
          <button
            type="button"
            aria-pressed={!showZh}
            aria-label={showZh ? "隐藏例句中文译文" : "显示例句中文译文"}
            onClick={() => setShowZh((v) => !v)}
            className="-mr-2 px-2 py-1.5 text-[15px] font-medium text-[var(--accent)]"
          >
            {showZh ? "隐藏译文" : "显示译文"}
          </button>
        </div>
        <div>
          <div className="py-2">
            <ExampleBlock
              en={word.example1En}
              zh={word.example1Zh}
              word={word.word}
              senseNo={0}
              showZh={showZh}
              parse={sentenceParse.enabled}
            />
          </div>
          {word.example2En && (
            <div className="hairline-t py-2">
              <ExampleBlock
                en={word.example2En}
                zh={word.example2Zh}
                word={word.word}
                senseNo={Math.min(1, senses.length - 1)}
                showZh={showZh}
                parse={sentenceParse.enabled}
              />
            </div>
          )}
        </div>
      </div>
      )}

      {tabs.length > 0 && (
        <div className="mt-5">
          <div
            className="flex flex-wrap gap-1 rounded-[14px] bg-[var(--fill)] p-1"
            role="tablist"
            aria-label="词条详情页签"
          >
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`min-h-11 flex-[1_1_28%] whitespace-nowrap rounded-[10px] px-3 py-1.5 text-[14px] ${
                  tab === t.key
                    ? "bg-[var(--segmented-selected)] font-semibold text-[var(--text)] shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "font-medium text-[var(--dim)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab && <div className="mt-1.5">{tabContent(tab)}</div>}
        </div>
      )}
      </div>
    </div>
  );
}

export function ChunkBody({
  chunk,
  showAll,
  hideExamples = false,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  chunk: Chunk;
  showAll?: boolean;
  hideExamples?: boolean;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const collocations = parseCollocations(chunk.collocations);
  const sentenceParse = useSentenceParse();
  return (
    <div className="grid gap-4 @xl:grid-cols-2 @xl:gap-5">
      <div className="@xl:col-span-2">
        {chunk.meaningsZh.split("|").map((sense, i) => (
          <p key={i} className="text-[17px] font-medium leading-relaxed">
            {sense.trim()}
          </p>
        ))}
        <p className="headword mt-1 text-sm italic leading-relaxed text-[var(--dim)]">
          {chunk.definitionEn}
        </p>
      </div>
      <div className="@xl:col-span-2">
        <RelatedChips
          chunks={chunk.relatedChunks}
          patterns={chunk.relatedPatterns}
          headWords={chunk.headWords}
          onOpenWord={onOpenWord}
          onOpenChunk={onOpenChunk}
          onOpenPattern={onOpenPattern}
        />
      </div>
      <div className="rounded-[16px] bg-[var(--amber-soft)] p-4">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--amber)]">
          {chunk.chunkType === "社交套话" ? "常用说法" : "句型 Pattern"}
        </p>
        <p className="headword mt-1 text-[17px] font-semibold leading-relaxed">
          <PatternText pattern={chunk.pattern} />
        </p>
      </div>
      {!hideExamples && (
      <div className="rounded-[16px] bg-[var(--surface-alt)] p-4">
        <div className="mb-1 flex items-center justify-between">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--dim)]">例句</p>
          <SentenceParseToggle />
        </div>
        <div className="py-2">
          <ExampleBlock en={chunk.example1En} zh={chunk.example1Zh} showZh parse={sentenceParse.enabled} />
        </div>
        {chunk.example2En && (
          <div className="hairline-t py-2">
            <ExampleBlock en={chunk.example2En} zh={chunk.example2Zh} showZh parse={sentenceParse.enabled} />
          </div>
        )}
      </div>
      )}
      {collocations.length > 0 && (
        <div className="@xl:col-span-2 hairline-t pt-3">
          <p className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--dim)]">常见搭配</p>
          <ul className="space-y-1">
            {collocations.map((c, i) => (
              <li key={i} className="text-[15px]">
                <span className="headword font-medium">{c.en}</span>
                {c.zh && <span className="text-[var(--dim)]">　{c.zh}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(chunk.synonyms || chunk.antonyms) && (
        <div className="@xl:col-span-2 space-y-1 hairline-t pt-3 text-[15px]">
          {chunk.synonyms && (
            <p>
              <span className="text-xs font-semibold text-[var(--dim)]">近义　</span>
              <span className="headword">{chunk.synonyms}</span>
            </p>
          )}
          {chunk.antonyms && (
            <p>
              <span className="text-xs font-semibold text-[var(--dim)]">反义　</span>
              <span className="headword">{chunk.antonyms}</span>
            </p>
          )}
        </div>
      )}
      {showAll && chunk.tipZh && (
        <p className="hairline-t pt-3 text-sm leading-relaxed text-[var(--dim)] @xl:col-span-2">
          {chunk.tipZh}
        </p>
      )}
      {!showAll && chunk.tipZh && (
        <p className="text-sm leading-relaxed text-[var(--dim)] @xl:col-span-2">{chunk.tipZh}</p>
      )}
    </div>
  );
}

/**
 * Pattern body （搭配句型 / 语法句型共用）: meaning, frame with slots,
 * examples, collocations （搭配组）, tip, head words.
 */
export function PatternBody({
  pattern,
  hideExamples = false,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  pattern: SentencePattern;
  hideExamples?: boolean;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const collocations = parseCollocations(pattern.collocations);
  const sentenceParse = useSentenceParse();
  return (
    <div className="grid gap-4 @xl:grid-cols-2 @xl:gap-5">
      <div className="@xl:col-span-2">
        {pattern.meaningsZh.split("|").map((sense, i) => (
          <p key={i} className="text-[17px] font-medium leading-relaxed">
            {sense.trim()}
          </p>
        ))}
        <p className="headword mt-1 text-sm italic leading-relaxed text-[var(--dim)]">
          {pattern.definitionEn}
        </p>
      </div>
      <div className="@xl:col-span-2">
        <RelatedChips
          chunks={pattern.relatedChunks}
          patterns={pattern.relatedPatterns}
          headWords={pattern.headWords}
          onOpenWord={onOpenWord}
          onOpenChunk={onOpenChunk}
          onOpenPattern={onOpenPattern}
        />
      </div>
      <div className="rounded-[16px] bg-[var(--amber-soft)] p-4">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--amber)]">
          {pattern.group === "搭配句型" ? "搭配框架 · 槽位填空" : "句型框架 · 槽位填空"}
        </p>
        <p className="headword mt-1 text-[17px] font-semibold leading-relaxed">
          <PatternText pattern={pattern.pattern} />
        </p>
        <span className="mt-2 block">
          <SlotChips pattern={pattern.pattern} />
        </span>
      </div>
      {!hideExamples && (
      <div className="rounded-[16px] bg-[var(--surface-alt)] p-4">
        <div className="mb-1 flex items-center justify-between">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--dim)]">例句</p>
          <SentenceParseToggle />
        </div>
        <div className="py-2">
          <ExampleBlock en={pattern.example1En} zh={pattern.example1Zh} showZh parse={sentenceParse.enabled} />
        </div>
        {pattern.example2En && (
          <div className="hairline-t py-2">
            <ExampleBlock en={pattern.example2En} zh={pattern.example2Zh} showZh parse={sentenceParse.enabled} />
          </div>
        )}
      </div>
      )}
      {collocations.length > 0 && (
        <div className="@xl:col-span-2 hairline-t pt-3">
          <p className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--dim)]">常见搭配</p>
          <ul className="space-y-1">
            {collocations.map((c, i) => (
              <li key={i} className="text-[15px]">
                <span className="headword font-medium">{c.en}</span>
                {c.zh && <span className="text-[var(--dim)]">　{c.zh}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {pattern.tipZh && (
        <p className="text-sm leading-relaxed text-[var(--dim)] @xl:col-span-2">
          {pattern.tipZh}
        </p>
      )}
    </div>
  );
}

/**
 * Slot tokens inside a pattern frame: something / someone / doing / do /
 * adj. / ... / A / B / one's. Rendered as amber pills so the frame reads
 * as "fixed part + fill-in slots" at a glance.
 */
const SLOT_TOKEN_RE =
  /^(something|somebody|someone|doing|do|adj\.?|one's|oneself|A|B|\.\.\.|\+)$/i;

export function isSlotToken(token: string): boolean {
  return SLOT_TOKEN_RE.test(token);
}

export function patternSlots(pattern: string): string[] {
  const seen: string[] = [];
  for (const tok of pattern.split(/\s+/)) {
    const clean = tok.replace(/^[("']|[)"',.?!]+$/g, "");
    if (isSlotToken(clean) && !seen.includes(clean.toLowerCase()))
      seen.push(clean.toLowerCase());
  }
  return seen;
}

export const SLOT_HINTS: Record<string, string> = {
  something: "填某物/某事",
  somebody: "填某人",
  someone: "填某人",
  doing: "填动词-ing",
  do: "填动词原形",
  adj: "填形容词",
  "adj.": "填形容词",
  "...": "补全内容",
  a: "填 A 项",
  b: "填 B 项",
  "one's": "填 one's（某人的）",
  oneself: "填 oneself（自己）",
};

export function PatternText({
  pattern,
  className = "",
}: {
  pattern: string;
  className?: string;
}) {
  const parts = pattern.split(/(\s+)/);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        const clean = part.replace(/^[("']|[)"',.?!]+$/g, "");
        if (part.trim() && isSlotToken(clean)) {
          const lead = part.slice(0, part.indexOf(clean));
          const tail = part.slice(part.indexOf(clean) + clean.length);
          return (
            <span key={i}>
              {lead}
              <span className="mx-0.5 inline-block rounded-[7px] bg-[var(--amber-soft)] px-1.5 py-px font-bold text-[var(--amber)]">
                {clean}
              </span>
              {tail}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </span>
  );
}

/** Slot chips: what to fill into each slot of the frame. */
export function SlotChips({ pattern }: { pattern: string }) {
  const slots = patternSlots(pattern);
  if (slots.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {slots.map((slot) => (
        <span
          key={slot}
          className="rounded-full bg-[var(--amber-soft)] px-2.5 py-1 text-[13px] font-medium text-[var(--amber)]"
        >
          <span className="headword font-bold">{slot}</span>
          {SLOT_HINTS[slot] ? ` · ${SLOT_HINTS[slot]}` : ""}
        </span>
      ))}
    </span>
  );
}

export interface GradePreview {
  grade: string;
  label: string;
  fastLabel: string;
  slowLabel: string;
  intervalDays: number;
  fastIntervalDays: number;
  slowIntervalDays: number;
  confidence: string;
}

/** Exact preview for the locked pre-reveal reaction time (null = unmeasured). */
export function previewFor(
  previews: GradePreview[],
  grade: string,
  lockedResponseMs?: number | null,
): { label: string; intervalDays: number; confidence: string } | null {
  const preview = previews.find((p) => p.grade === grade);
  if (!preview) return null;
  if (lockedResponseMs != null && lockedResponseMs <= 6000)
    return { label: preview.fastLabel, intervalDays: preview.fastIntervalDays, confidence: preview.confidence };
  if (lockedResponseMs != null && lockedResponseMs >= 25000)
    return { label: preview.slowLabel, intervalDays: preview.slowIntervalDays, confidence: preview.confidence };
  return { label: preview.label, intervalDays: preview.intervalDays, confidence: preview.confidence };
}

/**
 * Bottom four-grade bar — the only grading/marking control. One row of
 * four equal pastel tiles, each a two-character label over the exact
 * interval （忘了 2天后 · 模糊 4天后 · 记得 30天后 · 秒懂 60天后）:
 * tapping grades, files the item into its book （生词本/熟词本）, stamps
 * the confidence tier and schedules the check in one action; there are
 * no separate 加入生词本 / 进熟词本 buttons. Book and confidence live in
 * the aria-label and the 生/熟 marks, keeping the tiles clean. The
 * interval is locked at reveal time (lockedResponseMs), so the days
 * shown are the days actually scheduled. The tile matching the current
 * state is ringed; on detail pages (manualMode) tapping the current
 * tier extends its schedule, and previews are the exact manual
 * transition days (upgrade never shortens, downgrade never postpones).
 * On tablet the row is
 * width-capped and centered.
 */
export function DecisionBar({
  previews,
  onGrade,
  disabled,
  lockedResponseMs,
  currentConfidence,
  currentDueAt,
  manualMode = false,
  requeueHint = true,
  hint,
}: {
  previews: GradePreview[];
  onGrade: (grade: Grade) => void;
  disabled?: boolean;
  lockedResponseMs?: number | null;
  currentConfidence?: string | null;
  currentDueAt?: string | null;
  manualMode?: boolean;
  requeueHint?: boolean;
  hint: string;
}) {
  return (
    <div className="mx-auto w-full md:max-w-[640px]">
      <div
        className="grid grid-cols-4 gap-2 sm:gap-2.5"
        role="group"
        aria-label="底部评分：忘了、模糊、记得、秒懂，点选即进对应本子并标记置信度"
      >
        {QUADRANT_META.map(({ grade, label, book, confidence, tileCls }) => {
          const preview = previewFor(previews, grade, lockedResponseMs);
          const interval = preview?.label ?? "";
          const intervalShort = interval.replace(/\s/g, "").replace("抽查", "");
          const isCurrent = currentConfidence === confidence;
          const isDisabled = disabled;
          const sub =
            manualMode && isCurrent ? `当前·${intervalShort}` : intervalShort;
          return (
            <button
              key={grade}
              type="button"
              disabled={isDisabled}
              aria-pressed={isCurrent}
              aria-label={
                manualMode && isCurrent
                  ? `${label}，当前状态，点选延排期至${interval}，进${book}，${CONFIDENCE_LABELS[confidence]}${currentDueAt ? `，现${dueDateLabel(currentDueAt)}` : ""}`
                  : `${label}，进${book}，${interval}，${CONFIDENCE_LABELS[confidence]}${grade === "again" && requeueHint && !manualMode ? "，本组内再现一次" : ""}`
              }
              onClick={() => onGrade(grade)}
              className={`flex h-[68px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[16px] px-1 py-2 text-center active:scale-[0.97] active:brightness-[0.96] disabled:opacity-60 md:h-[76px] ${tileCls} ${
                isCurrent ? "quad-current" : ""
              }`}
            >
              <span className="whitespace-nowrap text-[17px] font-bold leading-tight md:text-[19px]">
                {label}
              </span>
              <span className="whitespace-nowrap text-[13px] font-medium leading-tight tabular-nums opacity-80">
                {sub}
              </span>
            </button>
          );
        })}
      </div>
      {hint && (
        <p className="mt-2 text-center text-xs leading-relaxed text-[var(--dim)]">{hint}</p>
      )}
    </div>
  );
}

export function ProgressBar({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div
      className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--fill-strong)]"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full bg-[var(--accent)] transition-all"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="rounded-[20px] bg-[var(--surface)] p-6 text-center">
      <p className="font-semibold">{title}</p>
      {hint && <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Loading({ text = "加载中…" }: { text?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16" role="status" aria-label={text}>
      <span className="ios-spinner" aria-hidden="true" />
      <p className="text-sm text-[var(--dim)]">{text}</p>
    </div>
  );
}

/**
 * iOS navigation bar: plain blue back chevron on the left, centered
 * semibold title, optional right-side content (count / action).
 */
export function NavHeader({
  title,
  backLabel,
  onBack,
  right,
}: {
  title: string;
  backLabel: string;
  onBack: () => void;
  right?: ReactNode;
}) {
  return (
    <div className="material hairline-b sticky top-0 z-20 -mx-4 px-4 pt-safe sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      <div className="relative flex min-h-[52px] items-center">
        <button
          type="button"
          aria-label={backLabel}
          onClick={onBack}
          className="-ml-2 inline-flex min-h-12 items-center gap-0.5 px-1 py-1 text-[17px] text-[var(--accent)]"
        >
          <ChevronLeft size={24} strokeWidth={2.2} className="-mr-1" />
          返回
        </button>
        <p className="pointer-events-none absolute inset-x-20 truncate text-center text-[17px] font-semibold">
          {title}
        </p>
        {right && (
          <span className="ml-auto flex items-center text-[15px] tabular-nums text-[var(--dim)]">
            {right}
          </span>
        )}
      </div>
    </div>
  );
}

/** iOS switch (role=switch) for boolean settings. */
export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="ios-switch"
    />
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-[20px] bg-[var(--surface)] p-6 text-center">
      <p className="font-semibold text-[var(--danger)]">加载失败</p>
      <p className="mt-1 text-sm text-[var(--dim)]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
      >
        重试
      </button>
    </div>
  );
}
