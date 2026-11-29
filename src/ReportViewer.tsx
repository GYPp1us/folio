import { t } from "./i18n";
import { formatLocale } from "./appearance";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  Monitor,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Smartphone,
  Square,
  Tablet,
  Terminal,
  Timer,
  Trash2,
} from "lucide-react";
import type { Report } from "../shared/reports";
import { api, Busy } from "./ui";
import { PublicationIcon, StatePill, displayState } from "./ReportCards";

const viewports = {
  desktop: { title: "桌面", width: 1280, Icon: Monitor },
  tablet: { title: "平板", width: 820, Icon: Tablet },
  phone: { title: "手机", width: 390, Icon: Smartphone },
};
type Viewport = keyof typeof viewports;
type Locale = "zh" | "en" | "both";
type ViewerProps = {
  reportId: string;
  embedded?: boolean;
  onDeleted?: () => void;
};
const localeNames = { zh: "中文", en: "原文", both: "双语" };
export function ReportViewer(props: ViewerProps) {
  return <Reader key={props.reportId} {...props} />;
}
function remaining(until: string, now: number) {
  const seconds = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  const hours = Math.floor(seconds / 3600),
    minutes = Math.floor((seconds % 3600) / 60);
  return (
    (hours ? hours + t(" 小时 ") : "") +
    (hours || minutes ? minutes + t(" 分") : seconds + t(" 秒"))
  );
}
function PreviewFrame({
  src,
  report,
  language,
  width,
}: {
  src: string;
  report: Report;
  language: "zh" | "en";
  width: number;
}) {
  const frame = useRef<HTMLIFrameElement>(null),
    area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width, height: 640 });
  useEffect(() => {
    if (!area.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(area.current);
    return () => observer.disconnect();
  }, []);
  const apply = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      {
        type: "folio-locale",
        locale: language,
        dictionary: report.translatedCatalog,
      },
      "*",
    );
  }, [language, report.translatedCatalog]);
  useEffect(apply, [apply]);
  const scale = Math.min(1, size.width / width);
  return (
    <div
      className="publication-frame-slot"
      ref={area}
      style={{ maxWidth: width }}
    >
      <iframe
        ref={frame}
        title={report.title + " · " + t(localeNames[language])}
        src={src + "?locale=en"}
        onLoad={apply}
        sandbox="allow-scripts allow-forms allow-downloads"
        referrerPolicy="no-referrer"
        style={{
          width,
          height: Math.ceil(size.height / scale),
          transform: "scale(" + scale + ")",
        }}
      />
    </div>
  );
}

function ServiceLogs({
  report,
  running,
}: {
  report: Report;
  running: boolean;
}) {
  const [text, setText] = useState(""),
    [query, setQuery] = useState(""),
    [follow, setFollow] = useState(true),
    [revision, setRevision] = useState(0),
    [error, setError] = useState(""),
    [loaded, setLoaded] = useState(false),
    [copied, setCopied] = useState(false);
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!running) {
      setLoaded(true);
      setError("");
      return;
    }
    let alive = true,
      timer: number | undefined;
    async function refresh() {
      try {
        const result = await api<{ text: string }>(
          "/reports/" + report.id + "/logs",
        );
        if (alive) {
          setText(result.text);
          setError("");
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) {
          setLoaded(true);
          if (follow && running) timer = window.setTimeout(refresh, 2500);
        }
      }
    }
    void refresh();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [report.id, follow, running, revision]);
  const shown = query
    ? text
        .split("\n")
        .filter((line) =>
          line.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
        )
        .join("\n")
    : text;
  useEffect(() => {
    if (follow && output.current)
      output.current.scrollTop = output.current.scrollHeight;
  }, [follow, shown]);
  useEffect(() => {
    setCopied(false);
  }, [shown]);
  return (
    <section className="publication-logs" aria-label={t("服务日志")}>
      <div className="publication-log-head">
        <strong>
          <Terminal size={15} />
          {t("服务日志")}
        </strong>
        <label>
          <input
            type="checkbox"
            checked={follow}
            disabled={!running}
            onChange={(e) => setFollow(e.target.checked)}
          />
          {t("自动跟随")}
        </label>
        <button
          title={t("刷新日志")}
          aria-label={t("刷新日志")}
          disabled={!running}
          onClick={() => setRevision((n) => n + 1)}
        >
          <RefreshCw size={14} />
        </button>
        <button
          disabled={!shown}
          aria-label={t("复制日志")}
          onClick={() =>
            void navigator.clipboard
              .writeText(shown)
              .then(() => setCopied(true))
              .catch(() => setError("复制失败，可选中日志后复制"))
          }
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? t("已复制") : t("复制")}
        </button>
      </div>
      <label className="publication-search">
        <Search size={14} />
        <input
          type="search"
          aria-label={t("过滤服务日志")}
          value={query}
          placeholder={t("筛选日志行")}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {error && <p role="status">{error}</p>}
      <pre ref={output} tabIndex={0}>
        {shown ||
          (query
            ? t("没有匹配的日志行")
            : !running
              ? t("容器已关闭，没有保留的日志。")
              : loaded
                ? t("暂无日志")
                : t("正在读取日志…"))}
      </pre>
    </section>
  );
}

function Reader({ reportId, embedded = false, onDeleted }: ViewerProps) {
  const [report, setReport] = useState<Report>(),
    [src, setSrc] = useState(""),
    [error, setError] = useState(""),
    [feedback, setFeedback] = useState(""),
    [pending, setPending] = useState(""),
    [viewport, setViewport] = useState<Viewport>(() =>
      embedded || window.matchMedia("(max-width: 620px)").matches
        ? "phone"
        : window.matchMedia("(max-width: 1000px)").matches
          ? "tablet"
          : "desktop",
    ),
    [locale, setLocale] = useState<Locale>("zh"),
    [logs, setLogs] = useState(false),
    [immersive, setImmersive] = useState(false),
    [confirm, setConfirm] = useState<"stop" | "delete">(),
    [deleted, setDeleted] = useState(false),
    [now, setNow] = useState(Date.now());
  const root = useRef<HTMLElement>(null),
    version = useRef(0),
    busy = useRef(false);
  const path = "/reports/" + reportId;
  const refresh = useCallback(async () => {
    const request = ++version.current;
    const response = await api<{ report: Report; src: string }>(
      path + "/view",
      {},
    );
    if (request === version.current) {
      setReport(response.report);
      setSrc(response.src);
      setError("");
    }
  }, [path]);
  useEffect(() => {
    const load = () => {
      void refresh().catch((e) => setError(e.message));
    };
    load();
    window.addEventListener("folio-connection-restored", load);
    return () => {
      version.current++;
      window.removeEventListener("folio-connection-restored", load);
    };
  }, [refresh]);
  const service = report?.kind === "service";
  const running = report && displayState(report, now) === "running";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (
      !report ||
      !((service && running) || report.translationState === "pending")
    )
      return;
    let alive = true,
      timer: number;
    async function poll() {
      const before = version.current;
      try {
        if (!busy.current && !document.hidden) {
          const value = await api<Report>(path);
          if (alive && before === version.current) setReport(value);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) timer = window.setTimeout(poll, interval);
      }
    }
    const interval =
      report.translationState === "pending" || !report.translationState
        ? 2500
        : 12000;
    timer = window.setTimeout(poll, interval);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, service, running, report?.translationState, !!report]);
  useEffect(() => {
    const onFull = () =>
      setImmersive(document.fullscreenElement === root.current);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (confirm || immersive)) {
        event.preventDefault();
        event.stopPropagation();
        setConfirm(undefined);
        if (!confirm) {
          if (document.fullscreenElement === root.current)
            void document.exitFullscreen().catch(() => {});
          setImmersive(false);
        }
      }
    };
    document.addEventListener("fullscreenchange", onFull);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("fullscreenchange", onFull);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [confirm, immersive]);
  const toggleFull = async () => {
    if (immersive) {
      if (document.fullscreenElement)
        await document.exitFullscreen().catch(() => {});
      setImmersive(false);
    } else {
      setImmersive(true);
      await root.current?.requestFullscreen?.().catch(() => {});
    }
  };
  const action = async (
    name: string,
    task: () => Promise<unknown>,
    success?: string,
  ) => {
    if (busy.current) return;
    busy.current = true;
    version.current++;
    setPending(name);
    setConfirm(undefined);
    setError("");
    setFeedback("");
    try {
      await task();
      if (success) setFeedback(success);
      window.dispatchEvent(new Event("folio-reports-changed"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busy.current = false;
      setPending("");
    }
  };
  const active = !!pending;
  const canTranslate =
    report && (service || report.files?.[report.entry]?.mime === "text/html");
  const transState = report?.translationState || "none";
  const translationStatus = {
    pending: "翻译中…",
    done: "译文已就绪",
    error: "翻译失败，可重试",
    none: "暂无译文",
  }[transState];
  if (deleted)
    return (
      <div className="publication-empty" role="status">
        <Check size={24} />
        <strong>{t("发布已删除")}</strong>
        <a href="/report">{t("返回 Reports")}</a>
      </div>
    );
  return (
    <section
      ref={root}
      className={
        "publication-viewer" +
        (embedded ? " embedded" : "") +
        (immersive ? " immersive" : "")
      }
      aria-label={t("发布阅读器")}
    >
      {!report ? (
        <div className="publication-empty">
          {error ? (
            <>
              <p role="alert" className="error">
                {error}
              </p>
              <button
                className="publication-button"
                onClick={() => void action("reload", refresh)}
              >
                {t("重试")}
              </button>
            </>
          ) : (
            <>
              <Busy />
              {t("正在打开发布…")}
            </>
          )}
        </div>
      ) : (
        <>
          <header className="publication-view-head">
            <PublicationIcon kind={report.kind} />
            <div className="publication-view-heading">
              <div className="publication-meta">
                {report.repo} <span> / </span>{" "}
                {service ? t("临时服务") : t("静态报告")}
              </div>
              <h2>{report.title}</h2>
            </div>
            <StatePill report={report} now={now} />
            {embedded && (
              <a
                href={"/report/" + report.id + "/"}
                target="_blank"
                rel="noreferrer"
                className="publication-icon-button"
                aria-label={t("在独立页面打开")}
              >
                <ArrowUpRight size={17} />
              </a>
            )}
          </header>
          <div className="publication-tools" aria-label={t("预览工具栏")}>
            <div
              role="group"
              aria-label={t("预览视口")}
              className="publication-segment"
            >
              {Object.entries(viewports).map(([key, value]) => (
                <button
                  key={key}
                  aria-label={t(value.title) + t("视口")}
                  title={t(value.title) + " · " + value.width + " px"}
                  aria-pressed={viewport === key}
                  onClick={() => setViewport(key as Viewport)}
                >
                  <value.Icon size={15} />
                </button>
              ))}
            </div>
            {canTranslate && (
              <div
                role="group"
                aria-label={t("预览语言")}
                className="publication-segment"
              >
                {Object.entries(localeNames).map(([key, label]) => (
                  <button
                    key={key}
                    aria-pressed={locale === key}
                    onClick={() => setLocale(key as Locale)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            )}
            <button
              className="publication-icon-button"
              title={t("刷新预览")}
              aria-label={t("刷新预览")}
              disabled={active}
              onClick={() => void action("reload", refresh, "预览已刷新")}
            >
              <RefreshCw size={15} />
            </button>
            <button
              className="publication-icon-button"
              title={immersive ? t("退出全屏") : t("全屏预览")}
              aria-label={immersive ? t("退出全屏") : t("全屏预览")}
              onClick={() => void toggleFull()}
            >
              {immersive ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            {!service && (
              <a
                className="publication-icon-button"
                href={"/api" + path + "/download"}
                download
                title={t("下载静态快照 ZIP")}
                aria-label={t("下载静态快照 ZIP")}
              >
                <Download size={16} />
              </a>
            )}
          </div>
          <div className="publication-reader-status">
            <span>
              {viewports[viewport].title} · {viewports[viewport].width} px
            </span>
            {canTranslate && (
              <>
                <span role="status">{t(translationStatus)}</span>
                {(transState === "none" || transState === "error") && (
                  <button
                    disabled={active || (service && !running)}
                    onClick={() =>
                      void action("translate", async () => {
                        setReport(await api<Report>(path + "/translate", {}));
                      })
                    }
                  >
                    {pending === "translate" ? (
                      <Busy />
                    ) : (
                      <RefreshCw size={12} />
                    )}
                    {transState === "error" ? t("重试翻译") : t("翻译页面")}
                  </button>
                )}
              </>
            )}
          </div>
          {error && (
            <p className="error publication-notice" role="alert">
              {error}
            </p>
          )}
          {feedback && (
            <p className="publication-feedback" role="status">
              {feedback}
            </p>
          )}
          <div
            className={
              "publication-stage" +
              (locale === "both" && canTranslate ? " side-by-side" : "")
            }
          >
            {service && !running ? (
              <div className="publication-empty">
                <Radio size={26} />
                <strong>
                  {displayState(report, now) === "error"
                    ? t("服务异常")
                    : t("服务已停止")}
                </strong>
                <p>
                  {report.sourceSessionAvailable === false
                    ? t("原会话已删除，无法在原上下文中重开服务。")
                    : t("可返回原会话，检查上下文并重新发布。")}
                </p>
              </div>
            ) : (
              (locale === "both" && canTranslate
                ? (["zh", "en"] as const)
                : ([locale === "en" ? "en" : "zh"] as const)
              ).map((language, i) => (
                <div className="publication-pane" key={i}>
                  {locale === "both" && canTranslate && (
                    <span className="publication-pane-label">
                      {t(localeNames[language])}
                    </span>
                  )}
                  <PreviewFrame
                    src={src}
                    report={report}
                    language={language}
                    width={viewports[viewport].width}
                  />
                </div>
              ))
            )}
          </div>
          <footer className="publication-footer">
            {service && report.expiresAt && running ? (
              <span
                title={new Date(report.expiresAt).toLocaleString(
                  formatLocale(),
                )}
              >
                <Timer size={14} />
                {t("剩余")} {remaining(report.expiresAt, now)}
              </span>
            ) : (
              <span>
                {service
                  ? reportStatesLabel(report, now)
                  : Object.keys(report.files || {}).length +
                    " 个文件 · " +
                    ((report.size || 0) / 1024).toFixed(1) +
                    " KB"}
              </span>
            )}
            <div className="publication-manage">
              {service && (
                <button
                  className="publication-button"
                  aria-expanded={logs}
                  onClick={() => setLogs((value) => !value)}
                >
                  <Terminal size={14} />
                  {t("日志")}
                </button>
              )}
              {service && running && (
                <>
                  <button
                    className="publication-button"
                    disabled={active}
                    title={t("增加两小时，总时长最多一天")}
                    onClick={() =>
                      void action(
                        "renew",
                        async () => {
                          setReport(
                            await api<Report>(path + "/renew", {
                              expiresAt: report.expiresAt,
                            }),
                          );
                        },
                        "服务有效期已更新",
                      )
                    }
                  >
                    <Timer size={14} />
                    {t("续期")}
                  </button>
                  <button
                    className="publication-button"
                    disabled={active}
                    onClick={() => setConfirm("stop")}
                  >
                    <Square size={13} />
                    {t("停止")}
                  </button>
                </>
              )}
              {service &&
                !running &&
                report.sourceSessionAvailable !== false && (
                  <a
                    className="publication-button"
                    href={
                      "/?session=" +
                      encodeURIComponent(report.sessionId) +
                      "&reopenReport=" +
                      report.id
                    }
                  >
                    <RotateCcw size={14} />
                    {t("在原会话重开")}
                  </a>
                )}
              <button
                className="publication-icon-button"
                aria-label={"删除 " + report.title}
                title={t("删除发布")}
                disabled={active}
                onClick={() => setConfirm("delete")}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </footer>
          {confirm && (
            <div
              className="publication-confirm"
              role="group"
              aria-label={
                confirm === "stop" ? t("确认停止服务") : t("确认删除发布")
              }
            >
              <strong>
                {confirm === "stop" ? t("停止这个服务？") : t("删除这个发布？")}
              </strong>
              <p>
                {confirm === "stop"
                  ? t("运行容器将关闭，工作区文件保留。")
                  : t(
                      "发布快照将被移除，运行中的服务也会停止。工作区源文件保留。",
                    )}
              </p>
              <button
                className="publication-button"
                onClick={() => setConfirm(undefined)}
              >
                {t("取消")}
              </button>
              <button
                className="publication-danger"
                onClick={() =>
                  confirm === "stop"
                    ? void action(
                        "stop",
                        async () => {
                          setReport(await api<Report>(path + "/stop", {}));
                        },
                        "服务已停止",
                      )
                    : void action("delete", async () => {
                        await api(path, undefined, "DELETE");
                        setDeleted(true);
                        onDeleted?.();
                      })
                }
              >
                {confirm === "stop" ? t("确认停止") : t("确认删除")}
              </button>
            </div>
          )}
          {logs && service && (
            <ServiceLogs report={report} running={!!running} />
          )}
        </>
      )}
    </section>
  );
}
function reportStatesLabel(report: Report, now: number) {
  return displayState(report, now) === "error" ? "服务异常" : "服务已停止";
}
