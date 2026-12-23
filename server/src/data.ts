// Built-in reference dataset generated at build time from the user's own
// uploaded libraries: words_11000 (11,000 words), chunks_1100 (1,100 chunks,
// audited/revised by scripts/revise-chunks-1100.py: chunk type, variant->main
// links, unified subcategories, US IPA symbols), and the pattern library
// (`p` array, 400 rows: collocation_patterns 300 as group 搭配句型 keeping
// chunk-taxonomy category/subcategory + collocations, sentence_patterns 100
// as group 语法句型； neither source has IPA, so per-word phonics comes from
// the word library), the value-score learning queue, and the 180-word /
// 30-chunk diagnostic sets. Pattern import: scripts/import-patterns-p0.py.
// Gzip + base64 keeps the server bundle small; decoded once on first use.
import { DATA_PART_1 } from "./data-part1";
import { DATA_PART_2 } from "./data-part2";
import { DATA_PART_3 } from "./data-part3";
import { DATA_PART_4 } from "./data-part4";
import { DATA_PART_5 } from "./data-part5";
import { DATA_PART_6 } from "./data-part6";
import { DATA_PART_7 } from "./data-part7";
import { DATA_PART_8 } from "./data-part8";

export const DATA_B64 =
  DATA_PART_1 +
  DATA_PART_2 +
  DATA_PART_3 +
  DATA_PART_4 +
  DATA_PART_5 +
  DATA_PART_6 +
  DATA_PART_7 +
  DATA_PART_8;
