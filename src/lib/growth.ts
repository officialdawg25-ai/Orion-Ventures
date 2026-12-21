import { supabase } from "./supabase";
import { invokeBoardroom, rows, rpc } from "./boardroom";

// ---------------------------------------------------------------- types

export const DEPARTMENT_KEYS = ["research", "creative", "distribution", "nurture", "leads", "search", "analytics"] as const;
export type DepartmentKey = typeof DEPARTMENT_KEYS[number];

export const RULE_FOLDERS = ["voice", "offer", "rules", "audience", "content", "channels", "compliance", "reporting"] as const;
export type RuleFolder = typeof RULE_FOLDERS[number];

export const RULE_FOLDER_HINTS: Record<RuleFolder, string> = {
  voice: "How the company sounds: tone, words to use and avoid, example posts.",
  offer: "What is sold, to whom, at what price, and the one call to action.",
  rules: "Hard rules every agent follows: what never to say, promise or do.",
  audience: "Who the audience is, their problems and the questions they ask.",
  content: "Formats, pillars, hooks that work and the weekly content rhythm.",
  channels: "Which channels, how often, and what each one is for.",
  compliance: "Claims that need checking, consent, POPIA, licensed music, disclosures.",
  reporting: "Which numbers matter and how results are reported each morning.",
};

export type Department = { company_code: string; department_key: DepartmentKey; name: string; position: number; purpose: string; supervisor_role_key: string };
export type RoleCatalogEntry = { role_key: string; integration_keys: string[]; work_products: string[] };
export type IntegrationCatalogEntry = { integration_key: string; name: string; category: string; purpose: string };
export type CompanyIntegration = {
  id: string; company_id: string; integration_key: string; placement: "channel" | "system_of_record" | "rules" | "tool"; position: number;
  status: "not_connected" | "owner_attested" | "verified" | "error" | "disabled"; evidence: string; attested_at: string | null; verified_at: string | null;
};
export type KnowledgeDoc = { id: string; company_id: string; folder: RuleFolder; title: string; body: string; version: number; updated_at: string };
export type ContentStatus = "idea" | "drafted" | "pending_approval" | "approved" | "scheduled" | "posted" | "rejected" | "archived";
export type ContentItem = {
  id: string; company_id: string; kind: string; channel: string | null; title: string; body: string; status: ContentStatus;
  plan_week: string | null; scheduled_for: string | null; posted_at: string | null; external_url: string | null;
  compliance_flags: string[]; risky_claim: boolean; review_notes: string; created_by: string | null; created_by_agent_id: string | null;
  model_run_id: string | null; derived_from_content_id: string | null; approved_at: string | null; rejection_reason: string;
  views: number | null; engagements: number | null; created_at: string;
};
export type Lead = { id: string; company_id: string; source_content_id: string | null; channel: string | null; display_name: string; contact_ref: string;
  score: number; status: string; consent_basis: string; notes: string; created_at: string };
export type Outcome = { id: string; company_id: string; lead_id: string | null; content_id: string | null; kind: string; amount: number | null;
  currency: string | null; occurred_at: string; source_system: string; note: string };
export type Interrupt = { id: string; company_id: string | null; rule_key: string; subject_type: string; subject_id: string; summary: string;
  status: "open" | "resolved" | "dismissed"; resolution_note: string; created_at: string; resolved_at: string | null };
export type InterruptRule = { rule_key: string; title: string; handled_by: string; description: string; position: number };
export type Performance = { content_id: string; company_id: string; title: string; kind: string; channel: string | null; posted_at: string;
  views: number; engagements: number; leads: number; calls: number; revenue: number; currency: string | null };
export type WeeklyRevenue = { company_id: string; week_start: string; revenue: number; calls: number };
export type MorningBrief = { id: string; company_id: string; brief_date: string; stats: Record<string, number | string>; markdown: string; generated_by: string; generated_at: string };
export type StatusToday = { posts_written: number; videos_posted: number; items_posted: number; comments_replied: number; new_leads: number;
  calls_booked: number; revenue: number; reach: number; waiting_on_you: number; interrupts_open: number; approvals_waiting: number };
export type LoopRun = { id: string; company_id: string; week_start: string; winner_summary: Record<string, unknown>; created_at: string };

function client() {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}
async function must(promise: PromiseLike<{ error: unknown }>) {
  const { error } = await promise;
  if (error) throw error;
}

// ---------------------------------------------------------------- reads

export const listDepartments = () =>
  rows<Department>(client().from("operating_departments").select("*").order("position"));
export const listRoleCatalog = () =>
  rows<RoleCatalogEntry>(client().from("agent_role_catalog").select("role_key, integration_keys, work_products").neq("agent_kind", "executive"));
export const listIntegrationCatalog = () =>
  rows<IntegrationCatalogEntry>(client().from("integration_catalog").select("*").order("name"));
export const listInterruptRules = () =>
  rows<InterruptRule>(client().from("growth_interrupt_rules").select("*").order("position"));
export const listCompanyIntegrations = (companyId: string) =>
  rows<CompanyIntegration>(client().from("company_integrations").select("id, company_id, integration_key, placement, position, status, evidence, attested_at, verified_at").eq("company_id", companyId).order("position"));
export const listKnowledge = (companyId: string) =>
  rows<KnowledgeDoc>(client().from("knowledge_documents").select("id, company_id, folder, title, body, version, updated_at").eq("company_id", companyId).order("folder").order("title"));
export const listContent = (companyId: string) =>
  rows<ContentItem>(client().from("growth_content_items").select("*").eq("company_id", companyId).order("created_at", { ascending: false }).limit(300));
export const listLeads = (companyId: string) =>
  rows<Lead>(client().from("growth_leads").select("*").eq("company_id", companyId).order("created_at", { ascending: false }).limit(300));
export const listOutcomes = (companyId: string) =>
  rows<Outcome>(client().from("growth_outcomes").select("*").eq("company_id", companyId).order("occurred_at", { ascending: false }).limit(300));
export const listInterrupts = (pid: string) =>
  rows<Interrupt>(client().from("growth_interrupts").select("*").eq("portfolio_id", pid).order("created_at", { ascending: false }).limit(200));
export const listPerformance = (companyId: string) =>
  rows<Performance>(client().from("growth_content_performance").select("*").eq("company_id", companyId).order("posted_at", { ascending: false }).limit(100));
export const listWeeklyRevenue = (companyId: string) =>
  rows<WeeklyRevenue>(client().from("growth_weekly_revenue").select("company_id, week_start, revenue, calls").eq("company_id", companyId).order("week_start", { ascending: false }).limit(8));
export const listBriefs = (companyId: string) =>
  rows<MorningBrief>(client().from("growth_morning_briefs").select("*").eq("company_id", companyId).order("brief_date", { ascending: false }).limit(14));
export const listLoopRuns = (companyId: string) =>
  rows<LoopRun>(client().from("growth_loop_runs").select("id, company_id, week_start, winner_summary, created_at").eq("company_id", companyId).order("week_start", { ascending: false }).limit(8));
export const statusToday = (companyId: string) => rpc<StatusToday>("growth_status_today", { p_company_id: companyId });

// ---------------------------------------------------------------- writes

export const saveKnowledge = (doc: { id?: string; portfolioId: string; companyId: string; folder: RuleFolder; title: string; body: string; userId: string }) =>
  doc.id
    ? must(client().from("knowledge_documents").update({ title: doc.title, body: doc.body }).eq("id", doc.id))
    : must(client().from("knowledge_documents").insert({ portfolio_id: doc.portfolioId, company_id: doc.companyId, folder: doc.folder, title: doc.title, body: doc.body, updated_by: doc.userId }));
export const deleteKnowledge = (id: string) => must(client().from("knowledge_documents").delete().eq("id", id));

export const createContent = (c: { portfolioId: string; companyId: string; userId: string; kind: string; channel: string | null; title: string; body: string; status?: ContentStatus; planWeek?: string | null }) =>
  must(client().from("growth_content_items").insert({ portfolio_id: c.portfolioId, company_id: c.companyId, created_by: c.userId, kind: c.kind,
    channel: c.channel, title: c.title, body: c.body, status: c.status ?? "drafted", plan_week: c.planWeek ?? null }));
export const updateContent = (id: string, patch: Partial<Pick<ContentItem, "status" | "title" | "body" | "scheduled_for" | "posted_at" | "external_url" | "views" | "engagements" | "rejection_reason" | "risky_claim" | "compliance_flags" | "channel">>) =>
  must(client().from("growth_content_items").update(patch).eq("id", id));

export const createLead = (l: { portfolioId: string; companyId: string; userId: string; displayName: string; contactRef: string; score: number; consent: string; sourceContentId: string | null; notes: string }) =>
  must(client().from("growth_leads").insert({ portfolio_id: l.portfolioId, company_id: l.companyId, created_by: l.userId, display_name: l.displayName,
    contact_ref: l.contactRef, score: l.score, consent_basis: l.consent, source_content_id: l.sourceContentId, notes: l.notes }));
export const updateLead = (id: string, patch: Partial<Pick<Lead, "status" | "score" | "notes">>) =>
  must(client().from("growth_leads").update(patch).eq("id", id));

export const recordEngagement = (e: { portfolioId: string; companyId: string; userId: string; contentId: string | null; kind: string; sentiment: string; wantsHuman: boolean; summary: string }) =>
  must(client().from("growth_engagements").insert({ portfolio_id: e.portfolioId, company_id: e.companyId, created_by: e.userId, content_id: e.contentId,
    kind: e.kind, sentiment: e.sentiment, wants_human: e.wantsHuman, summary: e.summary }));

export const recordOutcome = (o: { portfolioId: string; companyId: string; userId: string; leadId: string | null; contentId: string | null; kind: string;
  amount: number | null; currency: string | null; occurredAt: string; note: string }) =>
  must(client().from("growth_outcomes").insert({ portfolio_id: o.portfolioId, company_id: o.companyId, recorded_by: o.userId, lead_id: o.leadId,
    content_id: o.contentId, kind: o.kind, amount: o.amount, currency: o.currency, occurred_at: o.occurredAt, note: o.note, source_system: "manual" }));

export const attestIntegration = (id: string, status: "owner_attested" | "not_connected" | "disabled", evidence: string) =>
  must(client().from("company_integrations").update({ status, evidence }).eq("id", id));

export const resolveInterrupt = (id: string, status: "resolved" | "dismissed", note: string, clearFlag: boolean) =>
  rpc<void>("growth_resolve_interrupt", { p_interrupt_id: id, p_status: status, p_note: note, p_clear_flag: clearFlag });
export const feedLoop = (companyId: string) => rpc<{ week_start: string; winner: string; created: string[] }>("growth_feed_loop", { p_company_id: companyId });
export const generateBrief = (companyId: string) => rpc<string>("growth_generate_morning_brief", { p_company_id: companyId });

export const runOperator = (agentId: string, instruction: string) => invokeBoardroom({ action: "operator_run", agent_id: agentId, instruction });
export const runTeam = (companyId: string, department: DepartmentKey | "all") => invokeBoardroom({ action: "team_run", company_id: companyId, department });
