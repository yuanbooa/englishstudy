// 句型详情页（练习统一走课程队列，旧句型会话组件已删）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { ChunkPhonicsTitle } from "./Phonics";
import { AddToCourseButton } from "./AddToCourse";
import { StarButton } from "./StarButton";
import { KnowledgeLinks } from "./KnowledgeLinks";
import {
ActiveBadge,
Badge,
DecisionBar,
ErrorState,
FamiliarityMarks,
Loading,
NavHeader,
PatternBody,
PreviousSentence,
SpeakButtons,
STATUS_LABELS,
effectiveConfidence,
todayLocal,
} from "./shared";

export function PatternDetail({
  patternId,
  onBack,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  patternId: string;
  onBack: () => void;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["pattern", patternId],
    queryFn: () => api.getPattern({ patternId }),
  });
  const [notice, setNotice] = useState("");
  const [lastLog, setLastLog] = useState<{ logId: number; label: string } | null>(null);
  const setState = useMutation({
    mutationFn: (action: "known" | "master" | "star" | "unstar" | "unmark" | "reset" | "unknown" | "unsure") =>
      api.setPatternState({ patternId, action, localDate: todayLocal(), context: "manual" }),
    onSuccess: (data, action) => {
      const labels: Record<string, string> = {
        unknown: "已进生词本（忘了，置信低）",
        unsure: "已进生词本（模糊，置信中低）",
        star: "已加入生词本（置信中低，3 天后抽查）",
        unstar: "已移出生词本，已排抽查日期不变",
        known: "已进熟词本（记得，待确认，置信中高）",
        master: "已进熟词本（秒懂，已确认，置信高）",
        unmark: "已移出熟词本，已排抽查日期不变",
        reset: "进度已重置，可撤销恢复",
      };
      setNotice(
        data.progress && ["star", "known", "master", "unknown", "unsure"].includes(action)
          ? `${labels[action] ?? "已更新"}（当前间隔 ${data.progress.intervalDays} 天，下次抽查 ${
              data.progress.dueAt
                ? new Date(data.progress.dueAt).toLocaleDateString("zh-CN")
                : "—"
            }）`
          : (labels[action] ?? "已更新"),
      );
      setLastLog(data.logId > 0 ? { logId: data.logId, label: labels[action] ?? "" } : null);
      queryClient.invalidateQueries({ queryKey: ["pattern", patternId] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`操作失败：${e.message}`),
  });
  const undo = useMutation({
    mutationFn: (logId: number) => api.undoGrade({ logId }),
    onSuccess: () => {
      setNotice("已撤销上一步。");
      setLastLog(null);
      queryClient.invalidateQueries({ queryKey: ["pattern", patternId] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });

  return (
    <div className="px-4 pb-10 sm:px-6 md:pb-12 lg:px-8">
      <NavHeader title="句型详情" backLabel="返回" onBack={onBack} />
      {data.isPending ? (
        <Loading />
      ) : data.error ? (
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      ) : (
        <>
          <article className="@container rounded-[20px] bg-[var(--surface)] p-5 md:p-7">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <ChunkPhonicsTitle
                  chunk={data.data.pattern.pattern}
                  phonics={data.data.pattern.phonics}
                />
              </div>
              <div className="shrink-0 pt-1.5">
                <FamiliarityMarks
                  familiarity={data.data.progress?.familiarity}
                  confidence={data.data.progress?.confidence}
                  status={data.data.progress?.status}
                  dueAt={data.data.progress?.dueAt}
                  legacySchedule={data.data.progress?.legacySchedule}
                  size="sm"
                  caption
                />
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <SpeakButtons text={data.data.pattern.pattern.replace(/\.\.\./g, "")} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Badge>{data.data.pattern.cefr}</Badge>
              {data.data.active && <ActiveBadge />}
              <Badge tone="accent">{data.data.pattern.group}</Badge>
              <Badge>{data.data.pattern.category}</Badge>
              {data.data.pattern.subcategory && (
                <Badge>{data.data.pattern.subcategory}</Badge>
              )}
              {!data.data.progress?.familiarity && (
                <Badge>{STATUS_LABELS[data.data.progress?.status ?? "new"]}</Badge>
              )}
            </div>
            <div className="mt-4">
              <PatternBody pattern={data.data.pattern} onOpenWord={onOpenWord} onOpenChunk={onOpenChunk} onOpenPattern={onOpenPattern} />
            </div>
          </article>
          <KnowledgeLinks term={data.data.pattern.pattern} patternId={patternId} />
          {notice && (
            <p role="status" className="mt-3 flex items-center justify-between gap-2 rounded-[14px] bg-[var(--green-soft)] p-3.5 text-sm text-[var(--green)]">
              <span>{notice}</span>
              {lastLog && (
                <button
                  type="button"
                  disabled={undo.isPending}
                  onClick={() => undo.mutate(lastLog.logId)}
                  className="shrink-0 font-semibold underline underline-offset-4 disabled:opacity-50"
                >
                  撤销
                </button>
              )}
            </p>
          )}
          <div className="mt-4">
            <DecisionBar
              previews={data.data.manualPreviews}
              disabled={setState.isPending}
              onGrade={(g) =>
                setState.mutate(
                  g === "again"
                    ? "unknown"
                    : g === "hard"
                      ? "unsure"
                      : g === "good"
                        ? "known"
                        : "master",
                )
              }
              currentConfidence={effectiveConfidence(
                data.data.progress?.familiarity,
                data.data.progress?.confidence,
                data.data.progress?.status,
              )}
              currentDueAt={data.data.progress?.dueAt}
              manualMode
              requeueHint={false}
              hint="点选即改状态 · 点当前档延排期 · 升档不缩短、降档不延后抽查日"
            />
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-[14px] bg-[var(--surface)] px-2 py-1 text-sm font-medium">
              <StarButton kind="pattern" id={patternId} starred={data.data.progress?.starred ?? false} title={data.data.pattern.pattern} />
              收藏
            </span>
            <AddToCourseButton kind="pattern" itemId={patternId} title={data.data.pattern.pattern} />
            {data.data.progress?.familiarity && (
              <button
                type="button"
                disabled={setState.isPending}
                onClick={() =>
                  setState.mutate(
                    data.data.progress?.familiarity === "new" ? "unstar" : "unmark",
                  )
                }
                className="min-h-12 rounded-[14px] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
              >
                移出{data.data.progress.familiarity === "new" ? "生词本" : "熟词本"}（抽查日期不变）
              </button>
            )}
            {data.data.progress && (
              <button
                type="button"
                disabled={setState.isPending}
                onClick={() => setState.mutate("reset")}
                className="min-h-12 rounded-[14px] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--danger)] disabled:opacity-50"
              >
                重置进度（可撤销）
              </button>
            )}
          </div>
          <div className="mt-6">
            <h2 className="mb-2 px-0.5 text-xl font-bold tracking-tight">学习记录</h2>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              {data.data.progress
                ? `练习 ${data.data.progress.reps} 次 · 答对 ${data.data.progress.correctCount} · 答错 ${data.data.progress.wrongCount} · 当前间隔 ${data.data.progress.intervalDays} 天${
                    data.data.progress.dueAt
                      ? ` · 下次抽查 ${new Date(data.data.progress.dueAt).toLocaleDateString("zh-CN")}`
                      : ""
                  }${data.data.progress.legacySchedule ? " · 旧排期" : ""}`
                : `还没有练过这个${data.data.pattern.group}。`}
            </p>
            {data.data.progress?.mySentence && (
              <div className="mt-3">
                <PreviousSentence sentence={data.data.progress.mySentence} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
