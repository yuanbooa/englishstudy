import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Crown, Play, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type ApiResponse } from "./api";
import {
GRAMMAR_GROUPS,
GRAMMAR_LESSONS,
PHONICS_GROUPS,
PHONICS_LESSONS,
PLAN,
moduleLessonById,
type LessonExample,
type LessonPoint,
type LessonTable,
type ModuleKind,
} from "./modules-data";
import {
STORY_CHAPTERS,
STORY_INTRO,
STORY_MNEMONICS,
STORY_QUICK_TABLE,
STORY_READING_ORDER,
type StoryBlock,
type StoryWord,
} from "./story-data";
import {
LESSON_PHONEMES,
canonicalPhoneme,
openPhonemeCard,
} from "./phonemes-data";
import {
NavHeader,
ProgressBar,
SectionTitle,
speak,
todayLocal,
tzOffsetMinutes,
usePrimaryAccent,
} from "./shared";

/**
 * 知识专栏（拼读 / 句法）是基础知识内容，随时查阅：无练习项目、无
 * 进度打卡、不加入课程计划。入口在课程页「知识」区；弹性计划（180 天参考
 * 节奏）与专栏独立，只出现在「我的」。
 */

export type PlanState = ApiResponse<typeof api, "getCourse">;

export function usePlan() {
  const today = todayLocal();
  return useQuery({
    queryKey: ["course", today],
    queryFn: () =>
      api.getCourse({ localDate: today, tzOffsetMinutes: tzOffsetMinutes() }),
  });
}

function TargetBar({
  label,
  value,
  target,
}: {
  label: string;
  value: number;
  target: number;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="text-[var(--dim)]">{label}</span>
        <span className="tabular-nums">
          <span className="font-semibold">{value.toLocaleString()}</span>
          <span className="text-[var(--dim)]"> / 约 {target.toLocaleString()}</span>
        </span>
      </div>
      <div className="mt-1">
        <ProgressBar value={value} total={target} />
      </div>
    </div>
  );
}

function PlanTargets({ data }: { data: PlanState }) {
  return (
    <div className="mt-3.5 grid gap-3 sm:grid-cols-3 sm:gap-5">
      <TargetBar label="已学词" value={data.learnedWords} target={PLAN.targets.words} />
      <TargetBar label="词块" value={data.chunksStarted} target={PLAN.targets.chunks} />
      <TargetBar label="句型" value={data.patternsStarted} target={PLAN.targets.patterns} />
    </div>
  );
}

type Light = "green" | "yellow" | "red" | "none";

export function weekLight(plan: PlanState): {
  light: Light;
  accuracy: number | null;
  answered: number;
  suggestion: string;
} {
  const recent = plan.recentDaily.slice(-7);
  const answered = recent.reduce((s, d) => s + d.answered, 0);
  const correct = recent.reduce((s, d) => s + d.correct, 0);
  const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : null;
  const last3 = plan.recentDaily.slice(-3);
  const threeRedDays =
    last3.length === 3 &&
    last3.every((d) => d.answered >= 5 && d.correct / d.answered < 0.7);
  if (answered < 10 || accuracy === null) {
    return {
      light: "none",
      accuracy,
      answered,
      suggestion: `近 7 天正式抽查只有 ${answered} 次，样本不足不判红黄绿（首学、同组再现与测验不凑数）。当前到期 ${plan.dueTotal} 项（逾期 ${plan.overdueTotal} 项），先清到期、按节奏学，抽查样本够了再看通过率。`,
    };
  }
  if (threeRedDays || accuracy < 70) {
    return {
      light: "red",
      accuracy,
      answered,
      suggestion:
        `红灯：近 7 天正式抽查通过率 ${accuracy}%（模糊不算通过），负荷超了。建议暂停新词 2–3 天、只保留复习（采纳后当前课每日量降到 4 条）。只是建议，不自动改。`,
    };
  }
  if (accuracy < 85) {
    return {
      light: "yellow",
      accuracy,
      answered,
      suggestion: `黄灯：近 7 天正式抽查通过率 ${accuracy}%（模糊不算通过）。建议当前课每日量减 30%，材料降半级，输出任务不变。只是建议，不自动改。`,
    };
  }
  return {
    light: "green",
    accuracy,
    answered,
    suggestion: `绿灯：近 7 天正式抽查通过率 ${accuracy}%，按当前节奏继续。`,
  };
}

const LIGHT_STYLE: Record<Light, { dot: string; label: string }> = {
  green: { dot: "bg-[var(--green-fill)]", label: "绿灯" },
  yellow: { dot: "bg-[var(--amber-fill)]", label: "黄灯" },
  red: { dot: "bg-[var(--danger-fill)]", label: "红灯" },
  none: { dot: "bg-[var(--tertiary)]", label: "数据不足" },
};

export function WeekReviewPanel({ plan }: { plan: PlanState }) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const { light, accuracy, answered, suggestion } = weekLight(plan);
  const dueOver = plan.dueTotal > PLAN.dueHalveThreshold;
  // 调量只认当前课程每日量（设置真值归一），不再写全局每日新词。
  const coursesQuery = useQuery({
    queryKey: ["courses", todayLocal()],
    queryFn: () =>
      api.listCourses({
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const currentCourse = coursesQuery.data?.courses.find(
    (c) => c.id === coursesQuery.data?.currentCourseId && !c.archived,
  );
  const currentDaily = currentCourse?.dailyAmount ?? 0;
  const adopt = useMutation({
    mutationFn: (dailyAmount: number) =>
      api.updateCourse({
        courseId: currentCourse?.id as string,
        dailyAmount,
      }),
    onSuccess: (_data, dailyAmount) => {
      setNotice(
        `已采纳：「${currentCourse?.name}」每日量调为 ${dailyAmount} 条（课程详情里可随时改回）。`,
      );
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["course"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["course-today"] });
    },
    onError: (e) => setNotice(`调量失败：${e.message}`),
  });
  const adoptTarget =
    light === "red"
      ? 4
      : light === "yellow"
        ? Math.max(4, Math.round(currentDaily * 0.7))
        : dueOver
          ? Math.max(4, Math.ceil(currentDaily / 2))
          : null;
  return (
    <section className="rounded-[20px] bg-[var(--surface)] p-5" aria-label="周复盘">
      <p className="flex items-center gap-2 font-semibold">
        <span className={`h-3 w-3 rounded-full ${LIGHT_STYLE[light].dot}`} aria-hidden="true" />
        周复盘 · {LIGHT_STYLE[light].label}
        
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div>
          <p className="text-xl font-bold">{accuracy === null ? "—" : `${accuracy}%`}</p>
          <p className="text-xs text-[var(--dim)]">近 7 天抽查通过率（{answered} 次）</p>
        </div>
        <div>
          <p className="text-xl font-bold">{plan.dueTotal}</p>
          <p className="text-xs text-[var(--dim)]">
            当前到期积压（逾期 {plan.overdueTotal}）
          </p>
        </div>
        <div>
          <p className="text-xl font-bold">{currentDaily}</p>
          <p className="text-xs text-[var(--dim)]">当前课每日量</p>
        </div>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{suggestion}</p>
      {dueOver && (
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--amber)]" role="status">
          到期 {plan.dueTotal} 张，建议当前课每日量减半先清复习。
        </p>
      )}
      {adoptTarget !== null && currentCourse && adoptTarget !== currentDaily && (
        <button
          type="button"
          disabled={adopt.isPending}
          onClick={() => adopt.mutate(adoptTarget)}
          aria-label={`采纳调量建议，当前课每日量调为${adoptTarget}条`}
          className="mt-3 min-h-11 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
        >
          {adopt.isPending
            ? "调整中…"
            : `一键采纳：当前课每日量 ${currentDaily} → ${adoptTarget} 条`}
        </button>
      )}
      {notice && (
        <p className="mt-2 text-sm text-[var(--green)]" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

/** 弹性计划参考区（统计区折叠内）：起始日可记录/重置、参考节奏、周复盘。不与课程计划并列，每日量以课程为准。 */
export function PlanSection() {
  const queryClient = useQueryClient();
  const plan = usePlan();
  const data = plan.data;
  const [notice, setNotice] = useState("");
  const start = useMutation({
    mutationFn: () => api.startCourse({ localDate: todayLocal() }),
    onSuccess: () => {
      setNotice("已记录起始日");
      queryClient.invalidateQueries({ queryKey: ["course"] });
    },
    onError: (e) => setNotice(`记录失败：${e.message}`),
  });
  const reset = useMutation({
    mutationFn: () => api.resetPlanStart({}),
    onSuccess: () => {
      setNotice("起始日已重置");
      queryClient.invalidateQueries({ queryKey: ["course"] });
    },
    onError: (e) => setNotice(`重置失败：${e.message}`),
  });
  return (
    <div className="space-y-3">
      <section className="rounded-[20px] bg-[var(--surface)] p-5" aria-label="弹性计划">
        <p className="font-semibold">
          弹性计划
          <span className="ml-2 text-sm font-medium text-[var(--dim)]">
            参考 180 天 · {PLAN.daily.minutes} 分钟/天
          </span>
        </p>
        {plan.isPending ? (
          <p className="mt-2 text-sm text-[var(--dim)]">读取中…</p>
        ) : plan.error || !data ? (
          <p className="mt-2 text-sm text-[var(--danger)]">
            进度读取失败：{plan.error?.message ?? "未知错误"}
          </p>
        ) : (
          <>
            <PlanTargets data={data} />
            <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
              {data.startedLocalDate
                ? `${data.startedLocalDate} 起 · 第 ${data.currentDay} 天 / 180`
                : "未记录起始日（可选）"}
            </p>
            <div className="mt-3 flex flex-wrap gap-2.5">
              {!data.startedLocalDate ? (
                <button
                  type="button"
                  disabled={start.isPending}
                  onClick={() => start.mutate()}
                  aria-label="记录弹性计划起始日"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-[12px] bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
                >
                  <Play size={15} /> {start.isPending ? "记录中…" : "记录起始日"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={reset.isPending}
                  onClick={() => reset.mutate()}
                  aria-label="重置弹性计划起始日"
                  className="min-h-11 rounded-[12px] bg-[var(--fill)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {reset.isPending ? "重置中…" : "重置起始日"}
                </button>
              )}
            </div>
          </>
        )}
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
          参考节奏：新词 {PLAN.daily.newWords} · 词块 {PLAN.daily.chunks} ·
          句型 {PLAN.daily.patterns} · {PLAN.daily.minutes} 分钟。只是参考，
          每日量以课程为准，在课程详情改。
        </p>
        {notice && (
          <p className="mt-2 text-sm text-[var(--green)]" role="status">
            {notice}
          </p>
        )}
      </section>

      {data && <WeekReviewPanel plan={data} />}
    </div>
  );
}

/** 屈折形还原候选（-ed/-s 演示形点回原形详情，不假链接）。 */
const IRREGULAR_LEMMA: Record<string, string> = {
  was: "be", were: "be", made: "make", taken: "take", done: "do",
  said: "say", bought: "buy", brought: "bring", thought: "think",
  honor: "honour", organize: "organise",
};
function lemmaCandidates(word: string): string[] {
  const w = word.toLowerCase();
  const out = new Set<string>([w]);
  if (IRREGULAR_LEMMA[w]) out.add(IRREGULAR_LEMMA[w]);
  const add = (s: string) => { if (s.length >= 2) out.add(s); };
  if (w.endsWith("ies")) add(`${w.slice(0, -3)}y`);
  if (w.endsWith("ied")) add(`${w.slice(0, -3)}y`);
  // 补 e 形优先：axes→axe（非 ax）、hoping→hope（非 hop）、using→use（非 us）。
  if (w.endsWith("es")) { add(`${w.slice(0, -2)}e`); add(w.slice(0, -2)); }
  if (w.endsWith("s")) add(w.slice(0, -1));
  if (w.endsWith("ed")) {
    add(w.slice(0, -1)); add(w.slice(0, -2));
    const stem = w.slice(0, -2);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) add(stem.slice(0, -1));
  }
  if (w.endsWith("ing")) {
    add(`${w.slice(0, -3)}e`); add(w.slice(0, -3));
    const stem = w.slice(0, -3);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) add(stem.slice(0, -1));
  }
  return [...out];
}

/** 例词点按：精确命中开详情，屈折形还原原形开详情；伪词/底座外
 * 朗读并明示，不做假链接。 */
async function openWordByText(
  word: string,
  onOpenWord: (id: number) => void,
  setNotice: (notice: string) => void,
) {
  try {
    for (const candidate of lemmaCandidates(word)) {
      const res = await api.browseLibrary({
        kind: "word",
        book: "all",
        query: candidate,
        section: "flat",
        pageSize: 5,
        tzOffsetMinutes: tzOffsetMinutes(),
      });
      const exact = res.items.find(
        (i) => i.title.toLowerCase() === candidate,
      );
      if (exact) {
        onOpenWord(Number(exact.id));
        return;
      }
    }
    setNotice(`「${word}」不在 11,000 词库里，已为你朗读。`);
    speak(word);
  } catch {
    speak(word);
  }
}

/** 音节化例词（rab·bit）还原整词再查详情/朗读，显示保留切分形。 */
const EXAMPLE_WORD_RE = /[A-Za-z]+(?:·[A-Za-z]+)+|[A-Za-z][A-Za-z'-]*/g;

function exampleWordsOf(text: string): string[] {
  return (text.match(EXAMPLE_WORD_RE) ?? [])
    .map((w) => w.replace(/·/g, ""))
    .filter((w) => w.length > 1);
}

function ExampleCell({
  text,
  onOpenWord,
  setNotice,
}: {
  text: string;
  onOpenWord: (id: number) => void;
  setNotice: (notice: string) => void;
}) {
  const parts = text.split(/([A-Za-z]+(?:·[A-Za-z]+)+|[A-Za-z][A-Za-z'-]*)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^[A-Za-z]/.test(part) && part.replace(/·/g, "").length > 1 ? (
          <button
            key={i}
            type="button"
            onClick={() =>
              void openWordByText(part.replace(/·/g, ""), onOpenWord, setNotice)
            }
            aria-label={`查看单词 ${part.replace(/·/g, "")} 详情`}
            className="headword px-0.5 py-1 font-medium text-[var(--accent)] underline decoration-[var(--border)] underline-offset-4"
          >
            {part}
          </button>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/**
 * 干货表格：例词可点详情、行尾喇叭朗读、英/美列主攻侧高亮且可点听
 * 对应口音、规则索引落点可跳条目。table-fixed 防手机横向溢出。
 */
function PointTable({
  table,
  onOpenWord,
  onOpenLesson,
}: {
  table: LessonTable;
  onOpenWord: (id: number) => void;
  onOpenLesson: (moduleId: string) => void;
}) {
  const accent = usePrimaryAccent();
  const [notice, setNotice] = useState("");
  const exampleCols = table.exampleColumns ?? [];
  const speakTextOf = (row: string[]) =>
    exampleCols
      .flatMap((c) => exampleWordsOf(row[c] ?? ""))
      .join(" ");
  const weights = table.columns.map((_, ci) =>
    exampleCols.includes(ci) ? 1.7 : table.lessonColumn === ci ? 0.85 : 1,
  );
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  return (
    <div className="mt-2.5">
      <table className="w-full table-fixed border-collapse text-[14px] leading-snug">
        <colgroup>
          {weights.map((w, ci) => (
            <col key={ci} style={{ width: `${(w / totalWeight) * 100}%` }} />
          ))}
          {exampleCols.length > 0 && <col style={{ width: "44px" }} />}
        </colgroup>
        <thead>
          <tr>
            {table.columns.map((col, ci) => {
              const isAccent =
                table.accentColumns !== undefined &&
                (ci === table.accentColumns[0] || ci === table.accentColumns[1]);
              const isPrimary =
                table.accentColumns !== undefined &&
                ci === table.accentColumns[accent === "en-GB" ? 0 : 1];
              return (
                <th
                  key={ci}
                  scope="col"
                  className={`hairline-b px-1.5 py-1.5 text-left font-semibold ${
                    isPrimary
                      ? "text-[var(--accent)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {col}
                  {isAccent && isPrimary ? " · 主攻" : ""}
                </th>
              );
            })}
            {exampleCols.length > 0 && (
              <th scope="col" aria-label="朗读" className="hairline-b w-11 px-1 py-1.5" />
            )}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri} className={ri > 0 ? "hairline-t" : undefined}>
              {row.map((cell, ci) => {
                const accentSide =
                  table.accentColumns === undefined
                    ? -1
                    : ci === table.accentColumns[0]
                      ? 0
                      : ci === table.accentColumns[1]
                        ? 1
                        : -1;
                const isPrimary =
                  accentSide === (accent === "en-GB" ? 0 : 1);
                // 形如 /θ/ 的音素格点开音素详情卡（与音标表同一张卡）。
                const cellPhoneme = /^\/([^/]{1,3})\/$/.exec(cell.trim())
                  ? canonicalPhoneme(
                      (/^\/([^/]{1,3})\/$/.exec(cell.trim()) as RegExpExecArray)[1] as string,
                    )
                  : null;
                return (
                  <td
                    key={ci}
                    className={`break-words px-1.5 py-1 align-middle ${
                      isPrimary
                        ? "rounded-[8px] bg-[var(--accent-soft)] font-semibold"
                        : ""
                    }`}
                  >
                    {exampleCols.includes(ci) ? (
                      <ExampleCell
                        text={cell}
                        onOpenWord={onOpenWord}
                        setNotice={setNotice}
                      />
                    ) : table.lessonColumn === ci ? (
                      <button
                        type="button"
                        onClick={() => onOpenLesson(`phonics-${cell}`)}
                        aria-label={`打开拼读第${cell}条`}
                        className="min-h-8 py-1 font-semibold text-[var(--accent)]"
                      >
                        第 {cell} 条 ›
                      </button>
                    ) : accentSide >= 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          speak(
                            speakTextOf(row).split(" ")[0] ?? cell,
                            accentSide === 0 ? "en-GB" : "en-US",
                          )
                        }
                        aria-label={`以${accentSide === 0 ? "英音" : "美音"}朗读 ${speakTextOf(row).split(" ")[0] ?? ""} ${cell}`}
                        className="ipa min-h-8 py-1 text-left"
                      >
                        {cell}
                      </button>
                    ) : cellPhoneme ? (
                      <button
                        type="button"
                        onClick={() => openPhonemeCard(cellPhoneme)}
                        aria-label={`音素 ${cell}，打开详情卡`}
                        className="ipa min-h-11 py-1 font-semibold text-[var(--accent)]"
                      >
                        {cell} ›
                      </button>
                    ) : (
                      cell
                    )}
                  </td>
                );
              })}
              {exampleCols.length > 0 && (
                <td className="w-11 px-1 py-1 align-middle">
                  <button
                    type="button"
                    onClick={() => speak(speakTextOf(row))}
                    aria-label={`朗读 ${speakTextOf(row)}`}
                    className="flex min-h-11 w-11 items-center justify-center rounded-full text-[var(--accent)]"
                  >
                    <Volume2 size={16} />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {notice && (
        <p className="mt-1.5 text-[13px] text-[var(--dim)]" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}

/** 结构示例：例句可点朗读（查阅），中文与成分标注在下。 */
function ExamplesView({ examples }: { examples: LessonExample[] }) {
  return (
    <ul className="mt-2.5 space-y-2">
      {examples.map((example) => {
        const speakable = example.en
          .replace(/[✗✓]/g, "")
          .split("→")
          .pop()
          ?.trim();
        return (
          <li
            key={example.en}
            className="flex items-start gap-2 rounded-[12px] bg-[var(--fill)] px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <p className="headword text-[15px] font-medium leading-relaxed">
                {example.en}
              </p>
              <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">
                {example.zh}
              </p>
              {example.mark && (
                <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--accent)]">
                  {example.mark}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => speakable && speak(speakable)}
              aria-label={`朗读例句 ${speakable ?? example.en}`}
              className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
            >
              <Volume2 size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function LessonPointView({
  point,
  onOpenWord,
  onOpenLesson,
}: {
  point: LessonPoint;
  onOpenWord: (id: number) => void;
  onOpenLesson: (moduleId: string) => void;
}) {
  return (
    <>
      <p className="font-semibold leading-snug">{point.t}</p>
      <p className="mt-1 text-[15px] leading-relaxed text-[var(--dim)]">
        {point.d}
      </p>
      {point.table && (
        <PointTable
          table={point.table}
          onOpenWord={onOpenWord}
          onOpenLesson={onOpenLesson}
        />
      )}
      {point.examples && point.examples.length > 0 && (
        <ExamplesView examples={point.examples} />
      )}
    </>
  );
}

/**
 * 故事富文本：**加粗**、`组合`、{{英|美}} 音标对（主攻口音在前
 * 加粗，另一口音小字对照，与词卡双音标口径一致）。
 */
function RichText({ text }: { text: string }) {
  const accent = usePrimaryAccent();
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\{\{[^}]+\}\})/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return (
            <strong key={i} className="font-semibold text-[var(--text)]">
              <RichText text={part.slice(2, -2)} />
            </strong>
          );
        }
        if (part.startsWith("`") && part.endsWith("`")) {
          return (
            <span
              key={i}
              className="headword rounded-[6px] bg-[var(--fill)] px-1 py-0.5 font-semibold text-[var(--text)]"
            >
              {part.slice(1, -1)}
            </span>
          );
        }
        if (part.startsWith("{{") && part.endsWith("}}")) {
          const [uk = "", us = ""] = part.slice(2, -2).split("|");
          const primary = accent === "en-GB" ? uk : us;
          const other = accent === "en-GB" ? us : uk;
          const otherLabel = accent === "en-GB" ? "美" : "英";
          return (
            <span key={i}>
              <span className="ipa font-semibold text-[var(--text)]">{primary}</span>
              {other && (
                <span className="ipa text-[0.85em] text-[var(--dim)]">
                  （{otherLabel} {other}）
                </span>
              )}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function storyWordText(item: StoryWord): string {
  return typeof item === "string" ? item : item.w;
}

/** 例词芯片：点开详情（不在词库则朗读并明示），与干货表格同口径。 */
function StoryWordChip({
  item,
  onOpenWord,
  setNotice,
}: {
  item: StoryWord;
  onOpenWord: (id: number) => void;
  setNotice: (notice: string) => void;
}) {
  const w = storyWordText(item);
  const note = typeof item === "string" ? undefined : item.note;
  const plain = typeof item !== "string" && item.plain === true;
  const parts = w.split("→").map((s) => s.trim());
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-1 py-0.5">
        {parts.map((part, i) => {
          const lookup = part.replace(/·/g, "");
          return (
            <span key={i} className="inline-flex items-center">
              {i > 0 && <span className="px-0.5 text-[var(--dim)]">→</span>}
              {plain ? (
                <span className="headword px-1.5 py-1 font-medium">{part}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void openWordByText(lookup, onOpenWord, setNotice)}
                  aria-label={`查看单词 ${lookup} 详情`}
                  className="headword min-h-9 px-1.5 py-1 font-medium text-[var(--accent)]"
                >
                  {part}
                </button>
              )}
            </span>
          );
        })}
      </span>
      {note && (
        <span className="text-xs text-[var(--dim)]">
          <RichText text={note} />
        </span>
      )}
    </span>
  );
}

function StoryBlockView({
  block,
  onOpenWord,
  setNotice,
}: {
  block: StoryBlock;
  onOpenWord: (id: number) => void;
  setNotice: (notice: string) => void;
}) {
  if ("p" in block) {
    return (
      <p className="mt-2.5 text-[15px] leading-[1.75] first:mt-0">
        <RichText text={block.p} />
      </p>
    );
  }
  const speakText = block.words
    .flatMap((item) => storyWordText(item).split("→"))
    .map((s) => s.trim().replace(/·/g, ""))
    .join(" ");
  const labelPlain = (block.label ?? "例词").replace(
    /\{\{([^|]+)\|[^}]+\}\}/g,
    "$1",
  );
  return (
    <div className="mt-3">
      <div className="flex items-center gap-1">
        {block.label && (
          <p className="text-[13px] font-semibold text-[var(--dim)]">
            <RichText text={block.label} />
          </p>
        )}
        <button
          type="button"
          onClick={() => speak(speakText)}
          aria-label={`朗读${labelPlain}例词`}
          className="flex min-h-9 w-9 items-center justify-center rounded-full text-[var(--accent)]"
        >
          <Volume2 size={15} />
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {block.words.map((item, i) => (
          <StoryWordChip
            key={`${storyWordText(item)}-${i}`}
            item={item}
            onOpenWord={onOpenWord}
            setNotice={setNotice}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 巧记故事总览页：序章→终章分章（可折叠 + 锚点跳转），每章
 * 情节 + 例词（点详情/整组朗读，查阅）+ 口诀 + 对应干货条目
 * 互链；文末全书口诀串、一页速查总表、阅读顺序建议。
 * 无练习项目、无打卡。
 */
function StoryView({
  onOpenWord,
  onOpenLesson,
}: {
  onOpenWord: (id: number) => void;
  onOpenLesson: (moduleId: string) => void;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState("");
  const jump = (id: string) => {
    setClosed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document
          .getElementById(`story-${id}`)
          ?.scrollIntoView({ behavior: "smooth", block: "start" }),
      ),
    );
  };
  const toggle = (id: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const appendix = [
    { id: "mnemonics", short: "口诀", label: "全书口诀串" },
    { id: "quick", short: "速查", label: "一页速查总表" },
    { id: "order", short: "顺序", label: "阅读顺序建议" },
  ];
  return (
    <div>
      <p className="mt-4 text-[15px] leading-relaxed text-[var(--dim)]">
        {STORY_INTRO}
      </p>

      <div
        className="mt-4 flex flex-wrap gap-1.5"
        role="group"
        aria-label="故事章节跳转"
      >
        {STORY_CHAPTERS.map((chapter) => (
          <button
            key={chapter.id}
            type="button"
            onClick={() => jump(chapter.id)}
            aria-label={`跳到${chapter.label} ${chapter.title}`}
            className="min-h-9 rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-medium"
          >
            {chapter.short}
          </button>
        ))}
        {appendix.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => jump(item.id)}
            aria-label={`跳到${item.label}`}
            className="min-h-9 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-sm font-semibold text-[var(--accent)]"
          >
            {item.short}
          </button>
        ))}
      </div>

      {STORY_CHAPTERS.map((chapter) => {
        const open = !closed.has(chapter.id);
        return (
          <section
            key={chapter.id}
            id={`story-${chapter.id}`}
            aria-label={`${chapter.label} ${chapter.title}`}
            className="mt-4 scroll-mt-28 overflow-hidden rounded-[20px] bg-[var(--surface)]"
          >
            <button
              type="button"
              onClick={() => toggle(chapter.id)}
              aria-expanded={open}
              aria-label={`${open ? "收起" : "展开"}${chapter.label} ${chapter.title}`}
              className="flex min-h-14 w-full items-center gap-3 px-4 py-3.5 text-left"
            >
              <span className="w-12 shrink-0 text-[13px] font-semibold text-[var(--accent)]">
                {chapter.label}
              </span>
              <span className="min-w-0 flex-1 font-semibold leading-snug">
                {chapter.title}
              </span>
              <ChevronDown
                size={17}
                className={`shrink-0 text-[var(--tertiary)] transition-transform ${open ? "" : "-rotate-90"}`}
              />
            </button>
            {open && (
              <div className="px-4 pb-4">
                {chapter.blocks.map((block, i) => (
                  <StoryBlockView
                    key={i}
                    block={block}
                    onOpenWord={onOpenWord}
                    setNotice={setNotice}
                  />
                ))}
                <p className="mt-3.5 rounded-[12px] bg-[var(--accent-soft)] px-3.5 py-2.5 text-sm leading-relaxed">
                  <span className="font-semibold text-[var(--accent)]">口诀 · </span>
                  <RichText text={chapter.mnemonic} />
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] text-[var(--dim)]">对应条目</span>
                  {chapter.related.map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => onOpenLesson(rel.id)}
                      aria-label={`打开对应条目 ${rel.label}`}
                      className="min-h-9 rounded-full bg-[var(--fill)] px-2.5 py-1.5 text-[13px] font-medium text-[var(--accent)]"
                    >
                      {rel.label} ›
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        );
      })}

      <section
        id="story-mnemonics"
        aria-label="全书口诀串"
        className="mt-4 scroll-mt-28 overflow-hidden rounded-[20px] bg-[var(--surface)]"
      >
        <h2 className="px-4 pt-4 font-semibold">全书口诀串</h2>
        <p className="px-4 text-[13px] text-[var(--dim)]">背下这一串 = 背下全部规则</p>
        <ol className="px-4 pb-3 pt-1">
          {STORY_MNEMONICS.map((line, i) => (
            <li
              key={i}
              className={`flex gap-2.5 py-2 text-[15px] leading-relaxed ${i > 0 ? "hairline-t" : ""}`}
            >
              <span className="w-5 shrink-0 text-right text-sm font-semibold tabular-nums text-[var(--dim)]">
                {i + 1}
              </span>
              <span>
                <RichText text={line} />
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section
        id="story-quick"
        aria-label="一页速查总表"
        className="mt-4 scroll-mt-28 overflow-hidden rounded-[20px] bg-[var(--surface)] px-4 py-4"
      >
        <h2 className="font-semibold">一页速查总表</h2>
        <PointTable
          table={STORY_QUICK_TABLE}
          onOpenWord={onOpenWord}
          onOpenLesson={onOpenLesson}
        />
      </section>

      <section
        id="story-order"
        aria-label="阅读顺序建议"
        className="mt-4 scroll-mt-28 overflow-hidden rounded-[20px] bg-[var(--surface)] px-4 py-4"
      >
        <h2 className="font-semibold">阅读顺序建议</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          由易到难的回看顺序
        </p>
        {STORY_READING_ORDER.map((stage) => (
          <div key={stage.stage} className="mt-3.5">
            <p className="text-[15px] font-semibold">{stage.stage}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {stage.chapters.map((chapter) => (
                <button
                  key={chapter.id}
                  type="button"
                  onClick={() => jump(chapter.id)}
                  aria-label={`跳到${chapter.label}`}
                  className="min-h-9 rounded-full bg-[var(--fill)] px-2.5 py-1.5 text-[13px] font-medium text-[var(--accent)]"
                >
                  {chapter.label} ›
                </button>
              ))}
            </div>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              {stage.note}
            </p>
          </div>
        ))}
      </section>

      {notice && (
        <button
          type="button"
          onClick={() => setNotice("")}
          aria-label="关闭提示"
          className="fixed bottom-safe-offset-6 left-1/2 z-30 max-w-[90vw] -translate-x-1/2 rounded-full bg-[var(--text)] px-4 py-2.5 text-sm font-medium text-[var(--bg)] shadow-lg"
          role="status"
        >
          {notice}
        </button>
      )}
    </div>
  );
}

/**
 * 拼读 / 句法是两个独立专栏页：点「拼读」只进拼读页（巧记故事
 * 总览 + 干货条目 + 互动音标表入口），点「句法」只进句法页。
 * 页内不再放拼读/句法切换，标题、副标题、条目都只属于本专栏；
 * 从条目返回仍停在本专栏（详情栈覆盖，底层页不卸载）。
 */
export function ModulesHome({
  kind,
  onBack,
  backLabel = "返回知识",
  onOpenLesson,
  onOpenPhonemeChart,
  onOpenSkillCourse,
}: {
  kind: ModuleKind;
  onBack: () => void;
  backLabel?: string;
  onOpenLesson: (moduleId: string) => void;
  onOpenPhonemeChart?: () => void;
  /** 知识专栏（查）→ 技能课（学）互链：拼读→拼读解码，句法→句法与造句。 */
  onOpenSkillCourse?: (name: string) => void;
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const isPhonics = kind === "phonics";
  const columnLabel = isPhonics ? "拼读" : "句法";
  const lessons = (isPhonics ? PHONICS_LESSONS : GRAMMAR_LESSONS).filter(
    (l) => l.kind === kind,
  );
  const groups = isPhonics ? PHONICS_GROUPS : GRAMMAR_GROUPS;
  return (
    <div className="px-4 pb-28 sm:px-6 md:pb-12 lg:px-8">
      <NavHeader title={`${columnLabel}专栏`} backLabel={backLabel} onBack={onBack} />
      <div className="mx-auto w-full max-w-[760px]">
        <h1 className="large-title pt-3">{columnLabel}专栏</h1>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {isPhonics
            ? "先读巧记故事总览，再查干货条目"
            : `${lessons.length} 项 · 看结构，随时翻看`}
        </p>

        {isPhonics && onOpenPhonemeChart && (
          <div className="mt-5 overflow-hidden rounded-[20px] bg-[var(--surface)]">
            <button
              type="button"
              onClick={onOpenPhonemeChart}
              aria-label="打开互动音标表，44 音素分组网格"
              className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
            >
              <span className="flex w-6 shrink-0 items-center justify-center text-sm font-semibold text-[var(--dim)]">
                44
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold leading-snug">互动音标表</span>
                <span className="block text-[13px] leading-snug text-[var(--dim)]">
                  44 音素 · 点格看要领
                </span>
              </span>
              <ChevronRight size={16} className="shrink-0 text-[var(--tertiary)]" />
            </button>
          </div>
        )}

        {onOpenSkillCourse && (
          <button
            type="button"
            onClick={() =>
              onOpenSkillCourse(isPhonics ? "拼读解码课" : "句法与造句")
            }
            aria-label={
              isPhonics
                ? "去拼读法训练区练判型切分"
                : "去造句法训练区练造句"
            }
            className="mt-5 flex min-h-12 w-full items-center justify-between rounded-[16px] bg-[var(--surface)] px-4 py-3 text-left font-semibold text-[var(--accent)]"
          >
            <span>
              {isPhonics ? "去拼读法训练区练判型" : "去造句法训练区练造句"}
            </span>
            <ChevronRight size={17} className="shrink-0" />
          </button>
        )}

        {groups.map((group) => {
          const groupLessons = lessons.filter(
            (l) => l.kind === kind && l.group === group,
          );
          if (groupLessons.length === 0) return null;
          return (
            <section key={group} className="mt-7" aria-label={group}>
              <SectionTitle>{group}</SectionTitle>
              <div className="overflow-hidden rounded-[20px] bg-[var(--surface)]">
                {groupLessons.map((lesson, i) => (
                  <button
                    key={lesson.id}
                    type="button"
                    onClick={() => onOpenLesson(lesson.id)}
                    aria-label={
                      lesson.id === "phonics-story"
                        ? `拼读总览 ${lesson.title}`
                        : `${kind === "phonics" ? "拼读" : "句法"}第${lesson.index}条 ${lesson.title}`
                    }
                    className={`flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left ${i > 0 ? "hairline-t" : ""}`}
                  >
                    <span className="flex w-6 shrink-0 items-center justify-center text-center text-sm font-semibold text-[var(--dim)]">
                      {lesson.id === "phonics-story" ? (
                        <Crown size={17} className="text-[var(--amber-fill)]" aria-hidden="true" />
                      ) : (
                        lesson.index
                      )}
                    </span>
                    <span className="min-w-0 flex-1 font-semibold leading-snug">
                      {lesson.title}
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-[var(--tertiary)]" />
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function ModuleLessonView({
  moduleId,
  onBack,
  onOpenLesson,
  onOpenWord,
  onOpenPattern,
}: {
  moduleId: string;
  onBack: () => void;
  onOpenLesson: (moduleId: string) => void;
  onOpenWord: (id: number) => void;
  onOpenPattern: (patternId: string) => void;
}) {
  const lesson = moduleLessonById(moduleId);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [moduleId]);

  if (!lesson) {
    return (
      <div className="px-4 pb-28 sm:px-6 md:pb-12 lg:px-8">
        <NavHeader
          title={moduleId.startsWith("grammar") ? "造句法" : "拼读法"}
          backLabel="返回"
          onBack={onBack}
        />
        <p className="mx-auto max-w-[760px] pt-6 text-[var(--dim)]">这一条不存在。</p>
      </div>
    );
  }

  const column = lesson.kind === "phonics" ? PHONICS_LESSONS : GRAMMAR_LESSONS;
  const position = column.findIndex((l) => l.id === lesson.id);
  const prev = column[position - 1];
  const next = column[position + 1];
  const isStory = lesson.id === "phonics-story";
  const headerTitle = isStory
    ? "拼读 · 总览"
    : `${lesson.kind === "phonics" ? "拼读" : "句法"} ${lesson.index}/${lesson.kind === "phonics" ? column.length - 1 : column.length}`;

  return (
    <div className="px-4 pb-28 sm:px-6 md:pb-12 lg:px-8">
      <NavHeader
        title={headerTitle}
        backLabel={`返回${lesson.kind === "phonics" ? "拼读" : "句法"}专栏`}
        onBack={onBack}
      />
      <div className="mx-auto w-full max-w-[760px]">
        <p className="pt-3 text-sm font-semibold text-[var(--accent)]">
          {lesson.kind === "phonics" ? "拼读法" : "造句法"} · {lesson.group}
        </p>
        <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-tight">
          {lesson.title}
        </h1>

        {isStory ? (
          <StoryView onOpenWord={onOpenWord} onOpenLesson={onOpenLesson} />
        ) : (
          /* 干货知识结构：规则/公式/表格/例句，例外并入条目，无练习项目 */
          <section className="mt-5" aria-label="知识结构">
            <div className="overflow-hidden rounded-[20px] bg-[var(--surface)]">
              {lesson.points.map((point, i) => (
                <div key={point.t} className={`px-4 py-3.5 ${i > 0 ? "hairline-t" : ""}`}>
                  <LessonPointView
                    point={point}
                    onOpenWord={onOpenWord}
                    onOpenLesson={onOpenLesson}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {lesson.kind === "phonics" &&
          (LESSON_PHONEMES[lesson.index]?.length ?? 0) > 0 && (
            <section className="mt-6" aria-label="相关音素">
              <SectionTitle>相关音素</SectionTitle>
              <div className="flex flex-wrap gap-1.5 rounded-[20px] bg-[var(--surface)] p-3.5">
                {(LESSON_PHONEMES[lesson.index] ?? []).map((symbol) => (
                  <button
                    key={symbol}
                    type="button"
                    onClick={() => openPhonemeCard(symbol)}
                    aria-label={`音素 /${symbol}/，打开详情卡`}
                    className="ipa min-h-11 rounded-full bg-[var(--accent-soft)] px-3.5 py-2 font-semibold text-[var(--accent)]"
                  >
                    /{symbol}/
                  </button>
                ))}
                <p className="w-full text-xs text-[var(--dim)]">
                  点音素看要领、口型与举一反三；完整网格在拼读法「互动音标表」。
                </p>
              </div>
            </section>
          )}

        {lesson.relatedPatterns && lesson.relatedPatterns.length > 0 && (
          <section className="mt-6" aria-label="相关句型">
            <SectionTitle>相关句型</SectionTitle>
            <div className="overflow-hidden rounded-[20px] bg-[var(--surface)]">
              {lesson.relatedPatterns.map((pattern, i) => (
                <button
                  key={pattern.id}
                  type="button"
                  onClick={() => onOpenPattern(pattern.id)}
                  aria-label={`打开句型 ${pattern.label} 详情`}
                  className={`flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left ${i > 0 ? "hairline-t" : ""}`}
                >
                  <span className="headword min-w-0 flex-1 font-medium leading-snug">
                    {pattern.label}
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-[var(--tertiary)]" />
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="mt-7 flex gap-2.5">
          <button
            type="button"
            disabled={!prev}
            onClick={() => prev && onOpenLesson(prev.id)}
            aria-label="上一条"
            className="min-h-12 flex-1 rounded-[14px] bg-[var(--surface)] px-4 py-3 font-semibold disabled:opacity-40"
          >
            {prev ? `← ${prev.title}` : "← 没有上一条"}
          </button>
          <button
            type="button"
            disabled={!next}
            onClick={() => next && onOpenLesson(next.id)}
            aria-label="下一条"
            className="min-h-12 flex-1 rounded-[14px] bg-[var(--surface)] px-4 py-3 font-semibold disabled:opacity-40"
          >
            {next ? `${next.title} →` : "没有下一条 →"}
          </button>
        </div>
      </div>
    </div>
  );
}
