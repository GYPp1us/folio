import { claudeEnv } from "./auth-config.ts";
import { makeSandboxSpawner } from "./sandbox.ts";

export function probeResult(
  code: number | null,
  output: string,
  stderr: string,
) {
  let result: {
    type?: string;
    subtype?: string;
    is_error?: boolean;
    result?: string;
    errors?: unknown;
    usage?: { output_tokens?: number };
  } = {};
  try {
    const parsed = JSON.parse(output.trim());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      result = parsed;
  } catch {
    /* Some CLI failures return plain diagnostics. */
  }
  if (
    code === 0 &&
    result.type === "result" &&
    result.subtype === "success" &&
    !result.is_error &&
    typeof result.result === "string" &&
    result.result.trim() &&
    Number(result.usage?.output_tokens) > 0
  )
    return { ok: true, message: "Claude 上游已完成无工具测试请求。" };
  // Classify locally. Raw CLI output may contain account or infrastructure details.
  const detail = [
    result.result,
    JSON.stringify(result.errors),
    output,
    stderr,
  ].join(" ");
  if (
    /\b(?:401|403)\b|unauthori[sz]ed|authentication_error|oauth.*(?:expired|invalid|revoked)|(?:invalid|revoked|expired).*token|subscription|billing|not logged in|please (?:run .*login|log in)|credit balance/i.test(
      detail,
    )
  )
    return {
      ok: false,
      message:
        "本机有登录记录，但上游拒绝授权。请检查订阅、令牌有效期或重新登录。",
    };
  if (/\b429\b|rate.limit|usage limit/i.test(detail))
    return { ok: false, message: "Claude 上游已限流，请稍后重试。" };
  if (/unknown option|unrecognized option/i.test(detail))
    return {
      ok: false,
      message: "沙箱中的 Claude Code 版本不支持隔离探测，请更新后重试。",
    };
  return {
    ok: false,
    message: "未获得上游模型回复。请检查沙箱网络、服务状态或稍后重试。",
  };
}
export async function probeClaude(repo: string) {
  const abort = AbortSignal.timeout(35000);
  const proc = makeSandboxSpawner(repo)({
    command: "claude",
    cwd: "/tmp",
    signal: abort,
    env: claudeEnv(repo),
    args: [
      "--print",
      "--safe-mode",
      "--tools",
      "",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--system-prompt",
      "Reply with OK only.",
      "Reply OK.",
    ],
  });
  let output = "",
    stderr = "";
  proc.stdout.on("data", (c) => {
    if (output.length < 65536) output += c.toString();
  });
  (proc as typeof proc & { stderr: NodeJS.ReadableStream }).stderr.on(
    "data",
    (c) => {
      if (stderr.length < 8192) stderr += c.toString();
    },
  );
  const complete = new Promise<number | null>((resolve) =>
    proc.once("exit", resolve),
  );
  proc.stdin.end();
  return probeResult(await complete, output, stderr);
}
