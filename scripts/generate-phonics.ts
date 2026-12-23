/**
 * Offline phonics batch + full-library syllable audit.
 *
 * Precomputes syllable splits for the whole library (11,000 words + 1,100
 * chunks + 400 patterns （搭配句型 300 + 语法句型 100), UK + US) into a static dataset the server ships and the client
 * renders with zero computation.
 *
 * Model (per the user's syllable-division framework):
 *  - A syllable is a speech unit (onset + nucleus + coda); spelling
 *    division is only an aid. Syllable division ≠ natural phonics ≠
 *    morphology boundaries.
 *  - The library's own UK/US IPA is the truth for pronunciation,
 *    syllable count (vowel nuclei + syllabic consonants), weak forms
 *    and stress. Spelling rules only assist grapheme–phoneme alignment
 *    and boundary choice: stressed checked vowels close their syllable
 *    (cab·in, lem·on, hab·it), long vowels/diphthongs stay open
 *    (pa·per, ti·ger, mu·sic), legal blends onset the next syllable
 *    (se·cret, ex·tra, com·plete), digraphs are never split
 *    (fin·ish, teach·er, meth·od), consonant+le forms its own syllable
 *    (ta·ble, bot·tle), hiatus nuclei stay separate (cre·ate, li·on),
 *    and transparent compound/affix boundaries are preserved where
 *    they coincide with a syllable boundary (bed·room, un·hap·py,
 *    teach·er, kind·ness, ac·tion) without forcing morphology onto
 *    syllables (beau·ti·ful).
 *  - Each syllable also carries a phonics type (closed / open / VCe /
 *    vowel team / R-controlled / consonant+le, plus honest weak /
 *    syllabic / other) for the expanded letter-tile layer. The main
 *    card stays minimal.
 *  - Anything that fails validation, aligns too irregularly, or is
 *    marked 音形不规则词 in the library is flagged irregular so the UI
 *    shows the whole word + whole IPA instead of a forced split
 *    (colonel, choir, yacht, aisle).
 *
 * Every record is validated (spelling/IPA concatenation, nucleus count,
 * stress vs IPA ˈ/ˌ, digraph integrity, onset legality, consonant+le,
 * hiatus, silent letters, type presence, tile coverage, core range),
 * categorised, compared against the v16 snapshot when present, and
 * checked against a manually verified sample list.
 *
 * Run: bun run scripts/generate-phonics.ts
 * Outputs: server/src/phonics-data.ts, scripts/phonics-report.json,
 *          scripts/phonics-audit-report.json
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DATA_B64 } from "../server/src/data";
import {
  correctedChunkIpaUs,
  correctedWordIpaUs,
} from "../server/src/us-ipa-corrections";
import {
  cleanIpa,
  derivePhonics,
  isLegalOnset,
  tokeniseIpa,
  VOWEL_PHONEMES,
  type DeriveOptions,
  type PhonicsResult,
} from "./phonics-core";

// Compact encodings (expanded once in server/src/dataset.ts):
// SyllableEnc = [text, kinds(v/c/s/x per letter), phonemes, stress 0|1|2,
//                coreStart, coreEnd, type]
// UnitEnc     = [grapheme, phonemes, syllableIndex, kindCode 0c|1v|2s,
//                ruleCode|null]  (rule attribution for the tile layer)
// RecordEnc   = [irregular 0|1, syllables, units|null, altRecord|null]
// PartEnc     = [text, record|null]   (chunk phrase parts)
type SyllableEnc = [string, string, string[], number, number, number, string];
type UnitEnc = [string, string[], number, number, string | null];
type RecordEnc = [number, SyllableEnc[], UnitEnc[] | null, RecordEnc | null];
type PartEnc = [string, RecordEnc | null];

interface Built {
  enc: RecordEnc;
  irregular: boolean;
  degraded: boolean;
  failures: string[];
  split: string;
  res: PhonicsResult;
  irregularReasons: string[];
}

const KIND_CODE = { consonant: 0, vowel: 1, silent: 2 } as const;
const SYLLABLE_TYPES = new Set([
  "closed",
  "open",
  "vce",
  "vowelTeam",
  "rControlled",
  "consonantLe",
  "weak",
  "syllabic",
  "exception",
  "other",
]);

/** Reinsert separators (-, ') into syllable texts at their letter offsets. */
function reinsertSeparators(
  word: string,
  syllables: SyllableEnc[],
): SyllableEnc[] {
  const inserts: { atLetter: number; ch: string }[] = [];
  let letters = 0;
  for (const ch of word) {
    if (/[A-Za-z]/.test(ch)) letters += 1;
    else inserts.push({ atLetter: letters, ch });
  }
  if (inserts.length === 0) return syllables;
  const out = syllables.map((s) => [...s] as SyllableEnc);
  // Apply right-to-left so earlier offsets stay valid.
  for (const ins of [...inserts].reverse()) {
    let remaining = ins.atLetter;
    let placed = false;
    for (const syl of out) {
      const len = syl[0].replace(/[^A-Za-z]/g, "").length;
      if (remaining <= len) {
        let pos = 0;
        let seen = 0;
        while (pos < syl[0].length && seen < remaining) {
          if (/[A-Za-z]/.test(syl[0][pos] ?? "")) seen += 1;
          pos += 1;
        }
        syl[0] = syl[0].slice(0, pos) + ins.ch + syl[0].slice(pos);
        syl[1] = syl[1].slice(0, pos) + "x" + syl[1].slice(pos);
        if (syl[4] >= pos) syl[4] += 1;
        if (syl[5] > pos) syl[5] += 1;
        placed = true;
        break;
      }
      remaining -= len;
    }
    if (!placed && out.length > 0) {
      const last = out[out.length - 1] as SyllableEnc;
      last[0] += ins.ch;
      last[1] += "x";
    }
  }
  return out;
}

function nucleusOffset(phonemes: string[]): number {
  const vowel = phonemes.findIndex((p) => VOWEL_PHONEMES.has(p));
  if (vowel >= 0) return vowel;
  return phonemes.findIndex((p) => p === "l" || p === "m" || p === "n");
}

function validate(
  word: string,
  ipa: string,
  res: PhonicsResult,
  syllables: SyllableEnc[],
): string[] {
  const failures: string[] = [];
  const tok = tokeniseIpa(ipa);
  const lettersOnly = word.replace(/[^A-Za-z]/g, "");

  // 1. Spelling: syllable texts concatenate to the original word.
  if (syllables.map((s) => s[0]).join("") !== word) failures.push("spelling");
  // 2. IPA: syllable phonemes concatenate to the IPA phoneme sequence.
  const flat = syllables.flatMap((s) => s[2]);
  if (flat.join(" ") !== tok.phonemes.join(" ")) failures.push("ipa");

  // 3. Exactly one nucleus per syllable (vowel, or syllabic l/m/n);
  //    syllable count == nucleus count. Diphthongs/vowel teams are one
  //    nucleus; hiatus nuclei must land in separate syllables.
  let nucleusTotal = 0;
  const nucleusPhonemeIdx: number[] = [];
  let phonemeAcc = 0;
  for (const s of syllables) {
    const vowels = s[2].filter((p) => VOWEL_PHONEMES.has(p)).length;
    const offset = nucleusOffset(s[2]);
    if (vowels > 1) failures.push("multi-nucleus");
    if (vowels === 0 && offset < 0) failures.push("no-nucleus");
    if (offset >= 0) {
      nucleusTotal += 1;
      nucleusPhonemeIdx.push(phonemeAcc + offset);
    }
    phonemeAcc += s[2].length;
    if (s[0].replace(/[^A-Za-z]/g, "").length === 0)
      failures.push("empty-syllable");
    // 4. Syllable type present and known.
    if (!SYLLABLE_TYPES.has(s[6])) failures.push("type");
    // 5. Core range valid and not purely silent/separator letters.
    const coreOk =
      (s[4] === -1 && s[5] === -1) ||
      (s[4] >= 0 && s[5] > s[4] && s[5] <= s[0].length);
    if (!coreOk) failures.push("core-range");
    else if (s[4] >= 0) {
      const coreKinds = s[1].slice(s[4], s[5]);
      if (/^[sx]+$/.test(coreKinds)) failures.push("core-silent");
    }
    // 6. Onset legality: no ŋ onset, blends must be legal English onsets.
    if (offset > 0) {
      const onset = s[2].slice(0, offset);
      if (onset.length === 1 && onset[0] === "ŋ") failures.push("onset-ng");
      if (onset.length >= 2 && !isLegalOnset(onset))
        failures.push("onset-illegal");
    }
  }
  const tokVowels = tok.phonemes.filter((p) => VOWEL_PHONEMES.has(p)).length;
  const syllabicSyllables = syllables.filter(
    (s) => !s[2].some((p) => VOWEL_PHONEMES.has(p)),
  ).length;
  if (syllables.length !== nucleusTotal) failures.push("nuclei");
  if (nucleusTotal !== tokVowels + syllabicSyllables) failures.push("nuclei");
  // Hiatus: adjacent vowel phonemes must be in different syllables
  // (covered by multi-nucleus, kept explicit for the audit).
  for (let i = 0; i + 1 < tok.phonemes.length; i++) {
    if (
      VOWEL_PHONEMES.has(tok.phonemes[i] ?? "") &&
      VOWEL_PHONEMES.has(tok.phonemes[i + 1] ?? "")
    ) {
      const a = nucleusPhonemeIdx.indexOf(i);
      const b = nucleusPhonemeIdx.indexOf(i + 1);
      if (a < 0 || b < 0 || a === b) failures.push("hiatus");
    }
  }

  // 7. Stress: primary/secondary syllable matches IPA ˈ/ˌ exactly.
  //    A stress mark maps to the next nucleus at/after it, so an
  //    ambisyllabic consonant shown as coda (teach·er) keeps stress
  //    on the right syllable.
  for (const [at, level] of tok.stressAt) {
    const want = level === "primary" ? 1 : 2;
    let target = nucleusPhonemeIdx.findIndex((idx) => idx >= at);
    if (target < 0) target = syllables.length - 1;
    if (syllables[target]?.[3] !== want) failures.push(`stress-${level}`);
  }
  const primaries = syllables.filter((x) => x[3] === 1).length;
  const secondaries = syllables.filter((x) => x[3] === 2).length;
  if (
    !(
      primaries === 1 ||
      (primaries === 0 && secondaries >= 1) ||
      (primaries > 1 && /[-\s]/.test(word))
    )
  )
    failures.push("stress-primary-count");

  // 8. Consonant+le: final consonant+le is its own syllable.
  const lastSylForLe = syllables[syllables.length - 1];
  if (
    syllables.length > 1 &&
    /[^aeiouy]le$/i.test(lettersOnly) &&
    lastSylForLe !== undefined &&
    (!lastSylForLe[2].some((p) => VOWEL_PHONEMES.has(p)) ||
      lastSylForLe[2].includes("ə")) &&
    lastSylForLe[6] !== "consonantLe"
  )
    failures.push("consonant-le");

  // 9. Digraphs (sh/ch/th/ph/wh/ck/ng) are never split across syllables.
  if (res.units) {
    const boundaries = new Set<number>();
    let acc = 0;
    for (let i = 0; i + 1 < syllables.length; i++) {
      acc += (syllables[i]?.[0] ?? "").replace(/[^A-Za-z]/g, "").length;
      boundaries.add(acc);
    }
    let pos = 0;
    for (const u of res.units) {
      const start = pos;
      pos += u.grapheme.length;
      if (/^(sh|ch|th|ph|wh|ck|ng|tch|dge)$/i.test(u.grapheme)) {
        for (const b of boundaries) {
          if (b > start && b < pos) failures.push("digraph-split");
        }
      }
      if (u.syllable < 0 || u.syllable >= syllables.length)
        failures.push("unit-syllable");
    }
    // 10. Letter tiles cover letters and phonemes exactly; silent
    //     letters belong to a real syllable, never form their own.
    if (res.units.map((u) => u.grapheme).join("") !== lettersOnly)
      failures.push("units-spelling");
    if (res.units.flatMap((u) => u.phonemes).join(" ") !== tok.phonemes.join(" "))
      failures.push("units-ipa");
  }
  return [...new Set(failures)];
}

function buildRecord(
  word: string,
  ipaRaw: string,
  opts: {
    forceIrregular: boolean;
    withUnits: boolean;
    deriveOptions?: DeriveOptions;
  },
): Built {
  const [main = "", altRaw] = ipaRaw.split(";").map((s) => s.trim());
  const res = derivePhonics(word, main, opts.deriveOptions);
  let syllables: SyllableEnc[] = res.syllables.map((s) => [
    s.text ?? "",
    s.kinds,
    s.phonemes,
    s.stress === "primary" ? 1 : s.stress === "secondary" ? 2 : 0,
    s.coreStart,
    s.coreEnd,
    s.type,
  ]);
  const hasText = syllables.length > 0 && syllables.every((s) => s[0].length > 0);
  if (hasText) syllables = reinsertSeparators(word, syllables);
  const failures = hasText ? validate(word, main, res, syllables) : ["no-split"];
  const irregularReasons: string[] = [];
  if (opts.forceIrregular) irregularReasons.push("libraryMarked");
  // ough family (though/through/thought/tough/cough/enough/rough/
  // bought/brought and every other ough word) plus draught: no rule
  // predicts the reading, so the whole word is memorised, never
  // force-split. draught is /drɑːft/ UK, /dræft/ in this library's US
  // IPA — never /eɪ/.
  const lettersLower = word.toLowerCase().replace(/[^a-z]/g, "");
  if (lettersLower.includes("ough") || lettersLower.includes("draught"))
    irregularReasons.push("oughWholeWord");
  if (res.degraded) irregularReasons.push("degradedAlignment");
  if (failures.includes("no-split")) irregularReasons.push("noSplit");
  else if (failures.length > 0) irregularReasons.push("validationFailure");
  const irregular = irregularReasons.length > 0;
  const units: UnitEnc[] | null =
    !irregular && opts.withUnits && res.units
      ? res.units.map(
          (u) =>
            [u.grapheme, u.phonemes, u.syllable, KIND_CODE[u.kind], u.rule ?? null] as UnitEnc,
        )
      : null;
  let alt: RecordEnc | null = null;
  if (altRaw) {
    alt = buildRecord(word, altRaw, opts).enc;
  }
  return {
    enc: [irregular ? 1 : 0, syllables, units, alt],
    irregular,
    degraded: res.degraded,
    failures,
    split: syllables.map((s) => s[0]).join("·"),
    res,
    irregularReasons,
  };
}

// ---------- load library ----------
const raw = JSON.parse(
  gunzipSync(Buffer.from(DATA_B64, "base64")).toString("utf8"),
) as { w: unknown[][]; c: unknown[][]; p?: unknown[][] };
const s = (v: unknown): string => (typeof v === "string" ? v : "");
// 美式音标校正表与运行时 dataset.ts 同步应用，保证拼读拆分与卡面
// ipaUs 一致（校正表见 server/src/us-ipa-corrections.ts）。
for (const r of raw.w) r[3] = correctedWordIpaUs(s(r[1]), s(r[3]));
for (const r of raw.c) r[3] = correctedChunkIpaUs(s(r[0]), s(r[3]));
const lettersOf = (word: string) =>
  word.toLowerCase().replace(/[^a-z]/g, "");
const lexicon = new Set(raw.w.map((r) => lettersOf(s(r[1]))));
const wordTypeByLower = new Map<string, string>();
for (const r of raw.w) {
  const key = lettersOf(s(r[1]));
  if (!wordTypeByLower.has(key)) wordTypeByLower.set(key, s(r[17]));
}

/** Chunk phrase -> parts; IPA tokens pair with word tokens. */
function buildChunkParts(
  chunk: string,
  ipaRaw: string,
): {
  parts: PartEnc[];
  irregularParts: number;
  failures: string[];
  irregularExamples: string[];
  builtParts: Built[];
} {
  const tokens = chunk.split(/([-\s/])/).filter((t) => t.length > 0);
  const wordTokens = tokens.filter((t) => /[A-Za-z]/.test(t));
  const ipaTokens = cleanIpa(ipaRaw).split(/\s+/).filter(Boolean);
  const failures: string[] = [];
  const irregularExamples: string[] = [];
  const builtParts: Built[] = [];
  let irregularParts = 0;
  let wi = 0;
  const parts: PartEnc[] = [];
  for (const token of tokens) {
    if (!/[A-Za-z]/.test(token)) {
      parts.push([token, null]);
      continue;
    }
    const tokenIpa = ipaTokens.length === wordTokens.length ? ipaTokens[wi] : undefined;
    wi += 1;
    const m = token.match(/^(.*?)([.…?!]+)$/);
    const core = m ? (m[1] ?? token) : token;
    const suffix = m ? (m[2] ?? "") : "";
    if (!tokenIpa || !/[A-Za-z]/.test(core)) {
      parts.push([token, null]);
      failures.push("chunk-token-pairing");
      continue;
    }
    const built = buildRecord(core, tokenIpa, {
      forceIrregular: false,
      withUnits: false,
      deriveOptions: {
        lexicon,
        wordType: wordTypeByLower.get(lettersOf(core)),
        compoundHint: core.includes("-"),
      },
    });
    builtParts.push(built);
    if (built.irregular) {
      irregularParts += 1;
      irregularExamples.push(core);
    }
    failures.push(...built.failures.map((f) => `${core}:${f}`));
    parts.push([core, built.enc]);
    if (suffix) parts.push([suffix, null]);
  }
  return { parts, irregularParts, failures, irregularExamples, builtParts };
}

// ---------- v16 comparison ----------
interface OldData {
  w: Record<string, [RecordEnc, RecordEnc]>;
  c: Record<string, [PartEnc[], PartEnc[]]>;
}
function loadOldSnapshot(): OldData | null {
  const path = "/tmp/phonics-data-v18.ts";
  if (!existsSync(path)) return null;
  const text = readFileSync(path, "utf8");
  const b64 = [...text.matchAll(/"([A-Za-z0-9+/=]+)"/g)]
    .map((m) => m[1] ?? "")
    .join("");
  if (!b64) return null;
  return JSON.parse(
    gunzipSync(Buffer.from(b64, "base64")).toString("utf8"),
  ) as OldData;
}
const splitOf = (rec: RecordEnc | null | undefined): string =>
  rec ? rec[1].map((x) => x[0]).join("·") : "";
const phonemeSplitOf = (rec: RecordEnc | null | undefined): string =>
  rec ? rec[1].map((x) => x[2].join("")).join("·") : "";
function recordChanged(
  oldRec: RecordEnc | null | undefined,
  newRec: RecordEnc | null | undefined,
): { split: boolean; phoneme: boolean; irregular: boolean; type: boolean } {
  return {
    split: splitOf(oldRec) !== splitOf(newRec),
    phoneme: phonemeSplitOf(oldRec) !== phonemeSplitOf(newRec),
    irregular: (oldRec?.[0] ?? 0) !== (newRec?.[0] ?? 0),
    type:
      (oldRec?.[1].map((x) => x[6]).join("/") ?? "") !==
      (newRec?.[1].map((x) => x[6]).join("/") ?? ""),
  };
}

// ---------- run ----------
const countInto = (bag: Record<string, number>, key: string, by = 1) => {
  bag[key] = (bag[key] ?? 0) + by;
};

const stats = {
  words: raw.w.length,
  chunks: raw.c.length,
  markedIrregular: 0,
  markedButAlignsRegularlyUk: 0,
  markedButAlignsRegularlyUs: 0,
  irregularUk: 0,
  irregularUs: 0,
  irregularBoth: 0,
  degradedUk: 0,
  degradedUs: 0,
  unmarkedDegradedUk: 0,
  unmarkedDegradedUs: 0,
  passedUk: 0,
  passedUs: 0,
  validationFailures: {} as Record<string, number>,
  irregularReasonsUk: {} as Record<string, number>,
  irregularReasonsUs: {} as Record<string, number>,
  featureCountsUk: {} as Record<string, number>,
  featureCountsUs: {} as Record<string, number>,
  typeCountsUk: {} as Record<string, number>,
  typeCountsUs: {} as Record<string, number>,
  ruleCountsUk: {} as Record<string, number>,
  ruleCountsUs: {} as Record<string, number>,
  magicEExceptionWords: [] as string[],
  oughWords: [] as string[],
  consonantLeCases: { single: 0, double: 0, ckle: 0, stle: 0, cluster: 0 } as Record<string, number>,
  phonemeInventoryUk: {} as Record<string, number>,
  phonemeInventoryUs: {} as Record<string, number>,
  morphologyBoundariesSatisfied: 0,
  morphologyBoundariesUnsatisfied: 0,
  chunkIrregularPartsUk: 0,
  chunkIrregularPartsUs: 0,
  chunkPartsUk: 0,
  chunkPartsUs: 0,
  patterns: (raw.p ?? []).length,
  patternPartsUk: 0,
  patternPartsUs: 0,
  patternIrregularPartsUk: 0,
  patternIrregularPartsUs: 0,
  phraseFallbackChunks: 0,
  phraseFallbackPlainTokens: {} as Record<string, number>,
  altPronunciations: 0,
  chunkIrregularExamples: [] as string[],
  chunkFailureExamples: [] as string[],
  samples: {} as Record<string, string>,
};
const failureExamples: string[] = [];
const irregularExamples: Record<string, string[]> = {};

const wordsOut: Record<string, [RecordEnc, RecordEnc]> = {};
const builtByWord = new Map<string, { uk: Built; us: Built }>();
for (const r of raw.w) {
  const id = r[0] as number;
  const word = s(r[1]);
  const wordType = s(r[17]);
  const force = wordType === "音形不规则词";
  if (force) stats.markedIrregular += 1;
  const deriveOptions: DeriveOptions = {
    lexicon,
    wordType,
    compoundHint: word.includes("-") || wordType === "合成词",
  };
  const uk = buildRecord(word, s(r[2]), {
    forceIrregular: force,
    withUnits: true,
    deriveOptions,
  });
  const us = buildRecord(word, s(r[3]), {
    forceIrregular: force,
    withUnits: true,
    deriveOptions,
  });
  wordsOut[String(id)] = [uk.enc, us.enc];
  builtByWord.set(word.toLowerCase(), { uk, us });
  if (uk.degraded) stats.degradedUk += 1;
  if (us.degraded) stats.degradedUs += 1;
  if (!force && uk.degraded) stats.unmarkedDegradedUk += 1;
  if (!force && us.degraded) stats.unmarkedDegradedUs += 1;
  if (force && !uk.degraded && uk.failures.length === 0)
    stats.markedButAlignsRegularlyUk += 1;
  if (force && !us.degraded && us.failures.length === 0)
    stats.markedButAlignsRegularlyUs += 1;
  if (uk.irregular) stats.irregularUk += 1;
  else stats.passedUk += 1;
  if (us.irregular) stats.irregularUs += 1;
  else stats.passedUs += 1;
  if (uk.irregular && us.irregular) stats.irregularBoth += 1;
  if (uk.enc[3] || us.enc[3]) stats.altPronunciations += 1;
  if (
    uk.enc[1].some((x) => x[6] === "exception") ||
    us.enc[1].some((x) => x[6] === "exception")
  )
    stats.magicEExceptionWords.push(word);
  if (/ough/i.test(word) || /draught/i.test(word)) stats.oughWords.push(word);
  {
    const lw = word.toLowerCase().replace(/[^a-z]/g, "");
    if (/[^aeiouy]le$/.test(lw) && uk.enc[1].length > 1) {
      const before = lw.slice(0, -2);
      const lastTwo = before.slice(-2);
      if (lw.endsWith("ckle")) stats.consonantLeCases.ckle = (stats.consonantLeCases.ckle ?? 0) + 1;
      else if (lw.endsWith("stle")) stats.consonantLeCases.stle = (stats.consonantLeCases.stle ?? 0) + 1;
      else if (lastTwo.length === 2 && lastTwo[0] === lastTwo[1])
        stats.consonantLeCases.double = (stats.consonantLeCases.double ?? 0) + 1;
      else if (/[^aeiouy]$/.test(before) && /[aeiouy][^aeiouy]$/.test(before))
        stats.consonantLeCases.single = (stats.consonantLeCases.single ?? 0) + 1;
      else stats.consonantLeCases.cluster = (stats.consonantLeCases.cluster ?? 0) + 1;
    }
  }
  for (const [accent, built] of [["uk", uk], ["us", us]] as const) {
    const reasonBag =
      accent === "uk" ? stats.irregularReasonsUk : stats.irregularReasonsUs;
    for (const reason of built.irregularReasons) {
      countInto(reasonBag, reason);
      const key = `${accent}:${reason}`;
      irregularExamples[key] = irregularExamples[key] ?? [];
      if ((irregularExamples[key]?.length ?? 0) < 25)
        irregularExamples[key]?.push(word);
    }
    const featureBag =
      accent === "uk" ? stats.featureCountsUk : stats.featureCountsUs;
    for (const feature of built.res.audit.features) countInto(featureBag, feature);
    const typeBag = accent === "uk" ? stats.typeCountsUk : stats.typeCountsUs;
    for (const syl of built.enc[1]) countInto(typeBag, syl[6]);
    const ruleBag = accent === "uk" ? stats.ruleCountsUk : stats.ruleCountsUs;
    for (const unit of built.enc[2] ?? []) if (unit[4]) countInto(ruleBag, unit[4]);
    const invBag =
      accent === "uk" ? stats.phonemeInventoryUk : stats.phonemeInventoryUs;
    for (const syl of built.enc[1])
      for (const ph of syl[2]) countInto(invBag, ph);
    // Morphology boundaries are advisory: count how often the chosen
    // syllable boundary coincides with one (they are different systems).
    const spellingBoundaries = new Set<number>();
    let acc = 0;
    for (let i = 0; i + 1 < built.enc[1].length; i++) {
      acc += (built.enc[1][i]?.[0] ?? "").replace(/[^A-Za-z]/g, "").length;
      spellingBoundaries.add(acc);
    }
    for (const pos of built.res.audit.morphologyBoundaries) {
      if (spellingBoundaries.has(pos)) stats.morphologyBoundariesSatisfied += 1;
      else stats.morphologyBoundariesUnsatisfied += 1;
    }
    for (const f of built.failures) {
      countInto(stats.validationFailures, `${accent}:${f}`);
      if (failureExamples.length < 40)
        failureExamples.push(`${word} ${accent} ${f} -> ${built.split}`);
    }
  }
}

/**
 * Patterns without source IPA (300 搭配句型 + 100 语法句型):
 * per-word parts reuse the word library's own phonics record for that exact
 * word (its real UK/US IPA), so no pronunciation is invented. Slot tokens
 * (something / someone / doing / do / adj. / A / B / one's …) and words the
 * library does not contain stay plain (record null, no syllable highlight).
 */
const SLOT_TOKENS = new Set([
  "something", "somebody", "someone", "doing", "do", "adj", "a", "b",
  "one's", "oneself",
]);
function buildPhrasePartsFromLibrary(
  phrase: string,
  accent: "uk" | "us",
): { parts: PartEnc[]; irregularParts: number } {
  const tokens = phrase.split(/([-\s/])/).filter((t) => t.length > 0);
  const parts: PartEnc[] = [];
  let irregularParts = 0;
  for (const token of tokens) {
    if (!/[A-Za-z]/.test(token)) {
      parts.push([token, null]);
      continue;
    }
    const m = token.match(/^(.*?)([.…?!]+)$/);
    const core = m ? (m[1] ?? token) : token;
    const suffix = m ? (m[2] ?? "") : "";
    const key = core.toLowerCase();
    const built = SLOT_TOKENS.has(key) ? undefined : builtByWord.get(key);
    if (!built) {
      parts.push([token, null]);
      if (!SLOT_TOKENS.has(key))
        countInto(stats.phraseFallbackPlainTokens, key);
      continue;
    }
    const enc = built[accent].enc;
    // Strip letter tiles / alt reading: phrase parts render syllables only.
    parts.push([core, [enc[0], enc[1], null, null]]);
    if (suffix) parts.push([suffix, null]);
    if (built[accent].irregular) irregularParts += 1;
  }
  return { parts, irregularParts };
}

const chunksOut: Record<string, [PartEnc[], PartEnc[]]> = {};
for (const r of raw.c) {
  const id = s(r[0]);
  const chunk = s(r[1]);
  if (!s(r[2]) && !s(r[3])) {
    // No source IPA (legacy layout): word-library fallback parts.
    stats.phraseFallbackChunks += 1;
    const uk = buildPhrasePartsFromLibrary(chunk, "uk");
    const us = buildPhrasePartsFromLibrary(chunk, "us");
    chunksOut[id] = [uk.parts, us.parts];
    stats.chunkIrregularPartsUk += uk.irregularParts;
    stats.chunkIrregularPartsUs += us.irregularParts;
    stats.chunkPartsUk += uk.parts.filter((p) => p[1]).length;
    stats.chunkPartsUs += us.parts.filter((p) => p[1]).length;
    continue;
  }
  const uk = buildChunkParts(chunk, s(r[2]));
  const us = buildChunkParts(chunk, s(r[3]));
  chunksOut[id] = [uk.parts, us.parts];
  stats.chunkIrregularPartsUk += uk.irregularParts;
  stats.chunkIrregularPartsUs += us.irregularParts;
  stats.chunkPartsUk += uk.parts.filter((p) => p[1]).length;
  stats.chunkPartsUs += us.parts.filter((p) => p[1]).length;
  for (const f of [...uk.failures, ...us.failures])
    if (stats.chunkFailureExamples.length < 40)
      stats.chunkFailureExamples.push(`${chunk} :: ${f}`);
  for (const ex of [...uk.irregularExamples, ...us.irregularExamples])
    if (!stats.chunkIrregularExamples.includes(ex))
      stats.chunkIrregularExamples.push(ex);
}

// Patterns (搭配 + 语法， no source IPA): word-library fallback parts.
const patternsOut: Record<string, [PartEnc[], PartEnc[]]> = {};
for (const r of raw.p ?? []) {
  const id = s(r[0]);
  const phrase = s(r[1]);
  const uk = buildPhrasePartsFromLibrary(phrase, "uk");
  const us = buildPhrasePartsFromLibrary(phrase, "us");
  patternsOut[id] = [uk.parts, us.parts];
  stats.patternPartsUk += uk.parts.filter((p) => p[1]).length;
  stats.patternPartsUs += us.parts.filter((p) => p[1]).length;
  stats.patternIrregularPartsUk += uk.irregularParts;
  stats.patternIrregularPartsUs += us.irregularParts;
}

// ---------- changed vs previous snapshot ----------
const old = loadOldSnapshot();
const changed = {
  comparedTo: old ? "v18 snapshot (/tmp/phonics-data-v18.ts)" : null,
  uniqueWordsChanged: 0,
  uk: { recordsChanged: 0, splitChanged: 0, phonemeBoundaryChanged: 0, irregularChanged: 0, typeChanged: 0 },
  us: { recordsChanged: 0, splitChanged: 0, phonemeBoundaryChanged: 0, irregularChanged: 0, typeChanged: 0 },
  chunkPartsChanged: 0,
  examples: [] as string[],
};
if (old) {
  const changedWordIds = new Set<string>();
  for (const [id, pair] of Object.entries(wordsOut)) {
    const oldPair = old.w[id];
    if (!oldPair) continue;
    (["uk", "us"] as const).forEach((accent, ai) => {
      const main = recordChanged(oldPair[ai], pair[ai]);
      const alt = recordChanged(oldPair[ai]?.[3], pair[ai]?.[3]);
      const anySplit = main.split || alt.split;
      const anyPhoneme = main.phoneme || alt.phoneme;
      const anyIrregular = main.irregular || alt.irregular;
      const anyType = main.type || alt.type;
      if (anySplit) changed[accent].splitChanged += 1;
      if (anyPhoneme) changed[accent].phonemeBoundaryChanged += 1;
      if (anyIrregular) changed[accent].irregularChanged += 1;
      if (anyType) changed[accent].typeChanged += 1;
      if (anySplit || anyPhoneme || anyIrregular || anyType) {
        changed[accent].recordsChanged += 1;
        changedWordIds.add(id);
        if (changed.examples.length < 40 && main.split) {
          const row = raw.w.find((r) => String(r[0] as number) === id);
          changed.examples.push(
            `${s(row?.[1])} ${accent}: ${splitOf(oldPair[ai])} -> ${splitOf(pair[ai])}`,
          );
        }
      }
    });
  }
  changed.uniqueWordsChanged = changedWordIds.size;
  for (const [id, pair] of Object.entries(chunksOut)) {
    const oldPair = old.c[id];
    if (!oldPair) continue;
    pair.forEach((parts, ai) => {
      parts.forEach((part, pi) => {
        const oldPart = oldPair[ai]?.[pi];
        const c = recordChanged(oldPart?.[1], part[1]);
        if (c.split || c.phoneme || c.irregular) changed.chunkPartsChanged += 1;
      });
    });
  }
}


// ---------- stress-suffix audit ----------
// Suffix stress rules (-tion/-sion/-ic/-ity/-ian stress the syllable
// before the suffix; -ee/-eer stress themselves; -graphy stresses
// the syllable before -gra-phy) are checked against library IPA.
// IPA always wins; conflicts are recorded, never "corrected" —
// phonics cannot predict every stress (employee, coffee, Arabic).
interface StressSuffixStat {
  total: number;
  match: number;
  conflicts: { word: string; split: string; predicted: number; actual: number }[];
}
const stressSuffixAudit: Record<string, StressSuffixStat> = {};
{
  const rules: { name: string; test: (w: string) => boolean; predicted: (total: number) => number }[] = [
    { name: "-tion/-sion/-cian", test: (w) => /(tion|sion|cian|tian)$/.test(w), predicted: (n) => n - 2 },
    { name: "-ic", test: (w) => /ic$/.test(w) && !/(tion|sion)$/.test(w), predicted: (n) => n - 2 },
    { name: "-ity", test: (w) => /ity$/.test(w), predicted: (n) => n - 3 },
    { name: "-ian", test: (w) => /ian$/.test(w) && !/cian$/.test(w), predicted: (n) => n - 3 },
    { name: "-ee/-eer", test: (w) => /(ee|eer)$/.test(w), predicted: (n) => n - 1 },
    { name: "-graphy", test: (w) => /graphy$/.test(w), predicted: (n) => n - 3 },
  ];
  for (const rule of rules) {
    const stat: StressSuffixStat = { total: 0, match: 0, conflicts: [] };
    for (const r of raw.w) {
      const word = s(r[1]);
      const lw = word.toLowerCase().replace(/[^a-z]/g, "");
      if (!rule.test(lw)) continue;
      const built = builtByWord.get(word.toLowerCase());
      if (!built) continue;
      const syl = built.uk.enc[1];
      if (syl.length < 2) continue;
      const actual = syl.findIndex((x) => x[3] === 1);
      if (actual < 0) continue;
      const predicted = rule.predicted(syl.length);
      if (predicted < 0) continue;
      stat.total += 1;
      if (actual === predicted) stat.match += 1;
      else if (stat.conflicts.length < 15)
        stat.conflicts.push({ word, split: built.uk.split, predicted, actual });
    }
    stressSuffixAudit[rule.name] = stat;
  }
}

// ---------- manually verified sample checklist ----------
interface SampleExpect {
  uk?: string;
  us?: string;
  irregular?: boolean;
  altStressShift?: boolean;
}
const SAMPLE_EXPECT: Record<string, SampleExpect> = {
  information: { uk: "in·for·ma·tion" },
  unbelievable: { uk: "un·be·liev·a·ble" },
  bottle: { uk: "bot·tle" },
  create: { uk: "cre·ate" },
  colonel: { irregular: true },
  choir: { irregular: true },
  yacht: { irregular: true },
  aisle: { irregular: true },
  teacher: { uk: "teach·er" },
  record: { uk: "re·cord", altStressShift: true },
  present: { uk: "pre·sent", altStressShift: true },
  rhythm: { uk: "rhy·thm", irregular: true },
  honest: { uk: "hon·est", irregular: true },
  special: { uk: "spe·cial" },
  national: { uk: "na·tion·al" },
  official: { uk: "of·fi·cial" },
  decision: { uk: "de·ci·sion" },
  situation: { uk: "si·tu·a·tion" },
  warranty: { uk: "war·ran·ty" },
  banana: { uk: "ba·na·na" },
  chocolate: { uk: "choc·olate" },
  different: { uk: "dif·ferent" },
  every: { uk: "ev·ery" },
  camera: { uk: "cam·er·a" },
  general: { uk: "gen·er·al" },
  several: { uk: "sev·eral" },
  natural: { uk: "nat·u·ral" },
  family: { uk: "fam·i·ly" },
  comfortable: { uk: "comfort·a·ble" },
  complete: { uk: "com·plete" },
  successful: { uk: "suc·cess·ful" },
  activity: { uk: "ac·tiv·i·ty" },
  available: { uk: "a·vail·a·ble" },
  beautiful: { uk: "beau·ti·ful" },
  telephone: { uk: "tel·e·phone" },
  secret: { uk: "se·cret" },
  extra: { uk: "ex·tra" },
  manual: { uk: "man·ual", us: "man·u·al" },
  lawyer: { uk: "law·yer" },
  outskirts: { uk: "out·skirts" },
  overturn: { uk: "o·ver·turn" },
  student: { uk: "stu·dent" },
  important: { uk: "im·por·tant" },
  social: { uk: "so·cial" },
  material: { uk: "ma·te·ri·al", us: "ma·ter·i·al" },
  memorial: { uk: "me·mo·ri·al" },
  industrial: { uk: "in·dus·tri·al" },
  commercial: { uk: "com·mer·cial" },
  financial: { uk: "fi·nan·cial" },
  essential: { uk: "es·sen·tial" },
  potential: { uk: "po·ten·tial" },
  initial: { uk: "i·ni·tial" },
  partial: { uk: "par·tial" },
  crucial: { uk: "cru·cial" },
  writer: { uk: "writ·er" },
  baker: { uk: "bak·er" },
  reader: { uk: "read·er" },
  driver: { uk: "driv·er" },
  dancer: { uk: "danc·er" },
  singer: { uk: "sing·er" },
  player: { uk: "play·er" },
  farmer: { uk: "farm·er" },
  worker: { uk: "work·er" },
  learner: { uk: "learn·er" },
  speaker: { uk: "speak·er" },
  listener: { uk: "lis·ten·er" },
  visitor: { uk: "vis·i·tor" },
  actor: { uk: "ac·tor" },
  doctor: { uk: "doc·tor" },
  editor: { uk: "ed·i·tor" },
  director: { uk: "di·rec·tor" },
  professor: { uk: "pro·fes·sor" },
  author: { uk: "au·thor" },
  tailor: { uk: "tai·lor" },
  sailor: { uk: "sai·lor" },
  mayor: { uk: "mayor", us: "may·or" },
  kindness: { uk: "kind·ness" },
  action: { uk: "ac·tion" },
  bedroom: { uk: "bed·room" },
  football: { uk: "foot·ball" },
  sunlight: { uk: "sun·light" },
  classroom: { uk: "class·room" },
  notebook: { uk: "note·book" },
  unhappy: { uk: "un·hap·py" },
  rewrite: { uk: "re·write" },
  dislike: { uk: "dis·like" },
  preview: { uk: "pre·view" },
  mistake: { uk: "mis·take" },
  helpful: { uk: "help·ful" },
  careless: { uk: "care·less" },
  movement: { uk: "move·ment" },
  listen: { uk: "lis·ten" },
  about: { uk: "a·bout" },
  support: { uk: "sup·port" },
  problem: { uk: "prob·lem" },
  cabin: { uk: "cab·in" },
  lemon: { uk: "lem·on" },
  habit: { uk: "hab·it" },
  tiger: { uk: "ti·ger" },
  music: { uk: "mu·sic" },
  paper: { uk: "pa·per" },
  rabbit: { uk: "rab·bit" },
  dinner: { uk: "din·ner" },
  happy: { uk: "hap·py" },
  apron: { uk: "a·pron" },
  agree: { uk: "a·gree" },
  finish: { uk: "fin·ish" },
  method: { uk: "meth·od" },
  table: { uk: "ta·ble" },
  apple: { uk: "ap·ple" },
  simple: { uk: "sim·ple" },
  purple: { uk: "pur·ple" },
  candle: { uk: "can·dle" },
  little: { uk: "lit·tle" },
  button: { uk: "but·ton" },
  sudden: { uk: "sud·den" },
  react: { uk: "re·act" },
  lion: { uk: "li·on" },
  quiet: { uk: "qui·et" },
  poem: { uk: "po·em" },
  cooperate: { uk: "co·op·er·ate" },
  international: { uk: "in·ter·na·tion·al" },
  alphabet: { uk: "al·pha·bet" },
  correct: { uk: "cor·rect" },
  centre: { uk: "cen·tre" },
  "dining-room": { uk: "di·ning-·room" },
  education: { uk: "e·du·ca·tion", us: "ed·u·ca·tion" },
  communication: { uk: "com·mu·ni·ca·tion" },
  computer: { uk: "com·put·er" },
  market: { uk: "mar·ket" },
  birthday: { uk: "birth·day" },
  morning: { uk: "mor·ning" },
  daughter: { uk: "daugh·ter" },
  cat: { uk: "cat" },
  dog: { uk: "dog" },
  rain: { uk: "rain" },
  team: { uk: "team" },
  boat: { uk: "boat" },
  night: { uk: "night" },
  make: { uk: "make" },
  time: { uk: "time" },
  hope: { uk: "hope" },
  these: { uk: "these" },
  cute: { uk: "cute" },
  car: { uk: "car" },
  her: { uk: "her" },
  bird: { uk: "bird" },
  short: { uk: "short" },
  turn: { uk: "turn" },
  eye: { uk: "eye" },
  box: { uk: "box" },
  me: { uk: "me" },
  go: { uk: "go" },
  hi: { uk: "hi" },
  // 《拼读：看到词，会读出来》round: Magic E + exceptions, ough family,
  // consonant+le cases, ch/gh and c/g readings, suffix blocks, long words.
  have: { uk: "have" },
  give: { uk: "give" },
  live: { uk: "live" },
  love: { uk: "love" },
  come: { uk: "come" },
  some: { uk: "some" },
  cake: { uk: "cake" },
  cube: { uk: "cube" },
  rule: { uk: "rule" },
  tune: { uk: "tune", us: "tune" },
  castle: { uk: "cas·tle", irregular: true },
  pickle: { uk: "pick·le" },
  tackle: { uk: "tack·le" },
  bubble: { uk: "bub·ble" },
  nation: { uk: "na·tion" },
  vision: { uk: "vi·sion" },
  tension: { uk: "ten·sion" },
  picture: { uk: "pic·ture" },
  though: { uk: "though", irregular: true },
  through: { uk: "through", irregular: true },
  enough: { uk: "e·nough", irregular: true },
  ought: { uk: "ought", irregular: true },
  dough: { uk: "dough", irregular: true },
  plough: { uk: "plough", irregular: true },
  although: { uk: "al·though", irregular: true },
  draught: { uk: "draught", irregular: true },
  school: { uk: "school" },
  machine: { uk: "ma·chine" },
  night: { uk: "night" },
  laugh: { uk: "laugh" },
  city: { uk: "cit·y" },
  giant: { uk: "gi·ant" },
  get: { uk: "get" },
  girl: { uk: "girl" },
  science: { uk: "sci·ence" },
  quiet: { uk: "qui·et" },
  hundred: { uk: "hun·dred" },
  monster: { uk: "mon·ster" },
  children: { uk: "chil·dren", irregular: true },
  river: { uk: "riv·er" },
  seven: { uk: "sev·en" },
  visit: { uk: "vis·it" },
  robot: { uk: "ro·bot" },
  hotel: { uk: "ho·tel" },
  development: { uk: "de·vel·op·ment" },
  understand: { uk: "un·der·stand" },
  remember: { uk: "re·mem·ber" },
  together: { uk: "to·geth·er" },
  communication: { uk: "com·mu·ni·ca·tion" },
  different: { uk: "dif·ferent" },
  ago: { uk: "a·go" },
  break: { uk: "break" },
  head: { uk: "head" },
  eat: { uk: "eat" },
  moon: { uk: "moon" },
  book: { uk: "book" },
  out: { uk: "out" },
  snow: { uk: "snow" },
  sing: { uk: "sing" },
  bank: { uk: "bank" },
  talk: { uk: "talk" },
  could: { uk: "could" },
  back: { uk: "back" },
  match: { uk: "match" },
  bridge: { uk: "bridge" },
  dollar: { uk: "dol·lar" },
  fork: { uk: "fork" },
  cap: { uk: "cap" },
  cape: { uk: "cape" },
  kit: { uk: "kit" },
  kite: { uk: "kite" },
  hop: { uk: "hop" },
  hope: { uk: "hope" },
  cut: { uk: "cut" },
  cute: { uk: "cute" },
  employee: { uk: "em·ploy·ee" },
  engineer: { uk: "en·gi·neer" },
  scientific: { uk: "sci·en·tif·ic" },
  possibility: { uk: "pos·si·bil·i·ty" },
  musician: { uk: "mu·si·cian" },
  photography: { uk: "pho·tog·ra·phy" },
};

interface SampleResult {
  word: string;
  inLibrary: boolean;
  expectedUk?: string;
  actualUk: string;
  expectedUs?: string;
  actualUs: string;
  irregularUk: boolean;
  irregularUs: boolean;
  pass: boolean;
  note?: string;
}
const sampleChecklist: SampleResult[] = [];
for (const [name, expect] of Object.entries(SAMPLE_EXPECT)) {
  const built = builtByWord.get(name);
  if (!built) {
    sampleChecklist.push({
      word: name,
      inLibrary: false,
      actualUk: "",
      actualUs: "",
      irregularUk: false,
      irregularUs: false,
      pass: false,
      note: "not found in library",
    });
    continue;
  }
  const expectedUk = expect.uk;
  const expectedUs = expect.us ?? expect.uk;
  let pass = true;
  if (expectedUk !== undefined && built.uk.split !== expectedUk) pass = false;
  if (expectedUs !== undefined && built.us.split !== expectedUs) pass = false;
  if (expect.irregular !== undefined) {
    if (built.uk.irregular !== expect.irregular) pass = false;
    if (built.us.irregular !== expect.irregular) pass = false;
  }
  if (expect.altStressShift) {
    const stressAt = (rec: RecordEnc) => rec[1].findIndex((x) => x[3] === 1);
    const ukAlt = built.uk.enc[3];
    const usAlt = built.us.enc[3];
    const shifted =
      (ukAlt && stressAt(ukAlt) !== stressAt(built.uk.enc)) ||
      (usAlt && stressAt(usAlt) !== stressAt(built.us.enc));
    if (!shifted) pass = false;
  }
  sampleChecklist.push({
    word: name,
    inLibrary: true,
    expectedUk,
    actualUk: built.uk.split,
    expectedUs,
    actualUs: built.us.split,
    irregularUk: built.uk.irregular,
    irregularUs: built.us.irregular,
    pass,
  });
  const fmt = (builtOne: Built) =>
    `${builtOne.enc[1]
      .map((x) => (x[3] === 1 ? "ˈ" : x[3] === 2 ? "ˌ" : "") + x[0])
      .join("·")} [${builtOne.enc[1].map((x) => x[2].join("")).join("·")}]` +
    ` types=${builtOne.enc[1].map((x) => x[6]).join("/")}` +
    (builtOne.irregular ? " IRREGULAR" : "") +
    (builtOne.enc[3]
      ? ` alt=${builtOne.enc[3][1]
          .map((x) => (x[3] === 1 ? "ˈ" : x[3] === 2 ? "ˌ" : "") + x[0])
          .join("·")}`
      : "");
  stats.samples[name] = `UK ${fmt(built.uk)} | US ${fmt(built.us)}`;
}

// Examples from the framework that are not in the 11,000-word library:
// verify the algorithm itself with standard IPA, labelled as such.
const ALGORITHM_ONLY: { word: string; ipa: string; expected: string }[] = [
  { word: "done", ipa: "/dʌn/", expected: "done" },
  { word: "gone", ipa: "/ɡɒn/", expected: "gone" },
  { word: "bought", ipa: "/bɔːt/", expected: "bought" },
  { word: "brought", ipa: "/brɔːt/", expected: "brought" },
  { word: "muffin", ipa: "/ˈmʌfɪn/", expected: "muf·fin" },
  { word: "overcook", ipa: "/ˌəʊvəˈkʊk/", expected: "o·ver·cook" },
  { word: "worked", ipa: "/wɜːkt/", expected: "worked" },
  { word: "played", ipa: "/pleɪd/", expected: "played" },
  { word: "wanted", ipa: "/ˈwɒntɪd/", expected: "want·ed" },
  { word: "needed", ipa: "/ˈniːdɪd/", expected: "need·ed" },
  { word: "cats", ipa: "/kæts/", expected: "cats" },
  { word: "dogs", ipa: "/dɒɡz/", expected: "dogs" },
  { word: "books", ipa: "/bʊks/", expected: "books" },
  { word: "buses", ipa: "/ˈbʌsɪz/", expected: "bus·es" },
  { word: "watches", ipa: "/ˈwɒtʃɪz/", expected: "watch·es" },
  { word: "boxes", ipa: "/ˈbɒksɪz/", expected: "box·es" },
  {
    word: "internationalization",
    ipa: "/ˌɪntəˌnæʃənəlaɪˈzeɪʃən/",
    expected: "in·ter·na·tion·al·i·za·tion",
  },
];
for (const sample of ALGORITHM_ONLY) {
  const res = derivePhonics(sample.word, sample.ipa, { lexicon });
  const actual = res.syllables.map((x) => x.text ?? "").join("·");
  sampleChecklist.push({
    word: sample.word,
    inLibrary: false,
    expectedUk: sample.expected,
    actualUk: actual,
    actualUs: actual,
    irregularUk: res.degraded,
    irregularUs: res.degraded,
    pass: actual === sample.expected && !res.degraded,
    note: "not in 11,000-word library; algorithm check with standard IPA",
  });
}
const sampleSummary = {
  total: sampleChecklist.length,
  passed: sampleChecklist.filter((x) => x.pass).length,
  failed: sampleChecklist.filter((x) => !x.pass).map((x) => x.word),
};


// ---------- rule-attribution assertions ----------
interface RuleAssertion {
  word: string;
  accent: "uk" | "us";
  grapheme?: string;
  rule?: string;
  type?: string;
  altType?: string;
}
const RULE_ASSERTIONS: RuleAssertion[] = [
  { word: "have", accent: "uk", grapheme: "a", rule: "exception", type: "exception" },
  { word: "give", accent: "uk", grapheme: "i", rule: "exception", type: "exception" },
  { word: "live", accent: "uk", grapheme: "i", rule: "exception", type: "exception", altType: "vce" },
  { word: "love", accent: "uk", type: "exception" },
  { word: "come", accent: "uk", type: "exception" },
  { word: "some", accent: "uk", type: "exception" },
  { word: "cake", accent: "uk", grapheme: "e", rule: "magicE", type: "vce" },
  { word: "cube", accent: "uk", grapheme: "u", rule: "yodKeep" },
  { word: "rule", accent: "uk", grapheme: "u", rule: "yodDrop" },
  { word: "tune", accent: "uk", grapheme: "u", rule: "yodKeep" },
  { word: "tune", accent: "us", grapheme: "u", rule: "yodDrop" },
  { word: "pickle", accent: "uk", grapheme: "ck", rule: "ck", type: "consonantLe" },
  { word: "nation", accent: "uk", grapheme: "tion", rule: "tion" },
  { word: "vision", accent: "uk", grapheme: "sion", rule: "sion" },
  { word: "tension", accent: "uk", grapheme: "sion", rule: "sion" },
  { word: "picture", accent: "us", grapheme: "ture", rule: "ture" },
  { word: "school", accent: "uk", grapheme: "sch", rule: "chK" },
  { word: "machine", accent: "uk", grapheme: "ch", rule: "chSh" },
  { word: "night", accent: "uk", grapheme: "igh", rule: "igh" },
  { word: "laugh", accent: "uk", grapheme: "gh", rule: "ghF" },
  { word: "city", accent: "uk", grapheme: "c", rule: "softC" },
  { word: "giant", accent: "uk", grapheme: "g", rule: "softG" },
  { word: "get", accent: "uk", grapheme: "g", rule: "exception" },
  { word: "girl", accent: "uk", grapheme: "g", rule: "exception" },
  { word: "girl", accent: "uk", grapheme: "ir", rule: "rControlled" },
  { word: "sing", accent: "uk", grapheme: "ng", rule: "ng" },
  { word: "bank", accent: "uk", grapheme: "n", rule: "nk" },
  { word: "talk", accent: "uk", grapheme: "al", rule: "silent" },
  { word: "could", accent: "uk", grapheme: "l", rule: "silent" },
  { word: "back", accent: "uk", grapheme: "ck", rule: "ck" },
  { word: "match", accent: "uk", grapheme: "tch", rule: "tch" },
  { word: "bridge", accent: "uk", grapheme: "dge", rule: "dge" },
  { word: "teacher", accent: "uk", grapheme: "er", rule: "weakEr", type: "weak" },
  { word: "doctor", accent: "uk", grapheme: "or", rule: "weakEr", type: "weak" },
  { word: "dollar", accent: "uk", grapheme: "ar", rule: "weakEr", type: "weak" },
  { word: "fork", accent: "uk", grapheme: "or", rule: "rControlled", type: "rControlled" },
  { word: "car", accent: "uk", grapheme: "ar", rule: "rControlled" },
  { word: "bird", accent: "uk", grapheme: "ir", rule: "rControlled" },
  { word: "break", accent: "uk", grapheme: "ea", rule: "eaMulti" },
  { word: "head", accent: "uk", grapheme: "ea", rule: "eaMulti" },
  { word: "moon", accent: "uk", grapheme: "oo", rule: "ooMulti" },
  { word: "book", accent: "uk", grapheme: "oo", rule: "ooMulti" },
  { word: "out", accent: "uk", grapheme: "ou", rule: "ouMulti" },
  { word: "snow", accent: "uk", grapheme: "ow", rule: "owMulti" },
  { word: "banana", accent: "uk", grapheme: "a", rule: "schwa", type: "weak" },
  { word: "ago", accent: "uk", grapheme: "a", rule: "schwa", type: "weak" },
  { word: "rabbit", accent: "uk", grapheme: "bb", rule: "double" },
  { word: "happy", accent: "uk", grapheme: "pp", rule: "double" },
  { word: "information", accent: "uk", grapheme: "tion", rule: "tion" },
  { word: "education", accent: "us", grapheme: "tion", rule: "tion" },
];
const ruleAssertionResults = RULE_ASSERTIONS.map((a) => {
  const built = builtByWord.get(a.word)?.[a.accent];
  let pass = false;
  let detail = "not in library";
  if (built) {
    const units = built.enc[2] ?? [];
    const types = built.enc[1].map((x) => x[6]);
    const altTypes = built.enc[3]?.[1].map((x) => x[6]) ?? [];
    pass = true;
    if (a.grapheme && a.rule) {
      const hit = units.some(
        (u) => u[0].toLowerCase() === a.grapheme && u[4] === a.rule,
      );
      if (!hit) pass = false;
      detail = units.map((u) => `${u[0]}:${u[4] ?? "-"}`).join(" ");
    }
    if (a.type && !types.includes(a.type)) pass = false;
    if (a.altType && !altTypes.includes(a.altType)) pass = false;
    if (!a.grapheme) detail = `types=${types.join("/")}`;
  }
  return { ...a, pass, detail };
});
const ruleAssertionSummary = {
  total: ruleAssertionResults.length,
  passed: ruleAssertionResults.filter((x) => x.pass).length,
  failed: ruleAssertionResults.filter((x) => !x.pass),
};

// ---------- write outputs ----------
const json = JSON.stringify({ w: wordsOut, c: chunksOut, p: patternsOut });
const gz = gzipSync(Buffer.from(json, "utf8"), { level: 9 });
const b64 = gz.toString("base64");
const lines: string[] = [];
for (let i = 0; i < b64.length; i += 100) lines.push(b64.slice(i, i + 100));
const header = `// Static phonics dataset, precomputed offline by
// scripts/generate-phonics.ts from the library's own UK/US IPA:
// syllable spelling + IPA fragment + stress (1 primary / 2 secondary /
// 0 none) + core vowel-combination range + syllable type (closed /
// open / vce / vowelTeam / rControlled / consonantLe / weak /
// syllabic / other) + letter tiles per word, and per-word syllable
// parts per chunk. Syllable count, nuclei, weak forms and stress come
// from IPA; spelling rules only assist alignment and boundary choice
// (checked vowels close, blends onset, digraphs intact, consonant+le
// own syllable, hiatus separate, compound/affix boundaries preserved
// where they coincide). Irregular spellings (library-marked
// 音形不规则词, failed validation, or too-irregular alignment) carry
// irregular=1 and no letter tiles. The client renders these records
// directly — no phonics computation on device.
// Coverage: ${stats.words} words, ${stats.chunks} chunks, ${stats.patterns} sentence patterns; irregular
// UK ${stats.irregularUk} / US ${stats.irregularUs} (library-marked
// ${stats.markedIrregular}). Gzip + base64, decoded once on first use.
`;
writeFileSync(
  new URL("../server/src/phonics-data.ts", import.meta.url),
  header +
    "export const PHONICS_B64 =\n" +
    lines.map((l, i) => `  "${l}"${i === lines.length - 1 ? ";" : " +"}`).join("\n") +
    "\n",
);
const report = {
  ...stats,
  changedVsV17: changed,
  stressSuffixAudit,
  ruleAssertionSummary,
  sampleSummary,
  jsonBytes: Buffer.byteLength(json),
  gzipBytes: gz.length,
  failureExamples,
  irregularExamples,
};
writeFileSync(
  new URL("./phonics-report.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n",
);
const auditReport = {
  generatedFrom:
    "11,000-word library UK/US IPA (ground truth) + offline rule alignment; no external dictionary syllabification data",
  totals: {
    words: stats.words,
    chunks: stats.chunks,
    passedUk: stats.passedUk,
    passedUs: stats.passedUs,
    irregularUk: stats.irregularUk,
    irregularUs: stats.irregularUs,
    irregularBoth: stats.irregularBoth,
    libraryMarkedIrregular: stats.markedIrregular,
    markedButAlignsRegularlyUk: stats.markedButAlignsRegularlyUk,
    markedButAlignsRegularlyUs: stats.markedButAlignsRegularlyUs,
    degradedUk: stats.degradedUk,
    degradedUs: stats.degradedUs,
    unmarkedDegradedUk: stats.unmarkedDegradedUk,
    unmarkedDegradedUs: stats.unmarkedDegradedUs,
    altPronunciations: stats.altPronunciations,
    chunkPartsUk: stats.chunkPartsUk,
    chunkPartsUs: stats.chunkPartsUs,
    chunkIrregularPartsUk: stats.chunkIrregularPartsUk,
    chunkIrregularPartsUs: stats.chunkIrregularPartsUs,
    patterns: stats.patterns,
    patternPartsUk: stats.patternPartsUk,
    patternPartsUs: stats.patternPartsUs,
    patternIrregularPartsUk: stats.patternIrregularPartsUk,
    patternIrregularPartsUs: stats.patternIrregularPartsUs,
    phraseFallbackChunks: stats.phraseFallbackChunks,
    phraseFallbackPlainTokens: stats.phraseFallbackPlainTokens,
  },
  changedVsV17: changed,
  validationFailures: stats.validationFailures,
  failureExamples,
  irregularReasonsUk: stats.irregularReasonsUk,
  irregularReasonsUs: stats.irregularReasonsUs,
  irregularExamples,
  featureCountsUk: stats.featureCountsUk,
  featureCountsUs: stats.featureCountsUs,
  typeCountsUk: stats.typeCountsUk,
  typeCountsUs: stats.typeCountsUs,
  ruleCountsUk: stats.ruleCountsUk,
  ruleCountsUs: stats.ruleCountsUs,
  magicEExceptionWords: stats.magicEExceptionWords,
  oughWords: stats.oughWords,
  consonantLeCases: stats.consonantLeCases,
  phonemeInventoryUk: stats.phonemeInventoryUk,
  phonemeInventoryUs: stats.phonemeInventoryUs,
  stressSuffixAudit,
  ruleAssertionSummary,
  morphologyBoundaries: {
    satisfied: stats.morphologyBoundariesSatisfied,
    unsatisfied: stats.morphologyBoundariesUnsatisfied,
    note: "Morphology boundaries are advisory; syllable boundaries need not coincide (beau·ti·ful).",
  },
  chunkIrregularExamples: stats.chunkIrregularExamples,
  chunkFailureExamples: stats.chunkFailureExamples,
  sampleSummary,
  sampleChecklist,
  limitations: [
    "No external dictionary syllabification ground truth was introduced; individual orthographic boundaries may differ from a particular dictionary, while nuclei, stress and IPA fragments follow library IPA.",
    "Library-marked 音形不规则词 stay irregular in the UI even when alignment succeeds, per the user's earlier instruction not to force-split them.",
    "Compressed weak forms follow library IPA syllable count (comfortable, chocolate, different, every, business, vegetable, interesting).",
    "Ambisyllabic intervocalic consonants are displayed with the closed preceding syllable where spelling/morphology requires a coda (teach·er, cab·in); the IPA fragment follows the same boundary.",
  ],
  jsonBytes: Buffer.byteLength(json),
  gzipBytes: gz.length,
};
writeFileSync(
  new URL("./phonics-audit-report.json", import.meta.url),
  JSON.stringify(auditReport, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      totals: auditReport.totals,
      changedVsV17: changed,
      validationFailures: stats.validationFailures,
      irregularReasonsUk: stats.irregularReasonsUk,
      irregularReasonsUs: stats.irregularReasonsUs,
      featureCountsUk: stats.featureCountsUk,
      typeCountsUk: stats.typeCountsUk,
      ruleCountsUk: stats.ruleCountsUk,
      ruleCountsUs: stats.ruleCountsUs,
      magicEExceptionWords: stats.magicEExceptionWords,
      oughWords: stats.oughWords,
      consonantLeCases: stats.consonantLeCases,
      sampleSummary,
      ruleAssertionSummary: {
        total: ruleAssertionSummary.total,
        passed: ruleAssertionSummary.passed,
        failed: ruleAssertionSummary.failed.map((f) => `${f.word} ${f.accent} ${f.grapheme ?? ""} ${f.rule ?? f.type ?? ""} :: ${f.detail}`),
      },
      stressSuffixAudit: Object.fromEntries(
        Object.entries(stressSuffixAudit).map(([k, v]) => [
          k,
          { total: v.total, match: v.match, conflicts: v.conflicts.slice(0, 5) },
        ]),
      ),
      jsonBytes: report.jsonBytes,
      gzipBytes: report.gzipBytes,
    },
    null,
    2,
  ),
);
