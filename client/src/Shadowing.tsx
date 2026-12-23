// 影子跟读模式（真模式）：原音逐句播放、落后半句同步跟读。
// 当前句高亮 + 下一句预告，整段连播 / 单句循环 / 单句播放，
// 语速三档，遮英文 / 遮中文 / 全遮，同时录音回放与原音对比，
// 完成自评四格。无 TTS / 无麦克风诚实降级明示，不假装录音评分。
// 听力课 Unit 3 任务条目与短文阅读页共用本组件，结算由调用方
// 分别走 gradeItem（任务）/ completeShadowing（短文），一本账。
import { Mic, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { speakSequence, speechSupported, stopSpeaking, type Grade } from "./shared";

export interface ShadowingSentence {
  en: string;
  zh: string;
}

export interface ShadowingResult {
  grade: Grade;
  label: string;
  seconds: number;
  sentencesDone: number;
  loops: number;
}

type PlayMode = "all" | "loop" | "single";
type Mask = "none" | "zh" | "en" | "both";

function formatClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; aria: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      className="grid gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}
      role="group"
      aria-label={label}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          aria-label={o.aria}
          onClick={() => onChange(o.value)}
          className={`min-h-10 whitespace-nowrap rounded-[8px] px-1 py-1 text-sm ${value === o.value ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "font-medium text-[var(--dim)]"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ShadowingPractice({
  sentences,
  onComplete,
}: {
  sentences: ShadowingSentence[];
  onComplete: (r: ShadowingResult) => void;
}) {
  const [mode, setMode] = useState<PlayMode>("all");
  const [rate, setRate] = useState(0.92);
  const [mask, setMask] = useState<Mask>("zh");
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"idle" | "playing" | "rating">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [loops, setLoops] = useState(0);
  const [played, setPlayed] = useState<number[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [recordOn, setRecordOn] = useState(true);
  const [note, setNote] = useState(() =>
    speechSupported() ? "" : "此设备无语音合成：按句默念跟读，计时自评（无原音）",
  );
  const cancelRef = useRef<(() => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioUrlRef = useRef<string | null>(null);
  const playingRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const accumRef = useRef(0);
  const startedAtRef = useRef(0);
  const noRecordRef = useRef(false);

  const currentSeconds = () =>
    accumRef.current +
    (playingRef.current ? Math.floor((Date.now() - startedAtRef.current) / 1000) : 0);

  useEffect(() => {
    if (phase !== "playing") return;
    const t = window.setInterval(() => setElapsed(currentSeconds()), 500);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(
    () => () => {
      playingRef.current = false;
      cancelRef.current?.();
      stopSpeaking();
      try {
        if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
      } catch { /* 清理忽略 */ }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    },
    [],
  );

  const stopRecording = () => {
    try {
      if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    } catch { /* 无录音也进入自评 */ }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const finishToRating = () => {
    accumRef.current = currentSeconds();
    playingRef.current = false;
    cancelRef.current = null;
    setElapsed(accumRef.current);
    stopRecording();
    setPhase("rating");
  };

  const playAt = (i: number) => {
    const sentence = sentences[i];
    if (!sentence) {
      finishToRating();
      return;
    }
    setIdx(i);
    setPlayed((prev) => (prev.includes(i) ? prev : [...prev, i]));
    cancelRef.current?.();
    cancelRef.current = speakSequence(
      [{ text: sentence.en, rate: rateRef.current, pauseAfterMs: 300 }],
      {
        onDone: () => {
          if (!playingRef.current) return;
          if (modeRef.current === "loop") {
            setLoops((v) => v + 1);
            playAt(i);
          } else if (modeRef.current === "all" && i + 1 < sentences.length) {
            playAt(i + 1);
          } else {
            finishToRating();
          }
        },
      },
    );
  };

  const startRecording = async () => {
    if (!recordOn || noRecordRef.current) return;
    const canRecord =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";
    if (!canRecord) {
      setNote("此设备不支持录音，只听原音跟读（不录音）");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!playingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        if (chunksRef.current.length === 0) return;
        const url = URL.createObjectURL(
          new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }),
        );
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = url;
        setAudioUrl(url);
      };
      recorder.start();
    } catch {
      setNote("麦克风不可用，只听原音跟读（不录音）");
    }
  };

  const start = (fromIdx: number, replayOriginal = false) => {
    noRecordRef.current = replayOriginal;
    if (!replayOriginal && phase === "rating") {
      // 自评后重新开始：清零重来，旧录音作废。
      accumRef.current = 0;
      setElapsed(0);
      setLoops(0);
      setPlayed([]);
      setAudioUrl(null);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (speechSupported()) setNote("");
    playingRef.current = true;
    startedAtRef.current = Date.now();
    setPhase("playing");
    void startRecording();
    playAt(fromIdx);
  };

  const stop = () => {
    cancelRef.current?.();
    stopSpeaking();
    finishToRating();
  };

  const jumpTo = (i: number) => {
    if (phase === "playing") {
      playAt(i);
    } else {
      setIdx(i);
      start(i);
    }
  };

  const reset = () => {
    cancelRef.current?.();
    stopSpeaking();
    playingRef.current = false;
    stopRecording();
    accumRef.current = 0;
    setElapsed(0);
    setLoops(0);
    setPlayed([]);
    setIdx(0);
    setAudioUrl(null);
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setPhase("idle");
  };

  const rateSelf = (grade: Grade, label: string) => {
    onComplete({
      grade,
      label,
      seconds: Math.max(1, accumRef.current || elapsed),
      sentencesDone: played.length,
      loops,
    });
  };

  const showEn = mask === "none" || mask === "zh";
  const showZh = mask === "none" || mask === "en";
  const maskEn = (en: string) => en.replace(/[A-Za-z]+(?:'[A-Za-z]+)?/g, "•••");

  return (
    <div>
      <p className="text-sm text-[var(--dim)]">
        落后朗读半句同步跟读，模仿连读弱读与语调（音频为设备系统语音，非真人录音）
      </p>
      <div className="mt-3 space-y-2">
        <Segmented
          label="跟读播放方式"
          value={mode}
          onChange={setMode}
          options={[
            { value: "all", label: "整段连播", aria: "整段连播" },
            { value: "loop", label: "单句循环", aria: "单句循环" },
            { value: "single", label: "单句播放", aria: "单句播放" },
          ]}
        />
        <div className="grid grid-cols-[3fr_4fr] gap-2">
          <Segmented
            label="跟读语速"
            value={rate}
            onChange={setRate}
            options={[
              { value: 0.75, label: "慢", aria: "跟读语速慢" },
              { value: 0.92, label: "正常", aria: "跟读语速正常" },
              { value: 1.1, label: "快", aria: "跟读语速快" },
            ]}
          />
          <Segmented
            label="跟读遮文"
            value={mask}
            onChange={setMask}
            options={[
              { value: "none", label: "双显", aria: "英文中文都显示" },
              { value: "zh", label: "遮中", aria: "遮中文" },
              { value: "en", label: "遮英", aria: "遮英文" },
              { value: "both", label: "全遮", aria: "英文中文全遮" },
            ]}
          />
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-sm text-[var(--dim)]">
        <span aria-label={`第 ${idx + 1} 句，共 ${sentences.length} 句`}>
          第 {idx + 1}/{sentences.length} 句
          {loops > 0 ? ` · 循环 ${loops} 遍` : ""}
        </span>
        <span className="flex items-center gap-2">
          <span className="tabular-nums" aria-label={`已跟读 ${formatClock(elapsed)}`}>
            {formatClock(elapsed)}
          </span>
          <button
            type="button"
            aria-pressed={recordOn}
            aria-label={recordOn ? "录音对比已开，点按关闭" : "录音对比已关，点按开启"}
            onClick={() => setRecordOn((v) => !v)}
            className={`inline-flex min-h-10 items-center gap-1 rounded-full px-3 py-1 text-sm font-medium ${recordOn ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--fill)] text-[var(--dim)]"}`}
          >
            <Mic size={14} aria-hidden="true" /> 录音对比
          </button>
        </span>
      </div>
      {note && (
        <p className="mt-2 text-sm text-[var(--amber)]" role="status">{note}</p>
      )}

      <div
        className="mt-2 max-h-[320px] space-y-1.5 overflow-y-auto rounded-[16px] bg-[var(--fill)] p-2.5"
        aria-label="跟读材料逐句"
      >
        {sentences.map((s, i) => {
          const isCurrent = i === idx && phase !== "idle";
          const isNext = i === idx + 1 && phase === "playing";
          return (
            <button
              key={i}
              type="button"
              onClick={() => jumpTo(i)}
              aria-label={
                showEn
                  ? `播放第 ${i + 1} 句：${s.en}`
                  : `播放第 ${i + 1} 句（英文已遮）`
              }
              aria-current={isCurrent ? "true" : undefined}
              className={`block w-full rounded-[12px] px-3 py-2.5 text-left ${
                isCurrent
                  ? "bg-[var(--accent-soft)] shadow-[inset_0_0_0_1.5px_var(--accent)]"
                  : isNext
                    ? "bg-[var(--surface)] opacity-80 shadow-[inset_0_0_0_1px_var(--border)]"
                    : "bg-[var(--surface)]"
              }`}
            >
              {isNext && (
                <span className="mb-0.5 block text-[12px] font-semibold text-[var(--dim)]">
                  下一句
                </span>
              )}
              <span
                className={`headword block text-[17px] leading-relaxed ${isCurrent ? "font-semibold" : ""}`}
                aria-hidden={!showEn}
              >
                {showEn ? s.en : maskEn(s.en)}
              </span>
              {showZh && (
                <span className="mt-0.5 block text-[14px] leading-relaxed text-[var(--dim)]">
                  {s.zh}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {phase !== "playing" && (
        <button
          type="button"
          onClick={() => start(phase === "rating" ? 0 : idx)}
          aria-label={phase === "rating" ? "再跟读一遍" : "开始影子跟读"}
          className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] px-5 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
        >
          <Play size={20} aria-hidden="true" />
          {phase === "rating" ? "再跟读一遍" : played.length > 0 ? "继续跟读" : "开始跟读"}
        </button>
      )}
      {phase === "playing" && (
        <button
          type="button"
          onClick={stop}
          aria-label="停止跟读并自评"
          className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--danger-fill)] px-5 py-3 text-[17px] font-semibold text-white"
        >
          <Square size={18} aria-hidden="true" /> 停止并自评
        </button>
      )}

      {phase === "rating" && (
        <div className="mt-4">
          {audioUrl ? (
            <>
              {/* 录音只在本页回放对比，不保存、不上传、不评分 */}
              <audio controls src={audioUrl} aria-label="回放我的跟读录音（不保存）" className="w-full" />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <p className="text-[13px] text-[var(--dim)]">录音不保存，离开本页即消失</p>
                <button
                  type="button"
                  onClick={() => start(0, true)}
                  aria-label="重听原音整段对比"
                  className="inline-flex min-h-10 items-center gap-1 px-2 text-sm font-medium text-[var(--accent)]"
                >
                  <Play size={14} aria-hidden="true" /> 重听原音
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--dim)]">
              已跟读 {formatClock(accumRef.current || elapsed)} · {played.length} 句，自评一下
            </p>
          )}
          <div className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label="影子跟读自评">
            {(
              [
                ["again", "卡住", "quad-again"],
                ["hard", "勉强", "quad-hard"],
                ["good", "跟上", "quad-good"],
                ["easy", "很顺", "quad-easy"],
              ] as [Grade, string, string][]
            ).map(([grade, label, cls]) => (
              <button
                key={grade}
                type="button"
                aria-label={`跟读自评${label}`}
                onClick={() => rateSelf(grade, label)}
                className={`flex h-[60px] items-center justify-center rounded-[16px] text-[17px] font-bold ${cls}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={reset}
            aria-label="重置跟读"
            className="mt-2 inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-[var(--accent)]"
          >
            <RotateCcw size={15} aria-hidden="true" /> 重置
          </button>
        </div>
      )}
    </div>
  );
}
