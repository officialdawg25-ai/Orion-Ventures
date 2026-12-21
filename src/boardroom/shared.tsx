import type { AgentStatusRow, Company, ExecutiveAgent, GatewayStatus, OperationalStatus } from "../lib/boardroom";

export type BoardroomCtx = {
  portfolioId: string;
  userId: string;
  canAdminister: boolean;
  isOwner: boolean;
  companies: Company[];
  agents: ExecutiveAgent[];
  /** Operating-team agents (orchestrators and operators); kept apart from the executive roster. */
  teamAgents: ExecutiveAgent[];
  status: Map<string, AgentStatusRow>;
  gateway: GatewayStatus | null;
  reload: () => Promise<void>;
  notify: (message: string, kind?: "ok" | "error") => void;
};

export function fmtDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short" }).format(d);
}

export function humanize(value: string) {
  return value.replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function companyOf(ctx: BoardroomCtx, companyId: string | null | undefined) {
  return ctx.companies.find((c) => c.id === companyId);
}

export function agentOf(ctx: BoardroomCtx, agentId: string | null | undefined) {
  return ctx.agents.find((a) => a.id === agentId) ?? ctx.teamAgents.find((a) => a.id === agentId);
}

export function statusOf(ctx: BoardroomCtx, agent: ExecutiveAgent): OperationalStatus {
  return ctx.status.get(agent.id)?.operational_status ?? "OFFLINE";
}

const STATUS_LABEL: Record<OperationalStatus, string> = {
  ONLINE: "Online", IDLE: "Idle", THINKING: "Thinking", EXECUTING: "Executing", WAITING: "Waiting",
  BLOCKED: "Blocked", ERROR: "Error", OFFLINE: "Offline",
};

export function StatusDot({ status }: { status: OperationalStatus }) {
  return <span className={`br-status br-status-${status.toLowerCase()}`}><span className="br-dot" aria-hidden="true" />{STATUS_LABEL[status]}</span>;
}

export function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "warn" | "good" | "bad" | "accent" }) {
  return <span className={`br-pill br-pill-${tone}`}>{children}</span>;
}

export function statusTone(status: string): "neutral" | "warn" | "good" | "bad" | "accent" {
  if (["completed", "approved", "verified", "succeeded", "sent"].includes(status)) return "good";
  if (["failed", "rejected", "cancelled", "dead_lettered", "error", "blocked"].includes(status)) return "bad";
  if (["waiting_for_approval", "pending", "under_review", "proposed", "deferred", "partial"].includes(status)) return "warn";
  if (["in_progress", "in_execution", "running", "executing"].includes(status)) return "accent";
  return "neutral";
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="br-empty"><strong>{title}</strong>{children ? <p>{children}</p> : null}</div>;
}

export function errorText(error: unknown): string {
  const message = (error as { message?: string })?.message;
  return message && message.length < 240 ? message : "The request could not be completed. Check your access and that the boardroom migration is installed.";
}

export function authorityLabel(level: number) {
  return ["", "L1 Autonomous", "L2 Delegated", "L3 Human approval", "L4 Founder only"][level] ?? `L${level}`;
}
