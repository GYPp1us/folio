import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { Store } from "../server/store.ts";
import { Reports } from "../server/reports.ts";
import { snapshotZip } from "../server/report-archive.ts";
import { testDirectory, startServer } from "./server-helper.ts";

test("ZIP 快照保留多文件原始字节、中文名和 CRC，拒绝不安全的归档名称", () => {
  const entries: [string, Buffer][] = [
    ["index.html", Buffer.from("<h1>HTML</h1>")],
    ["图/图像.bin", Buffer.from([0, 255, 13, 12])],
  ];
  const zip = snapshotZip(entries);
  let offset = 0;
  for (const [name, data] of entries) {
    assert.equal(zip.readUInt32LE(offset), 0x04034b50);
    assert.equal(zip.readUInt16LE(offset + 6), 0x800);
    assert.equal(zip.readUInt32LE(offset + 14), crc32(data));
    const bytes = zip.readUInt32LE(offset + 18),
      pathSize = zip.readUInt16LE(offset + 26);
    assert.equal(
      zip.toString("utf8", offset + 30, offset + 30 + pathSize),
      name,
    );
    offset += 30 + pathSize;
    assert.deepEqual(zip.subarray(offset, offset + bytes), data);
    offset += bytes;
  }
  assert.equal(zip.readUInt32LE(offset), 0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  assert.equal(zip.readUInt32LE(zip.length - 6), offset);
  for (const name of ["../bad", "C:/bad", "a\\b", "/root", "a//b"])
    assert.throws(() => snapshotZip([[name, Buffer.from("x")]]));
});

test("报告按会话和运行关联，优先使用旧执行记录中的发布链接", () => {
  const store = new Store(testDirectory()),
    reports = new Reports(store),
    a = store.create("a"),
    b = store.create("b");
  try {
    const base = {
      id: randomUUID(),
      title: "Legacy",
      sessionId: a.id,
      repo: a.repo,
      entry: "index.html",
      createdAt: new Date().toISOString(),
      kind: "static" as const,
      state: "ready" as const,
    };
    const runId = randomUUID();
    reports.save(base);
    reports.save({ ...base, id: randomUUID(), sessionId: b.id });
    store.saveBlock({
      id: randomUUID(),
      sessionId: a.id,
      runId,
      createdAt: base.createdAt,
      kind: "tool_result",
      title: "publish",
      original: JSON.stringify({ url: "/report/" + base.id + "/" }),
      translationState: "none",
    });
    assert.deepEqual(
      reports.forSession(a.id).map((r) => [r.id, r.runId]),
      [[base.id, runId]],
    );
  } finally {
    store.close();
  }
});

test("续期要求有效身份、正确旧期限和运行中服务，下载接口仅返回静态快照", async () => {
  const directory = testDirectory(),
    store = new Store(directory),
    reports = new Reports(store),
    session = store.create("lifecycle");
  const start = Math.floor(Date.now() / 1000);
  let expires = start + 7200,
    running = true;
  const service = reports.save({
    id: randomUUID(),
    title: "Service",
    repo: session.repo,
    sessionId: session.id,
    createdAt: new Date(start * 1000).toISOString(),
    kind: "service",
    state: "running",
    entry: "index.html",
    expiresAt: new Date(expires * 1000).toISOString(),
  });
  const snapshot = reports.snapshot(
    {
      ...service,
      id: randomUUID(),
      kind: "static",
      state: "ready",
      expiresAt: undefined,
    },
    { "snapshot.txt": Buffer.from("original bytes").toString("base64") },
  );
  await reports.translate(snapshot.id);
  store.close();
  const gateway = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer test-sandbox-token");
    let data = "";
    for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    assert.equal(body.id, service.id);
    if (req.url === "/renew") {
      assert.equal(body.expected, expires);
      expires += 7200;
    }
    if (req.url === "/stop") running = false;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        state: running ? "running" : "stopped",
        expiresAt: expires,
      }),
    );
  });
  await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const server = await startServer(directory, "", {
    APP_SKIP_SETUP: "1",
    APP_PASSWORD: "reports-test-only",
    REPORT_GATEWAY_URL:
      "http://127.0.0.1:" + (gateway.address() as AddressInfo).port,
  });
  try {
    const path = server.base + "/reports/" + service.id;
    assert.equal(
      (await fetch(server.base + "/reports/" + snapshot.id + "/download"))
        .status,
      401,
    );
    const login = await fetch(server.base + "/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "reports-test-only" }),
    });
    const headers = {
      cookie: login.headers.get("set-cookie")!.split(";")[0],
      "content-type": "application/json",
    };
    const post = async (route: string, data: unknown = {}) =>
      fetch(path + route, {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      });
    const first = await post("/renew", { expiresAt: service.expiresAt });
    assert.equal(first.status, 200);
    assert.equal(
      (await first.json()).expiresAt,
      new Date((start + 14400) * 1000).toISOString(),
    );
    assert.equal(
      (await post("/renew", { expiresAt: service.expiresAt })).status,
      409,
    );
    assert.equal((await fetch(path + "/download", { headers })).status, 400);
    const download = await fetch(
      server.base + "/reports/" + snapshot.id + "/download",
      { headers },
    );
    assert.equal(download.headers.get("content-type"), "application/zip");
    assert.match(
      download.headers.get("content-disposition") || "",
      /attachment/,
    );
    assert.equal(
      Buffer.from(await download.arrayBuffer()).includes(
        Buffer.from("original bytes"),
      ),
      true,
    );
    assert.equal((await post("/stop")).status, 200);
    assert.equal(
      (
        await post("/renew", {
          expiresAt: new Date(expires * 1000).toISOString(),
        })
      ).status,
      409,
    );
  } finally {
    await server.stop();
    gateway.closeAllConnections();
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
  }
});
