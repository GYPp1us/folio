export type Report = {
  id: string;
  title: string;
  repo: string;
  sessionId: string;
  sourceSessionAvailable?: boolean;
  runId?: string;
  kind: "static" | "service";
  createdAt: string;
  expiresAt?: string;
  state: "running" | "ready" | "stopped" | "error";
  entry: string;
  files?: Record<string, { mime: string; size: number }>;
  size?: number;
  command?: string;
  cwd?: string;
  port?: number;
  catalog?: Record<string, string>;
  translatedCatalog?: Record<string, string>;
  translationState?: "none" | "pending" | "done" | "error";
};

export function reportReopenPrompt(report: Pick<Report, "id" | "title">) {
  return `请在本会话的原有上下文中重新发布临时服务“${report.title}”（原发布 ${report.id}），并提供新的预览链接。`;
}
