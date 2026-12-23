// 分级短文（24 篇）：课程·知识段入口。精读逐句点词/复述四格，泛读主旨，影子跟读逐句原音同步跟读。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, ChevronRight, Mic, Play, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import { Badge, ErrorState, Loading, NavHeader, SectionTitle, Switch, speak, stopSpeaking, todayLocal } from "./shared";
import { ShadowingPractice } from "./Shadowing";
import { useSessionSnapshot } from "./session";

type ArticleCard = ApiResponse<typeof api, "getArticles">["articles"][number];
type ArticleDetail = ApiResponse<typeof api, "getArticle">;
type Token = ArticleDetail["sentences"][number]["tokens"][number];

const LEVELS = ["全部", "入门", "进阶", "挑战"] as const;

export function ReadingHome({
  onBack,
  onOpenWord,
  initialArticleId,
  backLabel = "返回课程知识段",
}: {
  onBack: () => void;
  onOpenWord: (id: number) => void;
  initialArticleId?: string;
  backLabel?: string;
}) {
  const [level, setLevel] = useState<(typeof LEVELS)[number]>("全部");
  const [openId, setOpenId] = useState<string | null>(initialArticleId ?? null);
  const today = todayLocal();
  const list = useQuery({
    queryKey: ["articles", today],
    queryFn: () => api.getArticles({ localDate: today }),
  });
  if (openId) {
    return (
      <ReadingPage
        articleId={openId}
        onBack={() => (initialArticleId && openId === initialArticleId ? onBack() : setOpenId(null))}
        onOpenWord={onOpenWord}
      />
    );
  }
  const articles = (list.data?.articles ?? []).filter(
    (a) => level === "全部" || a.level === level,
  );
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader title="分级短文" backLabel={backLabel} onBack={onBack} />
      <h1 className="large-title mt-3">短文</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">已认识 = 实词已学覆盖 · 70–90% 最适合精读</p>
      <div className="mt-4 grid grid-cols-4 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="短文级别">
        {LEVELS.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={level === l}
            aria-label={`只看${l}短文`}
            onClick={() => setLevel(l)}
            className={`min-h-11 rounded-[8px] px-1 py-1.5 text-[15px] ${level === l ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "text-[var(--dim)]"}`}
          >
            {l}
          </button>
        ))}
      </div>
      {list.isPending ? (
        <Loading text="正在算覆盖率…" />
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={() => list.refetch()} />
      ) : (
        <div className="mt-4 overflow-hidden rounded-[16px] bg-[var(--surface)]">
          {articles.map((a: ArticleCard, i: number) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setOpenId(a.id)}
              aria-label={`读短文 ${a.titleZh}，${a.level}，已认识 ${a.knownPct}%${a.recommended ? "，推荐" : a.knownPct < 70 ? "，覆盖率不足七成，入门起步" : ""}`}
              className={`flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left ${i === 0 ? "" : "hairline-t"}`}
            >
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#32ade6] text-white" aria-hidden="true">
                <BookOpen size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[17px] font-medium">{a.titleZh}</span>
                  {a.recommended ? <Badge tone="accent">推荐</Badge> : a.knownPct < 70 ? <Badge>入门起步</Badge> : null}
                  {a.readCount > 0 && <Badge>读过 {a.readCount}</Badge>}
                </span>
                <span className="block truncate text-[13px] text-[var(--dim)]">
                  {a.level} · {a.topic} · {a.wordCount} 词 · 已认识 {a.knownPct}%
                </span>
              </span>
              <span className={`shrink-0 text-[15px] font-bold tabular-nums ${a.recommended ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>
                {a.knownPct}%
              </span>
              <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function WordSheet({
  token,
  onClose,
  onOpenWord,
}: {
  token: Token;
  onClose: () => void;
  onOpenWord: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const addNew = useMutation({
    mutationFn: () =>
      api.setWordState({
        wordId: token.wordId as number,
        action: "unknown",
        localDate: todayLocal(),
        context: "manual",
      }),
    onSuccess: () => {
      setNotice("已进生词本");
      queryClient.invalidateQueries({ queryKey: ["articles"] });
      queryClient.invalidateQueries({ queryKey: ["article"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
    },
    onError: (e) => setNotice(`加入失败：${e.message}`),
  });
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-label={`查词 ${token.word || token.text}`}>
      <button type="button" aria-label="关闭查词" className="backdrop-enter absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="sheet-enter relative w-full max-w-[560px] rounded-t-[20px] bg-[var(--sheet-bg)] p-5 pb-safe">
        <div className="mx-auto mb-3 h-[5px] w-9 rounded-full bg-[var(--grabber)]" aria-hidden="true" />
        {token.wordId ? (
          <>
            <p className="flex flex-wrap items-baseline gap-2">
              <span className="headword text-3xl font-bold">{token.word}</span>
              {token.ipaUk && <span className="ipa text-[var(--dim)]">/{token.ipaUk}/</span>}
              {token.active && <Badge tone="accent">主动</Badge>}
              {token.familiarity === "new" && <Badge tone="danger">生词本</Badge>}
              {token.familiarity === "known" && <Badge>熟词本</Badge>}
            </p>
            <p className="mt-2 text-[17px] leading-relaxed">{token.meaningsZh}</p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              <button type="button" aria-label={`朗读 ${token.word}`} onClick={() => speak(token.word)} className="flex min-h-12 items-center justify-center gap-1.5 rounded-[14px] bg-[var(--fill)] font-semibold">
                <Volume2 size={17} /> 朗读
              </button>
              <button
                type="button"
                disabled={addNew.isPending || token.familiarity === "new"}
                aria-label={`把 ${token.word} 加入生词本`}
                onClick={() => addNew.mutate()}
                className="min-h-12 rounded-[14px] bg-[var(--accent)] font-semibold text-[var(--on-accent)] disabled:opacity-50"
              >
                {token.familiarity === "new" ? "已在生词本" : "进生词本"}
              </button>
              <button
                type="button"
                aria-label={`打开 ${token.word} 详情`}
                onClick={() => { onClose(); onOpenWord(token.wordId as number); }}
                className="min-h-12 rounded-[14px] bg-[var(--fill)] font-semibold"
              >
                详情
              </button>
            </div>
            {notice && <p role="status" className="mt-3 text-center text-sm text-[var(--green)]">{notice}</p>}
          </>
        ) : (
          <p className="py-2 text-center text-[15px] text-[var(--dim)]">
            「{token.text}」不在基座词库，先按上下文猜义
          </p>
        )}
      </div>
    </div>
  );
}

function ReadingPage({
  articleId,
  onBack,
  onOpenWord,
}: {
  articleId: string;
  onBack: () => void;
  onOpenWord: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"intensive" | "extensive" | "shadowing">("intensive");
  const [showZh, setShowZh] = useState(false);
  const [rate, setRate] = useState(0.92);
  const [wordToken, setWordToken] = useState<Token | null>(null);
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [retell, setRetell] = useState({ topic: "", key: "", example: "", conclusion: "" });
  const [gistChoice, setGistChoice] = useState<number | null>(null);
  const [voiceRetell, setVoiceRetell] = useState(false);
  const [doneText, setDoneText] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const readingSession = useSessionSnapshot(
    `reading-${articleId}`,
    submitted ? null : { localDate: todayLocal(), mode, showZh, rate, retell, gistChoice, voiceRetell },
    (snap) => {
      setMode(snap.mode); setShowZh(snap.showZh); setRate(snap.rate);
      setRetell(snap.retell); setGistChoice(snap.gistChoice); setVoiceRetell(snap.voiceRetell);
    },
  );
  const [recording, setRecording] = useState(false);
  const [recordUrl, setRecordUrl] = useState("");
  const [micNote, setMicNote] = useState("");
  const startedAt = useRef(Date.now());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const article = useQuery({
    queryKey: ["article", articleId],
    queryFn: () => api.getArticle({ articleId }),
  });
  // 主旨答案在题库恒为首选项：展示顺序洗牌，gistChoice 仍存原始
  // 索引供服务端判分；同一篇文章内顺序稳定。
  const [gistOrder, setGistOrder] = useState<number[] | null>(null);
  useEffect(() => {
    const n = article.data?.gistOptions.length ?? 0;
    if (n >= 2 && gistOrder === null) {
      const arr = Array.from({ length: n }, (_, i) => i);
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j] as number, arr[i] as number];
      }
      setGistOrder(arr);
    }
  }, [article.data, gistOrder]);

  useEffect(() => () => stopSpeaking(), []);

  const complete = useMutation({
    mutationFn: () =>
      api.completeReading({
        articleId,
        mode: mode === "shadowing" ? "intensive" : mode,
        minutes: Math.max(0.5, Math.round(((Date.now() - startedAt.current) / 60000) * 10) / 10),
        ...(mode === "intensive" ? { retell } : {}),
        ...(mode === "extensive" && gistChoice !== null ? { gistChoice } : {}),
        voiceRetell,
        localDate: todayLocal(),
      }),
    onSuccess: (res) => {
      setSubmitted(true);
      readingSession.clear();
      setDoneText(
        mode === "extensive"
          ? res.gistCorrect ? "主旨抓对了 · 已记录" : "主旨不对，再读一遍开头结尾 · 已记录"
          : `复述已保存 · 本周阅读 ${res.weekReadingCount} 篇 ${res.weekReadingMinutes} 分${res.activeLit > 0 ? ` · 新点亮主动词 ${res.activeLit} 个` : ""}`,
      );
      queryClient.invalidateQueries({ queryKey: ["articles"] });
      queryClient.invalidateQueries({ queryKey: ["review-center"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setDoneText(`保存失败：${e.message}`),
  });

  const completeShadowing = useMutation({
    mutationFn: (r: { grade: "again" | "hard" | "good" | "easy"; label: string; seconds: number; sentencesDone: number }) =>
      api.completeShadowing({
        articleId,
        seconds: r.seconds,
        sentencesDone: r.sentencesDone,
        grade: r.grade,
        localDate: todayLocal(),
      }).then((res) => ({ ...res, label: r.label, seconds: r.seconds })),
    onSuccess: (res) => {
      setSubmitted(true);
      readingSession.clear();
      setDoneText(`影子跟读 ${res.seconds} 秒 · 自评${res.label} · 本周听力 ${res.weekListeningMinutes} 分`);
      queryClient.invalidateQueries({ queryKey: ["review-center"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setDoneText(`保存失败：${e.message}`),
  });

  const playSentence = (idx: number, en: string) => {
    setPlayingIdx(idx);
    speak(en, undefined, rate);
    window.setTimeout(() => setPlayingIdx((v) => (v === idx ? null : v)), Math.min(12000, en.length * 90 / rate));
  };

  const toggleRecord = async () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => chunksRef.current.push(e.data);
      rec.onstop = () => {
        setRecording(false);
        stream.getTracks().forEach((t) => t.stop());
        const url = URL.createObjectURL(new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" }));
        setRecordUrl(url);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      setMicNote("");
    } catch {
      setMicNote("当前浏览器无法录音，可直接开口跟读自评");
    }
  };

  const voiceFill = (field: keyof typeof retell) => {
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      | (new () => {
          lang: string;
          onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
          onerror: (() => void) | null;
          start: () => void;
        })
      | undefined;
    if (!Ctor) {
      setMicNote("当前浏览器不支持语音转文字，请打字复述");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = "en-GB";
      rec.onresult = (e) => {
        const text = e.results[0]?.[0]?.transcript ?? "";
        if (text) {
          setRetell((r) => ({ ...r, [field]: `${r[field]} ${text}`.trim() }));
          setVoiceRetell(true);
        }
      };
      rec.onerror = () => setMicNote("语音识别失败，请打字复述");
      rec.start();
      setMicNote("正在听…说完自动填入");
    } catch {
      setMicNote("语音识别不可用，请打字复述");
    }
  };

  const data = article.data;
  const retellFilled = Object.values(retell).some((v) => v.trim());
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader title="短文" backLabel="返回短文列表" onBack={onBack} />
      {article.isPending ? (
        <Loading text="正在打开短文…" />
      ) : article.error || !data ? (
        <ErrorState message={article.error?.message ?? "短文不存在"} onRetry={() => article.refetch()} />
      ) : (
        <>
          <h1 className="headword mt-3 text-[28px] font-bold leading-tight">{data.title}</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {data.titleZh} · {data.level} · {data.topic} · {data.wordCount} 词 · 已认识 {data.knownPct}%
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="阅读模式">
              {([["intensive", "精读"], ["extensive", "泛读"], ["shadowing", "影子跟读"]] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={mode === v}
                  aria-label={`${label}模式`}
                  onClick={() => { setMode(v); setSubmitted(false); }}
                  className={`min-h-11 rounded-[8px] px-4 py-1.5 text-[15px] ${mode === v ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "text-[var(--dim)]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode !== "shadowing" && (
              <>
            <div className="grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="朗读语速">
              {([[0.75, "慢"], [0.92, "正常"], [1.15, "快"]] as const).map(([v, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={rate === v}
                  aria-label={`语速${label}`}
                  onClick={() => setRate(v)}
                  className={`min-h-11 rounded-[8px] px-3 py-1.5 text-[15px] ${rate === v ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]" : "text-[var(--dim)]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="ml-auto flex items-center gap-2 text-sm text-[var(--dim)]">
              中文
              <Switch checked={showZh} onChange={setShowZh} label="显示逐句中文开关" />
            </span>
              </>
            )}
          </div>

          {mode === "shadowing" ? (
            <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5" aria-label="影子跟读">
              <ShadowingPractice
                key={articleId}
                sentences={data.sentences.map((s) => ({ en: s.en, zh: s.zh }))}
                onComplete={(r) => completeShadowing.mutate(r)}
              />
              {completeShadowing.isPending && (
                <p role="status" className="mt-3 text-center text-sm text-[var(--dim)]">保存中…</p>
              )}
            </section>
          ) : (
            <>
          <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5" aria-label="短文正文">
            {data.sentences.map((s, idx) => (
              <div key={idx} className={idx === 0 ? "" : "mt-3.5"}>
                <p className={`text-[18px] leading-[1.75] ${playingIdx === idx ? "rounded-[8px] bg-[var(--accent-soft)] px-1" : ""}`}>
                  {s.tokens.map((t, ti) =>
                    /^[A-Za-z]/.test(t.text) ? (
                      <button
                        key={ti}
                        type="button"
                        aria-label={`查词 ${t.text}`}
                        onClick={() => setWordToken(t)}
                        className={`reading-word rounded ${t.familiarity === "new" ? "text-[var(--danger)] underline decoration-dotted underline-offset-4" : ""} ${t.active ? "font-semibold text-[var(--accent)]" : ""}`}
                      >
                        {t.text}
                      </button>
                    ) : (
                      <span key={ti}>{t.text}</span>
                    ),
                  )}
                  <button
                    type="button"
                    aria-label={`朗读第 ${idx + 1} 句`}
                    onClick={() => playSentence(idx, s.en)}
                    className="ml-1.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-[var(--fill)] align-middle text-[var(--accent)]"
                  >
                    <Volume2 size={17} />
                  </button>
                </p>
                {showZh && <p className="mt-0.5 text-[15px] leading-relaxed text-[var(--dim)]">{s.zh}</p>}
              </div>
            ))}
          </section>

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              aria-label={recording ? "停止跟读录音" : "跟读录音"}
              onClick={toggleRecord}
              className={`flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[14px] font-semibold ${recording ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--fill)]"}`}
            >
              {recording ? <Square size={17} /> : <Mic size={17} />}
              {recording ? "停止录音" : "跟读录音"}
            </button>
            {recordUrl && (
              <audio controls src={recordUrl} aria-label="跟读录音回放" className="h-12 min-w-0 flex-1" />
            )}
          </div>
          {micNote && <p role="status" className="mt-2 text-sm text-[var(--amber)]">{micNote}</p>}

          {mode === "intensive" ? (
            <section className="mt-6" aria-label="复述四格">
              <SectionTitle>复述四格</SectionTitle>
              <div className="space-y-2.5 rounded-[20px] bg-[var(--surface)] p-4">
                {([
                  ["topic", "主题", "What is it about?"],
                  ["key", "关键信息", "Key information…"],
                  ["example", "例子", "For example…"],
                  ["conclusion", "结论", "In short…"],
                ] as const).map(([field, label, ph]) => (
                  <div key={field} className="flex items-start gap-2">
                    <label htmlFor={`retell-${field}`} className="w-16 shrink-0 pt-3 text-[15px] font-semibold">{label}</label>
                    <textarea
                      id={`retell-${field}`}
                      aria-label={`复述${label}`}
                      value={retell[field]}
                      onChange={(e) => { setSubmitted(false); setRetell((r) => ({ ...r, [field]: e.target.value })); }}
                      placeholder={ph}
                      rows={2}
                      className="min-h-12 min-w-0 flex-1 rounded-[12px] bg-[var(--fill)] px-3 py-2.5 text-[16px] outline-none"
                    />
                    <button
                      type="button"
                      aria-label={`语音填写复述${label}`}
                      onClick={() => voiceFill(field)}
                      className="flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
                    >
                      <Mic size={18} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ) : (
            <section className="mt-6" aria-label="泛读主旨">
              <SectionTitle>主旨一问</SectionTitle>
              <div className="rounded-[20px] bg-[var(--surface)] p-4">
                <p className="text-[17px] font-medium">{data.gistQuestion}</p>
                <div className="mt-3 space-y-2">
                  {(gistOrder ?? data.gistOptions.map((_, i) => i)).map((i) => {
                    const opt = data.gistOptions[i] as string;
                    return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={gistChoice === i}
                      aria-label={`主旨选项 ${opt}`}
                      onClick={() => { setGistChoice(i); setSubmitted(false); }}
                      className={`flex min-h-12 w-full items-center gap-2 rounded-[14px] px-4 py-3 text-left text-[16px] ${gistChoice === i ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "bg-[var(--fill)]"}`}
                    >
                      {gistChoice === i && <Check size={17} className="shrink-0" />}
                      {opt}
                    </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}
            </>
          )}

          {mode !== "shadowing" && (
          <button
            type="button"
            disabled={complete.isPending || submitted || (mode === "intensive" ? !retellFilled : gistChoice === null)}
            aria-label={mode === "intensive" ? "保存复述并完成阅读" : "提交主旨并完成阅读"}
            onClick={() => complete.mutate()}
            className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] py-3.5 text-[17px] font-semibold text-[var(--on-accent)] disabled:opacity-40"
          >
            <Play size={18} />
            {complete.isPending ? "保存中…" : submitted ? "已保存" : mode === "intensive" ? "保存复述" : "提交主旨"}
          </button>
          )}
          {doneText && (
            <p role="status" className="mt-3 rounded-[14px] bg-[var(--green-soft)] p-3.5 text-center text-sm font-medium text-[var(--green)]">
              {doneText}
            </p>
          )}
        </>
      )}
      {wordToken && (
        <WordSheet token={wordToken} onClose={() => setWordToken(null)} onOpenWord={onOpenWord} />
      )}
    </div>
  );
}
