import { ChevronRight, Play } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { type ApiResponse, api } from "./api";
import { openPhonemeCard } from "./phonemes-data";
import {
PronunciationRow,
speak,
speakQueue,
stopSpeaking,
usePhonicsEnabled,
usePrimaryAccent,
type Accent,
} from "./shared";

/**
 * 自然拼读 layer, rendered from precomputed static records (offline batch
 * over the whole library; the client does no phonics computation).
 *
 * One layer of phonics information per screen, nothing repeated:
 *  - the headword itself is the syllable split — syllables alternate
 *    slate / steel-blue with dot separators, primary stress is bold with
 *    a thick blue underline (secondary a thin pale one), and each
 *    syllable's core vowel / letter combination is accent-blue;
 *  - multi-syllable words carry their IPA fragment directly under each
 *    syllable; single-syllable words show no fragment (the 英/美 row
 *    below already gives the whole IPA);
 *  - letter tiles are a second layer behind a quiet 「字母块 ›」 toggle,
 *    collapsed by default. No panel, no title row, no explanation text,
 *    no on-card switch (that lives in 「我的」 settings).
 * Irregular spellings are not force-split: whole word + a small
 * 「特例词 · 按整音记」badge, no tiles.
 */

type WordPhonics = ApiResponse<typeof api, "getWord">["word"]["phonics"];
type ChunkPhonics = ApiResponse<typeof api, "getChunk">["chunk"]["phonics"];
type PhonicsRecord = WordPhonics["uk"];
type Syllable = PhonicsRecord["syllables"][number];

function recordForAccent(
  phonics: WordPhonics,
  accent: Accent,
): PhonicsRecord {
  const primary = accent === "en-GB" ? phonics.uk : phonics.us;
  const other = accent === "en-GB" ? phonics.us : phonics.uk;
  return primary.syllables.length > 0 ? primary : other;
}

function stressMark(stress: number): string {
  return stress === 1 ? "ˈ" : stress === 2 ? "ˌ" : "";
}

function SyllableLetters({
  syllable,
  index,
}: {
  syllable: Syllable;
  index: number;
}) {
  const base =
    index % 2 === 0 ? "text-[var(--syl-a)]" : "text-[var(--syl-b)]";
  return (
    <>
      {[...syllable.text].map((ch, i) => {
        const kind = syllable.kinds[i];
        const isCore = i >= syllable.coreStart && i < syllable.coreEnd;
        const cls =
          kind === "s" || kind === "x"
            ? "text-[var(--tertiary)]"
            : isCore
              ? "font-bold text-[var(--phonics-core)]"
              : base;
        return (
          <span key={i} className={cls}>
            {ch}
          </span>
        );
      })}
    </>
  );
}

/**
 * Syllable columns: spelling on top, its IPA fragment directly below —
 * but only for multi-syllable words, where the fragment adds alignment
 * information. A single syllable's fragment would just repeat the IPA
 * in the pronunciation row. Font size is inherited (em-based), so the
 * same component serves the headword and the chunk phrase.
 */
function SyllableColumns({
  record,
  active,
  onPick,
  label,
}: {
  record: PhonicsRecord;
  active: number | null;
  onPick?: (syllable: number) => void;
  label: string;
}) {
  const multi = record.syllables.length > 1;
  return (
    <span
      className="inline-flex flex-wrap items-start gap-x-[0.14em] gap-y-1"
      role="group"
      aria-label={label}
    >
      {record.syllables.map((syl, i) => {
        const spelling = (
          <span
            className={`leading-[1.12] ${
              syl.stress === 1 && multi
                ? "font-bold underline decoration-[var(--phonics-core)] decoration-[0.09em] underline-offset-[0.16em]"
                : syl.stress === 2 && multi
                  ? "underline decoration-[var(--stress-2)] decoration-[0.045em] underline-offset-[0.16em]"
                  : ""
            }`}
          >
            <SyllableLetters syllable={syl} index={i} />
          </span>
        );
        const columnCls = `flex min-h-0 flex-col items-center rounded-[0.18em] px-[0.05em] ${
          active === i ? "bg-[var(--accent-soft)]" : ""
        }`;
        const column = (
          <>
            {spelling}
            {multi && (
              <span
                aria-hidden="true"
                className={`ipa mt-[0.22em] text-[0.4em] leading-none ${
                  syl.stress === 1
                    ? "font-semibold text-[var(--phonics-core)]"
                    : "text-[var(--dim)]"
                }`}
              >
                {stressMark(syl.stress)}
                {syl.phonemes.join("")}
              </span>
            )}
          </>
        );
        return (
          <span key={i} className="inline-flex items-start">
            {i > 0 && (
              <span
                aria-hidden="true"
                className="mx-[0.05em] mt-[0.3em] text-[0.55em] font-normal leading-none text-[var(--tertiary)]"
              >
                ·
              </span>
            )}
            {onPick ? (
              <button
                type="button"
                aria-label={`朗读音节 ${syl.text} /${syl.phonemes.join("")}/`}
                aria-pressed={active === i}
                onClick={() => onPick(i)}
                className={`${columnCls} cursor-pointer`}
              >
                {column}
              </button>
            ) : (
              <span className={columnCls}>{column}</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

const SYLLABLE_TYPE_LABELS: Record<string, string> = {
  closed: "闭音节",
  open: "开音节",
  vce: "VCe音节",
  vowelTeam: "元音组合音节",
  rControlled: "R控制音节",
  consonantLe: "辅音+le音节",
  weak: "弱读音节",
  syllabic: "成音节辅音",
  exception: "例外音节",
  other: "其他音节",
};

/**
 * Rule-attribution labels for the expanded tile layer: which core
 * phonics rule each letter block hits, so a misreading can be traced
 * to its rule. Only shown expanded; the main card stays term-free.
 */
const RULE_LABELS: Record<string, string> = {
  magicE: "魔术e",
  exception: "例外",
  rControlled: "R控制",
  weakEr: "弱读er/or",
  silent: "静音字母",
  ghSilent: "gh不发音",
  ghF: "gh读/f/",
  ghG: "gh读/g/",
  chK: "ch读/k/",
  chSh: "ch读/ʃ/",
  softC: "软c",
  softG: "软g",
  cSh: "c读/ʃ/",
  gZh: "g读/ʒ/",
  double: "双写辅音",
  vowelTeam: "元音组合",
  eaMulti: "ea多读",
  ooMulti: "oo多读",
  ouMulti: "ou多读",
  owMulti: "ow多读",
  schwa: "弱读/ə/",
  yodDrop: "/j/脱落",
  yodKeep: "保留/j/",
  nk: "n读/ŋ/",
  ed: "-ed词尾",
  es: "-es词尾",
  tion: "-tion",
  sion: "-sion",
  ture: "-ture",
  cian: "-cian",
  tian: "-tian",
  cial: "-cial",
  tial: "-tial",
  cious: "-cious",
  tious: "-tious",
  sure: "-sure",
  igh: "igh组合",
  qu: "qu组合",
};

function ruleLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  if (RULE_LABELS[code]) return RULE_LABELS[code];
  // Digraph codes (sh/ch/th/ph/wh/ck/tch/dge/ng) label themselves.
  return `${code}组合`;
}

/** Rule code -> 拼读专栏 lesson (1-based), for the rule chips' jump link. */
const RULE_LESSON: Record<string, number> = {
  magicE: 5, exception: 5, yodDrop: 5, yodKeep: 5,
  vowelTeam: 6, eaMulti: 6, ooMulti: 6, ouMulti: 6, owMulti: 6, igh: 6,
  rControlled: 7, weakEr: 7, schwa: 7,
  silent: 8, ghSilent: 8, ghF: 8, ghG: 8, chK: 8, chSh: 8,
  softC: 8, softG: 8, cSh: 8, gZh: 8, nk: 8,
  double: 10,
  ed: 12, es: 12, tion: 12, sion: 12, ture: 12, cian: 12, tian: 12,
  cial: 12, tial: 12, cious: 12, tious: 12, sure: 12,
  qu: 4, sh: 4, ch: 4, th: 4, ph: 4, wh: 4, ng: 4, ck: 8, tch: 8, dge: 8,
};

function openPhonicsLesson(code: string) {
  const lesson = RULE_LESSON[code];
  if (!lesson) return;
  window.dispatchEvent(
    new CustomEvent("open-module-lesson", { detail: `phonics-${lesson}` }),
  );
}

function openPhonicsLessonByNumber(lesson: number) {
  window.dispatchEvent(
    new CustomEvent("open-module-lesson", { detail: `phonics-${lesson}` }),
  );
}

/** Syllable type -> 拼读专栏 lesson: 六型总表在第 9 课，弱读/例外各回本课。 */
const TYPE_LESSON: Record<string, number> = {
  closed: 9, open: 9, vce: 9, vowelTeam: 9, rControlled: 9,
  consonantLe: 9, weak: 7, syllabic: 10, exception: 5, other: 9,
};

function IrregularBadge({ record }: { record: PhonicsRecord }) {
  const isAbbreviation =
    record.syllables.length === 0 ||
    record.syllables.every((syl) => syl.text.replace(/[^A-Za-z]/g, "") === "");
  return (
    <button
      type="button"
      onClick={() => openPhonicsLessonByNumber(13)}
      aria-label={`${isAbbreviation ? "缩略词" : "特例词"}按整音记，打开拼读专栏第13课`}
      className="inline-flex min-h-11 items-center rounded-full bg-[var(--amber-soft)] px-2.5 py-0.5 align-middle text-xs font-semibold text-[var(--amber)]"
    >
      {isAbbreviation ? "缩略词 · 按整音记" : "特例词 · 按整音记"} ›
    </button>
  );
}

/**
 * Quiet utility row under the pronunciation row: 「字母块 ›」toggle on
 * the left, small tinted 「拼读」capsule on the right. Expanded tiles
 * are white cells with hairline borders — no panel wrapping them.
 */
function PhonicsTools({
  word,
  record,
  accent,
  active,
  setActive,
}: {
  word: string;
  record: PhonicsRecord;
  accent: Accent;
  active: number | null;
  setActive: (next: number | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const hasTiles = !record.irregular && (record.units?.length ?? 0) > 0;

  useEffect(() => () => stopSpeaking(), [word]);

  const speakSyllable = (si: number) => {
    setActive(si);
    const text = record.syllables[si]?.text.replace(/[^A-Za-z]/g, "");
    speak(text || word.replace(/-/g, " "), accent, 0.68);
  };

  const playBlend = () => {
    const sequence: { text: string; rate: number; onStart: () => void }[] = [];
    record.syllables.forEach((s, si) => {
      const text = s.text.replace(/[^A-Za-z]/g, "");
      if (text) {
        sequence.push({ text, rate: 0.68, onStart: () => setActive(si) });
      }
    });
    sequence.push({
      text: word.replace(/-/g, " "),
      rate: 0.85,
      onStart: () => setActive(null),
    });
    setPlaying(true);
    speakQueue(sequence, accent, () => setPlaying(false));
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        {hasTiles ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? "收起字母块对照" : "展开字母块对照"}
            onClick={() => setExpanded((v) => !v)}
            className="-ml-1 inline-flex min-h-11 items-center gap-0.5 px-1 text-sm font-medium text-[var(--accent)]"
          >
            字母块
            <ChevronRight
              size={15}
              className={`transition-transform ${expanded ? "rotate-90" : ""}`}
            />
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          aria-label={`逐音节拼读 ${word}`}
          disabled={playing}
          onClick={playBlend}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
        >
          <Play size={13} fill="currentColor" /> 拼读
        </button>
      </div>

      {expanded && hasTiles && (
        <div
          className="flex flex-wrap gap-x-4 gap-y-2 pb-1 pt-1"
          role="group"
          aria-label={`${word} 字母块与音素对照`}
        >
          <p className="w-full text-xs text-[var(--dim)]">点字母块看音素详情卡（要领 · 口型 · 举一反三）</p>
          {record.syllables.map((syl, si) => {
            const units =
              record.units?.filter((u) => u.syllable === si) ?? [];
            if (units.length === 0) return null;
            const isActive = active === si;
            return (
              <div key={si} className="flex flex-col gap-1">
                <p className="flex items-center text-xs text-[var(--dim)]">
                  <span className="headword font-semibold text-[var(--text)]">
                    {syl.text}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      openPhonicsLessonByNumber(TYPE_LESSON[syl.type] ?? 9)
                    }
                    aria-label={`${SYLLABLE_TYPE_LABELS[syl.type] ?? "其他音节"}，打开拼读专栏第${TYPE_LESSON[syl.type] ?? 9}课`}
                    className="inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)]"
                  >
                    · {SYLLABLE_TYPE_LABELS[syl.type] ?? "其他音节"} ›
                  </button>
                </p>
                <div className="flex gap-1">
                {units.map((unit, ui) => (
                  <button
                    key={ui}
                    type="button"
                    aria-label={
                      (unit.kind === "silent"
                        ? `字母 ${unit.grapheme} 不发音，听音节 ${syl.text}`
                        : `字母块 ${unit.grapheme} 读 /${unit.phonemes.join("")}/，打开音素详情卡`) +
                      (ruleLabel(unit.rule) ? `，规则：${ruleLabel(unit.rule)}` : "")
                    }
                    aria-pressed={isActive}
                    onClick={() => {
                      setActive(si);
                      if (unit.kind === "silent" || unit.phonemes.length === 0) {
                        speakSyllable(si);
                      } else {
                        openPhonemeCard(
                          unit.phonemes[0] as string,
                          unit.phonemes.slice(1),
                        );
                      }
                    }}
                    className={`flex min-h-[52px] min-w-[44px] flex-col items-center justify-center rounded-[10px] border px-2 py-1.5 ${
                      unit.kind === "silent"
                        ? "border-dashed border-[var(--border)] bg-transparent"
                        : unit.kind === "vowel"
                          ? "border-transparent bg-[var(--accent-soft)]"
                          : "border-[var(--border)] bg-[var(--surface)]"
                    } ${isActive ? "shadow-[inset_0_0_0_2px_var(--accent)]" : ""}`}
                  >
                    <span
                      className={`headword text-[17px] font-bold leading-tight ${
                        unit.kind === "silent"
                          ? "text-[var(--tertiary)]"
                          : unit.kind === "vowel"
                            ? "text-[var(--phonics-core)]"
                            : "text-[var(--text)]"
                      }`}
                    >
                      {unit.grapheme}
                    </span>
                    <span
                      className={`ipa text-[13px] leading-tight ${
                        unit.kind === "silent"
                          ? "text-[var(--tertiary)]"
                          : "text-[var(--dim)]"
                      }`}
                    >
                      {unit.kind === "silent"
                        ? "不发音"
                        : unit.phonemes.join("")}
                    </span>
                    {ruleLabel(unit.rule) && (
                      <span
                        className={`mt-0.5 whitespace-nowrap text-[11px] font-medium leading-tight ${
                          unit.rule === "exception"
                            ? "text-[var(--amber)]"
                            : "text-[var(--tertiary)]"
                        }`}
                      >
                        {ruleLabel(unit.rule)}
                      </span>
                    )}
                  </button>
                ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {expanded && hasTiles && (
        <div className="flex flex-wrap gap-1.5 pb-1" aria-label="规则归因，点按打开拼读专栏对应课">
          {[...new Map(
            (record.units ?? [])
              .filter((u) => u.rule && RULE_LESSON[u.rule])
              .map((u) => [u.rule as string, ruleLabel(u.rule)]),
          ).entries()].map(([code, label]) => (
            <button
              key={code}
              type="button"
              onClick={() => openPhonicsLesson(code)}
              aria-label={`规则${label}，打开拼读专栏第${RULE_LESSON[code]}课`}
              className="min-h-11 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-semibold text-[var(--accent)]"
            >
              {label} · 拼读第 {RULE_LESSON[code]} 课 ›
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 另一读法 line for conversion words whose alt pronunciation shifts stress. */
function AltPronunciation({ record }: { record: PhonicsRecord }) {
  const alt = record.alt;
  if (!alt || alt.irregular || alt.syllables.length === 0) return null;
  const stressAt = (r: PhonicsRecord) =>
    r.syllables.findIndex((s) => s.stress === 1);
  if (stressAt(alt) === stressAt(record)) return null;
  const split = alt.syllables
    .map((s) => stressMark(s.stress) + s.text)
    .join("·");
  const ipa = alt.syllables
    .map((s) => stressMark(s.stress) + s.phonemes.join(""))
    .join("");
  return (
    <p className="mt-1 text-sm text-[var(--dim)]">
      另一读法{" "}
      <span className="headword font-semibold text-[var(--text)]">{split}</span>{" "}
      <span className="ipa">/{ipa}/</span>
      <button
        type="button"
        onClick={() => openPhonicsLessonByNumber(11)}
        aria-label="重音转化，打开拼读专栏第11课"
        className="ml-1 inline-flex min-h-11 items-center px-1 font-medium text-[var(--accent)]"
      >
        重音转化 ›
      </button>
    </p>
  );
}

/**
 * Card header: syllable-split headword (CEFR quiet text on its baseline,
 * 生/熟 marks small at the top right), the dual-accent pronunciation
 * row, then the quiet phonics tools. Before reveal (review recall) and
 * when the global switch is off, the headword is plain and the tools
 * are absent — no placeholder row.
 */
export function WordPhonicsHeader({
  word,
  ipaUk,
  ipaUs,
  phonics,
  cefr,
  marks,
  revealed = true,
}: {
  word: string;
  ipaUk: string;
  ipaUs: string;
  phonics: WordPhonics;
  cefr?: string;
  marks?: ReactNode;
  revealed?: boolean;
}) {
  const accent = usePrimaryAccent();
  const enabled = usePhonicsEnabled();
  const [active, setActive] = useState<number | null>(null);
  const record = recordForAccent(phonics, accent);
  useEffect(() => setActive(null), [word, accent]);

  const showPhonics = enabled && revealed;
  const showColumns =
    showPhonics && !record.irregular && record.syllables.length > 0;
  const showIrregular = showPhonics && record.irregular;
  const syllableLabel = record.syllables.map((s) => s.text).join("·");
  const sizeClass =
    word.length > 14
      ? "text-[24px] @xl:text-[34px]"
      : word.length > 12
        ? "text-[28px] @xl:text-[38px]"
        : word.length > 9
          ? "text-[32px] @xl:text-[44px]"
          : "text-[40px] @xl:text-[52px]";

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <h1
          aria-label={showColumns ? `${word}，音节 ${syllableLabel}` : word}
          className={`headword min-w-0 flex-1 break-words font-bold leading-[1.15] tracking-tight ${sizeClass}`}
        >
          {showColumns ? (
            <SyllableColumns
              record={record}
              active={active}
              label={`${word} 音节拆分`}
              onPick={(si) => {
                setActive(si);
                const text = record.syllables[si]?.text.replace(
                  /[^A-Za-z]/g,
                  "",
                );
                speak(text || word.replace(/-/g, " "), accent, 0.68);
              }}
            />
          ) : (
            word
          )}
          {cefr && (
            <span className="ml-2.5 align-baseline font-sans text-sm font-medium tracking-normal text-[var(--dim)]">
              {cefr}
            </span>
          )}
          {showIrregular && (
            <span className="ml-2 font-sans tracking-normal">
              <IrregularBadge record={record} />
            </span>
          )}
        </h1>
        {marks && <div className="shrink-0 pt-1.5">{marks}</div>}
      </div>
      {revealed && (
        <div className="mt-2">
          <PronunciationRow text={word} ipaUk={ipaUk} ipaUs={ipaUs} />
        </div>
      )}
      {showPhonics && !record.irregular && (
        <>
          <AltPronunciation record={record} />
          <PhonicsTools
            word={word}
            record={record}
            accent={accent}
            active={active}
            setActive={setActive}
          />
        </>
      )}
    </>
  );
}

/**
 * Chunk headword with the same minimal phonics layer: the phrase itself
 * is split per word (IPA under each syllable of multi-syllable words),
 * irregular parts stay plain. Before reveal or with the switch off it
 * is the plain phrase — no separate panel repeating it below the body.
 */
export function ChunkPhonicsTitle({
  chunk,
  phonics,
  revealed = true,
  compact = false,
}: {
  chunk: string;
  phonics: ChunkPhonics;
  revealed?: boolean;
  /** Smaller syllable line under a pattern frame (slot words stay plain). */
  compact?: boolean;
}) {
  const accent = usePrimaryAccent();
  const enabled = usePhonicsEnabled();
  const [active, setActive] = useState<string | null>(null);
  const parts = accent === "en-GB" ? phonics.uk : phonics.us;
  const fallback = accent === "en-GB" ? phonics.us : phonics.uk;
  const shown = parts.length > 0 ? parts : fallback;

  const sizeCls = compact
    ? "text-[21px] @xl:text-[24px]"
    : "text-[30px] @xl:text-[40px]";
  const plain = (
    <h1 className={`headword break-words font-bold leading-[1.15] tracking-tight ${sizeCls}`}>
      {chunk}
    </h1>
  );
  if (!enabled || !revealed || shown.length === 0) return plain;

  return (
    <h1
      className={`headword flex flex-wrap items-start gap-x-2.5 gap-y-2 break-words font-bold leading-[1.15] tracking-tight ${sizeCls}`}
      aria-label={`${chunk} 音节拆分`}
    >
      {shown.map((part, pi) => {
        if (!part.record || part.record.irregular) {
          return (
            <span key={pi} className="text-[var(--syl-a)]">
              {part.text}
            </span>
          );
        }
        const record = part.record;
        return (
          <SyllableColumns
            key={pi}
            record={record}
            label={`${part.text} 音节拆分`}
            active={
              active?.startsWith(`${pi}:`)
                ? Number(active.slice(String(pi).length + 1))
                : null
            }
            onPick={(si) => {
              setActive(`${pi}:${si}`);
              const text = record.syllables[si]?.text.replace(
                /[^A-Za-z]/g,
                "",
              );
              speak(text || part.text, accent, 0.68);
            }}
          />
        );
      })}
    </h1>
  );
}
