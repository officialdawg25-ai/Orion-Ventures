// Orion intelligence core actions, served by the boardroom edge function so the core shares
// its authentication, model gateway, budget reservation and model-run ledger.
//
//   { action: "core_message", portfolio_id, thread_id?, message, channel?, client_message_id? }
//        → route, gather records, answer (records, or a grounded model answer), record both sides
//   { action: "core_probe", portfolio_id }          → owner/admin: check monitored subsidiaries now
//   { action: "core_create_task", portfolio_id, message_id, index }
//        → founder turns one of the core's proposals into a boardroom action item (their rights apply)
//   { action: "core_suspend_agents", portfolio_id } → owner/admin: mark every configured agent unavailable
//   System (header x-orion-cron = ORION_CORE_CRON_SECRET): { action: "core_cycle" }
//        → probe all monitored subsidiaries, scan records, write due briefings

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import { governedCall } from "../_shared/boardroom/orchestrator.ts";
import type { ExecutionLedger, ModelClient, ModelConfig } from "../_shared/boardroom/types.ts";
import { route, type Focus, type SubsidiaryRef } from "../_shared/core/intent.ts";
import { answerFromRecords, CORE_SCHEMA, coreSystemPrompt, coreUserPrompt, parseCoreModel, type CoreAnswer, type CoreContext, type ProposedAction } from "../_shared/core/respond.ts";
import { probe, shouldProbe } from "../_shared/core/probe.ts";
import { pushNotifications, emailNotifications, refreshCalendar, refreshLogs, refreshDeployments, refreshReports, ringIfNeeded } from "./rigel.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Result = { status: number; body: Record<string, unknown> };
const ok = (body: Record<string, unknown>): Result => ({ status: 200, body });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): Result => ({ status, body: { error, ...extra } });

export type CoreDeps = {
  admin: SupabaseClient;
  userClient: SupabaseClient;
  userId: string;
  requireRole: (portfolioId: string, roles: string[]) => Promise<boolean>;
  config: ModelConfig | null;
  model: () => ModelClient;
  ledger: (portfolioId: string) => ExecutionLedger;
};

const MEMBERS = ["owner", "admin", "editor", "viewer"];

export async function handleCore(action: string, body: Record<string, unknown>, d: CoreDeps): Promise<Result | null> {
  if (action === "core_message") return coreMessage(body, d);
  if (action === "core_probe") {
    const pid = String(body.portfolio_id ?? "");
    if (!UUID.test(pid) || !(await d.requireRole(pid, ["owner", "admin"]))) return fail(403, "access_denied");
    return ok(await probePortfolio(d.admin, pid, true));
  }
  if (action === "core_create_task") return createTask(body, d);
  if (action === "core_suspend_agents") {
    const pid = String(body.portfolio_id ?? "");
    if (!UUID.test(pid) || !(await d.requireRole(pid, ["owner", "admin"]))) return fail(403, "access_denied");
    // Uses the person's own rights: the boardroom's policies decide who may change availability.
    const { data, error } = await d.userClient.from("executive_agents")
      .update({ availability: "unavailable", unavailability_reason: "Suspended from the command centre" })
      .eq("portfolio_id", pid).eq("availability", "available").select("id");
    if (error) return fail(400, "suspend_failed", { detail: error.message });
    return ok({ suspended: data?.length ?? 0 });
  }
  return null;
}

/** Scheduled cycle for every portfolio with the core installed. Runs with the service role. */
export async function coreCycle(admin: SupabaseClient): Promise<Record<string, unknown>> {
  const { data: settings } = await admin.from("core_settings").select("portfolio_id");
  const out: Record<string, unknown>[] = [];
  // One failing integration must not stop the others, so each step is isolated.
  const step = async (name: string, run: () => PromiseLike<unknown>) => {
    try { return await run(); } catch (e) { console.error("cycle_step_failed", name, (e as Error).message); return { error: name }; }
  };
  const { data: briefings } = await admin.rpc("core_generate_due_briefings");
  for (const s of settings ?? []) {
    const pid = s.portfolio_id as string;
    out.push({
      portfolio_id: pid,
      probes: await step("probes", () => probePortfolio(admin, pid, false)),
      deployments: await step("deployments", () => refreshDeployments(admin, pid)),
      reports: await step("reports", () => refreshReports(admin, pid)),
      logs: await step("logs", () => refreshLogs(admin, pid)),
      calendar: await step("calendar", () => refreshCalendar(admin, pid)),
      alerts_from_records: await step("scan", async () => (await admin.rpc("core_scan_records", { p_portfolio_id: pid })).data ?? 0),
      push: await step("push", () => pushNotifications(admin, pid)),
      email: await step("email", () => emailNotifications(admin, pid)),
      calls: await step("calls", () => ringIfNeeded(admin, pid)),
    });
  }
  return { portfolios: out.length, results: out, briefings_written: briefings ?? 0 };
}

async function probePortfolio(admin: SupabaseClient, portfolioId: string, force: boolean) {
  const { data: subs } = await admin.from("group_subsidiaries")
    .select("id, code, public_url, monitoring_enabled, consecutive_failures, last_checked_at")
    .eq("portfolio_id", portfolioId).eq("monitoring_enabled", true);
  const now = new Date();
  const due = (subs ?? []).filter((s) => s.public_url && (force || shouldProbe(s as { consecutive_failures: number; last_checked_at: string | null }, now)));
  const results: Record<string, unknown>[] = [];
  // Bounded concurrency: a slow subsidiary cannot hold up the rest.
  for (let i = 0; i < due.length; i += 4) {
    const batch = await Promise.all(due.slice(i, i + 4).map(async (s) => {
      const r = await probe(s.public_url as string, fetch);
      const { data, error } = await admin.rpc("core_record_health_check", {
        p_subsidiary_id: s.id, p_outcome: r.outcome, p_http_status: r.httpStatus, p_latency_ms: r.latencyMs, p_error: r.error, p_target_url: r.url,
      });
      return { code: s.code, outcome: r.outcome, http_status: r.httpStatus, latency_ms: r.latencyMs, recorded: !error, status: data?.status ?? null };
    }));
    results.push(...batch);
  }
  return { checked: results.length, skipped: (subs?.length ?? 0) - due.length, results };
}

async function coreMessage(body: Record<string, unknown>, d: CoreDeps): Promise<Result> {
  const pid = String(body.portfolio_id ?? "");
  const message = String(body.message ?? "").trim().slice(0, 4000);
  const channel = body.channel === "voice" ? "voice" : "text";
  const clientMessageId = UUID.test(String(body.client_message_id ?? "")) ? String(body.client_message_id) : null;
  if (!UUID.test(pid) || !message) return fail(400, "portfolio_and_message_required");
  if (!(await d.requireRole(pid, MEMBERS))) return fail(403, "access_denied");

  // 1. Thread: the caller's own, or a new one.
  let threadId = String(body.thread_id ?? "");
  let focus: Focus = {};
  if (threadId) {
    const { data: t } = await d.admin.from("core_threads").select("id, user_id, portfolio_id, focus").eq("id", threadId).maybeSingle();
    if (!t || t.user_id !== d.userId || t.portfolio_id !== pid) return fail(404, "thread_not_found");
    focus = (t.focus ?? {}) as Focus;
  } else {
    const { data: t, error } = await d.admin.from("core_threads")
      .insert({ portfolio_id: pid, user_id: d.userId, title: message.slice(0, 80) }).select("id").single();
    if (error || !t) return fail(500, "thread_create_failed");
    threadId = t.id as string;
  }

  // 2. Idempotency: the same founder message is answered once.
  if (clientMessageId) {
    const { data: prior } = await d.admin.from("core_messages").select("id, created_at")
      .eq("thread_id", threadId).eq("client_message_id", clientMessageId).maybeSingle();
    if (prior) {
      const { data: answer } = await d.admin.from("core_messages").select("*").eq("thread_id", threadId).eq("role", "core")
        .gt("created_at", prior.created_at).order("created_at").limit(1).maybeSingle();
      return ok({ thread_id: threadId, duplicate: true, message: answer ?? null });
    }
  }
  // Rate limit: a runaway client or script cannot flood the core or the model budget.
  const { data: slot } = await d.admin.rpc("rigel_take_slot", { p_portfolio_id: pid });
  if (slot === false) return fail(429, "rate_limited", { retry_after_seconds: 60 });
  const { error: founderError } = await d.admin.from("core_messages").insert({
    portfolio_id: pid, thread_id: threadId, role: "founder", content: message, channel, client_message_id: clientMessageId,
  });
  if (founderError) return fail(409, "message_not_recorded", { detail: founderError.message });

  // 3. Records the caller may see, then routing.
  const { data: ctxData, error: ctxError } = await d.admin.rpc("core_context", { p_portfolio_id: pid, p_user_id: d.userId, p_query: message });
  if (ctxError || !ctxData) return fail(500, "context_unavailable");
  const ctx = ctxData as CoreContext;
  // Read with the caller's own rights, so subsidiary figures follow the same row-level rules as the screen.
  const [deployments, reports] = await Promise.all([
    d.userClient === d.admin && !(await d.requireRole(pid, ["owner", "admin", "editor"])) ? { data: [] } : d.userClient.from("core_deployments").select("subsidiary_id, commit_sha, state, failing, checked_at").eq("portfolio_id", pid),
    d.userClient === d.admin && !(await d.requireRole(pid, ["owner", "admin", "editor"])) ? { data: [] } : d.userClient.from("core_subsidiary_reports").select("subsidiary_id, reported_at, metrics").eq("portfolio_id", pid),
  ]);
  ctx.deployments = (deployments.data ?? []) as CoreContext["deployments"];
  ctx.reports = (reports.data ?? []) as CoreContext["reports"];
  // The calendar belongs to one person: filtered by the caller even when read with the server's key (phone calls).
  const { data: events } = await d.admin.from("core_calendar_events").select("title, starts_at, all_day").eq("portfolio_id", pid).eq("user_id", d.userId)
    .gt("ends_at", new Date().toISOString()).order("starts_at").limit(20);
  ctx.calendar = (events ?? []) as CoreContext["calendar"];
  const refs: SubsidiaryRef[] = ctx.subsidiaries.map((s) => ({ code: s.code, name: s.name, aliases: s.aliases, is_holding: s.is_holding }));
  const r = route(message, refs, focus);

  let answer: CoreAnswer = answerFromRecords(r, { ...ctx, modelConfigured: Boolean(d.config) }, message);
  let answeredFrom: "records" | "model" | "refused" | "failed" = "records";
  let runId: string | null = null;

  if (r.intent === "remember" && r.memoryText) {
    const sub = r.subsidiaries.length === 1 ? ctx.subsidiaries.find((s) => s.code === r.subsidiaries[0]) : undefined;
    // Written with the founder's own rights, so the memory policies (editor and above) apply.
    const { error } = await d.userClient.from("corporate_memory").insert({
      portfolio_id: pid, subsidiary_id: sub?.id ?? null, kind: "fact", title: r.memoryText.slice(0, 120), body: r.memoryText, source_ref: `core_thread:${threadId}`,
    });
    answer = error
      ? { ...answer, text: /secrets|credential/i.test(error.message) ? "I did not store that: it looks like a credential, and corporate memory is not a place for secrets." : "I could not store that: saving to corporate memory needs editor rights or above.", uncertainties: [] }
      : { ...answer, text: `Noted in corporate memory${sub ? ` under ${sub.name}` : ""}: “${r.memoryText}”. Everyone in the portfolio can read it; change its sensitivity in Corporate memory if it should be narrower.` };
    answer.spoken = answer.text.replace(/[“”]/g, "");
    answeredFrom = error ? "refused" : "records";
  } else if (d.config && r.intent !== "stop" && await providerFailing(d.admin, pid)) {
    // Circuit breaker: after repeated provider failures, answer from records without waiting on it.
    answer = { ...answer, uncertainties: [...answer.uncertainties, "Analysis paused for a few minutes after repeated model failures; this answer comes from records only."] };
  } else if (d.config && r.intent !== "stop") {
    // 4. Grounded model answer, owned by the lead executive if that executive is configured.
    const lead = ctx.executives.find((e) => e.role_key === r.roles[0] && e.configured);
    const { data: history } = await d.admin.from("core_messages").select("role, content").eq("thread_id", threadId).order("created_at", { ascending: false }).limit(8);
    const draft = answer;
    const outcome = await governedCall<CoreAnswer>({
      model: d.model(), ledger: d.ledger(pid), config: d.config, agentId: lead?.id ?? null, contextType: "core", contextId: threadId,
      tier: r.needsModel ? "standard" : "routine",
      system: coreSystemPrompt(ctx, r),
      user: coreUserPrompt({ message, ctx, draft, history: (history ?? []).reverse() as { role: string; content: string }[] }),
      schema: CORE_SCHEMA as unknown as Record<string, unknown>, maxTokens: 1500,
      parse: (v) => parseCoreModel(v, draft.evidence),
    });
    runId = outcome.runId;
    if (outcome.ok) {
      answer = { ...outcome.value, evidence: outcome.value.evidence.length ? outcome.value.evidence : draft.evidence,
                 proposed_actions: [...draft.proposed_actions.filter((p) => p.kind !== "action_item"), ...outcome.value.proposed_actions].slice(0, 3) };
      answeredFrom = "model";
    } else {
      answer = { ...draft, uncertainties: [...draft.uncertainties, `Analysis unavailable (${outcome.reason}); this answer comes from records only.`] };
      answeredFrom = outcome.reason === "ai_budget_hard_stop" ? "refused" : "failed";
    }
  }

  const { data: saved, error: saveError } = await d.admin.from("core_messages").insert({
    portfolio_id: pid, thread_id: threadId, role: "core", content: answer.text, spoken: answer.spoken, channel,
    intent: r.intent, subsidiary_codes: r.subsidiaries, routed_roles: r.roles, answered_from: answeredFrom,
    evidence: answer.evidence, proposed_actions: answer.proposed_actions, uncertainties: answer.uncertainties, model_run_id: runId,
  }).select("*").single();
  if (saveError) return fail(500, "answer_not_recorded");
  await d.admin.from("core_threads").update({
    focus: { subsidiaries: r.subsidiaries.length ? r.subsidiaries : focus.subsidiaries ?? [], intent: r.intent },
    updated_at: new Date().toISOString(),
  }).eq("id", threadId);
  return ok({ thread_id: threadId, message: saved, route: r, model_gateway: d.config ? "configured" : "not_configured" });
}

async function providerFailing(admin: SupabaseClient, pid: string): Promise<boolean> {
  const { data } = await admin.from("agent_model_runs").select("status").eq("portfolio_id", pid).eq("context_type", "core")
    .gt("started_at", new Date(Date.now() - 5 * 60_000).toISOString()).order("started_at", { ascending: false }).limit(5);
  return (data?.length ?? 0) === 5 && data!.every((r) => r.status === "failed");
}

async function createTask(body: Record<string, unknown>, d: CoreDeps): Promise<Result> {
  const pid = String(body.portfolio_id ?? ""), messageId = String(body.message_id ?? "");
  const index = Number(body.index ?? -1);
  if (!UUID.test(pid) || !UUID.test(messageId) || !Number.isInteger(index) || index < 0) return fail(400, "invalid_request");
  // Read through the caller's own rights: only their own conversation is visible.
  const { data: msg } = await d.userClient.from("core_messages").select("id, portfolio_id, role, proposed_actions").eq("id", messageId).maybeSingle();
  if (!msg || msg.portfolio_id !== pid || msg.role !== "core") return fail(404, "proposal_not_found");
  const proposal = (msg.proposed_actions as ProposedAction[])[index];
  if (!proposal || (proposal.kind !== "action_item" && proposal.kind !== "intercompany")) return fail(404, "proposal_not_found");

  const { data: orion } = await d.admin.from("companies").select("id").eq("portfolio_id", pid).eq("code", "orion").maybeSingle();
  const { data: sub } = proposal.subsidiary_code
    ? await d.admin.from("group_subsidiaries").select("company_id, name").eq("portfolio_id", pid).eq("code", proposal.subsidiary_code).maybeSingle()
    : { data: null };
  const companyId = (sub?.company_id as string | null) ?? (orion?.id as string | undefined);
  if (!companyId) return fail(409, "boardroom_not_installed");
  const { data: agent } = await d.admin.from("executive_agents").select("id").eq("portfolio_id", pid).eq("role_key", proposal.role_key).maybeSingle();

  const description = sub && !sub.company_id ? `[${sub.name}] ${proposal.description}` : proposal.description;
  // The boardroom's own function applies its rules (who may create, authority levels, approvals).
  const { data: taskId, error } = await d.userClient.rpc("boardroom_create_action_item", {
    p_portfolio_id: pid, p_company_id: companyId, p_description: description.slice(0, 5000),
    p_acceptance_criteria: proposal.acceptance_criteria, p_assigned_agent_id: agent?.id ?? null,
    p_authority_level: proposal.authority_level, p_expected_deliverable: proposal.reason.slice(0, 3000),
  });
  if (error) return fail(403, "task_not_created", { detail: error.message });
  return ok({ action_item_id: taskId, authority_level: proposal.authority_level, needs_approval: proposal.authority_level >= 3 });
}
