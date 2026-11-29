import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeServices } from "./fake-services.ts";
import { startServer, testDirectory } from "./server-helper.ts";

test(
  "提交审阅在等待沙箱前独占审批；并发撤销、修改与重发互斥，失败后可重试",
  { timeout: 30000 },
  async () => {
    let signalStart!: () => void, releaseStart!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStart = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const fake = await fakeServices({
      latencyMs: 20,
      beforeSandboxStart: () => {
        signalStart();
        return gate;
      },
    });
    const server = await startServer(testDirectory(), "", {
      APP_SKIP_SETUP: "1",
      CC_SANDBOX_URL: fake.base,
      CLAUDE_CODE_OAUTH_TOKEN: "fixture",
      TRANSLATOR_URL: fake.base,
    });
    const req = (path: string, body?: unknown, method = "POST") =>
      fetch(server.base + path, {
        method,
        headers:
          body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    try {
      const session = await (
        await req("/sessions", { repo: "review-race" })
      ).json();
      async function prepare(prompt: string) {
        const review = await (
          await req("/reviews", {
            sessionId: session.id,
            prompt,
            mode: "direct",
          })
        ).json();
        assert.equal(
          (await req("/reviews/" + review.id + "/prepare", {})).status,
          200,
        );
        return review.id as string;
      }
      const reviewId = await prepare("Publish the schedule");
      const first = req("/runs", { reviewId });
      await Promise.race([
        started,
        first.then((r) => {
          throw Error("Dispatch finished before sandbox start: " + r.status);
        }),
      ]);
      const path = "/reviews/" + reviewId;
      const competing = await Promise.all([
        req(path, undefined, "DELETE"),
        req(path, { decisions: [] }, "PATCH"),
        req(path + "/prepare", {}),
        req("/runs", { reviewId }),
        req("/sandbox/action", { repo: "review-race", action: "recreate" }),
        req("/config", {
          translatorModel: "test-model",
          translatorUrl: fake.base,
        }),
      ]);
      assert.deepEqual(
        competing.map((r) => r.status),
        [409, 409, 409, 409, 409, 409],
      );
      releaseStart();
      const result = await first;
      assert.equal(result.status, 200);
      const { id } = await result.json();
      const trace = await (
        await fetch(server.base + "/runs/" + id + "/events")
      ).text();
      assert.match(trace, /"type":"done"/);
      assert.equal(fake.inputs.length, 1);
      assert.equal((await req("/runs", { reviewId })).status, 409);

      const retryable = await prepare("Another task");
      assert.equal(
        (await req("/runs", { reviewId: retryable, model: "missing-model" }))
          .status,
        400,
      );
      assert.equal(
        (await req("/reviews/" + retryable, undefined, "DELETE")).status,
        200,
      );
      assert.equal((await req("/runs", { reviewId: retryable })).status, 404);
      assert.equal(fake.inputs.length, 1);
    } finally {
      releaseStart();
      await server.stop();
      await fake.close();
    }
  },
);
