// Runtime-neutral types for the boardroom orchestrator.
// No Deno or browser globals: this module is imported by the edge function and by Vitest.

export type ModelTier = "routine" | "standard" | "complex";

export type AgentProfile = {
  id: string;
  roleKey: string;
  title: string;
  displayName: string;
  companyCode: string;
  companyName: string;
  department: string;
  mandate: string;
  responsibilities: string[];
  modelTier: ModelTier;
  maxOutputTokens: number;
};

export type ModelRequest = {
  model: string;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
};

export type ModelFailureCode =
  | "timeout"
  | "rate_limited"
  | "provider_error"
  | "refusal"
  | "invalid_output"
  | "truncated"
  | "not_configured";

export type ModelResult =
  | { ok: true; data: unknown; inputTokens: number; outputTokens: number }
  | { ok: false; code: ModelFailureCode; retryable: boolean; inputTokens?: number; outputTokens?: number; detail?: string };

export interface ModelClient {
  complete(request: ModelRequest): Promise<ModelResult>;
}

export type ModelConfig = {
  provider: string;
  models: Record<ModelTier, string>;
  // USD per million tokens, per model id. Execution is refused for a model without pricing.
  pricing: Record<string, { input: number; output: number }>;
  callTimeoutMs: number;
  maxRetries: number;
};

export type RunStatus = "succeeded" | "failed" | "timed_out" | "budget_blocked" | "cancelled";

export type ContextType = "conversation" | "meeting" | "task" | "coordinator" | "operator" | "core";

export interface ExecutionLedger {
  /** Reserves budget and opens a model-run record. Returns null when the budget hard stop blocks the call. */
  openRun(input: { agentId: string | null; contextType: ContextType; contextId: string; model: string; reservedUsd: number }): Promise<string | null>;
  closeRun(runId: string, input: { status: RunStatus; inputTokens: number; outputTokens: number; costUsd: number; errorCode: string | null; reservedUsd: number }): Promise<void>;
}

export type Contribution = {
  position: string;
  key_points: string[];
  evidence_used: string[];
  data_gaps: string[];
  risks: string[];
  proposed_actions: string[];
  confidence: "high" | "medium" | "low";
};

export type Challenge = {
  responses: { to_title: string; stance: "agree" | "challenge" | "question"; point: string; reasoning: string }[];
  revised_position: string;
  remaining_concerns: string[];
};

export type ProposedDecision = {
  description: string;
  company_code: string;
  authority_level: number;
  owner_title: string;
  expected_outcome: string;
};

export type ProposedActionItem = {
  description: string;
  company_code: string;
  assignee_title: string;
  acceptance_criteria: string;
  authority_level: number;
};

export type Synthesis = {
  summary: string;
  agreements: string[];
  disagreements: { topic: string; positions: string[] }[];
  proposed_decisions: ProposedDecision[];
  proposed_action_items: ProposedActionItem[];
  outstanding_questions: string[];
};

export type ConversationReply = {
  reply: string;
  data_used: string[];
  data_gaps: string[];
  proposed_actions: { description: string; acceptance_criteria: string; authority_level: number }[];
};
