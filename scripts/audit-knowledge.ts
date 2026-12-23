#!/usr/bin/env bun
/** 知识五表专栏全量审计（只读）：盘点/关联/逻辑/数据质量出数。
 *  bun scripts/audit-knowledge.ts [--json]
 */
import { dataset } from "../server/src/dataset";
import {
  AFFIXES, CONCEPTS, CONCEPT_EXAMPLES, CONNECTOR_META, GUESS_LADDER,
  LOGIC_CHUNK_ANCHORS, UNLISTED_METHOD_BADGE, conceptsForTable,
  priorityView, registrySections, validateConcepts, type TableKind,
} from "../server/src/concepts";
import { morphologyRegistry, morphNormKey } from "../server/src/morphology";
import { morphologyPracticePools, ED_ING_PAIRS } from "../server/src/morphology-practice";
import { ROOTS, WORD_TREES, GUESS_BANK, AFFIX_GROUPS } from "../server/src/roots-data";
import { PRESET_COURSES } from "../server/src/preset-courses";
import { BOOK_COURSES } from "../server/src/book-courses";
import {
  ALL_MODULE_LESSONS, GRAMMAR_LESSONS, KNOWLEDGE_QUESTIONS, PHONICS_LESSONS,
} from "../client/src/modules-data";
import { STORY_CHAPTERS, STORY_QUICK_TABLE } from "../client/src/story-data";
import { PHONEMES, LESSON_PHONEMES, canonicalPhoneme } from "../client/src/phonemes-data";

const ds = await dataset();
const reg = await morphologyRegistry();
const wordByLower = new Map(ds.words.map((w) => [w.word.toLowerCase(), w]));
const chunkByLower = new Map(ds.chunks.map((c) => [c.chunk.toLowerCase(), c]));
const patternById = ds.patternById;
const out: Record<string, unknown> = {};
const issues: { sev: string; area: string; detail: string }[] = [];
const issue = (sev: string, area: string, detail: string) => issues.push({ sev, area, detail });

// ---------- 1 盘点 ----------
const tables: TableKind[] = ["phonics", "wordform", "syntax", "function", "connectors"];
out.base = { words: ds.words.length, chunks: ds.chunks.length, patterns: ds.patterns.length,
  patternGroups: Object.fromEntries(["搭配句型", "语法句型"].map((g) => [g, ds.patterns.filter((p) => p.group === g).length])) };
out.tables = Object.fromEntries(tables.map((k) => {
  const cs = conceptsForTable(k);
  const secs = registrySections(k);
  return [k, {
    concepts: cs.length,
    byType: Object.fromEntries([...new Set(cs.map((c) => c.type))].map((t) => [t, cs.filter((c) => c.type === t).length])),
    sections: secs.map((s) => ({ title: s.title, rows: s.rows.length })),
    sectionRows: secs.reduce((n, s) => n + s.rows.length, 0),
    emptyLookup: cs.filter((c) => !c.lookup.trim()).length,
    emptyExample: cs.filter((c) => !c.example.trim()).length,
    priority: cs.filter((c) => c.priority).length,
  }];
}));
out.lessons = {
  phonics: PHONICS_LESSONS.map((l) => ({ id: l.id, group: l.group, title: l.title, points: l.points.length })),
  grammarCount: GRAMMAR_LESSONS.length,
  grammarGroups: Object.fromEntries([...new Set(GRAMMAR_LESSONS.map((l) => l.group))].map((g) => [g, GRAMMAR_LESSONS.filter((l) => l.group === g).length])),
  grammarPoints: GRAMMAR_LESSONS.reduce((n, l) => n + l.points.length, 0),
  grammarExamples: GRAMMAR_LESSONS.reduce((n, l) => n + l.points.reduce((m, p) => m + (p.examples?.length ?? 0), 0), 0),
  phonicsPoints: PHONICS_LESSONS.reduce((n, l) => n + l.points.length, 0),
};
out.morphology = reg.stats;
out.morphTiersByType = Object.fromEntries(["root", "prefix", "suffix"].map((t) => [t,
  Object.fromEntries(["core", "common", "supplement"].map((tier) => [tier, reg.labels.filter((l) => l.type === t && l.tier === tier).length]))]));
out.morphStarByType = Object.fromEntries(["root", "prefix", "suffix"].map((t) => [t, reg.labels.filter((l) => l.type === t && l.star).length]));
out.validateConcepts = validateConcepts();

// ⭐ 单一真相：concepts priority vs roots-data PRIORITY_LISTS vs morphology star vs AFFIXES
out.star = {
  conceptPriority: CONCEPTS.filter((c) => c.priority).map((c) => `${c.table}:${c.name}`),
  priorityViews: Object.fromEntries(["启蒙", "进阶", "高频", "学术"].map((v) => [v, priorityView(v)])),
  rootsPriority: ROOTS.filter((r) => r.priority).map((r) => r.root),
  affixPriority: AFFIXES.filter((a) => a.priority).map((a) => a.affix),
  morphStar: reg.stats.starCount,
};
// 方法层口径：25 前缀? 36 词根 25 后缀?
out.methodLayer = {
  affixPrefixes: AFFIXES.filter((a) => a.kind === "prefix").length,
  affixSuffixes: AFFIXES.filter((a) => a.kind === "suffix").length,
  roots36: ROOTS.length,
  affixGroupsRaw: AFFIX_GROUPS.map((g) => ({ title: (g as { title?: string }).title, n: JSON.stringify(g).length })),
  guessBank: GUESS_BANK.length, guessLadder: GUESS_LADDER.length, wordTrees: WORD_TREES.length,
};
// 方法层词缀/词根与 412 标签库 form 对照（归一后是否能在标签库找到）
const labelForms = new Set(reg.labels.map((l) => morphNormKey(l.form.replace(/[-/]/g, " "))));
const labelTitles = reg.labels.map((l) => l.title.toLowerCase());
function affixInLabels(affix: string): boolean {
  const core = affix.replace(/-/g, "").split("/")[0] ?? "";
  return reg.labels.some((l) => {
    const f = l.form.toLowerCase().replace(/-/g, "");
    return f.split(/[/\s]/).includes(core) || l.title.toLowerCase().includes(core);
  });
}
out.methodVsLabels = {
  affixesNotInLabels: AFFIXES.filter((a) => !affixInLabels(a.affix)).map((a) => a.affix),
  rootsNotInLabels: ROOTS.filter((r) => !r.root.split("/").some((part) =>
    reg.labels.some((l) => l.type === "root" && (l.form.toLowerCase().replace(/-/g, "").split(/[/\s]/).includes(part.replace(/-/g, "")) || l.title.toLowerCase().includes(part))))).map((r) => r.root),
};

// ---------- 2 关联：可点例词命中 ----------
type Click = { src: string; word: string };
const clicks: Click[] = [];
const WORD_RE = /[A-Za-z]+(?:·[A-Za-z]+)+|[A-Za-z][A-Za-z'-]*/g;
for (const lesson of ALL_MODULE_LESSONS) {
  for (const p of lesson.points) {
    if (!p.table) continue;
    for (const row of p.table.rows) {
      for (const c of p.table.exampleColumns ?? []) {
        for (const m of (row[c] ?? "").match(WORD_RE) ?? []) {
          const w = m.replace(/·/g, "");
          if (w.length > 1) clicks.push({ src: `${lesson.id} 表格`, word: w });
        }
      }
    }
  }
}
for (const row of STORY_QUICK_TABLE.rows) {
  for (const c of STORY_QUICK_TABLE.exampleColumns ?? []) {
    for (const m of (row[c] ?? "").match(WORD_RE) ?? []) {
      const w = m.replace(/·/g, "");
      if (w.length > 1) clicks.push({ src: "story 速查表", word: w });
    }
  }
}
for (const ch of STORY_CHAPTERS) {
  for (const b of ch.blocks) {
    if (!("words" in b)) continue;
    for (const item of b.words) {
      const w = typeof item === "string" ? item : item.w;
      for (const part of w.split("→")) clicks.push({ src: `story ${ch.id}`, word: part.trim().replace(/·/g, "") });
    }
  }
  for (const rel of ch.related) {
    if (!ALL_MODULE_LESSONS.some((l) => l.id === rel.id)) issue("高", "story互链", `${ch.id} related ${rel.id} 不存在`);
  }
}
const clickMiss = clicks.filter((c) => !wordByLower.has(c.word.toLowerCase()));
out.clickable = {
  total: clicks.length, unique: new Set(clicks.map((c) => c.word.toLowerCase())).size,
  missTotal: clickMiss.length,
  missUnique: [...new Map(clickMiss.map((c) => [c.word.toLowerCase(), c])).values()],
  hitRate: `${(((clicks.length - clickMiss.length) / clicks.length) * 100).toFixed(1)}%`,
};

// 注册表例词（affix/root/tree/ladder/guessbank/phoneme keyword+grapheme）
const regWords: Click[] = [];
for (const a of AFFIXES) for (const w of a.example.split("·")) regWords.push({ src: `词缀 ${a.affix}`, word: w.trim() });
for (const r of ROOTS) for (const [w] of r.family) regWords.push({ src: `词根 ${r.root}`, word: w });
for (const t of WORD_TREES) { regWords.push({ src: `词族树 ${t.base}`, word: t.base }); for (const b of t.branches) regWords.push({ src: `词族树 ${t.base}`, word: b.word }); }
for (const g of GUESS_LADDER) regWords.push({ src: `猜词阶梯 ${g.level}`, word: g.word });
for (const g of GUESS_BANK) regWords.push({ src: "GUESS_BANK", word: (g as { word: string }).word });
for (const p of PHONEMES) {
  regWords.push({ src: `音素 /${p.symbol}/ keyword`, word: p.keyword });
  for (const g of p.graphemes) regWords.push({ src: `音素 /${p.symbol}/ ${g.g}`, word: g.ex });
}
const regMiss = regWords.filter((c) => c.word && !wordByLower.has(c.word.toLowerCase()));
out.registryWords = { total: regWords.length, miss: regMiss };

// relatedPatterns 双向
const relPats = GRAMMAR_LESSONS.flatMap((l) => (l.relatedPatterns ?? []).map((p) => ({ lesson: l.id, ...p })));
out.relatedPatterns = {
  total: relPats.length, unique: new Set(relPats.map((p) => p.id)).size,
  missing: relPats.filter((p) => !patternById.has(p.id)),
  labelMismatch: relPats.filter((p) => patternById.has(p.id) && patternById.get(p.id)?.pattern !== p.label)
    .map((p) => ({ ...p, actual: patternById.get(p.id)?.pattern })),
  lessonsWithout: GRAMMAR_LESSONS.filter((l) => !(l.relatedPatterns?.length)).map((l) => l.id),
  patternsCovered: new Set(relPats.map((p) => p.id)).size,
};
// 句型详情反向：pattern -> grammar lesson 是否有数据结构（静态查：relatedPatterns 是唯一映射）
out.patternReverse = "relatedPatterns 仅在 modules-data；PatternBody 无反向字段（需代码确认）";

// 连接词/功能词 term 与底座词/词块/句型命中
for (const k of ["connectors", "function"] as TableKind[]) {
  const cs = conceptsForTable(k);
  const terms = cs.map((c) => c.name);
  out[`${k}Terms`] = {
    total: terms.length,
    wordHit: terms.filter((t) => wordByLower.has(t.toLowerCase().replace(/\.\.\.$/, ""))),
    chunkHit: terms.filter((t) => chunkByLower.has(t.toLowerCase())),
    patternHit: terms.filter((t) => ds.patterns.some((p) => p.pattern.toLowerCase() === t.toLowerCase())),
    chineseOrTask: terms.filter((t) => /[\u4e00-\u9fff]/.test(t)),
  };
}
out.connectorMetaMissing = conceptsForTable("connectors").map((c) => c.name).filter((n) => !CONNECTOR_META[n]);
out.connectorMetaOrphan = Object.keys(CONNECTOR_META).filter((n) => !conceptsForTable("connectors").some((c) => c.name === n));

// 构词标注覆盖 + CEFR
const annotated = [...reg.annotationsByWordId.keys()];
out.annotation = {
  words: annotated.length,
  cefr: Object.fromEntries([...new Set(ds.words.map((w) => w.cefr))].sort().map((c) => [c,
    { annotated: annotated.filter((id) => ds.wordById.get(id)?.cefr === c).length,
      total: ds.words.filter((w) => w.cefr === c).length }])),
  multiLabel: annotated.filter((id) => (reg.annotationsByWordId.get(id)?.length ?? 0) > 1).length,
};
// 标签 CEFR 范围与成员实际
let cefrRangeBad = 0;
for (const l of reg.labels) if (!l.cefrRange) cefrRangeBad++;
out.labelCefrEmpty = cefrRangeBad;

// ---------- 3 逻辑/练习同源 ----------
out.knowledgeQuestions = {
  total: KNOWLEDGE_QUESTIONS.length,
  byModule: Object.fromEntries([...new Set(KNOWLEDGE_QUESTIONS.map((q) => q.moduleId))].map((m) => [m, KNOWLEDGE_QUESTIONS.filter((q) => q.moduleId === m).length])),
  badModule: KNOWLEDGE_QUESTIONS.filter((q) => !ALL_MODULE_LESSONS.some((l) => l.id === q.moduleId)).map((q) => q.moduleId),
  answerNotFirst: KNOWLEDGE_QUESTIONS.filter((q) => q.answerIndex !== 0).length,
  dupOptions: KNOWLEDGE_QUESTIONS.filter((q) => new Set(q.options).size !== q.options.length).map((q) => q.prompt),
};
out.morphPools = morphologyPracticePools(reg, ds.words, ds.wordById);
out.edIng = { pairs: ED_ING_PAIRS.length, miss: ED_ING_PAIRS.flat().filter((w) => !wordByLower.has(w.toLowerCase())) };

// preset/book 容器课单元 vs concepts owner 单元名对账
const allCourses = [...PRESET_COURSES, ...BOOK_COURSES];
out.courses = allCourses.map((c) => ({ name: c.name, units: c.units.map((u) => ({ title: u.title, entries: u.entries.length })) }));

// ---------- 5 数据质量 ----------
// 语法例句完整句：en 以 .?! 结尾（✗→✓ 转换行取 ✓ 后）
const badSentences: string[] = [];
for (const l of GRAMMAR_LESSONS) for (const p of l.points) for (const e of p.examples ?? []) {
  const s = e.en.split("→").pop()?.replace(/[✗✓]/g, "").trim() ?? "";
  if (!/[.?!…]$/.test(s) && !/^[A-Z][a-z]+ [a-z]+$/.test(s)) badSentences.push(`${l.id}: ${e.en}`);
  if (!e.zh.trim()) badSentences.push(`${l.id} 无中文: ${e.en}`);
}
out.grammarBadSentences = badSentences;
// 拼读表英美 IPA 与底座对照（accentColumns 表）
const ipaMismatch: string[] = [];
for (const lesson of PHONICS_LESSONS) for (const p of lesson.points) {
  const t = p.table; if (!t?.accentColumns || !t.exampleColumns) continue;
  for (const row of t.rows) {
    const w = (row[t.exampleColumns[0] ?? 0] ?? "").trim().toLowerCase();
    const base = wordByLower.get(w); if (!base) continue;
    const uk = row[t.accentColumns[0]] ?? ""; const us = row[t.accentColumns[1]] ?? "";
    if (uk.startsWith("/") && base.ipaUk && uk !== `/${base.ipaUk.replace(/\//g, "")}/`)
      ipaMismatch.push(`${lesson.id} ${w} UK 表${uk} 底座/${base.ipaUk}/`);
    if (us.startsWith("/") && base.ipaUs && us !== `/${base.ipaUs.replace(/\//g, "")}/`)
      ipaMismatch.push(`${lesson.id} ${w} US 表${us} 底座/${base.ipaUs}/`);
  }
}
out.ipaMismatch = ipaMismatch;
// 构词词条 phonetic/definition 与底座
let phonDiff = 0; const phonDiffEx: string[] = [];
for (const l of reg.labels) for (const e of l.entries) {
  const base = ds.wordById.get(e.baseWordId); if (!base) continue;
  const clean = (s: string) => s.replace(/[\/\[\]]/g, "").trim();
  if (e.phonetic && clean(e.phonetic) !== clean(base.ipaUs) && clean(e.phonetic) !== clean(base.ipaUk)) {
    phonDiff++; if (phonDiffEx.length < 15) phonDiffEx.push(`${e.word} 书${e.phonetic} 底座UK/${base.ipaUk}/ US/${base.ipaUs}/`);
  }
}
out.morphPhoneticDiff = { count: phonDiff, examples: phonDiffEx };
// 音素 lesson 互链 + LESSON_PHONEMES 双向
out.phonemeLinks = {
  total: PHONEMES.length,
  byCategory: Object.fromEntries([...new Set(PHONEMES.map((p) => p.category))].map((c) => [c, PHONEMES.filter((p) => p.category === c).length])),
  badLesson: PHONEMES.filter((p) => p.lesson < 1 || p.lesson > 13).map((p) => p.symbol),
  lessonPhonemesKeys: Object.keys(LESSON_PHONEMES),
  lessonPhonemesBadSymbol: Object.entries(LESSON_PHONEMES).flatMap(([k, v]) => v.filter((s) => !canonicalPhoneme(s)).map((s) => `${k}:${s}`)),
  phonemeNotInLessonList: PHONEMES.filter((p) => !(LESSON_PHONEMES[p.lesson] ?? []).includes(p.symbol)).map((p) => `${p.symbol}->${p.lesson}`),
  contrastMissing: PHONEMES.filter((p) => !canonicalPhoneme(p.contrastSymbol)).map((p) => p.symbol),
  pairMissing: PHONEMES.filter((p) => p.pair && !canonicalPhoneme(p.pair)).map((p) => p.symbol),
};
// 重复条目：concepts 同表同名、registry rows、lessons title、morph labels form+type
const dup = (arr: string[]) => [...new Set(arr.filter((x, i) => arr.indexOf(x) !== i))];
out.duplicates = {
  conceptName: dup(CONCEPTS.map((c) => `${c.table}:${c.name}`)),
  lessonTitle: dup(ALL_MODULE_LESSONS.map((l) => l.title)),
  morphFormType: dup(reg.labels.map((l) => `${l.type}:${l.form.toLowerCase()}`)),
  morphEntryWordLabel: dup(reg.labels.flatMap((l) => l.entries.map((e) => `${l.id}:${e.baseWordId}`))),
  affix: dup(AFFIXES.map((a) => a.affix)),
  root: dup(ROOTS.map((r) => r.root)),
};
// 2026-12-23 待决策四项处理后指标
out.pendingFour = {
  unlistedMethod: CONCEPTS.filter((c) => c.badge === UNLISTED_METHOD_BADGE).map((c) => c.name),
  conceptExamplesFilled: Object.keys(CONCEPT_EXAMPLES).length,
  exampleCoverage: Object.fromEntries(tables.map((k) => {
    const cs = conceptsForTable(k);
    return [k, `${cs.filter((c) => c.example.trim()).length}/${cs.length}`];
  })),
  questionCoverage: {
    total: KNOWLEDGE_QUESTIONS.length,
    phonicsLessons: `${PHONICS_LESSONS.filter((l) => l.id !== "phonics-story" && KNOWLEDGE_QUESTIONS.some((q) => q.moduleId === l.id)).length}/13`,
    grammarLessons: `${GRAMMAR_LESSONS.filter((l) => KNOWLEDGE_QUESTIONS.some((q) => q.moduleId === l.id)).length}/30`,
  },
  logicChunks: {
    chunks: ds.chunks.filter((c) => c.chunkType === "逻辑连接").length,
    anchors: Object.keys(LOGIC_CHUNK_ANCHORS).length,
    sameName: Object.entries(LOGIC_CHUNK_ANCHORS).filter(([a, b]) => a === b).length,
  },
};
out.issues = issues;
console.log(JSON.stringify(out, null, 1));
