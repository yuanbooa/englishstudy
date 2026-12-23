import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, CalendarDays, ChevronRight, Clock, Download, Flame, GraduationCap, History, Layers, Split, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
Bar,
BarChart,
CartesianGrid,
ResponsiveContainer,
Tooltip,
XAxis,
} from "recharts";
import { api } from "./api";
import sourceZipUrl from "./assets/english-learning-app-source.zip";
import { ReviewCalendar, finishText } from "./Dashboard";
import { PlanSection } from "./Modules";
import { ReviewCenter, type KnowledgeAnchor } from "./ReviewCenter";
import { useTransientNotice } from "./session";
import {
  deleteWordAudioPack,
  downloadWordAudioPack,
  useWordAudioPackState,
  WORD_AUDIO_PACK_NAME,
} from "./word-audio-pack";
import {
ACCENT_META,
Badge,
DEPTH_LABELS,
ErrorState,
Loading,
ProgressBar,
SectionTitle,
setPhonicsEnabled,
setPrimaryAccent,
speakSentence,
speakWord,
Switch,
useVoiceInfo,
STATUS_LABELS,
courseLoadEstimate,
todayLocal,
tzOffsetMinutes,
type Accent,
type Settings,
} from "./shared";

// 每日量只认课程：这里只剩每日分钟预算与单组复习上限两个数字。
type NumericKey = "dailyMinutes" | "reviewCap";
const FIELD_RANGES: Record<NumericKey, { min: number; max: number; unit: string }> = {
  dailyMinutes: { min: 5, max: 300, unit: "分钟" },
  reviewCap: { min: 10, max: 400, unit: "个" },
};

/**
 * 美音单词/词块音频包状态与下载/启用管理（Kokoro af_heart 预生成）。
 * 存储三级降级：IndexedDB / Cache Storage 可用时下载存本机、离线
 * 优先播包；当前环境不支持本地存储时改为在线播放（启用后按需
 * 拉取音频段、重复播放走浏览器缓存），文案与按钮随模式如实变化，
 * 不假装已离线下载。播放失败自动回退 TTS；慢速为同一录音保音高变速。
 */
function WordAudioPackPanel() {
  const pack = useWordAudioPackState();
  const online = pack.storageMode === "online";
  const sizeMb =
    pack.totalBytes !== null
      ? `${(pack.totalBytes / 1024 / 1024).toFixed(1)} MB`
      : null;
  const countsText = pack.counts
    ? `${pack.counts.words.toLocaleString()} 词（含 ${pack.counts.variants} 条多音变体）+ ${pack.counts.chunks.toLocaleString()} 词块`
    : "11,000 词（含多音变体）+ 1,100 词块";
  const readyText = online
    ? "已启用（在线播放）：当前环境不支持本地存储，音频在线播放、重复播放走浏览器缓存，不占本地存储空间，重新打开应用需再次启用。美音单词与词块优先播包内录音，多音词每种读法各一份；慢速为同一录音保音高变速。"
    : pack.storageMode === "cache"
      ? `已就绪（${sizeMb ?? ""}，存浏览器缓存，离线可用）：美音单词与词块优先播包内录音，多音词每种读法各一份；慢速为同一录音保音高变速。`
      : `已就绪（${sizeMb ?? ""}，离线可用）：美音单词与词块优先播包内录音，多音词每种读法各一份；慢速为同一录音保音高变速。`;
  const statusText =
    pack.status === "ready"
      ? readyText + (pack.notice ? pack.notice : "")
      : pack.status === "downloading"
        ? online
          ? "正在校验连接并启用音频包，启用期间单词继续用系统声音。"
          : `下载中${pack.progress ? ` ${Math.min(100, Math.round((pack.progress.doneBytes / Math.max(1, pack.progress.totalBytes)) * 100))}%（${(pack.progress.doneBytes / 1024 / 1024).toFixed(1)} / ${(pack.progress.totalBytes / 1024 / 1024).toFixed(1)} MB）` : ""}，下载期间单词继续用系统声音。`
        : pack.status === "checking"
          ? "正在检查本机存储与下载状态…"
          : pack.status === "unsupported"
            ? "此设备浏览器不支持 Opus 音频播放，音频包不可用，美音单词继续用系统声音朗读。"
            : pack.status === "error"
              ? `${online ? "启用失败" : "下载失败"}：${pack.error ?? "网络或存储异常"}。美音单词继续用系统声音，可重试。`
              : pack.updateAvailable
                ? "音频包有新版：旧版已停用，美音单词与词块暂时用设备系统声音朗读。重新下载新版后离线优先播包内录音，旧版占用会自动清除。"
                : online
                  ? "当前环境不支持本地存储，无法离线下载音频包。启用后美音单词与词块在线播放包内录音，重复播放走浏览器缓存，不占本地存储空间；重新打开应用需再次启用。未启用时用设备系统声音朗读。"
                  : `未下载：美音单词与词块用设备系统声音朗读。下载后离线优先播包内录音${sizeMb ? `（约 ${sizeMb}）` : ""}。`;
  return (
    <div className="mt-1.5 rounded-[10px] bg-[var(--surface)] px-3 py-2.5">
      <p className="text-xs font-semibold text-[var(--dim)]">
        单词层 · {WORD_AUDIO_PACK_NAME}
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
        {countsText}，按校正后美式音标预生成，Opus 24kbps。
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
        {statusText}
      </p>
      {pack.status === "downloading" && pack.progress && (
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--fill)]"
          role="progressbar"
          aria-label="音频包下载进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(
            100,
            Math.round(
              (pack.progress.doneBytes /
                Math.max(1, pack.progress.totalBytes)) *
                100,
            ),
          )}
        >
          <div
            className="h-full rounded-full bg-[var(--accent)]"
            style={{
              width: `${Math.min(100, (pack.progress.doneBytes / Math.max(1, pack.progress.totalBytes)) * 100)}%`,
            }}
          />
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {(pack.status === "not-downloaded" || pack.status === "error") && (
          <button
            type="button"
            aria-label={online ? "启用美音单词音频包（在线播放）" : "下载美音单词音频包"}
            onClick={() => void downloadWordAudioPack()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
          >
            <Download size={15} /> {online ? "启用音频包（在线播放）" : "下载音频包"}
          </button>
        )}
        {pack.status === "ready" && (
          <>
            <button
              type="button"
              aria-label="试听音频包单词 schedule"
              onClick={() => speakWord("schedule", "en-US")}
              className="min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-1.5 text-sm font-medium text-[var(--accent)]"
            >
              试听 schedule
            </button>
            <button
              type="button"
              aria-label={online ? "停用美音单词音频包" : "删除美音单词音频包"}
              onClick={() => void deleteWordAudioPack()}
              className="min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-1.5 text-sm font-medium text-[var(--danger)]"
            >
              {online ? "停用音频包" : "删除音频包"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 当前实际朗读声音：单词（引用式慢读）与句子（自然语速）分开显示，
 * 注明是否同一声音；无对应口音声音时明示降级，不冒充。
 */
function VoiceInfoPanel() {
  const usWord = useVoiceInfo("en-US", "word");
  const usSentence = useVoiceInfo("en-US", "sentence");
  const gbWord = useVoiceInfo("en-GB", "word");
  const gbSentence = useVoiceInfo("en-GB", "sentence");
  const line = (
    label: string,
    word: typeof usWord,
    sentence: typeof usSentence,
  ) => {
    if (!word.supported) return `${label}：设备不支持语音合成`;
    if (word.loading || sentence.loading) {
      return `${label}：尚未检测到系统声音（声音列表加载中，或设备无语音合成声音；单词语速 ${word.rate} 引用式、句子语速 ${sentence.rate} 自然式）`;
    }
    if (!word.voiceName && word.source === "tts") {
      return `${label}：未检测到系统声音，朗读可能无声或走系统默认（单词语速 ${word.rate} 引用式、句子语速 ${sentence.rate} 自然式）`;
    }
    const wordSource =
      word.source === "audio-pack"
        ? `单词音频包「${word.packName}」`
        : (word.voiceName ?? "系统默认声音");
    const sentenceName = sentence.voiceName ?? "系统默认声音";
    const same =
      word.source === "tts" && word.voiceName === sentence.voiceName;
    const degraded =
      sentence.degraded || (word.source !== "audio-pack" && word.degraded);
    return (
      `${label} · 单词：${wordSource}（语速 ${word.rate} 引用式）；` +
      `句子：${sentenceName}（语速 ${sentence.rate} 自然式）` +
      (same ? "，与单词同一声音" : "，与单词不同声音") +
      (degraded
        ? `。注意：设备无${label}声音，实际朗读为 ${word.voiceName ?? sentenceName}（${word.voiceLang ?? sentence.voiceLang ?? "未知语言"}），听到的不是${label}`
        : "")
    );
  };
  return (
    <div className="mt-2 rounded-[12px] bg-[var(--fill)] px-3 py-2.5">
      <p className="text-xs font-semibold text-[var(--dim)]">
        当前实际声音（优先自然/神经网络声音）
      </p>
      <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
        {line("美音", usWord, usSentence)}
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
        {line("英音", gbWord, gbSentence)}
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
        音标母带：未安装静态录音包，音素以例词慢读示范（不用 TTS
        合成单音标）；将来可接入授权清晰的标准录音包。
      </p>
      <WordAudioPackPanel />
      <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
        句子层：整句与例句用系统 TTS 自然语速朗读，读出连读弱读与语调；
        英音单词维持系统自然声音选音（英音音频包未做）。
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          aria-label="试听美音单词 water"
          onClick={() => speakWord("water", "en-US")}
          className="min-h-11 rounded-full bg-[var(--surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--accent)]"
        >
          试听单词 water
        </button>
        <button
          type="button"
          aria-label="试听美音句子"
          onClick={() =>
            speakSentence("The water in the city is cold today.", "en-US")
          }
          className="min-h-11 rounded-full bg-[var(--surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--accent)]"
        >
          试听句子
        </button>
      </div>
    </div>
  );
}

function StatCell({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[20px] bg-[var(--surface)] p-4">
      <p className="text-[28px] font-bold leading-tight tracking-tight">{value}</p>
      <p className="mt-0.5 text-sm text-[var(--dim)]">{label}</p>
      {sub && <p className="text-xs text-[var(--dim)]">{sub}</p>}
    </div>
  );
}


const CONFIDENCE_TEXT: Record<string, string> = {
  low: "忘了 · 置信低",
  midLow: "模糊 · 置信中低",
  midHigh: "记得 · 置信中高",
  high: "秒懂 · 置信高",
};
const KIND_TEXT: Record<string, string> = {
  word: "单词",
  chunk: "词块",
  pattern: "句型",
};

/**
 * 旧排期透明化：preview first, align only after explicit
 * confirmation, whole batch undoable。在底部「数据与维护」折叠区，
 * 旧排期为 0 时整块隐藏。
 */
function LegacyAndExport({ onNotice }: { onNotice: (text: string) => void }) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const preview = useQuery({
    queryKey: ["legacy-preview", today],
    queryFn: () =>
      api.getLegacySchedulePreview({
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const [confirmAlign, setConfirmAlign] = useState(false);
  const [alignedLogIds, setAlignedLogIds] = useState<number[]>([]);
  const align = useMutation({
    mutationFn: () =>
      api.alignLegacySchedules({ localDate: today, confirm: true }),
    onSuccess: (data) => {
      setConfirmAlign(false);
      setAlignedLogIds(data.logIds);
      onNotice(
        `已把 ${data.aligned} 条旧排期对齐新模型（保留原决策日，只换算间隔）。整批可撤销，之后重新评分的条目撤销时会跳过。`,
      );
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`对齐失败：${e.message}`),
  });
  const undoAlign = useMutation({
    mutationFn: () => api.undoLegacyAlignment({ logIds: alignedLogIds }),
    onSuccess: (data) => {
      setAlignedLogIds([]);
      onNotice(
        `已撤销对齐：恢复 ${data.restored} 条${data.skipped ? `，跳过 ${data.skipped} 条（对齐后已重新评分/流转，不覆盖新进度）` : ""}。`,
      );
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`撤销对齐失败：${e.message}`),
  });
  const dateText = (iso: string) =>
    new Date(iso).toLocaleDateString("zh-CN", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
  // 旧排期为 0 整块隐藏（刚对齐完可撤销时保留）。
  if (preview.data && preview.data.total === 0 && alignedLogIds.length === 0) {
    return null;
  }
  return (
    <div className="mt-4">
      <SectionTitle>旧排期对齐</SectionTitle>
      <div className="space-y-4 rounded-[16px] bg-[var(--surface)] p-4">
        {preview.isPending ? (
          <p className="text-sm text-[var(--dim)]">正在核对旧排期…</p>
        ) : preview.error ? (
          <p className="text-sm text-[var(--danger)]">
            旧排期核对失败：{preview.error.message}
            <button
              type="button"
              onClick={() => preview.refetch()}
              className="ml-2 min-h-11 font-semibold underline underline-offset-4"
            >
              重试
            </button>
          </p>
        ) : preview.data.total === 0 ? (
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            没有旧排期
          </p>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              有 <strong className="text-[var(--text)]">{preview.data.total} 条</strong>
              旧排期（单词 {preview.data.words} · 词块 {preview.data.chunks} · 句型{" "}
              {preview.data.patterns}）。对齐后抽查日延后 {preview.data.later} 条、提前{" "}
              {preview.data.earlier} 条、不变 {preview.data.same} 条
              {preview.data.immediateDue > 0
                ? `，其中 ${preview.data.immediateDue} 条对齐后立即到期`
                : ""}
              {preview.data.bookMoves > 0
                ? `，${preview.data.bookMoves} 条会按置信档换本`
                : "，不换本"}
              。
            </p>
            <ul className="divide-y-[0.5px] divide-[var(--border)] text-sm">
              {preview.data.samples.map((sample) => (
                <li key={`${sample.kind}-${sample.itemId}`} className="py-2">
                  <span className="headword font-semibold">{sample.title}</span>
                  <span className="text-[var(--dim)]">
                    {" "}
                    · {KIND_TEXT[sample.kind] ?? sample.kind} ·{" "}
                    {CONFIDENCE_TEXT[sample.confidence] ?? sample.confidence} ·
                    现间隔 {sample.currentIntervalDays} 天（{dateText(sample.currentDueAt)}
                    抽查）→ 对齐 {sample.alignedIntervalDays} 天（
                    {dateText(sample.alignedDueAt)}抽查）
                  </span>
                </li>
              ))}
            </ul>
            {!confirmAlign ? (
              <button
                type="button"
                onClick={() => setConfirmAlign(true)}
                className="min-h-12 w-full rounded-[14px] bg-[var(--accent-soft)] px-4 py-2.5 font-semibold text-[var(--accent)]"
              >
                对齐这 {preview.data.total} 条
              </button>
            ) : (
              <div
                className="rounded-[14px] bg-[var(--amber-soft)] p-3.5 text-sm leading-relaxed text-[var(--amber)]"
                role="alert"
              >
                确认对齐 {preview.data.total} 条？整批可撤销。
                <span className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={align.isPending}
                    onClick={() => align.mutate()}
                    className="min-h-11 flex-1 rounded-[10px] bg-[var(--accent)] px-3 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    {align.isPending ? "对齐中…" : "确认对齐"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAlign(false)}
                    className="min-h-11 flex-1 rounded-[10px] bg-[var(--surface)] px-3 py-2 font-semibold text-[var(--text)]"
                  >
                    取消
                  </button>
                </span>
              </div>
            )}
          </>
        )}
        {alignedLogIds.length > 0 && (
          <button
            type="button"
            disabled={undoAlign.isPending}
            onClick={() => undoAlign.mutate()}
            className="min-h-12 w-full rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold disabled:opacity-50"
          >
            {undoAlign.isPending ? "撤销中…" : "撤销刚才的整批对齐"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * 源码与数据备份：在底部「数据与维护」折叠区。源码 ZIP 为
 * 构建时打包的静态资源；JSON 备份走 exportProgressData（全表、
 * 带版本号、含会话快照标注），恢复走 preview/restore/undo。
 */
function SourceAndBackup({ onNotice }: { onNotice: (text: string) => void }) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingJson, setPendingJson] = useState("");
  const [pendingName, setPendingName] = useState("");
  const [strategy, setStrategy] = useState<"skip" | "overwrite">("skip");
  const snapshot = useQuery({
    queryKey: ["backup-snapshot"],
    queryFn: () => api.getLatestBackupSnapshot({}),
  });
  const exportData = useMutation({
    mutationFn: () => api.exportProgressData({ localDate: today }),
    onSuccess: (data) => {
      const blob = new Blob([data.json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotice(
        `备份已下载（版本 ${data.version}）· 课程 ${data.counts.courses ?? 0} 门 · 日志 ${data.counts.reviewLog ?? 0} 条 · 错误 ${data.counts.errorLog ?? 0} 条`,
      );
    },
    onError: (e) => onNotice(`导出失败：${e.message}`),
  });
  const preview = useMutation({
    mutationFn: (json: string) => api.previewBackup({ json }),
    onError: (e) => {
      setPendingJson("");
      onNotice(`备份预览失败：${e.message}`);
    },
  });
  const restore = useMutation({
    mutationFn: () =>
      api.restoreBackup({ json: pendingJson, strategy, localDate: today }),
    onSuccess: (res) => {
      setPendingJson("");
      setPendingName("");
      preview.reset();
      onNotice(
        `恢复完成：新增 ${res.inserted} 条 · 覆盖 ${res.overwritten} 条 · 跳过 ${res.skipped} 条。恢复前已自动快照，可撤销。`,
      );
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`恢复失败：${e.message}`),
  });
  const undo = useMutation({
    mutationFn: (snapshotId: string) => api.undoRestore({ snapshotId }),
    onSuccess: () => {
      onNotice("已撤销恢复，回到恢复前原状。");
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`撤销恢复失败：${e.message}`),
  });
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 30_000_000) {
      onNotice("备份文件超过 30MB，无法恢复");
      return;
    }
    try {
      const text = await file.text();
      setPendingName(file.name);
      setPendingJson(text);
      setStrategy("skip");
      preview.mutate(text);
    } catch {
      onNotice("读取备份文件失败，请重新选择");
    }
  };
  const previewData = preview.data;
  return (
    <div>
      <SectionTitle>源码与数据备份</SectionTitle>
      <div className="rounded-[16px] bg-[var(--surface)] p-4">
        <a
          href={sourceZipUrl}
          download="english-learning-app-source.zip"
          aria-label="下载应用源码 ZIP"
          onClick={() =>
            onNotice("下载已开始")
          }
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] px-4 py-3 text-[17px] font-semibold text-[var(--on-accent)]"
        >
          <Download size={18} aria-hidden="true" />
          下载应用源码 ZIP
        </a>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          含源码与词库数据集，不含学习数据与密钥。
        </p>
        <button
          type="button"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
          className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold disabled:opacity-50"
        >
          {exportData.isPending ? "生成中…" : "导出进度备份 JSON"}
        </button>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          全部课程与自定义词条、进度、日志、诊断、错误日志、阅读记录、主动标记与周复盘调整，含未完成会话快照（不含词库）。
        </p>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          aria-label="选择备份 JSON 文件恢复"
          className="hidden"
          onChange={(e) => {
            void pickFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={preview.isPending || restore.isPending}
          aria-label="从备份文件恢复进度"
          onClick={() => fileRef.current?.click()}
          className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold disabled:opacity-50"
        >
          {preview.isPending ? "读取备份中…" : "从备份恢复…"}
        </button>
        {previewData && pendingJson && (
          <div className="mt-3 rounded-[14px] bg-[var(--fill)] p-3.5" aria-label="恢复预览">
            <p className="text-sm font-semibold">
              {pendingName || "备份文件"} · 版本 {previewData.version}
              {previewData.legacy ? "（旧版，兼容导入）" : ""}
            </p>
            <p className="mt-0.5 text-[13px] text-[var(--dim)]">
              {previewData.exportedLocalDate ? `导出于 ${previewData.exportedLocalDate} · ` : ""}
              共 {previewData.totalRows.toLocaleString()} 条 · 与现有冲突 {previewData.totalConflicts.toLocaleString()} 条
              {previewData.includesSessionState ? " · 含会话快照" : ""}
            </p>
            <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[13px] text-[var(--dim)]">
              {previewData.tables
                .filter((t) => t.count > 0)
                .map((t) => (
                  <li key={t.key} className="flex justify-between gap-2">
                    <span>{t.label}</span>
                    <span className="tabular-nums">
                      {t.count}
                      {t.conflicts > 0 ? `（冲突 ${t.conflicts}）` : ""}
                    </span>
                  </li>
                ))}
            </ul>
            <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="冲突策略">
              <button
                type="button"
                aria-pressed={strategy === "skip"}
                aria-label="冲突策略：跳过已存在"
                onClick={() => setStrategy("skip")}
                className={`min-h-11 rounded-[12px] px-2 text-sm font-semibold ${strategy === "skip" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
              >
                跳过已存在
              </button>
              <button
                type="button"
                aria-pressed={strategy === "overwrite"}
                aria-label="冲突策略：覆盖已有进度"
                onClick={() => setStrategy("overwrite")}
                className={`min-h-11 rounded-[12px] px-2 text-sm font-semibold ${strategy === "overwrite" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
              >
                覆盖已有进度
              </button>
            </div>
            <p className="mt-1.5 text-[13px] text-[var(--dim)]">
              {strategy === "skip"
                ? "只补备份里有、现在没有的条目，现有进度不动。"
                : "冲突条目以备份为准，备份里没有的现有条目保留。"}
              恢复前自动快照，可整批撤销。
            </p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={restore.isPending}
                aria-label="确认恢复这份备份"
                onClick={() => restore.mutate()}
                className="min-h-12 flex-1 rounded-[12px] bg-[var(--accent)] font-semibold text-[var(--on-accent)] disabled:opacity-50"
              >
                {restore.isPending ? "恢复中…" : "确认恢复"}
              </button>
              <button
                type="button"
                aria-label="取消恢复"
                onClick={() => {
                  setPendingJson("");
                  setPendingName("");
                  preview.reset();
                }}
                className="min-h-12 flex-1 rounded-[12px] bg-[var(--surface)] font-semibold"
              >
                取消
              </button>
            </div>
          </div>
        )}
        {snapshot.data?.snapshot && !pendingJson && (
          <button
            type="button"
            disabled={undo.isPending}
            aria-label={`撤销上次恢复，回到${snapshot.data.snapshot.label}原状`}
            onClick={() => undo.mutate(snapshot.data.snapshot?.id as string)}
            className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold disabled:opacity-50"
          >
            {undo.isPending ? "撤销中…" : `撤销上次恢复（${snapshot.data.snapshot.label}）`}
          </button>
        )}
      </div>
    </div>
  );
}


type GovCategory = "orphans" | "deletedBatches" | "expiredSnapshots" | "duplicateRefs" | "classification";

/**
 * 治理清理（批3 + 课程审核定版）：先预览清单再选类清理，清理前
 * 自动全量快照，可整批撤销。孤儿条目只有无任何进度/标记才删，
 * 有进度的保留并标注来源旧课；同名话题/场景卡合并走课程治理。
 */
function GovernanceCleanup({ onNotice }: { onNotice: (text: string) => void }) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const [selected, setSelected] = useState<Set<GovCategory>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [doneSnapshot, setDoneSnapshot] = useState<string | null>(null);
  const preview = useMutation({
    mutationFn: () => api.getGovernancePreview({ localDate: today }),
    onError: (e) => onNotice(`治理预览失败：${e.message}`),
  });
  const cleanup = useMutation({
    mutationFn: () =>
      api.applyGovernanceCleanup({ localDate: today, categories: [...selected] }),
    onSuccess: (res) => {
      setConfirming(false);
      setDoneSnapshot(res.snapshotId);
      onNotice(
        `治理清理完成：删除无进度孤儿 ${res.orphans} · 保留有进度孤儿 ${res.orphansRetained} · 已删批次 ${res.deletedBatches} · 过期快照 ${res.expiredSnapshots} · 重复引用 ${res.duplicateRefs} · 分类校正 ${res.classification}。清理前已快照，可整批撤销。`,
      );
      preview.reset();
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`治理清理失败：${e.message}`),
  });
  const undo = useMutation({
    mutationFn: (snapshotId: string) => api.undoRestore({ snapshotId }),
    onSuccess: () => {
      setDoneSnapshot(null);
      onNotice("已撤销治理清理，回到清理前原状。");
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`撤销治理清理失败：${e.message}`),
  });
  const courseGov = useMutation({
    mutationFn: () => api.applyCourseGovernanceDecisions({ localDate: today }),
    onSuccess: (res) => {
      setDoneSnapshot(res.snapshotId);
      const merged = res.sameNameMerged.filter((g) => g.outcome === "merged").length;
      const cleaned = res.sameNameMerged.length - merged;
      onNotice(
        `课程治理完成：同名卡合并 ${merged} 组 · 直接清理 ${cleaned} 组 · 删除无进度孤儿 ${res.orphansDeleted} · 保留有进度孤儿 ${res.orphansRetained}${res.retainedSample.length ? `（${res.retainedSample.slice(0, 3).join("、")}）` : ""} · 注释记音更新 ${res.ipaNotesUpdated} 处。执行前已快照，可整批撤销。`,
      );
      preview.reset();
      queryClient.invalidateQueries();
    },
    onError: (e) => onNotice(`课程治理失败：${e.message}`),
  });
  const data = preview.data;
  const rows: { key: GovCategory; label: string; count: number; detail: string }[] = data
    ? [
        {
          key: "orphans",
          label: "孤儿自定义条目",
          count: data.orphanItems.deletable,
          detail:
            data.orphanItems.count > 0
              ? `无课程引用共 ${data.orphanItems.count} 条：无进度可删 ${data.orphanItems.deletable} 条，有进度保留并标注来源 ${data.orphanItems.retained} 条${data.orphanItems.sample.length ? `：${data.orphanItems.sample.slice(0, 8).map((i) => i.hasProgress ? `${i.title}（保留·${i.sourceLabel}）` : i.title).join("、")}${data.orphanItems.count > 8 ? "…" : ""}` : ""}`
              : "无课程引用的自定义条目",
        },
        { key: "deletedBatches", label: "已删课程的导入批次", count: data.deletedBatches.count, detail: "课程已不存在的导入记录" },
        { key: "expiredSnapshots", label: "过期备份快照", count: data.expiredSnapshots.count, detail: "已撤销或超过 30 天且非最新一份" },
        { key: "duplicateRefs", label: "重复课程引用", count: data.duplicateRefs, detail: "同课同条目多余引用，保留最早一条" },
        {
          key: "classification",
          label: "分类轴矛盾",
          count: data.classificationFixes.count,
          detail: data.classificationFixes.sample.slice(0, 3).join("；") || "课程/条目类型、角色、技能链对账",
        },
      ]
    : [];
  const toggle = (key: GovCategory) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="mt-6">
      <SectionTitle>治理清理</SectionTitle>
      <div className="rounded-[16px] bg-[var(--surface)] p-4">
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          先看清单再选类清理；清理前自动全量快照，可整批撤销，不选的类别不动。
        </p>
        {!data ? (
          <button
            type="button"
            disabled={preview.isPending}
            aria-label="预览治理清理清单"
            onClick={() => preview.mutate()}
            className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold disabled:opacity-50"
          >
            {preview.isPending ? "统计中…" : "预览清理清单"}
          </button>
        ) : (
          <>
            <ul className="mt-2 divide-y-[0.5px] divide-[var(--border)]">
              {rows.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    disabled={row.count === 0}
                    aria-pressed={selected.has(row.key)}
                    aria-label={`${row.label} ${row.count} 条${row.count === 0 ? "，无可清理" : selected.has(row.key) ? "，已选清理" : "，点按选择清理"}`}
                    onClick={() => toggle(row.key)}
                    className="flex min-h-12 w-full items-center gap-2.5 py-2 text-left disabled:opacity-45"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold ${selected.has(row.key) ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--fill)] text-[var(--dim)]"}`}
                    >
                      {selected.has(row.key) ? "✓" : ""}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">
                        {row.label} <span className="tabular-nums">{row.count}</span>
                      </span>
                      <span className="block text-[13px] leading-snug text-[var(--dim)]">{row.detail}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {rows.every((r) => r.count === 0) ? (
              <p className="mt-2 text-sm font-semibold text-[var(--green)]" role="status">
                没有可清理项，账本干净。
              </p>
            ) : !confirming ? (
              <button
                type="button"
                disabled={selected.size === 0}
                aria-label={`清理所选 ${selected.size} 类`}
                onClick={() => setConfirming(true)}
                className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-50"
              >
                清理所选 {selected.size} 类…
              </button>
            ) : (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={cleanup.isPending}
                  aria-label="确认执行治理清理，清理前自动快照"
                  onClick={() => cleanup.mutate()}
                  className="min-h-12 flex-1 rounded-[12px] bg-[var(--danger-fill)] font-semibold text-white disabled:opacity-50"
                >
                  {cleanup.isPending ? "清理中…" : "确认清理（先快照）"}
                </button>
                <button
                  type="button"
                  aria-label="取消治理清理"
                  onClick={() => setConfirming(false)}
                  className="min-h-12 flex-1 rounded-[12px] bg-[var(--fill)] font-semibold"
                >
                  取消
                </button>
              </div>
            )}
          </>
        )}
        {data && data.sameNameCards.count > 0 && (
          <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]" role="status">
            同名话题/场景卡 {data.sameNameCards.count} 组待合并（{data.sameNameCards.sample.slice(0, 5).join("、")}
            {data.sameNameCards.count > 5 ? "…" : ""}）：以现行口语产出卡为准，旧卡进度合并后清理。
          </p>
        )}
        <button
          type="button"
          disabled={courseGov.isPending}
          aria-label="执行课程治理：同名卡合并、无进度孤儿删除、注释记音改美式，执行前自动快照"
          onClick={() => courseGov.mutate()}
          className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent-soft)] px-4 py-2.5 font-semibold text-[var(--accent)] disabled:opacity-50"
        >
          {courseGov.isPending ? "课程治理中…" : "执行课程治理（同名合并 · 孤儿处置 · 记音）"}
        </button>
        {doneSnapshot && (
          <button
            type="button"
            disabled={undo.isPending}
            aria-label="撤销刚才的治理清理"
            onClick={() => undo.mutate(doneSnapshot)}
            className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold disabled:opacity-50"
          >
            {undo.isPending ? "撤销中…" : "撤销刚才的治理清理"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * 「我的」极简：学习设置（每日量只读汇总 + 偏好五项 + 负荷一行）与
 * 统计在前，弹性计划降为统计区一行参考，源码备份/旧排期/危险区
 * 收进底部「数据与维护」折叠区。每日量真值在课程，点汇总跳课程详情改。
 */
export function Me({
  settings,
  onOpenCourse,
  onOpenItem,
  onOpenAssessment,
  onOpenAnchor,
}: {
  settings: Settings;
  onOpenCourse: (courseId: string) => void;
  onOpenItem?: (kind: string, itemId: string) => void;
  onOpenAssessment?: () => void;
  onOpenAnchor?: (anchor: KnowledgeAnchor) => void;
}) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const stats = useQuery({
    queryKey: ["stats", today],
    queryFn: () => api.getStats({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
  });
  const coursesQuery = useQuery({
    queryKey: ["courses", today],
    queryFn: () =>
      api.listCourses({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
  });
  const currentCourse = coursesQuery.data?.courses.find(
    (c) => c.id === coursesQuery.data?.currentCourseId && !c.archived,
  );
  // 与今日页同一口径的本课今日新词/到期，负荷汇总与今日数字一致。
  const courseToday = useQuery({
    queryKey: ["course-today", currentCourse?.id ?? "", today],
    queryFn: () =>
      api.getCourseToday({
        courseId: currentCourse?.id as string,
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    enabled: Boolean(currentCourse?.id),
  });
  const [form, setForm] = useState<Settings>(settings);
  const [raw, setRaw] = useState<Record<NumericKey, string>>({
    dailyMinutes: String(settings.dailyMinutes),
    reviewCap: String(settings.reviewCap),
  });
  const [notice, setNotice] = useTransientNotice();
  const [confirmReset, setConfirmReset] = useState(false);

  // Accent saves immediately (below) and refreshes the settings prop;
  // sync only the accent so unsaved edits in other fields survive it.
  useEffect(() => {
    setForm((f) => ({ ...f, accent: settings.accent }));
  }, [settings.accent]);
  useEffect(() => {
    setForm((f) => ({ ...f, phonicsEnabled: settings.phonicsEnabled }));
  }, [settings.phonicsEnabled]);
  useEffect(() => {
    setForm((f) => ({ ...f, learningIntensity: settings.learningIntensity }));
  }, [settings.learningIntensity]);
  useEffect(() => {
    setForm((f) => ({ ...f, readStepEnabled: settings.readStepEnabled }));
  }, [settings.readStepEnabled]);
  useEffect(() => {
    setForm((f) => ({ ...f, autoReadEnabled: settings.autoReadEnabled }));
  }, [settings.autoReadEnabled]);
  useEffect(() => {
    setForm((f) => ({ ...f, reviewWeekday: settings.reviewWeekday }));
  }, [settings.reviewWeekday]);
  useEffect(() => {
    setForm((f) => ({ ...f, sentenceParseEnabled: settings.sentenceParseEnabled }));
  }, [settings.sentenceParseEnabled]);
  // Numeric settings can change outside this form: sync when saved
  // values actually change.
  useEffect(() => {
    setForm((f) => ({
      ...f,
      dailyMinutes: settings.dailyMinutes,
      reviewCap: settings.reviewCap,
    }));
    setRaw({
      dailyMinutes: String(settings.dailyMinutes),
      reviewCap: String(settings.reviewCap),
    });
  }, [settings.dailyMinutes, settings.reviewCap]);

  // Every setting saves itself: switches/segments immediately, numeric
  // fields debounced after typing/stepping. No 保存 button anywhere.
  const saveTimers = useRef<Record<string, number>>({});
  const instantSave = useMutation({
    mutationFn: (args: Parameters<typeof api.updateSettings>[0]) =>
      api.updateSettings(args),
    onSuccess: () => {
      setNotice("设置已自动保存。");
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`保存失败：${e.message}`),
  });
  const saveNumericSoon = (key: NumericKey, value: number) => {
    window.clearTimeout(saveTimers.current[key]);
    saveTimers.current[key] = window.setTimeout(() => {
      instantSave.mutate({ [key]: value });
    }, 650);
  };

  // 主攻口音 switches take effect immediately everywhere (shared store)
  // and persist right away — no need to tap 保存设置. On failure the
  // previous accent is restored so UI and stored setting never disagree.
  const saveAccent = useMutation({
    mutationFn: (accent: Accent) => api.updateSettings({ accent }),
    onSuccess: (data) => {
      setPrimaryAccent(data.settings.accent);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      setNotice(
        `主攻口音已切换为${data.settings.accent === "en-GB" ? "英音" : "美音"}，卡面高亮与例句朗读已跟随。`,
      );
    },
    onError: (e, accent) => {
      const previous = accent === "en-GB" ? "en-US" : "en-GB";
      setPrimaryAccent(previous);
      setForm((f) => ({ ...f, accent: previous }));
      setNotice(`口音保存失败，已恢复原设置：${e.message}`);
    },
  });

  const chooseAccent = (accent: Accent) => {
    if (accent === form.accent || saveAccent.isPending) return;
    setForm((f) => ({ ...f, accent }));
    setPrimaryAccent(accent);
    saveAccent.mutate(accent);
  };

  // 自然拼读开关同样立即生效并保存（开关只在这里，卡面不放）。
  const savePhonics = useMutation({
    mutationFn: (next: boolean) => api.updateSettings({ phonicsEnabled: next }),
    onSuccess: (data) => {
      setPhonicsEnabled(data.settings.phonicsEnabled);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      setNotice(
        data.settings.phonicsEnabled
          ? "自然拼读已打开：学新词、复习展开后、详情与词块卡显示音节拆分。"
          : "自然拼读已关闭：词头恢复普通显示。",
      );
    },
    onError: (e, next) => {
      setPhonicsEnabled(!next);
      setForm((f) => ({ ...f, phonicsEnabled: !next }));
      setNotice(`自然拼读开关保存失败，已恢复原设置：${e.message}`);
    },
  });

  const choosePhonics = (next: boolean) => {
    if (next === form.phonicsEnabled || savePhonics.isPending) return;
    setForm((f) => ({ ...f, phonicsEnabled: next }));
    setPhonicsEnabled(next);
    savePhonics.mutate(next);
  };

  // 五步强度与读步开关同样立即保存，负荷估算随表单实时重算。
  const saveIntensity = useMutation({
    mutationFn: (learningIntensity: Settings["learningIntensity"]) =>
      api.updateSettings({ learningIntensity }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      setNotice(
        data.settings.learningIntensity === "auto"
          ? "学习强度已设为自动按深度：D1 学+选、D2 学读选拼、D3 五步+造句。"
          : `学习强度已固定为 ${data.settings.learningIntensity}，学习卡上仍可单题改档。`,
      );
    },
    onError: (e, next) => {
      setForm((f) => ({ ...f, learningIntensity: settings.learningIntensity }));
      setNotice(`学习强度保存失败，已恢复原设置：${e.message}`);
      void next;
    },
  });
  const chooseIntensity = (next: Settings["learningIntensity"]) => {
    if (next === form.learningIntensity || saveIntensity.isPending) return;
    setForm((f) => ({ ...f, learningIntensity: next }));
    saveIntensity.mutate(next);
  };
  const saveReadStep = useMutation({
    mutationFn: (readStepEnabled: boolean) =>
      api.updateSettings({ readStepEnabled }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      setNotice(
        data.settings.readStepEnabled
          ? "读步已打开：D2/D3 会进入跟读评分（不支持识别时录音回放+自评）。"
          : "读步已关闭：D2/D3 自动跳过读步且不计跳步惩罚，负荷估算已下调。",
      );
    },
    onError: (e, next) => {
      setForm((f) => ({ ...f, readStepEnabled: !next }));
      setNotice(`读步开关保存失败，已恢复原设置：${e.message}`);
    },
  });
  const chooseReadStep = (next: boolean) => {
    if (next === form.readStepEnabled || saveReadStep.isPending) return;
    setForm((f) => ({ ...f, readStepEnabled: next }));
    saveReadStep.mutate(next);
  };

  const saveAutoRead = useMutation({
    mutationFn: (autoReadEnabled: boolean) =>
      api.updateSettings({ autoReadEnabled }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      setNotice(
        data.settings.autoReadEnabled
          ? "学步自动朗读已打开：进入学步或展开时自动读一遍整词。"
          : "学步自动朗读已关闭：点整词或发音按钮手动听。",
      );
    },
    onError: (e, next) => {
      setForm((f) => ({ ...f, autoReadEnabled: !next }));
      setNotice(`自动朗读开关保存失败，已恢复原设置：${e.message}`);
    },
  });
  const chooseAutoRead = (next: boolean) => {
    if (next === form.autoReadEnabled || saveAutoRead.isPending) return;
    setForm((f) => ({ ...f, autoReadEnabled: next }));
    saveAutoRead.mutate(next);
  };

  // 每周复习日：当天只复习不推新词（今日页明示，可一键恢复原量）。
  const saveReviewWeekday = useMutation({
    mutationFn: (reviewWeekday: number | null) =>
      api.updateSettings({ reviewWeekday }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
      const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      setNotice(
        data.settings.reviewWeekday === null
          ? "复习日已关闭：每天照常推新词。"
          : `复习日设为${names[data.settings.reviewWeekday]}：当天只复习不推新词，今日页可一键恢复。`,
      );
    },
    onError: (e) => {
      setForm((f) => ({ ...f, reviewWeekday: settings.reviewWeekday }));
      setNotice(`复习日保存失败，已恢复原设置：${e.message}`);
    },
  });
  const chooseReviewWeekday = (next: number | null) => {
    if (next === form.reviewWeekday || saveReviewWeekday.isPending) return;
    setForm((f) => ({ ...f, reviewWeekday: next }));
    saveReviewWeekday.mutate(next);
  };

  const saveSentenceParse = useMutation({
    mutationFn: (sentenceParseEnabled: boolean) =>
      api.updateSettings({ sentenceParseEnabled }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      setNotice(
        data.settings.sentenceParseEnabled
          ? "例句成分标注已打开：详情例句标主语/谓语/宾语。"
          : "例句成分标注已关闭。",
      );
    },
    onError: (e, next) => {
      setForm((f) => ({ ...f, sentenceParseEnabled: !next }));
      setNotice(`成分标注保存失败，已恢复原设置：${e.message}`);
    },
  });
  const chooseSentenceParse = (next: boolean) => {
    if (next === form.sentenceParseEnabled || saveSentenceParse.isPending) return;
    setForm((f) => ({ ...f, sentenceParseEnabled: next }));
    saveSentenceParse.mutate(next);
  };

  const reset = useMutation({
    mutationFn: () => api.resetProgress({ confirm: true }),
    onSuccess: () => {
      setConfirmReset(false);
      setNotice("进度已清空，可以重新诊断、重新开始。");
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(`清空失败：${e.message}`),
  });

  const fieldError = (key: NumericKey): string => {
    const text = raw[key].trim();
    const range = FIELD_RANGES[key];
    if (!text) return `不能为空，请输入 ${range.min}–${range.max} 的整数`;
    if (!/^\d+$/.test(text)) return `请输入 ${range.min}–${range.max} 的整数`;
    const value = Number(text);
    if (value < range.min || value > range.max)
      return `范围 ${range.min}–${range.max} ${range.unit}，当前 ${value} 超出`;
    return "";
  };
  const numericKeys = Object.keys(FIELD_RANGES) as NumericKey[];
  const hasFieldErrors = numericKeys.some((key) => fieldError(key));
  const todayNew =
    courseToday.data?.todayNew ?? currentCourse?.dailyAmount ?? 0;
  const dueToday = courseToday.data?.due ?? currentCourse?.due ?? 0;
  const load = courseLoadEstimate(form, {
    currentId: currentCourse?.id ?? null,
    currentTodayNew: todayNew,
    due: dueToday,
    courses: coursesQuery.data?.courses ?? [],
  });
  const numberField = (
    label: string,
    key: NumericKey,
    hint: string,
    icon: React.ReactNode,
    iconCls: string,
  ) => {
    const range = FIELD_RANGES[key];
    const error = fieldError(key);
    return (
      <div className="flex min-h-[56px] items-center gap-3 px-4 py-2">
        <span
          className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] text-white ${iconCls}`}
          aria-hidden="true"
        >
          {icon}
        </span>
        <label htmlFor={`set-${key}`} className="min-w-0 flex-1">
          <span className="block text-[17px] leading-snug">{label}</span>
          <span
            className={`block text-[13px] leading-snug ${error ? "font-medium text-[var(--danger)]" : "text-[var(--dim)]"}`}
            role={error ? "alert" : undefined}
          >
            {error || `${hint}（${range.min}–${range.max}）`}
          </span>
        </label>
        <input
          id={`set-${key}`}
          aria-label={label}
          aria-invalid={Boolean(error)}
          type="number"
          inputMode="numeric"
          min={range.min}
          max={range.max}
          step={1}
          value={raw[key]}
          onChange={(e) => {
            const text = e.target.value;
            setRaw((r) => ({ ...r, [key]: text }));
            const value = Number(text);
            if (/^\d+$/.test(text.trim()) && value >= range.min && value <= range.max) {
              setForm((f) => ({ ...f, [key]: value }));
              saveNumericSoon(key, value);
            }
          }}
          className={`w-14 shrink-0 bg-transparent text-right text-[17px] outline-none ${error ? "font-semibold text-[var(--danger)]" : "text-[var(--dim)]"}`}
        />
        <span className="flex shrink-0 flex-col">
          <button
            type="button"
            aria-label={`${label}增加`}
            onClick={() => {
              const value = Math.min(range.max, form[key] + 1);
              setForm((f) => ({ ...f, [key]: value }));
              setRaw((r) => ({ ...r, [key]: String(value) }));
              saveNumericSoon(key, value);
            }}
            className="flex min-h-7 min-w-9 items-center justify-center rounded-t-[8px] bg-[var(--fill)] text-[var(--accent)]"
          >
            +
          </button>
          <button
            type="button"
            aria-label={`${label}减少`}
            onClick={() => {
              const value = Math.max(range.min, form[key] - 1);
              setForm((f) => ({ ...f, [key]: value }));
              setRaw((r) => ({ ...r, [key]: String(value) }));
              saveNumericSoon(key, value);
            }}
            className="flex min-h-7 min-w-9 items-center justify-center rounded-b-[8px] bg-[var(--fill)] text-[var(--accent)]"
          >
            −
          </button>
        </span>
      </div>
    );
  };

  return (
    <div className="px-4 pb-28 sm:px-6 md:pb-12 lg:px-8">
      <h1 className="large-title pt-3">我的</h1>
      
      <div className="md:grid md:grid-cols-2 md:items-start md:gap-x-6 md:gap-y-7 lg:gap-x-8">
      {notice && (
        <p role="status" className="mt-3 rounded-[14px] bg-[var(--green-soft)] p-3.5 text-sm text-[var(--green)] md:col-span-2 md:mt-5">
          {notice}
        </p>
      )}

      {stats.isPending ? (
        <div className="md:col-span-2">
          <Loading />
        </div>
      ) : stats.error ? (
        <div className="md:col-span-2">
          <ErrorState message={stats.error.message} onRetry={() => stats.refetch()} />
        </div>
      ) : (
        <div className="mt-6 md:col-span-2 md:mt-5">
          <SectionTitle>学习概览</SectionTitle>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
            <StatCell
              label="连续学习"
              value={`${stats.data.totals.streak} 天`}
              sub="含复习、词块、句型与测验"
            />
            <StatCell
              label="已学单词"
              value={stats.data.totals.learnedWords.toLocaleString()}
              sub={`生词本 ${stats.data.totals.newBookWords} · 熟词本 ${stats.data.totals.knownBookWords}（已确认 ${stats.data.totals.masteredWords}）`}
            />
            <StatCell
              label="词块进度"
              value={`${stats.data.totals.chunksStarted} / ${stats.data.totals.totalChunks.toLocaleString()}`}
              sub={`生词本 ${stats.data.totals.newBookChunks} · 熟词本 ${stats.data.totals.knownBookChunks}`}
            />
            <StatCell
              label="句型进度"
              value={`${stats.data.totals.patternsStarted} / ${stats.data.totals.totalPatterns}`}
              sub={`搭配 ${stats.data.totals.collocationPatternsStarted}/${stats.data.totals.totalCollocationPatterns} · 语法 ${stats.data.totals.grammarPatternsStarted}/${stats.data.totals.totalGrammarPatterns} · 生词本 ${stats.data.totals.newBookPatterns} · 熟词本 ${stats.data.totals.knownBookPatterns}`}
            />
            <StatCell
              label="任务课"
              value={`${stats.data.totals.taskLearned} / ${stats.data.totals.taskTotal}`}
              sub={`产出 ${stats.data.totals.taskOutputs} 次 · 口语 ${stats.data.totals.taskSpeaking} · 写作 ${stats.data.totals.taskWriting}`}
            />
            <StatCell
              label="抽查通过率"
              value={
                stats.data.totals.reviewAccuracy === null
                  ? "—"
                  : `${Math.round(stats.data.totals.reviewAccuracy * 100)}%`
              }
              sub={
                stats.data.totals.quizAccuracy === null
                  ? `累计正式抽查 ${stats.data.totals.totalReviews} 次`
                  : `测验正确率 ${Math.round(stats.data.totals.quizAccuracy * 100)}% · 累计正式抽查 ${stats.data.totals.totalReviews} 次`
              }
            />
          </div>

        </div>
      )}

      <ReviewCenter onOpenItem={onOpenItem} onOpenAnchor={onOpenAnchor} />

      <div className="mt-8 md:mt-0">
        <SectionTitle>学习设置</SectionTitle>
        <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
          {/* 每日量只读汇总：真值在课程，点按跳课程详情改 */}
          <button
            type="button"
            disabled={!currentCourse}
            onClick={() => currentCourse && onOpenCourse(currentCourse.id)}
            aria-label={
              currentCourse
                ? `当前课程 ${currentCourse.name} 每日 ${currentCourse.dailyAmount} 条，在学合计 ${load.activeDailyTotal} 条每天，负荷约 ${load.estimatedMinutes} 分钟。点按到课程详情调整每日量`
                : "暂无当前课程"
            }
            className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left disabled:opacity-60"
          >
            <span
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#007aff] text-white"
              aria-hidden="true"
            >
              <GraduationCap size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[17px] leading-snug">
                {currentCourse
                  ? `「${currentCourse.name}」每日 ${currentCourse.dailyAmount} 条`
                  : coursesQuery.isPending
                    ? "读取课程中…"
                    : "暂无当前课程"}
              </span>
              <span className="block text-[13px] leading-snug text-[var(--dim)]">
                在学合计 {load.activeDailyTotal} 条/天 · 负荷约{" "}
                {load.estimatedMinutes}/{form.dailyMinutes} 分钟
              </span>
            </span>
            <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
          </button>
          <p className="px-4 pb-3 pl-[58px] text-[13px] leading-relaxed text-[var(--dim)]">
            算法：本课今日新词 {todayNew} + 其他在学 {load.otherDaily} 条 +
            本课到期 {dueToday}，按深度系数估算。每日量在课程详情改。
            {load.overloaded && (
              <span className="font-medium text-[var(--amber)]">
                {" "}
                已超预算，可调低每日量或移出在学。
              </span>
            )}
          </p>
          <div className="hairline-t ml-[58px]" aria-hidden="true" />
          {numberField("每日分钟", "dailyMinutes", "负荷预算", <Clock size={17} />, "bg-[#ff9500]")}
          <div className="hairline-t ml-[58px]" aria-hidden="true" />
          {numberField("单组复习上限", "reviewCap", "下一组生效", <History size={17} />, "bg-[#34c759]")}
        </div>
        <div className="mt-4 space-y-5 rounded-[16px] bg-[var(--surface)] p-4">
          <div>
            <p className="flex items-center gap-2 text-[15px] font-medium">
              <span
                className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#5856d6] text-white"
                aria-hidden="true"
              >
                <Volume2 size={17} />
              </span>
              主攻口音
            </p>
            <div
              className="mt-2 grid grid-cols-2 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
              role="group"
              aria-label="主攻口音选择"
            >
              {ACCENT_META.map(({ accent, label }) => (
                <button
                  key={accent}
                  type="button"
                  aria-pressed={form.accent === accent}
                  aria-label={`主攻口音${label}`}
                  disabled={saveAccent.isPending}
                  onClick={() => chooseAccent(accent)}
                  className={`min-h-11 rounded-[8px] px-1 py-1.5 text-[15px] disabled:opacity-60 ${
                    form.accent === accent
                      ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
              卡面高亮主攻一侧，朗读用主攻口音
            </p>
            <VoiceInfoPanel />
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] font-medium">
                <span
                  className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#ff9500] text-white"
                  aria-hidden="true"
                >
                  <Split size={17} />
                </span>
                自然拼读拆分
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                拆音节、字母块对音素；复习展开后才显示
              </p>
            </div>
            <Switch
              checked={form.phonicsEnabled}
              label="自然拼读拆分开关"
              onChange={choosePhonics}
            />
          </div>
          <div>
            <p className="flex items-center gap-2 text-[15px] font-medium">
              <span
                className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#30b158] text-white"
                aria-hidden="true"
              >
                <Layers size={17} />
              </span>
              五步学习强度
            </p>
            <div
              className="mt-2 grid grid-cols-4 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
              role="group"
              aria-label="五步学习强度选择"
            >
              {(
                [
                  ["auto", "自动"],
                  ["D1", "D1 识别"],
                  ["D2", "D2 理解"],
                  ["D3", "D3 深学"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={form.learningIntensity === value}
                  aria-label={`学习强度${label}`}
                  disabled={saveIntensity.isPending}
                  onClick={() => chooseIntensity(value)}
                  className={`min-h-11 rounded-[8px] px-1 py-1.5 text-sm disabled:opacity-60 ${
                    form.learningIntensity === value
                      ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
              D1 学+选 · D2 学+读+选+拼 · D3 五步+造句
            </p>
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] font-medium">
                <span
                  className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#ff375f] text-white"
                  aria-hidden="true"
                >
                  <Volume2 size={17} />
                </span>
                读步（跟读评分）
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                D2/D3 跟读评分；关闭自动跳过不惩罚
              </p>
            </div>
            <Switch
              checked={form.readStepEnabled}
              label="读步开关"
              onChange={chooseReadStep}
            />
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] font-medium">
                <span
                  className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#0a84ff] text-white"
                  aria-hidden="true"
                >
                  <Volume2 size={17} />
                </span>
                学步自动朗读
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                进入学步自动读一遍
              </p>
            </div>
            <Switch
              checked={form.autoReadEnabled}
              label="学步自动朗读开关"
              onChange={chooseAutoRead}
            />
          </div>
          <div>
            <p className="flex items-center gap-2 text-[15px] font-medium">
              <span
                className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#5856d6] text-white"
                aria-hidden="true"
              >
                <CalendarDays size={17} />
              </span>
              每周复习日
            </p>
            <div
              className="mt-2 grid grid-cols-4 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
              role="group"
              aria-label="每周复习日选择"
            >
              {(
                [
                  [null, "不设"],
                  [1, "周一"],
                  [2, "周二"],
                  [3, "周三"],
                  [4, "周四"],
                  [5, "周五"],
                  [6, "周六"],
                  [0, "周日"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={form.reviewWeekday === value}
                  aria-label={value === null ? "不设复习日" : `复习日设为${label}`}
                  disabled={saveReviewWeekday.isPending}
                  onClick={() => chooseReviewWeekday(value)}
                  className={`min-h-11 rounded-[8px] px-1 py-1.5 text-sm disabled:opacity-60 ${
                    form.reviewWeekday === value
                      ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
              当天只复习不推新词，今日页明示且可一键恢复；到期过载也会自动减新词
            </p>
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] font-medium">
                <span
                  className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#00c7be] text-white"
                  aria-hidden="true"
                >
                  <Split size={17} />
                </span>
                例句成分标注
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                详情例句标主语/谓语/宾语，例句旁也可开关
              </p>
            </div>
            <Switch
              checked={form.sentenceParseEnabled}
              label="例句成分标注开关"
              onChange={chooseSentenceParse}
            />
          </div>
          {onOpenAssessment && (
            <button
              type="button"
              onClick={onOpenAssessment}
              aria-label="打开阶段评估与历史报告"
              className="flex min-h-12 w-full items-center gap-2 text-left text-[15px] font-medium"
            >
              <span
                className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#ff9500] text-white"
                aria-hidden="true"
              >
                <Award size={17} />
              </span>
              阶段评估
              <span className="ml-auto text-sm font-normal text-[var(--dim)]">30/60/90 天 · 历史报告</span>
              <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
            </button>
          )}
          <p className="text-[13px] leading-relaxed text-[var(--dim)]">
            起始层 {settings.startCefr} · 目标画像 {settings.goalProfile}
            <span className="ml-1.5">随所选课程同步</span>
          </p>
          <p className="text-center text-sm text-[var(--dim)]" aria-live="polite">
            {hasFieldErrors
              ? "标红设置超出范围"
              : instantSave.isPending
                ? "保存中…"
                : ""}
          </p>
        </div>
      </div>

      <details className="mt-8 rounded-[16px] bg-[var(--surface)] px-4 py-1 md:mt-0">
        <summary
          className="min-h-11 cursor-pointer py-2.5 text-[15px] font-semibold"
          aria-label="展开弹性计划与周复盘参考"
        >
          弹性计划与周复盘
          <span className="ml-2 text-[13px] font-normal text-[var(--dim)]">
            180 天参考
            {currentCourse &&
              ` · 当前课${finishText(currentCourse.remaining, currentCourse.dailyAmount)}`}
          </span>
        </summary>
        <div className="pb-4">
          <PlanSection />
        </div>
      </details>

      {stats.data && (
        <>
          <div className="mt-7 md:mt-0">
            <SectionTitle>各层进度</SectionTitle>
            <div className="space-y-3.5 rounded-[20px] bg-[var(--surface)] p-4">
              {stats.data.perCefr.map((level) => (
                <div key={level.cefr}>
                  <div className="mb-1 flex items-baseline justify-between text-sm">
                    <span className="font-semibold">
                      {level.cefr}
                      {level.cefr === settings.startCefr && (
                        <span className="ml-2 text-xs font-medium text-[var(--accent)]">当前起始层</span>
                      )}
                    </span>
                    <span className="text-[var(--dim)]">
                      已启动 {level.started.toLocaleString()} / {level.total.toLocaleString()} ·
                      熟词本 {level.knownOrMastered.toLocaleString()}
                    </span>
                  </div>
                  <ProgressBar value={level.started} total={level.total} />
                </div>
              ))}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {stats.data.statusCounts.map((s) => (
                  <Badge key={s.status}>
                    {STATUS_LABELS[s.status] ?? s.status} {s.count}
                  </Badge>
                ))}
                {stats.data.depthCounts.map((d) => (
                  <Badge key={d.depth} tone="accent">
                    {DEPTH_LABELS[d.depth] ?? d.depth} {d.count}
                  </Badge>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-7 md:mt-0">
            <SectionTitle>各档抽查通过率</SectionTitle>
            <div className="rounded-[20px] bg-[var(--surface)] p-4">
              <ul className="divide-y-[0.5px] divide-[var(--border)]">
                {stats.data.checkStats.map((c) => (
                  <li
                    key={c.key}
                    className={`flex items-center justify-between gap-3 py-2.5 text-sm ${
                      c.key === "known30" ? "font-semibold text-[var(--green)]" : ""
                    }`}
                  >
                    <span className="min-w-0">{c.label}</span>
                    <span className="shrink-0 tabular-nums">
                      {c.rate === null
                        ? "暂无抽查"
                        : `${Math.round(c.rate * 100)}%（${c.passed}/${c.total} 通过）`}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-[var(--dim)]">只算到期正式抽查</p>
            </div>
          </div>

          <div className="mt-7 md:mt-0">
            <SectionTitle>近 14 天活动</SectionTitle>
            <div className="rounded-[20px] bg-[var(--surface)] p-4">
              <div className="h-44 md:h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.data.last14Days.map((d) => ({
                      ...d,
                      label: d.date.slice(5),
                    }))}
                    margin={{ top: 4, right: 4, bottom: 0, left: -24 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={1} />
                    <Tooltip
                      formatter={(value: number, name: string) => [
                        value,
                        { learn: "新词", review: "复习", chunk: "词块", pattern: "句型", quiz: "测验" }[name] ?? name,
                      ]}
                    />
                    <Bar dataKey="learn" stackId="a" fill="#007aff" />
                    <Bar dataKey="review" stackId="a" fill="#34c759" />
                    <Bar dataKey="chunk" stackId="a" fill="#ff9500" />
                    <Bar dataKey="pattern" stackId="a" fill="#af52de" />
                    <Bar dataKey="quiz" stackId="a" fill="#ff3b30" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-2 flex flex-wrap gap-3 text-xs text-[var(--dim)]">
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#007aff]" />新词</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#34c759]" />复习</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#ff9500]" />词块</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#af52de]" />句型</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#ff3b30]" />测验</span>
              </p>
            </div>
          </div>

          <div className="mt-7 md:mt-0">
            <SectionTitle>未来 7 天到期预测</SectionTitle>
            <div className="rounded-[16px] bg-[var(--surface)] p-3">
              <ReviewCalendar days={stats.data.forecast7} />
            </div>
          </div>

        </>
      )}

      <details className="mt-8 rounded-[16px] bg-[var(--surface)] px-4 py-1 md:col-span-2 md:mt-0">
        <summary
          className="min-h-11 cursor-pointer py-2.5 text-[15px] font-semibold"
          aria-label="展开数据与维护"
        >
          数据与维护
          <span className="ml-2 text-[13px] font-normal text-[var(--dim)]">
            源码 · 备份 · 清空
          </span>
        </summary>
        <div className="pb-4">
          <SourceAndBackup onNotice={setNotice} />
          <LegacyAndExport onNotice={setNotice} />
          <GovernanceCleanup onNotice={setNotice} />
          <div className="mt-4 rounded-[16px] bg-[var(--fill)] p-4">
            <p className="font-semibold">数据来源</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              美式音标经{" "}
              <a
                href="https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[var(--accent)] underline"
              >
                CMU Pronouncing Dictionary
              </a>
              （CMUdict 0.7b，卡内基梅隆大学，北美英语发音词典）交叉校验，
              确认错误的音标与重音已逐条修正，多音词常见变体已补齐；
              词典式宽式标音（ɚ、成音节辅音、弱读式）保留，未整库替换。
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              CMU Pronouncing Dictionary 依 BSD-2-Clause 风格许可发布。
              Copyright (C) 1993-2015 Carnegie Mellon University. All
              rights reserved.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              美音单词/词块音频包由 Kokoro-82M（hexgrad）af_heart 声线
              按校正后美式音标离线预生成；Kokoro-82M 权重与声线依
              Apache License 2.0 发布，可商用与分发预生成音频。
            </p>
          </div>
      <div className="mt-4 rounded-[16px] bg-[var(--fill)] p-4">
        <p className="flex items-center gap-1.5 font-semibold">
          <Flame size={16} className="text-[var(--danger-fill)]" fill="currentColor" /> 危险区
        </p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          清空：全部进度、日志、诊断、造句、知识专栏、错误日志、阅读记录、主动标记、周复盘调整、任务产出与草稿、阶段评估、单元徽章、会话快照与弹性计划。保留：课程结构、自定义词条、导入批次与学习设置。不可恢复，建议先导出备份。
        </p>
        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--danger-soft)] px-4 py-2.5 text-[17px] font-medium text-[var(--danger)]"
          >
            清空全部进度
          </button>
        ) : (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={reset.isPending}
              onClick={() => reset.mutate()}
              className="min-h-12 flex-1 rounded-[14px] bg-[var(--danger-fill)] px-4 py-2.5 font-semibold text-white disabled:opacity-50"
            >
              确认清空
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="min-h-12 flex-1 rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold"
            >
              取消
            </button>
          </div>
        )}
      </div>
        </div>
      </details>
      </div>
    </div>
  );
}
