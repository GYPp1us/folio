import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";
import { Store } from "../server/store.ts";
import type { TraceBlock } from "../shared/types.ts";
import { startServer, testDirectory } from "../tests/server-helper.ts";
import { fakeServices } from "../tests/fake-services.ts";

const directory = testDirectory();
const db = new Store(directory);
const history = db.create("atlas-ui");
history.title = "修复导出面板的焦点恢复";
db.save(history);
const second = db.create("folio-docs");
second.title = "发布指南校对";
db.save(second);
for (let i = 0; i < 34; i++) {
  db.add(history.id, {
    role: "user",
    original: "Inspect revision " + i,
    chinese: "核对历史版本 " + i,
  });
  db.add(history.id, {
    role: "assistant",
    original: "Reviewed the navigation tests.",
    chinese: "已核对导航测试。",
  });
}
const runId = randomUUID();
db.add(history.id, {
  runId,
  role: "user",
  original: "Restore focus when the export panel closes.",
  chinese: "关闭导出面板后，把焦点还给打开它的按钮。",
  sdkUuid: randomUUID(),
});
const block = (
  kind: TraceBlock["kind"],
  title: string,
  original: string,
  fields: Partial<TraceBlock> = {},
) =>
  db.saveBlock({
    id: randomUUID(),
    sessionId: history.id,
    runId,
    createdAt: new Date().toISOString(),
    kind,
    title,
    original,
    translationState: "none",
    ...fields,
  });
function tool(
  name: string,
  input: Record<string, unknown>,
  output: string,
  result: Record<string, unknown> = {},
  parentToolId?: string,
) {
  const toolId = randomUUID();
  block("tool", name, name, { toolId, parentToolId, data: { name, input } });
  block("tool_result", "工具结果", output, {
    toolId,
    parentToolId,
    data: result,
  });
  return toolId;
}
block("thinking", "思考", "Check how the export panel restores focus.");
tool(
  "Read",
  { file_path: "src/ExportPanel.tsx" },
  "export function ExportPanel() {}",
);
tool("Read", { file_path: "src/Toolbar.tsx" }, "export function Toolbar() {}");
tool("Grep", { pattern: "returnFocus" }, "src/ExportPanel.tsx");
tool(
  "Edit",
  {
    file_path: "src/ExportPanel.tsx",
    old_string: "trigger.blur();",
    new_string: "trigger.focus();",
  },
  "File updated",
);
tool("Bash", { command: "npm test -- focus" }, "1 test failed\nExit code 1", {
  isError: true,
  exitCode: 1,
});
const agent = tool(
  "Agent",
  {
    description: "检查键盘路径",
    subagent_type: "reviewer",
    prompt: "Verify the keyboard navigation path.",
  },
  "Focus returns to the launch button.",
);
tool(
  "Bash",
  { command: "npm test -- focus" },
  "1 test passed",
  { exitCode: 0 },
  agent,
);
tool(
  "TodoWrite",
  {
    todos: [
      { content: "恢复触发按钮的焦点", status: "completed" },
      { content: "核对键盘回归", status: "in_progress" },
    ],
  },
  "Updated tasks.",
);
const reply =
  "Focus returns to the export button.\n\n```tsx\ntrigger.focus();\n```";
db.add(history.id, {
  role: "assistant",
  runId,
  original: reply,
  chinese:
    "导出面板关闭后，焦点会回到导出按钮。\n\n```tsx\ntrigger.focus();\n```",
});
db.close();

const fake = await fakeServices({
  latencyMs: 6500,
  invalidTranslationMarker: "BROKEN_TRANSLATION",
});
const server = await startServer(directory, "", {
  APP_SKIP_SETUP: "1",
  CC_SANDBOX_URL: fake.base,
  TRANSLATOR_URL: fake.base,
  TRANSLATOR_API_KEY: "fixture",
  CLAUDE_CODE_OAUTH_TOKEN: "fixture",
});
const executablePath =
  process.env.BROWSER_EXECUTABLE ||
  [
    process.env.CHROMIUM_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].find((path) => path && existsSync(path));
const browser = await chromium.launch({ executablePath, headless: true });
const screenshots =
  process.env.FOLIO_SCREENSHOTS || ".runtime/workspace-screenshots";
mkdirSync(screenshots, { recursive: true });
async function reveal(page: Page, item: Locator) {
  const scroller = page.locator("[data-virtuoso-scroller]");
  // An upward gesture enters reading mode before looking through virtualized rows.
  await scroller.dispatchEvent("wheel", { deltaY: -1, bubbles: true });
  const height = await scroller.evaluate((el) => el.scrollHeight);
  for (let attempt = -1; attempt < Math.ceil(height / 280) + 3; attempt++) {
    if (attempt >= 0)
      await scroller.evaluate(
        (el, value) => el.scrollTo(0, Math.max(0, value)),
        height - attempt * 280,
      );
    try {
      if (await item.count()) {
        await item.first().scrollIntoViewIfNeeded({ timeout: 500 });
        if (await item.first().isVisible()) return;
      }
    } catch {
      /* A variable-height row was remeasured and remounted. */
    }
    await page.waitForTimeout(90);
  }
  throw new Error("Could not reveal transcript row: " + item);
}
const url = server.base.replace(/\/api$/, "");
try {
  for (const mobile of process.env.FOLIO_UI_SCENARIO === "privacy"
    ? []
    : [false, true]) {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: mobile
          ? { width: 390, height: 844 }
          : { width: 1440, height: 900 },
        hasTouch: mobile,
      });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      try {
        await page.goto(url + "/?session=" + history.id);
        await page.locator(".composer textarea").waitFor();
        if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
          if (mobile)
            await page.getByRole("button", { name: "打开导航" }).click();
          await page.getByRole("button", { name: "黑色主题" }).click();
          await page.waitForFunction(
            (value) => document.documentElement.dataset.theme === value,
            theme,
          );
          if (mobile)
            await page.getByRole("button", { name: "关闭导航" }).click();
        }
        for (const label of ["原文", "中文", "双语"])
          await page
            .locator(".view-switch")
            .getByRole("button", { name: label, exact: true })
            .click();
        const summary = page
          .getByRole("button", { name: /展开执行过程/ })
          .last();
        await reveal(page, summary);
        await summary.click();
        const explore = page.locator(".exploration-strip button");
        await reveal(page, explore);
        assert.match(await explore.innerText(), /查阅 2 个文件/);
        await explore.click();
        await reveal(page, page.locator(".tool-read"));
        await explore.click();
        const edit = page.locator(".tool-edit > details > summary").first();
        await reveal(page, edit);
        await edit.click();
        await page.getByRole("button", { name: "在画布查看文件差异" }).click();
        const canvas = page.getByRole("complementary", { name: "上下文画布" });
        await canvas.locator(".diff-line[data-kind=add]").waitFor();
        await canvas.getByRole("button", { name: "完整上下文" }).click();
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
          true,
        );
        await page.screenshot({
          path: join(
            screenshots,
            (mobile ? "phone" : "desktop") + "-" + theme + "-diff.png",
          ),
        });
        await canvas.getByRole("button", { name: "关闭画布" }).click();
        const check = page
          .getByRole("button", { name: "检查点", exact: true })
          .last();
        await reveal(page, check);
        await check.click();
        await canvas.getByText("README.md", { exact: true }).waitFor();
        await canvas.getByRole("button", { name: "回滚到此处" }).click();
        await canvas.getByRole("button", { name: "取消", exact: true }).click();
        assert.ok(
          !fake.controls.some(
            (c) => c.subtype === "rewind_files" && c.dry_run === false,
          ),
        );
        await canvas.getByRole("button", { name: "关闭画布" }).click();
        await page.screenshot({
          path: join(
            screenshots,
            (mobile ? "phone" : "desktop") + "-" + theme + "-workspace.png",
          ),
        });
        if (mobile)
          await page.getByRole("button", { name: "打开导航" }).click();
        const search = page.getByRole("textbox", { name: "搜索会话" });
        await search.fill("发布指南");
        await page
          .getByRole("button", { name: "发布指南校对", exact: true })
          .click();
        await page
          .locator(".session-title")
          .getByText("发布指南校对")
          .waitFor();
        assert.deepEqual(errors, []);
        console.log(
          "PASS",
          mobile ? "390x844" : "1440x900",
          theme,
          "history, language, exploration, diff canvas, rollback preview",
        );
      } finally {
        await page.close();
      }
    }
  }
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(url + "/?session=" + second.id);
  const observer = await page.context().newPage();
  await observer.goto(url + "/?session=" + second.id);
  await observer.locator(".composer textarea").waitFor();
  const input = page.locator(".composer textarea");
  await input.fill("Review sample@example.test and Orchid");
  await page.getByRole("button", { name: "发送任务" }).click();
  await page
    .locator(".finding")
    .getByText("sample@example.test", { exact: true })
    .waitFor();
  await page.locator(".source-prompt").evaluate((node) => {
    const text = node.lastChild!;
    const start = text.textContent!.indexOf("Orchid");
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 6);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: /标记所选文字/ }).click();
  await page.locator(".finding").getByText("Orchid", { exact: true }).waitFor();
  await page.getByRole("button", { name: "全部占位" }).click();
  await page.getByRole("button", { name: "确认并发送" }).click();
  await observer.getByRole("textbox", { name: "输入插话" }).waitFor();
  await observer.close();
  const steeringInput = page.getByRole("textbox", { name: "输入插话" });
  await steeringInput.waitFor();
  const beforeReconnect = fake.inputs.length;
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.locator(".connection-notice").waitFor();
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.locator(".connection-notice").waitFor({ state: "hidden" });
  assert.equal(fake.inputs.length, beforeReconnect);
  await steeringInput.fill("Queue a note for review");
  await page.getByRole("button", { name: "发送插话" }).click();
  const queue = page.getByRole("region", { name: "排队插话" });
  let finishWithdrawal!: () => void;
  const hold = new Promise<void>((resolve) => {
    finishWithdrawal = resolve;
  });
  await page.route(
    "**/queue/*",
    async (route) => {
      const response = await route.fetch();
      await hold;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await queue.getByRole("button", { name: "编辑" }).click();
  await page.waitForFunction(
    () =>
      document.querySelector("textarea")?.value === "Queue a note for review",
  );
  await input.fill("Revised note");
  finishWithdrawal();
  await page.waitForFunction(
    () =>
      !(document.querySelector("button.send") as HTMLButtonElement)?.disabled,
  );
  assert.equal(await input.inputValue(), "Revised note");
  await page.getByRole("button", { name: "发送插话" }).click();
  await queue.getByRole("button", { name: "取消" }).click();
  assert.ok(!JSON.stringify(fake.translations).includes("sample@example.test"));
  assert.ok(!JSON.stringify(fake.inputs).includes("sample@example.test"));
  await page.getByRole("textbox", { name: "输入任务" }).waitFor();
  const before = fake.inputs.length;
  await input.fill("BROKEN_TRANSLATION 请验证译文");
  await page.getByRole("button", { name: "发送任务" }).click();
  await page
    .locator(".toast")
    .filter({ hasText: /中文|译文/ })
    .waitFor();
  assert.equal(fake.inputs.length, before);
  await page.reload();
  await input.waitFor();
  assert.equal(await input.inputValue(), "BROKEN_TRANSLATION 请验证译文");
  console.log(
    "PASS privacy, manual marking, masked request, queue edit/cancel, invalid translation, draft recovery",
  );
} finally {
  await browser.close();
  await server.stop();
  await fake.close();
}
