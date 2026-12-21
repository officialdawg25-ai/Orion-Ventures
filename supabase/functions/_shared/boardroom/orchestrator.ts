// Boardroom orchestration engine. Runtime-neutral and dependency-injected so the
// exact same logic runs in the Supabase Edge Function and in Vitest.
//
// Guarantees:
//   * Each invited, configured agent is a separate model call with its own
//     role instructions, its own server-scoped records and its own run record.
//   * Discussion is bounded: at most `maxRounds` (1-3) rounds plus one synthesis.
//   * Every call has a timeout, a bounded retry for transient failures and a
//     budget reservation; a blocked or failed participant is reported, never faked.
//   * Cancellation is checked between rounds.
//   * Near-identical contributions are suppressed (duplicate prevention).

import {
  agentSystemPrompt,
  assessmentUserPrompt,
  challengeUserPrompt,
  CHALLENGE_SCHEMA,
  contentFingerprint,
  CONTRIBUTION_SCHEMA,
  CONVERSATION_SCHEMA,
  conversationUserPrompt,
  coordinatorSystemPrompt,
  parseChallenge,
  parseContribution,
  parseConversationReply,
  parseSynthesis,
  renderChallenge,
  renderContribution,
  renderConversationReply,
  renderSynthesis,
  synthesisUserPrompt,
  SYNTHESIS_SCHEMA,
  type TranscriptLine,
} from "./prompts.ts";
import type {
  AgentProfile,
  Challenge,
  ContextType,
  Contribution,
  ConversationReply,
  ExecutionLedger,
  ModelClient,
  ModelConfig,
  ModelResult,
  Synthesis,
} from "./types.ts";

export const MAX_PARTICIPANTS = 15;
export const MAX_CONCURRENCY = 5;

export type CallOutcome<T> =
  | { ok: true; value: T; runId: string }
  | { ok: false; reason: string; runId: string | null };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Estimated maximum cost of one call, used for the budget reservation. */
export function estimateCostUsd(config: ModelConfig, model: string, promptChars: number, maxTokens: number): number | null {
  const price = config.pricing[model];
  if (!price) return null;
  const inputTokens = Math.ceil(promptChars / 3); // conservative: ~3 characters per token
  return (inputTokens * price.input + maxTokens * price.output) / 1_000_000;
}

/**
 * One governed model call: price check → budget reservation → call with
 * timeout and bounded retry → output validation → settlement.
 */
export async function governedCall<T>(deps: {
  model: ModelClient;
  ledger: ExecutionLedger;
  config: ModelConfig;
  agentId: string | null;
  contextType: ContextType;
  contextId: string;
  tier: "routine" | "standard" | "complex";
  system: string;
  user: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  parse: (value: unknown) => T | null;
}): Promise<CallOutcome<T>> {
  const modelId = deps.config.models[deps.tier];
  if (!modelId) return { ok: false, reason: "model_not_configured", runId: null };
  const reserve = estimateCostUsd(deps.config, modelId, deps.system.length + deps.user.length, deps.maxTokens);
  if (reserve === null) return { ok: false, reason: "model_pricing_not_configured", runId: null };

  const runId = await deps.ledger.openRun({
    agentId: deps.agentId, contextType: deps.contextType, contextId: deps.contextId, model: modelId, reservedUsd: reserve,
  });
  if (!runId) return { ok: false, reason: "ai_budget_hard_stop", runId: null };

  let inputTokens = 0;
  let outputTokens = 0;
  let last: ModelResult | null = null;
  for (let attempt = 0; attempt <= deps.config.maxRetries; attempt++) {
    if (attempt > 0) await sleep(800 * 2 ** (attempt - 1));
    last = await deps.model.complete({
      model: modelId, system: deps.system, user: deps.user, schema: deps.schema,
      maxTokens: deps.maxTokens, timeoutMs: deps.config.callTimeoutMs,
    });
    inputTokens += last.ok ? last.inputTokens : (last.inputTokens ?? 0);
    outputTokens += last.ok ? last.outputTokens : (last.outputTokens ?? 0);
    if (last.ok || !last.retryable) break;
  }

  const price = deps.config.pricing[modelId];
  const costUsd = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;

  if (last && last.ok) {
    const parsed = deps.parse(last.data);
    if (parsed) {
      await deps.ledger.closeRun(runId, { status: "succeeded", inputTokens, outputTokens, costUsd, errorCode: null, reservedUsd: reserve });
      return { ok: true, value: parsed, runId };
    }
    await deps.ledger.closeRun(runId, { status: "failed", inputTokens, outputTokens, costUsd, errorCode: "invalid_output", reservedUsd: reserve });
    return { ok: false, reason: "invalid_output", runId };
  }

  const code = last && !last.ok ? last.code : "provider_error";
  await deps.ledger.closeRun(runId, {
    status: code === "timeout" ? "timed_out" : "failed", inputTokens, outputTokens, costUsd, errorCode: code, reservedUsd: reserve,
  });
  return { ok: false, reason: code, runId };
}

async function mapLimited<I, O>(items: I[], limit: number, fn: (item: I) => Promise<O>): Promise<O[]> {
  const out: O[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------- meetings

export interface MeetingStore {
  agentRecords(agentId: string): Promise<unknown>;
  isCancelled(): Promise<boolean>;
  recordAgentMessage(input: { round: number; agentId: string; type: "assessment" | "challenge" | "failure_notice"; content: string; structured: unknown; runId: string | null }): Promise<void>;
  recordCoordinatorMessage(input: { type: "synthesis" | "notice"; content: string; structured: unknown; runId: string | null }): Promise<void>;
  saveMinutes(input: { synthesis: Synthesis; runId: string }): Promise<void>;
  proposeDecisions(input: { decisions: Synthesis["proposed_decisions"]; participants: AgentProfile[] }): Promise<number>;
}

export type MeetingTurnInput = {
  meetingId: string;
  meeting: { title: string; objective: string; category: string; agenda: string[]; desired_outcome: string };
  founderPrompt: string;
  participants: AgentProfile[];
  transcript: TranscriptLine[];
  maxRounds: number;
};

export type MeetingTurnResult = {
  status: "completed" | "partial" | "failed" | "cancelled";
  roundsCompleted: number;
  contributions: number;
  failed: { agentId: string; title: string; reason: string }[];
  synthesis: Synthesis | null;
  decisionsProposed: number;
};

const REASON_TEXT: Record<string, string> = {
  ai_budget_hard_stop: "the AI budget hard stop blocked the call",
  model_not_configured: "no model is configured for this agent's tier",
  model_pricing_not_configured: "model pricing is not configured, so spend cannot be controlled",
  timeout: "the model call timed out",
  rate_limited: "the model provider rate-limited the request",
  provider_error: "the model provider returned an error",
  refusal: "the model declined the request",
  invalid_output: "the response did not match the required structure",
  truncated: "the response was cut off before completion",
  not_configured: "the model provider is not configured",
  duplicate_response: "the contribution duplicated another executive's and was suppressed",
};
export const reasonText = (code: string) => REASON_TEXT[code] ?? code;

/** Picks the coordinator: Orion Group CEO, else a company CEO, else the first participant. */
export function selectCoordinator(participants: AgentProfile[]): AgentProfile {
  return participants.find((p) => p.roleKey === "orion.group_ceo")
    ?? participants.find((p) => p.roleKey.endsWith(".ceo"))
    ?? participants[0];
}

export async function runMeetingTurn(
  deps: { model: ModelClient; ledger: ExecutionLedger; config: ModelConfig; store: MeetingStore },
  input: MeetingTurnInput,
): Promise<MeetingTurnResult> {
  const participants = input.participants.slice(0, MAX_PARTICIPANTS);
  const maxRounds = Math.min(3, Math.max(1, Math.floor(input.maxRounds)));
  const failed: MeetingTurnResult["failed"] = [];
  const result = (status: MeetingTurnResult["status"], rounds: number, contributions: number, synthesis: Synthesis | null = null, decisions = 0): MeetingTurnResult =>
    ({ status, roundsCompleted: rounds, contributions, failed, synthesis, decisionsProposed: decisions });

  if (participants.length === 0) return result("failed", 0, 0);
  if (await deps.store.isCancelled()) return result("cancelled", 0, 0);

  // Round 1: independent assessments.
  const fingerprints = new Map<string, string>();
  const round1 = await mapLimited(participants, MAX_CONCURRENCY, async (agent) => {
    const records = await deps.store.agentRecords(agent.id);
    const outcome = await governedCall<Contribution>({
      ...deps, agentId: agent.id, contextType: "meeting", contextId: input.meetingId, tier: agent.modelTier,
      system: agentSystemPrompt(agent),
      user: assessmentUserPrompt({ meeting: input.meeting, founderPrompt: input.founderPrompt, records, transcript: input.transcript }),
      schema: CONTRIBUTION_SCHEMA, maxTokens: agent.maxOutputTokens, parse: parseContribution,
    });
    return { agent, outcome };
  });

  const contributed: { agent: AgentProfile; contribution: Contribution }[] = [];
  for (const { agent, outcome } of round1) {
    if (!outcome.ok) {
      failed.push({ agentId: agent.id, title: agent.displayName, reason: outcome.reason });
      await deps.store.recordAgentMessage({ round: 1, agentId: agent.id, type: "failure_notice",
        content: `${agent.displayName} could not contribute: ${reasonText(outcome.reason)}.`, structured: { reason: outcome.reason }, runId: outcome.runId });
      continue;
    }
    const fp = contentFingerprint(outcome.value.position);
    const dupOf = fingerprints.get(fp);
    if (dupOf) {
      failed.push({ agentId: agent.id, title: agent.displayName, reason: "duplicate_response" });
      await deps.store.recordAgentMessage({ round: 1, agentId: agent.id, type: "failure_notice",
        content: `${agent.displayName}'s contribution duplicated ${dupOf}'s and was suppressed.`, structured: { reason: "duplicate_response" }, runId: outcome.runId });
      continue;
    }
    fingerprints.set(fp, agent.displayName);
    contributed.push({ agent, contribution: outcome.value });
    await deps.store.recordAgentMessage({ round: 1, agentId: agent.id, type: "assessment",
      content: renderContribution(outcome.value), structured: outcome.value, runId: outcome.runId });
  }

  if (contributed.length === 0) return result("failed", 1, 0);
  let rounds = 1;

  // Round 2+: controlled challenge and response (only when there is someone to challenge).
  const challenges = new Map<string, Challenge>();
  for (let round = 2; round <= maxRounds && contributed.length >= 2; round++) {
    if (await deps.store.isCancelled()) return result("cancelled", rounds, contributed.length);
    const outcomes = await mapLimited(contributed, MAX_CONCURRENCY, async ({ agent, contribution }) => {
      const others = contributed.filter((c) => c.agent.id !== agent.id).map((c) => ({
        title: c.agent.displayName,
        contribution: challenges.has(c.agent.id) ? { ...c.contribution, position: challenges.get(c.agent.id)!.revised_position } : c.contribution,
      }));
      const outcome = await governedCall<Challenge>({
        ...deps, agentId: agent.id, contextType: "meeting", contextId: input.meetingId, tier: agent.modelTier,
        system: agentSystemPrompt(agent),
        user: challengeUserPrompt({ founderPrompt: input.founderPrompt, own: contribution, others }),
        schema: CHALLENGE_SCHEMA, maxTokens: agent.maxOutputTokens, parse: parseChallenge,
      });
      return { agent, outcome };
    });
    let anyNew = false;
    for (const { agent, outcome } of outcomes) {
      if (!outcome.ok) {
        await deps.store.recordAgentMessage({ round, agentId: agent.id, type: "failure_notice",
          content: `${agent.displayName} could not respond in round ${round}: ${reasonText(outcome.reason)}.`, structured: { reason: outcome.reason }, runId: outcome.runId });
        continue;
      }
      const previous = challenges.get(agent.id);
      if (previous && contentFingerprint(previous.revised_position) === contentFingerprint(outcome.value.revised_position)
        && outcome.value.responses.every((r) => r.stance === "agree")) {
        // Converged: the agent repeats itself and agrees with everyone; stop looping it.
        continue;
      }
      anyNew = true;
      challenges.set(agent.id, outcome.value);
      await deps.store.recordAgentMessage({ round, agentId: agent.id, type: "challenge",
        content: renderChallenge(outcome.value), structured: outcome.value, runId: outcome.runId });
    }
    rounds = round;
    if (!anyNew) break; // discussion converged: no endless loops
  }

  if (await deps.store.isCancelled()) return result("cancelled", rounds, contributed.length);

  // Synthesis by the coordinator.
  const coordinator = selectCoordinator(participants);
  const synthesis = await governedCall<Synthesis>({
    ...deps, agentId: coordinator.id, contextType: "coordinator", contextId: input.meetingId, tier: "complex",
    system: coordinatorSystemPrompt(coordinator),
    user: synthesisUserPrompt({
      founderPrompt: input.founderPrompt,
      contributions: contributed.map((c) => ({ title: c.agent.displayName, company: c.agent.companyName, contribution: c.contribution, challenge: challenges.get(c.agent.id) })),
      failed: failed.map((f) => ({ title: f.title, reason: reasonText(f.reason) })),
    }),
    schema: SYNTHESIS_SCHEMA, maxTokens: 2000, parse: parseSynthesis,
  });

  if (!synthesis.ok) {
    await deps.store.recordCoordinatorMessage({ type: "notice",
      content: `The consolidated summary could not be produced: ${reasonText(synthesis.reason)}. Individual contributions above are complete.`,
      structured: { reason: synthesis.reason }, runId: synthesis.runId });
    return result("partial", rounds, contributed.length);
  }

  await deps.store.recordCoordinatorMessage({ type: "synthesis", content: renderSynthesis(synthesis.value), structured: synthesis.value, runId: synthesis.runId });
  await deps.store.saveMinutes({ synthesis: synthesis.value, runId: synthesis.runId });
  const decisions = await deps.store.proposeDecisions({ decisions: synthesis.value.proposed_decisions, participants });
  return result(failed.length ? "partial" : "completed", rounds, contributed.length, synthesis.value, decisions);
}

// ------------------------------------------------------- private conversation

export async function runConversationReply(
  deps: { model: ModelClient; ledger: ExecutionLedger; config: ModelConfig },
  input: { conversationId: string; agent: AgentProfile; records: unknown; history: TranscriptLine[]; message: string },
): Promise<CallOutcome<ConversationReply> & { rendered?: string }> {
  const outcome = await governedCall<ConversationReply>({
    ...deps, agentId: input.agent.id, contextType: "conversation", contextId: input.conversationId, tier: input.agent.modelTier,
    system: agentSystemPrompt(input.agent),
    user: conversationUserPrompt({ records: input.records, history: input.history.slice(-20), message: input.message }),
    schema: CONVERSATION_SCHEMA, maxTokens: Math.max(input.agent.maxOutputTokens, 1200), parse: parseConversationReply,
  });
  return outcome.ok ? { ...outcome, rendered: renderConversationReply(outcome.value) } : outcome;
}
