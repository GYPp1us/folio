import { t } from "./i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Cable,
  ChevronRight,
  Container,
  Palette,
  Puzzle,
  Search,
  ShieldCheck,
} from "lucide-react";
import { optionalRules, type Preferences } from "../shared/preferences";
import type { PublicConfig } from "../shared/types";
import { loadWallpaper, resolvedPreferences } from "./appearance";
import { ConnectionSettings } from "./ConnectionSettings";
import { SandboxManager } from "./Manage";
import { api, Busy, Modal } from "./ui";
import "./settings-center.css";

const sections = [
  {
    id: "appearance",
    label: "通用与外观",
    icon: Palette,
    words:
      "主题 浅色 深色 字体 排版 阅读 背景 壁纸 上传 语言 日期 时间 中文 原文 双语 默认显示",
  },
  {
    id: "connection",
    label: "连接与翻译",
    icon: Cable,
    words: "Claude OAuth token 授权 登录 API key 翻译模型 视觉 测试 地址 密钥",
  },
  {
    id: "privacy",
    label: "隐私与审阅",
    icon: ShieldCheck,
    words:
      "上行 下行 默认翻译策略 自动 手动 直接 规则 姓名 电子邮箱 电话 地址 身份证 内网 IP 敏感词 白名单 模拟测试",
  },
  {
    id: "sandbox",
    label: "沙箱与容器",
    icon: Container,
    words: "启动 停止 重建 断网 恢复 登录状态 套餐 备份 卷 占用 销毁",
  },
  {
    id: "workflow",
    label: "扩展与工作流",
    icon: Puzzle,
    words: "MCP 技能 插件 命令 快捷键 保留期 数据安全 备份",
  },
] as const;
type Section = (typeof sections)[number]["id"];
type Options = Record<string, string>;
const themeNames = { dark: "深色", light: "浅色" },
  viewNames = { zh: "中文", original: "原文", both: "双语对照" };
const reviewNames = {
  automatic: "静默翻译",
  manual: "逐步确认",
  direct: "直接发送",
};
const downstreamNames = {
  messages: "仅翻译回复",
  all: "翻译全部",
  manual: "手动翻译",
};
function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Options;
  change: (v: string) => void;
}) {
  return (
    <label className="field">
      {t(label)}
      <select
        aria-label={t(label)}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        {Object.entries(options).map(([key, name]) => (
          <option value={key} key={key}>
            {t(name)}
          </option>
        ))}
      </select>
    </label>
  );
}
function wordList(text: string) {
  return [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
}
type Hit = { start: number; end: number; label: string; secret: boolean };
export function SettingsCenter({
  config,
  repo,
  initial = "appearance",
  onClose,
  onSaved,
  onDestroyed,
  notify,
  extensions,
}: {
  config: PublicConfig;
  repo: string;
  initial?: Section;
  onClose: () => void;
  onSaved: (c: PublicConfig, connections?: boolean) => void;
  onDestroyed: () => void;
  notify: (s: string) => void;
  extensions: ReactNode;
}) {
  const [tab, setTab] = useState<Section>(initial),
    [search, setSearch] = useState("");
  const [saved, setSaved] = useState(() =>
    resolvedPreferences(config.preferences),
  );
  const [draft, setDraft] = useState(saved),
    [retention, setRetention] = useState(String(config.retentionDays));
  const [words, setWords] = useState(saved.sensitiveWords.join("\n")),
    [allowed, setAllowed] = useState(saved.allowedWords.join("\n"));
  const [sample, setSample] = useState(""),
    [hits, setHits] = useState<Hit[]>(),
    [checkPending, setCheckPending] = useState(false);
  const [connectionDirty, setConnectionDirty] = useState(false),
    [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(""),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState(false);
  const effective = {
    ...draft,
    sensitiveWords: wordList(words),
    allowedWords: wordList(allowed),
  };
  const changed = (Object.keys(saved) as (keyof Preferences)[]).filter(
    (key) => JSON.stringify(effective[key]) !== JSON.stringify(saved[key]),
  );
  const prefsDirty =
    changed.length > 0 || Number(retention) !== config.retentionDays;
  const dirty = prefsDirty || connectionDirty;
  const invalid = !(
    Number.isInteger(Number(retention)) &&
    Number(retention) >= 1 &&
    Number(retention) <= 730
  )
    ? "会话保留期需为 1 到 730 之间的整数。"
    : [effective.sensitiveWords, effective.allowedWords].some(
          (list) => list.length > 100 || list.some((w) => w.length > 128),
        )
      ? "每份词表最多 100 个词，每词最多 128 个字符。"
      : "";
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  function edit<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setDraft((last) => ({ ...last, [key]: value }));
    setFeedback("");
    setError("");
    setHits(undefined);
  }
  async function save() {
    setSaving(true);
    setError("");
    setFeedback("");
    try {
      const changes = Object.fromEntries(
        changed.map((key) => [key, effective[key]]),
      );
      const value = await api<PublicConfig>(
        "/preferences",
        {
          ...changes,
          ...(Number(retention) !== config.retentionDays
            ? { retentionDays: Number(retention) }
            : {}),
        },
        "PATCH",
      );
      const next = resolvedPreferences(value.preferences);
      setSaved(next);
      setDraft(next);
      setWords(next.sensitiveWords.join("\n"));
      setAllowed(next.allowedWords.join("\n"));
      onSaved(value);
      setFeedback("工作台偏好已保存。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function simulate() {
    setCheckPending(true);
    setError("");
    try {
      const result = await api<{ findings: Hit[] }>("/preferences/preview", {
        text: sample,
        disabledRules: effective.disabledRules,
        sensitiveWords: effective.sensitiveWords,
        allowedWords: effective.allowedWords,
      });
      setHits(result.findings);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCheckPending(false);
    }
  }
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const englishKeywords = {
    appearance:
      "theme font typography spacing wallpaper upload display language original bilingual background",
    connection:
      "endpoint translator vision auth sign-in provider key model test",
    privacy:
      "allowlist custom words rules email credential masking review translation test",
    sandbox: "container network volumes backup delete sign-in restart",
    workflow: "MCP skills commands shortcuts retention privacy backup",
  };
  const matches = sections.filter((s) =>
    terms.every((term) =>
      (s.label + " " + t(s.label) + " " + s.words + " " + englishKeywords[s.id])
        .toLocaleLowerCase()
        .includes(term),
    ),
  );
  const section = sections.find((s) => s.id === tab)!;
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [tab, search]);
  function navigate(next: Section) {
    setTab(next);
    setSearch("");
    setFeedback("");
    setError("");
  }
  const choice = <K extends keyof Preferences>(
    key: K,
    label: string,
    options: Options,
  ) => (
    <Choice
      label={label}
      value={String(draft[key])}
      options={options}
      change={(v) => edit(key, v as Preferences[K])}
    />
  );
  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirm(true);
    else onClose();
  };
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
      title={t("设置中心")}
      wide
    >
      <div className="settings-center">
        <nav className="settings-nav" aria-label={t("设置分类")}>
          <label className="settings-search">
            <Search size={15} />
            <input
              aria-label={t("搜索设置")}
              placeholder={t("搜索设置…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="settings-categories">
            {sections.map((s) => (
              <button
                key={s.id}
                className={!search && tab === s.id ? "selected" : ""}
                aria-current={!search && tab === s.id ? "page" : undefined}
                onClick={() => navigate(s.id)}
              >
                <s.icon size={16} />
                {t(s.label)}
              </button>
            ))}
          </div>
        </nav>
        <div className="settings-column">
          <div className="settings-main" ref={content}>
            {terms.length > 0 ? (
              <section>
                <h3>{t("搜索结果")}</h3>
                {matches.length === 0 ? (
                  <p className="muted">{t("没有匹配的设置。")}</p>
                ) : (
                  matches.map((s) => (
                    <button
                      key={s.id}
                      className="settings-result"
                      onClick={() => navigate(s.id)}
                    >
                      <s.icon size={16} />
                      <span>
                        <strong>{t(s.label)}</strong>
                        <small>
                          {document.documentElement.lang === "en-US"
                            ? englishKeywords[s.id]
                            : s.words}
                        </small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))
                )}
              </section>
            ) : (
              <h3 className="settings-section-title">{t(section.label)}</h3>
            )}
            <div hidden={!!terms.length || tab !== "connection"}>
              <ConnectionSettings
                config={config}
                repo={repo}
                onDirty={setConnectionDirty}
                onSave={(value) => onSaved(value, true)}
              />
            </div>
            {!terms.length && tab === "appearance" && (
              <div className="form settings-form">
                <fieldset>
                  <legend>{t("阅读体验")}</legend>
                  <div className="settings-pair">
                    {choice("theme", "主题", themeNames)}
                    {choice("typography", "排版舒适度", {
                      compact: "紧凑",
                      standard: "标准",
                      large: "大字 · 宽行距",
                    })}
                    {choice("font", "正文字体", {
                      sans: "无衬线",
                      serif: "衬线",
                      mono: "等宽",
                    })}
                    {choice("locale", "界面语言", {
                      "zh-CN": "简体中文",
                      "en-US": "English (US)",
                    })}
                  </div>
                  {choice("view", "默认显示视图", viewNames)}
                </fieldset>
                <fieldset>
                  <legend>{t("会话背景")}</legend>
                  {draft.wallpaper.startsWith("data:") && (
                    <img
                      className="settings-wallpaper"
                      src={draft.wallpaper}
                      alt={t("自定义背景预览")}
                    />
                  )}
                  <div className="button-row">
                    <label className="secondary settings-upload">
                      {t("选择图片")}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label={t("上传自定义背景")}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          try {
                            edit("wallpaper", await loadWallpaper(file));
                          } catch (error) {
                            setError((error as Error).message);
                          }
                        }}
                      />
                    </label>
                    <button
                      className="secondary"
                      aria-pressed={draft.wallpaper === "bundled"}
                      onClick={() => edit("wallpaper", "bundled")}
                    >
                      {t("默认背景")}
                    </button>
                    <button
                      className="secondary"
                      aria-pressed={draft.wallpaper === "none"}
                      onClick={() => edit("wallpaper", "none")}
                    >
                      {t("无背景")}
                    </button>
                  </div>
                  <small className="muted">
                    {t(
                      "PNG、JPEG 或 WebP，最大 8 MB。图片压缩后随设置加密保存。",
                    )}
                  </small>
                </fieldset>
              </div>
            )}
            {!terms.length && tab === "privacy" && (
              <div className="form settings-form">
                <fieldset>
                  <legend>{t("默认翻译策略")}</legend>
                  <div className="settings-pair">
                    {choice("reviewMode", "上行发送方式", reviewNames)}
                    {choice(
                      "downstreamMode",
                      "新会话下行翻译",
                      downstreamNames,
                    )}
                  </div>
                </fieldset>
                <fieldset>
                  <legend>{t("敏感信息识别")}</legend>
                  <div className="settings-rules">
                    {Object.entries(optionalRules).map(([id, label]) => {
                      const key = id as keyof typeof optionalRules;
                      return (
                        <label className="checkbox" key={key}>
                          <input
                            type="checkbox"
                            checked={!draft.disabledRules.includes(key)}
                            onChange={(e) =>
                              edit(
                                "disabledRules",
                                e.target.checked
                                  ? draft.disabledRules.filter(
                                      (item) => item !== key,
                                    )
                                  : [...draft.disabledRules, key],
                              )
                            }
                          />
                          {t(label)}
                        </label>
                      );
                    })}
                  </div>
                  <small className="muted">
                    {t("凭证、私钥、JWT、带凭证 URL 和银行卡的检测始终开启。")}
                  </small>
                  <div className="settings-pair">
                    <label className="field">
                      {t("自定义敏感词")}
                      <textarea
                        rows={3}
                        placeholder={t("每行一个")}
                        value={words}
                        onChange={(e) => {
                          setWords(e.target.value);
                          setHits(undefined);
                          setFeedback("");
                        }}
                      />
                    </label>
                    <label className="field">
                      {t("白名单")}
                      <textarea
                        aria-label={t("白名单")}
                        rows={3}
                        placeholder={t("每行一个，完整匹配")}
                        value={allowed}
                        onChange={(e) => {
                          setAllowed(e.target.value);
                          setHits(undefined);
                          setFeedback("");
                        }}
                      />
                    </label>
                  </div>
                </fieldset>
                <fieldset>
                  <legend>{t("本地模拟测试")}</legend>
                  <label className="field">
                    {t("测试文本")}
                    <textarea
                      rows={3}
                      maxLength={12000}
                      value={sample}
                      onChange={(e) => {
                        setSample(e.target.value);
                        setHits(undefined);
                      }}
                    />
                  </label>
                  <button
                    className="secondary"
                    disabled={!!invalid || !sample.trim() || checkPending}
                    onClick={() => void simulate()}
                  >
                    {checkPending && <Busy />}
                    {t("测试当前规则")}
                  </button>
                  {hits !== undefined && (
                    <div role="status" className="settings-hits">
                      <strong>
                        {t("识别到")} {hits.length} {t("项")}
                      </strong>
                      {hits.map((hit) => (
                        <div key={hit.start + ":" + hit.end}>
                          {t(hit.label)} · {t("字符")} {hit.start + 1}–{hit.end}
                        </div>
                      ))}
                    </div>
                  )}
                  <small className="muted">
                    {t(
                      "使用当前表单规则，仅在 Folio 服务器上检测，测试文本不会进入会话或翻译服务。",
                    )}
                  </small>
                </fieldset>
              </div>
            )}
            {!terms.length && tab === "sandbox" && (
              <>
                <div className="settings-repo">{repo}</div>
                <SandboxManager
                  key={repo}
                  repo={repo}
                  notify={notify}
                  onDestroyed={onDestroyed}
                />
              </>
            )}
            {!terms.length && tab === "workflow" && (
              <div className="form settings-form">
                <fieldset>
                  <legend>{t("会话保留")}</legend>
                  <label className="field">
                    {t("保留天数")}
                    <input
                      type="number"
                      min="1"
                      max="730"
                      value={retention}
                      onChange={(e) => {
                        setRetention(e.target.value);
                        setFeedback("");
                      }}
                    />
                  </label>
                  <small className="muted">
                    {t(
                      "服务启动时清理过期的工作台会话。报告和沙箱卷单独保留。备份应同时保存数据库、settings.enc 与 vault.key；沙箱卷可能包含明文。",
                    )}
                  </small>
                </fieldset>
                <fieldset>
                  <legend>{t("快捷键")}</legend>
                  <dl className="settings-shortcuts">
                    <dt>{t("提交输入")}</dt>
                    <dd>
                      <kbd>Ctrl / ⌘ + Enter</kbd>
                    </dd>
                    <dt>{t("选择斜杠命令")}</dt>
                    <dd>
                      <kbd>↑ / ↓</kbd> <kbd>Enter</kbd>
                    </dd>
                    <dt>{t("关闭当前面板")}</dt>
                    <dd>
                      <kbd>Esc</kbd>
                    </dd>
                  </dl>
                </fieldset>
                <fieldset>
                  <legend>{t("当前会话的技能与 MCP")}</legend>
                  {extensions}
                </fieldset>
              </div>
            )}
            {!terms.length && tab !== "connection" && (invalid || error) && (
              <p className="error" role="alert">
                {t(invalid || error)}
              </p>
            )}
            {!terms.length && tab !== "connection" && feedback && (
              <p className="settings-success" role="status">
                {t(feedback)}
              </p>
            )}
          </div>
          {!terms.length &&
            ["appearance", "privacy", "workflow"].includes(tab) && (
              <div className="settings-save">
                <span>{prefsDirty ? t("有未保存的修改") : ""}</span>
                <button
                  className="primary"
                  disabled={!prefsDirty || !!invalid || saving}
                  onClick={() => void save()}
                >
                  {saving && <Busy />}
                  {t("保存偏好")}
                </button>
              </div>
            )}
        </div>
      </div>
      {confirm && (
        <div role="alert" className="settings-leave">
          <strong>{t("有未保存的修改，确定离开？")}</strong>
          <div className="button-row">
            <button className="secondary" onClick={() => setConfirm(false)}>
              {t("继续编辑")}
            </button>
            <button className="danger" onClick={onClose}>
              {t("放弃修改")}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
