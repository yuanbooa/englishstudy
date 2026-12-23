import {
useInfiniteQuery,
useMutation,
useQuery,
useQueryClient,
} from "@tanstack/react-query";
import {
Check,
ChevronDown,
ChevronRight,
Search,
SlidersHorizontal,
X,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { WordPhonicsHeader } from "./Phonics";
import { WordMorphologySection } from "./Morphology";
import { KnowledgeLinks } from "./KnowledgeLinks";
import { AddToCourseButton } from "./AddToCourse";
import { StarButton } from "./StarButton";
import {
ActiveBadge,
Badge,
CONFIDENCE_SHORT,
DecisionBar,
GRADE_LABEL_BY_CONFIDENCE,
DEPTH_LABELS,
effectiveConfidence,
FamiliarityMarks,
ErrorState,
Loading,
NavHeader,
PatternText,
PreviousSentence,
SectionTitle,
usePrimaryAccent,
TOPIC_LABELS,
WordBody,
todayLocal,
tzOffsetMinutes,
} from "./shared";

const FIELDS = actionFields<typeof Actions>();

type Kind = "word" | "chunk" | "pattern";
type Book = "all" | "newbook" | "knownbook";
type Sort = "queue" | "due" | "alpha" | "value";
type StatusFilter =
  | "all"
  | "new"
  | "learned"
  | "learning"
  | "review"
  | "unmarked"
  | "due"
  | "pending"
  | "active";
type LibraryItem = ApiResponse<typeof api, "browseLibrary">["items"][number];

interface BrowseParams {
  kind: Kind;
  book: Book;
  query: string;
  cefr: string;
  facet: string;
  status: StatusFilter;
  depth: "" | "D1" | "D2" | "D3";
  chunkType: string;
  patternGroup: "" | "搭配句型" | "语法句型";
  sort: Sort;
  section: "" | "group" | "flat";
  groupKey: string;
}

const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];
const CHUNK_CATEGORIES = [
  "功能表达",
  "动词短语",
  "场景表达",
  "逻辑连接",
  "名词词组",
  "副词词组",
];
const CHUNK_TYPES = [
  "句型框",
  "社交套话",
  "动词短语",
  "搭配",
  "名词词组",
  "逻辑连接",
  "副词词组",
];
type PatternGroup = "" | "搭配句型" | "语法句型";
const PATTERN_GROUPS: { value: PatternGroup; label: string }[] = [
  { value: "", label: "全部句型" },
  { value: "搭配句型", label: "搭配句型" },
  { value: "语法句型", label: "语法句型" },
];
const PATTERN_CATEGORIES = [
  "动词+to do",
  "动词+doing",
  "动词+宾语+to do",
  "动词+宾语+doing",
  "It句型",
  "比较句型",
  "其他句型",
];
const KIND_LABELS: Record<Kind, string> = {
  word: "单词",
  chunk: "词块",
  pattern: "句型",
};
const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "全部状态" },
  { value: "new", label: "未学" },
  { value: "learned", label: "已学" },
  { value: "learning", label: "学习中" },
  { value: "review", label: "复习中" },
  { value: "unmarked", label: "未标记" },
  { value: "due", label: "到期抽查" },
  { value: "pending", label: "生词待巩固" },
  { value: "active", label: "主动词" },
];
const SORT_LABELS: Record<Sort, string> = {
  queue: "学习队列",
  due: "抽查日",
  alpha: "字母",
  value: "价值分",
};
const BOOK_LABELS: Record<Book, string> = {
  all: "全部",
  newbook: "生词本",
  knownbook: "熟词本",
};

const SelectedKeyContext = createContext<string | undefined>(undefined);

function dueMeta(item: LibraryItem): string {
  if (!item.dueAt) return "";
  const d = new Date(item.dueAt);
  const date = `${d.getMonth() + 1}/${d.getDate()}`;
  if (item.overdue) return `已逾期 · ${date} 应抽查`;
  const days = Math.round((d.getTime() - Date.now()) / 86400000);
  if (days <= 0) return "今天抽查";
  return `${date} 抽查 · ${days} 天后`;
}

function LibraryRow({
  item,
  removeBook,
  removing,
  onOpen,
  onRemove,
}: {
  item: LibraryItem;
  removeBook: Book;
  removing: boolean;
  onOpen: (item: LibraryItem) => void;
  onRemove: (item: LibraryItem) => void;
}) {
  const selectedKey = useContext(SelectedKeyContext);
  const primaryAccent = usePrimaryAccent();
  const selected = selectedKey === `${item.kind}-${item.id}`;
  const conf = effectiveConfidence(item.familiarity, item.confidence, item.status);
  const facetLabel =
    item.kind === "chunk"
      ? [
          item.subcategory,
          item.chunkType && item.chunkType !== item.facet ? item.chunkType : "",
          item.variantOfTitle ? `变体 · 主条 ${item.variantOfTitle}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : item.kind === "pattern"
        ? [item.patternGroup, item.facet, item.subcategory]
            .filter(Boolean)
            .join(" · ")
        : "";
  const meta: { text: string; danger?: boolean }[] = [];
  if (item.familiarity) {
    meta.push({
      text: `${item.familiarity === "new" ? "生词本" : "熟词本"}${conf && GRADE_LABEL_BY_CONFIDENCE[conf] ? `·${GRADE_LABEL_BY_CONFIDENCE[conf]}` : ""}${
        conf ? ` · ${CONFIDENCE_SHORT[conf] ?? ""}` : ""
      }`,
    });
    if (item.legacySchedule)
      meta.push({ text: `旧排期 · 间隔 ${item.intervalDays} 天` });
    const due = dueMeta(item);
    if (due) meta.push({ text: due, danger: item.overdue });
  } else if (item.dueAt) {
    // Removed from its book but the scheduled check remains: say so in
    // the row instead of looking unmarked while entering the queue.
    meta.push({ text: "未标记（已移出本子，抽查保留）" });
    if (item.legacySchedule)
      meta.push({ text: `旧排期 · 间隔 ${item.intervalDays} 天` });
    const due = dueMeta(item);
    if (due) meta.push({ text: due, danger: item.overdue });
  }
  if (facetLabel) meta.push({ text: facetLabel });
  const canRemove =
    (removeBook === "newbook" && item.familiarity === "new") ||
    (removeBook === "knownbook" && item.familiarity === "known");
  return (
    <li className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onOpen(item)}
        aria-label={`查看${KIND_LABELS[item.kind]} ${item.title}`}
        aria-current={selected || undefined}
        className={`-mx-4 flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left active:bg-[var(--fill)] md:py-3.5 ${selected ? "bg-[var(--accent-soft)]" : ""}`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={`headword min-w-0 text-[17px] font-semibold md:text-[18px] ${
                item.kind === "pattern"
                  ? "line-clamp-2 break-words"
                  : "truncate"
              }`}
            >
              {item.kind === "pattern" ? (
                <PatternText pattern={item.title} />
              ) : (
                item.title
              )}
            </span>
            {item.kind === "word" && item.ipaUk && (
              <span className="ipa shrink-0 text-[13px] text-[var(--dim)]">
                {primaryAccent === "en-US" ? item.ipaUs || item.ipaUk : item.ipaUk}
              </span>
            )}
            {item.headVerb && (
              <span className="headword shrink-0 rounded-md bg-[var(--amber-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--amber)]">
                {item.headVerb} 家族
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-sm text-[var(--dim)]">
            {item.meaningsZh}
          </span>
          {item.kind === "chunk" && item.pattern && item.pattern !== item.title && (
            <span className="headword mt-0.5 block truncate text-[13px] text-[var(--amber)]">
              <PatternText pattern={item.pattern} />
            </span>
          )}
          {meta.length > 0 && (
            <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-[var(--dim)]">
              {meta.map((m, i) => (
                <span
                  key={i}
                  className={
                    m.danger ? "font-semibold text-[var(--danger)]" : undefined
                  }
                >
                  {m.text}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
          <FamiliarityMarks
            familiarity={item.familiarity}
            confidence={item.confidence}
            status={item.status}
            dueAt={item.dueAt}
            legacySchedule={item.legacySchedule}
            size="sm"
          />
          <Badge>{item.cefr}</Badge>
          {item.active && <ActiveBadge />}
          {item.kind === "word" && item.depth && (
            <Badge>{item.depth}</Badge>
          )}
        </span>
        <ChevronRight
          size={18}
          className="mt-1 shrink-0 self-center text-[var(--tertiary)]"
          aria-hidden="true"
        />
      </button>
      <StarButton kind={item.kind} id={item.id} starred={item.starred} title={item.title} />
      {canRemove && (
        <button
          type="button"
          disabled={removing}
          aria-label={`把 ${item.title} 移出${BOOK_LABELS[removeBook]}`}
          onClick={() => onRemove(item)}
          className="min-h-11 shrink-0 rounded-full bg-[var(--danger-soft)] px-3 py-1.5 text-sm font-medium text-[var(--danger)] disabled:opacity-50"
        >
          移出
        </button>
      )}
    </li>
  );
}

function PagedList({
  params,
  title,
  framed = false,
  showCount = false,
  removeBook = "all",
  emptyTitle,
  emptyHint,
  onClear,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
}: {
  params: BrowseParams;
  title?: string;
  framed?: boolean;
  showCount?: boolean;
  removeBook?: Book;
  emptyTitle: string;
  emptyHint?: string;
  onClear?: () => void;
  onOpenWord: (id: number) => void;
  onOpenChunk: (id: string) => void;
  onOpenPattern: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const list = useInfiniteQuery({
    queryKey: ["library", "list", params],
    queryFn: ({ pageParam }) =>
      api.browseLibrary({
        ...params,
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
        page: pageParam,
        pageSize: 30,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.items.length, 0);
      return loaded < lastPage.total ? allPages.length : undefined;
    },
  });
  const remove = useMutation({
    mutationFn: async (item: LibraryItem) =>
      item.kind === "word"
        ? await api.setWordState({
            wordId: Number(item.id),
            action: removeBook === "newbook" ? "unstar" : "unmark",
            localDate: todayLocal(),
            context: "manual",
          })
        : item.kind === "pattern"
          ? await api.setPatternState({
              patternId: item.id,
              action: removeBook === "newbook" ? "unstar" : "unmark",
              localDate: todayLocal(),
              context: "manual",
            })
          : await api.setChunkState({
              chunkId: item.id,
              action: removeBook === "newbook" ? "unstar" : "unmark",
              localDate: todayLocal(),
              context: "manual",
            }),
    onSuccess: (_data) => {
      setNotice(
        `已移出${BOOK_LABELS[removeBook]}`,
      );
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`移出失败：${e.message}`),
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;
  const unit = params.kind === "word" ? "词" : "条";
  return (
    <div
      className={framed ? "rounded-[16px] bg-[var(--surface)] px-4 py-1" : undefined}
    >
      {title && (
        <div className="flex items-baseline justify-between hairline-b py-2.5">
          <h3 className="font-semibold">{title}</h3>
          <span className="text-sm text-[var(--dim)]">
            {total === undefined ? "…" : `共 ${total.toLocaleString()} ${unit}`}
          </span>
        </div>
      )}
      {showCount && !title && total !== undefined && (
        <p className="py-2 text-sm text-[var(--dim)]">
          共 {total.toLocaleString()} {unit}
        </p>
      )}
      {notice && (
        <p role="status" className="py-2 text-sm leading-relaxed text-[var(--dim)]">
          {notice}
        </p>
      )}
      {list.isPending ? (
        <p className="py-8 text-center text-sm text-[var(--dim)]">加载中…</p>
      ) : list.error ? (
        <div className="py-6 text-center">
          <p className="text-sm text-[var(--danger)]">{list.error.message}</p>
          <button
            type="button"
            onClick={() => list.refetch()}
            className="mt-3 min-h-11 rounded-[12px] bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
          >
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="py-8 text-center">
          <p className="font-semibold">{emptyTitle}</p>
          {emptyHint && (
            <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
              {emptyHint}
            </p>
          )}
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              className="mt-4 min-h-11 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)]"
            >
              清除筛选与搜索
            </button>
          )}
        </div>
      ) : (
        <>
          <ul className="divide-y-[0.5px] divide-[var(--border)]">
            {items.map((item) => (
              <LibraryRow
                key={`${item.kind}-${item.id}`}
                item={item}
                removeBook={removeBook}
                removing={remove.isPending}
                onOpen={(it) =>
                  it.kind === "word"
                    ? onOpenWord(Number(it.id))
                    : it.kind === "pattern"
                      ? onOpenPattern(it.id)
                      : onOpenChunk(it.id)
                }
                onRemove={(it) => remove.mutate(it)}
              />
            ))}
          </ul>
          {list.hasNextPage ? (
            <button
              type="button"
              disabled={list.isFetchingNextPage}
              onClick={() => list.fetchNextPage()}
              className="min-h-12 w-full py-3 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
            >
              {list.isFetchingNextPage
                ? "加载中…"
                : `加载更多（已显示 ${items.length} / ${total?.toLocaleString()}）`}
            </button>
          ) : (
            total !== undefined &&
            total > 30 && (
              <p className="py-3 text-center text-xs text-[var(--dim)]">
                已全部显示
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}

function GroupCard({
  title,
  subtitle,
  total,
  newBook,
  knownBook,
  learned,
  tone = "plain",
  expanded,
  onToggle,
  children,
}: {
  title: string;
  subtitle: string;
  total: number;
  newBook?: number;
  knownBook?: number;
  learned?: number;
  tone?: "plain" | "due" | "pending";
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const titleCls =
    tone === "due"
      ? "text-[var(--danger)]"
      : tone === "pending"
        ? "text-[var(--amber)]"
        : "";
  const knownPct = total > 0 ? ((knownBook ?? 0) / total) * 100 : 0;
  const newPct = total > 0 ? ((newBook ?? 0) / total) * 100 : 0;
  return (
    <section className="rounded-[16px] bg-[var(--surface)] px-4">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={`${title}，${subtitle}${expanded ? "，收起" : "，展开"}`}
        onClick={onToggle}
        className="w-full py-3.5 text-left"
      >
        <span className="flex items-center gap-2">
          <span className={`text-[17px] font-bold ${titleCls}`}>{title}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
            {subtitle}
          </span>
          {newBook !== undefined && knownBook !== undefined && (
            <span className="shrink-0 text-[13px] text-[var(--dim)]">
              <span className="font-semibold text-[var(--amber)]">
                生 {newBook}
              </span>
              {" · "}
              <span className="font-semibold text-[var(--green)]">
                熟 {knownBook}
              </span>
            </span>
          )}
          <ChevronDown
            size={18}
            className={`shrink-0 text-[var(--tertiary)] motion-safe:transition-transform ${
              expanded ? "rotate-180" : ""
            }`}
          />
        </span>
        {learned !== undefined && (
          <span className="mt-2.5 flex items-center gap-2">
            <span
              className="flex h-[5px] flex-1 overflow-hidden rounded-full bg-[var(--fill)]"
              role="progressbar"
              aria-valuenow={total > 0 ? Math.round((learned / total) * 100) : 0}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${title}已学进度`}
            >
              <span
                className="h-full bg-[var(--green-fill)]"
                style={{ width: `${knownPct}%` }}
              />
              <span
                className="h-full bg-[var(--amber-fill)]"
                style={{ width: `${newPct}%` }}
              />
            </span>
            <span className="shrink-0 text-xs text-[var(--dim)]">
              已学 {learned}/{total}
            </span>
          </span>
        )}
      </button>
      {expanded && (
        <div className="hairline-t pb-2">{children}</div>
      )}
    </section>
  );
}

/** iOS sheet grouped section: small gray header + inset white card. */
function SheetSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-1.5 pl-4 text-[13px] text-[var(--dim)]">{label}</h3>
      {children}
    </section>
  );
}

/** Single-select iOS checkmark list (inset grouped). */
function CheckList({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <SheetSection label={label}>
      <div
        className="overflow-hidden rounded-[16px] bg-[var(--sheet-card)]"
        role="radiogroup"
        aria-label={label}
      >
        {options.map((o, i) => {
          const selected = value === o.value;
          return (
            <button
              key={o.value || "all"}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[17px] active:bg-[var(--fill)]"
            >
              <span className="relative flex-1">
                {i > 0 && (
                  <span
                    aria-hidden="true"
                    className="hairline-t absolute -top-2.5 left-0 right-[-1rem]"
                  />
                )}
                {o.label}
              </span>
              {selected && (
                <Check
                  size={20}
                  strokeWidth={2.6}
                  className="shrink-0 text-[var(--accent)]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </SheetSection>
  );
}

/** Capsule grid inside an inset card (many short options: levels, topics). */
function CapsuleGroup({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <SheetSection label={label}>
      <div
        className="flex flex-wrap gap-2 rounded-[16px] bg-[var(--sheet-card)] p-3"
        role="radiogroup"
        aria-label={label}
      >
        {options.map((o) => {
          const selected = value === o.value;
          return (
            <button
              key={o.value || "all"}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-pressed={selected}
              onClick={() => onChange(o.value)}
              className={`min-h-11 rounded-full px-3.5 py-1.5 text-[15px] ${
                selected
                  ? "bg-[var(--accent)] font-semibold text-white"
                  : "bg-[var(--fill)] text-[var(--text)]"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </SheetSection>
  );
}

/**
 * 词库：单词/词块/句型共用一个入口、一条生熟主线。顶部按参考图（大标题、
 * 搜索、三分段、筛选），句型段内再分全部/搭配句型 300/语法句型 100，
 * 下方全部/生词本/熟词本胶囊；默认按学习路径分组（到期抽查 → 生词本
 * 待巩固 → CEFR 层 / 词块类别 / 句型组别+类别），搜索跨三库分组，
 * 筛选走底部面板并与生熟胶囊、搜索叠加。
 */
export function Library({
  initialKind = "word",
  initialBook,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
  detail,
  selectedKey,
}: {
  initialKind?: Kind;
  initialBook?: string;
  onOpenWord: (id: number) => void;
  onOpenChunk: (id: string) => void;
  onOpenPattern: (id: string) => void;
  /** Tablet right pane (master-detail); undefined on phone / unselected. */
  detail?: React.ReactNode;
  selectedKey?: string;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [book, setBook] = useState<Book>(
    initialBook === "newbook" || initialBook === "knownbook"
      ? initialBook
      : "all",
  );
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [cefr, setCefr] = useState("");
  const [facet, setFacet] = useState("");
  const [status, setStatus] = useState<StatusFilter>(
    initialBook === "learned" ? "learned" : "all",
  );
  const [depth, setDepth] = useState<"" | "D1" | "D2" | "D3">("");
  const [chunkType, setChunkType] = useState("");
  const [patternGroup, setPatternGroup] = useState<PatternGroup>("");
  const [sort, setSort] = useState<Sort>("queue");
  const [showSheet, setShowSheet] = useState(false);
  const [sheetClosing, setSheetClosing] = useState(false);
  const [sheetDragY, setSheetDragY] = useState(0);
  const sheetDragStart = useRef<number | null>(null);
  const sheetCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const closeSheet = useCallback(() => {
    setSheetClosing((closing) => {
      if (closing) return closing;
      sheetCloseTimer.current = setTimeout(() => {
        setShowSheet(false);
        setSheetClosing(false);
        setSheetDragY(0);
      }, 270);
      return true;
    });
  }, []);
  const openSheet = () => {
    if (sheetCloseTimer.current) clearTimeout(sheetCloseTimer.current);
    setSheetClosing(false);
    setSheetDragY(0);
    setShowSheet(true);
  };
  const [expandedOverrides, setExpandedOverrides] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!showSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeSheet();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [showSheet, closeSheet]);

  const overview = useQuery({
    queryKey: ["library", "overview", kind, patternGroup],
    queryFn: () =>
      api.browseLibrary({
        kind,
        book: "all",
        query: "",
        cefr: "",
        facet: "",
        status: "all",
        depth: "",
        chunkType: "",
        patternGroup,
        sort: "queue",
        section: "",
        groupKey: "",
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
        page: 0,
        pageSize: 5,
      }),
  });
  const counts = overview.data?.counts;
  const kindCounts =
    kind === "word"
      ? {
          total: counts?.wordTotal,
          newBook: counts?.wordNewBook,
          knownBook: counts?.wordKnownBook,
          due: counts?.wordDue ?? 0,
          pending: counts?.wordPending ?? 0,
        }
      : kind === "chunk"
        ? {
            total: counts?.chunkTotal,
            newBook: counts?.chunkNewBook,
            knownBook: counts?.chunkKnownBook,
            due: counts?.chunkDue ?? 0,
            pending: counts?.chunkPending ?? 0,
          }
        : patternGroup === "搭配句型"
          ? {
              total: counts?.collocationPatternTotal,
              newBook: counts?.collocationPatternNewBook,
              knownBook: counts?.collocationPatternKnownBook,
              due: counts?.collocationPatternDue ?? 0,
              pending: counts?.collocationPatternPending ?? 0,
            }
          : patternGroup === "语法句型"
            ? {
                total: counts?.grammarPatternTotal,
                newBook: counts?.grammarPatternNewBook,
                knownBook: counts?.grammarPatternKnownBook,
                due: counts?.grammarPatternDue ?? 0,
                pending: counts?.grammarPatternPending ?? 0,
              }
            : {
                total: counts?.patternTotal,
                newBook: counts?.patternNewBook,
                knownBook: counts?.patternKnownBook,
                due: counts?.patternDue ?? 0,
                pending: counts?.patternPending ?? 0,
              };

  const searching = debouncedQuery.length > 0;
  const filtering =
    cefr !== "" ||
    facet !== "" ||
    status !== "all" ||
    (kind === "word" && depth !== "") ||
    (kind === "chunk" && chunkType !== "") ||
    sort !== "queue";
  const flatMode = searching || filtering || book !== "all";
  const activeFilterCount =
    (cefr ? 1 : 0) +
    (facet ? 1 : 0) +
    (status !== "all" ? 1 : 0) +
    (kind === "word" && depth ? 1 : 0) +
    (kind === "chunk" && chunkType ? 1 : 0) +
    (sort !== "queue" ? 1 : 0);

  const flatParams = (k: Kind): BrowseParams => ({
    kind: k,
    book,
    query: debouncedQuery,
    cefr,
    facet,
    status,
    depth,
    chunkType,
    patternGroup,
    sort,
    section: "flat",
    groupKey: "",
  });
  const sheetWordCount = useQuery({
    queryKey: ["library", "sheet-count", "word", book, debouncedQuery, cefr, facet, status, depth, chunkType, patternGroup, sort],
    queryFn: () =>
      api.browseLibrary({ ...flatParams("word"), localDate: todayLocal(), tzOffsetMinutes: tzOffsetMinutes(), page: 0, pageSize: 5 }),
    enabled: showSheet,
  });
  const sheetChunkCount = useQuery({
    queryKey: ["library", "sheet-count", "chunk", book, debouncedQuery, cefr, facet, status, depth, chunkType, patternGroup, sort],
    queryFn: () =>
      api.browseLibrary({ ...flatParams("chunk"), localDate: todayLocal(), tzOffsetMinutes: tzOffsetMinutes(), page: 0, pageSize: 5 }),
    enabled: showSheet,
  });
  const sheetPatternCount = useQuery({
    queryKey: ["library", "sheet-count", "pattern", book, debouncedQuery, cefr, facet, status, depth, chunkType, patternGroup, sort],
    queryFn: () =>
      api.browseLibrary({ ...flatParams("pattern"), localDate: todayLocal(), tzOffsetMinutes: tzOffsetMinutes(), page: 0, pageSize: 5 }),
    enabled: showSheet,
  });
  const sheetTotal = searching
    ? sheetWordCount.data && sheetChunkCount.data && sheetPatternCount.data
      ? sheetWordCount.data.total +
        sheetChunkCount.data.total +
        sheetPatternCount.data.total
      : undefined
    : kind === "word"
      ? sheetWordCount.data?.total
      : kind === "chunk"
        ? sheetChunkCount.data?.total
        : sheetPatternCount.data?.total;

  const clearFilters = () => {
    setCefr("");
    setFacet("");
    setStatus("all");
    setDepth("");
    setChunkType("");
    setSort("queue");
  };
  const clearAll = () => {
    clearFilters();
    setQuery("");
    setDebouncedQuery("");
  };
  const switchKind = (next: Kind) => {
    if (next === kind) return;
    setKind(next);
    setFacet("");
    if (next !== "chunk") setChunkType("");
    if (next !== "pattern") setPatternGroup("");
    if (next !== "word" && sort === "value") setSort("queue");
  };
  const switchPatternGroup = (next: PatternGroup) => {
    setPatternGroup(next);
    // Category taxonomies differ per group; drop an incompatible facet.
    const valid =
      next === "搭配句型"
        ? CHUNK_CATEGORIES
        : next === "语法句型"
          ? PATTERN_CATEGORIES
          : [...CHUNK_CATEGORIES, ...PATTERN_CATEGORIES];
    if (facet && !valid.includes(facet)) setFacet("");
  };
  const isExpanded = (key: string, fallback: boolean) =>
    expandedOverrides[key] ?? fallback;
  const toggleExpanded = (key: string, fallback: boolean) =>
    setExpandedOverrides((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? fallback),
    }));

  const tags: { key: string; label: string; clear: () => void }[] = [
    ...(cefr
      ? [{ key: "cefr", label: `${cefr} 层`, clear: () => setCefr("") }]
      : []),
    ...(facet
      ? [
          {
            key: "facet",
            label:
              kind === "word" ? (TOPIC_LABELS[facet] ?? facet) : facet,
            clear: () => setFacet(""),
          },
        ]
      : []),
    ...(status !== "all"
      ? [
          {
            key: "status",
            label:
              STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status,
            clear: () => setStatus("all"),
          },
        ]
      : []),
    ...(kind === "word" && depth
      ? [
          {
            key: "depth",
            label: DEPTH_LABELS[depth] ?? depth,
            clear: () => setDepth(""),
          },
        ]
      : []),
    ...(kind === "chunk" && chunkType
      ? [
          {
            key: "chunkType",
            label: chunkType,
            clear: () => setChunkType(""),
          },
        ]
      : []),
    ...(sort !== "queue"
      ? [
          {
            key: "sort",
            label: `按${SORT_LABELS[sort]}排序`,
            clear: () => setSort("queue"),
          },
        ]
      : []),
  ];

  const sortOptions: { value: Sort; label: string }[] = [
    ...(book === "all"
      ? [
          {
            value: "queue" as Sort,
            label:
              kind === "word"
                ? "学习队列"
                : kind === "chunk"
                  ? "类别 · 动词家族"
                  : "类别 · CEFR",
          },
        ]
      : []),
    { value: "due", label: "抽查日" },
    { value: "alpha", label: "字母" },
    ...(kind === "word" ? [{ value: "value" as Sort, label: "价值分" }] : []),
  ];
  const sheetSortValue = book !== "all" && sort === "queue" ? "due" : sort;

  return (
    <SelectedKeyContext.Provider value={selectedKey}>
    <div className="px-4 pb-28 sm:px-6 md:grid md:grid-cols-[340px_minmax(0,1fr)] md:items-start md:gap-6 md:pb-12 lg:grid-cols-[400px_minmax(0,1fr)] lg:gap-8 lg:px-8">
      <div className="min-w-0">
      {/* iOS large-title header: search, segmented control + filter, books */}
      <div className="pt-3">
        <h1 className="large-title">词库</h1>
        <div className="mt-3 flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              size={17}
              strokeWidth={2.4}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tertiary)]"
            />
            <input
              {...FIELDS.browseLibrary.query}
              ref={searchInputRef}
              aria-label="搜索单词、词块或句型"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder={
                kind === "word"
                  ? "搜单词或中文，如 decision"
                  : kind === "chunk"
                    ? "搜词块、中文或句型，如 take into account"
                    : "搜搭配/语法句型，如 agree"
              }
              className="h-12 w-full rounded-[12px] bg-[var(--fill)] pl-9 pr-12 text-[17px] outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="清除搜索"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery("");
                  setDebouncedQuery("");
                }}
                className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-[var(--tertiary)]"
              >
                <X size={16} strokeWidth={2.6} className="rounded-full bg-[var(--fill-strong)] p-0.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-label="取消搜索"
            aria-hidden={!searchFocused}
            tabIndex={searchFocused ? 0 : -1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery("");
              setDebouncedQuery("");
              searchInputRef.current?.blur();
            }}
            className={`shrink-0 overflow-hidden whitespace-nowrap text-[17px] text-[var(--accent)] transition-all duration-300 ${
              searchFocused ? "max-w-12 opacity-100" : "max-w-0 opacity-0"
            }`}
          >
            取消
          </button>
        </div>
        <div className="mt-3 flex items-stretch gap-2.5">
          <div
            className="grid flex-1 grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
            role="tablist"
            aria-label="单词、词块或句型"
          >
            {(
              [
                { value: "word", label: "单词" },
                { value: "chunk", label: "词块" },
                { value: "pattern", label: "句型" },
              ] as { value: Kind; label: string }[]
            ).map((o) => (
              <button
                key={o.value}
                type="button"
                role="tab"
                aria-selected={kind === o.value}
                onClick={() => switchKind(o.value)}
                className={`min-h-11 rounded-[8px] text-[15px] transition-colors ${
                  kind === o.value
                    ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-[var(--dim)]"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={showSheet}
            aria-label={
              activeFilterCount > 0
                ? `筛选，已选 ${activeFilterCount} 项`
                : "筛选"
            }
            onClick={openSheet}
            className="relative inline-flex min-h-12 shrink-0 items-center gap-1.5 self-center rounded-full bg-[var(--accent-soft)] px-4 py-2 text-[15px] font-semibold text-[var(--accent)]"
          >
            <SlidersHorizontal size={16} strokeWidth={2.4} />
            筛选
            {activeFilterCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--danger-fill)] px-1 text-[12px] font-bold leading-none text-white">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>
        {kind === "pattern" && (
          <div
            className="mt-2.5 grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
            role="tablist"
            aria-label="句型组别：全部、搭配句型或语法句型"
          >
            {PATTERN_GROUPS.map((o) => {
              const count =
                o.value === ""
                  ? counts?.patternTotal
                  : o.value === "搭配句型"
                    ? counts?.collocationPatternTotal
                    : counts?.grammarPatternTotal;
              return (
                <button
                  key={o.label}
                  type="button"
                  role="tab"
                  aria-selected={patternGroup === o.value}
                  aria-label={`${o.label}${count !== undefined ? `，${count} 条` : ""}`}
                  onClick={() => switchPatternGroup(o.value)}
                  className={`min-h-11 rounded-[8px] px-1 text-[14px] transition-colors ${
                    patternGroup === o.value
                      ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {o.label}
                  {count !== undefined && (
                    <span className="ml-1 tabular-nums text-[13px] text-[var(--dim)]">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <div
          className="mt-3 flex gap-2"
          role="group"
          aria-label={`${KIND_LABELS[kind]}生熟本`}
        >
          {(
            [
              { value: "all", count: kindCounts.total },
              { value: "newbook", count: kindCounts.newBook },
              { value: "knownbook", count: kindCounts.knownBook },
            ] as { value: Book; count?: number }[]
          ).map(({ value, count }) => {
            const selected = book === value;
            const cls = selected
              ? value === "newbook"
                ? "bg-[var(--amber-soft)] text-[var(--amber)]"
                : value === "knownbook"
                  ? "bg-[var(--green-soft)] text-[var(--green)]"
                  : "bg-[var(--text)] text-[var(--bg)]"
              : "bg-[var(--surface)] text-[var(--dim)]";
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                aria-label={`${BOOK_LABELS[value]}${count !== undefined ? `，${count} ${kind === "word" ? "词" : "条"}` : ""}`}
                onClick={() => setBook(value)}
                className={`min-h-12 flex-1 rounded-full px-2 py-2 text-sm font-semibold transition-colors ${cls}`}
              >
                {value !== "all" && (
                  <span
                    aria-hidden="true"
                    className={`mr-1.5 inline-block h-2 w-2 rounded-full align-middle ${
                      value === "newbook"
                        ? "bg-[var(--amber-fill)]"
                        : "bg-[var(--green-fill)]"
                    }`}
                  />
                )}
                {BOOK_LABELS[value]}
                {count !== undefined && (
                  <span className="ml-1 tabular-nums">
                    {count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {tags.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => (
            <button
              key={tag.key}
              type="button"
              onClick={tag.clear}
              aria-label={`移除筛选 ${tag.label}`}
              className="inline-flex min-h-11 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[13px] font-medium text-[var(--accent)]"
            >
              {tag.label}
              <X size={14} />
            </button>
          ))}
          <button
            type="button"
            onClick={clearFilters}
            className="min-h-11 px-2 py-1 text-[13px] font-medium text-[var(--accent)]"
          >
            清除全部
          </button>
        </div>
      )}

      <div className="mt-3 space-y-3">
        {searching ? (
          <>
            <p className="px-1 text-sm text-[var(--dim)]">
              跨单词、词块与句型搜索「{debouncedQuery}」
              {book !== "all" && ` · 仅看${BOOK_LABELS[book]}`}
              {filtering && " · 已叠加筛选"}
            </p>
            <PagedList
              params={flatParams("word")}
              title="单词"
              framed
              removeBook={book}
              emptyTitle="没有匹配的单词"
              emptyHint="换个关键词"
              onClear={clearAll}
              onOpenWord={onOpenWord}
              onOpenChunk={onOpenChunk}
              onOpenPattern={onOpenPattern}
            />
            <PagedList
              params={flatParams("chunk")}
              title="词块"
              framed
              removeBook={book}
              emptyTitle="没有匹配的词块"
              emptyHint="可以搜词块、中文释义或 pattern 句型。"
              onClear={clearAll}
              onOpenWord={onOpenWord}
              onOpenChunk={onOpenChunk}
              onOpenPattern={onOpenPattern}
            />
            <PagedList
              params={flatParams("pattern")}
              title="句型"
              framed
              removeBook={book}
              emptyTitle="没有匹配的句型"
              emptyHint="可以搜句型框架（如 agree to do）或中文释义。"
              onClear={clearAll}
              onOpenWord={onOpenWord}
              onOpenChunk={onOpenChunk}
              onOpenPattern={onOpenPattern}
            />
          </>
        ) : flatMode ? (
          <>
            <p className="px-1 text-sm text-[var(--dim)]">
              {book !== "all"
                ? `${KIND_LABELS[kind]}${BOOK_LABELS[book]}`
                : `按${SORT_LABELS[sort]}排序`}
            </p>
            <PagedList
              params={flatParams(kind)}
              framed
              showCount
              removeBook={book}
              emptyTitle={
                book === "newbook"
                  ? "生词本还是空的"
                  : book === "knownbook"
                    ? "熟词本还是空的"
                    : "没有匹配的结果"
              }
              emptyHint={
                book === "newbook"
                  ? kind === "word"
                    ? "点忘了/模糊进生词本"
                    : "点忘了/模糊进生词本"
                  : book === "knownbook"
                    ? kind === "word"
                      ? "点记得/秒懂进熟词本"
                      : "点记得/秒懂进熟词本"
                    : "换个关键词，或放宽筛选条件。"
              }
              onClear={filtering ? clearAll : undefined}
              onOpenWord={onOpenWord}
              onOpenChunk={onOpenChunk}
              onOpenPattern={onOpenPattern}
            />
          </>
        ) : overview.isPending ? (
          <Loading />
        ) : overview.error ? (
          <ErrorState
            message={overview.error.message}
            onRetry={() => overview.refetch()}
          />
        ) : (
          <>
            <GroupCard
              title="到期抽查"
              subtitle={
                kindCounts.due > 0
                  ? `${kindCounts.due} ${kind === "word" ? "词" : "条"}已到期 · 按抽查日排序`
                  : "暂无到期项"
              }
              total={kindCounts.due}
              tone="due"
              expanded={isExpanded(`${kind}:due`, kindCounts.due > 0)}
              onToggle={() =>
                toggleExpanded(`${kind}:due`, kindCounts.due > 0)
              }
            >
              {kindCounts.due === 0 ? (
                <p className="py-5 text-center text-sm text-[var(--dim)]">
                  今天没有到期抽查，学新{KIND_LABELS[kind]}
                  后到期项会出现在这里。
                </p>
              ) : (
                <PagedList
                  params={{
                    kind,
                    book: "all",
                    query: "",
                    cefr: "",
                    facet: "",
                    status: "due",
                    depth: "",
                    chunkType: "",
                    patternGroup,
                    sort: "due",
                    section: "flat",
                    groupKey: "",
                  }}
                  emptyTitle="暂无到期抽查"
                  onOpenWord={onOpenWord}
                  onOpenChunk={onOpenChunk}
                  onOpenPattern={onOpenPattern}
                />
              )}
            </GroupCard>
            <GroupCard
              title="生词本待巩固"
              subtitle={
                kindCounts.pending > 0
                  ? `${kindCounts.pending} ${kind === "word" ? "词" : "条"}未到期 · 抽查日临近在前`
                  : "暂无待巩固生词"
              }
              total={kindCounts.pending}
              tone="pending"
              expanded={isExpanded(`${kind}:pending`, kindCounts.pending > 0)}
              onToggle={() =>
                toggleExpanded(`${kind}:pending`, kindCounts.pending > 0)
              }
            >
              {kindCounts.pending === 0 ? (
                <p className="py-5 text-center text-sm text-[var(--dim)]">
                  学习时在底部四格点忘了/模糊，
                  {KIND_LABELS[kind]}
                  会进生词本并在这里按抽查日排队。
                </p>
              ) : (
                <PagedList
                  params={{
                    kind,
                    book: "all",
                    query: "",
                    cefr: "",
                    facet: "",
                    status: "pending",
                    depth: "",
                    chunkType: "",
                    patternGroup,
                    sort: "due",
                    section: "flat",
                    groupKey: "",
                  }}
                  emptyTitle="生词本待巩固为空"
                  onOpenWord={onOpenWord}
                  onOpenChunk={onOpenChunk}
                  onOpenPattern={onOpenPattern}
                />
              )}
            </GroupCard>
            {overview.data.groups.map((group, index) => {
              const fallback =
                kind === "word"
                  ? group.key === overview.data.startCefr
                  : index === 0;
              const key = `${kind}:group:${group.key}`;
              return (
                <GroupCard
                  key={group.key}
                  title={kind === "word" ? `${group.label} 层` : group.label}
                  subtitle={`共 ${group.total.toLocaleString()} ${kind === "word" ? "词" : "条"}${group.due > 0 ? ` · ${group.due} 到期` : ""}`}
                  total={group.total}
                  newBook={group.newBook}
                  knownBook={group.knownBook}
                  learned={group.learned}
                  expanded={isExpanded(key, fallback)}
                  onToggle={() => toggleExpanded(key, fallback)}
                >
                  <PagedList
                    params={{
                      kind,
                      book: "all",
                      query: "",
                      cefr: "",
                      facet: "",
                      status: "all",
                      depth: "",
                      chunkType: "",
                      patternGroup,
                      sort: "queue",
                      section: "group",
                      groupKey: group.key,
                    }}
                    emptyTitle="这一组是空的"
                    onOpenWord={onOpenWord}
                    onOpenChunk={onOpenChunk}
                    onOpenPattern={onOpenPattern}
                  />
                </GroupCard>
              );
            })}
          </>
        )}
      </div>
      </div>

      {/* Tablet detail pane: sticky, own scroll, four-grade bar stays reachable */}
      <aside
        id="detail-pane"
        aria-label="词条详情"
        className="hidden md:sticky md:top-0 md:block md:max-h-dvh md:overflow-y-auto md:overscroll-contain"
      >
        {detail ?? (
          <div className="mt-16 rounded-[20px] bg-[var(--surface)] p-8 text-center">
            <p className="text-lg font-semibold">词条详情</p>
            <p className="mx-auto mt-1.5 max-w-xs text-sm text-[var(--dim)]">点左侧条目查看</p>
          </div>
        )}
      </aside>

      {showSheet && (
        <div
          className="fixed inset-0 z-30 md:flex md:items-center md:justify-center md:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="筛选"
        >
          <button
            type="button"
            aria-label="关闭筛选"
            onClick={closeSheet}
            className={`absolute inset-0 h-full w-full bg-black/40 ${
              sheetClosing ? "backdrop-exit" : "backdrop-enter"
            }`}
          />
          <div
            className={`absolute inset-x-0 bottom-0 mx-auto flex max-h-[92dvh] w-full flex-col rounded-t-[20px] bg-[var(--sheet-bg)] shadow-[0_-8px_40px_rgba(0,0,0,0.18)] sm:max-w-[640px] md:relative md:inset-auto md:max-h-[86dvh] md:max-w-[480px] md:rounded-[24px] md:shadow-[0_24px_64px_rgba(0,0,0,0.28)] ${
              sheetClosing ? "sheet-exit" : "sheet-enter"
            }`}
            style={
              sheetDragY > 0
                ? { transform: `translateY(${sheetDragY}px)` }
                : undefined
            }
          >
            <div
              className="shrink-0 touch-none select-none"
              onPointerDown={(e) => {
                if (window.innerWidth >= 840) return;
                sheetDragStart.current = e.clientY;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (sheetDragStart.current === null) return;
                setSheetDragY(Math.max(0, e.clientY - sheetDragStart.current));
              }}
              onPointerUp={() => {
                const dy = sheetDragY;
                sheetDragStart.current = null;
                if (dy > 90) closeSheet();
                else setSheetDragY(0);
              }}
              onPointerCancel={() => {
                sheetDragStart.current = null;
                setSheetDragY(0);
              }}
            >
              <div className="flex justify-center pb-1 pt-2 md:hidden" aria-hidden="true">
                <span className="h-[5px] w-9 rounded-full bg-[var(--grabber)]" />
              </div>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pb-1 pt-1">
                <button
                  type="button"
                  onClick={clearFilters}
                  disabled={activeFilterCount === 0}
                  className="justify-self-start py-1 text-left text-[17px] text-[var(--accent)] disabled:text-[var(--tertiary)]"
                >
                  重置
                </button>
                <h2 className="text-[17px] font-semibold">
                  筛选{KIND_LABELS[kind]}
                </h2>
                <button
                  type="button"
                  onClick={closeSheet}
                  className="justify-self-end py-1 text-right text-[17px] font-semibold text-[var(--accent)]"
                >
                  完成
                </button>
              </div>
              <p className="px-4 pb-3 text-center text-[13px] text-[var(--dim)]">
                {sheetTotal === undefined
                  ? "正在计算结果…"
                  : `共 ${sheetTotal.toLocaleString()} 条结果`}
                {book !== "all" && ` · ${BOOK_LABELS[book]}`}
              </p>
            </div>
            <div className="hairline-t min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-safe">
              <div className="space-y-6 py-5">
                <CapsuleGroup
                  label="CEFR 层级"
                  value={cefr}
                  onChange={setCefr}
                  options={[
                    { value: "", label: "全部层级" },
                    ...CEFR_LEVELS.map((c) => ({ value: c, label: c })),
                  ]}
                />
                {kind === "word" ? (
                  <CapsuleGroup
                    label="主题"
                    value={facet}
                    onChange={setFacet}
                    options={[
                      { value: "", label: "全部主题" },
                      ...Object.entries(TOPIC_LABELS).map(([value, label]) => ({
                        value,
                        label,
                      })),
                    ]}
                  />
                ) : (
                  <>
                    {kind === "pattern" && (
                      <CapsuleGroup
                        label="句型组别"
                        value={patternGroup}
                        onChange={(v) =>
                          switchPatternGroup(v as PatternGroup)
                        }
                        options={PATTERN_GROUPS.map((o) => ({
                          value: o.value,
                          label: o.label,
                        }))}
                      />
                    )}
                    <CapsuleGroup
                      label="类别"
                      value={facet}
                      onChange={setFacet}
                      options={[
                        { value: "", label: "全部类别" },
                        ...(kind === "chunk"
                          ? CHUNK_CATEGORIES.map((c) => ({
                              value: c,
                              label: c,
                            }))
                          : patternGroup === "搭配句型"
                            ? CHUNK_CATEGORIES.map((c) => ({
                                value: c,
                                label: c,
                              }))
                            : patternGroup === "语法句型"
                              ? PATTERN_CATEGORIES.map((c) => ({
                                  value: c,
                                  label: c,
                                }))
                              : [
                                  ...CHUNK_CATEGORIES.map((c) => ({
                                    value: c,
                                    label: `搭配 · ${c}`,
                                  })),
                                  ...PATTERN_CATEGORIES.map((c) => ({
                                    value: c,
                                    label: `语法 · ${c}`,
                                  })),
                                ]),
                      ]}
                    />
                  </>
                )}
                {kind === "chunk" && (
                  <CapsuleGroup
                    label="类型"
                    value={chunkType}
                    onChange={setChunkType}
                    options={[
                      { value: "", label: "全部类型" },
                      ...CHUNK_TYPES.map((t) => ({ value: t, label: t })),
                    ]}
                  />
                )}
                <CheckList
                  label="生熟状态"
                  value={status}
                  onChange={(v) => setStatus(v as StatusFilter)}
                  options={STATUS_OPTIONS.map((o) => ({
                    value: o.value,
                    label: o.label,
                  }))}
                />
                {kind === "word" && (
                  <CapsuleGroup
                    label="学习深度"
                    value={depth}
                    onChange={(v) => setDepth(v as "" | "D1" | "D2" | "D3")}
                    options={[
                      { value: "", label: "全部深度" },
                      { value: "D1", label: DEPTH_LABELS.D1 ?? "D1" },
                      { value: "D2", label: DEPTH_LABELS.D2 ?? "D2" },
                      { value: "D3", label: DEPTH_LABELS.D3 ?? "D3" },
                    ]}
                  />
                )}
                <CheckList
                  label="排序方式"
                  value={sheetSortValue}
                  onChange={(v) => setSort(v as Sort)}
                  options={sortOptions.map((o) => ({
                    value: o.value,
                    label: o.label,
                  }))}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </SelectedKeyContext.Provider>
  );
}

export function WordDetail({
  wordId,
  onBack,
  onOpenWord,
  onOpenChunk,
  onOpenPattern,
  onOpenMorphLabel,
}: {
  wordId: number;
  onBack: () => void;
  onOpenWord?: (id: number) => void;
  onOpenChunk?: (id: string) => void;
  onOpenPattern?: (id: string) => void;
  /** 构词拆解区所属标签入口（详情栈压一层标签详情）。 */
  onOpenMorphLabel?: (labelId: string) => void;
}) {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["word", wordId],
    queryFn: () => api.getWord({ wordId }),
  });
  const [notice, setNotice] = useState("");
  const [lastLog, setLastLog] = useState<number | null>(null);
  const setState = useMutation({
    mutationFn: (args: {
      action: "known" | "master" | "star" | "unstar" | "unmark" | "reset" | "depth" | "unknown" | "unsure";
      depth?: "D1" | "D2" | "D3";
    }) =>
      api.setWordState({ wordId, ...args, localDate: todayLocal(), context: "manual" }),
    onSuccess: (data, args) => {
      const labels: Record<string, string> = {
        unknown: "已进生词本",
        unsure: "已进生词本",
        star: "已进生词本",
        unstar: "已移出生词本",
        known: "已进熟词本",
        master: "已进熟词本",
        unmark: "已移出熟词本",
        reset: "进度已重置",
        depth: "深度已更新",
      };
      setNotice(
        data.progress && ["star", "known", "master", "unknown", "unsure"].includes(args.action)
          ? `${labels[args.action] ?? "已更新"} · 下次 ${
              data.progress.dueAt
                ? new Date(data.progress.dueAt).toLocaleDateString("zh-CN")
                : "—"
            }`
          : (labels[args.action] ?? "已更新"),
      );
      setLastLog(data.logId > 0 ? data.logId : null);
      queryClient.invalidateQueries({ queryKey: ["word", wordId] });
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
      queryClient.invalidateQueries({ queryKey: ["word", wordId] });
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(`撤销失败：${e.message}`),
  });

  return (
    <div className="px-4 pb-10 sm:px-6 md:pb-12 lg:px-8">
      <NavHeader title="词条详情" backLabel="返回" onBack={onBack} />
      {data.isPending ? (
        <Loading />
      ) : data.error ? (
        <ErrorState message={data.error.message} onRetry={() => data.refetch()} />
      ) : (
        <>
          <article className="@container rounded-[20px] bg-[var(--surface)] p-5 md:p-7">
            <WordPhonicsHeader
              word={data.data.word.word}
              ipaUk={data.data.word.ipaUk}
              ipaUs={data.data.word.ipaUs}
              phonics={data.data.word.phonics}
              cefr={data.data.word.cefr}
              marks={
                <span className="flex items-center gap-1.5">
                  {data.data.active && <ActiveBadge />}
                  <FamiliarityMarks
                  familiarity={data.data.progress?.familiarity}
                  confidence={data.data.progress?.confidence}
                  status={data.data.progress?.status}
                  dueAt={data.data.progress?.dueAt}
                  legacySchedule={data.data.progress?.legacySchedule}
                  size="sm"
                  caption
                  />
                </span>
              }
            />
            <div className="hairline-t mt-4 pt-2">
              <WordBody
                word={data.data.word}
                onOpenWord={onOpenWord}
                onOpenChunk={onOpenChunk}
                onOpenPattern={onOpenPattern}
              />
            </div>
          </article>

          <KnowledgeLinks term={data.data.word.word} />
          <WordMorphologySection
            wordId={wordId}
            word={data.data.word.word}
            onOpenWord={onOpenWord}
            onOpenLabel={onOpenMorphLabel}
          />

          {notice && (
            <p role="status" className="mt-3 flex items-center justify-between gap-2 rounded-[14px] bg-[var(--green-soft)] p-3.5 text-sm text-[var(--green)]">
              <span>{notice}</span>
              {lastLog && (
                <button
                  type="button"
                  disabled={undo.isPending}
                  onClick={() => undo.mutate(lastLog)}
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
                setState.mutate({
                  action:
                    g === "again"
                      ? "unknown"
                      : g === "hard"
                        ? "unsure"
                        : g === "good"
                          ? "known"
                          : "master",
                })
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
              <StarButton kind="word" id={String(wordId)} starred={data.data.progress?.starred ?? false} title={data.data.word.word} />
              收藏
            </span>
            <AddToCourseButton kind="word" itemId={String(wordId)} title={data.data.word.word} />
            {data.data.progress?.familiarity && (
              <button
                type="button"
                disabled={setState.isPending}
                onClick={() =>
                  setState.mutate({
                    action:
                      data.data.progress?.familiarity === "new" ? "unstar" : "unmark",
                  })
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
                onClick={() => setState.mutate({ action: "reset" })}
                className="min-h-12 rounded-[14px] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--danger)] disabled:opacity-50"
              >
                重置进度（可撤销）
              </button>
            )}
          </div>

          <div className="mt-5 flex items-center gap-3">
            <span className="shrink-0 text-[15px] text-[var(--dim)]">学习深度</span>
            <span className="grid flex-1 grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]">
            {(["D1", "D2", "D3"] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={data.data.progress?.depth === d}
                onClick={() => setState.mutate({ action: "depth", depth: d })}
                className={`min-h-11 rounded-[8px] px-2 py-1.5 text-sm ${
                  data.data.progress?.depth === d
                    ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-[var(--dim)]"
                }`}
              >
                {DEPTH_LABELS[d]}
              </button>
            ))}
            </span>
          </div>

          <div className="mt-6">
            <SectionTitle>学习记录</SectionTitle>
            <p className="rounded-[16px] bg-[var(--surface)] p-4 text-sm leading-relaxed text-[var(--dim)]">
              {data.data.progress
                ? `练习 ${data.data.progress.reps} 次 · 答对 ${data.data.progress.correctCount} · 答错 ${data.data.progress.wrongCount} · 当前间隔 ${data.data.progress.intervalDays} 天${
                    data.data.progress.dueAt
                      ? ` · 下次复习 ${new Date(data.data.progress.dueAt).toLocaleDateString("zh-CN")}`
                      : ""
                  }${data.data.progress.legacySchedule ? " · 旧排期" : ""}`
                : "还没有学过"}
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
