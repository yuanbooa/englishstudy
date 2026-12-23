// 美音单词/词块音频包（Kokoro-82M af_heart 预生成，Opus 24kbps）。
//
// 形态：构建时生成的分片文件（client/src/assets/audio-us/shard-*.bin，
// 每条音频是完整的 Ogg Opus 文件、按 manifest 偏移拼接）+ manifest.bin
// （JSON：条目 id/文本键/ipa/音素/分片/偏移/长度/时长/哈希，分片全量
// SHA-256，包版本）。分片与 manifest 只以 URL 字符串进 JS bundle，
// 首屏与学习流程不被约 40MB 资源阻塞。
//
// 存储与降级（word-audio-storage.ts 探测）：嵌入式 WebView/iframe
// 沙箱可能拒绝 IndexedDB 与 Cache Storage，按
// IndexedDB → Cache Storage → 无持久化在线播放 三级降级：
// - 持久层可用：用户在声音面板主动下载分片存本机，离线优先播包；
// - 无持久化：按钮改为「启用音频包（在线播放）」，只做连通性校验
//   （拉 manifest），播放时按偏移 Range 拉取对应音频段（服务器不
//   支持 Range 时整片拉取后切片），重复播放走浏览器 HTTP 缓存与
//   内存切片缓存；界面如实标注在线播放，不假装已离线下载。
// 未启用/未下载、已删除/停用、包内无此词或播放失败时自动降级
// 浏览器选音 TTS 并在设置页明示。英音包将来同构扩展。
//
// 慢速：包内只有一份 0.92 引用式录音（词块 0.95）；界面慢速档用
// playbackRate 保音高变速（speech.tsx），不假装有第二份慢速音频。

import { useSyncExternalStore } from "react";
import { registerWordAudioPack, type WordAudioPack } from "./speech";
import {
  WORD_AUDIO_MANIFEST_URL,
  WORD_AUDIO_SHARD_URLS,
} from "./word-audio-assets";
import {
  openPackStore,
  PackUserError,
  userFacingPackMessage,
  type PackStorageMode,
  type PackStore,
} from "./word-audio-storage";

export type { PackStorageMode };

export const WORD_AUDIO_PACK_ID = "kokoro-af-heart-us-v1";
// v2（2026-12-22）：fp16 官方权重重生成。v1 为自制 QDQ int8 量化
// 生成、回转写质检不合格已废弃；已下载 v1 的设备识别为待更新，
// 旧分片不再播放，重新下载 v2 后自动清除旧版占用。
export const WORD_AUDIO_PACK_VERSION = 2;
export const WORD_AUDIO_PACK_NAME = "Kokoro af_heart 美音音频包";

/** manifest 条目元组布局，与 scripts/generate-word-audio.py 一致。 */
type ManifestEntry = [
  key: string,
  kind: "word" | "chunk",
  id: number | string,
  variant: number,
  shard: number,
  offset: number,
  length: number,
  durationMs: number,
  ipa: string,
  phonemes: string,
  source: string,
  sha256Prefix: string,
];

interface PackManifest {
  id: string;
  version: number;
  name: string;
  accent: string;
  voice: string;
  model: string;
  wordSpeed: number;
  chunkSpeed: number;
  format: string;
  bitrateKbps: number;
  totalBytes: number;
  counts: { words: number; variants: number; chunks: number; entries: number };
  shards: { file: string; bytes: number; sha256: string }[];
  entries: ManifestEntry[];
}

export type WordAudioPackStatus =
  | "checking"
  | "not-downloaded"
  | "downloading"
  | "ready"
  | "error"
  | "unsupported";

export interface WordAudioPackState {
  status: WordAudioPackStatus;
  /** 存储模式（探测完成前为 null）：indexeddb/cache 可离线，online 在线播放。 */
  storageMode: PackStorageMode | null;
  /** 下载进度（字节）；非 downloading 或在线启用时为 null。 */
  progress: { doneBytes: number; totalBytes: number } | null;
  /** 已就绪/待下载包的占用与条目数（manifest 已知时）。 */
  totalBytes: number | null;
  counts: PackManifest["counts"] | null;
  model: string | null;
  /** 中文错误文案（绝不含浏览器原始英文报错）。 */
  error: string | null;
  /** 降级提示（如本地写入失败改在线播放），就绪状态下展示。 */
  notice: string | null;
  /** 本机存有旧版包（已停用）：界面提示重新下载新版。 */
  updateAvailable: boolean;
}

let state: WordAudioPackState = {
  status: "checking",
  storageMode: null,
  progress: null,
  totalBytes: null,
  counts: null,
  model: null,
  error: null,
  notice: null,
  updateAvailable: false,
};
const listeners = new Set<() => void>();
let stateVersion = 0;

function setState(patch: Partial<WordAudioPackState>) {
  state = { ...state, ...patch };
  stateVersion += 1;
  listeners.forEach((fn) => fn());
}

export function useWordAudioPackState(): WordAudioPackState {
  useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => stateVersion,
    () => stateVersion,
  );
  return state;
}

/** 设备能否播 Ogg Opus（iOS 旧版 WebView 可能不支持，须明示降级）。 */
export function opusSupported(): boolean {
  try {
    const audio = document.createElement("audio");
    return audio.canPlayType('audio/ogg; codecs="opus"') !== "";
  } catch {
    return false;
  }
}

const manifestKey = `manifest:${WORD_AUDIO_PACK_ID}:v${WORD_AUDIO_PACK_VERSION}`;
const shardKey = (index: number) =>
  `shard:${WORD_AUDIO_PACK_ID}:v${WORD_AUDIO_PACK_VERSION}:${index}`;

// ---------- 存储层（探测结果缓存；下载/启用时重新探测） ----------

let store: PackStore | null = null;

async function ensureStore(reprobe = false): Promise<PackStore> {
  if (!store || reprobe) {
    store = await openPackStore();
    setState({ storageMode: store.mode });
  }
  return store;
}

/** 清除非当前版本的旧包键（manifest + 分片），释放旧版占用。 */
async function clearStalePackKeys(active: PackStore): Promise<void> {
  const keys = await active.keys().catch(() => [] as string[]);
  const current = `:v${WORD_AUDIO_PACK_VERSION}`;
  for (const key of keys) {
    if (
      (key.startsWith(`manifest:${WORD_AUDIO_PACK_ID}:`) ||
        key.startsWith(`shard:${WORD_AUDIO_PACK_ID}:`)) &&
      !key.includes(`${current}:`) &&
      !key.endsWith(current)
    ) {
      await active.delete(key).catch(() => undefined);
    }
  }
}

async function readStoredManifest(
  active: PackStore,
): Promise<PackManifest | null> {
  try {
    const raw = await active.get(manifestKey);
    if (!raw) return null;
    // Cache Storage 存 JSON Blob；旧版 IndexedDB 存的是对象本身。
    const parsed =
      raw instanceof Blob
        ? (JSON.parse(await raw.text()) as PackManifest)
        : (raw as PackManifest);
    return parsed && Array.isArray(parsed.entries) ? parsed : null;
  } catch {
    return null;
  }
}

// ---------- 注册与解析 ----------

let entryByKey = new Map<string, ManifestEntry[]>();
const shardCache = new Map<number, ArrayBuffer>();
const SHARD_CACHE_LIMIT = 3;
const sliceCache = new Map<string, ArrayBuffer>();
const SLICE_CACHE_LIMIT = 64;

export function normalizePackKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\.\.\.|…/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .!?]+|[ .!?]+$/g, "");
}

function rememberShard(index: number, buffer: ArrayBuffer) {
  shardCache.delete(index);
  shardCache.set(index, buffer);
  while (shardCache.size > SHARD_CACHE_LIMIT) {
    const oldest = shardCache.keys().next().value;
    if (oldest === undefined) break;
    shardCache.delete(oldest);
  }
}

function rememberSlice(key: string, slice: ArrayBuffer) {
  sliceCache.delete(key);
  sliceCache.set(key, slice);
  while (sliceCache.size > SLICE_CACHE_LIMIT) {
    const oldest = sliceCache.keys().next().value;
    if (oldest === undefined) break;
    sliceCache.delete(oldest);
  }
}

function sliceShard(
  buffer: ArrayBuffer,
  entry: ManifestEntry,
): ArrayBuffer | null {
  const slice = buffer.slice(entry[5], entry[5] + entry[6]);
  return slice.byteLength === entry[6] ? slice : null;
}

/**
 * 在线拉取一条音频：优先 Range 只拉对应音频段（约数 KB，重复播放
 * 走浏览器 HTTP 缓存）；服务器忽略 Range 返回整片时切片并缓存整片
 * 到内存，后续同片单词不再联网。任何失败返回 null，调用方回退 TTS。
 */
async function fetchEntrySlice(
  entry: ManifestEntry,
): Promise<ArrayBuffer | null> {
  const url = WORD_AUDIO_SHARD_URLS[entry[4]];
  if (!url) return null;
  try {
    const res = await fetch(url, {
      headers: { Range: `bytes=${entry[5]}-${entry[5] + entry[6] - 1}` },
    });
    if (res.status === 206) {
      const buffer = await res.arrayBuffer();
      return buffer.byteLength === entry[6] ? buffer : null;
    }
    if (res.ok) {
      const buffer = await res.arrayBuffer();
      rememberShard(entry[4], buffer);
      return sliceShard(buffer, entry);
    }
    // Range 不被接受等情况：退回整片拉取再切片。
    const whole = await fetch(url);
    if (!whole.ok) return null;
    const buffer = await whole.arrayBuffer();
    rememberShard(entry[4], buffer);
    return sliceShard(buffer, entry);
  } catch {
    return null;
  }
}

async function loadEntrySlice(
  entry: ManifestEntry,
): Promise<ArrayBuffer | null> {
  const sliceKey = `${entry[4]}:${entry[5]}`;
  const cachedSlice = sliceCache.get(sliceKey);
  if (cachedSlice) {
    rememberSlice(sliceKey, cachedSlice);
    return cachedSlice;
  }
  let slice: ArrayBuffer | null = null;
  const cachedShard = shardCache.get(entry[4]);
  if (cachedShard) {
    rememberShard(entry[4], cachedShard);
    slice = sliceShard(cachedShard, entry);
  }
  if (!slice && store?.persistent) {
    try {
      const blob = await store.get(shardKey(entry[4]));
      if (blob instanceof Blob) {
        const buffer = await blob.arrayBuffer();
        rememberShard(entry[4], buffer);
        slice = sliceShard(buffer, entry);
      }
    } catch {
      // 本机读取失败（存储被清/环境变化）：走在线拉取，不崩播放。
      slice = null;
    }
  }
  if (!slice) slice = await fetchEntrySlice(entry);
  if (slice) rememberSlice(sliceKey, slice);
  return slice;
}

async function resolveEntry(
  text: string,
  variant = 0,
): Promise<string | null> {
  try {
    const entries = entryByKey.get(normalizePackKey(text));
    if (!entries || entries.length === 0) return null;
    const entry =
      entries.find((e) => e[3] === variant) ??
      entries.find((e) => e[3] === 0) ??
      entries[0];
    if (!entry) return null;
    const slice = await loadEntrySlice(entry);
    if (!slice) return null;
    const url = URL.createObjectURL(
      new Blob([slice], { type: "audio/ogg; codecs=opus" }),
    );
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return url;
  } catch {
    return null;
  }
}

function activatePack(loaded: PackManifest, notice: string | null = null) {
  entryByKey = new Map();
  for (const entry of loaded.entries) {
    const list = entryByKey.get(entry[0]);
    if (list) list.push(entry);
    else entryByKey.set(entry[0], [entry]);
  }
  const pack: WordAudioPack = {
    id: loaded.id,
    name: loaded.name,
    accent: "en-US",
    resolve: resolveEntry,
  };
  registerWordAudioPack(pack);
  setState({
    status: "ready",
    progress: null,
    totalBytes: loaded.totalBytes,
    counts: loaded.counts,
    model: loaded.model,
    error: null,
    notice,
  });
}

function deactivatePack() {
  entryByKey = new Map();
  shardCache.clear();
  sliceCache.clear();
  registerWordAudioPack(null);
}

// ---------- 生命周期：启动检查 / 下载或启用 / 删除或停用 ----------

let initStarted = false;

/**
 * 启动时探测存储能力（IndexedDB → Cache Storage → 在线模式）：
 * 持久层已有完整当前版包则直接注册离线可用；无持久化环境保持
 * 未启用状态，由用户在声音面板点「启用音频包（在线播放）」。
 * 启动不联网拉音频，单词在启用前走系统 TTS。
 */
export function initWordAudioPack(): void {
  if (initStarted) return;
  initStarted = true;
  void (async () => {
    if (!opusSupported()) {
      setState({ status: "unsupported" });
      return;
    }
    try {
      const active = await ensureStore();
      if (!active.persistent) {
        setState({ status: "not-downloaded", updateAvailable: false });
        return;
      }
      const stored = await readStoredManifest(active);
      if (!stored || stored.version !== WORD_AUDIO_PACK_VERSION) {
        // 本机有旧版包：停用旧音频并提示更新，不默默继续播旧版。
        const keys = await active.keys().catch(() => [] as string[]);
        const hasOldPack = keys.some(
          (key) =>
            key.startsWith(`manifest:${WORD_AUDIO_PACK_ID}:`) &&
            key !== manifestKey,
        );
        setState({ status: "not-downloaded", updateAvailable: hasOldPack });
        return;
      }
      const keys = new Set(await active.keys().catch(() => [] as string[]));
      const complete = stored.shards.every((_, i) => keys.has(shardKey(i)));
      if (!complete) {
        setState({
          status: "not-downloaded",
          totalBytes: stored.totalBytes,
          counts: stored.counts,
          model: stored.model,
        });
        return;
      }
      activatePack(stored);
    } catch {
      // 探测/读取任何异常都不崩启动：按在线模式未启用处理，
      // 用户仍可在声音面板启用在线播放，单词先走系统 TTS。
      store = await openPackStore({ indexedDB: null, caches: null });
      setState({
        status: "not-downloaded",
        storageMode: "online",
        updateAvailable: false,
      });
    }
  })();
}

async function fetchManifest(): Promise<PackManifest> {
  let res: Response;
  try {
    res = await fetch(WORD_AUDIO_MANIFEST_URL);
  } catch {
    throw new PackUserError("音频包清单获取失败，请检查网络后重试");
  }
  if (!res.ok) {
    throw new PackUserError(
      `音频包清单获取失败（服务器返回 ${res.status}），请稍后重试`,
    );
  }
  let loaded: PackManifest;
  try {
    loaded = (await res.json()) as PackManifest;
  } catch {
    throw new PackUserError("音频包清单损坏，请刷新应用后重试");
  }
  if (
    loaded.id !== WORD_AUDIO_PACK_ID ||
    loaded.version !== WORD_AUDIO_PACK_VERSION
  ) {
    throw new PackUserError("音频包版本与应用不一致，请刷新应用后重试");
  }
  if (loaded.shards.length !== WORD_AUDIO_SHARD_URLS.length) {
    throw new PackUserError("音频包分片数量不一致，请刷新应用后重试");
  }
  return loaded;
}

/** 本机写入失败的标记：外层据此降级在线播放而非整单失败。 */
class StorageWriteError extends Error {}

let downloading = false;

/**
 * 下载（持久层可用）或启用（无持久化，在线播放）音频包。
 * 点击时重新探测存储：环境变化或启动探测失败都能在此纠正。
 * 任何一层抛错都转中文文案；本机写入失败自动改在线播放。
 */
export async function downloadWordAudioPack(): Promise<void> {
  if (downloading) return;
  if (!opusSupported()) {
    setState({ status: "unsupported" });
    return;
  }
  downloading = true;
  setState({ status: "downloading", progress: null, error: null, notice: null });
  let loaded: PackManifest | null = null;
  try {
    const active = await ensureStore(true);
    loaded = await fetchManifest();
    const manifest = loaded;
    setState({
      totalBytes: manifest.totalBytes,
      counts: manifest.counts,
      model: manifest.model,
    });
    if (!active.persistent) {
      // 无持久化：连通性校验（manifest 已拉到）后直接启用在线播放，
      // 不下载分片、不占本地空间，界面按在线模式标注。
      setState({ updateAvailable: false });
      activatePack(manifest);
      return;
    }
    let doneBytes = 0;
    setState({ progress: { doneBytes: 0, totalBytes: manifest.totalBytes } });
    // 已存分片跳过（断点续下）；其余 3 路并行下载并落本机存储。
    const keys = new Set(await active.keys().catch(() => [] as string[]));
    const queue = manifest.shards
      .map((shard, index) => ({ shard, index }))
      .filter(({ shard, index }) => {
        if (keys.has(shardKey(index))) {
          doneBytes += shard.bytes;
          return false;
        }
        return true;
      });
    setState({ progress: { doneBytes, totalBytes: manifest.totalBytes } });
    let cursor = 0;
    let aborted = false;
    const worker = async () => {
      while (!aborted && cursor < queue.length) {
        const item = queue[cursor];
        cursor += 1;
        if (!item) break;
        const url = WORD_AUDIO_SHARD_URLS[item.index];
        if (!url) throw new PackUserError("音频包分片地址缺失，请刷新应用后重试");
        let res: Response;
        try {
          res = await fetch(url);
        } catch {
          aborted = true;
          throw new PackUserError(
            `音频分片下载失败（第 ${item.index + 1} 片），请检查网络后重试`,
          );
        }
        if (!res.ok) {
          aborted = true;
          throw new PackUserError(
            `音频分片下载失败（第 ${item.index + 1} 片，服务器返回 ${res.status}），请稍后重试`,
          );
        }
        const blob = await res.blob();
        if (blob.size !== item.shard.bytes) {
          aborted = true;
          throw new PackUserError("音频包分片大小校验失败，请重试下载");
        }
        try {
          await active.put(shardKey(item.index), blob);
        } catch {
          aborted = true;
          throw new StorageWriteError();
        }
        doneBytes += item.shard.bytes;
        setState({
          progress: { doneBytes, totalBytes: manifest.totalBytes },
        });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    try {
      await active.put(
        manifestKey,
        new Blob([JSON.stringify(manifest)], { type: "application/json" }),
      );
    } catch {
      throw new StorageWriteError();
    }
    await clearStalePackKeys(active);
    setState({ updateAvailable: false });
    activatePack(manifest);
  } catch (error) {
    if (error instanceof StorageWriteError && loaded) {
      // 本机存储写不进去（空间不足/环境受限）：不整单失败，
      // 本次打开期间改在线播放，并如实提示。
      store = await openPackStore({ indexedDB: null, caches: null });
      setState({ storageMode: "online", updateAvailable: false });
      activatePack(
        loaded,
        "本地存储写入失败（可能空间不足或当前环境受限），已改为在线播放：重复播放走浏览器缓存，重新打开应用需再次启用。",
      );
      return;
    }
    deactivatePack();
    setState({
      status: "error",
      progress: null,
      error: userFacingPackMessage(
        error,
        state.storageMode === "online"
          ? "音频包启用失败，请检查网络后重试"
          : "音频包下载失败，请检查网络或本机存储空间后重试",
      ),
    });
  } finally {
    downloading = false;
  }
}

/**
 * 删除（持久层：清本机占用）或停用（在线模式：仅本次关闭）。
 * 清除失败也保持未注册状态；下次启动检查会如实反映。
 */
export async function deleteWordAudioPack(): Promise<void> {
  deactivatePack();
  try {
    const active = await ensureStore();
    if (active.persistent) await active.clear();
  } catch {
    // 忽略：界面状态已切未下载/未启用，单词回退系统声音。
  }
  setState({
    status: "not-downloaded",
    progress: null,
    error: null,
    notice: null,
    updateAvailable: false,
  });
}

/** 包内是否有此词/词块（设置页与降级说明用；未就绪恒 false）。 */
export function wordAudioPackHas(text: string): boolean {
  return entryByKey.has(normalizePackKey(text));
}
