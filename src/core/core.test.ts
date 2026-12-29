import { describe, expect, it } from "vitest";
import { route, type SubsidiaryRef } from "../../supabase/functions/_shared/core/intent.ts";
import { answerFromRecords, clampAuthority, parseCoreModel, toSpoken, type CoreContext, type CoreSubsidiary } from "../../supabase/functions/_shared/core/respond.ts";
import { classify, probe, probeAllowed, shouldProbe } from "../../supabase/functions/_shared/core/probe.ts";

const subsRef: SubsidiaryRef[] = [
  { code: "orion", name: "Orion Ventures", aliases: ["orion", "group"], is_holding: true },
  { code: "vybe", name: "VYBE", aliases: ["vybe", "vibe"] },
  { code: "learnora", name: "Learnora", aliases: ["learnora"] },
  { code: "noctra", name: "Noctra Hours", aliases: ["noctra", "noctra hours"] },
  { code: "dawg", name: "DAWG Clothing", aliases: ["dawg"] },
];

describe("intent routing", () => {
  it.each([
    ["J.A.R.V.I.S., give me an overview of Orion's current operational position.", "situation", [], "orion.group_ceo"],
    ["How is VYBE performing?", "situation", ["vybe"], "orion.group_ceo"],
    ["Check whether Learnora has any critical infrastructure problems.", "technical", ["learnora"], "orion.group_cto"],
    ["Prepare a financial overview of all subsidiaries.", "financial", [], "orion.group_cfo"],
    ["Find the biggest operational risks across the ecosystem.", "operations", [], "orion.group_coo"],
    ["Coordinate a meeting between the relevant departments.", "coordinate", [], "orion.group_coo"],
    ["Research opportunities for Orion's expansion.", "research", [], "orion.group_intelligence"],
    ["Investigate VYBE's technical performance.", "technical", ["vybe"], "orion.group_cto"],
    ["Give me today's executive briefing.", "briefing", [], "orion.group_ceo"],
  ])("%s", (message, intent, subsidiaries, leadRole) => {
    const r = route(message, subsRef);
    expect(r.intent).toBe(intent);
    expect(r.subsidiaries).toEqual(subsidiaries);
    expect(r.roles[0]).toBe(leadRole);
  });

  it("recognises a greeting and a memory request", () => {
    expect(route("Good morning, J.A.R.V.I.S.", subsRef).intent).toBe("greeting");
    const r = route("Remember that the VYBE launch moved to March.", subsRef);
    expect(r.intent).toBe("remember");
    expect(r.memoryText).toBe("the VYBE launch moved to March.");
  });

  it("carries the subject into a follow-up question", () => {
    const first = route("Investigate VYBE's technical performance.", subsRef);
    const follow = route("Coordinate the technical team and prepare a fix for it.", subsRef, { subsidiaries: first.subsidiaries, intent: first.intent });
    expect(follow.intent).toBe("coordinate");
    expect(follow.subsidiaries).toEqual(["vybe"]);
    expect(follow.usedFocus).toBe(true);
    expect(follow.roles).toContain("orion.group_cto");
  });

  it("routes a cross-company capability question", () => {
    const r = route("Can Noctra Hours help solve the issue?", subsRef);
    expect(r.intent).toBe("capability");
    expect(r.subsidiaries).toEqual(["noctra"]);
  });

  it("asks several executives to collaborate when a question spans domains", () => {
    const r = route("Prepare a strategic recommendation for the next quarter, including the budget.", subsRef);
    expect(r.roles).toEqual(expect.arrayContaining(["orion.group_intelligence", "orion.group_cfo"]));
    expect(r.needsModel).toBe(true);
  });
});

const sub = (over: Partial<CoreSubsidiary>): CoreSubsidiary => ({
  id: over.code ?? "x", code: "x", name: "X", is_holding: false, description: "", capabilities: [], aliases: [],
  integration_level: "none", monitoring_enabled: false, health_status: "unknown", last_checked_at: null,
  infrastructure_verification: "inferred", public_url: "https://x.example.com", repository: null, worker_name: null, last_check: null, ...over,
});
const ctx = (over: Partial<CoreContext> = {}): CoreContext => ({
  generated_at: "2026-12-29T07:00:00Z", portfolio: { id: "p", name: "Orion Group" }, role: "owner",
  settings: { assistant_name: "ORION J.A.R.V.I.S.", autonomy_level: 1 },
  subsidiaries: [
    sub({ id: "s-vybe", code: "vybe", name: "VYBE", monitoring_enabled: true, integration_level: "health_probe", health_status: "down", last_checked_at: "2026-12-29T06:55:00Z",
      last_check: { outcome: "down", http_status: 503, latency_ms: 120, checked_at: "2026-12-29T06:55:00Z", error: "" } }),
    sub({ id: "s-noctra", code: "noctra", name: "Noctra Hours", capabilities: ["software development", "technical incident support"] }),
    sub({ id: "s-dawg", code: "dawg", name: "DAWG Clothing" }),
  ],
  alerts: [{ id: "a1", subsidiary_id: "s-vybe", category: "infrastructure", severity: "critical", title: "VYBE is not responding",
    what_happened: "https://vybe.example failed 2 health checks in a row (HTTP 503).", why_it_matters: "Customers may be unable to use it.",
    evidence: [], recommended_response: "Ask the Group CTO to investigate.", requires_human: true, status: "open", occurrences: 2,
    first_seen_at: "2026-12-29T06:50:00Z", last_seen_at: "2026-12-29T06:55:00Z" }],
  approvals_pending: [], open_tasks: { total: 0, blocked: 0, waiting_for_approval: 0, overdue: 0 }, meetings_next_7_days: [],
  agents: { executives: 27, executives_configured: 0, operating_agents: 108, operating_configured: 0 },
  opportunities: [{ id: "o1", title: "Venue partnership", updated_at: "2026-12-28T10:00:00Z" }], memory: [],
  executives: [{ id: "e-cto", role_key: "orion.group_cto", title: "Group CTO", configured: false }],
  finance_connected: false, ...over,
});

describe("answers from records", () => {
  const morning = new Date("2026-12-29T05:30:00Z"); // 07:30 in Johannesburg

  it("greets with the verified position and never claims unmonitored companies are fine", () => {
    const a = answerFromRecords(route("Good morning, J.A.R.V.I.S.", subsRef), ctx(), "Good morning", morning);
    expect(a.text).toMatch(/^Good morning\./);
    expect(a.text).toContain("1 of 1 monitored subsidiary has problems: VYBE");
    expect(a.text).toContain("1 matter requires your attention, including 1 infrastructure warning, and 1 recorded opportunity");
    expect(a.text).not.toMatch(/operational\./);
  });

  it("walks through the infrastructure warning with evidence and proposes an investigation", () => {
    const a = answerFromRecords(route("Walk me through the infrastructure warning.", subsRef), ctx(), "Walk me through the infrastructure warning.");
    expect(a.text).toContain("VYBE is not responding");
    expect(a.text).toContain("HTTP 503");
    expect(a.evidence.map((e) => e.id)).toContain("alert:a1");
    expect(a.proposed_actions[0]).toMatchObject({ role_key: "orion.group_cto", authority_level: 1, subsidiary_code: "vybe" });
    expect(a.uncertainties.join(" ")).toMatch(/not connected/);
  });

  it("prepares a fix as a proposal that cannot deploy without approval", () => {
    const a = answerFromRecords(route("Coordinate the technical team and prepare a fix, then deploy it to production.", subsRef, { subsidiaries: ["vybe"] }),
      ctx(), "Coordinate the technical team and prepare a fix, then deploy it to production.");
    expect(a.proposed_actions[0].authority_level).toBeGreaterThanOrEqual(3);
    expect(a.text).toMatch(/need your approval/);
    expect(a.text).not.toMatch(/\b(done|completed|deployed)\b/i);
    expect(a.uncertainties.join(" ")).toMatch(/Group CTO is not configured/);
  });

  it("refuses to invent financial figures", () => {
    const a = answerFromRecords(route("Prepare a financial overview of all subsidiaries.", subsRef), ctx(), "");
    expect(a.text).toMatch(/No financial account is connected/);
    expect(a.text).not.toMatch(/R\s?\d|\$\d|\d+%/);
  });

  it("answers whether Noctra can help with the open incident, as an intercompany request", () => {
    const a = answerFromRecords(route("Can Noctra Hours help solve the issue?", subsRef), ctx(), "");
    expect(a.text).toContain("technical incident support");
    expect(a.proposed_actions[0]).toMatchObject({ kind: "intercompany", authority_level: 3 });
  });

  it("reports unknown health as unknown", () => {
    const a = answerFromRecords(route("How is DAWG doing?", subsRef), ctx(), "");
    expect(a.text).toContain("DAWG Clothing:** not monitored, so its status is unknown");
    expect(a.proposed_actions.some((p) => p.kind === "enable_monitoring")).toBe(true);
  });
});

describe("model output is constrained", () => {
  it("drops evidence it was not given and raises sensitive actions to L3", () => {
    const parsed = parseCoreModel({
      reply: "VYBE is down.", spoken: "VYBE is down.", uncertainties: [], cited_evidence: ["alert:a1", "alert:made-up"],
      proposed_actions: [{ description: "Deploy the hotfix to production", acceptance_criteria: "Site responds", role_key: "orion.group_cto", subsidiary_code: "vybe", authority_level: 1, reason: "" }],
    }, [{ id: "alert:a1", type: "alert", label: "critical: VYBE is not responding" }]);
    expect(parsed?.evidence.map((e) => e.id)).toEqual(["alert:a1"]);
    expect(parsed?.proposed_actions[0].authority_level).toBe(3);
  });
  it("rejects malformed output", () => {
    expect(parseCoreModel({ reply: "" }, [])).toBeNull();
    expect(parseCoreModel("text", [])).toBeNull();
  });
  it("clamps authority into range", () => {
    expect(clampAuthority({ kind: "action_item", description: "Write the summary", acceptance_criteria: "Sent", role_key: "orion.group_comms", subsidiary_code: null, authority_level: 9 as never, reason: "" }).authority_level).toBe(4);
  });
  it("makes speech plain and short", () => {
    const s = toSpoken("**VYBE** is down. See https://vybe.example for details.\n- item one");
    expect(s).toBe("VYBE is down. See the link for details. item one");
    expect(toSpoken("A sentence. ".repeat(80)).length).toBeLessThan(480);
  });
});

describe("health probes", () => {
  it("classifies responses", () => {
    expect(classify(200, 300, "")).toBe("up");
    expect(classify(401, 300, "")).toBe("up");
    expect(classify(200, 5000, "")).toBe("degraded");
    expect(classify(404, 100, "")).toBe("degraded");
    expect(classify(503, 100, "")).toBe("down");
    expect(classify(null, null, "connection refused")).toBe("down");
  });
  it("refuses internal and non-https targets", () => {
    expect(probeAllowed("https://vybe.officialdawg25.workers.dev")).toBe(true);
    for (const bad of ["http://vybe.example.com", "https://localhost", "https://10.0.0.1", "https://db.internal", "https://user:pw@x.example.com"]) {
      expect(probeAllowed(bad)).toBe(false);
    }
  });
  it("backs off from a subsidiary that keeps failing", () => {
    const now = new Date("2026-12-29T07:00:00Z");
    expect(shouldProbe({ consecutive_failures: 2, last_checked_at: "2026-12-29T06:59:00Z" }, now)).toBe(true);
    expect(shouldProbe({ consecutive_failures: 4, last_checked_at: "2026-12-29T06:55:00Z" }, now)).toBe(false);
    expect(shouldProbe({ consecutive_failures: 4, last_checked_at: "2026-12-29T06:40:00Z" }, now)).toBe(true);
  });
  it("measures a real fetch and reports failures honestly", async () => {
    let t = 0;
    const clock = () => (t += 150);
    const ok = await probe("https://a.example.com", (async () => new Response("ok", { status: 200 })) as typeof fetch, 1000, clock);
    expect(ok).toMatchObject({ outcome: "up", httpStatus: 200, latencyMs: 150 });
    const failed = await probe("https://a.example.com", (async () => { throw new TypeError("connection refused"); }) as typeof fetch, 1000, clock);
    expect(failed).toMatchObject({ outcome: "down", httpStatus: null, error: "connection refused" });
    const blocked = await probe("https://127.0.0.1", fetch, 1000);
    expect(blocked.error).toBe("url_not_allowed");
  });
});
