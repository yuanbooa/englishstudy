// 知识五表（查+练一体）：拼读法/构词法/造句法/功能词表/连接词表。
// 查：搜索 + 分组对照（服务端单份真值；拼读/造句课文正文取
// modules-data 单份真值合并渲染，不复制第二份）。
// 练：顶部判分卡（到期数 + 已学徽章 + 开始判分），训练区容器
// 货架不列课，进度与条目同一份账。易混是构词法附录，方法说明已删。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Play, Search, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import {
FiveStepSession,
fiveStepEntry,
type FiveStepKind,
} from "./FiveStep";
import { GRAMMAR_LESSONS, PHONICS_LESSONS, type ModuleKind } from "./modules-data";
import { MorphologyLabelDetail, MorphologyLibrary } from "./Morphology";
import { MorphologyPracticePanel } from "./MorphologyPractice";
import {
EmptyState,
ErrorState,
Loading,
NavHeader,
SectionTitle,
speak,
todayLocal,
tzOffsetMinutes,
} from "./shared";

export type ReferenceKind =
  | "phonics"
  | "wordform"
  | "syntax"
  | "function"
  | "connectors";

export const REFERENCE_TITLES: Record<ReferenceKind, string> = {
  phonics: "拼读法",
  wordform: "构词法",
  syntax: "造句法",
  function: "功能词表",
  connectors: "连接词表",
};

export function ReferenceView({
  kind,
  anchor,
  onBack,
  backLabel = "返回课程知识段",
  onOpenCourseByName,
  onStartPractice,
  onOpenModuleLesson,
  onOpenPhonemeChart,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  kind: ReferenceKind;
  /** 错题回链锚点：section id（如 confusable），打开后滚动定位；
   *  morph:<labelId> 直达构词法标签详情。 */
  anchor?: string | null;
  onBack: () => void;
  backLabel?: string;
  onOpenCourseByName: (name: string) => void;
  onStartPractice: (kind: ReferenceKind | "confusable") => void;
  onOpenModuleLesson: (moduleKind: ModuleKind, lessonId: string) => void;
  onOpenPhonemeChart: () => void;
  onOpenWord?: (wordId: number) => void;
  onOpenChunk?: (chunkId: string) => void;
  onOpenPattern?: (patternId: string) => void;
}) {
  const [filter, setFilter] = useState(
    anchor?.startsWith("term:") ? anchor.slice("term:".length) : "",
  );
  const [morphLabelId, setMorphLabelId] = useState<string | null>(
    kind === "wordform" && anchor?.startsWith("morph:")
      ? anchor.slice("morph:".length)
      : null,
  );
  const data = useQuery({
    queryKey: ["reference-table", kind, todayLocal()],
    queryFn: () =>
      api.getReferenceTable({
        kind,
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const anchorRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (anchor && data.data) {
      anchorRef.current?.scrollIntoView({ block: "start" });
    }
  }, [anchor, data.data]);

  const q = filter.trim().toLowerCase();
  const sections = useMemo(() => {
    const all = data.data?.sections ?? [];
    if (!q) return all;
    return all
      .map((section) => ({
        ...section,
        rows: section.rows.filter(
          (row) =>
            row.term.toLowerCase().includes(q) ||
            row.note.toLowerCase().includes(q) ||
            row.example.toLowerCase().includes(q) ||
            (row.exampleZh ?? "").includes(q) ||
            (row.badge ?? "").includes(q),
        ),
      }))
      .filter((section) => section.rows.length > 0);
  }, [data.data, q]);

  const lessons =
    kind === "phonics"
      ? PHONICS_LESSONS.map((l) => ({ moduleKind: "phonics" as ModuleKind, lesson: l }))
      : kind === "syntax"
        ? GRAMMAR_LESSONS.map((l) => ({ moduleKind: "grammar" as ModuleKind, lesson: l }))
        : [];
  const visibleLessons = q
    ? lessons.filter(
        ({ lesson }) =>
          lesson.title.toLowerCase().includes(q) ||
          lesson.group.toLowerCase().includes(q) ||
          lesson.points.some(
            (point) =>
              point.t.toLowerCase().includes(q) ||
              point.d.toLowerCase().includes(q),
          ),
      )
    : lessons;
  const practice = data.data?.practice;
  const [notice, setNotice] = useState("");
  const [showLogicChunks, setShowLogicChunks] = useState(false);
  // 查面条目/例词关联：精确命中底座词/词块/句型才跳详情，构词方法层
  // 词缀/词根精确命中标签才跳标签；未命中明示，不做假链接。带
  // 「标签库未收」徽标的 11 项保留方法层讲授，点击给专属说明
  // （micro/tele 词根可达前缀库标签），不像坏链。
  const resolveTerm = async (raw: string, badge?: string) => {
    const term = raw.replace(/\s*⭐$/, "").replace(/\.\.\.$/, "").trim();
    if (!term || /[\u4e00-\u9fff]/.test(term)) return;
    try {
      const browse = (browseKind: "word" | "chunk" | "pattern") =>
        api.browseLibrary({
          kind: browseKind, book: "all", query: term,
          section: "flat", pageSize: 5, tzOffsetMinutes: tzOffsetMinutes(),
        });
      if (onOpenWord && !term.includes(" ") && !term.includes("-")) {
        const hit = (await browse("word")).items.find(
          (i) => i.title.toLowerCase() === term.toLowerCase(),
        );
        if (hit) { onOpenWord(Number(hit.id)); return; }
      }
      if (onOpenChunk) {
        const hit = (await browse("chunk")).items.find(
          (i) => i.title.toLowerCase() === term.toLowerCase(),
        );
        if (hit) { onOpenChunk(String(hit.id)); return; }
      }
      if (onOpenPattern) {
        const hit = (await browse("pattern")).items.find(
          (i) => i.title.toLowerCase() === term.toLowerCase(),
        );
        if (hit) { onOpenPattern(String(hit.id)); return; }
      }
      if (kind === "wordform") {
        const core = term.replace(/-/g, "").split("/")[0] ?? term;
        const hits = (await api.searchMorphology({ query: core })).hits;
        const hit =
          hits.find(
            (h) => h.label.form.toLowerCase() === term.toLowerCase(),
          ) ??
          (badge
            ? hits.find(
                (h) =>
                  h.label.form.toLowerCase().replace(/-/g, "") ===
                  term.toLowerCase(),
              )
            : undefined);
        if (hit) { setMorphLabelId(hit.label.id); return; }
      }
      setNotice(
        badge
          ? `「${term}」保留方法层讲授；${badge}，不设标签页。已为你朗读。`
          : `「${term}」在底座/标签库里没有精确条目，已为你朗读。`,
      );
      speak(term.replace(/-/g, ""));
    } catch {
      speak(term.replace(/-/g, ""));
    }
  };
  const termLinkable = (raw: string) =>
    /^[A-Za-z][A-Za-z' /-]*$/.test(raw.replace(/\s*⭐$/, "").replace(/\.\.\.$/, "").trim());

  if (kind === "wordform" && morphLabelId) {
    return (
      <MorphologyLabelDetail
        labelId={morphLabelId}
        backLabel="返回构词法专栏"
        onBack={() => setMorphLabelId(null)}
        onOpenWord={onOpenWord}
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader
        title={data.data?.title ?? REFERENCE_TITLES[kind]}
        backLabel={backLabel}
        onBack={onBack}
      />
      {data.isPending ? (
        <Loading text="正在打开…" />
      ) : data.error || !data.data ? (
        <ErrorState
          message={data.error?.message ?? "打开失败"}
          onRetry={() => data.refetch()}
        />
      ) : (
        <>
          <h1 className="large-title pt-2">{data.data.title}</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">{data.data.subtitle}</p>

          {practice && (
            <div className="mt-4 flex items-center gap-3 rounded-[16px] bg-[var(--surface)] px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">
                  练 · {practice.practiceLabel}
                </p>
                <p className="text-[13px] text-[var(--dim)]">
                  {practice.due > 0 ? `到期 ${practice.due} · ` : ""}
                  已学 {practice.learned}/{practice.total}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onStartPractice(kind)}
                aria-label={`开始${data.data.title}判分练习，${practice.practiceLabel}`}
                className="flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-4 py-2 font-semibold text-[var(--accent)]"
              >
                <Play size={16} /> 开始判分
              </button>
            </div>
          )}
          {kind === "wordform" && (
            <button
              type="button"
              onClick={() => onStartPractice("confusable")}
              aria-label="开始易混辨析判分，一组 6 组语境选择"
              className="mt-2 flex min-h-12 w-full items-center justify-between rounded-[14px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>附录 · 易混辨析判分</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}
          {kind === "wordform" && (
            <MorphologyPracticePanel
              onOpenLabel={setMorphLabelId}
              onOpenWord={onOpenWord}
            />
          )}
          {kind === "wordform" && (
            <MorphologyLibrary
              onOpenLabel={setMorphLabelId}
              onOpenWord={onOpenWord}
            />
          )}
          {kind === "phonics" && (
            <button
              type="button"
              onClick={onOpenPhonemeChart}
              aria-label="打开互动音标表，44 音素点读"
              className="mt-2 flex min-h-12 w-full items-center justify-between rounded-[14px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>互动音标表 · 44 音素</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}
          {kind === "connectors" && (
            <button
              type="button"
              onClick={() => onOpenCourseByName("写作课")}
              aria-label="去写作课连接词单元"
              className="mt-2 flex min-h-12 w-full items-center justify-between rounded-[14px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
            >
              <span>写作课 · 连接词单元（双引用）</span>
              <ChevronRight size={17} className="shrink-0" />
            </button>
          )}

          {kind === "wordform" && (
            <div className="mt-8">
              <SectionTitle>方法层</SectionTitle>
              <p className="-mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
                拆词五步、变体规则、同义根对照、猜词阶梯与易混附录，配合上方标签库使用。带「标签库未收 · 底座内成员不足」徽标的 11 项是方法层骨架、保留讲授，只是全书词条对齐底座后成员不足未进标签库——与标签库核心/常用/补充三层（已收标签的成员量）是不同口径。
              </p>
            </div>
          )}
          <label className="mt-4 flex min-h-11 items-center gap-2 rounded-[12px] bg-[var(--fill)] px-3">
            <Search size={16} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label={`在${data.data.title}里查找`}
              placeholder={kind === "wordform" ? "查找方法层…" : "查找…"}
              className="min-h-11 w-full bg-transparent text-[16px] outline-none"
            />
          </label>

          {visibleLessons.length > 0 && (
            <section className="mt-6" aria-label="课文">
              <SectionTitle>课文</SectionTitle>
              <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
                {visibleLessons.map(({ moduleKind, lesson }, i) => (
                  <button
                    key={lesson.id}
                    type="button"
                    onClick={() => onOpenModuleLesson(moduleKind, lesson.id)}
                    aria-label={`打开课文 ${lesson.title}`}
                    className={`flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left ${i > 0 ? "hairline-t" : ""}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px]">{lesson.title}</span>
                      <span className="block truncate text-[13px] text-[var(--dim)]">
                        {lesson.group}
                      </span>
                    </span>
                    <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
                  </button>
                ))}
              </div>
            </section>
          )}

          {sections.length === 0 && visibleLessons.length === 0 && (
            <EmptyState title="没有匹配的条目" hint="换个关键词试试" />
          )}
          {sections.map((section) => {
            // 逻辑连接引用分区默认折叠（45 块不淹没连接词表本体），
            // 搜索时直接展开命中行。
            const logicSection = section.id === "connectors-logic-chunks";
            const collapsed = logicSection && !q && !showLogicChunks;
            return (
            <section
              key={section.id}
              ref={anchor === section.id ? anchorRef : undefined}
              className="mt-6 scroll-mt-4"
              aria-label={section.title}
            >
              <SectionTitle>{section.title}</SectionTitle>
              {section.note && (
                <p className="-mt-1 mb-2 text-[13px] leading-relaxed text-[var(--dim)]">
                  {section.note}
                </p>
              )}
              {logicSection && !q && (
                <button
                  type="button"
                  onClick={() => setShowLogicChunks((v) => !v)}
                  aria-label={collapsed ? "展开词块库逻辑连接 45 块" : "收起词块库逻辑连接"}
                  aria-expanded={!collapsed}
                  className="mb-2 flex min-h-11 w-full items-center justify-between rounded-[14px] bg-[var(--surface)] px-4 py-2.5 text-left font-semibold text-[var(--accent)]"
                >
                  <span>{collapsed ? `展开 45 块（也可上方搜索 and so on 等）` : "收起逻辑连接块"}</span>
                  <ChevronRight
                    size={17}
                    className={`shrink-0 transition-transform ${collapsed ? "" : "rotate-90"}`}
                  />
                </button>
              )}
              {!collapsed && (
              <ul className="divide-y-[0.5px] divide-[var(--border)] rounded-[16px] bg-[var(--surface)] px-4">
                {section.rows.map((row, i) => (
                  <li key={`${row.term}-${i}`} className="py-2.5">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      {termLinkable(row.term) ? (
                        <button
                          type="button"
                          onClick={() =>
                            row.refKind === "chunk" && row.refId && onOpenChunk
                              ? onOpenChunk(row.refId)
                              : void resolveTerm(row.term, row.badge)
                          }
                          aria-label={
                            row.refKind === "chunk"
                              ? `打开词块 ${row.term} 详情`
                              : `查看 ${row.term} 关联详情`
                          }
                          className="headword min-h-9 py-1 text-left font-semibold text-[var(--accent)]"
                        >
                          {row.term}
                        </button>
                      ) : (
                        <span className="headword font-semibold">{row.term}</span>
                      )}
                      {row.badge && (
                        <span className="rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--amber)]">
                          {row.badge}
                        </span>
                      )}
                      {row.note && (
                        <span className="text-sm text-[var(--dim)]">{row.note}</span>
                      )}
                    </p>
                    {row.example && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[13px] leading-relaxed text-[var(--tertiary)]">
                        {row.example.includes("·") && !/[.?!]$/.test(row.example.trim())
                          ? row.example.split("·").map((part, j) => {
                              const word = part.trim().split(/\s+/)[0] ?? "";
                              return (
                                <span key={j} className="inline-flex items-center">
                                  {j > 0 && <span className="px-0.5">·</span>}
                                  {/^[A-Za-z][A-Za-z'-]*$/.test(word) ? (
                                    <button
                                      type="button"
                                      onClick={() => void resolveTerm(word)}
                                      aria-label={`查看例词 ${word} 详情`}
                                      className="headword min-h-9 px-1 py-1 font-medium text-[var(--accent)]"
                                    >
                                      {part.trim()}
                                    </button>
                                  ) : (
                                    <span>{part.trim()}</span>
                                  )}
                                </span>
                              );
                            })
                          : (
                            <>
                              <span>{row.example}</span>
                              {/^[A-Za-z]/.test(row.example) && (
                                <button
                                  type="button"
                                  onClick={() => speak(row.example)}
                                  aria-label={`朗读例句 ${row.example}`}
                                  className="flex min-h-9 w-9 items-center justify-center rounded-full text-[var(--accent)]"
                                >
                                  <Volume2 size={14} />
                                </button>
                              )}
                            </>
                          )}
                      </p>
                    )}
                    {row.exampleZh && (
                      <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--tertiary)]">
                        {row.exampleZh}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              )}
            </section>
            );
          })}
          {notice && (
            <button
              type="button"
              onClick={() => setNotice("")}
              aria-label="关闭提示"
              role="status"
              className="fixed bottom-safe-offset-6 left-1/2 z-30 max-w-[90vw] -translate-x-1/2 rounded-[20px] bg-[var(--text)] px-4 py-2.5 text-sm font-medium text-[var(--bg)] shadow-lg"
            >
              {notice}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** 五表判分会话：训练区的「练」面，结算走 gradeItem 一本账。 */
export function ReferenceSession({
  kind,
  nonce,
  paused = false,
  onExit,
  onAgain,
}: {
  kind: ReferenceKind | "confusable";
  nonce: number;
  paused?: boolean;
  onExit: () => void;
  onAgain: () => void;
}) {
  const today = todayLocal();
  const queryClient = useQueryClient();
  const [importNote, setImportNote] = useState("");
  // 空库/未导入时判分池为 0：显式导入知识练习题池（预置课+整合，
  // 尊重删除墓碑不复活已删课），不让「练」入口是死入口。
  const importPool = useMutation({
    mutationFn: async () => {
      await api.importPresetCourses({});
      return api.restructureCourses({});
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reference-practice"] });
      queryClient.invalidateQueries({ queryKey: ["reference"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      setImportNote("已导入，正在刷新题池…");
    },
    onError: (e) => setImportNote(`导入失败：${e.message}`),
  });
  const title = kind === "confusable" ? "易混辨析" : `${REFERENCE_TITLES[kind]}判分`;
  // 每次挂载唯一取条键：未结算退出重进必须重新取条洗牌，
  // 不能命中上一组的查询缓存（nonce 相同时尤其如此）。
  const [mountId] = useState(
    () =>
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const queue = useQuery({
    queryKey: ["reference-practice", kind, nonce, mountId],
    queryFn: () =>
      api.getReferencePractice({
        kind,
        localDate: today,
        tzOffsetMinutes: tzOffsetMinutes(),
        limit: kind === "confusable" ? 6 : 8,
      }),
    staleTime: Infinity,
  });
  if (queue.error) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6">
        <NavHeader title={title} backLabel="返回知识表" onBack={onExit} />
        <ErrorState message={queue.error.message} onRetry={() => queue.refetch()} />
      </div>
    );
  }
  return (
    <FiveStepSession
      key={nonce}
      sessionKey={`five-reference-${kind}-v1`}
      title={title}
      backLabel="返回知识表"
      paused={paused}
      clearSessionOnExit
      initialEntries={
        queue.data
          ? queue.data.items.map((item) =>
              fiveStepEntry({
                kind: item.kind as FiveStepKind,
                id: item.itemId,
                title: item.title,
                meaningsZh: item.meaningsZh,
                ipaUk: item.ipaUk,
                ipaUs: item.ipaUs,
                cefr: item.cefr,
                facet: item.facet,
                unitTitle: item.unitTitle,
                note: item.note,
                itemType: item.itemType,
                taskType: item.taskType,
                skillChain: (item as { skillChain?: string | null }).skillChain ?? null,
                payloadJson: item.payloadJson,
                exampleEn: item.exampleEn,
                exampleZh: item.exampleZh,
                example2En: item.example2En,
                example2Zh: item.example2Zh,
                isNew: item.isNew,
                suggestedDepth: item.suggestedDepth,
                progress: item.progress,
                gradePreviews: item.gradePreviews,
                detail: null,
              }),
            )
          : null
      }
      emptyState={
        <EmptyState
          title="这一组暂时没有判分条目"
          hint={
            importNote ||
            "判分题池还没导入（或对应训练课已被删除）。导入后即可判分练习，不动已有进度。"
          }
          action={
            <span className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={importPool.isPending}
                onClick={() => importPool.mutate()}
                aria-label="导入知识练习题池"
                className="min-h-12 rounded-[14px] bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50"
              >
                {importPool.isPending ? "导入中…" : "导入知识练习题池"}
              </button>
              <button
                type="button"
                onClick={onExit}
                className="min-h-12 rounded-[14px] bg-[var(--fill)] px-5 py-3 font-semibold"
              >
                回知识表
              </button>
            </span>
          }
        />
      }
      doneTitle="这一组判分完了"
      doneHint=""
      againLabel="再来一组"
      onExit={onExit}
      onAgain={onAgain}
      onGrade={(entry, grade, sentence, responseMs, depth, extra) =>
        api.gradeItem({
          kind: entry.item.kind,
          id: entry.item.id,
          grade,
          mode: "course",
          depth,
          ...(responseMs != null ? { responseMs } : {}),
          ...(sentence ? { sentence } : {}),
          ...(entry.requeues > 0 ? { requeue: true } : {}),
          ...(extra?.spokeCorrect ? { spokeCorrect: true } : {}),
          ...(extra?.mistakes?.length ? { mistakes: extra.mistakes } : {}),
          ...(extra?.taskMeta ? { taskMeta: extra.taskMeta } : {}),
          ...(extra?.taskErrors?.length ? { taskErrors: extra.taskErrors } : {}),
          localDate: today,
          tzOffsetMinutes: tzOffsetMinutes(),
        })
      }
    />
  );
}

/** 易混辨析判分会话（构词法附录）：兼容旧入口名。 */
export function ConfusableSession(props: {
  nonce: number;
  paused?: boolean;
  onExit: () => void;
  onAgain: () => void;
}) {
  return <ReferenceSession kind="confusable" {...props} />;
}
