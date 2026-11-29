import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startServer, testDirectory } from "./server-helper.ts";
import { fakeServices } from "./fake-services.ts";
import { loadSettings } from "../server/settings.ts";
import { endpointKey } from "../server/provider-settings.ts";
import { probeResult } from "../server/claude-probe.ts";
import sharp from "sharp";

test("Claude 实测只承认实际推理成功，区分撤销授权、限流和网络不可用", () => {
  assert.equal(
    probeResult(
      0,
      JSON.stringify({
        type: "result",
        subtype: "success",
        result: "OK",
        usage: { output_tokens: 1 },
      }),
      "",
    ).ok,
    true,
  );
  assert.match(
    probeResult(
      1,
      JSON.stringify({
        is_error: true,
        result: "OAuth token has been revoked",
      }),
      "",
    ).message,
    /拒绝授权/,
  );
  assert.match(probeResult(1, "", "network unreachable").message, /网络/);
  assert.match(probeResult(1, "", "429 rate limit").message, /限流/);
  assert.equal(
    probeResult(0, JSON.stringify({ loggedIn: true }), "").ok,
    false,
  );
});

test("偏好在重启后生效，检测模拟、会话实扫及不可豁免的凭证规则一致", async () => {
  const dir = testDirectory(),
    fake = await fakeServices();
  const env = { APP_SKIP_SETUP: "1", CC_SANDBOX_URL: fake.base };
  let server = await startServer(dir, "", env);
  const call = async (
    path: string,
    body?: unknown,
    method = body ? "POST" : "GET",
  ) => {
    const res = await fetch(server.base + path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    const before = (await call("/sessions", { repo: "previous" })).data;
    const pending = (
      await call("/reviews", {
        sessionId: before.id,
        prompt: "内部计划",
        mode: "direct",
      })
    ).data;
    const secret = "sk-examplecredential123456789";
    const prefs = {
      theme: "light",
      typography: "large",
      font: "serif",
      locale: "en-US",
      view: "zh",
      reviewMode: "manual",
      downstreamMode: "manual",
      sensitiveWords: ["内部计划"],
      allowedWords: ["public@example.test", secret],
      disabledRules: ["PHONE"],
      retentionDays: 23,
    };
    const saved = await call("/preferences", prefs, "PATCH");
    assert.equal(saved.status, 200);
    assert.equal(saved.data.preferences.font, "serif");
    for (const bad of [
      { disabledRules: ["API_KEY"] },
      { retentionDays: 0 },
      { wallpaper: "https://unrelated.invalid/picture" },
    ]) {
      assert.equal((await call("/preferences", bad, "PATCH")).status, 400);
    }
    const text = "内部计划 public@example.test 13812345678 " + secret;
    const preview = (await call("/preferences/preview", { text })).data;
    assert.equal(
      (await call("/reviews/" + pending.id + "/prepare", {})).status,
      409,
    );
    assert.deepEqual(
      preview.findings.map((f: { kind: string }) => f.kind),
      ["CUSTOM", "API_KEY"],
    );
    const review = (
      await call("/reviews", { sessionId: before.id, prompt: text })
    ).data;
    assert.deepEqual(
      review.findings.map((f: { kind: string }) => f.kind),
      ["CUSTOM", "API_KEY"],
    );
    assert.equal(review.findings[1].secret, true);
    assert.ok(
      !readFileSync(join(dir, "settings.enc")).includes(
        Buffer.from("内部计划"),
      ),
    );
    await server.stop();
    server = await startServer(dir, "", env);
    const after = (await call("/sessions", { repo: "next" })).data;
    assert.equal(after.downstreamMode, "manual");
    assert.equal(
      (await call("/sessions")).data.find(
        (s: { id: string }) => s.id === before.id,
      ).downstreamMode,
      "messages",
    );
    assert.equal((await call("/config")).data.preferences.locale, "en-US");
    assert.equal((await call("/config")).data.retentionDays, 23);
  } finally {
    await server.stop();
    await fake.close();
  }
});

test("文本和视觉探针只向对应端点提供密钥，改址保存时清除旧凭证", async () => {
  const received: {
    path: string;
    authorization: string | undefined;
    vision: boolean;
  }[] = [];
  const provider = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const data = JSON.parse(body);
      const vision = Array.isArray(data.messages[1].content);
      received.push({
        path: req.url!,
        authorization: req.headers.authorization,
        vision,
      });
      let description = "Hello __YJ_TEST_ABC__";
      if (vision) {
        const encoded = data.messages[1].content[1].image_url.url.split(",")[1];
        const rgb = await sharp(Buffer.from(encoded, "base64"))
          .removeAlpha()
          .raw()
          .toBuffer();
        description =
          rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 255 ? "Blue" : "Other";
      }
      res.end(
        JSON.stringify({ choices: [{ message: { content: description } }] }),
      );
    });
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  const base =
    "http://127.0.0.1:" + (provider.address() as { port: number }).port;
  const dir = testDirectory();
  const server = await startServer(dir, "", {
    APP_SKIP_SETUP: "1",
    TRANSLATOR_URL: base + "/old",
    TRANSLATOR_API_KEY: "old-test-key",
    VISION_TRANSLATOR_URL: base + "/vision",
    VISION_TRANSLATOR_KEY: "old-vision-test",
  });
  const request = async (route: string, body: unknown) => {
    const res = await fetch(server.base + route, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200, JSON.stringify(await res.json()));
  };
  try {
    const draft = { translatorModel: "test", translatorUrl: base + "/new" };
    await request("/setup/check", { ...draft, kind: "translator" });
    await request("/setup/check", {
      ...draft,
      kind: "vision",
      visionModel: "test",
      visionUrl: base + "/new-vision",
      translatorKey: "new-text-test",
    });
    await request("/setup/check", {
      ...draft,
      kind: "vision",
      visionModel: "test",
      visionUrl: "",
      translatorKey: "new-text-test",
    });
    assert.deepEqual(
      received.map((r) => [r.path, r.authorization, r.vision]),
      [
        ["/new/chat/completions", undefined, false],
        ["/new-vision/chat/completions", undefined, true],
        ["/new/chat/completions", "Bearer new-text-test", true],
      ],
    );
    await request("/config", { ...draft, visionUrl: base + "/new-vision" });
    assert.equal(loadSettings(dir).translateKey, "");
    assert.equal(loadSettings(dir).visionKey, "");
    assert.equal(
      endpointKey(base + "/old/", base + "/old", undefined, "saved"),
      "saved",
    );
  } finally {
    await server.stop();
    provider.closeAllConnections();
    await new Promise<void>((r) => provider.close(() => r()));
  }
});
