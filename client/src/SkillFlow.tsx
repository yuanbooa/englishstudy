// 技能流程自动化：方法不讲授、只嵌入流程。
// 每条链材料系统自动选（覆盖率推荐 + 完成数轮换）、步步自动推进判分、
// 脚手架按历史表现渐隐、完成自动结算入账（gradeItem 一本账，错误进
// 错误日志、产出扫描主动词、周复盘同口径）。用户只做当前一步的动作。
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Actions } from "../../server/src/actions";
import { Check, Mic, Play, RotateCcw, Square, Volume2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import type { FiveStepItem } from "./FiveStep";
import { ShadowingPractice } from "./Shadowing";
import type { TaskCompletion, TaskError } from "./TaskPractice";
import { todayLocal, type Grade } from "./shared";
import { speak, speakQueue, speechSupported, stopSpeaking } from "./speech";
import {
SCAFFOLD_LABELS,
oneLineHint,
type SkillChain,
} from "../../server/src/skill-flow";

const FIELDS = actionFields<typeof Actions>();

// ---------- 共用小工具 ----------

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededPick<T>(values: T[], seedText: string, count: number): T[] {
  const arr = [...values];
  let seed = hashSeed(seedText) || 1;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = tmp;
  }
  return arr.slice(0, count);
}

export function countWords(text: string): number {
  return (text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []).length;
}

function formatClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const normalize = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim();

function gradeFromRatio(ratio: number): Grade {
  return ratio >= 0.99 ? "good" : ratio >= 0.5 ? "hard" : "again";
}

interface ChainState {
  done: number;
  scaffold: 0 | 1 | 2;
  ready: boolean;
}

function useChainState(chain: SkillChain): ChainState {
  const query = useQuery({
    queryKey: ["skill-flow-state"],
    queryFn: () => api.getSkillFlowState({}),
    staleTime: 0,
  });
  const row = query.data?.chains.find((c) => c.chain === chain);
  return {
    done: row?.done ?? 0,
    scaffold: (row?.scaffold ?? 0) as 0 | 1 | 2,
    // 拉取失败诚实降级完整支架，不卡练习。
    ready: !query.isPending,
  };
}

/**
 * 流程内状态持久化：步号 + 输入存 session_state，刷新续原步；
 * 完成时清除。只在用户未动过时回填，绝不覆盖正在输入的内容。
 */
function useFlowState<T extends Record<string, unknown>>(
  key: string,
  initial: T,
): [T, (patch: Partial<T>) => void, () => void] {
  const [state, setState] = useState<T>(initial);
  const touchedRef = useRef(false);
  const readyRef = useRef(false);
  const query = useQuery({
    queryKey: ["skill-flow-session", key],
    queryFn: () => api.getSessionState({ key }),
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!query.data || readyRef.current) return;
    readyRef.current = true;
    if (touchedRef.current || !query.data.stateJson) return;
    try {
      const parsed = JSON.parse(query.data.stateJson) as Partial<T> & { __localDate?: string };
      if (parsed.__localDate && parsed.__localDate !== todayLocal()) {
        void api.clearSessionState({ key }).catch(() => undefined);
        return;
      }
      const { __localDate: _ignored, ...rest } = parsed;
      setState((prev) => ({ ...prev, ...rest }));
    } catch {
      /* 快照损坏当新流程 */
    }
  }, [query.data]);
  const save = useMutation({
    mutationFn: (stateJson: string) => api.saveSessionState({ key, stateJson }),
  });
  const saveRef = useRef(save.mutate);
  saveRef.current = save.mutate;
  const firstRef = useRef(true);
  useEffect(() => {
    if (firstRef.current) {
      firstRef.current = false;
      return;
    }
    if (!touchedRef.current) return;
    const t = window.setTimeout(() => {
      saveRef.current(JSON.stringify({ ...state, __localDate: todayLocal() }));
    }, 600);
    return () => window.clearTimeout(t);
  }, [state]);
  const patch = (p: Partial<T>) => {
    touchedRef.current = true;
    setState((prev) => ({ ...prev, ...p }));
  };
  const clear = () => {
    void api.clearSessionState({ key }).catch(() => undefined);
  };
  return [state, patch, clear];
}

function FlowShell({
  steps,
  current,
  hint,
  scaffold,
  children,
}: {
  steps: string[];
  current: number;
  hint: string;
  scaffold: 0 | 1 | 2;
  children: ReactNode;
}) {
  return (
    <div>
      <div
        className="flex items-center gap-1"
        role="group"
        aria-label={`流程进度：${steps.map((s, i) => `${s}${i < current ? "已完成" : i === current ? "当前" : "未完成"}`).join("，")}`}
      >
        {steps.map((label, i) => (
          <span
            key={label}
            aria-current={i === current ? "step" : undefined}
            className={`flex min-h-8 flex-1 items-center justify-center gap-0.5 rounded-full px-1 py-1 text-center text-[12px] font-semibold ${
              i === current
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : i < current
                  ? "bg-[var(--green-soft)] text-[var(--green)]"
                  : "bg-[var(--fill)] text-[var(--dim)]"
            }`}
          >
            {i < current && <Check size={12} aria-hidden="true" />}
            {label}
          </span>
        ))}
      </div>
      <p className="mt-2 flex items-baseline justify-between gap-2 text-[13px] text-[var(--dim)]">
        <span className="min-w-0">{hint}</span>
        <span className="shrink-0">{SCAFFOLD_LABELS[scaffold]}</span>
      </p>
      <div className="mt-3">{children}</div>
    </div>
  );
}

function PrimaryButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      className="mt-4 min-h-14 w-full rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)] disabled:opacity-40"
    >
      {label}
    </button>
  );
}

function Feedback({ ok, text }: { ok: boolean; text: string }) {
  return (
    <p
      role="status"
      className={`mt-3 rounded-[12px] px-3 py-2 text-sm leading-relaxed ${
        ok
          ? "bg-[var(--green-soft)] text-[var(--green)]"
          : "bg-[var(--danger-soft)] text-[var(--danger)]"
      }`}
    >
      {text}
    </p>
  );
}

/** 单选题：点选即判分、一句话反馈、自动下一题。 */
function ChoiceStep({
  prompt,
  promptSub,
  options,
  answer,
  explain,
  judge,
  onDone,
}: {
  prompt: string;
  promptSub?: string;
  options: string[];
  /** 本地判分答案；服务端判分（主旨）传 judge，答案不在客户端。 */
  answer?: string;
  explain: string;
  judge?: (picked: string) => Promise<boolean>;
  onDone: (ok: boolean, picked: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [judgedOk, setJudgedOk] = useState<boolean | null>(null);
  // 题库把答案存首位（功能词/连接词/主旨全量如此）：渲染前洗牌，
  // 一次挂载内顺序稳定；判分按文本/原始索引映射，不受顺序影响。
  const [shuffledOptions] = useState(() => {
    const arr = [...new Set(options)];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j] as string, arr[i] as string];
    }
    return arr;
  });
  const timerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );
  const pick = (option: string) => {
    if (picked !== null) return;
    setPicked(option);
    if (judge) {
      void judge(option)
        .then((ok) => {
          setJudgedOk(ok);
          timerRef.current = window.setTimeout(() => onDone(ok, option), ok ? 1000 : 2300);
        })
        .catch(() => {
          setJudgedOk(false);
          timerRef.current = window.setTimeout(() => onDone(false, option), 1600);
        });
      return;
    }
    const ok = option === answer;
    setJudgedOk(ok);
    timerRef.current = window.setTimeout(() => onDone(ok, option), ok ? 1000 : 2300);
  };
  return (
    <div>
      <p className="text-[18px] font-semibold leading-relaxed">{prompt}</p>
      {promptSub && <p className="mt-0.5 text-sm text-[var(--dim)]">{promptSub}</p>}
      <div className="mt-3 grid gap-2" role="group" aria-label="选项">
        {shuffledOptions.map((option) => {
          const isAnswer = answer !== undefined && option === answer;
          const isPicked = option === picked;
          const cls =
            picked === null || judgedOk === null
              ? isPicked
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "bg-[var(--fill)]"
              : isAnswer || (judge && isPicked && judgedOk)
                ? "bg-[var(--green-soft)] text-[var(--green)]"
                : isPicked
                  ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                  : "bg-[var(--fill)] opacity-60";
          return (
            <button
              key={option}
              type="button"
              disabled={picked !== null}
              aria-label={`选项 ${option}`}
              aria-pressed={isPicked}
              onClick={() => pick(option)}
              className={`flex min-h-12 items-center justify-between gap-2 rounded-[14px] px-4 py-2.5 text-left text-[16px] font-medium ${cls}`}
            >
              <span>{option}</span>
              {judgedOk !== null && (isAnswer || (judge && isPicked && judgedOk)) && <Check size={18} aria-hidden="true" />}
              {judgedOk !== null && isPicked && !judgedOk && <X size={18} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {picked !== null && judgedOk !== null && (
        <Feedback
          ok={judgedOk}
          text={`${judgedOk ? "对了。" : answer !== undefined ? `不对，应是「${answer}」。` : "不对。"}${explain}`}
        />
      )}
    </div>
  );
}

/** 录音器：无麦克风诚实降级默念计时；录音只回放不落库。 */
function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      try {
        if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
      } catch { /* 清理忽略 */ }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );
  const start = async () => {
    setAudioUrl(null);
    setNote("");
    chunksRef.current = [];
    const canRecord =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";
    if (!canRecord) {
      setNote("此设备不支持录音，开口说，计时自评");
      setRecording(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        if (chunksRef.current.length === 0) return;
        const url = URL.createObjectURL(
          new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }),
        );
        urlRef.current = url;
        setAudioUrl(url);
      };
      recorder.start();
      setRecording(true);
    } catch {
      setNote("麦克风不可用，开口说，计时自评");
      setRecording(true);
    }
  };
  const stop = () => {
    try {
      if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    } catch { /* 无录音也继续 */ }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setRecording(false);
  };
  return { recording, audioUrl, note, start, stop };
}

/** 语音转写（有则用、无则明示打字）：只作产出文本与主动词扫描。 */
function recognizeOnce(onText: (text: string) => void, onNote: (note: string) => void) {
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
    | (new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
        onerror: (() => void) | null;
        start: () => void;
      })
    | undefined;
  if (!Ctor) {
    onNote("此设备不支持语音转写，说完打字补一句即可");
    return;
  }
  try {
    const rec = new Ctor();
    rec.lang = "en-GB";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript ?? "";
      if (text) onText(text);
    };
    rec.onerror = () => onNote("语音识别没听清，说完打字补一句即可");
    rec.start();
    onNote("正在听…");
  } catch {
    onNote("语音识别不可用，说完打字补一句即可");
  }
}


// ---------- 材料：覆盖率推荐短文，轮换不重复 ----------

interface MaterialSentence {
  en: string;
  zh: string;
  tokens?: {
    text: string;
    wordId: number | null;
    word: string;
    meaningsZh: string;
    familiarity: string | null;
  }[];
}
interface Material {
  articleId: string | null;
  titleZh: string;
  knownPct: number | null;
  wordCount: number;
  sentences: MaterialSentence[];
  gistQuestion: string;
  gistOptions: string[];
  unknownTop: string[];
}

function useArticleMaterial(done: number, enabled: boolean, fixedId?: string | null) {
  const today = todayLocal();
  const list = useQuery({
    queryKey: ["articles", today],
    queryFn: () => api.getArticles({ localDate: today }),
    enabled,
  });
  const articles = list.data?.articles ?? [];
  const recommended = articles.filter((a) => a.recommended);
  const pool = recommended.length > 0 ? recommended : articles;
  const picked = fixedId
    ? (articles.find((a) => a.id === fixedId) ?? pool[done % Math.max(1, pool.length)])
    : pool.length > 0 ? pool[done % pool.length] : undefined;
  const detail = useQuery({
    queryKey: ["article", picked?.id ?? ""],
    queryFn: () => api.getArticle({ articleId: picked?.id as string }),
    enabled: enabled && Boolean(picked?.id),
  });
  const material: Material | null =
    picked && detail.data
      ? {
          articleId: picked.id,
          titleZh: picked.titleZh,
          knownPct: picked.knownPct,
          wordCount: picked.wordCount,
          sentences: detail.data.sentences,
          gistQuestion: detail.data.gistQuestion,
          gistOptions: detail.data.gistOptions,
          unknownTop: picked.unknownTop,
        }
      : null;
  return {
    material,
    pending: enabled && (list.isPending || (Boolean(picked) && detail.isPending)),
    error: list.error ?? detail.error,
    refetch: () => {
      void list.refetch();
      void detail.refetch();
    },
  };
}

function MaterialError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="py-4 text-center">
      <p className="text-sm text-[var(--danger)]">材料加载失败</p>
      <button
        type="button"
        aria-label="重试加载材料"
        onClick={onRetry}
        className="mt-2 min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-semibold"
      >
        重试
      </button>
    </div>
  );
}

interface PassagePayload {
  title?: string;
  titleZh?: string;
  articleId?: string;
  focus?: string;
  retellSlots?: string[];
  sentences: { en: string; zh: string }[];
  script?: string[];
  gist?: { question: string; options: string[] };
}
interface SpeakingPayload {
  prompt?: string;
  outline?: string;
  outlineSlots?: string[];
  chunks?: string[];
  seconds?: number;
  scenePrompts?: string[];
  checklist?: string[];
}
interface WritingPayload {
  genre?: string;
  prompt?: string;
  slots?: { label: string; starter: string }[];
  toolbox?: string[];
  targetWords?: number;
  checklist?: string[];
}
interface DialoguePayload {
  title?: string;
  turns: { speaker: string; en: string; zh: string }[];
}
interface SentencePayload {
  en: string;
  zh: string;
}

function parsePayload<T>(item: FiveStepItem): T | null {
  if (!item.payloadJson) return null;
  try {
    return JSON.parse(item.payloadJson) as T;
  } catch {
    return null;
  }
}

// ---------- 阅读五步：读 → 选 → 查 → 述 → 收 ----------

const READING_STEPS = ["读", "选", "查", "述", "收"];
const READING_HINTS = [
  "先通读抓大意，不查词",
  "选主旨和细节，点选即判",
  "逐句看，点生词进生词本",
  "合上原文，填复述四格",
  "确认生词回收，自动入账",
];

function ReadingFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const payload = parsePayload<PassagePayload>(item);
  const articleIdFromItem = item.id.startsWith("passage-article-")
    ? item.id.slice("passage-article-".length)
    : null;
  const fixedArticleId = payload?.articleId ?? articleIdFromItem;
  const useArticle = !payload || Boolean(fixedArticleId);
  const auto = useArticleMaterial(chain.done, useArticle, fixedArticleId);
  const [state, patch, clearFlow] = useFlowState(`skillflow:reading:${item.id}`, {
    step: 0,
    gistChoice: -1,
    gistOk: null as boolean | null,
    detailOk: null as boolean | null,
    added: [] as string[],
    retell: ["", "", "", ""] as string[],
    startedAt: 0,
  });
  const [wordPanel, setWordPanel] = useState<{
    word: string;
    wordId: number | null;
    meaningsZh: string;
  } | null>(null);
  const [zhShown, setZhShown] = useState<number[]>([]);
  const [finishError, setFinishError] = useState("");
  const [finishing, setFinishing] = useState(false);
  const queryClient = useQueryClient();
  const startedRef = useRef(Date.now());

  const material: Material | null = payload && !fixedArticleId
    ? {
        articleId: null,
        titleZh: payload.titleZh ?? payload.title ?? item.title,
        knownPct: null,
        wordCount: payload.sentences.reduce((a, s) => a + countWords(s.en), 0),
        sentences: payload.sentences,
        gistQuestion: payload.gist?.question ?? "",
        gistOptions: payload.gist?.options ?? [],
        unknownTop: [],
      }
    : auto.material;

  const skimSeconds = material
    ? Math.min(180, Math.max(40, Math.round((material.wordCount / ([90, 110, 130][chain.scaffold] ?? 90)) * 60)))
    : 60;
  const [remain, setRemain] = useState(skimSeconds);
  useEffect(() => {
    setRemain(skimSeconds);
  }, [skimSeconds]);
  useEffect(() => {
    if (state.step !== 0 || !material) return;
    const t = window.setInterval(() => setRemain((v) => Math.max(0, v - 1)), 1000);
    return () => window.clearInterval(t);
  }, [state.step, material]);
  useEffect(() => {
    if (state.step === 0 && material && remain === 0) patch({ step: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remain, state.step, material]);

  const addWord = useMutation({
    mutationFn: (wordId: number) =>
      api.setWordState({ wordId, action: "unknown", localDate: todayLocal(), context: "manual" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["articles"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });

  // 细节题：文中实词在语境中的意思（选项来自同篇其他词，作答前不露答案）。
  const detailQ = useMemo(() => {
    if (!material) return null;
    const tokens = material.sentences.flatMap((s) => s.tokens ?? []);
    const candidates = tokens.filter(
      (t) => t.wordId && t.meaningsZh && t.familiarity !== "known" && t.word.length >= 4,
    );
    const target = seededPick(candidates, `${item.id}:detail`, 1)[0];
    if (!target) return null;
    const others = seededPick(
      [...new Set(tokens.filter((t) => t.meaningsZh && t.meaningsZh !== target.meaningsZh).map((t) => t.meaningsZh))],
      `${item.id}:detail-opt`,
      3,
    );
    if (others.length < 2) return null;
    return {
      prompt: `文中 ${target.word} 是什么意思？`,
      options: seededPick([target.meaningsZh, ...others], `${item.id}:detail-order`, 4),
      answer: target.meaningsZh,
      explain: `${target.word} · ${target.meaningsZh}，已可进生词本回收。`,
    };
  }, [material, item.id]);

  if (useArticle && auto.pending) {
    return <p className="py-6 text-center text-sm text-[var(--dim)]">正在按已认识覆盖率选短文…</p>;
  }
  if (!material) return <MaterialError onRetry={auto.refetch} />;

  const retellText = state.retell.filter((t) => t.trim()).join(" ");
  const retellOk =
    chain.scaffold === 2
      ? countWords(retellText) >= 12
      : state.retell.every((t) => t.trim().length >= 2);
  const mistakes =
    (state.gistOk === false ? 1 : 0) + (state.detailOk === false ? 1 : 0);

  const finish = async () => {
    if (finishing) return;
    setFinishing(true);
    setFinishError("");
    const seconds = Math.max(30, Math.round((Date.now() - startedRef.current) / 1000));
    try {
      if (material.articleId) {
        await api.completeReading({
          articleId: material.articleId,
          mode: "intensive",
          minutes: Math.max(0.5, Math.round((seconds / 60) * 10) / 10),
          retell: {
            topic: state.retell[0] ?? "",
            key: state.retell[1] ?? "",
            example: state.retell[2] ?? "",
            conclusion: state.retell[3] ?? "",
          },
          ...(state.gistChoice >= 0 ? { gistChoice: state.gistChoice } : {}),
          recordGistError: false,
          recordProgress: false,
          localDate: todayLocal(),
        });
      }
    } catch (e) {
      setFinishing(false);
      setFinishError(`阅读记录保存失败：${e instanceof Error ? e.message : "请重试"}`);
      return;
    }
    clearFlow();
    const errors: TaskError[] = [];
    if (state.gistOk === false) {
      errors.push({
        errorType: "reading",
        wrongText: material.gistOptions[state.gistChoice] ?? "主旨选错",
        correctText: `${material.titleZh} · ${material.gistQuestion}`.slice(0, 300),
      });
    }
    if (state.detailOk === false && detailQ) {
      errors.push({
        errorType: "reading",
        wrongText: detailQ.prompt,
        correctText: detailQ.explain.slice(0, 300),
      });
    }
    onComplete({
      detail: `阅读《${material.titleZh}》${mistakes === 0 ? "主旨细节全对" : `错 ${mistakes} 题`} · 回收生词 ${state.added.length} 个`,
      mistakes,
      penalty: mistakes === 0 ? 0.1 : mistakes === 1 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(1 - mistakes / 2),
      sentence: retellText,
      meta: {
        type: material.articleId ? "reading" : "passage",
        seconds,
        words: countWords(retellText),
        sentences: material.sentences.length,
        checklist: ["读", "选", "查", "述", "收"],
      },
      errors,
    });
  };

  return (
    <FlowShell
      steps={READING_STEPS}
      current={state.step}
      hint={`${READING_HINTS[state.step]} · 《${material.titleZh}》${material.knownPct !== null ? ` 已认识 ${material.knownPct}%` : ""}`}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && (
        <div>
          <p className="text-sm tabular-nums text-[var(--dim)]" aria-live="polite">
            限时 {formatClock(remain)} · {material.wordCount} 词 · 中文已遮
          </p>
          <div className="mt-2 space-y-2.5 rounded-[16px] bg-[var(--fill)] px-4 py-4">
            {material.sentences.map((s, i) => (
              <p key={i} className="headword text-[17px] leading-relaxed">{s.en}</p>
            ))}
          </div>
          <PrimaryButton label="读完了，选主旨" onClick={() => patch({ step: 1 })} />
        </div>
      )}

      {state.step === 1 && (
        <div>
          {state.gistOk === null && material.gistOptions.length >= 2 ? (
            <ChoiceStep
              key="gist"
              prompt={material.gistQuestion || "这篇主要讲什么？"}
              options={material.gistOptions}
              explain="回看首尾句，主旨是概括不是细节。"
              judge={async (picked) => {
                const choice = material.gistOptions.indexOf(picked);
                const r = material.articleId
                  ? await api.checkArticleGist({ articleId: material.articleId, choice })
                  : await api.checkItemGist({ itemId: item.id, choice });
                return r.correct;
              }}
              onDone={(ok, picked) => {
                patch({ gistChoice: material.gistOptions.indexOf(picked), gistOk: ok });
              }}
            />
          ) : detailQ && state.detailOk === null ? (
            <>
              <p role="status" className={`mb-3 rounded-[12px] px-3 py-2 text-sm ${state.gistOk ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"}`}>
                {state.gistOk ? "主旨对了。" : "主旨不对，再看首尾句。"}
              </p>
              <ChoiceStep
                key="detail"
                prompt={detailQ.prompt}
                promptSub="细节题 · 先猜再选"
                options={detailQ.options}
                answer={detailQ.answer}
                explain={detailQ.explain}
                onDone={(ok) => patch({ detailOk: ok, step: 2 })}
              />
            </>
          ) : (
            <PrimaryButton label="逐句精读" onClick={() => patch({ step: 2 })} />
          )}
        </div>
      )}

      {state.step === 2 && (
        <div>
          <div className="space-y-3.5 rounded-[16px] bg-[var(--fill)] px-4 py-4">
            {material.sentences.map((s, i) => (
              <div key={i}>
                <p className="text-[17px] leading-[1.75]">
                  {(s.tokens ?? s.en.split(/(\s+)/).map((text) => ({
                    text, wordId: null, word: "", meaningsZh: "", familiarity: null,
                  }))).map((t, ti) =>
                    /^[A-Za-z]/.test(t.text) ? (
                      <button
                        key={ti}
                        type="button"
                        aria-label={`查词 ${t.text}`}
                        onClick={() =>
                          setWordPanel({
                            word: t.word || t.text,
                            wordId: t.wordId,
                            meaningsZh: t.meaningsZh,
                          })
                        }
                        className={`reading-word rounded ${t.familiarity === "new" ? "text-[var(--danger)] underline decoration-dotted underline-offset-4" : ""}`}
                      >
                        {t.text}
                      </button>
                    ) : (
                      <span key={ti}>{t.text}</span>
                    ),
                  )}
                  <button
                    type="button"
                    aria-label={`朗读第 ${i + 1} 句`}
                    onClick={() => speak(s.en)}
                    className="ml-1.5 inline-flex min-h-9 min-w-9 items-center justify-center rounded-full bg-[var(--surface)] align-middle text-[var(--accent)]"
                  >
                    <Volume2 size={15} />
                  </button>
                </p>
                {chain.scaffold === 0 && s.zh && (
                  <p className="mt-0.5 text-sm text-[var(--dim)]">{s.zh}</p>
                )}
                {chain.scaffold === 1 && s.zh && (
                  zhShown.includes(i) ? (
                    <p className="mt-0.5 text-sm text-[var(--dim)]">{s.zh}</p>
                  ) : (
                    <button
                      type="button"
                      aria-label={`显示第 ${i + 1} 句中文`}
                      onClick={() => setZhShown([...zhShown, i])}
                      className="mt-0.5 min-h-9 text-[13px] font-medium text-[var(--accent)]"
                    >
                      看中文
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
          {wordPanel && (
            <div className="mt-3 rounded-[14px] bg-[var(--surface)] px-4 py-3" role="status">
              <p className="flex flex-wrap items-baseline gap-2">
                <span className="headword text-xl font-bold">{wordPanel.word}</span>
                <span className="text-[15px]">{wordPanel.meaningsZh || "不在基座词库，先按上下文猜"}</span>
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  aria-label={`朗读 ${wordPanel.word}`}
                  onClick={() => speak(wordPanel.word)}
                  className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 font-semibold"
                >
                  朗读
                </button>
                {wordPanel.wordId !== null && (
                  <button
                    type="button"
                    disabled={addWord.isPending || state.added.includes(wordPanel.word)}
                    aria-label={`把 ${wordPanel.word} 加入生词本`}
                    onClick={() => {
                      addWord.mutate(wordPanel.wordId as number);
                      patch({ added: [...state.added, wordPanel.word] });
                    }}
                    className="min-h-11 rounded-full bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    {state.added.includes(wordPanel.word) ? "已进生词本" : "进生词本"}
                  </button>
                )}
              </div>
            </div>
          )}
          <PrimaryButton
            label={`查完了，复述${state.added.length > 0 ? `（已回收 ${state.added.length} 词）` : ""}`}
            onClick={() => patch({ step: 3 })}
          />
        </div>
      )}

      {state.step === 3 && (
        <div>
          {chain.scaffold === 2 ? (
            <label className="block">
              <span className="text-sm font-medium">用自己的话复述全文</span>
              <textarea
                aria-label="复述全文"
                {...FIELDS.completeReading.retell.topic}
                value={state.retell.join(" ")}
                onChange={(e) => patch({ retell: [e.target.value, "", "", ""] })}
                rows={5}
                placeholder="This passage is about…"
                className="headword mt-1 w-full rounded-[14px] bg-[var(--fill)] px-3.5 py-3 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
              />
            </label>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {["主题", "关键点", "例子", "结论"].map((label, i) => (
                <label key={label} className="block">
                  <span className="text-[13px] font-semibold text-[var(--dim)]">{label}</span>
                  <textarea
                    aria-label={`复述${label}`}
                    {...FIELDS.completeReading.retell.key}
                    value={state.retell[i] ?? ""}
                    onChange={(e) => {
                      const next = [...state.retell];
                      next[i] = e.target.value;
                      patch({ retell: next });
                    }}
                    rows={2}
                    placeholder={
                      chain.scaffold === 0
                        ? ["It is about…", "First…", "For example…", "In short…"][i]
                        : ""
                    }
                    className="headword mt-0.5 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[15px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                </label>
              ))}
            </div>
          )}
          <PrimaryButton
            label="复述完了，确认回收"
            disabled={!retellOk}
            onClick={() => patch({ step: 4 })}
          />
          {!retellOk && (
            <p className="mt-1.5 text-center text-[13px] text-[var(--dim)]">
              {chain.scaffold === 2 ? "至少写 12 个词" : "四格都填一句"}
            </p>
          )}
        </div>
      )}

      {state.step === 4 && (
        <div>
          {state.added.length > 0 ? (
            <p className="rounded-[14px] bg-[var(--green-soft)] px-4 py-3 text-[15px] text-[var(--green)]">
              已回收进生词本：{state.added.join(" · ")}，会在主线队列里抽查。
            </p>
          ) : (
            <p className="rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[15px] text-[var(--dim)]">
              这篇没有新增生词{material.unknownTop.length > 0 ? `；未认识高频：${material.unknownTop.slice(0, 5).join(" · ")}` : ""}。
            </p>
          )}
          {finishError && <Feedback ok={false} text={finishError} />}
          <PrimaryButton
            label={finishing ? "入账中…" : "完成阅读，自动结算"}
            disabled={finishing}
            onClick={() => void finish()}
          />
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 听力五步：听 → 写 → 查 → 跟 → 述 ----------

const LISTENING_STEPS = ["听", "写", "查", "跟", "述"];
const LISTENING_HINTS = [
  "先盲听抓大意，不看文本",
  "听写关键词，逐词判分",
  "漏听归因，错题自动回收",
  "落后半句影子跟读",
  "脱稿复述听到的内容",
];

function diffWords(target: string, typed: string): { missed: string[]; ratio: number } {
  const targetWords = normalize(target).split(" ").filter(Boolean);
  const typedSet = new Map<string, number>();
  for (const w of normalize(typed).split(" ").filter(Boolean)) {
    typedSet.set(w, (typedSet.get(w) ?? 0) + 1);
  }
  const missed: string[] = [];
  let hit = 0;
  for (const w of targetWords) {
    const left = typedSet.get(w) ?? 0;
    if (left > 0) {
      hit += 1;
      typedSet.set(w, left - 1);
    } else {
      missed.push(w);
    }
  }
  return { missed, ratio: targetWords.length ? hit / targetWords.length : 1 };
}

function ListeningFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const payload = parsePayload<PassagePayload>(item);
  const payloadSentences = payload?.sentences?.length
    ? payload.sentences
    : (payload?.script ?? []).map((en) => ({ en, zh: "" }));
  const auto = useArticleMaterial(chain.done, payloadSentences.length === 0, payload?.articleId ?? null);
  const [state, patch, clearFlow] = useFlowState(`skillflow:listening:${item.id}`, {
    step: 0,
    gistChoice: -1,
    gistOk: null as boolean | null,
    dictation: [] as string[],
    dictChecked: [] as boolean[],
    cause: "",
    shadowGrade: "" as string,
    shadowSeconds: 0,
    retell: "",
  });
  const [dictFeedback, setDictFeedback] = useState("");
  const [note, setNote] = useState(
    speechSupported() ? "" : "此设备无语音合成：看句默念后听写（无原音，诚实降级）",
  );
  const startedRef = useRef(Date.now());
  const playedRef = useRef(false);
  const material: Material | null = payloadSentences.length
    ? {
        articleId: payload?.articleId ?? null,
        titleZh: payload?.titleZh ?? payload?.title ?? item.title,
        knownPct: null,
        wordCount: payloadSentences.reduce((a, x) => a + countWords(x.en), 0),
        sentences: payloadSentences,
        gistQuestion: payload?.gist?.question ?? "",
        gistOptions: payload?.gist?.options ?? [],
        unknownTop: [],
      }
    : auto.material;
  const sentenceCount = payloadSentences.length
    ? payloadSentences.length
    : ([3, 4, 6][chain.scaffold] ?? 3);
  const sentences = useMemo(
    () => (material ? material.sentences.slice(0, sentenceCount) : []),
    [material, sentenceCount],
  );
  const dictTargets = useMemo(
    () => seededPick(sentences, `${item.id}:dict`, Math.min(2, sentences.length)),
    [sentences, item.id],
  );

  const playAll = () => {
    speakQueue(
      sentences.map((s) => ({ text: s.en, rate: 0.92 })),
      undefined,
      undefined,
    );
  };
  useEffect(() => {
    if (state.step === 0 && material && !playedRef.current) {
      playedRef.current = true;
      playAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.step, material]);
  useEffect(() => () => stopSpeaking(), []);

  if (!payloadSentences.length && auto.pending) {
    return <p className="py-6 text-center text-sm text-[var(--dim)]">正在按已认识覆盖率选听力材料…</p>;
  }
  if (!material) return <MaterialError onRetry={auto.refetch} />;

  const dictResults = dictTargets.map((s, i) =>
    state.dictChecked[i] ? diffWords(s.en, state.dictation[i] ?? "") : null,
  );
  const missedAll = dictResults.flatMap((r) => r?.missed ?? []);
  const dictRatio = dictResults.length
    ? dictResults.reduce((a, r) => a + (r?.ratio ?? 0), 0) / dictResults.length
    : 1;
  const mistakes =
    (state.gistOk === false ? 1 : 0) + (dictRatio < 0.8 ? 1 : 0);

  const finish = () => {
    clearFlow();
    const seconds = Math.max(
      30,
      Math.round((Date.now() - startedRef.current) / 1000) + state.shadowSeconds,
    );
    const errors: TaskError[] = [];
    if (state.gistOk === false) {
      errors.push({
        errorType: "listening",
        wrongText: material.gistOptions[state.gistChoice] ?? "主旨选错",
        correctText: `${material.titleZh} · ${material.gistQuestion}`.slice(0, 300),
      });
    }
    if (missedAll.length > 0) {
      errors.push({
        errorType: "listening",
        wrongText: `漏听：${[...new Set(missedAll)].slice(0, 8).join(" ")}${state.cause ? `（${state.cause}）` : ""}`.slice(0, 300),
        correctText: dictTargets.map((s) => s.en).join(" ").slice(0, 300),
      });
    }
    const ratio =
      ((state.gistOk ? 1 : 0) + dictRatio + (state.shadowGrade === "again" ? 0 : 1)) / 3;
    onComplete({
      detail: `听力《${material.titleZh}》听写 ${Math.round(dictRatio * 100)}%${missedAll.length ? ` · 漏 ${[...new Set(missedAll)].length} 词已回收` : ""}`,
      mistakes,
      penalty: ratio >= 0.9 ? 0.1 : ratio >= 0.6 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(ratio),
      sentence: state.retell,
      spokeCorrect: state.shadowGrade === "good" || state.shadowGrade === "easy",
      meta: {
        type: "listening",
        seconds,
        words: countWords(state.retell),
        sentences: sentences.length,
        checklist: ["听", "写", "查", "跟", "述", ...(state.cause ? [state.cause] : [])],
      },
      errors,
    });
  };

  return (
    <FlowShell
      steps={LISTENING_STEPS}
      current={state.step}
      hint={`${LISTENING_HINTS[state.step]} · 《${material.titleZh}》${material.knownPct !== null ? ` 已认识 ${material.knownPct}%` : ""}`}
      scaffold={chain.scaffold}
    >
      {note && <p className="mb-2 text-sm text-[var(--amber)]" role="status">{note}</p>}
      {state.step === 0 && (
        <div>
          <button
            type="button"
            aria-label="播放整段听力"
            onClick={playAll}
            className="flex min-h-16 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent-soft)] text-[17px] font-semibold text-[var(--accent)]"
          >
            <Play size={22} /> 播放整段（{sentences.length} 句）
          </button>
          <p className="mt-2 text-center text-[12px] text-[var(--dim)]">音频来源：设备系统语音朗读脚本（非真人录音）</p>
          <div className="mt-4">
            {material.gistOptions.length >= 2 ? (
              <ChoiceStep
                key="listening-gist"
                prompt={material.gistQuestion || "这段主要讲什么？"}
                promptSub="盲听主旨 · 可重播再选"
                options={material.gistOptions}
                explain="抓实词重音，主旨先于细节。"
                judge={async (picked) => {
                  const choice = material.gistOptions.indexOf(picked);
                  const r = material.articleId
                    ? await api.checkArticleGist({ articleId: material.articleId, choice })
                    : await api.checkItemGist({ itemId: item.id, choice });
                  return r.correct;
                }}
                onDone={(ok, picked) => {
                  patch({
                    gistChoice: material.gistOptions.indexOf(picked),
                    gistOk: ok,
                    step: 1,
                  });
                }}
              />
            ) : (
              <PrimaryButton label="听完了，开始听写" onClick={() => patch({ step: 1 })} />
            )}
          </div>
        </div>
      )}

      {state.step === 1 && (
        <div className="space-y-4">
          {dictTargets.map((s, i) => {
            const checked = state.dictChecked[i];
            const result = dictResults[i];
            return (
              <div key={i}>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">第 {i + 1} 句听写</span>
                  <button
                    type="button"
                    aria-label={`播放听写第 ${i + 1} 句`}
                    onClick={() => speak(s.en, undefined, chain.scaffold === 0 ? 0.8 : 0.92)}
                    className="flex min-h-11 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
                  >
                    <Play size={15} /> 播放
                  </button>
                </div>
                <textarea
                  aria-label={`听写第 ${i + 1} 句输入`}
                  value={state.dictation[i] ?? ""}
                  disabled={checked}
                  onChange={(e) => {
                    const next = [...state.dictation];
                    next[i] = e.target.value;
                    patch({ dictation: next });
                  }}
                  rows={2}
                  placeholder="Type what you hear…"
                  className="headword mt-1.5 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40 disabled:opacity-70"
                />
                {!checked ? (
                  <button
                    type="button"
                    disabled={!(state.dictation[i] ?? "").trim()}
                    aria-label={`检查听写第 ${i + 1} 句`}
                    onClick={() => {
                      const next = [...state.dictChecked];
                      next[i] = true;
                      patch({ dictChecked: next });
                      const r = diffWords(s.en, state.dictation[i] ?? "");
                      setDictFeedback(
                        r.missed.length === 0
                          ? "全对，逐词都听到了。"
                          : `漏了 ${[...new Set(r.missed)].join(" · ")}。原句：${s.en}`,
                      );
                    }}
                    className="mt-2 min-h-11 rounded-full bg-[var(--accent-soft)] px-5 py-2 font-semibold text-[var(--accent)] disabled:opacity-40"
                  >
                    检查
                  </button>
                ) : (
                  result && (
                    <Feedback
                      ok={result.missed.length === 0}
                      text={
                        result.missed.length === 0
                          ? "全对。"
                          : `漏了 ${[...new Set(result.missed)].join(" · ")}。原句：${s.en}`
                      }
                    />
                  )
                )}
              </div>
            );
          })}
          {dictFeedback && <span className="sr-only" role="status">{dictFeedback}</span>}
          <PrimaryButton
            label={missedAll.length > 0 ? "看漏听原因" : "全对，影子跟读"}
            disabled={!dictTargets.every((_, i) => state.dictChecked[i])}
            onClick={() => patch({ step: missedAll.length > 0 ? 2 : 3 })}
          />
        </div>
      )}

      {state.step === 2 && (
        <div>
          <p className="rounded-[14px] bg-[var(--danger-soft)] px-4 py-3 text-[15px] leading-relaxed text-[var(--danger)]">
            漏听：{[...new Set(missedAll)].join(" · ")}
          </p>
          <p className="mt-3 font-semibold">主要是哪种？点选自动进错题回收</p>
          <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="漏听归因">
            {["连读没听出", "弱读功能词", "生词不认识", "速度太快", "听出但拼错"].map((cause) => (
              <button
                key={cause}
                type="button"
                aria-label={`漏听归因：${cause}`}
                aria-pressed={state.cause === cause}
                onClick={() => patch({ cause, step: 3 })}
                className={`min-h-12 rounded-[14px] px-3 py-2.5 font-medium ${state.cause === cause ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--fill)]"}`}
              >
                {cause}
              </button>
            ))}
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
            对照原句再听一遍漏词处：
            {dictTargets.map((s, i) => (
              <button
                key={i}
                type="button"
                aria-label={`重听对照第 ${i + 1} 句`}
                onClick={() => speak(s.en, undefined, 0.8)}
                className="ml-1 inline-flex min-h-9 items-center gap-1 rounded-full bg-[var(--fill)] px-3 py-1 font-medium text-[var(--accent)]"
              >
                <Play size={13} /> 第 {i + 1} 句
              </button>
            ))}
          </p>
        </div>
      )}

      {state.step === 3 && (
        <ShadowingPractice
          key={material.articleId ?? item.id}
          sentences={sentences.map((s) => ({ en: s.en, zh: s.zh }))}
          onComplete={(r) =>
            patch({ shadowGrade: r.grade, shadowSeconds: r.seconds, step: 4 })
          }
        />
      )}

      {state.step === 4 && (
        <div>
          <label className="block">
            <span className="text-sm font-medium">脱稿复述：这段讲了什么</span>
            <textarea
              aria-label="脱稿复述听力内容"
              {...FIELDS.gradeItem.sentence}
              value={state.retell}
              onChange={(e) => patch({ retell: e.target.value })}
              rows={4}
              placeholder="It is about…"
              className="headword mt-1 w-full rounded-[14px] bg-[var(--fill)] px-3.5 py-3 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          <button
            type="button"
            aria-label="语音复述转写"
            onClick={() =>
              recognizeOnce(
                (text) => patch({ retell: `${state.retell} ${text}`.trim() }),
                setNote,
              )
            }
            className="mt-2 flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 py-2 font-semibold"
          >
            <Mic size={16} /> 说复述
          </button>
          <PrimaryButton
            label="完成听力，自动结算"
            disabled={countWords(state.retell) < 3}
            onClick={finish}
          />
          {countWords(state.retell) < 3 && (
            <p className="mt-1.5 text-center text-[13px] text-[var(--dim)]">至少复述 3 个词</p>
          )}
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 口语四步：备 → 说 → 评 → 重说 ----------

const SPEAKING_STEPS = ["备", "说", "评", "重说"];
const SPEAKING_HINTS = [
  "看话题和脚手架，倒计时准备",
  "开口说，计时录音",
  "回放后四维点评",
  "针对卡处再说一遍",
];

const AUTO_TOPICS = [
  { topic: "自我介绍", outline: "名字家乡 → 工作 → 爱好 → 一句目标", chunks: ["I come from…", "I work as…", "In my free time…"] },
  { topic: "我的日常", outline: "起床 → 工作学习 → 晚上 → 周末", chunks: ["I usually…", "After that…", "In the evening…"] },
  { topic: "学习英语", outline: "为什么学 → 怎么学 → 困难 → 目标", chunks: ["I learn English because…", "Every day I…", "My goal is…"] },
  { topic: "一次旅行", outline: "去过哪 → 难忘瞬间 → 学到什么 → 下次计划", chunks: ["Last year I went to…", "I will never forget…", "Next time I want to…"] },
  { topic: "健康习惯", outline: "观点 → 吃什么 → 例子 → 结论", chunks: ["In my opinion…", "For example…", "So I…"] },
  { topic: "我的城市", outline: "住哪 → 方便之处 → 问题 → 愿望", chunks: ["Living in… is…", "On the other hand…", "I hope…"] },
];

const SCENE_PROMPTS: { match: RegExp; prompts: string[] }[] = [
  { match: /点餐|餐厅/, prompts: ["Good evening. Are you ready to order?", "Would you like anything to drink?", "Is there anything else I can get you?"] },
  { match: /问路/, prompts: ["Excuse me, can I help you?", "It is about ten minutes on foot. Anything else?", "You are welcome. Have a nice day!"] },
  { match: /购物|退换/, prompts: ["Hello, can I help you find something?", "What size are you looking for?", "Sure, do you have the receipt?"] },
  { match: /看病|医院/, prompts: ["What seems to be the problem?", "How long have you felt this way?", "Take this medicine twice a day."] },
  { match: /酒店|入住/, prompts: ["Good afternoon. How can I help you?", "Could I see your passport, please?", "Your room is on the third floor."] },
  { match: /机场|出行/, prompts: ["May I see your ticket and passport?", "Would you like a window or an aisle seat?", "Boarding starts in thirty minutes."] },
  { match: /电话|留言/, prompts: ["Hello, who is speaking, please?", "He is not here right now. Can I take a message?", "I will tell him to call you back."] },
  { match: /会议|发言/, prompts: ["What do you think about this plan?", "Could you give us an example?", "So what do you suggest we do next?"] },
  { match: /面试/, prompts: ["Tell me about yourself.", "What are you good at?", "Do you have any questions for us?"] },
  { match: /道歉|感谢/, prompts: ["I was waiting for you for an hour.", "It is okay. What happened?", "Thank you for telling me."] },
];

function parseSpeakingScaffold(item: FiveStepItem, done: number) {
  const payload = parsePayload<SpeakingPayload>(item);
  if (payload?.prompt || payload?.outlineSlots?.length) {
    const topic = (payload.prompt ?? item.title).trim();
    return {
      topic,
      outline: payload.outline ?? (payload.outlineSlots ?? []).join(" → "),
      chunks: (payload.chunks ?? []).slice(0, 6),
      isScene: Boolean(payload.scenePrompts?.length),
      seconds: payload.seconds ?? 60,
      scenePrompts: payload.scenePrompts ?? [],
    };
  }
  const title = item.title.trim();
  const isMethod = /标准|爬坡四级|练习[:：]/.test(title) && !/^(话题|场景)/.test(title);
  const auto = AUTO_TOPICS[done % AUTO_TOPICS.length] as (typeof AUTO_TOPICS)[number];
  const topic = isMethod
    ? auto.topic
    : title.replace(/^(话题|场景)[:：]/, "").replace(/^练习[:：]/, "");
  const outlineMatch = item.meaningsZh.match(/(?:提纲|目标)[:：]([^。]+)/);
  const chunkMatch = item.meaningsZh.match(/句型[:：]([^。]+(?:\.[^。]*)?)/);
  const outline = isMethod ? auto.outline : (outlineMatch?.[1]?.trim() ?? "观点 → 理由 → 例子 → 结论");
  const chunks = isMethod
    ? auto.chunks
    : (chunkMatch?.[1] ?? "")
        .split("/")
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 4);
  const isScene = /^场景/.test(title) || /场景/.test(item.unitTitle ?? "");
  const seconds = /30\s*秒/.test(title) ? 30 : /2\s*分钟/.test(title) ? 120 : 60;
  return { topic, outline, chunks, isScene, seconds, scenePrompts: [] as string[] };
}

const SPEAK_DIMS = ["流利", "内容", "词块", "发音"] as const;

function SpeakingFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const scaffold = useMemo(() => parseSpeakingScaffold(item, chain.done), [item, chain.done]);
  const prompts = useMemo(() => {
    if (!scaffold.isScene) return [];
    if (scaffold.scenePrompts.length) return scaffold.scenePrompts;
    return (
      SCENE_PROMPTS.find((s) => s.match.test(`${item.title} ${scaffold.topic}`))?.prompts ?? [
        "Hello, how can I help you?",
        "Could you tell me more?",
        "Is there anything else?",
      ]
    );
  }, [item.title, scaffold]);
  const [state, patch, clearFlow] = useFlowState(`skillflow:speaking:${item.id}`, {
    step: 0,
    turn: 0,
    transcript: "",
    dims: {} as Record<string, number>,
    spokeSeconds: 0,
    redone: false,
  });
  const recorder = useRecorder();
  const [note, setNote] = useState("");
  const [speakElapsed, setSpeakElapsed] = useState(0);
  const startedRef = useRef(Date.now());
  const prepareSeconds = [20, 12, 6][chain.scaffold] ?? 20;
  const [prepareLeft, setPrepareLeft] = useState(prepareSeconds);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    if (!preparing) return;
    if (prepareLeft <= 0) {
      setPreparing(false);
      patch({ step: 1 });
      return;
    }
    const t = window.setTimeout(() => setPrepareLeft((v) => v - 1), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preparing, prepareLeft]);

  useEffect(() => {
    if (!recorder.recording) return;
    const t = window.setInterval(() => setSpeakElapsed((v) => v + 1), 1000);
    return () => window.clearInterval(t);
  }, [recorder.recording]);
  useEffect(() => {
    const limit = state.step === 3 ? Math.ceil(scaffold.seconds / 2) : scaffold.seconds;
    if (recorder.recording && speakElapsed >= limit) stopSpeak();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder.recording, speakElapsed]);

  const startSpeak = () => {
    setSpeakElapsed(0);
    void recorder.start();
    recognizeOnce(
      (text) => patch({ transcript: `${state.transcript} ${text}`.trim() }),
      setNote,
    );
  };
  const stopSpeak = () => {
    recorder.stop();
    const seconds = Math.max(1, speakElapsed);
    if (scaffold.isScene && state.step === 1 && state.turn + 1 < prompts.length) {
      patch({
        turn: state.turn + 1,
        spokeSeconds: state.spokeSeconds + seconds,
      });
      return;
    }
    patch({
      spokeSeconds: state.spokeSeconds + seconds,
      step: state.step === 3 ? 3 : 2,
      redone: state.step === 3 ? true : state.redone,
    });
  };

  const dimValues = SPEAK_DIMS.map((d) => state.dims[d]);
  const dimsDone = dimValues.every((v) => v !== undefined);
  const dimAvg = dimsDone
    ? dimValues.reduce((a, v) => a + (v ?? 0), 0) / SPEAK_DIMS.length
    : 0;
  const weakDims = SPEAK_DIMS.filter((d) => (state.dims[d] ?? 2) === 0);

  const finish = () => {
    clearFlow();
    const grade: Grade =
      dimAvg >= 1.75 ? "easy" : dimAvg >= 1.25 ? "good" : dimAvg >= 0.75 ? "hard" : "again";
    onComplete({
      detail: `口语「${scaffold.topic}」${state.spokeSeconds} 秒 · 四维 ${dimAvg.toFixed(1)}/2${state.redone ? " · 已重说" : ""}`,
      mistakes: grade === "again" ? 1 : 0,
      penalty: grade === "again" ? 1.5 : grade === "hard" ? 0.5 : 0.1,
      suggestedGrade: grade,
      sentence: state.transcript,
      spokeCorrect: grade === "good" || grade === "easy",
      meta: {
        type: "speaking",
        seconds: Math.max(state.spokeSeconds, Math.round((Date.now() - startedRef.current) / 1000)),
        words: countWords(state.transcript),
        sentences: 0,
        checklist: SPEAK_DIMS.map((d) => `${d}${["卡", "还行", "顺"][state.dims[d] ?? 1]}`),
      },
      errors:
        grade === "again"
          ? [{
              errorType: "speaking" as const,
              wrongText: `口语卡住：${scaffold.topic}（${weakDims.join("、") || "整体"}）`,
              correctText: `${scaffold.outline} · ${scaffold.chunks.join(" / ")}`.slice(0, 300),
            }]
          : [],
    });
  };

  return (
    <FlowShell
      steps={SPEAKING_STEPS}
      current={state.step}
      hint={SPEAKING_HINTS[state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {(note || recorder.note) && (
        <p className="mb-2 text-sm text-[var(--amber)]" role="status">{note || recorder.note}</p>
      )}
      {state.step === 0 && (
        <div>
          <p className="text-[24px] font-bold leading-snug">
            {scaffold.isScene ? `场景：${scaffold.topic}` : scaffold.topic}
          </p>
          {chain.scaffold < 2 && (
            <p className="mt-2 rounded-[12px] bg-[var(--fill)] px-3.5 py-2.5 text-[15px] leading-relaxed">
              {scaffold.outline}
            </p>
          )}
          {chain.scaffold === 0 && scaffold.chunks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="可用词块">
              {scaffold.chunks.map((c) => (
                <span key={c} className="headword rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-sm font-medium text-[var(--accent)]">
                  {c}
                </span>
              ))}
            </div>
          )}
          <p className="mt-3 text-sm tabular-nums text-[var(--dim)]" aria-live="polite">
            {preparing ? `准备 ${prepareLeft} 秒，说 ${scaffold.seconds} 秒` : `准备 ${prepareSeconds} 秒，说 ${scaffold.seconds} 秒`}
          </p>
          {!preparing ? (
            <PrimaryButton
              label="开始准备"
              onClick={() => {
                setPrepareLeft(prepareSeconds);
                setPreparing(true);
              }}
            />
          ) : (
            <button
              type="button"
              aria-label="准备好了，直接说"
              onClick={() => {
                setPreparing(false);
                patch({ step: 1 });
              }}
              className="mt-4 min-h-14 w-full rounded-[16px] bg-[var(--accent-soft)] px-5 py-3 text-[17px] font-semibold text-[var(--accent)]"
            >
              准备好了，直接说
            </button>
          )}
        </div>
      )}

      {(state.step === 1 || state.step === 3) && (
        <div>
          {scaffold.isScene && state.step === 1 && prompts[state.turn] && (
            <div className="rounded-[14px] bg-[var(--fill)] px-4 py-3">
              <p className="text-[12px] font-semibold text-[var(--dim)]">
                对方 · 第 {state.turn + 1}/{prompts.length} 轮
              </p>
              <p className="headword mt-0.5 text-[17px] leading-relaxed">{prompts[state.turn]}</p>
              <button
                type="button"
                aria-label="播放对方台词"
                onClick={() => speak(prompts[state.turn] as string)}
                className="mt-1.5 flex min-h-11 items-center gap-1 rounded-full bg-[var(--surface)] px-4 py-2 font-semibold text-[var(--accent)]"
              >
                <Play size={15} /> 听对方说
              </button>
            </div>
          )}
          {state.step === 3 && (
            <p className="rounded-[14px] bg-[var(--amber-soft)] px-4 py-3 text-[15px] text-[var(--amber)]">
              这次只盯{weakDims.length > 0 ? weakDims.join("、") : "流利"}，说半程即可。
              {chain.scaffold < 2 && `提纲：${scaffold.outline}`}
            </p>
          )}
          <p className="mt-3 text-center text-3xl font-bold tabular-nums" aria-live="polite">
            {formatClock(Math.max(0, (state.step === 3 ? Math.ceil(scaffold.seconds / 2) : scaffold.seconds) - speakElapsed))}
          </p>
          {!recorder.recording ? (
            <button
              type="button"
              aria-label={state.step === 3 ? "开始重说，计时录音" : "开始说，计时录音"}
              onClick={startSpeak}
              className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
            >
              <Mic size={20} /> {state.step === 3 ? "开始重说" : "开始说"}
            </button>
          ) : (
            <button
              type="button"
              aria-label="说完了，停止"
              onClick={stopSpeak}
              className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--danger-fill)] px-5 py-3 text-[17px] font-semibold text-white"
            >
              <Square size={18} /> 说完了
            </button>
          )}
          {state.step === 3 && state.redone && !recorder.recording && (
            <PrimaryButton label="完成口语，自动结算" onClick={finish} />
          )}
        </div>
      )}

      {state.step === 2 && (
        <div>
          {recorder.audioUrl ? (
            <>
              <audio controls src={recorder.audioUrl} aria-label="回放刚才的录音（不保存）" className="w-full" />
              <p className="mt-1 text-[13px] text-[var(--dim)]">录音不保存，离开本页即消失</p>
            </>
          ) : (
            <p className="text-sm text-[var(--dim)]">已说 {state.spokeSeconds} 秒（无录音回放）</p>
          )}
          {state.transcript && (
            <p className="headword mt-2 rounded-[12px] bg-[var(--fill)] px-3.5 py-2.5 text-[15px] leading-relaxed">
              {state.transcript}
            </p>
          )}
          <div className="mt-3 space-y-2">
            {SPEAK_DIMS.map((dim) => (
              <div key={dim} className="flex items-center gap-2">
                <span className="w-10 shrink-0 font-semibold">{dim}</span>
                <div className="grid flex-1 grid-cols-3 gap-1.5" role="group" aria-label={`${dim}自评`}>
                  {["卡", "还行", "顺"].map((label, v) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={`${dim}${label}`}
                      aria-pressed={state.dims[dim] === v}
                      onClick={() => {
                        const dims = { ...state.dims, [dim]: v };
                        patch({ dims });
                        const values = SPEAK_DIMS.map((d) => dims[d]);
                        if (values.every((x) => x !== undefined)) {
                          const avg = values.reduce((a, x) => a + (x ?? 0), 0) / 4;
                          window.setTimeout(() => {
                            if (avg >= 1.5) finish();
                            else patch({ step: 3 });
                          }, 450);
                        }
                      }}
                      className={`min-h-11 rounded-[12px] px-2 py-2 font-semibold ${
                        state.dims[dim] === v
                          ? v === 0
                            ? "quad-again quad-current"
                            : v === 1
                              ? "quad-hard quad-current"
                              : "quad-easy quad-current"
                          : "bg-[var(--fill)] text-[var(--dim)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-center text-[13px] text-[var(--dim)]">
            四维点完自动{weakDims.length > 0 || dimAvg < 1.5 ? "进重说" : "结算"}
          </p>
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 情景对话（导入）：听 → 演 → 挖 → 述 ----------

function DialogueFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const payload = parsePayload<DialoguePayload>(item) ?? { turns: [] };
  const speakers = [...new Set(payload.turns.map((t) => t.speaker))];
  const role = speakers[1] ?? speakers[0] ?? "B";
  const [state, patch, clearFlow] = useFlowState(`skillflow:dialogue:${item.id}`, {
    step: 0,
    turn: 0,
    clozeChoice: "",
    retell: "",
    spokeSeconds: 0,
  });
  const recorder = useRecorder();
  const [revealed, setRevealed] = useState(false);
  const startedRef = useRef(Date.now());
  const clozeTurn = payload.turns.findIndex((t) => t.speaker === role);
  const clozeWord = useMemo(() => {
    const turn = payload.turns[clozeTurn];
    if (!turn) return "";
    return turn.en.match(/[A-Za-z]{4,}/g)?.sort((a, b) => b.length - a.length)[0] ?? "";
  }, [payload.turns, clozeTurn]);
  const clozeOptions = useMemo(() => {
    if (!clozeWord) return [];
    const others = payload.turns
      .flatMap((t) => t.en.match(/[A-Za-z]{4,}/g) ?? [])
      .filter((w) => w.toLowerCase() !== clozeWord.toLowerCase());
    return seededPick([...new Set([clozeWord, ...others.slice(0, 6)])], `${item.id}:cloze`, 3);
  }, [clozeWord, payload.turns, item.id]);
  const clozeOk =
    state.clozeChoice === ""
      ? null
      : state.clozeChoice.toLowerCase() === clozeWord.toLowerCase();
  const currentTurn = payload.turns[state.turn];

  const finish = () => {
    clearFlow();
    onComplete({
      detail: `情景对话${clozeOk === false ? "挖空答错" : "完成"} · 你演 ${role}`,
      mistakes: clozeOk === false ? 1 : 0,
      penalty: clozeOk === false ? 1 : 0.1,
      suggestedGrade: clozeOk === false ? "hard" : "good",
      sentence: state.retell,
      spokeCorrect: true,
      meta: {
        type: "dialogue",
        seconds: Math.max(30, Math.round((Date.now() - startedRef.current) / 1000)),
        words: countWords(state.retell),
        sentences: payload.turns.length,
        checklist: ["听", "演", "挖", "述"],
      },
      errors:
        clozeOk === false
          ? [{
              errorType: "dialogue" as const,
              wrongText: state.clozeChoice,
              correctText: (payload.turns[clozeTurn]?.en ?? "").slice(0, 300),
            }]
          : [],
    });
  };

  return (
    <FlowShell
      steps={["听", "演", "挖", "述"]}
      current={state.step}
      hint={["先连播听一遍", `你演 ${role}，先说再看台词`, "挖空选词", "复述这个场景"][state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && (
        <div>
          <button
            type="button"
            aria-label="连播整个对话"
            onClick={() =>
              speakQueue(payload.turns.map((t) => ({ text: t.en, rate: 0.9 })))
            }
            className="flex min-h-16 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent-soft)] text-[17px] font-semibold text-[var(--accent)]"
          >
            <Play size={22} /> 连播对话（{payload.turns.length} 句）
          </button>
          <div className="mt-3 space-y-2">
            {payload.turns.map((t, i) => (
              <p key={i} className={`rounded-[12px] px-3.5 py-2.5 ${t.speaker === role ? "ml-8 bg-[var(--accent-soft)]" : "mr-8 bg-[var(--fill)]"}`}>
                <span className="text-[12px] font-semibold text-[var(--dim)]">{t.speaker}{t.speaker === role ? " · 你" : ""}</span>
                <span className="headword block text-[16px] leading-relaxed">
                  {t.speaker === role && chain.scaffold < 2 ? "（你的台词，演时揭晓）" : t.en}
                </span>
              </p>
            ))}
          </div>
          <PrimaryButton label="开始分角色演" onClick={() => patch({ step: 1, turn: 0 })} />
        </div>
      )}
      {state.step === 1 && currentTurn && (
        <div>
          <p className="text-sm text-[var(--dim)]">第 {state.turn + 1}/{payload.turns.length} 句 · {currentTurn.speaker}</p>
          {currentTurn.speaker !== role ? (
            <>
              <p className="headword mt-2 rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[17px] leading-relaxed">{currentTurn.en}</p>
              {currentTurn.zh && <p className="mt-1 text-sm text-[var(--dim)]">{currentTurn.zh}</p>}
              <button
                type="button"
                aria-label="播放对方台词"
                onClick={() => speak(currentTurn.en)}
                className="mt-3 flex min-h-12 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-5 py-2.5 font-semibold text-[var(--accent)]"
              >
                <Play size={16} /> 听对方说
              </button>
              <PrimaryButton
                label="下一句"
                onClick={() => {
                  setRevealed(false);
                  if (state.turn + 1 < payload.turns.length) patch({ turn: state.turn + 1 });
                  else patch({ step: 2 });
                }}
              />
            </>
          ) : (
            <>
              {revealed ? (
                <p className="headword mt-2 rounded-[14px] bg-[var(--accent-soft)] px-4 py-3 text-[17px] leading-relaxed">{currentTurn.en}</p>
              ) : (
                <p className="mt-2 rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[15px] text-[var(--dim)]">
                  先开口说你的台词{currentTurn.zh ? `（${currentTurn.zh}）` : ""}，说完揭晓对照。
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {!recorder.recording ? (
                  <button
                    type="button"
                    aria-label="录音说台词"
                    onClick={() => void recorder.start()}
                    className="flex min-h-12 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
                  >
                    <Mic size={16} /> 说台词
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="说完了，揭晓台词"
                    onClick={() => {
                      recorder.stop();
                      setRevealed(true);
                    }}
                    className="flex min-h-12 items-center gap-1.5 rounded-full bg-[var(--danger-fill)] px-5 py-2.5 font-semibold text-white"
                  >
                    <Square size={15} /> 说完了
                  </button>
                )}
                {!revealed && (
                  <button
                    type="button"
                    aria-label="直接揭晓台词"
                    onClick={() => setRevealed(true)}
                    className="min-h-12 rounded-full bg-[var(--fill)] px-5 py-2.5 font-semibold"
                  >
                    揭晓
                  </button>
                )}
                {revealed && (
                  <button
                    type="button"
                    aria-label="播放原句对照"
                    onClick={() => speak(currentTurn.en)}
                    className="flex min-h-12 items-center gap-1.5 rounded-full bg-[var(--fill)] px-5 py-2.5 font-semibold text-[var(--accent)]"
                  >
                    <Play size={15} /> 原句
                  </button>
                )}
              </div>
              {recorder.note && <p className="mt-2 text-sm text-[var(--amber)]" role="status">{recorder.note}</p>}
              <PrimaryButton
                label={state.turn + 1 < payload.turns.length ? "下一句" : "演完了，挖空"}
                disabled={!revealed}
                onClick={() => {
                  setRevealed(false);
                  if (state.turn + 1 < payload.turns.length) patch({ turn: state.turn + 1 });
                  else patch({ step: 2 });
                }}
              />
            </>
          )}
        </div>
      )}
      {state.step === 2 && (
        <div>
          {clozeWord && clozeOptions.length >= 2 ? (
            <ChoiceStep
              prompt={(payload.turns[clozeTurn]?.en ?? "").replace(new RegExp(clozeWord, "i"), "＿＿＿")}
              promptSub="你的第一句，选缺的词"
              options={clozeOptions}
              answer={clozeWord}
              explain="回想刚才演的台词。"
              onDone={(_ok, picked) => patch({ clozeChoice: picked, step: 3 })}
            />
          ) : (
            <PrimaryButton label="复述场景" onClick={() => patch({ step: 3 })} />
          )}
        </div>
      )}
      {state.step === 3 && (
        <div>
          <label className="block">
            <span className="text-sm font-medium">复述这个场景</span>
            <textarea
              aria-label="复述对话场景"
              {...FIELDS.gradeItem.sentence}
              value={state.retell}
              onChange={(e) => patch({ retell: e.target.value })}
              rows={3}
              placeholder="In this scene…"
              className="headword mt-1 w-full rounded-[14px] bg-[var(--fill)] px-3.5 py-3 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          <PrimaryButton label="完成对话，自动结算" onClick={finish} />
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 写作四步：纲 → 写 → 查 → 改 ----------

const WRITING_STEPS = ["纲", "写", "查", "改"];
const WRITING_HINTS = [
  "看题目和提纲槽位",
  "逐槽写，工具箱点插入",
  "规则反馈，点问题定位修改",
  "对照旧作，定稿结算",
];

interface WritingSlot {
  label: string;
  starter: string;
}

function writingSlots(item: FiveStepItem, scaffold: 0 | 1 | 2): WritingSlot[] {
  if (scaffold === 2) return [{ label: "全文", starter: "" }];
  const payload = parsePayload<WritingPayload>(item);
  if (payload?.slots?.length) return payload.slots;
  const t = `${item.title} ${item.unitTitle ?? ""}`;
  if (/PEEL|段落/.test(t)) {
    return [
      { label: "观点", starter: "Learning English is useful because…" },
      { label: "例子", starter: "For example,…" },
      { label: "解释", starter: "This helps me…" },
      { label: "收束", starter: "So I will…" },
    ];
  }
  if (/邮件|请假|确认/.test(t)) {
    return [
      { label: "目的", starter: "I am writing to…" },
      { label: "要点", starter: "The meeting is…" },
      { label: "请求", starter: "Could you please…?" },
      { label: "落款", starter: "Best regards" },
    ];
  }
  if (/观点文|让步|举例论证/.test(t)) {
    return [
      { label: "立场", starter: "In my opinion,…" },
      { label: "理由例子", starter: "First,… For example,…" },
      { label: "让步", starter: "Although…, I still…" },
      { label: "结论", starter: "In conclusion,…" },
    ];
  }
  if (/摘要|问题描述|会议纪要/.test(t)) {
    return [
      { label: "现象主题", starter: "The problem is that…" },
      { label: "关键点", starter: "When I…, it…" },
      { label: "已试影响", starter: "I have tried…" },
      { label: "期望结论", starter: "I hope…" },
    ];
  }
  if (/纠错|主谓|时态|冠词|搭配/.test(t)) {
    return [
      { label: "句1", starter: "" },
      { label: "句2", starter: "" },
      { label: "句3", starter: "" },
    ];
  }
  return [
    { label: "主题句", starter: "I think that…" },
    { label: "例子", starter: "For example,…" },
    { label: "解释", starter: "This means…" },
    { label: "结尾", starter: "In short,…" },
  ];
}

const WRITING_TOOLBOX = [
  "For example,", "However,", "In addition,", "As a result,",
  "Although", "In my opinion,", "First,", "In conclusion,",
  "because", "so that", "It is important to", "I think that",
];

interface WritingIssue {
  slot: number;
  label: string;
}

function writingIssues(slots: string[]): WritingIssue[] {
  const issues: WritingIssue[] = [];
  slots.forEach((text, i) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (/^[a-z]/.test(trimmed)) issues.push({ slot: i, label: "句首大写" });
    if (!/[.!?]$/.test(trimmed)) issues.push({ slot: i, label: "句末标点" });
    if (/\balthough\b[^.]*\bbut\b/i.test(trimmed)) {
      issues.push({ slot: i, label: "although 不与 but 同用" });
    }
    if (/\ba [aeiou]/i.test(trimmed)) issues.push({ slot: i, label: "a/an：元音前用 an" });
    if (/\bI (is|are|has|does)\b/.test(trimmed)) {
      issues.push({ slot: i, label: "主谓一致：I 用 am/have/do" });
    }
    if (/\b(he|she|it) (have|do|go|like)\b/i.test(trimmed)) {
      issues.push({ slot: i, label: "主谓一致：第三人称单数加 s" });
    }
    if (/\bmore better\b|\bmore easier\b/i.test(trimmed)) {
      issues.push({ slot: i, label: "比较级不加 more" });
    }
  });
  const all = slots.join(" ");
  if (countWords(all) >= 30 && !/(however|for example|in addition|as a result|although|first|in conclusion|because)/i.test(all)) {
    issues.push({ slot: 0, label: "加一个连接词串逻辑" });
  }
  return issues;
}

function WritingFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const slotDefs = useMemo(
    () => writingSlots(item, chain.scaffold),
    [item, chain.scaffold],
  );
  const [state, patch, clearFlow] = useFlowState(`skillflow:writing:${item.id}`, {
    step: 0,
    slots: [] as string[],
    checked: [] as string[],
  });
  const [focusSlot, setFocusSlot] = useState(0);
  const slotRefs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const startedRef = useRef(Date.now());
  const draftQuery = useQuery({
    queryKey: ["task-draft", item.id],
    queryFn: () => api.getTaskDraft({ itemId: item.id }),
    staleTime: 0,
  });
  const slots = slotDefs.map((_, i) => state.slots[i] ?? "");
  const fullText = slots.map((s) => s.trim()).filter(Boolean).join(" ");
  const words = countWords(fullText);
  const issues = writingIssues(slots);
  const slotsFilled =
    chain.scaffold === 2
      ? words >= 20
      : slots.every((s) => s.trim().length >= 3);
  const writingPayload = parsePayload<WritingPayload>(item);
  const targetWords = writingPayload?.targetWords ?? Number(item.title.match(/(\d+)\s*词/)?.[1] ?? 0);
  const toolbox = writingPayload?.toolbox?.length ? writingPayload.toolbox : WRITING_TOOLBOX;

  // 草稿自动保存（与旧编辑器同一份 task_outputs 草稿，结算清除）。
  const saveDraft = useMutation({
    mutationFn: (text: string) =>
      api.saveTaskDraft({
        itemId: item.id,
        taskType: "writing",
        text,
        checklist: state.checked,
        localDate: todayLocal(),
      }),
  });
  const saveRef = useRef(saveDraft.mutate);
  saveRef.current = saveDraft.mutate;
  useEffect(() => {
    if (!fullText) return;
    const t = window.setTimeout(() => saveRef.current(fullText), 900);
    return () => window.clearTimeout(t);
  }, [fullText]);

  const lastDone = draftQuery.data?.lastDone;
  const checklist = writingPayload?.checklist?.length
    ? writingPayload.checklist
    : ["主谓一致", "时态", "冠词", "搭配", "连接词", "拼写"];
  const finish = () => {
    clearFlow();
    const ratio =
      (slotsFilled ? 0.5 : 0) +
      (issues.length === 0 ? 0.3 : issues.length <= 2 ? 0.15 : 0) +
      (state.checked.length >= 4 ? 0.2 : state.checked.length / 20);
    onComplete({
      detail: `写作 ${words} 词 · ${slotDefs.length} 槽 · 规则问题 ${issues.length} 处`,
      mistakes: issues.length > 2 ? 1 : 0,
      penalty: ratio >= 0.9 ? 0.1 : ratio >= 0.6 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(ratio),
      sentence: fullText,
      meta: {
        type: "writing",
        seconds: Math.max(30, Math.round((Date.now() - startedRef.current) / 1000)),
        words,
        sentences: slots.filter((s) => s.trim()).length,
        checklist: state.checked,
      },
      errors:
        issues.length > 2
          ? [{
              errorType: "writing" as const,
              wrongText: issues.map((i) => i.label).join("、").slice(0, 300),
              correctText: fullText.slice(0, 300),
            }]
          : [],
    });
  };

  const insertTool = (tool: string) => {
    const next = [...slots];
    const current = next[focusSlot] ?? "";
    next[focusSlot] = current.trim() ? `${current.trim()} ${tool} ` : `${tool} `;
    patch({ slots: next });
    slotRefs.current[focusSlot]?.focus();
  };

  return (
    <FlowShell
      steps={WRITING_STEPS}
      current={state.step}
      hint={WRITING_HINTS[state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && (
        <div>
          <p className="rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[16px] leading-relaxed">
            {writingPayload?.prompt ?? oneLineHint(item.meaningsZh, `用「${item.title}」写一段`)}
            {targetWords > 0 ? `（目标 ${targetWords} 词）` : ""}
          </p>
          <div className="mt-3 space-y-1.5" aria-label="提纲槽位">
            {slotDefs.map((slot, i) => (
              <p key={slot.label} className="flex items-baseline gap-2 text-[15px]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[13px] font-bold text-[var(--accent)]">
                  {i + 1}
                </span>
                <span className="font-semibold">{slot.label}</span>
                {chain.scaffold === 0 && slot.starter && (
                  <span className="headword text-[var(--dim)]">{slot.starter}</span>
                )}
              </p>
            ))}
          </div>
          <PrimaryButton label="开始写" onClick={() => patch({ step: 1 })} />
        </div>
      )}

      {state.step === 1 && (
        <div>
          <p className="text-sm tabular-nums text-[var(--dim)]" aria-live="polite">
            {words} 词{targetWords > 0 ? ` / 目标 ${targetWords}` : ""} · 草稿自动保存
            {issues.length > 0 ? ` · ${issues.length} 处可改` : ""}
          </p>
          <div className="mt-2 space-y-2.5">
            {slotDefs.map((slot, i) => (
              <label key={slot.label} className="block">
                <span className="text-[13px] font-semibold text-[var(--dim)]">{slot.label}</span>
                <textarea
                  ref={(el) => {
                    slotRefs.current[i] = el;
                  }}
                  aria-label={`写作槽位：${slot.label}`}
                  value={slots[i] ?? ""}
                  onFocus={() => setFocusSlot(i)}
                  onChange={(e) => {
                    const next = [...slots];
                    next[i] = e.target.value;
                    patch({ slots: next });
                  }}
                  rows={chain.scaffold === 2 ? 7 : 2}
                  placeholder={chain.scaffold === 0 ? slot.starter : ""}
                  className="headword mt-0.5 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                />
              </label>
            ))}
          </div>
          {chain.scaffold < 2 && (
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="句型连接词工具箱">
              {toolbox.map((tool) => (
                <button
                  key={tool}
                  type="button"
                  aria-label={`插入 ${tool}`}
                  onClick={() => insertTool(tool)}
                  className="headword min-h-10 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-sm font-medium text-[var(--accent)]"
                >
                  {tool}
                </button>
              ))}
            </div>
          )}
          {issues.length > 0 && (
            <p className="mt-2 text-sm text-[var(--amber)]" role="status">
              {issues.slice(0, 3).map((i) => `${slotDefs[i.slot]?.label}：${i.label}`).join(" · ")}
            </p>
          )}
          <PrimaryButton
            label="写完了，检查"
            disabled={!slotsFilled}
            onClick={() => patch({ step: 2 })}
          />
          {!slotsFilled && (
            <p className="mt-1.5 text-center text-[13px] text-[var(--dim)]">
              {chain.scaffold === 2 ? "至少写 20 个词" : "每个槽位填一句"}
            </p>
          )}
        </div>
      )}

      {state.step === 2 && (
        <div>
          {issues.length === 0 ? (
            <Feedback ok text="规则检查通过：大小写、标点、主谓、冠词、连接词都没问题。" />
          ) : (
            <div className="space-y-2">
              {issues.map((issue, i) => (
                <button
                  key={`${issue.slot}-${issue.label}-${i}`}
                  type="button"
                  aria-label={`定位修改：${slotDefs[issue.slot]?.label} ${issue.label}`}
                  onClick={() => {
                    patch({ step: 1 });
                    setFocusSlot(issue.slot);
                    window.setTimeout(() => slotRefs.current[issue.slot]?.focus(), 80);
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-[12px] bg-[var(--amber-soft)] px-4 py-2.5 text-left font-medium text-[var(--amber)]"
                >
                  <span>{slotDefs[issue.slot]?.label}：{issue.label}</span>
                  <span className="text-sm">去改</span>
                </button>
              ))}
            </div>
          )}
          <p className="mt-4 font-semibold">逐项自查，点完自动进定稿</p>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="写作自查">
            {checklist.map((label) => {
              const on = state.checked.includes(label);
              return (
                <button
                  key={label}
                  type="button"
                  aria-label={`自查${label}${on ? "，已确认" : ""}`}
                  aria-pressed={on}
                  onClick={() => {
                    const checked = on
                      ? state.checked.filter((c) => c !== label)
                      : [...state.checked, label];
                    patch({ checked });
                    if (checked.length >= checklist.length) {
                      window.setTimeout(() => patch({ step: 3 }), 400);
                    }
                  }}
                  className={`inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 py-2 font-medium ${on ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--fill)] text-[var(--dim)]"}`}
                >
                  {on && <Check size={14} aria-hidden="true" />}
                  {label}
                </button>
              );
            })}
          </div>
          <PrimaryButton
            label="自查完了，定稿"
            disabled={state.checked.length < 4}
            onClick={() => patch({ step: 3 })}
          />
        </div>
      )}

      {state.step === 3 && (
        <div>
          <p className="headword whitespace-pre-wrap rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[16px] leading-relaxed">
            {fullText}
          </p>
          <p className="mt-2 text-sm tabular-nums text-[var(--dim)]">
            本次 {words} 词
            {lastDone ? ` · 上次 ${lastDone.words} 词（${lastDone.localDate}）` : " · 第一次写这条"}
          </p>
          {lastDone && (
            <details className="mt-2">
              <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-[var(--accent)]">
                对照上次产出
              </summary>
              <p className="headword whitespace-pre-wrap rounded-[12px] bg-[var(--surface)] px-3.5 py-3 text-[15px] leading-relaxed">
                {lastDone.text}
              </p>
            </details>
          )}
          <PrimaryButton label="定稿，自动结算" onClick={finish} />
          <button
            type="button"
            aria-label="回去再改"
            onClick={() => patch({ step: 1 })}
            className="mt-1 inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-[var(--accent)]"
          >
            <RotateCcw size={14} /> 回去再改
          </button>
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 造句法：找主干 → 语序 → 仿写 ----------

const SYNTAX_BANK = [
  {
    tokens: ["The", "book", "that", "she", "bought", "yesterday", "is", "very", "useful."],
    subject: [0, 1], verb: [6], object: [7, 8],
    zh: "她昨天买的那本书很有用。",
    frame: "The … that … is …",
  },
  {
    tokens: ["Reading", "good", "books", "can", "open", "a", "new", "world", "for", "you."],
    subject: [0, 1, 2], verb: [3, 4], object: [5, 6, 7],
    zh: "读好书能为你打开一个新世界。",
    frame: "Doing … can …",
  },
  {
    tokens: ["The", "problem", "that", "we", "discussed", "yesterday", "needs", "a", "quick", "answer."],
    subject: [0, 1], verb: [6], object: [7, 8, 9],
    zh: "我们昨天讨论的问题需要一个快速答复。",
    frame: "The … that … needs …",
  },
  {
    tokens: ["My", "brother", "who", "lives", "in", "Beijing", "visits", "us", "every", "summer."],
    subject: [0, 1], verb: [6], object: [7],
    zh: "我住在北京的哥哥每年夏天来看我们。",
    frame: "My … who … visits …",
  },
];

function SyntaxFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const sentences = useMemo(
    () => seededPick(SYNTAX_BANK, `${item.id}:syntax`, 2),
    [item.id],
  );
  const [state, patch, clearFlow] = useFlowState(`skillflow:syntax:${item.id}`, {
    step: 0,
    role: 0,
    picked: [] as number[],
    roleOk: [] as boolean[],
    order: [] as number[],
    orderOk: null as boolean | null,
    imitation: "",
  });
  const [feedback, setFeedback] = useState("");
  const startedRef = useRef(Date.now());
  const roles = [
    { key: "subject" as const, label: "主语" },
    { key: "verb" as const, label: "谓语" },
    { key: "object" as const, label: "宾语/表语" },
  ];
  const first = sentences[0] as (typeof SYNTAX_BANK)[number];
  const second = sentences[1] ?? first;
  const role = roles[state.role] ?? { key: "subject" as const, label: "主语" };
  const answer = first[role.key];
  const shuffled = useMemo(
    () =>
      seededPick(
        second.tokens.map((w, i) => ({ w, i })),
        `${item.id}:order`,
        second.tokens.length,
      ),
    [second, item.id],
  );
  const mistakes =
    state.roleOk.filter((ok) => !ok).length + (state.orderOk === false ? 1 : 0);

  const checkRole = () => {
    const ok =
      state.picked.length === answer.length &&
      answer.every((i) => state.picked.includes(i));
    const roleOk = [...state.roleOk, ok];
    setFeedback(
      ok
        ? `${role.label}找对了。`
        : `${role.label}是 ${answer.map((i) => first.tokens[i]).join(" ")}，先找谓语再定主宾。`,
    );
    window.setTimeout(() => {
      setFeedback("");
      if (state.role + 1 < roles.length) {
        patch({ role: state.role + 1, picked: [], roleOk });
      } else {
        patch({ step: 1, picked: [], roleOk });
      }
    }, ok ? 800 : 2000);
  };

  const finish = () => {
    clearFlow();
    const imitationOk = countWords(state.imitation) >= 5 && /[.!?]$/.test(state.imitation.trim());
    const totalMistakes = mistakes + (imitationOk ? 0 : 1);
    const ratio = 1 - totalMistakes / 5;
    onComplete({
      detail: `造句法主干 ${state.roleOk.filter(Boolean).length}/3 · 语序${state.orderOk ? "对" : "错"} · 仿写 ${countWords(state.imitation)} 词`,
      mistakes: totalMistakes,
      penalty: ratio >= 0.9 ? 0.1 : ratio >= 0.6 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(ratio),
      sentence: state.imitation,
      meta: {
        type: "syntax",
        seconds: Math.max(20, Math.round((Date.now() - startedRef.current) / 1000)),
        words: countWords(state.imitation),
        sentences: 1,
        checklist: ["主干", "语序", "仿写"],
      },
      errors:
        totalMistakes > 0
          ? [{
              errorType: "syntax" as const,
              wrongText: `${item.title} 造句判分错 ${totalMistakes} 处`,
              correctText: `${first.tokens.join(" ")}（${first.zh}）`.slice(0, 300),
            }]
          : [],
    });
  };

  return (
    <FlowShell
      steps={["主干", "语序", "仿写"]}
      current={state.step}
      hint={["点选句子主干", "点词块排成句", `照框架仿写一句：${first.frame}`][state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && (
        <div>
          <p className="text-sm text-[var(--dim)]">点选{role.label}（{state.role + 1}/3）</p>
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label={`点选${role.label}`}>
            {first.tokens.map((token, i) => {
              const picked = state.picked.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={picked}
                  aria-label={`词 ${token}${picked ? "，已选" : ""}`}
                  onClick={() =>
                    patch({
                      picked: picked
                        ? state.picked.filter((v) => v !== i)
                        : [...state.picked, i],
                    })
                  }
                  className={`headword min-h-11 rounded-[10px] px-2.5 py-1.5 text-[17px] font-medium ${picked ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--fill)]"}`}
                >
                  {token}
                </button>
              );
            })}
          </div>
          {feedback && <Feedback ok={!feedback.includes("是 ")} text={feedback} />}
          <PrimaryButton
            label={`检查${role.label}`}
            disabled={state.picked.length === 0 || Boolean(feedback)}
            onClick={checkRole}
          />
        </div>
      )}
      {state.step === 1 && (
        <div>
          <p className="text-[15px] text-[var(--dim)]">{second.zh}</p>
          <p className="headword mt-2 min-h-8 text-[17px]" aria-label="已选词序">
            {state.order.map((i) => second.tokens[i]).join(" ") || "点词块排成句子"}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {shuffled.map(({ w, i }) => (
              <button
                key={i}
                type="button"
                disabled={state.order.includes(i) || state.orderOk !== null}
                aria-label={`选词 ${w}`}
                onClick={() => patch({ order: [...state.order, i] })}
                className="headword min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-2 text-[15px] font-medium disabled:opacity-30"
              >
                {w}
              </button>
            ))}
          </div>
          {state.orderOk !== null && (
            <Feedback
              ok={state.orderOk}
              text={state.orderOk ? "语序对了。" : `正确语序：${second.tokens.join(" ")}`}
            />
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              aria-label="重排语序"
              disabled={state.orderOk !== null}
              onClick={() => patch({ order: [] })}
              className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 font-medium disabled:opacity-40"
            >
              重排
            </button>
            <button
              type="button"
              aria-label="检查语序"
              disabled={state.order.length !== second.tokens.length || state.orderOk !== null}
              onClick={() => {
                const ok = state.order.every((v, i) => v === i);
                patch({ orderOk: ok });
                window.setTimeout(() => patch({ step: 2 }), ok ? 900 : 2200);
              }}
              className="min-h-11 flex-1 rounded-full bg-[var(--accent-soft)] px-5 py-2 font-semibold text-[var(--accent)] disabled:opacity-40"
            >
              检查语序
            </button>
          </div>
        </div>
      )}
      {state.step === 2 && (
        <div>
          <p className="rounded-[12px] bg-[var(--fill)] px-3.5 py-2.5 text-[15px]">
            框架 <span className="headword font-semibold">{first.frame}</span>
            {chain.scaffold === 0 ? ` · 例：${first.tokens.join(" ")}` : ""}
          </p>
          <label className="mt-3 block">
            <span className="text-sm font-medium">仿写你自己的一句</span>
            <textarea
              aria-label="仿写句子"
              {...FIELDS.gradeItem.sentence}
              value={state.imitation}
              onChange={(e) => patch({ imitation: e.target.value })}
              rows={3}
              placeholder="Write your sentence…"
              className="headword mt-1 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          <PrimaryButton
            label="完成造句，自动结算"
            disabled={countWords(state.imitation) < 4}
            onClick={finish}
          />
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 功能词表：语境填空 → 造句整合 ----------

interface ClozeQ {
  prompt: string;
  options: string[];
  answer: string;
  explain: string;
}

const FUNCTION_BANK: Record<string, ClozeQ[]> = {
  be: [
    { prompt: "She ___ busy today.", options: ["is", "are", "am", "be"], answer: "is", explain: "第三人称单数用 is。" },
    { prompt: "___ you ready?", options: ["Are", "Is", "Do", "Does"], answer: "Are", explain: "be 疑问把 be 提前，不用 do。" },
    { prompt: "There ___ two books on the desk.", options: ["are", "is", "has", "have"], answer: "are", explain: "There are + 复数。" },
    { prompt: "I ___ going to study tonight.", options: ["am", "is", "are", "do"], answer: "am", explain: "be going to 表计划，I 用 am。" },
  ],
  have: [
    { prompt: "She ___ a car.", options: ["has", "have", "is", "does"], answer: "has", explain: "第三人称单数用 has。" },
    { prompt: "I have ___ my work.", options: ["finished", "finish", "finishing", "finishes"], answer: "finished", explain: "have + 过去分词表已完成。" },
    { prompt: "You don't ___ to come.", options: ["have", "has", "had", "having"], answer: "have", explain: "don't have to = 不必。" },
    { prompt: "He has been ___ English for a year.", options: ["learning", "learn", "learned", "learns"], answer: "learning", explain: "have been + doing 表一直正在。" },
  ],
  do: [
    { prompt: "___ she work here?", options: ["Does", "Do", "Is", "Has"], answer: "Does", explain: "实义动词疑问借 does，后跟原形。" },
    { prompt: "Did she ___ yesterday?", options: ["go", "went", "goes", "gone"], answer: "go", explain: "did + 原形，过去只标一次。" },
    { prompt: "Please do your ___ first.", options: ["homework", "mistake", "decision", "progress"], answer: "homework", explain: "do homework 整块记，make a mistake。" },
    { prompt: "She does not ___ here.", options: ["work", "works", "working", "worked"], answer: "work", explain: "does not + 原形。" },
  ],
  modal: [
    { prompt: "You ___ not smoke here. It is forbidden.", options: ["must", "may", "could", "would"], answer: "must", explain: "must not = 禁止。" },
    { prompt: "___ you help me, please?", options: ["Could", "Must", "Should", "Will to"], answer: "Could", explain: "could 表委婉请求。" },
    { prompt: "You had better ___ now.", options: ["go", "to go", "going", "went"], answer: "go", explain: "had better + 原形。" },
    { prompt: "It ___ rain later. I am not sure.", options: ["might", "must", "can to", "should to"], answer: "might", explain: "might 表把握小的可能。" },
  ],
  article: [
    { prompt: "I saw ___ dog. The dog was small.", options: ["a", "the", "an", "—"], answer: "a", explain: "第一次提到用 a，第二次用 the。" },
    { prompt: "It takes ___ hour.", options: ["an", "a", "the", "—"], answer: "an", explain: "hour 元音音素开头用 an。" },
    { prompt: "He plays ___ football every week.", options: ["—", "the", "a", "an"], answer: "—", explain: "球类运动零冠词。" },
    { prompt: "We met in ___ morning.", options: ["the", "a", "an", "—"], answer: "the", explain: "in the morning 固定搭配。" },
  ],
  prep: [
    { prompt: "The meeting is ___ Monday.", options: ["on", "in", "at", "by"], answer: "on", explain: "星期几用 on。" },
    { prompt: "Finish it ___ Friday.", options: ["by", "until", "in", "at"], answer: "by", explain: "by 表截止前完成。" },
    { prompt: "She is good ___ English.", options: ["at", "in", "on", "for"], answer: "at", explain: "be good at 整块记。" },
    { prompt: "I look forward ___ seeing you.", options: ["to", "for", "at", "in"], answer: "to", explain: "look forward to 中 to 是介词，后跟 doing。" },
  ],
  pronoun: [
    { prompt: "He helps ___.", options: ["me", "I", "my", "mine"], answer: "me", explain: "动词后用宾格 me。" },
    { prompt: "Do you have ___ money?", options: ["any", "some", "much of", "many"], answer: "any", explain: "疑问句多用 any。" },
    { prompt: "There is ___ time left. Hurry up.", options: ["little", "a little", "few", "many"], answer: "little", explain: "little = 几乎没有，a little = 有一些。" },
    { prompt: "This book is ___.", options: ["mine", "my", "me", "I"], answer: "mine", explain: "名词性物主代词单独用 mine。" },
  ],
};

function functionCategory(item: FiveStepItem): string {
  const t = `${item.title} ${item.unitTitle ?? ""}`;
  if (/have/.test(t)) return "have";
  if (/do 系统|do \/ does|did/.test(t)) return "do";
  if (/情态|can|must|should/.test(t)) return "modal";
  if (/冠词|a \/ an|the/.test(t)) return "article";
  if (/介词|搭配整块/.test(t)) return "prep";
  if (/代词|限定词|some|much/.test(t)) return "pronoun";
  return "be";
}

function FunctionFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const category = functionCategory(item);
  const questions = useMemo(
    () => seededPick(FUNCTION_BANK[category] ?? FUNCTION_BANK.be ?? [], `${item.id}:fn`, 4),
    [category, item.id],
  );
  const [state, patch, clearFlow] = useFlowState(`skillflow:function:${item.id}`, {
    step: 0,
    qIndex: 0,
    correct: 0,
    sentence: "",
  });
  const startedRef = useRef(Date.now());
  const q = questions[state.qIndex];
  const finish = () => {
    clearFlow();
    const ratio = questions.length ? state.correct / questions.length : 1;
    onComplete({
      detail: `功能词填空 ${state.correct}/${questions.length} 对`,
      mistakes: questions.length - state.correct,
      penalty: ratio === 1 ? 0.1 : ratio >= 0.5 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(ratio),
      sentence: state.sentence,
      meta: {
        type: "function",
        seconds: Math.max(20, Math.round((Date.now() - startedRef.current) / 1000)),
        words: countWords(state.sentence),
        sentences: 1,
        checklist: ["填空", "造句"],
      },
      errors:
        ratio < 1
          ? [{
              errorType: "function" as const,
              wrongText: `${item.title} 填空错 ${questions.length - state.correct} 题`,
              correctText: questions.map((x) => x.explain).join(" ").slice(0, 300),
            }]
          : [],
    });
  };
  return (
    <FlowShell
      steps={["填空", "造句"]}
      current={state.step}
      hint={["语境填空，点选即判", "用今天的功能词造一句"][state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && q && (
        <div>
          <p className="mb-2 text-[13px] tabular-nums text-[var(--dim)]">
            第 {state.qIndex + 1}/{questions.length} 题
          </p>
          <ChoiceStep
            key={state.qIndex}
            prompt={q.prompt}
            options={q.options}
            answer={q.answer}
            explain={q.explain}
            onDone={(ok) => {
              const correct = state.correct + (ok ? 1 : 0);
              if (state.qIndex + 1 < questions.length) {
                patch({ qIndex: state.qIndex + 1, correct });
              } else {
                patch({ step: 1, correct });
              }
            }}
          />
        </div>
      )}
      {state.step === 1 && (
        <div>
          <label className="block">
            <span className="text-sm font-medium">用「{item.title}」造一句自己的事</span>
            <textarea
              aria-label="功能词造句"
              {...FIELDS.gradeItem.sentence}
              value={state.sentence}
              onChange={(e) => patch({ sentence: e.target.value })}
              rows={3}
              placeholder="Write your sentence…"
              className="headword mt-1 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          <PrimaryButton
            label="完成，自动结算"
            disabled={countWords(state.sentence) < 4}
            onClick={finish}
          />
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 连接词表：逻辑选词 → 段落排序 → 串段 ----------

const CONNECTOR_BANK: Record<string, { words: string[]; questions: ClozeQ[] }> = {
  order: {
    words: ["first", "then", "finally"],
    questions: [
      { prompt: "___ , wash the rice. Then add water.", options: ["First", "However", "Because", "Finally"], answer: "First", explain: "顺序开头用 First。" },
      { prompt: "We talked for an hour. ___, we made a plan.", options: ["Finally", "Although", "Despite", "Unless"], answer: "Finally", explain: "最后一步用 Finally。" },
      { prompt: "She cooked dinner. ___, he set the table.", options: ["Meanwhile", "Therefore", "Instead of", "Because of"], answer: "Meanwhile", explain: "同时发生用 Meanwhile。" },
    ],
  },
  cause: {
    words: ["because", "as a result", "therefore"],
    questions: [
      { prompt: "He stayed home ___ he was ill.", options: ["because", "although", "however", "despite"], answer: "because", explain: "because 后跟句子表原因。" },
      { prompt: "It rained hard. ___, the match was cancelled.", options: ["As a result", "In contrast", "For example", "Meanwhile"], answer: "As a result", explain: "结果用 As a result，逻辑方向向前。" },
      { prompt: "___ the rain, we stayed home.", options: ["Because of", "Because", "Although", "So that"], answer: "Because of", explain: "because of 后跟名词，because 后跟句子。" },
    ],
  },
  contrast: {
    words: ["however", "but", "in contrast"],
    questions: [
      { prompt: "It is expensive. ___, it is worth it.", options: ["However", "Therefore", "For example", "First"], answer: "However", explain: "转折用 However，句首加逗号。" },
      { prompt: "He is rich, ___ he is not happy.", options: ["but", "because", "so", "and then"], answer: "but", explain: "句内转折用 but。" },
      { prompt: "Cats sleep a lot. ___, dogs need walks.", options: ["In contrast", "As a result", "In addition", "Finally"], answer: "In contrast", explain: "对比两类事物用 In contrast。" },
    ],
  },
  concession: {
    words: ["although", "despite", "even though"],
    questions: [
      { prompt: "___ it was hard, she kept going.", options: ["Although", "Despite", "Because of", "Instead"], answer: "Although", explain: "although 后跟句子，不与 but 同用。" },
      { prompt: "___ the rain, we went out.", options: ["Despite", "Although", "Even though", "Because"], answer: "Despite", explain: "despite 后跟名词。" },
      { prompt: "___ he tried hard, he failed.", options: ["Even though", "In spite", "Due to", "So that"], answer: "Even though", explain: "even though 让步语气更强。" },
    ],
  },
  purpose: {
    words: ["so that", "in order to", "unless"],
    questions: [
      { prompt: "Speak slowly ___ everyone can understand.", options: ["so that", "because of", "despite", "however"], answer: "so that", explain: "so that 后跟句子表目的。" },
      { prompt: "He got up early ___ catch the train.", options: ["in order to", "so that", "although", "instead"], answer: "in order to", explain: "in order to 后跟动词原形。" },
      { prompt: "You will fail ___ you work hard.", options: ["unless", "if", "when", "because"], answer: "unless", explain: "unless = 除非，条件方向相反。" },
    ],
  },
  summary: {
    words: ["in conclusion", "in addition", "for example"],
    questions: [
      { prompt: "Many animals are cute. ___, pandas love bamboo.", options: ["For example", "In conclusion", "However", "Unless"], answer: "For example", explain: "举例用 For example，后跟完整句。" },
      { prompt: "Exercise is healthy. ___, it helps you sleep.", options: ["In addition", "In contrast", "Despite", "Finally only"], answer: "In addition", explain: "递进补充用 In addition。" },
      { prompt: "___, practice makes progress.", options: ["In conclusion", "For example", "Meanwhile", "Because of"], answer: "In conclusion", explain: "结尾总结用 In conclusion。" },
    ],
  },
};

function connectorCategory(item: FiveStepItem): string {
  const t = `${item.title} ${item.unitTitle ?? ""}`;
  if (/因果|because|therefore|result/.test(t)) return "cause";
  if (/转折|对比|however|but|contrast/.test(t)) return "contrast";
  if (/让步|although|despite/.test(t)) return "concession";
  if (/目的|条件|unless|so that/.test(t)) return "purpose";
  if (/总结|递进|举例|conclusion|addition|example/.test(t)) return "summary";
  return "order";
}

const PARAGRAPH_BANK = [
  ["First, I get up at six.", "Then I read English for twenty minutes.", "After that, I have breakfast.", "Finally, I go to work."],
  ["Learning English is useful.", "For example, it helps me read emails.", "This makes my work easier.", "So I practice every day."],
  ["It rained all morning.", "As a result, the roads were wet.", "However, we still went out.", "In the end, we had a good time."],
];

function ConnectorsFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const category = connectorCategory(item);
  const bank = CONNECTOR_BANK[category] ?? CONNECTOR_BANK.order;
  const paragraph = useMemo(
    () => seededPick(PARAGRAPH_BANK, `${item.id}:para`, 1)[0] ?? PARAGRAPH_BANK[0] as string[],
    [item.id],
  );
  const shuffledPara = useMemo(
    () => seededPick(paragraph.map((s, i) => ({ s, i })), `${item.id}:para-order`, paragraph.length),
    [paragraph, item.id],
  );
  const [state, patch, clearFlow] = useFlowState(`skillflow:connectors:${item.id}`, {
    step: 0,
    qIndex: 0,
    correct: 0,
    order: [] as number[],
    orderOk: null as boolean | null,
    paragraphText: "",
  });
  const startedRef = useRef(Date.now());
  const q = bank?.questions[state.qIndex];
  const usesConnector = (bank?.words ?? []).some((w) =>
    state.paragraphText.toLowerCase().includes(w),
  );
  const finish = () => {
    clearFlow();
    const total = (bank?.questions.length ?? 0) + 1;
    const correct = state.correct + (state.orderOk ? 1 : 0);
    const ratio = total ? correct / total : 1;
    onComplete({
      detail: `连接词逻辑 ${correct}/${total} 对 · 串段 ${countWords(state.paragraphText)} 词`,
      mistakes: total - correct,
      penalty: ratio === 1 ? 0.1 : ratio >= 0.5 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(ratio),
      sentence: state.paragraphText,
      meta: {
        type: "connectors",
        seconds: Math.max(20, Math.round((Date.now() - startedRef.current) / 1000)),
        words: countWords(state.paragraphText),
        sentences: 3,
        checklist: ["选词", "排序", "串段"],
      },
      errors:
        ratio < 1
          ? [{
              errorType: "connectors" as const,
              wrongText: `${item.title} 逻辑判分错 ${total - correct} 处`,
              correctText: (bank?.questions.map((x) => x.explain).join(" ") ?? "").slice(0, 300),
            }]
          : [],
    });
  };
  return (
    <FlowShell
      steps={["选词", "排序", "串段"]}
      current={state.step}
      hint={["逻辑选词，看方向", "点句子排成段", `用 ${bank?.words.join(" / ")} 串一段`][state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && q && (
        <div>
          <p className="mb-2 text-[13px] tabular-nums text-[var(--dim)]">
            第 {state.qIndex + 1}/{bank?.questions.length} 题
          </p>
          <ChoiceStep
            key={state.qIndex}
            prompt={q.prompt}
            options={q.options}
            answer={q.answer}
            explain={q.explain}
            onDone={(ok) => {
              const correct = state.correct + (ok ? 1 : 0);
              if (state.qIndex + 1 < (bank?.questions.length ?? 0)) {
                patch({ qIndex: state.qIndex + 1, correct });
              } else {
                patch({ step: 1, correct });
              }
            }}
          />
        </div>
      )}
      {state.step === 1 && (
        <div>
          <div className="space-y-2" aria-label="已排段落">
            {state.order.map((i, pos) => (
              <p key={i} className="headword rounded-[12px] bg-[var(--accent-soft)] px-3.5 py-2.5 text-[15px]">
                {pos + 1}. {paragraph[i]}
              </p>
            ))}
            {state.order.length === 0 && (
              <p className="text-sm text-[var(--dim)]">点下面句子，按逻辑顺序排</p>
            )}
          </div>
          <div className="mt-3 space-y-2">
            {shuffledPara.map(({ s, i }) => (
              <button
                key={i}
                type="button"
                disabled={state.order.includes(i) || state.orderOk !== null}
                aria-label={`选句子 ${s}`}
                onClick={() => patch({ order: [...state.order, i] })}
                className="headword min-h-12 w-full rounded-[12px] bg-[var(--fill)] px-3.5 py-2.5 text-left text-[15px] disabled:opacity-30"
              >
                {s}
              </button>
            ))}
          </div>
          {state.orderOk !== null && (
            <Feedback
              ok={state.orderOk}
              text={state.orderOk ? "段落顺序对了。" : `正确顺序：${paragraph.join(" ")}`}
            />
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              aria-label="重排段落"
              disabled={state.orderOk !== null}
              onClick={() => patch({ order: [] })}
              className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 font-medium disabled:opacity-40"
            >
              重排
            </button>
            <button
              type="button"
              aria-label="检查段落顺序"
              disabled={state.order.length !== paragraph.length || state.orderOk !== null}
              onClick={() => {
                const ok = state.order.every((v, i) => v === i);
                patch({ orderOk: ok });
                window.setTimeout(() => patch({ step: 2 }), ok ? 900 : 2400);
              }}
              className="min-h-11 flex-1 rounded-full bg-[var(--accent-soft)] px-5 py-2 font-semibold text-[var(--accent)] disabled:opacity-40"
            >
              检查顺序
            </button>
          </div>
        </div>
      )}
      {state.step === 2 && (
        <div>
          <label className="block">
            <span className="text-sm font-medium">
              用 {bank?.words.join(" / ")} 至少一个，写三句串成段
            </span>
            <textarea
              aria-label="连接词串段"
              {...FIELDS.gradeItem.sentence}
              value={state.paragraphText}
              onChange={(e) => patch({ paragraphText: e.target.value })}
              rows={4}
              placeholder="First,… Then,… Finally,…"
              className="headword mt-1 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          <PrimaryButton
            label="完成，自动结算"
            disabled={countWords(state.paragraphText) < 12 || !usesConnector}
            onClick={finish}
          />
          {(countWords(state.paragraphText) < 12 || !usesConnector) && (
            <p className="mt-1.5 text-center text-[13px] text-[var(--dim)]">
              至少 12 词，并用上一个连接词
            </p>
          )}
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 通用兜底：必有题目（例句挖空 / 材料复述） ----------

function GenericFlow({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: ChainState;
  onComplete: (c: TaskCompletion) => void;
}) {
  const sentencePayload = parsePayload<SentencePayload>(item);
  const [state, patch, clearFlow] = useFlowState(`skillflow:generic:${item.id}`, {
    step: 0,
    choiceOk: null as boolean | null,
    output: "",
    dictation: "",
    dictOk: null as boolean | null,
    order: [] as number[],
    orderOk: null as boolean | null,
  });
  const startedRef = useRef(Date.now());
  const example = sentencePayload?.en || item.exampleEn;
  const cloze = useMemo(() => {
    const words = example.match(/[A-Za-z]{4,}/g) ?? [];
    const target = [...words].sort((a, b) => b.length - a.length)[0];
    if (!target) return null;
    const distractors = seededPick(
      ["important", "different", "useful", "careful", "possible", "ready"].filter(
        (w) => w.toLowerCase() !== target.toLowerCase(),
      ),
      `${item.id}:generic-opt`,
      3,
    );
    return {
      prompt: example.replace(new RegExp(target, "i"), "＿＿＿"),
      answer: target,
      options: seededPick([target, ...distractors], `${item.id}:generic-order`, 4),
    };
  }, [example, item.id]);
  const sentenceWords = useMemo(
    () => example.replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean),
    [example],
  );
  const shuffled = useMemo(
    () => seededPick(sentenceWords.map((w, i) => ({ w, i })), `${item.id}:generic-reorder`, sentenceWords.length),
    [sentenceWords, item.id],
  );
  const isSentence = Boolean(sentencePayload);
  const steps = isSentence ? ["听", "写", "排", "述"] : ["题", "做"];
  const mistakes =
    (state.choiceOk === false ? 1 : 0) +
    (state.dictOk === false ? 1 : 0) +
    (state.orderOk === false ? 1 : 0);
  const finish = () => {
    clearFlow();
    const ratio = isSentence ? 1 - mistakes / 3 : state.choiceOk ? 1 : 0.5;
    onComplete({
      detail: isSentence
        ? `句子练习${mistakes === 0 ? "全对" : `错 ${mistakes} 处`}`
        : `任务练习完成 · 产出 ${countWords(state.output)} 词`,
      mistakes,
      penalty: ratio >= 0.9 ? 0.1 : ratio >= 0.6 ? 0.5 : 1.5,
      suggestedGrade: gradeFromRatio(ratio),
      sentence: isSentence ? example : state.output,
      meta: {
        type: isSentence ? "sentence" : "generic",
        seconds: Math.max(20, Math.round((Date.now() - startedRef.current) / 1000)),
        words: countWords(isSentence ? example : state.output),
        sentences: 1,
        checklist: steps,
      },
      errors:
        mistakes > 0
          ? [{
              errorType: isSentence ? ("sentence" as const) : ("task" as const),
              wrongText: state.dictation.slice(0, 300) || `${item.title} 判分有错`,
              correctText: example.slice(0, 300),
            }]
          : [],
    });
  };

  if (isSentence) {
    return (
      <FlowShell
        steps={steps}
        current={state.step}
        hint={["先听整句", "听写整句", "语序重组", "复述一句"][state.step] ?? ""}
        scaffold={chain.scaffold}
      >
        {state.step === 0 && (
          <div>
            {sentencePayload?.zh && <p className="text-[15px] text-[var(--dim)]">{sentencePayload.zh}</p>}
            <button
              type="button"
              aria-label="播放句子"
              onClick={() => speak(example)}
              className="mt-3 flex min-h-16 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent-soft)] text-[17px] font-semibold text-[var(--accent)]"
            >
              <Play size={22} /> 听整句
            </button>
            <PrimaryButton label="听完了，听写" onClick={() => patch({ step: 1 })} />
          </div>
        )}
        {state.step === 1 && (
          <div>
            <button
              type="button"
              aria-label="重播句子"
              onClick={() => speak(example, undefined, 0.85)}
              className="flex min-h-11 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
            >
              <Play size={15} /> 重播
            </button>
            <textarea
              aria-label="听写句子输入"
              value={state.dictation}
              disabled={state.dictOk !== null}
              onChange={(e) => patch({ dictation: e.target.value })}
              rows={2}
              placeholder="Type what you hear…"
              className="headword mt-2 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none disabled:opacity-70"
            />
            {state.dictOk !== null && (
              <Feedback
                ok={state.dictOk}
                text={state.dictOk ? "听写对了。" : `原句：${example}`}
              />
            )}
            <PrimaryButton
              label="检查听写"
              disabled={!state.dictation.trim() || state.dictOk !== null}
              onClick={() => {
                const ok = normalize(state.dictation) === normalize(example);
                patch({ dictOk: ok });
                window.setTimeout(() => patch({ step: 2 }), ok ? 900 : 2200);
              }}
            />
          </div>
        )}
        {state.step === 2 && (
          <div>
            <p className="headword min-h-8 text-[17px]" aria-label="已选词序">
              {state.order.map((i) => sentenceWords[i]).join(" ") || "点词块排成句子"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {shuffled.map(({ w, i }) => (
                <button
                  key={i}
                  type="button"
                  disabled={state.order.includes(i) || state.orderOk !== null}
                  aria-label={`选词 ${w}`}
                  onClick={() => patch({ order: [...state.order, i] })}
                  className="headword min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-2 text-[15px] font-medium disabled:opacity-30"
                >
                  {w}
                </button>
              ))}
            </div>
            {state.orderOk !== null && (
              <Feedback ok={state.orderOk} text={state.orderOk ? "语序对了。" : `正确语序：${example}`} />
            )}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                aria-label="重排语序"
                disabled={state.orderOk !== null}
                onClick={() => patch({ order: [] })}
                className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 font-medium disabled:opacity-40"
              >
                重排
              </button>
              <button
                type="button"
                aria-label="检查语序"
                disabled={state.order.length !== sentenceWords.length || state.orderOk !== null}
                onClick={() => {
                  const ok = state.order.every((v, i) => v === i);
                  patch({ orderOk: ok });
                  window.setTimeout(() => patch({ step: 3 }), ok ? 900 : 2200);
                }}
                className="min-h-11 flex-1 rounded-full bg-[var(--accent-soft)] px-5 py-2 font-semibold text-[var(--accent)] disabled:opacity-40"
              >
                检查语序
              </button>
            </div>
          </div>
        )}
        {state.step === 3 && (
          <div>
            <p className="headword rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[17px] leading-relaxed">{example}</p>
            <button
              type="button"
              aria-label="播放原句跟读"
              onClick={() => speak(example)}
              className="mt-3 flex min-h-12 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-5 py-2.5 font-semibold text-[var(--accent)]"
            >
              <Play size={16} /> 跟读一遍
            </button>
            <PrimaryButton label="完成这一句，自动结算" onClick={finish} />
          </div>
        )}
      </FlowShell>
    );
  }

  return (
    <FlowShell
      steps={steps}
      current={state.step}
      hint={["先做一题", "写下产出"][state.step] ?? ""}
      scaffold={chain.scaffold}
    >
      {state.step === 0 && (
        cloze ? (
          <ChoiceStep
            prompt={cloze.prompt}
            promptSub="选缺的词"
            options={cloze.options}
            answer={cloze.answer}
            explain={`原句：${example}`}
            onDone={(ok) => patch({ choiceOk: ok, step: 1 })}
          />
        ) : (
          <div>
            <p className="rounded-[14px] bg-[var(--fill)] px-4 py-3 text-[16px] leading-relaxed">
              {oneLineHint(item.meaningsZh, item.title)}
            </p>
            <PrimaryButton label="开始做" onClick={() => patch({ step: 1, choiceOk: true })} />
          </div>
        )
      )}
      {state.step === 1 && (
        <div>
          <label className="block">
            <span className="text-sm font-medium">写下你的产出（句子或清单）</span>
            <textarea
              aria-label="任务产出"
              {...FIELDS.gradeItem.sentence}
              value={state.output}
              onChange={(e) => patch({ output: e.target.value })}
              rows={4}
              placeholder="Write here…"
              className="headword mt-1 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </label>
          <PrimaryButton
            label="做完了，自动结算"
            disabled={state.output.trim().length < 4}
            onClick={finish}
          />
        </div>
      )}
    </FlowShell>
  );
}

// ---------- 分发 ----------

export function SkillFlowPractice({
  item,
  chain,
  onComplete,
}: {
  item: FiveStepItem;
  chain: SkillChain;
  onComplete: (c: TaskCompletion) => void;
}) {
  const state = useChainState(chain);
  if (!state.ready) {
    return <p className="py-6 text-center text-sm text-[var(--dim)]">正在按你的进度选材料…</p>;
  }
  switch (chain) {
    case "reading":
      return <ReadingFlow item={item} chain={state} onComplete={onComplete} />;
    case "listening":
      return <ListeningFlow item={item} chain={state} onComplete={onComplete} />;
    case "speaking":
      return item.itemType === "dialogue" || item.taskType === "dialogue" ? (
        <DialogueFlow item={item} chain={state} onComplete={onComplete} />
      ) : (
        <SpeakingFlow item={item} chain={state} onComplete={onComplete} />
      );
    case "writing":
      return <WritingFlow item={item} chain={state} onComplete={onComplete} />;
    case "syntax":
      return <SyntaxFlow item={item} chain={state} onComplete={onComplete} />;
    case "function":
      return <FunctionFlow item={item} chain={state} onComplete={onComplete} />;
    case "connectors":
      return <ConnectorsFlow item={item} chain={state} onComplete={onComplete} />;
    default:
      return <GenericFlow item={item} chain={state} onComplete={onComplete} />;
  }
}
