import { t } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, FileText, Radio } from "lucide-react";
import type { Report } from "../shared/reports";
import { api } from "./ui";
import "./reports.css";

export const reportStates = {
  ready: "静态快照",
  running: "运行中",
  stopped: "已停止",
  error: "异常",
};
export function displayState(report: Report, now = Date.now()) {
  return report.state === "running" &&
    report.expiresAt &&
    Date.parse(report.expiresAt) <= now
    ? "stopped"
    : report.state;
}
export function PublicationIcon({ kind }: { kind: Report["kind"] }) {
  const Icon = kind === "service" ? Radio : FileText;
  return (
    <span className={"publication-icon " + kind}>
      <Icon size={19} aria-hidden />
    </span>
  );
}
export function StatePill({ report, now }: { report: Report; now?: number }) {
  const state = displayState(report, now);
  return (
    <span className={"publication-state " + state}>
      <i />
      {t(reportStates[state])}
    </span>
  );
}
type Listener = (reports: Report[]) => void;
type Feed = {
  items: Report[];
  listeners: Set<Listener>;
  loadedAt: number;
  inflight?: Promise<void>;
};
const feeds = new Map<string, Feed>();
function refresh(id: string, feed: Feed) {
  if (feed.inflight) return feed.inflight;
  feed.inflight = api<Report[]>("/reports?sessionId=" + encodeURIComponent(id))
    .then((items) => {
      feed.items = items;
      feed.loadedAt = Date.now();
      for (const update of feed.listeners) update(items);
    })
    .catch(() => {})
    .finally(() => {
      feed.inflight = undefined;
    });
  return feed.inflight;
}
export function SessionReports({
  sessionId,
  runId,
  active = false,
  onOpen,
}: {
  sessionId: string;
  runId?: string;
  active?: boolean;
  onOpen: (id: string) => void;
}) {
  const [items, setItems] = useState<Report[]>([]);
  const previousActive = useRef(false);
  useEffect(() => {
    const feed = feeds.get(sessionId) || {
      items: [],
      listeners: new Set<Listener>(),
      loadedAt: 0,
    };
    feeds.set(sessionId, feed);
    setItems(feed.items);
    feed.listeners.add(setItems);
    const update = () => void refresh(sessionId, feed);
    if (previousActive.current || Date.now() - feed.loadedAt > 4000) update();
    previousActive.current = active;
    const timer = active
      ? window.setInterval(() => {
          if (!document.hidden) update();
        }, 4000)
      : undefined;
    window.addEventListener("folio-reports-changed", update);
    window.addEventListener("folio-connection-restored", update);
    return () => {
      feed.listeners.delete(setItems);
      if (!feed.listeners.size) feeds.delete(sessionId);
      window.clearInterval(timer);
      window.removeEventListener("folio-reports-changed", update);
      window.removeEventListener("folio-connection-restored", update);
    };
  }, [sessionId, active]);
  const reports = items.filter(
    (item) => item.sessionId === sessionId && item.runId === runId,
  );
  if (!reports.length) return null;
  return (
    <div className="publication-cards">
      {reports.map((report) => (
        <button
          key={report.id}
          className="publication-card"
          onClick={() => onOpen(report.id)}
        >
          <PublicationIcon kind={report.kind} />
          <span className="publication-card-copy">
            <strong>{report.title}</strong>
            <small>
              {report.kind === "service" ? t("临时服务") : t("静态报告")} ·{" "}
              {report.repo}
            </small>
          </span>
          <StatePill report={report} />
          <ArrowUpRight size={16} />
        </button>
      ))}
    </div>
  );
}
