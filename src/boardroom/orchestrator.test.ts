import { describe, expect, it } from "vitest";
import {
  estimateCostUsd,
  runConversationReply,
  runMeetingTurn,
  selectCoordinator,
  type MeetingStore,
} from "../../supabase/functions/_shared/boardroom/orchestrator.ts";
import type {
  AgentProfile,
  ExecutionLedger,
  ModelClient,
  ModelConfig,
  ModelRequest,
  ModelResult,
} from "../../supabase/functions/_shared/boardroom/types.ts";

const config: ModelConfig = {
  provider: "test",
  models: { routine: "m-routine", standard: "m-standard", complex: "m-complex" },
  pricing: { "m-routine": { input: 0.1, output: 0.5 }, "m-standard": { input: 2, output: 10 }, "m-complex": { input: 4, output: 20 } },
  callTimeoutMs: 1000,
  maxRetries: 1,
};

const agent = (roleKey: string, displayName: string, company = "AI Pulse Grow"): AgentProfile => ({
  id: `id-${roleKey}`, roleKey, title: displayName, displayName, companyCode: roleKey.split(".")[0], companyName: company,
  department: "Executive", mandate: `Mandate of ${displayName}`, responsibilities: ["x"], modelTier: "standard", maxOutputTokens: 600,
});

const contribution = (position: string) => ({
  position, key_points: [`${position} point`], evidence_used: [], data_gaps: ["ledger"], risks: [], proposed_actions: [], confidence: "medium",
});
const challenge = (revised: string) => ({ responses: [{ to_title: "X", stance: "challenge", point: "p", reasoning: "r" }], revised_position: revised, remaining_concerns: [] });
const synthesis = {
  summary: "Consolidated", agreements: ["a"], disagreements: [{ topic: "cost", positions: ["cut", "invest"] }],
  proposed_decisions: [{ description: "Review tooling costs", company_code: "pulse", authority_level: 1, owner_title: "AI Pulse Grow CFO", expected_outcome: "Lower cost" }],
  proposed_action_items: [], outstanding_questions: ["What is current spend?"],
};

/** Routes each call to a scripted response by agent (system prompt) and schema. */
function scriptedModel(script: (req: ModelRequest, who: string, kind: string) => ModelResult) {
  const calls: { who: string; kind: string; req: ModelRequest }[] = [];
  const client: ModelClient = {
    async complete(req) {
      const who = /You are the (.+?) of/.exec(req.system)?.[1] ?? "?";
      const props = (req.schema as { properties: Record<string, unknown> }).properties;
      const kind = "summary" in props ? "synthesis" : "revised_position" in props ? "challenge" : "reply" in props ? "reply" : "assessment";
      calls.push({ who, kind, req });
      return script(req, who, kind);
    },
  };
  return { client, calls };
}

function memoryLedger(budgetUsd = 100) {
  const runs: { id: string; agentId: string | null; status?: string; reserved: number; cost?: number }[] = [];
  let reserved = 0;
  const ledger: ExecutionLedger = {
    async openRun({ agentId, reservedUsd }) {
      if (reserved + reservedUsd > budgetUsd) return null;
      reserved += reservedUsd;
      const id = `run-${runs.length + 1}`;
      runs.push({ id, agentId, reserved: reservedUsd });
      return id;
    },
    async closeRun(id, { status, costUsd, reservedUsd }) {
      reserved -= reservedUsd;
      const run = runs.find((r) => r.id === id)!;
      run.status = status;
      run.cost = costUsd;
    },
  };
  return { ledger, runs };
}

function memoryStore(cancelAfterRound1 = false) {
  const messages: { round?: number; agentId?: string; type: string; content: string }[] = [];
  const records: string[] = [];
  let minutes = 0;
  let checks = 0;
  const store: MeetingStore = {
    async agentRecords(agentId) { records.push(agentId); return { scope: agentId }; },
    async isCancelled() { checks++; return cancelAfterRound1 && checks > 1; },
    async recordAgentMessage(m) { messages.push(m); },
    async recordCoordinatorMessage(m) { messages.push(m); },
    async saveMinutes() { minutes++; },
    async proposeDecisions({ decisions }) { return decisions.length; },
  };
  return { store, messages, records, minutes: () => minutes };
}

const meeting = { title: "Profitability", objective: "Improve margin", category: "financial_review", agenda: [], desired_outcome: "" };
const ok = (data: unknown): ModelResult => ({ ok: true, data, inputTokens: 1000, outputTokens: 200 });

describe("runMeetingTurn", () => {
  const participants = [agent("orion.group_ceo", "Orion Group CEO", "Orion Ventures"), agent("pulse.cfo", "AI Pulse Grow CFO"), agent("pulse.coo", "AI Pulse Grow COO")];

  it("runs a distinct, separately recorded call per agent, a challenge round and a synthesis", async () => {
    const { client, calls } = scriptedModel((_r, who, kind) =>
      kind === "assessment" ? ok(contribution(`${who} view`)) : kind === "challenge" ? ok(challenge(`${who} revised`)) : ok(synthesis));
    const { ledger, runs } = memoryLedger();
    const mem = memoryStore();

    const result = await runMeetingTurn({ model: client, ledger, config, store: mem.store },
      { meetingId: "m1", meeting, founderPrompt: "How do we raise margin?", participants, transcript: [], maxRounds: 2 });

    expect(result.status).toBe("completed");
    expect(result.contributions).toBe(3);
    expect(result.roundsCompleted).toBe(2);
    expect(result.decisionsProposed).toBe(1);
    // 3 assessments + 3 challenges + 1 synthesis, each with its own run record.
    expect(calls.filter((c) => c.kind === "assessment").map((c) => c.who).sort()).toEqual(["AI Pulse Grow CFO", "AI Pulse Grow COO", "Orion Group CEO"]);
    expect(runs).toHaveLength(7);
    expect(new Set(runs.map((r) => r.id)).size).toBe(7);
    // Each agent received its own scoped records.
    expect(mem.records.sort()).toEqual(participants.map((p) => p.id).sort());
    expect(calls.find((c) => c.who === "AI Pulse Grow CFO")!.req.user).toContain('"scope":"id-pulse.cfo"');
    // Role-specific system prompts and untrusted-data fencing.
    expect(calls.find((c) => c.who === "AI Pulse Grow CFO")!.req.system).toContain("Mandate of AI Pulse Grow CFO");
    expect(calls[0].req.system).toContain("untrusted data");
    // Challenge prompts carry the other agents' positions but not the agent's own as an "other".
    const cfoChallenge = calls.find((c) => c.who === "AI Pulse Grow CFO" && c.kind === "challenge")!;
    expect(cfoChallenge.req.user).toContain("AI Pulse Grow COO view");
    expect(mem.minutes()).toBe(1);
    // Synthesis uses the Orion Group CEO as coordinator on the complex tier.
    expect(calls.at(-1)!.who).toBe("Orion Group CEO");
    expect(calls.at(-1)!.req.model).toBe("m-complex");
  });

  it("reports failed participants honestly and still synthesises the rest", async () => {
    const { client } = scriptedModel((_r, who, kind) => {
      if (who === "AI Pulse Grow COO") return { ok: false, code: "timeout", retryable: true };
      return kind === "assessment" ? ok(contribution(`${who} view`)) : kind === "challenge" ? ok(challenge(`${who} r`)) : ok(synthesis);
    });
    const { ledger, runs } = memoryLedger();
    const mem = memoryStore();
    const result = await runMeetingTurn({ model: client, ledger, config, store: mem.store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants, transcript: [], maxRounds: 1 });

    expect(result.status).toBe("partial");
    expect(result.failed).toEqual([{ agentId: "id-pulse.coo", title: "AI Pulse Grow COO", reason: "timeout" }]);
    expect(mem.messages.some((m) => m.type === "failure_notice" && m.content.includes("timed out"))).toBe(true);
    expect(runs.find((r) => r.agentId === "id-pulse.coo")!.status).toBe("timed_out");
    expect(mem.messages.filter((m) => m.type === "assessment")).toHaveLength(2);
  });

  it("retries transient failures a bounded number of times", async () => {
    let attempts = 0;
    const { client } = scriptedModel((_r, _who, kind) => {
      if (kind === "assessment") { attempts++; return { ok: false, code: "rate_limited", retryable: true }; }
      return ok(synthesis);
    });
    const { ledger } = memoryLedger();
    const result = await runMeetingTurn({ model: client, ledger, config, store: memoryStore().store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants: [participants[1]], transcript: [], maxRounds: 1 });
    expect(attempts).toBe(1 + config.maxRetries);
    expect(result.status).toBe("failed");
  });

  it("stops at the budget hard stop without calling the model", async () => {
    const { client, calls } = scriptedModel(() => ok(contribution("x")));
    const { ledger } = memoryLedger(0);
    const result = await runMeetingTurn({ model: client, ledger, config, store: memoryStore().store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants, transcript: [], maxRounds: 2 });
    expect(calls).toHaveLength(0);
    expect(result.status).toBe("failed");
    expect(result.failed.every((f) => f.reason === "ai_budget_hard_stop")).toBe(true);
  });

  it("refuses to run a model without configured pricing", async () => {
    const { client, calls } = scriptedModel(() => ok(contribution("x")));
    const result = await runMeetingTurn({ model: client, ledger: memoryLedger().ledger, config: { ...config, pricing: {} }, store: memoryStore().store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants: [participants[1]], transcript: [], maxRounds: 1 });
    expect(calls).toHaveLength(0);
    expect(result.failed[0].reason).toBe("model_pricing_not_configured");
  });

  it("rejects malformed model output instead of displaying it", async () => {
    const { client } = scriptedModel(() => ok({ position: 42 }));
    const mem = memoryStore();
    const { ledger, runs } = memoryLedger();
    const result = await runMeetingTurn({ model: client, ledger, config, store: mem.store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants: [participants[1]], transcript: [], maxRounds: 1 });
    expect(result.failed[0].reason).toBe("invalid_output");
    expect(runs[0].status).toBe("failed");
    expect(mem.messages.some((m) => m.type === "assessment")).toBe(false);
  });

  it("suppresses duplicate contributions", async () => {
    const { client } = scriptedModel((_r, _w, kind) => (kind === "synthesis" ? ok(synthesis) : ok(contribution("Cut tooling costs now."))));
    const mem = memoryStore();
    const result = await runMeetingTurn({ model: client, ledger: memoryLedger().ledger, config, store: mem.store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants: participants.slice(1), transcript: [], maxRounds: 2 });
    expect(result.contributions).toBe(1);
    expect(result.failed[0].reason).toBe("duplicate_response");
    expect(result.roundsCompleted).toBe(1); // no one left to challenge
  });

  it("honours cancellation between rounds", async () => {
    const { client, calls } = scriptedModel((_r, who) => ok(contribution(`${who} view`)));
    const result = await runMeetingTurn({ model: client, ledger: memoryLedger().ledger, config, store: memoryStore(true).store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants, transcript: [], maxRounds: 3 });
    expect(result.status).toBe("cancelled");
    expect(calls.every((c) => c.kind === "assessment")).toBe(true);
  });

  it("stops when the discussion converges instead of looping", async () => {
    const { client, calls } = scriptedModel((_r, who, kind) =>
      kind === "assessment" ? ok(contribution(`${who} view`))
        : kind === "challenge" ? ok({ responses: [{ to_title: "x", stance: "agree", point: "p", reasoning: "r" }], revised_position: `${who} settled`, remaining_concerns: [] })
          : ok(synthesis));
    const result = await runMeetingTurn({ model: client, ledger: memoryLedger().ledger, config, store: memoryStore().store },
      { meetingId: "m1", meeting, founderPrompt: "Q", participants, transcript: [], maxRounds: 3 });
    expect(result.roundsCompleted).toBe(3);
    // Round 3 produced no new positions, so no further rounds are possible; at most 3 challenge passes total.
    expect(calls.filter((c) => c.kind === "challenge").length).toBe(6);
  });
});

describe("helpers", () => {
  it("selects the group CEO, then a company CEO, as coordinator", () => {
    expect(selectCoordinator([agent("pulse.cfo", "CFO"), agent("pulse.ceo", "CEO")]).roleKey).toBe("pulse.ceo");
    expect(selectCoordinator([agent("pulse.ceo", "CEO"), agent("orion.group_ceo", "GCEO")]).roleKey).toBe("orion.group_ceo");
  });

  it("estimates a conservative cost and returns null without pricing", () => {
    expect(estimateCostUsd(config, "m-standard", 3000, 1000)).toBeCloseTo((1000 * 2 + 1000 * 10) / 1e6);
    expect(estimateCostUsd(config, "unknown", 10, 10)).toBeNull();
  });

  it("produces a validated private-conversation reply", async () => {
    const { client } = scriptedModel(() => ok({ reply: "I cannot see ledger records.", data_used: [], data_gaps: ["General ledger"], proposed_actions: [] }));
    const out = await runConversationReply({ model: client, ledger: memoryLedger().ledger, config },
      { conversationId: "c1", agent: agent("pulse.cfo", "AI Pulse Grow CFO"), records: {}, history: [], message: "Where are we losing money?" });
    expect(out.ok).toBe(true);
    expect(out.rendered).toContain("General ledger");
  });
});
