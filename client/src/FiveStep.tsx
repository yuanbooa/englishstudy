// 五步学习闭环（第 2 批）：学 → 读 → 选 → 拼 → 写，强度由 D1/D2/D3
// 决定，词块/句型走简化版同框架。所有条目（词/词块/句型/自定义）共用
// 这一套会话、步进、结算与持久化；结算只经统一 gradeItem 入账一本账。
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
BookOpen,
Check,
ChevronLeft,
ChevronRight,
Eye,
EyeOff,
Mic,
MoreHorizontal,
PenLine,
Play,
SkipForward,
Square,
Star,
Undo2,
Volume2,
X,
} from "lucide-react";
import {
useEffect,
useMemo,
useRef,
useState,
type PointerEvent as ReactPointerEvent,
type ReactNode,
} from "react";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { ChunkPhonicsTitle } from "./Phonics";
import { openPhonemeCard } from "./phonemes-data";
import { useSessionSnapshot, useTransientNotice } from "./session";
import { StarButton } from "./StarButton";
import {
TaskPractice,
classifyTask,
taskHidesInstructions,
type TaskCompletion,
type TaskError,
type TaskType,
} from "./TaskPractice";
import { detectSkillChain, oneLineHint } from "../../server/src/skill-flow";
import {
ChunkBody,
FamiliarityMarks,
Highlighted,
Loading,
NavHeader,
PatternBody,
PatternText,
PreviousSentence,
ProgressBar,
PronunciationRow,
QUADRANT_META,
SlotChips,
SpeakButtons,
WordBody,
previewFor,
speak,
todayLocal,
tzOffsetMinutes,
usePhonicsEnabled,
usePrimaryAccent,
useRecallTimer,
type Chunk,
type Grade,
type GradePreview,
type Progress,
type SentencePattern,
type Word,
} from "./shared";

const FIELDS = actionFields<typeof Actions>();

export type FiveStepKind = "word" | "chunk" | "pattern" | "custom";
export type Depth = "D1" | "D2" | "D3";
export type StepKey = "learn" | "read" | "choose" | "spell" | "write";

export interface FiveStepItem {
  kind: FiveStepKind;
  id: string;
  title: string;
  meaningsZh: string;
  ipaUk: string;
  ipaUs: string;
  cefr: string;
  facet?: string;
  unitTitle?: string;
  note?: string | null;
  // 自定义条目显式类型（custom_items.item_type/task_type，队列下发）；
  // 缺失时任务分发按标题规则兜底（旧会话快照/旧备份恢复）。
  itemType?: string | null;
  taskType?: string | null;
  /** 显式技能链（分发第一优先，标题只作旧数据兜底）。 */
  skillChain?: string | null;
  /** 类型化条目结构化载荷（句子/短文/对话，主旨答案已剥离）。 */
  payloadJson?: string | null;
  exampleEn: string;
  exampleZh: string;
  example2En?: string;
  example2Zh?: string;
  isNew: boolean;
  suggestedDepth: string;
  progress: Progress | null;
  gradePreviews: GradePreview[];
  detail?: Word | Chunk | SentencePattern | null;
}

export interface StepResult {
  status: "done" | "correct" | "wrong" | "skipped";
  attempts: number;
  mistakes: number;
  penalty: number;
  detail: string;
}

interface ChooseState {
  prompt: string;
  promptSub: string;
  options: string[];
  answerIndex: number;
  answerText: string;
  explanation: string;
  attempts: number;
  mistakes: number;
  selected: number | null;
  phase: "answering" | "retry" | "resolved";
  message: string;
}

interface SpellState {
  mode: "syllable" | "letter";
  selected: string[];
  attempts: number;
  mistakes: number;
  phase: "answering" | "resolved";
  message: string;
  wrongIndex: number | null;
}

interface WriteState {
  input: string;
  attempts: number;
  mistakes: number;
  phase: "answering" | "resolved";
  message: string;
  showCanvas: boolean;
}

export interface ReadSummary {
  target: "title" | "example";
  status: "done" | "self";
  score?: number;
  completeness?: number;
  accuracy?: number;
  fluency?: number;
  stars?: number;
  transcript?: string;
  matched?: boolean[];
  extra?: string[];
  selfRating?: "good" | "ok" | "need";
  message?: string;
}

export interface FlowState {
  depth: Depth;
  depthTouched: boolean;
  currentStep: StepKey | "settle";
  results: Partial<Record<StepKey, StepResult>>;
  sentence: string;
  revealed: boolean;
  recallMs: number | null;
  learnMode: "syllable" | "phonics";
  choose: ChooseState | null;
  spell: SpellState;
  write: WriteState;
  read: ReadSummary | null;
  // 第 3 批任务课真练习完成态（旧快照无此字段，按 null 处理）。
  taskMeta?: TaskCompletion["meta"] | null;
  taskErrors?: TaskError[];
  taskSuggested?: Grade | null;
  taskSpoke?: boolean;
  selectedGrade: Grade | null;
  completedGrade: Grade | null;
  completedLogId: number | null;
}

export interface FiveStepEntry {
  key: string;
  item: FiveStepItem;
  requeues: number;
  flow: FlowState;
}

interface HistorySnapshot {
  logId: number;
  label: string;
  entries: FiveStepEntry[];
  index: number;
  results: Record<Grade, number>;
}

interface SessionSnapshot {
  localDate: string;
  version: 2;
  entries: FiveStepEntry[];
  index: number;
  viewingIndex: number | null;
  results: Record<Grade, number>;
  history: HistorySnapshot[];
}

export interface GradeOutcome {
  progress: Progress;
  gradePreviews: GradePreview[];
  logId: number;
  nextLabel?: string;
}

const STEP_LABELS: Record<StepKey, string> = {
  learn: "学",
  read: "读",
  choose: "选",
  spell: "拼",
  write: "写",
};

const DEPTH_STEPS: Record<Depth, StepKey[]> = {
  D1: ["learn", "choose"],
  D2: ["learn", "read", "choose", "spell"],
  D3: ["learn", "read", "choose", "spell", "write"],
};

function asDepth(value: string | undefined): Depth {
  return value === "D1" || value === "D3" ? value : "D2";
}

export function requiredSteps(
  item: FiveStepItem,
  depth: Depth,
  readStepEnabled: boolean,
): StepKey[] {
  // 任务/技能流程条目（含写作/功能/连接课内的词块句型引用）：只走
  // 学步，学步内嵌四/五步自动流程真做一遍，结算走统一 gradeItem。
  // 必须排在词块/句型简化步之前，否则技能引用会被拉回学选拼。
  if (classifyTask(item) || detectSkillChain(item)) {
    return ["learn"];
  }
  if (item.kind === "chunk" || item.kind === "pattern") {
    return ["learn", "choose", "spell"];
  }
  return DEPTH_STEPS[depth].filter(
    (step) => step !== "read" || readStepEnabled,
  );
}

function freshFlow(item: FiveStepItem, depth?: Depth): FlowState {
  const revealed = item.isNew && (item.kind === "word" || item.kind === "custom");
  return {
    depth: depth ?? asDepth(item.suggestedDepth),
    depthTouched: false,
    currentStep: "learn",
    results: {},
    sentence: "",
    revealed,
    recallMs: null,
    learnMode: "syllable",
    choose: null,
    spell: {
      mode: "syllable",
      selected: [],
      attempts: 0,
      mistakes: 0,
      phase: "answering",
      message: "",
      wrongIndex: null,
    },
    write: {
      input: "",
      attempts: 0,
      mistakes: 0,
      phase: "answering",
      message: "",
      showCanvas: false,
    },
    read: null,
    taskMeta: null,
    taskErrors: [],
    taskSuggested: null,
    taskSpoke: false,
    selectedGrade: null,
    completedGrade: null,
    completedLogId: null,
  };
}

export function fiveStepEntry(item: FiveStepItem, requeues = 0): FiveStepEntry {
  return {
    key: `${item.kind}:${item.id}${requeues ? `:r${requeues}` : ""}`,
    item,
    requeues,
    flow: freshFlow(item),
  };
}

function stripDetail(entry: FiveStepEntry): FiveStepEntry {
  return { ...entry, item: { ...entry.item, detail: null } };
}

export function suggestedGrade(flow: FlowState, steps: StepKey[]): Grade {
  if (flow.taskSuggested) return flow.taskSuggested;
  const penalty = steps.reduce(
    (sum, step) => sum + (flow.results[step]?.penalty ?? 0),
    0,
  );
  if (penalty >= 1.5) return "again";
  if (penalty >= 0.5) return "hard";
  if (penalty > 0) return "good";
  if (flow.recallMs != null && flow.recallMs <= 6000) return "easy";
  return "good";
}

function resultLabel(result?: StepResult): string {
  if (!result) return "未完成";
  if (result.status === "skipped") return "已跳过";
  if (result.status === "wrong") return "答错";
  if (result.status === "correct")
    return result.mistakes > 0 ? "订正后答对" : "答对";
  return "已完成";
}

function normalizeAnswer(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[-_/]+/g, " ")
    .replace(/[.,!?;:，。！？；：]+$/g, "")
    .replace(/\s+/g, " ");
}

function compactAnswer(text: string): string {
  return normalizeAnswer(text).replace(/[^a-z0-9']/g, "");
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(values: T[], seedText: string): T[] {
  const out = [...values];
  let seed = hashSeed(seedText) || 1;
  const rand = () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519);
    seed ^= seed >>> 13;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  if (
    out.length >= 2 &&
    out.every((value, i) => value === values[i])
  ) {
    out.push(out.shift() as T);
  }
  return out;
}

// Step feedback (wrong answer, retry button, score card, self-rating)
// often lands below the sticky bottom bar on phones; bring it into view
// so the learner never has to hunt for the next action.
function scrollFeedbackIntoView(el: HTMLElement | null) {
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
}

function VowelText({ text }: { text: string }) {
  return (
    <>
      {[...text].map((ch, i) =>
        /[aeiouAEIOU]/.test(ch) ? (
          <span key={i} className="font-bold text-[var(--danger-fill)]">
            {ch}
          </span>
        ) : (
          <span key={i}>{ch}</span>
        ),
      )}
    </>
  );
}

function ExampleCarousel({
  item,
}: {
  item: FiveStepItem;
}) {
  const examples = [
    { en: item.exampleEn, zh: item.exampleZh },
    ...(item.example2En
      ? [{ en: item.example2En, zh: item.example2Zh ?? "" }]
      : []),
  ].filter((example) => example.en.trim());
  const [index, setIndex] = useState(0);
  const [showZh, setShowZh] = useState(true);
  const touchX = useRef<number | null>(null);
  useEffect(() => {
    setIndex(0);
    setShowZh(true);
  }, [item.kind, item.id]);
  if (examples.length === 0) return null;
  const current = examples[Math.min(index, examples.length - 1)] ?? examples[0]!;
  const move = (delta: number) =>
    setIndex((value) =>
      Math.max(0, Math.min(examples.length - 1, value + delta)),
    );
  return (
    <section
      aria-label="例句"
      className="mt-4 rounded-[16px] bg-[var(--surface-alt)] p-4"
      onTouchStart={(event) => {
        touchX.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        const start = touchX.current;
        const end = event.changedTouches[0]?.clientX;
        touchX.current = null;
        if (start == null || end == null || Math.abs(end - start) < 42) return;
        move(end < start ? 1 : -1);
      }}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="headword text-[17px] leading-[1.55]">
            {item.kind === "word" || item.kind === "custom" ? (
              <Highlighted text={current.en} word={item.title} />
            ) : (
              current.en
            )}
          </p>
          {showZh && current.zh && (
            <p className="mt-1 text-[15px] leading-relaxed text-[var(--dim)]">
              {current.zh}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-pressed={!showZh}
          aria-label={showZh ? "隐藏例句中文译文" : "显示例句中文译文"}
          onClick={() => setShowZh((value) => !value)}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
        >
          {showZh ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-1">
        <button
          type="button"
          aria-label={`朗读例句：${current.en}`}
          onClick={() => speak(current.en, undefined, 0.92)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
        >
          <Volume2 size={15} /> 发音
        </button>
        <button
          type="button"
          aria-label={`慢速朗读例句：${current.en}`}
          onClick={() => speak(current.en, undefined, 0.62)}
          className="min-h-11 rounded-full px-3 py-1.5 text-sm font-medium text-[var(--accent)]"
        >
          慢速
        </button>
        {examples.length > 1 && (
          <span className="ml-auto inline-flex items-center gap-1">
            <button
              type="button"
              aria-label="上一条例句"
              disabled={index === 0}
              onClick={() => move(-1)}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-[var(--fill)] disabled:opacity-40"
            >
              <ChevronLeft size={18} />
            </button>
            <span className="text-[13px] tabular-nums text-[var(--dim)]">
              {index + 1}/{examples.length}
            </span>
            <button
              type="button"
              aria-label="下一条例句"
              disabled={index >= examples.length - 1}
              onClick={() => move(1)}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-[var(--fill)] disabled:opacity-40"
            >
              <ChevronRight size={18} />
            </button>
          </span>
        )}
      </div>
    </section>
  );
}

function WordDualHeader({
  item,
  detail,
  mode,
  onMode,
}: {
  item: FiveStepItem;
  detail: Word | null;
  mode: "syllable" | "phonics";
  onMode: (mode: "syllable" | "phonics") => void;
}) {
  const accent = usePrimaryAccent();
  const phonicsEnabled = usePhonicsEnabled();
  const [active, setActive] = useState<number | null>(null);
  const record = detail
    ? accent === "en-GB"
      ? detail.phonics.uk.syllables.length
        ? detail.phonics.uk
        : detail.phonics.us
      : detail.phonics.us.syllables.length
        ? detail.phonics.us
        : detail.phonics.uk
    : null;
  const irregular = !record || record.irregular || record.syllables.length === 0;
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2
          aria-label={item.title}
          className="headword min-w-0 flex-1 break-words text-[38px] font-bold leading-[1.15] tracking-tight @xl:text-[50px]"
        >
          {!phonicsEnabled || irregular || mode === "phonics" ? (
            <button
              type="button"
              aria-label={`朗读整词 ${item.title}`}
              onClick={() => speak(item.title, accent, 0.92)}
              className="min-h-0 text-left"
            >
              {item.title}
            </button>
          ) : (
            <span className="inline-flex flex-wrap items-start gap-x-[0.12em]">
              {record.syllables.map((syl, i) => (
                <span key={i} className="inline-flex items-start">
                  {i > 0 && (
                    <span aria-hidden="true" className="mx-[0.04em] text-[0.55em] text-[var(--tertiary)]">
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`朗读音节 ${syl.text} /${syl.phonemes.join("")}/`}
                    aria-pressed={active === i}
                    onClick={() => {
                      setActive(i);
                      speak(syl.text.replace(/[^A-Za-z]/g, "") || item.title, accent, 0.68);
                    }}
                    className={`flex min-h-0 flex-col items-center rounded-[0.16em] px-[0.04em] ${active === i ? "bg-[var(--accent-soft)]" : ""} ${syl.stress === 1 && record.syllables.length > 1 ? "underline decoration-[var(--phonics-core)] decoration-[0.08em] underline-offset-[0.16em]" : ""}`}
                  >
                    <span className={i % 2 ? "text-[var(--syl-b)]" : "text-[var(--syl-a)]"}>
                      {[...syl.text].map((ch, ci) => {
                        const core = ci >= syl.coreStart && ci < syl.coreEnd;
                        return (
                          <span
                            key={ci}
                            className={
                              core || /[aeiouAEIOU]/.test(ch)
                                ? "font-bold text-[var(--danger-fill)]"
                                : undefined
                            }
                          >
                            {ch}
                          </span>
                        );
                      })}
                    </span>
                    {record.syllables.length > 1 && (
                      <span aria-hidden="true" className="ipa mt-[0.2em] text-[0.38em] font-normal leading-none text-[var(--dim)]">
                        {syl.stress === 1 ? "ˈ" : syl.stress === 2 ? "ˌ" : ""}
                        {syl.phonemes.join("")}
                      </span>
                    )}
                  </button>
                </span>
              ))}
            </span>
          )}
          <span className="ml-2.5 align-baseline font-sans text-sm font-medium tracking-normal text-[var(--dim)]">
            {item.cefr}
          </span>
        </h2>
        <FamiliarityMarks
          familiarity={item.progress?.familiarity}
          confidence={item.progress?.confidence}
          status={item.progress?.status}
          dueAt={item.progress?.dueAt}
          legacySchedule={item.progress?.legacySchedule}
          size="sm"
        />
      </div>
      <div className="mt-2">
        <PronunciationRow text={item.title} ipaUk={item.ipaUk} ipaUs={item.ipaUs} />
      </div>
      {phonicsEnabled && !irregular && record ? (
        <>
          <div
            className="mt-3 grid max-w-[300px] grid-cols-2 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
            role="group"
            aria-label="整词着色模式"
          >
            {(
              [
                ["syllable", "音节拆分"],
                ["phonics", "自然拼读"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                aria-label={`整词着色：${label}`}
                onClick={() => onMode(value)}
                className={`min-h-9 rounded-[8px] px-2 py-1 text-[13px] ${mode === value ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "font-medium text-[var(--dim)]"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === "phonics" && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label={`${item.title} 字母块与音素对照`}>
              {record.syllables.map((syl, si) => {
                const units = (record.units ?? []).filter((unit) => unit.syllable === si);
                if (!units.length) return null;
                return (
                  <div key={si} className="flex flex-col gap-1">
                    <p className="headword text-xs font-semibold text-[var(--dim)]">{syl.text}</p>
                    <div className="flex gap-1">
                      {units.map((unit, ui) => (
                        <button
                          key={ui}
                          type="button"
                          aria-label={
                            unit.kind === "silent"
                              ? `字母 ${unit.grapheme} 不发音，听音节 ${syl.text}`
                              : `字母块 ${unit.grapheme} 读 /${unit.phonemes.join("")}/，打开音素详情卡`
                          }
                          aria-pressed={active === si}
                          onClick={() => {
                            setActive(si);
                            if (unit.kind === "silent" || unit.phonemes.length === 0) {
                              speak(syl.text.replace(/[^A-Za-z]/g, "") || item.title, accent, 0.68);
                            } else {
                              openPhonemeCard(
                                unit.phonemes[0] as string,
                                unit.phonemes.slice(1),
                              );
                            }
                          }}
                          className={`flex min-h-[52px] min-w-[44px] flex-col items-center justify-center rounded-[10px] border px-2 py-1.5 ${unit.kind === "silent" ? "border-dashed border-[var(--border)]" : unit.kind === "vowel" ? "border-transparent bg-[var(--danger-soft)]" : "border-[var(--border)] bg-[var(--surface)]"} ${active === si ? "shadow-[inset_0_0_0_2px_var(--accent)]" : ""}`}
                        >
                          <span className={`headword text-[17px] font-bold leading-tight ${unit.kind === "silent" ? "text-[var(--tertiary)]" : ""}`}>
                            <VowelText text={unit.grapheme} />
                          </span>
                          <span className="ipa text-[13px] leading-tight text-[var(--dim)]">
                            {unit.kind === "silent" ? "不发音" : unit.phonemes.join("")}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        </>
      ) : (
        <>
          {!phonicsEnabled && (
            <p className="mt-2 text-[13px] text-[var(--dim)]">拼读拆分已关闭</p>
          )}
        </>
      )}
    </div>
  );
}

function LearnStep({
  entry,
  detail,
  detailLoading,
  readOnly = false,
  canPrevious,
  onPrevious,
  onMaster,
  onOpenDetail,
  onMode,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  entry: FiveStepEntry;
  detail: Word | Chunk | SentencePattern | null;
  detailLoading: boolean;
  readOnly?: boolean;
  canPrevious: boolean;
  onPrevious: () => void;
  onMaster: () => void;
  onOpenDetail?: () => void;
  onMode: (mode: "syllable" | "phonics") => void;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const { item, flow } = entry;
  const wordDetail = item.kind === "word" ? (detail as Word | null) : null;
  const chunkDetail = item.kind === "chunk" ? (detail as Chunk | null) : null;
  const patternDetail =
    item.kind === "pattern" ? (detail as SentencePattern | null) : null;
  const duePatternPrompt = item.kind === "pattern" && !flow.revealed;
  return (
    <div>
      {(item.unitTitle || item.facet) && (
        <p className="mb-2 text-[13px] text-[var(--dim)]">
          {[item.unitTitle, item.facet, item.isNew ? "新学" : "到期抽查"]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {item.kind === "word" || item.kind === "custom" ? (
        <WordDualHeader
          item={item}
          detail={wordDetail}
          mode={flow.learnMode}
          onMode={onMode}
        />
      ) : item.kind === "chunk" ? (
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              {chunkDetail ? (
                <ChunkPhonicsTitle
                  chunk={chunkDetail.chunk}
                  phonics={chunkDetail.phonics}
                  revealed={flow.revealed}
                />
              ) : (
                <h2 className="headword break-words text-[32px] font-bold leading-tight">{item.title}</h2>
              )}
            </div>
            <FamiliarityMarks
              familiarity={item.progress?.familiarity}
              confidence={item.progress?.confidence}
              status={item.progress?.status}
              dueAt={item.progress?.dueAt}
              legacySchedule={item.progress?.legacySchedule}
              size="sm"
            />
          </div>
          {flow.revealed && (
            <div className="mt-2">
              <PronunciationRow text={item.title} ipaUk={item.ipaUk} ipaUs={item.ipaUs} />
            </div>
          )}
          <p className="mt-2 text-[13px] text-[var(--dim)]">
            {item.cefr}
            {chunkDetail?.chunkType ? ` · ${chunkDetail.chunkType}` : ""}
          </p>
        </div>
      ) : (
        <div>
          <div className="flex items-start justify-between gap-3">
            <h2 className="min-w-0 flex-1 break-words text-[30px] font-bold leading-[1.25] @xl:text-[40px]">
              {duePatternPrompt ? (
                item.meaningsZh
              ) : (
                <span className="headword">
                  <PatternText pattern={item.title} />
                </span>
              )}
            </h2>
            <FamiliarityMarks
              familiarity={item.progress?.familiarity}
              confidence={item.progress?.confidence}
              status={item.progress?.status}
              dueAt={item.progress?.dueAt}
              legacySchedule={item.progress?.legacySchedule}
              size="sm"
            />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-[13px] text-[var(--dim)]">{item.cefr}</span>
            {flow.revealed && (
              <span className="ml-auto">
                <SpeakButtons text={item.title.replace(/\.\.\./g, "")} small />
              </span>
            )}
          </div>
          {flow.revealed && (
            <div className="mt-2">
              <SlotChips pattern={item.title} />
            </div>
          )}
        </div>
      )}

      {!flow.revealed ? (
        <div className="hairline-t mt-5 pt-5">
          {item.kind === "chunk" && item.isNew && chunkDetail && (
            <div className="mb-4 rounded-[16px] bg-[var(--amber-soft)] p-4">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--amber)]">
                {chunkDetail.chunkType === "社交套话" ? "常用说法" : "句型 Pattern"}
              </p>
              <p className="headword mt-1 text-[17px] font-semibold leading-relaxed">
                <PatternText pattern={chunkDetail.pattern} />
              </p>
            </div>
          )}
          {item.kind === "pattern" && (
            <div className="mb-4 rounded-[16px] bg-[var(--amber-soft)] p-4">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--amber)]">
                中文提示
              </p>
              <p className="mt-1 text-[16px] leading-relaxed">{item.exampleZh}</p>
              {item.isNew && (
                <div className="mt-2">
                  <SlotChips pattern={item.title} />
                </div>
              )}
            </div>
          )}
          <div className="py-4 text-center">
            <p className="text-[15px] text-[var(--dim)]">先回忆，再展开</p>

          </div>
        </div>
      ) : (
        <div className="hairline-t mt-4 pt-2">
          <PreviousSentence sentence={item.progress?.mySentence} />
          {item.kind === "custom" && (
            <div>
              <p className="text-[19px] font-semibold leading-relaxed">
                {item.meaningsZh || "（暂无释义）"}
              </p>

            </div>
          )}
          {item.note && (
            <p className="mt-2 rounded-[12px] bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--accent)]">
              {item.note}
            </p>
          )}
          {item.kind !== "custom" && item.meaningsZh && (
            <p className="mt-2 text-[19px] font-semibold leading-relaxed">
              {item.meaningsZh}
            </p>
          )}
          <ExampleCarousel item={item} />
          {detailLoading && item.kind !== "custom" && (
            <p className="py-3 text-sm text-[var(--dim)]">载入中…</p>
          )}
          {(wordDetail || chunkDetail || patternDetail) && (
            <details className="mt-3">
              <summary className="min-h-11 cursor-pointer py-2.5 text-[15px] font-semibold text-[var(--accent)]">
                详解
              </summary>
              {wordDetail && (
                <WordBody
                  word={wordDetail}
                  hideExamples
                  onOpenWord={onOpenWord}
                  onOpenChunk={onOpenChunk}
                  onOpenPattern={onOpenPattern}
                />
              )}
              {chunkDetail && <ChunkBody chunk={chunkDetail} hideExamples onOpenWord={onOpenWord} onOpenChunk={onOpenChunk} onOpenPattern={onOpenPattern} />}
              {patternDetail && (
                <>
                  <div className="mb-3 mt-2">
                    <ChunkPhonicsTitle
                      chunk={patternDetail.pattern}
                      phonics={patternDetail.phonics}
                      compact
                    />
                  </div>
                  <PatternBody pattern={patternDetail} hideExamples onOpenWord={onOpenWord} onOpenChunk={onOpenChunk} onOpenPattern={onOpenPattern} />
                </>
              )}
            </details>
          )}
        </div>
      )}

      {!readOnly && flow.revealed && (
        <nav
          aria-label="词条快捷操作"
          className="hairline-t mt-5 grid grid-cols-5 gap-1 pt-3"
        >
          <button
            type="button"
            disabled={!canPrevious}
            onClick={onPrevious}
            aria-label="上一词"
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[13px] font-medium text-[var(--accent)] disabled:text-[var(--tertiary)]"
          >
            <ChevronLeft size={19} /> 上一词
          </button>
          <button
            type="button"
            onClick={onMaster}
            aria-label={`掌握 ${item.title}，秒懂快捷结算`}
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[12px] bg-[var(--green-soft)] px-1 text-[13px] font-semibold text-[var(--green)]"
          >
            <Check size={19} /> 掌握
          </button>
          <span className="flex min-h-12 flex-col items-center justify-center gap-0.5 text-[13px] font-medium text-[var(--amber)]">
            <StarButton
              kind={item.kind}
              id={item.id}
              starred={item.progress?.starred ?? false}
              title={item.title}
              size={19}
            />
            <span className="-mt-2">收藏</span>
          </span>
          <button
            type="button"
            disabled={!onOpenDetail}
            onClick={onOpenDetail}
            aria-label={`详解 ${item.title}`}
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[13px] font-medium text-[var(--accent)] disabled:text-[var(--tertiary)]"
          >
            <BookOpen size={19} /> 详解
          </button>
          <button
            type="button"
            disabled
            aria-label="下一词，结算后自动进入"
            title="完成本词结算后自动进入下一词，未学词不可跳答"
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[13px] font-medium text-[var(--tertiary)]"
          >
            <ChevronRight size={19} /> 下一词
          </button>
        </nav>
      )}
    </div>
  );
}

function speechTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
}

function alignSpeech(target: string[], spoken: string[]) {
  const rows = target.length + 1;
  const cols = spoken.length + 1;
  const dp = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      dp[i]![j] =
        target[i - 1] === spoken[j - 1]
          ? (dp[i - 1]?.[j - 1] ?? 0) + 1
          : Math.max(dp[i - 1]?.[j] ?? 0, dp[i]?.[j - 1] ?? 0);
    }
  }
  const matched = Array<boolean>(target.length).fill(false);
  const spokenMatched = Array<boolean>(spoken.length).fill(false);
  let i = target.length;
  let j = spoken.length;
  while (i > 0 && j > 0) {
    if (target[i - 1] === spoken[j - 1]) {
      matched[i - 1] = true;
      spokenMatched[j - 1] = true;
      i -= 1;
      j -= 1;
    } else if ((dp[i - 1]?.[j] ?? 0) >= (dp[i]?.[j - 1] ?? 0)) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return {
    matched,
    extra: spoken.filter((_, index) => !spokenMatched[index]),
    matchedCount: matched.filter(Boolean).length,
  };
}

type RecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function ReadStep({
  entry,
  onResolve,
  onReadChange,
}: {
  entry: FiveStepEntry;
  onResolve: (result: StepResult, summary: ReadSummary) => void;
  onReadChange: (summary: ReadSummary | null) => void;
}) {
  const { item, flow } = entry;
  const accent = usePrimaryAccent();
  const [targetKind, setTargetKind] = useState<"title" | "example">(
    flow.read?.target ?? (item.kind === "pattern" ? "example" : "title"),
  );
  const targetText =
    targetKind === "example" && item.exampleEn
      ? item.exampleEn
      : item.title.replace(/\.\.\./g, "").replace(/\s+/g, " ").trim();
  const recognitionCtor =
    typeof window !== "undefined"
      ? ((window as any).SpeechRecognition ??
        (window as any).webkitSpeechRecognition)
      : undefined;
  const recognitionSupported = Boolean(recognitionCtor);
  const recorderSupported =
    typeof window !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";
  const [recording, setRecording] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [transcript, setTranscript] = useState(flow.read?.transcript ?? "");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [message, setMessage] = useState(
    recognitionSupported
      ? ""
      : "不支持语音识别，可自评",
  );
  const [, setFallback] = useState(!recognitionSupported);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const transcriptRef = useRef("");
  const confidenceRef = useRef(0);
  const startedAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const pauseCountRef = useRef(0);
  const recordingRef = useRef(false);
  const suppressScoreRef = useRef(false);
  const pressAtRef = useRef(0);
  const audioUrlRef = useRef<string | null>(null);
  const attemptsRef = useRef(0);
  const feedbackRef = useRef<HTMLDivElement | null>(null);

  // Recording elapsed timer so the learner can see it is really recording.
  useEffect(() => {
    if (!recording) return;
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      const sec = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsedSec(sec);
      // Silence after speech: stop and score automatically — the learner
      // never has to tap stop after finishing the phrase.
      if (
        lastSpeechAtRef.current &&
        Date.now() - lastSpeechAtRef.current > 2200 &&
        Date.now() - startedAtRef.current > 1500
      ) {
        stopRecordingRef.current();
        return;
      }
      // Safety stop so a forgotten recording never runs forever.
      if (sec >= 30) stopRecordingRef.current();
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  // Keep the newest feedback (message / score / self-rating) in view.
  useEffect(() => {
    if (message || flow.read) scrollFeedbackIntoView(feedbackRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message, flow.read?.status, flow.read?.score]);

  useEffect(() => {
    return () => {
      recordingRef.current = false;
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore cleanup errors
      }
      try {
        if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
      } catch {
        // ignore cleanup errors
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  const finishWithTranscript = (spokenText: string, durationMs: number) => {
    setScoring(false);
    const target = speechTokens(targetText);
    const spoken = speechTokens(spokenText);
    if (!target.length || !spoken.length) {
      setMessage("没听清，可重录或自评");
      setFallback(true);
      return;
    }
    const aligned = alignSpeech(target, spoken);
    const completeness = Math.round((aligned.matchedCount / target.length) * 100);
    const precision = aligned.matchedCount / Math.max(target.length, spoken.length);
    const confidence = confidenceRef.current;
    const accuracy = Math.round(
      confidence > 0
        ? completeness * 0.55 + precision * 100 * 0.25 + confidence * 100 * 0.2
        : completeness * 0.7 + precision * 100 * 0.3,
    );
    const durationSec = Math.max(0.6, durationMs / 1000);
    const wpm = (spoken.length / durationSec) * 60;
    const paceScore =
      wpm >= 75 && wpm <= 170
        ? 100
        : wpm < 75
          ? Math.max(35, 100 - (75 - wpm) * 1.1)
          : Math.max(35, 100 - (wpm - 170) * 0.7);
    const fluency = Math.max(
      0,
      Math.min(100, Math.round(paceScore - pauseCountRef.current * 7)),
    );
    const score = Math.round(completeness * 0.45 + accuracy * 0.35 + fluency * 0.2);
    const stars = score >= 92 ? 5 : score >= 82 ? 4 : score >= 68 ? 3 : score >= 50 ? 2 : 1;
    const summary: ReadSummary = {
      target: targetKind,
      status: "done",
      score,
      completeness,
      accuracy,
      fluency,
      stars,
      transcript: spokenText,
      matched: aligned.matched,
      extra: aligned.extra,
    };
    onReadChange(summary);
    onResolve(
      {
        status: score >= 60 ? "correct" : "wrong",
        attempts: Math.max(1, attemptsRef.current),
        mistakes: score >= 82 ? 0 : 1,
        penalty: score >= 82 ? 0 : score >= 60 ? 0.5 : 1,
        detail: `跟读识别匹配度 ${score}（完整度 ${completeness} · 词序匹配 ${accuracy} · 语速停顿 ${fluency}；转写口径，不评发音）`,
      },
      summary,
    );
    setMessage(
      score >= 60 ? "" : "识别匹配度未达 60，可重录或自评",
    );
  };

  const stopRecording = () => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    setRecording(false);
    const durationMs = Date.now() - startedAtRef.current;
    try {
      recognitionRef.current?.stop();
    } catch {
      // recognition may already have ended
    }
    try {
      if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    } catch {
      // recorder may already have ended
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (recognitionSupported) {
      setScoring(true);
      setMessage("");
      window.setTimeout(() => {
        if (!suppressScoreRef.current) {
          finishWithTranscript(transcriptRef.current, durationMs);
        } else {
          setScoring(false);
        }
      }, 550);
    } else {
      setFallback(true);
      setMessage("不支持语音识别，可自评");
    }
  };
  const stopRecordingRef = useRef(stopRecording);
  stopRecordingRef.current = stopRecording;

  const startRecording = async () => {
    if (recordingRef.current || scoring) return;
    suppressScoreRef.current = false;
    attemptsRef.current += 1;
    // Clear the previous score so a re-record never shows stale results.
    if (flow.read) onReadChange(null);
    setMessage("");
    setTranscript("");
    transcriptRef.current = "";
    confidenceRef.current = 0;
    pauseCountRef.current = 0;
    lastSpeechAtRef.current = 0;
    chunksRef.current = [];
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
      setAudioUrl(null);
    }
    let stream: MediaStream | null = null;
    let micBlocked = false;
    if (recorderSupported) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        // Microphone blocked (permission denied or the host app/iframe
        // forbids it). Still try speech recognition on its own — some
        // browsers allow it even when MediaRecorder capture fails — and
        // only fall back to self-rating when neither path works.
        stream = null;
        micBlocked = true;
      }
    }
    if (micBlocked && !recognitionSupported) {
      setFallback(true);
      setMessage(
        "麦克风打不开，可自评",
      );
      return;
    }
    streamRef.current = stream;
    if (stream && recorderSupported) {
      try {
        const recorder = new MediaRecorder(stream);
        recorderRef.current = recorder;
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunksRef.current.push(event.data);
        };
        recorder.onstop = () => {
          if (!chunksRef.current.length) return;
          const blob = new Blob(chunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          const url = URL.createObjectURL(blob);
          audioUrlRef.current = url;
          setAudioUrl(url);
        };
        recorder.start();
      } catch {
        recorderRef.current = null;
      }
    }
    if (recognitionSupported) {
      try {
        const recognition = new recognitionCtor() as RecognitionLike;
        recognition.lang = accent;
        recognition.interimResults = true;
        recognition.continuous = true;
        recognition.maxAlternatives = 1;
        recognition.onresult = (event: any) => {
          let finalText = "";
          let interimText = "";
          let confidence = 0;
          for (let i = 0; i < event.results.length; i += 1) {
            const result = event.results[i];
            const alt = result?.[0];
            if (!alt) continue;
            if (result.isFinal) {
              finalText += `${alt.transcript} `;
              confidence = Math.max(confidence, alt.confidence ?? 0);
            } else {
              interimText += `${alt.transcript} `;
            }
          }
          const now = Date.now();
          if (lastSpeechAtRef.current && now - lastSpeechAtRef.current > 900) {
            pauseCountRef.current += 1;
          }
          lastSpeechAtRef.current = now;
          const text = `${finalText}${interimText}`.trim();
          transcriptRef.current = text;
          confidenceRef.current = confidence;
          setTranscript(text);
        };
        recognition.onerror = (event: any) => {
          if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
            // Recognition can never succeed without the microphone:
            // stop the recording UI instead of leaving it hanging.
            suppressScoreRef.current = true;
            recordingRef.current = false;
            setRecording(false);
            try {
              if (recorderRef.current?.state !== "inactive")
                recorderRef.current?.stop();
            } catch {
              // recorder may already have ended
            }
            streamRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
            setFallback(true);
            setMessage(
              "麦克风打不开，可自评",
            );
          } else if (event?.error === "no-speech") {
            setFallback(true);
            setMessage("没听到声音，可重录或自评");
          } else if (event?.error && event.error !== "aborted") {
            setFallback(true);
            setMessage("识别失败，可重录或自评");
          }
        };
        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        setFallback(true);
        setMessage("语音识别不可用，可自评");
      }
    } else {
      setFallback(true);
    }
    startedAtRef.current = Date.now();
    recordingRef.current = true;
    setRecording(true);
  };

  const selfRate = (rating: "good" | "ok" | "need") => {
    if (recordingRef.current) {
      suppressScoreRef.current = true;
      stopRecording();
    }
    const summary: ReadSummary = {
      target: targetKind,
      status: "self",
      transcript: transcript || undefined,
      selfRating: rating,
      message: "",
    };
    onReadChange(summary);
    onResolve(
      {
        status: rating === "need" ? "wrong" : "correct",
        attempts: Math.max(1, attemptsRef.current),
        mistakes: rating === "good" ? 0 : 1,
        penalty: rating === "good" ? 0 : rating === "ok" ? 0.5 : 1,
        detail:
          rating === "good"
            ? "跟读自评：好"
            : rating === "ok"
              ? "跟读自评：一般"
              : "跟读自评：需练",
      },
      summary,
    );
    setMessage(summary.message ?? "");
  };

  const summary = flow.read;
  const targetTokens = speechTokens(targetText);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-2 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="跟读对象">
          {(
            [
              ["title", item.kind === "word" || item.kind === "custom" ? "跟读单词" : "跟读条目"],
              ["example", "跟读例句"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              disabled={
                (value === "example" && !item.exampleEn) || recording || scoring
              }
              aria-pressed={targetKind === value}
              aria-label={label}
              onClick={() => setTargetKind(value)}
              className={`min-h-11 rounded-[8px] px-3 py-1.5 text-sm disabled:opacity-40 ${targetKind === value ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "font-medium text-[var(--dim)]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {!recognitionSupported && (
          <span className="text-xs text-[var(--dim)]">不支持语音识别</span>
        )}
      </div>

      <div className="mt-4 rounded-[16px] bg-[var(--surface-alt)] p-4">
        <p className="headword text-[20px] font-semibold leading-relaxed">
          {summary?.matched && summary.target === targetKind
            ? targetTokens.map((token, i) => (
                <span
                  key={i}
                  className={
                    summary.matched?.[i]
                      ? "text-[var(--green)]"
                      : "font-bold text-[var(--danger)] underline decoration-2 underline-offset-4"
                  }
                >
                  {token}
                  {i < targetTokens.length - 1 ? " " : ""}
                </span>
              ))
            : targetText}
        </p>
        {targetKind === "example" && item.exampleZh && (
          <p className="mt-1 text-sm text-[var(--dim)]">{item.exampleZh}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-label={`标准速听原音：${targetText}`}
            onClick={() => speak(targetText, accent, 0.92)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
          >
            <Volume2 size={15} /> 听原音
          </button>
          <button
            type="button"
            aria-label={`慢速听原音：${targetText}`}
            onClick={() => speak(targetText, accent, 0.62)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--accent)]"
          >
            <Play size={14} /> 慢速
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={scoring}
        aria-pressed={recording}
        aria-label={
          scoring
            ? "正在评分"
            : recording
              ? "停止录音并评分"
              : "开始录音跟读，可点按或长按"
        }
        onPointerDown={(event: ReactPointerEvent<HTMLButtonElement>) => {
          pressAtRef.current = Date.now();
          if (!recordingRef.current) void startRecording();
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerUp={() => {
          if (recordingRef.current && Date.now() - pressAtRef.current > 650) {
            stopRecording();
          }
        }}
        onClick={(event) => {
          // Keyboard activation has detail 0 and toggles directly.
          if (event.detail === 0) {
            if (recordingRef.current) stopRecording();
            else void startRecording();
          } else if (
            recordingRef.current &&
            Date.now() - startedAtRef.current > 450
          ) {
            // A tap while recording stops it. The click that belongs to
            // the starting tap arrives within ~450ms of recording start
            // (or before recordingRef flips), so it never stops itself.
            stopRecording();
          }
        }}
        className={`mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] px-5 py-3 text-[17px] font-semibold disabled:opacity-60 ${recording ? "bg-[var(--danger-fill)] text-white" : "bg-[var(--accent)] text-[var(--on-accent)]"}`}
      >
        {recording ? <Square size={19} /> : <Mic size={20} />}
        {scoring
          ? "正在评分…"
          : recording
            ? `录音中 ${elapsedSec} 秒`
            : summary
              ? "重新录音"
              : "录音跟读"}
      </button>
      {transcript && (
        <p className="mt-3 rounded-[12px] bg-[var(--fill)] px-3 py-2 text-sm leading-relaxed">
          <span className="font-semibold">识别：</span>
          <span className="headword">{transcript}</span>
        </p>
      )}
      {audioUrl && (
        <div className="mt-3">
          <label htmlFor={`read-playback-${entry.key}`} className="text-sm font-medium">
            回放我的发音
          </label>
          <audio
            id={`read-playback-${entry.key}`}
            aria-label="回放我的发音"
            controls
            src={audioUrl}
            className="mt-1.5 w-full"
          />
        </div>
      )}
      <div ref={feedbackRef} className="scroll-mb-32">
      {message && (
        <p role="status" className="mt-3 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm leading-relaxed text-[var(--amber)]">
          {message}
        </p>
      )}

      {summary?.status === "done" && (
        <div className="mt-4 rounded-[16px] bg-[var(--green-soft)] p-4" aria-label="跟读识别可懂度">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-lg font-bold text-[var(--green)]">
              识别匹配度 {summary.score}
              <span className="ml-2 text-sm font-medium text-[var(--dim)]">
                {summary.target === "example" ? "跟读例句" : "跟读单词"}
              </span>
            </p>
            <p className="flex items-center gap-0.5" aria-label={`${summary.stars ?? 0} 星`}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Star
                  key={i}
                  size={18}
                  aria-hidden="true"
                  className={i < (summary.stars ?? 0) ? "fill-[var(--amber-fill)] text-[var(--amber-fill)]" : "text-[var(--tertiary)]"}
                />
              ))}
            </p>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ["完整度", summary.completeness],
                ["词序匹配", summary.accuracy],
                ["语速停顿", summary.fluency],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-[12px] bg-[var(--surface)] px-2 py-2.5">
                <p className="text-xl font-bold tabular-nums">{value ?? "—"}</p>
                <p className="text-xs text-[var(--dim)]">{label}</p>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            基于语音转写的完整度与词序，只测可懂度，不是发音评分。
          </p>
          {summary.extra && summary.extra.length > 0 && (
            <p className="mt-2 text-sm text-[var(--dim)]">
              多读/未对齐：<span className="headword">{summary.extra.join(" ")}</span>
            </p>
          )}
        </div>
      )}

        <div className="mt-4">
          <p className="text-sm font-medium">自评</p>
          <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="跟读自评">
            {(
              [
                ["good", "好"],
                ["ok", "一般"],
                ["need", "需练"],
              ] as const
            ).map(([rating, label]) => (
              <button
                key={rating}
                type="button"
                aria-pressed={summary?.selfRating === rating}
                aria-label={`跟读自评${label}`}
                onClick={() => selfRate(rating)}
                className={`min-h-12 rounded-[14px] px-3 py-2 font-semibold ${summary?.selfRating === rating ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--fill)]"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ChooseStep({
  entry,
  onChooseChange,
  onResolve,
}: {
  entry: FiveStepEntry;
  onChooseChange: (choose: ChooseState | null) => void;
  onResolve: (result: StepResult) => void;
}) {
  const { item, flow } = entry;
  const accent = usePrimaryAccent();
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (flow.choose && flow.choose.phase !== "answering") {
      scrollFeedbackIntoView(feedbackRef.current);
    }
  }, [flow.choose?.phase, flow.choose?.attempts]);
  const query = useQuery({
    queryKey: ["step-options", item.kind, item.id, item.meaningsZh],
    queryFn: () =>
      api.getStepOptions({
        kind: item.kind,
        id: item.id,
        answerMeaning: item.meaningsZh,
      }),
    staleTime: Infinity,
    enabled: !flow.choose,
  });
  useEffect(() => {
    if (!flow.choose && query.data) {
      onChooseChange({
        ...query.data,
        attempts: 0,
        mistakes: 0,
        selected: null,
        phase: "answering",
        message: "",
      });
    }
    // Persist the exact option order for refresh-resume.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, flow.choose]);
  const choose = flow.choose;
  // First wrong answer: show the correct meaning briefly, then the same
  // question reappears on its own — no 「再选一次」 tap needed.
  useEffect(() => {
    if (choose?.phase !== "retry") return;
    const timer = window.setTimeout(() => {
      const options = seededShuffle(
        choose.options,
        `${item.kind}:${item.id}:retry:${choose.attempts}`,
      );
      onChooseChange({
        ...choose,
        options,
        answerIndex: options.indexOf(choose.answerText),
        selected: null,
        phase: "answering",
        message: "",
      });
    }, 1700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choose?.phase, choose?.attempts]);
  useEffect(() => {
    if (choose && choose.options.length === 0 && choose.phase === "answering") {
      onResolve({
        status: "skipped",
        attempts: 0,
        mistakes: 0,
        penalty: 0,
        detail: "无释义，选步免做",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choose?.options.length]);
  if (!choose) {
    if (query.error) {
      return (
        <div className="py-8 text-center">
          <p className="font-semibold text-[var(--danger)]">选项载入失败</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{query.error.message}</p>
          <button
            type="button"
            onClick={() => query.refetch()}
            className="mt-4 min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
          >
            重试出题
          </button>
        </div>
      );
    }
    return <Loading />;
  }
  if (choose.options.length === 0) {
    return (
      <div className="py-6 text-center">
        <p className="font-semibold">暂无释义</p>
      </div>
    );
  }
  const pick = (index: number) => {
    if (choose.phase !== "answering") return;
    const correct = index === choose.answerIndex;
    const attempts = choose.attempts + 1;
    if (correct) {
      const next: ChooseState = {
        ...choose,
        attempts,
        selected: index,
        phase: "resolved",
        message: attempts === 1 ? "答对了" : "订正后答对",
      };
      onChooseChange(next);
      onResolve({
        status: "correct",
        attempts,
        mistakes: choose.mistakes,
        penalty: choose.mistakes > 0 ? 0.5 : 0,
        detail:
          choose.mistakes > 0 ? "选步第一次答错，重现后答对" : "选步一次答对",
      });
      return;
    }
    const mistakes = choose.mistakes + 1;
    if (attempts === 1) {
      onChooseChange({
        ...choose,
        attempts,
        mistakes,
        selected: index,
        phase: "retry",
        message: `正确释义：${choose.answerText}`,
      });
    } else {
      onChooseChange({
        ...choose,
        attempts,
        mistakes,
        selected: index,
        phase: "resolved",
        message: `正确释义：${choose.answerText}`,
      });
      onResolve({
        status: "wrong",
        attempts,
        mistakes,
        penalty: 1,
        detail: "选步两次答错",
      });
    }
  };
  return (
    <div>
      {choose.promptSub && <p className="text-[13px] text-[var(--dim)]">{choose.promptSub}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 break-words text-[26px] font-bold leading-snug">
          {item.kind === "pattern" ? (
            choose.prompt
          ) : (
            <span className="headword">{choose.prompt}</span>
          )}
        </h2>
        {item.kind !== "pattern" && (
          <button
            type="button"
            aria-label={`朗读题干 ${choose.prompt}`}
            onClick={() => speak(choose.prompt, accent, 0.92)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 py-1.5 text-sm font-semibold"
          >
            <Volume2 size={15} />
          </button>
        )}
      </div>
      <div className="mt-4 grid gap-2.5" role="group" aria-label="选择正确答案">
        {choose.options.map((option, index) => {
          const isSelected = choose.selected === index;
          const isAnswer = index === choose.answerIndex;
          const showAnswer = choose.phase !== "answering" && isAnswer;
          const showWrong = choose.phase !== "answering" && isSelected && !isAnswer;
          return (
            <button
              key={`${option}-${index}`}
              type="button"
              disabled={choose.phase !== "answering"}
              aria-pressed={isSelected}
              aria-label={`选项 ${index + 1}：${option}`}
              onClick={() => pick(index)}
              className={`flex min-h-14 items-center gap-3 rounded-[16px] px-4 py-3 text-left text-[16px] leading-relaxed disabled:opacity-100 ${showAnswer ? "bg-[var(--green-soft)] font-semibold text-[var(--green)] shadow-[inset_0_0_0_2px_var(--green-fill)]" : showWrong ? "bg-[var(--danger-soft)] font-semibold text-[var(--danger)] shadow-[inset_0_0_0_2px_var(--danger-fill)]" : "bg-[var(--fill)]"}`}
            >
              <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] text-sm font-bold">
                {String.fromCharCode(65 + index)}
              </span>
              <span className={item.kind === "pattern" ? "headword" : undefined}>
                {item.kind === "pattern" ? <PatternText pattern={option} /> : option}
              </span>
              {showAnswer && <Check size={19} className="ml-auto shrink-0" />}
              {showWrong && <X size={19} className="ml-auto shrink-0" />}
            </button>
          );
        })}
      </div>
      <div ref={feedbackRef} className="scroll-mb-32">
        {choose.message && (
          <p
            role="status"
            className={`mt-3 rounded-[12px] px-3 py-2.5 text-sm leading-relaxed ${choose.phase === "resolved" && choose.mistakes === 0 ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`}
          >
            {choose.message}
            {choose.phase === "resolved" && (
              <span className="mt-1 block text-[var(--dim)]">{choose.explanation}</span>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

interface SpellBlock {
  id: string;
  text: string;
}

function spellBlocks(
  entry: FiveStepEntry,
  detail: Word | Chunk | SentencePattern | null,
  mode: "syllable" | "letter",
  accent: "en-GB" | "en-US",
): { blocks: SpellBlock[]; note: string; syllableAvailable: boolean } {
  const { item } = entry;
  const target = item.title;
  let texts: string[] = [];
  let note = "";
  let syllableAvailable = false;
  if (mode === "syllable") {
    if (item.kind === "word" && detail) {
      const word = detail as Word;
      const record =
        accent === "en-GB"
          ? word.phonics.uk.syllables.length
            ? word.phonics.uk
            : word.phonics.us
          : word.phonics.us.syllables.length
            ? word.phonics.us
            : word.phonics.uk;
      if (!record.irregular && record.syllables.length > 0) {
        texts = record.syllables.map((syl) => syl.text);
        // A single syllable block is no exercise at all (think/real/true):
        // mark syllable mode unavailable so the step falls back to
        // phonics-unit blocks instead of one whole-word block.
        syllableAvailable = texts.length >= 2;
        if (!syllableAvailable) note = "单音节词改用字母块拼装。";
      } else {
        note = "特例词不硬拆音节，改用字母块。";
      }
    } else if ((item.kind === "chunk" || item.kind === "pattern") && detail) {
      const parts =
        accent === "en-GB"
          ? (detail as Chunk | SentencePattern).phonics.uk
          : (detail as Chunk | SentencePattern).phonics.us;
      const shown = parts.length
        ? parts
        : accent === "en-GB"
          ? (detail as Chunk | SentencePattern).phonics.us
          : (detail as Chunk | SentencePattern).phonics.uk;
      if (shown.length) {
        texts = shown.flatMap((part) =>
          part.record && !part.record.irregular && part.record.syllables.length
            ? part.record.syllables.map((syl) => syl.text)
            : [part.text],
        );
        syllableAvailable = texts.length >= 2;
        note = syllableAvailable
          ? "按音节/词块拼装，空格与标点不计。"
          : "只有一个音节块，改用字母块拼装。";
      }
    }
    if (item.kind === "word" && texts.length < 2 && detail) {
      // Monosyllabic/irregular: never present one whole-word block, even
      // before the mode state catches up — use phonics units instead.
      const word = detail as Word;
      const record =
        accent === "en-GB"
          ? word.phonics.uk.syllables.length
            ? word.phonics.uk
            : word.phonics.us
          : word.phonics.us.syllables.length
            ? word.phonics.us
            : word.phonics.uk;
      const units = (record.units ?? []).map((unit) => unit.grapheme);
      texts =
        !record.irregular && units.length > 1
          ? units
          : [...target.replace(/[^A-Za-z'-]/g, "")];
      if (!note) note = "单音节词改用字母块拼装。";
    }
    if (!texts.length && item.kind !== "word" && item.kind !== "custom") {
      texts = target.split(/\s+/).filter(Boolean);
      syllableAvailable = texts.length > 1;
      note = "按词块拼装，空格与标点不计。";
    }
    if (!texts.length) {
      texts = [...target.replace(/[^A-Za-z'-]/g, "")];
      if (item.kind === "custom") note = "自定义词条无拼读数据，用字母块拼装。";
    }
  } else {
    if (item.kind === "word" && detail) {
      const word = detail as Word;
      const record =
        accent === "en-GB"
          ? word.phonics.uk.syllables.length
            ? word.phonics.uk
            : word.phonics.us
          : word.phonics.us.syllables.length
            ? word.phonics.us
            : word.phonics.uk;
      const units = (record.units ?? []).map((unit) => unit.grapheme);
      if (!record.irregular && units.length > 0) {
        texts = units;
        note = "按自然拼读字母块拼装，元音组合标红。";
      }
    }
    if (!texts.length) {
      texts = [...target.replace(/[^A-Za-z'-]/g, "")];
      note =
        item.kind === "chunk" || item.kind === "pattern"
          ? "按字母拼装，空格与标点不计。"
          : note;
    }
    // Syllable mode only counts as available with at least two blocks.
    if (item.kind === "word" && detail) {
      const word = detail as Word;
      const record =
        accent === "en-GB"
          ? word.phonics.uk.syllables.length
            ? word.phonics.uk
            : word.phonics.us
          : word.phonics.us.syllables.length
            ? word.phonics.us
            : word.phonics.uk;
      syllableAvailable = !record.irregular && record.syllables.length >= 2;
    } else if ((item.kind === "chunk" || item.kind === "pattern") && detail) {
      const parts =
        accent === "en-GB"
          ? (detail as Chunk | SentencePattern).phonics.uk
          : (detail as Chunk | SentencePattern).phonics.us;
      const shown = parts.length
        ? parts
        : accent === "en-GB"
          ? (detail as Chunk | SentencePattern).phonics.us
          : (detail as Chunk | SentencePattern).phonics.uk;
      const count = shown.reduce(
        (sum, part) =>
          sum +
          (part.record && !part.record.irregular && part.record.syllables.length
            ? part.record.syllables.length
            : 1),
        0,
      );
      syllableAvailable = count >= 2;
    } else {
      syllableAvailable = false;
    }
  }
  const cleanTexts = texts.map((text) => text.trim()).filter(Boolean);
  return {
    blocks: cleanTexts.map((text, index) => ({ id: `${index}:${text}`, text })),
    note,
    syllableAvailable,
  };
}

function SpellStep({
  entry,
  detail,
  detailLoading = false,
  onSpellChange,
  onResolve,
}: {
  entry: FiveStepEntry;
  detail: Word | Chunk | SentencePattern | null;
  detailLoading?: boolean;
  onSpellChange: (spell: SpellState) => void;
  onResolve: (result: StepResult) => void;
}) {
  const { item, flow } = entry;
  const accent = usePrimaryAccent();
  const spell = flow.spell;
  const spellRef = useRef(spell);
  spellRef.current = spell;
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (spell.message) scrollFeedbackIntoView(feedbackRef.current);
  }, [spell.message, spell.attempts]);
  const { blocks, syllableAvailable } = useMemo(
    () => spellBlocks(entry, detail, spell.mode, accent),
    [entry, detail, spell.mode, accent],
  );
  // Monosyllabic / irregular / custom items have no real syllable blocks:
  // switch to letter blocks automatically instead of showing one
  // whole-word block. Wait for detail so course entries don't switch
  // before their phonics data arrives.
  useEffect(() => {
    if (
      spell.mode === "syllable" &&
      !syllableAvailable &&
      !detailLoading &&
      spell.selected.length === 0 &&
      spell.phase === "answering"
    ) {
      onSpellChange({ ...spell, mode: "letter" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spell.mode, syllableAvailable, detailLoading]);
  // Hooks must all run before the loading early-return below: when the
  // detail arrives, this component re-renders past the return, and a hook
  // placed after it changes the hook count (React error #310).
  const pool = useMemo(
    () =>
      seededShuffle(
        blocks,
        `${item.kind}:${item.id}:${spell.mode}:${blocks.map((b) => b.text).join("|")}`,
      ),
    [blocks, item.kind, item.id, spell.mode],
  );
  if (detailLoading && !detail && item.kind !== "custom") {
    return <Loading text="正在载入拼读数据…" />;
  }
  const selectedBlocks = spell.selected
    .map((id) => blocks.find((block) => block.id === id))
    .filter((block): block is SpellBlock => Boolean(block));
  const assembled = selectedBlocks.map((block) => block.text).join(
    item.kind === "chunk" || item.kind === "pattern" ? " " : "",
  );
  const setMode = (mode: "syllable" | "letter") => {
    if (mode === spell.mode) return;
    onSpellChange({
      ...spell,
      mode,
      selected: [],
      phase: "answering",
      message: "",
      wrongIndex: null,
    });
  };
  const check = (selectedIds: string[]) => {
    const chosen = selectedIds
      .map((id) => blocks.find((block) => block.id === id))
      .filter((block): block is SpellBlock => Boolean(block));
    const assembledNow = chosen.map((block) => block.text).join(
      item.kind === "chunk" || item.kind === "pattern" ? " " : "",
    );
    const correct =
      compactAnswer(assembledNow) === compactAnswer(item.title) &&
      chosen.length === blocks.length;
    const attempts = spell.attempts + 1;
    if (correct) {
      onSpellChange({
        ...spell,
        selected: selectedIds,
        attempts,
        phase: "resolved",
        wrongIndex: null,
        message: spell.mistakes > 0 ? "订正后拼对" : "拼对了",
      });
      onResolve({
        status: "correct",
        attempts,
        mistakes: spell.mistakes,
        penalty: spell.mistakes > 0 ? 0.5 : 0,
        detail: spell.mistakes > 0 ? "拼步错后订正" : "拼步一次拼对",
      });
      return;
    }
    let wrongIndex = chosen.findIndex(
      (block, index) => block.text !== blocks[index]?.text,
    );
    if (wrongIndex < 0) wrongIndex = chosen.length;
    const mistakes = spell.mistakes + 1;
    if (attempts >= 2) {
      onSpellChange({
        ...spell,
        selected: selectedIds,
        attempts,
        mistakes,
        phase: "resolved",
        wrongIndex,
        message: `正确拼法：${item.title}`,
      });
      onResolve({
        status: "wrong",
        attempts,
        mistakes,
        penalty: 1,
        detail: "拼步两次拼错",
      });
    } else {
      onSpellChange({
        ...spell,
        selected: selectedIds,
        attempts,
        mistakes,
        phase: "answering",
        wrongIndex,
        message: `第 ${wrongIndex + 1} 块错了`,
      });
      // Auto-return the wrong tail so the learner just keeps tapping
      // blocks — no withdraw/clear taps. Skip if they already edited.
      const snapshot = selectedIds.join(",");
      window.setTimeout(() => {
        const latest = spellRef.current;
        if (latest.selected.join(",") !== snapshot || latest.phase !== "answering") return;
        onSpellChange({
          ...latest,
          selected: latest.selected.slice(0, wrongIndex),
          wrongIndex: null,
          message: "接着拼",
        });
      }, 1000);
    }
  };
  const ipa = accent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk || item.ipaUs;
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[22px] font-bold leading-snug">{item.meaningsZh}</p>
          {ipa && <p className="ipa mt-0.5 text-[15px] text-[var(--dim)]">{ipa}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="听发音"
            onClick={() =>
              speak(item.title.replace(/\.\.\./g, "").replace(/\s+/g, " ").trim(), accent, 0.92)
            }
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--accent)]"
          >
            <Volume2 size={18} />
          </button>
          {syllableAvailable && (
            <div className="flex rounded-full bg-[var(--fill)] p-[2px]" role="group" aria-label="拼步难度">
              {(
                [
                  ["syllable", item.kind === "chunk" || item.kind === "pattern" ? "词块" : "音节"],
                  ["letter", "字母"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={spell.mode === mode}
                  aria-label={`拼步难度：${label}块`}
                  onClick={() => setMode(mode)}
                  className={`min-h-9 rounded-full px-2.5 py-1 text-[13px] ${spell.mode === mode ? "bg-[var(--segmented-selected)] font-semibold shadow-sm" : "font-medium text-[var(--dim)]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div
        aria-label={`已拼：${assembled || "尚未选择"}`}
        className={`mt-4 flex min-h-[60px] flex-wrap items-center gap-1.5 rounded-[16px] bg-[var(--surface-alt)] p-3 ${spell.wrongIndex != null ? "shake" : ""}`}
      >
        {selectedBlocks.length === 0 ? (
          <span aria-hidden="true" className="px-1 tracking-[0.35em] text-[var(--tertiary)]">{"•".repeat(Math.max(1, blocks.length))}</span>
        ) : (
          selectedBlocks.map((block, index) => (
            <button
              key={block.id}
              type="button"
              disabled={spell.phase === "resolved"}
              aria-label={`撤回已拼块 ${block.text}`}
              onClick={() =>
                onSpellChange({
                  ...spell,
                  selected: spell.selected.filter((id) => id !== block.id),
                  wrongIndex: null,
                  message: "",
                })
              }
              className={`headword min-h-11 rounded-[10px] px-3 py-2 text-[18px] font-bold ${spell.wrongIndex === index ? "bg-[var(--danger-soft)] text-[var(--danger)] shadow-[inset_0_0_0_2px_var(--danger-fill)]" : "bg-[var(--accent-soft)] text-[var(--accent)]"}`}
            >
              <VowelText text={block.text} />
            </button>
          ))
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="可选拼块">
        {pool.map((block) => {
          const used = spell.selected.includes(block.id);
          return (
            <button
              key={block.id}
              type="button"
              disabled={used || spell.phase === "resolved"}
              aria-label={`选择拼块 ${block.text}`}
              aria-pressed={used}
              onClick={() => {
                const next = [...spell.selected, block.id];
                if (next.length >= blocks.length) {
                  // Last block placed: check immediately, no 检查 tap.
                  check(next);
                } else {
                  onSpellChange({
                    ...spell,
                    selected: next,
                    wrongIndex: null,
                    message: "",
                  });
                }
              }}
              className="headword min-h-12 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-[18px] font-bold disabled:opacity-30"
            >
              <VowelText text={block.text} />
            </button>
          );
        })}
      </div>
      <div ref={feedbackRef} className="scroll-mb-32">
        {spell.message && (
          <p
            role="status"
            className={`mt-3 rounded-[12px] px-3 py-2.5 text-sm leading-relaxed ${spell.phase === "resolved" && spell.mistakes === 0 ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`}
          >
            {spell.message}
          </p>
        )}
      </div>
      {spell.phase !== "resolved" && selectedBlocks.length < blocks.length && (
        <p className="mt-3 text-[13px] tabular-nums text-[var(--dim)]" aria-live="polite">
          还差 {blocks.length - selectedBlocks.length} 块
        </p>
      )}
    </div>
  );
}

function TracingCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };
  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
  return (
    <div className="mt-3">
      <div className="relative overflow-hidden rounded-[16px] bg-[var(--surface-alt)]">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-1/2 border-t border-dashed border-[var(--border)]"
        />
        <canvas
          ref={canvasRef}
          width={720}
          height={240}
          aria-label="手写练习画布"
          className="relative block h-[180px] w-full touch-none"
          onPointerDown={(event) => {
            drawingRef.current = true;
            lastRef.current = point(event);
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!drawingRef.current) return;
            const canvas = canvasRef.current;
            const ctx = canvas?.getContext("2d");
            const next = point(event);
            const last = lastRef.current;
            if (ctx && last) {
              ctx.strokeStyle = "#0a84ff";
              ctx.lineWidth = 7;
              ctx.lineCap = "round";
              ctx.lineJoin = "round";
              ctx.beginPath();
              ctx.moveTo(last.x, last.y);
              ctx.lineTo(next.x, next.y);
              ctx.stroke();
            }
            lastRef.current = next;
          }}
          onPointerUp={() => {
            drawingRef.current = false;
            lastRef.current = null;
          }}
          onPointerCancel={() => {
            drawingRef.current = false;
            lastRef.current = null;
          }}
        />
      </div>
      <div className="mt-1 flex justify-end">
        <button
          type="button"
          onClick={clear}
          className="min-h-11 px-2 text-sm font-medium text-[var(--dim)]"
        >
          清除
        </button>
      </div>
    </div>
  );
}

function WriteStep({
  entry,
  onWriteChange,
  onSentenceChange,
  onResolve,
}: {
  entry: FiveStepEntry;
  onWriteChange: (write: WriteState) => void;
  onSentenceChange: (sentence: string) => void;
  onResolve: (result: StepResult) => void;
}) {
  const { item, flow } = entry;
  const write = flow.write;
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastCheckedRef = useRef("");
  useEffect(() => {
    if (write.phase !== "resolved") inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.key]);
  const check = (value: string = write.input) => {
    if (!value.trim()) {
      setError("先输入拼写");
      return;
    }
    lastCheckedRef.current = value;
    setError("");
    const correct = normalizeAnswer(value) === normalizeAnswer(item.title);
    const attempts = write.attempts + 1;
    if (correct) {
      onWriteChange({
        ...write,
        input: value,
        attempts,
        phase: "resolved",
        message: write.mistakes > 0 ? "订正后拼对" : "拼对了",
      });
      onResolve({
        status: "correct",
        attempts,
        mistakes: write.mistakes,
        penalty: write.mistakes > 0 ? 0.5 : 0,
        detail: write.mistakes > 0 ? "写步错后订正" : "写步一次拼对",
      });
      return;
    }
    const mistakes = write.mistakes + 1;
    if (attempts >= 2) {
      onWriteChange({
        ...write,
        input: value,
        attempts,
        mistakes,
        phase: "resolved",
        message: `正确拼法：${item.title}`,
      });
      onResolve({
        status: "wrong",
        attempts,
        mistakes,
        penalty: 1,
        detail: "写步两次拼错",
      });
    } else {
      const first = item.title.replace(/[^A-Za-z]/g, "")[0] ?? "";
      onWriteChange({
        ...write,
        input: value,
        attempts,
        mistakes,
        phase: "answering",
        message: `首字母 ${first} · ${item.title.replace(/[^A-Za-z]/g, "").length} 个字母，再写一次`,
      });
    }
  };
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[22px] font-bold leading-snug">{item.meaningsZh}</p>
          {(item.ipaUk || item.ipaUs) && (
            <p className="ipa mt-0.5 text-[15px] text-[var(--dim)]">
              {item.ipaUk && `英 ${item.ipaUk}`}
              {item.ipaUk && item.ipaUs && " · "}
              {item.ipaUs && `美 ${item.ipaUs}`}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="听发音"
          onClick={() => speak(item.title, undefined, 0.92)}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--accent)]"
        >
          <Volume2 size={18} />
        </button>
      </div>
      <label htmlFor={`write-input-${entry.key}`} className="sr-only">
        拼写
      </label>
      <input
        ref={inputRef}
        id={`write-input-${entry.key}`}
        aria-label={`拼写 ${item.meaningsZh}`}
        aria-invalid={Boolean(error) || (write.mistakes > 0 && write.phase === "answering")}
        value={write.input}
        disabled={write.phase === "resolved"}
        onChange={(event) => {
          const value = event.target.value;
          setError("");
          onWriteChange({ ...write, input: value, message: "" });
          // Full length reached: judge immediately, no 检查 tap. A wrong
          // full-length string is remembered so editing it re-judges.
          const targetLen = compactAnswer(item.title).length;
          if (
            write.phase === "answering" &&
            compactAnswer(value).length >= targetLen &&
            value !== lastCheckedRef.current
          ) {
            check(value);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && write.phase !== "resolved") check();
        }}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder="Type the word…"
        className={`headword mt-4 min-h-14 w-full rounded-[16px] bg-[var(--fill)] px-4 py-3 text-[20px] outline-none focus:ring-2 disabled:opacity-60 ${write.mistakes > 0 && write.phase === "answering" ? "text-[var(--danger)] ring-2 ring-[var(--danger-fill)]/50" : "focus:ring-[var(--accent)]/40"}`}
      />
      {error && (
        <p role="alert" className="mt-1.5 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      {write.message && (
        <p
          role="status"
          className={`mt-3 rounded-[12px] px-3 py-2.5 text-sm leading-relaxed ${write.phase === "resolved" && write.mistakes === 0 ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`}
        >
          {write.message}
        </p>
      )}
      <div className="mt-3 flex items-center gap-2">
        {write.phase !== "resolved" && (
          <span className="text-[13px] tabular-nums text-[var(--dim)]" aria-live="polite">
            还差 {Math.max(0, compactAnswer(item.title).length - compactAnswer(write.input).length)} 个字母
          </span>
        )}
        <button
          type="button"
          aria-pressed={write.showCanvas}
          aria-label={write.showCanvas ? "收起手写练习" : "打开手写练习"}
          onClick={() => onWriteChange({ ...write, showCanvas: !write.showCanvas })}
          className="ml-auto inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-[var(--dim)]"
        >
          <PenLine size={15} /> {write.showCanvas ? "收起手写" : "手写"}
        </button>
      </div>
      {write.showCanvas && <TracingCanvas />}
      <details className="mt-4">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium text-[var(--accent)]">
          造句（可选）
        </summary>
      <label htmlFor={`write-sentence-${entry.key}`} className="sr-only">
        造句
      </label>
      <textarea
        id={`write-sentence-${entry.key}`}
        aria-label="造句"
        value={flow.sentence}
        onChange={(event) => onSentenceChange(event.target.value)}
        rows={2}
        {...FIELDS.gradeItem.sentence}
        placeholder="Type your sentence…"
        className="headword mt-1.5 w-full rounded-[16px] bg-[var(--fill)] p-3.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
      />
      </details>
    </div>
  );
}

const TASK_LABELS: Record<TaskType, string> = {
  shadowing: "影子跟读",
  speaking: "口语练习",
  writing: "写作练习",
  phonics: "拼读判型",
  confusable: "易混辨析",
  longSentence: "长句拆解",
  listening: "听力练习",
  generic: "任务练习",
  morphology: "词根词缀",
  sentence: "句子练习",
  passage: "短文精读",
  dialogue: "情景对话",
  reading: "阅读五步",
  syntax: "造句法",
  function: "功能词表",
  connectors: "连接词表",
};

/**
 * 任务条目学步：标题 + 任务说明 + 专用练习。判分题（拼读/易混/长句）
 * 说明与例句里就是答案，完成前隐藏、完成后展开对照；口语/写作/通用
 * 说明即任务要求，直接显示。完成自动进结算，结算页可回看重做。
 */
function TaskStep({
  entry,
  type,
  onComplete,
  onRedo,
}: {
  entry: FiveStepEntry;
  type: TaskType;
  onComplete: (c: TaskCompletion) => void;
  onRedo: () => void;
}) {
  const { item, flow } = entry;
  const done = flow.results.learn;
  const hideInstructions = taskHidesInstructions(type) && !done;
  return (
    <div>
      {(item.unitTitle || item.facet) && (
        <p className="mb-2 text-[13px] text-[var(--dim)]">
          {[item.unitTitle, TASK_LABELS[type], item.isNew ? "新学" : "到期抽查"]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 flex-1 break-words text-[28px] font-bold leading-[1.25]">
          {item.title}
        </h2>
        <FamiliarityMarks
          familiarity={item.progress?.familiarity}
          confidence={item.progress?.confidence}
          status={item.progress?.status}
          dueAt={item.progress?.dueAt}
          legacySchedule={item.progress?.legacySchedule}
          size="sm"
        />
      </div>
      {!hideInstructions && item.meaningsZh && !detectSkillChain(item) && (
        <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--dim)]">
          {oneLineHint(item.meaningsZh, "")}
        </p>
      )}
      {!hideInstructions && (item.meaningsZh.length > 72 || item.note || item.exampleEn) && (
        <details className="mt-1">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-[var(--accent)]">
            说明
          </summary>
          {item.meaningsZh && (
            <p className="text-[15px] leading-relaxed">{item.meaningsZh}</p>
          )}
          {item.note && (
            <p className="mt-2 rounded-[12px] bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--accent)]">
              {item.note}
            </p>
          )}
          {item.exampleEn && type !== "writing" && (
            <p className="headword mt-2 text-[15px] leading-relaxed text-[var(--dim)]">
              {item.exampleEn}
            </p>
          )}
        </details>
      )}
      <div className="hairline-t mt-4 pt-4">
        {done ? (
          <div>
            <p className="flex items-center gap-2 font-semibold text-[var(--green)]">
              <Check size={18} aria-hidden="true" /> {done.detail}
            </p>
            <button
              type="button"
              onClick={onRedo}
              aria-label="重新练习本条"
              className="mt-2 inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-[var(--accent)]"
            >
              重新练习
            </button>
          </div>
        ) : (
          <TaskPractice
            key={`${entry.key}:${flow.taskMeta ? "done" : "todo"}`}
            item={item}
            type={type}
            onComplete={onComplete}
          />
        )}
      </div>
    </div>
  );
}

export function FiveStepSession({
  sessionKey,
  title,
  backLabel,
  initialEntries,
  emptyState,
  doneTitle,
  againLabel,
  paused = false,
  clearSessionOnExit = false,
  extraControls,
  doneExtra,
  onExit,
  onAgain,
  onGrade,
  onEasyRefill,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  sessionKey: string;
  title: string;
  backLabel: string;
  initialEntries: FiveStepEntry[] | null;
  emptyState: ReactNode;
  doneTitle: string;
  doneHint: string;
  againLabel: string;
  paused?: boolean;
  /**
   * 显式退出即清会话快照（五表判分：未结算退出重进重新层内洗牌
   * 取条，不恒定同一组；刷新/切走仍可恢复，已结算进度不回退）。
   */
  clearSessionOnExit?: boolean;
  extraControls?: (ctx: {
    index: number;
    resetSession: () => void;
  }) => ReactNode;
  /** 只在完成页渲染（如单元徽章检查），克制庆祝。 */
  doneExtra?: ReactNode;
  onExit: () => void;
  onAgain: () => void;
  onGrade: (
    entry: FiveStepEntry,
    grade: Grade,
    sentence: string,
    responseMs: number | null,
    depth: Depth,
    extra?: {
      spokeCorrect?: boolean;
      mistakes?: ("choose" | "spell" | "read" | "write")[];
      taskMeta?: TaskCompletion["meta"];
      taskErrors?: TaskError[];
    },
  ) => Promise<GradeOutcome>;
  onEasyRefill?: (
    entries: FiveStepEntry[],
  ) => Promise<FiveStepEntry | null>;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const home = useQuery({
    queryKey: ["home", today],
    queryFn: () =>
      api.getHome({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
    staleTime: 30_000,
  });
  const intensity = home.data?.settings.learningIntensity ?? "auto";
  const readStepEnabled = home.data?.settings.readStepEnabled ?? true;
  const autoReadEnabled = home.data?.settings.autoReadEnabled ?? true;
  const [entries, setEntries] = useState<FiveStepEntry[] | null>(null);
  const [index, setIndex] = useState(0);
  const [viewingIndex, setViewingIndex] = useState<number | null>(null);
  const [results, setResults] = useState<Record<Grade, number>>({
    again: 0,
    hard: 0,
    good: 0,
    easy: 0,
  });
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [notice, setNotice] = useTransientNotice();
  const [showMenu, setShowMenu] = useState(false);
  const [restoreInvalid, setRestoreInvalid] = useState(false);
  const timer = useRecallTimer(paused);
  const pendingSnapshot = useRef<Omit<HistorySnapshot, "logId"> | null>(null);
  const [pendingAdvance, setPendingAdvance] = useState<StepKey | null>(null);
  const advanceTimer = useRef<number | null>(null);
  const spokenRef = useRef<Set<string>>(new Set());
  const swipeX = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    },
    [],
  );

  const snapshot: SessionSnapshot | null =
    entries && entries.length > 0
      ? {
          localDate: today,
          version: 2,
          entries: entries.map(stripDetail),
          index,
          viewingIndex,
          results,
          history: history.map((snap) => ({
            ...snap,
            entries: snap.entries.map(stripDetail),
          })),
        }
      : null;
  const session = useSessionSnapshot(sessionKey, snapshot, (snap) => {
    if ((snap as SessionSnapshot).version !== 2 || !Array.isArray(snap.entries)) {
      setRestoreInvalid(true);
      return;
    }
    setEntries(snap.entries);
    setIndex(snap.index);
    setViewingIndex(snap.viewingIndex ?? null);
    setResults(snap.results);
    setHistory(snap.history ?? []);
    setNotice("已恢复上次位置");
  });

  useEffect(() => {
    if (
      session.ready &&
      (!session.restored || restoreInvalid) &&
      entries === null &&
      initialEntries !== null
    ) {
      setEntries(
        initialEntries.map((entry, i) => ({
          ...entry,
          key: `${entry.key}:${i}`,
        })),
      );
      timer.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.ready, session.restored, restoreInvalid, entries, initialEntries]);

  // Global intensity preference applies to untouched, ungraded items;
  // a card-level depth change is remembered for that item.
  useEffect(() => {
    if (!entries || !home.data) return;
    let changed = false;
    const next = entries.map((entry, i) => {
      if (i < index || entry.flow.depthTouched || entry.flow.completedGrade) {
        return entry;
      }
      const depth =
        intensity === "auto"
          ? asDepth(entry.item.suggestedDepth)
          : (intensity as Depth);
      if (depth === entry.flow.depth) return entry;
      changed = true;
      return { ...entry, flow: { ...entry.flow, depth } };
    });
    if (changed) setEntries(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home.data, intensity, index]);

  const current = entries?.[index];
  const viewing =
    viewingIndex != null ? entries?.[viewingIndex] : undefined;
  const shown = viewing ?? current;
  const steps = current
    ? requiredSteps(current.item, current.flow.depth, readStepEnabled)
    : [];
  const shownSteps = shown
    ? requiredSteps(shown.item, shown.flow.depth, readStepEnabled)
    : [];

  // If depth/read-setting changes remove the current step, move to the
  // first incomplete required step (or settlement).
  useEffect(() => {
    if (!current || viewing) return;
    const step = current.flow.currentStep;
    if (step !== "settle" && !steps.includes(step)) {
      const nextStep =
        steps.find((candidate) => !current.flow.results[candidate]) ?? "settle";
      setEntries((prev) =>
        prev
          ? prev.map((entry, i) =>
              i === index
                ? { ...entry, flow: { ...entry.flow, currentStep: nextStep } }
                : entry,
            )
          : prev,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.flow.currentStep, steps.join(","), viewingIndex]);

  const detailQuery = useQuery({
    queryKey: ["five-detail", shown?.item.kind, shown?.item.id],
    enabled: Boolean(shown && !shown.item.detail && shown.item.kind !== "custom"),
    queryFn: async () => {
      if (!shown) return null;
      if (shown.item.kind === "word") {
        const res = await api.getWord({ wordId: Number(shown.item.id) });
        return { detail: res.word, progress: res.progress };
      }
      if (shown.item.kind === "chunk") {
        const res = await api.getChunk({ chunkId: shown.item.id });
        return { detail: res.chunk, progress: res.progress };
      }
      const res = await api.getPattern({ patternId: shown.item.id });
      return { detail: res.pattern, progress: res.progress };
    },
    staleTime: 0,
  });
  const shownDetail = shown?.item.detail ?? detailQuery.data?.detail ?? null;

  // 学步自动朗读 (setting, default on): new items read on entry, due
  // items read once revealed — no tap needed to hear the word.
  useEffect(() => {
    if (!autoReadEnabled || !current || viewing) return;
    if (current.flow.currentStep !== "learn" || !current.flow.revealed) return;
    if (classifyTask(current.item) || detectSkillChain(current.item)) return;
    const key = `${current.key}:learn`;
    if (spokenRef.current.has(key)) return;
    spokenRef.current.add(key);
    speak(
      current.item.title.replace(/\.\.\./g, "").replace(/\s+/g, " ").trim(),
      undefined,
      0.92,
    );
  }, [autoReadEnabled, current?.key, current?.flow.currentStep, current?.flow.revealed, viewingIndex]);

  // Cross-session reconciliation: a snapshot entry that was settled in
  // another entry point (course / today / chunk / pattern) must not be
  // learned twice. When fresh detail shows global progress for a still
  // ungraded "new" item, mark it synced and advance.
  useEffect(() => {
    if (!current || viewing || !detailQuery.data?.progress?.familiarity) return;
    if (!current.item.isNew || current.flow.completedGrade) return;
    if (shown?.item.id !== current.item.id) return;
    const confidence = detailQuery.data.progress.confidence;
    const grade: Grade =
      confidence === "high"
        ? "easy"
        : confidence === "midHigh"
          ? "good"
          : confidence === "midLow"
            ? "hard"
            : "again";
    setEntries((prev) => {
      if (!prev) return prev;
      const next = prev.map((entry, i) =>
        i === index
          ? {
              ...entry,
              item: {
                ...entry.item,
                progress: detailQuery.data!.progress as typeof entry.item.progress,
              },
              flow: {
                ...entry.flow,
                completedGrade: grade,
                results: {
                  ...entry.flow.results,
                  learn: {
                    status: "correct" as const,
                    attempts: 0,
                    mistakes: 0,
                    penalty: 0,
                    detail: "已在其他入口学过，全局进度自动同步，不重复学",
                  },
                },
              },
            }
          : entry,
      );
      const nextIndex = next.findIndex(
        (entry, i) => i > index && !entry.flow.completedGrade,
      );
      if (nextIndex >= 0) setIndex(nextIndex);
      else setIndex(next.length);
      return next;
    });
    setNotice("已在其他入口学过，已同步");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailQuery.data, current?.item.id, viewingIndex]);

  const updateCurrentFlow = (updater: (flow: FlowState) => FlowState) => {
    setEntries((prev) =>
      prev
        ? prev.map((entry, i) =>
            i === index ? { ...entry, flow: updater(entry.flow) } : entry,
          )
        : prev,
    );
  };

  const nextIncomplete = (
    flow: FlowState,
    required: StepKey[],
    after?: StepKey,
  ): StepKey | "settle" => {
    const start = after ? required.indexOf(after) + 1 : 0;
    for (let i = start; i < required.length; i += 1) {
      const step = required[i]!;
      if (!flow.results[step]) return step;
    }
    const wrapEnd = after ? required.indexOf(after) : start;
    for (let i = 0; i < wrapEnd; i += 1) {
      const step = required[i]!;
      if (!flow.results[step]) return step;
    }
    return "settle";
  };

  // Answering a step records it AND moves on by itself after a short
  // feedback beat — correct ~650ms, wrong (see the answer) ~1700ms.
  // Manual navigation during the beat cancels the auto-advance.
  const scheduleAdvance = (step: StepKey, delay: number) => {
    if (!current) return;
    const entryKey = current.key;
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    setPendingAdvance(step);
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null;
      setPendingAdvance(null);
      setEntries((prev) => {
        if (!prev) return prev;
        const entry = prev[index];
        if (!entry || entry.key !== entryKey) return prev;
        if (entry.flow.currentStep !== step) return prev;
        const required = requiredSteps(entry.item, entry.flow.depth, readStepEnabled);
        return prev.map((e, i) =>
          i === index
            ? {
                ...e,
                flow: {
                  ...e.flow,
                  currentStep: nextIncomplete(e.flow, required, step),
                },
              }
            : e,
        );
      });
    }, delay);
  };

  const resolveStep = (step: StepKey, result: StepResult) => {
    if (!current) return;
    updateCurrentFlow((flow) => ({
      ...flow,
      results: { ...flow.results, [step]: result },
    }));
    scheduleAdvance(step, result.status === "wrong" ? 1700 : 650);
  };

  // Tapping a completed step chip redoes it fresh (result cleared so the
  // suggested grade recomputes); 上一步 only views without wiping.
  const redoStep = (step: StepKey) => {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    setPendingAdvance(null);
    updateCurrentFlow((flow) => {
      if (!flow.results[step] || flow.currentStep === step) {
        return { ...flow, currentStep: step };
      }
      const results = { ...flow.results };
      delete results[step];
      return {
        ...flow,
        results,
        currentStep: step,
        selectedGrade: null,
        ...(step === "choose" ? { choose: null } : {}),
        ...(step === "spell"
          ? {
              spell: {
                ...flow.spell,
                selected: [],
                attempts: 0,
                mistakes: 0,
                phase: "answering" as const,
                message: "",
                wrongIndex: null,
              },
            }
          : {}),
        ...(step === "write"
          ? {
              write: {
                ...flow.write,
                input: "",
                attempts: 0,
                mistakes: 0,
                phase: "answering" as const,
                message: "",
              },
            }
          : {}),
        ...(step === "read" ? { read: null } : {}),
        ...(step === "learn"
          ? { taskMeta: null, taskErrors: [], taskSuggested: null, taskSpoke: false }
          : {}),
      };
    });
  };

  const goNext = () => {
    if (!current) return;
    const step = current.flow.currentStep;
    if (step === "settle") return;
    if (step === "learn" && !current.flow.results.learn) {
      if (classifyTask(current.item) || detectSkillChain(current.item)) return;
      if (!current.flow.revealed) return;
      const flow: FlowState = {
        ...current.flow,
        results: {
          ...current.flow.results,
          learn: {
            status: "done",
            attempts: 1,
            mistakes: 0,
            penalty: 0,
            detail: "已学习释义、例句与详解",
          },
        },
      };
      updateCurrentFlow(() => ({
        ...flow,
        currentStep: nextIncomplete(flow, steps, "learn"),
      }));
      return;
    }
    updateCurrentFlow((flow) => ({
      ...flow,
      currentStep: nextIncomplete(flow, steps, step),
    }));
  };

  const skipStep = () => {
    if (!current) return;
    const step = current.flow.currentStep;
    if (step === "settle") return;
    const penalty = step === "learn" ? 1 : 0.5;
    const flow: FlowState = {
      ...current.flow,
      results: {
        ...current.flow.results,
        [step]: {
          status: "skipped",
          attempts: 0,
          mistakes: 0,
          penalty,
          detail: `跳过${STEP_LABELS[step]}步`,
        },
      },
    };
    updateCurrentFlow(() => ({
      ...flow,
      currentStep: nextIncomplete(flow, steps, step),
    }));
  };

  const goBackStep = () => {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    setPendingAdvance(null);
    if (!current) return;
    const step = current.flow.currentStep;
    const position = step === "settle" ? steps.length : steps.indexOf(step);
    const previous = steps[position - 1];
    if (!previous) return;
    updateCurrentFlow((flow) => ({ ...flow, currentStep: previous }));
  };

  const [autoGradeFailedKey, setAutoGradeFailedKey] = useState<string | null>(null);
  const autoGradeAttempted = useRef<string | null>(null);
  const grade = useMutation({
    mutationFn: async ({
      grade: chosen,
      shortcut = false,
    }: {
      grade: Grade;
      shortcut?: boolean;
    }) => {
      if (!entries || !current) throw new Error("当前没有可结算的条目");
      pendingSnapshot.current = {
        label: current.item.title,
        entries,
        index,
        results,
      };
      const mistakes = (["choose", "spell", "read", "write"] as const).filter(
        (step) => (current.flow.results[step]?.mistakes ?? 0) > 0,
      );
      const readScore = current.flow.read?.score;
      const spokeCorrect =
        (readScore !== undefined && readScore >= 60) ||
        current.flow.read?.selfRating === "good" ||
        Boolean(current.flow.taskSpoke);
      const outcome = await onGrade(
        current,
        chosen,
        current.flow.sentence.trim(),
        current.flow.recallMs,
        current.flow.depth,
        {
          spokeCorrect,
          mistakes: [...mistakes],
          ...(current.flow.taskMeta ? { taskMeta: current.flow.taskMeta } : {}),
          ...(current.flow.taskErrors?.length
            ? { taskErrors: current.flow.taskErrors }
            : {}),
        },
      );
      return { outcome, chosen, shortcut };
    },
    onSuccess: async ({ outcome, chosen, shortcut }) => {
      if (!entries || !current) return;
      if (pendingSnapshot.current && outcome.logId > 0) {
        const snap = pendingSnapshot.current;
        setHistory((prev) => [...prev, { ...snap, logId: outcome.logId }]);
      }
      pendingSnapshot.current = null;
      setResults((prev) => ({ ...prev, [chosen]: prev[chosen] + 1 }));
      const completedFlow: FlowState = shortcut
        ? {
            ...current.flow,
            results: {
              ...current.flow.results,
              learn: current.flow.results.learn ?? {
                status: "done",
                attempts: 1,
                mistakes: 0,
                penalty: 0,
                detail: "掌握快捷结算",
              },
            },
            completedGrade: chosen,
            completedLogId: outcome.logId,
          }
        : {
            ...current.flow,
            completedGrade: chosen,
            completedLogId: outcome.logId,
          };
      let next = entries.map((entry, i) =>
        i === index
          ? {
              ...entry,
              item: {
                ...entry.item,
                progress: {
                  ...outcome.progress,
                  mySentence:
                    current.flow.sentence.trim() ||
                    entry.item.progress?.mySentence ||
                    null,
                },
                gradePreviews: outcome.gradePreviews,
              },
              flow: completedFlow,
            }
          : entry,
      );
      if (chosen === "again" && current.requeues < 1) {
        const requeueItem: FiveStepItem = {
          ...current.item,
          isNew: false,
          progress: {
            ...outcome.progress,
            mySentence:
              current.flow.sentence.trim() ||
              current.item.progress?.mySentence ||
              null,
          },
          gradePreviews: outcome.gradePreviews,
        };
        const requeue = fiveStepEntry(requeueItem, current.requeues + 1);
        requeue.key = `${requeue.key}:${next.length}`;
        requeue.flow.depth = current.flow.depth;
        requeue.flow.depthTouched = current.flow.depthTouched;
        next = [...next, requeue];
      }
      if (chosen === "easy" && onEasyRefill) {
        try {
          const refill = await onEasyRefill(next);
          if (refill) {
            refill.key = `${refill.key}:${next.length}`;
            next = [...next, refill];
          }
        } catch {
          // 补位失败不影响已保存的评分
        }
      }
      setEntries(next);
      setIndex(index + 1);
      setViewingIndex(null);
      setNotice(
        outcome.nextLabel ? `已结算 · ${outcome.nextLabel}` : "已结算",
      );
      timer.reset();
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-detail"] });
    },
    onError: (error) => {
      setNotice(`评分保存失败：${error.message}，可点下方四格手动结算`);
      if (current) setAutoGradeFailedKey(current.key);
    },
  });

  // 技能/任务条目自动结算：练习完成即按判分建议入账并自动下一条，
  // 不让用户再做四格选择；失败停留结算页手动兜底，撤销仍在顶部。
  const isTaskEntry = Boolean(
    current && (classifyTask(current.item) || detectSkillChain(current.item)),
  );
  useEffect(() => {
    if (!current || !isTaskEntry) return;
    if (current.flow.currentStep !== "settle") return;
    if (!current.flow.taskMeta || current.flow.completedGrade) return;
    if (grade.isPending || autoGradeFailedKey === current.key) return;
    if (autoGradeAttempted.current === current.key) return;
    const key = current.key;
    const chosen = suggestedGrade(current.flow, requiredSteps(current.item, current.flow.depth, true));
    const t = window.setTimeout(() => {
      if (autoGradeAttempted.current === key) return;
      autoGradeAttempted.current = key;
      grade.mutate({ grade: chosen });
    }, 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key, current?.flow.currentStep, current?.flow.taskMeta, isTaskEntry, grade.isPending, autoGradeFailedKey]);

  const undo = useMutation({
    mutationFn: (snap: HistorySnapshot) => api.undoGrade({ logId: snap.logId }),
    onSuccess: (_data, snap) => {
      setHistory((prev) => prev.slice(0, -1));
      setEntries(snap.entries);
      setIndex(snap.index);
      setViewingIndex(null);
      setResults(snap.results);
      timer.reset();
      setNotice("已撤销结算");
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-detail"] });
    },
    onError: (error) => setNotice(`撤销失败：${error.message}`),
  });

  const lastHistory = history[history.length - 1];
  const undoButton = lastHistory ? (
    <button
      type="button"
      disabled={undo.isPending || grade.isPending}
      onClick={() => undo.mutate(lastHistory)}
      aria-label="撤销上一步"
      className="inline-flex min-h-12 items-center gap-1 px-1 text-[15px] font-medium text-[var(--accent)] disabled:opacity-50"
    >
      <Undo2 size={16} /> 撤销
    </button>
  ) : null;
  const done = Boolean(entries && entries.length > 0 && index >= entries.length);
  const exit = () => {
    // 等清除落库再退出：否则重进时恢复请求可能读到未删的旧快照，
    // 未结算退出重进仍是同一组（五表判分层内洗牌被恢复抵消）。
    void (async () => {
      if (done || clearSessionOnExit) await session.clear();
      onExit();
    })();
  };
  const header = (
    <NavHeader
      title={title}
      backLabel={backLabel}
      onBack={exit}
      right={
        <span className="flex items-center">
          {undoButton}
          <button
            type="button"
            aria-label="学习选项"
            aria-expanded={showMenu}
            onClick={() => setShowMenu((v) => !v)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--accent)]"
          >
            <MoreHorizontal size={22} />
          </button>
        </span>
      }
    />
  );
  const menuPanel = showMenu ? (
    <div
      className="mt-2 rounded-[16px] bg-[var(--surface)] px-4 py-3"
      role="group"
      aria-label="学习选项"
    >
      {current &&
        !viewing &&
        (current.item.kind === "word" || current.item.kind === "custom") &&
        !classifyTask(current.item) && !detectSkillChain(current.item) && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-[var(--dim)]">本词强度</span>
            <div className="grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="本词学习深度">
              {(["D1", "D2", "D3"] as Depth[]).map((depth) => (
                <button
                  key={depth}
                  type="button"
                  aria-pressed={current.flow.depth === depth}
                  aria-label={`${depth} ${depth === "D1" ? "识别，学加选" : depth === "D2" ? "理解，学读选拼" : "深学，五步加造句"}`}
                  onClick={() =>
                    updateCurrentFlow((flow) => ({
                      ...flow,
                      depth,
                      depthTouched: true,
                      selectedGrade: null,
                    }))
                  }
                  className={`min-h-10 rounded-[8px] px-3 py-1 text-sm ${current.flow.depth === depth ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "font-medium text-[var(--dim)]"}`}
                >
                  {depth} {depth === "D1" ? "识别" : depth === "D2" ? "理解" : "深学"}
                </button>
              ))}
            </div>
          </div>
        )}
      {extraControls?.({ index, resetSession: () => session.clear() })}
      {!readStepEnabled &&
        current &&
        (current.item.kind === "word" || current.item.kind === "custom") &&
        current.flow.depth !== "D1" && (
          <p className="mt-1 text-xs text-[var(--dim)]">读步已关闭</p>
        )}
    </div>
  ) : null;
  const wrap =
    "mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[980px] lg:px-8";

  if (!session.ready || entries === null) {
    return (
      <div className={wrap}>
        {header}
        <Loading />
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <div className={wrap}>
        {header}
        {emptyState}
      </div>
    );
  }

  // 极简队列：只留计数 + 细进度 + 状态点，绝不显示词条文字——
  // 拼/写/选时当前词（及未学词）出现在顶部等于直接给答案。
  // 已完成点可点回看（同词重现测验中时回看被遮，见 viewingBlocked）。
  const queueBar = (
    <div className="flex items-center gap-2.5 pt-2">
      <span
        className="shrink-0 text-[13px] font-medium tabular-nums text-[var(--dim)]"
        aria-label={`本组进度 ${Math.min(index + (done ? 0 : 1), entries.length)} / ${entries.length}`}
      >
        {Math.min(index + (done ? 0 : 1), entries.length)}/{entries.length}
      </span>
      <div className="min-w-0 flex-1">
        <ProgressBar value={index} total={entries.length} />
      </div>
      <div
        className="flex max-w-[46%] shrink-0 items-center gap-1 overflow-x-auto py-0.5"
        role="group"
        aria-label="本组进度点，已完成可回看"
      >
        {entries.map((entry, i) => {
          const completed = i < index;
          const isCurrent = i === index && !done;
          const isViewing = viewingIndex === i;
          const enabled = completed || isCurrent;
          return (
            <button
              key={entry.key}
              type="button"
              disabled={!enabled}
              aria-current={isCurrent || isViewing ? "true" : undefined}
              aria-label={
                completed
                  ? `回看已完成第 ${i + 1} 条`
                  : isCurrent
                    ? `当前第 ${i + 1} 条`
                    : `未学第 ${i + 1} 条`
              }
              onClick={() => setViewingIndex(completed ? i : null)}
              className="flex min-h-6 min-w-5 shrink-0 items-center justify-center"
            >
              <span
                aria-hidden="true"
                className={`block rounded-full ${
                  isViewing
                    ? "h-2.5 w-2.5 bg-[var(--accent)]"
                    : isCurrent
                      ? "h-2.5 w-2.5 bg-[var(--accent)] shadow-[0_0_0_3px_var(--accent-soft)]"
                      : completed
                        ? "h-2 w-2 bg-[var(--green-fill)]"
                        : "h-2 w-2 bg-[var(--fill-strong)]"
                }`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );

  if (done && !viewing) {
    return (
      <div className={`${wrap} pb-6 md:pb-10`}>
        {header}
        {queueBar}
        {notice && (
          <p role="status" className="mt-2 rounded-[10px] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] text-[var(--accent)]">
            {notice}
          </p>
        )}
        <div className="mt-3 rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green-fill)] text-white">
            <Check size={28} />
          </span>
          <p className="mt-3 text-lg font-semibold">{doneTitle}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            忘了 {results.again} · 模糊 {results.hard} · 记得 {results.good} · 秒懂{" "}
            {results.easy}
          </p>
          {doneExtra}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={exit}
              className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
            >
              返回
            </button>
            {lastHistory && (
              <button
                type="button"
                disabled={undo.isPending}
                onClick={() => undo.mutate(lastHistory)}
                className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold disabled:opacity-50"
              >
                <Undo2 size={16} /> 撤销上一步
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                session.clear();
                onAgain();
              }}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold"
            >
              {againLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!shown) {
    return (
      <div className={wrap}>
        {header}
        <Loading />
      </div>
    );
  }

  const revealCurrent = () => {
    const recallMs = timer.lock();
    updateCurrentFlow((flow) => ({
      ...flow,
      revealed: true,
      recallMs: flow.recallMs ?? recallMs,
    }));
  };
  const openDetail = () => {
    if (shown.item.kind === "word") onOpenWord?.(Number(shown.item.id));
    else if (shown.item.kind === "chunk") onOpenChunk?.(shown.item.id);
    else if (shown.item.kind === "pattern") onOpenPattern?.(shown.item.id);
  };
  const canOpenDetail =
    shown.item.kind !== "custom" &&
    Boolean(
      shown.item.kind === "word"
        ? onOpenWord
        : shown.item.kind === "chunk"
          ? onOpenChunk
          : onOpenPattern,
    );
  const currentStep = current?.flow.currentStep ?? "learn";
  const currentStepPosition =
    currentStep === "settle" ? steps.length : steps.indexOf(currentStep);
  const suggested = current ? suggestedGrade(current.flow, steps) : "good";
  const selectedGrade = current?.flow.selectedGrade ?? suggested;
  const stepResolved =
    currentStep !== "settle" &&
    Boolean(current?.flow.results[currentStep as StepKey]);
  // 同词重现时回看上一轮会露答案：学/读/选/拼/写全步遮盖，结算后才可回看。
  const viewingBlocked = Boolean(
    viewing &&
      current &&
      !done &&
      viewing.item.kind === current.item.kind &&
      viewing.item.id === current.item.id &&
      currentStep !== "settle",
  );

  return (
    <div className={`${wrap} pb-6 md:pb-10`}>
      {header}
      {menuPanel}
      {queueBar}
      {notice && (
        <p
          role="status"
          className="mt-2 rounded-[10px] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] text-[var(--accent)]"
        >
          {notice}
        </p>
      )}

      {!viewing && current && steps.length > 1 && (
        <div
          className="mt-2 grid gap-1"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
          role="group"
          aria-label={`五步进度：${steps.map((step) => `${STEP_LABELS[step]}${current.flow.results[step] ? "已完成" : step === currentStep ? "当前" : "未完成"}`).join("，")}`}
        >
          {steps.map((step, i) => {
            const result = current.flow.results[step];
            const active = currentStep === step;
            const enabled = i <= currentStepPosition || Boolean(result);
            return (
              <button
                key={step}
                type="button"
                disabled={!enabled}
                aria-current={active ? "step" : undefined}
                aria-label={`${STEP_LABELS[step]}步${result ? `，${resultLabel(result)}，点选重做` : active ? "，当前步" : "，未完成"}`}
                onClick={() => redoStep(step)}
                className={`flex min-h-9 items-center justify-center rounded-full px-1 py-1 text-[13px] font-semibold disabled:opacity-60 ${active ? "bg-[var(--accent)] text-[var(--on-accent)]" : result?.status === "skipped" ? "bg-[var(--amber-soft)] text-[var(--amber)]" : result?.status === "wrong" ? "bg-[var(--danger-soft)] text-[var(--danger)]" : result ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--fill)] text-[var(--dim)]"}`}
              >
                <span className="flex items-center gap-1">
                  {result && result.status !== "skipped" && result.status !== "wrong" ? (
                    <Check size={13} aria-hidden="true" />
                  ) : result?.status === "wrong" ? (
                    <X size={13} aria-hidden="true" />
                  ) : result?.status === "skipped" ? (
                    <SkipForward size={13} aria-hidden="true" />
                  ) : null}
                  {STEP_LABELS[step]}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <article
        className="@container mt-2.5 rounded-[20px] bg-[var(--surface)] p-4 sm:p-5 md:p-7"
        onTouchStart={(event) => {
          swipeX.current =
            !viewing && currentStep === "learn"
              ? (event.touches[0]?.clientX ?? null)
              : null;
        }}
        onTouchEnd={(event) => {
          const start = swipeX.current;
          swipeX.current = null;
          if (start == null || viewing || !current) return;
          if ((event.target as HTMLElement).closest('[aria-label="例句"]')) return;
          const end = event.changedTouches[0]?.clientX;
          if (end == null || Math.abs(end - start) < 56) return;
          if (end < start) {
            // Swipe left: reveal, then next step — same as the main button.
            if (!current.flow.revealed) revealCurrent();
            else goNext();
          } else if (index > 0) {
            setViewingIndex(index - 1);
          }
        }}
      >
        {viewing ? (
          <>
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-[var(--green)]">
                已完成
                {viewing.flow.completedGrade
                  ? ` · ${QUADRANT_META.find((q) => q.grade === viewing.flow.completedGrade)?.label}`
                  : ""}
              </p>
              <button
                type="button"
                onClick={() => setViewingIndex(null)}
                className="min-h-11 px-2 text-sm font-semibold text-[var(--accent)]"
              >
                {done ? "回完成页" : "回当前词"}
              </button>
            </div>
            {viewingBlocked ? (
              <p className="py-8 text-center text-[var(--dim)]">
                本词正在测验，结算后可回看
              </p>
            ) : (
              <>
            <LearnStep
              entry={viewing}
              detail={shownDetail}
              detailLoading={detailQuery.isLoading}
              readOnly
              canPrevious={false}
              onPrevious={() => undefined}
              onMaster={() => undefined}
              onOpenDetail={canOpenDetail ? openDetail : undefined}
              onMode={() => undefined}
              onOpenWord={onOpenWord}
              onOpenChunk={onOpenChunk}
              onOpenPattern={onOpenPattern}
            />
            <div className="hairline-t mt-5 pt-4">
              <p className="text-sm font-semibold">各步结果</p>
              <ul className="mt-2 space-y-1.5 text-sm text-[var(--dim)]">
                {shownSteps.map((step) => (
                  <li key={step}>
                    {STEP_LABELS[step]}：{resultLabel(viewing.flow.results[step])}
                    {viewing.flow.results[step]?.detail
                      ? ` · ${viewing.flow.results[step]?.detail}`
                      : ""}
                  </li>
                ))}
              </ul>
            </div>
              </>
            )}
          </>
        ) : currentStep === "learn" && current && (classifyTask(current.item) || detectSkillChain(current.item)) ? (
          <TaskStep
            entry={current}
            type={(classifyTask(current.item) ?? detectSkillChain(current.item) ?? "generic") as TaskType}
            onRedo={() => redoStep("learn")}
            onComplete={(c) => {
              updateCurrentFlow((flow) => ({
                ...flow,
                revealed: true,
                sentence: c.sentence ?? flow.sentence,
                taskMeta: c.meta,
                taskErrors: c.errors,
                taskSuggested: c.suggestedGrade ?? null,
                taskSpoke: Boolean(c.spokeCorrect),
                results: {
                  ...flow.results,
                  learn: {
                    status: c.mistakes > 0 ? "wrong" : "correct",
                    attempts: 1,
                    mistakes: c.mistakes,
                    penalty: c.penalty,
                    detail: c.detail,
                  },
                },
              }));
              scheduleAdvance("learn", 700);
            }}
          />
        ) : currentStep === "learn" && current ? (
          <LearnStep
            entry={current}
            detail={shownDetail}
            detailLoading={detailQuery.isLoading}
            canPrevious={index > 0}
            onPrevious={() => setViewingIndex(index - 1)}
            onMaster={() => grade.mutate({ grade: "easy", shortcut: true })}
            onOpenDetail={canOpenDetail ? openDetail : undefined}
            onMode={(learnMode) =>
              updateCurrentFlow((flow) => ({ ...flow, learnMode }))
            }
            onOpenWord={onOpenWord}
            onOpenChunk={onOpenChunk}
            onOpenPattern={onOpenPattern}
          />
        ) : currentStep === "read" && current ? (
          <>
            <ReadStep
              key={current.key}
              entry={current}
              onReadChange={(read) =>
                updateCurrentFlow((flow) => ({ ...flow, read }))
              }
              onResolve={(result, read) => {
                updateCurrentFlow((flow) => ({
                  ...flow,
                  read,
                  results: { ...flow.results, read: result },
                }));
                // Self-rating or a passing score moves on by itself; a
                // low score stays for one-tap re-record / self-rating.
                if (read.status === "self") scheduleAdvance("read", 500);
                else if ((read.score ?? 0) >= 60) scheduleAdvance("read", 1400);
              }}
            />
          </>
        ) : currentStep === "choose" && current ? (
          <>
            <ChooseStep
              entry={current}
              onChooseChange={(choose) =>
                updateCurrentFlow((flow) => ({ ...flow, choose }))
              }
              onResolve={(result) => resolveStep("choose", result)}
            />
          </>
        ) : currentStep === "spell" && current ? (
          <>
            <SpellStep
              entry={current}
              detail={shownDetail}
              detailLoading={detailQuery.isLoading}
              onSpellChange={(spell) =>
                updateCurrentFlow((flow) => ({ ...flow, spell }))
              }
              onResolve={(result) => resolveStep("spell", result)}
            />
          </>
        ) : currentStep === "write" && current ? (
          <>
            <WriteStep
              entry={current}
              onWriteChange={(write) =>
                updateCurrentFlow((flow) => ({ ...flow, write }))
              }
              onSentenceChange={(sentence) =>
                updateCurrentFlow((flow) => ({ ...flow, sentence }))
              }
              onResolve={(result) => resolveStep("write", result)}
            />
          </>
        ) : current ? (
          <div>
            <h2 className="headword text-xl font-bold">{current.item.title}</h2>
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="各步结果，点选可重做">
              {steps.map((step) => {
                const result = current.flow.results[step];
                return (
                  <button
                    key={step}
                    type="button"
                    aria-label={`重做${STEP_LABELS[step]}步，${resultLabel(result)}${result?.detail ? `，${result.detail}` : ""}`}
                    title={result?.detail}
                    onClick={() => redoStep(step)}
                    className={`inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-medium ${result?.status === "wrong" ? "bg-[var(--danger-soft)] text-[var(--danger)]" : result?.status === "skipped" ? "bg-[var(--amber-soft)] text-[var(--amber)]" : "bg-[var(--green-soft)] text-[var(--green)]"}`}
                  >
                    {STEP_LABELS[step]}
                    {result?.status === "wrong" ? <X size={13} /> : result?.status === "skipped" ? <SkipForward size={13} /> : <Check size={13} />}
                    <span className="opacity-80">{resultLabel(result)}</span>
                  </button>
                );
              })}
            </div>
            <PreviousSentence sentence={current.item.progress?.mySentence} />
            {current.item.kind === "pattern" ||
            (current.flow.depth === "D3" &&
              (current.item.kind === "word" || current.item.kind === "custom")) ? (
              <>
            <label htmlFor={`settle-sentence-${current.key}`} className="sr-only">
              造句
            </label>
            <textarea
              id={`settle-sentence-${current.key}`}
              aria-label="造句"
              value={current.flow.sentence}
              onChange={(event) =>
                updateCurrentFlow((flow) => ({
                  ...flow,
                  sentence: event.target.value,
                }))
              }
              rows={2}
              {...FIELDS.gradeItem.sentence}
              placeholder="Type your sentence…"
              className="headword mt-1.5 w-full rounded-[16px] bg-[var(--fill)] p-3.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
              </>
            ) : (
              <details className="mt-2">
                <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium text-[var(--accent)]">
                  造句（可选）
                </summary>
            <label htmlFor={`settle-sentence-${current.key}`} className="sr-only">
              造句
            </label>
            <textarea
              id={`settle-sentence-${current.key}`}
              aria-label="造句"
              value={current.flow.sentence}
              onChange={(event) =>
                updateCurrentFlow((flow) => ({
                  ...flow,
                  sentence: event.target.value,
                }))
              }
              rows={2}
              {...FIELDS.gradeItem.sentence}
              placeholder="Type your sentence…"
              className="headword mt-1.5 w-full rounded-[16px] bg-[var(--fill)] p-3.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
              </details>
            )}
            <div
              className="mt-4 grid grid-cols-4 gap-2"
              role="group"
              aria-label="结算改判：忘了、模糊、记得、秒懂"
            >
              {QUADRANT_META.map(({ grade: option, label, book, tileCls }) => {
                const preview = previewFor(
                  current.item.gradePreviews,
                  option,
                  current.flow.recallMs,
                );
                const selected = selectedGrade === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${label}，进${book}，${preview?.label ?? ""}${option === suggested ? "，系统建议" : ""}，点选即结算`}
                    disabled={grade.isPending}
                    onClick={() => grade.mutate({ grade: option })}
                    className={`flex h-[72px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[16px] px-1 py-2 text-center ${tileCls} ${selected ? "quad-current" : ""}`}
                  >
                    <span className="whitespace-nowrap text-[17px] font-bold leading-tight">
                      {label}
                    </span>
                    <span className="whitespace-nowrap text-[12px] font-medium leading-tight">
                      {option === suggested ? "建议 · " : ""}
                      {(preview?.label ?? "").replace(/\s/g, "").replace("抽查", "")}
                    </span>
                  </button>
                );
              })}
            </div>
            {current.item.gradePreviews.some(
              (p) => p.label === "复习日不变",
            ) && (
              <p className="mt-3 text-center text-sm leading-relaxed text-[var(--dim)]">
                提前练习不改变复习日期：记得/秒懂只记熟悉度，到期正式抽查再推进间隔。
              </p>
            )}
            {grade.isPending ? (
              <p className="mt-3 text-center text-sm text-[var(--dim)]" aria-live="polite">
                自动入账中…
              </p>
            ) : current.flow.taskMeta && autoGradeFailedKey !== current.key ? (
              <p className="mt-3 text-center text-sm text-[var(--dim)]" aria-live="polite">
                已按练习结果自动结算，可点四格改判
              </p>
            ) : null}
          </div>
        ) : null}
      </article>

      {!viewing && current && currentStep !== "settle" && (
        <div className="material hairline-t sticky bottom-0 -mx-4 mt-3 px-4 pb-safe pt-2.5 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <div className="mx-auto flex max-w-[640px] items-center gap-2">
            <button
              type="button"
              disabled={currentStepPosition <= 0}
              onClick={goBackStep}
              aria-label="回上一步"
              className="inline-flex min-h-12 items-center gap-0.5 px-2 text-sm font-medium text-[var(--dim)] disabled:opacity-40"
            >
              <ChevronLeft size={16} /> 上一步
            </button>
            {!stepResolved && (
              <button
                type="button"
                onClick={skipStep}
                aria-label={`跳过${STEP_LABELS[currentStep as StepKey]}步`}
                className="inline-flex min-h-12 items-center gap-0.5 px-2 text-sm font-medium text-[var(--dim)]"
              >
                <SkipForward size={15} /> 跳过
              </button>
            )}
            {currentStep === "learn" && (classifyTask(current.item) || detectSkillChain(current.item)) && !current.flow.results.learn ? (
              <span
                className="flex min-h-12 flex-1 items-center justify-center rounded-[14px] bg-[var(--fill)] px-5 py-2.5 font-semibold text-[var(--dim)]"
                aria-label="完成上面的练习后自动结算"
              >
                完成练习后自动结算
              </span>
            ) : currentStep === "learn" ? (
              <button
                type="button"
                disabled={grade.isPending}
                onClick={() => {
                  if (!current.flow.revealed) revealCurrent();
                  else goNext();
                }}
                aria-label={
                  !current.flow.revealed
                    ? "想好了，展开学习"
                    : nextIncomplete(current.flow, steps, "learn") === "settle"
                      ? "去结算"
                      : "下一步"
                }
                className="min-h-12 flex-1 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-40"
              >
                {!current.flow.revealed
                  ? "想好了，展开学习"
                  : nextIncomplete(current.flow, steps, "learn") === "settle"
                    ? "去结算"
                    : `下一步：${STEP_LABELS[nextIncomplete(current.flow, steps, "learn") as StepKey]}`}
              </button>
            ) : stepResolved && !pendingAdvance ? (
              <button
                type="button"
                onClick={goNext}
                aria-label={
                  nextIncomplete(current.flow, steps, currentStep as StepKey) === "settle"
                    ? "去结算"
                    : "下一步"
                }
                className="min-h-12 flex-1 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
              >
                {nextIncomplete(current.flow, steps, currentStep as StepKey) === "settle"
                  ? "去结算"
                  : `下一步：${STEP_LABELS[nextIncomplete(current.flow, steps, currentStep as StepKey) as StepKey]}`}
              </button>
            ) : (
              <span className="flex flex-1 items-center justify-center" aria-live="polite" aria-label={pendingAdvance ? "正在进入下一步" : undefined}>
                {pendingAdvance && <span className="ios-spinner" aria-hidden="true" />}
              </span>
            )}
          </div>
        </div>
      )}
      {!viewing && current && currentStep === "settle" && (
        <div className="mt-3 flex justify-start">
          <button
            type="button"
            onClick={goBackStep}
            aria-label="回上一步"
            className="inline-flex min-h-12 items-center gap-0.5 px-2 text-sm font-medium text-[var(--dim)]"
          >
            <ChevronLeft size={16} /> 上一步
          </button>
        </div>
      )}
    </div>
  );
}
