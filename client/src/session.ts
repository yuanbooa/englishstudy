// 会话持久化（地基）：队列快照 + 位置 + 已答存服务端 session_state，
// 刷新或切走后回到原词原位置。快照带 localDate，跨天自动失效重排队列；
// 学完一组或明确开始新一组时清除。
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { todayLocal } from "./shared";

export interface SessionSnapshotBase {
  localDate: string;
}

// 安全的本地偏好存储：沙箱 iframe / 隐私模式下访问 localStorage 会直接
// 抛 SecurityError，未守卫的渲染期访问会让整棵 React 树卸载成白屏。
// 这里全部吞掉异常，拿不到就当没有记忆值，绝不影响页面显示。
export function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 存不下就放弃记忆，不打扰学习流程
  }
}

/**
 * 短暂轻提示：恢复位置、已结算、已保存这类状态几秒后自动消失，
 * 不长期占屏；失败/错误类保留到下一次操作，避免错过。
 */
export function useTransientNotice(
  ms = 3200,
): [string, (text: string) => void] {
  const [state, setState] = useState<{ text: string; seq: number }>({
    text: "",
    seq: 0,
  });
  useEffect(() => {
    if (!state.text || /失败|错误|无法/.test(state.text)) return;
    const timer = window.setTimeout(
      () => setState((prev) => (prev.seq === state.seq ? { text: "", seq: prev.seq } : prev)),
      ms,
    );
    return () => window.clearTimeout(timer);
  }, [state, ms]);
  const setNotice = (text: string) =>
    setState((prev) => ({ text, seq: prev.seq + 1 }));
  return [state.text, setNotice];
}

export function useSessionSnapshot<T extends SessionSnapshotBase>(
  key: string,
  snapshot: T | null,
  onRestore: (snapshot: T) => void,
): { ready: boolean; restored: boolean; clear: () => Promise<void> } {
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;
  const lastSavedRef = useRef<string>("");
  // clear 后禁止防抖保存复活快照（退出重进必须重新取条的会话靠它）。
  const clearedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    api
      .getSessionState({ key })
      .then((res) => {
        if (cancelled) return;
        if (res.stateJson) {
          try {
            const parsed = JSON.parse(res.stateJson) as T;
            if (parsed && parsed.localDate === todayLocal()) {
              restoreRef.current(parsed);
              setRestored(true);
              lastSavedRef.current = res.stateJson;
            } else {
              void api.clearSessionState({ key }).catch(() => undefined);
            }
          } catch {
            void api.clearSessionState({ key }).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
    // 只在挂载时恢复一次；key 变化意味着新会话组件（key prop 重挂）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !snapshot || clearedRef.current) return;
    const json = JSON.stringify(snapshot);
    if (json === lastSavedRef.current) return;
    const timer = window.setTimeout(() => {
      lastSavedRef.current = json;
      void api.saveSessionState({ key, stateJson: json }).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [key, ready, snapshot]);

  const clear = async () => {
    clearedRef.current = true;
    lastSavedRef.current = "";
    await api.clearSessionState({ key }).catch(() => undefined);
  };

  return { ready, restored, clear };
}

/** 任务内判分状态恢复：单字段持久化（键含条目/范围），跨天失效。 */
export function usePersistedState<T>(
  key: string,
  initial: T,
): [T, (value: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(initial);
  const touchedRef = useRef(false);
  const readyRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    api.getSessionState({ key }).then((res) => {
      if (cancelled) return;
      readyRef.current = true;
      if (!res.stateJson || touchedRef.current) return;
      try {
        const parsed = JSON.parse(res.stateJson) as { localDate?: string; value?: T };
        if (parsed.localDate === todayLocal() && "value" in parsed) {
          setValue(parsed.value as T);
        }
      } catch { /* 损坏当新状态 */ }
    }).catch(() => { readyRef.current = true; });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!readyRef.current || !touchedRef.current) return;
    const timer = window.setTimeout(() => {
      void api.saveSessionState({
        key,
        stateJson: JSON.stringify({ localDate: todayLocal(), value }),
      }).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [key, value]);
  const set = (next: T | ((prev: T) => T)) => {
    touchedRef.current = true;
    setValue(next as never);
  };
  return [value, set];
}
