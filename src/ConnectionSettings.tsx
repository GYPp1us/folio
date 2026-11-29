import { t } from "./i18n";
import { useEffect, useState } from "react";
import { Cable, CheckCircle2, ScanEye } from "lucide-react";
import type { PublicConfig } from "../shared/types";
import { api, Busy } from "./ui";
import { SandboxLoginPanel } from "./SandboxLoginPanel";

function fields(config: PublicConfig) {
  return {
    translatorUrl: config.translatorUrl,
    translatorModel: config.translator,
    translatorProtocol: config.translatorProtocol,
    translatorKey: "",
    oauthToken: "",
    visionUrl: config.visionUrl || "",
    visionModel: config.visionModel || "",
    visionKey: "",
  };
}
function validUrl(raw: string) {
  if (!raw) return true;
  try {
    const url = new URL(raw);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
export function ConnectionSettings({
  config,
  repo,
  onDirty,
  onSave,
}: {
  config: PublicConfig;
  repo: string;
  onDirty: (value: boolean) => void;
  onSave: (value: PublicConfig) => void;
}) {
  const [draft, setDraft] = useState(() => fields(config));
  const [busy, setBusy] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const dirty = JSON.stringify(fields(config)) !== JSON.stringify(draft);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const update = (key: keyof typeof draft, value: string) => {
    setMessage("");
    setError("");
    setDraft((last) => ({
      ...last,
      [key]: value,
      ...(key === "translatorUrl"
        ? { translatorKey: "", ...(!last.visionUrl ? { visionKey: "" } : {}) }
        : {}),
      ...(key === "visionUrl" ? { visionKey: "" } : {}),
    }));
  };
  const invalid =
    !validUrl(draft.translatorUrl) || !validUrl(draft.visionUrl)
      ? "请输入完整的 HTTP(S) 接口地址，移除用户信息、查询参数和片段。"
      : !draft.translatorUrl || !draft.translatorModel.trim()
        ? "请填写翻译地址和模型。"
        : "";
  const field = (
    key: keyof typeof draft,
    title: string,
    type = "text",
    placeholder = "",
  ) => (
    <label className="field">
      {t(title)}
      <input
        type={type}
        autoComplete="off"
        value={draft[key]}
        placeholder={t(placeholder)}
        onChange={(e) => update(key, e.target.value)}
        maxLength={type === "password" ? 8192 : type === "url" ? 2048 : 128}
      />
    </label>
  );
  async function perform(action: string) {
    setBusy(action);
    setMessage("");
    setError("");
    try {
      if (action === "save") {
        const saved = await api<PublicConfig>("/config", draft);
        setDraft(fields(saved));
        onSave(saved);
        setMessage("连接配置已加密保存。");
      } else if (action === "claude") {
        const result = await api<{ ok: boolean; message: string }>(
          "/connections/claude/check",
          { repo },
        );
        if (!result.ok) throw new Error(result.message);
        setMessage(result.message);
      } else {
        const result = await api<{ message: string }>("/setup/check", {
          ...draft,
          kind: action,
        });
        setMessage(result.message);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  const sameText = draft.translatorUrl === config.translatorUrl;
  const sameVision =
    (draft.visionUrl || draft.translatorUrl) ===
    (config.visionUrl || config.translatorUrl);
  return (
    <div className="form settings-form">
      <fieldset disabled={!!busy}>
        <legend>{t("Claude 授权")}</legend>
        {field(
          "oauthToken",
          "长期 OAuth token",
          "password",
          config.oauthConfigured ? t("已配置，留空保留") : "claude setup-token",
        )}
        <small className="muted">
          {t("检测授权会发送一次固定的无工具短请求，使用少量模型额度。")}
        </small>
        {repo && (
          <>
            <button
              className="secondary"
              disabled={!!draft.oauthToken}
              onClick={() => void perform("claude")}
            >
              <CheckCircle2 size={14} />
              {t("检测已保存授权")}
            </button>
            {draft.oauthToken && (
              <small className="muted">{t("保存新 token 后即可检测。")}</small>
            )}
            <SandboxLoginPanel
              repo={repo}
              onChanged={() => setMessage("已更新沙箱登录方式。")}
            />
          </>
        )}
      </fieldset>
      <fieldset disabled={!!busy}>
        <legend>{t("文本翻译")}</legend>
        {field(
          "translatorUrl",
          "翻译接口",
          "url",
          "https://provider.example/v1",
        )}
        <div className="settings-pair">
          {field("translatorModel", "翻译模型")}
          {field(
            "translatorKey",
            "翻译 API Key",
            "password",
            sameText && config.translatorKeyConfigured
              ? t("已配置，留空保留")
              : t("此地址的密钥（可选）"),
          )}
        </div>
        {!sameText && (
          <p className="muted">
            {t("新地址仅使用在此重新填写的密钥。留空时以匿名方式连接。")}
          </p>
        )}
        <label className="field">
          {t("关闭翻译思考的接口协议")}
          <select
            value={draft.translatorProtocol}
            onChange={(e) => update("translatorProtocol", e.target.value)}
          >
            <option value="auto">{t("按接口与模型识别")}</option>
            <option value="openai">OpenAI · none</option>
            <option value="off">{t("网关 · off")}</option>
            <option value="thinking">DeepSeek / GLM · disabled</option>
            <option value="qwen">Qwen / Ollama · false</option>
          </select>
        </label>
        <button
          className="secondary"
          disabled={!!invalid}
          onClick={() => void perform("translator")}
        >
          <Cable size={14} />
          {t("测试翻译连接")}
        </button>
      </fieldset>
      <fieldset disabled={!!busy}>
        <legend>{t("视觉翻译")}</legend>
        {field("visionUrl", "视觉接口", "url", "留空使用文本翻译接口")}
        <div className="settings-pair">
          {field("visionModel", "视觉模型", "text", "留空使用文本翻译模型")}
          {field(
            "visionKey",
            "视觉 API Key",
            "password",
            sameVision && config.visionKeyConfigured
              ? t("已配置，留空保留")
              : t("专用密钥（可选）"),
          )}
        </div>
        <p className="muted">
          {t(
            "使用内置测试图片验证视觉模型。图片输出可翻译，用户附件只发送至会话。",
          )}
        </p>
        <button
          className="secondary"
          disabled={!!invalid}
          onClick={() => void perform("vision")}
        >
          <ScanEye size={14} />
          {t("测试视觉连接")}
        </button>
      </fieldset>
      {(invalid || error) && (
        <p role="alert" className="error">
          {t(invalid || error)}
        </p>
      )}
      {message && (
        <p className="settings-success" role="status">
          {t(message)}
        </p>
      )}
      <div className="settings-save">
        <button
          className="primary"
          disabled={!!invalid || !dirty || !!busy}
          onClick={() => void perform("save")}
        >
          {busy && <Busy />}
          {t("保存连接")}
        </button>
      </div>
    </div>
  );
}
