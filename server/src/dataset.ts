import { DATA_B64 } from "./data";
import { PHONICS_B64 } from "./phonics-data";
import {
  correctedChunkIpaUs,
  correctedWordIpaUs,
} from "./us-ipa-corrections";

export interface Word {
  id: number;
  word: string;
  ipaUk: string;
  ipaUs: string;
  cefr: string;
  topic: string;
  meaningsZh: string;
  definitionEn: string;
  example1En: string;
  example1Zh: string;
  example2En: string;
  example2Zh: string;
  collocations: string;
  wordFamily: string;
  synonyms: string;
  antonyms: string;
  tipZh: string;
  wordType: string;
  methodPrimary: string;
  methodSecondary: string;
  methodNote: string;
  queueNo: number;
  valueScore: number;
}

export interface Chunk {
  id: string;
  chunk: string;
  ipaUk: string;
  ipaUs: string;
  cefr: string;
  category: string;
  subcategory: string;
  meaningsZh: string;
  definitionEn: string;
  example1En: string;
  example1Zh: string;
  example2En: string;
  example2Zh: string;
  collocations: string;
  pattern: string;
  synonyms: string;
  antonyms: string;
  tipZh: string;
  /** Learning type: 句型框/社交套话/动词短语/搭配/名词词组/逻辑连接/副词词组
   *  (scripts/revise-chunks-1100.py; drives practice prompt + quiz form).
   *  The 300 slot collocations are NOT chunks any more — they live in the
   *  pattern library as group 搭配句型 (see SentencePattern). */
  chunkType: string;
  /** Main item id when this chunk is a near-duplicate variant, else "". */
  variantOf: string;
}

/**
 * Pattern （句型 segment, 400 rows) in two groups sharing one progress
 * table and the familiarity-book model:
 * - 搭配句型 (300, collocation_patterns.csv): slot collocations keeping
 *   their chunk-taxonomy category/subcategory and collocations field.
 * - 语法句型 (100, sentence_patterns.csv): grammar frames keeping their
 *   grammar category （动词+to do …); subcategory/collocations empty.
 * Neither source has IPA; phonics parts come from the word library.
 */
export interface SentencePattern {
  id: string;
  pattern: string;
  cefr: string;
  category: string;
  meaningsZh: string;
  definitionEn: string;
  example1En: string;
  example1Zh: string;
  example2En: string;
  example2Zh: string;
  tipZh: string;
  group: "搭配句型" | "语法句型";
  subcategory: string;
  collocations: string;
}

interface RawData {
  w: unknown[][];
  c: unknown[][];
  d: number[];
  cd: string[];
  p?: unknown[][];
}

/**
 * Precomputed phonics (scripts/generate-phonics.ts): per word and accent,
 * syllable spelling + IPA fragment + stress (1 primary / 2 secondary /
 * 0 none) + core vowel-combination range, letter tiles for the second
 * layer, and an irregular flag for spellings that must not be force-split.
 */
export interface PhonicsSyllable {
  text: string;
  /** Per-letter kinds: v core vowel, c consonant, s silent, x separator. */
  kinds: string;
  phonemes: string[];
  stress: number;
  coreStart: number;
  coreEnd: number;
  /** Phonics syllable type: closed/open/vce/vowelTeam/rControlled/
   *  consonantLe/weak/syllabic/exception/other (expanded tile layer only). */
  type: string;
}

export interface PhonicsUnit {
  grapheme: string;
  phonemes: string[];
  syllable: number;
  kind: "consonant" | "vowel" | "silent";
  /** Rule-attribution code (magicE/exception/rControlled/tion/…) for
   *  the expanded tile layer; null for plain canonical letters. */
  rule: string | null;
}

export interface PhonicsRecord {
  irregular: boolean;
  syllables: PhonicsSyllable[];
  units: PhonicsUnit[] | null;
  /** Second listed pronunciation (e.g. record verb), when present. */
  alt: PhonicsRecord | null;
}

export interface WordPhonics {
  uk: PhonicsRecord;
  us: PhonicsRecord;
}

export interface ChunkPhonicsPart {
  text: string;
  record: PhonicsRecord | null;
}

export interface ChunkPhonics {
  uk: ChunkPhonicsPart[];
  us: ChunkPhonicsPart[];
}

export interface Dataset {
  words: Word[];
  wordById: Map<number, Word>;
  wordsByQueue: Word[];
  chunks: Chunk[];
  chunkById: Map<string, Chunk>;
  patterns: SentencePattern[];
  patternById: Map<string, SentencePattern>;
  diagnosticWordIds: number[];
  diagnosticChunkIds: string[];
  phonicsByWordId: Map<number, WordPhonics>;
  phonicsByChunkId: Map<string, ChunkPhonics>;
  phonicsByPatternId: Map<string, ChunkPhonics>;
}

let cache: Promise<Dataset> | null = null;

const s = (v: unknown): string => (typeof v === "string" ? v : "");
const n = (v: unknown): number => (typeof v === "number" ? v : 0);

async function gunzipJson(b64: string): Promise<unknown> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text()) as unknown;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strArr = (v: unknown): string[] => arr(v).map(s);
const UNIT_KINDS = ["consonant", "vowel", "silent"] as const;

function expandRecord(v: unknown): PhonicsRecord {
  const r = arr(v);
  const units = r[2];
  return {
    irregular: r[0] === 1,
    syllables: arr(r[1]).map((x) => {
      const y = arr(x);
      return {
        text: s(y[0]),
        kinds: s(y[1]),
        phonemes: strArr(y[2]),
        stress: n(y[3]),
        coreStart: n(y[4]),
        coreEnd: n(y[5]),
        type: s(y[6]) || "other",
      };
    }),
    units: Array.isArray(units)
      ? units.map((x) => {
          const y = arr(x);
          return {
            grapheme: s(y[0]),
            phonemes: strArr(y[1]),
            syllable: n(y[2]),
            kind: UNIT_KINDS[n(y[3])] ?? "consonant",
            rule: typeof y[4] === "string" ? y[4] : null,
          };
        })
      : null,
    alt: r[3] ? expandRecord(r[3]) : null,
  };
}

function expandParts(v: unknown): ChunkPhonicsPart[] {
  return arr(v).map((x) => {
    const y = arr(x);
    return { text: s(y[0]), record: y[1] ? expandRecord(y[1]) : null };
  });
}

async function decode(): Promise<Dataset> {
  const [raw, phonicsRaw] = await Promise.all([
    gunzipJson(DATA_B64) as Promise<RawData>,
    gunzipJson(PHONICS_B64) as Promise<{
      w: Record<string, unknown[]>;
      c: Record<string, unknown[]>;
      p?: Record<string, unknown[]>;
    }>,
  ]);
  const words: Word[] = raw.w.map((r) => ({
    id: n(r[0]),
    word: s(r[1]),
    ipaUk: s(r[2]),
    // 美式音标校正表（CMU 交叉校验后的人工校正，见 us-ipa-corrections.ts）
    ipaUs: correctedWordIpaUs(s(r[1]), s(r[3])),
    cefr: s(r[4]),
    topic: s(r[5]),
    meaningsZh: s(r[6]),
    definitionEn: s(r[7]),
    example1En: s(r[8]),
    example1Zh: s(r[9]),
    example2En: s(r[10]),
    example2Zh: s(r[11]),
    collocations: s(r[12]),
    wordFamily: s(r[13]),
    synonyms: s(r[14]),
    antonyms: s(r[15]),
    tipZh: s(r[16]),
    wordType: s(r[17]),
    methodPrimary: s(r[18]),
    methodSecondary: s(r[19]),
    methodNote: s(r[20]),
    queueNo: n(r[21]),
    valueScore: n(r[22]),
  }));
  const chunks: Chunk[] = raw.c.map((r) => ({
    id: s(r[0]),
    chunk: s(r[1]),
    ipaUk: s(r[2]),
    ipaUs: correctedChunkIpaUs(s(r[0]), s(r[3])),
    cefr: s(r[4]),
    category: s(r[5]),
    subcategory: s(r[6]),
    meaningsZh: s(r[7]),
    definitionEn: s(r[8]),
    example1En: s(r[9]),
    example1Zh: s(r[10]),
    example2En: s(r[11]),
    example2Zh: s(r[12]),
    collocations: s(r[13]),
    pattern: s(r[14]),
    synonyms: s(r[15]),
    antonyms: s(r[16]),
    tipZh: s(r[17]),
    chunkType: s(r[18]),
    variantOf: s(r[19]),
  }));
  const phonicsByWordId = new Map<number, WordPhonics>();
  for (const [id, pair] of Object.entries(phonicsRaw.w)) {
    phonicsByWordId.set(Number(id), {
      uk: expandRecord(pair[0]),
      us: expandRecord(pair[1]),
    });
  }
  const phonicsByChunkId = new Map<string, ChunkPhonics>();
  for (const [id, pair] of Object.entries(phonicsRaw.c)) {
    phonicsByChunkId.set(id, {
      uk: expandParts(pair[0]),
      us: expandParts(pair[1]),
    });
  }
  const patterns: SentencePattern[] = (raw.p ?? []).map((r) => ({
    id: s(r[0]),
    pattern: s(r[1]),
    cefr: s(r[2]),
    category: s(r[3]),
    meaningsZh: s(r[4]),
    definitionEn: s(r[5]),
    example1En: s(r[6]),
    example1Zh: s(r[7]),
    example2En: s(r[8]),
    example2Zh: s(r[9]),
    tipZh: s(r[10]),
    group: s(r[11]) === "搭配句型" ? "搭配句型" : "语法句型",
    subcategory: s(r[12]),
    collocations: s(r[13]),
  }));
  const phonicsByPatternId = new Map<string, ChunkPhonics>();
  for (const [id, pair] of Object.entries(phonicsRaw.p ?? {})) {
    phonicsByPatternId.set(id, {
      uk: expandParts(pair[0]),
      us: expandParts(pair[1]),
    });
  }
  return {
    words,
    wordById: new Map(words.map((w) => [w.id, w])),
    wordsByQueue: [...words].sort((a, b) => a.queueNo - b.queueNo),
    chunks,
    chunkById: new Map(chunks.map((c) => [c.id, c])),
    patterns,
    patternById: new Map(patterns.map((p) => [p.id, p])),
    diagnosticWordIds: raw.d,
    diagnosticChunkIds: raw.cd,
    phonicsByWordId,
    phonicsByChunkId,
    phonicsByPatternId,
  };
}

/** Decoded once per server process, then shared by every action. */
export function dataset(): Promise<Dataset> {
  if (!cache) cache = decode();
  return cache;
}

export const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export const cefrIndex = (cefr: string): number => {
  const i = (CEFR_LEVELS as readonly string[]).indexOf(cefr);
  return i < 0 ? 0 : i;
};

/** Default learning depth from the value score (v2 D1/D2/D3 routing). */
export function defaultDepth(valueScore: number): "D1" | "D2" | "D3" {
  if (valueScore >= 10) return "D3";
  if (valueScore >= 7) return "D2";
  return "D1";
}

/** Topic boosts per goal profile, applied inside a CEFR layer. */
export const GOAL_TOPIC_BOOST: Record<string, string[]> = {
  备考: ["education", "science", "thinking", "society"],
  职场: ["work", "economy", "technology", "society"],
  口语: ["daily", "emotion", "travel", "city"],
  学术: ["science", "education", "thinking", "government"],
  未定: [],
};
