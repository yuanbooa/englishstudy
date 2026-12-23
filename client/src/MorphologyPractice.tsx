// 构词法五种练习（P2 有机融合）：入口在构词法专栏练习位，与现有
// 判分条目同一容器逻辑——不建新学习条目、不另建进度表。判分走
// logQuiz 统一通道：词题答对只记计数、答错进生词本提前抽查；
// 标签题（词根认义/后缀判词性）走 knowledge 口径。答错按部件
// 归因（词根/前缀/后缀/-ed-ing）进现有错误日志，可筛选重做；
// 拆词猜义按所选干扰项归因到具体部件，词族补全不露标签形、
// 给核心义+语境句挖空选家族词。
// 出题顺序服务端定版：生词本真词优先、核心层占多数排前、常用层
// 其次，补充层默认不出题（拆词猜义可开启）；-ed/-ing 只做底座内
// 12 对固定语境小题组，不加底座外对子凑量。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Lightbulb, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import { useSessionSnapshot } from "./session";
import { BreakdownBlocks, MORPH_TIER_NAME, MORPH_TYPE_NAME } from "./Morphology";
import {
  Badge,
  EmptyState,
  ErrorState,
  Loading,
  SectionTitle,
  todayLocal,
} from "./shared";

type Pools = ApiResponse<typeof api, "getMorphologyPracticePools">;
type Pool = Pools["pools"][number];
type PracticeType = Pool["type"];
type SetData = ApiResponse<typeof api, "getMorphologyPracticeSet">;
type Question = SetData["questions"][number];

const TYPE_HINT: Record<PracticeType, string> = {
  split: "给词与拆解部件（遮整词义），选词义；选错按干扰项归因到具体部件",
  root: "给词根形，选核心义（干扰项同语义场）",
  family: "不露标签形：给核心义与语境句挖空，选家族词",
  suffix: "遮词根只露后缀，判断产出词性",
  "ed-ing": "12 对固定题组 · 底座例句语境选方向",
};

const ATTRIBUTION_NAME: Record<Question["attribution"], string> = {
  "morph-root": "归因 · 词根",
  "morph-prefix": "归因 · 前缀",
  "morph-suffix": "归因 · 后缀",
  "morph-ed-ing": "归因 · -ed/-ing 方向",
};

const SOURCE_NAME: Record<Question["source"], string> = {
  newbook: "生词本真词",
  core: "核心层题池",
  common: "常用层题池",
  supplement: "补充层题池",
};

function PracticeSession({
  type,
  nonce,
  includeSupplement,
  onExit,
  onAgain,
  onOpenLabel,
  onOpenWord,
}: {
  type: PracticeType;
  nonce: number;
  includeSupplement: boolean;
  onExit: () => void;
  onAgain: () => void;
  onOpenLabel: (labelId: string) => void;
  onOpenWord?: (wordId: number) => void;
}) {
  const queryClient = useQueryClient();
  const seed = `${type}:${todayLocal()}:${nonce}`.slice(0, 80);
  const set = useQuery({
    queryKey: ["morphology-practice", type, seed, includeSupplement],
    queryFn: () =>
      api.getMorphologyPracticeSet({
        type,
        seed,
        count: type === "ed-ing" ? 12 : 8,
        includeSupplement,
      }),
    staleTime: Infinity,
  });
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [results, setResults] = useState<
    { correct: boolean; attribution: Question["attribution"] }[]
  >([]);
  const [reflow, setReflow] = useState("");
  const [logError, setLogError] = useState("");
  // 中途退出/刷新恢复到原题：seed 确定性组题，快照只存位置与已答，
  // 已答题不重答不重复记账（幂等键再兜一层）。
  const session = useSessionSnapshot(
    `morph-practice-${seed}-${includeSupplement ? 1 : 0}`,
    index > 0 || picked !== null
      ? { localDate: todayLocal(), index, picked, results }
      : null,
    (snap) => {
      setIndex(snap.index);
      setPicked(snap.picked);
      setResults(snap.results);
    },
  );

  const log = useMutation({
    mutationFn: (args: {
      question: Question;
      correct: boolean;
      index: number;
      attribution: Question["attribution"];
      errorWrongText: string;
    }) =>
      api.logQuiz({
        kind: args.question.gradeKind,
        itemId: args.question.gradeItemId,
        // 拆词选错按所选干扰项对应的部件归因（逐选项），其余题型
        // 逐选项归因即题目级归因；答对记题目级归因。
        quizType: args.attribution,
        // 重试记账复用同一幂等键：首次实际成功也不会双记。
        idempotencyKey: `morph-${seed}-${args.index}-${args.question.id}`,
        correct: args.correct,
        localDate: todayLocal(),
        errorTitle: args.question.errorTitle,
        errorCorrectText: args.question.errorCorrectText,
        errorWrongText: args.errorWrongText,
      }),
    onSuccess: (res) => {
      setReflow(res.reflow);
      setLogError("");
      queryClient.invalidateQueries({ queryKey: ["review-center"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setLogError(`记账失败：${e.message}`),
  });

  if (set.isPending) return <Loading text="正在组题…" />;
  if (set.error || !set.data) {
    return (
      <ErrorState
        message={set.error?.message ?? "组题失败"}
        onRetry={() => set.refetch()}
      />
    );
  }
  const { pool, sourceCounts, questions } = set.data;
  if (questions.length === 0) {
    return (
      <EmptyState
        title="这一组暂时没有题目"
        hint={pool.note}
        action={
          <button
            type="button"
            onClick={onExit}
            className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
          >
            回构词练习
          </button>
        }
      />
    );
  }

  if (index >= questions.length) {
    const correct = results.filter((r) => r.correct).length;
    const wrongByAttribution = new Map<string, number>();
    for (const r of results) {
      if (!r.correct) {
        wrongByAttribution.set(
          r.attribution,
          (wrongByAttribution.get(r.attribution) ?? 0) + 1,
        );
      }
    }
    return (
      <div
        className="rounded-[16px] bg-[var(--surface)] p-5 text-center"
        aria-label={`${pool.title}完成`}
      >
        <p className="text-[20px] font-bold">
          {pool.title} · {correct}/{questions.length} 对
        </p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          {wrongByAttribution.size === 0
            ? "全对。答对只记计数，不改抽查间隔。"
            : `错题已按部件归因进错误日志（${[...wrongByAttribution]
                .map(([k, v]) => `${ATTRIBUTION_NAME[k as Question["attribution"]]} ${v} 题`)
                .join("、")}），可在错误日志按归因筛选重做；词题答错的词已进生词本。`}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => { session.clear(); onAgain(); }}
            aria-label={`再来一组${pool.title}`}
            className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
          >
            再来一组
          </button>
          <button
            type="button"
            onClick={() => { session.clear(); onExit(); }}
            aria-label="返回构词练习列表"
            className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold"
          >
            回练习列表
          </button>
        </div>
      </div>
    );
  }

  const q = questions[index] as Question;
  const answered = picked !== null;
  const isCorrect = answered && picked === q.answerIndex;
  // 所选选项的归因：拆词选错细化到具体部件，答对/其余为题目级。
  const pickedAttribution: Question["attribution"] =
    answered && !isCorrect
      ? (q.optionAttributions[picked] ?? q.attribution)
      : q.attribution;
  const pickedWrongText =
    answered && !isCorrect
      ? (q.optionErrorWrongTexts[picked] ?? q.errorWrongText)
      : q.errorWrongText;

  const pick = (optionIndex: number) => {
    if (answered) return;
    setPicked(optionIndex);
    const correct = optionIndex === q.answerIndex;
    const attribution = correct
      ? q.attribution
      : (q.optionAttributions[optionIndex] ?? q.attribution);
    setResults((prev) => [...prev, { correct, attribution }]);
    log.mutate({
      question: q,
      correct,
      index,
      attribution,
      errorWrongText: correct
        ? q.errorWrongText
        : (q.optionErrorWrongTexts[optionIndex] ?? q.errorWrongText),
    });
  };

  const next = () => {
    setIndex(index + 1);
    setPicked(null);
    setReflow("");
    setLogError("");
  };

  return (
    <div aria-label={`${pool.title}练习`}>
      <p className="text-[13px] tabular-nums text-[var(--dim)]">
        {pool.title} · 第 {index + 1}/{questions.length} 题 · 题池 {pool.size}
        {type === "ed-ing" ? " 对固定题组" : ""} · 本组生词本 {sourceCounts.newbook}
        {" · "}核心 {sourceCounts.core} · 常用 {sourceCounts.common}
        {sourceCounts.supplement > 0 ? ` · 补充 ${sourceCounts.supplement}` : ""}
      </p>
      <div className="mt-2 rounded-[16px] bg-[var(--surface)] p-4">
        <p className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">{SOURCE_NAME[q.source]}</Badge>
          <Badge>{MORPH_TIER_NAME[q.tier]}层</Badge>
          {q.label && (
            <Badge>
              {MORPH_TYPE_NAME[q.label.type]}
              {answered ? ` ${q.label.form}` : ""}
            </Badge>
          )}
        </p>
        <p className="headword mt-3 text-[22px] font-bold leading-snug">
          {q.prompt}
        </p>
        <p className="mt-1 text-sm text-[var(--dim)]">{q.promptSub}</p>
        {q.contextZh && (
          <p className="mt-1 text-sm text-[var(--dim)]">{q.contextZh}</p>
        )}
        {q.breakdown.length > 0 && (
          <div className="mt-3">
            <BreakdownBlocks
              entry={{
                n: 0,
                word: q.word,
                phonetic: "",
                definition: "",
                breakdown: q.breakdown,
                mnemonic: "",
                derivatives: [],
                note: "",
                baseWordId: q.baseWordId ?? 0,
                matchTier: 1,
                baseIpaUk: "",
                baseIpaUs: "",
                baseMeaningsZh: "",
              }}
              showResult={false}
            />
          </div>
        )}

        <div className="mt-4 grid gap-2" role="group" aria-label="选项">
          {q.options.map((option, i) => {
            const isAnswer = i === q.answerIndex;
            const isPicked = i === picked;
            const cls = !answered
              ? "bg-[var(--fill)]"
              : isAnswer
                ? "bg-[var(--green-soft)] text-[var(--green)]"
                : isPicked
                  ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                  : "bg-[var(--fill)] opacity-60";
            return (
              <button
                key={`${option}-${i}`}
                type="button"
                disabled={answered}
                aria-label={`选项 ${option}`}
                onClick={() => pick(i)}
                className={`flex min-h-12 items-center justify-between gap-2 rounded-[14px] px-4 py-2.5 text-left text-[16px] font-medium ${cls}`}
              >
                <span className="headword">{option}</span>
                {answered && isAnswer && <Check size={18} aria-hidden="true" />}
                {answered && isPicked && !isAnswer && (
                  <X size={18} aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        {answered && (
          <div
            role="status"
            className={`mt-3 rounded-[12px] px-3 py-2.5 text-sm leading-relaxed ${
              isCorrect
                ? "bg-[var(--green-soft)] text-[var(--green)]"
                : "bg-[var(--danger-soft)] text-[var(--danger)]"
            }`}
          >
            <p className="font-semibold">
              {isCorrect ? "对了。" : `不对，答案是 ${q.options[q.answerIndex]}。`}
              <span className="ml-1 font-normal">{ATTRIBUTION_NAME[pickedAttribution]}</span>
            </p>
            <p className="mt-1 text-[var(--text)]">{q.explain}</p>
            {q.mnemonic && (
              <p className="mt-1.5 flex items-start gap-1.5 text-[var(--text)]">
                <Lightbulb
                  size={15}
                  className="mt-0.5 shrink-0 text-[var(--amber)]"
                  aria-hidden="true"
                />
                <span>{q.mnemonic}</span>
              </p>
            )}
            {reflow && <p className="mt-1.5 text-[var(--dim)]">{reflow}</p>}
            {logError && (
              <p className="mt-1.5">
                {logError}
                <button
                  type="button"
                  aria-label="重试记账"
                  disabled={log.isPending}
                  onClick={() =>
                    log.mutate({
                      question: q,
                      correct: isCorrect,
                      index,
                      attribution: pickedAttribution,
                      errorWrongText: pickedWrongText,
                    })
                  }
                  className="ml-2 min-h-11 font-semibold underline underline-offset-4"
                >
                  重试记账
                </button>
              </p>
            )}
          </div>
        )}

        {answered && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {q.label && (
              <button
                type="button"
                onClick={() => onOpenLabel(q.label?.id as string)}
                aria-label={`打开所属标签 ${q.label.title} 详情`}
                className="min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-2 text-sm font-semibold text-[var(--accent)]"
              >
                查标签 {q.label.form}
              </button>
            )}
            {q.baseWordId !== null && onOpenWord && (
              <button
                type="button"
                onClick={() => onOpenWord(q.baseWordId as number)}
                aria-label={`查看单词 ${q.word} 详情`}
                className="min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-2 text-sm font-semibold text-[var(--accent)]"
              >
                看单词 {q.word}
              </button>
            )}
            <button
              type="button"
              onClick={next}
              aria-label={index + 1 < questions.length ? "下一题" : "完成这一组"}
              className="ml-auto flex min-h-12 items-center gap-1 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]"
            >
              {index + 1 < questions.length ? "下一题" : "完成"}
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={onExit}
        aria-label="退出构词练习，返回列表"
        className="mt-2 min-h-11 px-1 text-sm font-semibold text-[var(--accent)]"
      >
        退出练习
      </button>
    </div>
  );
}

/** 构词法专栏练习位：五种练习入口（题池大小明示）+ 会话。 */
export function MorphologyPracticePanel({
  onOpenLabel,
  onOpenWord,
}: {
  onOpenLabel: (labelId: string) => void;
  onOpenWord?: (wordId: number) => void;
}) {
  const pools = useQuery({
    queryKey: ["morphology-practice-pools"],
    queryFn: () => api.getMorphologyPracticePools({}),
    staleTime: Infinity,
  });
  const [active, setActive] = useState<{
    type: PracticeType;
    nonce: number;
    includeSupplement: boolean;
  } | null>(null);
  const [includeSupplement, setIncludeSupplement] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (active) {
      panelRef.current?.scrollIntoView({ block: "start" });
    }
  }, [active]);

  return (
    <section
      ref={panelRef}
      className="mt-7 scroll-mt-4"
      aria-label="构词法练习"
    >
      <SectionTitle>构词练习</SectionTitle>
      <p className="-mt-1 mb-3 text-[13px] leading-relaxed text-[var(--dim)]">
        五种练习只用底座内标注与词出题：生词本真词优先，核心层占多数排前、常用层其次，
        补充层默认不出题。答对只记计数不改抽查间隔；词题答错进生词本，错题按部件
        （词根/前缀/后缀/-ed-ing）归因进错误日志，可在那里按归因筛选重做。拆词猜义
        按所选干扰项归因到具体部件；词族补全不露标签形，给核心义与语境句选词。
      </p>

      {active ? (
        <PracticeSession
          key={`${active.type}-${active.nonce}`}
          type={active.type}
          nonce={active.nonce}
          includeSupplement={active.includeSupplement}
          onExit={() => setActive(null)}
          onAgain={() =>
            setActive({ ...active, nonce: Date.now() })
          }
          onOpenLabel={onOpenLabel}
          onOpenWord={onOpenWord}
        />
      ) : pools.isPending ? (
        <Loading text="正在打开练习题池…" />
      ) : pools.error || !pools.data ? (
        <ErrorState
          message={pools.error?.message ?? "练习题池打开失败"}
          onRetry={() => pools.refetch()}
        />
      ) : (
        <>
          <div className="divide-y-[0.5px] divide-[var(--border)] overflow-hidden rounded-[16px] bg-[var(--surface)]">
            {pools.data.pools.map((pool) => (
              <button
                key={pool.type}
                type="button"
                onClick={() =>
                  setActive({
                    type: pool.type,
                    nonce: Date.now(),
                    includeSupplement:
                      pool.type === "split" && includeSupplement,
                  })
                }
                aria-label={`开始${pool.title}练习，题池 ${pool.size}${pool.type === "ed-ing" ? " 对固定题组" : ""}`}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Play size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {pool.title}
                    {pool.type === "ed-ing" && (
                      <span className="ml-2 text-[13px] font-medium text-[var(--amber)]">
                        12 对固定题组
                      </span>
                    )}
                  </span>
                  <span className="block text-[13px] leading-relaxed text-[var(--dim)]">
                    {TYPE_HINT[pool.type]} · 题池 {pool.size.toLocaleString()}
                    {pool.type === "ed-ing"
                      ? " 对"
                      : `（核心 ${pool.core.toLocaleString()} · 常用 ${pool.common.toLocaleString()}）`}
                    {pool.type === "split" && includeSupplement
                      ? " · 本组含补充层"
                      : ""}
                  </span>
                  {pool.type === "ed-ing" && (
                    <span className="headword mt-0.5 block text-[13px] leading-relaxed text-[var(--tertiary)]">
                      {pools.data.edIngPairs
                        .map((p) => `${p.ed}/${p.ing}`)
                        .join(" · ")}
                    </span>
                  )}
                </span>
                <ChevronRight
                  size={17}
                  className="shrink-0 text-[var(--tertiary)]"
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={includeSupplement}
            aria-label="拆词猜义含补充层开关"
            onClick={() => setIncludeSupplement(!includeSupplement)}
            className={`mt-2 min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
              includeSupplement
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--surface)] text-[var(--dim)]"
            }`}
          >
            拆词猜义含补充层{includeSupplement ? "（已开，排在核心/常用之后）" : "（默认关）"}
          </button>
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--tertiary)]">
            题池边界：拆词猜义只用拆解部件 ≥2 的标注；词根认义不用补充层词根；
            词族补全只用底座成员 ≥3 的标签与有语境例句的家族词；后缀判词性排除词性不明的「其他」组与
            同形多词性的 -y；-ed/-ing 底座内只有 12 对干净题，单边词不凑对子。
          </p>
        </>
      )}
    </section>
  );
}
