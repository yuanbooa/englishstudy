import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Play, Timer, Volume2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { KNOWLEDGE_QUESTIONS } from "./modules-data";
import { storageGet, storageSet, useSessionSnapshot, useTransientNotice } from "./session";
import {
ErrorState,
Loading,
NavHeader,
ProgressBar,
speak,
todayLocal,
type QuizQuestion,
} from "./shared";

export type QuizType =
  | "meaning"
  | "zh2en"
  | "readfill"
  | "spelling"
  | "cloze"
  | "chunk"
  | "listening"
  | "reading"
  | "speaking"
  | "writing"
  | "mixed";

export const QUIZ_META: Record<
  QuizType,
  { title: string; hint: string; group: "基础测验" | "输入输出" | "冲刺总测" }
> = {
  meaning: { title: "释义选择", hint: "看英文选中文意思", group: "基础测验" },
  zh2en: { title: "中文选词", hint: "看中文释义选英文单词", group: "基础测验" },
  readfill: { title: "读词填空", hint: "看中文、听发音，键盘补全单词", group: "基础测验" },
  spelling: { title: "拼写", hint: "看释义和音标拼出单词", group: "基础测验" },
  cloze: { title: "例句填空", hint: "在真实例句里选词", group: "基础测验" },
  chunk: { title: "词块句型", hint: "句型补全 · 情景回应 · 选词块", group: "基础测验" },
  listening: { title: "听力跟读", hint: "听例句选意思，再跟读一遍", group: "输入输出" },
  reading: { title: "阅读理解", hint: "读例句抓主干，选中文理解", group: "输入输出" },
  speaking: { title: "口语复述", hint: "中文提示开口说，展开参考句自评", group: "输入输出" },
  writing: { title: "写作造句", hint: "槽位造句保存，展开参考句自评", group: "输入输出" },
  mixed: {
    title: "冲刺总测",
    hint: "词汇 + 词块句型 + 拼读 + 句法混合卷，可选限时",
    group: "冲刺总测",
  },
};

/** 测验范围：全部词库 / 生词本 / 熟词本 / 某课程（可到单元）。 */
export interface QuizScope {
  kind: "all" | "newbook" | "knownbook" | "course";
  courseId?: string;
  unitId?: string;
}

export function quizScopeKey(scope?: QuizScope): string {
  if (!scope || scope.kind === "all") return "all";
  if (scope.kind === "course")
    return `course-${scope.courseId ?? ""}-${scope.unitId ?? ""}`;
  return scope.kind;
}

type Question = QuizQuestion & { moduleId?: string; quizType?: string };

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j] as T, arr[i] as T];
  }
  return arr;
}

async function fetchMixed(
  scope?: QuizScope,
): Promise<{ scopeNote: string; questions: Question[] }> {
  const scoped = Boolean(scope && scope.kind !== "all");
  const [meaning, chunk, cloze] = await Promise.all([
    api.getQuiz({ type: "meaning", count: 4, scope }),
    api.getQuiz({ type: "chunk", count: 4, scope }),
    api.getQuiz({ type: "cloze", count: 3, scope }),
  ]);
  // 同一词不在一卷重复出现（释义题暴露过释义，填空再考等于送分）；
  // 每题带真实 quizType 记账归因，不再统一记 mixed。
  const seenItems = new Set<string>();
  const dedupe = (qs: Question[], quizType: string): Question[] =>
    qs
      .filter((q) => {
        const key = `${q.kind}:${q.itemId}`;
        if (seenItems.has(key)) return false;
        seenItems.add(key);
        return true;
      })
      .map((q) => ({ ...q, quizType }));
  const meaningQs = dedupe(meaning.questions as Question[], "meaning");
  const chunkQs = dedupe(chunk.questions as Question[], "chunk");
  const clozeQs = dedupe(cloze.questions as Question[], "cloze");
  // 限定范围时不混入范围外知识题；范围为空就如实空卷。
  const knowledge: Question[] = scoped ? [] : [
    ...shuffle(KNOWLEDGE_QUESTIONS.filter((q) => q.section === "拼读")).slice(0, 2),
    ...shuffle(KNOWLEDGE_QUESTIONS.filter((q) => q.section === "句法")).slice(0, 2),
  ].map((q) => {
    // Dedupe option texts and shuffle: the bank stores the answer first.
    const answerText = q.options[q.answerIndex] ?? "";
    const options = shuffle([...new Set(q.options)]);
    return {
      kind: "knowledge",
      itemId: q.moduleId,
      moduleId: q.moduleId,
      prompt: q.prompt,
      promptSub: `${q.section}要点`,
      options,
      answerIndex: options.indexOf(answerText),
      answerText,
      explanation: q.explanation,
      section: q.section,
      speakText: "",
      referenceText: "",
      quizType: "knowledge",
    };
  });
  const phonicsCount = knowledge.filter((q) => q.section === "拼读").length;
  const grammarCount = knowledge.length - phonicsCount;
  const parts = [
    meaningQs.length + clozeQs.length > 0
      ? `词汇 ${meaningQs.length + clozeQs.length}`
      : "",
    chunkQs.length > 0 ? `词块句型 ${chunkQs.length}` : "",
    phonicsCount > 0 ? `拼读 ${phonicsCount}` : "",
    grammarCount > 0 ? `句法 ${grammarCount}` : "",
  ].filter(Boolean);
  return {
    // 构成按实际返回题量写，不写死目标配比。
    scopeNote:
      parts.length > 0
        ? parts.join(" · ")
        : "这个范围里没有可出题的条目，换个范围",
    questions: shuffle([...meaningQs, ...chunkQs, ...clozeQs, ...knowledge]),
  };
}

export function QuizSession({
  type,
  nonce,
  scope,
  onExit,
  onAgain,
  onOpenModule,
}: {
  type: QuizType;
  nonce: number;
  scope?: QuizScope;
  onExit: () => void;
  onAgain: () => void;
  onOpenModule?: (moduleId: string) => void;
}) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const data = useQuery({
    queryKey: ["quiz", type, nonce, quizScopeKey(scope)],
    queryFn: () =>
      type === "mixed"
        ? fetchMixed(scope)
        : api.getQuiz({ type, count: 10, scope }),
    staleTime: Infinity,
  });
  // 读词填空难度：首字母提示 / 无提示，记住上次选择。
  const [hintMode, setHintMode] = useState<"first" | "none">(() =>
    storageGet("readfill-hint") === "none" ? "none" : "first",
  );
  const [started, setStarted] = useState(type !== "mixed");
  const [limitSec, setLimitSec] = useState(0);
  const [remainSec, setRemainSec] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [checked, setChecked] = useState<boolean | null>(null);
  const [score, setScore] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [notice, setNotice] = useTransientNotice();
  const [reflow, setReflow] = useState("");
  const [sections, setSections] = useState<
    Record<string, { correct: number; total: number }>
  >({});
  const [wrongModules, setWrongModules] = useState<string[]>([]);
  const [restoredQuestions, setRestoredQuestions] = useState<Question[] | null>(null);
  const [attemptId, setAttemptId] = useState(
    () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const [restoredScopeNote, setRestoredScopeNote] = useState("");
  const finishedRef = useRef(false);
  const advanceTimer = useRef<number | null>(null);
  const nextRef = useRef(() => undefined as void);
  const spellingRef = useRef<HTMLInputElement | null>(null);
  useEffect(
    () => () => {
      if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    },
    [],
  );

  const questions = useMemo<Question[]>(
    () => restoredQuestions ?? ((data.data?.questions ?? []) as Question[]),
    [data.data, restoredQuestions],
  );
  const session = useSessionSnapshot(
    `quiz-${type}-${quizScopeKey(scope)}`,
    started && questions.length > 0 && index < questions.length
      ? {
          localDate: today,
          questions,
          scopeNote: restoredScopeNote || data.data?.scopeNote || "",
          started,
          limitSec,
          remainSec,
          index,
          picked,
          typed,
          revealed,
          checked,
          score,
          answered,
          sections,
          wrongModules,
          attemptId,
        }
      : null,
    (snap) => {
      setRestoredQuestions(snap.questions);
      setRestoredScopeNote(snap.scopeNote);
      setStarted(snap.started);
      setLimitSec(snap.limitSec);
      setRemainSec(snap.remainSec ?? null);
      setIndex(snap.index);
      setPicked(snap.picked);
      setTyped(snap.typed);
      setRevealed(snap.revealed);
      setChecked(snap.checked);
      setScore(snap.score);
      setAnswered(snap.answered);
      setSections(snap.sections);
      setWrongModules(snap.wrongModules);
      if (snap.attemptId) setAttemptId(snap.attemptId);
      setNotice("已恢复上次位置");
    },
  );
  const current = questions[index];
  useEffect(() => {
    if (!started || !current) return;
    if (type === "listening" && current.speakText) speak(current.speakText);
    if (current.options.length === 0 && type !== "speaking" && type !== "writing") {
      spellingRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, started]);
  const finished = started && (index >= questions.length && questions.length > 0 || remainSec === 0);

  useEffect(() => {
    if (!started || limitSec === 0 || finishedRef.current) return;
    setRemainSec((prev) => prev ?? limitSec);
    const timer = window.setInterval(() => {
      setRemainSec((prev) => {
        if (prev === null) return prev;
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [started, limitSec]);

  useEffect(() => {
    if (finished) {
      finishedRef.current = true;
      session.clear();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const log = useMutation({
    mutationFn: (args: { q: Question; correct: boolean; sentence?: string; index: number }) =>
      api.logQuiz({
        kind:
          args.q.kind === "chunk"
            ? "chunk"
            : args.q.kind === "pattern"
              ? "pattern"
              : args.q.kind === "custom"
                ? "custom"
                : args.q.kind === "knowledge"
                  ? "knowledge"
                  : "word",
        itemId: args.q.itemId,
        // 冲刺总测按每题真实类型归因；单项测验即本类型。
        quizType: (args.q.quizType ?? type) as typeof type | "knowledge",
        idempotencyKey: `quiz-${attemptId}-${args.index}-${args.q.kind}-${args.q.itemId}`,
        correct: args.correct,
        localDate: today,
        ...(args.sentence?.trim() ? { sentence: args.sentence.trim() } : {}),
      }),
    onSuccess: (res) => {
      setReflow(res.reflow);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["course"] });
    },
    onError: () => setNotice("记录保存失败"),
  });

  const header = (
    <NavHeader
      title={QUIZ_META[type].title}
      backLabel="退出测验"
      onBack={onExit}
      right={
        questions.length > 0 && started
          ? `${Math.min(index + 1, questions.length)} / ${questions.length} · 对 ${score}${
              remainSec !== null
                ? ` · ${Math.floor(remainSec / 60)}:${String(remainSec % 60).padStart(2, "0")}`
                : ""
            }`
          : undefined
      }
    />
  );
  const wrap = "mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8";

  if (!session.ready || (data.isPending && !restoredQuestions)) {
    return (
      <div className={wrap}>
        {header}
        <Loading text="正在出题…" />
      </div>
    );
  }
  if (data.error && !restoredQuestions) {
    return (
      <div className={wrap}>
        {header}
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className={wrap}>
        {header}
        <div className="rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <p className="text-lg font-semibold">这个范围暂时出不了题</p>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
            {restoredScopeNote || data.data?.scopeNote || "范围内没有可出题的条目。"}
          </p>
          <button
            type="button"
            onClick={onExit}
            className="mt-5 min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
          >
            回测验中心换范围
          </button>
        </div>
      </div>
    );
  }

  if (!started) {
    return (
      <div className={wrap}>
        {header}
        <div className="rounded-[20px] bg-[var(--surface)] p-6">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <Timer size={20} className="text-[var(--accent)]" /> 冲刺总测 · {questions.length} 题
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
            {restoredScopeNote || data.data?.scopeNote}
          </p>
          <p className="mt-4 text-sm font-medium">限时</p>
          <div className="mt-2 grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]" role="group" aria-label="总测限时选择">
            {[
              { sec: 0, label: "不限时" },
              { sec: 600, label: "10 分钟" },
              { sec: 900, label: "15 分钟" },
            ].map(({ sec, label }) => (
              <button
                key={sec}
                type="button"
                aria-pressed={limitSec === sec}
                aria-label={`限时${label}`}
                onClick={() => setLimitSec(sec)}
                className={`min-h-11 rounded-[8px] px-1 py-1.5 text-[15px] ${
                  limitSec === sec
                    ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-[var(--dim)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setStarted(true)}
            aria-label="开始冲刺总测"
            className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] py-3 text-[17px] font-semibold text-[var(--on-accent)]"
          >
            <Play size={17} /> 开始总测
          </button>
        </div>
      </div>
    );
  }

  if (finished || !current) {
    const sectionRows = Object.entries(sections);
    return (
      <div className={wrap}>
        {header}
        <div className="rounded-[20px] bg-[var(--surface)] p-6">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green-fill)] text-white">
            <Check size={28} />
          </span>
          <p className="mt-3 text-center text-lg font-semibold">
            {score} / {questions.length} 答对
            {remainSec === 0 && answered < questions.length
              ? `（时间到，未答 ${questions.length - answered} 题计入总题数、未答不记账）`
              : ""}
          </p>
          <p className="mt-1 text-center text-sm leading-relaxed text-[var(--dim)]">
            {questions.length > 0 && score / questions.length >= 0.9
              ? "保持率很好"
              : questions.length > 0 && score / questions.length >= 0.7
                ? "答错的已进生词本"
                : "答错的已进生词本，先清到期复习"}
          </p>
          {sectionRows.length > 0 && (
            <div className="mt-5 space-y-3" aria-label="各板块正确率">
              {sectionRows.map(([name, row]) => (
                <div key={name}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium">{name}</span>
                    <span className="tabular-nums text-[var(--dim)]">
                      {row.correct}/{row.total} ·{" "}
                      {row.total > 0 ? Math.round((row.correct / row.total) * 100) : 0}%
                    </span>
                  </div>
                  <div className="mt-1">
                    <ProgressBar value={row.correct} total={row.total} />
                  </div>
                </div>
              ))}
            </div>
          )}
          {wrongModules.length > 0 && onOpenModule && (
            <div className="mt-5">
              <p className="text-sm font-medium">错题查阅</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[...new Set(wrongModules)].map((moduleId) => (
                  <button
                    key={moduleId}
                    type="button"
                    onClick={() => onOpenModule(moduleId)}
                    aria-label={`打开知识专栏 ${moduleId}`}
                    className="min-h-11 rounded-full bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--accent)]"
                  >
                    {moduleId.startsWith("phonics") ? "拼读" : "句法"}第{" "}
                    {moduleId.split("-")[1]} 条 ›
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="mt-6 flex justify-center gap-2">
            <button
              type="button"
              onClick={onExit}
              className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
            >
              完成
            </button>
            <button
              type="button"
              onClick={() => { session.clear(); onAgain(); }}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-2.5 font-semibold"
            >
              再来一组
            </button>
          </div>
        </div>
      </div>
    );
  }

  const settle = (correct: boolean, sentence?: string) => {
    if (checked !== null) return;
    setChecked(correct);
    setAnswered((n) => n + 1);
    if (correct) setScore((n) => n + 1);
    setSections((prev) => {
      const row = prev[current.section] ?? { correct: 0, total: 0 };
      return {
        ...prev,
        [current.section]: {
          correct: row.correct + (correct ? 1 : 0),
          total: row.total + 1,
        },
      };
    });
    if (current.kind === "knowledge" && !correct && current.moduleId) {
      setWrongModules((prev) => [...prev, current.moduleId as string]);
    }
    // Knowledge questions are logged too, so 今日测验 / 统计测验正确率 /
    // 冲刺结算 share one口径 (server keeps them out of the生词本）.
    log.mutate({ q: current, correct, sentence, index });
    // Picking an answer moves on by itself; 「下一题」 remains as a
    // skip-the-wait escape, and wrong answers linger to read the note.
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    advanceTimer.current = window.setTimeout(
      () => nextRef.current(),
      correct ? 750 : 2000,
    );
  };

  const next = () => {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    setIndex((i) => i + 1);
    setPicked(null);
    setTyped("");
    setRevealed(false);
    setChecked(null);
    setReflow("");
  };

  nextRef.current = next;
  const isOutput = type === "speaking" || type === "writing";

  return (
    <div className={`${wrap} pb-10 md:pb-12`}>
      {header}
      <ProgressBar value={index} total={questions.length} />
      {notice && (
        <p role="status" className="mt-2 rounded-[10px] bg-[var(--amber-soft)] px-3 py-1.5 text-[13px] text-[var(--amber)]">
          {notice}
        </p>
      )}

      <article className="mt-3 rounded-[20px] bg-[var(--surface)] p-5 md:p-8">
        {type === "mixed" && (
          <p className="text-[13px] font-semibold text-[var(--accent)]">
            {current.section}
          </p>
        )}
        <p
          className={
            type === "meaning"
              ? "headword mt-1 text-3xl font-bold md:text-4xl"
              : type === "zh2en" || type === "readfill"
                ? "mt-1 text-2xl font-bold leading-snug md:text-3xl"
              : type === "cloze" || type === "reading"
                ? "headword mt-1 text-[19px] font-medium leading-relaxed"
                : "mt-1 text-[19px] font-semibold leading-relaxed"
          }
        >
          {current.prompt}
        </p>
        {current.promptSub && (
          <p className="headword mt-1.5 whitespace-pre-line text-[14px] leading-relaxed text-[var(--dim)]">
            {current.promptSub}
          </p>
        )}

        {type === "listening" && current.speakText && (
          <button
            type="button"
            onClick={() => speak(current.speakText)}
            aria-label="播放例句发音"
            className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
          >
            <Volume2 size={18} /> 播放例句
          </button>
        )}
        {type === "listening" && (
          <p className="mt-2 text-[13px] text-[var(--dim)]">例句为系统语音朗读</p>
        )}

        {current.options.length > 0 ? (
          <div className="mt-5 grid gap-2 md:grid-cols-2 md:gap-3">
            {current.options.map((option, i) => {
              const isAnswer = i === current.answerIndex;
              const isPicked = picked === i;
              const cls =
                checked === null
                  ? "bg-[var(--fill)]"
                  : isAnswer
                    ? "bg-[var(--green-soft)] text-[var(--green)]"
                    : isPicked
                      ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                      : "bg-[var(--fill)] opacity-50";
              return (
                <button
                  key={i}
                  type="button"
                  disabled={checked !== null}
                  aria-label={`选项 ${option}`}
                  onClick={() => {
                    setPicked(i);
                    settle(isAnswer);
                  }}
                  className={`flex min-h-[52px] w-full items-center gap-2 rounded-[14px] px-4 py-3 text-left text-[16px] font-medium ${cls}`}
                >
                  <span className="flex-1">{option}</span>
                  {checked !== null && isAnswer && (
                    <Check size={19} strokeWidth={2.6} className="text-[var(--green)]" />
                  )}
                  {checked !== null && isPicked && !isAnswer && (
                    <X size={17} className="text-[var(--danger)]" />
                  )}
                </button>
              );
            })}
          </div>
        ) : isOutput ? (
          <div className="mt-5">
            <label htmlFor="output-input" className="text-sm font-medium">
              {type === "speaking" ? "开口说（可写下保存）" : "写一句"}
            </label>
            <textarea
              id="output-input"
              value={typed}
              disabled={checked !== null}
              onChange={(e) => setTyped(e.target.value)}
              rows={3}
              autoCapitalize="sentences"
              placeholder={
                type === "speaking" ? "I said…" : "Write your sentence…"
              }
              className="headword mt-1.5 w-full rounded-[12px] bg-[var(--fill)] px-4 py-3 text-[17px] leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            {!revealed && checked === null && (
              <button
                type="button"
                disabled={type === "writing" && !typed.trim()}
                onClick={() => setRevealed(true)}
                aria-label="展开参考句"
                className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-40"
              >
                {type === "speaking" ? "说完了，展开参考句" : "写完了，展开参考句"}
              </button>
            )}
            {revealed && checked === null && (
              <div className="mt-4 rounded-[14px] bg-[var(--fill)] p-4">
                <p className="text-sm text-[var(--dim)]">参考句</p>
                <p className="headword mt-1 text-[17px] font-medium leading-relaxed">
                  {current.referenceText}
                </p>
                <button
                  type="button"
                  onClick={() => speak(current.referenceText)}
                  aria-label="朗读参考句"
                  className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--accent)]"
                >
                  <Volume2 size={16} /> 朗读参考句
                </button>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => settle(false, typed)}
                    aria-label="自评还不能"
                    className="min-h-12 rounded-[14px] bg-[var(--amber-soft)] px-3 py-2.5 font-semibold text-[var(--amber)]"
                  >
                    还不能
                  </button>
                  <button
                    type="button"
                    onClick={() => settle(true, typed)}
                    aria-label="自评能说能写"
                    className="min-h-12 rounded-[14px] bg-[var(--green-soft)] px-3 py-2.5 font-semibold text-[var(--green)]"
                  >
                    {type === "speaking" ? "能说出来" : "能写出来"}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <form
            className="mt-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (checked !== null || !typed.trim()) return;
              const norm = (t: string) =>
                t.trim().toLowerCase().replace(/['\-\s]/g, "");
              settle(norm(typed) === norm(current.answerText));
            }}
          >
            {type === "readfill" && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => speak(current.speakText || current.answerText)}
                  aria-label="听这个单词的发音"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-[12px] bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]"
                >
                  <Volume2 size={16} /> 听发音
                </button>
                <span
                  className="headword text-xl font-semibold tracking-[0.18em]"
                  aria-label={
                    hintMode === "first"
                      ? `首字母 ${current.answerText.charAt(0)}，共 ${current.answerText.replace(/[^a-zA-Z]/g, "").length} 个字母`
                      : `共 ${current.answerText.replace(/[^a-zA-Z]/g, "").length} 个字母，无首字母提示`
                  }
                >
                  {current.answerText
                    .split("")
                    .map((ch, i) =>
                      /[a-zA-Z]/.test(ch)
                        ? hintMode === "first" && i === 0
                          ? ch
                          : "_"
                        : ch,
                    )
                    .join(" ")}
                </span>
                <span
                  className="ml-auto inline-flex rounded-[10px] bg-[var(--fill)] p-[2px]"
                  role="group"
                  aria-label="读词填空提示难度"
                >
                  {(
                    [
                      { value: "first", label: "首字母" },
                      { value: "none", label: "无提示" },
                    ] as const
                  ).map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={hintMode === value}
                      aria-label={`提示难度${label}`}
                      onClick={() => {
                        setHintMode(value);
                        storageSet("readfill-hint", value);
                      }}
                      className={`min-h-9 rounded-[8px] px-3 py-1 text-sm ${
                        hintMode === value
                          ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]"
                          : "text-[var(--dim)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </div>
            )}
            <label htmlFor="spelling-input" className="sr-only">
              拼写
            </label>
            <input
              ref={spellingRef}
              id="spelling-input"
              aria-label="拼写"
              value={typed}
              disabled={checked !== null}
              onChange={(e) => {
                const value = e.target.value;
                setTyped(value);
                // 只在拼对时自动判分；拼错不因长度达标就抢先判错，
                // 给改错机会，点「检查」或回车才结算。
                const norm = (t: string) =>
                  t.trim().toLowerCase().replace(/['\-\s]/g, "");
                if (
                  checked === null &&
                  value.trim() &&
                  norm(value) === norm(current.answerText)
                ) {
                  settle(true);
                }
              }}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="type the word…"
              className="headword mt-1.5 w-full rounded-[12px] bg-[var(--fill)] px-4 py-3 text-lg outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            {checked === null && (
              <button
                type="submit"
                disabled={!typed.trim()}
                aria-label="检查拼写"
                className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-40"
              >
                检查
              </button>
            )}
          </form>
        )}

        {checked !== null && (
          <div className="mt-5 hairline-t pt-4">
            <p className={`font-semibold ${checked ? "text-[var(--green)]" : "text-[var(--danger)]"}`}>
              {checked
                ? "答对了"
                : isOutput
                  ? "还不能"
                  : `正确答案：${current.answerText}`}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              {current.explanation}
            </p>
            {(type === "listening" || type === "reading") && current.speakText && (
              <button
                type="button"
                onClick={() => speak(current.speakText)}
                aria-label="跟读例句"
                className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--accent)]"
              >
                <Volume2 size={16} /> 跟读一遍
              </button>
            )}
            {!checked && reflow && (
              <p className="mt-2 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm font-medium text-[var(--amber)]">
                {reflow}
              </p>
            )}
            {!checked && current.kind === "knowledge" && current.moduleId && onOpenModule && (
              <button
                type="button"
                onClick={() => onOpenModule(current.moduleId as string)}
                aria-label="打开知识专栏对应条目"
                className="mt-2 block min-h-11 text-sm font-semibold text-[var(--accent)]"
              >
                查这一条 ›
              </button>
            )}
            <button
              type="button"
              onClick={next}
              className="mt-4 min-h-12 w-full rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)]"
            >
              {index + 1 >= questions.length ? "查看结果" : "下一题"}
            </button>
          </div>
        )}
      </article>
    </div>
  );
}
