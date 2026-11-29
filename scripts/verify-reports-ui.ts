import assert from "node:assert/strict";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { Store } from "../server/store.ts";
import { Reports } from "../server/reports.ts";
import { localizeInline } from "../server/media.ts";
import { startServer, testDirectory } from "../tests/server-helper.ts";
import { fakeServices } from "../tests/fake-services.ts";

// The browser exercises Folio's real authenticated content and streaming proxy routes.
// Only the container-side web service, gateway and SDK/translator are local fixtures.
const staticHtml =
  '<!doctype html><html><head><meta charset="utf-8"><style>body{font:16px system-ui;color:#283835;margin:6%;background:#fafbf8}h1{font-size:2em}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccd4c9;padding:.8em;text-align:left}</style></head><body><h1>Weekly audit</h1><p>Release readiness</p><table><tr><th>Stage</th><th>Result</th></tr><tr><td>Build</td><td>Passed</td></tr></table></body></html>';
const labels: Record<string, string> = {
  "Weekly audit": "每周审阅",
  "Release readiness": "发布准备度",
  Stage: "阶段",
  Result: "结果",
  Build: "构建",
  Passed: "通过",
};
const translated = Object.fromEntries(
  Object.entries(localizeInline(staticHtml).catalog).map(([key, value]) => [
    key,
    labels[value] || value,
  ]),
);
const directory = testDirectory(),
  store = new Store(directory),
  reports = new Reports(store);
const session = store.create("studio"),
  runId = randomUUID(),
  createdAt = new Date().toISOString();
store.add(session.id, {
  role: "user",
  original: "Publish the weekly report",
  chinese: "发布本周报告",
  runId,
});
store.add(session.id, {
  role: "assistant",
  original: "The report and preview service are ready.",
  chinese: "报告和预览服务均已就绪。",
  runId,
});
const snapshot = reports.snapshot(
  {
    id: randomUUID(),
    sessionId: session.id,
    repo: session.repo,
    runId,
    createdAt,
    kind: "static",
    state: "ready",
    title: "每周审阅",
    entry: "index.html",
    translationState: "done",
    translatedCatalog: translated,
  },
  {
    "index.html": Buffer.from(staticHtml).toString("base64"),
    "metrics.json": Buffer.from('{"passed":true}').toString("base64"),
  },
);
let expiry = Math.floor(Date.now() / 1000) + 7200,
  alive = true,
  logCalls = 0;
const service = reports.save({
  id: randomUUID(),
  sessionId: session.id,
  repo: session.repo,
  runId,
  createdAt,
  kind: "service",
  state: "running",
  title: "预览服务",
  entry: "index.html",
  expiresAt: new Date(expiry * 1000).toISOString(),
  translationState: "done",
  translatedCatalog: translated,
});
await reports.translate(snapshot.id);
store.close();
const target = http.createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(staticHtml);
});
const bridge = http.createServer(async (req, res) => {
  let data = "";
  for await (const chunk of req) data += chunk;
  const args = JSON.parse(data);
  assert.equal(args.id, service.id);
  assert.equal(req.headers.authorization, "Bearer test-sandbox-token");
  if (req.url === "/renew") {
    assert.equal(args.expected, expiry);
    expiry += 7200;
  }
  if (req.url === "/stop") alive = false;
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify(
      req.url === "/logs"
        ? { text: "INFO ready\nWARN slow request " + ++logCalls }
        : { state: alive ? "running" : "stopped", expiresAt: expiry },
    ),
  );
});
const sockets = new Set<import("node:stream").Duplex>();
bridge.on("connect", (req, socket, head) => {
  assert.equal(req.url, "/" + service.id);
  sockets.add(socket);
  socket.on("error", () => {});
  socket.on("close", () => sockets.delete(socket));
  const upstream = net.connect(
    (target.address() as AddressInfo).port,
    "127.0.0.1",
    () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    },
  );
  upstream.on("error", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
});
const listen = (server: http.Server) =>
  new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
await listen(target);
await listen(bridge);
const fake = await fakeServices();
const server = await startServer(directory, "", {
  APP_SKIP_SETUP: "1",
  CC_SANDBOX_URL: fake.base,
  TRANSLATOR_URL: fake.base,
  TRANSLATOR_API_KEY: "local-test",
  REPORT_GATEWAY_URL:
    "http://127.0.0.1:" + (bridge.address() as AddressInfo).port,
});
const origin = server.base.slice(0, -4),
  screenshotDir = process.env.FOLIO_SCREENSHOT_DIR || ".runtime/report-visuals";
mkdirSync(screenshotDir, { recursive: true });
let browser: Browser | undefined;
try {
  const windowsEdge =
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  const executablePath =
    process.env.BROWSER_EXECUTABLE ||
    process.env.CHROMIUM_PATH ||
    (existsSync(windowsEdge) ? windowsEdge : undefined);
  browser = await chromium.launch({ executablePath, headless: true });
  for (const mobile of [false, true])
    for (const theme of ["light", "dark"]) {
      const label = (mobile ? "mobile" : "desktop") + "-" + theme;
      const context = await browser.newContext({
        viewport: mobile
          ? { width: 393, height: 852 }
          : { width: 1440, height: 1000 },
        colorScheme: theme as "light" | "dark",
        hasTouch: mobile,
      });
      await context.addInitScript((theme) => {
        if (window.top === window) localStorage.setItem("folio-theme", theme);
      }, theme);
      const page = await context.newPage(),
        errors: string[] = [];
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => errors.push(e.message));
      // Start with the conversation in a fresh browser context. Visiting the
      // standalone library first can conceal a missing lazy-chunk stylesheet.
      await page.goto(origin + "/?session=" + session.id);
      const firstCard = page
        .locator(".publication-card")
        .filter({ hasText: snapshot.title });
      await firstCard.waitFor();
      assert.equal(
        await firstCard.evaluate(
          (card) =>
            getComputedStyle(card.closest(".publication-cards")!).display,
        ),
        "grid",
      );
      await firstCard.click();
      const firstCanvas = page.getByRole("complementary", {
        name: "上下文画布",
      });
      const firstFrame = firstCanvas
        .locator(".publication-frame-slot iframe")
        .first();
      await firstFrame.waitFor();
      assert.equal(
        await firstFrame.evaluate((frame) => getComputedStyle(frame).position),
        "absolute",
      );
      assert.equal(
        await firstCanvas
          .locator(".publication-stage")
          .evaluate((stage) => getComputedStyle(stage).display),
        "grid",
      );
      await firstCanvas.getByRole("button", { name: "关闭画布" }).click();
      await page.goto(origin + "/report");
      await page.locator(".publication-row").first().waitFor();
      assert.equal(await page.getAttribute("html", "data-theme"), theme);
      await page.getByRole("combobox", { name: /仓库/ }).selectOption("studio");
      await page.getByRole("combobox", { name: /类型/ }).selectOption("static");
      await page.getByRole("combobox", { name: /状态/ }).selectOption("ready");
      await page.getByRole("searchbox", { name: "搜索发布" }).fill("每周");
      assert.equal(await page.locator(".publication-row").count(), 1);
      await page.screenshot({
        path: join(screenshotDir, label + "-library.png"),
      });
      await page.locator(".publication-row").click();
      const first = page.frameLocator(".publication-pane iframe").first();
      await first.getByRole("heading", { name: "每周审阅" }).waitFor();
      await page.getByRole("button", { name: "原文", exact: true }).click();
      await first.getByRole("heading", { name: "Weekly audit" }).waitFor();
      for (const [name, width] of [
        ["桌面", 1280],
        ["平板", 820],
        ["手机", 390],
      ] as const) {
        await page.getByRole("button", { name: name + "视口" }).click();
        assert.equal(
          await page
            .locator(".publication-pane iframe")
            .evaluate((f: HTMLIFrameElement) => f.style.width),
          width + "px",
        );
      }
      await page.getByRole("button", { name: "双语", exact: true }).click();
      await first.getByRole("heading", { name: "每周审阅" }).waitFor();
      await page
        .frameLocator(".publication-pane iframe")
        .last()
        .getByRole("heading", { name: "Weekly audit" })
        .waitFor();
      assert.equal(
        await page.locator("iframe").first().getAttribute("sandbox"),
        "allow-scripts allow-forms allow-downloads",
      );
      await page.getByRole("button", { name: "全屏预览" }).click();
      await page.getByRole("button", { name: "退出全屏" }).click();
      await page.getByRole("button", { name: "刷新预览" }).click();
      await page.getByText("预览已刷新", { exact: true }).waitFor();
      const download = page.waitForEvent("download");
      await page.getByRole("link", { name: "下载静态快照 ZIP" }).click();
      assert.match((await download).suggestedFilename(), /\.zip$/);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: join(screenshotDir, label + "-bilingual.png"),
      });
      await page.goto(origin + "/report/" + service.id + "/");
      await page
        .frameLocator("iframe")
        .getByRole("heading", { name: "每周审阅" })
        .waitFor();
      await page.getByRole("button", { name: "日志", exact: true }).click();
      const logs = page.getByRole("region", { name: "服务日志" }),
        pre = logs.locator("pre");
      await pre.getByText(/WARN slow request/).waitFor();
      const previous = await pre.textContent();
      await page.waitForFunction(
        (last) =>
          document.querySelector(".publication-logs pre")?.textContent !== last,
        previous,
      );
      await page.getByRole("searchbox", { name: "过滤服务日志" }).fill("WARN");
      assert.doesNotMatch(await pre.innerText(), /INFO/);
      await page.getByRole("checkbox", { name: "自动跟随" }).uncheck();
      await page.getByRole("button", { name: "复制日志" }).click();
      await page.getByText("已复制", { exact: true }).waitFor();
      const before = expiry;
      await page.getByRole("button", { name: "续期", exact: true }).click();
      await page.getByText("服务有效期已更新", { exact: true }).waitFor();
      assert.equal(expiry, before + 7200);
      await page.screenshot({
        path: join(screenshotDir, label + "-service.png"),
      });
      await page.goto(origin + "/?session=" + session.id);
      for (const publication of [snapshot, service]) {
        await page
          .locator(".publication-card")
          .filter({ hasText: publication.title })
          .click();
        const canvas = page.getByRole("complementary", { name: "上下文画布" });
        await canvas
          .getByRole("heading", { name: publication.title, exact: true })
          .waitFor();
        await canvas.getByRole("button", { name: "手机视口" }).click();
        await canvas.getByRole("button", { name: "双语", exact: true }).click();
        await canvas
          .frameLocator("iframe")
          .first()
          .getByRole("heading", { name: "每周审阅" })
          .waitFor();
        await canvas
          .frameLocator("iframe")
          .last()
          .getByRole("heading", { name: "Weekly audit" })
          .waitFor();
        if (publication === snapshot)
          await page.screenshot({
            path: join(screenshotDir, label + "-canvas.png"),
          });
        await canvas.getByRole("button", { name: "关闭画布" }).click();
        await canvas.waitFor({ state: "hidden" });
      }
      if (mobile && theme === "dark") {
        await page.goto(origin + "/report/" + service.id + "/");
        await page.getByRole("button", { name: "停止", exact: true }).click();
        await page
          .getByRole("button", { name: "确认停止", exact: true })
          .click();
        const reopen = page.getByRole("link", { name: "在原会话重开" });
        await reopen.waitFor();
        assert.equal(
          await reopen.getAttribute("href"),
          "/?session=" + session.id + "&reopenReport=" + service.id,
        );
        await reopen.click();
        await page.waitForFunction(() =>
          [...document.querySelectorAll("textarea")].some((input) =>
            input.value.includes("重新发布临时服务"),
          ),
        );
        const other = await (
          await context.request.post(server.base + "/sessions", {
            data: { repo: "other" },
          })
        ).json();
        const untouched = JSON.stringify({
          text: "Keep this draft",
          attachments: [],
        });
        await page.evaluate(
          ({ id, draft }) =>
            localStorage.setItem("folio-draft:v1:" + id, draft),
          { id: other.id, draft: untouched },
        );
        assert.ok(
          (
            await context.request.delete(
              server.base + "/sessions/" + session.id,
            )
          ).ok(),
        );
        // An old reopen link returns to its report, and cannot stage a prompt
        // in the unrelated fallback session.
        await page.goto(
          origin + "/?session=" + session.id + "&reopenReport=" + service.id,
        );
        await page.waitForURL(origin + "/report/" + service.id + "/");
        await page
          .getByText("原会话已删除，无法在原上下文中重开服务。", {
            exact: true,
          })
          .waitFor();
        assert.equal(
          await page.getByRole("link", { name: "在原会话重开" }).count(),
          0,
        );
        assert.equal(
          await page.evaluate(
            (id) => localStorage.getItem("folio-draft:v1:" + id),
            other.id,
          ),
          untouched,
        );
        assert.ok(
          (
            await context.request.patch(server.base + "/preferences", {
              data: { locale: "en-US" },
            })
          ).ok(),
        );
        await page.reload();
        await page
          .getByText(
            "The original session was deleted. This service cannot be reopened in that context.",
            { exact: true },
          )
          .waitFor();
        assert.ok(
          (
            await context.request.patch(server.base + "/preferences", {
              data: { locale: "zh-CN" },
            })
          ).ok(),
        );
        await page.goto(origin + "/report/" + service.id + "/");
        await page
          .getByRole("button", { name: "删除 " + service.title })
          .click();
        await page.getByRole("button", { name: "确认删除" }).click();
        await page.waitForURL(origin + "/report");
        assert.equal(
          (
            await context.request.get(server.base + "/reports/" + service.id)
          ).status(),
          404,
        );
        await page.goto(origin + "/report/" + snapshot.id + "/");
        await page
          .getByRole("button", { name: "删除 " + snapshot.title })
          .click();
        await page.getByRole("button", { name: "确认删除" }).click();
        await page.waitForURL(origin + "/report");
        await page.getByText("还没有发布记录").waitFor();
      }
      assert.deepEqual(errors, []);
      await context.close();
      console.log(
        "PASS",
        label,
        "filters, viewport scaling, sandboxed bilingual frames, fullscreen, refresh, snapshot download, live service logs and renewal",
      );
    }
} finally {
  await browser?.close();
  await server.stop();
  await fake.close();
  for (const socket of sockets) socket.destroy();
  for (const endpoint of [target, bridge]) {
    endpoint.closeAllConnections();
    await new Promise<void>((resolve) => endpoint.close(() => resolve()));
  }
}
