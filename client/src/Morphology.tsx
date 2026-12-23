// 构词法标签库（P1 有机融合）：源 465 标签按底座成员数筛选分层
// （核心/常用/补充，零成员不进专栏）三库浏览 + 标签详情 + 单词
// 详情「构词拆解」区。只保留命中 11,000 底座的词条与派生词，
// 生僻词不展示；标注是底座词的一个维度，不建学习条目、不记账。
// 朗读沿用现有美音音频包/选音（speakWord），不新增音频。
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Lightbulb, Search, Star, Volume2 } from "lucide-react";
import { useMemo, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();
import {
  Badge,
  EmptyState,
  ErrorState,
  Loading,
  NavHeader,
  SectionTitle,
  speakWord,
  usePrimaryAccent,
} from "./shared";

type Library = ApiResponse<typeof api, "getMorphologyLibrary">;
type LabelSummary = Library["labels"][number];
type LabelDetail = ApiResponse<typeof api, "getMorphologyLabel">["label"];
type MorphEntry = LabelDetail["entries"][number];
type Annotation = ApiResponse<
  typeof api,
  "getWordMorphology"
>["annotations"][number];
type LabelType = LabelSummary["type"];
type PartRole = MorphEntry["breakdown"][number]["role"];

export const MORPH_TYPE_NAME: Record<LabelType, string> = {
  root: "词根",
  prefix: "前缀",
  suffix: "后缀",
};

export const MORPH_TIER_NAME = {
  core: "核心",
  common: "常用",
  supplement: "补充",
} as const;
type MorphTier = keyof typeof MORPH_TIER_NAME;

const GROUPS: Record<LabelType, string[]> = {
  root: ["动作与过程", "感知与言说", "持有与移动", "生命与自然", "学科与工具", "其他"],
  prefix: ["否定与反向", "时间与顺序", "位置与方向", "程度与数量", "关系与立场", "其他"],
  suffix: ["变名词", "变形容词", "变动词", "变副词", "其他"],
};

/** 三色块：前缀琥珀 / 词根青绿 / 后缀砖红（与构词法应用一致）。 */
const ROLE_STYLE: Record<PartRole, { color: string; bg: string; name: string }> = {
  prefix: { color: "var(--morph-prefix)", bg: "var(--morph-prefix-bg)", name: "前缀" },
  root: { color: "var(--morph-root)", bg: "var(--morph-root-bg)", name: "词根" },
  suffix: { color: "var(--morph-suffix)", bg: "var(--morph-suffix-bg)", name: "后缀" },
  other: { color: "var(--dim)", bg: "var(--fill)", name: "构词成分" },
};

export function BreakdownBlocks({
  entry,
  showResult = true,
}: {
  entry: MorphEntry;
  showResult?: boolean;
}) {
  return (
    <div
      className="flex flex-wrap items-stretch gap-1.5"
      aria-label={`${entry.word} 的构词拆解`}
    >
      {entry.breakdown.map((p, i) => {
        const style = ROLE_STYLE[p.role];
        return (
          <span key={i} className="flex items-stretch gap-1.5">
            {i > 0 && <span className="self-center text-[var(--tertiary)]">+</span>}
            <span
              className="flex min-w-0 flex-col items-center justify-center rounded-[10px] px-2.5 py-1.5"
              style={{ background: style.bg, boxShadow: `inset 0 0 0 1px ${style.color}` }}
              title={style.name}
            >
              <span className="headword text-[16px] font-bold leading-tight" style={{ color: style.color }}>
                {p.part}
              </span>
              <span className="max-w-36 text-center text-xs leading-snug text-[var(--dim)]">
                {p.gloss || style.name}
              </span>
            </span>
          </span>
        );
      })}
      {showResult && (
        <>
          <span className="self-center text-[var(--tertiary)]">=</span>
          <span className="flex min-w-0 flex-col items-center justify-center rounded-[10px] bg-[var(--fill)] px-2.5 py-1.5">
            <span className="headword text-[16px] font-bold leading-tight">{entry.word}</span>
            <span className="max-w-40 text-center text-xs leading-snug text-[var(--dim)]">
              {entry.definition.replace(/^[a-z./&]+\s*/i, "")}
            </span>
          </span>
        </>
      )}
    </div>
  );
}

function StarMark({ star }: { star: boolean }) {
  if (!star) return null;
  return (
    <Star
      size={14}
      aria-label="高频核心"
      className="shrink-0 fill-[var(--amber-fill)] text-[var(--amber-fill)]"
    />
  );
}

function LabelRow({
  label,
  onOpen,
}: {
  label: LabelSummary;
  onOpen: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(label.id)}
      aria-label={`打开${MORPH_TYPE_NAME[label.type]}标签 ${label.title}`}
      className="flex min-h-14 w-full items-center gap-2.5 px-4 py-2.5 text-left"
    >
      <span
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-xs font-bold"
        style={{
          background: ROLE_STYLE[label.type].bg,
          color: ROLE_STYLE[label.type].color,
        }}
        aria-hidden="true"
      >
        {MORPH_TYPE_NAME[label.type]}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="headword truncate text-[16px] font-semibold">{label.form}</span>
          <StarMark star={label.star} />
          {(label.meaningZh || label.meaningEn) && (
            <span className="truncate text-sm text-[var(--dim)]">
              {label.meaningZh || label.meaningEn}
            </span>
          )}
        </span>
        <span className="block truncate text-[13px] text-[var(--tertiary)]">
          {MORPH_TIER_NAME[label.tier]}层 · {label.group}
          {label.category ? ` · ${label.category}` : ""} · 底座成员 {label.memberCount}
          {label.cefrRange ? ` · ${label.cefrRange}` : ""}
        </span>
      </span>
      <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
    </button>
  );
}

/** 标签库：三库分组浏览 + ⭐筛选 + 跨库搜索（标签与词条）。 */
export function MorphologyLibrary({
  onOpenLabel,
  onOpenWord,
}: {
  onOpenLabel: (labelId: string) => void;
  onOpenWord?: (wordId: number) => void;
}) {
  const [type, setType] = useState<LabelType>("root");
  const [group, setGroup] = useState<string>("");
  const [starOnly, setStarOnly] = useState(false);
  // 层级筛选：main = 核心+常用（默认），补充层筛选可见。
  const [layer, setLayer] = useState<"main" | MorphTier | "all">("main");
  const [query, setQuery] = useState("");
  const library = useQuery({
    queryKey: ["morphology-library"],
    queryFn: () => api.getMorphologyLibrary({}),
    staleTime: Infinity,
  });
  const q = query.trim();
  const search = useQuery({
    queryKey: ["morphology-search", q],
    queryFn: () => api.searchMorphology({ query: q }),
    enabled: q.length > 0,
    staleTime: Infinity,
  });

  const labels = useMemo(() => {
    const all = library.data?.labels ?? [];
    return all.filter(
      (l) =>
        l.type === type &&
        (!group || l.group === group) &&
        (!starOnly || l.star) &&
        (layer === "all" ||
          (layer === "main" ? l.tier !== "supplement" : l.tier === layer)),
    );
  }, [library.data, type, group, starOnly, layer]);

  const layerCounts = useMemo(() => {
    const all = (library.data?.labels ?? []).filter((l) => l.type === type);
    return {
      main: all.filter((l) => l.tier !== "supplement").length,
      core: all.filter((l) => l.tier === "core").length,
      common: all.filter((l) => l.tier === "common").length,
      supplement: all.filter((l) => l.tier === "supplement").length,
      all: all.length,
    };
  }, [library.data, type]);

  const stats = library.data?.stats;
  const groupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of stats?.groups ?? []) map.set(`${g.type}:${g.group}`, g.count);
    return map;
  }, [stats]);

  return (
    <section className="mt-7" aria-label="构词法标签库">
      <SectionTitle
        right={
          stats ? (
            <span className="text-[13px] text-[var(--dim)]">
              保留 {stats.labelCount}/{stats.sourceLabelCount} 标签 · {stats.hitWords.toLocaleString()} 词已挂拆解
            </span>
          ) : undefined
        }
      >
        标签库
      </SectionTitle>
      <p className="-mt-1 mb-3 text-[13px] leading-relaxed text-[var(--dim)]">
        《英语词根词缀拆解记忆》465 标签只保留与 11,000 底座对齐的内容：词条与派生词
        未命中底座的生僻词不收，零成员标签不进专栏。按底座成员数分层——核心
        {stats ? ` ${stats.tierLabelCounts.core}` : ""}、常用
        {stats ? ` ${stats.tierLabelCounts.common}` : ""}、补充
        {stats ? ` ${stats.tierLabelCounts.supplement}` : ""}（默认展示核心+常用）；
        词根按语义场、前缀按功能、后缀按产出词性，组内书中⭐高频与成员多者优先（与方法层⭐优先是两套标记）。
      </p>

      <label className="flex min-h-11 items-center gap-2 rounded-[12px] bg-[var(--fill)] px-3">
        <Search size={16} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />
        <input
          {...FIELDS.searchMorphology.query}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="在标签库里查找标签或词条"
          placeholder="查标签或词条，如 struct / 建造 / construct"
          className="min-h-11 w-full bg-transparent text-[16px] outline-none"
        />
      </label>

      {library.isPending ? (
        <Loading text="正在打开标签库…" />
      ) : library.error || !library.data ? (
        <ErrorState
          message={library.error?.message ?? "标签库打开失败"}
          onRetry={() => library.refetch()}
        />
      ) : q ? (
        search.isPending ? (
          <Loading text="正在查找…" />
        ) : search.error ? (
          <ErrorState message={search.error.message} onRetry={() => search.refetch()} />
        ) : (search.data?.hits.length ?? 0) === 0 ? (
          <div className="mt-4">
            <EmptyState title="没有匹配的标签或词条" hint="换个词根形、英文词或中文义试试" />
          </div>
        ) : (
          <ul
            className="mt-4 divide-y-[0.5px] divide-[var(--border)] overflow-hidden rounded-[16px] bg-[var(--surface)]"
            aria-label="标签库搜索结果"
          >
            {search.data?.hits.map((hit, i) => (
              <li key={`${hit.label.id}-${hit.entryWord ?? ""}-${i}`} className="flex items-center">
                <button
                  type="button"
                  onClick={() => onOpenLabel(hit.label.id)}
                  aria-label={`打开标签 ${hit.label.title}${hit.entryWord ? `，词条 ${hit.entryWord}` : ""}`}
                  className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 px-4 py-2.5 text-left"
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-xs font-bold"
                    style={{
                      background: ROLE_STYLE[hit.label.type].bg,
                      color: ROLE_STYLE[hit.label.type].color,
                    }}
                    aria-hidden="true"
                  >
                    {MORPH_TYPE_NAME[hit.label.type]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="headword truncate text-[16px] font-semibold">
                        {hit.entryWord ?? hit.label.form}
                      </span>
                      <StarMark star={hit.label.star} />
                      {hit.entryWord && (
                        <span className="truncate text-sm text-[var(--dim)]">{hit.label.form}</span>
                      )}
                    </span>
                    <span className="block truncate text-[13px] text-[var(--tertiary)]">
                      {hit.entryWord
                        ? hit.entryDefinition
                        : `${hit.label.group} · 词条 ${hit.label.entryCount}`}
                    </span>
                  </span>
                  <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
                </button>
                {hit.baseWordId !== null && onOpenWord && (
                  <button
                    type="button"
                    onClick={() => onOpenWord(hit.baseWordId as number)}
                    aria-label={`查看单词 ${hit.entryWord ?? hit.matched} 详情`}
                    className="mr-3 shrink-0 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-semibold text-[var(--accent)]"
                  >
                    词条
                  </button>
                )}
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          <div
            className="mt-4 grid grid-cols-3 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
            role="tablist"
            aria-label="标签类型"
          >
            {(Object.keys(MORPH_TYPE_NAME) as LabelType[]).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={type === t}
                onClick={() => {
                  setType(t);
                  setGroup("");
                }}
                className={`min-h-11 rounded-[8px] px-2 py-1.5 text-sm ${
                  type === t
                    ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-[var(--dim)]"
                }`}
              >
                {MORPH_TYPE_NAME[t]}{" "}
                {t === "root" ? stats?.rootCount : t === "prefix" ? stats?.prefixCount : stats?.suffixCount}
              </button>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5" aria-label="标签层级筛选">
            {(
              [
                ["main", `核心+常用 ${layerCounts.main}`],
                ["core", `核心 ${layerCounts.core}`],
                ["common", `常用 ${layerCounts.common}`],
                ["supplement", `补充 ${layerCounts.supplement}`],
                ["all", `全部 ${layerCounts.all}`],
              ] as const
            ).map(([value, text]) => (
              <button
                key={value}
                type="button"
                aria-pressed={layer === value}
                onClick={() => setLayer(value)}
                className={`min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
                  layer === value
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface)] text-[var(--dim)]"
                }`}
              >
                {text}
              </button>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5" aria-label={`${MORPH_TYPE_NAME[type]}分组`}>
            <button
              type="button"
              aria-pressed={group === ""}
              onClick={() => setGroup("")}
              className={`min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
                group === ""
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface)] text-[var(--dim)]"
              }`}
            >
              全部
            </button>
            {GROUPS[type].map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={group === g}
                onClick={() => setGroup(group === g ? "" : g)}
                className={`min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
                  group === g
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface)] text-[var(--dim)]"
                }`}
              >
                {g} {groupCounts.get(`${type}:${g}`) ?? 0}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={starOnly}
              onClick={() => setStarOnly(!starOnly)}
              className={`flex min-h-11 items-center gap-1 rounded-full px-3.5 py-2 text-sm font-medium ${
                starOnly
                  ? "bg-[var(--amber-fill)] text-white"
                  : "bg-[var(--surface)] text-[var(--dim)]"
              }`}
            >
              <Star size={14} aria-hidden="true" /> 高频
            </button>
          </div>

          {labels.length === 0 ? (
            <div className="mt-4">
              <EmptyState title="这一组没有标签" hint="换个层级或分组，或关掉高频筛选" />
            </div>
          ) : (
            <div className="mt-4 divide-y-[0.5px] divide-[var(--border)] overflow-hidden rounded-[16px] bg-[var(--surface)]">
              {labels.map((label) => (
                <LabelRow key={label.id} label={label} onOpen={onOpenLabel} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function EntryCard({
  entry,
  onOpenWord,
}: {
  entry: MorphEntry;
  onOpenWord?: (wordId: number) => void;
}) {
  const accent = usePrimaryAccent();
  const primaryIpa = accent === "en-GB" ? entry.baseIpaUk : entry.baseIpaUs;
  const otherIpa = accent === "en-GB" ? entry.baseIpaUs : entry.baseIpaUk;
  const inBase = true;
  return (
    <article className="rounded-[16px] bg-[var(--surface)] p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {inBase && onOpenWord ? (
            <button
              type="button"
              onClick={() => onOpenWord(entry.baseWordId as number)}
              aria-label={`查看单词 ${entry.word} 详情`}
              className="headword text-left text-[20px] font-bold leading-tight text-[var(--accent)]"
            >
              {entry.word}
            </button>
          ) : (
            <span className="headword text-[20px] font-bold leading-tight">{entry.word}</span>
          )}
          {primaryIpa && (
            <span className="ipa ml-2 text-sm text-[var(--dim)]">
              {primaryIpa}
              {otherIpa && otherIpa !== primaryIpa ? ` · ${otherIpa}` : ""}
            </span>
          )}
          <p className="mt-0.5 text-[15px] leading-relaxed">{entry.definition}</p>
        </div>
        <button
          type="button"
          onClick={() => speakWord(entry.word)}
          aria-label={`朗读 ${entry.word}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <Volume2 size={17} strokeWidth={2.2} />
        </button>
      </div>

      <div className="mt-3">
        <BreakdownBlocks entry={entry} />
      </div>

      {entry.mnemonic && (
        <p className="mt-3 flex items-start gap-1.5 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm leading-relaxed">
          <Lightbulb size={15} className="mt-0.5 shrink-0 text-[var(--amber)]" aria-hidden="true" />
          <span>{entry.mnemonic}</span>
        </p>
      )}
      {entry.note && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{entry.note}</p>
      )}

      {entry.derivatives.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold tracking-wide text-[var(--dim)]">派生词族</p>
          <ul className="mt-1.5 space-y-1">
            {entry.derivatives.map((d, i) => (
              <li key={i} className="text-sm leading-relaxed text-[var(--dim)]">
                {d.baseWordId !== null && onOpenWord ? (
                  <button
                    type="button"
                    onClick={() => onOpenWord(d.baseWordId as number)}
                    aria-label={`查看派生词 ${d.word} 详情`}
                    className="text-left"
                  >
                    <span className="headword font-semibold text-[var(--accent)]">{d.word}</span>
                    <span> {d.raw.slice(d.word.length).trim()}</span>
                  </button>
                ) : (
                  <span>
                    <span className="headword font-semibold text-[var(--text)]">{d.word}</span>
                    <span> {d.raw.slice(d.word.length).trim()}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

    </article>
  );
}

/** 标签详情：词源 + 词条色块拆解 + 联想 + 派生词族。 */
export function MorphologyLabelDetail({
  labelId,
  backLabel = "返回构词法",
  onBack,
  onOpenWord,
}: {
  labelId: string;
  backLabel?: string;
  onBack: () => void;
  onOpenWord?: (wordId: number) => void;
}) {
  const data = useQuery({
    queryKey: ["morphology-label", labelId],
    queryFn: () => api.getMorphologyLabel({ labelId }),
    staleTime: Infinity,
  });
  const label = data.data?.label;
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-16 sm:px-6 lg:px-8">
      <NavHeader
        title={label ? `${MORPH_TYPE_NAME[label.type]} · ${label.form}` : "构词法标签"}
        backLabel={backLabel}
        onBack={onBack}
      />
      {data.isPending ? (
        <Loading text="正在打开标签…" />
      ) : data.error || !label ? (
        <ErrorState
          message={data.error?.message ?? "标签打开失败"}
          onRetry={() => data.refetch()}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <h1 className="headword text-[30px] font-bold leading-tight">{label.form}</h1>
            <StarMark star={label.star} />
            <Badge tone="accent">{MORPH_TYPE_NAME[label.type]}</Badge>
            <Badge>{label.group}</Badge>
            <Badge>{MORPH_TIER_NAME[label.tier]}层</Badge>
            {label.category && <Badge>{label.category}</Badge>}
          </div>
          {(label.meaningZh || label.meaningEn) && (
            <p className="mt-1 text-[16px] text-[var(--dim)]">
              {label.meaningEn && <span className="headword">{label.meaningEn}</span>}
              {label.meaningEn && label.meaningZh ? " · " : ""}
              {label.meaningZh}
            </p>
          )}
          <p className="mt-1 text-[13px] text-[var(--tertiary)]">
            {MORPH_TIER_NAME[label.tier]}层 · 底座成员 {label.memberCount} 词
            {label.cefrRange ? ` · 覆盖 ${label.cefrRange}` : ""} · 词条 {label.entryCount}
          </p>

          {label.etymology && (
            <section className="mt-5" aria-label="词源">
              <SectionTitle>词源</SectionTitle>
              <p className="rounded-[16px] bg-[var(--surface)] p-4 text-[15px] leading-relaxed">
                {label.etymology}
              </p>
            </section>
          )}

          <section className="mt-6" aria-label="词条拆解">
            <SectionTitle>词条拆解</SectionTitle>
            <div className="space-y-3">
              {label.entries.map((entry) => (
                <EntryCard key={entry.n} entry={entry} onOpenWord={onOpenWord} />
              ))}
            </div>
          </section>

          <p className="mt-6 text-[13px] text-[var(--tertiary)]">
            来源：《英语词根词缀拆解记忆》第 {label.book} 册 · 第 {label.page} 页
          </p>
        </>
      )}
    </div>
  );
}

/**
 * 单词详情「构词拆解」区：命中才显示（多标签可切换），未命中
 * 渲染为空、不硬拆。家族词为同标签底座内成员，可点跳详情。
 */
export function WordMorphologySection({
  wordId,
  word,
  onOpenWord,
  onOpenLabel,
}: {
  wordId: number;
  word: string;
  onOpenWord?: (wordId: number) => void;
  onOpenLabel?: (labelId: string) => void;
}) {
  const data = useQuery({
    queryKey: ["word-morphology", wordId],
    queryFn: () => api.getWordMorphology({ wordId }),
    staleTime: Infinity,
  });
  const annotations: Annotation[] = data.data?.annotations ?? [];
  const [picked, setPicked] = useState(0);
  if (annotations.length === 0) return null;
  const annotation = annotations[Math.min(picked, annotations.length - 1)] as Annotation;
  const { label, entry, family, familyTotal } = annotation;

  return (
    <section className="mt-6" aria-label="构词拆解">
      <SectionTitle
        right={
          annotations.length > 1 ? (
            <span className="text-[13px] text-[var(--dim)]">{annotations.length} 个标签命中</span>
          ) : undefined
        }
      >
        构词拆解
      </SectionTitle>
      <div className="rounded-[16px] bg-[var(--surface)] p-4">
        {annotations.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-1.5" aria-label="切换所属标签">
            {annotations.map((a, i) => (
              <button
                key={`${a.label.id}-${a.entry.n}`}
                type="button"
                aria-pressed={i === picked}
                onClick={() => setPicked(i)}
                className={`min-h-11 rounded-full px-3.5 py-2 text-sm font-medium ${
                  i === picked
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--fill)] text-[var(--dim)]"
                }`}
              >
                {MORPH_TYPE_NAME[a.label.type]} {a.label.form}
              </button>
            ))}
          </div>
        )}

        <BreakdownBlocks entry={entry} />
        {entry.word.toLowerCase() !== word.toLowerCase() && (
          <p className="mt-2 text-[13px] text-[var(--tertiary)]">
            书中词条为 {entry.word}，与底座词 {word} 对应
          </p>
        )}
        {entry.mnemonic && (
          <p className="mt-3 flex items-start gap-1.5 rounded-[12px] bg-[var(--amber-soft)] px-3 py-2 text-sm leading-relaxed">
            <Lightbulb size={15} className="mt-0.5 shrink-0 text-[var(--amber)]" aria-hidden="true" />
            <span>{entry.mnemonic}</span>
          </p>
        )}

        <button
          type="button"
          disabled={!onOpenLabel}
          onClick={() => onOpenLabel?.(label.id)}
          aria-label={`打开所属标签 ${label.title} 详情`}
          className="mt-3 flex min-h-12 w-full items-center gap-2.5 rounded-[12px] bg-[var(--fill)] px-3.5 py-2.5 text-left disabled:cursor-default"
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-xs font-bold"
            style={{
              background: ROLE_STYLE[label.type].bg,
              color: ROLE_STYLE[label.type].color,
            }}
            aria-hidden="true"
          >
            {MORPH_TYPE_NAME[label.type]}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="headword truncate font-semibold">{label.form}</span>
              <StarMark star={label.star} />
              {(label.meaningZh || label.meaningEn) && (
                <span className="truncate text-sm text-[var(--dim)]">
                  {label.meaningZh || label.meaningEn}
                </span>
              )}
            </span>
            <span className="block truncate text-[13px] text-[var(--tertiary)]">
              {MORPH_TIER_NAME[label.tier]}层 · {label.group} · 底座成员 {label.memberCount}
              {label.cefrRange ? ` · ${label.cefrRange}` : ""}
            </span>
          </span>
          {onOpenLabel && <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />}
        </button>

        {family.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold tracking-wide text-[var(--dim)]">
              同标签家族{familyTotal > family.length ? `（底座内 ${familyTotal} 词）` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {family.map((f) => (
                <button
                  key={f.wordId}
                  type="button"
                  disabled={!onOpenWord}
                  onClick={() => onOpenWord?.(f.wordId)}
                  aria-label={`查看家族词 ${f.word} 详情`}
                  className="min-h-11 rounded-full bg-[var(--fill)] px-3 py-2 text-sm disabled:cursor-default"
                >
                  <span className="headword font-semibold">{f.word}</span>{" "}
                  <span className="text-xs text-[var(--dim)]">{f.cefr}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
