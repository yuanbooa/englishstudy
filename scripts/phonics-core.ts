/**
 * BUILD-TIME ONLY. Offline batch derivation of the static phonics dataset
 * (scripts/generate-phonics.ts -> server/src/phonics-data.ts). The client
 * never runs this: it renders the precomputed records it receives.
 *
 * Natural-phonics （自然拼读） derivation from the library's real IPA.
 *
 * Nothing here invents a pronunciation: the phoneme sequence, syllable
 * count and stress all come from the stored UK/US IPA of the word.
 * Three steps:
 *
 * 1. Phoneme tokenisation of the IPA (affricates tʃ/dʒ, diphthongs,
 *    long vowels, r-coloured vowels are single phonemes; ˈ/ˌ record
 *    which syllable carries primary/secondary stress).
 * 2. Syllabification: vowel phonemes are syllable nuclei (plus syllabic
 *    l/m/n, e.g. the final -ble of comfortable). Consonants between two
 *    nuclei go to the following syllable as far as English onset
 *    phonotactics allow (maximal-onset principle), the rest stay as coda.
 * 3. Grapheme↔phoneme alignment: dynamic programming over (letter,
 *    phoneme) positions, scored by a table of English spelling→sound
 *    rules (digraphs ch/sh/th/ph, vowel teams ea/ai/oa, -tion/-sion/
 *    -ture suffix blocks, silent e, doubled consonants, soft c/g,
 *    r-controlled vowels, …). Each unit gets a cost: 0 = canonical
 *    rule, higher = rarer/irregular. If the best alignment is too
 *    irregular (colonel, choir, aisle-style spellings), the result is
 *    "degraded": the UI shows the syllable-coloured phoneme string only
 *    and no letter tiles, rather than teaching a wrong correspondence.
 *
 * Results are cached per (word, IPA) so accent switches re-derive from
 * the other accent's IPA and repeat renders are free.
 */

export interface PhonemeInfo {
  symbol: string;
  isVowel: boolean;
  /** Index of the syllable this phoneme belongs to. */
  syllable: number;
}

export interface PhonicsUnit {
  /** Letters as they appear in the word (original case). */
  grapheme: string;
  /** Phoneme symbols this grapheme realises; empty = silent letters. */
  phonemes: string[];
  /** Syllable the unit is displayed in. */
  syllable: number;
  kind: "vowel" | "consonant" | "silent";
  cost: number;
  /** Rule-attribution code (magicE / exception / rControlled / tion / …)
   *  for the expanded tile layer: which of the 20 core rules this
   *  letter block hits, so a misreading can be traced to its rule. */
  rule?: string;
}

export interface PhonicsLetter {
  ch: string;
  kind: "vowel" | "consonant" | "silent";
}

export type SyllableType =
  | "closed"
  | "open"
  | "vce"
  | "vowelTeam"
  | "rControlled"
  | "consonantLe"
  | "weak"
  | "syllabic"
  | "exception"
  | "other";

export interface PhonicsSyllable {
  /** Spelling of the syllable (approximate when degraded), or null. */
  text: string | null;
  /** Per-letter kinds for headword colouring (empty when degraded). */
  letters: PhonicsLetter[];
  /** Compact per-letter kinds: v=vowel core, c=consonant, s=silent. */
  kinds: string;
  /** Core vowel / letter-combination range within text; -1 when none. */
  coreStart: number;
  coreEnd: number;
  phonemes: string[];
  stress: "primary" | "secondary" | null;
  /** Phonics syllable type (six teaching types + weak/syllabic/other). */
  type: SyllableType;
}

export interface DeriveOptions {
  /** Library word_type, used only to recognise transparent compounds. */
  wordType?: string;
  /** Lowercase library lexicon for compound / affix boundary checks. */
  lexicon?: ReadonlySet<string>;
  /** Hyphenated spelling or otherwise known compound. */
  compoundHint?: boolean;
}

export interface PhonicsResult {
  word: string;
  /** Cleaned IPA actually used (first listed pronunciation). */
  ipa: string;
  phonemes: PhonemeInfo[];
  syllables: PhonicsSyllable[];
  /** Letter-tile alignment, or null when degraded (show phonemes only). */
  units: PhonicsUnit[] | null;
  /** Mean rule cost of the alignment (lower = more regular spelling). */
  meanCost: number;
  maxCost: number;
  silentCount: number;
  degraded: boolean;
  /** Boundary/feature tags for the offline audit report. */
  audit: {
    boundaries: string[];
    features: string[];
    morphologyBoundaries: number[];
    /** Rule-attribution codes present on the letter tiles. */
    rules: string[];
  };
}

export const VOWEL_PHONEMES = new Set([
  "iː", "ɪ", "e", "æ", "ɑː", "ɒ", "ɔː", "ʊ", "uː", "ʌ", "ɜː", "ə",
  "eɪ", "aɪ", "ɔɪ", "əʊ", "oʊ", "aʊ", "ɪə", "eə", "ʊə",
  "ɚ", "ɝ", "ɝː", "i", "u", "ɑ", "ɔ", "ɜ",
]);

const MULTI_PHONEMES = [
  "tʃ", "dʒ",
  "eɪ", "aɪ", "ɔɪ", "əʊ", "oʊ", "aʊ", "ɪə", "eə", "ʊə",
  "iː", "ɑː", "ɔː", "ɜː", "uː", "ɝː", "ɜr", "ɝr",
];

interface TokenisedIpa {
  phonemes: string[];
  /** phoneme index -> stress level starting at that phoneme */
  stressAt: Map<number, "primary" | "secondary">;
  cleaned: string;
}

/** First pronunciation only; optional (r) kept; diacritics stripped. */
export function cleanIpa(ipa: string): string {
  const first = (ipa.split(";")[0] ?? "").trim();
  return first
    .replace(/[/[\]]/g, "")
    .replace(/[()]/g, "")
    .replace(/\./g, "") // 3 entries carry syllable dots (clumsy, evil…)
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function tokeniseIpa(ipa: string): TokenisedIpa {
  const cleaned = cleanIpa(ipa).replace(/\s+/g, "");
  const phonemes: string[] = [];
  const stressAt = new Map<number, "primary" | "secondary">();
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i] ?? "";
    if (ch === "ˈ" || ch === "ˌ") {
      stressAt.set(phonemes.length, ch === "ˈ" ? "primary" : "secondary");
      i += 1;
      continue;
    }
    const multi = MULTI_PHONEMES.find((m) => cleaned.startsWith(m, i));
    if (multi) {
      // A few US entries write the r-coloured vowel as ɜr (outskirts,
      // overturn); normalise it to the single nucleus ɝː.
      phonemes.push(multi === "ɜr" || multi === "ɝr" ? "ɝː" : multi);
      i += multi.length;
    } else if (ch === "ː") {
      // stray length mark (e.g. after a diphthong) — attach to previous
      const prev = phonemes[phonemes.length - 1];
      if (prev) phonemes[phonemes.length - 1] = prev + "ː";
      i += 1;
    } else {
      phonemes.push(ch === "g" ? "ɡ" : ch);
      i += 1;
    }
  }
  return { phonemes, stressAt, cleaned };
}

/** Legal multi-consonant onsets (maximal-onset syllabification). */
const LEGAL_ONSETS = new Set([
  "pl", "pr", "bl", "br", "tr", "dr", "kl", "kr", "ɡl", "ɡr",
  "fl", "fr", "θr", "ʃr", "sl", "sm", "sn", "sp", "st", "sk", "sw",
  "tw", "kw", "dw", "ɡw", "ʃw", "ʒw", "pj", "bj", "tj", "dj", "kj", "ɡj", "fj", "vj", "mj",
  "nj", "lj", "sj", "zj", "hj", "ʒr", "ʃl", "ʃm", "ʃn", "ʃp", "ʃt", "ʃk", "ts", "dz",
  "spl", "spr", "str", "skr", "skw", "spj", "stj", "skj", "sf", "θw", "skl", "fw",
]);

export function isLegalOnset(cluster: string[]): boolean {
  if (cluster.length === 1) return cluster[0] !== "ŋ";
  return LEGAL_ONSETS.has(cluster.join(""));
}

interface Syllabified {
  phonemes: PhonemeInfo[];
  syllables: { phonemeIdx: number[]; stress: "primary" | "secondary" | null }[];
  nuclei: number[];
  boundaryTags: string[];
  morphologyBoundaries: number[];
  morphologyDetails: MorphBoundary[];
}

function syllabify(
  tok: TokenisedIpa,
  wordLower: string,
  alignment: Alignment | null,
  options: DeriveOptions,
): Syllabified | null {
  const { phonemes, stressAt } = tok;
  // Nuclei: vowel phonemes, plus a final syllabic l/m/n (optionally
  // before plural s/z) with no vowel after it: beautiful …f·l,
  // pencil …s·l, puzzles …z·l·z. A schwa before l/m/n (button,
  // sudden, table) is already a vowel nucleus, not syllabic.
  const nuclei: number[] = [];
  phonemes.forEach((p, idx) => {
    if (VOWEL_PHONEMES.has(p)) nuclei.push(idx);
  });
  for (let idx = phonemes.length - 1; idx >= 0; idx--) {
    const p = phonemes[idx] ?? "";
    // Syllabic l/m/n may be final, before plural s/z, or before a
    // final t/d in compressed IPA (present /ˈpreznt/, student
    // /ˈstjuːdnt/, important /ɪmˈpɔːtnt/).
    if (p === "s" || p === "z" || p === "t" || p === "d") continue;
    if ((p === "l" || p === "m" || p === "n") && idx > 0) {
      const prev = phonemes[idx - 1] ?? "";
      const after = phonemes.slice(idx + 1);
      const afterHasVowel = after.some((q) => VOWEL_PHONEMES.has(q));
      const afterOnlyFinalConsonant = after.every((q) =>
        ["s", "z", "t", "d"].includes(q),
      );
      const sonorant = ["r", "l", "m", "n", "ŋ", "w", "j"].includes(prev);
      if (
        !VOWEL_PHONEMES.has(prev) &&
        !sonorant &&
        !afterHasVowel &&
        afterOnlyFinalConsonant
      ) {
        if (!nuclei.includes(idx)) nuclei.push(idx);
      }
    }
    break;
  }
  nuclei.sort((a, b) => a - b);
  if (nuclei.length === 0) return null;

  // Stress belongs to a nucleus: ˈ/ˌ is written before the syllable
  // onset, so map each mark to the next nucleus at/after it. This
  // keeps stress correct when an ambisyllabic consonant is shown as
  // the coda of the preceding closed syllable (cab·in, teach·er).
  const nucleusStress: ("primary" | "secondary" | null)[] = nuclei.map(() => null);
  for (const [at, level] of stressAt) {
    let target = nuclei.findIndex((n) => n >= at);
    if (target < 0) target = nuclei.length - 1;
    if (target >= 0) nucleusStress[target] = level;
  }
  if (nuclei.length === 1 && nucleusStress[0] === null) {
    nucleusStress[0] = "primary";
  }
  // A few IPA entries omit ˈ on triphthong monosyllables (our /aʊə/,
  // flour, sire) which syllabify as two nuclei; stress sits on the first.
  if (nuclei.length > 1 && !nucleusStress.some((x) => x !== null)) {
    nucleusStress[0] = "primary";
  }

  const chosen = chooseBoundaries(
    wordLower,
    phonemes,
    nuclei,
    nucleusStress,
    alignment,
    options,
  );
  const starts = chosen.starts;

  const syllables = starts.map((start, s) => {
    const end = starts[s + 1] ?? phonemes.length;
    const idxs: number[] = [];
    for (let k = start; k < end; k++) idxs.push(k);
    return { phonemeIdx: idxs, stress: nucleusStress[s] ?? null };
  });
  const infos: PhonemeInfo[] = phonemes.map((symbol, idx) => {
    let syllable = 0;
    starts.forEach((start, s) => {
      if (idx >= start) syllable = s;
    });
    return { symbol, isVowel: VOWEL_PHONEMES.has(symbol), syllable };
  });
  return {
    phonemes: infos,
    syllables,
    nuclei,
    boundaryTags: chosen.tags,
    morphologyBoundaries: chosen.morphologyBoundaries,
    morphologyDetails: chosen.morphologyDetails,
  };
}

/**
 * Boundary choice between two nuclei.
 *
 * A syllable is a speech unit (onset + nucleus + coda); the spelling
 * split is an aid to reading it, not a letter-counting exercise.
 * The IPA therefore fixes the nuclei, count and stress, while the
 * boundary is chosen by English syllable structure:
 *  - a stressed checked vowel (ɪ e æ ʌ ɒ ʊ) needs a coda:
 *    cab·in, lem·on, hab·it, prob·lem, fam·i·ly, ac·tiv·i·ty;
 *  - a long vowel / diphthong may end an open syllable:
 *    pa·per, ti·ger, mu·sic, se·cret, a·pron, a·gree;
 *  - a legal blend may be the next onset (se·cret, ex·tra,
 *    com·plete), but a transparent compound/affix boundary wins
 *    over maximal onset (bed·room, dis·like, mis·take, teach·er);
 *  - digraphs (sh/ch/th/ph/wh/ck/ng) are never split;
 *  - -tion/-sion/-cial/-tial/-cious/-tious/-ture/-sure blocks and
 *    final consonant+le start their own syllable;
 *  - adjacent nuclei are hiatus (cre·ate, li·on, qui·et, po·em).
 * An intervocalic consonant after a stressed checked vowel is
 * ambisyllabic in fluent speech; it is shown with the preceding
 * closed syllable so spelling and IPA fragment stay aligned.
 */

const CHECKED_VOWELS = new Set(["ɪ", "e", "æ", "ʌ", "ɒ", "ʊ"]);
const LONG_OR_DIPHTHONG = new Set([
  "iː", "ɑː", "ɔː", "ɜː", "uː", "eɪ", "aɪ", "ɔɪ", "əʊ", "oʊ", "aʊ",
  "ɪə", "eə", "ʊə", "ɝː", "i", "u",
]);
const OPEN_CHECKED_EXCEPTIONS = new Set(["banana", "cafe", "taco", "rhythm"]);
const ABLE_BOUNDARY_EXCEPTIONS = new Set([
  "capable", "portable", "reusable", "vegetable", "timetable",
]);
const ER_BOUNDARY_EXCEPTIONS = new Set(["later"]);

type MorphKind = "compound" | "prefix" | "suffix" | "suffixBlock" | "consonantLe";
interface MorphBoundary {
  pos: number;
  weight: number;
  kind: MorphKind;
}

const COMPOUND_HEADS = new Set([
  "room", "ball", "light", "house", "work", "shop", "store", "case",
  "shelf", "bag", "card", "brush", "paste", "stairs", "side", "land",
  "town", "city", "field", "yard", "ground", "way", "path", "line",
  "point", "board", "paper", "market", "mate", "friend", "child",
  "children", "father", "mother", "parent", "son", "daughter",
  "sister", "brother", "boy", "girl", "lady", "lord", "king", "queen",
  "ship", "boat", "plane", "car", "bus", "train", "bike", "road",
  "street", "bridge", "park", "garden", "school", "class", "teacher",
  "student", "body", "one", "thing", "where", "self", "selves", "man",
  "woman", "men", "women", "day", "book", "hood", "ship", "ness",
  "ful", "less", "ment", "able", "ible", "ity", "tion", "sion",
]);

const KNOWN_COMPOUND_SPLITS: Record<string, number> = {
  christmas: 6, holiday: 4, tomorrow: 2, today: 2, tonight: 2,
  policeman: 6, businessman: 8, supermarket: 5, newspaper: 4,
  grandfather: 5, grandmother: 5, grandparent: 5, everybody: 5,
  anyone: 3, anything: 3, somebody: 4, something: 4, countryside: 7,
  dishwasher: 4, classmate: 5, weekend: 4, birthday: 5,
  strawberry: 5, butterfly: 6, pineapple: 4, pancake: 3,
  cupboard: 3, breakfast: 5, firefighter: 4, snowman: 4,
  postman: 4, chairman: 5, spokesman: 6, craftsman: 6,
  nevertheless: 5, however: 3, whatever: 4, whenever: 4,
  wherever: 5, whoever: 3, moreover: 4, therefore: 5,
  meanwhile: 4, otherwise: 5, likewise: 4, clockwise: 5,
  lengthwise: 6, understand: 5, overcome: 4, lawyer: 3,
};

function stemVariants(stem: string): string[] {
  const out = new Set<string>([stem, `${stem}e`]);
  if (stem.endsWith("i")) out.add(`${stem.slice(0, -1)}y`);
  if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
    out.add(stem.slice(0, -1));
  }
  if (stem.startsWith("un") && stem.length > 4) out.add(stem.slice(2));
  return [...out];
}

function isStem(stem: string, lexicon?: ReadonlySet<string>): boolean {
  if (!lexicon || stem.length < 2) return false;
  return stemVariants(stem).some((v) => lexicon.has(v));
}

function morphologyBoundaries(
  word: string,
  options: DeriveOptions,
): MorphBoundary[] {
  const out: MorphBoundary[] = [];
  const add = (pos: number, weight: number, kind: MorphKind) => {
    if (pos <= 0 || pos >= word.length) return;
    const existing = out.find((b) => b.pos === pos);
    if (existing) {
      if (weight > existing.weight) {
        existing.weight = weight;
        existing.kind = kind;
      }
    } else {
      out.push({ pos, weight, kind });
    }
  };
  const lexicon = options.lexicon;

  // Final consonant+le is its own syllable, by case:
  //  single consonant+le cuts before it (ta·ble, sim·ple, cir·cle);
  //  doubled consonant+le cuts between the pair (lit·tle, bub·ble);
  //  -ckle cuts before ck, ck never splits (pick·le, tack·le);
  //  -stle cuts before the silent t (cas·tle, hus·tle).
  if (/[^aeiouy]le$/.test(word) && word.length >= 4) {
    add(word.endsWith("ckle") ? word.length - 4 : word.length - 3, 85, "consonantLe");
  }

  // Suffix blocks that start a syllable as a whole.
  const blocks = [
    "cious", "tious", "cial", "tial", "cian", "tian", "tion", "sion",
    "ture", "sure", "xious", "xion", "xial",
    "tiation", "ciation", "siation", "giation",
    "tiate", "ciate", "siate", "giate",
  ];
  for (const block of blocks) {
    let from = 1;
    for (;;) {
      const idx = word.indexOf(block, from);
      if (idx < 0) break;
      // conscious: scious covers it; cious inside must not compete.
      if (block === "cious" && word[idx - 1] === "s") {
        from = idx + block.length;
        continue;
      }
      // anxious: boundary is anx·ious, before the i, not before x.
      add(block.startsWith("x") ? idx + 1 : idx, 85, "suffixBlock");
      from = idx + block.length;
    }
  }
  // -ous starts the weak syllable: cu·ri·ous, ob·vi·ous, se·ri·ous.
  for (const match of word.matchAll(/(?<=[ie])ous(?=ly$|$)/g)) {
    const idx = match.index ?? 0;
    // cious/tious/xious/scious blocks already cover these.
    if (/[ctx]i$/.test(word.slice(0, idx))) continue;
    add(idx, 65, "suffixBlock");
  }
  // fashion / cushion: shion behaves like the -sion block.
  if (word.endsWith("shion") && word.length > 5) {
    add(word.length - 5, 70, "suffixBlock");
  }

  // Transparent suffixes: the stem-final consonant closes the stem
  // syllable (teach·er, writ·ing, ex·cit·ed, quick·ly, kind·ness,
  // help·ful, care·less, move·ment, a·vail·a·ble).
  const suffixes: { suffix: string; weight: number }[] = [
    { suffix: "ness", weight: 90 },
    { suffix: "less", weight: 90 },
    { suffix: "ment", weight: 90 },
    { suffix: "ful", weight: 90 },
    { suffix: "ing", weight: 90 },
    { suffix: "ed", weight: 90 },
    { suffix: "ly", weight: 90 },
    { suffix: "er", weight: 90 },
    { suffix: "est", weight: 90 },
    { suffix: "or", weight: 85 },
    { suffix: "able", weight: 55 },
  ];
  for (const { suffix, weight } of suffixes) {
    if (!word.endsWith(suffix) || word.length <= suffix.length + 1) continue;
    const stem = word.slice(0, word.length - suffix.length);
    if (suffix === "able" && ABLE_BOUNDARY_EXCEPTIONS.has(word)) continue;
    if (suffix === "er" && ER_BOUNDARY_EXCEPTIONS.has(word)) continue;
    if (word === "lawyer" && suffix === "er") {
      add(3, 90, "suffix");
      continue;
    }
    const stemOk =
      isStem(stem, lexicon) ||
      (suffix === "able" &&
        stem.length >= 4 &&
        /[vlns]$/.test(stem)) ||
      ((suffix === "ful" || suffix === "less" || suffix === "ness") &&
        stem.length >= 3) ||
      (suffix === "est" && stem.length >= 3) ||
      (suffix === "or" && stem.length >= 3 && /(ct|ss|th|il|ay|it)$/.test(stem));
    if (stemOk) {
      if (suffix === "or") {
        // Latinate -or starts with the stem-final consonant as onset:
        // vis·i·tor, ac·tor, doc·tor, au·thor, tai·lor. This differs
        // from agent -er, where the stem stays closed (teach·er).
        let onsetLetters = 0;
        if (/(sh|ch|th|ph|ck|ng)$/.test(stem)) onsetLetters = 2;
        else if (/[^aeiouy]$/.test(stem)) onsetLetters = 1;
        add(stem.length - onsetLetters, weight, "suffix");
      } else {
        // Doubled consonant before -er/-ing/-ed/-est splits between
        // the pair: din·ner, be·gin·ner, run·ning, big·gest (not
        // dinn·er). Other suffixes keep the stem closed (teach·er).
        let pos = stem.length;
        if (
          (suffix === "er" || suffix === "ing" || suffix === "ed" || suffix === "est") &&
          stem.length >= 2 &&
          stem[stem.length - 1] === stem[stem.length - 2] &&
          !VOWEL_LETTERS.has(stem[stem.length - 1] ?? "")
        ) {
          pos -= 1;
        }
        add(pos, weight, "suffix");
      }
    }
  }

  // Internal weak -er- is a syllable of its own: cam·er·a,
  // gen·er·al, sev·er·al, fed·er·al, av·er·age, tol·er·ance.
  // (Natural nat·u·ral keeps r as onset of -ral, so -ur- is excluded.)
  for (const match of word.matchAll(/[^aeiou]er(?=a|al|age|ance|ence|ent|ant|ate|ation)/g)) {
    add((match.index ?? 0) + 3, 65, "suffix");
  }
  // Weak -al- before a vowel syllable closes: na·tion·al·i·ty,
  // in·ter·na·tion·al·i·za·tion (not a·li·ty).
  for (const match of word.matchAll(/(?:al|el|il)(?=ity|ization|isation|ize|ise|ist|ism)/g)) {
    add((match.index ?? 0) + 2, 65, "suffix");
  }
  // ig·nor·ance, ap·pear·ance: weak or/ear before -ance/-ence.
  for (const match of word.matchAll(/[^aeiou](?:or|ear)(?=ance|ence|ent|ant)/g)) {
    add((match.index ?? 0) + (match[0].length), 65, "suffix");
  }

  // Prefixes. Transparent ones are strong; the Latinate weak ones
  // (de-/be-/com-/con-/pro-/per-/in-/im-) are only a preference, so
  // a stressed checked vowel can still close its syllable
  // (rec·i·pe, reg·u·lar, rel·e·vant).
  const strongPrefixes = [
    "counter", "under", "over", "inter", "trans", "super", "anti",
    "non", "fore", "out", "dis", "mis", "pre", "sub", "un", "re",
    "down", "extra", "hyper", "mid", "mini", "multi", "off", "post",
    "semi", "tele", "ultra", "up", "vice", "well", "ex",
  ];
  const weakPrefixes = [
    "com", "con", "col", "cor", "pro", "per", "de", "be", "in", "im",
    "il", "ir", "ab", "ad", "af", "ag", "al", "an", "ap", "ar", "as",
    "at", "auto", "bi", "co", "for", "a",
  ];
  for (const prefix of strongPrefixes) {
    if (!word.startsWith(prefix) || word.length <= prefix.length + 2) continue;
    const stem = word.slice(prefix.length);
    if (prefix === "un" && /^(iform|ion|ique|it|ite|ited|iverse|iversity|cle|til)/.test(stem)) continue;
    if (prefix === "re" && /^(ady|al|ality|alize|ally|ason|asonable|cent|cipe|staurant)$/.test(stem)) continue;
    // official / office / offer are not off- compounds.
    if (prefix === "off" && /^[ie]/.test(stem)) continue;
    if (isStem(stem, lexicon) || stem.length >= 4) {
      add(prefix.length, 50, "prefix");
    }
  }
  for (const prefix of weakPrefixes) {
    if (!word.startsWith(prefix) || word.length <= prefix.length + 2) continue;
    const stem = word.slice(prefix.length);
    if (prefix === "a" && !/^[bcdfghjklmnpqrstvwxz]/.test(stem)) continue;
    if (prefix === "be" && stem.startsWith("autiful")) continue;
    if (isStem(stem, lexicon) || stem.length >= 4) {
      add(prefix.length, 10, "prefix");
    }
  }

  // Compounds keep the component boundary: bed·room, foot·ball,
  // class·room, note·book, basket·ball, bath·room, dish·wash·er.
  const known = KNOWN_COMPOUND_SPLITS[word];
  if (known !== undefined) add(known, 95, "compound");
  const compoundLike =
    options.wordType === "合成词" ||
    options.compoundHint === true ||
    /(body|one|thing|where|self|selves|man|woman|men|women|day|room|book|ball|light|house|work|shop|store|case|shelf|bag|card|brush|paste|stairs|side|land|town|city|field|yard|ground|way|path|line|point|board|paper|market|mate|friend|child|children|father|mother|parent|hood)$/.test(word);
  if (lexicon && compoundLike && word.length >= 5) {
    let best: { pos: number; score: number } | null = null;
    for (let pos = 2; pos <= word.length - 2; pos++) {
      const left = word.slice(0, pos);
      const right = word.slice(pos);
      if (!lexicon.has(left) || !lexicon.has(right)) continue;
      let score = Math.min(left.length, right.length) * 4;
      if (COMPOUND_HEADS.has(right)) score += 30;
      if (left.length >= 3 && right.length >= 3) score += 20;
      if (options.wordType === "合成词" || options.compoundHint) score += 40;
      if (!best || score > best.score) best = { pos, score };
    }
    if (best && best.score >= 45) add(best.pos, 95, "compound");
  }

  return out;
}

function chooseBoundaries(
  word: string,
  phonemes: string[],
  nuclei: number[],
  nucleusStress: ("primary" | "secondary" | null)[],
  alignment: Alignment | null,
  options: DeriveOptions,
): {
  starts: number[];
  tags: string[];
  morphologyBoundaries: number[];
  morphologyDetails: MorphBoundary[];
} {
  const morph = morphologyBoundaries(word, options);
  const starts: number[] = [0];
  const tags: string[] = [];

  const unitAtPhoneme = (idx: number) =>
    alignment?.units.find((u) => idx >= u.phonemeStart && idx < u.phonemeEnd);
  // Letter range a phoneme boundary can correspond to, allowing for
  // silent letters and graphemes that straddle the boundary.
  const letterRange = (boundary: number): [number, number] => {
    if (!alignment) return [0, word.length];
    // A grapheme whose sounds straddle the boundary (tion ʃ|ən,
    // cial ʃ|əl, en ə|n, cc k|s) can only place the spelling
    // boundary inside itself; it must not claim a morphology
    // boundary at its start (na·tion·al, spe·cial, lis·ten·er).
    for (const u of alignment.units) {
      if (u.phonemeStart < boundary && boundary < u.phonemeEnd) {
        return [u.start + 1, Math.max(u.start + 1, u.end - 1)];
      }
    }
    let lo = 0;
    let hi = word.length;
    for (const u of alignment.units) {
      if (u.phonemeEnd <= boundary) lo = Math.max(lo, u.end);
      if (u.phonemeStart >= boundary) hi = Math.min(hi, u.start);
      // A doubled consonant is one phoneme for two letters; the
      // spelling boundary falls between the pair (rab·bit), except
      // where morphology keeps the pair together (class·room,
      // suc·cess·ful) — that is handled when spelling is assigned.
      const grapheme = word.slice(u.start, u.end);
      if (
        grapheme.length === 2 &&
        grapheme[0] === grapheme[1] &&
        !VOWEL_LETTERS.has(grapheme[0] ?? "") &&
        u.phonemeEnd - u.phonemeStart === 1 &&
        (u.phonemeStart === boundary || u.phonemeEnd === boundary)
      ) {
        lo = Math.min(lo, u.start + 1);
        hi = Math.max(hi, u.start + 1);
      }
    }
    return [Math.min(lo, hi), Math.max(lo, hi)];
  };

  for (let n = 0; n + 1 < nuclei.length; n++) {
    const left = nuclei[n] ?? 0;
    const right = nuclei[n + 1] ?? 0;
    const leftVowel = phonemes[left] ?? "";
    const rightVowel = phonemes[right] ?? "";
    const stressed = nucleusStress[n] !== null;
    const leftUnitForVowel = unitAtPhoneme(left);
    const leftGrapheme = leftUnitForVowel
      ? word.slice(leftUnitForVowel.start, leftUnitForVowel.end)
      : "";
    // US lot vowel /ɑː/ written with o behaves like UK /ɒ/ for
    // boundary choice: choc·olate, prob·lem, hon·est, co·op·er·ate.
    const checked =
      CHECKED_VOWELS.has(leftVowel) ||
      (leftVowel === "ɑː" && leftGrapheme === "o");
    const cluster = phonemes.slice(left + 1, right);
    let bestBoundary = right;
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestTags: string[] = [];

    for (let boundary = left + 1; boundary <= right; boundary++) {
      const coda = phonemes.slice(left + 1, boundary);
      const onset = phonemes.slice(boundary, right);
      if (onset.length === 1 && onset[0] === "ŋ") continue;
      if (onset.length >= 2 && !isLegalOnset(onset)) continue;
      let score = 0;
      const candTags: string[] = [];

      if (cluster.length === 0) {
        score += 100;
        candTags.push("hiatus");
      }
      // Stressed checked vowel needs a coda, unless a suffix block
      // onset (na·tion, spe·cial, fa·shion, vi·sion, mea·sure) or a
      // lexical loanword (ba·na·na, ca·fe, ta·co) keeps it open.
      const [lo, hi] = letterRange(boundary);
      const morphHere = morph.filter((m) => m.pos >= lo && m.pos <= hi);
      const blockHere = morphHere.some((m) => m.kind === "suffixBlock");
      const strongPrefixHere = morphHere.some(
        (m) => m.kind === "prefix" && m.weight >= 50,
      );
      // Checked vowel may stay open before a suffix-block onset
      // (na·tion, spe·cial), a transparent strong prefix
      // (re·cord, pre·sent), an affricate + u syllable
      // (si·tu·a·tion), r + weak vowel (war·ran·ty, sor·ry), or in
      // lexical loans (ba·na·na, ca·fe, ta·co, rhy·thm).
      const openCheckedContext =
        blockHere ||
        OPEN_CHECKED_EXCEPTIONS.has(word) ||
        (strongPrefixHere && cluster.length === 1) ||
        (cluster.length === 1 &&
          (cluster[0] === "tʃ" || cluster[0] === "dʒ") &&
          (rightVowel === "u" || rightVowel === "ʊə" || rightVowel === "uː")) ||
        (cluster.length === 1 &&
          cluster[0] === "r" &&
          word[lo] === "r" &&
          word[lo - 1] === "r" &&
          (rightVowel === "ə" || rightVowel === "ɚ" || rightVowel === "i"));
      if (stressed && checked && cluster.length > 0) {
        if (coda.length >= 1) {
          score += openCheckedContext ? 10 : 70;
          candTags.push("checkedClosed");
        } else if (openCheckedContext) {
          score += 90;
          candTags.push("checkedOpenBlock");
        } else {
          score -= 70;
        }
      }
      if (coda.length === 0 && LONG_OR_DIPHTHONG.has(leftVowel)) {
        score += 25;
        candTags.push("openLong");
      }
      // Maximal onset as the default preference.
      score += onset.length * 4;
      if (onset.length >= 2) {
        score += 25;
        candTags.push("blendOnset");
      }
      // A single intervocalic consonant after a weak/unstressed
      // nucleus normally onsets the next syllable (a·bout, ba·na·na,
      // fam·i·ly second boundary, an·i·mal second boundary).
      if (!stressed && onset.length === cluster.length && cluster.length > 0) {
        score += 12;
      }
      // Morphology: reward a matching boundary, penalise crossing one
      // that falls inside this intervocalic cluster.
      const leftUnit = unitAtPhoneme(left);
      const rightUnit = unitAtPhoneme(right);
      const clusterLo = leftUnit ? leftUnit.start : 0;
      const clusterHi = rightUnit ? rightUnit.end : word.length;
      for (const m of morph) {
        // Internal weak -er- only counts when er is actually sounded
        // as a weak syllable (cam·er·a); elided er in sev·eral /
        // dif·ferent must not pull r into the first syllable.
        if (
          m.kind === "suffix" &&
          word.slice(m.pos - 2, m.pos) === "er" &&
          cluster.length > 1
        ) {
          continue;
        }
        const straddleUnit = alignment?.units.find(
          (u) => u.phonemeStart < boundary && boundary < u.phonemeEnd,
        );
        const straddleGrapheme = straddleUnit
          ? word.slice(straddleUnit.start, straddleUnit.end)
          : "";
        const morphRewardable =
          m.pos >= lo &&
          m.pos <= hi &&
          !(
            straddleUnit &&
            (m.pos === straddleUnit.end ||
              (m.kind === "suffix" &&
                m.pos > straddleUnit.start &&
                m.pos < straddleUnit.end &&
                /^(le|are|ie|ee|ei|eu|eo|ll|en|on|om|al|el|ua|ue|ui|io|ia|ea)$/.test(straddleGrapheme)))
          );
        if (morphRewardable) {
          score += m.weight;
          candTags.push(m.kind);
        } else if (m.pos > clusterLo && m.pos < clusterHi) {
          score -= m.weight * 0.5;
        }
      }
      // Digraphs are not split: penalise a letter boundary inside
      // sh/ch/th/ph/wh/ck/ng unless morphology demands it.
      if (alignment) {
        for (const u of alignment.units) {
          const grapheme = word.slice(u.start, u.end);
          if (!/^(sh|ch|th|ph|wh|ck|ng)$/.test(grapheme)) continue;
          if (lo > u.start && lo < u.end && !morphHere.length) score -= 80;
          if (u.phonemeStart === boundary) candTags.push("digraphOnset");
          if (u.phonemeEnd === boundary) candTags.push("digraphCoda");
        }
      }
      // A suffix block that contains the left nucleus stays whole:
      // na·tion·al, de·ci·sion, va·ca·tion (not tio·nal / si·on).
      if (alignment && coda.length >= 1) {
        const leftUnit = unitAtPhoneme(left);
        if (leftUnit) {
          const grapheme = word.slice(leftUnit.start, leftUnit.end);
          if (
            /^(tion|sion|cial|tial|cian|tian|cious|tious|ture|sure|scious|scial|scian)$/.test(grapheme) &&
            boundary === leftUnit.phonemeEnd
          ) {
            score += 60;
            candTags.push("suffixBlock");
          }
        }
      }
      if (!VOWEL_PHONEMES.has(phonemes[right] ?? "")) {
        candTags.push("syllabicConsonant");
        // ta·ble / sim·ple take the consonant as onset, but a doubled
        // consonant before -le closes the first syllable:
        // bot·tle, lit·tle, ap·ple, mid·dle, puz·zle.
        const leHere = morphHere.some((m) => m.kind === "consonantLe");
        if (onset.length >= 1 && !leHere) score += 20;
        if (coda.length >= 1 && leHere) score += 35;
      }
      if (leftVowel === "ə" || leftVowel === "ɚ") candTags.push("weakSchwa");

      if (score > bestScore) {
        bestScore = score;
        bestBoundary = boundary;
        bestTags = candTags;
      }
    }
    starts.push(bestBoundary);
    tags.push(...bestTags);
  }

  return {
    starts,
    tags: [...new Set(tags)],
    morphologyBoundaries: morph.map((m) => m.pos),
    morphologyDetails: morph,
  };
}

/**
 * Spelling→sound rule costs. Key: grapheme (lowercase); value: map of
 * phoneme sequence (space-joined, "" = silent) to cost.
 * 0 canonical · ~1 common variant · ~2 irregular but known · 3+ rare.
 */
const RULES: Record<string, Record<string, number>> = {
  // ---- single consonants ----
  b: { b: 0 }, d: { d: 0, t: 1.5, "dʒ": 2 }, f: { f: 0, v: 1.5 },
  h: { h: 0 }, j: { "dʒ": 0, j: 2, h: 3 }, k: { k: 0 },
  l: { l: 0, "ə l": 1.5 }, m: { m: 0, "ə m": 1.5 },
  n: { n: 0, "ŋ": 1, "ə n": 1.5 }, p: { p: 0, f: 2.5 },
  q: { k: 1 }, r: { r: 0, "ə": 2, "ɚ": 1 }, v: { v: 0, f: 2 },
  w: { w: 0 }, z: { z: 0, s: 1, "ʒ": 2.5 },
  c: { k: 0, s: 1, "ʃ": 2, "tʃ": 2.5 },
  g: { "ɡ": 0, "dʒ": 1, "ʒ": 2.5, f: 3 },
  s: { s: 0, z: 1, "ʃ": 1.5, "ʒ": 2 },
  t: { t: 0, "tʃ": 1.5, "ʃ": 2, d: 2.5 },
  x: { "k s": 0, "ɡ z": 1, z: 1.5, k: 2, "k ʃ": 2, "ɡ ʒ": 2 },
  y: { j: 0, "ɪ": 0.5, i: 1, "aɪ": 1, "ə": 1.5, "iː": 2 },
  // ---- single vowels ----
  a: { "ɚ": 2, "æ": 0, "ə": 0.5, "ɑː": 1, "eɪ": 1, "ɒ": 1.5, "ɔː": 2, "ɔ": 2, e: 2, "ɪ": 2.5, "ʌ": 2.5, "ɑ": 1.5, "w ʌ": 3 },
  e: { "ɚ": 2, e: 0, i: 2, "ə": 0.5, "iː": 1, "ɪ": 1.5, "ɜː": 2, "ɝ": 2, "eɪ": 2.5, "j ə": 2.5 },
  i: { "ɪ": 0, "aɪ": 1, "ə": 1, "iː": 1.5, i: 1.5, "ɜː": 2.5, "ɝ": 2.5, e: 2.5, "j ə": 1.5, "aɪ ə": 2, "i ə": 2, j: 1.5 },
  o: { "ɚ": 2, "ɒ": 0.5, "əʊ": 1, oʊ: 1, u: 1.5, "ə": 1, "ʌ": 1.5, "ɑː": 1.5, "ɑ": 1.5, "uː": 2, "ʊ": 2, "ɔː": 2, "ɔ": 2, "ɪ": 2.5, "w ʌ": 3 },
  u: { "ʌ": 0.5, "uː": 1, "ʊ": 1, "ə": 1, "j uː": 1, "j u": 1, "j ʊə": 1.5, "ɚ": 2, "ɪ": 2, e: 2.5, "ɜː": 2, "ɝ": 2, "j ʊ": 1.5, "j ə": 2, "j ə w": 1.5, w: 1.5 },
  // ---- consonant digraphs / clusters ----
  ch: { "tʃ": 0, k: 1, "ʃ": 1.5, "dʒ": 2.5 }, cz: { "tʃ": 1 }, sh: { "ʃ": 0 },
  th: { "θ": 0, "ð": 0.5, t: 2 }, ph: { f: 0 }, ck: { k: 0 },
  ng: { "ŋ": 0, "ŋ ɡ": 1, "n dʒ": 2 }, qu: { "k w": 0, k: 1 },
  wh: { w: 0, h: 1 }, gh: { "ɡ": 1, f: 1.5 },
  tch: { "tʃ": 0 }, dge: { "dʒ": 0 }, dg: { "dʒ": 1 }, ht: { t: 1 },
  kn: { n: 0 }, wr: { r: 0 }, gn: { n: 0 }, rh: { r: 1 },
  ps: { s: 1 }, pn: { n: 1 }, mn: { n: 1 }, mb: { m: 1 },
  sc: { s: 1, "s k": 1, "ʃ": 2 }, sch: { "s k": 1, "ʃ": 2 }, gm: { m: 1 },
  scious: { "ʃ ə s": 0.5 }, scial: { "ʃ ə l": 0.5 }, scian: { "ʃ ə n": 0.5 },
  chr: { "k r": 1 }, chl: { "k l": 1 }, cqu: { "k w": 1 },
  gue: { "ɡ": 1 }, que: { k: 1 }, gu: { "ɡ": 1, "ɡ w": 1.5 },
  cc: { k: 0, "k s": 1 }, bb: { b: 0 }, dd: { d: 0 }, ff: { f: 0 }, kk: { k: 0.5 },
  gg: { "ɡ": 0, "ɡ dʒ": 1, "dʒ": 1 }, ll: { l: 0 }, mm: { m: 0 }, nn: { n: 0 },
  pp: { p: 0 }, rr: { r: 0 }, ss: { s: 0, "ʃ": 2, z: 2 }, tt: { t: 0 },
  zz: { z: 0, "t s": 1.5 },
  // ---- vowel teams ----
  ea: { "iː": 0, e: 1, "eɪ": 1.5, "ə": 2, "ɪə": 1, "eə": 1.5, "ɜː": 2, "ɝ": 2, "ɑː": 2, "i ə": 1.5, "æ": 2, "iː ə": 1 },
  ee: { "iː": 0 }, ai: { "eɪ": 0, "eə": 1.5, "æ": 2, "aɪ": 2, "ɪ": 2, "ə": 2 },
  ay: { "eɪ": 0, "eə": 1.5, i: 2 }, oa: { "əʊ": 0, oʊ: 0, "ɔː": 1.5, "ɔ": 1.5 },
  ow: { "əʊ": 0.5, oʊ: 0.5, "aʊ": 0.5 }, ou: { "aʊ": 0.5, "ʌ": 1, "uː": 1, "ə": 1.5, "ɔː": 2, "ɔ": 2, "ʊ": 2, "ɒ": 2 },
  oo: { "uː": 0.5, "ʊ": 0.5, "ʌ": 2, "əʊ": 2, oʊ: 2, "ɔː": 2, "ɔ": 2 },
  ie: { "aɪ": 0.5, "iː": 0.5, "ɪə": 1.5, "i ə": 1.5, i: 1, e: 2, "ɪ": 2 },
  ei: { "eɪ": 0.5, "aɪ": 1, "iː": 1, "ɪə": 1.5, "eə": 1.5, e: 2, "ɪ": 2, "ə": 2 }, ey: { "eɪ": 0.5, i: 0.5, "iː": 1, "aɪ": 2 }, uy: { "aɪ": 0.5 },
  au: { "ɔː": 0, "ɔ": 0, "ɑː": 1.5, "æ": 2, "ə": 2 }, aw: { "ɔː": 0, "ɔ": 0 },
  oi: { "ɔɪ": 0, "w ɑː": 2 }, oy: { "ɔɪ": 0 },
  eu: { "j uː": 0.5, "uː": 1, "j u": 1, "j ʊə": 1.5 }, ew: { "j uː": 0.5, "uː": 1, "əʊ": 2, oʊ: 2 },
  ue: { "uː": 0.5, "j uː": 1, "ə": 1.5 }, ui: { "uː": 1, "ɪ": 2, "w ɪ": 1.5, "w iː": 1.5, "j uː": 1.5 },
  eo: { "iː": 1, "ə": 2 }, ia: { "aɪ ə": 1, "i ə": 1, "ɪ ə": 1.5, "ə": 1 },
  io: { "aɪ ə": 1, "i ə": 1.5, "ɪ ə": 1.5, "ə": 1 }, eau: { "j uː": 1, "əʊ": 1.5, oʊ: 1.5 },
  ieu: { "j uː": 1 }, oeu: { "ɜː": 2, "ɝ": 2 }, ae: { "iː": 1, e: 1.5 },
  oe: { "iː": 1, "əʊ": 1.5, oʊ: 1.5, "ʌ": 2 }, ye: { "aɪ": 1 },
  // ---- r-controlled vowels ----
  ar: { "ɑː": 0, "ə": 1, "ɔː": 1.5, "ɔ": 1.5, "ɒ": 1, "eə": 2, "eə r": 1, "ə r": 1, "ɑː r": 0.5, "ɑ r": 0.5, "ɚ": 1, "ɔː r": 1, "ɔ r": 1 },
  er: { "ɑː": 2, "ɜː": 0, "ə": 0.5, "ə r": 0.5, "ɚ": 0.5, "ɝ": 0, "ɝː": 0, e: 2, "ɜ r": 1 },
  ir: { "ɜː": 0, "ə": 1, "ɝ": 0, "ɝː": 0, "ɜ r": 1 }, ur: { "ɜː": 0, "ə": 1, "ɝ": 0, "ɝː": 0, "ɜ r": 1 },
  or: { "ɔː": 0, "ɔ": 0, "ə": 1, "ɜː": 1, "ə r": 1, "ɔː r": 0.5, "ɔ r": 0.5, "ɚ": 1, "ɝ": 1, "ɝː": 1, "ɜ r": 1.5 },
  yr: { "ɜː": 1, "ɝ": 1, "ə": 1.5, "ɝː": 1, "ɚ": 1.5 }, air: { "eə": 0, "e r": 1 },
  urr: { "ɝː": 1, "ɜː": 1, "ɝ": 1 }, irr: { "ɝː": 1, "ɜː": 1 }, err: { "ɝː": 1, "ɜː": 1, "ə": 1 },
  orr: { "ɒ r": 1, "ɔː r": 1, "ɔ r": 1, "ɝ": 1, "ɜː": 1 }, arr: { "æ r": 1, "ɑː r": 1 },
  are: { "eə": 0, "ɑː r": 1, "ɑ r": 1, "e r": 1, "ɚ": 1 }, ear: { "ɪə": 0, "eə": 1, "ɜː": 1, "ɝ": 1, "ɑː": 2, "ɪ r": 1, "ɜ r": 1, "ɝː": 1, "ɚ": 1 },
  arre: { "ɑː": 1, "ɑ r": 1 }, ier: { "ɪə": 0.5, "ɪ r": 0.5 },
  eer: { "ɪə": 0, "ɪ r": 0.5 }, ere: { "ɪə": 0, "eə": 1, "ɜː": 2, "ɝ": 2, "ɚ": 1 },
  ire: { "aɪə": 0.5, "aɪ ə": 0.5, "aɪ r": 1 }, ore: { "ɔː": 0, "ɔ": 0, "ɔː r": 0.5, "ɔ r": 0.5 },
  our: { "aʊə": 0.5, "aʊ ə": 0.5, "ɔː": 1, "ɔ": 1, "ə": 1.5, "ʊə": 1.5, "ɚ": 1, "ɝː": 1.5, "ɔː r": 1, "ɔ r": 1 },
  ure: { "ʊə": 1, "j ʊə": 1, "ə": 2, "ɚ": 1.5, "j ə": 1.5 }, oar: { "ɔː": 0, "ɔ": 0 },
  // ---- suffix blocks ----
  tion: { "ʃ ə n": 0, "tʃ ə n": 1, "ʃ n": 1 },
  sion: { "ʒ ə n": 0, "ʃ ə n": 1, "ʒ n": 1, "ʃ n": 1 },
  cian: { "ʃ ə n": 0, "ʃ n": 0.5 }, tian: { "ʃ ə n": 0.5, "ʃ n": 0.5 }, cious: { "ʃ ə s": 0 }, tious: { "ʃ ə s": 0 },
  cial: { "ʃ ə l": 0, "ʃ l": 0.5 }, tial: { "ʃ ə l": 0, "ʃ l": 0.5 },
  ture: { "tʃ ə": 0, "tʃ ə r": 0.5, "tʃ ər": 1, "tʃ ɚ": 1, "tʃ ʊə": 1.5 },
  sure: { "ʃ ə": 0, "ʒ ə": 0.5, "ʃ ə r": 0.5, "ʒ ə r": 0.5, "ʃ ɚ": 1, "ʒ ɚ": 1, "ʃ ɔː": 1, "ʃ ʊə": 0.5, "ʃ ʊ r": 1 },
  ssure: { "ʃ ə": 0 }, xious: { "k ʃ ə s": 0.5 }, xion: { "k ʃ ə n": 0.5 },
  // ---- syllabic / weak endings ----
  le: { l: 0.5, "ə l": 0.5 }, el: { l: 3, "ə l": 1 },
  al: { "ə l": 1, l: 1.5, "ɔː": 1, "ɔ": 1, "ɑː": 1.5 },
  of: { "ʌ v": 0.5, "ə v": 0.5, "ɒ v": 0.5 },
  on: { "ə n": 0.5, n: 1 }, en: { "ə n": 0.5, n: 1 },
  om: { "ə m": 0.5, m: 1 }, re: { "ə": 1, "ɚ": 1, "ə r": 1 },
  iar: { "j ər": 1, "i ər": 1, "j ə": 1, "j ɚ": 1 }, ua: { "w eɪ": 1.5, "w ɑː": 2, "j ə w": 1, "j u ə": 1 },
  qua: { "k w eɪ": 1, "k w ɑː": 1, "k w ɒ": 1, "k w ə": 1 }, gua: { "ɡ w ɪ": 1, "ɡ w eɪ": 1, "ɡ w ɑː": 1 },
  awy: { "ɔɪ": 1.5 }, reign: { "r ə n": 1, "r ɪ n": 1 },
  ois: { "w ɑː": 2, "w ɑ": 2 },
  ed: { "ɪ d": 0.5, d: 1, t: 1 }, es: { "ɪ z": 0.5, s: 1, z: 1 },
  // ---- long irregular graphemes ----
  eigh: { "eɪ": 0.5, "aɪ": 1.5 }, igh: { "aɪ": 0 },
  augh: { "ɔː": 1, "ɔ": 1, "æ f": 3 }, ough: { "əʊ": 1, oʊ: 1, "uː": 1.5, "ʌ f": 1.5, "ɔː": 1.5, "ɒ f": 2, "aʊ": 2 },
  ought: { "ɔː t": 0.5, "ɔ t": 0.5 }, aught: { "ɔː t": 0.5, "ɔ t": 0.5 },
};

const VOWEL_LETTERS = new Set(["a", "e", "i", "o", "u", "y"]);

function silentCost(
  grapheme: string,
  word: string,
  start: number,
  end: number,
): number {
  const isFinal = end === word.length;
  if (grapheme === "e") {
    if (isFinal) return 0.3; // magic e / silent final e
    const next = word[end] ?? "";
    if (next === "s" || next === "d") return 0.8; // -es / -ed
    // Stem-final silent e retained before a suffix/compound:
    // safe·ly, like·ly, use·less, age·ing, make·up, take·off,
    // pine·apple. Elided e before a consonant stays costly.
    if (next === "l" || next === "y" || "aeiou".includes(next)) return 0.8;
    return 3; // elided vowel (business, vegetable) — real but irregular
  }
  if (grapheme === "gh" || grapheme === "h" || grapheme === "th") return 1.5;
  if (grapheme === "b" && (word[start - 1] === "m" || word[end] === "t")) return 1.5;
  if (grapheme === "l" && /[kfm]/.test(word[end] ?? "")) return 2;
  if (grapheme === "t" && word.slice(end, end + 2) === "en") return 2;
  if (grapheme === "t" && word[end] === "l") return 2; // castle, whistle
  if (grapheme === "t" && word[end] === "m") return 2; // Christmas
  if (grapheme === "d" && /[nfswjkmpc]/.test(word[end] ?? "")) return 2; // Wednesday, grandfather, grandchild
  if (grapheme === "l" && word[end] === "d") return 2; // should, would, could
  if (grapheme === "w" && start > 0) return 2.5; // answer, knowledge, sword
  if (grapheme === "s") return 3.2; // island, aisle, Christmas
  if (grapheme === "n" && word[start - 1] === "m" && isFinal) return 2; // autumn, column
  if (grapheme === "p" && word[end] === "t") return 2; // receipt
  if (grapheme === "t" && word[end] === "p") return 2; // postpone
  if (grapheme === "r" && isFinal) return 1; // non-rhotic final r
  if (grapheme === "w" && word[end] === "h") return 1.5;
  if (VOWEL_LETTERS.has(grapheme)) {
    return VOWEL_LETTERS.has(word[start - 1] ?? "") ? 2.5 : 3.5;
  }
  if (isFinal) return 2.5; // weak-form final consonant (and /ən/)
  return 4;
}

function matchCost(
  grapheme: string,
  phonemes: string[],
  word: string,
  start: number,
  end: number,
): number | null {
  const key = phonemes.join(" ");
  const table = RULES[grapheme];
  if (table && key in table) {
    const base = table[key] ?? null;
    if (base !== null && (grapheme === "es" || grapheme === "ed") && end < word.length) {
      return base + 2;
    }
    // -ture/-sure swallow the r only word-finally (picture /tʃɚ/);
    // before another syllable the r onsets it (lec·tur·er, frac·tured).
    if (
      base !== null &&
      (grapheme === "ture" || grapheme === "sure") &&
      phonemes.includes("r") &&
      end < word.length
    ) {
      return base + 3;
    }
    return base;
  }
  if (phonemes.length === 0) {
    if (grapheme.length === 1) return silentCost(grapheme, word, start, end);
    if (grapheme === "gh" || grapheme === "th") return 1.5;
    if (grapheme === "or" || grapheme === "er") return 2.5; // elided in comfortable
    return null;
  }
  // Generic fallbacks keep the DP connected; their high cost is what
  // pushes truly irregular spellings into the degraded display.
  const allVowelLetters = [...grapheme].every((c) => VOWEL_LETTERS.has(c));
  if (phonemes.length === 1) {
    const p = phonemes[0] ?? "";
    if (allVowelLetters && VOWEL_PHONEMES.has(p)) return 3;
    if (!allVowelLetters && !VOWEL_PHONEMES.has(p)) return 4.5;
    return null;
  }
  return null;
}

interface Alignment {
  units: { start: number; end: number; phonemeStart: number; phonemeEnd: number; cost: number }[];
  totalCost: number;
  maxCost: number;
}

function align(word: string, phonemes: string[]): Alignment | null {
  const L = word.length;
  const P = phonemes.length;
  const INF = Number.POSITIVE_INFINITY;
  // dp[i][j] = min cost aligning word[i..] with phonemes[j..]
  const dp: number[][] = Array.from({ length: L + 1 }, () =>
    Array.from({ length: P + 1 }, () => INF),
  );
  const choice = new Map<string, { gl: number; pl: number; cost: number }>();
  const at = (i: number, j: number) => dp[i]?.[j] ?? INF;
  if (dp[L]) dp[L][P] = 0;
  for (let i = L; i >= 0; i--) {
    for (let j = P; j >= 0; j--) {
      if (i === L && j === P) continue;
      let best = INF;
      let bestChoice: { gl: number; pl: number; cost: number } | null = null;
      for (let gl = 1; gl <= 6 && i + gl <= L; gl++) {
        const grapheme = word.slice(i, i + gl);
        if (gl > 1 && !(grapheme in RULES) && grapheme !== "gh") continue;
        for (let pl = 0; pl <= 4 && j + pl <= P; pl++) {
          if (gl === 1 && pl > 2) continue;
          const rest = at(i + gl, j + pl);
          if (rest === INF) continue;
          const cost = matchCost(grapheme, phonemes.slice(j, j + pl), word, i, i + gl);
          if (cost === null) continue;
          // Tiny per-unit cost prefers digraphs over letter-by-letter.
          const total = cost + 0.05 + rest;
          if (total < best) {
            best = total;
            bestChoice = { gl, pl, cost };
          }
        }
      }
      const row = dp[i];
      if (row) row[j] = best;
      if (bestChoice) choice.set(`${i},${j}`, bestChoice);
    }
  }
  if (at(0, 0) === INF) return null;
  const units: Alignment["units"] = [];
  let i = 0;
  let j = 0;
  let maxCost = 0;
  while (i < L || j < P) {
    const step = choice.get(`${i},${j}`);
    if (!step) return null;
    units.push({
      start: i,
      end: i + step.gl,
      phonemeStart: j,
      phonemeEnd: j + step.pl,
      cost: step.cost,
    });
    maxCost = Math.max(maxCost, step.cost);
    i += step.gl;
    j += step.pl;
  }
  return { units, totalCost: at(0, 0), maxCost };
}

const cache = new Map<string, PhonicsResult>();

const VOWEL_TEAM_GRAPHEMES = new Set([
  "ai", "ay", "ea", "ee", "oa", "ow", "ou", "oo", "ie", "ei", "ey",
  "oi", "oy", "au", "aw", "eu", "ew", "ue", "ui", "eo", "ia", "io",
  "eau", "ieu", "ae", "oe", "ye", "igh", "eigh", "augh", "ough",
  "ought", "aught", "awy",
]);
const R_CONTROLLED_GRAPHEMES = new Set([
  "ar", "er", "ir", "or", "ur", "yr", "air", "are", "ear", "eer",
  "ere", "ire", "ore", "our", "ure", "oar", "urr", "irr", "err",
  "orr", "arr", "arre", "ier",
]);

function classifySyllable(args: {
  wordLower: string;
  text: string;
  phonemes: string[];
  units: PhonicsUnit[];
  index: number;
  total: number;
  nextPhoneme?: string;
  stress: "primary" | "secondary" | null;
}): SyllableType {
  const { wordLower, text, phonemes, units, index, total, nextPhoneme, stress } = args;
  const lower = text.toLowerCase().replace(/[^a-z]/g, "");
  const nucleus = phonemes.find((p) => VOWEL_PHONEMES.has(p));
  if (
    index === total - 1 &&
    total > 1 &&
    /[^aeiouy]le$/.test(wordLower) &&
    lower.endsWith("le") &&
    phonemes[phonemes.length - 1] === "l" &&
    (nucleus === undefined || nucleus === "ə")
  ) {
    return "consonantLe";
  }
  if (nucleus === undefined) return "syllabic";
  const vowelUnits = units.filter((u) => u.kind === "vowel");
  const hasSilentFinalE = units.some(
    (u) => u.kind === "silent" && u.grapheme.toLowerCase() === "e",
  );
  const vceShape =
    hasSilentFinalE &&
    /[aeiouy][^aeiou]+e$/.test(lower) &&
    vowelUnits.some((u) => u.grapheme.length === 1);
  // Vowel + r + silent e is R-controlled, not Magic E: care, here,
  // cure, more, severe, mature (US /ɪr/ /ʊr/ included).
  if (
    /[aeiou]re$/.test(lower) &&
    phonemes.includes("r") &&
    !["eɪ", "aɪ", "əʊ", "oʊ", "uː", "iː"].includes(nucleus)
  ) {
    return "rControlled";
  }
  // Magic E lengthens to the letter name (cake, kite, hope, cube,
  // these); a long ɑː/ɔː before silent e (dance, giraffe, solve US)
  // is a closed syllable, not VCe.
  if (
    vceShape &&
    ["eɪ", "aɪ", "əʊ", "oʊ", "uː", "iː"].includes(nucleus)
  ) {
    return "vce";
  }
  // Magic E exceptions: have / give / live(verb) / love / come / some /
  // done / gone keep a short checked vowel despite the V-C-e shape.
  // Strict shape only (one consonant letter, not r/x, word-final
  // syllable, or the canonical some-/love- compound stem), so dance,
  // else, solve, cassette and here/cure are not swept in.
  const canonicalExceptionStem = [
    "have", "give", "live", "love", "come", "some", "done", "gone",
  ].includes(lower);
  if (
    vceShape &&
    CHECKED_VOWELS.has(nucleus) &&
    stress !== null &&
    (canonicalExceptionStem ||
      (index === total - 1 && /[aeiou][bcdfghjklmnpqrstvwyz]e$/.test(lower)))
  ) {
    return "exception";
  }
  // Unstressed schwa syllables are weak syllables first: non-stressed
  // -er/-or/-ar weaken to /ə/ or /ɚ/ (teacher, doctor, dollar,
  // in·for·ma·tion), and an unstressed open syllable weakens too
  // (ba·na·na, a·go). R-controlled / vowel-team labels are for the
  // stressed readings (car, her, bird, fork, turn).
  if ((nucleus === "ə" || nucleus === "ɚ") && stress === null) {
    return "weak";
  }
  const rUnit = vowelUnits.find((u) =>
    R_CONTROLLED_GRAPHEMES.has(u.grapheme.toLowerCase()),
  );
  if (rUnit) {
    const grapheme = rUnit.grapheme.toLowerCase();
    // cam·er·a / gen·er·al: weak er with r onset of the next
    // syllable is a weak syllable, not an r-controlled one.
    const weakErOnset =
      grapheme === "er" && nucleus === "ə" && nextPhoneme === "r" && index < total - 1;
    if (!weakErOnset) return "rControlled";
  }
  if (
    vowelUnits.some((u) => VOWEL_TEAM_GRAPHEMES.has(u.grapheme.toLowerCase()))
  ) {
    return "vowelTeam";
  }
  if (nucleus === "ə" || nucleus === "ɚ") return "weak";
  const last = phonemes[phonemes.length - 1];
  if (last !== undefined && VOWEL_PHONEMES.has(last)) return "open";
  if (last !== undefined) return "closed";
  return "other";
}


/**
 * Rule attribution for the expanded letter-tile layer: which of the
 * 20 core phonics rules each letter block hits, so a misreading can
 * be traced back to its rule (Magic E, R-controlled, -tion, silent
 * letter, doubled consonant, …). One code per tile, most specific
 * first; plain canonical letters carry no label. Codes are mapped to
 * short Chinese labels in the client; the main card stays term-free.
 */
const SUFFIX_BLOCK_RULES = new Set([
  "tion", "sion", "ture", "cian", "tian", "cial", "tial", "cious",
  "tious", "sure", "scious", "scial", "scian", "xious", "xion", "xial",
]);
const DIGRAPH_RULES = new Set(["sh", "ch", "th", "ph", "wh", "ck", "tch", "dge", "ng"]);
const MULTI_READ_TEAMS: Record<string, string> = {
  ea: "eaMulti", oo: "ooMulti", ou: "ouMulti", ow: "owMulti",
};
const SILENT_ONSET_GRAPHEMES = new Set(["kn", "wr", "gn", "mb", "ps", "pn", "mn", "rh"]);

function assignRuleCodes(
  lower: string,
  units: PhonicsUnit[],
  syllables: PhonicsSyllable[],
): void {
  let offset = 0;
  units.forEach((unit, ui) => {
    const g = unit.grapheme.toLowerCase();
    const ph = unit.phonemes;
    const start = offset;
    const end = offset + g.length;
    offset = end;
    const syl = syllables[unit.syllable];
    const nextLetter = lower[end] ?? "";
    const prevUnit = units[ui - 1];
    const isLast = ui === units.length - 1;
    let rule: string | undefined;

    if (SUFFIX_BLOCK_RULES.has(g)) {
      // -tion /ʃən/, -sion /ʒən/ or /ʃən/, -ture /tʃɚ/, -cian /ʃən/ …
      rule = g.replace(/^s(?=c)/, "");
    } else if (g === "ough" || g === "ought" || g === "aught") {
      rule = "exception"; // ough family: whole-word reading, no rule
    } else if (unit.kind === "silent") {
      if (g === "e" && syl?.type === "vce") rule = "magicE";
      else if (g === "gh") rule = "ghSilent"; // night, right
      else rule = "silent"; // kn/wr/-mb/-alk/-ould/-stle …
    } else if (g === "ch" || g === "sch") {
      // ch three readings: chair /tʃ/, school /k/, machine /ʃ/
      rule = ph.includes("k") ? "chK" : ph[0] === "ʃ" ? "chSh" : "ch";
    } else if (g === "gh") {
      rule = ph[0] === "f" ? "ghF" : "ghG"; // laugh /f/, ghost /ɡ/
    } else if (DIGRAPH_RULES.has(g)) {
      rule = g; // sh/th/ph/wh/ck/tch/dge/ng read as one sound
    } else if (SILENT_ONSET_GRAPHEMES.has(g)) {
      rule = "silent"; // knee, write, lamb, sign …
    } else if (g === "al" && (ph[0] === "ɔː" || ph[0] === "ɔ" || ph[0] === "ɑː")) {
      rule = "silent"; // talk, calm, half: l silent
    } else if (g === "c" && ph[0] === "s") {
      rule = "softC"; // city, cent
    } else if (g === "c" && ph[0] === "ʃ") {
      rule = "cSh"; // ocean
    } else if (g === "g" && ph[0] === "dʒ") {
      rule = "softG"; // giant, gem
    } else if (g === "g" && ph[0] === "ʒ") {
      rule = "gZh"; // garage
    } else if (
      (g === "g" && ph[0] === "ɡ" && /[eiy]/.test(nextLetter)) ||
      (g === "c" && ph[0] === "k" && /[eiy]/.test(nextLetter))
    ) {
      rule = "exception"; // get, give, girl stay hard before e/i/y
    } else if (g === "n" && ph[0] === "ŋ") {
      rule = "nk"; // bank, think: n before k reads /ŋ/
    } else if (
      g.length === 2 && g[0] === g[1] && !VOWEL_LETTERS.has(g[0] ?? "") &&
      ph.length === 1
    ) {
      rule = "double"; // doubled consonant = one sound, short vowel before
    } else if (
      (g === "er" || g === "or" || g === "ar" || g === "yr") &&
      (ph[0] === "ə" || ph[0] === "ɚ" || ph.join("") === "ər") &&
      syl?.stress === null
    ) {
      rule = "weakEr"; // teacher, doctor, dollar weaken to /ə/ /ɚ/
    } else if (R_CONTROLLED_GRAPHEMES.has(g)) {
      rule = "rControlled"; // car, her, bird, fork, turn
    } else if (MULTI_READ_TEAMS[g]) {
      rule = MULTI_READ_TEAMS[g]; // ea/oo/ou/ow: reading fixed by IPA
    } else if (g === "igh" || g === "eigh") {
      rule = "igh";
    } else if (VOWEL_TEAM_GRAPHEMES.has(g)) {
      rule = "vowelTeam"; // ai/ay/ee/oa/oi/oy … one nucleus, never split
    } else if (g === "qu") {
      rule = "qu";
    } else if (
      syl?.type === "exception" &&
      unit.kind === "vowel" &&
      g.length === 1
    ) {
      rule = "exception"; // have/give/love/come/some: Magic E exception
    } else if (
      (g === "u" || g === "ue" || g === "eu" || g === "ew") &&
      ph[0] === "j" && (ph[1] === "uː" || ph[1] === "u")
    ) {
      // cube /kjuːb/ keeps /j/; only label the VCe/ue shapes the rule
      // is taught on, not every /juː/ (music, unit stay unlabelled).
      if (g !== "u" || syl?.type === "vce") rule = "yodKeep";
    } else if (
      (g === "u" || g === "ue") &&
      ph[0] === "uː" &&
      prevUnit &&
      /[rjl]$/.test(prevUnit.grapheme.toLowerCase()) ||
      ((g === "u" || g === "ue") &&
        ph[0] === "uː" &&
        syl?.type === "vce" &&
        prevUnit !== undefined &&
        ["r", "dʒ", "l", "t", "d", "n", "s", "z", "ʃ", "tʃ", "θ"].includes(
          prevUnit.phonemes.at(-1) ?? "",
        ))
    ) {
      rule = "yodDrop"; // rule, tune(US), blue: /j/ drops after r/j/l …
    } else if (g === "ed" && isLast && lower.length > 3) {
      rule = "ed"; // wanted /ɪd/, looked /t/, played /d/
    } else if (
      g === "d" && isLast && lower.endsWith("ed") && lower.length > 3 &&
      prevUnit?.kind === "silent"
    ) {
      rule = "ed";
    } else if (g === "es" && isLast && lower.length > 3) {
      rule = "es"; // buses /ɪz/, cats /s/, dogs /z/
    } else if (
      unit.kind === "vowel" &&
      (ph[0] === "ə" || ph[0] === "ɚ") &&
      g.length === 1
    ) {
      rule = "schwa"; // about, problem, pencil, lemon weaken
    }
    if (rule) unit.rule = rule;
    void start;
  });
}

/**
 * Derive syllables + letter tiles for one word from one accent's IPA.
 * `word` may be capitalised; display graphemes keep the original case.
 * The IPA is the truth for nuclei, count and stress; spelling and
 * morphology only help place the boundary between nuclei.
 */
export function derivePhonics(
  word: string,
  ipa: string,
  options: DeriveOptions = {},
): PhonicsResult {
  const cacheKey = `${word}|${ipa}|${options.wordType ?? ""}|${options.compoundHint ? 1 : 0}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  const letters = word.replace(/[^A-Za-z]/g, "");
  const lower = letters.toLowerCase();
  const tok = tokeniseIpa(ipa);
  const alignment = letters.length > 0 ? align(lower, tok.phonemes) : null;
  const syl = syllabify(tok, lower, alignment, {
    ...options,
    compoundHint: options.compoundHint || word.includes("-"),
  });

  let result: PhonicsResult;
  if (!syl || letters.length === 0 || tok.phonemes.length === 0) {
    result = {
      word,
      ipa: tok.cleaned,
      phonemes: [],
      syllables: [],
      units: null,
      meanCost: Number.POSITIVE_INFINITY,
      maxCost: Number.POSITIVE_INFINITY,
      silentCount: 99,
      degraded: true,
      audit: { boundaries: [], features: ["noSplit"], morphologyBoundaries: [], rules: [] },
    };
    cache.set(cacheKey, result);
    return result;
  }

  const meanCost = alignment
    ? alignment.totalCost / Math.max(1, alignment.units.length)
    : Number.POSITIVE_INFINITY;
  const silentCount = alignment
    ? alignment.units.filter((u) => u.phonemeEnd === u.phonemeStart).length
    : 99;
  // Degrade rather than teach a wrong correspondence: very irregular
  // spellings keep the phoneme syllables but lose the letter tiles.
  const degraded =
    !alignment || meanCost > 1.45 || alignment.maxCost >= 4 || silentCount > 3;

  const morphPositions = new Set(syl.morphologyBoundaries);
  const syllableOfPhoneme = (idx: number) => syl.phonemes[idx]?.syllable ?? 0;
  // Only a strong morphology boundary may split a grapheme in the
  // spelling (law·yer); a weak Latinate prefix must not tear a unit
  // apart (complete com·plete, not co·mplete).
  const strongMorphInside = (start: number, end: number): number | undefined => {
    // Only law·yer: awy realises the diphthong, y is spelling onset
    // of the next syllable. Vowel teams / le / are / ll must not be
    // torn by a suffix boundary (a·greed, dis·a·bled, sat·is·fied,
    // beau·ti·ful·ly spelling, mar·ried).
    if (lower.slice(start, end) !== "awy") return undefined;
    return syl.morphologyDetails
      .filter((m) => m.pos > start && m.pos < end && m.weight >= 50)
      .sort((a, b) => b.weight - a.weight)[0]?.pos;
  };

  // Which syllable a silent grapheme is displayed in. Silent letters
  // never form a syllable of their own.
  const silentSyllable = (u: Alignment["units"][number]): number => {
    const grapheme = lower.slice(u.start, u.end);
    if (morphPositions.has(u.end)) {
      return syllableOfPhoneme(Math.max(0, u.phonemeStart - 1));
    }
    if (morphPositions.has(u.start)) return syllableOfPhoneme(u.phonemeStart);
    if (u.start === 0) return 0;
    if (u.end === lower.length) return syl.syllables.length - 1;
    const prevSyl = syllableOfPhoneme(Math.max(0, u.phonemeStart - 1));
    const nextSyl = syllableOfPhoneme(u.phonemeStart);
    const nextPhoneme = tok.phonemes[u.phonemeStart];
    const isVowelGrapheme = [...grapheme].every((c) => VOWEL_LETTERS.has(c)) ||
      /^(or|er|ar)$/.test(grapheme);
    if (isVowelGrapheme) {
      if (/^(ance|ence)$/.test(lower.slice(u.start, u.start + 4))) {
        return nextSyl;
      }
      // Elided weak vowel before a sonorant onset belongs to the
      // syllable it would have headed: ev·ery, sev·eral, choc·olate,
      // dif·ferent, in·tere·sting. Before a suffix onset it stays
      // with the stem: busi·ness, vege·ta·ble, comfor·ta·ble.
      const nextLetter = lower[u.end] ?? "";
      const afterNext = lower[u.end + 1] ?? "";
      if (
        (nextLetter === "r" || nextLetter === "l") &&
        nextLetter !== afterNext
      )
        return nextSyl;
      return prevSyl;
    }
    // Silent consonant before the next nucleus/syllabic consonant is
    // part of that syllable's spelling: lis·ten, cas·tle, an·swer.
    // Before a following onset it stays with the stem:
    // Christ·mas, is·land, grand·child, asth·ma, sub·tle.
    if (
      nextPhoneme !== undefined &&
      (VOWEL_PHONEMES.has(nextPhoneme) ||
        syl.nuclei.includes(u.phonemeStart))
    ) {
      return nextSyl;
    }
    return prevSyl;
  };

  interface RawUnit {
    start: number;
    end: number;
    phonemeStart: number;
    phonemeEnd: number;
    cost: number;
  }
  const unitKind = (phonemes: string[]): PhonicsUnit["kind"] =>
    phonemes.length === 0
      ? "silent"
      : phonemes.some((p) => VOWEL_PHONEMES.has(p))
        ? "vowel"
        : "consonant";

  // Letter tiles. A grapheme whose sounds straddle a boundary is
  // split into two tiles (cc -> c/k + c/s, io -> i/aɪ + o/ə,
  // en -> e/ə + n/n, ua -> u/jə + a/w); a doubled consonant stays
  // one tile for its single phoneme.
  let allUnits: PhonicsUnit[] | null = null;
  if (alignment) {
    allUnits = [];
    for (const u of alignment.units) {
      const phs = tok.phonemes.slice(u.phonemeStart, u.phonemeEnd);
      const grapheme = letters.slice(u.start, u.end);
      const firstSyl = phs.length > 0 ? syllableOfPhoneme(u.phonemeStart) : silentSyllable(u);
      const lastSyl = phs.length > 0 ? syllableOfPhoneme(u.phonemeEnd - 1) : firstSyl;
      const morphInside = strongMorphInside(u.start, u.end);
      if (phs.length > 0 && lastSyl > firstSyl && grapheme.length >= 2) {
        // Phoneme boundary inside the grapheme.
        let boundaryPhoneme = u.phonemeStart;
        while (
          boundaryPhoneme < u.phonemeEnd &&
          syllableOfPhoneme(boundaryPhoneme) === firstSyl
        ) {
          boundaryPhoneme += 1;
        }
        const gl = grapheme.toLowerCase();
        let splitAt: number;
        if (morphInside !== undefined) splitAt = morphInside - u.start;
        else if (/^(en|on|om|al|el|io|ia|ea|eo|ua|ue|ui)$/.test(gl)) splitAt = 1;
        else if (/^(xious|xion|xial)$/.test(gl)) splitAt = 1;
        else if (/^(aught|ought)$/.test(gl)) splitAt = grapheme.length - 1;
        else if (/(ire|ure|ere|are|ore)$/.test(gl)) splitAt = grapheme.length - 2;
        else if (gl === "our") splitAt = 1;
        else {
          const inFirst = boundaryPhoneme - u.phonemeStart;
          const total = Math.max(1, u.phonemeEnd - u.phonemeStart);
          splitAt = Math.min(
            grapheme.length - 1,
            Math.max(1, Math.round((grapheme.length * inFirst) / total)),
          );
        }
        const firstPhonemes = tok.phonemes.slice(u.phonemeStart, boundaryPhoneme);
        const lastPhonemes = tok.phonemes.slice(boundaryPhoneme, u.phonemeEnd);
        allUnits.push({
          grapheme: grapheme.slice(0, splitAt),
          phonemes: firstPhonemes,
          syllable: firstSyl,
          kind: unitKind(firstPhonemes),
          cost: u.cost,
        });
        allUnits.push({
          grapheme: grapheme.slice(splitAt),
          phonemes: lastPhonemes,
          syllable: Math.min(lastSyl, firstSyl + 1),
          kind: unitKind(lastPhonemes),
          cost: u.cost,
        });
      } else if (
        phs.length > 0 &&
        morphInside !== undefined &&
        grapheme.length >= 2 &&
        // law·yer: the y is spelling onset of the next syllable
        // while awy realises the first syllable's diphthong.
        (u.phonemeEnd === syl.syllables[firstSyl]?.phonemeIdx.at(-1)! + 1 ||
          u.phonemeStart === syl.syllables[firstSyl]?.phonemeIdx[0])
      ) {
        const splitAt = morphInside - u.start;
        const before = grapheme.slice(0, splitAt);
        const after = grapheme.slice(splitAt);
        const phonemeFirst =
          u.phonemeEnd === (syl.syllables[firstSyl]?.phonemeIdx.at(-1) ?? -1) + 1;
        allUnits.push({
          grapheme: before,
          phonemes: phonemeFirst ? phs : [],
          syllable: firstSyl,
          kind: phonemeFirst ? unitKind(phs) : "silent",
          cost: u.cost,
        });
        allUnits.push({
          grapheme: after,
          phonemes: phonemeFirst ? [] : phs,
          syllable: phonemeFirst ? Math.min(firstSyl + 1, syl.syllables.length - 1) : firstSyl,
          kind: phonemeFirst ? "silent" : unitKind(phs),
          cost: u.cost,
        });
      } else {
        allUnits.push({
          grapheme,
          phonemes: phs,
          syllable: firstSyl,
          kind: unitKind(phs),
          cost: u.cost,
        });
      }
    }
  }

  // Headword syllable spelling, built from the same units so the
  // spelling split, IPA fragment and tiles always agree.
  const units: PhonicsUnit[] | null = degraded ? null : allUnits;
  const textParts: PhonicsLetter[][] = syl.syllables.map(() => []);
  const pushLetters = (
    syllable: number,
    text: string,
    kind: PhonicsLetter["kind"],
  ) => {
    for (const ch of text) textParts[syllable]?.push({ ch, kind });
  };
  if (alignment) {
    const rawUnits: RawUnit[] = alignment.units;
    rawUnits.forEach((raw) => {
      const grapheme = letters.slice(raw.start, raw.end);
      const phs = tok.phonemes.slice(raw.phonemeStart, raw.phonemeEnd);
      if (phs.length === 0) {
        pushLetters(silentSyllable(raw), grapheme, "silent");
        return;
      }
      const firstSyl = syllableOfPhoneme(raw.phonemeStart);
      const lastSyl = syllableOfPhoneme(raw.phonemeEnd - 1);
      const gl = grapheme.toLowerCase();
      const isDoubleConsonant =
        grapheme.length === 2 &&
        gl[0] === gl[1] &&
        !VOWEL_LETTERS.has(gl[0] ?? "") &&
        phs.length === 1;
      if (isDoubleConsonant && syl.syllables.length > 1) {
        // Morphology can keep the pair together: class·room,
        // suc·cess·ful, busi·ness·man (boundary after the pair).
        const strongAt = (pos: number) =>
          syl.morphologyDetails.some((m) => m.pos === pos && m.weight >= 50);
        if (strongAt(raw.end)) {
          pushLetters(firstSyl, grapheme, unitKind(phs));
          return;
        }
        if (strongAt(raw.start) && firstSyl > 0) {
          pushLetters(firstSyl, grapheme, unitKind(phs));
          return;
        }
        // rab·bit, din·ner, hap·py, bot·tle, oc·ca·sion: one letter
        // each side of the boundary, whichever side the phoneme
        // itself is shown on.
        const phonemeIdx = raw.phonemeStart;
        const isCoda =
          syl.syllables[firstSyl]?.phonemeIdx.at(-1) === phonemeIdx &&
          firstSyl + 1 < syl.syllables.length;
        const isOnset =
          syl.syllables[firstSyl]?.phonemeIdx[0] === phonemeIdx && firstSyl > 0;
        if (isCoda) {
          pushLetters(firstSyl, grapheme.slice(0, 1), unitKind(phs));
          pushLetters(firstSyl + 1, grapheme.slice(1), unitKind(phs));
          return;
        }
        if (isOnset) {
          pushLetters(firstSyl - 1, grapheme.slice(0, 1), unitKind(phs));
          pushLetters(firstSyl, grapheme.slice(1), unitKind(phs));
          return;
        }
      }
      if (lastSyl > firstSyl && grapheme.length >= 2) {
        let boundaryPhoneme = raw.phonemeStart;
        while (
          boundaryPhoneme < raw.phonemeEnd &&
          syllableOfPhoneme(boundaryPhoneme) === firstSyl
        ) {
          boundaryPhoneme += 1;
        }
        const morphInside = strongMorphInside(raw.start, raw.end);
        let splitAt: number;
        if (morphInside !== undefined) splitAt = morphInside - raw.start;
        else if (/^(en|on|om|al|el|io|ia|ea|eo|ua|ue|ui)$/.test(gl)) splitAt = 1;
        else if (/^(xious|xion|xial)$/.test(gl)) splitAt = 1;
        else if (/^(aught|ought)$/.test(gl)) splitAt = grapheme.length - 1;
        else if (/(ire|ure|ere|are|ore)$/.test(gl)) splitAt = grapheme.length - 2;
        else if (gl === "our") splitAt = 1;
        else {
          const inFirst = boundaryPhoneme - raw.phonemeStart;
          const total = Math.max(1, raw.phonemeEnd - raw.phonemeStart);
          splitAt = Math.min(
            grapheme.length - 1,
            Math.max(1, Math.round((grapheme.length * inFirst) / total)),
          );
        }
        const firstPhonemes = tok.phonemes.slice(raw.phonemeStart, boundaryPhoneme);
        const lastPhonemes = tok.phonemes.slice(boundaryPhoneme, raw.phonemeEnd);
        pushLetters(firstSyl, grapheme.slice(0, splitAt), unitKind(firstPhonemes));
        pushLetters(
          Math.min(lastSyl, firstSyl + 1),
          grapheme.slice(splitAt),
          unitKind(lastPhonemes),
        );
        return;
      }
      const morphInside = strongMorphInside(raw.start, raw.end);
      if (morphInside !== undefined && grapheme.length >= 2) {
        const splitAt = morphInside - raw.start;
        const phonemeFirst =
          raw.phonemeEnd ===
          (syl.syllables[firstSyl]?.phonemeIdx.at(-1) ?? -1) + 1;
        if (phonemeFirst && firstSyl + 1 < syl.syllables.length) {
          pushLetters(firstSyl, grapheme.slice(0, splitAt), unitKind(phs));
          pushLetters(firstSyl + 1, grapheme.slice(splitAt), "silent");
          return;
        }
        if (!phonemeFirst && firstSyl > 0) {
          pushLetters(firstSyl - 1, grapheme.slice(0, splitAt), "silent");
          pushLetters(firstSyl, grapheme.slice(splitAt), unitKind(phs));
          return;
        }
      }
      pushLetters(firstSyl, grapheme, unitKind(phs));
    });
  }

  const syllables: PhonicsSyllable[] = syl.syllables.map((s, idx) => {
    const syllableLetters = alignment ? (textParts[idx] ?? []) : [];
    const phonemes = s.phonemeIdx.map((k) => tok.phonemes[k] ?? "");
    const text = alignment
      ? syllableLetters.map((l) => l.ch).join("")
      : null;
    // Core = the vowel-kind letters of the syllable (ea/ou/ar/tion…);
    // a syllabic-consonant syllable (ful /fl/, tle /tl/) cores on
    // the sounded consonant letter, never on a silent e.
    let coreStart = -1;
    let coreEnd = -1;
    syllableLetters.forEach((l, li) => {
      if (l.kind === "vowel") {
        if (coreStart < 0) coreStart = li;
        coreEnd = li + 1;
      }
    });
    if (
      coreStart < 0 &&
      syllableLetters.length > 0 &&
      !phonemes.some((p) => VOWEL_PHONEMES.has(p))
    ) {
      for (let li = syllableLetters.length - 1; li >= 0; li--) {
        if (syllableLetters[li]?.kind === "consonant") {
          coreStart = li;
          coreEnd = li + 1;
          break;
        }
      }
      if (coreStart < 0) {
        coreStart = syllableLetters.length - 1;
        coreEnd = syllableLetters.length;
      }
    }
    const nextSyllable = syl.syllables[idx + 1];
    const nextPhoneme =
      nextSyllable && nextSyllable.phonemeIdx.length > 0
        ? tok.phonemes[nextSyllable.phonemeIdx[0] ?? 0]
        : undefined;
    return {
      text,
      letters: syllableLetters,
      kinds: syllableLetters
        .map((l) => (l.kind === "vowel" ? "v" : l.kind === "silent" ? "s" : "c"))
        .join(""),
      coreStart,
      coreEnd,
      phonemes,
      stress: s.stress,
      type: classifySyllable({
        wordLower: lower,
        text: text ?? "",
        phonemes,
        units: (allUnits ?? []).filter((u) => u.syllable === idx),
        index: idx,
        total: syl.syllables.length,
        nextPhoneme,
        stress: s.stress,
      }),
    };
  });

  if (allUnits) assignRuleCodes(lower, allUnits, syllables);
  const ruleCodes = [...new Set((allUnits ?? []).flatMap((u) => (u.rule ? [u.rule] : [])))];

  const features = new Set<string>(syl.boundaryTags);
  if (silentCount > 0 && silentCount < 99) features.add("silentLetter");
  if (syllables.some((s) => s.phonemes.some((p) => p === "ə" || p === "ɚ"))) {
    features.add("weakSchwa");
  }
  if (syllables.some((s) => !s.phonemes.some((p) => VOWEL_PHONEMES.has(p)))) {
    features.add("syllabicConsonant");
  }
  if (syl.nuclei.some((n, i) => i > 0 && n === (syl.nuclei[i - 1] ?? -2) + 1)) {
    features.add("hiatus");
  }
  if (syllables.some((s) => s.type === "consonantLe")) features.add("consonantLe");
  if (syllables.some((s) => s.type === "exception")) features.add("magicEException");
  if (lower.includes("ough")) features.add("ough");
  if ((allUnits ?? []).some((u) => /^(sh|ch|th|ph|wh|ck|ng)$/i.test(u.grapheme))) {
    features.add("digraph");
  }
  const lastSyllable = syllables[syllables.length - 1];
  if (lower.endsWith("ed") && lastSyllable) {
    const syllabicEd =
      lastSyllable.phonemes.length >= 2 &&
      (lastSyllable.phonemes.at(-2) === "ɪ" || lastSyllable.phonemes.at(-2) === "ə") &&
      lastSyllable.phonemes.at(-1) === "d" &&
      syllables.length > 1;
    features.add(syllabicEd ? "edSyllabic" : "edNonSyllabic");
  }
  if (lower.endsWith("es") && lastSyllable) {
    const syllabicEs =
      lastSyllable.phonemes.length >= 2 &&
      (lastSyllable.phonemes.at(-2) === "ɪ" || lastSyllable.phonemes.at(-2) === "ə") &&
      (lastSyllable.phonemes.at(-1) === "z" || lastSyllable.phonemes.at(-1) === "s") &&
      syllables.length > 1;
    features.add(syllabicEs ? "esSyllabic" : "esNonSyllabic");
  }

  result = {
    word,
    ipa: tok.cleaned,
    phonemes: syl.phonemes,
    syllables,
    units,
    meanCost,
    maxCost: alignment?.maxCost ?? Number.POSITIVE_INFINITY,
    silentCount,
    degraded,
    audit: {
      boundaries: syl.boundaryTags,
      features: [...features],
      morphologyBoundaries: syl.morphologyBoundaries,
      rules: ruleCodes,
    },
  };
  cache.set(cacheKey, result);
  return result;
}
