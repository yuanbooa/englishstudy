# Data Plan

## External sources

### CMU Pronouncing Dictionary (CMUdict 0.7b) — American IPA cross-check

- Source: Carnegie Mellon University, North American English pronouncing
  dictionary, 134,000+ words, ARPAbet 39 phonemes with 0/1/2 stress.
- Download URL (verbatim):
  https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict
- Licence: BSD-2-Clause style; commercial use allowed with copyright
  notice retained. Copyright (C) 1993-2015 Carnegie Mellon University.
  All rights reserved.
- Use in this artifact: offline cross-validation only, via
  `scripts/audit-us-ipa.ts`. The dictionary itself is not bundled or
  redistributed; only human-reviewed correction conclusions are recorded
  in `server/src/us-ipa-corrections.ts`, and aggregate audit counts in
  `scripts/us-ipa-audit-report.json`. Existing dictionary-style broad
  transcription (`ipaUs`) is never bulk-overwritten with CMU conversions.
- Attribution is shown in-app under 「我的 → 数据与维护」 and in README.md.

### Auxiliary references (manual spot-check only, not merged)

- Wiktionary / WikiPron American IPA: CC BY-SA 4.0. Manual spot-checking
  only; the dataset is not merged into the lexicon to avoid share-alike
  contamination of the project's own data.
- MFA `english_us_arpa` dictionary (266,823 words, CC BY 4.0, derived
  from WikiPron): coverage reference only.
- Cambridge / Merriam-Webster / Oxford online dictionaries: no open-data
  licence for bulk use; individual words may be checked manually, never
  scraped into the database.

### Phoneme master-tape audio — evaluated, not embedded (2026-12-21)

Layer-1 goal: static US+UK standard recordings for the 44 phonemes plus
combination sounds (tion /ʃən/, qu /kw/, ng /ŋ/, x /ks/), small
opus/mp3 files, lazy-loaded. Sources evaluated:

- Wikimedia Commons IPA recordings (Peter Isotalo et al., CC BY-SA 3.0,
  attribution + share-alike on adaptations): general-IPA consonants and
  monophthongs only; no US/UK pair set, diphthongs and rhotic vowels
  ɝ/ɚ and combination sounds missing, mixed talkers and contexts
  (some intervocalic [aCa]).
- International Phonetic Association chart audio (J. Esling):
  CC BY-NC-ND 4.0 — non-commercial and no derivatives (no trimming or
  loudness normalisation), unsuitable.
- IPAtics audio: Google TTS synthesis, not for sale; phonics-speaker:
  CC BY-NC synthetic model with self-reported quality issues. Both
  unsuitable as a standard master tape.

Decision: ship the `PhonemeAudioPack` interface plus example-word
slow-read fallback, explicitly labelled in settings as master tape not
installed; never synthesise isolated IPA symbols with ordinary TTS and
never present synthetic audio as a master tape. The word layer was
later upgraded with a pre-generated Kokoro audio pack (below); the
phoneme layer decision is unchanged.

### Kokoro-82M word/chunk audio pack (2026-12-22)

- Source: Kokoro-82M by hexgrad, voice `af_heart` (American English,
  user auditioned and approved 2026-12-22). Weights and voices are
  Apache License 2.0; commercial use and redistribution of
  pre-generated audio allowed with licence notice retained.
- Model files used at build time only (not bundled):
  https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/kokoro-v1_0.pth
  https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/config.json
  https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/voices/af_heart.pt
  ONNX conversions evaluated for generation speed:
  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.fp16.onnx
  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx
  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
- Use in this artifact: offline pre-generation of the American word
  layer — 11,000 words (every corrected `ipaUs` variant) + 1,100
  chunks, phoneme-fed from the CMUdict-checked `ipaUs` so audio
  matches the displayed IPA, Opus 24 kbps shards under
  `client/src/assets/audio-us/` with a versioned manifest (per-entry
  id/text/ipa/phonemes/duration/hash, per-shard SHA-256). Generation
  script and report: `scripts/generate-word-audio.py`,
  `scripts/word-audio-report.json`. The client downloads shards on
  demand into local storage and plays them offline via
  `WordAudioPack`. Storage is probed with a three-level fallback
  (IndexedDB -> Cache Storage -> no-persistence online playback):
  embedded WebView/iframe sandboxes may deny IndexedDB and Cache
  Storage, in which case the pack is enabled for online playback
  (Range fetch of the entry slice from the shard, repeat plays via
  the browser HTTP cache) and labelled as such in settings, never
  presented as an offline download. Not downloaded/enabled, not in
  pack, or playback failure falls back to browser voice ranking
  TTS, labelled in settings. British English keeps browser voice
  ranking (no UK pack yet).
- Pack v2 regeneration (2026-12-22): v1 audio was generated with a
  self-made static QDQ int8 quantisation and failed ASR spot-check
  (faster-whisper tiny.en exact match 88/260), so it was rejected.
  v2 is generated directly from the official
  `kokoro-v1.0.fp16.onnx` weights above (only the existing
  pred_dur tensor exposed as a second graph output for segment
  splitting; initializer hash identical, no quantisation). Gate
  before full generation: 30-word subset fp16 list-batch 23/30 vs
  fp16 singles 20/30; 260-entry sample 181/260 (tiny.en) vs v1
  88/260. Devices holding v1 are prompted to re-download v2; old
  shards are disabled and cleared after update.
- Attribution is shown in-app under 「我的 → 数据与维护」 and in
  README.md.

### Morphology label registry — 《英语词根词缀拆解记忆》 (2026-12-22, P1 fusion)

- Source: the user's own uploaded book, 5 PDF volumes / 771 pages
  (`~/workspace/user/files/1__154.pdf`, `2__155.pdf`, `3__155.pdf`,
  `4__154.pdf`, `5__153.pdf`), parsed with `pdftotext -layout` into
  465 labels (247 roots / 113 prefixes / 105 suffixes), 1,724 entries
  with colour-block breakdowns and mnemonics, and 6,019 derivatives.
  The same parsed dataset first shipped in the standalone
  「构词法记单词」 Space (`gou-ci-fa-ji-dan-ci`,
  `client/src/data/dataset.json`); this artifact imports that dataset
  via `scripts/build-morphology-data.ts`, which repairs residual
  fi/ff/fl/ffi/ffl ligature loss (124 derivative headwords + 3 entry
  headwords verified against the PDF text: flora / countereffect /
  fishery) and cleans 29 column-bleed definitions, then packs the
  result gzip+base64 into `server/src/morphology-data.ts` for offline
  use. Book/page provenance is kept per label and shown in label detail.
- Mounting and filtering (user-set principle: align only to the
  11,000-word base, drop obscure unmatched words): entries and
  derivatives are matched to the base in three tiers (exact /
  spelling-normalised / inflection-lemmatised, the audit criteria in
  `~/workspace/your_files/构词法融合数据对账审计.md`). Only matched
  content enters the app: 465 labels -> 412 retained (53 zero-member
  labels dropped, including star label -ed whose only entry
  disheveled is not in the base; retained roots 239 / prefixes 85 /
  suffixes 88, stars 35), 1,724 entries -> 1,083 retained (641
  unmatched dropped), 6,019 derivatives -> 2,016 retained (3,598
  unmatched + 405 under dropped entries). Labels are tiered by base
  member count (unique entry-hit words): core 66 (star or >=5),
  common 250 (2-4), supplement 96 (=1); the column shows core+common
  by default. 1,083 entry hits mount breakdown annotations on 1,001
  unique base words (audit raw-parse figure was 1,077/997; the
  difference is ligature-repaired headwords such as flourish/
  flexible/finite/fluent/fishery now matching). No custom items are
  created and learner progress, familiarity books, scheduling, and
  course references are untouched.
- Attribution is shown in-app in the morphology column and label
  detail （来源：《英语词根词缀拆解记忆》第 N 册 · 第 P 页） and in
  README.md. The book content is the user's own upload, used inside
  the user's own learning app.

### Morphology practice pools — P2 fusion (2026-12-22)

- No new external source: the five exercises (split-meaning,
  root-meaning, family-completion, suffix part-of-speech,
  -ed/-ing direction) generate questions only from the P1-filtered
  registry above plus the 11,000-word base (definitions, examples).
  Pool boundaries follow the pre-build pool audit
  (`~/workspace/proactivity/word-formation-p2-pool/构词法P2题池审计.md`):
  split-meaning 920 core+common annotations with >=2 breakdown parts
  (core 272 / common 648; supplement 86 excluded by default, opt-in;
  77 single-part annotations excluded), root-meaning 214 core+common
  root labels (40/174), family-completion 1,668 label×family-word
  pairs from 202 labels with >=3 base members (core 655 / common
  1,013), suffix-POS 55 core+common suffix labels with an unambiguous
  output part of speech (14/41; supplement 30, "other" group 1 and
  the two ambiguous -y labels excluded).
- -ed/-ing is a fixed 12-pair context set, exactly the audit list
  (bored/boring, excited/exciting, interested/interesting,
  tired/tiring, frightened/frightening, moved/moving,
  relaxed/relaxing, surprised/surprising, amazed/amazing,
  amused/amusing, annoyed/annoying, embarrassed/embarrassing),
  cloze items from base example sentences. One-sided pairs whose
  -ing form is not in the base (disappointing, satisfying, confusing,
  shocking, worrying, depressing, exhausting, terrifying) are never
  added back to pad the pool, per the user's align-only-to-base rule.
- Ordering: new-book words with annotations first, then core tier
  (majority of a set), then common; supplement only when opted in
  for split-meaning. Grading reuses the existing `logQuiz` ledger
  (word items: correct counts only, wrong enters the new-word book;
  label items: knowledge items `morph:<labelId>`), wrong answers
  enter the existing error log attributed by component
  (morph-root / morph-prefix / morph-suffix / morph-ed-ing) and can
  be filtered/redone there. No new progress table, no new learning
  items; the standalone morphology app is untouched.

Everything else is populated by user input and the artifact's own
actions; learner progress data is never sourced externally.

### Course-column audit (2026-12-23)

- No new external source. The audit (`scripts/audit-courses.ts`,
  in-memory SQLite, real action handlers) inventories built-in /
  preset / book / skill / roots courses against the existing
  11,000-word / 1,100-chunk / 400-pattern base and the existing
  custom-item store; fixes are reference validation, archive /
  training-container guards, import/undo semantics, shelf search
  and detail pagination. Report:
  `~/workspace/your_files/课程专栏审核报告.md`.

### Course-governance decisions (2026-12-23)

- No new external source. The course-column audit's pending decisions
  were resolved per user authorization: orphan custom items are
  deleted only when they carry no progress/marks at all (progress,
  familiarity/star, errors, active marks, sentences, task outputs,
  review log), otherwise retained with a source-course annotation;
  same-title topic/scene cards merge archived old-course progress
  into the current speaking-production card (familiarity highest,
  due date nearest, errors/logs/outputs re-owned); archived courses
  leave the shelf main area and today's queue but stay actively
  reviewable, and setting one current un-archives it; preset-course
  note IPA is Americanized to match base `ipaUs`, with labelled
  UK/US contrast retained. Implementation:
  `server/src/course-governance.ts` (snapshot-first, idempotent,
  undoable via `undoRestore`), governance preview counts split
  deletable/retained. Report:
  `~/workspace/your_files/课程专栏审核报告.md` section 六.
