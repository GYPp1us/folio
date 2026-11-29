import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";
import { Store } from "../server/store.ts";
import { startServer, testDirectory } from "../tests/server-helper.ts";
import { fakeServices } from "../tests/fake-services.ts";
import type { TraceBlock } from "../shared/types.ts";

// Encrypted local history plus a streaming SDK/translation fixture. The browser
// navigates the same Folio entry point, APIs and isolated iframes as a user.
const directory = testDirectory(),
  store = new Store(directory);
const session = store.create("folio-render"),
  live = store.create("folio-stream");
const runId = randomUUID();
session.title = "核对代码与运行结果";
store.save(session);
for (let i = 0; i < 54; i++)
  store.add(live.id, {
    role: i % 2 ? "assistant" : "user",
    original: "History entry " + i,
    chinese: "历史消息 " + i,
  });
store.add(session.id, {
  role: "user",
  original: "Check the build and interface.",
  chinese: "核对构建与交互。",
  runId,
  sdkUuid: randomUUID(),
});
const trace = (
  kind: TraceBlock["kind"],
  title: string,
  original: string,
  data: Partial<TraceBlock> = {},
) =>
  store.saveBlock({
    id: randomUUID(),
    sessionId: session.id,
    runId,
    kind,
    title,
    original,
    createdAt: new Date().toISOString(),
    translationState: "none",
    ...data,
  });
const tool = (
  name: string,
  input: Record<string, unknown>,
  out: string,
  data: Record<string, unknown> = {},
  parentToolId?: string,
) => {
  const toolId = randomUUID();
  trace("tool", name, name, { toolId, parentToolId, data: { name, input } });
  trace("tool_result", "工具结果", out, { toolId, parentToolId, data });
  return toolId;
};
const thought = trace("thinking", "思考", "Read the build output.");
const agent = tool(
  "Agent",
  {
    description: "验收构建",
    subagent_type: "Reviewer",
    prompt: "Check build status.",
  },
  "Two checks passed.",
);
tool(
  "Bash",
  { command: "npm run build" },
  "build complete",
  { exitCode: 0 },
  agent,
);
tool("Bash", { command: "npm test" }, "Exit code 7\nSmoke check failed.", {
  isError: true,
  exitCode: 7,
});
tool(
  "TodoWrite",
  {
    todos: [
      { content: "检查构建", status: "completed" },
      { content: "核对输出", status: "in_progress" },
    ],
  },
  "Updated plan",
);
const report = [
  "The component is ready.",
  [
    "```typescript",
    ...Array.from({ length: 23 }, (_, i) => `const line${i + 1} = ${i + 1};`),
    "```",
  ].join("\n"),
  '```svg\n<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><text x="4" y="24">Chart 42</text></svg>\n```',
  "```html\n<section><h2>Build results</h2><button onclick=\"this.textContent='Verified'\">Verify</button></section>\n```",
].join("\n\n");
store.add(session.id, {
  role: "assistant",
  runId,
  original: report,
  chinese: "",
});
store.close();
const chunks = Array.from(
  { length: 36 },
  (_, i) => "Stream line " + i + ".\n\n",
);
const fake = await fakeServices({
  trace: true,
  planSteps: [
    { content: "读取历史", status: "completed" },
    { content: "输出进度", status: "in_progress" },
  ],
  streamChunks: chunks,
  streamPauseMs: 135,
  reply: chunks.join(""),
});
const server = await startServer(directory, "", {
  APP_SKIP_SETUP: "1",
  CC_SANDBOX_URL: fake.base,
  TRANSLATOR_URL: fake.base,
  TRANSLATOR_API_KEY: "fixture",
  CLAUDE_CODE_OAUTH_TOKEN: "fixture",
});
const origin = server.base.slice(0, -4);
const executablePath =
  process.env.BROWSER_EXECUTABLE ||
  [
    process.env.CHROMIUM_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
  ].find((path) => path && existsSync(path));
const screenshots =
  process.env.FOLIO_SCREENSHOTS || ".runtime/session-screenshots";
mkdirSync(screenshots, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
async function reveal(page: Page, locator: Locator) {
  const scroller = page.locator("[data-virtuoso-scroller]");
  if (!(await locator.count())) {
    const height = await scroller.evaluate((el) => el.scrollHeight);
    for (let y = 0; y <= height + 350; y += 300) {
      await scroller.evaluate((el, top) => el.scrollTo(0, top), y);
      await page.waitForTimeout(65);
      if (await locator.count()) break;
    }
  }
  await locator.first().scrollIntoViewIfNeeded({ timeout: 5000 });
}
try {
  for (const mobile of [false, true])
    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({
        viewport: mobile
          ? { width: 390, height: 844 }
          : { width: 1440, height: 900 },
        hasTouch: mobile,
        colorScheme: theme,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      try {
        await page.goto(origin + "/?session=" + session.id);
        const scroller = page.locator("[data-virtuoso-scroller]");
        await scroller.waitFor();
        if ((await page.getAttribute("html", "data-theme")) !== theme) {
          if (mobile)
            await page.getByRole("button", { name: "打开导航" }).click();
          await page.getByRole("button", { name: "黑色主题" }).click();
          await page.waitForFunction(
            (theme) => document.documentElement.dataset.theme === theme,
            theme,
          );
          if (mobile)
            await page.getByRole("button", { name: "关闭导航" }).click();
        }
        // Lock the reading position before traversing expanded virtualized history.
        await scroller.dispatchEvent("wheel", { deltaY: -180 });
        const summary = page.getByRole("button", { name: /展开执行过程/ });
        await reveal(page, summary);
        await summary.click();
        const agentCard = page.locator(".tool-agent");
        await reveal(page, agentCard);
        await agentCard.locator(":scope > details > summary").click();
        await agentCard.locator(".agent-assignment").waitFor();
        assert.match(
          await agentCard.innerText(),
          /子代理产出[\s\S]*Two checks passed/,
        );
        const good = page.locator(".tool-command.subagent.execution-card");
        await reveal(page, good);
        await good.locator(":scope > details > summary").click();
        await good.locator(".terminal-output").waitFor();
        assert.match(await good.innerText(), /验收构建 的执行步骤/);
        assert.match(await good.innerText(), /成功 · 0[\s\S]*build complete/);
        const bad = page.locator(".execution-card.tool-command:not(.subagent)");
        await reveal(page, bad);
        await bad.locator(":scope > details > summary").click();
        await bad.locator(".terminal-output").waitFor();
        assert.match(
          await bad.innerText(),
          /失败 · 7[\s\S]*Smoke check failed/,
        );
        const translateButton = bad.locator(":scope > .block-translate");
        if (await translateButton.count()) {
          const status = await bad.locator("summary .tool-state").boundingBox();
          const translate = await translateButton.boundingBox();
          assert.ok(
            status && translate && status.x + status.width <= translate.x,
            "Command status and translation control must both be readable",
          );
        }
        await page.screenshot({
          path: join(
            screenshots,
            (mobile ? "mobile" : "desktop") + "-" + theme + "-execution.png",
          ),
        });
        const thinking = page.locator(
          '[data-block-id="' + thought.id + '"] .execution-card',
        );
        await reveal(page, thinking);
        if (
          await thinking.getByRole("button", { name: "翻译为中文" }).count()
        ) {
          await thinking.getByRole("button", { name: "翻译为中文" }).click();
          await thinking
            .getByRole("button", { name: "翻译为中文" })
            .waitFor({ state: "detached" });
        }
        await thinking.locator(":scope > details > summary").click();
        await page
          .locator(".view-switch")
          .getByRole("button", { name: "双语" })
          .click();
        assert.match(await thinking.innerText(), /已完成：[\s\S]*原文/);
        const plan = page.locator(".tool-plan");
        await reveal(page, plan);
        await plan.locator(":scope > details > summary").click();
        await plan.locator(".plan-steps").waitFor();
        assert.equal(
          await plan.locator(".plan-steps li[data-status=completed]").count(),
          1,
        );
        assert.equal(
          await plan.locator(".plan-steps li[data-status=in_progress]").count(),
          1,
        );
        const code = page
          .locator(".transcript-message.assistant .source-block")
          .first();
        await reveal(page, code);
        await code.getByRole("button", { name: /展开其余/ }).click();
        assert.match(await code.innerText(), /line23 = 23/);
        await code.getByRole("button", { name: "在画布阅读代码" }).click();
        const canvas = page.getByRole("complementary", { name: "上下文画布" });
        await canvas.locator(".source-block").waitFor();
        await canvas.getByRole("button", { name: "关闭画布" }).click();
        const svg = page
          .locator(".rich-media")
          .filter({ has: page.locator("img") })
          .first();
        await reveal(page, svg);
        await svg.getByRole("button", { name: "放大" }).click();
        await canvas.locator("img.output-image").waitFor();
        await canvas.getByRole("button", { name: "关闭画布" }).click();
        const html = page
          .locator(".rich-media")
          .filter({ has: page.locator("iframe") })
          .first();
        await reveal(page, html);
        assert.equal(
          await html.locator("iframe").getAttribute("sandbox"),
          "allow-scripts",
        );
        await html
          .frameLocator("iframe")
          .getByRole("button", { name: "Verify" })
          .click();
        await html
          .frameLocator("iframe")
          .getByRole("button", { name: "Verified" })
          .waitFor();
        await html.getByRole("button", { name: "放大" }).click();
        await canvas.locator("iframe").waitFor();
        await page.screenshot({
          path: join(
            screenshots,
            (mobile ? "mobile" : "desktop") + "-" + theme + "-media.png",
          ),
        });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
        );
        if (mobile && theme === "dark") {
          await canvas.getByRole("button", { name: "关闭画布" }).click();
          const check = page.getByRole("button", {
            name: "检查点",
            exact: true,
          });
          await reveal(page, check);
          await check.click();
          await canvas.getByText("README.md", { exact: true }).waitFor();
          const before = fake.controls.filter(
            (c) => c.subtype === "rewind_files",
          ).length;
          await canvas.getByRole("button", { name: "回滚到此处" }).click();
          assert.equal(
            fake.controls.filter((c) => c.subtype === "rewind_files").length,
            before,
          );
          await canvas.getByRole("button", { name: "确认回滚文件" }).click();
          await canvas.getByText("文件已恢复到此检查点。").waitFor();
          const rewinds = fake.controls.filter(
            (c) => c.subtype === "rewind_files",
          );
          assert.equal(rewinds.length, before + 1);
          assert.equal(rewinds.at(-1)?.dry_run, false);
        }
        assert.deepEqual(errors, []);
        console.log(
          "PASS",
          mobile ? "390x844" : "1440x900",
          theme,
          "subagent, command success/failure, plan, block translation, long code, image and iframe canvas",
        );
      } finally {
        await context.close();
      }
    }
  const page = await browser.newPage();
  await page.goto(origin + "/?session=" + live.id);
  const input = page.locator(".composer textarea");
  await input.fill("Stream progress.");
  await page.getByRole("button", { name: "发送任务" }).click();
  const receiving = page.getByText("正在接收", { exact: true });
  await receiving.first().waitFor();
  const activePlan = page.locator(".live-plan");
  await activePlan.locator("summary").click();
  assert.match(await activePlan.innerText(), /1\/2/);
  await activePlan
    .locator('[data-status="in_progress"]')
    .filter({ hasText: "输出进度" })
    .waitFor();
  await activePlan.locator("summary").click();
  const scroll = page.locator("[data-virtuoso-scroller]");
  await scroll.hover();
  await page.mouse.wheel(0, -680);
  const jump = page.getByRole("button", { name: "回到最新" });
  await jump.waitFor();
  const reading = await scroll.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(550);
  assert.ok(
    Math.abs((await scroll.evaluate((el) => el.scrollTop)) - reading) < 100,
    "stream displaced paused reader",
  );
  await jump.click();
  await page.getByText("Stream line 35.", { exact: true }).last().waitFor();
  await page.getByRole("textbox", { name: "输入任务" }).waitFor();
  await activePlan.waitFor({ state: "detached" });
  await page.close();
  console.log(
    "PASS checkpoint confirmation, live plan, long history, streaming follow, pause, jump to latest",
  );
} finally {
  await browser.close();
  await server.stop();
  await fake.close();
}
