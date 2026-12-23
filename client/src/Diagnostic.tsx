import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import {
Badge,
ErrorState,
Loading,
NavHeader,
Switch,
ProgressBar,
PronunciationRow,
todayLocal,
tzOffsetMinutes,
} from "./shared";
import { useSessionSnapshot } from "./session";

type DiagData = ApiResponse<typeof api, "getDiagnostic">;
type DiagItem = DiagData["items"][number];
type Answer = { wordId: number; rating: "会" | "眼熟" | "不会"; correct: boolean | null };
type SubmitResult = ApiResponse<typeof api, "submitDiagnostic">;

export function Diagnostic({
  onExit,
  onStartLearning,
  onStartCourse,
}: {
  onExit: () => void;
  onStartLearning: () => void;
  onStartCourse?: (courseId: string) => void;
}) {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["diagnostic"],
    queryFn: () => api.getDiagnostic({}),
    staleTime: Infinity,
  });
  const [phase, setPhase] = useState<"intro" | "words" | "chunks" | "result">("intro");
  const [answers, setAnswers] = useState<Map<number, Answer>>(new Map());
  const [index, setIndex] = useState(0);
  const [pendingRating, setPendingRating] = useState<Answer["rating"] | null>(null);
  const [markKnown, setMarkKnown] = useState(true);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [notice, setNotice] = useState("");
  const [chunkIndex, setChunkIndex] = useState(0);
  const [chunkRevealed, setChunkRevealed] = useState(false);
  const [chunkScore, setChunkScore] = useState<{ can: number; total: number }>({
    can: 0,
    total: 0,
  });
  const [chunkAnswers, setChunkAnswers] = useState<
    { chunkId: string; can: boolean }[]
  >([]);
  const [chunkResult, setChunkResult] = useState<ApiResponse<
    typeof api,
    "submitChunkDiagnostic"
  > | null>(null);

  const chunkSession = useSessionSnapshot(
    "diagnostic-chunks",
    phase === "chunks" ? { localDate: todayLocal(), chunkIndex, chunkAnswers, chunkRevealed, chunkScore } : null,
    (snap) => {
      setChunkIndex(snap.chunkIndex);
      setChunkAnswers(snap.chunkAnswers);
      setChunkRevealed(snap.chunkRevealed);
      setChunkScore(snap.chunkScore);
      setPhase("chunks");
    },
  );
  const recordRef = useRef<(a: Answer) => void>(() => undefined);
  useEffect(() => {
    if (phase !== "words" || pendingRating !== "不会") return;
    const item = data.data?.items[index];
    if (!item) return;
    const wordId = item.wordId;
    const timer = window.setTimeout(() => {
      recordRef.current({ wordId, rating: "不会", correct: false });
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [phase, pendingRating, index, data.data]);

  useEffect(() => {
    if (data.data && answers.size === 0 && data.data.savedAnswers.length > 0) {
      const map = new Map<number, Answer>();
      for (const a of data.data.savedAnswers) {
        map.set(a.wordId, {
          wordId: a.wordId,
          rating: a.rating as Answer["rating"],
          correct: a.correct,
        });
      }
      setAnswers(map);
      const firstUnanswered = data.data.items.findIndex((item) => !map.has(item.wordId));
      setIndex(firstUnanswered === -1 ? data.data.items.length - 1 : firstUnanswered);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.data]);

  const saveProgress = useMutation({
    mutationFn: (list: Answer[]) =>
      api.saveDiagnosticProgress({
        answers: list.map((a) => ({ wordId: a.wordId, rating: a.rating, correct: a.correct })),
      }),
    onError: () => setNotice("进度保存失败，继续作答即可，提交时会一并上传。"),
  });

  const submit = useMutation({
    mutationFn: (list?: Answer[]) =>
      api.submitDiagnostic({
        answers: (list ?? [...answers.values()]).map((a) => ({
          wordId: a.wordId,
          rating: a.rating,
          correct: a.correct === true,
        })),
        markKnown,
        localDate: todayLocal(),
      }),
    onSuccess: (r) => {
      setResult(r);
      setPhase("result");
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["diagnostic"] });
    },
    onError: (e) => setNotice(`提交失败：${e.message}`),
  });

  // 诊断推荐对应内置 CEFR 课程：一键加入在学 + 设为当前 + 同步起始层，
  // 然后直接进课程学习（setCurrentCourse 服务端同时置 active/取消归档）。
  const joinRecommended = useMutation({
    mutationFn: async (cefr: string) => {
      await api.setCurrentCourse({ courseId: `cefr-${cefr}` });
      return cefr;
    },
    onSuccess: (cefr) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      if (onStartCourse) onStartCourse(`cefr-${cefr}`);
      else onStartLearning();
    },
    onError: (e) => setNotice(`加入推荐课程失败：${e.message}`),
  });

  const applyStart = useMutation({
    mutationFn: (cefr: string) => api.setCurrentCourse({ courseId: `cefr-${cefr}` }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      onStartLearning();
    },
    onError: (e) => setNotice(`设置失败：${e.message}`),
  });

  const submitChunks = useMutation({
    mutationFn: (list: { chunkId: string; can: boolean }[]) =>
      api.submitChunkDiagnostic({ answers: list, localDate: todayLocal() }),
    onSuccess: (r) => {
      chunkSession.clear();
      setChunkResult(r);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["diagnostic"] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
    },
    onError: (e) => setNotice(`词块自检保存失败：${e.message}`),
  });
  // 每日量只认课程：词块自检建议直接写词块课每日量。
  const applyChunkDaily = useMutation({
    mutationFn: (chunkDaily: number) =>
      api.updateCourse({ courseId: "builtin-chunks", dailyAmount: chunkDaily }),
    onSuccess: (_data, chunkDaily) => {
      setNotice(`词块课每日量已设为 ${chunkDaily} 条，下一组词块练习生效。`);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
    },
    onError: (e) => setNotice(`设置失败：${e.message}`),
  });

  // 技能课推荐：低分先拼读解码+功能词，高分/备考先阅读+写作；
  // 一键加入在学（计入负荷），不设当前、不抢主课。
  const coursesQuery = useQuery({
    queryKey: ["courses", todayLocal()],
    queryFn: () =>
      api.listCourses({ localDate: todayLocal(), tzOffsetMinutes: tzOffsetMinutes() }),
    enabled: phase === "result",
  });
  const joinSkill = useMutation({
    mutationFn: async (names: string[]) => {
      const all = coursesQuery.data?.courses ?? [];
      for (const name of names) {
        const course = all.find((c) => c.name === name && !c.archived);
        if (course && !course.active) {
          await api.updateCourse({ courseId: course.id, active: true });
        }
      }
      return names;
    },
    onSuccess: (names) => {
      setNotice(`已加入在学：${names.join("、")}（未设当前，在课程页技能课区学）`);
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`加入技能课失败：${e.message}`),
  });

  const header = (
    <NavHeader
      title="入口诊断"
      backLabel="退出诊断"
      onBack={onExit}
      right={
        phase === "words" && data.data
          ? `${answers.size} / ${data.data.items.length}`
          : undefined
      }
    />
  );

  if (data.isPending) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8">
        {header}
        <Loading text="正在准备诊断题…" />
      </div>
    );
  }
  if (data.error) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8">
        {header}
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      </div>
    );
  }

  const items = data.data.items;
  const current: DiagItem | undefined = items[index];
  const allAnswered = answers.size >= items.length;

  const recordAnswer = (answer: Answer) => {
    const next = new Map(answers);
    next.set(answer.wordId, answer);
    setAnswers(next);
    setPendingRating(null);
    saveProgress.mutate([...next.values()]);
    // Last answer submits by itself — no extra 「查看结果」 tap.
    if (next.size >= items.length) {
      submit.mutate([...next.values()]);
      return;
    }
    const nextIndex = items.findIndex((item, i) => i > index && !next.has(item.wordId));
    if (nextIndex !== -1) setIndex(nextIndex);
    else {
      const firstGap = items.findIndex((item) => !next.has(item.wordId));
      if (firstGap !== -1) setIndex(firstGap);
    }
  };

  recordRef.current = recordAnswer;
  if (phase === "intro") {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8 pb-10 md:pb-12">
        {header}
        <div className="rounded-[20px] bg-[var(--surface)] p-5 md:p-8">
          <p className="text-lg font-semibold">测起步层</p>
          <p className="mt-2 text-sm text-[var(--dim)]">
            180 词 · 先选会/眼熟/不会，再对照释义 · 约 10 分钟，可中断
          </p>
          {data.data.lastChunkCheck && (
            <p className="mt-3 rounded-[14px] bg-[var(--fill)] p-3.5 text-sm text-[var(--dim)]">
              上次词块自检（{data.data.lastChunkCheck.takenLocalDate}）：能造句{" "}
              {data.data.lastChunkCheck.can} / {data.data.lastChunkCheck.total}，
              建议词块课每日量 {data.data.lastChunkCheck.suggestedChunkDaily} 条。
            </p>
          )}
          {answers.size > 0 && !allAnswered && (
            <p className="mt-3 rounded-[14px] bg-[var(--amber-soft)] p-3.5 text-sm text-[var(--amber)]">
              已答 {answers.size} / {items.length}
            </p>
          )}
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setPhase("words")}
              className="rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)]"
            >
              {answers.size > 0 ? "继续诊断" : "开始诊断"}
            </button>
            <button
              type="button"
              onClick={() => {
                setChunkIndex(0);
                setChunkScore({ can: 0, total: 0 });
                setChunkAnswers([]);
                setChunkResult(null);
                setChunkRevealed(false);
                setPhase("chunks");
              }}
              className="rounded-[14px] bg-[var(--fill)] py-3 font-semibold"
            >
              词块自检（30 条）
            </button>
            {answers.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  setAnswers(new Map());
                  setIndex(0);
                  saveProgress.mutate([]);
                }}
                className="py-1 text-sm text-[var(--danger)]"
              >
                清空已答，重新开始
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (phase === "chunks") {
    const chunkItems = data.data.chunkItems;
    const item = chunkItems[chunkIndex];
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8 pb-10 md:pb-12">
        {header}
        <ProgressBar value={chunkScore.total} total={chunkItems.length} />
        {!item ? (
          <div className="mt-4 rounded-[20px] bg-[var(--surface)] p-6 text-center">
            <p className="text-lg font-semibold">词块自检完成</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              30 条里能套 pattern 造句 {chunkScore.can} 条
              {chunkScore.can < 15 ? "，建议每天练一组" : "，不错"}
              {submitChunks.isPending && " 正在保存结果…"}
              {chunkResult &&
                ` 结果已保存：建议词块课每日量 ${chunkResult.suggestedChunkDaily} 条（当前 ${chunkResult.currentChunkDaily} 条）${
                  chunkResult.markedNew > 0
                    ? `；还不能造句的 ${chunkResult.markedNew} 条已进生词本（模糊，3–5 天后抽查），会优先排进词块队列`
                    : ""
                }。`}
            </p>
            {notice && (
              <p role="alert" className="mt-3 rounded-[14px] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
                {notice}
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {chunkResult &&
                chunkResult.suggestedChunkDaily !== chunkResult.currentChunkDaily && (
                  <button
                    type="button"
                    disabled={applyChunkDaily.isPending}
                    onClick={() =>
                      applyChunkDaily.mutate(chunkResult.suggestedChunkDaily)
                    }
                    className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    把词块课每日量设为建议值 {chunkResult.suggestedChunkDaily} 条
                  </button>
                )}
              <button
                type="button"
                onClick={() => setPhase("intro")}
                className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-2.5 font-semibold"
              >
                回到诊断首页
              </button>
            </div>
          </div>
        ) : (
          <article className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 md:p-8">
            <div className="flex items-center gap-1.5">
              <Badge>{item.category}</Badge>
              <span className="ml-auto text-sm text-[var(--dim)]">
                {chunkIndex + 1} / {chunkItems.length}
              </span>
            </div>
            <h1 className="headword mt-3 text-3xl font-bold md:text-4xl">{item.chunk}</h1>
            <div className="mt-3 rounded-2xl bg-[var(--amber-soft)] p-4">
              <p className="text-xs font-semibold tracking-wide text-[var(--amber)]">句型 PATTERN</p>
              <p className="headword mt-0.5 text-[17px] font-semibold">{item.pattern}</p>
            </div>
            {!chunkRevealed ? (
              <>
                <p className="mt-4 text-sm text-[var(--dim)]">
                  先在心里用这个句型造一个句子，再对照。
                </p>
                <button
                  type="button"
                  onClick={() => setChunkRevealed(true)}
                  className="mt-3 inline-flex items-center gap-2 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
                >
                  <Eye size={17} /> 显示释义与例句
                </button>
              </>
            ) : (
              <>
                <p className="mt-4 text-[16px] font-medium">{item.meaningsZh}</p>
                <p className="headword mt-2 text-[15px]">{item.example1En}</p>
                <p className="text-sm text-[var(--dim)]">{item.example1Zh}</p>
                <div className="mt-5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const list = [...chunkAnswers, { chunkId: item.chunkId, can: true }];
                      setChunkAnswers(list);
                      setChunkScore((s) => ({ can: s.can + 1, total: s.total + 1 }));
                      setChunkIndex((i) => i + 1);
                      setChunkRevealed(false);
                      if (list.length >= chunkItems.length) submitChunks.mutate(list);
                    }}
                    className="rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)]"
                  >
                    能造句
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const list = [...chunkAnswers, { chunkId: item.chunkId, can: false }];
                      setChunkAnswers(list);
                      setChunkScore((s) => ({ can: s.can, total: s.total + 1 }));
                      setChunkIndex((i) => i + 1);
                      setChunkRevealed(false);
                      if (list.length >= chunkItems.length) submitChunks.mutate(list);
                    }}
                    className="rounded-[14px] bg-[var(--danger-soft)] py-3 font-semibold text-[var(--danger)]"
                  >
                    还不能
                  </button>
                </div>
              </>
            )}
          </article>
        )}
      </div>
    );
  }

  if (phase === "result" && result) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8 pb-10 md:pb-12">
        {header}
        {notice && (
          <p role="alert" className="mb-3 rounded-[14px] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
            {notice}
          </p>
        )}
        <div className="rounded-[20px] bg-[var(--surface)] p-5 md:p-8">
          <p className="text-sm text-[var(--dim)]">诊断结果</p>
          <p className="mt-1 text-2xl font-bold">
            估算已识约 {result.estimatedKnown.toLocaleString()} 词
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            180 词答对 {result.correct} 个。建议新词从{" "}
            <span className="font-semibold text-[var(--accent)]">{result.suggestedStart}</span>{" "}
            层开始。
            {(result.markedKnown > 0 || result.markedNew > 0) &&
              `已落库：熟词本 ${result.markedKnown} · 生词本 ${result.markedNew}${result.skipped > 0 ? ` · 未覆盖 ${result.skipped}` : ""}`}
          </p>
          <div className="mt-5 space-y-3">
            {result.perLevel.map((level) => (
              <div key={level.cefr}>
                <div className="mb-1 flex items-baseline justify-between text-sm">
                  <span className="font-semibold">
                    {level.cefr}
                    {level.cefr === result.suggestedStart && (
                      <span className="ml-2 text-xs font-medium text-[var(--accent)]">建议起始层</span>
                    )}
                  </span>
                  <span className="text-[var(--dim)]">
                    {level.correct}/{level.total} · {Math.round(level.accuracy * 100)}% · 估识{" "}
                    {level.estimatedKnown.toLocaleString()}/{level.libraryTotal.toLocaleString()}
                  </span>
                </div>
                <ProgressBar value={level.correct} total={Math.max(level.total, 1)} />
              </div>
            ))}
          </div>
          {(() => {
            const currentName = coursesQuery.data?.courses.find(
              (c) => c.id === coursesQuery.data?.currentCourseId,
            )?.name ?? "";
            const low = result.suggestedStart === "A1" || result.suggestedStart === "A2";
            const exam = currentName.includes("备考");
            const names = low && !exam ? ["拼读解码课", "句法与造句"] : ["阅读课", "写作课"];
            const displayNames = low && !exam
              ? ["拼读法训练", "造句法训练"]
              : names;
            const found = names
              .map((name) => coursesQuery.data?.courses.find((c) => c.name === name && !c.archived))
              .filter((c): c is NonNullable<typeof c> => Boolean(c));
            if (found.length === 0) return null;
            const allActive = found.every((c) => c.active);
            return (
              <div className="mt-5 rounded-[16px] bg-[var(--fill)] p-4">
                <p className="text-sm">
                  支线推荐：<span className="font-semibold">{displayNames.join(" + ")}</span>
                  <span className="text-[var(--dim)]">
                    {low && !exam ? "（零基础先补拼读与句法零件）" : "（与备考并行练输入输出）"}
                  </span>
                </p>
                <button
                  type="button"
                  disabled={joinSkill.isPending || allActive}
                  aria-label={`把${displayNames.join("和")}加入在学，不设为当前课程`}
                  onClick={() => joinSkill.mutate(names)}
                  className="mt-2.5 min-h-11 w-full rounded-[12px] bg-[var(--surface)] px-4 font-semibold text-[var(--accent)] disabled:opacity-50"
                >
                  {allActive ? "已在在学" : joinSkill.isPending ? "加入中…" : "加入在学（不设当前）"}
                </button>
              </div>
            );
          })()}
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              disabled={joinRecommended.isPending}
              onClick={() => joinRecommended.mutate(result.suggestedStart)}
              aria-label={`加入在学并设为当前课程 CEFR ${result.suggestedStart} 词层，开始学习`}
              className="rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50"
            >
              {joinRecommended.isPending
                ? "正在加入…"
                : `加入「CEFR ${result.suggestedStart}」并开始学`}
            </button>
            <button
              type="button"
              disabled={applyStart.isPending}
              onClick={() => applyStart.mutate(result.suggestedStart)}
              className="rounded-[14px] bg-[var(--fill)] py-3 font-semibold disabled:opacity-50"
            >
              只从 {result.suggestedStart} 层开始学新词
            </button>
            <button
              type="button"
              onClick={onExit}
              className="rounded-[14px] bg-[var(--fill)] py-3 font-semibold"
            >
              回今日
            </button>
          </div>
        </div>
      </div>
    );
  }

  // words phase
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 lg:max-w-[840px] lg:px-8 pb-10 md:pb-12">
      {header}
      <ProgressBar value={answers.size} total={items.length} />
      {notice && (
        <p role="alert" className="mt-3 rounded-[14px] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
          {notice}
        </p>
      )}
      {allAnswered ? (
        <div className="mt-4 rounded-[20px] bg-[var(--surface)] p-6 text-center">
          <p className="text-lg font-semibold">180 词答完了</p>
          <div className="mx-auto mt-4 flex max-w-md items-center justify-between gap-4 rounded-[16px] bg-[var(--fill)] px-4 py-3 text-left">
            <span className="text-[15px] leading-snug">
              把诊断结果写入生/熟词本
              <span className="block text-[13px] text-[var(--dim)]">
                答对进熟词本 · 眼熟/不会进生词本
              </span>
            </span>
            <Switch
              checked={markKnown}
              onChange={setMarkKnown}
              label="把诊断结果写入生词本和熟词本"
            />
          </div>
          <button
            type="button"
            disabled={submit.isPending}
            onClick={() => submit.mutate(undefined)}
            className="mt-5 rounded-[14px] bg-[var(--accent)] px-6 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {submit.isPending ? "正在计算…" : "查看诊断结果"}
          </button>
        </div>
      ) : current ? (
        <article className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 md:p-8">
          <p className="text-sm text-[var(--dim)]">
            第 {index + 1} 题
          </p>
          <h1 className="headword mt-2 text-4xl font-bold md:text-5xl">{current.word}</h1>
          <div className="mt-2.5">
            <PronunciationRow
              text={current.word}
              ipaUk={current.ipaUk}
              ipaUs={current.ipaUs}
            />
          </div>

          {pendingRating === null ? (
            <div className="mt-6 grid grid-cols-3 gap-2">
              {(["会", "眼熟", "不会"] as const).map((rating) => (
                <button
                  key={rating}
                  type="button"
                  aria-label={
                    rating === "会"
                      ? "会，对应记得，进熟词本"
                      : rating === "眼熟"
                        ? "眼熟，对应模糊，进生词本"
                        : "不会，对应忘了，进生词本"
                  }
                  onClick={() => setPendingRating(rating)}
                  className={`min-h-16 rounded-[16px] py-3 font-semibold active:scale-[0.98] ${
                    rating === "会"
                      ? "quad-good"
                      : rating === "眼熟"
                        ? "quad-hard"
                        : "quad-again"
                  }`}
                >
                  {rating}
                  <span className="mt-0.5 block text-xs font-normal opacity-80">
                    {rating === "会"
                      ? "对应记得 · 熟词本"
                      : rating === "眼熟"
                        ? "对应模糊 · 生词本"
                        : "对应忘了 · 生词本"}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-5 hairline-t pt-4">
              <p className="text-[17px] font-medium leading-relaxed">{current.meaningsZh}</p>
              {pendingRating === "不会" ? (
                <p className="mt-4 text-sm text-[var(--dim)]" aria-live="polite">
                  已记不会
                </p>
              ) : (
                <>
                  <p className="mt-3 text-sm text-[var(--dim)]">
                    对得上吗？
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        recordAnswer({ wordId: current.wordId, rating: pendingRating, correct: true })
                      }
                      className="rounded-[14px] bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)]"
                    >
                      我说对了
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        recordAnswer({ wordId: current.wordId, rating: pendingRating, correct: false })
                      }
                      className="rounded-[14px] bg-[var(--danger-soft)] py-3 font-semibold text-[var(--danger)]"
                    >
                      没说对
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          <div className="mt-5 flex justify-between text-sm">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => {
                setIndex((i) => Math.max(0, i - 1));
                setPendingRating(null);
              }}
              className="text-[var(--accent)] disabled:opacity-40"
            >
              上一题
            </button>
            <button
              type="button"
              onClick={onExit}
              className="text-[var(--accent)]"
            >
              先暂停，进度已保存
            </button>
          </div>
        </article>
      ) : null}
    </div>
  );
}
