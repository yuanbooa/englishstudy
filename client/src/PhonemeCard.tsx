import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Play, Volume2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import {
PHONEME_BY_SYMBOL,
displaySymbol,
type PhonemeInfo,
} from "./phonemes-data";
import {
speakPhoneme,
speakQueue,
stopSpeaking,
usePhonemeAudioPack,
usePrimaryAccent,
type Accent
} from "./shared";

/**
 * 音素详情卡（底部弹层，一屏看完）：五步学步字母块、词库详情拼读区、
 * 拼读专栏、互动音标表共用同一组件。App 顶层渲染，底层学习步/详情
 * 不卸载——下滑、点外或点关闭即回原处，不丢步。口型舌位示意为原创
 * SVG，按音素的舌位点/唇形参数生成（双元音带滑动箭头）。
 */

function MouthDiagram({ info }: { info: PhonemeInfo }) {
  const { x, y, x2, y2, lips, place } = info.art;
  // 坐标系：左唇右咽、上腭下舌。舌体曲线经舌位点 (x,y)。
  const tongue = `M24 66 C ${Math.max(26, x - 14)} ${y + 10}, ${x - 4} ${y + 2}, ${x} ${y} C ${x + 8} ${y + 6}, 64 62, 74 68 L74 74 L24 74 Z`;
  return (
    <svg
      viewBox="0 0 100 88"
      className="h-[104px] w-[118px] shrink-0"
      role="img"
      aria-label={`口型舌位示意：${place}，${info.voicing === "浊" ? "声带振动" : info.voicing === "清" ? "声带不振动" : "元音"}`}
    >
      {/* 侧面轮廓：额—鼻—唇—颏 */}
      <path
        d="M40 4 C24 6 16 16 17 28 L11 38 L17 41 L15 46 L18 50 C17 58 22 65 31 69 L35 82"
        fill="none"
        stroke="var(--tertiary)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* 硬腭—软腭 */}
      <path
        d="M20 45 C34 34 54 32 72 40"
        fill="none"
        stroke="var(--dim)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* 咽壁 */}
      <path
        d="M78 38 L78 74"
        fill="none"
        stroke="var(--border)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* 鼻腔提示（鼻音气流改道） */}
      {info.group === "鼻音" && (
        <path
          d="M24 36 C40 26 58 26 74 32"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.4"
          strokeDasharray="3 3"
          strokeLinecap="round"
        />
      )}
      {/* 舌体 */}
      <path d={tongue} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.4" />
      {/* 双元音滑动 */}
      {x2 !== undefined && y2 !== undefined && (
        <>
          <line
            x1={x}
            y1={y}
            x2={x2}
            y2={y2}
            stroke="var(--accent)"
            strokeWidth="1.6"
            strokeDasharray="3 2.5"
            strokeLinecap="round"
          />
          <circle cx={x2} cy={y2} r="3" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
        </>
      )}
      <circle cx={x} cy={y} r="3.2" fill="var(--accent)" />
      {/* 唇形 */}
      {lips === "round" && (
        <circle cx="15" cy="47" r="4.2" fill="none" stroke="var(--text)" strokeWidth="1.8" />
      )}
      {lips === "closed" && (
        <line x1="12" y1="47" x2="20" y2="47" stroke="var(--text)" strokeWidth="3" strokeLinecap="round" />
      )}
      {lips === "spread" && (
        <line x1="11" y1="47" x2="21" y2="47" stroke="var(--text)" strokeWidth="1.8" strokeLinecap="round" />
      )}
      {lips === "open" && (
        <ellipse cx="16" cy="48" rx="3.4" ry="6" fill="none" stroke="var(--text)" strokeWidth="1.8" />
      )}
      {lips === "teeth" && (
        <>
          <rect x="13" y="42" width="5" height="5" fill="none" stroke="var(--text)" strokeWidth="1.5" />
          <path d="M13 52 C16 50 19 50 21 52" fill="none" stroke="var(--text)" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {lips === "neutral" && (
        <path d="M13 45 L19 47 L13 50" fill="none" stroke="var(--text)" strokeWidth="1.8" strokeLinecap="round" />
      )}
      {/* 声带：浊音喉部震动线 */}
      {info.voicing === "浊" && (
        <path
          d="M82 54 l3 3 l-3 3 l3 3"
          fill="none"
          stroke="var(--amber-fill)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      )}
      <text x="50" y="86" textAnchor="middle" fontSize="7.5" fill="var(--dim)">
        {place}
        {info.voicing === "浊" ? " · 声带振动" : info.voicing === "清" ? " · 声带不振动" : ""}
      </text>
    </svg>
  );
}

const POSITION_LABELS = {
  initial: "词首",
  medial: "词中",
  final: "词尾",
} as const;

function emptyPositionNote(
  symbol: string,
  position: "initial" | "medial" | "final",
  accent: Accent,
): string {
  if (symbol === "ŋ" && position === "initial") return "英语词首无 /ŋ/";
  if (symbol === "r" && position === "final" && accent === "en-GB")
    return "英式词尾 r 不发音";
  if (symbol === "h" && position === "final") return "词尾无 /h/";
  if (symbol === "ʒ" && position === "initial") return "词首极少";
  if ((symbol === "w" || symbol === "j") && position === "final")
    return "滑音不在词尾";
  return "暂无例词";
}

export function PhonemeCard({
  symbol,
  also,
  initialAccent,
  onClose,
  onOpenWord,
  onOpenLesson,
}: {
  symbol: string;
  also: string[];
  /** 音标表临时口音下点格时跟随该口音；其余入口跟随主攻。 */
  initialAccent?: Accent;
  onClose: () => void;
  onOpenWord: (id: number) => void;
  onOpenLesson: (moduleId: string) => void;
}) {
  const primaryAccent = usePrimaryAccent();
  const phonemePack = usePhonemeAudioPack();
  const [current, setCurrent] = useState(symbol);
  const [accent, setAccent] = useState<Accent>(initialAccent ?? primaryAccent);
  const [grapheme, setGrapheme] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const info = PHONEME_BY_SYMBOL.get(current) ?? PHONEME_BY_SYMBOL.get(symbol);
  const examples = useQuery({
    queryKey: ["phoneme-examples", current, accent, grapheme ?? ""],
    queryFn: () =>
      api.getPhonemeExamples({
        symbol: current,
        accent,
        ...(grapheme ? { grapheme } : {}),
      }),
  });

  const close = useCallback(() => {
    setClosing((prev) => {
      if (prev) return prev;
      closeTimer.current = setTimeout(onClose, 260);
      return true;
    });
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (closeTimer.current) clearTimeout(closeTimer.current);
      stopSpeaking();
    };
  }, [close]);

  if (!info) return null;
  const shown = displaySymbol(info, accent);
  const contrast = PHONEME_BY_SYMBOL.get(info.contrastSymbol);
  const switchTo = (next: string) => {
    setCurrent(next);
    setGrapheme(null);
  };
  // 第一层音标母带：有静态录音包先播单音素录音；无包时降级为例词
  // 慢读+正常速示范，绝不用 TTS 强行合成单音标。
  const playKeyword = () => {
    speakPhoneme(shown, accent, () =>
      speakQueue(
        [
          { text: info.keyword, rate: 0.62 },
          { text: info.keyword, rate: 0.9 },
        ],
        accent,
      ),
    );
  };

  return (
    <div
      className="fixed inset-0 z-40 md:flex md:items-center md:justify-center md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`音素 /${shown}/ 详情`}
    >
      <button
        type="button"
        aria-label="关闭音素卡"
        onClick={close}
        className={`absolute inset-0 h-full w-full bg-black/40 ${
          closing ? "backdrop-exit" : "backdrop-enter"
        }`}
      />
      <div
        className={`absolute inset-x-0 bottom-0 mx-auto flex max-h-[92dvh] w-full flex-col rounded-t-[20px] bg-[var(--sheet-bg)] shadow-[0_-8px_40px_rgba(0,0,0,0.18)] sm:max-w-[640px] md:relative md:inset-auto md:max-h-[88dvh] md:max-w-[560px] md:rounded-[24px] md:shadow-[0_24px_64px_rgba(0,0,0,0.28)] ${
          closing ? "sheet-exit" : "sheet-enter"
        }`}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <div
          className="shrink-0 touch-none select-none"
          onPointerDown={(e) => {
            if (window.innerWidth >= 840) return;
            dragStart.current = e.clientY;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (dragStart.current === null) return;
            setDragY(Math.max(0, e.clientY - dragStart.current));
          }}
          onPointerUp={() => {
            const dy = dragY;
            dragStart.current = null;
            if (dy > 90) close();
            else setDragY(0);
          }}
          onPointerCancel={() => {
            dragStart.current = null;
            setDragY(0);
          }}
        >
          <div className="flex justify-center pb-1 pt-2 md:hidden" aria-hidden="true">
            <span className="h-[5px] w-9 rounded-full bg-[var(--grabber)]" />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-safe">
          <div className="pb-5">
            {/* 头部：大符号 + 分类 + 播放 + 口音切换 */}
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2.5">
                  <span className="ipa text-[44px] font-bold leading-none">
                    /{shown}/
                  </span>
                  <span className="text-sm font-medium text-[var(--dim)]">
                    {info.category} · {info.group}
                    {info.voicing !== "—" ? ` · ${info.voicing}音` : ""}
                    {accent === "en-US" && info.usSymbol
                      ? ` · 英式 /${info.symbol}/`
                      : ""}
                  </span>
                </p>
                <p className="mt-1.5 text-[15px]">
                  <span className="headword font-semibold">{info.keyword}</span>
                  <span className="text-[var(--dim)]"> {info.keywordZh}</span>
                  {info.pair && (
                    <button
                      type="button"
                      onClick={() => switchTo(info.pair as string)}
                      aria-label={`清浊配对音 /${info.pair}/，打开它的详情卡`}
                      className="ml-2 inline-flex min-h-9 items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-[13px] font-medium text-[var(--accent)]"
                    >
                      配对 /{info.pair}/ ›
                    </button>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="关闭音素卡，返回原处"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--dim)]"
              >
                <X size={18} />
              </button>
            </div>

            {also.length > 0 && (
              <div
                className="mt-2 flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="这个字母块读两个音"
              >
                <span className="text-[13px] text-[var(--dim)]">这个字母块读两个音：</span>
                {[symbol, ...also].map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={current === s}
                    aria-label={`查看音素 /${s}/`}
                    onClick={() => switchTo(s)}
                    className={`ipa min-h-9 rounded-full px-3 py-1.5 text-sm font-semibold ${
                      current === s
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "bg-[var(--fill)] text-[var(--accent)]"
                    }`}
                  >
                    /{s}/
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3 flex items-center gap-2.5">
              <button
                type="button"
                onClick={playKeyword}
                aria-label={
                  phonemePack
                    ? `播放音素 /${shown}/ 标准录音（${accent === "en-GB" ? "英音" : "美音"}）`
                    : `朗读例词 ${info.keyword}（慢速加正常速，${accent === "en-GB" ? "英音" : "美音"}）`
                }
                className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--on-accent)]"
              >
                <Play size={17} fill="currentColor" />
                {phonemePack ? `听 /${shown}/` : `听 ${info.keyword}`}
              </button>
              <div
                className="grid shrink-0 grid-cols-2 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
                role="group"
                aria-label="音素卡口音切换"
              >
                {(
                  [
                    ["en-GB", "英"],
                    ["en-US", "美"],
                  ] as [Accent, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={accent === value}
                    aria-label={`${label}音${value === primaryAccent ? "（主攻）" : ""}`}
                    onClick={() => setAccent(value)}
                    className={`min-h-11 rounded-[8px] px-3.5 py-2 text-[15px] ${
                      accent === value
                        ? "bg-[var(--segmented-selected)] font-semibold shadow-[0_3px_8px_rgba(0,0,0,0.12)]"
                        : "text-[var(--dim)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-1.5 text-xs text-[var(--dim)]">
              TTS 读例词定位，无真人录音
            </p>

            {/* 要领 + 示意图 + 巧记 */}
            <div className="mt-3 flex gap-3 rounded-[16px] bg-[var(--sheet-card)] p-3.5">
              <MouthDiagram info={info} />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-relaxed">
                  <span className="font-semibold">要领 · </span>
                  {info.tip}
                </p>
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--dim)]">
                  <span className="font-semibold text-[var(--accent)]">巧记 · </span>
                  {info.memory}
                </p>
              </div>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">
              <span className="font-semibold text-[var(--text)]">英美差异 · </span>
              {info.accentNote}
            </p>

            {/* 常见拼写 chips：点选只看该拼写的例词 */}
            <div className="mt-4">
              <p className="text-sm font-semibold">
                常见拼写
                <span className="ml-1.5 text-xs font-normal text-[var(--dim)]">
                  点拼写只看它的例词，再点取消
                </span>
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="常见拼写组合">
                {info.graphemes.map(({ g, ex }) => {
                  const selected = grapheme === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={selected}
                      aria-label={
                        selected
                          ? `取消拼写 ${g} 筛选`
                          : `只看拼写 ${g} 的例词，如 ${ex}`
                      }
                      onClick={() => setGrapheme(selected ? null : g)}
                      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-sm ${
                        selected
                          ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                          : "bg-[var(--sheet-card)]"
                      }`}
                    >
                      <span className="headword font-bold">{g}</span>
                      <span className={selected ? "opacity-85" : "text-[var(--dim)]"}>
                        {ex}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 举一反三：词首/词中/词尾 */}
            <div className="mt-4">
              <p className="text-sm font-semibold">
                举一反三
                {examples.data && (
                  <span className="ml-1.5 text-xs font-normal text-[var(--dim)]">
                    词库含此音 {examples.data.total.toLocaleString()} 词 · 已学{" "}
                    {examples.data.learned.toLocaleString()} · 点例词看详情
                  </span>
                )}
              </p>
              {examples.isPending ? (
                <p className="mt-2 text-sm text-[var(--dim)]">正在找例词…</p>
              ) : examples.error ? (
                <p className="mt-2 text-sm text-[var(--danger)]">
                  例词读取失败：{examples.error.message}
                  <button
                    type="button"
                    onClick={() => examples.refetch()}
                    className="ml-2 min-h-11 font-semibold underline underline-offset-4"
                  >
                    重试
                  </button>
                </p>
              ) : (
                <div className="mt-2 space-y-2">
                  {examples.data.groups.map((group) => (
                    <div key={group.position} className="flex items-start gap-2">
                      <span className="w-9 shrink-0 pt-2.5 text-[13px] font-semibold text-[var(--dim)]">
                        {POSITION_LABELS[group.position]}
                      </span>
                      {group.items.length === 0 ? (
                        <span className="pt-2.5 text-sm text-[var(--tertiary)]">
                          {grapheme
                            ? "该拼写在此位置暂无例词"
                            : emptyPositionNote(current, group.position, accent)}
                        </span>
                      ) : (
                        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                          {group.items.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => onOpenWord(item.id)}
                              aria-label={`查看单词 ${item.word} 详情，${item.meaningsZh}${item.familiarity === "new" ? "，生词本" : item.familiarity === "known" ? "，熟词本" : item.learned ? "，已学" : ""}`}
                              className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-[12px] bg-[var(--sheet-card)] px-2.5 py-1.5 text-left"
                            >
                              <span
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  item.familiarity === "new"
                                    ? "bg-[var(--amber-fill)]"
                                    : item.familiarity === "known"
                                      ? "bg-[var(--green-fill)]"
                                      : item.learned
                                        ? "bg-[var(--accent)]"
                                        : "bg-[var(--fill-strong)]"
                                }`}
                              />
                              <span className="headword font-semibold">{item.word}</span>
                              <span className="max-w-[104px] truncate text-[13px] text-[var(--dim)]">
                                {item.meaningsZh}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 易错对比 + 专栏互链 */}
            <div className="mt-4 space-y-2">
              {contrast && (
                <button
                  type="button"
                  onClick={() => switchTo(info.contrastSymbol)}
                  aria-label={`易错对比 /${shown}/ 与 /${displaySymbol(contrast, accent)}/，打开 /${displaySymbol(contrast, accent)}/ 详情卡`}
                  className="flex min-h-12 w-full items-center gap-2 rounded-[14px] bg-[var(--amber-soft)] px-3.5 py-2.5 text-left"
                >
                  <span className="min-w-0 flex-1 text-sm leading-relaxed">
                    <span className="font-semibold text-[var(--amber)]">
                      易错 /{shown}/ vs /{displaySymbol(contrast, accent)}/ ·{" "}
                    </span>
                    {info.contrastNote}
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-[var(--amber)]" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenLesson(`phonics-${info.lesson}`)}
                aria-label={`打开拼读专栏第 ${info.lesson} 条`}
                className="flex min-h-12 w-full items-center gap-2 rounded-[14px] bg-[var(--sheet-card)] px-3.5 py-2.5 text-left text-sm font-medium text-[var(--accent)]"
              >
                <Volume2 size={16} aria-hidden="true" />
                <span className="flex-1">
                  拼读专栏第 {info.lesson} 条 · 相关规则与例词
                </span>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
