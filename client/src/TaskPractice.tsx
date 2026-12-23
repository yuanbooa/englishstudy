// 第 3 批：任务课真练习。自定义条目按显式 task_type 分发（标题规则兜底）
// 专用练习组件，替代「只看说明 + 自评」：口语计时录音、写作编辑器、
// 拼读判型/切分自动判分、易混语境选择、长句主干点选，其余任务
// 计时 + 产出输入 + 自查清单。完成结果回 FiveStep 统一结算
// （gradeItem 一本账），逐题错误带规则编号/辨析进错误日志，
// 产出文本扫描点亮主动词。答案在作答前绝不出现在界面上：
// 判分题的说明/例句在完成前隐藏，作答后才显示辨析。
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Mic, Pause, Play, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { Actions } from "../../server/src/actions";
import type { FiveStepItem } from "./FiveStep";
import { ShadowingPractice } from "./Shadowing";
import {
AFFIX_GROUPS,
GUESS_BANK,
GUESS_STEPS,
ROOTS,
WORD_TREES,
} from "../../server/src/roots-data";
import { classifyCustomItem } from "../../server/src/item-types";
import { detectSkillChain } from "../../server/src/skill-flow";
import { SkillFlowPractice } from "./SkillFlow";
import { todayLocal, type Grade } from "./shared";
import { speak, speakQueue } from "./speech";
import { usePersistedState } from "./session";

const FIELDS = actionFields<typeof Actions>();

export type TaskType =
  | "shadowing"
  | "speaking"
  | "writing"
  | "phonics"
  | "confusable"
  | "longSentence"
  | "listening"
  | "generic"
  | "morphology"
  | "sentence"
  | "passage"
  | "dialogue"
  | "reading"
  | "syntax"
  | "function"
  | "connectors";

export interface TaskError {
  errorType: "phonics" | "confusable" | "longSentence" | "speaking" | "writing" | "task" | "morphology" | "sentence" | "passage" | "dialogue" | "reading" | "listening" | "syntax" | "function" | "connectors";
  wrongText: string;
  correctText: string;
}

export interface TaskCompletion {
  detail: string;
  mistakes: number;
  penalty: number;
  suggestedGrade?: Grade;
  sentence?: string;
  spokeCorrect?: boolean;
  meta: {
    type: TaskType;
    seconds: number;
    words: number;
    sentences: number;
    checklist: string[];
  };
  errors: TaskError[];
}

/**
 * 任务条目分类：只认自定义条目。优先用存量显式类型
 * （custom_items.task_type，队列下发）；无类型（旧会话快照/旧备份
 * 恢复）按标题规则兜底，规则真值在 server/src/item-types.ts，
 * 与建条目/迁移回填同一份。英文框架/词条返回 null 走原五步。
 */
export function classifyTask(item: FiveStepItem): TaskType | null {
  if (item.kind !== "custom") return null;
  // 类型化条目按显式 item_type 分发，不靠标题猜。
  if (
    item.itemType === "sentence" ||
    item.itemType === "passage" ||
    item.itemType === "dialogue"
  ) {
    return item.itemType;
  }
  if (item.taskType) return item.taskType as TaskType;
  if (item.itemType && item.itemType !== "task") {
    // 显式非任务（词条/框架/规则卡/词根卡且无 task_type）：走五步。
    // rule/root 带 task_type 的已在上一行返回，不会落到这里。
    return null;
  }
  return classifyCustomItem(item.title, item.unitTitle ?? "").taskType;
}

export function isTaskItem(item: FiveStepItem): boolean {
  return classifyTask(item) !== null;
}

/** 判分题完成前隐藏说明/例句（里面就是答案）；口语/写作/通用说明即任务要求。 */
export function taskHidesInstructions(type: TaskType): boolean {
  return (
    type === "confusable" || type === "phonics" || type === "longSentence" ||
    type === "morphology" || type === "sentence" || type === "passage" ||
    type === "dialogue"
  );
}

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

export function countSentences(text: string): number {
  const parts = text
    .split(/[.!?。！？]+/)
    .map((p) => p.trim())
    .filter((p) => /[A-Za-z一-鿿]/.test(p));
  return parts.length;
}

function formatClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** 计时器：running 时每秒走字；返回已用秒数与重置。 */
function useElapsed(running: boolean, resetKey: string) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    setSec(0);
  }, [resetKey]);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setSec((v) => v + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  return [sec, setSec] as const;
}

function Checklist({
  items,
  checked,
  onToggle,
}: {
  items: string[];
  checked: string[];
  onToggle: (item: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="自查清单">
      {items.map((item) => {
        const on = checked.includes(item);
        return (
          <button
            key={item}
            type="button"
            aria-pressed={on}
            aria-label={`自查：${item}${on ? "，已勾选" : ""}`}
            onClick={() => onToggle(item)}
            className={`inline-flex min-h-10 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium ${on ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--fill)] text-[var(--dim)]"}`}
          >
            {on && <Check size={14} aria-hidden="true" />}
            {item}
          </button>
        );
      })}
    </div>
  );
}

function toggleIn(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((v) => v !== item) : [...list, item];
}

// ---------- 口语：计时 + 录音回放 + 自评四格（无麦克风诚实降级） ----------

function defaultSpeakingSeconds(title: string): number {
  if (/30\s*秒/.test(title)) return 30;
  if (/2\s*分钟/.test(title)) return 120;
  return 60;
}

function SpeakingPractice({
  item,
  onComplete,
}: {
  item: FiveStepItem;
  onComplete: (c: TaskCompletion) => void;
}) {
  const [duration, setDuration] = useState(() => defaultSpeakingSeconds(item.title));
  const [phase, setPhase] = useState<"idle" | "running" | "rating">("idle");
  const [elapsed, setElapsed] = useElapsed(phase === "running", item.id);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [micNote, setMicNote] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioUrlRef = useRef<string | null>(null);
  const spokenRef = useRef(0);

  useEffect(
    () => () => {
      try {
        if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
      } catch { /* 清理忽略 */ }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    },
    [],
  );

  const stopRecording = () => {
    spokenRef.current = Math.max(1, elapsed);
    try {
      if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    } catch { /* 无录音也进入自评 */ }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setPhase("rating");
  };

  // 到时自动停，不用盯着按钮。
  useEffect(() => {
    if (phase === "running" && elapsed >= duration) stopRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, elapsed, duration]);

  const start = async () => {
    setElapsed(0);
    setAudioUrl(null);
    setMicNote("");
    chunksRef.current = [];
    const canRecord =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";
    if (!canRecord) {
      setMicNote("此设备不支持录音，默念计时后自评");
      setPhase("running");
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
        audioUrlRef.current = url;
        setAudioUrl(url);
      };
      recorder.start();
      setPhase("running");
    } catch {
      setMicNote("麦克风不可用，默念计时后自评");
      setPhase("running");
    }
  };

  const rate = (grade: Grade, label: string) => {
    const seconds = spokenRef.current || elapsed || duration;
    onComplete({
      detail: `口语 ${formatClock(seconds)} · 自评${label}`,
      mistakes: grade === "again" ? 1 : 0,
      penalty: grade === "again" ? 1.5 : grade === "hard" ? 0.5 : grade === "good" ? 0.1 : 0,
      suggestedGrade: grade,
      spokeCorrect: grade === "good" || grade === "easy",
      meta: { type: "speaking", seconds, words: 0, sentences: 0, checklist: [] },
      errors:
        grade === "again"
          ? [{
              errorType: "speaking",
              wrongText: `口语卡住：${item.title}`,
              correctText: item.meaningsZh.slice(0, 200) || item.title,
            }]
          : [],
    });
  };

  const remain = Math.max(0, duration - elapsed);
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div
          className="grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
          role="group"
          aria-label="口语时长"
        >
          {[30, 60, 120].map((sec) => (
            <button
              key={sec}
              type="button"
              disabled={phase === "running"}
              aria-pressed={duration === sec}
              aria-label={`${sec === 30 ? "30 秒" : sec === 60 ? "1 分钟" : "2 分钟"}`}
              onClick={() => setDuration(sec)}
              className={`min-h-10 rounded-[8px] px-3 py-1 text-sm ${duration === sec ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "font-medium text-[var(--dim)]"} disabled:opacity-50`}
            >
              {sec === 30 ? "30秒" : sec === 60 ? "1分钟" : "2分钟"}
            </button>
          ))}
        </div>
        <span
          className="text-2xl font-bold tabular-nums"
          aria-label={phase === "running" ? `剩余 ${formatClock(remain)}` : `目标 ${formatClock(duration)}`}
        >
          {phase === "idle" ? formatClock(duration) : formatClock(remain)}
        </span>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--fill)]"
        role="progressbar"
        aria-label="口语计时进度"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={Math.min(elapsed, duration)}
      >
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-1000 ease-linear"
          style={{ width: `${Math.min(100, (elapsed / duration) * 100)}%` }}
        />
      </div>
      {micNote && (
        <p className="mt-2 text-sm text-[var(--amber)]" role="status">{micNote}</p>
      )}
      {phase === "idle" && (
        <button
          type="button"
          onClick={() => void start()}
          aria-label="开始说，计时并录音"
          className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
        >
          <Mic size={20} aria-hidden="true" /> 开始说
        </button>
      )}
      {phase === "running" && (
        <button
          type="button"
          onClick={stopRecording}
          aria-label="说完了，停止并自评"
          className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--danger-fill)] px-5 py-3 text-[17px] font-semibold text-white"
        >
          <Square size={18} aria-hidden="true" /> 说完了
        </button>
      )}
      {phase === "rating" && (
        <div className="mt-4">
          {audioUrl ? (
            <>
              {/* 录音只在本页回放，不保存、不上传 */}
              <audio
                controls
                src={audioUrl}
                aria-label="回放刚才的录音（不保存）"
                className="w-full"
              />
              <p className="mt-1 text-[13px] text-[var(--dim)]">录音不保存，离开本页即消失</p>
            </>
          ) : (
            <p className="text-sm text-[var(--dim)]">已说 {formatClock(spokenRef.current || elapsed)}，自评一下</p>
          )}
          <div className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label="口语自评">
            {(
              [
                ["again", "卡住", "quad-again"],
                ["hard", "勉强", "quad-hard"],
                ["good", "流畅", "quad-good"],
                ["easy", "很顺", "quad-easy"],
              ] as [Grade, string, string][]
            ).map(([grade, label, cls]) => (
              <button
                key={grade}
                type="button"
                aria-label={`自评${label}`}
                onClick={() => rate(grade, label)}
                className={`flex h-[60px] items-center justify-center rounded-[16px] text-[17px] font-bold ${cls}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setPhase("idle");
              setElapsed(0);
            }}
            aria-label="再说一遍"
            className="mt-2 inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-[var(--accent)]"
          >
            <RotateCcw size={15} aria-hidden="true" /> 再说一遍
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- 写作 / 通用：编辑器 + 字数 + 结构清单 + 草稿自动保存 ----------

function writingChecklist(item: FiveStepItem): string[] {
  const t = `${item.title} ${item.unitTitle ?? ""}`;
  if (/PEEL|段落/.test(t)) return ["观点句", "例子", "解释", "收束"];
  if (/六问|旧作|自查/.test(t)) return ["主谓一致", "时态", "冠词", "搭配", "连接词", "拼写"];
  if (/邮件|请假|确认/.test(t)) return ["目的句", "要点", "请求/下一步", "落款"];
  if (/观点文|让步|举例论证/.test(t)) return ["立场", "理由", "例子", "让步", "结论"];
  if (/摘要|四格/.test(t)) return ["主题", "关键点", "例子", "结论"];
  if (/问题描述|会议纪要/.test(t)) return ["现象", "影响", "已试", "期望"];
  if (/纠错|主谓|时态|搭配|冠词|状态动词/.test(t)) return ["写3句", "逐句自查", "改掉一处"];
  return ["主题句", "例子", "连接词", "结尾句"];
}

function genericChecklist(item: FiveStepItem, type: TaskType): string[] {
  const m = item.meaningsZh.match(/自查[:：]([^。]+)/);
  if (m?.[1]) {
    const parts = m[1].split(/[、；;，,]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) return parts.slice(0, 6);
  }
  if (type === "listening") return ["听懂大意", "记下关键词", "复述一句"];
  if (/场景|对话/.test(item.title)) return ["说完五段", "用上3个词块", "记下卡顿点"];
  if (/清单|计划|复盘|评估|路线/.test(item.title)) return ["写下做法", "定下时间", "完成打钩"];
  return ["按说明做完", "写下产出", "记下卡住处"];
}

function writingTarget(item: FiveStepItem): { words: number; sentences: number } {
  const w = item.title.match(/(\d+)\s*词/);
  const s = item.title.match(/(\d+)\s*句/);
  return {
    words: w ? Number(w[1]) : 0,
    sentences: s ? Number(s[1]) : 0,
  };
}

function EditorPractice({
  item,
  type,
  onComplete,
}: {
  item: FiveStepItem;
  type: "writing" | "generic" | "listening";
  onComplete: (c: TaskCompletion) => void;
}) {
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [elapsed] = useElapsed(running, item.id);
  const dirtyRef = useRef(false);
  const checklistItems =
    type === "writing" ? writingChecklist(item) : genericChecklist(item, type);
  const target = type === "writing" ? writingTarget(item) : { words: 0, sentences: 0 };
  const words = countWords(text);
  const sentences = countSentences(text);

  const draftQuery = useQuery({
    queryKey: ["task-draft", item.id],
    queryFn: () => api.getTaskDraft({ itemId: item.id }),
    staleTime: 0,
  });
  // 草稿/旧作只在用户未输入时回填，绝不覆盖正在写的内容。
  useEffect(() => {
    if (!draftQuery.data || dirtyRef.current) return;
    if (draftQuery.data.draft?.text) {
      setText(draftQuery.data.draft.text);
      setChecked(draftQuery.data.draft.checklist);
    }
  }, [draftQuery.data]);

  const saveDraft = useMutation({
    mutationFn: (args: { text: string; checklist: string[] }) =>
      api.saveTaskDraft({
        itemId: item.id,
        taskType: type,
        text: args.text,
        checklist: args.checklist,
        localDate: todayLocal(),
      }),
  });
  const saveDraftRef = useRef(saveDraft.mutate);
  saveDraftRef.current = saveDraft.mutate;
  useEffect(() => {
    if (!dirtyRef.current) return;
    const t = window.setTimeout(() => {
      saveDraftRef.current({ text, checklist: checked });
    }, 800);
    return () => window.clearTimeout(t);
  }, [text, checked]);

  const lastDone = draftQuery.data?.lastDone;
  const canSubmit = text.trim().length >= 2;
  const targetPct =
    target.words > 0
      ? Math.min(100, (words / target.words) * 100)
      : target.sentences > 0
        ? Math.min(100, (sentences / target.sentences) * 100)
        : 0;

  const submit = () => {
    setRunning(false);
    onComplete({
      detail:
        type === "writing"
          ? `写作 ${words} 词 · ${sentences} 句 · 自查 ${checked.length}/${checklistItems.length}`
          : `产出 ${sentences} 句 · 用时 ${formatClock(elapsed)} · 自查 ${checked.length}/${checklistItems.length}`,
      mistakes: 0,
      penalty: 0,
      sentence: text.trim(),
      meta: { type, seconds: elapsed, words, sentences, checklist: checked },
      errors: [],
    });
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm tabular-nums text-[var(--dim)]" aria-live="polite">
          {words} 词 · {sentences} 句
          {target.words > 0 && ` / 目标 ${target.words} 词`}
          {target.sentences > 0 && ` / 目标 ${target.sentences} 句`}
        </span>
        <span className="flex items-center gap-1">
          <span className="text-sm font-semibold tabular-nums" aria-label={`已用时 ${formatClock(elapsed)}`}>
            {formatClock(elapsed)}
          </span>
          <button
            type="button"
            aria-label={running ? "暂停计时" : "开始计时"}
            aria-pressed={running}
            onClick={() => setRunning((v) => !v)}
            className="flex min-h-10 min-w-10 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--accent)]"
          >
            {running ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          </button>
        </span>
      </div>
      {(target.words > 0 || target.sentences > 0) && (
        <div
          className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--fill)]"
          role="progressbar"
          aria-label="写作目标进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(targetPct)}
        >
          <div
            className="h-full rounded-full bg-[var(--green-fill)] transition-[width] duration-300"
            style={{ width: `${targetPct}%` }}
          />
        </div>
      )}
      <label htmlFor={`task-editor-${item.id}`} className="sr-only">
        {type === "writing" ? "写作产出" : type === "listening" ? "听力产出（听写/要点）" : "任务产出"}
      </label>
      <textarea
        id={`task-editor-${item.id}`}
        aria-label={type === "writing" ? "写作产出" : type === "listening" ? "听力产出" : "任务产出"}
        value={text}
        onChange={(e) => {
          dirtyRef.current = true;
          if (!running) setRunning(true);
          setText(e.target.value);
        }}
        rows={type === "writing" ? 7 : 4}
        {...FIELDS.gradeItem.sentence}
        placeholder={
          type === "writing"
            ? "Write here…"
            : type === "listening"
              ? "听到的关键词 / 听写 / 复述一句…"
              : "把产出写在这里（句子、清单、结果）…"
        }
        className="headword mt-2 w-full rounded-[16px] bg-[var(--fill)] p-3.5 text-[16px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
      />
      <Checklist
        items={checklistItems}
        checked={checked}
        onToggle={(v) => {
          dirtyRef.current = true;
          setChecked((prev) => toggleIn(prev, v));
        }}
      />
      {lastDone && (
        <details className="mt-3" open={/旧作/.test(item.title)}>
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-[var(--accent)]">
            上次产出（{lastDone.localDate} · {lastDone.words} 词）对照
          </summary>
          <p className="headword whitespace-pre-wrap rounded-[12px] bg-[var(--fill)] p-3 text-[15px] leading-relaxed">
            {lastDone.text}
          </p>
        </details>
      )}
      <button
        type="button"
        disabled={!canSubmit}
        onClick={submit}
        aria-label={type === "writing" ? "写完了，去结算" : "做完了，去结算"}
        className="mt-4 min-h-14 w-full rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)] disabled:opacity-40"
      >
        {type === "writing" ? "写完了" : "做完了"}
      </button>
      {!canSubmit && (
        <p className="mt-1.5 text-center text-[13px] text-[var(--dim)]">
          先写下产出，草稿自动保存
        </p>
      )}
    </div>
  );
}

// ---------- 判分题共用：逐题作答、即时反馈、自动下一题 ----------

interface QuizQuestion {
  prompt: string;
  promptSub?: string;
  options: string[];
  answer: string;
  explain: string;
  error: TaskError;
}

function JudgedQuiz({
  questions,
  type,
  onComplete,
}: {
  questions: QuizQuestion[];
  type: "phonics" | "confusable" | "morphology";
  onComplete: (c: TaskCompletion) => void;
}) {
  const taskKey = `task-judged-${type}-${questions[0]?.prompt ?? ""}`;
  const [index, setIndex] = usePersistedState(`${taskKey}-index`, 0);
  const [selected, setSelected] = usePersistedState<string | null>(`${taskKey}-selected`, null);
  const [wrong, setWrong] = usePersistedState<TaskError[]>(`${taskKey}-wrong`, []);
  const [correctCount, setCorrectCount] = usePersistedState(`${taskKey}-correct`, 0);
  const [startedAt] = useState(() => Date.now());
  const timerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );
  const q = questions[index];
  if (!q) return null;

  const pick = (option: string) => {
    if (selected !== null) return;
    setSelected(option);
    const ok = option === q.answer;
    const nextWrong = ok ? wrong : [...wrong, q.error];
    const nextCorrect = correctCount + (ok ? 1 : 0);
    if (!ok) setWrong(nextWrong);
    else setCorrectCount(nextCorrect);
    timerRef.current = window.setTimeout(
      () => {
        if (index + 1 < questions.length) {
          setIndex(index + 1);
          setSelected(null);
        } else {
          const total = questions.length;
          const ratio = nextCorrect / total;
          onComplete({
            detail: `${type === "phonics" ? "拼读判型" : type === "morphology" ? "词根词缀" : "易混辨析"} ${nextCorrect}/${total} 对`,
            mistakes: nextWrong.length,
            penalty: ratio === 1 ? 0.1 : ratio >= 0.5 ? 0.5 : 1.5,
            suggestedGrade: ratio === 1 ? "good" : ratio >= 0.5 ? "hard" : "again",
            meta: {
              type,
              seconds: Math.round((Date.now() - startedAt) / 1000),
              words: 0,
              sentences: 0,
              checklist: [],
            },
            errors: nextWrong,
          });
        }
      },
      ok ? 900 : 2200,
    );
  };

  return (
    <div>
      <p className="text-[13px] tabular-nums text-[var(--dim)]">
        第 {index + 1}/{questions.length} 题
      </p>
      <p className="headword mt-1 text-[22px] font-bold leading-snug">{q.prompt}</p>
      {q.promptSub && <p className="mt-0.5 text-sm text-[var(--dim)]">{q.promptSub}</p>}
      <div className="mt-3 grid gap-2" role="group" aria-label="选项">
        {q.options.map((option) => {
          const isAnswer = option === q.answer;
          const isPicked = option === selected;
          const cls =
            selected === null
              ? "bg-[var(--fill)]"
              : isAnswer
                ? "bg-[var(--green-soft)] text-[var(--green)]"
                : isPicked
                  ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                  : "bg-[var(--fill)] opacity-60";
          return (
            <button
              key={option}
              type="button"
              disabled={selected !== null}
              aria-label={`选项 ${option}`}
              onClick={() => pick(option)}
              className={`flex min-h-12 items-center justify-between gap-2 rounded-[14px] px-4 py-2.5 text-left text-[16px] font-medium ${cls}`}
            >
              <span className="headword">{option}</span>
              {selected !== null && isAnswer && <Check size={18} aria-hidden="true" />}
              {selected !== null && isPicked && !isAnswer && <X size={18} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {selected !== null && (
        <p
          role="status"
          className={`mt-3 rounded-[12px] px-3 py-2 text-sm leading-relaxed ${selected === q.answer ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"}`}
        >
          {selected === q.answer ? "对了。" : `不对，答案是 ${q.answer}。`}
          {q.explain}
        </p>
      )}
    </div>
  );
}

// ---------- 拼读解码：判型 / 切分 / 不发音 / 重音 / ough ----------

const SYLLABLE_TYPES = [
  "闭音节短元音",
  "开音节长元音",
  "magic e",
  "元音组合",
  "r 控制音节",
  "辅音 + le",
] as const;
type SyllableType = (typeof SYLLABLE_TYPES)[number];

const PHONICS_RULE_CODE: Record<SyllableType, string> = {
  "闭音节短元音": "PH-CVC",
  "开音节长元音": "PH-OPEN",
  "magic e": "PH-MAGIC-E",
  "元音组合": "PH-VOWEL-TEAM",
  "r 控制音节": "PH-R",
  "辅音 + le": "PH-LE",
};

interface PhonicsWord {
  word: string;
  type: SyllableType;
  explain: string;
}

const PHONICS_BANK: PhonicsWord[] = [
  { word: "zab", type: "闭音节短元音", explain: "a 后跟辅音结尾，读短音 /æ/" },
  { word: "mip", type: "闭音节短元音", explain: "i 后跟辅音结尾，读短音 /ɪ/" },
  { word: "nust", type: "闭音节短元音", explain: "u 后跟辅音结尾，读短音 /ʌ/" },
  { word: "fep", type: "闭音节短元音", explain: "e 后跟辅音结尾，读短音 /e/" },
  { word: "tob", type: "闭音节短元音", explain: "o 后跟辅音结尾，读短音 /ɑː/" },
  { word: "dax", type: "闭音节短元音", explain: "a 后跟辅音结尾，读短音 /æ/" },
  { word: "pel", type: "闭音节短元音", explain: "e 后跟辅音结尾，读短音 /e/" },
  { word: "rin", type: "闭音节短元音", explain: "i 后跟辅音结尾，读短音 /ɪ/" },
  { word: "me", type: "开音节长元音", explain: "元音结尾，读字母音 /iː/" },
  { word: "go", type: "开音节长元音", explain: "元音结尾，读字母音 /oʊ/" },
  { word: "hi", type: "开音节长元音", explain: "元音结尾，读字母音 /aɪ/" },
  { word: "no", type: "开音节长元音", explain: "元音结尾，读字母音 /noʊ/" },
  { word: "we", type: "开音节长元音", explain: "元音结尾，读字母音 /wiː/" },
  { word: "zake", type: "magic e", explain: "a_e 中 a 读字母音 /eɪ/，e 不发音" },
  { word: "mipe", type: "magic e", explain: "i_e 中 i 读字母音 /aɪ/，e 不发音" },
  { word: "nute", type: "magic e", explain: "u_e 中 u 读字母音 /juː/，e 不发音" },
  { word: "cake", type: "magic e", explain: "a_e 中 a 读 /eɪ/，e 不发音" },
  { word: "bike", type: "magic e", explain: "i_e 中 i 读 /aɪ/，e 不发音" },
  { word: "home", type: "magic e", explain: "o_e 中 o 读 /oʊ/，e 不发音" },
  { word: "note", type: "magic e", explain: "o_e 中 o 读 /oʊ/，e 不发音" },
  { word: "taib", type: "元音组合", explain: "ai 读 /eɪ/" },
  { word: "soat", type: "元音组合", explain: "oa 读 /oʊ/" },
  { word: "foin", type: "元音组合", explain: "oi 读 /ɔɪ/" },
  { word: "rain", type: "元音组合", explain: "ai 读 /eɪ/" },
  { word: "day", type: "元音组合", explain: "ay 在词尾读 /eɪ/" },
  { word: "sea", type: "元音组合", explain: "ea 读 /iː/" },
  { word: "boat", type: "元音组合", explain: "oa 读 /oʊ/" },
  { word: "boy", type: "元音组合", explain: "oy 在词尾读 /ɔɪ/" },
  { word: "out", type: "元音组合", explain: "ou 读 /aʊ/" },
  { word: "law", type: "元音组合", explain: "aw 读 /ɔː/" },
  { word: "car", type: "r 控制音节", explain: "ar 读 /ɑːr/" },
  { word: "her", type: "r 控制音节", explain: "er 重读读 /ɝː/" },
  { word: "bird", type: "r 控制音节", explain: "ir 读 /ɝː/" },
  { word: "turn", type: "r 控制音节", explain: "ur 读 /ɝː/" },
  { word: "for", type: "r 控制音节", explain: "or 读 /ɔːr/" },
  { word: "far", type: "r 控制音节", explain: "ar 读 /ɑːr/" },
  { word: "table", type: "辅音 + le", explain: "-ble 自成音节 /bəl/" },
  { word: "apple", type: "辅音 + le", explain: "-ple 自成音节 /pəl/" },
  { word: "little", type: "辅音 + le", explain: "-tle 自成音节 /təl/" },
  { word: "bottle", type: "辅音 + le", explain: "-tle 自成音节 /təl/" },
  { word: "uncle", type: "辅音 + le", explain: "-cle 自成音节 /kəl/" },
  { word: "simple", type: "辅音 + le", explain: "-ple 自成音节 /pəl/" },
];

PHONICS_BANK.push(
  { word: "keb", type: "闭音节短元音", explain: "e 后跟辅音结尾，读短音 /e/" },
  { word: "wug", type: "闭音节短元音", explain: "u 后跟辅音结尾，读短音 /ʌ/" },
  { word: "jist", type: "闭音节短元音", explain: "i 后跟辅音结尾，读短音 /ɪ/" },
  { word: "hap", type: "闭音节短元音", explain: "a 后跟辅音结尾，读短音 /æ/" },
  { word: "sot", type: "闭音节短元音", explain: "o 后跟辅音结尾，读短音 /ɑː/" },
  { word: "be", type: "开音节长元音", explain: "元音结尾，读字母音 /biː/" },
  { word: "so", type: "开音节长元音", explain: "元音结尾，读字母音 /soʊ/" },
  { word: "my", type: "开音节长元音", explain: "y 结尾读 /aɪ/" },
  { word: "fly", type: "开音节长元音", explain: "y 结尾读 /aɪ/" },
  { word: "plate", type: "magic e", explain: "a_e 中 a 读 /eɪ/，e 不发音" },
  { word: "smile", type: "magic e", explain: "i_e 中 i 读 /aɪ/，e 不发音" },
  { word: "cube", type: "magic e", explain: "u_e 中 u 读 /juː/，e 不发音" },
  { word: "these", type: "magic e", explain: "e_e 中 e 读 /iː/，尾 e 不发音" },
  { word: "phone", type: "magic e", explain: "o_e 中 o 读 /oʊ/，e 不发音" },
  { word: "train", type: "元音组合", explain: "ai 读 /eɪ/" },
  { word: "stay", type: "元音组合", explain: "ay 在词尾读 /eɪ/" },
  { word: "team", type: "元音组合", explain: "ea 读 /iː/" },
  { word: "road", type: "元音组合", explain: "oa 读 /oʊ/" },
  { word: "coin", type: "元音组合", explain: "oi 读 /ɔɪ/" },
  { word: "house", type: "元音组合", explain: "ou 读 /aʊ/" },
  { word: "draw", type: "元音组合", explain: "aw 读 /ɔː/" },
  { word: "park", type: "r 控制音节", explain: "ar 读 /ɑːr/" },
  { word: "first", type: "r 控制音节", explain: "ir 读 /ɝː/" },
  { word: "nurse", type: "r 控制音节", explain: "ur 读 /ɝː/" },
  { word: "short", type: "r 控制音节", explain: "or 读 /ɔːr/" },
  { word: "term", type: "r 控制音节", explain: "er 重读读 /ɝː/" },
  { word: "middle", type: "辅音 + le", explain: "-dle 自成音节 /dəl/" },
  { word: "people", type: "辅音 + le", explain: "-ple 自成音节 /pəl/" },
  { word: "candle", type: "辅音 + le", explain: "-dle 自成音节 /dəl/" },
  { word: "puzzle", type: "辅音 + le", explain: "-zle 自成音节 /zəl/" },
);

const SILENT_BANK: { word: string; silent: string; explain: string }[] = [
  { word: "know", silent: "k", explain: "kn- 中 k 不发音，读 /noʊ/" },
  { word: "write", silent: "w", explain: "wr- 中 w 不发音" },
  { word: "climb", silent: "b", explain: "mb 结尾 b 不发音" },
  { word: "listen", silent: "t", explain: "sten 中 t 不发音，读 /ˈlɪsn/" },
  { word: "hour", silent: "h", explain: "hour 中 h 不发音" },
  { word: "island", silent: "s", explain: "island 中 s 不发音" },
  { word: "answer", silent: "w", explain: "answer 中 w 不发音" },
  { word: "castle", silent: "t", explain: "stle 中 t 不发音" },
  { word: "knee", silent: "k", explain: "kn- 中 k 不发音" },
  { word: "comb", silent: "b", explain: "mb 结尾 b 不发音" },
  { word: "honest", silent: "h", explain: "honest 中 h 不发音" },
  { word: "half", silent: "l", explain: "half 中 l 不发音，读 /hæf/" },
];

SILENT_BANK.push(
  { word: "knife", silent: "k", explain: "kn- 中 k 不发音" },
  { word: "wrong", silent: "w", explain: "wr- 中 w 不发音" },
  { word: "lamb", silent: "b", explain: "mb 结尾 b 不发音" },
  { word: "whistle", silent: "t", explain: "stle 中 t 不发音" },
  { word: "honour", silent: "h", explain: "honour 中 h 不发音" },
  { word: "debt", silent: "b", explain: "debt 中 b 不发音，读 /det/" },
  { word: "doubt", silent: "b", explain: "doubt 中 b 不发音" },
  { word: "calm", silent: "l", explain: "calm 中 l 不发音，读 /kɑːm/" },
  { word: "walk", silent: "l", explain: "walk 中 l 不发音" },
  { word: "receipt", silent: "p", explain: "receipt 中 p 不发音" },
  { word: "design", silent: "g", explain: "design 中 g 不发音" },
  { word: "foreign", silent: "g", explain: "foreign 中 g 不发音" },
);

const STRESS_BANK: { word: string; syllables: string; stress: number }[] = [
  { word: "education", syllables: "e-du-ca-tion", stress: 3 },
  { word: "photography", syllables: "pho-tog-ra-phy", stress: 2 },
  { word: "important", syllables: "im-por-tant", stress: 2 },
  { word: "activity", syllables: "ac-tiv-i-ty", stress: 2 },
  { word: "economic", syllables: "e-co-nom-ic", stress: 3 },
  { word: "station", syllables: "sta-tion", stress: 1 },
  { word: "decision", syllables: "de-ci-sion", stress: 2 },
  { word: "engineer", syllables: "en-gi-neer", stress: 3 },
  { word: "university", syllables: "u-ni-ver-si-ty", stress: 3 },
  { word: "political", syllables: "po-lit-i-cal", stress: 2 },
];

STRESS_BANK.push(
  { word: "banana", syllables: "ba-na-na", stress: 2 },
  { word: "computer", syllables: "com-pu-ter", stress: 2 },
  { word: "holiday", syllables: "ho-li-day", stress: 1 },
  { word: "tomorrow", syllables: "to-mor-row", stress: 2 },
  { word: "beautiful", syllables: "beau-ti-ful", stress: 1 },
  { word: "environment", syllables: "en-vi-ron-ment", stress: 2 },
  { word: "information", syllables: "in-for-ma-tion", stress: 3 },
  { word: "development", syllables: "de-vel-op-ment", stress: 2 },
  { word: "available", syllables: "a-vail-a-ble", stress: 2 },
  { word: "experience", syllables: "ex-pe-ri-ence", stress: 2 },
);

const OUGH_BANK: { word: string; ipa: string }[] = [
  { word: "though", ipa: "/ðoʊ/" },
  { word: "through", ipa: "/θruː/" },
  { word: "thought", ipa: "/θɔːt/" },
  { word: "tough", ipa: "/tʌf/" },
  { word: "cough", ipa: "/kɔːf/" },
  { word: "enough", ipa: "/ɪˈnʌf/" },
  { word: "rough", ipa: "/rʌf/" },
  { word: "bought", ipa: "/bɔːt/" },
];

OUGH_BANK.push(
  { word: "brought", ipa: "/brɔːt/" },
  { word: "fought", ipa: "/fɔːt/" },
  { word: "sought", ipa: "/sɔːt/" },
  { word: "thorough", ipa: "/ˈθɜːroʊ/" },
  { word: "borough", ipa: "/ˈbɜːroʊ/" },
  { word: "plough", ipa: "/plaʊ/" },
  { word: "dough", ipa: "/doʊ/" },
  { word: "hiccough", ipa: "/ˈhɪkʌp/" },
);

export interface PhonicsSeedWord {
  word: string;
  meaningsZh: string;
  syllableType: string;
  syllables: string;
}

function phonicsQuestions(
  item: FiveStepItem,
  seed: string,
  realWords: PhonicsSeedWord[] = [],
): QuizQuestion[] {
  const title = item.title;
  if (/不发音/.test(title)) {
    return seededPick(SILENT_BANK, seed, 5).map((e) => {
      const letters = [...new Set(e.word.split(""))].filter((l) => l !== e.silent);
      const options = seededPick([e.silent, ...seededPick(letters, `${seed}:${e.word}`, 3)], `${seed}:opt:${e.word}`, 4);
      return {
        prompt: e.word,
        promptSub: "哪个字母不发音？",
        options,
        answer: e.silent,
        explain: e.explain,
        error: {
          errorType: "phonics" as const,
          wrongText: `${e.word} 不发音字母判错（PH-SILENT）`,
          correctText: `${e.word} · ${e.explain}`,
        },
      };
    });
  }
  if (/重音/.test(title)) {
    return seededPick(STRESS_BANK, seed, 5).map((e) => ({
      prompt: e.word,
      promptSub: "重音在第几个音节？",
      options: ["第 1 音节", "第 2 音节", "第 3 音节", "第 4 音节"],
      answer: `第 ${e.stress} 音节`,
      explain: `${e.syllables}，重音在第 ${e.stress} 音节`,
      error: {
        errorType: "phonics" as const,
        wrongText: `${e.word} 重音位置判错（PH-STRESS）`,
        correctText: `${e.syllables} · 重音第 ${e.stress} 音节`,
      },
    }));
  }
  if (/ough/.test(title)) {
    return seededPick(OUGH_BANK, seed, 5).map((e) => {
      const others = seededPick(OUGH_BANK.filter((o) => o.ipa !== e.ipa), `${seed}:${e.word}`, 3).map((o) => o.ipa);
      return {
        prompt: e.word,
        promptSub: "ough 在这个词里读什么？",
        options: seededPick([e.ipa, ...others], `${seed}:opt:${e.word}`, 4),
        answer: e.ipa,
        explain: `${e.word} 读 ${e.ipa}，ough 逐词整记`,
        error: {
          errorType: "phonics" as const,
          wrongText: `${e.word} 的 ough 读音判错（PH-OUGH）`,
          correctText: `${e.word} · ${e.ipa}`,
        },
      };
    });
  }
  // 判型：优先用条目例句里的伪词/例词，认不出的从题库补同类。
  const exampleWords = (item.exampleEn.match(/[a-z]+/g) ?? []).filter((w) =>
    PHONICS_BANK.some((b) => b.word === w),
  );
  const fromExample = exampleWords
    .map((w) => PHONICS_BANK.find((b) => b.word === w))
    .filter((b): b is PhonicsWord => Boolean(b));
  const focusType: SyllableType | null = /闭音节/.test(title)
    ? "闭音节短元音"
    : /magic e/.test(title)
      ? "magic e"
      : /元音组合/.test(title)
        ? "元音组合"
        : /开音节/.test(title)
          ? "开音节长元音"
          : null;
  const pool = focusType
    ? [
        ...seededPick(PHONICS_BANK.filter((b) => b.type === focusType), seed, 3),
        ...seededPick(PHONICS_BANK.filter((b) => b.type !== focusType), `${seed}:mix`, 2),
      ]
    : seededPick(PHONICS_BANK, seed, 5);
  // 生词本真词优先（至多 3 个，专注类型排前），不足用题库补齐。
  const real: PhonicsWord[] = realWords
    .filter((w) => (SYLLABLE_TYPES as readonly string[]).includes(w.syllableType))
    .sort((a, b) =>
      focusType
        ? Number(b.syllableType === focusType) - Number(a.syllableType === focusType)
        : 0,
    )
    .slice(0, 3)
    .map((w) => ({
      word: w.word,
      type: w.syllableType as SyllableType,
      explain: `生词本真词 · ${w.syllables}${w.meaningsZh ? ` · ${w.meaningsZh}` : ""}`,
    }));
  const chosen = [...real, ...fromExample, ...pool]
    .filter((b, i, arr) => arr.findIndex((x) => x.word === b.word) === i)
    .slice(0, 5);
  return seededPick(chosen, `${seed}:order`, chosen.length).map((e) => {
    const others = seededPick(
      SYLLABLE_TYPES.filter((t) => t !== e.type),
      `${seed}:${e.word}`,
      3,
    );
    return {
      prompt: e.word,
      promptSub: "属于哪类音节？先判型再出声读",
      options: seededPick([e.type, ...others], `${seed}:opt:${e.word}`, 4),
      answer: e.type,
      explain: `${e.word} 是${e.type}：${e.explain}`,
      error: {
        errorType: "phonics" as const,
        wrongText: `${e.word} 误判音节类型（${PHONICS_RULE_CODE[e.type]} ${e.type}）`,
        correctText: `${e.word} · ${e.type}，${e.explain}`,
      },
    };
  });
}

const CUT_BANK: { word: string; cuts: number[]; display: string }[] = [
  { word: "computer", cuts: [3, 5], display: "com-pu-ter" },
  { word: "important", cuts: [2, 5], display: "im-por-tant" },
  { word: "education", cuts: [1, 3, 5], display: "e-du-ca-tion" },
  { word: "photography", cuts: [3, 6, 8], display: "pho-tog-ra-phy" },
  { word: "wonderful", cuts: [3, 6], display: "won-der-ful" },
  { word: "family", cuts: [3, 4], display: "fam-i-ly" },
  { word: "business", cuts: [4], display: "busi-ness" },
  { word: "Wednesday", cuts: [4], display: "Wednes-day" },
];

CUT_BANK.push(
  { word: "beautiful", cuts: [4, 6], display: "beau-ti-ful" },
  { word: "holiday", cuts: [2, 4], display: "ho-li-day" },
  { word: "tomorrow", cuts: [2, 5], display: "to-mor-row" },
  { word: "banana", cuts: [2, 4], display: "ba-na-na" },
  { word: "available", cuts: [1, 5, 6], display: "a-vail-a-ble" },
  { word: "environment", cuts: [2, 4, 7], display: "en-vi-ron-ment" },
  { word: "information", cuts: [2, 5, 7], display: "in-for-ma-tion" },
  { word: "development", cuts: [2, 5, 7], display: "de-vel-op-ment" },
);

function CutPractice({
  seed,
  realWords = [],
  onComplete,
}: {
  item: FiveStepItem;
  seed: string;
  realWords?: PhonicsSeedWord[];
  onComplete: (c: TaskCompletion) => void;
}) {
  const words = useMemo(() => {
    const real = realWords
      .map((w) => {
        const parts = w.syllables.split("-").filter(Boolean);
        if (parts.length < 2 || parts.join("") !== w.word) return null;
        const cuts: number[] = [];
        let acc = 0;
        for (const part of parts.slice(0, -1)) {
          acc += part.length;
          cuts.push(acc);
        }
        return { word: w.word, cuts, display: w.syllables };
      })
      .filter((x): x is { word: string; cuts: number[]; display: string } => Boolean(x))
      .slice(0, 2);
    const fill = seededPick(
      CUT_BANK.filter((b) => !real.some((r) => r.word === b.word)),
      seed,
      3 - real.length,
    );
    return seededPick([...real, ...fill], `${seed}:order`, 3);
  }, [seed, realWords]);
  const [index, setIndex] = usePersistedState(`task-cut-${seed}-index`, 0);
  const [cuts, setCuts] = usePersistedState<number[]>(`task-cut-${seed}-cuts`, []);
  const [phase, setPhase] = usePersistedState<"answering" | "feedback">(`task-cut-${seed}-phase`, "answering");
  const [wrong, setWrong] = usePersistedState<TaskError[]>(`task-cut-${seed}-wrong`, []);
  const [correctCount, setCorrectCount] = usePersistedState(`task-cut-${seed}-correct`, 0);
  const [startedAt] = useState(() => Date.now());
  const current = words[index];
  if (!current) return null;
  const isCorrect =
    cuts.length === current.cuts.length &&
    current.cuts.every((c) => cuts.includes(c));

  const check = () => {
    setPhase("feedback");
    if (isCorrect) setCorrectCount((v) => v + 1);
    else {
      setWrong((prev) => [
        ...prev,
        {
          errorType: "phonics",
          wrongText: `${current.word} 切分错误（PH-CUT）`,
          correctText: `${current.display} · 先找元音组再按辅音切分`,
        },
      ]);
    }
  };

  const next = () => {
    if (index + 1 < words.length) {
      setIndex(index + 1);
      setCuts([]);
      setPhase("answering");
      return;
    }
    const total = words.length;
    const ratio = correctCount / total;
    onComplete({
      detail: `切分 ${correctCount}/${total} 对`,
      mistakes: wrong.length,
      penalty: ratio === 1 ? 0.1 : ratio >= 0.5 ? 0.5 : 1.5,
      suggestedGrade: ratio === 1 ? "good" : ratio >= 0.5 ? "hard" : "again",
      meta: {
        type: "phonics",
        seconds: Math.round((Date.now() - startedAt) / 1000),
        words: 0,
        sentences: 0,
        checklist: [],
      },
      errors: wrong,
    });
  };

  return (
    <div>
      <p className="text-[13px] tabular-nums text-[var(--dim)]">
        第 {index + 1}/{words.length} 词 · 点字母之间切分
      </p>
      <div
        className="mt-3 flex flex-wrap items-center"
        role="group"
        aria-label={`切分 ${current.word}，点字母之间放切分线`}
      >
        {current.word.split("").map((letter, i) => (
          <span key={i} className="flex items-center">
            <span className="headword text-[34px] font-bold leading-none">{letter}</span>
            {i < current.word.length - 1 && (
              <button
                type="button"
                disabled={phase === "feedback"}
                aria-pressed={cuts.includes(i + 1)}
                aria-label={`在 ${current.word.slice(0, i + 1)} 后${cuts.includes(i + 1) ? "取消切分" : "切分"}`}
                onClick={() => setCuts((prev) => toggleIn(prev.map(String), String(i + 1)).map(Number))}
                className="flex min-h-12 min-w-6 items-center justify-center"
              >
                <span
                  aria-hidden="true"
                  className={`block h-8 w-[3px] rounded-full ${cuts.includes(i + 1) ? "bg-[var(--accent)]" : "bg-[var(--fill-strong)]"}`}
                />
              </button>
            )}
          </span>
        ))}
      </div>
      {phase === "feedback" && (
        <p
          role="status"
          className={`mt-3 rounded-[12px] px-3 py-2 text-sm ${isCorrect ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"}`}
        >
          {isCorrect ? "切对了。" : "切分不对。"}
          <span className="headword font-semibold">{current.display}</span>
        </p>
      )}
      <button
        type="button"
        onClick={phase === "answering" ? check : next}
        aria-label={phase === "answering" ? "检查切分" : index + 1 < words.length ? "下一词" : "完成切分练习"}
        className="mt-4 min-h-14 w-full rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
      >
        {phase === "answering" ? "检查" : index + 1 < words.length ? "下一词" : "完成"}
      </button>
    </div>
  );
}

// ---------- 易混辨析：语境句选词 ----------

interface ConfusableGroup {
  options: string[];
  explain: string;
  questions: { sentence: string; answer: string }[];
}

const CONFUSABLE_BANK: Record<string, ConfusableGroup> = {
  "affect 与 effect": {
    options: ["affect", "effect"],
    explain: "affect 动词「影响」，effect 名词「效果」",
    questions: [
      { sentence: "Noise can ___ your sleep.", answer: "affect" },
      { sentence: "The ___ was clear.", answer: "effect" },
    ],
  },
  "borrow 与 lend": {
    options: ["borrow", "lend"],
    explain: "borrow 借入（from），lend 借出（to）",
    questions: [
      { sentence: "Can I ___ your pen?", answer: "borrow" },
      { sentence: "Please ___ me your pen.", answer: "lend" },
    ],
  },
  "say 与 tell": {
    options: ["say", "tell"],
    explain: "say 说内容，tell 告诉某人（tell + 人）",
    questions: [
      { sentence: "Please ___ it again.", answer: "say" },
      { sentence: "Please ___ me the truth.", answer: "tell" },
    ],
  },
  "hear 与 listen to": {
    options: ["hear", "listen to"],
    explain: "hear 听见（结果），listen to 听（动作）",
    questions: [
      { sentence: "I can ___ a noise outside.", answer: "hear" },
      { sentence: "Please ___ the teacher.", answer: "listen to" },
    ],
  },
  "look / see / watch": {
    options: ["look", "see", "watch"],
    explain: "look 看向，see 看见，watch 观看动态",
    questions: [
      { sentence: "___ at the board, please.", answer: "look" },
      { sentence: "I can ___ a bird in the tree.", answer: "see" },
      { sentence: "We ___ TV at night.", answer: "watch" },
    ],
  },
  "bring 与 take": {
    options: ["bring", "take"],
    explain: "bring 带来（向说话人），take 带走",
    questions: [
      { sentence: "___ me the book, please.", answer: "bring" },
      { sentence: "___ it home with you.", answer: "take" },
    ],
  },
  "come 与 go": {
    options: ["come", "go"],
    explain: "come 来（向说话人），go 去（离开）",
    questions: [
      { sentence: "___ here, please.", answer: "come" },
      { sentence: "___ there and wait for me.", answer: "go" },
    ],
  },
  "job 与 work": {
    options: ["job", "work"],
    explain: "job 可数的工作岗位，work 不可数的工作/劳动",
    questions: [
      { sentence: "She has a new ___.", answer: "job" },
      { sentence: "I have much ___ today.", answer: "work" },
    ],
  },
  "house 与 home": {
    options: ["house", "home"],
    explain: "house 房子建筑，home 家（归属感，go home 不加介词）",
    questions: [
      { sentence: "They bought a big ___.", answer: "house" },
      { sentence: "I am going ___ now.", answer: "home" },
    ],
  },
  "travel 与 trip": {
    options: ["travel", "trip"],
    explain: "travel 泛指旅行（动词/不可数），trip 一次行程（可数）",
    questions: [
      { sentence: "___ makes me happy.", answer: "travel" },
      { sentence: "We took a ___ to Beijing.", answer: "trip" },
    ],
  },
  "price 与 cost": {
    options: ["price", "cost"],
    explain: "price 价格（名词），cost 花费（动词）",
    questions: [
      { sentence: "The ___ is too high.", answer: "price" },
      { sentence: "How much does it ___?", answer: "cost" },
    ],
  },
  "win 与 beat": {
    options: ["win", "beat"],
    explain: "win 赢比赛/奖，beat 打败对手",
    questions: [
      { sentence: "I want to ___ the game.", answer: "win" },
      { sentence: "We can ___ their team.", answer: "beat" },
    ],
  },
  "remember 与 remind": {
    options: ["remember", "remind"],
    explain: "remember 自己记得，remind 提醒别人",
    questions: [
      { sentence: "I ___ his name.", answer: "remember" },
      { sentence: "Please ___ me tomorrow.", answer: "remind" },
    ],
  },
  "learn 与 study": {
    options: ["learn", "study"],
    explain: "learn 学会（结果），study 学习（过程）",
    questions: [
      { sentence: "___ hard and you will pass.", answer: "study" },
      { sentence: "You can ___ a lot from mistakes.", answer: "learn" },
    ],
  },
  "speak 与 talk": {
    options: ["speak", "talk"],
    explain: "speak 说语言/正式发言，talk 交谈",
    questions: [
      { sentence: "She can ___ English well.", answer: "speak" },
      { sentence: "Let's ___ about it.", answer: "talk" },
    ],
  },
  "beside 与 besides": {
    options: ["beside", "besides"],
    explain: "beside 在旁边，besides 此外",
    questions: [
      { sentence: "Sit ___ me.", answer: "beside" },
      { sentence: "___, it is late.", answer: "besides" },
    ],
  },
  "later 与 latter": {
    options: ["later", "latter"],
    explain: "later 后来/稍后，latter 后者",
    questions: [
      { sentence: "See you ___.", answer: "later" },
      { sentence: "The ___ is better.", answer: "latter" },
    ],
  },
  "economic 与 economical": {
    options: ["economic", "economical"],
    explain: "economic 经济的（领域），economical 节省的",
    questions: [
      { sentence: "___ growth is fast.", answer: "economic" },
      { sentence: "An ___ car saves money.", answer: "economical" },
    ],
  },
  "historic 与 historical": {
    options: ["historic", "historical"],
    explain: "historic 有历史意义的，historical 历史上的/历史题材的",
    questions: [
      { sentence: "It was a ___ day.", answer: "historic" },
      { sentence: "I read a ___ novel.", answer: "historical" },
    ],
  },
  "arrive / reach / get to": {
    options: ["at", "to", "（不加介词）"],
    explain: "arrive in/at + 地点，reach 直接跟地点，get to + 地点",
    questions: [
      { sentence: "We arrived ___ school at eight.", answer: "at" },
      { sentence: "We reached ___ school at eight.", answer: "（不加介词）" },
    ],
  },
  "cost、spend 与 take": {
    options: ["cost", "spend", "take"],
    explain: "物 cost 钱，人 spend 钱/时间，事 take 时间",
    questions: [
      { sentence: "How much does the book ___?", answer: "cost" },
      { sentence: "I ___ too much money on clothes.", answer: "spend" },
      { sentence: "It will ___ two hours.", answer: "take" },
    ],
  },
};

const CONFUSABLE_EXTRA: Record<string, { sentence: string; answer: string }[]> = {
  "affect 与 effect": [
    { sentence: "The weather will ___ our plan.", answer: "affect" },
    { sentence: "The medicine had no ___.", answer: "effect" },
  ],
  "borrow 与 lend": [
    { sentence: "I want to ___ a book from the library.", answer: "borrow" },
    { sentence: "Can you ___ me ten yuan?", answer: "lend" },
  ],
  "say 与 tell": [
    { sentence: "Please ___ hello to her for me.", answer: "say" },
    { sentence: "___ me your name, please.", answer: "tell" },
  ],
  "hear 与 listen to": [
    { sentence: "Did you ___ that sound?", answer: "hear" },
    { sentence: "I ___ music every evening.", answer: "listen to" },
  ],
  "look / see / watch": [
    { sentence: "___ out! A car is coming.", answer: "look" },
    { sentence: "We ___ a film last night.", answer: "watch" },
  ],
  "bring 与 take": [
    { sentence: "Please ___ your homework tomorrow.", answer: "bring" },
    { sentence: "___ the umbrella with you.", answer: "take" },
  ],
  "come 与 go": [
    { sentence: "___ to my house on Sunday.", answer: "come" },
    { sentence: "I must ___ home now.", answer: "go" },
  ],
  "job 与 work": [
    { sentence: "Finding a ___ is not easy.", answer: "job" },
    { sentence: "___ hard and be patient.", answer: "work" },
  ],
  "house 与 home": [
    { sentence: "The ___ has three bedrooms.", answer: "house" },
    { sentence: "Home is where the heart is; let's go ___.", answer: "home" },
  ],
  "travel 与 trip": [
    { sentence: "We ___ by train every year.", answer: "travel" },
    { sentence: "It was a short ___ to the sea.", answer: "trip" },
  ],
  "price 与 cost": [
    { sentence: "What is the ___ of this coat?", answer: "price" },
    { sentence: "How much did it ___ you?", answer: "cost" },
  ],
  "win 与 beat": [
    { sentence: "Who will ___ the prize?", answer: "win" },
    { sentence: "Nobody can ___ him at chess.", answer: "beat" },
  ],
  "remember 与 remind": [
    { sentence: "I still ___ that day.", answer: "remember" },
    { sentence: "Please ___ me to call him.", answer: "remind" },
  ],
  "learn 与 study": [
    { sentence: "Children ___ fast.", answer: "learn" },
    { sentence: "I ___ English every morning.", answer: "study" },
  ],
  "speak 与 talk": [
    { sentence: "Please ___ more slowly.", answer: "speak" },
    { sentence: "They ___ for hours.", answer: "talk" },
  ],
  "beside 与 besides": [
    { sentence: "The bank is ___ the post office.", answer: "beside" },
    { sentence: "___ English, she speaks French.", answer: "besides" },
  ],
  "later 与 latter": [
    { sentence: "Two days ___, he came back.", answer: "later" },
    { sentence: "Tea or coffee? I prefer the ___.", answer: "latter" },
  ],
  "economic 与 economical": [
    { sentence: "___ problems worry many people.", answer: "economic" },
    { sentence: "It is ___ to cook at home.", answer: "economical" },
  ],
  "historic 与 historical": [
    { sentence: "The signing was a ___ moment.", answer: "historic" },
    { sentence: "We visited a ___ museum.", answer: "historical" },
  ],
  "arrive / reach / get to": [
    { sentence: "We reached ___ Beijing at noon.", answer: "（不加介词）" },
    { sentence: "How can I get ___ the station?", answer: "to" },
  ],
  "cost、spend 与 take": [
    { sentence: "The repair will ___ 500 yuan.", answer: "cost" },
    { sentence: "It will ___ an hour to finish.", answer: "take" },
  ],
};

function confusableQuestions(item: FiveStepItem, seed: string): QuizQuestion[] {
  const title = item.title.trim();
  const group = CONFUSABLE_BANK[title];
  if (!group) return [];
  const all = [...group.questions, ...(CONFUSABLE_EXTRA[title] ?? [])];
  return seededPick(all, seed, Math.min(4, all.length)).map((q) => ({
    prompt: q.sentence,
    promptSub: "选词填空",
    options: seededPick(group.options, `${seed}:${q.sentence}`, group.options.length),
    answer: q.answer,
    explain: group.explain,
    error: {
      errorType: "confusable" as const,
      wrongText: q.sentence,
      correctText: `${q.sentence.replace("___", q.answer)} · ${group.explain}`,
    },
  }));
}

// ---------- 长句拆解：点选主语 / 谓语 / 宾语表语 ----------

interface LongSentence {
  tokens: string[];
  subject: number[];
  verb: number[];
  object: number[];
  translation: string;
}

const LONG_BANK: LongSentence[] = [
  {
    tokens: ["The", "teacher", "who", "helped", "me", "yesterday", "gave", "us", "a", "difficult", "question."],
    subject: [0, 1],
    verb: [6],
    object: [8, 9, 10],
    translation: "昨天帮我的老师给了我们一道难题。",
  },
  {
    tokens: ["Learning", "English", "every", "day", "makes", "me", "more", "confident."],
    subject: [0, 1, 2, 3],
    verb: [4],
    object: [5],
    translation: "每天学英语让我更自信。",
  },
  {
    tokens: ["The", "book", "that", "I", "bought", "last", "week", "is", "very", "interesting."],
    subject: [0, 1],
    verb: [7],
    object: [8, 9],
    translation: "我上周买的那本书很有趣。",
  },
  {
    tokens: ["Because", "it", "rained", "heavily,", "we", "watched", "a", "film", "at", "home."],
    subject: [4],
    verb: [5],
    object: [6, 7],
    translation: "因为下大雨，我们在家看了一部电影。",
  },
  {
    tokens: ["My", "brother,", "who", "lives", "in", "Beijing,", "visits", "us", "every", "summer."],
    subject: [0, 1],
    verb: [6],
    object: [7],
    translation: "我住在北京的哥哥每年夏天来看我们。",
  },
  {
    tokens: ["The", "problem", "that", "we", "discussed", "yesterday", "needs", "a", "quick", "answer."],
    subject: [0, 1],
    verb: [6],
    object: [7, 8, 9],
    translation: "我们昨天讨论的问题需要一个快速答复。",
  },
  {
    tokens: ["Reading", "good", "books", "can", "open", "a", "new", "world", "for", "you."],
    subject: [0, 1, 2],
    verb: [3, 4],
    object: [5, 6, 7],
    translation: "读好书能为你打开一个新世界。",
  },
];

const LONG_ROLES = [
  { key: "subject", label: "主语" },
  { key: "verb", label: "谓语" },
  { key: "object", label: "宾语/表语" },
] as const;

function LongSentencePractice({
  seed,
  onComplete,
}: {
  seed: string;
  onComplete: (c: TaskCompletion) => void;
}) {
  const sentences = useMemo(
    () => seededPick(LONG_BANK, seed, 2),
    [seed],
  );
  const [sIndex, setSIndex] = usePersistedState(`task-long-${seed}-sindex`, 0);
  const [roleIndex, setRoleIndex] = usePersistedState(`task-long-${seed}-role`, 0);
  const [selected, setSelected] = usePersistedState<number[]>(`task-long-${seed}-selected`, []);
  const [phase, setPhase] = usePersistedState<"answering" | "feedback">(`task-long-${seed}-phase`, "answering");
  const [wrong, setWrong] = usePersistedState<TaskError[]>(`task-long-${seed}-wrong`, []);
  const [correctCount, setCorrectCount] = usePersistedState(`task-long-${seed}-correct`, 0);
  const [startedAt] = useState(() => Date.now());
  const sentence = sentences[sIndex];
  const role = LONG_ROLES[roleIndex];
  if (!sentence || !role) return null;
  const answer = sentence[role.key];
  const isCorrect =
    selected.length === answer.length && answer.every((i) => selected.includes(i));
  const totalRoles = sentences.length * LONG_ROLES.length;

  const check = () => {
    setPhase("feedback");
    if (isCorrect) {
      setCorrectCount((v) => v + 1);
    } else {
      const answerText = answer.map((i) => sentence.tokens[i]).join(" ");
      setWrong((prev) => [
        ...prev,
        {
          errorType: "longSentence",
          wrongText: `${sentence.tokens.join(" ")}（${role.label}找错）`,
          correctText: `${role.label}：${answerText} · ${sentence.translation}`,
        },
      ]);
    }
  };

  const next = () => {
    setSelected([]);
    setPhase("answering");
    if (roleIndex + 1 < LONG_ROLES.length) {
      setRoleIndex(roleIndex + 1);
      return;
    }
    if (sIndex + 1 < sentences.length) {
      setSIndex(sIndex + 1);
      setRoleIndex(0);
      return;
    }
    const ratio = correctCount / totalRoles;
    onComplete({
      detail: `长句主干 ${correctCount}/${totalRoles} 对`,
      mistakes: wrong.length,
      penalty: ratio === 1 ? 0.1 : ratio >= 0.5 ? 0.5 : 1.5,
      suggestedGrade: ratio === 1 ? "good" : ratio >= 0.5 ? "hard" : "again",
      meta: {
        type: "longSentence",
        seconds: Math.round((Date.now() - startedAt) / 1000),
        words: 0,
        sentences: 0,
        checklist: [],
      },
      errors: wrong,
    });
  };

  return (
    <div>
      <p className="text-[13px] tabular-nums text-[var(--dim)]">
        第 {sIndex + 1}/{sentences.length} 句 · 点选{role.label}
      </p>
      <div
        className="mt-3 flex flex-wrap gap-1.5"
        role="group"
        aria-label={`点选${role.label}`}
      >
        {sentence.tokens.map((token, i) => {
          const picked = selected.includes(i);
          const inAnswer = answer.includes(i);
          const cls =
            phase === "feedback"
              ? inAnswer
                ? "bg-[var(--green-soft)] text-[var(--green)]"
                : picked
                  ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                  : "bg-[var(--fill)] opacity-70"
              : picked
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--fill)]";
          return (
            <button
              key={i}
              type="button"
              disabled={phase === "feedback"}
              aria-pressed={picked}
              aria-label={`词 ${token}${picked ? "，已选" : ""}`}
              onClick={() =>
                setSelected((prev) =>
                  prev.includes(i) ? prev.filter((v) => v !== i) : [...prev, i],
                )
              }
              className={`headword min-h-11 rounded-[10px] px-2.5 py-1.5 text-[17px] font-medium ${cls}`}
            >
              {token}
            </button>
          );
        })}
      </div>
      {phase === "feedback" && (
        <p
          role="status"
          className={`mt-3 rounded-[12px] px-3 py-2 text-sm leading-relaxed ${isCorrect ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"}`}
        >
          {isCorrect ? `${role.label}找对了。` : `${role.label}是 ${answer.map((i) => sentence.tokens[i]).join(" ")}。`}
          {roleIndex === LONG_ROLES.length - 1 && sentence.translation}
        </p>
      )}
      <button
        type="button"
        disabled={phase === "answering" && selected.length === 0}
        onClick={phase === "answering" ? check : next}
        aria-label={
          phase === "answering"
            ? `检查${role.label}`
            : roleIndex + 1 < LONG_ROLES.length
              ? `找${LONG_ROLES[roleIndex + 1]?.label}`
              : sIndex + 1 < sentences.length
                ? "下一句"
                : "完成长句拆解"
        }
        className="mt-4 min-h-14 w-full rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)] disabled:opacity-40"
      >
        {phase === "answering"
          ? "检查"
          : roleIndex + 1 < LONG_ROLES.length
            ? `找${LONG_ROLES[roleIndex + 1]?.label}`
            : sIndex + 1 < sentences.length
              ? "下一句"
              : "完成"}
      </button>
    </div>
  );
}

// ---------- 影子跟读：推荐短文片段为原音材料，自评走统一结算 ----------

function ShadowingTaskPractice({
  item,
  onComplete,
}: {
  item: FiveStepItem;
  onComplete: (c: TaskCompletion) => void;
}) {
  const [pick, setPick] = useState(0);
  const list = useQuery({
    queryKey: ["articles", todayLocal()],
    queryFn: () => api.getArticles({ localDate: todayLocal() }),
  });
  const articles = list.data?.articles ?? [];
  const article = articles.length > 0 ? articles[pick % articles.length] : undefined;
  const detail = useQuery({
    queryKey: ["article", article?.id ?? ""],
    queryFn: () => api.getArticle({ articleId: article?.id as string }),
    enabled: Boolean(article?.id),
  });
  if (list.isPending || (article && detail.isPending)) {
    return <p className="py-6 text-center text-sm text-[var(--dim)]">正在按已认识覆盖率选跟读材料…</p>;
  }
  if (list.error || detail.error || !article || !detail.data) {
    return (
      <div className="py-4 text-center">
        <p className="text-sm text-[var(--danger)]">跟读材料加载失败</p>
        <button
          type="button"
          aria-label="重试加载跟读材料"
          onClick={() => { void list.refetch(); void detail.refetch(); }}
          className="mt-2 min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-semibold"
        >
          重试
        </button>
      </div>
    );
  }
  const count = /30\s*秒/.test(item.title) ? 4 : /复述/.test(item.title) ? 6 : 5;
  const sentences = detail.data.sentences.slice(0, count).map((s) => ({ en: s.en, zh: s.zh }));
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm text-[var(--dim)]">
          材料《{article.titleZh}》{article.recommended ? " · 推荐" : ""} · 已认识 {article.knownPct}% · 前 {sentences.length} 句
        </p>
        <button
          type="button"
          aria-label="换一篇跟读材料"
          onClick={() => setPick((v) => v + 1)}
          className="min-h-10 shrink-0 rounded-full bg-[var(--fill)] px-3 py-1 text-sm font-medium"
        >
          换一篇
        </button>
      </div>
      <div className="mt-2">
        <ShadowingPractice
          key={article.id}
          sentences={sentences}
          onComplete={(r) =>
            onComplete({
              detail: `影子跟读 ${r.seconds} 秒 · ${r.sentencesDone} 句${r.loops > 0 ? ` · 循环 ${r.loops} 遍` : ""} · 自评${r.label}`,
              mistakes: r.grade === "again" ? 1 : 0,
              penalty: r.grade === "again" ? 1.5 : r.grade === "hard" ? 0.5 : r.grade === "good" ? 0.1 : 0,
              suggestedGrade: r.grade,
              spokeCorrect: r.grade === "good" || r.grade === "easy",
              meta: { type: "shadowing", seconds: r.seconds, words: 0, sentences: r.sentencesDone, checklist: [] },
              errors:
                r.grade === "again"
                  ? [{
                      errorType: "speaking",
                      wrongText: `影子跟读卡住：${item.title}`,
                      correctText: sentences[0]?.en.slice(0, 200) || item.title,
                    }]
                  : [],
            })
          }
        />
      </div>
    </div>
  );
}

// ---------- 词根词缀：词根判义 / 词族树 / 猜词拆解分步判分 ----------

export interface MorphologySeedWord {
  word: string;
  meaningsZh: string;
  root: string;
  rootMeaning: string;
  family: string[];
  source: string;
}

function morphQ(
  prompt: string,
  promptSub: string,
  answer: string,
  distractors: string[],
  explain: string,
  seed: string,
): QuizQuestion {
  const unique = [...new Set(distractors.filter((d) => d && d !== answer))];
  const options = seededPick(
    [answer, ...seededPick(unique, `${seed}:d`, 3)],
    `${seed}:opt`,
    4,
  );
  return {
    prompt,
    promptSub,
    options,
    answer,
    explain,
    error: {
      errorType: "morphology" as const,
      wrongText: `${prompt}（${promptSub}）判错`,
      correctText: `${prompt} · ${answer}。${explain}`,
    },
  };
}

function rootQuestions(rootName: string, seed: string): QuizQuestion[] {
  const root = ROOTS.find((r) => r.root === rootName) ?? ROOTS[0];
  if (!root) return [];
  const others = ROOTS.filter((r) => r.root !== root.root);
  const familyWord = root.family[1] ?? root.family[0];
  const qs: QuizQuestion[] = [
    morphQ(
      `词根 ${root.root}`,
      "核心义是？",
      root.meaning,
      others.map((r) => r.meaning),
      `词族：${root.family.map(([w, zh]) => `${w} ${zh}`).join(" · ")}`,
      `${seed}:meaning`,
    ),
    morphQ(
      `哪个词含词根 ${root.root}？`,
      "选同根词",
      root.family[0]?.[0] ?? root.root,
      others.flatMap((r) => r.family.map(([w]) => w)),
      `${root.root} = ${root.meaning}，词族 ${root.family.map(([w]) => w).join(" / ")}`,
      `${seed}:family`,
    ),
  ];
  if (familyWord) {
    qs.push(
      morphQ(
        familyWord[0],
        `含词根 ${root.root}（${root.meaning}），意思是？`,
        familyWord[1],
        others.flatMap((r) => r.family.map(([, zh]) => zh)),
        `${familyWord[0]} 是 ${root.root} 词族：${root.family.map(([w, zh]) => `${w} ${zh}`).join(" · ")}`,
        `${seed}:word`,
      ),
    );
  }
  const second = root.family[2];
  if (second) {
    qs.push(
      morphQ(
        second[0],
        "这个词的词根核心义是？",
        root.meaning,
        others.map((r) => r.meaning),
        `${second[0]} ${second[1]}，词根 ${root.root} = ${root.meaning}`,
        `${seed}:reverse`,
      ),
    );
  }
  return qs;
}

function treeQuestions(base: string, seed: string): QuizQuestion[] {
  const tree = WORD_TREES.find((t) => t.base === base);
  if (!tree) return [];
  const otherWords = WORD_TREES.filter((t) => t.base !== base).flatMap((t) =>
    t.branches.map((b) => b.word),
  );
  const qs = tree.branches.map((b, i) =>
    morphQ(
      `${tree.base} + ${b.affix} = ?`,
      `词干 ${tree.base}（${tree.baseMeaning}）加词缀`,
      b.word,
      [...tree.branches.filter((x) => x.word !== b.word).map((x) => x.word), ...otherWords],
      `${b.word} ${b.meaning}（${b.pos}）`,
      `${seed}:tree:${i}`,
    ),
  );
  const first = tree.branches[0];
  if (first) {
    qs.push(
      morphQ(
        first.word,
        "意思是？先拆词缀再选",
        first.meaning,
        WORD_TREES.flatMap((t) => t.branches.map((b) => b.meaning)),
        `${tree.base} ${tree.baseMeaning} + ${first.affix} → ${first.word} ${first.meaning}`,
        `${seed}:tree:meaning`,
      ),
    );
  }
  return qs.slice(0, 4);
}

function guessQuestions(
  word: string,
  seed: string,
  seedWords: MorphologySeedWord[],
): QuizQuestion[] {
  const g = GUESS_BANK.find((x) => x.word === word) ?? GUESS_BANK[0];
  if (!g) return [];
  const qs: QuizQuestion[] = [
    morphQ(
      g.word,
      "第 1 步 · 识别前缀（看方向）",
      g.prefix,
      GUESS_BANK.map((x) => x.prefix),
      g.prefix === "无" ? `${g.word} 没有前缀，直接找词根` : g.explain,
      `${seed}:prefix`,
    ),
    morphQ(
      g.word,
      "第 2 步 · 找词根（定核心义）",
      g.root,
      [...GUESS_BANK.map((x) => x.root), ...ROOTS.map((r) => r.root)],
      g.explain,
      `${seed}:root`,
    ),
    morphQ(
      g.word,
      "第 3 步 · 认后缀（定词性）",
      g.suffix,
      GUESS_BANK.map((x) => x.suffix),
      g.suffix === "无" ? `${g.word} 没有后缀，词性看整体` : g.explain,
      `${seed}:suffix`,
    ),
    morphQ(
      g.word,
      "第 4 步 · 判词性（名/动/形/副）",
      g.pos,
      ["名词", "动词", "形容词", "副词"],
      `${g.parts}，它是${g.pos}`,
      `${seed}:pos`,
    ),
    morphQ(
      g.word,
      "第 5 步 · 推词义（代入语境验证）",
      g.meaning,
      GUESS_BANK.filter((x) => x.word !== g.word).map((x) => x.meaning),
      g.explain,
      `${seed}:meaning`,
    ),
  ];
  // 猜词阶梯末级：假拆解警示（拆得开但词源不对，整记）。
  const falseSplit = seededPick(
    GUESS_BANK.filter((x) => x.level === "假拆解警示"),
    `${seed}:false`,
    1,
  )[0];
  if (falseSplit) {
    qs.push(
      morphQ(
        falseSplit.word,
        "假拆解警示：这个词能按字面拆吗？",
        "不能，整记",
        ["能，拆开推义", "能，前缀是否定", "能，后缀定词性"],
        falseSplit.explain,
        `${seed}:false:q`,
      ),
    );
  }
  // 生词本真词优先：同法拆一个自己的生词（词根 + 词义两问）。
  const real = seedWords.find((w) => w.word !== g.word);
  if (real) {
    qs.push(
      morphQ(
        real.word,
        `${real.source}真词：它的词根是？`,
        real.root,
        ROOTS.map((r) => r.root),
        `${real.word} 含词根 ${real.root}（${real.rootMeaning}），词族 ${real.family.join(" / ")}`,
        `${seed}:real:root`,
      ),
      morphQ(
        real.word,
        `词根 ${real.root} = ${real.rootMeaning}，这个词意思是？`,
        real.meaningsZh,
        GUESS_BANK.map((x) => x.meaning),
        `${real.word} · ${real.meaningsZh}（${real.source}）`,
        `${seed}:real:meaning`,
      ),
    );
  } else {
    const extra = seededPick(
      GUESS_BANK.filter((x) => x.word !== g.word),
      `${seed}:extra`,
      1,
    )[0];
    if (extra) {
      qs.push(
        morphQ(
          extra.word,
          "同法拆：词义是？",
          extra.meaning,
          GUESS_BANK.filter((x) => x.word !== extra.word).map((x) => x.meaning),
          extra.explain,
          `${seed}:extra:meaning`,
        ),
      );
    }
  }
  return qs;
}

const CONFUSE_MORPH: Record<string, { prompt: string; sub: string; answer: string; options: string[]; explain: string }[]> = {
  "易混提醒 un- 与 in-": [
    { prompt: "impossible", sub: "否定前缀为什么是 im- 不是 in-？", answer: "p 前用 im-", options: ["p 前用 im-", "l 前用 im-", "r 前用 im-", "元音前用 im-"], explain: "in- 在 b/m/p 前变 im-，l 前变 il-，r 前变 ir-" },
    { prompt: "illegal", sub: "否定前缀是？", answer: "il-", options: ["il-", "ir-", "im-", "un-"], explain: "legal 前用 il-（l 前）" },
    { prompt: "unhappy", sub: "un- 表示？", answer: "不", options: ["不", "再次", "预先", "过度"], explain: "un- 多用于形容词/动词表否定" },
  ],
  "易混提醒 -tion 与 -sion": [
    { prompt: "information", sub: "名词后缀是？", answer: "-tion", options: ["-tion", "-sion", "-ment", "-ness"], explain: "-tion 用于大多数词" },
    { prompt: "decision", sub: "名词后缀是？", answer: "-sion", options: ["-sion", "-tion", "-ity", "-ism"], explain: "decide 以 -de 结尾，名词用 -sion" },
    { prompt: "education", sub: "后缀 -tion 说明它是？", answer: "名词", options: ["名词", "动词", "形容词", "副词"], explain: "后缀决定词性，-tion 是名词后缀" },
  ],
  "易混提醒 -ful 与 -less": [
    { prompt: "careful", sub: "-ful 表示？", answer: "充满…的", options: ["充满…的", "无…的", "可…的", "…地"], explain: "careful = care + -ful，小心的" },
    { prompt: "careless", sub: "意思是？", answer: "粗心的", options: ["粗心的", "小心的", "关心的", "无忧无虑的"], explain: "careless = care + -less，不小心" },
    { prompt: "helpless", sub: "-less 表示？", answer: "无…的", options: ["无…的", "充满…的", "做…的人", "再次"], explain: "helpless 无助的，与 helpful 反义" },
  ],
};

function morphologyQuestions(
  item: FiveStepItem,
  seed: string,
  seedWords: MorphologySeedWord[] = [],
): QuizQuestion[] {
  const title = item.title.trim();
  if (title.startsWith("词根 ")) return rootQuestions(title.slice(3).trim(), seed);
  if (title.startsWith("词族树 ")) return treeQuestions(title.slice(4).trim(), seed);
  if (title.startsWith("猜词拆解 ")) {
    return guessQuestions(title.slice(5).trim(), seed, seedWords);
  }
  const affixGroup = AFFIX_GROUPS.find((g) => g.title === title);
  if (affixGroup) {
    return seededPick(affixGroup.items, seed, Math.min(4, affixGroup.items.length)).map(
      (it, i) =>
        morphQ(
          it.example,
          `其中 ${it.affix} 表示？`,
          it.meaning,
          affixGroup.items.map((x) => x.meaning),
          `${it.affix} ${it.meaning}，例 ${it.example}`,
          `${seed}:affix:${i}`,
        ),
    );
  }
  const confuse = CONFUSE_MORPH[title];
  if (confuse) {
    return confuse.map((q, i) =>
      morphQ(q.prompt, q.sub, q.answer, q.options, q.explain, `${seed}:confuse:${i}`),
    );
  }
  if (/猜词五步|构词推断五步|猜词三步|构词猜词/.test(title)) {
    const steps = [...GUESS_STEPS];
    return [
      morphQ("猜生词第一步先看什么？", "猜词五步", steps[0] ?? "", steps.slice(1), "先看前缀判方向，再找词根", `${seed}:step1`),
      morphQ("定词性靠哪一步？", "猜词五步", steps[2] ?? "", steps.filter((_, i) => i !== 2), "后缀决定词性", `${seed}:step3`),
      morphQ("最后一步做什么？", "猜词五步", steps[4] ?? "", steps.slice(0, 4), "推测后代入语境验证，通顺才算猜对", `${seed}:step5`),
      ...guessQuestions("international", `${seed}:demo`, seedWords).slice(0, 1),
    ];
  }
  if (/拆词链|词族意识|词族扩展/.test(title)) {
    const bases = ["act", "create", "decide", "move", "possible", "care"];
    return seededPick(bases, seed, 2).flatMap((base, i) =>
      treeQuestions(base, `${seed}:chain:${i}`).slice(0, 2),
    );
  }
  if (/学科词族/.test(title)) {
    return ["bio", "psych", "graph", "struct"].map((rootName, i) => {
      const root = ROOTS.find((r) => r.root === rootName);
      return morphQ(
        root?.family[0]?.[0] ?? rootName,
        "这个学科词的词根核心义是？",
        root?.meaning ?? "",
        ROOTS.map((r) => r.meaning),
        `词根 ${rootName} 词族：${root?.family.map(([w, zh]) => `${w} ${zh}`).join(" · ")}`,
        `${seed}:subject:${i}`,
      );
    });
  }
  if (/⭐优先10词缀/.test(title)) {
    const items = [
      ["un-", "不"], ["re-", "再次"], ["dis-", "否定"], ["in-", "非"], ["pre-", "在前"],
      ["-tion", "名词后缀"], ["-ment", "名词后缀"], ["-able", "形容词后缀"], ["-ly", "副词后缀"], ["-ive", "形容词后缀"],
    ] as const;
    return seededPick([...items], seed, 4).map(([affix, meaning], i) =>
      morphQ(affix, "⭐优先词缀：表示？", meaning, items.map(([, m]) => m), `${affix} ${meaning}`, `${seed}:prio-affix:${i}`),
    );
  }
  if (/⭐优先10词根/.test(title)) {
    const names = ["act", "form", "port", "spect", "dict", "tract", "struct", "ject", "cred", "gen"];
    return seededPick(names, seed, 2).flatMap((name, i) =>
      rootQuestions(name, `${seed}:prio-root:${i}`).slice(0, 2),
    );
  }
  // 兜底：随机词根判义（旧条目标题变化也不出空题）。
  return seededPick(ROOTS, seed, 2).flatMap((r, i) =>
    rootQuestions(r.root, `${seed}:fallback:${i}`).slice(0, 2),
  );
}

// ---------- 分发 ----------

export function TaskPractice({
  item,
  type,
  onComplete,
}: {
  item: FiveStepItem;
  type: TaskType;
  onComplete: (c: TaskCompletion) => void;
}) {
  // 复习抽题随机种子：每次进入练习生成，同条目复习题目不完全相同；
  // 本次练习内固定不重抽。拼读优先抽生词本真词。
  const [nonce] = useState(() => Date.now());
  const seed = `${item.id}:${todayLocal()}:${nonce}`.slice(0, 80);
  const morphologySeed = useQuery({
    queryKey: ["morphology-seed", seed],
    queryFn: () => api.getMorphologySeedWords({ seed, count: 6 }),
    enabled: type === "morphology" && item.title.startsWith("猜词拆解"),
    staleTime: Infinity,
  });
  const phonicsSeed = useQuery({
    queryKey: ["phonics-seed", seed],
    queryFn: () => api.getPhonicsSeedWords({ seed, count: 8 }),
    enabled: type === "phonics",
    staleTime: Infinity,
  });
  // 技能流程自动化：阅读/听力/口语/写作/造句/功能词/连接词/通用
  // 进四/五步自动流程（材料系统选、方法只作一步提示）；拼读/构词/
  // 易混/影子跟读本身已是自动判分，保持原组件。
  const chain = detectSkillChain(item);
  if (chain && type !== "shadowing") {
    return <SkillFlowPractice item={item} chain={chain} onComplete={onComplete} />;
  }
  if (type === "sentence") return <SentencePractice item={item} onComplete={onComplete} />;
  if (type === "passage") return <PassagePractice item={item} onComplete={onComplete} />;
  if (type === "dialogue") return <DialoguePractice item={item} onComplete={onComplete} />;
  if (type === "shadowing") return <ShadowingTaskPractice item={item} onComplete={onComplete} />;
  if (type === "speaking") return <SpeakingPractice item={item} onComplete={onComplete} />;
  if (type === "writing" || type === "generic" || type === "listening") {
    return <EditorPractice item={item} type={type} onComplete={onComplete} />;
  }
  if (type === "confusable") {
    return (
      <JudgedQuiz
        key={item.id}
        questions={confusableQuestions(item, seed)}
        type="confusable"
        onComplete={onComplete}
      />
    );
  }
  if (type === "morphology") {
    if (item.title.startsWith("猜词拆解") && morphologySeed.isPending) {
      return <p className="py-6 text-center text-sm text-[var(--dim)]">正在抽你的生词…</p>;
    }
    const seedWords = morphologySeed.data?.words ?? [];
    return (
      <JudgedQuiz
        key={`${item.id}:${nonce}:${seedWords[0]?.word ?? "bank"}`}
        questions={morphologyQuestions(item, seed, seedWords)}
        type="morphology"
        onComplete={onComplete}
      />
    );
  }
  if (type === "longSentence") {
    return <LongSentencePractice seed={seed} onComplete={onComplete} />;
  }
  // phonics：切分条目点选切分，其余判型选择；生词本真词优先，
  // 拉取失败诚实降级题库（不冒充真词）。
  if (phonicsSeed.isPending) {
    return <p className="py-6 text-center text-sm text-[var(--dim)]">正在抽题…</p>;
  }
  const realWords = phonicsSeed.data?.words ?? [];
  if (/切分/.test(item.title) && !/伪词|判型/.test(item.title)) {
    return <CutPractice item={item} seed={seed} realWords={realWords} onComplete={onComplete} />;
  }
  return (
    <JudgedQuiz
      key={`${item.id}:${nonce}`}
      questions={phonicsQuestions(item, seed, realWords)}
      type="phonics"
      onComplete={onComplete}
    />
  );
}

// ---------- 类型化导入练习（句子/短文/情景对话） ----------
// 答案防泄漏：遮盖/听写/语序/挖空模式作答前不渲染目标英文；
// 短文主旨题答案不在载荷里，服务端 checkItemGist 判分。

interface SentencePayload { en: string; zh: string; tag?: string }
interface PassagePayload {
  title?: string;
  sentences: { en: string; zh: string }[];
  gist?: { question: string; options: string[] };
}
interface DialoguePayload {
  title?: string;
  turns: { speaker: string; en: string; zh: string }[];
}

function parsePayload<T>(item: FiveStepItem): T | null {
  if (!item.payloadJson) return null;
  try {
    return JSON.parse(item.payloadJson) as T;
  } catch {
    return null;
  }
}

const normalizeSentence = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim();

function ModeTabs<T extends string>({
  value, options, onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      className="grid gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}
      role="group"
      aria-label="练习方式"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          aria-label={o.label}
          onClick={() => onChange(o.value)}
          className={`min-h-10 rounded-[8px] px-1 py-1 text-sm ${value === o.value ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "font-medium text-[var(--dim)]"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function FinishButton({
  label, disabled, onClick,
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
      className="mt-4 min-h-12 w-full rounded-[14px] bg-[var(--accent-soft)] px-5 py-3 font-semibold text-[var(--accent)] disabled:opacity-40"
    >
      {label}
    </button>
  );
}

function SentencePractice({
  item, onComplete,
}: {
  item: FiveStepItem;
  onComplete: (c: TaskCompletion) => void;
}) {
  const payload = parsePayload<SentencePayload>(item) ?? {
    en: item.title, zh: item.meaningsZh,
  };
  const [mode, setMode] = usePersistedState<"listen" | "mask" | "dictation" | "reorder">(`task-sentence-${item.id}-mode`, "listen");
  const [revealed, setRevealed] = usePersistedState(`task-sentence-${item.id}-revealed`, false);
  const [dictation, setDictation] = usePersistedState(`task-sentence-${item.id}-dictation`, "");
  const [dictationResult, setDictationResult] = usePersistedState<boolean | null>(`task-sentence-${item.id}-dresult`, null);
  const words = useMemo(
    () => payload.en.replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean),
    [payload.en],
  );
  const shuffled = useMemo(
    () => seededPick(words.map((w, i) => ({ w, i })), `${item.id}:reorder`, words.length),
    [words, item.id],
  );
  const [picked, setPicked] = usePersistedState<number[]>(`task-sentence-${item.id}-picked`, []);
  const [reorderResult, setReorderResult] = usePersistedState<boolean | null>(`task-sentence-${item.id}-rresult`, null);
  const mistakes =
    (dictationResult === false ? 1 : 0) + (reorderResult === false ? 1 : 0);
  const judged = dictationResult !== null || reorderResult !== null;

  const checkDictation = () => {
    setDictationResult(
      normalizeSentence(dictation) === normalizeSentence(payload.en),
    );
  };
  const checkReorder = () => {
    const built = picked.map((i) => words[i] ?? "").join(" ");
    setReorderResult(normalizeSentence(built) === normalizeSentence(words.join(" ")));
  };
  const finish = () => {
    const errors: TaskError[] = [];
    if (dictationResult === false) {
      errors.push({
        errorType: "sentence",
        wrongText: dictation.slice(0, 300) || "听写未写出",
        correctText: payload.en.slice(0, 300),
      });
    }
    if (reorderResult === false) {
      errors.push({
        errorType: "sentence",
        wrongText: picked.map((i) => words[i] ?? "").join(" ").slice(0, 300),
        correctText: payload.en.slice(0, 300),
      });
    }
    onComplete({
      detail: judged ? (mistakes === 0 ? "句子判分全对" : "句子判分有错，已入错误日志") : "听读遮盖完成",
      mistakes,
      penalty: mistakes,
      suggestedGrade: mistakes > 0 ? "again" : "good",
      sentence: payload.en,
      meta: { type: "sentence", seconds: 60, words: words.length, sentences: 1, checklist: [mode] },
      errors,
    });
  };

  return (
    <div>
      <ModeTabs
        value={mode}
        onChange={(v) => { setMode(v); setRevealed(false); }}
        options={[
          { value: "listen", label: "听读" },
          { value: "mask", label: "遮盖" },
          { value: "dictation", label: "听写" },
          { value: "reorder", label: "语序" },
        ]}
      />
      <div className="mt-4 rounded-[16px] bg-[var(--surface)] px-4 py-4">
        {payload.zh && <p className="text-[15px] text-[var(--dim)]">{payload.zh}</p>}
        {(mode === "listen" || revealed || dictationResult !== null || reorderResult !== null) && (
          <p className="headword mt-2 text-[19px] leading-relaxed">{payload.en}</p>
        )}
        {mode === "mask" && !revealed && (
          <button
            type="button"
            onClick={() => setRevealed(true)}
            aria-label="显示英文句子"
            className="mt-3 min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 font-semibold text-[var(--accent)]"
          >
            显示英文
          </button>
        )}
        <button
          type="button"
          onClick={() => speak(payload.en)}
          aria-label="播放句子"
          className="mt-3 flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
        >
          <Play size={16} /> 播放
        </button>
      </div>

      {mode === "dictation" && (
        <div className="mt-4">
          <label className="block">
            <span className="text-sm font-medium">听写英文</span>
            <textarea
              {...FIELDS.gradeItem.sentence}
              value={dictation}
              onChange={(e) => { setDictation(e.target.value); setDictationResult(null); }}
              aria-label="听写英文输入"
              rows={2}
              className="mt-1 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2 text-[16px] outline-none"
            />
          </label>
          <button
            type="button"
            onClick={checkDictation}
            disabled={!dictation.trim()}
            aria-label="检查听写"
            className="mt-2 min-h-11 rounded-full bg-[var(--accent-soft)] px-5 py-2 font-semibold text-[var(--accent)] disabled:opacity-40"
          >
            检查
          </button>
          {dictationResult !== null && (
            <p role="status" className={`mt-2 text-sm font-medium ${dictationResult ? "text-[var(--green)]" : "text-[var(--danger)]"}`}>
              {dictationResult ? "听写正确" : "听写有错，对照上方原句"}
            </p>
          )}
        </div>
      )}

      {mode === "reorder" && (
        <div className="mt-4">
          <p className="min-h-8 text-[16px]" aria-label="已选词序">
            {picked.map((i) => words[i]).join(" ") || "点词块排成句子"}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {shuffled.map(({ w, i }) => (
              <button
                key={i}
                type="button"
                disabled={picked.includes(i)}
                onClick={() => { setPicked([...picked, i]); setReorderResult(null); }}
                aria-label={`选词 ${w}`}
                className="min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-2 text-[15px] font-medium disabled:opacity-30"
              >
                {w}
              </button>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => { setPicked([]); setReorderResult(null); }}
              aria-label="重排语序"
              className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 font-medium"
            >
              重排
            </button>
            <button
              type="button"
              onClick={checkReorder}
              disabled={picked.length !== words.length}
              aria-label="检查语序"
              className="min-h-11 rounded-full bg-[var(--accent-soft)] px-5 py-2 font-semibold text-[var(--accent)] disabled:opacity-40"
            >
              检查
            </button>
          </div>
          {reorderResult !== null && (
            <p role="status" className={`mt-2 text-sm font-medium ${reorderResult ? "text-[var(--green)]" : "text-[var(--danger)]"}`}>
              {reorderResult ? "语序正确" : "语序有错，对照上方原句"}
            </p>
          )}
        </div>
      )}

      <FinishButton label="完成这一句" onClick={finish} />
    </div>
  );
}

function PassagePractice({
  item, onComplete,
}: {
  item: FiveStepItem;
  onComplete: (c: TaskCompletion) => void;
}) {
  const payload = parsePayload<PassagePayload>(item) ?? {
    sentences: [{ en: item.exampleEn || item.title, zh: item.exampleZh }],
  };
  const [showZh, setShowZh] = useState(false);
  const [gistChoice, setGistChoice] = usePersistedState<number | null>(`task-passage-${item.id}-gist`, null);
  const [gistCorrect, setGistCorrect] = usePersistedState<boolean | null>(`task-passage-${item.id}-gistok`, null);
  const [retell, setRetell] = usePersistedState<string[]>(`task-passage-${item.id}-retell`, ["", "", "", ""]);
  const [shadowing, setShadowing] = useState(false);
  const [shadowSeconds, setShadowSeconds] = useState(0);
  const startedAt = useRef(Date.now());
  const gist = payload.gist;
  const checkGist = useMutation({
    mutationFn: async (choice: number) =>
      await api.checkItemGist({ itemId: item.id, choice }),
    onSuccess: (r) => setGistCorrect(r.correct),
  });
  const retellText = retell.filter((t) => t.trim()).join(" ");
  const finish = () => {
    const seconds = Math.max(
      30,
      Math.round((Date.now() - startedAt.current) / 1000) + shadowSeconds,
    );
    onComplete({
      detail: gistCorrect === false ? "短文完成，主旨题答错" : "短文精读复述完成",
      mistakes: gistCorrect === false ? 1 : 0,
      penalty: gistCorrect === false ? 1 : 0,
      suggestedGrade: gistCorrect === false ? "hard" : "good",
      sentence: retellText,
      meta: {
        type: "passage",
        seconds,
        words: countWords(retellText),
        sentences: payload.sentences.length,
        checklist: [
          ...(gistCorrect !== null ? ["主旨题"] : []),
          ...(retellText ? ["复述四格"] : []),
          ...(shadowSeconds > 0 ? ["影子跟读"] : []),
        ],
      },
      errors:
        gistCorrect === false && gist
          ? [{
              errorType: "passage" as const,
              wrongText: gist.options[gistChoice ?? 0] ?? "主旨题答错",
              correctText: gist.question.slice(0, 300),
            }]
          : [],
    });
  };
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">{payload.sentences.length} 句精读</p>
        <button
          type="button"
          onClick={() => setShowZh(!showZh)}
          aria-label={showZh ? "隐藏中文" : "显示中文"}
          aria-pressed={showZh}
          className="min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-medium"
        >
          {showZh ? "隐藏中文" : "显示中文"}
        </button>
      </div>
      <div className="mt-3 space-y-3 rounded-[16px] bg-[var(--surface)] px-4 py-4">
        {payload.sentences.map((s, i) => (
          <div key={i}>
            <p className="headword text-[17px] leading-relaxed">
              {s.en}{" "}
              <button
                type="button"
                onClick={() => speak(s.en)}
                aria-label={`播放第 ${i + 1} 句`}
                className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] align-middle text-[var(--accent)]"
              >
                <Play size={14} />
              </button>
            </p>
            {showZh && s.zh && (
              <p className="mt-0.5 text-sm text-[var(--dim)]">{s.zh}</p>
            )}
          </div>
        ))}
      </div>

      {gist && gist.options.length >= 2 && (
        <section className="mt-5" aria-label="主旨题">
          <p className="font-semibold">{gist.question}</p>
          <div className="mt-2 space-y-2">
            {gist.options.map((option, i) => (
              <button
                key={i}
                type="button"
                disabled={gistCorrect !== null}
                onClick={() => { setGistChoice(i); checkGist.mutate(i); }}
                aria-label={`主旨选项 ${String.fromCharCode(65 + i)}：${option}`}
                aria-pressed={gistChoice === i}
                className={`min-h-12 w-full rounded-[12px] px-4 py-2.5 text-left text-[15px] ${gistChoice === i ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "bg-[var(--surface)]"}`}
              >
                {String.fromCharCode(65 + i)}. {option}
              </button>
            ))}
          </div>
          {gistCorrect !== null && (
            <p role="status" className={`mt-2 text-sm font-medium ${gistCorrect ? "text-[var(--green)]" : "text-[var(--danger)]"}`}>
              {gistCorrect ? "主旨正确" : "主旨不对，再看首尾句"}
            </p>
          )}
        </section>
      )}

      <section className="mt-5" aria-label="复述四格">
        <p className="font-semibold">复述四格</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {["主题", "关键点", "例子", "结论"].map((label, i) => (
            <label key={label} className="block">
              <span className="text-[13px] text-[var(--dim)]">{label}</span>
              <textarea
                {...FIELDS.gradeItem.sentence}
                value={retell[i] ?? ""}
                onChange={(e) => {
                  const next = [...retell];
                  next[i] = e.target.value;
                  setRetell(next);
                }}
                aria-label={`复述${label}`}
                rows={2}
                className="mt-0.5 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2 text-[15px] outline-none"
              />
            </label>
          ))}
        </div>
      </section>

      {!shadowing ? (
        <button
          type="button"
          onClick={() => setShadowing(true)}
          aria-label="开始影子跟读这篇短文"
          className="mt-4 min-h-12 w-full rounded-[14px] bg-[var(--surface)] px-4 py-3 font-semibold text-[var(--accent)]"
        >
          影子跟读
        </button>
      ) : (
        <div className="mt-4">
          <ShadowingPractice
            sentences={payload.sentences}
            onComplete={(r) => {
              setShadowSeconds(r.seconds);
              setShadowing(false);
            }}
          />
        </div>
      )}
      <FinishButton label="完成这篇短文" onClick={finish} />
    </div>
  );
}

function DialoguePractice({
  item, onComplete,
}: {
  item: FiveStepItem;
  onComplete: (c: TaskCompletion) => void;
}) {
  const payload = parsePayload<DialoguePayload>(item) ?? { turns: [] };
  const speakers = [...new Set(payload.turns.map((t) => t.speaker))];
  const [role, setRole] = useState(speakers[1] ?? speakers[0] ?? "B");
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [retell, setRetell] = useState("");
  const startedAt = useRef(Date.now());
  // 挖空：自己第一句的长词，选项来自其他轮次（作答前不显示原词位置外答案）。
  const clozeTurn = payload.turns.findIndex((t) => t.speaker === role);
  const clozeWord = useMemo(() => {
    const turn = payload.turns[clozeTurn];
    if (!turn) return "";
    return (
      turn.en.match(/[A-Za-z]{4,}/g)?.sort((a, b) => b.length - a.length)[0] ?? ""
    );
  }, [payload.turns, clozeTurn]);
  const clozeOptions = useMemo(() => {
    if (!clozeWord) return [];
    const others = payload.turns
      .flatMap((t) => t.en.match(/[A-Za-z]{4,}/g) ?? [])
      .filter((w) => w.toLowerCase() !== clozeWord.toLowerCase());
    return seededPick(
      [...new Set([clozeWord, ...others.slice(0, 6)])],
      `${item.id}:cloze`,
      Math.min(3, new Set([clozeWord, ...others]).size),
    );
  }, [clozeWord, payload.turns, item.id]);
  const [clozeChoice, setClozeChoice] = useState<string | null>(null);
  const clozeCorrect =
    clozeChoice === null ? null : clozeChoice.toLowerCase() === clozeWord.toLowerCase();

  const playAll = () => {
    speakQueue(
      payload.turns.map((t, i) => ({
        text: t.en,
        rate: 0.9,
        onStart: () => setPlayingIdx(i),
      })),
      undefined,
      () => setPlayingIdx(null),
    );
  };
  const finish = () => {
    const seconds = Math.max(30, Math.round((Date.now() - startedAt.current) / 1000));
    onComplete({
      detail: clozeCorrect === false ? "对话完成，挖空答错" : "分角色对话完成",
      mistakes: clozeCorrect === false ? 1 : 0,
      penalty: clozeCorrect === false ? 1 : 0,
      suggestedGrade: clozeCorrect === false ? "hard" : "good",
      sentence: retell,
      spokeCorrect: revealed.size > 0,
      meta: {
        type: "dialogue",
        seconds,
        words: countWords(retell),
        sentences: payload.turns.length,
        checklist: [`角色 ${role}`, ...(clozeChoice ? ["挖空"] : []), ...(retell.trim() ? ["复述"] : [])],
      },
      errors:
        clozeCorrect === false
          ? [{
              errorType: "dialogue" as const,
              wrongText: clozeChoice ?? "",
              correctText: (payload.turns[clozeTurn]?.en ?? "").slice(0, 300),
            }]
          : [],
    });
  };
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="text-sm text-[var(--dim)]">我演</span>
        {speakers.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => { setRole(s); setRevealed(new Set()); setClozeChoice(null); }}
            aria-label={`扮演 ${s}`}
            aria-pressed={role === s}
            className={`min-h-11 rounded-full px-4 py-2 font-semibold ${role === s ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--fill)] text-[var(--dim)]"}`}
          >
            {s}
          </button>
        ))}
        <button
          type="button"
          onClick={playAll}
          aria-label="连播整个对话"
          className="ml-auto flex min-h-11 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
        >
          <Play size={16} /> 连播
        </button>
      </div>
      <div className="mt-3 space-y-2">
        {payload.turns.map((turn, i) => {
          const mine = turn.speaker === role;
          const hidden = mine && !revealed.has(i);
          return (
            <div
              key={i}
              className={`rounded-[14px] px-4 py-3 ${playingIdx === i ? "bg-[var(--accent-soft)]" : "bg-[var(--surface)]"} ${mine ? "ml-8" : "mr-8"}`}
            >
              <p className="text-[12px] font-semibold text-[var(--dim)]">
                {turn.speaker}{mine ? " · 你" : ""}
              </p>
              {hidden ? (
                <button
                  type="button"
                  onClick={() => setRevealed(new Set([...revealed, i]))}
                  aria-label={`显示第 ${i + 1} 句台词`}
                  className="mt-1 min-h-11 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-semibold text-[var(--accent)]"
                >
                  先说，再点显示
                </button>
              ) : (
                <>
                  <p className="headword mt-0.5 text-[16px] leading-relaxed">{turn.en}</p>
                  {turn.zh && <p className="text-[13px] text-[var(--dim)]">{turn.zh}</p>}
                </>
              )}
              <button
                type="button"
                onClick={() => speak(turn.en)}
                aria-label={`播放第 ${i + 1} 句`}
                className="mt-1 inline-flex min-h-8 min-w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
              >
                <Play size={14} />
              </button>
            </div>
          );
        })}
      </div>

      {clozeWord && clozeOptions.length >= 2 && (
        <section className="mt-5" aria-label="对话挖空">
          <p className="font-semibold">挖空：你的第一句</p>
          <p className="headword mt-1 text-[16px]">
            {(payload.turns[clozeTurn]?.en ?? "").replace(
              new RegExp(clozeWord, "i"),
              "＿＿＿",
            )}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {clozeOptions.map((option) => (
              <button
                key={option}
                type="button"
                disabled={clozeChoice !== null}
                onClick={() => setClozeChoice(option)}
                aria-label={`挖空选项 ${option}`}
                aria-pressed={clozeChoice === option}
                className={`min-h-11 rounded-full px-4 py-2 font-medium ${clozeChoice === option ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--fill)]"}`}
              >
                {option}
              </button>
            ))}
          </div>
          {clozeCorrect !== null && (
            <p role="status" className={`mt-2 text-sm font-medium ${clozeCorrect ? "text-[var(--green)]" : "text-[var(--danger)]"}`}>
              {clozeCorrect ? "挖空正确" : `应是 ${clozeWord}`}
            </p>
          )}
        </section>
      )}

      <label className="mt-5 block">
        <span className="text-sm font-medium">复述这个场景</span>
        <textarea
          {...FIELDS.gradeItem.sentence}
          value={retell}
          onChange={(e) => setRetell(e.target.value)}
          aria-label="复述对话场景"
          rows={2}
          className="mt-1 w-full rounded-[12px] bg-[var(--fill)] px-3 py-2 text-[15px] outline-none"
        />
      </label>
      <FinishButton label="完成这段对话" onClick={finish} />
    </div>
  );
}
