// 美音音频包的本机存储层：能力探测 + 三级降级。
//
// 背景：应用运行在嵌入式 WebView / iframe 沙箱里时，IndexedDB 可能
// 被直接拒绝（open 抛 SecurityError），Cache Storage 同理。旧版只认
// IndexedDB，下载在真机上直接失败并把英文原始报错抛给用户。
//
// 降级链（启动与点击下载/启用时实际探测，不靠猜）：
//   1. indexeddb：IndexedDB 可写（探针写入+读回+删除都成功）
//   2. cache：IndexedDB 不可用但 Cache Storage 可写
//   3. online：两者都不可用，无持久化——音频包改为在线播放
//      （按 manifest 偏移 Range 拉取音频段，重复播放走浏览器
//      HTTP 缓存），界面如实标注，不假装已离线下载。
//
// 本模块无框架依赖、环境可注入，供回归测试模拟
// 「IndexedDB open 抛 SecurityError」等真机场景。

export type PackStorageMode = "indexeddb" | "cache" | "online";

export interface PackStore {
  mode: PackStorageMode;
  /** 是否能跨打开持久保存（online 为 false）。 */
  persistent: boolean;
  /** 取值：持久层返回 Blob（旧版 IndexedDB 的 manifest 可能是对象）。 */
  get(key: string): Promise<unknown>;
  put(key: string, value: Blob): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

export interface PackStorageEnv {
  indexedDB?: IDBFactory | null;
  caches?: CacheStorage | null;
}

/** 可直接展示给用户的中文错误；其余异常一律换成中文兜底文案。 */
export class PackUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackUserError";
  }
}

/**
 * 把任意异常转成用户可读的中文文案：只有 PackUserError 的文案
 * 原样展示，浏览器原始报错（如 IDBFactory 英文信息）绝不外泄。
 */
export function userFacingPackMessage(error: unknown, fallback: string): string {
  return error instanceof PackUserError ? error.message : fallback;
}

const DB_NAME = "word-audio-pack";
const STORE_NAME = "files";
const CACHE_NAME = "word-audio-pack-v1";
const CACHE_KEY_PREFIX = "/__word_audio_pack__/";
const PROBE_KEY = "__storage_probe__";

// ---------- IndexedDB 实现 ----------

function openIdb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      // 沙箱上下文里这一步同步抛 SecurityError，必须捕获降级。
      req = factory.open(DB_NAME, 1);
    } catch (error) {
      reject(error);
      return;
    }
    const timer = setTimeout(
      () => reject(new Error("IndexedDB 打开超时")),
      3000,
    );
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error ?? new Error("IndexedDB 打开失败"));
    };
    req.onblocked = () => {
      clearTimeout(timer);
      reject(new Error("IndexedDB 被其他页面占用"));
    };
  });
}

function idbStore(factory: IDBFactory): PackStore {
  async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
    const db = await openIdb(factory);
    try {
      return await fn(db);
    } finally {
      db.close();
    }
  }
  return {
    mode: "indexeddb",
    persistent: true,
    get: (key) =>
      withDb(
        (db) =>
          new Promise((resolve, reject) => {
            const req = db
              .transaction(STORE_NAME, "readonly")
              .objectStore(STORE_NAME)
              .get(key);
            req.onsuccess = () => resolve(req.result ?? null);
            req.onerror = () =>
              reject(req.error ?? new Error("IndexedDB 读取失败"));
          }),
      ),
    put: (key, value) =>
      withDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).put(value, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () =>
              reject(tx.error ?? new Error("IndexedDB 写入失败"));
            tx.onabort = () =>
              reject(tx.error ?? new Error("IndexedDB 写入中断"));
          }),
      ),
    delete: (key) =>
      withDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () =>
              reject(tx.error ?? new Error("IndexedDB 删除失败"));
          }),
      ),
    keys: () =>
      withDb(
        (db) =>
          new Promise<string[]>((resolve, reject) => {
            const req = db
              .transaction(STORE_NAME, "readonly")
              .objectStore(STORE_NAME)
              .getAllKeys();
            req.onsuccess = () => resolve(req.result.map(String));
            req.onerror = () =>
              reject(req.error ?? new Error("IndexedDB 读取失败"));
          }),
      ),
    clear: () =>
      withDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () =>
              reject(tx.error ?? new Error("IndexedDB 清除失败"));
          }),
      ),
  };
}

// ---------- Cache Storage 实现 ----------

function cacheStore(caches: CacheStorage): PackStore {
  const requestKey = (key: string) =>
    `${CACHE_KEY_PREFIX}${encodeURIComponent(key)}`;
  return {
    mode: "cache",
    persistent: true,
    get: async (key) => {
      const cache = await caches.open(CACHE_NAME);
      const res = await cache.match(requestKey(key));
      return res ? await res.blob() : null;
    },
    put: async (key, value) => {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(
        requestKey(key),
        new Response(value, {
          headers: { "Content-Type": value.type || "application/octet-stream" },
        }),
      );
    },
    delete: async (key) => {
      const cache = await caches.open(CACHE_NAME);
      await cache.delete(requestKey(key));
    },
    keys: async () => {
      const cache = await caches.open(CACHE_NAME);
      const requests = await cache.keys();
      const keys: string[] = [];
      for (const request of requests) {
        const at = request.url.indexOf(CACHE_KEY_PREFIX);
        if (at >= 0) {
          keys.push(
            decodeURIComponent(
              request.url.slice(at + CACHE_KEY_PREFIX.length),
            ),
          );
        }
      }
      return keys;
    },
    clear: async () => {
      await caches.delete(CACHE_NAME);
    },
  };
}

// ---------- 无持久化（在线播放）实现 ----------

function onlineStore(): PackStore {
  return {
    mode: "online",
    persistent: false,
    get: async () => null,
    put: async () => undefined,
    delete: async () => undefined,
    keys: async () => [],
    clear: async () => undefined,
  };
}

/** 探针：写入小块数据、读回校验、删除；任一步抛错即不可用。 */
async function probeWritable(store: PackStore): Promise<boolean> {
  try {
    await store.put(PROBE_KEY, new Blob(["ok"], { type: "text/plain" }));
    const back = await store.get(PROBE_KEY);
    await store.delete(PROBE_KEY).catch(() => undefined);
    return back instanceof Blob && back.size === 2;
  } catch {
    return false;
  }
}

function defaultEnv(): PackStorageEnv {
  let idb: IDBFactory | null = null;
  let cacheStorage: CacheStorage | null = null;
  try {
    idb = typeof indexedDB !== "undefined" ? indexedDB : null;
  } catch {
    idb = null;
  }
  try {
    cacheStorage = typeof caches !== "undefined" ? caches : null;
  } catch {
    cacheStorage = null;
  }
  return { indexedDB: idb, caches: cacheStorage };
}

/**
 * 探测并打开可用的存储层：IndexedDB → Cache Storage → 在线模式。
 * 永不抛错；最差返回 online 存储，音频包仍可在线播放。
 */
export async function openPackStore(
  env: PackStorageEnv = defaultEnv(),
): Promise<PackStore> {
  if (env.indexedDB) {
    const store = idbStore(env.indexedDB);
    if (await probeWritable(store)) return store;
  }
  if (env.caches) {
    const store = cacheStore(env.caches);
    if (await probeWritable(store)) return store;
  }
  return onlineStore();
}
