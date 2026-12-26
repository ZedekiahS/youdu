import React from "react";
import { STORE_KEY } from "./model";

// The raw store holds every profile on this device, so the button says so.
function downloadRaw() {
  const raw = localStorage.getItem(STORE_KEY) || "";
  const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "youdu-raw-storage-" + new Date().toISOString().slice(0, 10) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Keeps a rendering error from leaving a blank page with no way out. Stored
// records are never deleted here; starting blank first keeps a copy.
function startBlank() {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) {
    localStorage.setItem(STORE_KEY + "-unreadable-" + Date.now(), raw);
    localStorage.removeItem(STORE_KEY);
  }
  location.hash = "";
  location.reload();
}

export class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error("有度页面出错", error, info?.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="main crash-screen" role="alert">
        <h1>页面出错了</h1>
        <p>
          记录没有被删除。请先回到首页重新加载。如果仍然出错，请先下载原始数据。文件包含本机全部档案，请妥善保管，不要上传或分享。
        </p>
        <details className="inline-disclosure">
          <summary>查看错误详情</summary>
          <p className="muted">{String(this.state.error?.message || this.state.error)}</p>
        </details>
        <div className="workflow-actions">
          <button
            className="btn primary"
            onClick={() => {
              location.hash = "";
              location.reload();
            }}
          >
            回到首页并重新加载
          </button>
          <button className="btn secondary" onClick={downloadRaw}>
            下载原始数据（含本机全部档案）
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              if (confirm("当前数据会另存一份副本，然后以空白档案启动。确定吗？")) startBlank();
            }}
          >
            另存副本后以空白档案启动
          </button>
        </div>
      </main>
    );
  }
}
