import { useEffect, useMemo, useState } from "react";
import { setAgentConfiguration, type ActionItem } from "../lib/boardroom";
import { PrivateConversation } from "./PrivateConversation";
import { agentOf, authorityLabel, companyOf, errorText, fmtDateTime, humanize, Pill, statusOf, statusTone, StatusDot, type BoardroomCtx } from "./shared";

export function ExecutiveDirectory({ ctx, initialAgentId, actions }: { ctx: BoardroomCtx; initialAgentId: string | null; actions: ActionItem[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(initialAgentId ?? ctx.agents[0]?.id ?? null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (initialAgentId) setSelectedId(initialAgentId); }, [initialAgentId]);

  const agent = agentOf(ctx, selectedId);
  const filtered = useMemo(() => ctx.agents.filter((a) => `${a.display_name} ${a.department}`.toLowerCase().includes(filter.toLowerCase())), [ctx.agents, filter]);
  const status = agent ? ctx.status.get(agent.id) : undefined;
  const assigned = agent ? actions.filter((a) => a.assigned_agent_id === agent.id) : [];

  const configure = async (patch: Parameters<typeof setAgentConfiguration>[1]) => {
    if (!agent) return;
    setBusy(true);
    try { await setAgentConfiguration(agent.id, patch); await ctx.reload(); ctx.notify("Executive updated."); }
    catch (e) { ctx.notify(errorText(e), "error"); }
    finally { setBusy(false); }
  };

  return (
    <div className="br-directory">
      <aside className="br-directory-list">
        <input className="br-search" placeholder="Search executives" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search executives" />
        {ctx.companies.map((c) => {
          const members = filtered.filter((a) => a.company_id === c.id);
          if (!members.length) return null;
          return (
            <div key={c.id}>
              <p className="br-company">{c.name}</p>
              {members.map((a) => (
                <button key={a.id} className={`br-roster-row ${a.id === selectedId ? "active" : ""}`} onClick={() => setSelectedId(a.id)}>
                  <span>{a.title}</span><StatusDot status={statusOf(ctx, a)} />
                </button>
              ))}
            </div>
          );
        })}
      </aside>

      {agent ? (
        <div className="br-profile">
          <header className="br-profile-head">
            <div>
              <p className="br-kicker">{companyOf(ctx, agent.company_id)?.name.toUpperCase()} · {agent.department.toUpperCase()}</p>
              <h2>{agent.title}</h2>
              <p className="br-lede">{agent.mandate}</p>
            </div>
            <StatusDot status={statusOf(ctx, agent)} />
          </header>

          <dl className="br-facts">
            <div><dt>Reports to</dt><dd>{agentOf(ctx, agent.supervisor_agent_id)?.display_name ?? "Founder"}</dd></div>
            <div><dt>Authority ceiling</dt><dd>{authorityLabel(agent.max_authority_level)}</dd></div>
            <div><dt>Model tier</dt><dd>{humanize(agent.model_tier)}</dd></div>
            <div><dt>Configuration</dt><dd>{humanize(agent.configuration_status)}{agent.availability === "unavailable" ? ` · unavailable${agent.unavailability_reason ? `: ${agent.unavailability_reason}` : ""}` : ""}</dd></div>
            <div><dt>Verified executions</dt><dd>{status?.verified_executions ?? 0}</dd></div>
            <div><dt>Failed executions</dt><dd>{status?.failed_executions ?? 0}</dd></div>
            <div><dt>Last model activity</dt><dd>{fmtDateTime(status?.last_model_activity_at)}</dd></div>
            <div><dt>Last verified result</dt><dd>{fmtDateTime(status?.last_successful_execution_at)}</dd></div>
          </dl>

          {agent.responsibilities.length > 0 && <p className="br-responsibilities"><strong>Responsibilities:</strong> {agent.responsibilities.join(" · ")}</p>}

          {ctx.canAdminister && (
            <div className="br-config-row">
              {agent.configuration_status !== "configured"
                ? <button className="secondary-button" disabled={busy} onClick={() => void configure({ configuration_status: "configured" })}>Mark configured</button>
                : <button className="secondary-button" disabled={busy} onClick={() => void configure({ configuration_status: "suspended" })}>Suspend</button>}
              {agent.availability === "available"
                ? <button className="secondary-button" disabled={busy} onClick={() => void configure({ availability: "unavailable", unavailability_reason: "Marked unavailable by founder" })}>Mark unavailable</button>
                : <button className="secondary-button" disabled={busy} onClick={() => void configure({ availability: "available", unavailability_reason: "" })}>Mark available</button>}
              <small className="br-muted">“Configured” permits participation. Responses still require the model gateway and a non-zero budget.</small>
            </div>
          )}

          <section className="br-subsection">
            <h3>Assigned work ({assigned.length})</h3>
            {assigned.length ? assigned.slice(0, 8).map((a) => (
              <div key={a.id} className="br-line"><Pill tone={statusTone(a.status)}>{a.task_ref}</Pill><span>{a.description}</span><small>{humanize(a.status)}</small></div>
            )) : <p className="br-muted">No action items assigned.</p>}
          </section>

          <PrivateConversation key={agent.id} ctx={ctx} agent={agent} />
        </div>
      ) : <p className="br-muted">Select an executive.</p>}
    </div>
  );
}
