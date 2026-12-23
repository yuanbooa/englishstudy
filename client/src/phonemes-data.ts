/**
 * 44 音素内容库（原创静态数据，内容批）。
 *
 * 口径：以英式 RP 的 44 音素为 canonical 符号（12 单元音 + 8 双元音 +
 * 24 辅音），美式差异逐条标注（usSymbol 为美式表格里显示的符号，
 * accentNote 说明对应关系，如 /ɒ/→/ɑː/、/əʊ/→/oʊ/、卷舌音）。
 * 发音要领、趣味记忆、易错提醒均为原创表述，不用教材/BBC 素材。
 * 口型舌位示意不逐个手绘：art 给出舌位点（x 前后、y 高低，0–100
 * 坐标，左为唇、右为咽，高 y 小）与唇形，由 PhonemeCard 参数化生成
 * 侧面口腔 SVG；双元音用 x2/y2 给滑动终点。
 */

export type PhonemeCategory = "单元音" | "双元音" | "辅音";
export type LipShape = "spread" | "neutral" | "round" | "closed" | "teeth" | "open";

export interface PhonemeInfo {
  /** RP canonical 符号（无斜杠），全应用统一键。 */
  symbol: string;
  /** 美式显示符号（与 RP 不同时才有）。 */
  usSymbol?: string;
  category: PhonemeCategory;
  /** 分组：单元音/双元音/爆破音/破擦音/摩擦音/鼻音/近音。 */
  group: string;
  voicing: "清" | "浊" | "—";
  /** 清浊配对的另一半（辅音）。 */
  pair?: string;
  keyword: string;
  keywordZh: string;
  /** 一句发音要领：舌位/唇形/声带/气流。 */
  tip: string;
  /** 趣味记忆：原创口诀或拟声联想。 */
  memory: string;
  graphemes: { g: string; ex: string }[];
  contrastSymbol: string;
  contrastNote: string;
  accentNote: string;
  /** 互链的拼读专栏条目（1–13）。 */
  lesson: number;
  art: {
    x: number;
    y: number;
    x2?: number;
    y2?: number;
    lips: LipShape;
    place: string;
  };
}

const SAME = "英美基本一致，词卡双音标以主攻口音为准。";

export const PHONEMES: PhonemeInfo[] = [
  // ---------- 12 单元音 ----------
  {
    symbol: "iː", category: "单元音", group: "单元音", voicing: "—",
    keyword: "see", keywordZh: "看见",
    tip: "舌尖抵下齿，舌面前部抬高贴近硬腭，嘴角向两边拉开，音拉长。",
    memory: "像微笑时挤出的长音：嘴角越开，音越亮。",
    graphemes: [
      { g: "ee", ex: "see" }, { g: "ea", ex: "team" }, { g: "e", ex: "he" },
      { g: "ie", ex: "field" }, { g: "ey", ex: "key" },
    ],
    contrastSymbol: "ɪ",
    contrastNote: "/ɪ/ 更短、更松、舌位更低：seat 拉长微笑，sit 短促放松。",
    accentNote: "英美基本一致；happy 词尾的弱读常写 /i/，比 /iː/ 短。",
    lesson: 2, art: { x: 32, y: 30, lips: "spread", place: "舌面前部 · 高位" },
  },
  {
    symbol: "ɪ", category: "单元音", group: "单元音", voicing: "—",
    keyword: "sit", keywordZh: "坐",
    tip: "舌面前部抬起但比 /iː/ 低而松，嘴唇微开不拉长，短促收尾。",
    memory: "/iː/ 的放松版：笑容收一半，音也短一半。",
    graphemes: [
      { g: "i", ex: "sit" }, { g: "y", ex: "gym" }, { g: "ui", ex: "build" },
    ],
    contrastSymbol: "iː",
    contrastNote: "别把 sit 读成 seat：/ɪ/ 不拉长、嘴角不拉开。",
    accentNote: SAME,
    lesson: 2, art: { x: 36, y: 38, lips: "neutral", place: "舌面前部 · 次高位" },
  },
  {
    symbol: "e", category: "单元音", group: "单元音", voicing: "—",
    keyword: "bed", keywordZh: "床",
    tip: "舌面前部中高，嘴唇自然微开，短音不滑动。",
    memory: "像轻轻叹出的短“哎”，但更短、更靠前。",
    graphemes: [
      { g: "e", ex: "bed" }, { g: "ea", ex: "head" }, { g: "a", ex: "any" },
    ],
    contrastSymbol: "æ",
    contrastNote: "/æ/ 嘴张得更大、舌位更低：bed 嘴小，bad 嘴大。",
    accentNote: "英美同音；美式词典常把这个音写成 /ɛ/。",
    lesson: 2, art: { x: 34, y: 48, lips: "neutral", place: "舌面前部 · 中高位" },
  },
  {
    symbol: "æ", category: "单元音", group: "单元音", voicing: "—",
    keyword: "cat", keywordZh: "猫",
    tip: "嘴张大，舌面前部压低贴近下齿，声音从口腔前部挤出，短而响。",
    memory: "嘴张到能塞进一颗葡萄，音就对了。",
    graphemes: [{ g: "a", ex: "cat" }],
    contrastSymbol: "e",
    contrastNote: "别读成 /e/：bad 不是 bed，张嘴幅度明显更大。",
    accentNote: "美式在鼻音前常带鼻化；dance 一类词英式 /ɑː/、美式 /æ/。r 前的 /æ/ 美式常抬高近 /e/，marry 与 merry 在许多美式口音里同音，词典仍写 /æ/。",
    lesson: 2, art: { x: 34, y: 62, lips: "open", place: "舌面前部 · 低位" },
  },
  {
    symbol: "ɑː", category: "单元音", group: "单元音", voicing: "—",
    keyword: "car", keywordZh: "汽车",
    tip: "嘴张大，舌身后缩压低，喉咙打开，音拉长。",
    memory: "像医生说“啊——”，但舌根更靠后、喉咙更开。",
    graphemes: [
      { g: "ar", ex: "car" }, { g: "a", ex: "father" },
      { g: "al", ex: "calm" },
    ],
    contrastSymbol: "ʌ",
    contrastNote: "/ʌ/ 短而居中，/ɑː/ 长而靠后：cup 短促，car 拉长。",
    accentNote: "英式词尾 r 不发音（car /kɑː/）；美式带卷舌（/kɑːr/），father 类两边都是 /ɑː/。",
    lesson: 7, art: { x: 62, y: 64, lips: "open", place: "舌身后部 · 低位" },
  },
  {
    symbol: "ɒ", usSymbol: "ɑː", category: "单元音", group: "单元音", voicing: "—",
    keyword: "hot", keywordZh: "热的",
    tip: "嘴唇微圆，舌后部低位，短促收尾，不拉长。",
    memory: "像惊讶的短“哦”：唇收圆，但音一闪而过。",
    graphemes: [
      { g: "o", ex: "hot" }, { g: "a", ex: "watch" }, { g: "ou", ex: "cough" },
    ],
    contrastSymbol: "ɔː",
    contrastNote: "/ɔː/ 更长、唇更圆：hot 短，short 长。",
    accentNote: "美式多并入 /ɑː/ 且嘴唇不圆：hot 美式 /hɑːt/。这是英美最明显的元音差异之一。",
    lesson: 2, art: { x: 60, y: 60, lips: "round", place: "舌身后部 · 低位圆唇" },
  },
  {
    symbol: "ɔː", category: "单元音", group: "单元音", voicing: "—",
    keyword: "short", keywordZh: "短的",
    tip: "嘴唇收圆向前，舌后部抬到中高，音拉长。",
    memory: "像吹口哨前的口型，声音在圆唇后拉长。",
    graphemes: [
      { g: "or", ex: "short" }, { g: "aw", ex: "law" }, { g: "au", ex: "cause" },
      { g: "al", ex: "talk" }, { g: "ou", ex: "thought" },
    ],
    contrastSymbol: "ɒ",
    contrastNote: "别读短：law 拉长圆唇，lot（英）短促微圆。",
    accentNote: "许多（非全部）美式口音把 /ɔː/ 与 /ɑː/ 合并（cot–caught 合并）：cot 与 caught 同读 /kɑːt/，law 读 /lɔː/ 或 /lɑː/ 都成立；r 前带卷舌。",
    lesson: 7, art: { x: 58, y: 48, lips: "round", place: "舌身后部 · 中高位圆唇" },
  },
  {
    symbol: "ʊ", category: "单元音", group: "单元音", voicing: "—",
    keyword: "book", keywordZh: "书",
    tip: "舌后部抬起但放松，嘴唇微圆，短音。",
    memory: "/uː/ 的放松版：圆唇收一半，音短一半。",
    graphemes: [
      { g: "oo", ex: "book" }, { g: "u", ex: "put" }, { g: "ou", ex: "could" },
    ],
    contrastSymbol: "uː",
    contrastNote: "full 是短 /ʊ/，fool 是长 /uː/：唇越圆越突出，音越长。",
    accentNote: SAME,
    lesson: 2, art: { x: 56, y: 38, lips: "round", place: "舌身后部 · 次高位圆唇" },
  },
  {
    symbol: "uː", category: "单元音", group: "单元音", voicing: "—",
    keyword: "moon", keywordZh: "月亮",
    tip: "舌后部高抬，嘴唇收圆向前突出，音拉长。",
    memory: "像远处火车的长鸣，圆唇把声音送远。",
    graphemes: [
      { g: "oo", ex: "moon" }, { g: "ue", ex: "blue" }, { g: "u-e", ex: "rule" },
      { g: "ou", ex: "soup" }, { g: "ew", ex: "new" },
    ],
    contrastSymbol: "ʊ",
    contrastNote: "别读短：pool 拉长圆唇，pull 短促放松。",
    accentNote: "美式在 t/d/n 后常丢 /j/：tune 英 /tjuːn/、美 /tuːn/；new 英 /njuː/、美 /nuː/。",
    lesson: 2, art: { x: 58, y: 30, lips: "round", place: "舌身后部 · 高位圆唇" },
  },
  {
    symbol: "ʌ", category: "单元音", group: "单元音", voicing: "—",
    keyword: "cup", keywordZh: "杯子",
    tip: "舌身居中偏后、半低，嘴唇自然张开，短促有力，重读音节出现。",
    memory: "像肚子被轻碰时哼出的短音，干脆利落。",
    graphemes: [
      { g: "u", ex: "cup" }, { g: "o", ex: "love" },
      { g: "ou", ex: "country" }, { g: "oo", ex: "blood" },
    ],
    contrastSymbol: "ə",
    contrastNote: "同是中央音：/ʌ/ 在重读音节响亮，/ə/ 在非重读音节轻弱。",
    accentNote: SAME,
    lesson: 2, art: { x: 50, y: 58, lips: "neutral", place: "舌身中央 · 半低位" },
  },
  {
    symbol: "ɜː", usSymbol: "ɝː", category: "单元音", group: "单元音", voicing: "—",
    keyword: "her", keywordZh: "她（宾格）",
    tip: "舌身居中，嘴唇自然微开，英式不卷舌，音拉长。",
    memory: "像犹豫时的长“呃——”，舌头悬在中间不动。",
    graphemes: [
      { g: "er", ex: "her" }, { g: "ir", ex: "bird" }, { g: "ur", ex: "turn" },
      { g: "ear", ex: "learn" }, { g: "or", ex: "word" },
    ],
    contrastSymbol: "ə",
    contrastNote: "/ɜː/ 重读拉长，/ə/ 弱读短轻：her 重，teacher 尾音轻。",
    accentNote: "美式卷舌读 /ɝː/：her 美式 /hɝː/，舌尖上卷，r 不省略。/ɝː/ 与 /ɜːr/ 是同一声音的两种记法（前者把卷舌写进元音，后者拆开写），不是元音后再加一个 r。",
    lesson: 7, art: { x: 50, y: 46, lips: "neutral", place: "舌身中央 · 中位" },
  },
  {
    symbol: "ə", category: "单元音", group: "单元音", voicing: "—",
    keyword: "about", keywordZh: "关于",
    tip: "舌身完全放松居中，嘴唇自然，极短极轻，只出现在非重读音节。",
    memory: "英语的“背景音”：不抢重音，轻轻带过就对了。",
    graphemes: [
      { g: "a", ex: "about" }, { g: "o", ex: "lemon" }, { g: "u", ex: "support" },
      { g: "e", ex: "problem" }, { g: "er", ex: "teacher" },
    ],
    contrastSymbol: "ʌ",
    contrastNote: "别把弱读读重：about 首音轻带，重音在 bout。",
    accentNote: "美式 -er 结尾卷舌读 /ɚ/：teacher 美式 /ˈtiːtʃɚ/，与 /ˈtiːtʃər/ 同音——/ɚ/ 与 /ər/ 是同一声音的两种记法。其余位置英美同为 /ə/；功能词句中弱读（as /əz/、at /ət/），强调或句末强读（/æz/、/æt/）。",
    lesson: 7, art: { x: 50, y: 50, lips: "neutral", place: "舌身中央 · 放松" },
  },
  // ---------- 8 双元音 ----------
  {
    symbol: "eɪ", category: "双元音", group: "双元音", voicing: "—",
    keyword: "day", keywordZh: "白天",
    tip: "从 /e/ 滑向 /ɪ/，嘴角渐收，一个音核滑到底，不拆两节。",
    memory: "就是字母 A 的名字，一滑到底。",
    graphemes: [
      { g: "a-e", ex: "name" }, { g: "ai", ex: "rain" }, { g: "ay", ex: "day" },
      { g: "ei", ex: "eight" }, { g: "ey", ex: "they" },
    ],
    contrastSymbol: "e",
    contrastNote: "/e/ 停住不滑，/eɪ/ 尾巴上滑：let 停，late 滑。",
    accentNote: SAME,
    lesson: 3, art: { x: 34, y: 48, x2: 36, y2: 38, lips: "neutral", place: "前部中高 → 次高" },
  },
  {
    symbol: "aɪ", category: "双元音", group: "双元音", voicing: "—",
    keyword: "time", keywordZh: "时间",
    tip: "从低位 /a/ 滑向高位 /ɪ/，嘴由大张渐收。",
    memory: "像惊呼“哎——”，后半段收住上滑。",
    graphemes: [
      { g: "i-e", ex: "time" }, { g: "igh", ex: "night" }, { g: "y", ex: "my" },
      { g: "ie", ex: "tie" }, { g: "i", ex: "kind" },
    ],
    contrastSymbol: "ɑː",
    contrastNote: "/ɑː/ 低位拉长不滑，/aɪ/ 向上滑走：car 停，kind 滑。",
    accentNote: "英美基本一致；美式在清辅音前略短（like 的 /aɪ/ 比 lie 短）。",
    lesson: 3, art: { x: 40, y: 64, x2: 36, y2: 38, lips: "open", place: "低位 → 前部次高" },
  },
  {
    symbol: "ɔɪ", category: "双元音", group: "双元音", voicing: "—",
    keyword: "coin", keywordZh: "硬币",
    tip: "从圆唇 /ɔ/ 滑向 /ɪ/，嘴唇由圆变扁。",
    memory: "像弹簧：先圆后扁，一弹完成。",
    graphemes: [{ g: "oi", ex: "coin" }, { g: "oy", ex: "boy" }],
    contrastSymbol: "ɔː",
    contrastNote: "/ɔː/ 圆唇停住，/ɔɪ/ 尾巴变扁上滑：law 停，boy 滑。",
    accentNote: SAME,
    lesson: 3, art: { x: 58, y: 48, x2: 36, y2: 38, lips: "round", place: "后部圆唇 → 前部次高" },
  },
  {
    symbol: "aʊ", category: "双元音", group: "双元音", voicing: "—",
    keyword: "now", keywordZh: "现在",
    tip: "从低位 /a/ 滑向 /ʊ/，嘴由大张收圆。",
    memory: "像喊“啊——呜”，收尾圆唇。",
    graphemes: [{ g: "ou", ex: "out" }, { g: "ow", ex: "now" }],
    contrastSymbol: "əʊ",
    contrastNote: "/aʊ/ 起点低而张，/əʊ/ 起点居中放松：now 张，know 收。",
    accentNote: SAME,
    lesson: 3, art: { x: 40, y: 64, x2: 56, y2: 38, lips: "open", place: "低位 → 后部次高圆唇" },
  },
  {
    symbol: "əʊ", usSymbol: "oʊ", category: "双元音", group: "双元音", voicing: "—",
    keyword: "go", keywordZh: "去",
    tip: "从中央放松的 /ə/ 滑向 /ʊ/，嘴唇渐收圆。",
    memory: "就是字母 O 的名字：起点放松，终点圆唇。",
    graphemes: [
      { g: "o", ex: "go" }, { g: "oa", ex: "boat" }, { g: "ow", ex: "snow" },
      { g: "oe", ex: "toe" }, { g: "o-e", ex: "hope" },
    ],
    contrastSymbol: "ɔː",
    contrastNote: "/ɔː/ 圆唇停住拉长，/əʊ/ 向圆唇滑动：law 停，low 滑。",
    accentNote: "美式写 /oʊ/，起点更靠后、更圆唇：go 美式 /ɡoʊ/。",
    lesson: 3, art: { x: 50, y: 50, x2: 56, y2: 38, lips: "neutral", place: "中央 → 后部次高圆唇" },
  },
  {
    symbol: "ɪə", usSymbol: "ɪr", category: "双元音", group: "双元音", voicing: "—",
    keyword: "near", keywordZh: "近的",
    tip: "英式从 /ɪ/ 滑向中央 /ə/，舌由前高落回放松位。",
    memory: "像“衣——呃”连读，尾音泄气放松。",
    graphemes: [
      { g: "ear", ex: "near" }, { g: "ere", ex: "here" }, { g: "eer", ex: "deer" },
    ],
    contrastSymbol: "iː",
    contrastNote: "/iː/ 高位拉长停住，/ɪə/ 向中央滑落：see 停，here 落。",
    accentNote: "美式多读元音 + 卷舌 /ɪr/：near 美式 /nɪr/，r 要发音。",
    lesson: 3, art: { x: 36, y: 38, x2: 50, y2: 50, lips: "neutral", place: "前部次高 → 中央" },
  },
  {
    symbol: "eə", usSymbol: "er", category: "双元音", group: "双元音", voicing: "—",
    keyword: "care", keywordZh: "关心",
    tip: "从 /e/ 滑向中央 /ə/，嘴渐放松，尾音轻落。",
    memory: "像“哎——呃”，后半段泄气放松。",
    graphemes: [
      { g: "are", ex: "care" }, { g: "air", ex: "hair" },
      { g: "ear", ex: "bear" }, { g: "ere", ex: "there" },
    ],
    contrastSymbol: "e",
    contrastNote: "/e/ 短停，/eə/ 向中央滑落拉长：bed 停，care 落。",
    accentNote: "美式读 /er/ 带卷舌：care 美式 /ker/。",
    lesson: 3, art: { x: 34, y: 48, x2: 50, y2: 50, lips: "neutral", place: "前部中高 → 中央" },
  },
  {
    symbol: "ʊə", usSymbol: "ʊr", category: "双元音", group: "双元音", voicing: "—",
    keyword: "tour", keywordZh: "旅行",
    tip: "从圆唇 /ʊ/ 滑向中央 /ə/，圆唇渐放松。",
    memory: "像“乌——呃”，圆唇慢慢松开。",
    graphemes: [{ g: "our", ex: "tour" }, { g: "ure", ex: "cure" }],
    contrastSymbol: "uː",
    contrastNote: "/uː/ 圆唇拉长停住，/ʊə/ 向中央滑落：pool 停，tour 落。",
    accentNote: "英式口语常并入 /ɔː/；美式多读 /ʊr/ 带卷舌：tour 美式 /tʊr/。",
    lesson: 3, art: { x: 56, y: 38, x2: 50, y2: 50, lips: "round", place: "后部次高圆唇 → 中央" },
  },
  // ---------- 24 辅音：爆破音 ----------
  {
    symbol: "p", category: "辅音", group: "爆破音", voicing: "清", pair: "b",
    keyword: "pat", keywordZh: "轻拍",
    tip: "双唇紧闭后突然打开，气流冲出，声带不振动；词首送气明显。",
    memory: "像吹灭蜡烛前的一小口爆气。",
    graphemes: [{ g: "p", ex: "pat" }, { g: "pp", ex: "happy" }],
    contrastSymbol: "b",
    contrastNote: "口型相同，手摸喉咙：/p/ 不震、气流强，/b/ 震、气流弱。",
    accentNote: "英美基本一致；词中元音间的 p 不送气（happy）。",
    lesson: 4, art: { x: 18, y: 44, lips: "closed", place: "双唇 · 爆破" },
  },
  {
    symbol: "b", category: "辅音", group: "爆破音", voicing: "浊", pair: "p",
    keyword: "bat", keywordZh: "球棒",
    tip: "双唇闭合后打开，声带振动，气流比 /p/ 弱。",
    memory: "/p/ 的带声版：喉咙能感到震动。",
    graphemes: [{ g: "b", ex: "bat" }, { g: "bb", ex: "rabbit" }],
    contrastSymbol: "p",
    contrastNote: "词尾别清化：bag 的尾音是 /ɡ/ 不是 /k/，同理 cab 不是 cap。",
    accentNote: SAME,
    lesson: 4, art: { x: 18, y: 44, lips: "closed", place: "双唇 · 爆破" },
  },
  {
    symbol: "t", category: "辅音", group: "爆破音", voicing: "清", pair: "d",
    keyword: "ten", keywordZh: "十",
    tip: "舌尖抵上齿龈（上齿后方），突然放开送气，声带不振动。",
    memory: "像秒针的“嗒”，舌尖一弹就开。",
    graphemes: [
      { g: "t", ex: "ten" }, { g: "tt", ex: "letter" }, { g: "ed", ex: "walked" },
    ],
    contrastSymbol: "d",
    contrastNote: "口型相同分清浊；也别把舌尖伸到齿间读成 /θ/。",
    accentNote: "美式重读元音后、非重读元音前的 t 常读闪音 [ɾ]（舌尖快速一弹）：water、city、better 实际听起来近 /d/，但词典音标仍写 /t/，不要改拼成 d；英式保持清晰 /t/。",
    lesson: 4, art: { x: 34, y: 34, lips: "neutral", place: "齿龈 · 爆破" },
  },
  {
    symbol: "d", category: "辅音", group: "爆破音", voicing: "浊", pair: "t",
    keyword: "dog", keywordZh: "狗",
    tip: "舌尖抵上齿龈后放开，声带振动。",
    memory: "/t/ 的带声版，喉咙有震动。",
    graphemes: [
      { g: "d", ex: "dog" }, { g: "dd", ex: "ladder" }, { g: "ed", ex: "played" },
    ],
    contrastSymbol: "t",
    contrastNote: "词尾保持浊音：bad 不是 bat。",
    accentNote: SAME,
    lesson: 4, art: { x: 34, y: 34, lips: "neutral", place: "齿龈 · 爆破" },
  },
  {
    symbol: "k", category: "辅音", group: "爆破音", voicing: "清", pair: "ɡ",
    keyword: "kite", keywordZh: "风筝",
    tip: "舌后部抵软腭，突然放开送气，声带不振动，爆点在口腔后部。",
    memory: "像咳嗽的起音，爆点在喉咙后方。",
    graphemes: [
      { g: "c", ex: "cat" }, { g: "k", ex: "kite" },
      { g: "ck", ex: "back" }, { g: "ch", ex: "school" },
    ],
    contrastSymbol: "ɡ",
    contrastNote: "口型相同分清浊：coat 气流强，goat 喉咙震。",
    accentNote: "英美基本一致，词首送气（kite 有一股气）。",
    lesson: 4, art: { x: 66, y: 34, lips: "neutral", place: "软腭 · 爆破" },
  },
  {
    symbol: "ɡ", category: "辅音", group: "爆破音", voicing: "浊", pair: "k",
    keyword: "go", keywordZh: "去",
    tip: "舌后部抵软腭后放开，声带振动。",
    memory: "/k/ 的带声版，爆点同在后部。",
    graphemes: [
      { g: "g", ex: "go" }, { g: "gg", ex: "egg" },
      { g: "gu", ex: "guest" }, { g: "gh", ex: "ghost" },
    ],
    contrastSymbol: "k",
    contrastNote: "g 在 e/i 前常软化成 /dʒ/（giant），其余多读 /ɡ/。",
    accentNote: SAME,
    lesson: 4, art: { x: 66, y: 34, lips: "neutral", place: "软腭 · 爆破" },
  },
  // ---------- 破擦音 ----------
  {
    symbol: "tʃ", category: "辅音", group: "破擦音", voicing: "清", pair: "dʒ",
    keyword: "chair", keywordZh: "椅子",
    tip: "舌尖抵齿龈后部，先堵住再放开成摩擦，气流冲出，声带不振动。",
    memory: "像火车喷气的“吃——”，堵与擦一气呵成。",
    graphemes: [
      { g: "ch", ex: "chair" }, { g: "tch", ex: "match" },
      { g: "t", ex: "nature" }, { g: "ture", ex: "picture" },
    ],
    contrastSymbol: "ʃ",
    contrastNote: "/tʃ/ 先堵后擦有爆点，/ʃ/ 直接摩擦：chair 有堵，share 无堵。",
    accentNote: SAME,
    lesson: 4, art: { x: 44, y: 32, lips: "round", place: "齿龈后 · 破擦" },
  },
  {
    symbol: "dʒ", category: "辅音", group: "破擦音", voicing: "浊", pair: "tʃ",
    keyword: "jam", keywordZh: "果酱",
    tip: "同 /tʃ/ 口型先堵后擦，声带振动。",
    memory: "/tʃ/ 的带声版，像果酱罐盖弹开的一声。",
    graphemes: [
      { g: "j", ex: "jam" }, { g: "g", ex: "giant" },
      { g: "dge", ex: "bridge" }, { g: "dj", ex: "adjust" },
    ],
    contrastSymbol: "tʃ",
    contrastNote: "口型相同分清浊：jam 喉咙震，cham- 类词不震。",
    accentNote: SAME,
    lesson: 4, art: { x: 44, y: 32, lips: "round", place: "齿龈后 · 破擦" },
  },
  // ---------- 摩擦音 ----------
  {
    symbol: "f", category: "辅音", group: "摩擦音", voicing: "清", pair: "v",
    keyword: "fan", keywordZh: "扇子",
    tip: "上齿轻咬下唇，气流从唇齿缝隙摩擦而出，声带不振动。",
    memory: "像给气球放气，唇齿间嘶嘶作响。",
    graphemes: [
      { g: "f", ex: "fan" }, { g: "ph", ex: "phone" },
      { g: "ff", ex: "cliff" },
    ],
    contrastSymbol: "v",
    contrastNote: "口型相同分清浊；别读成双唇的 /p/，要咬下唇。",
    accentNote: SAME,
    lesson: 4, art: { x: 22, y: 40, lips: "teeth", place: "唇齿 · 摩擦" },
  },
  {
    symbol: "v", category: "辅音", group: "摩擦音", voicing: "浊", pair: "f",
    keyword: "van", keywordZh: "厢式货车",
    tip: "上齿咬下唇摩擦，声带振动，喉咙嗡嗡响。",
    memory: "/f/ 的带声版，咬唇加震动。",
    graphemes: [{ g: "v", ex: "van" }, { g: "ve", ex: "love" }],
    contrastSymbol: "w",
    contrastNote: "最易错：/v/ 咬下唇，/w/ 双唇收圆不咬唇。very 咬唇，west 圆唇。",
    accentNote: SAME,
    lesson: 4, art: { x: 22, y: 40, lips: "teeth", place: "唇齿 · 摩擦" },
  },
  {
    symbol: "θ", category: "辅音", group: "摩擦音", voicing: "清", pair: "ð",
    keyword: "think", keywordZh: "想",
    tip: "舌尖轻抵上齿边缘、微露齿间，气流从舌齿间摩擦而出，声带不振动。",
    memory: "咬着舌尖吹气：舌尖必须碰到牙齿。",
    graphemes: [{ g: "th", ex: "think" }],
    contrastSymbol: "s",
    contrastNote: "最易错：/θ/ 舌尖抵齿，/s/ 舌尖近齿龈不碰齿。think 不是 sink。",
    accentNote: "标准英美音都保留齿间音；个别方言读 /f/，学习时按齿间音练。",
    lesson: 4, art: { x: 26, y: 38, lips: "teeth", place: "齿间 · 摩擦" },
  },
  {
    symbol: "ð", category: "辅音", group: "摩擦音", voicing: "浊", pair: "θ",
    keyword: "this", keywordZh: "这个",
    tip: "舌尖抵上齿摩擦，声带振动；多出现在功能词和词中。",
    memory: "/θ/ 的带声版：this、the、that 一串都是它。",
    graphemes: [{ g: "th", ex: "this" }],
    contrastSymbol: "θ",
    contrastNote: "实词词首 th 多清 /θ/（think），功能词多浊 /ð/（the）；别读成 /d/ 或 /z/。",
    accentNote: SAME,
    lesson: 4, art: { x: 26, y: 38, lips: "teeth", place: "齿间 · 摩擦" },
  },
  {
    symbol: "s", category: "辅音", group: "摩擦音", voicing: "清", pair: "z",
    keyword: "sun", keywordZh: "太阳",
    tip: "舌尖靠近上齿龈但不接触，气流从窄缝嘶出，声带不振动。",
    memory: "像蛇的嘶声，舌尖悬空不碰牙。",
    graphemes: [
      { g: "s", ex: "sun" }, { g: "ss", ex: "class" },
      { g: "c", ex: "city" }, { g: "sc", ex: "science" },
    ],
    contrastSymbol: "θ",
    contrastNote: "/s/ 舌尖不碰齿、嘶声尖；/θ/ 舌尖抵齿、气流散。sink ≠ think。",
    accentNote: SAME,
    lesson: 4, art: { x: 34, y: 36, lips: "neutral", place: "齿龈 · 摩擦" },
  },
  {
    symbol: "z", category: "辅音", group: "摩擦音", voicing: "浊", pair: "s",
    keyword: "zoo", keywordZh: "动物园",
    tip: "同 /s/ 口型，声带振动，嘶声带嗡鸣。",
    memory: "/s/ 的带声版，像蜜蜂嗡嗡。",
    graphemes: [
      { g: "z", ex: "zoo" }, { g: "s", ex: "dogs" },
      { g: "zz", ex: "jazz" }, { g: "x", ex: "exam" },
    ],
    contrastSymbol: "s",
    contrastNote: "词尾 -s 在浊音后读 /z/（dogs），别一律读 /s/。",
    accentNote: SAME,
    lesson: 4, art: { x: 34, y: 36, lips: "neutral", place: "齿龈 · 摩擦" },
  },
  {
    symbol: "ʃ", category: "辅音", group: "摩擦音", voicing: "清", pair: "ʒ",
    keyword: "ship", keywordZh: "船",
    tip: "舌身抬向硬腭，嘴唇微圆前突，气流摩擦而出，声带不振动。",
    memory: "像提醒安静的“嘘——”，嘴唇往前送。",
    graphemes: [
      { g: "sh", ex: "ship" }, { g: "ti", ex: "nation" }, { g: "ci", ex: "special" },
      { g: "ch", ex: "machine" }, { g: "s", ex: "sure" },
    ],
    contrastSymbol: "tʃ",
    contrastNote: "/ʃ/ 直接摩擦无爆点，/tʃ/ 先堵后擦：share 无堵，chair 有堵。",
    accentNote: SAME,
    lesson: 4, art: { x: 46, y: 32, lips: "round", place: "齿龈后 · 摩擦" },
  },
  {
    symbol: "ʒ", category: "辅音", group: "摩擦音", voicing: "浊", pair: "ʃ",
    keyword: "vision", keywordZh: "视力",
    tip: "同 /ʃ/ 口型，声带振动；多出现在词中，词首极少。",
    memory: "/ʃ/ 的带声版，像电视雪花噪音带嗡鸣。",
    graphemes: [
      { g: "si", ex: "vision" }, { g: "s", ex: "measure" }, { g: "g", ex: "genre" },
    ],
    contrastSymbol: "ʃ",
    contrastNote: "口型相同分清浊：vision 中段喉咙震，mission 不震。",
    accentNote: SAME,
    lesson: 4, art: { x: 46, y: 32, lips: "round", place: "齿龈后 · 摩擦" },
  },
  {
    symbol: "h", category: "辅音", group: "摩擦音", voicing: "清",
    keyword: "hat", keywordZh: "帽子",
    tip: "声门打开，气流从喉咙呵出，口型随后面的元音预先摆好。",
    memory: "像对着镜子哈气，声音在喉咙口。",
    graphemes: [{ g: "h", ex: "hat" }, { g: "wh", ex: "who" }],
    contrastSymbol: "f",
    contrastNote: "/h/ 在喉咙呵气、不咬唇；/f/ 咬下唇。别吞掉词首 h（hat ≠ at）。",
    accentNote: "英美基本一致；hour、honest、heir 的 h 不发音，整词记。",
    lesson: 4, art: { x: 80, y: 52, lips: "open", place: "声门 · 摩擦" },
  },
  // ---------- 鼻音 ----------
  {
    symbol: "m", category: "辅音", group: "鼻音", voicing: "浊",
    keyword: "map", keywordZh: "地图",
    tip: "双唇闭合，气流改道从鼻腔出，声带振动。",
    memory: "像吃到好吃的时哼的“嗯——”，唇闭鼻鸣。",
    graphemes: [
      { g: "m", ex: "map" }, { g: "mm", ex: "summer" }, { g: "mb", ex: "climb" },
    ],
    contrastSymbol: "n",
    contrastNote: "/m/ 双唇闭合，/n/ 舌尖抵齿龈：堵点一个在唇、一个在舌尖。",
    accentNote: SAME,
    lesson: 4, art: { x: 18, y: 44, lips: "closed", place: "双唇 · 鼻音" },
  },
  {
    symbol: "n", category: "辅音", group: "鼻音", voicing: "浊",
    keyword: "net", keywordZh: "网",
    tip: "舌尖抵上齿龈，气流从鼻腔出，声带振动。",
    memory: "舌尖顶住上颚哼鸣，鼻子发麻。",
    graphemes: [
      { g: "n", ex: "net" }, { g: "nn", ex: "dinner" },
      { g: "kn", ex: "know" }, { g: "gn", ex: "sign" },
    ],
    contrastSymbol: "ŋ",
    contrastNote: "/n/ 堵点在舌尖，/ŋ/ 堵点在舌后：sin 舌尖，sing 舌后。",
    accentNote: "英美基本一致；n 在 k/g 前变 /ŋ/（bank）。",
    lesson: 4, art: { x: 34, y: 34, lips: "neutral", place: "齿龈 · 鼻音" },
  },
  {
    symbol: "ŋ", category: "辅音", group: "鼻音", voicing: "浊",
    keyword: "sing", keywordZh: "唱歌",
    tip: "舌后部抵软腭，气流从鼻腔出，声带振动；不在词首出现。",
    memory: "像敲钟后的余鸣，堵点在喉咙后方。",
    graphemes: [{ g: "ng", ex: "sing" }, { g: "n", ex: "bank" }],
    contrastSymbol: "n",
    contrastNote: "别在词尾加 /ɡ/：sing 只有 /ŋ/，finger 才有 /ŋɡ/。",
    accentNote: SAME,
    lesson: 8, art: { x: 66, y: 34, lips: "neutral", place: "软腭 · 鼻音" },
  },
  // ---------- 近音 ----------
  {
    symbol: "l", category: "辅音", group: "近音", voicing: "浊",
    keyword: "leg", keywordZh: "腿",
    tip: "舌尖抵上齿龈，气流从舌头两侧流出，声带振动；词尾 l 舌后部同时抬起（暗 l）。",
    memory: "舌尖顶住，声音从两边漏出来。",
    graphemes: [{ g: "l", ex: "leg" }, { g: "ll", ex: "bell" }],
    contrastSymbol: "r",
    contrastNote: "/l/ 舌尖抵住齿龈，/r/ 舌尖上卷不接触：light 抵，right 卷。",
    accentNote: "美式词尾暗 l 更明显；英式词首 l 清亮、词尾偏暗。",
    lesson: 4, art: { x: 34, y: 34, lips: "neutral", place: "齿龈 · 边音" },
  },
  {
    symbol: "r", category: "辅音", group: "近音", voicing: "浊",
    keyword: "red", keywordZh: "红色",
    tip: "舌尖上卷但不碰上颚，嘴唇微圆，声带振动；英式词尾 r 多不发音。",
    memory: "舌尖悬空打卷，像含着一颗小糖。",
    graphemes: [{ g: "r", ex: "red" }, { g: "rr", ex: "rabbit" }, { g: "wr", ex: "write" }],
    contrastSymbol: "l",
    contrastNote: "别把 r 读成 l：舌尖不接触上颚是关键，right ≠ light。",
    accentNote: "美式所有位置卷舌（car /kɑːr/）；英式只在元音前发音，词尾不发（连读时除外）。",
    lesson: 7, art: { x: 44, y: 36, lips: "round", place: "齿龈后 · 近音" },
  },
  {
    symbol: "w", category: "辅音", group: "近音", voicing: "浊",
    keyword: "wet", keywordZh: "湿的",
    tip: "双唇收圆前突，快速滑向后面的元音，声带振动。",
    memory: "像吹口哨的起势，一圆就滑开。",
    graphemes: [
      { g: "w", ex: "wet" }, { g: "wh", ex: "what" },
      { g: "u", ex: "quick" }, { g: "o", ex: "one" },
    ],
    contrastSymbol: "v",
    contrastNote: "最易错：/w/ 双唇圆、不咬唇；/v/ 上齿咬下唇。west 圆唇，vest 咬唇。",
    accentNote: "英美基本一致；美式 wh 多读 /w/，who 例外读 /h/。",
    lesson: 4, art: { x: 18, y: 44, lips: "round", place: "双唇 · 近音" },
  },
  {
    symbol: "j", category: "辅音", group: "近音", voicing: "浊",
    keyword: "yes", keywordZh: "是的",
    tip: "舌面前部抬向硬腭，快速滑向元音，声带振动；它是辅音不是元音。",
    memory: "像汉语“衣”的起音，短而滑，一带而过。",
    graphemes: [
      { g: "y", ex: "yes" }, { g: "i", ex: "onion" },
      { g: "u", ex: "cube" }, { g: "ew", ex: "new" },
    ],
    contrastSymbol: "dʒ",
    contrastNote: "/j/ 平滑滑入无爆点，/dʒ/ 先堵后擦：yet 滑，jet 堵。",
    accentNote: "美式在 t/d/n 后常丢 /j/：tune、news；英式保留 /tjuːn/、/njuːz/。",
    lesson: 5, art: { x: 48, y: 30, lips: "spread", place: "硬腭 · 近音" },
  },
];

export const PHONEME_BY_SYMBOL: ReadonlyMap<string, PhonemeInfo> = new Map(
  PHONEMES.map((p) => [p.symbol, p]),
);

/** 数据里出现的弱读变体归一到 canonical：i→iː（happy 尾音）、u→uː、
 *  美式符号 oʊ/ɝː/ɚ/ɑ 等归回 RP 键，保证点任何字母块都能出卡。 */
const ALIASES: Record<string, string> = {
  i: "iː",
  u: "uː",
  oʊ: "əʊ",
  "ɝː": "ɜː",
  ɝ: "ɜː",
  ɚ: "ə",
  ɑ: "ɑː",
  ɔ: "ɔː",
  ɛ: "e",
  g: "ɡ",
};

export function canonicalPhoneme(symbol: string): string | null {
  if (PHONEME_BY_SYMBOL.has(symbol)) return symbol;
  const alias = ALIASES[symbol];
  return alias && PHONEME_BY_SYMBOL.has(alias) ? alias : null;
}

export function displaySymbol(info: PhonemeInfo, accent: "en-GB" | "en-US"): string {
  return accent === "en-US" && info.usSymbol ? info.usSymbol : info.symbol;
}

/** 统一触发：任何入口 dispatch 此事件，App 顶层渲染同一张详情卡，
 *  底层学习步/详情不卸载，关闭即回原处。also 为同一字母块的其余音素
 *  （qu=/kw/、x=/ks/），卡内可切换。 */
export function openPhonemeCard(
  symbol: string,
  also?: string[],
  accent?: "en-GB" | "en-US",
): void {
  const canonical = canonicalPhoneme(symbol);
  if (!canonical) return;
  const rest = (also ?? [])
    .map((s) => canonicalPhoneme(s))
    .filter((s): s is string => Boolean(s) && s !== canonical);
  try {
    window.dispatchEvent(
      new CustomEvent("open-phoneme", {
        detail: { symbol: canonical, also: [...new Set(rest)], accent },
      }),
    );
  } catch {
    // 无 window 环境静默
  }
}

/** 拼读专栏 13 条各自的相关音素（专栏 → 音素卡互链）。 */
export const LESSON_PHONEMES: Record<number, string[]> = {
  1: ["ʃ", "ɪ", "ə", "ŋ"],
  2: ["iː", "ɪ", "e", "æ", "ɑː", "ɒ", "ɔː", "ʊ", "uː", "ʌ", "ɜː", "ə"],
  3: ["eɪ", "aɪ", "ɔɪ", "aʊ", "əʊ", "ɪə", "eə", "ʊə"],
  4: ["p", "b", "t", "d", "k", "ɡ", "tʃ", "dʒ", "f", "v", "θ", "ð", "s", "z", "ʃ", "ʒ", "h", "m", "n", "ŋ", "l", "r", "w", "j"],
  5: ["æ", "e", "ɪ", "ɒ", "ʌ", "eɪ", "aɪ", "əʊ", "uː", "j"],
  6: ["iː", "uː", "ɔː", "eɪ", "aɪ", "aʊ", "əʊ"],
  7: ["ɑː", "ɔː", "ɜː", "ə", "r"],
  8: ["ʃ", "tʃ", "k", "ɡ", "s", "z", "ŋ", "f"],
  9: ["æ", "e", "ɪ", "ɒ", "ʌ", "ə", "l"],
  10: ["ə", "l", "n", "m", "ɪ"],
  11: ["ə", "ʌ", "ɪ"],
  12: ["t", "d", "s", "z", "ʃ", "ʒ", "tʃ", "dʒ"],
  13: ["ə", "θ", "ʃ", "ɒ"],
};

export const PHONEME_GROUPS: { group: string; hint: string }[] = [
  { group: "单元音", hint: "12 个 · 长短靠舌位与唇形，不只靠时长" },
  { group: "双元音", hint: "8 个 · 滑动的一个音核" },
  { group: "爆破音", hint: "堵住再放开 · 清浊 3 对" },
  { group: "破擦音", hint: "先堵后擦 · 清浊 1 对" },
  { group: "摩擦音", hint: "气流摩擦 · 清浊 4 对 + /h/" },
  { group: "鼻音", hint: "气流走鼻腔" },
  { group: "近音", hint: "滑入元音 · /l/ /r/ /w/ /j/" },
];
