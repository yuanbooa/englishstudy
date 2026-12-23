/**
 * 美式音标（ipaUs）校正表 —— 2026-12-21 美式发音准确性升级。
 *
 * 方法：以 CMU Pronouncing Dictionary（CMUdict 0.7b，卡内基梅隆大学，
 * 北美英语 134,000+ 词，ARPAbet 39 音素带 0/1/2 重音）为交叉校验源，
 * 用 scripts/audit-us-ipa.ts 对 11,000 词 + 1,100 词块的 ipaUs 做归一
 * 比对（忽略记音体系等价差异：ɚ/ər、ɝː/ɜːr、成音节辅音展开、弱读/强读、
 * cot–caught 合并等），人工复核后只修正确认错误，逐条记录于此。
 * 严禁整库用 CMU 转换结果覆盖 ipaUs：现有数据是词典式宽式标音，
 * CMU 是语音识别式标音，整库覆盖会降低学习者可读性。
 *
 * 数据来源与许可：CMU Pronouncing Dictionary 依 BSD-2-Clause 风格许可
 * 发布。Copyright (C) 1993-2015 Carnegie Mellon University. All rights
 * reserved. 本表仅记录经其交叉校验后的人工校正结论，不含 CMU 原始数据。
 *
 * 为什么是校正表而不是改写 data-part*.ts：内置数据集是 gzip+base64
 * 分片，改写会产生不可审阅的整库二进制差异；校正表逐条可审、可回滚，
 * dataset.ts 解码时应用，scripts/generate-phonics.ts 生成拼读数据时
 * 同样应用，scripts/audit-us-ipa.ts 离线严格校验每条 from 与原始数据
 * 一致（运行时若原始数据已变则保留原值，不让页面崩溃）。
 *
 * 类别：true-error 音素实质错误 / stress 重音错位 / notation 记音一致性 /
 * weak-form 功能词强弱读补齐 / variant 多音变体补齐 /
 * chunk-recompose 词块按修正后单词音标重组。
 */

export type UsIpaCorrectionCategory =
  | "true-error"
  | "stress"
  | "notation"
  | "weak-form"
  | "variant"
  | "chunk-recompose";

export interface UsIpaCorrection {
  /** 单词原文（大小写敏感）或词块 id。 */
  key: string;
  /** 校正前 ipaUs（与原始数据集逐字一致，审计脚本严格校验）。 */
  from: string;
  /** 校正后 ipaUs。 */
  to: string;
  category: UsIpaCorrectionCategory;
  reason: string;
}

export const WORD_US_IPA_CORRECTIONS: readonly UsIpaCorrection[] = [
  { key: "toyota", from: "/tɔɪˈoʊtə/", to: "/toʊˈjoʊtə/", category: "true-error", reason: "首音节为 toʊ 非 tɔɪ，且有 j 滑音（CMU: T OW0 Y OW1 T AH0）" },
  { key: "mustard", from: "/ˈmʌstəd/", to: "/ˈmʌstərd/", category: "true-error", reason: "美式 rhotic，-tard 含 r（CMU: M AH1 S T ER0 D），原标音漏 r" },
  { key: "scarecrow", from: "/ˈskerkoʊ/", to: "/ˈskerˌkroʊ/", category: "true-error", reason: "crow 含 r（CMU: S K EH1 R K R OW2），原标音漏 r" },
  { key: "Stockholm", from: "/ˈstɑːkhoʊm/", to: "/ˈstɑːkhoʊlm/", category: "true-error", reason: "-holm 含 l（CMU: S T AA1 K HH OW2 L M），原标音漏 l" },
  { key: "snowball", from: "/ˈsnəʊbɔːl/", to: "/ˈsnoʊbɔːl/", category: "true-error", reason: "美式为 oʊ，原标音误用英式 əʊ（全库唯一）" },
  { key: "superbly", from: "/sʊˈpɜːrbli/", to: "/suːˈpɜːrbli/", category: "true-error", reason: "首音节为 suː 非 sʊ（CMU: S UW1 P ER0 B L IY0 的重音变体）" },
  { key: "amortization", from: "/ˌæmərˈtɪzeɪʃn/", to: "/ˌæmərtɪˈzeɪʃn/", category: "stress", reason: "主重音在 -za-（CMU: AE2 M ER0 T IH0 Z EY1 SH AH0 N），原标音误置于 -ti-" },
  { key: "extraordinarily", from: "/ɪkˈstrɔːrdənerəli/", to: "/ɪkˌstrɔːrdəˈnerəli/", category: "stress", reason: "主重音在 -ner-（CMU: IH0 K S T R AO2 R D AH0 N EH1 R AH0 L IY0），原标音误置于 -traor-" },
  { key: "gear", from: "/ɡɪər/", to: "/ɡɪr/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "headgear", from: "/ˈhedɡɪər/", to: "/ˈhedɡɪr/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "interfere", from: "/ˌɪntərˈfɪər/", to: "/ˌɪntərˈfɪr/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "interference", from: "/ˌɪntərˈfɪərəns/", to: "/ˌɪntərˈfɪrəns/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "glare", from: "/ɡleər/", to: "/ɡler/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "hardware", from: "/ˈhɑːrdweər/", to: "/ˈhɑːrdwer/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "hare", from: "/heər/", to: "/her/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "healthcare", from: "/ˈhelθkeər/", to: "/ˈhelθker/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "heir", from: "/eər/", to: "/er/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "impair", from: "/ɪmˈpeər/", to: "/ɪmˈper/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "impaired", from: "/ɪmˈpeərd/", to: "/ɪmˈperd/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "freeware", from: "/ˈfriːweər/", to: "/ˈfriːwer/", category: "notation", reason: "美式 ɪr/er 记音与 near /nɪr/、care /ker/ 统一（原 ɪər/eər 为英式三合元音写法）" },
  { key: "premier", from: "/prɪˈmɪr/; /prɪˈmɪər/", to: "/prɪˈmɪr/; /priˈmɪr/", category: "notation", reason: "原第二变体 /prɪˈmɪər/ 与第一变体同音（记音差异）；改为 CMU 第二变体 P R IY0 M IH1 R" },
  { key: "dark", from: "/dɑrk/", to: "/dɑːrk/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "far", from: "/fɑr/", to: "/fɑːr/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "park", from: "/pɑrk/", to: "/pɑːrk/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "bar", from: "/bɑr/", to: "/bɑːr/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "cartoon", from: "/kɑrˈtuːn/", to: "/kɑːrˈtuːn/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "dart", from: "/dɑrt/", to: "/dɑːrt/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "daughter", from: "/ˈdɔtər/", to: "/ˈdɔːtər/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "salt", from: "/sɔlt/", to: "/sɔːlt/", category: "notation", reason: "补长音符号，与全库 ɑː/ɔː 记音统一" },
  { key: "her", from: "/hɚ/", to: "/hɝː/; /hɚ/", category: "weak-form", reason: "原仅弱读 /hɚ/；补强读 /hɝː/ 并置于首位（功能词补齐强读/弱读双式（句中弱读、强调或句末强读））" },
  { key: "them", from: "/ðəm/", to: "/ðem/; /ðəm/", category: "weak-form", reason: "原仅弱读 /ðəm/；补强读 /ðem/ 并置于首位（功能词补齐强读/弱读双式（句中弱读、强调或句末强读））" },
  { key: "as", from: "/əz/", to: "/æz/; /əz/", category: "weak-form", reason: "原仅弱读 /əz/；补强读 /æz/ 并置于首位（功能词补齐强读/弱读双式（句中弱读、强调或句末强读））" },
  { key: "at", from: "/ət/", to: "/æt/; /ət/", category: "weak-form", reason: "原仅弱读 /ət/；补强读 /æt/ 并置于首位（功能词补齐强读/弱读双式（句中弱读、强调或句末强读））" },
  { key: "an", from: "/ən/", to: "/æn/; /ən/", category: "weak-form", reason: "原仅弱读 /ən/；补强读 /æn/ 并置于首位（功能词补齐强读/弱读双式（句中弱读、强调或句末强读））" },
  { key: "and", from: "/ænd/", to: "/ænd/; /ənd/", category: "weak-form", reason: "功能词补齐强读/弱读双式（句中弱读、强调或句末强读）" },
  { key: "can", from: "/kæn/", to: "/kæn/; /kən/", category: "weak-form", reason: "功能词补齐强读/弱读双式（句中弱读、强调或句末强读）" },
  { key: "have", from: "/hæv/", to: "/hæv/; /həv/", category: "weak-form", reason: "功能词补齐强读/弱读双式（句中弱读、强调或句末强读）" },
  { key: "from", from: "/frʌm/", to: "/frʌm/; /frəm/", category: "weak-form", reason: "功能词补齐强读/弱读双式（句中弱读、强调或句末强读）" },
  { key: "for", from: "/fɔːr/", to: "/fɔːr/; /fər/", category: "weak-form", reason: "功能词补齐强读/弱读双式（句中弱读、强调或句末强读）" },
  { key: "adult", from: "/əˈdʌlt/", to: "/əˈdʌlt/; /ˈædʌlt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词/形容词常读首音节重音" },
  { key: "read", from: "/riːd/", to: "/riːd/; /red/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：过去式/过去分词读 /red/" },
  { key: "bass", from: "/beɪs/", to: "/beɪs/; /bæs/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：鱼名读 /bæs/，乐器/低音读 /beɪs/" },
  { key: "dove", from: "/dʌv/", to: "/dʌv/; /doʊv/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：dive 过去式读 /doʊv/" },
  { key: "sow", from: "/soʊ/", to: "/soʊ/; /saʊ/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：母猪读 /saʊ/，播种读 /soʊ/" },
  { key: "wound", from: "/wuːnd/", to: "/wuːnd/; /waʊnd/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：wind 过去式读 /waʊnd/，伤口读 /wuːnd/" },
  { key: "invalid", from: "/ɪnˈvælɪd/", to: "/ɪnˈvælɪd/; /ˈɪnvəlɪd/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词（病人）首音节重音" },
  { key: "resume", from: "/rɪˈzuːm/", to: "/rɪˈzuːm/; /ˈrezəmeɪ/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词（简历）读 /ˈrezəmeɪ/" },
  { key: "arithmetic", from: "/əˈrɪθmətɪk/", to: "/əˈrɪθmətɪk/; /ˌærɪθˈmetɪk/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：形容词重音在 -met-" },
  { key: "abstract", from: "/ˈæbstrækt/", to: "/ˈæbstrækt/; /æbˈstrækt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后" },
  { key: "construct", from: "/kənˈstrʌkt/", to: "/kənˈstrʌkt/; /ˈkɑːnstrʌkt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音" },
  { key: "converse", from: "/kənˈvɝːs/", to: "/kənˈvɝːs/; /ˈkɑːnvɝːs/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词/形容词（相反）首音节重音" },
  { key: "compress", from: "/kəmˈpres/", to: "/kəmˈpres/; /ˈkɑːmpres/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词（敷布）首音节重音" },
  { key: "commune", from: "/ˈkɑːmjuːn/", to: "/ˈkɑːmjuːn/; /kəˈmjuːn/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后" },
  { key: "incense", from: "/ˈɪnsens/", to: "/ˈɪnsens/; /ɪnˈsens/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词（激怒）重音在后" },
  { key: "insult", from: "/ɪnˈsʌlt/", to: "/ɪnˈsʌlt/; /ˈɪnsʌlt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音" },
  { key: "incline", from: "/ɪnˈklaɪn/", to: "/ɪnˈklaɪn/; /ˈɪnklaɪn/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词（斜坡）首音节重音" },
  { key: "segment", from: "/ˈseɡmənt/", to: "/ˈseɡmənt/; /seɡˈment/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后" },
  { key: "suspect", from: "/səˈspekt/", to: "/səˈspekt/; /ˈsʌspekt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词/形容词首音节重音" },
  { key: "transform", from: "/trænsˈfɔːrm/", to: "/trænsˈfɔːrm/; /ˈtrænsfɔːrm/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音变体" },
  { key: "upgrade", from: "/ʌpˈɡreɪd/", to: "/ʌpˈɡreɪd/; /ˈʌpɡreɪd/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音" },
  { key: "contrary", from: "/ˈkɑːntreri/", to: "/ˈkɑːntreri/; /kənˈtreri/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：「与此相反」义重音在后" },
  { key: "comparable", from: "/ˈkɑːmpərəbəl/", to: "/ˈkɑːmpərəbəl/; /kəmˈpærəbəl/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "formidable", from: "/fɔːrˈmɪdəbl/", to: "/fɔːrˈmɪdəbl/; /ˈfɔːrmɪdəbl/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "overt", from: "/oʊˈvɜːrt/", to: "/oʊˈvɜːrt/; /ˈoʊvɜːrt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "debut", from: "/deɪˈbjuː/", to: "/deɪˈbjuː/; /ˈdeɪbjuː/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "finance", from: "/ˈfaɪnæns/", to: "/ˈfaɪnæns/; /fəˈnæns/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词常读重音在后" },
  { key: "data", from: "/ˈdeɪtə/", to: "/ˈdeɪtə/; /ˈdætə/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种元音读法并存" },
  { key: "either", from: "/ˈiːðər/", to: "/ˈiːðər/; /ˈaɪðər/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "neither", from: "/ˈniːðər/", to: "/ˈniːðər/; /ˈnaɪðər/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "vase", from: "/veɪs/", to: "/veɪs/; /vɑːz/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：美式两种读法并存" },
  { key: "advertisement", from: "/ˌædvɚˈtaɪzmənt/", to: "/ˌædvɚˈtaɪzmənt/; /ædˈvɝːtəzmənt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：美式常见第二读法" },
  { key: "concert", from: "/ˈkɑːnsərt/", to: "/ˈkɑːnsərt/; /kənˈsɜːrt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后" },
  { key: "buffet", from: "/bəˈfeɪ/", to: "/bəˈfeɪ/; /ˈbʌfɪt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词（冲击）读 /ˈbʌfɪt/" },
  { key: "err", from: "/ɝː/", to: "/ɝː/; /er/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "lever", from: "/ˈlevər/", to: "/ˈlevər/; /ˈliːvər/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：美式两种读法并存" },
  { key: "ration", from: "/ˈræʃən/", to: "/ˈræʃən/; /ˈreɪʃən/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "era", from: "/ˈɪrə/", to: "/ˈɪrə/; /ˈerə/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "pianist", from: "/ˈpiːənɪst/", to: "/ˈpiːənɪst/; /piˈænɪst/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "Caribbean", from: "/ˌkærɪˈbiːən/", to: "/ˌkærɪˈbiːən/; /kəˈrɪbiən/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种重音读法并存" },
  { key: "toward", from: "/tɔːrd/", to: "/tɔːrd/; /təˈwɔːrd/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：双音节读法并存" },
  { key: "your", from: "/jʊr/", to: "/jʊr/; /jɔːr/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：强读变体 /jɔːr/" },
  { key: "aunt", from: "/ænt/", to: "/ænt/; /ɑːnt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：美式两种读法并存" },
  { key: "again", from: "/əˈɡen/", to: "/əˈɡen/; /əˈɡeɪn/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "against", from: "/əˈɡenst/", to: "/əˈɡenst/; /əˈɡeɪnst/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "often", from: "/ˈɔːfən/", to: "/ˈɔːfən/; /ˈɔːftən/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：t 读出与否两种读法并存" },
  { key: "romance", from: "/ˈroʊmæns/", to: "/ˈroʊmæns/; /roʊˈmæns/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "decade", from: "/ˈdekeɪd/", to: "/ˈdekeɪd/; /dɪˈkeɪd/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "costume", from: "/ˈkɑːstuːm/", to: "/ˈkɑːstuːm/; /kɑːˈstuːm/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "upset", from: "/ʌpˈset/", to: "/ʌpˈset/; /ˈʌpset/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：形容词/名词首音节重音" },
  { key: "impress", from: "/ɪmˈpres/", to: "/ɪmˈpres/; /ˈɪmpres/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音" },
  { key: "overflow", from: "/ˌoʊvərˈfloʊ/", to: "/ˌoʊvərˈfloʊ/; /ˈoʊvərfloʊ/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音" },
  { key: "recess", from: "/ˈriːses/", to: "/ˈriːses/; /rɪˈses/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后变体" },
  { key: "abdomen", from: "/ˈæbdəmən/", to: "/ˈæbdəmən/; /æbˈdoʊmən/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "adverse", from: "/ædˈvɝːs/", to: "/ædˈvɝːs/; /ˈædvɝːs/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "excerpt", from: "/ˈeksɜːrpt/", to: "/ˈeksɜːrpt/; /ɪkˈsɜːrpt/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后" },
  { key: "traverse", from: "/trəˈvɝːs/", to: "/trəˈvɝːs/; /ˈtrævɝːs/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "surcharge", from: "/ˈsɜːrtʃɑːrdʒ/", to: "/ˈsɜːrtʃɑːrdʒ/; /sɜːrˈtʃɑːrdʒ/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词重音在后变体" },
  { key: "recap", from: "/ˈriːkæp/", to: "/ˈriːkæp/; /ˌriːˈkæp/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "inbound", from: "/ˈɪnbaʊnd/", to: "/ˈɪnbaʊnd/; /ˌɪnˈbaʊnd/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：常见第二重音变体" },
  { key: "intrigue", from: "/ɪnˈtriːɡ/", to: "/ɪnˈtriːɡ/; /ˈɪntriːɡ/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：名词首音节重音变体" },
  { key: "supplement", from: "/ˈsʌplɪmənt/", to: "/ˈsʌplɪmənt/; /ˈsʌpləment/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：动词末音节读 /ment/" },
  { key: "leisure", from: "/ˈliːʒər/", to: "/ˈliːʒər/; /ˈleʒər/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "plaza", from: "/ˈplæzə/", to: "/ˈplæzə/; /ˈplɑːzə/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种读法并存" },
  { key: "kilometre", from: "/kɪˈlɑːmətər/", to: "/kɪˈlɑːmətər/; /ˈkɪləˌmiːtər/", category: "variant", reason: "补齐常见第二读音（CMU 多音变体 + 人工复核；原读音保留为首位）：两种重音读法并存" },
];

export const CHUNK_US_IPA_CORRECTIONS: readonly UsIpaCorrection[] = [
  { key: "how-long", from: "/haʊ lɔŋ/", to: "/haʊ lɔːŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：long: /lɔŋ/ -> /lɔːŋ/" },
  { key: "all-of", from: "/ɔl ʌv/", to: "/ɔːl ʌv/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "all-right", from: "/ɔl raɪt/", to: "/ɔːl raɪt/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "be-born-in", from: "/biː bɔrn ɪn/", to: "/biː bɔːrn ɪn/", category: "chunk-recompose", reason: "按修正后单词音标重组：born: /bɔrn/ -> /bɔːrn/" },
  { key: "be-important-to", from: "/biː ɪmˈpɔrtənt tuː/", to: "/biː ɪmˈpɔːrtənt tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：important: /ɪmˈpɔrtənt/ -> /ɪmˈpɔːrtənt/" },
  { key: "be-worried-about", from: "/biː ˈwɝid əˈbaʊt/", to: "/biː ˈwɜːrid əˈbaʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：worried: /ˈwɝid/ -> /ˈwɜːrid/" },
  { key: "could-you-speak-more-slowly", from: "/kʊd juː spiːk mɔr ˈsloʊli/", to: "/kʊd juː spiːk mɔːr ˈsloʊli/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "have-we-met-before", from: "/həv wiː met bɪˈfɔr/", to: "/həv wiː met bɪˈfɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：before: /bɪˈfɔr/ -> /bɪˈfɔːr/" },
  { key: "it-is-important-that", from: "/ɪt ɪz ɪmˈpɔrtənt ðæt/", to: "/ɪt ɪz ɪmˈpɔːrtənt ðæt/", category: "chunk-recompose", reason: "按修正后单词音标重组：important: /ɪmˈpɔrtənt/ -> /ɪmˈpɔːrtənt/" },
  { key: "long-time-no-see", from: "/lɔŋ taɪm noʊ siː/", to: "/lɔːŋ taɪm noʊ siː/", category: "chunk-recompose", reason: "按修正后单词音标重组：Long: /lɔŋ/ -> /lɔːŋ/" },
  { key: "of-course", from: "/ʌv kɔrs/", to: "/ʌv kɔːrs/", category: "chunk-recompose", reason: "按修正后单词音标重组：course: /kɔrs/ -> /kɔːrs/" },
  { key: "some-more", from: "/sʌm mɔr/", to: "/sʌm mɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "talk-to-you-later", from: "/tɔk tə juː ˈleɪtər/", to: "/tɔːk tə juː ˈleɪtər/", category: "chunk-recompose", reason: "按修正后单词音标重组：Talk: /tɔk/ -> /tɔːk/" },
  { key: "thats-all-right", from: "/ðæts ɔl raɪt/", to: "/ðæts ɔːl raɪt/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "there-is-something-wrong-with", from: "/ðer ɪz ˈsʌmθɪŋ rɔŋ wɪð/", to: "/ðer ɪz ˈsʌmθɪŋ rɔːŋ wɪð/", category: "chunk-recompose", reason: "按修正后单词音标重组：wrong: /rɔŋ/ -> /rɔːŋ/" },
  { key: "according-to", from: "/əˈkɔrdɪŋ tə/", to: "/əˈkɔːrdɪŋ tə/", category: "chunk-recompose", reason: "按修正后单词音标重组：according: /əˈkɔrdɪŋ/ -> /əˈkɔːrdɪŋ/" },
  { key: "could-you-be-more-specific", from: "/kʊd juː biː mɔr spəˈsɪfɪk/", to: "/kʊd juː biː mɔːr spəˈsɪfɪk/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "it-is-thought-that", from: "/ɪt ɪz θɔt ðæt/", to: "/ɪt ɪz θɔːt ðæt/", category: "chunk-recompose", reason: "按修正后单词音标重组：thought: /θɔt/ -> /θɔːt/" },
  { key: "it-wont-be-long-before", from: "/ɪt woʊnt biː lɔŋ bɪˈfɔr/", to: "/ɪt woʊnt biː lɔːŋ bɪˈfɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：long: /lɔŋ/ -> /lɔːŋ/；before: /bɪˈfɔr/ -> /bɪˈfɔːr/" },
  { key: "learn-from-ones-mistakes", from: "/lɝn frʌm wʌnz mɪˈsteɪks/", to: "/lɝːn frʌm wʌnz mɪˈsteɪks/", category: "chunk-recompose", reason: "按修正后单词音标重组：learn: /lɝn/ -> /lɝːn/" },
  { key: "not-at-all", from: "/nɑːt ət ɔl/", to: "/nɑːt ət ɔːl/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "pay-attention-to", from: "/peɪ əˈtenʃn tuː/", to: "/peɪ əˈtenʃən tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：attention: /əˈtenʃn/ -> /əˈtenʃən/" },
  { key: "that-works-for-me", from: "/ðæt wɝks fɔr miː/", to: "/ðæt wɜːrks fɔr miː/", category: "chunk-recompose", reason: "按修正后单词音标重组：works: /wɝks/ -> /wɜːrks/" },
  { key: "what-time-works-for-you", from: "/wɑːt taɪm wɝks fər juː/", to: "/wɑːt taɪm wɜːrks fər juː/", category: "chunk-recompose", reason: "按修正后单词音标重组：works: /wɝks/ -> /wɜːrks/" },
  { key: "be-familiar-with", from: "/biː fəˈmɪliər wɪð/", to: "/biː fəˈmɪljɚ wɪð/", category: "chunk-recompose", reason: "按修正后单词音标重组：familiar: /fəˈmɪliər/ -> /fəˈmɪljɚ/" },
  { key: "come-to-a-decision", from: "/kʌm tu ə dɪˈsɪʒn/", to: "/kʌm tu ə dɪˈsɪʒən/", category: "chunk-recompose", reason: "按修正后单词音标重组：decision: /dɪˈsɪʒn/ -> /dɪˈsɪʒən/" },
  { key: "draw-a-conclusion-from", from: "/drɔ ə kənˈkluːʒn frʌm/", to: "/drɔː ə kənˈkluːʒən frʌm/", category: "chunk-recompose", reason: "按修正后单词音标重组：draw: /drɔ/ -> /drɔː/；conclusion: /kənˈkluːʒn/ -> /kənˈkluːʒən/" },
  { key: "estimate-that", from: "/ˈestɪmeɪt ðət/", to: "/ˈestəmeɪt ðət/", category: "chunk-recompose", reason: "按修正后单词音标重组：estimate: /ˈestɪmeɪt/ -> /ˈestəmeɪt/" },
  { key: "explore-the-possibility-of", from: "/ɪkˈsplɔr ðə ˌpɑːsəˈbɪləti ʌv/", to: "/ɪkˈsplɔːr ðə ˌpɑːsəˈbɪləti ʌv/", category: "chunk-recompose", reason: "按修正后单词音标重组：explore: /ɪkˈsplɔr/ -> /ɪkˈsplɔːr/" },
  { key: "look-at-from-another-angle", from: "/lʊk ət frəm əˈnʌðər ˈæŋɡl/", to: "/lʊk ət frəm əˈnʌðɚ ˈæŋɡəl/", category: "chunk-recompose", reason: "按修正后单词音标重组：another: /əˈnʌðər/ -> /əˈnʌðɚ/；angle: /ˈæŋɡl/ -> /ˈæŋɡəl/" },
  { key: "personally-speaking", from: "/ˈpɝsənəli ˈspiːkɪŋ/", to: "/ˈpɝːsənəli ˈspiːkɪŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：personally: /ˈpɝsənəli/ -> /ˈpɝːsənəli/" },
  { key: "reach-a-conclusion", from: "/riːtʃ ə kənˈkluːʒn/", to: "/riːtʃ ə kənˈkluːʒən/", category: "chunk-recompose", reason: "按修正后单词音标重组：conclusion: /kənˈkluːʒn/ -> /kənˈkluːʒən/" },
  { key: "infer-from", from: "/ɪnˈfɝ frəm/", to: "/ɪnˈfɝː frəm/", category: "chunk-recompose", reason: "按修正后单词音标重组：infer: /ɪnˈfɝ/ -> /ɪnˈfɝː/" },
  { key: "get-off", from: "/ɡet ɔf/", to: "/ɡet ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "belong-to", from: "/bɪˈlɔŋ tuː/", to: "/bɪˈlɔːŋ tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：belong: /bɪˈlɔŋ/ -> /bɪˈlɔːŋ/" },
  { key: "call-back", from: "/kɔl bæk/", to: "/kɔːl bæk/", category: "chunk-recompose", reason: "按修正后单词音标重组：call: /kɔl/ -> /kɔːl/" },
  { key: "come-along", from: "/kʌm əˈlɔŋ/", to: "/kʌm əˈlɔːŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：along: /əˈlɔŋ/ -> /əˈlɔːŋ/" },
  { key: "do-the-work", from: "/duː ðə wɝk/", to: "/duː ðə wɝːk/", category: "chunk-recompose", reason: "按修正后单词音标重组：work: /wɝk/ -> /wɝːk/" },
  { key: "fall-asleep", from: "/fɔl əˈsliːp/", to: "/fɔːl əˈsliːp/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "fall-in-love-with", from: "/fɔl ɪn lʌv wɪð/", to: "/fɔːl ɪn lʌv wɪð/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "get-lost", from: "/ɡet lɔst/", to: "/ɡet lɔːst/", category: "chunk-recompose", reason: "按修正后单词音标重组：lost: /lɔst/ -> /lɔːst/" },
  { key: "hurry-up", from: "/ˈhɝi ʌp/", to: "/ˈhɜːri ʌp/", category: "chunk-recompose", reason: "按修正后单词音标重组：hurry: /ˈhɝi/ -> /ˈhɜːri/" },
  { key: "search-for", from: "/sɝtʃ fɔr/", to: "/sɜːrtʃ fɔr/", category: "chunk-recompose", reason: "按修正后单词音标重组：search: /sɝtʃ/ -> /sɜːrtʃ/" },
  { key: "switch-off", from: "/swɪtʃ ɔf/", to: "/swɪtʃ ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "take-a-walk", from: "/teɪk ə wɔk/", to: "/teɪk ə wɔːk/", category: "chunk-recompose", reason: "按修正后单词音标重组：walk: /wɔk/ -> /wɔːk/" },
  { key: "take-off", from: "/teɪk ɔf/", to: "/teɪk ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "turn-off", from: "/tɝːn ɔf/", to: "/tɝːn ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "worry-about", from: "/ˈwɝi əˈbaʊt/", to: "/ˈwɜːri əˈbaʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：worry: /ˈwɝi/ -> /ˈwɜːri/" },
  { key: "block-off", from: "/blɑːk ɔf/", to: "/blɑːk ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "break-off", from: "/breɪk ɔf/", to: "/breɪk ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "call-for", from: "/kɔl fɔr/", to: "/kɔːl fɔr/", category: "chunk-recompose", reason: "按修正后单词音标重组：call: /kɔl/ -> /kɔːl/" },
  { key: "call-in", from: "/kɔl ɪn/", to: "/kɔːl ɪn/", category: "chunk-recompose", reason: "按修正后单词音标重组：call: /kɔl/ -> /kɔːl/" },
  { key: "call-off", from: "/kɔl ɔf/", to: "/kɔːl ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：call: /kɔl/ -> /kɔːl/；off: /ɔf/ -> /ɔːf/" },
  { key: "call-out", from: "/kɔl aʊt/", to: "/kɔːl aʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：call: /kɔl/ -> /kɔːl/" },
  { key: "call-up", from: "/kɔl ʌp/", to: "/kɔːl ʌp/", category: "chunk-recompose", reason: "按修正后单词音标重组：call: /kɔl/ -> /kɔːl/" },
  { key: "cause-damage-to", from: "/kɔz ˈdæmɪdʒ tuː/", to: "/kɔːz ˈdæmɪdʒ tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：cause: /kɔz/ -> /kɔːz/" },
  { key: "close-off", from: "/kloʊz ɔf/", to: "/kloʊz ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "come-across", from: "/kʌm əˈkrɔs/", to: "/kʌm əˈkrɔːs/", category: "chunk-recompose", reason: "按修正后单词音标重组：across: /əˈkrɔs/ -> /əˈkrɔːs/" },
  { key: "come-off", from: "/kʌm ɔf/", to: "/kʌm ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "cut-off", from: "/kʌt ɔf/", to: "/kʌt ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "do-research", from: "/duː rɪˈsɝtʃ/", to: "/duː rɪˈsɝːtʃ/", category: "chunk-recompose", reason: "按修正后单词音标重组：research: /rɪˈsɝtʃ/ -> /rɪˈsɝːtʃ/" },
  { key: "drive-off", from: "/draɪv ɔf/", to: "/draɪv ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "fall-apart", from: "/fɔl əˈpɑːrt/", to: "/fɔːl əˈpɑːrt/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "fall-back", from: "/fɔl bæk/", to: "/fɔːl bæk/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "fall-into", from: "/fɔl ˈɪntə/", to: "/fɔːl ˈɪntə/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "fall-off", from: "/fɔl ɔf/", to: "/fɔːl ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/；off: /ɔf/ -> /ɔːf/" },
  { key: "fall-out", from: "/fɔl aʊt/", to: "/fɔːl aʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "fall-over", from: "/fɔl ˈoʊvər/", to: "/fɔːl ˈoʊvər/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "get-along-with", from: "/ɡet əˈlɔŋ wɪð/", to: "/ɡet əˈlɔːŋ wɪð/", category: "chunk-recompose", reason: "按修正后单词音标重组：along: /əˈlɔŋ/ -> /əˈlɔːŋ/" },
  { key: "give-off", from: "/ɡɪv ɔf/", to: "/ɡɪv ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "go-along", from: "/ɡoʊ əˈlɔŋ/", to: "/ɡoʊ əˈlɔːŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：along: /əˈlɔŋ/ -> /əˈlɔːŋ/" },
  { key: "go-off", from: "/ɡoʊ ɔf/", to: "/ɡoʊ ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "go-wrong", from: "/ɡoʊ rɔŋ/", to: "/ɡoʊ rɔːŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：wrong: /rɔŋ/ -> /rɔːŋ/" },
  { key: "have-trouble-doing-something", from: "/hæv ˈtrʌbl ˈduːɪŋ ˈsʌmθɪŋ/", to: "/hæv ˈtrʌbəl ˈduːɪŋ ˈsʌmθɪŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：trouble: /ˈtrʌbl/ -> /ˈtrʌbəl/" },
  { key: "look-forward-to", from: "/lʊk ˈfɔrwərd tə/", to: "/lʊk ˈfɔːrwɚd tə/", category: "chunk-recompose", reason: "按修正后单词音标重组：forward: /ˈfɔrwərd/ -> /ˈfɔːrwɚd/" },
  { key: "make-a-decision", from: "/meɪk ə dɪˈsɪʒn/", to: "/meɪk ə dɪˈsɪʒən/", category: "chunk-recompose", reason: "按修正后单词音标重组：decision: /dɪˈsɪʒn/ -> /dɪˈsɪʒən/" },
  { key: "put-off", from: "/pʊt ɔf/", to: "/pʊt ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "put-together", from: "/pʊt təˈɡeðər/", to: "/pʊt təˈɡeðɚ/", category: "chunk-recompose", reason: "按修正后单词音标重组：together: /təˈɡeðər/ -> /təˈɡeðɚ/" },
  { key: "show-off", from: "/ʃoʊ ɔf/", to: "/ʃoʊ ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "sign-off", from: "/saɪn ɔf/", to: "/saɪn ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "sort-out", from: "/sɔrt aʊt/", to: "/sɔːrt aʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：sort: /sɔrt/ -> /sɔːrt/" },
  { key: "take-action", from: "/teɪk ˈækʃn/", to: "/teɪk ˈækʃən/", category: "chunk-recompose", reason: "按修正后单词音标重组：action: /ˈækʃn/ -> /ˈækʃən/" },
  { key: "carry-off", from: "/ˈkæri ɔf/", to: "/ˈkæri ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "check-off", from: "/tʃek ɔf/", to: "/tʃek ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "clear-off", from: "/klɪr ɔf/", to: "/klɪr ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "cry-off", from: "/kraɪ ɔf/", to: "/kraɪ ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "die-off", from: "/daɪ ɔf/", to: "/daɪ ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "draw-in", from: "/drɔ ɪn/", to: "/drɔː ɪn/", category: "chunk-recompose", reason: "按修正后单词音标重组：draw: /drɔ/ -> /drɔː/" },
  { key: "draw-near", from: "/drɔ nɪr/", to: "/drɔː nɪr/", category: "chunk-recompose", reason: "按修正后单词音标重组：draw: /drɔ/ -> /drɔː/" },
  { key: "draw-on", from: "/drɔ ɑːn/", to: "/drɔː ɑːn/", category: "chunk-recompose", reason: "按修正后单词音标重组：draw: /drɔ/ -> /drɔː/" },
  { key: "draw-out", from: "/drɔ aʊt/", to: "/drɔː aʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：draw: /drɔ/ -> /drɔː/" },
  { key: "draw-up", from: "/drɔ ʌp/", to: "/drɔː ʌp/", category: "chunk-recompose", reason: "按修正后单词音标重组：draw: /drɔ/ -> /drɔː/" },
  { key: "enable-to", from: "/ɪˈneɪbəl tuː/", to: "/ɪˈneɪbl tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：enable: /ɪˈneɪbəl/ -> /ɪˈneɪbl/" },
  { key: "fall-through", from: "/fɔl θruː/", to: "/fɔːl θruː/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "pay-off", from: "/peɪ ɔf/", to: "/peɪ ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "put-forward", from: "/pʊt ˈfɔrwɚd/", to: "/pʊt ˈfɔːrwɚd/", category: "chunk-recompose", reason: "按修正后单词音标重组：forward: /ˈfɔrwɚd/ -> /ˈfɔːrwɚd/" },
  { key: "run-off", from: "/rʌn ɔf/", to: "/rʌn ɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ɔf/ -> /ɔːf/" },
  { key: "work-out-a-plan", from: "/wɝk aʊt ə plæn/", to: "/wɝːk aʊt ə plæn/", category: "chunk-recompose", reason: "按修正后单词音标重组：work: /wɝk/ -> /wɝːk/" },
  { key: "hammer-out", from: "/ˈhæmər aʊt/", to: "/ˈhæmɚ aʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：hammer: /ˈhæmər/ -> /ˈhæmɚ/" },
  { key: "go-for-a-walk", from: "/ɡoʊ fər ə wɔk/", to: "/ɡoʊ fər ə wɔːk/", category: "chunk-recompose", reason: "按修正后单词音标重组：walk: /wɔk/ -> /wɔːk/" },
  { key: "listen-to-music", from: "/ˈlɪsn tə ˈmjuːzɪk/", to: "/ˈlɪsən tə ˈmjuːzɪk/", category: "chunk-recompose", reason: "按修正后单词音标重组：listen: /ˈlɪsn/ -> /ˈlɪsən/" },
  { key: "do-the-housework", from: "/duː ðə ˈhaʊswɝk/", to: "/duː ðə ˈhaʊswɝːk/", category: "chunk-recompose", reason: "按修正后单词音标重组：housework: /ˈhaʊswɝk/ -> /ˈhaʊswɝːk/" },
  { key: "do-the-laundry", from: "/duː ðə ˈlɔndri/", to: "/duː ðə ˈlɔːndri/", category: "chunk-recompose", reason: "按修正后单词音标重组：laundry: /ˈlɔndri/ -> /ˈlɔːndri/" },
  { key: "get-together", from: "/ɡet təˈɡeðər/", to: "/ɡet təˈɡeðɚ/", category: "chunk-recompose", reason: "按修正后单词音标重组：together: /təˈɡeðər/ -> /təˈɡeðɚ/" },
  { key: "learn-from", from: "/lɝn frəm/", to: "/lɝːn frəm/", category: "chunk-recompose", reason: "按修正后单词音标重组：learn: /lɝn/ -> /lɝːn/" },
  { key: "order-food", from: "/ˈɔrdər fuːd/", to: "/ˈɔːrdər fuːd/", category: "chunk-recompose", reason: "按修正后单词音标重组：order: /ˈɔrdər/ -> /ˈɔːrdər/" },
  { key: "return-an-item", from: "/rɪˈtɝn ən ˈaɪtəm/", to: "/rɪˈtɝːn ən ˈaɪtəm/", category: "chunk-recompose", reason: "按修正后单词音标重组：return: /rɪˈtɝn/ -> /rɪˈtɝːn/" },
  { key: "take-medicine", from: "/teɪk ˈmedəsɪn/", to: "/teɪk ˈmedɪsən/", category: "chunk-recompose", reason: "按修正后单词音标重组：medicine: /ˈmedəsɪn/ -> /ˈmedɪsən/" },
  { key: "work-out", from: "/wɝk aʊt/", to: "/wɝːk aʊt/", category: "chunk-recompose", reason: "按修正后单词音标重组：work: /wɝk/ -> /wɝːk/" },
  { key: "celebrate-a-special-occasion", from: "/ˈselɪbreɪt ə ˈspeʃl əˈkeɪʒn/", to: "/ˈseləbreɪt ə ˈspeʃəl əˈkeɪʒən/", category: "chunk-recompose", reason: "按修正后单词音标重组：celebrate: /ˈselɪbreɪt/ -> /ˈseləbreɪt/；special: /ˈspeʃl/ -> /ˈspeʃəl/；occasion: /əˈkeɪʒn/ -> /əˈkeɪʒən/" },
  { key: "gain-work-experience", from: "/ɡeɪn wɝk ɪkˈspɪriəns/", to: "/ɡeɪn wɝːk ɪkˈspɪriəns/", category: "chunk-recompose", reason: "按修正后单词音标重组：work: /wɝk/ -> /wɝːk/" },
  { key: "get-a-job-offer", from: "/ɡet ə dʒɑːb ˈɔfər/", to: "/ɡet ə dʒɑːb ˈɔːfər/", category: "chunk-recompose", reason: "按修正后单词音标重组：offer: /ˈɔfər/ -> /ˈɔːfər/" },
  { key: "install-an-app", from: "/ɪnˈstɔl ən æp/", to: "/ɪnˈstɔːl ən æp/", category: "chunk-recompose", reason: "按修正后单词音标重组：install: /ɪnˈstɔl/ -> /ɪnˈstɔːl/" },
  { key: "learn-by-heart", from: "/lɝn baɪ hɑːrt/", to: "/lɝːn baɪ hɑːrt/", category: "chunk-recompose", reason: "按修正后单词音标重组：learn: /lɝn/ -> /lɝːn/" },
  { key: "log-in-to", from: "/lɔɡ ɪn tuː/", to: "/lɔːɡ ɪn tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：log: /lɔɡ/ -> /lɔːɡ/" },
  { key: "take-a-course-in", from: "/teɪk ə kɔrs ɪn/", to: "/teɪk ə kɔːrs ɪn/", category: "chunk-recompose", reason: "按修正后单词音标重组：course: /kɔrs/ -> /kɔːrs/" },
  { key: "take-part-in-a-discussion", from: "/teɪk pɑːrt ɪn ə dɪˈskʌʃn/", to: "/teɪk pɑːrt ɪn ə dɪˈskʌʃən/", category: "chunk-recompose", reason: "按修正后单词音标重组：discussion: /dɪˈskʌʃn/ -> /dɪˈskʌʃən/" },
  { key: "update-the-software", from: "/ʌpˈdeɪt ðə ˈsɔftwer/", to: "/ʌpˈdeɪt ðə ˈsɔːftwer/", category: "chunk-recompose", reason: "按修正后单词音标重组：software: /ˈsɔftwer/ -> /ˈsɔːftwer/" },
  { key: "work-as-a-team", from: "/wɝk əz ə tiːm/", to: "/wɝːk əz ə tiːm/", category: "chunk-recompose", reason: "按修正后单词音标重组：work: /wɝk/ -> /wɝːk/" },
  { key: "work-on", from: "/wɝk ɑːn/", to: "/wɝːk ɑːn/", category: "chunk-recompose", reason: "按修正后单词音标重组：work: /wɝk/ -> /wɝːk/" },
  { key: "broaden-ones-horizons", from: "/ˈbrɔdn wʌnz həˈraɪznz/", to: "/ˈbrɔːdən wʌnz həˈraɪznz/", category: "chunk-recompose", reason: "按修正后单词音标重组：broaden: /ˈbrɔdn/ -> /ˈbrɔːdən/" },
  { key: "carry-out-an-experiment", from: "/ˈkæri aʊt ən ɪkˈsperɪmənt/", to: "/ˈkæri aʊt ən ɪkˈsperəmənt/", category: "chunk-recompose", reason: "按修正后单词音标重组：experiment: /ɪkˈsperɪmənt/ -> /ɪkˈsperəmənt/" },
  { key: "do-research-on", from: "/duː rɪˈsɝtʃ ɑːn/", to: "/duː rɪˈsɝːtʃ ɑːn/", category: "chunk-recompose", reason: "按修正后单词音标重组：research: /rɪˈsɝtʃ/ -> /rɪˈsɝːtʃ/" },
  { key: "fall-behind-schedule", from: "/fɔl bɪˈhaɪnd ˈskedʒuːl/", to: "/fɔːl bɪˈhaɪnd ˈskedʒuːl/", category: "chunk-recompose", reason: "按修正后单词音标重组：fall: /fɔl/ -> /fɔːl/" },
  { key: "report-to", from: "/rɪˈpɔrt tuː/", to: "/rɪˈpɔːrt tuː/", category: "chunk-recompose", reason: "按修正后单词音标重组：report: /rɪˈpɔrt/ -> /rɪˈpɔːrt/" },
  { key: "submit-an-application", from: "/səbˈmɪt ən ˌæplɪˈkeɪʃn/", to: "/səbˈmɪt ən ˌæplɪˈkeɪʃən/", category: "chunk-recompose", reason: "按修正后单词音标重组：application: /ˌæplɪˈkeɪʃn/ -> /ˌæplɪˈkeɪʃən/" },
  { key: "take-on-more-responsibility", from: "/teɪk ɑːn mɔr rɪˌspɑːnsəˈbɪləti/", to: "/teɪk ɑːn mɔːr rɪˌspɑːnsəˈbɪləti/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "for-example", from: "/fər ɪɡˈzæmpəl/", to: "/fər ɪɡˈzæmpl/", category: "chunk-recompose", reason: "按修正后单词音标重组：example: /ɪɡˈzæmpəl/ -> /ɪɡˈzæmpl/" },
  { key: "thats-because", from: "/ðæts bɪˈkɔz/", to: "/ðæts bɪˈkɔːz/", category: "chunk-recompose", reason: "按修正后单词音标重组：because: /bɪˈkɔz/ -> /bɪˈkɔːz/" },
  { key: "a-good-example-is", from: "/ə ɡʊd ɪɡˈzæmpəl ɪz/", to: "/ə ɡʊd ɪɡˈzæmpl ɪz/", category: "chunk-recompose", reason: "按修正后单词音标重组：example: /ɪɡˈzæmpəl/ -> /ɪɡˈzæmpl/" },
  { key: "another-option-is-to", from: "/əˈnʌðər ˈɑːpʃn ɪz tə/", to: "/əˈnʌðɚ ˈɑːpʃən ɪz tə/", category: "chunk-recompose", reason: "按修正后单词音标重组：another: /əˈnʌðər/ -> /əˈnʌðɚ/；option: /ˈɑːpʃn/ -> /ˈɑːpʃən/" },
  { key: "because-of", from: "/bɪˈkɔz əv/", to: "/bɪˈkɔːz əv/", category: "chunk-recompose", reason: "按修正后单词音标重组：because: /bɪˈkɔz/ -> /bɪˈkɔːz/" },
  { key: "even-though", from: "/ˈiːvn ðoʊ/", to: "/ˈiːvən ðoʊ/", category: "chunk-recompose", reason: "按修正后单词音标重组：even: /ˈiːvn/ -> /ˈiːvən/" },
  { key: "first-of-all", from: "/fɝst əv ɔl/", to: "/fɝːst əv ɔːl/", category: "chunk-recompose", reason: "按修正后单词音标重组：first: /fɝst/ -> /fɝːst/；all: /ɔl/ -> /ɔːl/" },
  { key: "in-a-word", from: "/ɪn ə wɝd/", to: "/ɪn ə wɝːd/", category: "chunk-recompose", reason: "按修正后单词音标重组：word: /wɝd/ -> /wɝːd/" },
  { key: "in-order-to", from: "/ɪn ˈɔrdər tə/", to: "/ɪn ˈɔːrdər tə/", category: "chunk-recompose", reason: "按修正后单词音标重组：order: /ˈɔrdər/ -> /ˈɔːrdər/" },
  { key: "neither-nor", from: "/ˈniːðər nɔr/", to: "/ˈniːðər nɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：nor: /nɔr/ -> /nɔːr/" },
  { key: "the-first-step-is-to", from: "/ðə fɝst step ɪz tə/", to: "/ðə fɝːst step ɪz tə/", category: "chunk-recompose", reason: "按修正后单词音标重组：first: /fɝst/ -> /fɝːst/" },
  { key: "this-is-because", from: "/ðɪs ɪz bɪˈkɔz/", to: "/ðɪs ɪz bɪˈkɔːz/", category: "chunk-recompose", reason: "按修正后单词音标重组：because: /bɪˈkɔz/ -> /bɪˈkɔːz/" },
  { key: "above-all", from: "/əˈbʌv ɔl/", to: "/əˈbʌv ɔːl/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "after-all", from: "/ˈæftər ɔl/", to: "/ˈæftər ɔːl/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "as-far-as-is-concerned", from: "/əz fɑːr əz ɪz kənˈsɝnd/", to: "/əz fɑːr əz ɪz kənˈsɝːnd/", category: "chunk-recompose", reason: "按修正后单词音标重组：concerned: /kənˈsɝnd/ -> /kənˈsɝːnd/" },
  { key: "as-long-as", from: "/əz lɔŋ əz/", to: "/əz lɔːŋ əz/", category: "chunk-recompose", reason: "按修正后单词音标重组：long: /lɔŋ/ -> /lɔːŋ/" },
  { key: "be-more-likely-to", from: "/bi mɔr ˈlaɪkli tə/", to: "/bi mɔːr ˈlaɪkli tə/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "even-if", from: "/ˈiːvn ɪf/", to: "/ˈiːvən ɪf/", category: "chunk-recompose", reason: "按修正后单词音标重组：even: /ˈiːvn/ -> /ˈiːvən/" },
  { key: "in-addition", from: "/ɪn əˈdɪʃn/", to: "/ɪn əˈdɪʃən/", category: "chunk-recompose", reason: "按修正后单词音标重组：addition: /əˈdɪʃn/ -> /əˈdɪʃən/" },
  { key: "in-conclusion", from: "/ɪn kənˈkluːʒn/", to: "/ɪn kənˈkluːʒən/", category: "chunk-recompose", reason: "按修正后单词音标重组：conclusion: /kənˈkluːʒn/ -> /kənˈkluːʒən/" },
  { key: "in-short", from: "/ɪn ʃɔrt/", to: "/ɪn ʃɔːrt/", category: "chunk-recompose", reason: "按修正后单词音标重组：short: /ʃɔrt/ -> /ʃɔːrt/" },
  { key: "in-terms-of", from: "/ɪn tɝmz əv/", to: "/ɪn tɜːrmz əv/", category: "chunk-recompose", reason: "按修正后单词音标重组：terms: /tɝmz/ -> /tɜːrmz/" },
  { key: "in-the-first-place", from: "/ɪn ðə fɝst pleɪs/", to: "/ɪn ðə fɝːst pleɪs/", category: "chunk-recompose", reason: "按修正后单词音标重组：first: /fɝst/ -> /fɝːst/" },
  { key: "more-or-less", from: "/mɔr ɔr les/", to: "/mɔːr ɔr les/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "no-matter-what", from: "/noʊ ˈmætər wʌt/", to: "/noʊ ˈmætər wɑːt/", category: "chunk-recompose", reason: "按修正后单词音标重组：what: /wʌt/ -> /wɑːt/" },
  { key: "not-only-but-also", from: "/nɑːt ˈoʊnli bʌt ˈɔlsoʊ/", to: "/nɑːt ˈoʊnli bʌt ˈɔːlsoʊ/", category: "chunk-recompose", reason: "按修正后单词音标重组：also: /ˈɔlsoʊ/ -> /ˈɔːlsoʊ/" },
  { key: "research-shows-that", from: "/rɪˈsɝtʃ ʃoʊz ðæt/", to: "/rɪˈsɝːtʃ ʃoʊz ðæt/", category: "chunk-recompose", reason: "按修正后单词音标重组：research: /rɪˈsɝtʃ/ -> /rɪˈsɝːtʃ/" },
  { key: "what-matters-is", from: "/wʌt ˈmætərz ɪz/", to: "/wɑːt ˈmætərz ɪz/", category: "chunk-recompose", reason: "按修正后单词音标重组：what: /wʌt/ -> /wɑːt/" },
  { key: "whats-more", from: "/wʌts mɔr/", to: "/wʌts mɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/" },
  { key: "for-the-purpose-of", from: "/fər ðə ˈpɝpəs əv/", to: "/fər ðə ˈpɜːrpəs əv/", category: "chunk-recompose", reason: "按修正后单词音标重组：purpose: /ˈpɝpəs/ -> /ˈpɜːrpəs/" },
  { key: "it-is-worth-noting-that", from: "/ɪt ɪz wɝθ ˈnoʊtɪŋ ðæt/", to: "/ɪt ɪz wɝːθ ˈnoʊtɪŋ ðæt/", category: "chunk-recompose", reason: "按修正后单词音标重组：worth: /wɝθ/ -> /wɝːθ/" },
  { key: "on-condition-that", from: "/ɑːn kənˈdɪʃn ðæt/", to: "/ɑːn kənˈdɪʃən ðæt/", category: "chunk-recompose", reason: "按修正后单词音标重组：condition: /kənˈdɪʃn/ -> /kənˈdɪʃən/" },
  { key: "hot-dog", from: "/ˈhɑːt dɔɡ/", to: "/ˈhɑːt dɔːɡ/", category: "chunk-recompose", reason: "按修正后单词音标重组：dog: /dɔɡ/ -> /dɔːɡ/" },
  { key: "table-tennis", from: "/ˈteɪbl ˌtenɪs/", to: "/ˈteɪbəl ˌtenɪs/", category: "chunk-recompose", reason: "按修正后单词音标重组：table: /ˈteɪbl/ -> /ˈteɪbəl/" },
  { key: "all-kinds-of", from: "/ɔl kaɪndz ʌv/", to: "/ɔːl kaɪndz ʌv/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "boarding-card", from: "/ˈbɔrdɪŋ kɑːrd/", to: "/ˈbɔːrdɪŋ kɑːrd/", category: "chunk-recompose", reason: "按修正后单词音标重组：boarding: /ˈbɔrdɪŋ/ -> /ˈbɔːrdɪŋ/" },
  { key: "day-off", from: "/ˌdeɪ ˈɔf/", to: "/ˌdeɪ ˈɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ˈɔf/ -> /ˈɔːf/" },
  { key: "gold-medal", from: "/ˌɡoʊld ˈmedl/", to: "/ˌɡoʊld ˈmedəl/", category: "chunk-recompose", reason: "按修正后单词音标重组：medal: /ˈmedl/ -> /ˈmedəl/" },
  { key: "information-desk", from: "/ˌɪnfərˈmeɪʃn desk/", to: "/ˌɪnfərˈmeɪʃən desk/", category: "chunk-recompose", reason: "按修正后单词音标重组：information: /ˌɪnfərˈmeɪʃn/ -> /ˌɪnfərˈmeɪʃən/" },
  { key: "ticket-office", from: "/ˈtɪkɪt ˈɔfɪs/", to: "/ˈtɪkɪt ˈɑːfɪs/", category: "chunk-recompose", reason: "按修正后单词音标重组：office: /ˈɔfɪs/ -> /ˈɑːfɪs/" },
  { key: "boarding-school", from: "/ˈbɔrdɪŋ skuːl/", to: "/ˈbɔːrdɪŋ skuːl/", category: "chunk-recompose", reason: "按修正后单词音标重组：boarding: /ˈbɔrdɪŋ/ -> /ˈbɔːrdɪŋ/" },
  { key: "chain-store", from: "/ˈtʃeɪn stɔr/", to: "/ˈtʃeɪn stɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：store: /stɔr/ -> /stɔːr/" },
  { key: "current-affairs", from: "/ˈkɝənt əˈferz/", to: "/ˈkɜːrənt əˈferz/", category: "chunk-recompose", reason: "按修正后单词音标重组：current: /ˈkɝənt/ -> /ˈkɜːrənt/" },
  { key: "desert-island", from: "/ˌdezərt ˈaɪlənd/", to: "/ˌdezɚt ˈaɪlənd/", category: "chunk-recompose", reason: "按修正后单词音标重组：desert: /ˌdezərt/ -> /ˌdezɚt/" },
  { key: "dressing-table", from: "/ˈdresɪŋ ˌteɪbl/", to: "/ˈdresɪŋ ˌteɪbəl/", category: "chunk-recompose", reason: "按修正后单词音标重组：table: /ˌteɪbl/ -> /ˌteɪbəl/" },
  { key: "lost-and-found", from: "/ˌlɑːst ən ˈfaʊnd/", to: "/ˌlɔːst ən ˈfaʊnd/", category: "chunk-recompose", reason: "按修正后单词音标重组：lost: /ˌlɑːst/ -> /ˌlɔːst/" },
  { key: "martial-arts", from: "/ˌmɑːrʃl ˈɑːrts/", to: "/ˌmɑːrʃəl ˈɑːrts/", category: "chunk-recompose", reason: "按修正后单词音标重组：martial: /ˌmɑːrʃl/ -> /ˌmɑːrʃəl/" },
  { key: "raw-material", from: "/rɔ məˈtɪriəl/", to: "/rɔː məˈtɪriəl/", category: "chunk-recompose", reason: "按修正后单词音标重组：raw: /rɔ/ -> /rɔː/" },
  { key: "sea-level", from: "/ˈsiː ˌlevl/", to: "/ˈsiː ˌlevəl/", category: "chunk-recompose", reason: "按修正后单词音标重组：level: /ˌlevl/ -> /ˌlevəl/" },
  { key: "table-manners", from: "/ˈteɪbl ˌmænərz/", to: "/ˈteɪbəl ˌmænərz/", category: "chunk-recompose", reason: "按修正后单词音标重组：table: /ˈteɪbl/ -> /ˈteɪbəl/" },
  { key: "tape-recorder", from: "/ˈteɪp rɪˈkɔrdər/", to: "/ˈteɪp rɪˈkɔːrdər/", category: "chunk-recompose", reason: "按修正后单词音标重组：recorder: /rɪˈkɔrdər/ -> /rɪˈkɔːrdər/" },
  { key: "telephone-booth", from: "/ˈtelɪfoʊn ˌbuːθ/", to: "/ˈteləfoʊn ˌbuːθ/", category: "chunk-recompose", reason: "按修正后单词音标重组：telephone: /ˈtelɪfoʊn/ -> /ˈteləfoʊn/" },
  { key: "time-off", from: "/ˌtaɪm ˈɔf/", to: "/ˌtaɪm ˈɔːf/", category: "chunk-recompose", reason: "按修正后单词音标重组：off: /ˈɔf/ -> /ˈɔːf/" },
  { key: "all-over-the-world", from: "/ɔl ˈoʊvər ðə wɝːld/", to: "/ɔːl ˈoʊvər ðə wɝːld/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "before-class", from: "/bɪˈfɔr klæs/", to: "/bɪˈfɔːr klæs/", category: "chunk-recompose", reason: "按修正后单词音标重组：before: /bɪˈfɔr/ -> /bɪˈfɔːr/" },
  { key: "in-a-hurry", from: "/ɪn ə ˈhɝi/", to: "/ɪn ə ˈhɜːri/", category: "chunk-recompose", reason: "按修正后单词音标重组：hurry: /ˈhɝi/ -> /ˈhɜːri/" },
  { key: "in-autumn", from: "/ɪn ˈɔtəm/", to: "/ɪn ˈɔːtəm/", category: "chunk-recompose", reason: "按修正后单词音标重组：autumn: /ˈɔtəm/ -> /ˈɔːtəm/" },
  { key: "more-and-more", from: "/mɔr ænd mɔr/", to: "/mɔːr ænd mɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：more: /mɔr/ -> /mɔːr/；more: /mɔr/ -> /mɔːr/" },
  { key: "all-of-a-sudden", from: "/ɔl ʌv ə ˈsʌdən/", to: "/ɔːl ʌv ə ˈsʌdən/", category: "chunk-recompose", reason: "按修正后单词音标重组：all: /ɔl/ -> /ɔːl/" },
  { key: "before-long", from: "/bɪˈfɔr lɔŋ/", to: "/bɪˈfɔːr lɔːŋ/", category: "chunk-recompose", reason: "按修正后单词音标重组：before: /bɪˈfɔr/ -> /bɪˈfɔːr/；long: /lɔŋ/ -> /lɔːŋ/" },
  { key: "in-the-long-run", from: "/ɪn ðə lɔŋ rʌn/", to: "/ɪn ðə lɔːŋ rʌn/", category: "chunk-recompose", reason: "按修正后单词音标重组：long: /lɔŋ/ -> /lɔːŋ/" },
  { key: "long-before", from: "/lɔŋ bɪˈfɔr/", to: "/lɔːŋ bɪˈfɔːr/", category: "chunk-recompose", reason: "按修正后单词音标重组：long: /lɔŋ/ -> /lɔːŋ/；before: /bɪˈfɔr/ -> /bɪˈfɔːr/" },
  { key: "on-board", from: "/ɑːn bɔrd/", to: "/ɑːn bɔːrd/", category: "chunk-recompose", reason: "按修正后单词音标重组：board: /bɔrd/ -> /bɔːrd/" },
  { key: "on-purpose", from: "/ɑːn ˈpɝpəs/", to: "/ɑːn ˈpɜːrpəs/", category: "chunk-recompose", reason: "按修正后单词音标重组：purpose: /ˈpɝpəs/ -> /ˈpɜːrpəs/" },
];

const wordByKey = new Map(WORD_US_IPA_CORRECTIONS.map((c) => [c.key, c]));
const chunkByKey = new Map(CHUNK_US_IPA_CORRECTIONS.map((c) => [c.key, c]));

/**
 * 应用校正：原始值与 from 一致（或已是 to）时返回 to；原始数据若已
 * 变更到第三种值，保留原值——离线审计/回归会报错，运行时不崩溃。
 */
function applyCorrection(
  table: Map<string, UsIpaCorrection>,
  key: string,
  rawIpaUs: string,
): string {
  const correction = table.get(key);
  if (!correction) return rawIpaUs;
  if (rawIpaUs === correction.from || rawIpaUs === correction.to) {
    return correction.to;
  }
  return rawIpaUs;
}

export function correctedWordIpaUs(word: string, rawIpaUs: string): string {
  return applyCorrection(wordByKey, word, rawIpaUs);
}

export function correctedChunkIpaUs(chunkId: string, rawIpaUs: string): string {
  return applyCorrection(chunkByKey, chunkId, rawIpaUs);
}
