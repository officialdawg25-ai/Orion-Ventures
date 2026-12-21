import { useCallback, useEffect, useMemo, useState } from "react";
import {
  gatewayStatus, installGroup, listActionItems, listAgents, listAgentStatus, listApprovals, listCompanies,
  listDecisions, listMeetings, listNotifications, markNotificationRead,
  type ActionItem, type ApprovalRequest, type BoardDecision, type Meeting, type NotificationRow,
} from "../lib/boardroom";
import type { PortfolioRole } from "../lib/portfolio";
import { ExecutiveDirectory } from "./ExecutiveDirectory";
import { MeetingRoom } from "./MeetingRoom";
import { MeetingsView } from "./MeetingsView";
import { OperatingTeams } from "./OperatingTeams";
import { ActionItemsView, ApprovalsView, DecisionsView, OperationsView } from "./Registers";
import { Empty, errorText, fmtDateTime, humanize, Pill, statusOf, statusTone, StatusDot, type BoardroomCtx } from "./shared";
import "./boardroom.css";

export type BoardroomView = "home" | "teams" | "directory" | "meetings" | "decisions" | "actions" | "operations" | "approvals";

const VIEWS: { key: BoardroomView; label: string }[] = [
  { key: "home", label: "Boardroom" },
  { key: "teams", label: "Operating teams" },
  { key: "directory", label: "Executives" },
  { key: "meetings", label: "Meetings" },
  { key: "decisions", label: "Decisions" },
  { key: "actions", label: "Action items" },
  { key: "approvals", label: "Approvals" },
  { key: "operations", label: "Agent operations" },
];

export default function Boardroom({ portfolioId, userId, role }: { portfolioId: string; userId: string; role: PortfolioRole | null }) {
  const [view, setView] = useState<BoardroomView>("home");
  const [openMeetingId, setOpenMeetingId] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [directoryAgentId, setDirectoryAgentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<{ message: string; kind: "ok" | "error" } | null>(null);
  const [data, setData] = useState<{
    companies: BoardroomCtx["companies"]; agents: BoardroomCtx["agents"]; status: BoardroomCtx["status"];
    meetings: Meeting[]; decisions: BoardDecision[]; actions: ActionItem[]; approvals: ApprovalRequest[]; notifications: NotificationRow[];
  }>({ companies: [], agents: [], status: new Map(), meetings: [], decisions: [], actions: [], approvals: [], notifications: [] });
  const [gateway, setGateway] = useState<BoardroomCtx["gateway"]>(null);

  const canAdminister = role === "owner" || role === "admin";

  const reload = useCallback(async () => {
    setLoadError("");
    try {
      const [companies, agents, statusRows, meetings, decisions, actions, approvals, notifications] = await Promise.all([
        listCompanies(portfolioId), listAgents(portfolioId), listAgentStatus(portfolioId), listMeetings(portfolioId),
        listDecisions(portfolioId), listActionItems(portfolioId), listApprovals(portfolioId), listNotifications(portfolioId),
      ]);
      setData({ companies, agents, status: new Map(statusRows.map((s) => [s.agent_id, s])), meetings, decisions, actions, approvals, notifications });
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [portfolioId]);

  useEffect(() => { setLoading(true); void reload(); }, [reload]);
  useEffect(() => {
    if (!canAdminister) return;
    void gatewayStatus(portfolioId).then(setGateway);
  }, [portfolioId, canAdminister]);

  const notify = useCallback((message: string, kind: "ok" | "error" = "ok") => {
    setToast({ message, kind });
    window.setTimeout(() => setToast(null), 6000);
  }, []);

  const ctx: BoardroomCtx = useMemo(() => ({
    portfolioId, userId, canAdminister, isOwner: role === "owner", companies: data.companies,
    agents: data.agents.filter((a) => (a.agent_kind ?? "executive") === "executive"),
    teamAgents: data.agents.filter((a) => a.agent_kind === "orchestrator" || a.agent_kind === "operator"),
    status: data.status, gateway, reload, notify,
  }), [portfolioId, userId, canAdminister, role, data, gateway, reload, notify]);

  if (loading) return <div className="br-shell"><p className="br-muted" role="status">Opening the boardroom…</p></div>;
  if (loadError) return <div className="br-shell"><p className="form-error" role="alert">{loadError}</p></div>;

  if (data.companies.length === 0) {
    return <div className="br-shell"><InstallGroup ctx={ctx} /></div>;
  }

  const openMeeting = data.meetings.find((m) => m.id === openMeetingId);

  return (
    <div className="br-shell">
      <nav className="br-tabs" aria-label="Boardroom sections">
        {VIEWS.map((v) => {
          const count = v.key === "approvals" ? data.approvals.filter((a) => a.status === "pending").length : 0;
          return (
            <button key={v.key} className={view === v.key && !openMeeting ? "active" : ""} aria-current={view === v.key && !openMeeting ? "page" : undefined}
              onClick={() => { setOpenMeetingId(null); setView(v.key); }}>
              {v.label}{count ? <span className="br-count">{count}</span> : null}
            </button>
          );
        })}
      </nav>
      {toast && <p className={`br-toast ${toast.kind === "error" ? "form-error" : "form-success"}`} role={toast.kind === "error" ? "alert" : "status"}>{toast.message}</p>}

      {openMeeting ? (
        <MeetingRoom ctx={ctx} meeting={openMeeting} onClose={() => setOpenMeetingId(null)} />
      ) : view === "home" ? (
        <BoardroomHome ctx={ctx} data={data}
          onCallMeeting={() => { setView("meetings"); setScheduleOpen(true); }}
          onOpenMeeting={setOpenMeetingId}
          onMeetExecutive={(id) => { setDirectoryAgentId(id); setView("directory"); }}
          onNavigate={setView}
          onReadNotification={async (id) => { await markNotificationRead(id).catch(() => undefined); await reload(); }} />
      ) : view === "teams" ? (
        <OperatingTeams ctx={ctx} role={role} />
      ) : view === "directory" ? (
        <ExecutiveDirectory ctx={ctx} initialAgentId={directoryAgentId} actions={data.actions} />
      ) : view === "meetings" ? (
        <MeetingsView ctx={ctx} meetings={data.meetings} scheduleOpen={scheduleOpen} setScheduleOpen={setScheduleOpen} onOpenMeeting={setOpenMeetingId} />
      ) : view === "decisions" ? (
        <DecisionsView ctx={ctx} decisions={data.decisions} meetings={data.meetings} />
      ) : view === "actions" ? (
        <ActionItemsView ctx={ctx} actions={data.actions} />
      ) : view === "approvals" ? (
        <ApprovalsView ctx={ctx} approvals={data.approvals} actions={data.actions} decisions={data.decisions} />
      ) : (
        <OperationsView ctx={ctx} />
      )}
    </div>
  );
}

function InstallGroup({ ctx }: { ctx: BoardroomCtx }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="br-install">
      <p className="br-kicker">ORION EXECUTIVE BOARDROOM</p>
      <h2>The group structure has not been established in this portfolio.</h2>
      <p>Installing creates three company records — Orion Ventures (holding), AI Pulse Grow and Noctra Hours — and the defined executive roles with their reporting lines.
        Every executive starts <strong>unconfigured</strong>: no agent attends a meeting or answers a question until you configure it and a model gateway with an approved budget is in place.</p>
      {ctx.isOwner ? (
        <button className="primary-button" disabled={busy} onClick={async () => {
          setBusy(true);
          try { const n = await installGroup(ctx.portfolioId); ctx.notify(`Installed ${n} executive roles (all unconfigured).`); await ctx.reload(); }
          catch (e) { ctx.notify(errorText(e), "error"); }
          finally { setBusy(false); }
        }}>{busy ? "Installing…" : "Install group structure"}</button>
      ) : <p className="br-muted">Only the portfolio owner can install the group structure.</p>}
    </section>
  );
}

function BoardroomHome({ ctx, data, onCallMeeting, onOpenMeeting, onMeetExecutive, onNavigate, onReadNotification }: {
  ctx: BoardroomCtx;
  data: { meetings: Meeting[]; decisions: BoardDecision[]; actions: ActionItem[]; approvals: ApprovalRequest[]; notifications: NotificationRow[] };
  onCallMeeting: () => void; onOpenMeeting: (id: string) => void; onMeetExecutive: (id: string) => void;
  onNavigate: (v: BoardroomView) => void; onReadNotification: (id: string) => Promise<void>;
}) {
  const now = Date.now();
  const active = data.meetings.filter((m) => m.status === "in_progress");
  const upcoming = data.meetings.filter((m) => m.status === "scheduled" && new Date(m.scheduled_start).getTime() >= now - 3600_000)
    .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start)).slice(0, 5);
  const recent = data.meetings.filter((m) => m.status === "completed").slice(0, 4);
  const pendingDecisions = data.decisions.filter((d) => ["proposed", "under_review"].includes(d.status));
  const openActions = data.actions.filter((a) => !["completed", "cancelled", "failed"].includes(a.status));
  const attention = data.actions.filter((a) => ["blocked", "failed", "waiting_for_approval"].includes(a.status));
  const pendingApprovals = data.approvals.filter((a) => a.status === "pending");
  const configured = ctx.agents.filter((a) => a.configuration_status === "configured");
  const unread = data.notifications.filter((n) => !n.read_at);

  return (
    <div className="br-home">
      <header className="br-masthead">
        <div>
          <p className="br-kicker">ORION VENTURES · EXECUTIVE BOARDROOM</p>
          <h2>{active.length ? `${active.length} meeting${active.length > 1 ? "s" : ""} in session.` : "The board is not in session."}</h2>
          <p className="br-lede">{configured.length} of {ctx.agents.length} executives configured · {openActions.length} open action items · {pendingApprovals.length} awaiting your approval</p>
        </div>
        <div className="br-masthead-actions">
          {ctx.canAdminister && <button className="br-call" onClick={onCallMeeting}>Call a board meeting</button>}
          <div className="br-secondary-actions">
            <button onClick={() => onNavigate("directory")}>Meet an executive</button>
            <button onClick={() => onNavigate("decisions")}>Review decisions</button>
            <button onClick={() => onNavigate("actions")}>Review action items</button>
          </div>
        </div>
      </header>

      {ctx.canAdminister && ctx.gateway?.model_gateway !== "configured" && (
        <div className="br-banner" role="note">
          <strong>Executives cannot respond yet.</strong> The server-side model gateway is {ctx.gateway ? "not configured" : "unreachable (the boardroom function may not be deployed)"}.
          {ctx.gateway?.missing_configuration?.length ? <> Missing: {ctx.gateway.missing_configuration.join(", ")}.</> : null}
          {" "}Meetings, decisions and action items still work; agent contributions will appear only once this is resolved.
        </div>
      )}
      {ctx.canAdminister && ctx.gateway?.budget && Number(ctx.gateway.budget.monthly_cap_usd) === 0 && (
        <div className="br-banner" role="note"><strong>AI budget is USD 0.</strong> The hard stop blocks every model call until the owner sets a monthly cap.</div>
      )}

      <div className="br-grid">
        <section className="br-panel br-span-2">
          <h3>Meetings</h3>
          {active.map((m) => <MeetingLine key={m.id} m={m} live onOpen={onOpenMeeting} />)}
          {upcoming.map((m) => <MeetingLine key={m.id} m={m} onOpen={onOpenMeeting} />)}
          {!active.length && !upcoming.length && <Empty title="No upcoming meetings.">Schedule one, or start an emergency meeting from Meetings.</Empty>}
          {recent.length > 0 && <><h4>Recently completed</h4>{recent.map((m) => <MeetingLine key={m.id} m={m} onOpen={onOpenMeeting} />)}</>}
        </section>

        <section className="br-panel">
          <h3>Requires your attention</h3>
          {pendingApprovals.slice(0, 4).map((a) => <div className="br-line" key={a.id}><Pill tone="warn">L{a.authority_level}</Pill><span>{a.summary}</span></div>)}
          {pendingDecisions.slice(0, 4).map((d) => <div className="br-line" key={d.id}><Pill tone="warn">{d.decision_ref}</Pill><span>{d.description}</span></div>)}
          {attention.slice(0, 4).map((a) => <div className="br-line" key={a.id}><Pill tone={statusTone(a.status)}>{a.task_ref}</Pill><span>{humanize(a.status)} — {a.description}</span></div>)}
          {!pendingApprovals.length && !pendingDecisions.length && !attention.length && <Empty title="Nothing is waiting on you." />}
        </section>

        <section className="br-panel br-span-2">
          <h3>Executives</h3>
          <div className="br-roster">
            {ctx.companies.map((c) => (
              <div key={c.id} className="br-roster-col">
                <p className="br-company">{c.name}</p>
                {ctx.agents.filter((a) => a.company_id === c.id).slice(0, 8).map((a) => (
                  <button key={a.id} className="br-roster-row" onClick={() => onMeetExecutive(a.id)}>
                    <span>{a.title}</span><StatusDot status={statusOf(ctx, a)} />
                  </button>
                ))}
              </div>
            ))}
          </div>
        </section>

        <section className="br-panel">
          <h3>Company health</h3>
          {ctx.companies.map((c) => {
            const items = data.actions.filter((a) => a.company_id === c.id);
            const done = items.filter((a) => a.status === "completed").length;
            const blocked = items.filter((a) => ["blocked", "failed"].includes(a.status)).length;
            return (
              <div key={c.id} className="br-health">
                <strong>{c.name}</strong>
                <span>{items.length ? `${done} verified complete · ${items.length - done - blocked} open · ${blocked} blocked/failed` : "No tracked work yet"}</span>
                {c.infrastructure_verification !== "verified" && <small>Operational systems not connected — see audit.</small>}
              </div>
            );
          })}
          <p className="br-footnote">Derived only from recorded action items. No external system is read here.</p>
        </section>

        <section className="br-panel br-span-3">
          <h3>Notifications</h3>
          {unread.length ? unread.slice(0, 6).map((n) => (
            <div className="br-line" key={n.id}>
              <Pill>{humanize(n.kind)}</Pill><span>{n.title}{n.body ? ` — ${n.body}` : ""}</span>
              <small>{fmtDateTime(n.created_at)}</small>
              <button className="br-link" onClick={() => void onReadNotification(n.id)}>Mark read</button>
            </div>
          )) : <Empty title="No unread notifications." />}
        </section>
      </div>
    </div>
  );

  function MeetingLine({ m, live, onOpen }: { m: Meeting; live?: boolean; onOpen: (id: string) => void }) {
    return (
      <button className="br-meeting-line" onClick={() => onOpen(m.id)}>
        <span className="br-meeting-when">{live ? <Pill tone="accent">In session</Pill> : fmtDateTime(m.scheduled_start)}</span>
        <span className="br-meeting-title">{m.title}{m.is_emergency ? " · Emergency" : ""}</span>
        <span className="br-muted">{humanize(m.category)}{m.recurrence !== "none" ? ` · ${m.recurrence}` : ""}</span>
      </button>
    );
  }
}
