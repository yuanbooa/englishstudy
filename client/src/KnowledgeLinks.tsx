// 详情 → 知识五表反向关联：功能词/连接词身份（服务端注册表单份真值
// 现查现配）+ 词块库逻辑连接块的连接词身份（锚点引用双向关联）
// + 句型 → 造句法课文（relatedPatterns 反向索引）。
// 无命中不渲染，不硬凑关联。
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { api } from "./api";
import { GRAMMAR_LESSONS } from "./modules-data";
import { SectionTitle, todayLocal, tzOffsetMinutes } from "./shared";

const clean = (s: string) =>
  s.replace(/\s*⭐$/, "").replace(/\.\.\.$/, "").trim().toLowerCase();

function useTable(kind: "function" | "connectors") {
  const data = useQuery({
    queryKey: ["reference-table", kind, todayLocal()],
    queryFn: () =>
      api.getReferenceTable({
        kind,
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    staleTime: Infinity,
  });
  return data.data?.sections ?? [];
}

export function KnowledgeLinks({
  term,
  patternId,
  chunkId,
}: {
  /** 单词词头 / 词块文本 / 句型文本。 */
  term: string;
  patternId?: string;
  /** 词块 id：逻辑连接块据此查连接词身份锚点（双向关联）。 */
  chunkId?: string;
}) {
  const functionSections = useTable("function");
  const connectorSections = useTable("connectors");
  const functionTerms = new Set(
    functionSections.flatMap((s) => s.rows.map((r) => clean(r.term))),
  );
  const connectorTerms = new Set(
    connectorSections.flatMap((s) =>
      s.rows.filter((r) => !r.refId).map((r) => clean(r.term)),
    ),
  );
  const logicRow = chunkId
    ? connectorSections
        .flatMap((s) => s.rows)
        .find((r) => r.refKind === "chunk" && r.refId === chunkId)
    : undefined;
  const key = clean(term);
  const links: { label: string; event: string; detail: string }[] = [];
  if (functionTerms.has(key)) {
    links.push({ label: "功能词表 · 查身份与用法", event: "open-reference", detail: `function:${term}` });
  }
  if (logicRow) {
    links.push({
      label: `连接词身份 · ${logicRow.refSection ?? "连接词表"}（锚点条目 ${logicRow.refAnchor ?? term}）`,
      event: "open-reference",
      detail: `connectors:${logicRow.refAnchor ?? term}`,
    });
  } else if (connectorTerms.has(key)) {
    links.push({ label: "连接词表 · 查逻辑与标点", event: "open-reference", detail: `connectors:${term}` });
  }
  if (patternId) {
    for (const lesson of GRAMMAR_LESSONS) {
      if ((lesson.relatedPatterns ?? []).some((p) => p.id === patternId)) {
        links.push({
          label: `造句法第 ${lesson.index} 条 · ${lesson.title}`,
          event: "open-module-lesson",
          detail: lesson.id,
        });
      }
    }
  }
  if (links.length === 0) return null;
  return (
    <section className="mt-6" aria-label="知识关联">
      <SectionTitle>知识关联</SectionTitle>
      <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
        {links.map((link, i) => (
          <button
            key={`${link.event}-${link.detail}`}
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent(link.event, { detail: link.detail }),
              )
            }
            aria-label={`打开${link.label}`}
            className={`flex min-h-12 w-full items-center gap-2 px-4 py-2.5 text-left font-medium text-[var(--accent)] ${i > 0 ? "hairline-t" : ""}`}
          >
            <span className="min-w-0 flex-1">{link.label}</span>
            <ChevronRight size={16} className="shrink-0" />
          </button>
        ))}
      </div>
    </section>
  );
}
