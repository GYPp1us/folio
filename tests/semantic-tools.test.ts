import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTranscript, clusterExploration } from "../shared/transcript.ts";
import {
  diffSections,
  exitCode,
  planSnapshot,
  resultPresentation,
} from "../shared/tool-view.ts";
import { ToolDetail } from "../src/Process.tsx";
import { RichText } from "../src/ui.tsx";
import type { TraceBlock } from "../shared/types.ts";
let tick = 0;
function call(
  name: string,
  input: Record<string, unknown> = {},
  parentToolId?: string,
): TraceBlock {
  return {
    id: randomUUID(),
    toolId: randomUUID(),
    sessionId: "s",
    runId: "r",
    kind: "tool",
    title: name,
    original: name,
    createdAt: new Date(1000 + tick++).toISOString(),
    translationState: "none",
    data: { name, input },
    parentToolId,
  };
}
function result(
  call: TraceBlock,
  original: string,
  data: Record<string, unknown> = {},
): TraceBlock {
  return {
    ...call,
    id: randomUUID(),
    kind: "tool_result",
    title: "结果",
    original,
    data,
    createdAt: new Date(1000 + tick++).toISOString(),
  };
}
test("连续探索按轮次和父代理分组；展开仍按虚拟条目访问每个工具和译文", () => {
  const a = call("Read", { file_path: "a" }),
    b = call("Read", { file_path: "a" }),
    search = call("Grep", { pattern: "foo" }),
    child = call("LS", {}, "agent"),
    next = call("Read", { file_path: "b" }, "agent");
  const rows = buildTranscript(
    [],
    [a, result(a, "output"), b, search, child, next, call("Edit")],
    [],
    "both",
  );
  const closed = clusterExploration(rows, new Set());
  assert.deepEqual(
    closed.map((r) => r.kind),
    ["exploration", "exploration", "tool"],
  );
  assert.deepEqual(closed[0].exploration, {
    files: 1,
    searches: 1,
    directories: 0,
    count: 3,
  });
  assert.deepEqual(closed[1].exploration, {
    files: 1,
    searches: 0,
    directories: 1,
    count: 2,
  });
  const open = clusterExploration(rows, new Set([closed[0].key]));
  assert.equal(open[1].results[0].original, "output");
  assert.deepEqual(
    open.slice(1, 4).map((r) => r.key),
    rows.slice(0, 3).map((r) => r.key),
  );
});
test("真实补丁保留文件行号，历史编辑使用局部行号，历史写入使用快照", () => {
  const edit = call("Edit", {
    old_string: "A\nold\nsame\nold2\nZ",
    new_string: "A\nnew\nsame\nnew2\nZ",
  });
  const raw = {
    originalFile: "do not retain",
    structuredPatch: [
      { oldStart: 7, newStart: 9, lines: [" old", "-no", "+yes"] },
    ],
  };
  const metadata = resultPresentation(edit, raw);
  assert.equal(Object.hasOwn(metadata, "originalFile"), false);
  assert.deepEqual(
    diffSections(edit, [result(edit, "ok", metadata)])[0].lines,
    [
      { type: "same", text: "old", old: 7, next: 9 },
      { type: "del", text: "no", old: 8 },
      { type: "add", text: "yes", next: 10 },
    ],
  );
  assert.deepEqual(
    diffSections(edit, [])[0].lines.map((l) => l.type),
    ["same", "del", "add", "same", "del", "add", "same"],
  );
  const write = call("Write", { content: "line" });
  assert.equal(diffSections(write, [])[0].label, "写入内容");
  assert.equal(
    diffSections(write, [
      result(write, "", resultPresentation(write, { type: "create" })),
    ])[0].lines[0].type,
    "add",
  );
});
test("失败任务不会污染实时计划，不从普通输出猜测退出码", () => {
  const create = call("TaskCreate", { subject: "测试渲染" });
  const update = call("TaskUpdate", { taskId: "2", status: "completed" });
  assert.deepEqual(
    planSnapshot(
      [
        create,
        result(create, "Task #2 created", {}),
        update,
        result(update, "failed", { isError: true }),
      ],
      "r",
    ),
    [{ label: "测试渲染", status: "pending" }],
  );
  assert.deepEqual(
    planSnapshot(
      [
        create,
        result(create, "", { taskId: "2" }),
        update,
        result(update, "ok"),
      ],
      "r",
    ),
    [{ label: "测试渲染", status: "completed" }],
  );
  assert.equal(exitCode(result(call("Bash"), "using exit code 19")), undefined);
  assert.equal(
    exitCode(result(call("Bash"), "Exit code 19\nerror", { isError: true })),
    19,
  );
});
test("子代理最终产出、命令输出、长代码和三种显示模式保留独立语义", () => {
  const bash = call("Bash", { command: "npm test" });
  const body = {
    ...result(bash, "Failure\nExit code 2", { isError: true }),
    chinese: "失败",
  };
  const tool = renderToStaticMarkup(
    createElement(ToolDetail, {
      block: bash,
      results: [body],
      view: "both",
      open: true,
      onError: () => {},
    }),
  );
  for (const t of [
    "npm test",
    "Failure",
    "失败",
    " · 2",
    "tool-command",
    "翻译为中文",
  ])
    assert.ok(tool.includes(t), t);
  const agent = call("Agent", {
    description: "核对变更",
    subagent_type: "reviewer",
    prompt: "Read tests",
  });
  const card = renderToStaticMarkup(
    createElement(ToolDetail, {
      block: agent,
      results: [result(agent, "Review OK")],
      view: "original",
      open: true,
      onError: () => {},
    }),
  );
  for (const t of ["核对变更", "reviewer", "子代理产出", "Review OK"])
    assert.ok(card.includes(t));
  const code = renderToStaticMarkup(
    createElement(RichText, {
      text: [
        "```typescript",
        ...Array.from({ length: 25 }, (_, i) => `let item${i} = ${i};`),
        "```",
      ].join("\n"),
    }),
  );
  for (const t of ["typescript", "展开其余", "在画布阅读代码"])
    assert.ok(code.includes(t));
  assert.ok(!code.includes("item24"));
});
