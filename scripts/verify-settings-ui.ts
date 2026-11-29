import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import sharp from "sharp";
import { fakeServices } from "../tests/fake-services.ts";
import { startServer, testDirectory } from "../tests/server-helper.ts";

const fake = await fakeServices();
const directory = testDirectory();
const server = await startServer(directory, "", {
  APP_SKIP_SETUP: "1",
  CC_SANDBOX_URL: fake.base,
  REPORT_GATEWAY_URL: fake.base,
  TRANSLATOR_URL: fake.base,
  TRANSLATOR_MODEL: "fixture-text",
  CLAUDE_CODE_OAUTH_TOKEN: "test-token",
  TRANSLATOR_API_KEY: "test-provider",
});
const base = server.base.slice(0, -4);
const output = process.env.FOLIO_SCREENSHOT_DIR || ".runtime/settings-visuals";
mkdirSync(output, { recursive: true });
async function open(page: Page, mobile: boolean, english = false) {
  if (mobile)
    await page
      .getByRole("button", { name: english ? "Open navigation" : "打开导航" })
      .click();
  await page
    .getByRole("button", {
      name: english ? "Usage & settings" : "用量与设置",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: english ? "Settings" : "设置中心",
      exact: true,
    })
    .click();
  return page.getByRole("dialog", { name: english ? "Settings" : "设置中心" });
}
let browser: Browser | undefined, activePage: Page | undefined;
try {
  const edge =
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.BROWSER_EXECUTABLE ||
      process.env.CHROMIUM_PATH ||
      (existsSync(edge) ? edge : undefined),
  });
  for (const mobile of [false, true])
    for (const theme of ["light", "dark"] as const) {
      const tag = (mobile ? "mobile" : "desktop") + "-" + theme,
        errors: string[] = [];
      const context = await browser.newContext({
        viewport: mobile
          ? { width: 393, height: 852 }
          : { width: 1440, height: 960 },
        hasTouch: mobile,
      });
      const page = await context.newPage();
      activePage = page;
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.request.patch(server.base + "/preferences", {
        data: {
          theme: theme === "light" ? "dark" : "light",
          view: "both",
          font: "sans",
          locale: "zh-CN",
          reviewMode: "automatic",
          sensitiveWords: [],
          allowedWords: [],
          disabledRules: [],
          downstreamMode: "messages",
        },
      });
      await page.goto(base);
      let dialog = await open(page, mobile);
      await dialog.getByLabel("主题", { exact: true }).selectOption(theme);
      await dialog.getByLabel("默认显示视图").selectOption("original");
      await dialog.getByLabel("正文字体").selectOption("mono");
      const picture = await sharp({
        create: { width: 48, height: 48, channels: 3, background: "#45785e" },
      })
        .png()
        .toBuffer();
      await dialog.getByLabel("上传自定义背景").setInputFiles({
        name: "background.png",
        mimeType: "image/png",
        buffer: picture,
      });
      await dialog.getByAltText("自定义背景预览").waitFor();
      await page.keyboard.press("Escape");
      await dialog.getByRole("button", { name: "继续编辑" }).click();
      await dialog.getByRole("button", { name: "保存偏好" }).click();
      await dialog.getByText("工作台偏好已保存。").waitFor();
      assert.equal(
        await page.locator("html").getAttribute("data-theme"),
        theme,
      );
      assert.equal(
        await page.locator("html").getAttribute("data-font"),
        "mono",
      );
      await dialog.getByLabel("搜索设置").fill("白名单");
      await dialog
        .locator(".settings-result")
        .getByText("隐私与审阅", { exact: true })
        .click();
      await dialog
        .getByLabel("上行发送方式", { exact: true })
        .selectOption("manual");
      await dialog.getByLabel("新会话下行翻译").selectOption("manual");
      await dialog.getByLabel("自定义敏感词").fill("Folio test note");
      await dialog
        .getByLabel("白名单", { exact: true })
        .fill("staff@example.test");
      await dialog
        .getByLabel("测试文本")
        .fill("Folio test note staff@example.test support@example.test");
      await dialog.getByRole("button", { name: "测试当前规则" }).click();
      await dialog.getByText("识别到 2 项").waitFor();
      await dialog.getByRole("button", { name: "保存偏好" }).click();
      await dialog.getByText("工作台偏好已保存。").waitFor();
      await dialog
        .locator(".settings-main")
        .evaluate((el) => el.scrollTo(0, 0));
      await page.screenshot({ path: join(output, tag + ".png") });
      assert.ok(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
      );
      await dialog
        .getByRole("button", { name: "连接与翻译", exact: true })
        .click();
      for (const [action, result] of [
        ["检测已保存授权", "Claude 上游已完成无工具测试请求"],
        ["测试翻译连接", "翻译连接与占位符保留测试通过"],
        ["测试视觉连接", "视觉接口已接收测试图"],
      ]) {
        await dialog.getByRole("button", { name: action }).click();
        await dialog.getByRole("status").filter({ hasText: result }).waitFor();
      }
      await dialog
        .getByRole("button", { name: "沙箱与容器", exact: true })
        .click();
      const changed = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/sandbox/action") &&
          r.request().method() === "POST",
      );
      await dialog
        .getByRole("button", { name: "重建容器", exact: true })
        .click();
      assert.equal((await changed).status(), 200);
      await dialog.getByRole("button", { name: "完全销毁此沙箱" }).click();
      assert.ok(
        await dialog.getByRole("button", { name: "确认永久删除" }).isDisabled(),
      );
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await dialog
        .getByRole("button", { name: "扩展与工作流", exact: true })
        .click();
      await dialog.getByText("技能与命令", { exact: true }).waitFor();
      await dialog.getByLabel("保留天数").fill("0");
      assert.ok(
        await dialog.getByRole("button", { name: "保存偏好" }).isDisabled(),
      );
      await dialog.getByLabel("保留天数").fill("29");
      if (await dialog.getByRole("button", { name: "保存偏好" }).isEnabled()) {
        await dialog.getByRole("button", { name: "保存偏好" }).click();
        await dialog.getByText("工作台偏好已保存。").waitFor();
      }
      await dialog.getByRole("button", { name: "关闭", exact: true }).click();
      await page.reload();
      dialog = await open(page, mobile);
      assert.equal(
        await dialog.getByLabel("默认显示视图").inputValue(),
        "original",
      );
      assert.equal(
        await dialog.getByLabel("主题", { exact: true }).inputValue(),
        theme,
      );
      await dialog
        .getByRole("button", { name: "隐私与审阅", exact: true })
        .click();
      assert.equal(
        await dialog.getByLabel("白名单", { exact: true }).inputValue(),
        "staff@example.test",
      );
      assert.equal(
        await dialog.getByLabel("上行发送方式", { exact: true }).inputValue(),
        "manual",
      );
      await dialog
        .getByRole("button", { name: "通用与外观", exact: true })
        .click();
      await dialog.getByLabel("界面语言").selectOption("en-US");
      await dialog.getByRole("button", { name: "保存偏好" }).click();
      const english = page.getByRole("dialog", {
        name: "Settings",
        exact: true,
      });
      await english.getByText("Preferences saved.").waitFor();
      await english
        .getByLabel("Search settings", { exact: true })
        .fill("allowlist");
      await english
        .locator(".settings-result")
        .getByText("Privacy & review", { exact: true })
        .click();
      assert.equal(
        await english
          .getByRole("textbox", { name: "Allowlist", exact: true })
          .inputValue(),
        "staff@example.test",
      );
      await english.getByRole("button", { name: "Close", exact: true }).click();
      await page.reload();
      await page.getByRole("textbox", { name: "Task prompt" }).waitFor();
      const persisted = await open(page, mobile, true);
      assert.equal(
        await persisted
          .getByLabel("Interface language", { exact: true })
          .inputValue(),
        "en-US",
      );
      await page.goto(base + "/report");
      await page
        .getByRole("searchbox", { name: "Search publications" })
        .waitFor();
      assert.equal(
        await page
          .getByRole("option", { name: "All types", exact: true })
          .count(),
        1,
      );
      assert.deepEqual(errors, []);
      console.log(tag + " · 设置检索、规则实测、授权和连接、沙箱、持久化通过");
      await context.close();
    }
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: join(output, "failure.png") });
    console.error(
      (await activePage.locator("body").ariaSnapshot()).slice(-5000),
    );
  }
  throw error;
} finally {
  await browser?.close();
  await server.stop();
  await fake.close();
}
