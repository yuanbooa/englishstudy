/**
 * 巧记故事《字母王国大冒险：夺回拼读皇冠》——拼读专栏总览入口，
 * 置于 13 条干货条目之前。来源：用户上传
 * workspace/user/files/code_artifact__7.md（2026-12-19），入栏时校准：
 * - 删「规则管住约 85% 单词」无出处数字，改定性表述；
 * - 音标英美对照、主攻口音在前：{{英|美}} 标记由渲染层按主攻口音
 *   排序（英音 /əʊ/ /ɒ/ /tʃə/，美式 /oʊ/ /ɑ/ /tʃɚ/ 作对照）；
 * - live 动词 /lɪv/ 例外、形容词 /laɪv/ 守 Magic E；-tion/-sion
 *   记 /ʃən/、/ʒən/，与专栏干货条目一致；
 * - 「每音节一位公主」补成音节辅音（bottle 的 -le）；「老大说话」
 *   标注为记忆钩子非铁律；-ost 的 lost/cost、ear 的 learn 等
 *   例外并入；双音节重音为倾向非铁律；IPA 为真值、特例整词记。
 * - 「科学五阶段实战法」精简为阅读顺序建议，删练习指令（专栏
 *   无练习项目、无打卡）；例词点详情/朗读是查阅。
 * 段落支持 **加粗**、`组合` 与 {{英|美}} 音标对三种标记。
 */

import type { LessonTable } from "./modules-data";

export type StoryWord = string | { w: string; note: string; plain?: boolean };

export type StoryBlock =
  | { p: string }
  | { label?: string; words: StoryWord[] };

export interface StoryChapter {
  id: string;
  /** 序章 / 第一章 … / 终章 */
  label: string;
  /** 锚点胶囊短名 */
  short: string;
  title: string;
  blocks: StoryBlock[];
  mnemonic: string;
  /** 对应干货条目（phonics-1..13），故事总览 ↔ 干货互链。 */
  related: { id: string; label: string }[];
}

export const STORY_INTRO =
  "先按情节一口气读完，记住画面与口诀；再顺每章末尾的「对应条目」回干货条目把发音校准确。故事负责把规则钉进记忆，规则表负责校准，例外词单独整认，不要硬套。例词可点开详情，喇叭可整组朗读。";

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    id: "prologue",
    label: "序章",
    short: "序",
    title: "五位公主与拼读皇冠",
    blocks: [
      { p: "很久很久以前，拼读王国住着五位元音公主：**A、E、I、O、U**。她们是王国的发声员——**每个音节一个音核**，通常必须有一位公主在场；少数时候成音节辅音也能成核（如 `bottle` 的 `-le`）。没有音核，音节就发不出声。" },
      { label: "成音节辅音", words: [{ w: "bottle", note: "-le 成核" }] },
      { p: "公主们平时声音洪亮，喊的是自己的本名：A `/eɪ/`、E `/iː/`、I `/aɪ/`、O {{/əʊ/|/oʊ/}}、U `/juː/`。她们和五大家族世世代代共同守护着镇国之宝——**拼读皇冠**。谁戴上皇冠，谁就能见词能读、听音能写。" },
      { p: "王国里还有一群辅音居民，大多老实本分，一个字母一个音：`b /b/、d /d/、f /f/、h /h/、j /dʒ/、k /k/、l /l/、m /m/、n /n/、p /p/、r /r/、s /s/、t /t/、v /v/、w /w/、z /z/`，各读各的，毫不含糊。C 和 G 先按硬音记：`c /k/`、`g /ɡ/`。还有特立独行的 **`x`**：通常在词尾读 **`/ks/`**，少数在重读元音前读 `/ɡz/`，词首极少数读 `/z/`。" },
      { label: "硬音 c / g · x 三读", words: ["cat", "go", { w: "box", note: "x /ks/" }, "fox", "six", { w: "exam", note: "x /ɡz/" }, { w: "xylophone", note: "x /z/ · 底座外整记", plain: true }] },
    ],
    mnemonic: "每个音节一个音核，没有公主（或成音节辅音）不出声；x 常见读 /ks/。",
    related: [
      { id: "phonics-1", label: "第 1 条 · 三边界" },
      { id: "phonics-2", label: "第 2 条 · 44 音素全表" },
      { id: "phonics-4", label: "第 4 条 · 24 辅音" },
    ],
  },
  {
    id: "ch1",
    label: "第一章",
    short: "1",
    title: "公主被关小屋（短元音 · 闭音节与开音节）",
    blocks: [
      { p: "公主们有个弱点：只要被两个辅音一前一后夹住，关进小屋（辅音 + 元音 + 辅音，即 **CVC 闭音节**），她们就只能小声哼哼，发出**短音**：" },
      { label: "A 被关 /æ/", words: ["cat", "map", "bag"] },
      { label: "E 被关 /e/", words: ["bed", "pen", "ten"] },
      { label: "I 被关 /ɪ/", words: ["pig", "sit", "big"] },
      { label: "O 被关 {{/ɒ/|/ɑ/}}", words: ["hot", "dog", "box"] },
      { label: "U 被关 /ʌ/", words: ["sun", "cup", "bus"] },
      { p: "公主还有个小跟班叫「小 n」，遇到谁就手拉手连读：`an、en、in、on、un`。不过有几匹不受管教的「野马闭音节」除外：**`-old、-ost、-ind、-ild`** 明明被关在屋里，却硬要喊长音，见到单独留心；其中 `-ost` 并非全长，`lost、cost` 仍读短音，整词留意。" },
      { label: "小 n 连读", words: ["can", "pen", "in", "on", "sun"] },
      { label: "野马闭音节喊长音", words: ["cold", "gold", "most", "find", "kind", "child", "wild", { w: "lost", note: "-ost 例外短音" }, { w: "cost", note: "-ost 例外短音" }] },
      { p: "只要小屋的门打开、公主站在音节末尾没人管，她立刻恢复洪亮，喊出自己的本名。这叫**开音节长音**（`music` 的第一音节 `mu-` 就是开门状态）。" },
      { label: "开音节喊本名", words: ["he", "she", "we", "go", "no", "music"] },
    ],
    mnemonic: "关门短音，开门长音；old / ost / ind / ild 野马喊长音（lost、cost 例外）。",
    related: [
      { id: "phonics-5", label: "第 5 条 · CVC · Magic E · 开闭音节" },
      { id: "phonics-9", label: "第 9 条 · 六大音节类型" },
    ],
  },
  {
    id: "ch2",
    label: "第二章",
    short: "2",
    title: "魔法师 E 王子（Magic E）",
    blocks: [
      { p: "镇尾住着善良的魔法师 **E 王子**。他站在单词最后，自己一声不吭（不发音），却能隔着一个辅音悄悄挥动魔杖，把屋里被关的公主放出来喊出本名：" },
      { label: "a-e / e-e / i-e / o-e", words: ["cap → cape", "tap → tape", { w: "these", note: "e-e" }, { w: "theme", note: "e-e" }, "kit → kite", "pin → pine", "hop → hope", "not → note"] },
      { label: "u-e：/juː/ 与 /uː/ 两读", words: [{ w: "cub → cube", note: "/juː/" }, "tub → tube", { w: "rule", note: "u-e 读 /uː/" }, { w: "June", note: "u-e 读 /uː/" }] },
      { p: "不过镇上有**七个倔脾气村民**从来不听 E 王子的魔法，见到他们仍按短音读，直接整词记。其中 `live` 要分开记：**动词读 `/lɪv/`（例外），形容词读 `/laɪv/`（守 Magic E）**。" },
      { label: "七个村民整词记", words: ["have", "give", { w: "live", note: "动词 /lɪv/ · 形容词 /laɪv/" }, "love", "come", "some", "done"] },
    ],
    mnemonic: "末尾 e 哑巴，前面公主喊本名；七个村民不听话（live 形容词除外）。",
    related: [{ id: "phonics-5", label: "第 5 条 · CVC · Magic E · 开闭音节" }],
  },
  {
    id: "ch3",
    label: "第三章",
    short: "3",
    title: "皇冠被偷，拼读列车出发（三大词尾 -tion / -sion / -ture）",
    blocks: [
      { p: "就在王国最热闹的庆典上，一条邪恶的绿色大蛇偷偷溜进城堡，一口叼走了拼读皇冠，嚣张地逃进森林深处！大蛇身上刻满调皮的 S 组合（`sm、sc、sn、sw、sp、st、str`），吐着信子「嘶嘶」作响——原来它是 **S 大怪**。" },
      { p: "「别怕，坐拼读列车去追！」列车由三节固定车厢组成，车轮滚滚响着它们的读法。三大词尾都是**一个弱读音节**，整体认读、不逐字母拼；重音多落在 `-tion` 的前一节（第十章重音塔楼）。" },
      { label: "-tion 车厢 /ʃən/", words: ["nation", "station", "action"] },
      { label: "-sion 车厢 /ʒən/ 或 /ʃən/", words: [{ w: "vision", note: "/ʒən/" }, { w: "decision", note: "/ʒən/" }, { w: "mission", note: "/ʃən/" }] },
      { label: "-ture 车厢 {{/tʃə/|/tʃɚ/}}", words: ["picture", "nature", "future"] },
      { p: "车头拉响长长的汽笛：「呜呜呜——」，那是 **`oo、ue、ui、ew`** 的声音。五位公主和 E 王子跳上列车，沿着 S 大怪留下的鳞片痕迹，一路冲进了奇妙森林。" },
      { label: "汽笛音 oo / ue / ui / ew", words: ["moon", "blue", "fruit", { w: "new", note: "英 /njuː/ · 美 /nuː/" }] },
    ],
    mnemonic: "列车三节 tion、sion、ture，汽笛呜呜 oo ue ui ew。",
    related: [
      { id: "phonics-12", label: "第 12 条 · 词尾块 -tion · -ed · -s" },
      { id: "phonics-6", label: "第 6 条 · 元音组合与多音" },
    ],
  },
  {
    id: "ch4",
    label: "第四章",
    short: "4",
    title: "双胞胎、双面人与变调魔法（元音组合）",
    blocks: [
      { p: "列车驶入森林第一站，两位哭泣的双胞胎男孩 **`oi`** 和 **`oy`** 被 S 大怪施了静止术，动弹不得。必须把他们的名字念标准才能解咒！公主们张大嘴，先圆圆地发 `o`，再迅速变扁滑向 `i`——**`oi、oy /ɔɪ/`**！魔法瞬间解除，双胞胎开心地跳上列车一起追击。" },
      { label: "oi / oy /ɔɪ/", words: ["coin", "boy", "join", "toy"] },
      { p: "一路上，公主们学聪明了，两两结伴出行，只发一个声音，规矩是**老大开口喊本名，老二乖乖不作声**。先说清：这是记忆钩子、不是铁律——下面的双面人和 `au / aw` 就不守它，最终以词库 IPA 为准。" },
      { label: "ai / ay → /eɪ/", words: ["rain", "wait", "day", "play"] },
      { label: "ee / ea → /iː/", words: ["see", "tree", "tea", "read"] },
      { label: "oa / ow → {{/əʊ/|/oʊ/}}", words: ["boat", "road", "snow", "low"] },
      { label: "ie / igh → /aɪ/", words: ["pie", "tie", "night", "light"] },
      { label: "进阶搭档 ey / eigh", words: [{ w: "key", note: "ey 读 /iː/" }, { w: "monkey", note: "ey 读 /iː/" }, { w: "they", note: "ey 读 /eɪ/" }, { w: "eight", note: "eigh 读 /eɪ/" }, { w: "weight", note: "eigh 读 /eɪ/" }] },
      { p: "可森林里藏着几对爱变脸的**双面人**和两个「变调小鬼」，见到要多试一读：`ea` 常见读 `/iː/`，偶尔读短音 `/e/`，极少数读 `/eɪ/`；`oo` 长短两读；`ou / ow` 常见 `/aʊ/`，`ow` 有时变回 {{/əʊ/|/oʊ/}}；`au / aw` 合读 `/ɔː/`（合成新音，不按老大本名读）；`a` 遇 `l` 也变 `/ɔː/`；`w` 会把后面的 `a` 带偏成圆唇音。" },
      { label: "双面人 ea / oo / ou / ow", words: [{ w: "tea", note: "ea /iː/" }, { w: "bread", note: "ea /e/" }, { w: "head", note: "ea /e/" }, { w: "break", note: "ea /eɪ/" }, { w: "moon", note: "oo /uː/" }, { w: "food", note: "oo /uː/" }, { w: "book", note: "oo /ʊ/" }, { w: "look", note: "oo /ʊ/" }, { w: "house", note: "ou /aʊ/" }, { w: "out", note: "ou /aʊ/" }, { w: "cow", note: "ow /aʊ/" }, { w: "snow", note: "ow {{/əʊ/|/oʊ/}}" }, { w: "low", note: "ow {{/əʊ/|/oʊ/}}" }] },
      { label: "au / aw 与 a 遇 l → /ɔː/", words: ["cause", "law", "all", "ball", "tall", "call", { w: "walk", note: "l 静音" }, "salt"] },
      { label: "w 带偏 a", words: [{ w: "want", note: "{{/wɒnt/|/wɑnt/}}" }, { w: "wash", note: "{{/wɒʃ/|/wɑʃ/}}" }, { w: "water", note: "{{/ˈwɔːtə/|/ˈwɔtɚ/}}" }] },
      { p: "这时，S 大怪派来守路的戴海盗帽猛虎怪跳出来，「嗷嗷（`ou、ow`）」大叫拦路。公主们准确试对它的读音，猛虎怪乖乖让开了铁轨。" },
    ],
    mnemonic: "双元音老大说话（钩子非铁律）；ea、oo、ou、ow 是双面人；a 遇 l 变 /ɔː/，w 常把 a 带偏。",
    related: [
      { id: "phonics-6", label: "第 6 条 · 元音组合与多音" },
      { id: "phonics-3", label: "第 3 条 · 双元音" },
    ],
  },
  {
    id: "ch5",
    label: "第五章",
    short: "5",
    title: "霸王 R 与蜂蜜巨熊（R 控制元音）",
    blocks: [
      { p: "森林深处刮起一阵卷卷风——这里住着霸王 **R**。只要元音公主站在霸王 R 前面，声音立刻被他劫持变调。英音里词尾的 r 多不发音（连读时除外），美音则卷舌——下面音标主攻口音在前、另一口音作对照。" },
      { label: "ar → {{/ɑː/|/ɑr/}} · war → {{/wɔː/|/wɔr/}}", words: ["car", "star", "park", { w: "warm", note: "war 变调" }, { w: "war", note: "war 变调" }] },
      { label: "or / ore → {{/ɔː/|/ɔr/}} · wor → {{/wɜː/|/wɝ/}}", words: ["fork", "corn", "short", "more", "store", { w: "work", note: "wor 变调" }, { w: "word", note: "wor 变调" }, { w: "world", note: "wor 变调" }] },
      { label: "er / ir / ur → {{/ɜː/|/ɝ/}}（三者同音）", words: ["her", "bird", "nurse", "turn"] },
      { p: "铁轨旁，一只抱着蜂蜜罐的巨熊怪拦住去路，肚子时不时打出卷舌嗝声——**`air、are、ear、ere`** 多读 {{/eə/|/er/}}；但 `hear、here` 里的 `ear、ere` 读 {{/ɪə/|/ɪr/}}，`learn、early` 的 `ear` 又读 {{/ɜː/|/ɝ/}}，整词留意。这是霸王 R 的进阶招式，初学时先认读，不强求拼写。" },
      { label: "air / are / ear / ere", words: ["hair", "care", "bear", "where", { w: "hear", note: "ear {{/ɪə/|/ɪr/}}" }, { w: "here", note: "ere {{/ɪə/|/ɪr/}}" }, { w: "learn", note: "ear {{/ɜː/|/ɝ/}}" }, { w: "early", note: "ear {{/ɜː/|/ɝ/}}" }] },
      { p: "如果霸王 R 落到多音节词尾且不重读，就会和公主一起懒洋洋地含糊成 **`/ə/`**（美式带 r 化 `/ɚ/`）。念对所有卷舌密码后，巨熊怪让开了通往山谷的路。" },
      { label: "词尾不重读 → /ə/", words: [{ w: "teacher", note: "{{/ˈtiːtʃə/|/ˈtitʃɚ/}}" }, "doctor", "sister"] },
    ],
    mnemonic: "R 来公主全变样，er / ir / ur 一个音；wor 读 {{/wɜː/|/wɝ/}}，词尾含糊 /ə/（美 /ɚ/）。",
    related: [{ id: "phonics-7", label: "第 7 条 · R 控制 · 弱读 schwa" }],
  },
  {
    id: "ch6",
    label: "第六章",
    short: "6",
    title: "三大家族精灵（辅音合体与连体）",
    blocks: [
      { p: "来到魔法山谷前，S 大怪设下了一道魔法屏障挡住去路。公主们赶紧大声念咒：「遇到拼读难题，赶紧召唤帮手！」天空中瞬间闪过三道光芒：" },
      { p: "**合体战士（两个字母合成一个新音，绝不拆开）**：H 家族 `sh /ʃ/` 嘘声、`ch /tʃ/` 火车、`th` 伸舌头（清音 `/θ/`、浊音 `/ð/`）、`wh /w/`（`who` 例外读 `/h/`，第八章）、`ph /f/`；鼻音鼓手 `ng /ŋ/`、`nk /ŋk/`；短音三护卫 `ck /k/`、`tch /tʃ/`、`dge /dʒ/` 只在短元音后出现。`ch` 与 `gh` 是多面手：`school` 里 `ch` 读 `/k/`、`machine` 里读 `/ʃ/`；`night` 里 `gh` 不出声、`laugh` 里读 `/f/`。" },
      { label: "H 家族", words: [{ w: "ship", note: "sh /ʃ/" }, "fish", { w: "chair", note: "ch /tʃ/" }, "lunch", { w: "think", note: "th /θ/" }, "bath", { w: "this", note: "th /ð/" }, "that", { w: "when", note: "wh /w/" }, "white", { w: "phone", note: "ph /f/" }, "photo"] },
      { label: "鼻音鼓手 · 短音三护卫", words: [{ w: "ring", note: "ng /ŋ/" }, "song", { w: "pink", note: "nk /ŋk/" }, "bank", { w: "duck", note: "ck /k/" }, "back", { w: "match", note: "tch /tʃ/" }, "catch", { w: "bridge", note: "dge /dʒ/" }, "badge"] },
      { label: "多面手 ch / gh", words: [{ w: "school", note: "ch /k/" }, { w: "machine", note: "ch /ʃ/" }, { w: "night", note: "gh 静音" }, { w: "laugh", note: "gh /f/" }] },
      { p: "**连体兄弟（各自保留原音，快速连读）**：L 家族 `bl、cl、fl、gl、pl、sl`；R 家族与 `tw`：`br、cr、dr、fr、gr、pr、tr`、`tw`；S 家族与三字母连体：`sm、sn、sp、st、sw、sk`、`str、scr、spl、spr、thr`；词尾连体 `-nd、-st、-mp、-sk`。特别提醒：`s` 后面的 `p、t、k` 不送气，听起来像轻读的 `b、d、g`，不要生硬读成「斯-托普」。" },
      { label: "L 家族连体", words: ["blue", "class", "flag", "glad", "plane", "sleep"] },
      { label: "R 家族与 tw", words: ["brown", "cry", "dream", "frog", "green", "price", "tree", "twin", "twelve"] },
      { label: "S 家族 · 三字母连体 · 词尾连体", words: ["small", "snow", "spin", "stop", "swim", "sky", "street", "screen", "splash", "spring", "three", "hand", "best", "jump", "desk"] },
      { p: "三大家族挥舞魔杖撒下星光，瞬间劈开了山谷屏障！" },
    ],
    mnemonic: "合体一个音，连体各读各；ck、tch、dge 守短音，ng / nk 记鼻音，s 后 p / t / k 不送气。",
    related: [
      { id: "phonics-4", label: "第 4 条 · 24 辅音 · 二合字母" },
      { id: "phonics-8", label: "第 8 条 · 静音 · c/g 软硬 · ch/gh" },
    ],
  },
  {
    id: "ch7",
    label: "第七章",
    short: "7",
    title: "魔镜山谷与萌鸡怪（软 c / 软 g）",
    blocks: [
      { p: "穿过屏障进入魔镜山谷，S 大怪逃跑的脚印延伸向山谷深处，枝头却跳下一只吹着小喇叭的萌鸡怪拦路，喇叭上写着 `gi、ge、dge`。原来 **C 和 G 都有两张脸**：后跟 **`a、o、u` 或辅音**，保持硬脸 `c /k/`、`g /ɡ/`；后跟 **`e、i、y`**（照到软化魔镜），立刻变软脸 `c → /s/`、`g → /dʒ/`。不过有几个硬骨头死活不变软，单独记住；`g` 比 `c` 不可靠，拿不准以 IPA 为准。公主们吹响正确的软音暗号，萌鸡怪立刻指出了 S 大怪逃往哑巴村的方向。" },
      { label: "硬脸 c /k/ · g /ɡ/", words: ["cat", "cup", "go", "gum"] },
      { label: "软脸 c /s/ · g /dʒ/", words: ["city", "cent", "ice", "cycle", "giant", "gem", "gym", "age", "bridge"] },
      { label: "硬骨头不变软", words: ["get", "give", "gift", "girl"] },
    ],
    mnemonic: "软 c 软 g 见 eiy；get、give、gift、girl 不变。",
    related: [{ id: "phonics-8", label: "第 8 条 · 静音 · c/g 软硬 · ch/gh" }],
  },
  {
    id: "ch8",
    label: "第八章",
    short: "8",
    title: "Y 的变身与哑巴村（变身 y · 静音字母 · 双写 · QU）",
    blocks: [
      { p: "沿着脚印来到哑巴村口，最先迎上来的是**变身演员 Y**：站在**词首**扮作辅音 `/j/`；站在**词中**替身当 `i` 用——闭音节读短音 `/ɪ/`，开音节 / Magic E 读长音 `/aɪ/`；跑到**词尾**，短词（单音节）喊 `/aɪ/`，长词（多音节）喊轻快的 `/i/`。" },
      { label: "y 词首 /j/ · 词中当 i", words: ["yes", "yellow", { w: "gym", note: "/ɪ/" }, "myth", "system", { w: "type", note: "/aɪ/" }, "cycle"] },
      { label: "y 词尾：短 /aɪ/ 长 /i/", words: ["fly", "my", "try", "baby", "happy", "city"] },
      { p: "走进哑巴村，S 大怪把线索藏在了一群「只写不出声」的**哑巴居民**身上：`kn` 里 k 哑巴、`wr` 里 w 哑巴、词尾 `mb` 里 b 哑巴、`gn` 里 g 哑巴、词首静音 `h`（正因 h 不发音才说 `an hour`；`honor` 英式拼 `honour`）、`who、whole` 里 w 哑巴、`talk、could` 里 l 哑巴、`castle` 里 t 哑巴。" },
      { label: "哑巴居民", words: ["knee", "know", "knife", "write", "wrong", "lamb", "climb", "sign", "design", "hour", "honest", { w: "honour", note: "美 honor" }, "who", "whole", "talk", "could", "castle"] },
      { p: "村里的**双写辅音**也很安静：只读一个音，还顺便提醒你前面的元音是短音；词尾双写 **`ff、ll、ss、zz`** 同理（FLOSS 规则）。村口还住着一对恩爱夫妻 **Q 和 U**，永远形影不离，合读 **`/kw/`**。问清了路线，大家火速奔向回声桥。" },
      { label: "双写只一音 · FLOSS", words: ["rabbit", "summer", "happy", "off", "bell", "kiss", "buzz"] },
      { label: "q 不离 u /kw/", words: ["queen", "quick", "quiet"] },
    ],
    mnemonic: "y 词中当 i，词尾短 /aɪ/ 长 /i/；哑巴不出声，双写只一音；q 不离 u 读 /kw/。",
    related: [
      { id: "phonics-8", label: "第 8 条 · 静音 · c/g 软硬 · ch/gh" },
      { id: "phonics-10", label: "第 10 条 · 音节划分 7 条" },
      { id: "phonics-3", label: "第 3 条 · 双元音 · y 三职" },
    ],
  },
  {
    id: "ch9",
    label: "第九章",
    short: "9",
    title: "回声桥的脸色（-ed 与 -s 三读 · 弱读 /ə/）",
    blocks: [
      { p: "S 大怪逃过了回声桥，桥上守着两个最会看前面尾音脸色的小家伙——**`-ed`** 和 **`-s / -es`**，必须读对它们的三种变音才能过桥。诀窍：只有前面是 `t / d`（对 `-ed`）或咝音（对 `-s`）时才多出一节，其余不增节。" },
      { label: "-ed 三读", words: [{ w: "wanted", note: "/ɪd/" }, { w: "needed", note: "/ɪd/" }, { w: "looked", note: "/t/" }, { w: "helped", note: "/t/" }, { w: "played", note: "/d/" }, { w: "lived", note: "/d/" }] },
      { label: "-s / -es 三读", words: [{ w: "buses", note: "/ɪz/" }, { w: "watches", note: "/ɪz/" }, { w: "cats", note: "/s/" }, { w: "books", note: "/s/" }, { w: "dogs", note: "/z/" }, { w: "bags", note: "/z/" }] },
      { p: "过桥时大家还发现了一个节奏秘密：英语里**不重读的元音都会偷懒，含糊成 `/ə/`**。重读清楚、轻读糊涂，踩准这个节拍，大家轻快地跨过了回声桥。" },
      { label: "弱读 /ə/", words: ["about", "problem", "pencil", "banana"] },
    ],
    mnemonic: "-ed、-s 看尾音脸色分三读；不重读，弱成 /ə/。",
    related: [
      { id: "phonics-12", label: "第 12 条 · 词尾块 -tion · -ed · -s" },
      { id: "phonics-7", label: "第 7 条 · R 控制 · 弱读 schwa" },
    ],
  },
  {
    id: "ch10",
    label: "第十章",
    short: "10",
    title: "大词城堡大门（音节划分与重音塔楼）",
    blocks: [
      { p: "过桥后，S 大怪躲进峡谷前反手锁上了一座**大词城堡**——长单词就像几间小屋连成的大城堡，**一间屋 = 一个音节 = 一个音核**（一位公主，或成音节辅音）。公主们用「拆城堡四步法」破解了大门机关：**①找音核数音节**，固定字母组合（`sh、ch、tion、igh` 等）绝不拆开；**②两元夹一辅**，先试着把辅音归后面，让前屋开门读长音，读不通再归前面关门读短音；**③两元夹两辅**，从中间一刀切开分家；**④词缀与 `-le` 优先**，复合词和前后缀先切，词尾 `-le` 自成一间。" },
      { label: "两元夹一辅：先归后，不通归前", words: ["mu·sic", "stu·dent", "o·pen", { w: "lem·on", note: "归前关门" }] },
      { label: "两元夹两辅切中间", words: ["rab·bit", "hap·py", "bas·ket"] },
      { label: "复合词 / 词缀 / -le 先切", words: ["foot·ball", "un·hap·py", "teach·er", "ta·ble", "ap·ple", "lit·tle"] },
      { p: "大城堡里还有一座高高的**重音塔楼**，看后缀就能快速定位：**`-tion、-ic、-ity`** 重音落在它们**前一节**；**`-ee、-eer`** 自己抢重音；**双音节倾向**——名词 / 形容词多重前，动词多重后。注意这是常见倾向、并非绝对铁律，与词库 IPA 冲突时以 IPA 为准。大门轰然打开，S 大怪就在眼前！" },
      { label: "重音看后缀", words: [{ w: "nation", note: "NA·tion" }, { w: "fantastic", note: "fan·TAS·tic" }, { w: "ability", note: "a·BI·li·ty" }, { w: "employee", note: "em·ploy·EE" }, { w: "engineer", note: "en·gi·NEER" }] },
      { label: "双音节倾向（非铁律）", words: [{ w: "table", note: "TA·ble 名词重前" }, { w: "happy", note: "HAP·py 形容词重前" }, { w: "begin", note: "be·GIN 动词重后" }, { w: "decide", note: "de·CIDE 动词重后" }] },
    ],
    mnemonic: "一元音一音核，一辅先归后、两辅切中间；重音看后缀，轻读弱成 /ə/。",
    related: [
      { id: "phonics-10", label: "第 10 条 · 音节划分 7 条" },
      { id: "phonics-11", label: "第 11 条 · 七步解码 · 重音后缀" },
      { id: "phonics-9", label: "第 9 条 · 六大音节类型" },
    ],
  },
  {
    id: "ch11",
    label: "第十一章",
    short: "11",
    title: "决战大蛇峡谷（K 爆破小队夺回皇冠）",
    blocks: [
      { p: "在峡谷深处，大家终于追上了戴着皇冠、得意洋洋的 **S 大怪**！它一甩尾巴，甩出密密麻麻的 S 连体魔法阵（`sm、sn、st、sw、sk、str`），准备发起反扑。" },
      { p: "千钧一发之际，天空中传来响亮的呼喊：「大家别慌，轮到我们出场啦！」勇敢的 **K 爆破小队**——由短音重甲 **`ck`** 与恩爱夫妻 **`qu`** 领衔，联合硬音 **`c、k`** 披着红蓝披风从天而降！他们举起盾牌，齐心协力释放出超级厉害的「K 爆破音」——「轰隆隆——」火焰四射，直接轰碎了 S 大怪的魔法阵！" },
      { label: "K 爆破小队例词", words: [{ w: "duck", note: "ck /k/" }, "back", { w: "quick", note: "qu /kw/" }, "quiet", { w: "cat", note: "c /k/" }, { w: "kite", note: "k /k/" }] },
      { p: "邪恶的 S 大怪彻底认输，乖乖交出了拼读皇冠。五位元音公主重新戴上闪闪发光的皇冠，所有人欢呼着紧紧拥抱在一起！" },
    ],
    mnemonic: "ck 守短音、qu 合读 /kw/，c、k 硬音 /k/；合体连体不乱拆。",
    related: [
      { id: "phonics-8", label: "第 8 条 · 静音 · c/g 软硬 · ch/gh" },
      { id: "phonics-4", label: "第 4 条 · 24 辅音 · 二合字母" },
    ],
  },
  {
    id: "finale",
    label: "终章",
    short: "终",
    title: "城外叛逆通缉榜与皇冠铭言（Sight Words · ough 家族 · 拼读边界）",
    blocks: [
      { p: "凯旋回城的路上，公主们指着城门口的木牌提醒大家：**大多数规则词可以按规则试读，但城外游荡着两伙不讲理的叛逆者**，千万别硬套规则，只能**整词认、直接背**——词卡上这类词标「特例词 · 按整音记」。" },
      { label: "高频叛逆小队（Sight Words）", words: ["the", "a", "of", "to", "was", "said", "one", "two", "who", "what", "where", "eye", "buy", "school", "friend", "people", "because"] },
      { label: "七个村民回顾", words: ["have", "give", { w: "live", note: "动词 /lɪv/" }, "love", "come", "some", "done"] },
      { p: "第二伙是 **`ough` 九胞胎恶作剧团**：长得一模一样，读音各唱各的调，整词记、不硬拆。" },
      { label: "ough 九胞胎", words: ["though", "through", "thought", "tough", "cough", "enough", "rough", "bought", "brought"] },
      { p: "五位公主把王国最核心的一句话刻在拼读皇冠内侧，作为拼读的终极边界：**「规则给候选，词典来确认。」** 从此，所有学过这个故事的人都成了拼读王国的小勇士：见到生词先按规则试读，试不通换一种候选读音，再不通查词典（或词库 IPA）确认——这正是拼读皇冠真正的用法。" },
    ],
    mnemonic: "叛逆词整认，ough 不讲理——规则给候选，词典来确认。",
    related: [
      { id: "phonics-13", label: "第 13 条 · ough 词族 · 特例词 · 英美差异" },
      { id: "phonics-5", label: "第 5 条 · CVC · Magic E · 开闭音节" },
      { id: "phonics-1", label: "第 1 条 · 三边界" },
    ],
  },
];

/** 全书口诀串：背下这一串 = 背下全部规则（校准版）。 */
export const STORY_MNEMONICS: string[] = [
  "每个音节一个音核，没有公主不出声，x 常见读 /ks/。",
  "关门短音开门长，old / ost / ind / ild 野马喊长音。",
  "末尾哑 e 喊本名，七个村民不听话（live 形容词 /laɪv/ 守规则）。",
  "列车三节 tion、sion、ture，汽笛呜呜 oo ue ui ew。",
  "双元音老大说话，ea / oo / ou / ow 是双面，a 遇 l 变 /ɔː/，w 常把 a 带偏。",
  "R 来公主全变样，er / ir / ur 一个音，wor 读 {{/wɜː/|/wɝ/}}，词尾含糊 /ə/。",
  "合体一个音，连体各读各；ck / tch / dge 守短音，ng / nk 记鼻音，s 后 p / t / k 不送气。",
  "软 c 软 g 见 eiy，get、give、gift、girl 不变。",
  "y 词中当 i，词尾短 /aɪ/ 长 /i/；哑巴不出声，双写只一音，q 不离 u 读 /kw/。",
  "-ed、-s 看尾音脸色分三读，不重读弱成 /ə/。",
  "一辅先归后、两辅切中间，重音看后缀。",
  "ck 守短音、qu 读 /kw/，c、k 硬音 /k/。",
  "叛逆词整认，ough 不讲理——规则给候选，词典来确认。",
];

/** 一页速查总表（校准版：英音为主、美式对照；例词可点详情）。 */
export const STORY_QUICK_TABLE: LessonTable = {
  columns: ["章节", "核心规则", "核心口诀", "必背例词"],
  exampleColumns: [3],
  rows: [
    ["序章–第一章", "字母音（含 x）/ CVC 短音 / 野马闭音节 / 开音节", "关门短、开门长，野马喊长音", "cat · box · cold · find · he · go"],
    ["第二章", "Magic E（含 e-e 与 u-e 两读）与 7 个例外", "末尾 e 哑巴，前面喊本名", "cape · these · kite · cube · rule · have · love"],
    ["第三章", "-tion /ʃən/ · -sion /ʒən/ · -ture 英 /tʃə/ 美 /tʃɚ/ 与汽笛音", "列车三节，汽笛呜呜", "nation · vision · picture · moon · blue"],
    ["第四章", "元音组合（含 ey / eigh）/ 双面人 / al 与 wa", "双元老大说，a 遇 l 变 /ɔː/", "rain · key · eight · book · cow · ball · water"],
    ["第五章", "R 控制（含 are / ore 与 war / wor）/ 词尾弱读 /ə/", "遇 R 变调，wor 英 /wɜː/ 美 /wɝ/", "car · care · more · bird · work · warm · teacher"],
    ["第六章", "合体、连体（含 tw / 三字母）/ 短音护卫 / s+p/t/k 不送气", "合体一音，连体快连", "ship · ring · back · blue · twin · spring · stop"],
    ["第七章", "软硬 c / g 与例外", "见 eiy 变软，四词不变", "city · giant · bridge · get · give · girl"],
    ["第八章", "变身 y（首/中/尾）/ 静音（含 h）/ 双写 / QU", "y 词中当 i，哑巴不发声，q 不离 u", "yes · gym · fly · baby · knee · hour · rabbit · queen"],
    ["第九章", "-ed 与 -s 三读 / 弱读 /ə/", "看尾音脸色，轻读弱 /ə/", "wanted · looked · played · cats · dogs · about"],
    ["第十章", "音节划分与重音后缀", "一辅先归后，两辅切中间", "music · lemon · happy · table · nation · engineer"],
    ["第十一章–终章", "K 爆破收尾 / 叛逆词 / ough", "规则给候选，词典来确认", "duck · quick · the · said · though · through"],
  ],
};

/** 阅读顺序建议（原「科学五阶段实战法」精简版，无练习指令）。 */
export const STORY_READING_ORDER: {
  stage: string;
  chapters: { id: string; label: string }[];
  note: string;
}[] = [
  { stage: "第一阶段 · 拼读起步", chapters: [{ id: "prologue", label: "序章" }, { id: "ch1", label: "第一章" }], note: "26 字母音含 x、短元音 CVC、开音节与野马闭音节。" },
  { stage: "第二阶段 · 辅音升级", chapters: [{ id: "ch6", label: "第六章" }, { id: "ch11", label: "第十一章" }], note: "辅音合体、连体、短音护卫与 s+p/t/k；ck / qu 收尾巩固。" },
  { stage: "第三阶段 · 长元音突破", chapters: [{ id: "ch2", label: "第二章" }, { id: "ch4", label: "第四章" }], note: "Magic E、元音组合、双面人、al / wa。" },
  { stage: "第四阶段 · 变音与特殊规则", chapters: [{ id: "ch5", label: "第五章" }, { id: "ch7", label: "第七章" }, { id: "ch8", label: "第八章" }], note: "R 控制含 wor / war、软 c/g、变身 y、静音字母含 h、双写、QU。" },
  { stage: "第五阶段 · 长词与高频例外", chapters: [{ id: "ch3", label: "第三章" }, { id: "ch9", label: "第九章" }, { id: "ch10", label: "第十章" }, { id: "finale", label: "终章" }], note: "-tion / -sion / -ture、-ed / -s 与弱读、拆长词与重音、Sight Words 与 ough 整认。" },
];
