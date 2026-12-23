import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
ArrowLeftRight,
AudioWaveform,
Blocks,
BookOpen,
ChevronDown,
ChevronRight,
Ear,
GraduationCap,
Headphones,
Keyboard,
Languages,
Link2,
ListTree,
Mic,
Network,
NotebookPen,
PenLine,
Puzzle,
SpellCheck,
SquarePen,
Target,
type LucideIcon,
} from "lucide-react";
import { api } from "./api";
import { PRACTICE_META, type PracticeMode } from "./Practice";
import type { ReferenceKind } from "./Reference";
import { QUIZ_META, type QuizScope, type QuizType } from "./Quiz";
import { OptionSheet, SectionTitle, todayLocal, tzOffsetMinutes, type Home } from "./shared";

export { OptionSheet };

/**
 * 原「内容」页拆解并入课程区（底栏收为今日/课程/词库/我的四项）：
 * - PracticeArea：课程页「练习」段，测验中心与专项练习两个独立区
 *   （不合并），共用一条范围行，默认当前课程。
 * - KnowledgeArea：课程页「知识」段，拼读/句法两行（互动音标表在拼读专栏内，不在外层重复）。
 * - DiagnosticEntry：课程页「课程」段底部，选课前置动作。
 * 范围选择用一行文字按钮 + 底部弹层，不用原生灰框下拉。
 */

const QUIZ_ICONS: Record<QuizType, { icon: LucideIcon; cls: string }> = {
  meaning: { icon: Languages, cls: "bg-[#007aff]" },
  zh2en: { icon: ArrowLeftRight, cls: "bg-[#00a2a8]" },
  readfill: { icon: Keyboard, cls: "bg-[#7d7aff]" },
  spelling: { icon: SpellCheck, cls: "bg-[#5856d6]" },
  cloze: { icon: SquarePen, cls: "bg-[#34c759]" },
  chunk: { icon: Blocks, cls: "bg-[#af52de]" },
  listening: { icon: Headphones, cls: "bg-[#ff9500]" },
  reading: { icon: BookOpen, cls: "bg-[#32ade6]" },
  speaking: { icon: Mic, cls: "bg-[#ff2d55]" },
  writing: { icon: PenLine, cls: "bg-[#ff6482]" },
  mixed: { icon: Target, cls: "bg-[#ff3b30]" },
};

// 练习 = 提取引擎：按提取通道分组（认/拼/用/听/说/读/综合），
// 测验中心与专项练习仍是两个独立区，不合并。
const QUIZ_CHANNELS: { label: string; hint: string; types: QuizType[] }[] = [
  { label: "认", hint: "识别", types: ["meaning", "zh2en"] },
  { label: "拼", hint: "拼写", types: ["readfill", "spelling"] },
  { label: "用", hint: "应用与写作", types: ["cloze", "chunk", "writing"] },
  { label: "听", hint: "听力", types: ["listening"] },
  { label: "说", hint: "口语", types: ["speaking"] },
  { label: "读", hint: "阅读", types: ["reading"] },
  { label: "综合", hint: "混合卷", types: ["mixed"] },
];

function Row({
  icon: Icon,
  iconCls,
  title,
  subtitle,
  ariaLabel,
  onClick,
  first,
  badge,
}: {
  icon: LucideIcon;
  iconCls: string;
  title: string;
  subtitle: string;
  ariaLabel: string;
  onClick: () => void;
  first?: boolean;
  /** 交叉入口标注：主线（当前课程相关）/ 查阅（知识参考，不计主线进度）。 */
  badge?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={`flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left ${first ? "" : "hairline-t"}`}
    >
      <span
        className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] text-white ${iconCls}`}
        aria-hidden="true"
      >
        <Icon size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[17px] leading-snug">
          <span className="truncate">{title}</span>
          {badge && (
            <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--dim)]">
              {badge}
            </span>
          )}
        </span>
        <span className="block text-[13px] leading-snug text-[var(--dim)]">
          {subtitle}
        </span>
      </span>
      <ChevronRight size={17} className="shrink-0 text-[var(--tertiary)]" />
    </button>
  );
}

export function PracticeArea({
  home,
  scopeOverride,
  onScopeChange,
  focusPracticeNonce = 0,
  onFocusHandled,
  onOpenQuiz,
  onOpenPractice,
}: {
  home: Home;
  /** 显式范围（本次进入内切换或课程详情带入单元）；null = 当前课程。 */
  scopeOverride: QuizScope | null;
  onScopeChange: (scope: QuizScope | null) => void;
  /** 今日页「专项练习」进来时滚动到专项区（nonce 变化触发一次）。 */
  focusPracticeNonce?: number;
  onFocusHandled?: () => void;
  onOpenQuiz: (type: QuizType, scope: QuizScope) => void;
  onOpenPractice: (mode: PracticeMode, scope?: QuizScope) => void;
}) {
  const [sheet, setSheet] = useState<"scope" | "unit" | null>(null);
  useEffect(() => {
    if (focusPracticeNonce > 0) {
      document
        .getElementById("practice-section")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      onFocusHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPracticeNonce]);
  const coursesQuery = useQuery({
    queryKey: ["courses", todayLocal()],
    queryFn: () =>
      api.listCourses({
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
  });
  const allCourseOptions = (coursesQuery.data?.courses ?? []).filter(
    (c) => !c.archived && c.courseRole === "course",
  );
  // 范围弹层只列当前课 + 在学支线 + 生熟本（练习不拥有内容，
  // 不再把 28 门课全列出来选）；详情带入的显式范围课保留一行。
  const courseOptions = allCourseOptions.filter(
    (c) =>
      c.id === coursesQuery.data?.currentCourseId ||
      c.active ||
      (scopeOverride?.kind === "course" && c.id === scopeOverride.courseId),
  );
  const currentCourse = courseOptions.find(
    (c) => c.id === coursesQuery.data?.currentCourseId,
  );
  // 默认范围 = 当前课程；显式切换（本次进入内）或课程详情带入的单元优先。
  // 带入/切换的课程已被删除/归档时回当前课程，不出无解的题。
  const wantedScope: QuizScope =
    scopeOverride ??
    (currentCourse
      ? { kind: "course", courseId: currentCourse.id }
      : { kind: "all" });
  const effectiveScope: QuizScope =
    wantedScope.kind === "course" &&
    coursesQuery.data &&
    !allCourseOptions.some((c) => c.id === wantedScope.courseId)
      ? currentCourse
        ? { kind: "course", courseId: currentCourse.id }
        : { kind: "all" }
      : wantedScope;
  const scopeName =
    effectiveScope.kind === "course"
      ? (allCourseOptions.find((c) => c.id === effectiveScope.courseId)?.name ??
        "课程")
      : effectiveScope.kind === "newbook"
        ? "生词本"
        : effectiveScope.kind === "knownbook"
          ? "熟词本"
          : "全部词库";
  const unitsQuery = useQuery({
    queryKey: ["course-units", effectiveScope.courseId ?? ""],
    queryFn: () =>
      api.listCourseUnits({ courseId: effectiveScope.courseId as string }),
    enabled: effectiveScope.kind === "course" && Boolean(effectiveScope.courseId),
  });
  const units = unitsQuery.data?.units ?? [];
  const unitName =
    effectiveScope.kind === "course" && effectiveScope.unitId
      ? (units.find((u) => u.id === effectiveScope.unitId)?.title ?? "单元")
      : "全部单元";
  const scopePool =
    effectiveScope.kind === "course"
      ? effectiveScope.unitId
        ? units.find((u) => u.id === effectiveScope.unitId)?.total
        : allCourseOptions.find((c) => c.id === effectiveScope.courseId)?.total
      : undefined;
  const scopeValue =
    effectiveScope.kind === "course"
      ? `course:${effectiveScope.courseId}`
      : effectiveScope.kind;
  return (
    <>
      {/* 范围一行：文字按钮点开弹层，不占整行灰框 */}
      <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm text-[var(--dim)]">范围</span>
        <button
          type="button"
          aria-label={`练习范围：${scopeName}，点按切换`}
          aria-haspopup="dialog"
          onClick={() => setSheet("scope")}
          className="flex min-h-11 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 py-2 text-[15px] font-semibold"
        >
          <span className="max-w-[180px] truncate">{scopeName}</span>
          <ChevronDown size={15} className="shrink-0 text-[var(--dim)]" />
        </button>
        {effectiveScope.kind === "course" && (
          <button
            type="button"
            aria-label={`练习单元：${unitName}，点按切换`}
            aria-haspopup="dialog"
            onClick={() => setSheet("unit")}
            className="flex min-h-11 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 py-2 text-[15px] font-semibold"
          >
            <span className="max-w-[180px] truncate">{unitName}</span>
            <ChevronDown size={15} className="shrink-0 text-[var(--dim)]" />
          </button>
        )}
        {home.today.quiz > 0 && (
          <span className="ml-auto text-sm text-[var(--dim)]">
            今日答对 {home.today.quizCorrect}/{home.today.quiz}
          </span>
        )}
      </div>


      <section className="mt-6" aria-label="测验中心">
        <SectionTitle>测验中心</SectionTitle>
        {QUIZ_CHANNELS.map((channel) => (
          <div key={channel.label} className="mb-4 last:mb-0">
            <p className="mb-1.5 text-[13px] font-semibold text-[var(--dim)]">
              {channel.label} · {channel.hint}
            </p>
            <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
              {channel.types.map((type, i) => (
                  <Row
                    key={type}
                    first={i === 0}
                    icon={QUIZ_ICONS[type].icon}
                    iconCls={QUIZ_ICONS[type].cls}
                    title={QUIZ_META[type].title}
                    subtitle={`${QUIZ_META[type].hint} · 最多 ${type === "mixed" ? 15 : 10} 题${scopePool !== undefined ? ` · 范围 ${scopePool.toLocaleString()} 条` : ""}`}
                    ariaLabel={`开始${QUIZ_META[type].title}测验`}
                    onClick={() => onOpenQuiz(type, effectiveScope)}
                  />
                ))}
            </div>
          </div>
        ))}
      </section>

      <section className="mt-7" id="practice-section" aria-label="专项练习">
        <SectionTitle>专项练习</SectionTitle>
        <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
          <Row
            first
            icon={Ear}
            iconCls="bg-[#5e5ce6]"
            title={PRACTICE_META.listen.title}
            badge="听"
            subtitle={`${PRACTICE_META.listen.hint} · ${scopeName}`}
            ariaLabel="开始随身听"
            onClick={() => onOpenPractice("listen", effectiveScope)}
          />
          <Row
            icon={NotebookPen}
            iconCls="bg-[#bf5af2]"
            title={PRACTICE_META.dictation.title}
            badge="拼"
            subtitle={`${PRACTICE_META.dictation.hint} · 屏幕输入/纸笔自检`}
            ariaLabel="开始听写"
            onClick={() => onOpenPractice("dictation", effectiveScope)}
          />
          <Row
            icon={Puzzle}
            iconCls="bg-[#ff9f0a]"
            title={PRACTICE_META.match.title}
            badge="认"
            subtitle={`${PRACTICE_META.match.hint} · 计时计步`}
            ariaLabel="开始对对碰"
            onClick={() => onOpenPractice("match", effectiveScope)}
          />
        </div>
      </section>

      {sheet === "scope" && (
        <OptionSheet
          title="练习范围"
          value={scopeValue}
          options={[
            ...courseOptions.map((c) => ({
              value: `course:${c.id}`,
              label: c.name,
              hint: c.id === currentCourse?.id ? "当前课程" : "在学支线",
            })),
            { value: "newbook", label: "生词本" },
            { value: "knownbook", label: "熟词本" },
          ]}
          onPick={(v) => {
            if (v.startsWith("course:")) {
              onScopeChange({ kind: "course", courseId: v.slice(7) });
            } else {
              onScopeChange({ kind: v as "all" | "newbook" | "knownbook" });
            }
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "unit" && effectiveScope.kind === "course" && (
        <OptionSheet
          title="练习单元"
          value={effectiveScope.unitId ?? ""}
          options={[
            { value: "", label: "全部单元" },
            ...units.map((u) => ({
              value: u.id,
              label: u.title,
              hint: `已学 ${u.learned}/${u.total}`,
            })),
          ]}
          onPick={(v) =>
            onScopeChange({
              kind: "course",
              courseId: effectiveScope.courseId,
              ...(v ? { unitId: v } : {}),
            })
          }
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );
}

/**
 * 知识段（知识=查）：只留真查阅——拼读/构词总表/句法/功能词对照/
 * 连接词逻辑表/易混对照/方法说明，全部 badge「查阅」不排队；
 * 构词法+词根词缀两行合并为「构词与猜词」一行 badge「支线·判分」
 * 直达技能课；短文已移入阅读课，知识段留入口一行。
 * 参考页页脚互链技能课：错题 → 知识锚点 → 技能任务。
 */
export function KnowledgeArea({
  onOpenReference,
}: {
  onOpenReference: (kind: ReferenceKind) => void;
}) {
  // 知识段恰好五表（五表重构）：每表查+练一体，短文在阅读课，
  // 易混是构词法附录，方法说明已删除。
  const rows: {
    kind: ReferenceKind;
    icon: LucideIcon;
    iconCls: string;
    title: string;
    subtitle: string;
  }[] = [
    {
      kind: "phonics", icon: AudioWaveform, iconCls: "bg-[#007aff]",
      title: "拼读法",
      subtitle: "音素→拼写→音节→重音→连读 · 练判型切分",
    },
    {
      kind: "wordform", icon: Network, iconCls: "bg-[#af52de]",
      title: "构词法",
      subtitle: "筛选后 412 标签库 · 拆词五步 · 练猜词阶梯",
    },
    {
      kind: "syntax", icon: ListTree, iconCls: "bg-[#5856d6]",
      title: "造句法",
      subtitle: "30项地图 · 骨架→动词→名词→扩展 · 练长句造句",
    },
    {
      kind: "function", icon: Blocks, iconCls: "bg-[#ff9500]",
      title: "功能词表",
      subtitle: "动词/名词零件 · the/a/of/to 归位 · 练填空整合",
    },
    {
      kind: "connectors", icon: Link2, iconCls: "bg-[#ff6482]",
      title: "连接词表",
      subtitle: "逻辑·语法身份·标点三维 · 练逻辑串段",
    },
  ];
  return (
    <section className="mt-5" aria-label="知识五表">
      <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
        {rows.map((row, i) => (
          <Row
            key={row.kind}
            first={i === 0}
            icon={row.icon}
            iconCls={row.iconCls}
            title={row.title}
            badge="查+练"
            subtitle={row.subtitle}
            ariaLabel={`打开${row.title}，查表与判分练习`}
            onClick={() => onOpenReference(row.kind)}
          />
        ))}
      </div>
    </section>
  );
}

export function DiagnosticEntry({
  home,
  onOpenDiagnostic,
  onOpenAssessment,
}: {
  home: Home;
  onOpenDiagnostic: () => void;
  onOpenAssessment?: () => void;
}) {
  const loop = useQuery({
    queryKey: ["today-loop", todayLocal()],
    queryFn: () => api.getTodayLoop({ localDate: todayLocal() }),
  });
  const diagnosticSubtitle = home.diagnosticInProgress > 0
    ? `上次已答 ${home.diagnosticInProgress} / 180，接着做`
    : home.diagnostic
      ? `上次估识 ${home.diagnostic.estimatedKnown.toLocaleString()} 词（${home.diagnostic.takenLocalDate}）· 建议从 ${home.diagnostic.suggestedStart} 开始，可重测`
      : "180 词测起步层";
  return (
    <section className="mt-7" aria-label="入口诊断">
      <SectionTitle>入口诊断</SectionTitle>
      <div className="overflow-hidden rounded-[16px] bg-[var(--surface)]">
        <Row
          first
          icon={GraduationCap}
          iconCls="bg-[#34c759]"
          title={home.diagnosticInProgress > 0 ? "继续入口诊断" : "入口诊断"}
          subtitle={diagnosticSubtitle}
          ariaLabel={
            home.diagnosticInProgress > 0
              ? `继续入口诊断，已答 ${home.diagnosticInProgress} / 180`
              : "开始入口诊断"
          }
          onClick={onOpenDiagnostic}
        />
        {onOpenAssessment && (
          <Row
            icon={Target}
            iconCls="bg-[#ff9500]"
            title="阶段评估"
            subtitle={
              loop.data?.dueMilestone
                ? `已有效学习 ${loop.data.activeDays} 天 · ${loop.data.dueMilestone} 天评估待做`
                : loop.data?.lastAssessment
                  ? `上次 ${loop.data.lastAssessment.scorePct} 分（${loop.data.lastAssessment.localDate}）· 累计有效 ${loop.data.activeDays} 天`
                  : `30/60/90 有效天触发 · 累计有效 ${loop.data?.activeDays ?? 0} 天`
            }
            ariaLabel="打开阶段评估"
            onClick={onOpenAssessment}
          />
        )}
      </div>
    </section>
  );
}
