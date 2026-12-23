// 专项练习（练习矩阵）：随身听 / 听写 / 对对碰。
// 三者共用范围（默认当前课程，全部/生词本/熟词本只作显式切换）与一本账记账
// （logQuiz：答错进生词本提前抽查，答对只计数不延长间隔）。
// 一屏一主任务、能自动前进就不点确认，延续全应用的点击简化原则。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
Check,
ChevronDown,
Download,
Ear,
Eye,
EyeOff,
NotebookPen,
Pause,
Play,
Puzzle,
Repeat,
RotateCcw,
SkipBack,
SkipForward,
Timer,
Volume2,
X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import type { QuizScope } from "./Quiz";
import { quizScopeKey } from "./Quiz";
import { storageGet, storageSet, useSessionSnapshot, useTransientNotice } from "./session";
import {
ErrorState,
Loading,
NavHeader,
OptionSheet,
PickerButton,
ProgressBar,
Switch,
speakSequence,
speechSupported,
todayLocal,
tzOffsetMinutes,
usePrimaryAccent,
type SpeechPart,
} from "./shared";

export type PracticeMode = "listen" | "dictation" | "match";
export type PracticeItem = ApiResponse<
  typeof api,
  "getPracticeSet"
>["items"][number];

export const PRACTICE_META: Record<
  PracticeMode,
  { title: string; hint: string }
> = {
  listen: { title: "随身听", hint: "纯听队列，标记不熟/认识才记账" },
  dictation: { title: "听写", hint: "播报拼写，错词自动重现并进生词本" },
  match: { title: "对对碰", hint: "英文卡配中文卡，8 对一局" },
};

const itemKey = (item: PracticeItem) => `${item.kind}:${item.itemId}`;
const wrap =
  "mx-auto w-full max-w-[720px] px-4 pb-10 sm:px-6 md:pb-12 lg:max-w-[840px] lg:px-8";

function loadPrefs<T>(key: string, fallback: T): T {
  try {
    const raw = storageGet(key);
    if (raw) return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    // 存坏了用默认
  }
  return fallback;
}

function savePrefs(key: string, value: unknown) {
  storageSet(key, JSON.stringify(value));
}

/** 专项练习记账：一本账，答错进生词本、答对只计数。 */
function usePracticeLog(onNotice: (text: string) => void) {
  const queryClient = useQueryClient();
  const [mountId] = useState(
    () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );
  return useMutation({
    mutationFn: (args: {
      item: PracticeItem;
      quizType: PracticeMode;
      correct: boolean;
      attempt?: string;
    }) =>
      api.logQuiz({
        kind: (["word", "chunk", "pattern", "custom"].includes(args.item.kind)
          ? args.item.kind
          : "word") as "word" | "chunk" | "pattern" | "custom",
        itemId: args.item.itemId,
        quizType: args.quizType,
        correct: args.correct,
        idempotencyKey: `practice-${mountId}-${args.quizType}-${args.attempt ?? itemKey(args.item)}-${args.correct ? 1 : 0}`,
        localDate: todayLocal(),
      }),
    onSuccess: (res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["course"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      if (!vars.correct && res.reflow) onNotice(res.reflow);
    },
    onError: () => onNotice("记录保存失败"),
  });
}

/** 范围选择器：与测验中心同一套（全部/生词本/熟词本/课程/单元），
 * 一行轻量文字按钮 + 底部弹层，不用原生下拉。 */
function ScopeSelect({
  value,
  onChange,
  label = "练习范围",
}: {
  value: QuizScope;
  onChange: (scope: QuizScope) => void;
  label?: string;
}) {
  const [sheet, setSheet] = useState<"scope" | "unit" | null>(null);
  const coursesQuery = useQuery({
    queryKey: ["courses", todayLocal()],
    queryFn: () =>
      api.listCourses({
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const courseOptions = (coursesQuery.data?.courses ?? []).filter(
    (c) => !c.archived,
  );
  const unitsQuery = useQuery({
    queryKey: ["course-units", value.courseId ?? ""],
    queryFn: () => api.listCourseUnits({ courseId: value.courseId as string }),
    enabled: value.kind === "course" && Boolean(value.courseId),
  });
  const selectValue =
    value.kind === "course" ? `course:${value.courseId}` : value.kind;
  const scopeName =
    value.kind === "course"
      ? (courseOptions.find((c) => c.id === value.courseId)?.name ?? "课程")
      : value.kind === "newbook"
        ? "生词本"
        : value.kind === "knownbook"
          ? "熟词本"
          : "全部词库";
  const unitName =
    value.kind === "course" && value.unitId
      ? ((unitsQuery.data?.units ?? []).find((u) => u.id === value.unitId)
          ?.title ?? "单元")
      : "全部单元";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">{label}</span>
      <div className="min-w-[160px] flex-1">
        <PickerButton
          valueLabel={scopeName}
          ariaLabel={`${label}：${scopeName}，点按切换`}
          onClick={() => setSheet("scope")}
        />
      </div>
      {value.kind === "course" && (
        <div className="min-w-[140px] flex-1">
          <PickerButton
            valueLabel={unitName}
            ariaLabel={`${label}单元：${unitName}，点按切换`}
            onClick={() => setSheet("unit")}
          />
        </div>
      )}
      {sheet === "scope" && (
        <OptionSheet
          title={label}
          value={selectValue}
          options={[
            ...courseOptions.map((c) => ({
              value: `course:${c.id}`,
              label: c.name,
              hint:
                c.id === coursesQuery.data?.currentCourseId
                  ? "当前课程"
                  : "课程",
            })),
            { value: "newbook", label: "生词本" },
            { value: "knownbook", label: "熟词本" },
            { value: "all", label: "全部词库" },
          ]}
          onPick={(v) => {
            if (v.startsWith("course:")) {
              onChange({ kind: "course", courseId: v.slice(7) });
            } else {
              onChange({ kind: v as "all" | "newbook" | "knownbook" });
            }
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "unit" && value.kind === "course" && (
        <OptionSheet
          title={`${label}单元`}
          value={value.unitId ?? ""}
          options={[
            { value: "", label: "全部单元" },
            ...(unitsQuery.data?.units ?? []).map((u) => ({
              value: u.id,
              label: u.title,
              hint: `已学 ${u.learned}/${u.total}`,
            })),
          ]}
          onPick={(v) =>
            onChange({
              kind: "course",
              courseId: value.courseId,
              ...(v ? { unitId: v } : {}),
            })
          }
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="flex rounded-[10px] bg-[var(--fill)] p-[2px]"
      role="group"
      aria-label={label}
    >
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          type="button"
          aria-pressed={value === opt.value}
          aria-label={`${label}：${opt.label}`}
          onClick={() => onChange(opt.value)}
          className={`min-h-10 flex-1 rounded-[8px] px-2 py-1.5 text-[14px] ${
            value === opt.value
              ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
              : "text-[var(--dim)]"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function SettingRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
      <span className="w-20 shrink-0 text-sm font-medium">{label}</span>
      <div className="min-w-[200px] flex-1">{children}</div>
    </div>
  );
}

const stripPos = (text: string) =>
  text.replace(/^([a-zA-Z]+\.\s*)+/, "").trim() || text;

// ---------- 随身听 ----------

interface ListenPrefs {
  wordOn: boolean;
  wordCount: number;
  meaningOn: boolean;
  meaningCount: number;
  exampleOn: boolean;
  exampleCount: number;
  phonicsOn: boolean;
  phonicsCount: number;
  rate: number;
  loop: "list" | "single" | "stop";
  hideText: boolean;
}

const LISTEN_DEFAULTS: ListenPrefs = {
  wordOn: true,
  wordCount: 2,
  meaningOn: true,
  meaningCount: 1,
  exampleOn: false,
  exampleCount: 1,
  phonicsOn: false,
  phonicsCount: 1,
  rate: 1,
  loop: "list",
  hideText: false,
};

function ListenPlayer({
  initialScope,
  paused,
  onExit,
  onOpenWord,
}: {
  initialScope?: QuizScope;
  paused: boolean;
  onExit: () => void;
  onOpenWord: (id: number) => void;
}) {
  const accent = usePrimaryAccent();
  const [scope, setScope] = useState<QuizScope>(
    initialScope ?? { kind: "all" },
  );
  const [prefs, setPrefs] = useState<ListenPrefs>(() =>
    loadPrefs("practice-listen-prefs", LISTEN_DEFAULTS),
  );
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [partLabel, setPartLabel] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [marked, setMarked] = useState<Record<string, "known" | "unknown">>({});
  const [notice, setNotice] = useTransientNotice();
  const [restored, setRestored] = useState<{
    scopeKey: string;
    items: PracticeItem[];
    scopeNote: string;
  } | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const playingRef = useRef(false);
  const indexRef = useRef(0);
  const itemsRef = useRef<PracticeItem[]>([]);
  const prefsRef = useRef(prefs);
  const log = usePracticeLog(setNotice);

  const data = useQuery({
    queryKey: ["practice-listen", quizScopeKey(scope)],
    queryFn: () =>
      api.getPracticeSet({
        mode: "listen",
        count: 50,
        shuffle: false,
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
        scope,
      }),
    staleTime: 60_000,
  });
  const items =
    restored && restored.scopeKey === quizScopeKey(scope)
      ? restored.items
      : (data.data?.items ?? []);
  const scopeNote =
    restored && restored.scopeKey === quizScopeKey(scope)
      ? restored.scopeNote
      : (data.data?.scopeNote ?? "");
  itemsRef.current = items;
  indexRef.current = index;
  playingRef.current = playing;
  const current = items[Math.min(index, Math.max(0, items.length - 1))];

  const session = useSessionSnapshot(
    `practice-listen-${quizScopeKey(scope)}`,
    items.length > 0
      ? {
          localDate: todayLocal(),
          scope,
          scopeNote,
          items,
          index,
          marked,
        }
      : null,
    (snap) => {
      setScope(snap.scope);
      setRestored({
        scopeKey: quizScopeKey(snap.scope),
        items: snap.items,
        scopeNote: snap.scopeNote,
      });
      setIndex(Math.min(snap.index, Math.max(0, snap.items.length - 1)));
      setMarked(snap.marked);
      setNotice("已恢复上次位置");
    },
  );

  const buildParts = (item: PracticeItem, p: ListenPrefs): SpeechPart[] => {
    const parts: SpeechPart[] = [];
    const repeat = (
      make: () => SpeechPart[],
      on: boolean,
      count: number,
    ) => {
      if (!on) return;
      for (let i = 0; i < count; i++) parts.push(...make());
    };
    repeat(
      () => [
        {
          text: item.word,
          lang: accent,
          rate: 0.92 * p.rate,
          pauseAfterMs: 450,
          label: "单词",
        },
      ],
      p.wordOn,
      p.wordCount,
    );
    if (p.phonicsOn && item.syllables.length > 1) {
      repeat(
        () => [
          ...item.syllables.map((s) => ({
            text: s,
            lang: accent,
            rate: 0.68 * p.rate,
            pauseAfterMs: 160,
            label: "拼读拆分",
          })),
          {
            text: item.word,
            lang: accent,
            rate: 0.85 * p.rate,
            pauseAfterMs: 500,
            label: "拼读拆分",
          },
        ],
        true,
        p.phonicsCount,
      );
    }
    repeat(
      () => [
        {
          text: stripPos(item.meaning),
          lang: "zh-CN",
          rate: 1 * p.rate,
          pauseAfterMs: 550,
          label: "释义",
        },
      ],
      p.meaningOn,
      p.meaningCount,
    );
    if (item.exampleEn) {
      repeat(
        () => [
          {
            text: item.exampleEn,
            lang: accent,
            rate: 0.95 * p.rate,
            pauseAfterMs: 650,
            label: "例句",
          },
        ],
        p.exampleOn,
        p.exampleCount,
      );
    }
    if (parts.length === 0) {
      parts.push({
        text: item.word,
        lang: accent,
        rate: 0.92 * p.rate,
        pauseAfterMs: 500,
        label: "单词",
      });
    }
    return parts;
  };

  const playAt = (i: number) => {
    const list = itemsRef.current;
    const item = list[i];
    if (!item) return;
    cancelRef.current?.();
    setIndex(i);
    indexRef.current = i;
    setPlaying(true);
    playingRef.current = true;
    setFinished(false);
    cancelRef.current = speakSequence(buildParts(item, prefsRef.current), {
      onPart: (_idx, part) => setPartLabel(part.label ?? ""),
      onDone: () => {
        if (!playingRef.current) return;
        const p = prefsRef.current;
        if (p.loop === "single") {
          playAt(i);
        } else if (i + 1 < itemsRef.current.length) {
          playAt(i + 1);
        } else if (p.loop === "list") {
          playAt(0);
        } else {
          setPlaying(false);
          playingRef.current = false;
          setFinished(true);
          setPartLabel("");
        }
      },
    });
  };
  const playAtRef = useRef(playAt);
  playAtRef.current = playAt;

  const pause = () => {
    cancelRef.current?.();
    cancelRef.current = null;
    setPlaying(false);
    playingRef.current = false;
    setPartLabel("");
  };

  useEffect(() => () => cancelRef.current?.(), []);
  useEffect(() => {
    if (paused && playingRef.current) pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  // 锁屏/切走尽力续播：MediaSession 媒体键（可用时）。
  useEffect(() => {
    try {
      if (!("mediaSession" in navigator) || !current) return;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: prefs.hideText ? "随身听" : current.word,
        artist: prefs.hideText ? "" : stripPos(current.meaning),
        album: "英语单词学习",
      });
      navigator.mediaSession.setActionHandler("play", () =>
        playAtRef.current(indexRef.current),
      );
      navigator.mediaSession.setActionHandler("pause", () => pause());
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        const next = (indexRef.current + 1) % Math.max(1, itemsRef.current.length);
        if (playingRef.current) playAtRef.current(next);
        else setIndex(next);
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        const prev = Math.max(0, indexRef.current - 1);
        if (playingRef.current) playAtRef.current(prev);
        else setIndex(prev);
      });
    } catch {
      // 不可用就跳过，不影响播放
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.itemId, prefs.hideText]);

  const updatePrefs = (next: ListenPrefs) => {
    prefsRef.current = next;
    setPrefs(next);
    savePrefs("practice-listen-prefs", next);
    if (playingRef.current) playAt(indexRef.current);
  };

  const changeScope = (next: QuizScope) => {
    pause();
    setRestored(null);
    setScope(next);
    setIndex(0);
    setFinished(false);
    setNotice("");
  };

  const header = (
    <NavHeader
      title="随身听"
      backLabel="退出随身听"
      onBack={() => {
        pause();
        onExit();
      }}
      right={
        items.length > 0
          ? `${Math.min(index + 1, items.length)} / ${items.length}`
          : undefined
      }
    />
  );

  if (!session.ready || (data.isPending && !restored)) {
    return (
      <div className={wrap}>
        {header}
        <Loading text="正在排随身听队列…" />
      </div>
    );
  }
  if (data.error && !restored) {
    return (
      <div className={wrap}>
        {header}
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      </div>
    );
  }

  const contentRow = (
    label: string,
    on: boolean,
    count: number,
    set: (on: boolean, count: number) => void,
  ) => (
    <div className="flex items-center gap-3 py-2">
      <span className="w-20 shrink-0 text-sm font-medium">{label}</span>
      <Switch
        checked={on}
        label={`朗读${label}`}
        onChange={(next) => set(next, count)}
      />
      <span className="ml-auto">
        <Segmented
          label={`${label}次数`}
          value={count}
          options={[
            { value: 1, label: "1 次" },
            { value: 2, label: "2 次" },
            { value: 3, label: "3 次" },
          ]}
          onChange={(next) => set(on, next)}
        />
      </span>
    </div>
  );

  return (
    <div className={wrap}>
      {header}
      <div className="rounded-[16px] bg-[var(--surface)] p-4">
        <ScopeSelect value={scope} onChange={changeScope} label="随身听范围" />
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--dim)]">
          {scopeNote ? `${scopeNote} · ` : ""}单词优先播已下载的美音音频包，例句与释义为系统语音朗读
        </p>
      </div>

      {items.length === 0 || !current ? (
        <div className="mt-4 rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <Ear size={32} className="mx-auto text-[var(--dim)]" />
          <p className="mt-2 text-lg font-semibold">这个范围暂时没有可听的条目</p>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
            {scope.kind === "newbook"
              ? "生词本还是空的"
              : "换个范围试试"}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => changeScope({ kind: "all" })}
              className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
            >
              听全部词库
            </button>
            {scope.kind !== "newbook" && (
              <button
                type="button"
                onClick={() => changeScope({ kind: "newbook" })}
                className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-2.5 font-semibold"
              >
                听生词本
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <section
            className="mt-4 rounded-[20px] bg-[var(--surface)] p-5"
            aria-label="随身听播放器"
          >
            {prefs.hideText ? (
              <div className="flex flex-col items-center py-4">
                <div
                  aria-hidden="true"
                  className={`flex h-40 w-40 items-center justify-center rounded-full bg-[var(--fill)] ${
                    playing ? "motion-safe:animate-[spin_9s_linear_infinite]" : ""
                  }`}
                  style={{
                    background:
                      "repeating-radial-gradient(circle, var(--fill-strong) 0 2px, var(--fill) 2px 7px)",
                  }}
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                    <Ear size={26} />
                  </span>
                </div>
                <p className="mt-4 text-sm text-[var(--dim)]" role="status">
                  {playing
                    ? `纯听模式 · 正在读${partLabel || "…"}`
                    : finished
                      ? "纯听模式 · 已播完"
                      : "纯听模式 · 文本已隐藏"}
                </p>
              </div>
            ) : (
              <div className="py-2 text-center">
                <p className="text-xs font-semibold text-[var(--accent)]" role="status">
                  {playing
                    ? `正在读：${partLabel || "…"}`
                    : finished
                      ? "已播完"
                      : current.due
                        ? "到期优先"
                        : current.familiarity === "new"
                          ? "生词本"
                          : current.cefr}
                </p>
                {current.kind === "word" ? (
                  <button
                    type="button"
                    onClick={() => onOpenWord(Number(current.itemId))}
                    aria-label={`查看单词 ${current.word} 详情`}
                    className="headword mt-1 text-4xl font-bold leading-tight md:text-5xl"
                  >
                    {current.word}
                  </button>
                ) : (
                  <p className="headword mt-1 text-4xl font-bold leading-tight md:text-5xl">
                    {current.word}
                  </p>
                )}
                {(current.ipaUk || current.ipaUs) && (
                  <p className="ipa mt-1.5 text-[15px] text-[var(--dim)]">
                    {accent === "en-US"
                      ? current.ipaUs || current.ipaUk
                      : current.ipaUk || current.ipaUs}
                  </p>
                )}
                {current.syllables.length > 1 && (
                  <p className="headword mt-1 text-sm tracking-wide text-[var(--dim)]">
                    {current.syllables.join(" · ")}
                  </p>
                )}
                <p className="mt-2 text-lg font-medium">{current.meaningsZh}</p>
                {current.exampleEn && (
                  <p className="headword mx-auto mt-2 max-w-[520px] text-[15px] leading-relaxed text-[var(--dim)]">
                    {current.exampleEn}
                    {current.exampleZh ? `（${current.exampleZh}）` : ""}
                  </p>
                )}
              </div>
            )}

            <div className="mt-3">
              <ProgressBar value={index + 1} total={items.length} />
            </div>

            <div className="mt-4 flex items-center justify-center gap-5">
              <button
                type="button"
                aria-label="上一条"
                onClick={() => {
                  const prev = Math.max(0, index - 1);
                  if (playing) playAt(prev);
                  else setIndex(prev);
                }}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--fill)]"
              >
                <SkipBack size={24} />
              </button>
              <button
                type="button"
                aria-label={playing ? "暂停" : finished ? "再播一遍" : "播放"}
                onClick={() => {
                  if (playing) pause();
                  else playAt(finished ? 0 : index);
                }}
                className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] shadow-[0_6px_18px_rgba(0,122,255,0.35)]"
              >
                {playing ? (
                  <Pause size={34} fill="currentColor" />
                ) : (
                  <Play size={34} fill="currentColor" className="ml-1" />
                )}
              </button>
              <button
                type="button"
                aria-label="下一条"
                onClick={() => {
                  const next = (index + 1) % items.length;
                  if (playing) playAt(next);
                  else setIndex(next);
                }}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--fill)]"
              >
                <SkipForward size={24} />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(marked[itemKey(current)])}
                aria-label={prefs.hideText ? "标记当前条目不熟，进生词本" : `标记 ${current.word} 不熟，进生词本`}
                onClick={() => {
                  setMarked((m) => ({ ...m, [itemKey(current)]: "unknown" }));
                  log.mutate({ item: current, quizType: "listen", correct: false });
                }}
                className="min-h-12 rounded-[14px] bg-[var(--amber-soft)] px-3 py-2.5 font-semibold text-[var(--amber)] disabled:opacity-50"
              >
                {marked[itemKey(current)] === "unknown"
                  ? "已标记不熟"
                  : "不熟 · 进生词本"}
              </button>
              <button
                type="button"
                disabled={Boolean(marked[itemKey(current)])}
                aria-label={prefs.hideText ? "标记当前条目认识，记一次答对" : `标记 ${current.word} 认识，记一次答对`}
                onClick={() => {
                  setMarked((m) => ({ ...m, [itemKey(current)]: "known" }));
                  log.mutate({ item: current, quizType: "listen", correct: true });
                  setNotice("已记认识");
                }}
                className="min-h-12 rounded-[14px] bg-[var(--green-soft)] px-3 py-2.5 font-semibold text-[var(--green)] disabled:opacity-50"
              >
                {marked[itemKey(current)] === "known" ? "已标记认识" : "认识"}
              </button>
            </div>
            {notice && (
              <p
                role="status"
                className="mt-3 rounded-[12px] bg-[var(--accent-soft)] px-3 py-2 text-sm font-medium text-[var(--accent)]"
              >
                {notice}
              </p>
            )}
            {!speechSupported() && (
              <p className="mt-3 text-sm text-[var(--amber)]" role="status">
                不支持语音合成，静默走位
              </p>
            )}
          </section>

          <section className="mt-4 rounded-[16px] bg-[var(--surface)] p-4" aria-label="朗读设置">
            <button
              type="button"
              aria-expanded={showSettings}
              aria-label="朗读内容与速度设置"
              onClick={() => setShowSettings((v) => !v)}
              className="flex min-h-11 w-full items-center gap-2 text-left"
            >
              <Volume2 size={18} className="text-[var(--accent)]" />
              <span className="flex-1 text-[15px]">
                <span className="font-semibold">朗读内容与速度</span>
                <span className="block text-[13px] text-[var(--dim)]">
                  {[
                    prefs.wordOn && `单词×${prefs.wordCount}`,
                    prefs.phonicsOn && `拼读×${prefs.phonicsCount}`,
                    prefs.meaningOn && `释义×${prefs.meaningCount}`,
                    prefs.exampleOn && `例句×${prefs.exampleCount}`,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "单词×1"}
                  {` · ${prefs.rate} 倍速 · ${
                    prefs.loop === "list"
                      ? "整表循环"
                      : prefs.loop === "single"
                        ? "单条循环"
                        : "播完停"
                  }${prefs.hideText ? " · 纯听隐藏" : ""}`}
                </span>
              </span>
              <ChevronDown
                size={18}
                className={`text-[var(--tertiary)] transition-transform ${showSettings ? "rotate-180" : ""}`}
              />
            </button>
            {showSettings && (
              <div className="hairline-t mt-1 pt-1">
                {contentRow("单词", prefs.wordOn, prefs.wordCount, (on, count) =>
                  updatePrefs({ ...prefs, wordOn: on, wordCount: count }),
                )}
                {contentRow("拼读拆分", prefs.phonicsOn, prefs.phonicsCount, (on, count) =>
                  updatePrefs({ ...prefs, phonicsOn: on, phonicsCount: count }),
                )}
                {contentRow("释义", prefs.meaningOn, prefs.meaningCount, (on, count) =>
                  updatePrefs({ ...prefs, meaningOn: on, meaningCount: count }),
                )}
                {contentRow("例句", prefs.exampleOn, prefs.exampleCount, (on, count) =>
                  updatePrefs({ ...prefs, exampleOn: on, exampleCount: count }),
                )}
                <SettingRow label="语速">
                  <Segmented
                    label="语速"
                    value={prefs.rate}
                    options={[
                      { value: 0.75, label: "0.75×" },
                      { value: 1, label: "1×" },
                      { value: 1.25, label: "1.25×" },
                    ]}
                    onChange={(rate) => updatePrefs({ ...prefs, rate })}
                  />
                </SettingRow>
                <SettingRow label="循环">
                  <Segmented
                    label="循环模式"
                    value={prefs.loop}
                    options={[
                      { value: "list", label: "整表循环" },
                      { value: "single", label: "单条循环" },
                      { value: "stop", label: "播完停" },
                    ]}
                    onChange={(loop) => updatePrefs({ ...prefs, loop })}
                  />
                </SettingRow>
                <div className="flex items-center gap-3 py-2">
                  <span className="flex w-20 shrink-0 items-center gap-1 text-sm font-medium">
                    {prefs.hideText ? <EyeOff size={15} /> : <Eye size={15} />}
                    纯听模式
                  </span>
                  <Switch
                    checked={prefs.hideText}
                    label="纯听隐藏文本"
                    onChange={(hideText) =>
                      updatePrefs({ ...prefs, hideText })
                    }
                  />
                  <span className="text-[13px] text-[var(--dim)]">
                    只听不看
                  </span>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

// ---------- 听写 ----------

type DictationHide = "en" | "zh" | "both" | "ipa";
type DictationLayout = "split" | "per10" | "twoCol";

interface DictationPrefs {
  content: "en" | "zh" | "both";
  times: number;
  gap: "short" | "mid" | "long";
  mode: "screen" | "paper";
  count: number;
  hide: DictationHide;
  layout: DictationLayout;
}

const DICTATION_DEFAULTS: DictationPrefs = {
  content: "both",
  times: 2,
  gap: "mid",
  mode: "screen",
  count: 10,
  hide: "en",
  layout: "split",
};

const HIDE_LABELS: Record<DictationHide, string> = {
  en: "遮英文",
  zh: "遮中文",
  both: "双遮",
  ipa: "音标提示",
};

const GAP_MS = { short: 600, mid: 1400, long: 2600 } as const;

interface DictationEntry {
  item: PracticeItem;
  retry: boolean;
}

/**
 * 默写纸导出（第 4 批）：范围（听写范围）× 隐藏模式 × 拆分打印。
 * 生成自包含打印页 HTML（浏览器打开即可打印/另存 PDF），题目与
 * 答案分页，答案不在题目页出现。返回是否成功触发下载。
 */
function downloadDictationSheet(
  items: PracticeItem[],
  hide: DictationHide,
  layout: DictationLayout,
  accent: "en-GB" | "en-US" = "en-GB",
): boolean {
  const ipaOf = (item: PracticeItem) =>
    accent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk || item.ipaUs;
  const esc = (t: string) =>
    t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const promptOf = (item: PracticeItem): string => {
    if (hide === "zh") return item.word;
    if (hide === "both") return "";
    if (hide === "ipa") {
      const ipa = ipaOf(item);
      return [ipa, stripPos(item.meaning)].filter(Boolean).join("  ");
    }
    return stripPos(item.meaning);
  };
  const questionRow = (item: PracticeItem, i: number) =>
    `<div class="row"><span class="no">${i + 1}.</span><span class="prompt">${esc(promptOf(item))}</span><span class="blank"></span></div>`;
  const answerRow = (item: PracticeItem, i: number) =>
    `<div class="row answer"><span class="no">${i + 1}.</span><span class="word">${esc(item.word)}</span><span class="ipa">${esc(ipaOf(item))}</span><span class="mean">${esc(item.meaningsZh)}</span></div>`;
  const chunk = <T,>(arr: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };
  const pageSize = layout === "per10" ? 10 : items.length;
  const gridCls = layout === "twoCol" ? "grid two" : "grid";
  const questionPages = chunk(items, pageSize)
    .map(
      (page, pi) =>
        `<section class="page"><h1>默写纸 · ${HIDE_LABELS[hide]}${hide === "zh" ? "（看英文写中文释义）" : hide === "en" || hide === "ipa" ? "（写英文）" : ""}</h1><p class="meta">${todayLocal()} · 共 ${items.length} 条${layout === "per10" ? ` · 第 ${pi + 1} 页` : ""} · 姓名 __________ 日期 __________</p><div class="${gridCls}">${page.map((item, i) => questionRow(item, pi * pageSize + i)).join("")}</div></section>`,
    )
    .join("");
  const answerPages = chunk(items, pageSize)
    .map(
      (page, pi) =>
        `<section class="page"><h1>答案（写完再看）</h1><p class="meta">${todayLocal()} · 共 ${items.length} 条${layout === "per10" ? ` · 第 ${pi + 1} 页` : ""}</p><div class="${gridCls}">${page.map((item, i) => answerRow(item, pi * pageSize + i)).join("")}</div></section>`,
    )
    .join("");
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>默写纸 ${todayLocal()}</title>
<style>
  body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #111; margin: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { color: #666; font-size: 13px; margin: 0 0 18px; }
  .page { page-break-after: always; }
  .page:last-child { page-break-after: auto; }
  .grid { display: grid; grid-template-columns: 1fr; gap: 0 32px; }
  .grid.two { grid-template-columns: 1fr 1fr; }
  .row { display: flex; align-items: baseline; gap: 8px; min-height: 44px; border-bottom: 1px solid #ddd; padding: 8px 0; }
  .no { color: #888; width: 28px; flex-shrink: 0; text-align: right; }
  .prompt { min-width: 120px; }
  .blank { flex: 1; border-bottom: 1px solid #999; min-height: 20px; }
  .answer .word { font-family: Georgia, serif; font-weight: 700; font-size: 17px; }
  .answer .ipa { color: #666; }
  .answer .mean { color: #333; }
  .toolbar { margin-bottom: 16px; }
  .toolbar button { font-size: 15px; padding: 10px 18px; border-radius: 10px; border: 0; background: #0066d6; color: #fff; cursor: pointer; }
  @page { size: A4; margin: 16mm; }
  @media print { .toolbar { display: none; } body { margin: 0; } }
</style></head><body>
<div class="toolbar"><button onclick="window.print()">打印 / 另存 PDF</button></div>
${questionPages}
${answerPages}
</body></html>`;
  try {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `默写纸-${todayLocal()}-${HIDE_LABELS[hide]}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}

function Dictation({
  initialScope,
  onExit,
  onOpenWord,
}: {
  initialScope?: QuizScope;
  onExit: () => void;
  onOpenWord: (id: number) => void;
}) {
  const accent = usePrimaryAccent();
  const [scope, setScope] = useState<QuizScope>(initialScope ?? { kind: "all" });
  const [prefs, setPrefs] = useState<DictationPrefs>(() =>
    loadPrefs("practice-dictation-prefs", DICTATION_DEFAULTS),
  );
  const [phase, setPhase] = useState<"setup" | "playing" | "done">("setup");
  const [entries, setEntries] = useState<DictationEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [typed, setTyped] = useState("");
  const [feedback, setFeedback] = useState<boolean | null>(null);
  const [results, setResults] = useState<Record<string, boolean>>({});
  const [wrongKeys, setWrongKeys] = useState<string[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [notice, setNotice] = useTransientNotice();
  const [scopeNote, setScopeNote] = useState("");
  const [broadcastKey, setBroadcastKey] = useState(0);
  const [runId, setRunId] = useState(0);
  const cancelRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const entriesRef = useRef<DictationEntry[]>([]);
  const indexRef = useRef(0);
  const prefsRef = useRef(prefs);
  const log = usePracticeLog(setNotice);
  entriesRef.current = entries;
  indexRef.current = index;
  prefsRef.current = prefs;
  const entry = entries[index];
  const firstTotal = Object.keys(results).length;
  const firstCorrect = Object.values(results).filter(Boolean).length;
  const wrongItems = useMemo(() => {
    const seen = new Set<string>();
    const out: PracticeItem[] = [];
    for (const e of entries) {
      if (wrongKeys.includes(itemKey(e.item)) && !seen.has(itemKey(e.item))) {
        seen.add(itemKey(e.item));
        out.push(e.item);
      }
    }
    return out;
  }, [entries, wrongKeys]);

  const session = useSessionSnapshot(
    `practice-dictation-${quizScopeKey(scope)}`,
    phase === "playing" && entries.length > 0
      ? {
          localDate: todayLocal(),
          scope,
          prefs,
          entries,
          index,
          typed,
          feedback,
          revealed,
          results,
          wrongKeys,
          scopeNote,
        }
      : null,
    (snap) => {
      setScope(snap.scope);
      setPrefs(snap.prefs);
      prefsRef.current = snap.prefs;
      setEntries(snap.entries);
      setIndex(Math.min(snap.index, Math.max(0, snap.entries.length - 1)));
      setTyped(snap.typed ?? "");
      setFeedback(snap.feedback ?? null);
      setRevealed(snap.revealed ?? false);
      setResults(snap.results);
      setWrongKeys(snap.wrongKeys);
      setScopeNote(snap.scopeNote);
      setPhase("playing");
      setBroadcastKey((k) => k + 1);
      setNotice("已恢复上次位置");
    },
  );

  const fetchSet = useMutation({
    mutationFn: (args: { shuffle: boolean }) =>
      api.getPracticeSet({
        mode: "dictation",
        count: prefsRef.current.count,
        shuffle: args.shuffle,
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
        scope,
      }),
    onError: (e) => setNotice(`取词失败：${e.message}`),
  });

  const startWith = (items: PracticeItem[], note: string) => {
    if (items.length === 0) {
      setNotice(note || "这个范围没有可听写条目");
      return;
    }
    setEntries(items.map((item) => ({ item, retry: false })));
    setIndex(0);
    setTyped("");
    setFeedback(null);
    setResults({});
    setWrongKeys([]);
    setRevealed(false);
    setScopeNote(note);
    setNotice("");
    setRunId((n) => n + 1);
    setPhase("playing");
    setBroadcastKey((k) => k + 1);
  };

  const broadcast = (target: DictationEntry) => {
    cancelRef.current?.();
    // 纸笔模式重播时先遮回答案，播完再揭晓。
    if (prefsRef.current.mode === "paper") setRevealed(false);
    const p = prefsRef.current;
    const gap = GAP_MS[p.gap];
    const parts: SpeechPart[] = [];
    for (let i = 0; i < p.times; i++) {
      if (p.content === "en" || p.content === "both") {
        parts.push({
          text: target.item.word,
          lang: accent,
          rate: 0.88,
          pauseAfterMs: p.content === "both" ? 450 : gap,
          label: "英文",
        });
      }
      if (p.content === "zh" || p.content === "both") {
        parts.push({
          text: stripPos(target.item.meaning),
          lang: "zh-CN",
          rate: 0.98,
          pauseAfterMs: gap,
          label: "中文",
        });
      }
    }
    setSpeaking(true);
    cancelRef.current = speakSequence(parts, {
      onDone: () => {
        setSpeaking(false);
        if (prefsRef.current.mode === "paper") setRevealed(true);
      },
    });
    if (prefsRef.current.mode === "screen") {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  };
  const broadcastRef = useRef(broadcast);
  broadcastRef.current = broadcast;

  useEffect(() => {
    if (phase !== "playing" || broadcastKey === 0) return;
    const target = entriesRef.current[indexRef.current];
    if (target) broadcastRef.current(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [broadcastKey, phase]);

  useEffect(
    () => () => {
      cancelRef.current?.();
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const judge = (correct: boolean) => {
    const target = entriesRef.current[indexRef.current];
    if (!target || feedback !== null) return;
    cancelRef.current?.();
    setSpeaking(false);
    setFeedback(correct);
    setRevealed(true);
    if (!target.retry) {
      setResults((r) => ({ ...r, [itemKey(target.item)]: correct }));
      log.mutate({
        item: target.item,
        quizType: "dictation",
        correct,
        attempt: `${runId}-${indexRef.current}-${itemKey(target.item)}`,
      });
      if (!correct) {
        setWrongKeys((keys) =>
          keys.includes(itemKey(target.item))
            ? keys
            : [...keys, itemKey(target.item)],
        );
        // 错词本组末尾自动重现一次（巩固不重复记账）。
        setEntries((list) => [...list, { item: target.item, retry: true }]);
      }
    }
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => {
        const nextIndex = indexRef.current + 1;
        if (nextIndex >= entriesRef.current.length) {
          setPhase("done");
          session.clear();
        } else {
          setIndex(nextIndex);
          setTyped("");
          setFeedback(null);
          setRevealed(false);
          setNotice("");
          setBroadcastKey((k) => k + 1);
        }
      },
      correct ? 800 : 2400,
    );
  };

  const updatePrefs = (next: DictationPrefs) => {
    setPrefs(next);
    prefsRef.current = next;
    savePrefs("practice-dictation-prefs", next);
  };

  const header = (
    <NavHeader
      title="听写"
      backLabel="退出听写"
      onBack={() => {
        cancelRef.current?.();
        onExit();
      }}
      right={
        phase === "playing" && entries.length > 0
          ? `${Math.min(index + 1, entries.length)} / ${entries.length}`
          : undefined
      }
    />
  );

  if (!session.ready) {
    return (
      <div className={wrap}>
        {header}
        <Loading text="正在打开听写…" />
      </div>
    );
  }

  if (phase === "setup") {
    return (
      <div className={wrap}>
        {header}
        <section className="rounded-[20px] bg-[var(--surface)] p-5" aria-label="听写设置">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <NotebookPen size={20} className="text-[var(--accent)]" />
            听写设置
          </p>
          <div className="mt-3">
            <ScopeSelect value={scope} onChange={setScope} label="听写范围" />
          </div>
          <div className="mt-1 divide-y-[0.5px] divide-[var(--border)]">
            <SettingRow label="播报内容">
              <Segmented
                label="播报内容"
                value={prefs.content}
                options={[
                  { value: "en", label: "英文" },
                  { value: "zh", label: "中文" },
                  { value: "both", label: "英+中" },
                ]}
                onChange={(content) => updatePrefs({ ...prefs, content })}
              />
            </SettingRow>
            <SettingRow label="每词次数">
              <Segmented
                label="每词播报次数"
                value={prefs.times}
                options={[
                  { value: 1, label: "1 次" },
                  { value: 2, label: "2 次" },
                  { value: 3, label: "3 次" },
                ]}
                onChange={(times) => updatePrefs({ ...prefs, times })}
              />
            </SettingRow>
            <SettingRow label="播报间隔">
              <Segmented
                label="播报间隔"
                value={prefs.gap}
                options={[
                  { value: "short", label: "短" },
                  { value: "mid", label: "中" },
                  { value: "long", label: "长" },
                ]}
                onChange={(gap) => updatePrefs({ ...prefs, gap })}
              />
            </SettingRow>
            <SettingRow label="模式">
              <Segmented
                label="听写模式"
                value={prefs.mode}
                options={[
                  { value: "screen", label: "屏幕输入" },
                  { value: "paper", label: "纸笔自检" },
                ]}
                onChange={(mode) => updatePrefs({ ...prefs, mode })}
              />
            </SettingRow>
            <SettingRow label="默写隐藏">
              <Segmented
                label="默写纸隐藏模式"
                value={prefs.hide}
                options={[
                  { value: "en", label: "遮英文" },
                  { value: "zh", label: "遮中文" },
                  { value: "both", label: "双遮" },
                  { value: "ipa", label: "音标" },
                ]}
                onChange={(hide) => updatePrefs({ ...prefs, hide })}
              />
            </SettingRow>
            <SettingRow label="打印拆分">
              <Segmented
                label="默写纸打印拆分"
                value={prefs.layout}
                options={[
                  { value: "split", label: "题答分页" },
                  { value: "per10", label: "每页10条" },
                  { value: "twoCol", label: "双栏" },
                ]}
                onChange={(layout) => updatePrefs({ ...prefs, layout })}
              />
            </SettingRow>
            <SettingRow label="题量">
              <Segmented
                label="听写题量"
                value={prefs.count}
                options={[
                  { value: 5, label: "5 词" },
                  { value: 10, label: "10 词" },
                  { value: 20, label: "20 词" },
                ]}
                onChange={(count) => updatePrefs({ ...prefs, count })}
              />
            </SettingRow>
          </div>
          {notice && (
            <p role="alert" className="mt-3 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm font-medium text-[var(--amber)]">
              {notice}
            </p>
          )}
          {!speechSupported() && (
            <p className="mt-3 text-sm text-[var(--amber)]" role="status">
              不支持语音合成，静默走位
            </p>
          )}
          <button
            type="button"
            disabled={fetchSet.isPending}
            aria-label="开始听写"
            onClick={() =>
              fetchSet.mutate(
                { shuffle: false },
                { onSuccess: (res) => startWith(res.items, res.scopeNote) },
              )
            }
            className="mt-5 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] py-3 text-[17px] font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            <Play size={18} /> 开始听写（{prefs.count} 词）
          </button>
          <button
            type="button"
            disabled={fetchSet.isPending}
            aria-label={`导出默写纸打印页，${HIDE_LABELS[prefs.hide]}`}
            onClick={() =>
              fetchSet.mutate(
                { shuffle: false },
                {
                  onSuccess: (res) => {
                    if (res.items.length === 0) {
                      setNotice(res.scopeNote);
                      return;
                    }
                    const ok = downloadDictationSheet(res.items, prefs.hide, prefs.layout, accent);
                    setNotice(
                      ok
                        ? `已导出默写纸 ${res.items.length} 条（${HIDE_LABELS[prefs.hide]}，打开文件可打印/另存 PDF）`
                        : "导出失败：下载被拦截，请重试",
                    );
                  },
                },
              )
            }
            className="mt-2 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--fill)] py-2.5 font-semibold"
          >
            <Download size={17} /> 导出默写纸（打印页）
          </button>
        </section>
      </div>
    );
  }

  if (phase === "done") {
    return (
      <div className={wrap}>
        {header}
        <section className="rounded-[20px] bg-[var(--surface)] p-6" aria-label="听写结果">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green-fill)] text-white">
            <Check size={28} />
          </span>
          <p className="mt-3 text-center text-lg font-semibold">
            {firstCorrect} / {firstTotal} 写对
            {firstTotal > 0
              ? ` · 正确率 ${Math.round((firstCorrect / firstTotal) * 100)}%`
              : ""}
          </p>
          <p className="mt-1 text-center text-sm leading-relaxed text-[var(--dim)]">
            {wrongItems.length === 0
              ? "全对"
              : `错 ${wrongItems.length} 词，已进生词本`}
          </p>
          {wrongItems.length > 0 && (
            <ul className="mt-4 divide-y-[0.5px] divide-[var(--border)]" aria-label="听写错词">
              {wrongItems.map((item) => (
                <li key={itemKey(item)}>
                  {item.kind === "word" ? (
                    <button
                      type="button"
                      onClick={() => onOpenWord(Number(item.itemId))}
                      aria-label={`查看错词 ${item.word} 详情`}
                      className="flex min-h-12 w-full items-center gap-2 py-2.5 text-left"
                    >
                      <span className="headword text-[17px] font-semibold">{item.word}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                        {item.meaningsZh}
                      </span>
                      <span className="text-sm text-[var(--accent)]">详情 ›</span>
                    </button>
                  ) : (
                    <p className="flex min-h-12 items-center gap-2 py-2.5">
                      <span className="headword text-[17px] font-semibold">{item.word}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                        {item.meaningsZh}
                      </span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-6 grid gap-2">
            {wrongItems.length > 0 && (
              <button
                type="button"
                aria-label="再练错词"
                onClick={() => startWith(wrongItems, "")}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] py-2.5 font-semibold text-[var(--on-accent)]"
              >
                <RotateCcw size={17} /> 再练错词（{wrongItems.length}）
              </button>
            )}
            <button
              type="button"
              disabled={fetchSet.isPending}
              aria-label="再来一组听写"
              onClick={() =>
                fetchSet.mutate(
                  { shuffle: true },
                  { onSuccess: (res) => startWith(res.items, res.scopeNote) },
                )
              }
              className="min-h-12 rounded-[14px] bg-[var(--fill)] py-2.5 font-semibold disabled:opacity-50"
            >
              再来一组（换词）
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-label={`导出本组默写纸打印页，${HIDE_LABELS[prefs.hide]}`}
                onClick={() => {
                  const ok = downloadDictationSheet(
                    entries.filter((e) => !e.retry).map((e) => e.item),
                    prefs.hide,
                    prefs.layout,
                    accent,
                  );
                  setNotice(ok ? "已导出默写纸（打开文件可打印/另存 PDF）" : "导出失败：下载被拦截，请重试");
                }}
                className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-[14px] bg-[var(--fill)] py-2.5 font-semibold"
              >
                <Download size={16} /> 默写纸
              </button>
              <button
                type="button"
                aria-label="调整听写设置"
                onClick={() => setPhase("setup")}
                className="min-h-12 rounded-[14px] bg-[var(--fill)] py-2.5 font-semibold"
              >
                调整设置
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (!entry) {
    return (
      <div className={wrap}>
        {header}
        <Loading text="正在出题…" />
      </div>
    );
  }

  const norm = (t: string) => t.trim().toLowerCase().replace(/['\-\s]/g, "");
  return (
    <div className={wrap}>
      {header}
      <ProgressBar value={index} total={entries.length} />
      <article className="mt-3 rounded-[20px] bg-[var(--surface)] p-5 md:p-8" aria-label="听写题目">
        <p className="text-[13px] font-semibold text-[var(--accent)]" role="status">
          {speaking
            ? "正在播报…"
            : feedback !== null
              ? feedback
                ? "写对了"
                : "写错了"
              : prefs.mode === "paper"
                ? revealed
                  ? "对照答案自评"
                  : "听完在纸上写"
                : "听播报，写出这个词"}
          {entry.retry ? " · 错词重现" : ""}
          {` · 已写对 ${firstCorrect}/${firstTotal}`}
        </p>

        {prefs.content !== "en" && feedback === null && (
          <p className="mt-2 text-2xl font-bold leading-snug">
            {stripPos(entry.item.meaning)}
          </p>
        )}

        <button
          type="button"
          aria-label="重播这一词"
          onClick={() => broadcast(entry)}
          className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-[14px] bg-[var(--accent-soft)] px-5 py-3 font-semibold text-[var(--accent)]"
        >
          <Volume2 size={18} /> 重播
        </button>

        {prefs.mode === "screen" ? (
          <form
            className="mt-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (feedback === null && typed.trim()) {
                judge(norm(typed) === norm(entry.item.word));
              }
            }}
          >
            <label htmlFor="dictation-input" className="text-sm font-medium">
              写出听到的词
            </label>
            <input
              ref={inputRef}
              id="dictation-input"
              aria-label="写出听到的词"
              value={typed}
              disabled={feedback !== null}
              onChange={(e) => {
                const value = e.target.value;
                setTyped(value);
                // 拼对自动判；拼错等点「检查」/回车，不抢先判错。
                if (
                  feedback === null &&
                  value.trim() &&
                  norm(value) === norm(entry.item.word)
                ) {
                  judge(true);
                }
              }}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="type what you hear…"
              className={`headword mt-1.5 w-full rounded-[12px] px-4 py-3 text-lg outline-none focus:ring-2 focus:ring-[var(--accent)]/40 ${
                feedback === null
                  ? "bg-[var(--fill)]"
                  : feedback
                    ? "bg-[var(--green-soft)] text-[var(--green)]"
                    : "bg-[var(--danger-soft)] text-[var(--danger)]"
              }`}
            />
            {feedback === null && (
              <button
                type="submit"
                disabled={!typed.trim()}
                aria-label="检查听写"
                className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-40"
              >
                检查
              </button>
            )}
          </form>
        ) : (
          <div className="mt-5">
            {revealed || feedback !== null ? (
              <>
                <p className="headword text-3xl font-bold">{entry.item.word}</p>
                <p className="mt-1 text-[15px] text-[var(--dim)]">
                  {entry.item.meaningsZh}
                </p>
                {feedback === null && (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-label="自评写错了"
                      onClick={() => judge(false)}
                      className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-[14px] bg-[var(--danger-soft)] py-2.5 font-semibold text-[var(--danger)]"
                    >
                      <X size={17} /> 写错了
                    </button>
                    <button
                      type="button"
                      aria-label="自评写对了"
                      onClick={() => judge(true)}
                      className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-[14px] bg-[var(--green-soft)] py-2.5 font-semibold text-[var(--green)]"
                    >
                      <Check size={17} /> 写对了
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                在纸上写，播完显示答案
              </p>
            )}
          </div>
        )}

        {feedback !== null && (
          <div className="mt-5 hairline-t pt-4" role="status">
            <p
              className={`font-semibold ${feedback ? "text-[var(--green)]" : "text-[var(--danger)]"}`}
            >
              {feedback
                ? "写对了"
                : `正确词形：${entry.item.word}`}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              {entry.item.word}
              {entry.item.ipaUk || entry.item.ipaUs
                ? ` ${accent === "en-US" ? entry.item.ipaUs || entry.item.ipaUk : entry.item.ipaUk || entry.item.ipaUs}`
                : ""}
              ：{entry.item.meaningsZh}
              {entry.item.exampleEn
                ? `。${entry.item.exampleEn}（${entry.item.exampleZh}）`
                : ""}
            </p>
            {!feedback && notice && (
              <p className="mt-2 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm font-medium text-[var(--amber)]">
                {notice}
                {entry.retry ? "" : " 错词会再出现一次"}
              </p>
            )}
          </div>
        )}
      </article>
      <button
        type="button"
        aria-label="重新设置听写"
        onClick={() => {
          cancelRef.current?.();
          if (timerRef.current) window.clearTimeout(timerRef.current);
          session.clear();
          setPhase("setup");
        }}
        className="mt-3 min-h-11 text-sm font-semibold text-[var(--accent)]"
      >
        重新设置 ›
      </button>
    </div>
  );
}

// ---------- 对对碰 ----------

interface MatchCard {
  cardId: string;
  item: PracticeItem;
  side: "en" | "zh";
  text: string;
}

function shuffleCards<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j] as T, arr[i] as T];
  }
  return arr;
}

function formatElapsed(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function MatchGame({
  initialScope,
  onExit,
  onOpenWord,
}: {
  initialScope?: QuizScope;
  onExit: () => void;
  onOpenWord: (id: number) => void;
}) {
  const [scope, setScope] = useState<QuizScope>(initialScope ?? { kind: "all" });
  const [round, setRound] = useState(0);
  const [cards, setCards] = useState<MatchCard[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [matched, setMatched] = useState<Set<string>>(new Set());
  const [wrongPair, setWrongPair] = useState<Set<string>>(new Set());
  const [wrongLogged, setWrongLogged] = useState<Set<string>>(new Set());
  const [wrongItems, setWrongItems] = useState<PracticeItem[]>([]);
  const [steps, setSteps] = useState(0);
  const [errors, setErrors] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const [notice, setNotice] = useTransientNotice();
  const lockRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const log = usePracticeLog(setNotice);

  const data = useQuery({
    queryKey: ["practice-match", quizScopeKey(scope), round],
    queryFn: () =>
      api.getPracticeSet({
        mode: "match",
        count: 8,
        shuffle: true,
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
        scope,
      }),
    staleTime: Infinity,
  });
  const [restoredMatch, setRestoredMatch] = useState<{
    items: PracticeItem[];
    scopeKey: string;
    round: number;
  } | null>(null);
  const restoredRoundRef = useRef<number | null>(null);
  // 恢复的对局只在同范围同局次有效；换范围/换一局用新取的题。
  const items = useMemo(
    () =>
      restoredMatch &&
      restoredMatch.scopeKey === quizScopeKey(scope) &&
      restoredMatch.round === round
        ? restoredMatch.items
        : (data.data?.items ?? []),
    [restoredMatch, data.data, scope, round],
  );
  const matchSession = useSessionSnapshot(
    `practice-match-${quizScopeKey(scope)}`,
    cards.length > 0 && !finished
      ? {
          localDate: todayLocal(), scope, round, items, cards,
          selected, matched: [...matched], wrongLogged: [...wrongLogged],
          wrongItems, steps, errors, elapsed,
        }
      : null,
    (snap) => {
      restoredRoundRef.current = snap.round;
      setScope(snap.scope);
      setRound(snap.round);
      setRestoredMatch({
        items: snap.items,
        scopeKey: quizScopeKey(snap.scope),
        round: snap.round,
      });
      setCards(snap.cards);
      setSelected(snap.selected);
      setMatched(new Set(snap.matched));
      setWrongLogged(new Set(snap.wrongLogged));
      setWrongItems(snap.wrongItems);
      setSteps(snap.steps);
      setErrors(snap.errors);
      setElapsed(snap.elapsed);
      setStartedAt(snap.steps > 0 ? Date.now() - snap.elapsed * 1000 : null);
      setNotice("已恢复上次对局");
    },
  );
  const itemsKey = `${round}:${quizScopeKey(scope)}:${items.map(itemKey).join(",")}`;

  useEffect(() => {
    if (restoredRoundRef.current === round && restoredMatch) return;
    if (items.length === 0) {
      setCards([]);
      return;
    }
    setCards(
      shuffleCards(
        items.flatMap((item): MatchCard[] => [
          { cardId: `${itemKey(item)}:en`, item, side: "en", text: item.word },
          {
            cardId: `${itemKey(item)}:zh`,
            item,
            side: "zh",
            text: stripPos(item.meaning),
          },
        ]),
      ),
    );
    setSelected(null);
    setMatched(new Set());
    setWrongPair(new Set());
    setWrongLogged(new Set());
    setWrongItems([]);
    setSteps(0);
    setErrors(0);
    setElapsed(0);
    setStartedAt(null);
    setFinished(false);
    lockRef.current = false;
    // itemsKey 变化 = 新一局（换词/换范围）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey]);

  useEffect(() => {
    if (startedAt === null || finished) return;
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [startedAt, finished]);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const header = (
    <NavHeader
      title="对对碰"
      backLabel="退出对对碰"
      onBack={onExit}
      right={
        items.length > 0
          ? `${matched.size} / ${items.length} 对`
          : undefined
      }
    />
  );

  if (data.isPending) {
    return (
      <div className={wrap}>
        {header}
        <Loading text="正在发牌…" />
      </div>
    );
  }
  if (data.error) {
    return (
      <div className={wrap}>
        {header}
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      </div>
    );
  }

  const pick = (card: MatchCard) => {
    if (lockRef.current || finished) return;
    if (matched.has(itemKey(card.item))) return;
    if (selected === card.cardId) {
      setSelected(null);
      return;
    }
    if (startedAt === null) setStartedAt(Date.now());
    if (!selected) {
      setSelected(card.cardId);
      return;
    }
    const first = cards.find((c) => c.cardId === selected);
    if (!first) {
      setSelected(card.cardId);
      return;
    }
    // 点两个同侧卡只是换选，不算配错、不记账。
    if (first.side === card.side) {
      setSelected(card.cardId);
      return;
    }
    setSteps((n) => n + 1);
    if (itemKey(first.item) === itemKey(card.item) && first.side !== card.side) {
      const nextMatched = new Set(matched);
      nextMatched.add(itemKey(card.item));
      setMatched(nextMatched);
      setSelected(null);
      log.mutate({ item: card.item, quizType: "match", correct: true, attempt: `${round}-${itemKey(card.item)}` });
      if (nextMatched.size >= items.length) {
        setFinished(true);
        matchSession.clear();
        if (startedAt !== null) {
          setElapsed(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
        }
      }
      return;
    }
    // 配错：翻回、记一次错误；配错的词进生词本，整局每词最多记一次防刷。
    setErrors((n) => n + 1);
    setWrongPair(new Set([first.cardId, card.cardId]));
    lockRef.current = true;
    const nextLogged = new Set(wrongLogged);
    for (const item of [first.item, card.item]) {
      if (!nextLogged.has(itemKey(item))) {
        nextLogged.add(itemKey(item));
        log.mutate({ item, quizType: "match", correct: false, attempt: `${round}-${itemKey(item)}` });
        setWrongItems((list) =>
          list.some((x) => itemKey(x) === itemKey(item)) ? list : [...list, item],
        );
      }
    }
    setWrongLogged(nextLogged);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setWrongPair(new Set());
      setSelected(null);
      lockRef.current = false;
    }, 650);
  };

  return (
    <div className={wrap}>
      {header}
      <div className="rounded-[16px] bg-[var(--surface)] p-4">
        <ScopeSelect
          value={scope}
          onChange={(next) => {
            setScope(next);
            setRound((r) => r + 1);
          }}
          label="对对碰范围"
        />
      </div>

      {items.length < 2 ? (
        <div className="mt-4 rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <Puzzle size={32} className="mx-auto text-[var(--dim)]" />
          <p className="mt-2 text-lg font-semibold">这个范围凑不出一局</p>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
            至少需要 2 个词，换个范围
          </p>
          <button
            type="button"
            onClick={() => {
              setScope({ kind: "all" });
              setRound((r) => r + 1);
            }}
            className="mt-5 min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
          >
            用全部词库来一局
          </button>
        </div>
      ) : (
        <>
          <div
            className="mt-4 flex items-center justify-center gap-5 text-sm font-medium"
            aria-label={`用时 ${formatElapsed(elapsed)}，步数 ${steps}，错误 ${errors}`}
          >
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Timer size={16} className="text-[var(--dim)]" />
              {formatElapsed(elapsed)}
            </span>
            <span className="tabular-nums">步数 {steps}</span>
            <span className="tabular-nums text-[var(--danger)]">错误 {errors}</span>
            <button
              type="button"
              aria-label="换一局新词"
              onClick={() => setRound((r) => r + 1)}
              className="inline-flex min-h-11 items-center gap-1 font-semibold text-[var(--accent)]"
            >
              <Repeat size={15} /> 换一局
            </button>
          </div>
          <div className="mt-2">
            <ProgressBar value={matched.size} total={items.length} />
          </div>

          <div
            className="mt-3 grid grid-cols-4 gap-2"
            role="group"
            aria-label="对对碰卡片"
          >
            {cards.map((card) => {
              const isMatched = matched.has(itemKey(card.item));
              const isSelected = selected === card.cardId;
              const isWrong = wrongPair.has(card.cardId);
              return (
                <button
                  key={card.cardId}
                  type="button"
                  disabled={isMatched || finished}
                  aria-label={
                    card.side === "en"
                      ? `英文卡 ${card.text}${isMatched ? "，已配对" : ""}`
                      : `中文卡 ${card.text}${isMatched ? "，已配对" : ""}`
                  }
                  aria-pressed={isSelected}
                  onClick={() => pick(card)}
                  className={`flex h-[88px] items-center justify-center rounded-[14px] px-1.5 py-2 text-center transition-opacity duration-200 ${
                    isMatched
                      ? "bg-[var(--green-soft)] text-[var(--green)] opacity-45"
                      : isWrong
                        ? "shake bg-[var(--danger-soft)] text-[var(--danger)]"
                        : isSelected
                          ? "bg-[var(--accent-soft)] text-[var(--accent)] shadow-[inset_0_0_0_2px_var(--accent)]"
                          : card.side === "en"
                            ? "bg-[var(--surface)]"
                            : "bg-[var(--fill)]"
                  }`}
                >
                  <span
                    className={
                      card.side === "en"
                        ? "headword break-words text-[15px] font-semibold leading-tight"
                        : "break-words text-[13px] font-medium leading-snug"
                    }
                  >
                    {isMatched ? <Check size={18} className="mx-auto" /> : card.text}
                  </span>
                </button>
              );
            })}
          </div>

          {notice && !finished && (
            <p
              role="status"
              className="mt-3 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm font-medium text-[var(--amber)]"
            >
              {notice}
            </p>
          )}

          {finished && (
            <section
              className="mt-4 rounded-[20px] bg-[var(--surface)] p-6"
              aria-label="对对碰结果"
            >
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green-fill)] text-white">
                <Check size={28} />
              </span>
              <p className="mt-3 text-center text-lg font-semibold">
                全部配对完成
              </p>
              <p className="mt-1 text-center text-sm leading-relaxed text-[var(--dim)]">
                用时 {formatElapsed(elapsed)} · 步数 {steps} · 错误 {errors}
                {wrongItems.length > 0
                  ? ` · 配错 ${wrongItems.length} 词已进生词本`
                  : " · 零错误"}
              </p>
              {wrongItems.length > 0 && (
                <ul className="mt-4 divide-y-[0.5px] divide-[var(--border)]" aria-label="配错的词">
                  {wrongItems.map((item) => (
                    <li key={itemKey(item)}>
                      {item.kind === "word" ? (
                        <button
                          type="button"
                          onClick={() => onOpenWord(Number(item.itemId))}
                          aria-label={`查看配错词 ${item.word} 详情`}
                          className="flex min-h-12 w-full items-center gap-2 py-2.5 text-left"
                        >
                          <span className="headword text-[17px] font-semibold">{item.word}</span>
                          <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                            {item.meaningsZh}
                          </span>
                          <span className="text-sm text-[var(--accent)]">详情 ›</span>
                        </button>
                      ) : (
                        <p className="flex min-h-12 items-center gap-2 py-2.5">
                          <span className="headword text-[17px] font-semibold">{item.word}</span>
                          <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
                            {item.meaningsZh}
                          </span>
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                aria-label="再来一局对对碰"
                onClick={() => setRound((r) => r + 1)}
                className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] py-2.5 font-semibold text-[var(--on-accent)]"
              >
                <RotateCcw size={17} /> 再来一局（自动换词）
              </button>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function PracticeSession({
  mode,
  scope,
  paused,
  onExit,
  onOpenWord,
}: {
  mode: PracticeMode;
  scope?: QuizScope;
  paused: boolean;
  onExit: () => void;
  onOpenWord: (id: number) => void;
}) {
  // 练习统一以课程为准：入口没带范围时默认当前课程，
  // 不再默认生词本/全部词库（显式切换仍在各练习的范围选择器里）。
  const coursesQuery = useQuery({
    queryKey: ["courses", todayLocal()],
    queryFn: () =>
      api.listCourses({
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    enabled: !scope,
  });
  if (!scope && coursesQuery.isPending) {
    return (
      <div className={wrap}>
        <Loading text="正在打开当前课程…" />
      </div>
    );
  }
  const currentCourseId = coursesQuery.data?.currentCourseId;
  const effectiveScope: QuizScope =
    scope ??
    (currentCourseId
      ? { kind: "course", courseId: currentCourseId }
      : { kind: "all" });
  const key = `${mode}-${quizScopeKey(effectiveScope)}`;
  if (mode === "listen") {
    return (
      <ListenPlayer
        key={key}
        initialScope={effectiveScope}
        paused={paused}
        onExit={onExit}
        onOpenWord={onOpenWord}
      />
    );
  }
  if (mode === "dictation") {
    return (
      <Dictation
        key={key}
        initialScope={effectiveScope}
        onExit={onExit}
        onOpenWord={onOpenWord}
      />
    );
  }
  return (
    <MatchGame
      key={key}
      initialScope={effectiveScope}
      onExit={onExit}
      onOpenWord={onOpenWord}
    />
  );
}
