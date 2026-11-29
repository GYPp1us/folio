import { useEffect, useState } from "react";
import { FileClock, RotateCcw } from "lucide-react";
import { api, Busy } from "./ui";
import type { Message } from "../shared/types";

type Impact = {
  canRewind?: boolean;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
  error?: string;
};
export function Checkpoint({
  sessionId,
  message,
}: {
  sessionId: string;
  message: Message;
}) {
  const [impact, setImpact] = useState<Impact>(),
    [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  const path = `/sessions/${encodeURIComponent(sessionId)}/control`;
  const payload = (dryRun: boolean) => ({
    method: "rewindFiles",
    args: [message.sdkUuid, { dryRun }],
  });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setBusy(true);
    setImpact(undefined);
    setError("");
    setConfirm(false);
    setDone(false);
    void api<{ result: Impact }>(path, payload(true))
      .then(({ result }) => {
        if (current) setImpact(result);
      })
      .catch((e) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [path, message.sdkUuid, revision]);
  const apply = async () => {
    if (busy || !confirm || !impact?.canRewind) return;
    setBusy(true);
    setConfirm(false);
    setError("");
    try {
      const { result } = await api<{ result: Impact }>(path, payload(false));
      if (result.error || result.canRewind === false)
        throw Error(result.error || "当前检查点无法回滚");
      setDone(true);
    } catch (e) {
      setImpact(undefined);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="checkpoint-preview">
      <div className="checkpoint-date">
        <FileClock size={17} />
        <time>{new Date(message.createdAt).toLocaleString("zh-CN")}</time>
      </div>
      <blockquote>{message.chinese || message.original}</blockquote>
      {busy && (
        <p role="status">
          <Busy /> 正在处理检查点…
        </p>
      )}
      {done ? (
        <p role="status" className="checkpoint-success">
          文件已恢复到此检查点。
        </p>
      ) : (
        <>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {impact && (
            <>
              <h3>回滚影响范围</h3>
              {impact.filesChanged?.length ? (
                <ul>
                  {impact.filesChanged.map((path) => (
                    <li key={path}>
                      <code>{path}</code>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  {impact.canRewind
                    ? "SDK 未列出变更文件。"
                    : impact.error || "当前检查点无法回滚。"}
                </p>
              )}
              {(impact.insertions !== undefined ||
                impact.deletions !== undefined) && (
                <p className="muted">
                  新增 {impact.insertions ?? "—"} 行 · 删除{" "}
                  {impact.deletions ?? "—"} 行
                </p>
              )}
            </>
          )}
          {confirm && (
            <p role="alert">
              确认将工作区文件恢复到这条消息之前？此操作会覆盖之后的文件修改。
            </p>
          )}
          <div className="button-row">
            {error && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => setRevision(revision + 1)}
              >
                重新预览
              </button>
            )}
            {confirm && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => setConfirm(false)}
              >
                取消
              </button>
            )}
            <button
              type="button"
              className="secondary danger-text"
              disabled={busy || !impact?.canRewind}
              onClick={confirm ? () => void apply() : () => setConfirm(true)}
            >
              <RotateCcw size={14} />
              {confirm ? "确认回滚文件" : "回滚到此处"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
