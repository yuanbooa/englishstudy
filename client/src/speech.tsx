// 发音域（地基拆分自 shared.tsx）：主攻口音、拼读开关、TTS 与发音行组件。
import { Volume2 } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";

export type Accent = "en-GB" | "en-US";

export const ACCENT_META: { accent: Accent; short: string; label: string }[] = [
  { accent: "en-GB", short: "英", label: "英音" },
  { accent: "en-US", short: "美", label: "美音" },
];

/**
 * 主攻口音 (primary accent) — one global value, persisted in settings and
 * mirrored here so every card, example and collocation reads the same
 * accent without prop drilling. App syncs it from getHome; 「我的」 sets it
 * the moment the segmented control changes (before the save returns), so
 * highlighting flips instantly everywhere.
 */
let primaryAccent: Accent = "en-GB";
const accentListeners = new Set<() => void>();

export function setPrimaryAccent(next: string | null | undefined) {
  if (next !== "en-GB" && next !== "en-US") return;
  if (next === primaryAccent) return;
  primaryAccent = next;
  accentListeners.forEach((fn) => fn());
}

export function usePrimaryAccent(): Accent {
  return useSyncExternalStore(
    (onChange) => {
      accentListeners.add(onChange);
      return () => accentListeners.delete(onChange);
    },
    () => primaryAccent,
    () => primaryAccent,
  );
}

/**
 * 自然拼读拆分开关 — same pattern as the primary accent: persisted in
 * settings, mirrored here so every card flips together. App syncs it
 * from getHome; the card panel and 「我的」 set it optimistically.
 */
let phonicsEnabled = true;
const phonicsListeners = new Set<() => void>();

export function setPhonicsEnabled(next: boolean | null | undefined) {
  if (typeof next !== "boolean" || next === phonicsEnabled) return;
  phonicsEnabled = next;
  phonicsListeners.forEach((fn) => fn());
}

export function usePhonicsEnabled(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      phonicsListeners.add(onChange);
      return () => phonicsListeners.delete(onChange);
    },
    () => phonicsEnabled,
    () => phonicsEnabled,
  );
}

/**
 * 单词与句子分开处理（发音策略）：
 * - 单词/词块/音素：清晰引用式读法。美音已接入 Kokoro af_heart
 *   预生成音频包（WordAudioPack，用户下载存本机后离线优先播包内录音，
 *   本地存储不可用时在线播放，
 *   11,000 词含多音变体 + 1,100 词块）；未下载或包内无此词时
 *   回退自然/神经网络系统声音，语速约 0.88。英音维持系统选音。
 * - 例句/短文：自然语速约 0.97，读出连读弱读与语调，
 *   长句按意群（逗号/分号等）分段朗读保留停顿。
 * 句子与未下载音频包时的单词同为系统 speechSynthesis，选音排序
 * 与语速已分开，设置页明示实际声音与是否同一声音；无对应口音
 * 声音时明示降级，不默默用英音冒充美音（反之亦然）。
 */
export type SpeakKind = "word" | "sentence";
export const WORD_SPEAK_RATE = 0.88;
export const SENTENCE_SPEAK_RATE = 0.97;

/**
 * 单词音频包接口：注册一个 pack 即可替换单词/词块朗读，句子仍走
 * TTS。resolve 返回音频 URL（本地文件/Blob URL 均可），返回 null
 * 表示该词不在包内，自动回退系统 TTS。variant 为多音变体序号
 * （0 主读音，1 第二读法，如 read /riːd/ 与 /red/）。
 * 美音包实现见 client/src/word-audio-pack.ts（Kokoro af_heart
 * 预生成、下载存本机离线播放，存储不可用时在线播放）；英音包将来同构。
 */
export interface WordAudioPack {
  id: string;
  name: string;
  accent: Accent;
  resolve: (
    word: string,
    variant?: number,
  ) => Promise<string | null> | string | null;
}

let wordAudioPack: WordAudioPack | null = null;

export function registerWordAudioPack(pack: WordAudioPack | null) {
  wordAudioPack = pack;
  bumpVoiceVersion();
}

export function getWordAudioPack(): WordAudioPack | null {
  return wordAudioPack;
}

/** 订阅音频包注册变化（下载完成/删除），发音按钮实时刷新。 */
export function useWordAudioPack(): WordAudioPack | null {
  useSyncExternalStore(
    (onChange) => {
      voiceListeners.add(onChange);
      return () => voiceListeners.delete(onChange);
    },
    () => voiceVersion,
    () => voiceVersion,
  );
  return wordAudioPack;
}

/**
 * 第一层「音标/拼读组合音」静态母带接口（预留）。
 *
 * 目标形态：US+UK 两套标准录音小文件（opus/mp3、懒加载），覆盖
 * 44 音素与 tion /ʃən/、qu /kw/、ng /ŋ/、x /ks/ 等组合音，
 * 接入拼读字母块与 44 音素板。单音标绝不用普通 TTS 强行合成
 * （辅音拖尾、元音漂移），无母带时降级为例词慢读示范。
 *
 * 2026-12-21 来源评估：Wikimedia Commons 有 Peter Isotalo 等录制的
 * 通用 IPA 辅音/单元音（CC BY-SA 3.0，需署名、改编同协议），但无
 * US/UK 成对集、双元音与卷舌元音 ɝ/ɚ 及组合音缺失、录音者与语境
 * （部分为元音间 [aCa]）不一致；国际语音协会图表音频为
 * CC BY-NC-ND（不可商用、不可改编裁剪）；其余候选多为合成音或
 * 非商用许可。授权与质量均未达到「标准音母带」门槛，故本次只做
 * 接口 + 例词慢读降级，不内置低质合成冒充母带。将来拿到授权清晰、
 * 质量合格的录音包后，registerPhonemeAudioPack 注册即可替换，
 * resolve 以 IPA 符号为键（单音素或组合音如 "ʃən"），返回音频
 * URL，null 表示包内无此音、走降级。
 */
export interface PhonemeAudioPack {
  id: string;
  name: string;
  /** 母带口音；"both" 表示英美同音共用一套。 */
  accent: Accent | "both";
  /** 署名文本（如 CC BY-SA 录音者与许可），设置页展示。 */
  attribution?: string;
  resolve: (symbol: string) => Promise<string | null> | string | null;
}

let phonemeAudioPack: PhonemeAudioPack | null = null;

export function registerPhonemeAudioPack(pack: PhonemeAudioPack | null) {
  phonemeAudioPack = pack;
  bumpVoiceVersion();
}

export function getPhonemeAudioPack(): PhonemeAudioPack | null {
  return phonemeAudioPack;
}

export function usePhonemeAudioPack(): PhonemeAudioPack | null {
  useSyncExternalStore(
    (onChange) => {
      voiceListeners.add(onChange);
      return () => voiceListeners.delete(onChange);
    },
    () => voiceVersion,
    () => voiceVersion,
  );
  return phonemeAudioPack;
}

/**
 * 播放单个音素/组合音：有母带且包内有此音则播录音；否则执行
 * fallback（例词慢读），绝不用 TTS 合成单音标。
 */
export function speakPhoneme(
  symbol: string,
  accent: Accent,
  fallback: () => void,
) {
  const pack =
    phonemeAudioPack &&
    (phonemeAudioPack.accent === "both" || phonemeAudioPack.accent === accent)
      ? phonemeAudioPack
      : null;
  if (!pack) {
    fallback();
    return;
  }
  const token = ++speakToken;
  try {
    if (speechSupported()) window.speechSynthesis.cancel();
  } catch {
    // 忽略
  }
  stopPackAudio();
  void (async () => {
    try {
      const url = await pack.resolve(symbol);
      if (token !== speakToken) return;
      if (!url) {
        fallback();
        return;
      }
      const audio = new Audio(url);
      packAudio = audio;
      audio.onerror = () => {
        if (token === speakToken) fallback();
      };
      await audio.play();
    } catch {
      if (token === speakToken) fallback();
    }
  })();
}

// ---------- 声音枚举：voiceschanged 异步加载 ----------
// 首次 getVoices() 常为空（Chrome/Android WebView），必须等
// voiceschanged；朗读前 ensureVoices 短暂等待，超时也照常朗读，
// 绝不因等声音挂住队列或白屏。

let voicesCache: SpeechSynthesisVoice[] = [];
let voiceVersion = 0;
const voiceListeners = new Set<() => void>();

function bumpVoiceVersion() {
  voiceVersion += 1;
  voiceListeners.forEach((fn) => fn());
}

function refreshVoices() {
  try {
    if (!("speechSynthesis" in window)) return;
    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      voicesCache = voices;
      bumpVoiceVersion();
    }
  } catch {
    // 无声降级
  }
}

const voicesLoadDeadline = Date.now() + 800;

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  try {
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
    refreshVoices();
    // 声音列表迟迟不来（如无语音合成声音的设备）：到时刷新一次，
    // 界面从「加载中」转为明示未检测到声音，不无限等待。
    window.setTimeout(() => {
      if (voicesCache.length === 0) bumpVoiceVersion();
    }, 900);
  } catch {
    // 无声降级
  }
}

function ensureVoices(timeoutMs = 900): Promise<void> {
  if (voicesCache.length > 0 || !speechSupported()) return Promise.resolve();
  refreshVoices();
  if (voicesCache.length > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      voiceListeners.delete(onChange);
      resolve();
    }, timeoutMs);
    const onChange = () => {
      if (voicesCache.length > 0) {
        window.clearTimeout(timer);
        voiceListeners.delete(onChange);
        resolve();
      }
    };
    voiceListeners.add(onChange);
  });
}

// ---------- 选音排序：自然/神经网络声音优先 ----------

const NOVELTY_VOICES =
  /zarvox|bells|bad news|good news|boing|bubbles|cellos|organ|trinoids|whisper|wobble|albert|fred|junior|kathy|princess|ralph|deranged|hysterical/i;
const NATURAL_US_NAMES =
  /aria|jenny|guy|christopher|eric|ana|michelle|roger|steffan|ava|emma|brian|joanna|salli|matthew|ivy|justin|kendra|kimberly|joey/i;
const NATURAL_GB_NAMES = /sonia|ryan|libby|maisie|amy|brian|emma/i;
const APPLE_QUALITY_NAMES = /samantha|alex|daniel|serena|karen|moira|tessa|fiona|veena/i;

function normLang(lang: string): string {
  return lang.replace("_", "-").toLowerCase();
}

function voiceScore(
  voice: SpeechSynthesisVoice,
  lang: Accent,
  kind: SpeakKind,
): number {
  const voiceLang = normLang(voice.lang);
  if (!voiceLang.startsWith("en")) return Number.NEGATIVE_INFINITY;
  const target = normLang(lang);
  const exact = voiceLang === target || voiceLang.startsWith(`${target}-`);
  // 口音精确匹配压倒一切；无精确匹配时才降级到其他英语声音，
  // 且降级状态会通过 VoiceInfo 明示，不冒充目标口音。
  let score = exact ? 1000 : 0;
  const name = voice.name.toLowerCase();
  if (/natural|neural/.test(name)) score += kind === "word" ? 500 : 450;
  if (lang === "en-US" && name.includes("google us english")) score += 420;
  if (lang === "en-GB" && name.includes("google uk english")) score += 420;
  if (lang === "en-US" && NATURAL_US_NAMES.test(name)) score += 320;
  if (lang === "en-GB" && NATURAL_GB_NAMES.test(name)) score += 320;
  if (/premium|enhanced/.test(name)) score += 220;
  if (APPLE_QUALITY_NAMES.test(name)) score += 140;
  if (name.includes("google")) score += 80;
  if (name.includes("microsoft")) score += 60;
  if (NOVELTY_VOICES.test(name)) score -= 600;
  if (voice.default) score += 10;
  // 本地声音离线稳定：单词引用式朗读更看重可重复性。
  if (voice.localService) score += kind === "word" ? 25 : 10;
  return score;
}

export interface VoiceInfo {
  supported: boolean;
  /** 声音列表尚未加载完成（voiceschanged 未到）。 */
  loading: boolean;
  voiceName: string | null;
  voiceLang: string | null;
  /** 是否精确匹配目标口音（en-US / en-GB）。 */
  exact: boolean;
  /** 无精确口音声音、实际用其他英语声音朗读时为 true，界面须明示。 */
  degraded: boolean;
  rate: number;
  /** 单词朗读来源：系统 TTS 或已注册的单词音频包。 */
  source: "tts" | "audio-pack";
  packName: string | null;
}

function pickVoice(
  lang: Accent,
  kind: SpeakKind,
): SpeechSynthesisVoice | undefined {
  const voices =
    voicesCache.length > 0
      ? voicesCache
      : (() => {
          try {
            return window.speechSynthesis.getVoices();
          } catch {
            return [];
          }
        })();
  let best: SpeechSynthesisVoice | undefined;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const voice of voices) {
    const score = voiceScore(voice, lang, kind);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return best;
}

export function getVoiceInfo(lang: Accent, kind: SpeakKind): VoiceInfo {
  const rate = kind === "word" ? WORD_SPEAK_RATE : SENTENCE_SPEAK_RATE;
  const pack =
    kind === "word" && wordAudioPack?.accent === lang ? wordAudioPack : null;
  if (!speechSupported()) {
    return {
      supported: pack !== null,
      loading: false,
      voiceName: null,
      voiceLang: null,
      exact: pack !== null,
      degraded: pack === null,
      rate,
      source: pack ? "audio-pack" : "tts",
      packName: pack?.name ?? null,
    };
  }
  const voice = pickVoice(lang, kind);
  const target = normLang(lang);
  const voiceLang = voice ? normLang(voice.lang) : null;
  const exact =
    voiceLang !== null &&
    (voiceLang === target || voiceLang.startsWith(`${target}-`));
  return {
    supported: true,
    loading:
      voicesCache.length === 0 && !voice && Date.now() < voicesLoadDeadline,
    voiceName: voice?.name ?? null,
    voiceLang: voice?.lang ?? null,
    exact: exact || pack !== null,
    degraded: !exact && pack === null,
    rate,
    source: pack ? "audio-pack" : "tts",
    packName: pack?.name ?? null,
  };
}

/** 订阅声音列表变化（voiceschanged / 音频包注册），设置页实时刷新。 */
export function useVoiceInfo(lang: Accent, kind: SpeakKind): VoiceInfo {
  useSyncExternalStore(
    (onChange) => {
      voiceListeners.add(onChange);
      return () => voiceListeners.delete(onChange);
    },
    () => voiceVersion,
    () => voiceVersion,
  );
  return getVoiceInfo(lang, kind);
}

function pickChineseVoice(): SpeechSynthesisVoice | undefined {
  const voices =
    voicesCache.length > 0
      ? voicesCache
      : (() => {
          try {
            return window.speechSynthesis.getVoices();
          } catch {
            return [];
          }
          })();
  let best: SpeechSynthesisVoice | undefined;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const voice of voices) {
    const voiceLang = normLang(voice.lang);
    if (!voiceLang.startsWith("zh")) continue;
    let score = voiceLang === "zh-cn" ? 1000 : 0;
    const name = voice.name.toLowerCase();
    if (/natural|neural/.test(name)) score += 450;
    if (/xiaoxiao|yunyang|yunxi|xiaoyi|tingting|ting-ting|meijia|sinji/.test(name)) {
      score += 320;
    }
    if (name.includes("google")) score += 80;
    if (voice.localService) score += 10;
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return best;
}

// ---------- 朗读 ----------

let speakToken = 0;
let packAudio: HTMLAudioElement | null = null;

function stopPackAudio() {
  try {
    packAudio?.pause();
  } catch {
    // 忽略
  }
  packAudio = null;
}

function inferSpeakKind(text: string): SpeakKind {
  const trimmed = text.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  if (wordCount > 5) return "sentence";
  if (wordCount > 3 && /[.!?]["')\]]?$/.test(trimmed)) return "sentence";
  return "word";
}

/** 长句按意群分段：逗号/分号/冒号/破折号处切分，保留标点。 */
function senseGroups(text: string): string[] {
  if (text.length <= 70 && !/[,;:]/.test(text)) return [text];
  const parts = text
    .split(/(?<=[,;:—–])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 1 ? parts : [text];
}

function speakUtterances(
  texts: string[],
  lang: Accent,
  rate: number,
  kind: SpeakKind,
  token: number,
) {
  const voice = pickVoice(lang, kind);
  for (const text of texts) {
    if (token !== speakToken) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = rate;
    if (voice) utter.voice = voice;
    window.speechSynthesis.speak(utter);
  }
}

/**
 * 播包内音频：包内录音只有一份（美音词 0.92 引用式 / 词块 0.95），
 * 界面慢速档用 playbackRate 保音高变速，不假装有第二份慢速录音。
 * rate 以 WORD_SPEAK_RATE 为 1.0 基准换算（默认档原速播放）。
 * 返回 false 表示包内无此条目或播放未能启动，调用方回退 TTS；
 * onEnded 在播完（或启动后出错）时回调，供序列播放推进。
 */
async function tryPlayPackAudio(
  text: string,
  lang: Accent,
  rate: number,
  variant: number,
  token: number,
  onEnded?: () => void,
): Promise<boolean> {
  const pack = wordAudioPack?.accent === lang ? wordAudioPack : null;
  if (!pack) return false;
  try {
    const url = await pack.resolve(text.trim(), variant);
    if (token !== speakToken) return true;
    if (!url) return false;
    const audio = new Audio(url);
    packAudio = audio;
    audio.playbackRate = Math.min(1.3, Math.max(0.5, rate / WORD_SPEAK_RATE));
    try {
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch =
        true;
    } catch {
      // 旧 WebView 不支持保音高标记，变速仍可播
    }
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      onEnded?.();
    };
    audio.onended = finish;
    audio.onerror = finish;
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

function speakTts(
  text: string,
  lang: Accent,
  rate: number,
  kind: SpeakKind,
) {
  // 部分 WebView 的 speechSynthesis 存在但调用会抛错；朗读失败绝不能
  // 拖垮页面（自动朗读在 effect 里触发，抛错会整页白屏）。
  try {
    if (!speechSupported() || !text.trim()) return;
    const token = ++speakToken;
    stopPackAudio();
    window.speechSynthesis.cancel();
    void ensureVoices().then(() => {
      try {
        if (token !== speakToken) return;
        const texts = kind === "sentence" ? senseGroups(text) : [text];
        speakUtterances(texts, lang, rate, kind, token);
      } catch {
        // 无声降级
      }
    });
  } catch {
    // 无声降级
  }
}

/**
 * 通用朗读。kind 缺省按文本推断（短语=单词引用式、长句=句子自然式）；
 * rate 缺省按 kind 取 WORD_SPEAK_RATE / SENTENCE_SPEAK_RATE，
 * 调用方显式传 rate 时尊重其教学意图（如 0.62 慢速复听、0.68 逐音节）。
 * 单词类且已注册匹配口音的音频包时优先播包（自动朗读、标题发音、
 * 听力题面都走这里），包内无此条目自动回退系统 TTS；句子恒走 TTS。
 */
export function speak(
  text: string,
  lang: Accent = primaryAccent,
  rate?: number,
  kind?: SpeakKind,
) {
  if (!text.trim()) return;
  const resolvedKind = kind ?? inferSpeakKind(text);
  const resolvedRate =
    rate ?? (resolvedKind === "word" ? WORD_SPEAK_RATE : SENTENCE_SPEAK_RATE);
  if (resolvedKind === "word" && wordAudioPack?.accent === lang) {
    speakWord(text, lang, resolvedRate);
    return;
  }
  speakTts(text, lang, resolvedRate, resolvedKind);
}

/**
 * 单词/词块朗读：引用式慢读。已注册单词音频包且口音匹配时优先播
 * 包内音频（variant 选多音变体，0 为主读音），包内无此词或播放
 * 失败自动回退系统 TTS。
 */
export function speakWord(
  text: string,
  lang: Accent = primaryAccent,
  rate: number = WORD_SPEAK_RATE,
  variant = 0,
) {
  const pack = wordAudioPack?.accent === lang ? wordAudioPack : null;
  if (!pack) {
    speakTts(text, lang, rate, "word");
    return;
  }
  const token = ++speakToken;
  try {
    if (speechSupported()) window.speechSynthesis.cancel();
  } catch {
    // 忽略
  }
  stopPackAudio();
  void (async () => {
    const played = await tryPlayPackAudio(text, lang, rate, variant, token);
    if (!played && token === speakToken) {
      speakTts(text, lang, rate, "word");
    }
  })();
}

/** 例句/短文朗读：自然语速、意群停顿。 */
export function speakSentence(
  text: string,
  lang: Accent = primaryAccent,
  rate: number = SENTENCE_SPEAK_RATE,
) {
  speak(text, lang, rate, "sentence");
}

/**
 * Speak a sequence back-to-back （逐音节拼读 → 整词）, calling onStart as
 * each part begins so the UI can highlight in sync. A later speak() or
 * speakQueue() cancels the rest of the sequence. 单词类整词段优先播
 * 音频包（音节片段不在包内，自动回退 TTS 逐段读）。
 */
export function speakQueue(
  parts: { text: string; rate?: number; onStart?: () => void }[],
  lang: Accent = primaryAccent,
  onDone?: () => void,
  kind: SpeakKind = "word",
) {
  if (parts.length === 0) {
    onDone?.();
    return;
  }
  const token = ++speakToken;
  stopPackAudio();
  try {
    if (speechSupported()) window.speechSynthesis.cancel();
  } catch {
    // 忽略
  }
  void (async () => {
    await ensureVoices();
    for (const part of parts) {
      if (token !== speakToken) return;
      const rate = part.rate ?? (kind === "word" ? 0.8 : SENTENCE_SPEAK_RATE);
      part.onStart?.();
      let played = false;
      if (kind === "word" && wordAudioPack?.accent === lang) {
        played = await new Promise<boolean>((resolve) => {
          let settled = false;
          const done = (value: boolean) => {
            if (settled) return;
            settled = true;
            resolve(value);
          };
          void tryPlayPackAudio(part.text, lang, rate, 0, token, () =>
            done(true),
          ).then((started) => {
            if (!started) done(false);
          });
          // 包音频播完回调丢失时不挂住队列
          window.setTimeout(() => done(true), 6000);
        });
      }
      if (played || token !== speakToken) continue;
      if (!speechSupported()) continue;
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        try {
          const utter = new SpeechSynthesisUtterance(part.text);
          utter.lang = lang;
          utter.rate = rate;
          const voice = pickVoice(lang, kind);
          if (voice) utter.voice = voice;
          utter.onend = done;
          utter.onerror = done;
          window.speechSynthesis.speak(utter);
          window.setTimeout(done, 8000);
        } catch {
          done();
        }
      });
    }
    if (token === speakToken) onDone?.();
  })();
}

export function speechSupported(): boolean {
  try {
    return "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  } catch {
    return false;
  }
}

export interface SpeechPart {
  text: string;
  /** BCP-47 lang; English uses the primary accent when omitted. */
  lang?: string;
  rate?: number;
  /** 单词引用式 / 句子自然式；缺省按文本推断，决定选音与默认语速。 */
  kind?: SpeakKind;
  /** Silence after this part before the next one starts. */
  pauseAfterMs?: number;
  /** UI label for the part now playing （单词/释义/例句…）. */
  label?: string;
}

/**
 * Sequential speech player for 随身听/听写： plays parts one by one with
 * pauses, reporting each part as it starts. Returns a cancel function.
 * Every failure path still advances the queue — no TTS, a throwing
 * WebView, or an utterance whose onend never fires (a known Chrome
 * bug) falls back to a timed silent walk-through, so the caller's
 * state machine can never wedge and the page can never white-screen.
 */
export function speakSequence(
  parts: SpeechPart[],
  opts: {
    onPart?: (index: number, part: SpeechPart) => void;
    onDone?: () => void;
  } = {},
): () => void {
  let cancelled = false;
  let timer: number | null = null;
  const clearTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };
  const token = ++speakToken;
  const cancel = () => {
    cancelled = true;
    clearTimer();
    stopSpeaking();
  };
  const queue = parts.filter((p) => p.text.trim());
  if (queue.length === 0) {
    timer = window.setTimeout(() => {
      if (!cancelled) opts.onDone?.();
    }, 60);
    return cancel;
  }
  const partKind = (part: SpeechPart): SpeakKind =>
    part.kind ?? inferSpeakKind(part.text);
  const partRate = (part: SpeechPart): number =>
    part.rate ??
    (partKind(part) === "word" ? WORD_SPEAK_RATE : SENTENCE_SPEAK_RATE);
  const estimateMs = (part: SpeechPart) => {
    const rate = partRate(part);
    const perChar = part.lang?.startsWith("zh") ? 260 : 95;
    return Math.min(20000, Math.max(700, (part.text.length * perChar) / rate + 500));
  };
  const playFrom = (index: number) => {
    if (cancelled || token !== speakToken) return;
    if (index >= queue.length) {
      opts.onDone?.();
      return;
    }
    const part = queue[index] as SpeechPart;
    opts.onPart?.(index, part);
    const advance = () => {
      if (cancelled) return;
      clearTimer();
      const pause = part.pauseAfterMs ?? 350;
      timer = window.setTimeout(() => playFrom(index + 1), pause);
    };
    const partLang = part.lang ?? primaryAccent;
    if (
      partKind(part) === "word" &&
      (partLang === "en-US" || partLang === "en-GB") &&
      wordAudioPack?.accent === partLang
    ) {
      // 单词段优先播音频包；包内无此词再走下面 TTS，播完推进。
      let settled = false;
      const settle = () => {
        if (settled || cancelled) return;
        settled = true;
        advance();
      };
      timer = window.setTimeout(settle, estimateMs(part) + 3500);
      void tryPlayPackAudio(
        part.text,
        partLang,
        partRate(part),
        0,
        token,
        settle,
      ).then((played) => {
        if (!played && !settled && !cancelled && token === speakToken) {
          settled = true;
          clearTimer();
          playTtsPart(index, part, advance);
        }
      });
      return;
    }
    if (!speechSupported()) {
      // 静默走位：按估算时长推进，界面明示无语音合成。
      timer = window.setTimeout(advance, Math.min(estimateMs(part), 2600));
      return;
    }
    playTtsPart(index, part, advance);
  };
  const playTtsPart = (
    index: number,
    part: SpeechPart,
    advance: () => void,
  ) => {
    void index;
    try {
      const lang = part.lang ?? primaryAccent;
      const utter = new SpeechSynthesisUtterance(part.text);
      utter.lang = lang;
      utter.rate = partRate(part);
      const voice = lang.startsWith("zh")
        ? pickChineseVoice()
        : pickVoice(lang as Accent, partKind(part));
      if (voice) utter.voice = voice;
      let settled = false;
      const settle = () => {
        if (settled || cancelled) return;
        settled = true;
        advance();
      };
      utter.onend = settle;
      utter.onerror = settle;
      window.speechSynthesis.speak(utter);
      // Safety net: onend sometimes never fires; don't hang the queue.
      timer = window.setTimeout(() => {
        if (settled || cancelled) return;
        settled = true;
        try {
          window.speechSynthesis.cancel();
        } catch {
          // 忽略
        }
        advance();
      }, estimateMs(part) + 3500);
    } catch {
      timer = window.setTimeout(advance, Math.min(estimateMs(part), 2600));
    }
  };
  try {
    if (speechSupported()) window.speechSynthesis.cancel();
  } catch {
    // 忽略，playFrom 的守卫会兜底
  }
  stopPackAudio();
  void ensureVoices().then(() => playFrom(0));
  return cancel;
}

export function stopSpeaking() {
  speakToken += 1;
  stopPackAudio();
  try {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch {
    // 忽略
  }
}

/**
 * One accent side of the pronunciation row: 「英 /ˈælfəbet/ [🔊 英]」.
 * The primary （主攻） side is a tinted blue pill with heavier text; the
 * other side stays a quiet gray pill for comparison listening.
 */
function AccentSide({
  text,
  accent,
  ipa,
  primary,
  showIpa = true,
}: {
  text: string;
  accent: Accent;
  ipa?: string;
  primary: boolean;
  showIpa?: boolean;
}) {
  const meta = ACCENT_META.find((m) => m.accent === accent) ?? ACCENT_META[0]!;
  const pack = useWordAudioPack();
  const canSpeak =
    "speechSynthesis" in window || pack?.accent === accent;
  const voiceInfo = useVoiceInfo(accent, "word");
  // 无该口音声音时明示降级，不默默用另一口音冒充（有音频包时不降级）。
  const degradedNote =
    canSpeak && !voiceInfo.loading && voiceInfo.degraded
      ? `（设备无${meta.label}声音，实际为${voiceInfo.voiceName ?? "系统默认声音"}）`
      : "";
  // 多音变体（美音包每种读法各一份录音）：逐变体给发音按钮，
  // 主读音在前；英音无包、TTS 无法区分变体，保持单按钮。
  const variants =
    accent === "en-US" && ipa
      ? ipa.split(";").map((v) => v.trim()).filter(Boolean)
      : [];
  const pillClass = `inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-sm ${
    primary
      ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
      : "bg-[var(--fill)] font-medium text-[var(--dim)]"
  }`;
  if (variants.length > 1) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={`text-[15px] leading-snug ${
            primary
              ? "font-semibold text-[var(--text)]"
              : "font-medium text-[var(--dim)]"
          }`}
        >
          {meta.short}
        </span>
        {variants.map((variantIpa, variant) => (
          <span key={variantIpa} className="inline-flex items-center gap-1.5">
            {showIpa && (
              <span className="ipa text-[15px] font-normal">{variantIpa}</span>
            )}
            {canSpeak && (
              <button
                type="button"
                aria-label={`${meta.label}发音 ${text} 读法${variant + 1} ${variantIpa}${primary ? "（主攻口音）" : ""}${degradedNote}`}
                title={degradedNote || undefined}
                onClick={() =>
                  speakWord(text, accent, WORD_SPEAK_RATE, variant)
                }
                className={pillClass}
              >
                <Volume2 size={15} strokeWidth={2.2} /> {meta.short}
                {variant + 1}
              </button>
            )}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={`text-[15px] leading-snug ${
          primary
            ? "font-semibold text-[var(--text)]"
            : "font-medium text-[var(--dim)]"
        }`}
      >
        {meta.short}
        {showIpa && ipa ? (
          <span className="ipa ml-1.5 font-normal">{ipa}</span>
        ) : null}
      </span>
      {canSpeak && (
        <button
          type="button"
          aria-label={`${meta.label}发音 ${text}${primary ? "（主攻口音）" : ""}${degradedNote}`}
          title={degradedNote || undefined}
          onClick={() => speakWord(text, accent)}
          className={pillClass}
        >
          <Volume2 size={15} strokeWidth={2.2} /> {meta.short}
        </button>
      )}
    </span>
  );
}

/**
 * Dual-accent pronunciation row under the headword, per the reference:
 * 「英 /ipa/ [🔊 英]　美 /ipa/ [🔊 美]」 with the primary side highlighted.
 * Both IPAs show even when identical (the two accents still sound
 * different); when the dataset has only one IPA, that one shows once with
 * both speak buttons. Wraps to two lines on narrow screens instead of
 * truncating. `trailing` (e.g. the CEFR badge) sits at the row's end.
 */
export function PronunciationRow({
  text,
  ipaUk,
  ipaUs,
  trailing,
}: {
  text: string;
  ipaUk?: string;
  ipaUs?: string;
  trailing?: ReactNode;
}) {
  const primary = usePrimaryAccent();
  const uk = ipaUk?.trim() ?? "";
  const us = ipaUs?.trim() ?? "";
  const singleIpa = !uk || !us ? uk || us : "";
  if (!uk && !us) {
    // No source IPA （句型：搭配/语法均无源音标）: never invent one — just the two
    // speak pills, primary accent highlighted.
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <SpeakButtons text={text} />
        {trailing && <span className="ml-auto shrink-0">{trailing}</span>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {singleIpa ? (
        <>
          <span className="ipa text-[15px] text-[var(--dim)]">{singleIpa}</span>
          <AccentSide
            text={text}
            accent="en-GB"
            primary={primary === "en-GB"}
            showIpa={false}
          />
          <AccentSide
            text={text}
            accent="en-US"
            primary={primary === "en-US"}
            showIpa={false}
          />
        </>
      ) : (
        <>
          <AccentSide
            text={text}
            accent="en-GB"
            ipa={uk}
            primary={primary === "en-GB"}
          />
          <AccentSide
            text={text}
            accent="en-US"
            ipa={us}
            primary={primary === "en-US"}
          />
        </>
      )}
      {trailing && <span className="ml-auto shrink-0">{trailing}</span>}
    </div>
  );
}

/** Dual speak pills without IPA (primary highlighted), for compact spots. */
export function SpeakButtons({ text, small }: { text: string; small?: boolean }) {
  const primary = usePrimaryAccent();
  const pack = useWordAudioPack();
  if (!("speechSynthesis" in window) && !pack) return null;
  return (
    <span className="inline-flex gap-1.5">
      {ACCENT_META.map(({ accent, short, label }) => (
        <button
          key={accent}
          type="button"
          aria-label={`${label}发音 ${text}${primary === accent ? "（主攻口音）" : ""}`}
          onClick={() => speakWord(text, accent)}
          className={`inline-flex min-h-11 items-center gap-1 rounded-full py-1 ${
            small ? "px-3 text-[13px]" : "px-3.5 text-sm"
          } ${
            primary === accent
              ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
              : "bg-[var(--fill)] font-medium text-[var(--dim)]"
          }`}
        >
          <Volume2 size={small ? 13 : 15} strokeWidth={2.2} /> {short}
        </button>
      ))}
    </span>
  );
}

/** Single pill pronunciation button in the primary accent. */
export function SpeakButton({ text }: { text: string }) {
  const primary = usePrimaryAccent();
  const pack = useWordAudioPack();
  if (!("speechSynthesis" in window) && pack?.accent !== primary) return null;
  const label = primary === "en-GB" ? "英音" : "美音";
  return (
    <button
      type="button"
      aria-label={`${label}发音 ${text}（主攻口音）`}
      onClick={() => speakWord(text, primary)}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
    >
      <Volume2 size={16} strokeWidth={2.2} /> 发音
    </button>
  );
}

