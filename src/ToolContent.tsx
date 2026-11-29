import { useContext, useMemo, useState } from "react";
import { Check, Circle, CircleDot, Expand } from "lucide-react";
import { diffSections, type PlanItem } from "../shared/tool-view";
import type { TraceBlock } from "../shared/types";
import { WorkbenchContext } from "./workbench-context";
import { CopyButton } from "./ui";

export function PlanList({ items }: { items: PlanItem[] }) {
  return (
    <ol className="plan-steps">
      {items.map((item, i) => {
        const Icon =
          item.status === "completed"
            ? Check
            : item.status === "in_progress"
              ? CircleDot
              : Circle;
        return (
          <li key={i} data-status={item.status}>
            <Icon
              size={14}
              aria-label={
                item.status === "completed"
                  ? "已完成"
                  : item.status === "in_progress"
                    ? "进行中"
                    : "待执行"
              }
            />
            {item.label}
          </li>
        );
      })}
    </ol>
  );
}

export function FileDiff({
  block,
  results,
  inCanvas = false,
}: {
  block: TraceBlock;
  results: TraceBlock[];
  inCanvas?: boolean;
}) {
  const { openDetail } = useContext(WorkbenchContext);
  const sections = useMemo(
    () => diffSections(block, results),
    [block, results],
  );
  const [full, setFull] = useState(false),
    [limit, setLimit] = useState(120);
  if (!sections.length) return null;
  let count = 0,
    plus = 0,
    minus = 0;
  const rendered = sections.map(({ label, lines }, index) => {
    const snapshot = label === "写入内容";
    const rows = [];
    let skipped = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.type === "add") plus++;
      else if (line.type === "del") minus++;
      if (
        line.type === "same" &&
        !full &&
        !snapshot &&
        !lines
          .slice(Math.max(0, i - 2), i + 3)
          .some((other) => other.type !== "same")
      ) {
        skipped++;
        continue;
      }
      if (skipped && count < limit)
        rows.push(
          <div className="diff-gap" key={`gap-${i}`}>
            … {skipped} 行上下文
          </div>,
        );
      skipped = 0;
      if (count++ >= limit) continue;
      rows.push(
        <div className="diff-line" data-kind={line.type} key={i}>
          <span>{line.old}</span>
          <span>{line.next}</span>
          <code>
            {line.type === "add" ? "+" : line.type === "del" ? "−" : " "}{" "}
            {line.text}
          </code>
        </div>,
      );
    }
    if (skipped && count < limit)
      rows.push(
        <div className="diff-gap" key="tail">
          … {skipped} 行上下文
        </div>,
      );
    return (
      rows.length > 0 && (
        <section key={index}>
          <div className="diff-caption">{label}</div>
          {rows}
        </section>
      )
    );
  });
  return (
    <div className="file-diff">
      <div className="code-toolbar">
        <span className="diff-count">
          <b>+{plus}</b> <b>−{minus}</b>
        </span>
        <button
          type="button"
          className="text-button"
          aria-pressed={full}
          onClick={() => {
            setFull(!full);
            setLimit(120);
          }}
        >
          {full ? "简洁上下文" : "完整上下文"}
        </button>
        {!inCanvas && (
          <button
            type="button"
            className="icon"
            aria-label="在画布查看文件差异"
            title="在画布查看文件差异"
            onClick={() =>
              openDetail(
                "文件差异",
                <FileDiff block={block} results={results} inCanvas />,
              )
            }
          >
            <Expand size={14} />
          </button>
        )}
      </div>
      <div className="diff-scroll" tabIndex={0} aria-label="文件差异行">
        {rendered}
      </div>
      {count > limit && (
        <button
          className="code-more"
          type="button"
          onClick={() => setLimit(limit + 200)}
        >
          再显示 {Math.min(200, count - limit)} 行 · 余 {count - limit} 行
        </button>
      )}
      {limit > 120 && (
        <button
          className="code-more"
          type="button"
          onClick={() => setLimit(120)}
        >
          折叠长改动
        </button>
      )}
    </div>
  );
}

export function CodeBlock({
  text,
  language,
  inCanvas = false,
}: {
  text: string;
  language: string;
  inCanvas?: boolean;
}) {
  const { openDetail } = useContext(WorkbenchContext);
  const [full, setFull] = useState(inCanvas);
  const lines = useMemo(() => text.split("\n"), [text]);
  const long = lines.length > 18;
  return (
    <div className="source-block">
      <div className="code-toolbar">
        <span>{language || "纯文本"}</span>
        <small>{lines.length} 行</small>
        <CopyButton text={text} />
        {!inCanvas && (
          <button
            className="icon"
            type="button"
            aria-label="在画布阅读代码"
            title="在画布阅读代码"
            onClick={() =>
              openDetail(
                language ? `${language} 代码` : "代码",
                <CodeBlock text={text} language={language} inCanvas />,
              )
            }
          >
            <Expand size={14} />
          </button>
        )}
      </div>
      <pre>
        <code>{long && !full ? lines.slice(0, 12).join("\n") : text}</code>
      </pre>
      {long && (
        <button
          type="button"
          className="code-more"
          aria-expanded={full}
          onClick={() => setFull(!full)}
        >
          {full ? "折叠代码" : `展开其余 ${lines.length - 12} 行`}
        </button>
      )}
    </div>
  );
}
