// 阶段评估（第 4 批）：30/60/90 有效学习天触发，复用诊断抽样池
// 单词12+词块6+句型6+听力6，点选自动前进，服务端判分出报告。
// 只测不改：不写进度排期，建议补的技能课一键加入在学（不设当前）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Check, Play, RotateCcw, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import { useSessionSnapshot } from "./session";
import {
ErrorState,
Loading,
NavHeader,
ProgressBar,
speak,
speechSupported,
todayLocal,
} from "./shared";

type Assessment = ApiResponse<typeof api, "getStageAssessment">;
type Report = Assessment["history"][number];
type SubmitResult = ApiResponse<typeof api, "submitStageAssessment">;

function ReportCard({
  report,
  previous,
  scoreDelta,
  estimatedDelta,
  onOpenCourse,
}: {
  report: Report;
  previous?: Report | null;
  scoreDelta?: number | null;
  estimatedDelta?: number | null;
  onOpenCourse?: (courseId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [joinNotice, setJoinNotice] = useState("");
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const join = useMutation({
    mutationFn: (courseName: string) => api.joinSuggestedCourse({ courseName }),
    onSuccess: (res) => {
      setJoinedId(res.courseId);
      setJoinNotice(
        res.alreadyActive
          ? `「${res.courseName}」已在在学中`
          : `已把「${res.courseName}」加入在学（不设当前，主课不变）`,
      );
      queryClient.invalidateQueries({ queryKey: ["courses"] });
    },
    onError: (e) => setJoinNotice(`加入失败：${e.message}`),
  });
  return (
    <section className="rounded-[20px] bg-[var(--surface)] p-5" aria-label="阶段报告">
      <p className="flex items-center gap-2 text-sm text-[var(--dim)]">
        <Award size={16} className="text-[var(--amber-fill)]" />
        {report.milestone > 0 ? `${report.milestone} 天阶段报告` : "阶段报告"} · {report.localDate} · 累计有效 {report.activeDays} 天
      </p>
      <p className="mt-2 text-[34px] font-bold leading-none tabular-nums">
        {report.scorePct}
        <span className="text-lg font-semibold text-[var(--dim)]"> 分</span>
        <span className="ml-2 align-middle text-sm font-medium text-[var(--dim)]">
          {report.correct}/{report.total} 对
          {scoreDelta !== null && scoreDelta !== undefined && previous
            ? ` · 比上次 ${scoreDelta >= 0 ? "+" : ""}${scoreDelta}`
            : ""}
        </span>
      </p>
      <div className="mt-4 space-y-2.5">
        {report.sections.map((s) => (
          <div key={s.section} className="flex items-center gap-3">
            <span className="w-10 shrink-0 text-sm font-medium">{s.label}</span>
            <div className="min-w-0 flex-1">
              <ProgressBar value={s.correct} total={Math.max(1, s.total)} />
            </div>
            <span className="w-16 shrink-0 text-right text-sm tabular-nums text-[var(--dim)]">
              {s.correct}/{s.total} · {s.pct}%
            </span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[15px] leading-relaxed">
        估识约 <span className="font-bold tabular-nums">{report.estimatedKnown.toLocaleString()}</span> 词
        {estimatedDelta !== null && estimatedDelta !== undefined && previous
          ? `（比上次 ${estimatedDelta >= 0 ? "+" : ""}${estimatedDelta.toLocaleString()}）`
          : ""}
        {" · "}建议层 {report.suggestedStart}
      </p>
      {(report.strengths.length > 0 || report.weaknesses.length > 0) && (
        <p className="mt-1 text-sm text-[var(--dim)]">
          {report.strengths.length > 0 && <>强：{report.strengths.join("、")}</>}
          {report.strengths.length > 0 && report.weaknesses.length > 0 && " · "}
          {report.weaknesses.length > 0 && <>弱：{report.weaknesses.join("、")}</>}
        </p>
      )}
      <p className="mt-3 rounded-[14px] bg-[var(--accent-soft)] px-3.5 py-3 text-[15px] font-medium text-[var(--accent)]">
        {report.recommendation}
      </p>
      {report.suggestedCourseName && (() => {
        const displayName =
          report.suggestedCourseName === "构词与猜词"
            ? "构词法训练区"
            : report.suggestedCourseName === "句法与造句"
              ? "造句法训练区"
              : report.suggestedCourseName === "拼读解码课"
                ? "拼读法训练区"
                : report.suggestedCourseName;
        return (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={join.isPending}
            aria-label={`把${displayName}加入在学`}
            onClick={() => join.mutate(report.suggestedCourseName as string)}
            className="min-h-12 flex-1 rounded-[14px] bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {join.isPending ? "加入中…" : `一键加入「${displayName}」`}
          </button>
          {joinedId && onOpenCourse && (
            <button
              type="button"
              aria-label={`打开${displayName}`}
              onClick={() => onOpenCourse(joinedId)}
              className="min-h-12 rounded-[14px] bg-[var(--fill)] px-4 py-2.5 font-semibold"
            >
              打开课程
            </button>
          )}
        </div>
        );
      })()}
      {joinNotice && (
        <p role="status" className="mt-2 text-sm text-[var(--green)]">{joinNotice}</p>
      )}
    </section>
  );
}

export function StageAssessment({
  milestone: milestoneProp,
  onBack,
  onOpenCourse,
}: {
  milestone?: number;
  onBack: () => void;
  onOpenCourse?: (courseId: string) => void;
}) {
  const today = todayLocal();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<"intro" | "quiz" | "report">("intro");
  const [seed, setSeed] = useState(() => `${milestoneProp ?? "auto"}:${today}:${Date.now()}`);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const timerRef = useRef<number | null>(null);
  const data = useQuery({
    queryKey: ["stage-assessment", milestoneProp ?? 0, seed, today],
    queryFn: () =>
      api.getStageAssessment({
        ...(milestoneProp !== undefined ? { milestone: milestoneProp } : {}),
        seed,
        localDate: today,
      }),
    staleTime: Infinity,
  });
  const session = useSessionSnapshot(
    "stage-assessment",
    phase === "quiz"
      ? { localDate: today, seed, milestone: milestoneProp ?? 0, index, answers }
      : null,
    (snap) => {
      if (typeof snap.seed === "string" && snap.seed) {
        setSeed(snap.seed);
        setIndex(typeof snap.index === "number" ? snap.index : 0);
        setAnswers(
          snap.answers && typeof snap.answers === "object"
            ? (snap.answers as Record<string, string>)
            : {},
        );
        setPhase("quiz");
      }
    },
  );
  const submit = useMutation({
    mutationFn: (finalAnswers: Record<string, string>) =>
      api.submitStageAssessment({
        milestone: data.data?.milestone ?? milestoneProp ?? 0,
        seed: data.data?.seed ?? seed,
        localDate: today,
        answers: Object.entries(finalAnswers).map(([id, choice]) => ({ id, choice })),
      }),
    onSuccess: (res) => {
      setResult(res);
      setPhase("report");
      session.clear();
      queryClient.invalidateQueries({ queryKey: ["today-loop"] });
      queryClient.invalidateQueries({ queryKey: ["stage-assessment"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });
  const questions = data.data?.questions ?? [];
  const question = questions[index];
  // 听力题进入即自动朗读一遍（点按钮可重播）；无 TTS 明示无法播放，不给音标反推。
  useEffect(() => {
    if (phase !== "quiz" || !question?.speakText) return;
    if (speechSupported()) speak(question.speakText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index, question?.id]);
  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const pick = (option: string) => {
    if (!question || selected !== null || submit.isPending) return;
    setSelected(option);
    const nextAnswers = { ...answers, [question.id]: option };
    setAnswers(nextAnswers);
    timerRef.current = window.setTimeout(() => {
      setSelected(null);
      if (index + 1 < questions.length) {
        setIndex(index + 1);
      } else {
        submit.mutate(nextAnswers);
      }
    }, 650);
  };

  const restart = () => {
    setSeed(`${milestoneProp ?? "auto"}:${today}:${Date.now()}`);
    setIndex(0);
    setAnswers({});
    setSelected(null);
    setResult(null);
    setPhase("quiz");
  };

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader title="阶段评估" backLabel="返回" onBack={onBack} />
      {!session.ready || data.isPending ? (
        <Loading text="正在准备评估题…" />
      ) : data.error || !data.data ? (
        <ErrorState message={data.error?.message ?? "评估加载失败"} onRetry={() => data.refetch()} />
      ) : phase === "report" && result ? (
        <div className="mt-4 space-y-3">
          <ReportCard
            report={result.report}
            previous={result.previous}
            scoreDelta={result.scoreDelta}
            estimatedDelta={result.estimatedDelta}
            onOpenCourse={onOpenCourse}
          />
          {result.review.some((r) => !r.correct) && (
            <details className="rounded-[20px] bg-[var(--surface)] px-5 py-2">
              <summary
                className="min-h-11 cursor-pointer py-2.5 text-[15px] font-semibold"
                aria-label="展开错题回顾"
              >
                错题回顾（{result.review.filter((r) => !r.correct).length}）
              </summary>
              <ul className="divide-y-[0.5px] divide-[var(--border)] pb-3">
                {result.review
                  .filter((r) => !r.correct)
                  .map((r) => (
                    <li key={r.id} className="py-2.5 text-sm leading-relaxed">
                      <span className="text-[var(--dim)]">{r.sectionLabel} · </span>
                      <span className="headword font-semibold">{r.prompt}</span>
                      <span className="block text-[var(--dim)]">
                        你选：{r.choice || "（未答）"} · 正确：{r.answer}
                      </span>
                    </li>
                  ))}
              </ul>
            </details>
          )}
          <button
            type="button"
            onClick={onBack}
            aria-label="完成阶段评估，返回"
            className="min-h-14 w-full rounded-[16px] bg-[var(--accent)] py-3 text-[17px] font-semibold text-[var(--on-accent)]"
          >
            完成
          </button>
        </div>
      ) : phase === "quiz" ? (
        <div className="mt-4">
          <ProgressBar value={index} total={Math.max(1, questions.length)} />
          {submit.isPending ? (
            <Loading text="正在判分出报告…" />
          ) : submit.error ? (
            <div className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 text-center">
              <p className="text-sm text-[var(--danger)]">提交失败：{submit.error.message}</p>
              <button
                type="button"
                aria-label="重新提交阶段评估"
                onClick={() => submit.mutate(answers)}
                className="mt-3 min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
              >
                重新提交
              </button>
            </div>
          ) : question ? (
            <section className="mt-3 rounded-[20px] bg-[var(--surface)] p-5" aria-label="评估题目">
              <p className="text-[13px] tabular-nums text-[var(--dim)]">
                {question.sectionLabel} · 第 {index + 1}/{questions.length} 题
              </p>
              {question.speakText ? (
                <div className="mt-3">
                  <button
                    type="button"
                    aria-label="播放听力发音"
                    onClick={() => speak(question.speakText)}
                    className="inline-flex min-h-14 items-center gap-2 rounded-[16px] bg-[var(--accent-soft)] px-5 py-3 text-[17px] font-semibold text-[var(--accent)]"
                  >
                    <Volume2 size={20} /> 听发音
                  </button>
                  <p className="mt-2 text-sm text-[var(--dim)]">
                    {speechSupported()
                      ? question.promptSub
                      : `不支持语音合成，听力题无法播放（本节结果仅供参考） · ${question.promptSub}`}
                  </p>
                </div>
              ) : (
                <>
                  <p className="headword mt-2 break-words text-[26px] font-bold leading-snug">
                    {question.prompt}
                  </p>
                  <p className="mt-1 text-sm text-[var(--dim)]">{question.promptSub}</p>
                </>
              )}
              <div className="mt-4 grid gap-2" role="group" aria-label="选项">
                {question.options.map((option) => {
                  const isPicked = option === selected;
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={selected !== null}
                      aria-label={`选项 ${option}`}
                      onClick={() => pick(option)}
                      className={`flex min-h-12 items-center justify-between gap-2 rounded-[14px] px-4 py-2.5 text-left text-[16px] font-medium ${
                        isPicked ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--fill)]"
                      }`}
                    >
                      <span>{option}</span>
                      {isPicked && <Check size={18} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-center text-[13px] text-[var(--dim)]">
                点选自动下一题 · 只测不改进度
              </p>
            </section>
          ) : (
            <Loading text="正在出题…" />
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <section className="rounded-[20px] bg-[var(--surface)] p-5" aria-label="阶段评估说明">
            <p className="text-lg font-bold">
              {data.data.dueMilestone
                ? `已有效学习 ${data.data.activeDays} 天，做一次 ${data.data.dueMilestone} 天阶段评估`
                : data.data.nextMilestone
                  ? `累计有效 ${data.data.activeDays} 天，下一次评估在 ${data.data.nextMilestone} 天`
                  : `累计有效 ${data.data.activeDays} 天`}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
              30 题约 5 分钟：单词 12 · 词块 6 · 句型 6 · 听力 6。只测不改进度排期，报告可回看对比。
            </p>
            <button
              type="button"
              onClick={() => setPhase("quiz")}
              aria-label="开始阶段评估"
              className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] py-3 text-[17px] font-semibold text-[var(--on-accent)]"
            >
              <Play size={18} /> 开始评估
            </button>
          </section>
          {data.data.history[0] && (
            <ReportCard report={data.data.history[0]} onOpenCourse={onOpenCourse} />
          )}
          {data.data.history.length > 1 && (
            <section className="rounded-[20px] bg-[var(--surface)] p-5" aria-label="历史评估">
              <p className="font-semibold">历史评估</p>
              <ul className="mt-2 divide-y-[0.5px] divide-[var(--border)]">
                {data.data.history.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 py-2.5 text-sm">
                    <span className="font-semibold tabular-nums">{r.scorePct} 分</span>
                    <span className="text-[var(--dim)]">
                      {r.milestone > 0 ? `${r.milestone} 天 · ` : ""}{r.localDate} · 估识 {r.estimatedKnown.toLocaleString()} 词
                    </span>
                    <span className="ml-auto flex gap-1" aria-hidden="true">
                      {r.sections.map((s) => (
                        <span
                          key={s.section}
                          title={`${s.label} ${s.pct}%`}
                          className={`h-2 w-2 rounded-full ${s.pct >= 80 ? "bg-[var(--green-fill)]" : s.pct >= 60 ? "bg-[var(--amber-fill)]" : "bg-[var(--danger-fill)]"}`}
                        />
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={restart}
                aria-label="再测一次阶段评估"
                className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 py-2 text-sm font-semibold"
              >
                <RotateCcw size={15} /> 再测一次
              </button>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
