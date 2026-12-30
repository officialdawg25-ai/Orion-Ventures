import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sub = (code: string, name: string, extra: Record<string, unknown> = {}) => ({
  id: `s-${code}`, code, name, is_holding: code === "orion", description: `${name} description`, capabilities: [], aliases: [],
  integration_level: "none", monitoring_enabled: false, health_status: "unknown", last_checked_at: null, infrastructure_verification: "partial",
  public_url: `https://${code}.example`, repository: null, worker_name: code, last_check: null, has_database_ref: false, ...extra,
});

const data = vi.hoisted(() => ({
  situation: null as unknown,
  sent: [] as Record<string, unknown>[],
  reply: null as unknown,
  created: [] as unknown[],
}));

vi.mock("../lib/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/core")>();
  return {
    ...actual,
    getSettings: () => Promise.resolve({ portfolio_id: "p1", assistant_name: "RIGEL", autonomy_level: 1, language: "en-ZA", voice_name: "", voice_rate: 1, wake_word: "jarvis", timezone: "Africa/Johannesburg", briefing_hour_local: 7 }),
    getSituation: () => Promise.resolve(data.situation),
    listThreads: () => Promise.resolve([]),
    listMessages: () => Promise.resolve(null as never).then(() => { throw new Error("offline"); }),
    sendToCore: (input: Record<string, unknown>) => { data.sent.push(input); return Promise.resolve({ ok: true, data: { thread_id: "t1", model_gateway: "not_configured", message: data.reply } }); },
    createTaskFromProposal: (...args: unknown[]) => { data.created.push(args); return Promise.resolve({ ok: true, data: { action_item_id: "a1", needs_approval: false } }); },
    installCore: () => Promise.resolve(8),
  };
});

const rigel = vi.hoisted(() => ({ saved: [] as unknown[], issues: [] as unknown[], drafts: [] as unknown[], sends: [] as unknown[], caps: { phone: false, phone_missing: ["TWILIO_ACCOUNT_SID"], push_public_key: null, github: false, status_endpoints: [] } }));
vi.mock("../lib/rigel", () => ({
  getContact: () => Promise.resolve(null), listCalls: () => Promise.resolve([]), getCapabilities: () => Promise.resolve(rigel.caps),
  saveContact: (...args: unknown[]) => { rigel.saved.push(args); return Promise.resolve(null); }, removeContact: () => Promise.resolve(), callMe: () => Promise.resolve({ ok: false, error: "x" }),
  listDeployments: () => Promise.resolve([]), listReports: () => Promise.resolve([]), refreshIntegrations: () => Promise.resolve({ ok: true, data: {} }),
  listExecutableActions: () => Promise.resolve([{ id: "a9", task_ref: "TSK-000009", description: "Fix the build", status: "assigned", authority_level: 3 }]),
  listExecutions: () => Promise.resolve([]), createIssue: (...args: unknown[]) => { rigel.issues.push(args); return Promise.resolve({ ok: false, error: "github_not_configured" }); },
  pushSupported: () => false, enablePush: () => Promise.resolve(),
  listEmails: () => Promise.resolve([{ id: "e1", to_address: "partner@example.test", subject: "Hello", body: "Draft text", status: "draft", error: "", created_at: "2026-12-30T08:00:00Z" }]),
  listCalendar: () => Promise.resolve([]), getEmailAlerts: () => Promise.resolve(false), setEmailAlerts: () => Promise.resolve(),
  draftEmail: (...args: unknown[]) => { rigel.drafts.push(args); return Promise.resolve(); }, discardDraft: () => Promise.resolve({ ok: true, data: {} }),
  sendDraft: (...args: unknown[]) => { rigel.sends.push(args); return Promise.resolve({ ok: false, error: "email_not_configured" }); },
}));

import CommandCentre, { renderLite } from "./CommandCentre";

const situation = (over: Record<string, unknown> = {}) => ({
  generated_at: "2026-12-29T08:00:00Z",
  subsidiaries: [sub("orion", "Orion Ventures"), sub("vybe", "VYBE", { monitoring_enabled: true, health_status: "down", integration_level: "health_probe" }), sub("pulse", "AI Pulse Grow", { public_url: null, infrastructure_verification: "inferred" })],
  alerts: [{ id: "al1", subsidiary_id: "s-vybe", category: "infrastructure", severity: "critical", title: "VYBE is not responding", what_happened: "2 failed checks (HTTP 503).",
    why_it_matters: "Users may not reach VYBE.", evidence: [{ http_status: 503 }], recommended_response: "Ask the Group CTO to investigate.", requires_human: true,
    status: "open", occurrences: 2, first_seen_at: "2026-12-29T07:50:00Z", last_seen_at: "2026-12-29T07:55:00Z" }],
  approvals_pending: [], open_tasks: { total: 3, blocked: 1, waiting_for_approval: 0, overdue: 1 }, meetings_next_7_days: [],
  agents: { executives: 8, executives_configured: 0, operating_agents: 0, operating_configured: 0 }, opportunities: [], finance_connected: false, ...over,
});

beforeEach(() => {
  data.situation = situation(); data.sent = []; data.created = [];
  data.reply = {
    id: "m2", thread_id: "t1", role: "core", content: "**VYBE** is not responding.\n- 2 failed checks <script>x</script>", spoken: "VYBE is not responding.", channel: "text",
    intent: "alerts", subsidiary_codes: ["vybe"], routed_roles: ["orion.group_cto"], answered_from: "records",
    evidence: [{ id: "alert:al1", type: "alert", label: "VYBE is not responding" }],
    proposed_actions: [{ kind: "action_item", description: "Investigate: VYBE is not responding.", acceptance_criteria: "Root cause found.", role_key: "orion.group_cto", subsidiary_code: "vybe", authority_level: 1, reason: "Read-only investigation." }],
    uncertainties: ["No analysis: the model gateway is not configured."], model_run_id: null, created_at: "2026-12-29T08:00:01Z",
  };
  localStorage.clear();
});

describe("Command centre", () => {
  it("offers installation to the owner when the core is not installed", async () => {
    data.situation = situation({ subsidiaries: [] });
    render(<CommandCentre portfolioId="p1" userId="u1" role="owner" />);
    expect(await screen.findByRole("button", { name: /install intelligence core/i })).toBeTruthy();
    expect(screen.getByText(/unmonitored with health unknown/i)).toBeTruthy();
  });

  it("answers from records, shows who answered, evidence, uncertainty and a proposal it can turn into a task", async () => {
    render(<CommandCentre portfolioId="p1" userId="u1" role="owner" />);
    expect(await screen.findByText("RIGEL")).toBeTruthy();
    expect(screen.getByText(/level 1 · advisory/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/message the intelligence core/i), { target: { value: "Walk me through the infrastructure warning." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(data.sent.length).toBe(1));
    expect((await screen.findAllByText("From records")).length).toBe(2); // the answer badge and the execution readout
    expect(data.sent[0]).toMatchObject({ portfolioId: "p1", threadId: null, channel: "text", message: "Walk me through the infrastructure warning." });
    expect(String(data.sent[0].clientMessageId)).toMatch(/^[0-9a-f-]{36}$/);
    const answer = document.querySelector(".cc-msg.core") as HTMLElement;
    expect(within(answer).getByText("VYBE").tagName).toBe("STRONG");
    expect(within(answer).getAllByText("Group CTO").length).toBeGreaterThan(0);
    expect(within(answer).getByText(/model gateway is not configured/)).toBeTruthy();
    expect(within(answer).getByText(/evidence \(1\)/i)).toBeTruthy();
    expect(answer.querySelector("script")).toBeNull();
    expect(screen.getByText("Records only · gateway not configured")).toBeTruthy();

    fireEvent.click(within(answer).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(data.created).toEqual([["p1", "m2", 0]]));
    expect(await within(answer).findByText("Created")).toBeTruthy();
  });

  it("shows subsidiary health honestly: unmonitored is not healthy", async () => {
    render(<CommandCentre portfolioId="p1" userId="u1" role="viewer" />);
    fireEvent.click(await screen.findByRole("tab", { name: /situational awareness/i }));
    const orion = screen.getAllByText("Orion Ventures").map((n) => n.closest("article")).find(Boolean) as HTMLElement;
    expect(within(orion).getByText("Not monitored")).toBeTruthy();
    const vybe = screen.getAllByText("VYBE").map((n) => n.closest("article")).find(Boolean) as HTMLElement;
    expect(within(vybe).getByText("Not responding")).toBeTruthy();
    expect(screen.getByText(/no public application found/i)).toBeTruthy();
    expect(screen.getByText(/no financial or product data connected/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /acknowledge/i })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /monitor/i })).toBeNull();
  });

  it("registers a phone and says plainly when calls are not connected", async () => {
    render(<CommandCentre portfolioId="p1" userId="u1" role="owner" />);
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    expect(await screen.findByText(/calls are not connected yet/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/your mobile number/i), { target: { value: "+27 82 000 0000" } });
    fireEvent.change(screen.getByLabelText(/pin you will enter/i), { target: { value: "482913" } });
    fireEvent.click(screen.getByRole("button", { name: "Save phone" }));
    await waitFor(() => expect(rigel.saved).toHaveLength(1));
    expect(rigel.saved[0]).toEqual(["p1", expect.objectContaining({ phone: "+27820000000", call_min_severity: "critical" }), "482913"]);
  });

  it("saves an email as a draft and sends only when Send is pressed", async () => {
    render(<CommandCentre portfolioId="p1" userId="u1" role="owner" />);
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    fireEvent.change(await screen.findByLabelText("To"), { target: { value: "a@example.test" } });
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hi" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(rigel.drafts).toEqual([["p1", "a@example.test", "Hi", "Text"]]));
    expect(rigel.sends).toHaveLength(0);
    fireEvent.click(await screen.findByRole("button", { name: "Send to partner@example.test" }));
    await waitFor(() => expect(rigel.sends).toEqual([["p1", "e1"]]));
    expect(await screen.findByText(/not sent: email_not_configured/i)).toBeTruthy();
  });

  it("executes only on a press and reports a failure as a failure", async () => {
    render(<CommandCentre portfolioId="p1" userId="u1" role="owner" />);
    fireEvent.click(await screen.findByRole("tab", { name: "Agent command" }));
    const button = await screen.findByRole("button", { name: "Create GitHub issue" });
    expect(rigel.issues).toHaveLength(0);
    fireEvent.click(button);
    await waitFor(() => expect(rigel.issues).toEqual([["p1", "a9"]]));
    expect(await screen.findByText(/no issue was created: github_not_configured/i)).toBeTruthy();
  });

  it("asks before using the microphone and keeps text input available", async () => {
    const start = vi.fn();
    (globalThis as Record<string, unknown>).webkitSpeechRecognition = class { start = start; stop() {} abort() {} };
    render(<CommandCentre portfolioId="p1" userId="u1" role="owner" />);
    const mic = await screen.findByRole("button", { name: /speak to the core/i });
    expect((mic as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /enable voice/i }));
    expect((screen.getByRole("button", { name: /speak to the core/i }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /speak to the core/i }));
    expect(start).toHaveBeenCalled();
    expect(screen.getByLabelText(/message the intelligence core/i)).toBeTruthy();
    delete (globalThis as Record<string, unknown>).webkitSpeechRecognition;
  });

  it("renders spaced italics but leaves identifiers alone", () => {
    expect(renderLite("_Recommended:_ check core_alerts")).toBe("<p><em>Recommended:</em> check core_alerts</p>");
  });
});

describe("renderLite", () => {
  it("escapes HTML and renders only bold and lists", () => {
    expect(renderLite("**Hi** <img src=x onerror=alert(1)>\n- one\n- two")).toBe("<p><strong>Hi</strong> &lt;img src=x onerror=alert(1)&gt;</p><ul><li>one</li><li>two</li></ul>");
  });

  it("renders spaced italics but leaves identifiers alone", () => {
    expect(renderLite("_Recommended:_ check core_alerts")).toBe("<p><em>Recommended:</em> check core_alerts</p>");
  });
});
