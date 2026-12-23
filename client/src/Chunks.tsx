// 词块详情页（练习统一走课程队列，旧词块会话组件已删）。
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
ChunkBody,
DecisionBar,
ErrorState,
FamiliarityMarks,
Loading,
NavHeader,
PreviousSentence,
PronunciationRow,
SectionTitle,
STATUS_LABELS,
effectiveConfidence,
todayLocal,
} from "./shared";

export function ChunkDetail({
  chunkId,
  onBack,
  onOpenChunk,
  onOpenWord,
  onOpenPattern,
}: {
  chunkId: string;
  onBack: () => void;
  onOpenChunk?: (id: string) => void;
  onOpenWord?: (id: number) => void;
  onOpenPattern?: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["chunk", chunkId],
    queryFn: () => api.getChunk({ chunkId }),
  });
  const [notice, setNotice] = useState("");
  const [lastLog, setLastLog] = useState<{ logId: number; label: string } | null>(null);
  const setState = useMutation({
    mutationFn: (action: "known" | "master" | "star" | "unstar" | "unmark" | "reset" | "unknown" | "unsure") =>
      api.setChunkState({ chunkId, action, localDate: todayLocal(), context: "manual" }),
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
      queryClient.invalidateQueries({ queryKey: ["chunk", chunkId] });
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
      queryClient.invalidateQueries({ queryKey: ["chunk", chunkId] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });

  return (
    <div className="px-4 pb-10 sm:px-6 md:pb-12 lg:px-8">
      <NavHeader title="词块详情" backLabel="返回" onBack={onBack} />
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
                  chunk={data.data.chunk.chunk}
                  phonics={data.data.chunk.phonics}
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
            <div className="mt-2">
              <PronunciationRow
                text={data.data.chunk.chunk}
                ipaUk={data.data.chunk.ipaUk}
                ipaUs={data.data.chunk.ipaUs}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Badge>{data.data.chunk.cefr}</Badge>
              {data.data.active && <ActiveBadge />}
              <Badge>{data.data.chunk.category}</Badge>
              <Badge>{data.data.chunk.subcategory}</Badge>
              {data.data.chunk.chunkType !== data.data.chunk.category && (
                <Badge tone="accent">{data.data.chunk.chunkType}</Badge>
              )}
              {data.data.chunk.variantOf && <Badge>变体</Badge>}
              {!data.data.progress?.familiarity && (
                <Badge>{STATUS_LABELS[data.data.progress?.status ?? "new"]}</Badge>
              )}
            </div>
            <div className="mt-4">
              <ChunkBody chunk={data.data.chunk} showAll onOpenWord={onOpenWord} onOpenChunk={onOpenChunk} onOpenPattern={onOpenPattern} />
            </div>
          </article>
          <KnowledgeLinks term={data.data.chunk.chunk} chunkId={chunkId} />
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
              <StarButton kind="chunk" id={chunkId} starred={data.data.progress?.starred ?? false} title={data.data.chunk.chunk} />
              收藏
            </span>
            <AddToCourseButton kind="chunk" itemId={chunkId} title={data.data.chunk.chunk} />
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
          {data.data.chunk.variants.length > 0 && (
            <div className="mt-6">
              <SectionTitle>
                {data.data.chunk.variantOf ? "主条" : "变体"}
              </SectionTitle>
              <div className="rounded-[20px] bg-[var(--surface)] px-4 py-1">
                <ul className="divide-y-[0.5px] divide-[var(--border)]">
                  {data.data.chunk.variants.map((v) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        disabled={!onOpenChunk}
                        onClick={() => onOpenChunk?.(v.id)}
                        aria-label={`查看${v.relation === "main" ? "主条" : "变体"}词块 ${v.chunk}`}
                        className="w-full py-3 text-left disabled:cursor-default"
                      >
                        <p className="flex items-center gap-2">
                          <span className="headword text-[16px] font-semibold">{v.chunk}</span>
                          <Badge>{v.cefr}</Badge>
                          <Badge tone="accent">
                            {v.relation === "main" ? "主条" : "变体"}
                          </Badge>
                        </p>
                        <p className="headword mt-0.5 text-sm text-[var(--amber)]">{v.pattern}</p>
                        <p className="text-sm text-[var(--dim)]">{v.meaningsZh}</p>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

            </div>
          )}
          <div className="mt-6">
            <SectionTitle>学习记录</SectionTitle>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              {data.data.progress
                ? `练习 ${data.data.progress.reps} 次 · 答对 ${data.data.progress.correctCount} · 答错 ${data.data.progress.wrongCount} · 当前间隔 ${data.data.progress.intervalDays} 天${
                    data.data.progress.dueAt
                      ? ` · 下次抽查 ${new Date(data.data.progress.dueAt).toLocaleDateString("zh-CN")}`
                      : ""
                  }${data.data.progress.legacySchedule ? " · 旧排期" : ""}`
                : "还没有练过这个词块。"}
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
