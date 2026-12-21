import { useCallback, useEffect, useState } from "react";
import {
  decide, decideApproval, listExecutions, listModelRuns, updateActionItem, verifyExecution,
  type ActionItem, type ApprovalRequest, type BoardDecision, type Meeting, type ModelRun, type TaskExecution,
} from "../lib/boardroom";
import { agentOf, authorityLabel, companyOf, Empty, errorText, fmtDateTime, humanize, Pill, statusOf, statusTone, StatusDot, type BoardroomCtx } from "./shared";

const ask = (label: string) => window.prompt(label) ?? null;

export function DecisionsView({ ctx, decisions, meetings }: { ctx: BoardroomCtx; decisions: BoardDecision[]; meetings: Meeting[] }) {
  const [filter, setFilter] = useState("all");
  const shown = decisions.filter((d) => filter === "all" || d.status === filter);
  const act = async (d: BoardDecision, status: "approved" | "rejected" | "deferred" | "under_review") => {
    const note = ask(`Note for ${d.decision_ref} (${status})`);
    if (note === null) return;
    try { await decide(d.id, status, note); ctx.notify(`${d.decision_ref} ${humanize(status).toLowerCase()}.`); await ctx.reload(); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  };
  return (
    <div>
      <header className="br-section-head"><div><p className="br-kicker">DECISION REGISTER</p><h2>Decisions ({decisions.length})</h2></div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter decisions">
          {["all", "proposed", "under_review", "approved", "rejected", "deferred", "in_execution", "completed", "failed"].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </select>
      </header>
      {shown.length === 0 && <Empty title="No decisions recorded.">Decisions are proposed by the meeting coordinator after a board discussion and wait here for approval.</Empty>}
      <table className="br-table">
        <thead><tr><th>ID</th><th>Decision</th><th>Company</th><th>Authority</th><th>Origin</th><th>Status</th><th /></tr></thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.id}>
              <td className="br-mono">{d.decision_ref}</td>
              <td>{d.description}{d.expected_outcome ? <small className="br-block br-muted">Expected: {d.expected_outcome}</small> : null}
                {d.decision_owner_agent_id ? <small className="br-block br-muted">Owner: {agentOf(ctx, d.decision_owner_agent_id)?.display_name}</small> : null}
                {d.decision_note ? <small className="br-block">Note: {d.decision_note}</small> : null}</td>
              <td>{companyOf(ctx, d.company_id)?.name}</td>
              <td>{authorityLabel(d.authority_level)}</td>
              <td>{meetings.find((m) => m.id === d.meeting_id)?.title ?? "—"}<small className="br-block br-muted">{fmtDateTime(d.created_at)}</small></td>
              <td><Pill tone={statusTone(d.status)}>{humanize(d.status)}</Pill></td>
              <td>{ctx.canAdminister && ["proposed", "under_review", "deferred"].includes(d.status) && (d.authority_level < 4 || ctx.isOwner) && (
                <div className="br-inline-actions">
                  <button className="br-link" onClick={() => void act(d, "approved")}>Approve</button>
                  <button className="br-link" onClick={() => void act(d, "rejected")}>Reject</button>
                  {d.status !== "deferred" && <button className="br-link" onClick={() => void act(d, "deferred")}>Defer</button>}
                </div>
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ActionItemsView({ ctx, actions }: { ctx: BoardroomCtx; actions: ActionItem[] }) {
  const [executions, setExecutions] = useState<TaskExecution[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState("open");
  useEffect(() => { void listExecutions(ctx.portfolioId).then(setExecutions).catch(() => setExecutions([])); }, [ctx.portfolioId, actions]);

  const shown = actions.filter((a) => filter === "all" ? true : filter === "open" ? !["completed", "cancelled", "failed"].includes(a.status) : a.status === filter);

  const intervene = async (a: ActionItem, status: "blocked" | "cancelled" | "assigned") => {
    const reason = ask(`Reason (${a.task_ref} → ${status})`);
    if (reason === null) return;
    try { await updateActionItem(a.id, { status, status_reason: reason }); ctx.notify(`${a.task_ref} updated.`); await ctx.reload(); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  };
  const reassign = async (a: ActionItem, agentId: string) => {
    try { await updateActionItem(a.id, { assigned_agent_id: agentId || null }); ctx.notify(`${a.task_ref} reassigned.`); await ctx.reload(); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  };
  const verify = async (x: TaskExecution, accept: boolean) => {
    const note = ask(accept ? "Confirm the result meets the acceptance criteria (note)" : "Why is the result rejected?");
    if (note === null) return;
    try { await verifyExecution(x.id, accept, note); ctx.notify(accept ? "Result verified; task completed." : "Result rejected."); await ctx.reload(); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  };

  return (
    <div>
      <header className="br-section-head"><div><p className="br-kicker">ACTION ITEMS</p><h2>Assigned work</h2></div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter action items">
          {["open", "all", "waiting_for_approval", "blocked", "under_review", "completed", "failed", "cancelled"].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </select>
      </header>
      <p className="br-footnote">A task is completed only when a person verifies a successful execution against its acceptance criteria. No execution worker is connected yet, so no task can currently progress past assignment automatically.</p>
      {shown.length === 0 && <Empty title="No action items in this view." />}
      {shown.map((a) => {
        const runs = executions.filter((x) => x.action_item_id === a.id);
        const company = companyOf(ctx, a.company_id);
        return (
          <article key={a.id} className="br-task">
            <button className="br-task-head" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id}>
              <span className="br-mono">{a.task_ref}</span><span className="br-task-desc">{a.description}</span>
              <Pill tone={statusTone(a.status)}>{humanize(a.status)}</Pill>
            </button>
            {open === a.id && (
              <div className="br-task-body">
                <dl className="br-facts">
                  <div><dt>Company</dt><dd>{company?.name}</dd></div>
                  <div><dt>Assigned to</dt><dd>{ctx.canAdminister && !["completed", "cancelled"].includes(a.status) ? (
                    <select value={a.assigned_agent_id ?? ""} onChange={(e) => void reassign(a, e.target.value)} aria-label="Reassign">
                      <option value="">Unassigned</option>
                      {ctx.agents.filter((x) => x.company_id === a.company_id || companyOf(ctx, x.company_id)?.company_role === "holding").map((x) => <option key={x.id} value={x.id}>{x.display_name}</option>)}
                    </select>) : agentOf(ctx, a.assigned_agent_id)?.display_name ?? "Unassigned"}</dd></div>
                  <div><dt>Authority</dt><dd>{authorityLabel(a.authority_level)}</dd></div>
                  <div><dt>Priority</dt><dd>{humanize(a.priority)}</dd></div>
                  <div><dt>Deadline</dt><dd>{fmtDateTime(a.deadline)}</dd></div>
                  <div><dt>Created</dt><dd>{fmtDateTime(a.created_at)}</dd></div>
                </dl>
                <p><strong>Acceptance criteria:</strong> {a.acceptance_criteria}</p>
                {a.expected_deliverable && <p><strong>Deliverable:</strong> {a.expected_deliverable}</p>}
                {a.status_reason && <p className="br-muted">{a.status_reason}</p>}
                <h4>Execution record ({runs.length})</h4>
                {runs.length === 0 ? <p className="br-muted">No execution has been recorded for this task.</p> : runs.map((x) => (
                  <div key={x.id} className="br-execution">
                    <p><Pill tone={statusTone(x.status)}>{humanize(x.status)}</Pill> attempt {x.attempt} · {agentOf(ctx, x.agent_id)?.display_name} · {fmtDateTime(x.started_at)} → {fmtDateTime(x.ended_at)}
                      {" "}<Pill tone={statusTone(x.verification_status)}>{humanize(x.verification_status)}</Pill></p>
                    {x.result_summary && <p>{x.result_summary}</p>}
                    {x.attempted && <p className="br-small"><strong>Attempted:</strong> {x.attempted}</p>}
                    {x.failed_parts && <p className="br-small"><strong>Failed:</strong> {x.failed_parts}</p>}
                    {x.missing_access && <p className="br-small"><strong>Missing access:</strong> {x.missing_access}</p>}
                    {x.next_step && <p className="br-small"><strong>Next:</strong> {x.next_step}</p>}
                    {x.output_reference && <p className="br-small">Output: {x.output_reference}</p>}
                    {ctx.canAdminister && x.status === "succeeded" && x.verification_status === "unverified" && (
                      <div className="br-inline-actions"><button className="br-link" onClick={() => void verify(x, true)}>Verify result</button><button className="br-link" onClick={() => void verify(x, false)}>Reject result</button></div>
                    )}
                  </div>
                ))}
                {ctx.canAdminister && !["completed", "cancelled", "failed"].includes(a.status) && (
                  <div className="br-inline-actions">
                    {a.status !== "blocked" && <button className="br-link" onClick={() => void intervene(a, "blocked")}>Mark blocked</button>}
                    {a.status === "blocked" && a.assigned_agent_id && <button className="br-link" onClick={() => void intervene(a, "assigned")}>Unblock</button>}
                    <button className="br-link" onClick={() => void intervene(a, "cancelled")}>Cancel task</button>
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

export function ApprovalsView({ ctx, approvals, actions, decisions }: { ctx: BoardroomCtx; approvals: ApprovalRequest[]; actions: ActionItem[]; decisions: BoardDecision[] }) {
  const subject = (a: ApprovalRequest) => a.subject_type === "action_item" ? actions.find((x) => x.id === a.subject_id)?.task_ref
    : a.subject_type === "board_decision" ? decisions.find((x) => x.id === a.subject_id)?.decision_ref : "Intercompany request";
  const act = async (a: ApprovalRequest, approve: boolean) => {
    const note = ask(approve ? "Approval note (conditions, caps)" : "Reason for rejection");
    if (note === null) return;
    try { await decideApproval(a.id, approve, note); ctx.notify(approve ? "Approved." : "Rejected."); await ctx.reload(); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  };
  return (
    <div>
      <header className="br-section-head"><div><p className="br-kicker">GOVERNANCE</p><h2>Approvals</h2></div></header>
      <p className="br-footnote">Level 3 actions require an owner or admin. Level 4 actions (bank transfers, borrowing, ownership, legal agreements, material strategy) require the founder. No agent can approve, whatever its title.</p>
      {approvals.length === 0 && <Empty title="No approval requests." />}
      {approvals.map((a) => (
        <div key={a.id} className="br-approval">
          <div><Pill tone={a.authority_level === 4 ? "bad" : "warn"}>{authorityLabel(a.authority_level)}</Pill> <span className="br-mono">{subject(a)}</span></div>
          <p>{a.summary}</p>
          <div className="br-inline-actions">
            <Pill tone={statusTone(a.status)}>{humanize(a.status)}</Pill>
            <small className="br-muted">{fmtDateTime(a.created_at)}</small>
            {a.status === "pending" && ctx.canAdminister && (a.authority_level < 4 || ctx.isOwner) && <>
              <button className="br-link" onClick={() => void act(a, true)}>Approve</button>
              <button className="br-link" onClick={() => void act(a, false)}>Reject</button>
            </>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function OperationsView({ ctx }: { ctx: BoardroomCtx }) {
  const [runs, setRuns] = useState<ModelRun[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!ctx.canAdminister) return;
    try { setRuns(await listModelRuns(ctx.portfolioId)); } catch (e) { setError(errorText(e)); }
  }, [ctx.portfolioId, ctx.canAdminister]);
  useEffect(() => { void load(); }, [load]);

  const spend = runs.reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  return (
    <div>
      <header className="br-section-head"><div><p className="br-kicker">AGENT OPERATIONS CENTRE</p><h2>What each agent is actually doing</h2></div>
        <button className="secondary-button" onClick={() => { void ctx.reload(); void load(); }}>Refresh</button></header>
      <p className="br-footnote">Status is derived from records: EXECUTING only while a task execution is running, THINKING only while a model call is open. A model response is not task completion.</p>
      <table className="br-table">
        <thead><tr><th>Agent</th><th>Status</th><th>Open items</th><th>Verified</th><th>Failed</th><th>Last model activity</th><th>Last verified result</th></tr></thead>
        <tbody>
          {[...ctx.agents, ...ctx.teamAgents].map((a) => { const s = ctx.status.get(a.id); return (
            <tr key={a.id}>
              <td>{a.display_name}<small className="br-block br-muted">{humanize(a.configuration_status)}</small></td>
              <td><StatusDot status={statusOf(ctx, a)} /></td>
              <td>{s?.open_action_items ?? 0}</td><td>{s?.verified_executions ?? 0}</td><td>{s?.failed_executions ?? 0}</td>
              <td>{fmtDateTime(s?.last_model_activity_at)}</td><td>{fmtDateTime(s?.last_successful_execution_at)}</td>
            </tr>); })}
        </tbody>
      </table>

      {ctx.canAdminister && <>
        <h3 className="br-h3-gap">Model execution log</h3>
        {error && <p className="form-error">{error}</p>}
        <p className="br-muted">{runs.length} recent calls · USD {spend.toFixed(4)} recorded cost</p>
        {runs.length === 0 ? <Empty title="No model calls recorded." /> : (
          <table className="br-table">
            <thead><tr><th>Started</th><th>Agent</th><th>Context</th><th>Model</th><th>Status</th><th>Tokens in/out</th><th>Cost USD</th></tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={r.id}>
                <td>{fmtDateTime(r.started_at)}</td><td>{agentOf(ctx, r.agent_id)?.display_name ?? "—"}</td><td>{humanize(r.context_type)}</td>
                <td className="br-mono">{r.model}</td><td><Pill tone={statusTone(r.status)}>{humanize(r.status)}</Pill>{r.error_code ? <small className="br-block br-muted">{r.error_code}</small> : null}</td>
                <td>{r.input_tokens ?? "—"} / {r.output_tokens ?? "—"}</td><td>{r.cost_usd === null ? "—" : Number(r.cost_usd).toFixed(5)}</td>
              </tr>))}</tbody>
          </table>
        )}
      </>}
    </div>
  );
}
