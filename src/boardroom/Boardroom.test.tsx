import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const lib = vi.hoisted(() => ({
  companies: [] as unknown[],
  agents: [] as unknown[],
  gateway: null as unknown,
}));

vi.mock("../lib/boardroom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/boardroom")>();
  const empty = () => Promise.resolve([]);
  return {
    ...actual,
    listCompanies: () => Promise.resolve(lib.companies),
    listAgents: () => Promise.resolve(lib.agents),
    listAgentStatus: empty, listMeetings: empty, listDecisions: empty, listActionItems: empty,
    listApprovals: empty, listNotifications: empty, listTemplates: empty, listExecutions: empty, listModelRuns: empty,
    gatewayStatus: () => Promise.resolve(lib.gateway),
    installGroup: vi.fn(() => Promise.resolve(25)),
  };
});

import Boardroom from "./Boardroom";

const companies = [
  { id: "c-orion", code: "orion", name: "Orion Ventures", company_role: "holding", infrastructure_ref: null, infrastructure_verification: "unverified" },
  { id: "c-pulse", code: "pulse", name: "AI Pulse Grow", company_role: "operating", infrastructure_ref: null, infrastructure_verification: "unverified" },
];
const agent = (id: string, company: string, name: string) => ({
  id, company_id: company, role_key: id, display_name: name, title: name, department: "Executive", mandate: "", responsibilities: [],
  supervisor_agent_id: null, model_tier: "standard", max_authority_level: 2, configuration_status: "unconfigured",
  availability: "available", unavailability_reason: "",
});

beforeEach(() => {
  lib.companies = [];
  lib.agents = [];
  lib.gateway = null;
});

describe("Executive Boardroom", () => {
  it("offers installation instead of inventing a roster when no group exists", async () => {
    render(<Boardroom portfolioId="p1" userId="u1" role="owner" />);
    expect(await screen.findByRole("button", { name: /install group structure/i })).toBeTruthy();
    expect(screen.getByText(/every executive starts/i)).toBeTruthy();
  });

  it("shows unconfigured executives as offline and warns that the gateway is not ready", async () => {
    lib.companies = companies;
    lib.agents = [agent("a1", "c-orion", "Group CEO"), agent("a2", "c-pulse", "Pulse CEO")];
    lib.gateway = { model_gateway: "not_configured", missing_configuration: ["ANTHROPIC_API_KEY"], budget: { monthly_cap_usd: 0, spent_usd: 0, hard_stop: true } };
    render(<Boardroom portfolioId="p1" userId="u1" role="owner" />);

    expect(await screen.findByRole("button", { name: /call a board meeting/i })).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/executives cannot respond yet/i)).toBeTruthy());
    expect(screen.getByText(/ai budget is usd 0/i)).toBeTruthy();
    expect(screen.getAllByText(/offline/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/^online$/i)).toBeNull();
  });

  it("does not let a viewer call meetings", async () => {
    lib.companies = companies;
    lib.agents = [agent("a1", "c-orion", "Group CEO")];
    render(<Boardroom portfolioId="p1" userId="u1" role="viewer" />);
    await screen.findAllByText(/group ceo/i);
    expect(screen.queryByRole("button", { name: /call a board meeting/i })).toBeNull();
  });

  it("opens the scheduler and flags unconfigured invitees as unavailable rather than attending", async () => {
    lib.companies = companies;
    lib.agents = [agent("a1", "c-orion", "Group CEO")];
    render(<Boardroom portfolioId="p1" userId="u1" role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: /call a board meeting/i }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /group ceo/i }));
    expect(screen.getByText(/will be recorded as unavailable, not as attending/i)).toBeTruthy();
  });
});
