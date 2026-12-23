import { useQuery } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import {
PHONEMES,
PHONEME_GROUPS,
displaySymbol,
openPhonemeCard,
} from "./phonemes-data";
import {
NavHeader,
speakSequence,
speechSupported,
stopSpeaking,
usePrimaryAccent,
type Accent,
} from "./shared";

/**
 * 互动音标表（唯一入口在拼读专栏内）：44 音素分组网格，
 * 点格开音素详情卡；英/美口音跟随主攻设置、可临时切换（差异符号
 * 直接显示在格子里，如美式 /ɑː/、/oʊ/）；顶部「跟读一遍」顺序播放
 * 全部例词可暂停续播；格子小字为已学含该音素词数（全局进度算，
 * 轻量不打卡）。
 */
export function PhonemeChart({ onBack, backLabel = "返回拼读法" }: { onBack: () => void; backLabel?: string }) {
  const primaryAccent = usePrimaryAccent();
  const [accent, setAccent] = useState<Accent>(primaryAccent);
  const [playingIndex, setPlayingIndex] = useState<number | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  const stats = useQuery({
    queryKey: ["phoneme-stats", accent],
    queryFn: () => api.getPhonemeStats({ accent }),
  });
  const statBySymbol = new Map(
    (stats.data?.stats ?? []).map((s) => [s.symbol, s]),
  );

  const stopFollow = () => {
    cancelRef.current?.();
    cancelRef.current = null;
    setPlayingIndex(null);
  };

  useEffect(() => {
    window.scrollTo(0, 0);
    return () => {
      cancelRef.current?.();
      stopSpeaking();
    };
  }, []);

  const startFollow = (from: number) => {
    stopFollow();
    setPausedAt(null);
    const parts = PHONEMES.slice(from).map((p) => ({
      text: p.keyword,
      lang: accent,
      rate: 0.82,
      pauseAfterMs: 420,
      label: p.symbol,
    }));
    cancelRef.current = speakSequence(parts, {
      onPart: (index) => setPlayingIndex(from + index),
      onDone: () => {
        cancelRef.current = null;
        setPlayingIndex(null);
        setPausedAt(null);
      },
    });
  };

  const toggleFollow = () => {
    if (playingIndex !== null) {
      const at = playingIndex;
      stopFollow();
      setPausedAt(at);
    } else {
      startFollow(pausedAt ?? 0);
    }
  };

  const switchAccent = (next: Accent) => {
    if (next === accent) return;
    stopFollow();
    setPausedAt(null);
    setAccent(next);
  };

  return (
    <div className="px-4 pb-28 sm:px-6 md:pb-12 lg:px-8">
      <NavHeader title="互动音标表" backLabel={backLabel} onBack={onBack} />
      <div className="mx-auto w-full max-w-[760px]">
        <h1 className="large-title pt-3">互动音标表</h1>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          44 12 单元音 · 8 双元音 · 24 辅音
        </p>

        <div className="mt-4 flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleFollow}
            aria-label={
              playingIndex !== null
                ? "暂停跟读"
                : pausedAt !== null
                  ? `继续跟读，从 /${PHONEMES[pausedAt]?.symbol ?? ""}/ 开始`
                  : "跟读一遍：顺序播放全部 44 个音素例词"
            }
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--on-accent)]"
          >
            {playingIndex !== null ? (
              <>
                <Pause size={17} fill="currentColor" />
                暂停（{playingIndex + 1}/44 · /{PHONEMES[playingIndex]?.symbol}/）
              </>
            ) : (
              <>
                <Play size={17} fill="currentColor" />
                {pausedAt !== null
                  ? `继续跟读（从 /${PHONEMES[pausedAt]?.symbol}/）`
                  : "跟读一遍（44 个例词）"}
              </>
            )}
          </button>
          <div
            className="grid shrink-0 grid-cols-2 gap-[2px] rounded-[10px] bg-[var(--fill)] p-[2px]"
            role="group"
            aria-label="音标表口音切换"
          >
            {(
              [
                ["en-GB", "英音"],
                ["en-US", "美音"],
              ] as [Accent, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={accent === value}
                aria-label={`${label}${value === primaryAccent ? "（主攻口音）" : "（临时切换）"}`}
                onClick={() => switchAccent(value)}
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
        {!speechSupported() && (
          <p className="mt-1.5 text-xs text-[var(--dim)]">不支持语音合成，跟读只高亮</p>
        )}

        {PHONEME_GROUPS.map(({ group, hint }) => {
          const items = PHONEMES.filter((p) => p.group === group);
          return (
            <section key={group} className="mt-6" aria-label={`${group}音标`}>
              <p className="text-[17px] font-semibold">
                {group}
                <span className="ml-2 text-[13px] font-normal text-[var(--dim)]">
                  {hint}
                </span>
              </p>
              <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {items.map((info) => {
                  const index = PHONEMES.indexOf(info);
                  const stat = statBySymbol.get(info.symbol);
                  const active = playingIndex === index;
                  const shown = displaySymbol(info, accent);
                  return (
                    <button
                      key={info.symbol}
                      type="button"
                      onClick={() => openPhonemeCard(info.symbol, undefined, accent)}
                      aria-label={`音素 /${shown}/，例词 ${info.keyword}${stat ? `，已学含此音 ${stat.learned} 词，共 ${stat.total} 词` : ""}，打开详情卡`}
                      aria-current={active ? "true" : undefined}
                      className={`flex min-h-[72px] flex-col items-center justify-center rounded-[14px] px-1 py-2 ${
                        active
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "bg-[var(--surface)]"
                      }`}
                    >
                      <span className="ipa text-[19px] font-bold leading-tight">
                        /{shown}/
                      </span>
                      <span
                        className={`headword text-[13px] leading-tight ${
                          active ? "opacity-90" : "text-[var(--dim)]"
                        }`}
                      >
                        {info.keyword}
                      </span>
                      <span
                        className={`mt-0.5 text-[12px] leading-tight tabular-nums ${
                          active ? "opacity-85" : "text-[var(--tertiary)]"
                        }`}
                      >
                        {stats.isPending
                          ? "…"
                          : stat
                            ? `已学 ${stat.learned}`
                            : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}

        <p className="mt-6 text-xs text-[var(--dim)]">
          清浊配对 8 组，详情卡里互切
        </p>
      </div>
    </div>
  );
}
