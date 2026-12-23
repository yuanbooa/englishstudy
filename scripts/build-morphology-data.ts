#!/usr/bin/env bun
/**
 * 构词法标签库打包（P1 融合，2026-12-22）。
 *
 * 数据源：用户上传《英语词根词缀拆解记忆》5 册 PDF 解析出的 465 标签
 * 数据集（独立应用「构词法记单词」client/src/data/dataset.json，
 * 247 词根 / 113 前缀 / 105 后缀、1724 词条、6019 派生词）。
 * 本脚本做导入清洗后 gzip+base64 打包为 server/src/morphology-data.ts，
 * 与底座 data.ts / phonics-data.ts 同口径，服务端解码、随应用离线可用。
 *
 * 清洗（全部据 PDF 原文核对，不编造）：
 * 1. 连字 fi/ff/fl/ffi/ffl 丢失残留：派生词词头被拆成两截
 *    （certi cate / di usive / o cer / ex 等 124 处），按插入连字
 *    候选 + 底座词表四元模型选形修复，6 处模型选错手动覆盖。
 * 2. 词头残缺 3 处按原文修正：ora→flora、countereflect→
 *    countereffect、fish（-ery 条）→fishery，及其派生词残缺。
 * 3. 释义串栏 29 条（以 • 开头、混入派生词释义）：取末尾本词释义段。
 * 4. 词源段个别连字残留（a re→afire）。
 *
 * 用法：bun scripts/build-morphology-data.ts [dataset.json 路径]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { dataset } from "../server/src/dataset";

interface Entry {
  n: number;
  word: string;
  phonetic: string;
  definition: string;
  breakdown: { part: string; gloss: string }[];
  mnemonic: string;
  derivatives: string[];
  note: string;
}
interface Label {
  id: string;
  type: "root" | "prefix" | "suffix";
  seq: number;
  globalSeq: number;
  title: string;
  form: string;
  meaningEn: string;
  meaningZh: string;
  group: string;
  star: boolean;
  category: string;
  etymology: string;
  entries: Entry[];
  book: number;
  page: number;
}

const srcPath =
  process.argv[2] ??
  join(
    import.meta.dir,
    "../../gou-ci-fa-ji-dan-ci/client/src/data/dataset.json",
  );
const labels = JSON.parse(readFileSync(srcPath, "utf8")) as Label[];

// ---- 连字修复模型：底座 11,000 词 + 书中词条作词表 ----
const ds = await dataset();
const dict = new Set(ds.words.map((w) => w.word.toLowerCase()));
for (const l of labels) for (const e of l.entries) dict.add(e.word.toLowerCase());
const n4 = new Map<string, number>();
for (const w of dict) {
  const s = `^^^${w}$$$`;
  for (let i = 0; i + 4 <= s.length; i++) {
    const g = s.slice(i, i + 4);
    n4.set(g, (n4.get(g) ?? 0) + 1);
  }
}
function score(w: string): number {
  if (dict.has(w)) return 1e6;
  const s = `^^^${w}$$$`;
  let sc = 0;
  for (let i = 0; i + 4 <= s.length; i++) {
    sc += Math.log((n4.get(s.slice(i, i + 4)) ?? 0) + 0.01);
  }
  return sc;
}
const LIG: [string, number][] = [
  ["fi", 0],
  ["ff", 0.5],
  ["fl", 0.5],
  ["ffi", 2],
  ["ffl", 3],
];
function pick(cands: string[]): string {
  return cands
    .map((c, i) => [c, score(c.toLowerCase()) - (LIG[i]?.[1] ?? 0)] as const)
    .sort((a, b) => b[1] - a[1])[0]![0];
}
// 模型选错的手动覆盖（据词形常识与原文：modificator / proofless /
// detoxifier / vivifier）。
const HEAD_OVERRIDE = new Map<string, string>(Object.entries({
  "modi cator": "modificator",
  "modi cative": "modificative",
  "modi cate": "modificate",
  "proo ess": "proofless",
  "detoxi er": "detoxifier",
  "vivi er": "vivifier",
  sherman: "fisherman",
}));
let ligatureFixed = 0;
function repairDerivative(d: string): string {
  const head2 = d.split(" ").slice(0, 2).join(" ");
  const override =
    HEAD_OVERRIDE.get(head2) ?? HEAD_OVERRIDE.get(d.split(" ")[0] ?? "");
  if (override) {
    ligatureFixed++;
    return (
      override +
      d.slice(
        HEAD_OVERRIDE.has(head2) ? head2.length : (d.split(" ")[0] ?? "").length,
      )
    );
  }
  const m = d.match(
    /^([A-Za-z]+) ([a-z]+) ((?:n\.|adj\.|adv\.|v\.|prep\.|conj\.|pron\.)[\s\S]*)$/,
  );
  if (m) {
    ligatureFixed++;
    return `${pick(LIG.map(([lig]) => `${m[1]}${lig}${m[2]}`))} ${m[3]}`;
  }
  const m2 = d.match(/^([a-z]{2}) ((?:n\.|adj\.|adv\.|v\.)[\s\S]*)$/);
  if (m2) {
    ligatureFixed++;
    return `${pick(LIG.map(([lig]) => `${lig}${m2[1]}`))} ${m2[2]}`;
  }
  return d;
}

// ---- 释义串栏清理：• 开头时取末尾本词释义段 ----
let definitionFixed = 0;
function cleanDefinition(def: string): string {
  if (!def.startsWith("•")) return def;
  const re = /(n\.|adj\.|adv\.|v\.|prep\.|conj\.|pron\.)/g;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(def)) !== null) {
    // 本词释义段的词性标记紧跟在中文释义之后（串栏派生词之间以 • 分隔）
    if (m.index > 0 && /[\u4e00-\u9fff；：）)]/.test(def[m.index - 1] ?? "")) {
      last = m;
    }
  }
  if (!last) return def.replace(/^•/, "");
  definitionFixed++;
  return def.slice(last.index);
}

// ---- 词头残缺按原文修正 ----
const WORD_FIX: Record<string, string> = {
  "root-044:ora": "flora",
  "prefix-029:countereflect": "countereffect",
  "suffix-031:fish": "fishery",
};

for (const label of labels) {
  label.etymology = label.etymology.replace("a re 等", "afire 等");
  for (const entry of label.entries) {
    // 抽样核对发现的部件串栏：aloud 原文为 a（在……状态中）+ loud（大声的）。
    if (label.id === "prefix-003" && entry.word === "aloud") {
      entry.breakdown = [
        { part: "a", gloss: "在……状态中" },
        { part: "loud", gloss: "大声的" },
      ];
    }
    const fixed = WORD_FIX[`${label.id}:${entry.word}`];
    if (fixed) entry.word = fixed;
    entry.definition = cleanDefinition(entry.definition);
    entry.derivatives = entry.derivatives.map((d) => {
      let out = repairDerivative(d);
      if (label.id === "root-044" && entry.word === "flora") {
        out = out
          .replace(/^oral adj\./, "floral adj.")
          .replace(/研究者oral$/, "研究者");
      }
      return out;
    });
  }
}

const entryCount = labels.reduce((a, l) => a + l.entries.length, 0);
const derivCount = labels.reduce(
  (a, l) => a + l.entries.reduce((x, e) => x + e.derivatives.length, 0),
  0,
);
const byType = (t: string) => labels.filter((l) => l.type === t).length;
console.log(
  `labels ${labels.length} (root ${byType("root")} / prefix ${byType("prefix")} / suffix ${byType("suffix")}), entries ${entryCount}, derivatives ${derivCount}, star ${labels.filter((l) => l.star).length}`,
);
console.log(
  `ligature fixed ${ligatureFixed}, definition cleaned ${definitionFixed}`,
);
if (labels.length !== 465 || entryCount !== 1724 || derivCount !== 6019) {
  throw new Error("数据集规模与审计口径不一致，停止打包");
}

const json = JSON.stringify(labels);
const b64 = gzipSync(Buffer.from(json, "utf8"), { level: 9 }).toString(
  "base64",
);
const chunks: string[] = [];
for (let i = 0; i < b64.length; i += 100) chunks.push(b64.slice(i, i + 100));
const out = `// 构词法标签库（P1 融合）：《英语词根词缀拆解记忆》465 标签
// （247 词根 / 113 前缀 / 105 后缀）、1724 词条、6019 派生词，
// gzip+base64 打包，服务端 morphology.ts 解码。生成脚本
// scripts/build-morphology-data.ts（含连字修复与串栏清理记录），
// 数据随应用打包、离线可用；标注只挂底座引用，不建学习条目。
export const MORPHOLOGY_B64 =
${chunks.map((c) => `  "${c}"`).join(" +\n")};
`;
const outPath = join(import.meta.dir, "../server/src/morphology-data.ts");
writeFileSync(outPath, out);
console.log(`wrote ${outPath} (${Math.round(out.length / 1024)} KB)`);
