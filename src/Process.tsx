import { useEffect, useState } from "react";
import {
  Languages,
  ChevronRight,
  Wrench,
  FileText,
  Search,
  FileDiff as FileDiffIcon,
  Terminal,
  Network,
  ListChecks,
  Brain,
} from "lucide-react";
import { api, Busy, JsonView, RichText, CopyButton } from "./ui";
import {
  toolKind,
  toolInput,
  string,
  toolName,
  exitCode,
  object,
} from "../shared/tool-view";
import { FileDiff, PlanList } from "./ToolContent";
import type { TraceBlock, TranslationState } from "../shared/types";
import { isToolDetail } from "../shared/tool-progress";
export type TextView = "zh" | "both" | "original";

export function TranslateButton({
  path,
  state,
  error,
  onError,
}: {
  path: string;
  state?: TranslationState;
  error?: string;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="block-translate"
      title={error || "翻译为中文"}
      aria-label={error ? "重试翻译" : "翻译为中文"}
      disabled={busy || state === "pending"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setBusy(true);
        void api(path, {})
          .catch((e) => onError(e.message))
          .finally(() => setBusy(false));
      }}
    >
      {busy || state === "pending" ? <Busy /> : <Languages size={12} />}
      {error ? "重试" : "翻译"}
    </button>
  );
}
export function BlockText({
  original,
  chinese,
  view,
  rich = true,
}: {
  original: string;
  chinese?: string;
  view: TextView;
  rich?: boolean;
}) {
  return view === "both" && chinese && chinese !== original ? (
    <div className="bilingual">
      <div>
        <span className="language-label">中文</span>
        <RichText text={chinese} rich={rich} locale="zh" />
      </div>
      <div>
        <span className="language-label">原文</span>
        <RichText text={original} rich={rich} locale="en" />
      </div>
    </div>
  ) : (
    <RichText
      text={view === "original" || !chinese ? original : chinese}
      rich={rich}
      locale={view === "original" ? "en" : "zh"}
    />
  );
}
function Translation({
  block,
  onError,
}: {
  block: TraceBlock;
  onError: (text: string) => void;
}) {
  return !block.chinese ? (
    <TranslateButton
      path={`/blocks/${block.id}/translate`}
      state={block.translationState}
      error={block.translationError}
      onError={onError}
    />
  ) : null;
}
function DetailText({ block, view }: { block: TraceBlock; view: TextView }) {
  return (block.data as any)?.format === "code" ||
    (block.kind === "tool_result" && (block.data as any)?.isError) ? (
    <pre className="tool-command">
      <code>{block.original}</code>
    </pre>
  ) : (
    <BlockText original={block.original} chinese={block.chinese} view={view} />
  );
}
function ResultText({
  block,
  view,
  terminal,
}: {
  block: TraceBlock;
  view: TextView;
  terminal: boolean;
}) {
  if (!terminal) return <DetailText block={block} view={view} />;
  const zh =
    block.chinese && block.chinese !== block.original ? block.chinese : "";
  const pieces =
    view === "both" && zh
      ? [
          ["中文", zh],
          ["原文", block.original],
        ]
      : [["", view !== "original" && zh ? zh : block.original]];
  return (
    <>
      {pieces.map(([label, text]) => (
        <div key={label} className="terminal-output">
          {label && <span className="language-label">{label}</span>}
          <pre className="tool-command">
            <code>{text}</code>
          </pre>
        </div>
      ))}
    </>
  );
}
function Elapsed({ start, end }: { start: string; end?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  const seconds = ((end ? Date.parse(end) : now) - Date.parse(start)) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const label =
    seconds < 1
      ? "<1 s"
      : seconds < 60
        ? Math.floor(seconds) + " s"
        : Math.floor(seconds / 60) + "m " + Math.floor(seconds % 60) + "s";
  return <time aria-label={"耗时 " + label}>{label}</time>;
}

export function ToolDetail({
  block,
  results,
  view,
  onError,
  open,
  onOpenChange,
  active,
  parentLabel,
}: {
  open?: boolean;
  onOpenChange?: (value: boolean) => void;
  active?: boolean;
  parentLabel?: string;
  block: TraceBlock;
  results: TraceBlock[];
  view: TextView;
  onError: (text: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const kind = toolKind(block),
    name = toolName(block),
    input = toolInput(block);
  const last = results.findLast((record) => record.kind === "tool_result");
  const failed = !!object(last?.data).isError,
    code = kind === "command" ? exitCode(last) : undefined;
  const running =
    block.kind === "tool" && !last && (active ?? results.length > 0);
  const status =
    block.kind !== "tool"
      ? (
          {
            thinking: "思考",
            tool_description: "说明",
            tool_result: "结果",
            tool_progress: "进度",
          } as Record<string, string>
        )[block.kind]
      : failed
        ? "失败"
        : object(last?.data).staged
          ? "待审阅"
          : object(last?.data).backgroundTaskId
            ? "已转后台"
            : object(last?.data).interrupted
              ? "已中断"
              : last
                ? kind === "command"
                  ? "成功"
                  : "已返回"
                : running
                  ? "运行中"
                  : "调用";
  const headings = {
    read: "读取文件",
    search: name === "LS" ? "浏览目录" : "检索",
    edit: name === "Write" ? "写入文件" : "编辑文件",
    command: "命令",
    agent: "子代理",
    plan: "执行计划",
    other: block.title,
  };
  const Icon = {
    read: FileText,
    search: Search,
    edit: FileDiffIcon,
    command: Terminal,
    agent: Network,
    plan: ListChecks,
    other: block.kind === "thinking" ? Brain : Wrench,
  }[kind];
  const file = string(input.file_path || input.notebook_path || input.path),
    command = string(input.command);
  const label =
    kind === "command"
      ? command.split("\n")[0]
      : kind === "agent"
        ? string(input.description || input.subagent_type)
        : kind === "search"
          ? string(input.pattern || input.path)
          : kind === "plan"
            ? string(input.subject)
            : file;
  const isExpanded = open ?? expanded;
  const todos =
    name === "TodoWrite" && Array.isArray(input.todos)
      ? input.todos.map(object).map((item) => ({
          label: string(item.content),
          status: string(item.status),
        }))
      : [];
  return (
    <div
      className={`process-row execution-card tool-${kind} ${block.parentToolId ? "subagent" : ""}`}
      data-tool-kind={kind}
    >
      <details open={isExpanded}>
        <summary
          title={label || block.title}
          onClick={(event) => {
            event.preventDefault();
            const next = !isExpanded;
            setExpanded(next);
            onOpenChange?.(next);
          }}
        >
          <Icon className="execution-icon" size={15} />
          <span className="execution-heading">
            {headings[kind]}
            {label && <strong>{label}</strong>}
          </span>
          {(last || running) && (
            <Elapsed start={block.createdAt} end={last?.createdAt} />
          )}
          <small
            className="tool-state"
            data-state={
              failed ? "error" : running ? "running" : last ? "done" : undefined
            }
          >
            {status}
            {code !== undefined ? ` · ${code}` : ""}
          </small>
          <ChevronRight className="process-chevron" size={12} />
        </summary>
        {isExpanded && (
          <div className="process-detail">
            {block.parentToolId && (
              <p className="agent-owner">
                <Network size={12} /> {parentLabel || "子代理"} 的执行步骤
              </p>
            )}
            {kind === "command" && command && (
              <div className="command-source">
                <span>{name === "Bash" ? "$" : "PS"}</span>
                <pre>
                  <code>{command}</code>
                </pre>
                <CopyButton text={command} />
              </div>
            )}
            {kind === "edit" && <FileDiff block={block} results={results} />}
            {kind === "plan" && todos.length > 0 && <PlanList items={todos} />}
            {kind === "agent" && (
              <div className="agent-assignment">
                <Network size={15} />
                <div>
                  <strong>{string(input.subagent_type) || "子代理"}</strong>
                  <p>{string(input.prompt || input.description)}</p>
                </div>
              </div>
            )}
            {(kind === "other" ||
              block.chinese ||
              (!command && kind === "command")) && (
              <DetailText block={block} view={view} />
            )}
            {block.data != null && (
              <details className="raw-details">
                <summary>原始详情</summary>
                <JsonView value={block.data} />
              </details>
            )}
            {results.map((result) => (
              <section className="process-result" key={result.id}>
                <div className="process-result-head">
                  <span>
                    {kind === "agent" && result.kind === "tool_result"
                      ? "子代理产出"
                      : result.title}
                  </span>
                  <Translation block={result} onError={onError} />
                  <CopyButton
                    text={
                      view === "original"
                        ? result.original
                        : result.chinese || result.original
                    }
                  />
                </div>
                <ResultText
                  block={result}
                  view={view}
                  terminal={kind === "command"}
                />
                {result.data != null && (
                  <details className="raw-details">
                    <summary>结果元数据</summary>
                    <JsonView value={result.data} />
                  </details>
                )}
              </section>
            ))}
          </div>
        )}
      </details>
      <Translation block={block} onError={onError} />
    </div>
  );
}
export function ProcessGroup({
  blocks,
  view,
  onError,
  live,
}: {
  blocks: TraceBlock[];
  view: TextView;
  onError: (text: string) => void;
  live?: string;
}) {
  const entries = blocks.filter((b) => b.kind !== "final");
  if (!entries.length && !live) return null;
  const calls = new Set(
    entries
      .filter((b) => b.kind === "tool")
      .map((b) => b.runId + ":" + b.toolId)
      .filter(Boolean),
  );
  const results = new Map<string, TraceBlock[]>();
  for (const block of entries)
    if (
      isToolDetail(block) &&
      block.toolId &&
      calls.has(block.runId + ":" + block.toolId)
    )
      results.set(block.runId + ":" + block.toolId, [
        ...(results.get(block.runId + ":" + block.toolId) || []),
        block,
      ]);
  const groups: { dialogue: boolean; blocks: TraceBlock[] }[] = [];
  for (const block of entries) {
    if (
      isToolDetail(block) &&
      block.toolId &&
      calls.has(block.runId + ":" + block.toolId)
    )
      continue;
    const dialogue = block.kind === "commentary";
    if (!dialogue && groups.at(-1)?.dialogue === false)
      groups.at(-1)!.blocks.push(block);
    else groups.push({ dialogue, blocks: [block] });
  }
  return (
    <div className="process-group">
      {groups.map((group) =>
        group.dialogue ? (
          group.blocks.map((block) => (
            <section
              className={`process-dialogue ${block.parentToolId ? "subagent" : ""}`}
              key={block.id}
            >
              <div className="process-dialogue-head">
                <span>{block.parentToolId ? "子代理" : "Claude Code"}</span>
                <Translation block={block} onError={onError} />
              </div>
              <BlockText
                original={block.original}
                chinese={block.chinese}
                view={view}
              />
            </section>
          ))
        ) : (
          <div className="process-tools" key={group.blocks[0].id}>
            {group.blocks.map((block) => (
              <ToolDetail
                key={block.id}
                block={block}
                results={
                  block.toolId && block.kind === "tool"
                    ? results.get(block.runId + ":" + block.toolId) || []
                    : []
                }
                view={view}
                onError={onError}
              />
            ))}
          </div>
        ),
      )}
      {live && (
        <section className="process-dialogue process-stream">
          <span className="language-label">正在接收</span>
          <RichText text={live} rich={false} />
        </section>
      )}
    </div>
  );
}
