import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

/**
 * 根错误边界：任何渲染期抛错都显示可重试界面，绝不整页白屏。
 * 用内联样式渲染，不依赖主题 CSS 是否已加载。
 */
class RootErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("应用渲染出错", error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
          textAlign: "center",
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
          background: "var(--bg, #f2f2f7)",
          color: "var(--text, #000)",
        }}
      >
        <p style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>页面出了点问题</p>
        <p style={{ fontSize: 15, margin: 0, opacity: 0.65, maxWidth: 320 }}>
          学习进度都保存在服务器上，不会丢。重新加载即可继续。
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            minHeight: 48,
            padding: "0 28px",
            borderRadius: 999,
            border: "none",
            background: "var(--accent, #007aff)",
            color: "#fff",
            fontSize: 16,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          重新加载
        </button>
        <p
          style={{
            fontSize: 12,
            margin: 0,
            opacity: 0.45,
            maxWidth: 340,
            wordBreak: "break-all",
          }}
        >
          {error.message}
        </p>
      </div>
    );
  }
}

// If you edit this file: keep `<QueryClientProvider client={spaceQueryClient}>`
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={spaceQueryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <RootErrorBoundary>
          <App />
        </RootErrorBoundary>
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
