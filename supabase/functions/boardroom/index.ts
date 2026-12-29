// Orion Executive Boardroom edge function.
//
// Actions (POST JSON, Authorization: Bearer <user access token>):
//   { action: "status", portfolio_id }                          → provider/budget readiness (no secrets)
//   { action: "meeting_turn", meeting_id, founder_message_id }  → orchestrate one founder prompt
//   { action: "cancel_turn", turn_id }                          → cancel a running turn
//   { action: "conversation_reply", conversation_id, message_id } → private executive reply
//   { action: "operator_run", agent_id, instruction }           → one operating-team agent drafts its work
//   { action: "team_run", company_id, department }              → every configured agent in a department
//                                                                  ("all" = the whole 35-agent team)
//   core_message, core_probe, core_create_task, core_suspend_agents → the Orion intelligence core (see core.ts)
//   System: header x-orion-cron: <ORION_CORE_CRON_SECRET>, { action: "core_cycle" } → probes, scans, briefings
//
// Required secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
//   ANTHROPIC_API_KEY, BOARDROOM_MODEL_ROUTINE / _STANDARD / _COMPLEX,
//   BOARDROOM_PRICING_JSON ({"<model id>": {"input": usd_per_mtok, "output": usd_per_mtok}}),
//   APP_ORIGIN. Optional: BOARDROOM_CALL_TIMEOUT_MS (default 45000).
// Without them every action fails closed with an explicit reason.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import Anthropic from "npm:@anthropic-ai/sdk@1.23.0";
import { runConversationReply, runMeetingTurn, type MeetingStore } from "../_shared/boardroom/orchestrator.ts";
import { MAX_CONCURRENCY } from "../_shared/boardroom/orchestrator.ts";
import { runOperatorTask, toDrafts, type OperatorContext } from "../_shared/boardroom/operator.ts";
import { coreCycle, handleCore } from "./core.ts";
import { parsePricing } from "../_shared/boardroom/pricing.ts";
import type { AgentProfile, ExecutionLedger, ModelClient, ModelConfig, ModelResult, Synthesis } from "../_shared/boardroom/types.ts";

const APP_ORIGIN = Deno.env.get("APP_ORIGIN") ?? "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const allowedOrigin = (origin: string | null) =>
  !origin || origin === APP_ORIGIN || origin === "http://localhost:5173";
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": allowedOrigin(req.headers.get("Origin")) && req.headers.get("Origin") ? req.headers.get("Origin")! : APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (req: Request, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

// ------------------------------------------------------------ configuration

function loadModelConfig(): { config: ModelConfig | null; missing: string[] } {
  const missing: string[] = [];
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) missing.push("ANTHROPIC_API_KEY");
  const models = {
    routine: Deno.env.get("BOARDROOM_MODEL_ROUTINE") ?? "",
    standard: Deno.env.get("BOARDROOM_MODEL_STANDARD") ?? "",
    complex: Deno.env.get("BOARDROOM_MODEL_COMPLEX") ?? "",
  };
  for (const [tier, id] of Object.entries(models)) if (!id) missing.push(`BOARDROOM_MODEL_${tier.toUpperCase()}`);
  let pricing: ModelConfig["pricing"] = {};
  try {
    pricing = parsePricing(JSON.parse(Deno.env.get("BOARDROOM_PRICING_JSON") ?? "{}"));
  } catch {
    missing.push("BOARDROOM_PRICING_JSON (invalid JSON)");
  }
  for (const id of Object.values(models)) if (id && !pricing[id]) missing.push(`pricing for ${id}`);
  const timeout = Number(Deno.env.get("BOARDROOM_CALL_TIMEOUT_MS") ?? "45000");
  if (missing.length) return { config: null, missing };
  return {
    config: { provider: "anthropic", models, pricing, callTimeoutMs: Number.isFinite(timeout) ? Math.min(Math.max(timeout, 5000), 90000) : 45000, maxRetries: 1 },
    missing,
  };
}

// --------------------------------------------------------- model adapter

// Model-ID prefixes for which the server-side refusal fallback beta is enabled
// (comma-separated, from configuration; empty means plain requests only).
const FALLBACK_PREFIXES = (Deno.env.get("BOARDROOM_FALLBACK_MODEL_PREFIXES") ?? "")
  .split(",").map((p) => p.trim()).filter(Boolean);
const fallbackCapable = (model: string) => FALLBACK_PREFIXES.some((p) => model.startsWith(p));

function anthropicClient(): ModelClient {
  const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY")!, maxRetries: 0 });
  return {
    async complete(req): Promise<ModelResult> {
      try {
        const params: Anthropic.MessageCreateParamsNonStreaming = {
          model: req.model,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: [{ role: "user", content: req.user }],
          output_config: { format: { type: "json_schema", schema: req.schema } },
        };
        // Refusal fallback (server-side) is enabled by default where the model supports it.
        const response = fallbackCapable(req.model)
          ? await client.beta.messages.create(
            { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" },
            { timeout: req.timeoutMs },
          )
          : await client.messages.create(params, { timeout: req.timeoutMs });
        const usage = { inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 };
        if (response.stop_reason === "refusal") return { ok: false, code: "refusal", retryable: false, ...usage };
        if (response.stop_reason === "max_tokens") return { ok: false, code: "truncated", retryable: false, ...usage };
        let text = "";
        for (const block of response.content) if (block.type === "text") text += block.text;
        try {
          return { ok: true, data: JSON.parse(text), ...usage };
        } catch {
          return { ok: false, code: "invalid_output", retryable: false, ...usage };
        }
      } catch (error) {
        if (error instanceof Anthropic.APIConnectionTimeoutError) return { ok: false, code: "timeout", retryable: true };
        if (error instanceof Anthropic.RateLimitError) return { ok: false, code: "rate_limited", retryable: true };
        if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
          return { ok: false, code: "not_configured", retryable: false, detail: "provider credential rejected" };
        }
        if (error instanceof Anthropic.InternalServerError) return { ok: false, code: "provider_error", retryable: true };
        if (error instanceof Anthropic.APIConnectionError) return { ok: false, code: "provider_error", retryable: true };
        return { ok: false, code: "provider_error", retryable: false };
      }
    },
  };
}

function ledgerFor(admin: SupabaseClient, portfolioId: string): ExecutionLedger {
  return {
    async openRun({ agentId, contextType, contextId, model, reservedUsd }) {
      const { data: reserved, error } = await admin.rpc("boardroom_reserve_budget", { p_portfolio_id: portfolioId, p_amount_usd: reservedUsd });
      if (error) console.error("budget_reserve_error", error.message);
      if (error || reserved !== true) {
        await admin.from("agent_model_runs").insert({
          portfolio_id: portfolioId, agent_id: agentId, context_type: contextType, context_id: contextId,
          provider: "anthropic", model, status: "budget_blocked", reserved_usd: 0, error_code: "ai_budget_hard_stop", ended_at: new Date().toISOString(),
        });
        return null;
      }
      const { data, error: insertError } = await admin.from("agent_model_runs").insert({
        portfolio_id: portfolioId, agent_id: agentId, context_type: contextType, context_id: contextId,
        provider: "anthropic", model, status: "running", reserved_usd: reservedUsd,
      }).select("id").single();
      if (insertError || !data) {
        await admin.rpc("boardroom_settle_budget", { p_portfolio_id: portfolioId, p_reserved_usd: reservedUsd, p_actual_usd: 0 });
        return null;
      }
      return data.id as string;
    },
    async closeRun(runId, { status, inputTokens, outputTokens, costUsd, errorCode, reservedUsd }) {
      await admin.from("agent_model_runs").update({
        status, input_tokens: inputTokens, output_tokens: outputTokens, cost_usd: costUsd, error_code: errorCode, ended_at: new Date().toISOString(),
      }).eq("id", runId);
      await admin.rpc("boardroom_settle_budget", { p_portfolio_id: portfolioId, p_reserved_usd: reservedUsd, p_actual_usd: costUsd });
    },
  };
}

type AgentRow = {
  agent_kind?: string; team_department?: string | null; company_id?: string; portfolio_id?: string;
  id: string; role_key: string; title: string; display_name: string; department: string; mandate: string;
  responsibilities: string[]; model_tier: AgentProfile["modelTier"]; max_output_tokens: number;
  configuration_status: string; availability: string; companies: { code: string; name: string };
};
const AGENT_SELECT = "agent_kind, team_department, company_id, portfolio_id, id, role_key, title, display_name, department, mandate, responsibilities, model_tier, max_output_tokens, configuration_status, availability, companies(code, name)";
const toProfile = (a: AgentRow): AgentProfile => ({
  id: a.id, roleKey: a.role_key, title: a.title, displayName: a.display_name, companyCode: a.companies.code, companyName: a.companies.name,
  department: a.department, mandate: a.mandate, responsibilities: a.responsibilities ?? [], modelTier: a.model_tier, maxOutputTokens: a.max_output_tokens,
});

// ---------------------------------------------------------------- handler

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "method_not_allowed" });
  if (!allowedOrigin(req.headers.get("Origin"))) return reply(req, 403, { error: "origin_not_allowed" });

  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return reply(req, 401, { error: "authentication_required" });
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return reply(req, 503, { error: "server_configuration_incomplete" });

  // Scheduled system cycle (pg_cron + pg_net). A dedicated secret, never a user's session.
  const cronSecret = Deno.env.get("ORION_CORE_CRON_SECRET") ?? "";
  const cronHeader = req.headers.get("x-orion-cron");
  if (cronHeader !== null) {
    if (cronSecret.length < 32 || !timingSafeEqual(cronHeader, cronSecret)) return reply(req, 401, { error: "invalid_system_credential" });
    const admin = createClient(url, service, { auth: { persistSession: false } });
    return reply(req, 200, await coreCycle(admin));
  }

  const token = auth.slice(7);
  const userClient = createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return reply(req, 401, { error: "invalid_session" });
  const userId = userData.user.id;
  const admin = createClient(url, service, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(req, 400, { error: "invalid_json" }); }
  const action = String(body.action ?? "");

  const requireRole = async (portfolioId: string, roles: string[]) => {
    const { data } = await admin.from("portfolio_memberships").select("role")
      .eq("portfolio_id", portfolioId).eq("user_id", userId).eq("status", "active").maybeSingle();
    return !!data && roles.includes(data.role as string);
  };

  // ---- status
  if (action === "status") {
    const portfolioId = String(body.portfolio_id ?? "");
    if (!UUID.test(portfolioId) || !(await requireRole(portfolioId, ["owner", "admin"]))) return reply(req, 403, { error: "access_denied" });
    const { config, missing } = loadModelConfig();
    const { data: budget } = await admin.from("ai_budgets").select("monthly_cap_usd, reserved_usd, spent_usd, hard_stop").eq("portfolio_id", portfolioId).maybeSingle();
    return reply(req, 200, { model_gateway: config ? "configured" : "not_configured", missing_configuration: missing, budget });
  }

  // ---- cancel
  if (action === "cancel_turn") {
    const turnId = String(body.turn_id ?? "");
    if (!UUID.test(turnId)) return reply(req, 400, { error: "valid_turn_id_required" });
    const { data: turn } = await admin.from("meeting_turns").select("id, portfolio_id, status").eq("id", turnId).maybeSingle();
    if (!turn || !(await requireRole(turn.portfolio_id, ["owner", "admin"]))) return reply(req, 404, { error: "turn_not_found" });
    await admin.from("meeting_turns").update({ status: "cancelled", ended_at: new Date().toISOString() }).eq("id", turnId).in("status", ["pending", "running"]);
    return reply(req, 200, { turn_id: turnId, status: "cancelled" });
  }

  const { config, missing } = loadModelConfig();

  // ---- meeting turn
  if (action === "meeting_turn") {
    const meetingId = String(body.meeting_id ?? ""), founderMessageId = String(body.founder_message_id ?? "");
    if (!UUID.test(meetingId) || !UUID.test(founderMessageId)) return reply(req, 400, { error: "valid_ids_required" });
    const { data: meeting } = await admin.from("meetings")
      .select("id, portfolio_id, title, objective, category, desired_outcome, status, max_discussion_rounds").eq("id", meetingId).maybeSingle();
    if (!meeting || !(await requireRole(meeting.portfolio_id, ["owner", "admin"]))) return reply(req, 404, { error: "meeting_not_found" });
    if (meeting.status !== "in_progress") return reply(req, 409, { error: "meeting_not_in_progress" });
    const { data: founderMsg } = await admin.from("meeting_messages").select("id, content, speaker_kind, author_user_id")
      .eq("id", founderMessageId).eq("meeting_id", meetingId).maybeSingle();
    if (!founderMsg || founderMsg.speaker_kind !== "founder" || founderMsg.author_user_id !== userId) return reply(req, 404, { error: "founder_message_not_found" });

    // Idempotency: one turn per founder message.
    const { data: existing } = await admin.from("meeting_turns").select("id, status").eq("founder_message_id", founderMessageId).maybeSingle();
    if (existing) return reply(req, 409, { error: "turn_already_exists", turn_id: existing.id, status: existing.status });

    const { data: turn, error: turnError } = await admin.from("meeting_turns").insert({
      portfolio_id: meeting.portfolio_id, meeting_id: meetingId, founder_message_id: founderMessageId, status: "running", started_at: new Date().toISOString(),
    }).select("id").single();
    if (turnError || !turn) return reply(req, 500, { error: "turn_creation_failed" });

    const finishTurn = async (status: string, rounds: number, failed: unknown, errorCode: string | null) => {
      await admin.from("meeting_turns").update({ status, rounds_completed: rounds, failed_participants: failed, error_code: errorCode, ended_at: new Date().toISOString() })
        .eq("id", turn.id).neq("status", "cancelled");
    };

    if (!config) {
      await admin.from("meeting_messages").insert({ portfolio_id: meeting.portfolio_id, meeting_id: meetingId, turn_id: turn.id, speaker_kind: "system",
        message_type: "notice", content: `No executive could respond: the model gateway is not configured (missing: ${missing.join(", ")}).` });
      await finishTurn("failed", 0, [], "model_gateway_not_configured");
      return reply(req, 503, { error: "model_gateway_not_configured", missing, turn_id: turn.id });
    }

    const { data: parts } = await admin.from("meeting_participants").select(`agent_id, executive_agents(${AGENT_SELECT})`)
      .eq("meeting_id", meetingId).eq("invite_status", "invited");
    const agents = (parts ?? []).map((p) => p.executive_agents as unknown as AgentRow)
      .filter((a) => a && a.configuration_status === "configured" && a.availability === "available");
    const { data: agenda } = await admin.from("meeting_agenda_items").select("title").eq("meeting_id", meetingId).order("position");
    const { data: history } = await admin.from("meeting_messages")
      .select("speaker_kind, content, author_user_id, agent_id, created_at").eq("meeting_id", meetingId).neq("id", founderMessageId)
      .in("message_type", ["founder_prompt", "synthesis"]).order("created_at", { ascending: false }).limit(8);

    const pid = meeting.portfolio_id as string;
    const store: MeetingStore = {
      async agentRecords(agentId) {
        const { data, error } = await admin.rpc("boardroom_agent_context", { p_agent_id: agentId, p_meeting_id: meetingId });
        return error ? { error: "records_unavailable" } : data;
      },
      async isCancelled() {
        const { data } = await admin.from("meeting_turns").select("status").eq("id", turn.id).maybeSingle();
        const { data: m } = await admin.from("meetings").select("status").eq("id", meetingId).maybeSingle();
        return data?.status === "cancelled" || m?.status !== "in_progress";
      },
      async recordAgentMessage(m) {
        await admin.from("meeting_messages").insert({ portfolio_id: pid, meeting_id: meetingId, turn_id: turn.id, round: m.round, speaker_kind: "agent",
          agent_id: m.agentId, message_type: m.type, content: m.content.slice(0, 20000), structured: m.structured ?? {}, model_run_id: m.runId });
      },
      async recordCoordinatorMessage(m) {
        await admin.from("meeting_messages").insert({ portfolio_id: pid, meeting_id: meetingId, turn_id: turn.id, round: 0, speaker_kind: "coordinator",
          message_type: m.type, content: m.content.slice(0, 20000), structured: m.structured ?? {}, model_run_id: m.runId });
      },
      async saveMinutes({ synthesis, runId }: { synthesis: Synthesis; runId: string }) {
        const { count } = await admin.from("meeting_minutes").select("id", { count: "exact", head: true }).eq("meeting_id", meetingId);
        await admin.from("meeting_minutes").insert({ portfolio_id: pid, meeting_id: meetingId, version: (count ?? 0) + 1, summary: synthesis.summary,
          key_findings: synthesis.agreements, disagreements: synthesis.disagreements,
          recommendations: { decisions: synthesis.proposed_decisions, action_items: synthesis.proposed_action_items },
          outstanding_questions: synthesis.outstanding_questions, generated_by_model_run_id: runId });
      },
      async proposeDecisions({ decisions, participants }) {
        const { data: companies } = await admin.from("companies").select("id, code").eq("portfolio_id", pid);
        let n = 0;
        for (const d of decisions.slice(0, 10)) {
          const company = companies?.find((c) => c.code === d.company_code);
          if (!company) continue;
          const owner = participants.find((p) => p.displayName === d.owner_title || p.title === d.owner_title);
          const { error } = await admin.from("board_decisions").insert({ portfolio_id: pid, meeting_id: meetingId, company_id: company.id,
            description: d.description, expected_outcome: d.expected_outcome, decision_owner_agent_id: owner?.id ?? null,
            participating_agent_ids: participants.map((p) => p.id), authority_level: d.authority_level, status: "proposed" });
          if (!error) n++;
        }
        return n;
      },
    };

    try {
      const result = await runMeetingTurn({ model: anthropicClient(), ledger: ledgerFor(admin, pid), config, store }, {
        meetingId,
        meeting: { title: meeting.title, objective: meeting.objective, category: meeting.category, agenda: (agenda ?? []).map((a) => a.title), desired_outcome: meeting.desired_outcome },
        founderPrompt: founderMsg.content,
        participants: agents.map(toProfile),
        transcript: (history ?? []).reverse().map((h) => ({ speaker: h.speaker_kind === "founder" ? "Founder" : "Coordinator summary", text: h.content.slice(0, 3000) })),
        maxRounds: meeting.max_discussion_rounds,
      });
      if (agents.length === 0) {
        await admin.from("meeting_messages").insert({ portfolio_id: pid, meeting_id: meetingId, turn_id: turn.id, speaker_kind: "system",
          message_type: "notice", content: "No invited executive is configured and available, so no one could respond." });
      }
      await finishTurn(result.status, result.roundsCompleted, result.failed, result.status === "failed" ? "no_contributions" : null);
      return reply(req, 200, { turn_id: turn.id, ...result });
    } catch (_error) {
      await finishTurn("failed", 0, [], "orchestrator_exception");
      return reply(req, 500, { error: "orchestrator_exception", turn_id: turn.id });
    }
  }

  // ---- private conversation
  if (action === "conversation_reply") {
    const conversationId = String(body.conversation_id ?? ""), messageId = String(body.message_id ?? "");
    if (!UUID.test(conversationId) || !UUID.test(messageId)) return reply(req, 400, { error: "valid_ids_required" });
    const { data: conv } = await admin.from("agent_conversations").select("id, portfolio_id, agent_id, created_by, archived_at, title").eq("id", conversationId).maybeSingle();
    if (!conv || conv.created_by !== userId || conv.archived_at) return reply(req, 404, { error: "conversation_not_found" });
    const { data: msg } = await admin.from("conversation_messages").select("id, content, speaker_kind").eq("id", messageId).eq("conversation_id", conversationId).maybeSingle();
    if (!msg || msg.speaker_kind !== "founder") return reply(req, 404, { error: "message_not_found" });
    const { data: answered } = await admin.from("conversation_messages").select("id").eq("conversation_id", conversationId)
      .eq("speaker_kind", "agent").gt("created_at", (await admin.from("conversation_messages").select("created_at").eq("id", messageId).single()).data?.created_at).limit(1);
    if (answered && answered.length) return reply(req, 409, { error: "already_answered" });

    const { data: agentRow } = await admin.from("executive_agents").select(AGENT_SELECT).eq("id", conv.agent_id).single();
    const agent = agentRow as unknown as AgentRow;
    const notice = async (content: string) => admin.from("conversation_messages").insert({ portfolio_id: conv.portfolio_id, conversation_id: conversationId, speaker_kind: "system", content });
    if (agent.configuration_status !== "configured" || agent.availability !== "available") {
      await notice(`${agent.display_name} is ${agent.configuration_status === "configured" ? "unavailable" : agent.configuration_status} and cannot respond.`);
      return reply(req, 409, { error: "agent_unavailable" });
    }
    if (!config) {
      await notice(`${agent.display_name} cannot respond: the model gateway is not configured.`);
      return reply(req, 503, { error: "model_gateway_not_configured", missing });
    }
    const { data: records } = await admin.rpc("boardroom_agent_context", { p_agent_id: agent.id, p_meeting_id: null });
    const { data: history } = await admin.from("conversation_messages").select("speaker_kind, content").eq("conversation_id", conversationId)
      .neq("id", messageId).order("created_at", { ascending: false }).limit(20);
    const outcome = await runConversationReply({ model: anthropicClient(), ledger: ledgerFor(admin, conv.portfolio_id), config }, {
      conversationId, agent: toProfile(agent), records,
      history: (history ?? []).reverse().map((h) => ({ speaker: h.speaker_kind === "founder" ? "Founder" : h.speaker_kind === "agent" ? agent.display_name : "System", text: h.content.slice(0, 3000) })),
      message: msg.content,
    });
    if (!outcome.ok) {
      await notice(`${agent.display_name} could not respond (${outcome.reason}).`);
      return reply(req, 502, { error: outcome.reason });
    }
    await admin.from("conversation_messages").insert({ portfolio_id: conv.portfolio_id, conversation_id: conversationId, speaker_kind: "agent",
      agent_id: agent.id, content: outcome.rendered!.slice(0, 20000), structured: outcome.value, model_run_id: outcome.runId });
    await admin.from("agent_conversations").update({ title: conv.title }).eq("id", conversationId); // touches updated_at for ordering
    return reply(req, 200, { status: "answered", run_id: outcome.runId });
  }

  // ---- operating teams: one agent, or a whole department
  const runOperator = async (agent: AgentRow, instruction: string, cfg: ModelConfig) => {
    const { data: context, error } = await admin.rpc("growth_operator_context", { p_agent_id: agent.id });
    if (error || !context) return { agent: agent.title, ok: false, reason: "context_unavailable" };
    const ctx = context as OperatorContext;
    const outcome = await runOperatorTask({ model: anthropicClient(), ledger: ledgerFor(admin, agent.portfolio_id!), config: cfg },
      { runId: crypto.randomUUID(), agent: toProfile(agent), context: ctx, instruction });
    if (!outcome.ok) return { agent: agent.title, ok: false, reason: outcome.reason, run_id: outcome.runId };
    const { drafts, dropped } = toDrafts(outcome.value, ctx, agent.title);
    const { data: rows, error: insertError } = await admin.from("growth_content_items").insert(drafts.map((d) => ({
      ...d, portfolio_id: agent.portfolio_id, company_id: agent.company_id, status: "drafted",
      created_by_agent_id: agent.id, model_run_id: outcome.runId,
    }))).select("id");
    if (insertError) return { agent: agent.title, ok: false, reason: "draft_store_failed", run_id: outcome.runId };
    return { agent: agent.title, ok: true, run_id: outcome.runId, drafts: rows?.length ?? 0, dropped,
             summary: outcome.value.summary, needs_from_owner: outcome.value.needs_from_owner, data_gaps: outcome.value.data_gaps };
  };

  if (action === "operator_run") {
    const agentId = String(body.agent_id ?? ""), instruction = String(body.instruction ?? "").slice(0, 4000);
    if (!UUID.test(agentId)) return reply(req, 400, { error: "valid_agent_id_required" });
    const { data: row } = await admin.from("executive_agents").select(AGENT_SELECT).eq("id", agentId).maybeSingle();
    const agent = row as unknown as AgentRow | null;
    if (!agent || agent.agent_kind !== "operator" || !(await requireRole(agent.portfolio_id!, ["owner", "admin", "editor"]))) {
      return reply(req, 404, { error: "agent_not_found" });
    }
    if (agent.configuration_status !== "configured" || agent.availability !== "available") return reply(req, 409, { error: "agent_unavailable" });
    if (!config) return reply(req, 503, { error: "model_gateway_not_configured", missing });
    const result = await runOperator(agent, instruction, config);
    return reply(req, result.ok ? 200 : 502, result as Record<string, unknown>);
  }

  if (action === "team_run") {
    const companyId = String(body.company_id ?? ""), department = String(body.department ?? "");
    const departments = ["research", "creative", "distribution", "nurture", "leads", "search", "analytics"];
    if (!UUID.test(companyId) || !(department === "all" || departments.includes(department))) return reply(req, 400, { error: "valid_company_and_department_required" });
    const { data: company } = await admin.from("companies").select("id, portfolio_id").eq("id", companyId).maybeSingle();
    if (!company || !(await requireRole(company.portfolio_id, ["owner", "admin"]))) return reply(req, 404, { error: "company_not_found" });
    if (!config) return reply(req, 503, { error: "model_gateway_not_configured", missing });
    let query = admin.from("executive_agents").select(AGENT_SELECT).eq("company_id", companyId).eq("agent_kind", "operator")
      .eq("configuration_status", "configured").eq("availability", "available");
    if (department !== "all") query = query.eq("team_department", department);
    const { data: rows } = await query.order("team_department").limit(35);
    const agents = (rows ?? []) as unknown as AgentRow[];
    if (!agents.length) return reply(req, 409, { error: "no_configured_agents" });
    const results: Record<string, unknown>[] = [];
    for (let i = 0; i < agents.length; i += MAX_CONCURRENCY) {
      const batch = await Promise.all(agents.slice(i, i + MAX_CONCURRENCY).map((a) => runOperator(a, "Produce this week's work for your role.", config)));
      results.push(...batch);
      // Stop at the budget hard stop instead of queueing calls that will all be refused.
      if (batch.some((r) => r.reason === "ai_budget_hard_stop")) break;
    }
    return reply(req, 200, { ran: results.length, succeeded: results.filter((r) => r.ok).length, results });
  }

  if (action.startsWith("core_")) {
    const result = await handleCore(action, body, {
      admin, userClient, userId, requireRole, config,
      model: anthropicClient, ledger: (pid: string) => ledgerFor(admin, pid),
    });
    if (result) return reply(req, result.status, result.body);
  }

  return reply(req, 400, { error: "unknown_action" });
});

function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
