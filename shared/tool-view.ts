import type { TraceBlock } from "./types";

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function string(value: unknown) {
  return typeof value === "string" ? value : "";
}
export function toolInput(block: TraceBlock) {
  return object(object(block.data).input);
}
export function toolName(block: TraceBlock) {
  return block.kind === "tool"
    ? string(object(block.data).name) || block.title
    : "";
}
export function toolKind(block: TraceBlock) {
  switch (toolName(block)) {
    case "Read":
      return "read";
    case "Grep":
    case "Glob":
    case "LS":
      return "search";
    case "Bash":
    case "PowerShell":
      return "command";
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit":
      return "edit";
    case "Agent":
    case "Task":
      return "agent";
    case "TodoWrite":
    case "TaskCreate":
    case "TaskList":
    case "TaskUpdate":
      return "plan";
    default:
      return "other";
  }
}
// Keep only presentation metadata. The SDK result can contain the entire old
// file, binary images and internal flags that do not belong in the transcript.
export function resultPresentation(call: TraceBlock | undefined, raw: unknown) {
  const data = object(raw);
  if (!call) return {};
  const kind = toolKind(call);
  if (kind === "command")
    return {
      ...(Number.isInteger(data.exitCode) ? { exitCode: data.exitCode } : {}),
      ...(typeof data.backgroundTaskId === "string"
        ? { backgroundTaskId: data.backgroundTaskId }
        : {}),
      ...(data.interrupted === true ? { interrupted: true } : {}),
    };
  if (kind === "edit") {
    let size = 0;
    const sections = [];
    for (const hunk of Array.isArray(data.structuredPatch)
      ? data.structuredPatch
      : []) {
      const { oldStart, newStart, lines } = object(hunk);
      if (
        !Number.isInteger(oldStart) ||
        !Number.isInteger(newStart) ||
        !Array.isArray(lines) ||
        !lines.every((l) => typeof l === "string")
      )
        continue;
      size += lines.reduce((total, line) => total + line.length + 1, 0);
      if (size > 512_000)
        return { writeType: data.type === "create" ? "create" : undefined };
      sections.push({ oldStart, newStart, lines });
    }
    return {
      structuredPatch: sections,
      writeType: data.type === "create" ? "create" : undefined,
      staged: data.staged === true,
    };
  }
  if (toolName(call) === "TaskCreate")
    return { taskId: string(object(data.task).id) };
  if (toolName(call) === "TaskList" && Array.isArray(data.tasks))
    return {
      tasks: data.tasks.map(object).map(({ id, subject, status }) => ({
        id: string(id),
        subject: string(subject),
        status: string(status),
      })),
    };
  return {};
}
export type DiffLine = {
  type: "same" | "del" | "add";
  old?: number;
  next?: number;
  text: string;
};
export type DiffSection = { label: string; lines: DiffLine[] };

// Compare lines within the changed range. Bound quadratic work for generated files.
function compareLines(before: string, after: string): DiffLine[] {
  const left = before ? before.replace(/\r\n/g, "\n").split("\n") : [];
  const right = after ? after.replace(/\r\n/g, "\n").split("\n") : [];
  let start = 0,
    aEnd = left.length,
    bEnd = right.length;
  while (start < aEnd && start < bEnd && left[start] === right[start]) start++;
  while (aEnd > start && bEnd > start && left[aEnd - 1] === right[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }
  const lines: DiffLine[] = [];
  let a = 0,
    b = 0;
  const same = () => {
    lines.push({ type: "same", text: left[a], old: ++a, next: ++b });
  };
  const remove = () => {
    lines.push({ type: "del", text: left[a], old: ++a });
  };
  const add = () => {
    lines.push({ type: "add", text: right[b], next: ++b });
  };
  while (a < start) same();
  const width = bEnd - start + 1,
    cells = width * (aEnd - start + 1);
  if (cells <= 300_000) {
    const lengths = new Uint32Array(cells);
    const index = (i: number, j: number) => (i - start) * width + j - start;
    for (let i = aEnd - 1; i >= start; i--)
      for (let j = bEnd - 1; j >= start; j--)
        lengths[index(i, j)] =
          left[i] === right[j]
            ? 1 + lengths[index(i + 1, j + 1)]
            : Math.max(lengths[index(i + 1, j)], lengths[index(i, j + 1)]);
    while (a < aEnd && b < bEnd) {
      if (left[a] === right[b]) same();
      else if (lengths[index(a + 1, b)] >= lengths[index(a, b + 1)]) remove();
      else add();
    }
  }
  while (a < aEnd) remove();
  while (b < bEnd) add();
  while (a < left.length) same();
  return lines;
}
export function diffSections(
  block: TraceBlock,
  results: TraceBlock[],
): DiffSection[] {
  const input = toolInput(block);
  const result = results.findLast((r) => r.kind === "tool_result");
  const patches = object(result?.data).structuredPatch;
  if (Array.isArray(patches)) {
    const sections: DiffSection[] = [];
    for (const p of patches) {
      const patch = object(p);
      if (
        !Array.isArray(patch.lines) ||
        typeof patch.oldStart !== "number" ||
        typeof patch.newStart !== "number"
      )
        continue;
      let old = patch.oldStart,
        next = patch.newStart;
      const lines: DiffLine[] = [];
      for (const raw of patch.lines) {
        if (typeof raw !== "string") continue;
        const text = raw.slice(1);
        if (raw.startsWith("+"))
          lines.push({ type: "add", next: next++, text });
        else if (raw.startsWith("-"))
          lines.push({ type: "del", old: old++, text });
        else if (raw.startsWith(" "))
          lines.push({ type: "same", old: old++, next: next++, text });
      }
      if (lines.length) sections.push({ label: "文件行号", lines });
    }
    if (sections.length) return sections;
  }
  const edits = Array.isArray(input.edits) ? input.edits.map(object) : [input];
  const sections = edits.flatMap((e, i) =>
    typeof e.old_string === "string" && typeof e.new_string === "string"
      ? [
          {
            label: (edits.length > 1 ? `修改 ${i + 1} · ` : "") + "片段行号",
            lines: compareLines(e.old_string, e.new_string),
          },
        ]
      : [],
  );
  if (sections.length) return sections;
  const written =
    typeof input.content === "string" ? input.content : input.new_source;
  if (typeof written !== "string") return [];
  if (object(result?.data).writeType === "create")
    return [{ label: "新建文件", lines: compareLines("", written) }];
  // Older writes do not contain the prior file. Present a numbered snapshot.
  return [
    {
      label: "写入内容",
      lines: written
        .split(/\r?\n/)
        .map((text, i) => ({ type: "same", next: i + 1, text })),
    },
  ];
}

export type PlanItem = { label: string; status: string };
export function planSnapshot(blocks: TraceBlock[], runId: string): PlanItem[] {
  const tasks = new Map<string, PlanItem>(),
    calls = new Map<string, TraceBlock>();
  let todos: PlanItem[] = [];
  for (const block of blocks) {
    if (block.runId !== runId || block.parentToolId) continue;
    if (block.kind === "tool" && block.toolId) calls.set(block.toolId, block);
    if (
      block.kind !== "tool_result" ||
      !block.toolId ||
      object(block.data).isError
    )
      continue;
    const call = calls.get(block.toolId);
    if (!call) continue;
    const name = toolName(call),
      input = toolInput(call);
    if (name === "TodoWrite" && Array.isArray(input.todos))
      todos = input.todos
        .map(object)
        .filter((item) => typeof item.content === "string")
        .map((item) => ({
          label: string(item.content),
          status: string(item.status),
        }));
    if (name === "TaskCreate" && typeof input.subject === "string") {
      const id =
        string(object(block.data).taskId) ||
        /Task #(\d+) created\b/i.exec(block.original)?.[1];
      if (id) tasks.set(id, { label: input.subject, status: "pending" });
    }
    if (name === "TaskList" && Array.isArray(object(block.data).tasks)) {
      tasks.clear();
      for (const row of (object(block.data).tasks as unknown[]).map(object))
        if (typeof row.id === "string" && typeof row.subject === "string")
          tasks.set(row.id, { label: row.subject, status: string(row.status) });
    }
    if (name === "TaskUpdate") {
      const id = String(input.taskId ?? ""),
        prior = tasks.get(id);
      if (prior) {
        if (input.status === "deleted") tasks.delete(id);
        else
          tasks.set(id, {
            label: string(input.subject) || prior.label,
            status: string(input.status) || prior.status,
          });
      }
    }
  }
  return tasks.size ? [...tasks.values()] : todos;
}
export function exitCode(block: TraceBlock | undefined) {
  if (!block) return undefined;
  const metadata = object(block.data);
  if (typeof metadata.exitCode === "number") return metadata.exitCode;
  if (metadata.isError !== true) return undefined;
  const match =
    /(?:^|\n)(?:exit code|process exited with code)\s*[:=]?\s*(-?\d+)(?:\s|$)/i.exec(
      block.original,
    );
  return match ? Number(match[1]) : undefined;
}
