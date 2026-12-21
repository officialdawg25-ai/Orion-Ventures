import { useCallback, useEffect, useMemo, useState } from "react";
import { installGroup, setAgentConfiguration, type Company, type ExecutiveAgent } from "../lib/boardroom";
import {
  DEPARTMENT_KEYS, RULE_FOLDERS, listCompanyIntegrations, listContent, listDepartments, listIntegrationCatalog, listInterruptRules,
  listInterrupts, listKnowledge, listRoleCatalog, runOperator, runTeam, statusToday,
  type CompanyIntegration, type ContentItem, type Department, type DepartmentKey, type IntegrationCatalogEntry, type Interrupt,
  type InterruptRule, type KnowledgeDoc, type RoleCatalogEntry, type StatusToday,
} from "../lib/growth";
import { Empty, errorText, Pill, statusOf, StatusDot, type BoardroomCtx } from "./shared";
import { AnalyticsLoop, ApprovalDesk, Connections, InterruptsView, LeadsAndBookings, MorningPage, RulesOnce } from "./TeamWorkspace";

export type TeamView = "map" | "rules" | "desk" | "leads" | "loop" | "interrupts" | "brief" | "connections";
const VIEWS: { key: TeamView; label: string }[] = [
  { key: "map", label: "Team map" },
  { key: "rules", label: "Rules once" },
  { key: "desk", label: "Approval desk" },
  { key: "leads", label: "Leads & bookings" },
  { key: "loop", label: "Analytics loop" },
  { key: "interrupts", label: "Interrupts" },
  { key: "brief", label: "Morning page" },
  { key: "connections", label: "Connections" },
];

const STATUS_COMMAND: Record<string, string> = { orion: "group", pulse: "marketing", noctra: "studio" };

export type TeamData = {
  company: Company;
  departments: Department[];
  roles: Map<string, RoleCatalogEntry>;
  catalog: Map<string, IntegrationCatalogEntry>;
  integrations: CompanyIntegration[];
  knowledge: KnowledgeDoc[];
  content: ContentItem[];
  interrupts: Interrupt[];
  rules: InterruptRule[];
  status: StatusToday | null;
  agents: ExecutiveAgent[];
};

export type TeamCtx = BoardroomCtx & { team: TeamData; refresh: () => Promise<void>; canEdit: boolean };

export function OperatingTeams({ ctx, role }: { ctx: BoardroomCtx; role: string | null }) {
  const operating = ctx.companies;
  const [companyId, setCompanyId] = useState<string>(operating.find((c) => c.code === "pulse")?.id ?? operating[0]?.id ?? "");
  const [view, setView] = useState<TeamView>("map");
  const [team, setTeam] = useState<TeamData | null>(null);
  const [error, setError] = useState("");
  const company = operating.find((c) => c.id === companyId) ?? null;
  const canEdit = role === "owner" || role === "admin" || role === "editor";

  const refresh = useCallback(async () => {
    if (!company) return;
    setError("");
    try {
      const [departments, roles, catalog, integrations, knowledge, content, interrupts, rules, status] = await Promise.all([
        listDepartments(), listRoleCatalog(), listIntegrationCatalog(), listCompanyIntegrations(company.id), listKnowledge(company.id),
        listContent(company.id), listInterrupts(ctx.portfolioId), listInterruptRules(), statusToday(company.id).catch(() => null),
      ]);
      setTeam({
        company, departments: departments.filter((d) => d.company_code === company.code),
        roles: new Map(roles.map((r) => [r.role_key, r])), catalog: new Map(catalog.map((c) => [c.integration_key, c])),
        integrations, knowledge, content, interrupts: interrupts.filter((i) => i.company_id === company.id || i.company_id === null), rules, status,
        agents: ctx.teamAgents.filter((a) => a.company_id === company.id),
      });
    } catch (e) {
      setError(errorText(e));
    }
  }, [company, ctx.portfolioId, ctx.teamAgents]);

  useEffect(() => { void refresh(); }, [refresh]);

  if (!ctx.teamAgents.length) {
    return (
      <section className="br-install">
        <p className="br-kicker">OPERATING TEAMS</p>
        <h2>Install the three operating teams</h2>
        <p>Each company gets a one-person team: an orchestrator and 35 agents in seven departments (research and content, creative studio,
          distribution and community, email and nurture, leads and booking, search and website, and the analytics loop), with rules written once,
          an approval desk, a measured loop and a morning page.</p>
        <p>Every agent is installed <strong>unconfigured</strong> and every tool <strong>not connected</strong>. Nothing posts, sends, books or charges on its own.</p>
        {ctx.isOwner ? (
          <button className="primary-button" onClick={async () => {
            try { await installGroup(ctx.portfolioId); ctx.notify("Operating teams installed (all agents unconfigured)."); await ctx.reload(); }
            catch (e) { ctx.notify(errorText(e), "error"); }
          }}>Install operating teams</button>
        ) : <p className="br-muted">Only the portfolio owner can install the operating teams.</p>}
      </section>
    );
  }

  const tctx: TeamCtx | null = team ? { ...ctx, team, refresh, canEdit } : null;
  const openInterrupts = team?.interrupts.filter((i) => i.status === "open").length ?? 0;
  const waiting = team?.content.filter((c) => c.status === "pending_approval").length ?? 0;

  return (
    <div className="ot-shell">
      <div className="ot-companies" role="tablist" aria-label="Company">
        {operating.map((c) => (
          <button key={c.id} role="tab" aria-selected={c.id === companyId} className={c.id === companyId ? "active" : ""}
            onClick={() => { setCompanyId(c.id); setTeam(null); }}>{c.name}</button>
        ))}
      </div>
      <nav className="br-subtabs ot-views" aria-label="Operating team sections">
        {VIEWS.map((v) => (
          <button key={v.key} className={view === v.key ? "active" : ""} onClick={() => setView(v.key)}>
            {v.label}
            {v.key === "desk" && waiting ? <span className="br-count">{waiting}</span> : null}
            {v.key === "interrupts" && openInterrupts ? <span className="br-count">{openInterrupts}</span> : null}
          </button>
        ))}
      </nav>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!tctx ? <p className="br-muted" role="status">Loading the operating team…</p>
        : view === "map" ? <TeamMap tctx={tctx} onNavigate={setView} />
        : view === "rules" ? <RulesOnce tctx={tctx} />
        : view === "desk" ? <ApprovalDesk tctx={tctx} />
        : view === "leads" ? <LeadsAndBookings tctx={tctx} />
        : view === "loop" ? <AnalyticsLoop tctx={tctx} />
        : view === "interrupts" ? <InterruptsView tctx={tctx} />
        : view === "brief" ? <MorningPage tctx={tctx} command={STATUS_COMMAND[tctx.team.company.code] ?? "team"} />
        : <Connections tctx={tctx} />}
    </div>
  );
}

// ---------------------------------------------------------------- the map

function integrationLive(status: string | undefined) {
  return status === "verified" || status === "owner_attested";
}

function Chip({ tctx, ikey }: { tctx: TeamCtx; ikey: string }) {
  const entry = tctx.team.catalog.get(ikey);
  const status = tctx.team.integrations.find((i) => i.integration_key === ikey)?.status;
  return (
    <span className={`ot-chip ${integrationLive(status) ? "on" : "off"}`} title={`${entry?.name ?? ikey}: ${status ? status.replace(/_/g, " ") : "not connected"}`}>
      {entry?.name ?? ikey}
    </span>
  );
}

/** The video's side servers, mapped to the tools each depends on. Live only when a mapped tool is attested or verified. */
const SERVERS: { name: string; lines: { label: string; tools: string[] }[] }[] = [
  { name: "Signal server", lines: [{ label: "views", tools: ["metricool", "tiktok", "youtube", "instagram", "linkedin"] }, { label: "search", tools: ["semrush", "google_trends"] }, { label: "payments", tools: ["stripe"] }] },
  { name: "Render server", lines: [{ label: "video", tools: ["higgsfield", "loom", "capcut"] }, { label: "voice", tools: ["elevenlabs"] }, { label: "graphics", tools: ["canva", "figma"] }] },
  { name: "Lead server", lines: [{ label: "replies", tools: ["manychat", "linkedin"] }, { label: "leads", tools: ["hubspot"] }, { label: "calls", tools: ["calendly", "google_calendar"] }] },
];

function TeamMap({ tctx, onNavigate }: { tctx: TeamCtx; onNavigate: (v: TeamView) => void }) {
  const { team } = tctx;
  const [agentId, setAgentId] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const orchestrator = team.agents.find((a) => a.agent_kind === "orchestrator");
  const configured = team.agents.filter((a) => a.configuration_status === "configured").length;
  const placed = (p: CompanyIntegration["placement"]) => team.integrations.filter((i) => i.placement === p).sort((a, b) => a.position - b.position);
  const writtenFolders = new Set(team.knowledge.filter((k) => k.body.trim()).map((k) => k.folder));
  const s = team.status;
  const gatewayReady = tctx.gateway?.model_gateway === "configured";
  const selected = team.agents.find((a) => a.id === agentId) ?? null;

  const run = async (department: DepartmentKey | "all") => {
    setRunning(department);
    const res = await runTeam(team.company.id, department);
    setRunning(null);
    if (!res.ok) { tctx.notify(`Team run did not start: ${res.error.replace(/_/g, " ")}.`, "error"); return; }
    const d = res.data as { ran: number; succeeded: number };
    tctx.notify(`${d.succeeded} of ${d.ran} agents produced drafts. They are on the approval desk.`);
    await tctx.refresh();
  };

  return (
    <div className="ot-map">
      <header className="ot-map-title">
        <p className="br-kicker">{team.company.name.toUpperCase()}</p>
        <h2>The one-person team</h2>
        <p className="br-lede">{team.agents.length} agents · {configured} configured · {writtenFolders.size} of 8 rule folders written ·{" "}
          {team.integrations.filter((i) => integrationLive(i.status)).length} of {team.integrations.length} connections attested</p>
      </header>

      {!gatewayReady && tctx.canAdminister && (
        <div className="br-banner" role="note"><strong>Agents cannot run yet.</strong> The model gateway is not configured on the server,
          so no agent can draft anything. The map, rules, approval desk, records and loop all work without it.</div>
      )}

      <div className="ot-channels" aria-label="Channels">
        {placed("channel").map((i) => <Chip key={i.id} tctx={tctx} ikey={i.integration_key} />)}
      </div>

      <div className="ot-top">
        <section className="ot-box">
          <h3>System of record</h3>
          <div className="ot-chips">{placed("system_of_record").map((i) => <Chip key={i.id} tctx={tctx} ikey={i.integration_key} />)}</div>
        </section>
        <section className="ot-box">
          <h3>You · rules once</h3>
          <div className="ot-chips">{placed("rules").map((i) => <Chip key={i.id} tctx={tctx} ikey={i.integration_key} />)}</div>
        </section>
        <button className="ot-box ot-knowledge" onClick={() => onNavigate("rules")}>
          <h3>Knowledge · {team.knowledge.length} files</h3>
          <code>{RULE_FOLDERS.map((f) => <span key={f} className={writtenFolders.has(f) ? "on" : "off"}>/{f} </span>)}</code>
        </button>
      </div>

      <div className="ot-orchestrator">
        <div>
          <strong>{orchestrator?.title ?? "Orchestrator"}</strong>
          <span>{orchestrator?.mandate}</span>
        </div>
        {tctx.canAdminister && (
          <button className="br-call" disabled={!!running || !gatewayReady} onClick={() => void run("all")}
            title={gatewayReady ? "Runs every configured agent once" : "Model gateway not configured"}>
            {running === "all" ? "Running…" : "Run the team"}
          </button>
        )}
      </div>

      <div className="ot-departments">
        {DEPARTMENT_KEYS.map((key) => {
          const dept = team.departments.find((d) => d.department_key === key);
          const members = team.agents.filter((a) => a.team_department === key);
          return (
            <section key={key} className={`ot-dept ot-dept-${key}`}>
              <header>
                <h3>{dept?.name ?? key}</h3>
                <span className="br-muted">{members.length} agents</span>
              </header>
              <ul>
                {members.map((a) => (
                  <li key={a.id}>
                    <button className="ot-agent" onClick={() => setAgentId(a.id)}>
                      <span className={`ot-agent-dot ${a.configuration_status === "configured" ? "on" : "off"}`} aria-hidden="true" />
                      <span className="ot-agent-name">{a.title}</span>
                      <span className="ot-agent-tools">
                        {(team.roles.get(a.role_key)?.integration_keys ?? []).slice(0, 2).map((k) => (
                          <span key={k} className={`ot-tool ${integrationLive(team.integrations.find((i) => i.integration_key === k)?.status) ? "on" : "off"}`}>
                            {team.catalog.get(k)?.name ?? k}
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {tctx.canAdminister && (
                <div className="ot-dept-actions">
                  <button className="br-link" disabled={!!running || !gatewayReady} onClick={() => void run(key)}>{running === key ? "Running…" : "Run department"}</button>
                  <ConfigureAll tctx={tctx} agents={members} />
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div className="ot-bottom">
        <section className="ot-box">
          <h3>Data · what you see every morning</h3>
          <dl className="ot-index">
            <div><dt>posts</dt><dd>{team.content.filter((c) => c.status === "posted").length}</dd></div>
            <div><dt>drafts</dt><dd>{team.content.filter((c) => ["drafted", "pending_approval"].includes(c.status)).length}</dd></div>
            <div><dt>leads today</dt><dd>{s?.new_leads ?? "—"}</dd></div>
            <div><dt>knowledge</dt><dd>{team.knowledge.length}</dd></div>
          </dl>
        </section>
        <section className="ot-box">
          <h3>Human handoff</h3>
          <div className="ot-handoff">
            <button onClick={() => onNavigate("desk")}><strong>You approve</strong><span>{s?.approvals_waiting ?? 0} waiting</span></button>
            <button onClick={() => onNavigate("leads")}><strong>Customers</strong><span>{team.interrupts.filter((i) => i.status === "open" && ["hot_lead", "customer_wants_person"].includes(i.rule_key)).length} need you</span></button>
            <button onClick={() => onNavigate("interrupts")}><strong>Your audience</strong><span>{team.interrupts.filter((i) => i.status === "open" && ["angry_comment", "post_viral"].includes(i.rule_key)).length} to handle</span></button>
          </div>
        </section>
      </div>

      <div className="ot-bottom">
        <pre className="ot-terminal" aria-label="Status today">{`$ ${STATUS_COMMAND[team.company.code] ?? "team"} status --today
posts written     ${s?.posts_written ?? "—"}
videos posted     ${s?.videos_posted ?? "—"}
comments replied  ${s?.comments_replied ?? "—"}
calls booked      ${s?.calls_booked ?? "—"}
`}<span className="ot-terminal-warn">{`waiting on you    ${s?.waiting_on_you ?? "—"}`}</span>{`
morning-brief.md  ${String(7).padStart(2, "0")}:00`}</pre>
        <section className="ot-box">
          <h3>What interrupts the loop</h3>
          <div className="ot-interrupts">
            {team.rules.map((r) => {
              const open = team.interrupts.filter((i) => i.rule_key === r.rule_key && i.status === "open").length;
              return (
                <button key={r.rule_key} className={open ? "hot" : ""} onClick={() => onNavigate("interrupts")}>
                  <strong>{r.title}</strong><span>{open ? `${open} open` : r.handled_by}</span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      <section className="ot-servers" aria-label="Servers">
        {SERVERS.map((srv) => (
          <div key={srv.name} className="ot-server">
            <h4>{srv.name}</h4>
            {srv.lines.map((l) => {
              const live = l.tools.some((t) => integrationLive(team.integrations.find((i) => i.integration_key === t)?.status));
              return <p key={l.label}><span className={`ot-led ${live ? "on" : "off"}`} />{l.label}<small>{live ? "attested" : "not connected"}</small></p>;
            })}
          </div>
        ))}
        <div className="ot-server">
          <h4>Agent server</h4>
          <p><span className={`ot-led ${gatewayReady ? "on" : "off"}`} />health<small>{gatewayReady ? "gateway configured" : "gateway not configured"}</small></p>
          <p><span className={`ot-led ${configured ? "on" : "off"}`} />workflows<small>{configured} agents configured</small></p>
          <p><span className="ot-led on" />tracking<small>every run is logged</small></p>
        </div>
      </section>

      {selected && <AgentPanel tctx={tctx} agent={selected} onClose={() => setAgentId(null)} />}
    </div>
  );
}

function ConfigureAll({ tctx, agents }: { tctx: TeamCtx; agents: ExecutiveAgent[] }) {
  const unconfigured = agents.filter((a) => a.configuration_status !== "configured");
  const [busy, setBusy] = useState(false);
  if (!unconfigured.length) return <span className="br-muted br-small">all configured</span>;
  return (
    <button className="br-link" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        for (const a of unconfigured) await setAgentConfiguration(a.id, { configuration_status: "configured", availability: "available" });
        tctx.notify(`${unconfigured.length} agents configured. They can run once the model gateway and budget are set.`);
        await tctx.reload();
      } catch (e) { tctx.notify(errorText(e), "error"); } finally { setBusy(false); }
    }}>Configure all</button>
  );
}

function AgentPanel({ tctx, agent, onClose }: { tctx: TeamCtx; agent: ExecutiveAgent; onClose: () => void }) {
  const role = tctx.team.roles.get(agent.role_key);
  const supervisor = tctx.agents.find((a) => a.id === agent.supervisor_agent_id);
  const drafts = useMemo(() => tctx.team.content.filter((c) => c.created_by_agent_id === agent.id).slice(0, 5), [tctx.team.content, agent.id]);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const ready = agent.configuration_status === "configured" && agent.availability === "available";

  const go = async () => {
    setBusy(true); setResult(null);
    const res = await runOperator(agent.id, instruction);
    setBusy(false);
    if (!res.ok) {
      const reason = res.error.startsWith("rules_not_written") ? `write the ${res.error.split(":")[1]?.replace(/,/g, ", ")} rule files first` : res.error.replace(/_/g, " ");
      setResult(`Did not run: ${reason}.`);
      return;
    }
    const d = res.data as { drafts: number; summary: string; needs_from_owner?: string[] };
    setResult(`${d.drafts} draft(s) on the approval desk. ${d.summary}${d.needs_from_owner?.length ? ` Needs from you: ${d.needs_from_owner.join("; ")}` : ""}`);
    await tctx.refresh();
  };

  return (
    <aside className="ot-panel" role="dialog" aria-label={agent.title}>
      <header>
        <div><p className="br-kicker">{agent.department.toUpperCase()}</p><h3>{agent.title}</h3></div>
        <button className="br-link" onClick={onClose}>Close</button>
      </header>
      <StatusDot status={statusOf(tctx, agent)} />
      <p>{agent.mandate}</p>
      <dl className="br-facts">
        <div><dt>Reports to</dt><dd>{supervisor?.display_name ?? "—"}</dd></div>
        <div><dt>Produces</dt><dd>{role?.work_products.length ? role.work_products.join(", ").replace(/_/g, " ") : "reports only"}</dd></div>
        <div><dt>Authority</dt><dd>Drafts only (L{agent.max_authority_level})</dd></div>
      </dl>
      <h4>Tools</h4>
      <div className="ot-chips">{(role?.integration_keys ?? []).map((k) => <Chip key={k} tctx={tctx} ikey={k} />)}</div>
      {tctx.canAdminister && (
        <div className="br-inline-actions">
          <button className="br-link" onClick={async () => {
            try {
              await setAgentConfiguration(agent.id, { configuration_status: ready ? "unconfigured" : "configured", availability: "available" });
              await tctx.reload();
            } catch (e) { tctx.notify(errorText(e), "error"); }
          }}>{ready ? "Unconfigure" : "Configure"}</button>
        </div>
      )}
      {tctx.canEdit && (
        <form className="ot-run" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <label>Task for this agent
            <textarea rows={3} value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={4000}
              placeholder="e.g. Write three hooks from last week's winning post" />
          </label>
          <button className="primary-button" disabled={busy || !ready}>{busy ? "Working…" : ready ? "Run agent" : "Configure to run"}</button>
        </form>
      )}
      {result && <p className="br-small" role="status">{result}</p>}
      <h4>Recent drafts</h4>
      {drafts.length ? drafts.map((d) => <p key={d.id} className="br-side-line">{d.title} <Pill>{d.status.replace(/_/g, " ")}</Pill></p>)
        : <Empty title="No drafts from this agent yet." />}
    </aside>
  );
}
