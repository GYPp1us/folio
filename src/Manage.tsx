import { t } from "./i18n";
import { useEffect, useState } from "react";
import {
  Download,
  Globe2,
  RotateCcw,
  Square,
  Terminal,
  Trash2,
  WifiOff,
} from "lucide-react";
import { api, JsonView } from "./ui";

import { SandboxLoginPanel } from "./SandboxLoginPanel";
export function SandboxManager({
  repo,
  onDestroyed,
  notify,
}: {
  repo: string;
  onDestroyed: () => void;
  notify: (text: string) => void;
}) {
  const [status, setStatus] = useState<Record<string, any>>(),
    [volumes, setVolumes] = useState<unknown>(),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [destroy, setDestroy] = useState(false),
    [phrase, setPhrase] = useState(""),
    [ack, setAck] = useState(false);
  async function refresh() {
    setPending(true);
    setError("");
    try {
      const result = await Promise.all([
        api<Record<string, any>>(`/sandbox/status?repo=${repo}`),
        api("/volumes"),
      ]);
      setStatus(result[0]);
      setVolumes(result[1]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [repo]);
  const work = async (fn: () => Promise<unknown>) => {
    setPending(true);
    setError("");
    try {
      const result = await fn();
      notify(typeof result === "object" ? JSON.stringify(result) : "完成");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };
  const list = (
    Array.isArray(volumes)
      ? volumes
      : Array.isArray((volumes as any)?.volumes)
        ? (volumes as any).volumes
        : []
  ) as Record<string, any>[];
  return (
    <div className="form">
      <div className="panel-row">
        <span className="small-status">
          <Terminal size={15} />
          {repo} · {status?.running ? t("运行中") : t("已停止")}
        </span>
        <button
          className="secondary"
          disabled={pending}
          onClick={() => void refresh()}
        >
          <RotateCcw size={13} />
          {t("刷新")}
        </button>
      </div>
      <div className="small-status">
        登录：
        {status?.auth?.loggedIn ? "已登录" : status?.auth?.note || "未验证"}
      </div>
      <SandboxLoginPanel repo={repo} onChanged={() => void refresh()} />
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        {[
          { action: "start", label: "启动", icon: <Terminal size={13} /> },
          { action: "stop", label: "停止", icon: <Square size={13} /> },
          {
            action: "recreate",
            label: "重建容器",
            icon: <RotateCcw size={13} />,
          },
          {
            action: "network/cut",
            label: "紧急断网",
            icon: <WifiOff size={13} />,
          },
          {
            action: "network/restore",
            label: "恢复网络",
            icon: <Globe2 size={13} />,
          },
        ].map((a) => (
          <button
            className="secondary"
            disabled={pending}
            key={a.action}
            onClick={() =>
              void work(() =>
                api("/sandbox/action", { repo, action: a.action }),
              )
            }
          >
            {a.icon}
            {t(a.label)}
          </button>
        ))}
      </div>
      <h3>{t("持久卷")}</h3>
      {["state", "work"].map((kind) => {
        const name = `cc-${kind}-${repo}`,
          info = list.find((v) => (v.name || v.id || v.volume) === name);
        return (
          <div className="volume-row" key={kind}>
            <div>
              <strong>
                {kind === "state" ? t("会话和配置") : t("工作区代码")}
              </strong>
              <code>{name}</code>
              {info && (
                <small>
                  {String(
                    info.size_human || info.size || info.size_bytes || "",
                  )}{" "}
                  · {info.in_use ? "占用中" : "未占用"}
                </small>
              )}
            </div>
            <button
              className="secondary"
              disabled={pending}
              onClick={() =>
                void work(() => api("/volumes/backup", { repo, volume: name }))
              }
            >
              <Download size={13} />
              {t("备份")}
            </button>
          </div>
        );
      })}
      <p className="muted">
        卷包含明文会话或代码；重建容器保留卷，删除工作台会话也不会删除卷。
      </p>
      <details>
        <summary>{t("容器与卷详情")}</summary>
        <JsonView value={{ status, volumes }} />
      </details>
      <div className="danger-zone">
        <button
          className="secondary danger-text"
          disabled={pending}
          onClick={() => setDestroy(true)}
        >
          <Trash2 size={13} />
          {t("完全销毁此沙箱")}
        </button>
        {destroy && (
          <>
            <p>
              永久删除两个卷及本仓库的工作台记录，无法撤销。输入{" "}
              <code>永久删除 {repo}</code>：
            </p>
            <input
              aria-label="销毁确认文字"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
            />
            <label className="checkbox">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />
              我理解会话和代码将永久删除。
            </label>
            <div className="button-row">
              <button className="secondary" onClick={() => setDestroy(false)}>
                {t("取消")}
              </button>
              <button
                className="danger"
                disabled={pending || !ack || phrase !== `永久删除 ${repo}`}
                onClick={() => {
                  setPending(true);
                  void api("/volumes/destroy", {
                    repo,
                    confirmation: phrase,
                    acknowledge: ack,
                  })
                    .then(onDestroyed)
                    .catch((e) => setError("未完全销毁：" + e.message))
                    .finally(() => setPending(false));
                }}
              >
                {t("确认永久删除")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
