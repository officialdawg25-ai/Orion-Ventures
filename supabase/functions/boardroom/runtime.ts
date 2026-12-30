// The model gateway: configuration, provider client and budget ledger. Shared by the app and the phone line.
import { trusted } from "../_shared/rigel/trust.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.23.0";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import { parsePricing } from "../_shared/boardroom/pricing.ts";
import type { ExecutionLedger, ModelClient, ModelConfig, ModelResult } from "../_shared/boardroom/types.ts";

// ------------------------------------------------------------ configuration

export function loadModelConfig(): { config: ModelConfig | null; missing: string[] } {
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

export function anthropicClient(): ModelClient {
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

export function ledgerFor(admin: SupabaseClient, portfolioId: string): ExecutionLedger {
  return {
    async openRun({ agentId, contextType, contextId, model, reservedUsd }) {
      // The model key belongs to the trusted business; nobody else may spend it.
      if (!(await trusted(admin, portfolioId))) {
        await admin.from("agent_model_runs").insert({
          portfolio_id: portfolioId, agent_id: agentId, context_type: contextType, context_id: contextId,
          provider: "anthropic", model, status: "budget_blocked", reserved_usd: 0, error_code: "portfolio_not_trusted", ended_at: new Date().toISOString(),
        });
        return null;
      }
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
