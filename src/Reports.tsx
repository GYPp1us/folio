import { t } from "./i18n";
import { formatLocale } from "./appearance";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  RefreshCw,
  Search,
} from "lucide-react";
import type { Report } from "../shared/reports";
import { api, Busy } from "./ui";
import {
  PublicationIcon,
  StatePill,
  displayState,
  reportStates,
} from "./ReportCards";
import { ReportViewer } from "./ReportViewer";
export { ReportViewer } from "./ReportViewer";
export { SessionReports } from "./ReportCards";

export function ReportsPage() {
  const id = /^\/report\/([a-f0-9-]{36})\/?$/.exec(location.pathname)?.[1];
  const [reports, setReports] = useState<Report[]>([]),
    [query, setQuery] = useState(""),
    [repo, setRepo] = useState(""),
    [kind, setKind] = useState(""),
    [state, setState] = useState(""),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  useEffect(() => {
    if (id) return;
    let alive = true;
    setLoading(true);
    setError("");
    void api<Report[]>("/reports")
      .then((result) => {
        if (alive) setReports(result);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, revision]);
  useEffect(() => {
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener("folio-connection-restored", refresh);
    return () =>
      window.removeEventListener("folio-connection-restored", refresh);
  }, []);
  if (id)
    return (
      <main className="publications-page standalone-view">
        <a className="publications-back" href="/report">
          <ArrowLeft size={15} /> Reports
        </a>
        <ReportViewer
          reportId={id}
          onDeleted={() => location.assign("/report")}
        />
      </main>
    );
  const search = query.trim().toLocaleLowerCase();
  const matches = reports.filter(
    (item) =>
      (!repo || item.repo === repo) &&
      (!kind || item.kind === kind) &&
      (!state || displayState(item) === state) &&
      (!search ||
        [item.title, item.repo].some((value) =>
          value.toLocaleLowerCase().includes(search),
        )),
  );
  const filtered = Boolean(repo || kind || state || search);
  return (
    <main className="publications-page">
      <a className="publications-back" href="/">
        <ArrowLeft size={15} /> {t("返回工作台")}
      </a>
      <header className="publications-head">
        <div>
          <h1>Reports</h1>
          <p>{t("浏览会话中发布的报告与临时服务。")}</p>
        </div>
        <button
          className="publication-button"
          disabled={loading}
          aria-label={t("刷新发布列表")}
          onClick={() => setRevision((n) => n + 1)}
        >
          {loading ? <Busy /> : <RefreshCw size={15} />} {t("刷新")}
        </button>
      </header>
      <section className="publication-library" aria-label={t("发布列表")}>
        <div className="publication-filters">
          <label className="publication-search">
            <Search size={16} />
            <input
              type="search"
              aria-label={t("搜索发布")}
              placeholder={t("搜索标题或仓库")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            {t("仓库")}
            <select
              aria-label={t("仓库")}
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            >
              <option value="">{t("全部仓库")}</option>
              {Array.from(new Set(reports.map((item) => item.repo)))
                .sort()
                .map((value) => (
                  <option key={value}>{value}</option>
                ))}
            </select>
          </label>
          <label>
            {t("类型")}
            <select
              aria-label={t("类型")}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="">{t("全部类型")}</option>
              <option value="static">{t("静态报告")}</option>
              <option value="service">{t("临时服务")}</option>
            </select>
          </label>
          <label>
            {t("状态")}
            <select
              aria-label={t("状态")}
              value={state}
              onChange={(e) => setState(e.target.value)}
            >
              <option value="">{t("全部状态")}</option>
              {Object.entries(reportStates).map(([key, value]) => (
                <option key={key} value={key}>
                  {t(value)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="publication-list-head">
          <h2>{t("发布记录")}</h2>
          <span aria-live="polite">
            {loading ? t("读取中…") : matches.length + t(" 项")}
          </span>
        </div>
        {matches.map((item) => (
          <a
            key={item.id}
            className="publication-row"
            href={"/report/" + item.id + "/"}
          >
            <PublicationIcon kind={item.kind} />
            <div className="publication-row-copy">
              <strong>{item.title}</strong>
              <small>
                {item.repo} ·{" "}
                {item.kind === "service" ? t("临时服务") : t("静态报告")}
              </small>
            </div>
            <time dateTime={item.createdAt}>
              {new Date(item.createdAt).toLocaleDateString(formatLocale())}
            </time>
            <StatePill report={item} />
            <ArrowUpRight size={17} />
          </a>
        ))}
        {!matches.length && !loading && !error && (
          <div className="publication-empty">
            <FileText size={25} />
            <strong>
              {filtered ? t("没有符合条件的发布") : t("还没有发布记录")}
            </strong>
            {filtered ? (
              <button
                className="publication-button"
                onClick={() => {
                  setQuery("");
                  setRepo("");
                  setKind("");
                  setState("");
                }}
              >
                {t("清除筛选")}
              </button>
            ) : (
              <p>在会话中发布静态报告或启动临时服务后，可在这里打开。</p>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
