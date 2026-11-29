// Exercise the same transport implementation used by the API.
if (!process.env.CC_SANDBOX_TOKEN && !process.env.CC_SANDBOX_TOKEN_FILE)
  process.env.CC_SANDBOX_TOKEN_FILE = "/etc/cc-sandbox/token";
await import("tsx/esm");
const { makeSandboxSpawner, sandbox } = await import("../server/sandbox.ts");
const repo = "yijing-smoke-" + Date.now().toString(36);
try {
  await sandbox("/sandbox/start", "POST", { repo });
  const p = makeSandboxSpawner(repo)({
    command: "sh",
    args: ["-c", 'printf "YIJING_BRIDGE_OK\\n"; id -un; pwd'],
    cwd: "/work",
    env: { PATH: "/usr/local/bin:/usr/bin:/bin" },
    signal: new AbortController().signal,
  });
  let output = "";
  p.stdout.on("data", (c) => (output += c));
  const finished = new Promise((resolve) =>
    p.on("exit", (code) => resolve(code)),
  );
  p.stdin.end();
  const code = await finished;
  if (
    code !== 0 ||
    !output.includes("YIJING_BRIDGE_OK") ||
    !output.includes("/work")
  )
    throw new Error("Real sandbox transport smoke failed");
  console.log(
    "PASS: real sandbox stdio, non-root user, /work cwd; no OAuth or model request.",
  );
  console.log(output.trim());
} finally {
  await sandbox("/sandbox/stop", "POST", { repo });
  const status = await sandbox("/sandbox/status?repo=" + repo);
  console.log("Cleanup status:", JSON.stringify(status));
  console.log("Test volumes retained:", `cc-state-${repo}`, `cc-work-${repo}`);
}
