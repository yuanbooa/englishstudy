// 错误日志 + 周复盘 + 主动词双数字（「我的」统计区）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, NotebookPen, Undo2, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import { Badge, SectionTitle, todayLocal } from "./shared";

type Center = ApiResponse<typeof api, "getReviewCenter">;
type Err = Center["today3"][number];
type Week = Center["week"];

const LAYER_META: Record<string, { label: string; cls: string }> = {
  A: { label: "A 影响理解", cls: "bg-[var(--danger-soft)] text-[var(--danger)]" },
  B: { label: "B 影响自然", cls: "bg-[var(--amber-soft)] text-[var(--amber)]" },
  C: { label: "C 小错", cls: "bg-[var(--fill)] text-[var(--dim)]" },
};

export interface KnowledgeAnchor {
  kind: "phonics" | "wordform" | "syntax" | "function" | "connectors";
  anchor?: string;
}

/** 构词法练习错题归因（部件）：错误日志按此筛选/重做。 */
const MORPH_ATTRIBUTIONS = [
  { value: "morph-root", label: "构词·词根" },
  { value: "morph-prefix", label: "构词·前缀" },
  { value: "morph-suffix", label: "构词·后缀" },
  { value: "morph-ed-ing", label: "构词·-ed/-ing" },
] as const;

/** 错题 → 知识五表锚点：按错误类型链回对应法表查，再回判分练。 */
function anchorFor(
  errorType: string,
  itemId?: string,
): { anchor: KnowledgeAnchor; label: string } | null {
  switch (errorType) {
    case "phonics":
    case "spelling":
    case "readfill":
    case "dictation":
    case "spell":
      return { anchor: { kind: "phonics" }, label: "查拼读法" };
    case "morph-root":
    case "morph-prefix":
    case "morph-suffix":
    case "morph-ed-ing":
      // 标签题 itemId=morph:<labelId> 直达标签详情；词题回构词法专栏。
      return itemId?.startsWith("morph:")
        ? { anchor: { kind: "wordform", anchor: itemId }, label: "查构词标签" }
        : { anchor: { kind: "wordform" }, label: "查构词法" };
    case "morphology":
      return { anchor: { kind: "wordform" }, label: "查构词法" };
    // 释义/选词错没有对应法表，回词详情看（下方「看详解」），不硬链构词法。
    case "meaning":
    case "zh2en":
    case "match":
    case "listen":
    case "choose":
    case "again":
    case "mixed":
    case "knowledge":
    case "task":
    case "reading":
    case "listening":
    case "speaking":
    case "passage":
      return null;
    case "read":
      return { anchor: { kind: "phonics" }, label: "查拼读法" };
    case "syntax":
      return { anchor: { kind: "syntax" }, label: "查造句法" };
    case "function":
      return { anchor: { kind: "function" }, label: "查功能词表" };
    case "connectors":
      return { anchor: { kind: "connectors" }, label: "查连接词表" };
    case "confusable":
      return {
        anchor: { kind: "wordform", anchor: "confusable" },
        label: "查易混附录",
      };
    case "longSentence":
    case "chunk":
    case "cloze":
    case "sentence":
      return { anchor: { kind: "syntax" }, label: "查造句法" };
    case "writing":
      return { anchor: { kind: "syntax" }, label: "查造句法" };
    case "dialogue":
      return { anchor: { kind: "function" }, label: "查功能词表" };
    default:
      return null;
  }
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

function ErrorRedo({
  err,
  onOpenItem,
  onOpenAnchor,
}: {
  err: Err;
  onOpenItem?: (kind: string, itemId: string) => void;
  onOpenAnchor?: (anchor: KnowledgeAnchor) => void;
}) {
  const due = err.dueDate <= todayLocal() && !err.resolved;
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [result, setResult] = useState("");
  const review = useMutation({
    mutationFn: (correct: boolean) =>
      api.reviewError({ id: err.id, correct, localDate: todayLocal() }),
    onSuccess: (res, correct) => {
      setResult(
        res.resolved
          ? "已划掉 ✓"
          : correct
            ? `改对了 · ${res.nextDue} 再抽查`
            : `还不会 · ${res.nextDue} 重做`,
      );
      queryClient.invalidateQueries({ queryKey: ["review-center"] });
    },
    onError: (e) => setResult(`保存失败：${e.message}`),
  });
  const layer = useMutation({
    mutationFn: (l: "A" | "B" | "C") => api.updateErrorLayer({ id: err.id, layer: l }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["review-center"] }),
  });
  // 可打字重做：标题是纯英文词/短语（≤5 词）。中文任务名/长句标题
  // 归一后为空或不可打，旧逻辑空目标 every() 恒真、任意输入判对；
  // 这类改「先回忆、揭晓自评」，不假装自动判分。
  const typable =
    /^[A-Za-z][A-Za-z'’\- ]*$/.test(err.title.trim()) &&
    err.title.trim().split(/\s+/).length <= 5;
  const target = norm(
    err.title.replace(/\b(sb|sth|someone|something)\b/g, ""),
  );
  // 释义线索：correctText「条目 · 释义…」取释义段，不露英文条目本身。
  const clue = (() => {
    const after = err.correctText.split("·").slice(1).join("·").trim();
    const seg = (after || err.correctText).split("。")[0]?.trim() ?? "";
    return seg && !seg.toLowerCase().includes(err.title.toLowerCase())
      ? seg
      : "";
  })();
  const check = () => {
    const got = norm(input);
    // 严格等值（槽位词 sb/sth 已剔）：多词/词序错不再判对。
    const correct = target.length > 0 && got === target;
    setRevealed(true);
    review.mutate(correct);
  };
  const selfGrade = (correct: boolean) => {
    setRevealed(true);
    review.mutate(correct);
  };
  return (
    <div className="rounded-[14px] bg-[var(--fill)] p-3.5">
      <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className={`rounded-md px-1.5 py-0.5 text-xs font-bold ${LAYER_META[err.layer]?.cls}`}>{LAYER_META[err.layer]?.label}</span>
        <Badge>{err.errorLabel}</Badge>
        <span className="text-[var(--dim)]">{err.localDate} · 错 {err.hitCount} 次 · {err.dueDate} 重做</span>
      </p>
      <p className="mt-1.5 text-sm text-[var(--dim)]">
        {err.wrongText}
        {clue ? ` · 线索：${clue}` : ""}
        {due
          ? typable
            ? " · 写出正确条目："
            : " · 先在心里回忆，再揭晓自评："
          : ` · 未到期，${err.dueDate} 再重做`}
      </p>
      {!due ? null : !revealed && !typable ? (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={review.isPending}
            aria-label="揭晓并自评记住了"
            onClick={() => selfGrade(true)}
            className="min-h-12 flex-1 rounded-[12px] bg-[var(--green-soft)] px-4 font-semibold text-[var(--green)] disabled:opacity-40"
          >
            记住了，揭晓
          </button>
          <button
            type="button"
            disabled={review.isPending}
            aria-label="揭晓并自评还没记住"
            onClick={() => selfGrade(false)}
            className="min-h-12 flex-1 rounded-[12px] bg-[var(--amber-soft)] px-4 font-semibold text-[var(--amber)] disabled:opacity-40"
          >
            还没记住
          </button>
        </div>
      ) : !revealed ? (
        <div className="mt-2 flex gap-2">
          <label htmlFor={`err-input-${err.id}`} className="sr-only">重做 {err.errorLabel}，写出正确条目</label>
          <input
            id={`err-input-${err.id}`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && input.trim()) check(); }}
            placeholder="Type the correct form…"
            autoCapitalize="none"
            className="min-h-12 min-w-0 flex-1 rounded-[12px] bg-[var(--surface)] px-3 text-[16px] outline-none"
          />
          <button
            type="button"
            disabled={!input.trim() || review.isPending}
            aria-label="检查重做答案"
            onClick={check}
            className="min-h-12 shrink-0 rounded-[12px] bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)] disabled:opacity-40"
          >
            检查
          </button>
        </div>
      ) : (
        <p className="mt-2 text-[15px]">
          <span className="headword font-semibold">{err.correctText}</span>
          {result && <span role="status" className="ml-2 text-sm font-medium text-[var(--green)]">{result}</span>}
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-[var(--dim)]">改层</span>
        {(["A", "B", "C"] as const).map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={err.layer === l}
            aria-label={`把这条错误改到 ${l} 层`}
            disabled={layer.isPending}
            onClick={() => layer.mutate(l)}
            className={`min-h-11 min-w-11 rounded-full px-3 text-sm font-semibold ${err.layer === l ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
          >
            {l}
          </button>
        ))}
        {revealed && onOpenAnchor && anchorFor(err.errorType, err.itemId) && (
          <button
            type="button"
            aria-label={`${anchorFor(err.errorType, err.itemId)?.label}，知识锚点`}
            onClick={() => {
              const found = anchorFor(err.errorType, err.itemId);
              if (found) onOpenAnchor(found.anchor);
            }}
            className="flex min-h-11 items-center gap-0.5 px-2 text-sm font-semibold text-[var(--accent)]"
          >
            {anchorFor(err.errorType, err.itemId)?.label} <ChevronRight size={15} />
          </button>
        )}
        {revealed && onOpenItem && err.kind !== "knowledge" && err.kind !== "custom" && (
          <button
            type="button"
            aria-label={`看 ${err.title} 详解`}
            onClick={() => onOpenItem(err.kind, err.itemId)}
            className="ml-auto flex min-h-11 items-center gap-0.5 px-2 text-sm font-semibold text-[var(--accent)]"
          >
            看详解 <ChevronRight size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

function WeekRow({ week, current }: { week: Week; current?: boolean }) {
  const lightCls =
    week.light === "green" ? "bg-[#34c759]" : week.light === "yellow" ? "bg-[#ffcc00]" : week.light === "red" ? "bg-[#ff3b30]" : "bg-[var(--fill-strong)]";
  const lightLabel = week.light === "green" ? "绿" : week.light === "yellow" ? "黄" : week.light === "red" ? "红" : "暂无";
  const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
  return (
    <div className={current ? "" : "hairline-t py-2.5 first:border-0"}>
      <p className="flex items-center gap-2 text-sm">
        <span className={`h-3 w-3 shrink-0 rounded-full ${lightCls}`} aria-hidden="true" />
        <span className="font-semibold">{current ? "本周" : week.weekStart.slice(5)} · {lightLabel}</span>
        <span className="text-[var(--dim)]">{week.weekStart} 至 {week.weekEnd}</span>
      </p>
      {current ? (
        <dl className="mt-2 divide-y-[0.5px] divide-[var(--border)]" aria-label="周复盘八问">
          {[
            ["1 · 有效学习天数", `${week.activeDays} 天`],
            ["2 · 新词正确率", pct(week.newWordAccuracy)],
            ["2b · 模糊（不计答对）", `${week.hardCount} 次 · ${pct(week.hardRate)}`],
            ["3 · 复习保持率", pct(week.retention)],
            ["4 · 阅读", `${week.readingCount} 篇 · ${week.readingMinutes} 分钟`],
            ["5 · 听力", `约 ${week.listeningMinutes} 分钟`],
            ["6 · 口语", `${week.speakingCount} 次`],
            ["7 · 写作", `${week.writingCount} 句`],
            ["8 · 本周判定", week.light === "none" ? "数据不足" : `${lightLabel}灯`],
          ].map(([label, value]) => (
            <div key={label} className="flex min-h-10 items-center justify-between gap-3 py-1.5 text-sm">
              <dt className="text-[var(--dim)]">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          有效 {week.activeDays} 天 · 新词正确率 {pct(week.newWordAccuracy)} · 模糊 {week.hardCount} 次（{pct(week.hardRate)}）· 保持率 {pct(week.retention)}
          <br />
          阅读 {week.readingCount} 篇 {week.readingMinutes} 分 · 听力约 {week.listeningMinutes} 分 · 口语 {week.speakingCount} 次 · 写作 {week.writingCount} 句
        </p>
      )}
    </div>
  );
}

export function ReviewCenter({
  onOpenItem,
  onOpenAnchor,
  focus,
  hideTitle = false,
}: {
  onOpenItem?: (kind: string, itemId: string) => void;
  onOpenAnchor?: (anchor: KnowledgeAnchor) => void;
  focus?: "errors" | "week";
  // 独立页已有 NavHeader 标题时隐藏内嵌标题，避免重复遮挡。
  hideTitle?: boolean;
}) {
  const errorsRef = useRef<HTMLDivElement>(null);
  const weekRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const today = todayLocal();
  const [showAll, setShowAll] = useState(false);
  const [morphFilter, setMorphFilter] = useState<string>("all");
  const [notice, setNotice] = useState("");
  const center = useQuery({
    queryKey: ["review-center", today],
    queryFn: () => api.getReviewCenter({ localDate: today }),
  });
  useEffect(() => {
    if (!focus || !center.data) return;
    const target = focus === "week" ? weekRef.current : errorsRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focus, center.data]);
  const apply = useMutation({
    mutationFn: () => api.applyWeeklySuggestion({ localDate: today }),
    onSuccess: (res) => {
      setNotice(`已应用：每日 ${res.prevDaily} → ${res.newDaily} 条`);
      queryClient.invalidateQueries({ queryKey: ["review-center"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
    },
    onError: (e) => setNotice(`应用失败：${e.message}`),
  });
  const undo = useMutation({
    mutationFn: (id: number) => api.undoWeeklySuggestion({ adjustmentId: id }),
    onSuccess: (res) => {
      setNotice(`已撤销，恢复每日 ${res.restoredDaily} 条`);
      queryClient.invalidateQueries({ queryKey: ["review-center"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });

  if (center.isPending) return null;
  if (center.error || !center.data) {
    return (
      <div className="mt-7 md:col-span-2 md:mt-0">
        {!hideTitle && <SectionTitle>错误日志与周复盘</SectionTitle>}
        <p className="rounded-[16px] bg-[var(--surface)] p-4 text-sm text-[var(--danger)]">
          读取失败：{center.error?.message}
          <button type="button" onClick={() => center.refetch()} className="ml-2 min-h-11 font-semibold underline underline-offset-4">重试</button>
        </p>
      </div>
    );
  }
  const d = center.data;
  const unresolved = d.errors.filter((e) => !e.resolved);
  const rest = unresolved.filter((e) => !d.today3.some((t) => t.id === e.id));
  // 归因筛选覆盖全部错误类型（构词四类排前，其余按条数），
  // 不只构词；未到期条目可查看、到期才可重做（卡内明示）。
  const typeCounts = (() => {
    const byType = new Map<string, { value: string; label: string; count: number }>();
    for (const e of unresolved) {
      const row = byType.get(e.errorType) ?? {
        value: e.errorType,
        label: e.errorLabel,
        count: 0,
      };
      row.count += 1;
      byType.set(e.errorType, row);
    }
    const morphOrder = MORPH_ATTRIBUTIONS.map((a) => a.value as string);
    return [...byType.values()].sort(
      (a, b) =>
        (morphOrder.indexOf(a.value) === -1 ? 99 : morphOrder.indexOf(a.value)) -
          (morphOrder.indexOf(b.value) === -1 ? 99 : morphOrder.indexOf(b.value)) ||
        b.count - a.count,
    );
  })();
  const morphTotal = unresolved.length;
  const morphFiltered =
    morphFilter === "all"
      ? []
      : unresolved.filter((e) => e.errorType === morphFilter);
  return (
    <div className="mt-7 md:col-span-2 md:mt-0">
      {!hideTitle && <SectionTitle>错误日志与周复盘</SectionTitle>}

      {/* 主动双数字 */}
      <div className="flex items-center gap-3 rounded-[16px] bg-[var(--surface)] px-4 py-3.5">
        <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#ff9500] text-white" aria-hidden="true">
          <Zap size={17} />
        </span>
        <p className="min-w-0 flex-1 text-[15px] leading-snug">
          已学 <span className="font-bold tabular-nums">{d.active.globalLearned.toLocaleString()}</span>
          <span className="mx-1.5 text-[var(--tertiary)]">·</span>
          主动 <span className="font-bold tabular-nums text-[var(--accent)]">{d.active.globalActive.toLocaleString()}</span>
          <span className="block truncate text-[13px] text-[var(--dim)]">
            全局口径{d.active.courseName ? ` · 本课「${d.active.courseName}」已学 ${d.active.courseLearned}/${d.active.courseTotal} · 主动 ${d.active.courseActive}` : ""}
          </span>
        </p>
      </div>

      {/* 每日 3 条 */}
      <div ref={errorsRef} className="mt-3 scroll-mt-4 rounded-[20px] bg-[var(--surface)] p-4">
        <p className="flex items-center gap-2 font-semibold">
          <NotebookPen size={18} className="text-[var(--danger)]" />
          今日错误重做
          <span className="text-sm font-normal text-[var(--dim)]">
            A {d.layerCounts.A} · B {d.layerCounts.B} · C {d.layerCounts.C} · 已划掉 {d.layerCounts.resolved}
          </span>
        </p>
        {morphTotal > 0 && (
          <div
            className="mt-3 flex flex-wrap gap-1.5"
            aria-label="按错误归因筛选"
          >
            <button
              type="button"
              aria-pressed={morphFilter === "all"}
              aria-label="按错误归因筛选：全部错误"
              onClick={() => setMorphFilter("all")}
              className={`min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
                morphFilter === "all"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--fill)] text-[var(--dim)]"
              }`}
            >
              全部
            </button>
            {typeCounts.map((a) => (
              <button
                key={a.value}
                type="button"
                aria-pressed={morphFilter === a.value}
                aria-label={`按错误归因筛选：${a.label}，${a.count} 条`}
                onClick={() =>
                  setMorphFilter(morphFilter === a.value ? "all" : a.value)
                }
                className={`min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
                  morphFilter === a.value
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--fill)] text-[var(--dim)]"
                }`}
              >
                {a.label} {a.count}
              </button>
            ))}
          </div>
        )}
        {morphFilter !== "all" ? (
          morphFiltered.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--dim)]">
              这一归因下暂无未解决错误。
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {morphFiltered.map((err) => (
                <ErrorRedo key={err.id} err={err} onOpenItem={onOpenItem} onOpenAnchor={onOpenAnchor} />
              ))}
            </div>
          )
        ) : d.today3.length === 0 ? (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-[var(--green)]">
            <Check size={16} /> {unresolved.length > 0 ? `有 ${unresolved.length} 条未解决错误，今天未到期` : "暂无错误，答错会自动汇到这里"}
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {d.today3.map((err) => (
              <ErrorRedo key={err.id} err={err} onOpenItem={onOpenItem} onOpenAnchor={onOpenAnchor} />
            ))}
          </div>
        )}
        {morphFilter === "all" && rest.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={showAll}
              aria-label={showAll ? "收起全部错误" : `查看全部 ${unresolved.length} 条错误`}
              onClick={() => setShowAll((v) => !v)}
              className="mt-2 min-h-11 px-1 text-sm font-semibold text-[var(--accent)]"
            >
              {showAll ? "收起" : `全部 ${unresolved.length} 条`}
            </button>
            {showAll && (
              <div className="space-y-2.5">
                {rest.map((err) => (
                  <ErrorRedo key={err.id} err={err} onOpenItem={onOpenItem} onOpenAnchor={onOpenAnchor} />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* 周复盘 */}
      <div ref={weekRef} className="mt-3 scroll-mt-4 rounded-[20px] bg-[var(--surface)] p-4">
        <WeekRow week={d.week} current />
        <p className="mt-2 text-[15px]">
          建议：<span className="font-semibold">{d.week.suggestion}</span>
          {d.week.suggestedDaily !== null && d.currentDaily !== null && !d.adjustment && (
            <span className="text-[var(--dim)]">（每日 {d.currentDaily} → {d.week.suggestedDaily} 条）</span>
          )}
        </p>
        {d.adjustment ? (
          <button
            type="button"
            disabled={undo.isPending}
            aria-label={`撤销周复盘调整，恢复每日 ${d.adjustment.prevDaily} 条`}
            onClick={() => undo.mutate(d.adjustment?.id as number)}
            className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--fill)] font-semibold disabled:opacity-50"
          >
            <Undo2 size={17} />
            已应用每日 {d.adjustment.newDaily} 条 · 撤销恢复 {d.adjustment.prevDaily}
          </button>
        ) : (d.week.light === "yellow" || d.week.light === "red") &&
          d.week.suggestedDaily !== null &&
          d.currentDaily !== null &&
          d.week.suggestedDaily < d.currentDaily ? (
          <button
            type="button"
            disabled={apply.isPending}
            aria-label={`一键应用周复盘建议：${d.week.suggestion}`}
            onClick={() => apply.mutate()}
            className="mt-3 min-h-12 w-full rounded-[14px] bg-[var(--accent)] font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {apply.isPending ? "应用中…" : "一键应用到当前课程"}
          </button>
        ) : null}
        {notice && <p role="status" className="mt-2 text-center text-sm text-[var(--green)]">{notice}</p>}
        <details className="mt-3">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-[var(--dim)]" aria-label="展开历史周复盘">
            历史周
          </summary>
          <div>
            {d.history.map((w) => (
              <WeekRow key={w.weekStart} week={w} />
            ))}
          </div>
        </details>
      </div>
    </div>
  );
}
