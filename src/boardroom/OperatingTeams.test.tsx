import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardroomCtx } from "./shared";

const data = vi.hoisted(() => ({ status: null as unknown }));

vi.mock("../lib/growth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/growth")>();
  const departments = actual.DEPARTMENT_KEYS.map((key, i) => ({
    company_code: "pulse", department_key: key, name: `Dept ${key}`, position: i, purpose: "", supervisor_role_key: "pulse.cmo",
  }));
  const empty = () => Promise.resolve([]);
  return {
    ...actual,
    listDepartments: () => Promise.resolve(departments),
    listRoleCatalog: () => Promise.resolve([{ role_key: "pulse.team.research.trend_spotter", integration_keys: ["google_trends"], work_products: ["idea"] }]),
    listIntegrationCatalog: () => Promise.resolve([{ integration_key: "tiktok", name: "TikTok", category: "channel", purpose: "" }]),
    listCompanyIntegrations: () => Promise.resolve([{
      id: "i1", company_id: "c-pulse", integration_key: "tiktok", placement: "channel", position: 1, status: "not_connected",
      evidence: "", attested_at: null, verified_at: null,
    }]),
    listKnowledge: empty, listContent: empty, listInterrupts: empty, listInterruptRules: empty,
    statusToday: () => Promise.resolve(data.status),
  };
});

import { OperatingTeams } from "./OperatingTeams";

const pulse = { id: "c-pulse", code: "pulse", name: "AI Pulse Grow", company_role: "operating", infrastructure_ref: null, infrastructure_verification: "unverified" };
const operator = (id: string, dept: string, name: string) => ({
  id, company_id: "c-pulse", role_key: `pulse.team.${dept}.${id}`, display_name: name, title: name, department: dept, mandate: "", responsibilities: [],
  supervisor_agent_id: null, model_tier: "standard", max_authority_level: 1, configuration_status: "unconfigured",
  availability: "available", unavailability_reason: "", agent_kind: "operator", team_department: dept,
});

function ctx(teamAgents: unknown[]): BoardroomCtx {
  return {
    portfolioId: "p1", userId: "u1", canAdminister: true, isOwner: true, companies: [pulse] as never, agents: [], teamAgents: teamAgents as never,
    status: new Map(), gateway: { model_gateway: "not_configured", missing_configuration: ["ANTHROPIC_API_KEY"] } as never,
    reload: async () => {}, notify: () => {},
  };
}

beforeEach(() => { data.status = null; });

describe("Operating teams", () => {
  it("offers installation and promises nothing runs on its own", async () => {
    render(<OperatingTeams ctx={ctx([])} role="owner" />);
    expect(screen.getByRole("button", { name: /install operating teams/i })).toBeTruthy();
    expect(screen.getByText(/nothing posts, sends, books or charges on its own/i)).toBeTruthy();
  });

  it("draws the seven departments and shows tools and the gateway honestly", async () => {
    data.status = { posts_written: 0, videos_posted: 0, items_posted: 0, comments_replied: 0, new_leads: 0, calls_booked: 0, revenue: 0, reach: 0,
      waiting_on_you: 0, interrupts_open: 0, approvals_waiting: 0 };
    render(<OperatingTeams ctx={ctx([operator("trend_spotter", "research", "Trend Spotter")])} role="owner" />);

    expect(await screen.findByText("Dept research")).toBeTruthy();
    for (const key of ["creative", "distribution", "nurture", "leads", "search", "analytics"]) expect(screen.getByText(`Dept ${key}`)).toBeTruthy();
    expect(screen.getByText(/agents cannot run yet/i)).toBeTruthy();
    expect(screen.getByText(/marketing status --today/)).toBeTruthy();
    expect(screen.getAllByText(/not connected/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^verified$/i)).toBeNull();
    const tabs = screen.getByRole("tablist", { name: "Company" });
    expect(within(tabs).getByRole("tab", { name: "AI Pulse Grow" }).getAttribute("aria-selected")).toBe("true");
  });
});
