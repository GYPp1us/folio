import { t } from "./i18n";
import { useState } from "react";
import {
  ChevronDown,
  Folder,
  FolderOpen,
  MessageSquare,
  MoreHorizontal,
  Search,
} from "lucide-react";
import type { Session } from "../shared/types";

const labels = { running: "运行中", review: "待审阅", error: "出错" } as const;
export function WorkspaceHistory({
  sessions,
  current,
  state,
  onOpen,
  onManage,
}: {
  sessions: Session[];
  current?: Session;
  state?: Session["workspaceState"];
  onOpen: (session: Session) => void;
  onManage: (session: Session) => void;
}) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const query = search.trim().toLocaleLowerCase();
  const groups = new Map<string, Session[]>();
  for (const session of sessions) {
    if (
      query &&
      ![session.title, session.repo].some((value) =>
        value.toLocaleLowerCase().includes(query),
      )
    )
      continue;
    if (!groups.has(session.repo)) groups.set(session.repo, []);
    groups.get(session.repo)!.push(session);
  }
  return (
    <>
      <label className="session-search">
        <Search size={15} />
        <input
          aria-label={t("搜索会话")}
          value={search}
          placeholder={t("搜索会话或仓库")}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <div className="nav-heading">
        <span>{t("工作区")}</span>
        <span>{groups.size}</span>
      </div>
      <nav className="session-list" aria-label={t("按仓库分组的会话")}>
        {[...groups].map(([repo, items]) => {
          const open = !!query || (expanded[repo] ?? repo === current?.repo);
          const Icon = open ? FolderOpen : Folder;
          return (
            <section className="repo-group" key={repo}>
              <button
                type="button"
                className="repo-heading"
                aria-expanded={open}
                onClick={() =>
                  setExpanded((previous) => ({ ...previous, [repo]: !open }))
                }
              >
                <Icon size={15} />
                <span>{repo}</span>
                <small>{items.length}</small>
                <ChevronDown size={13} />
              </button>
              {open &&
                items.map((item) => {
                  const selected = item.id === current?.id;
                  const status = selected ? state : item.workspaceState;
                  return (
                    <div
                      className={"session-item" + (selected ? " active" : "")}
                      key={item.id}
                    >
                      <button
                        aria-current={selected ? "page" : undefined}
                        onClick={() => onOpen(item)}
                      >
                        <MessageSquare size={12} />
                        <span title={item.title}>{item.title}</span>
                        {status && (
                          <small className="session-badge" data-state={status}>
                            {t(labels[status])}
                          </small>
                        )}
                      </button>
                      <button
                        className="icon"
                        aria-label={t("管理会话 ") + item.title}
                        onClick={() => onManage(item)}
                      >
                        <MoreHorizontal size={14} />
                      </button>
                    </div>
                  );
                })}
            </section>
          );
        })}
        {!groups.size && <p className="muted">{t("没有匹配的会话")}</p>}
      </nav>
    </>
  );
}
