// Client access to the Orion intelligence core. Reads go through row-level security;
// answers, probes and task creation go through the boardroom edge function.
import { supabase } from "./supabase";
import { invokeBoardroom, rows, rpc, type InvokeResult } from "./boardroom";
import type { CoreAlert, CoreSubsidiary, Evidence, ProposedAction } from "../../supabase/functions/_shared/core/respond";

export type { CoreAlert, CoreSubsidiary, Evidence, ProposedAction };

function client() {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}

export type CoreSettings = {
  portfolio_id: string; assistant_name: string; autonomy_level: 1 | 2 | 3; language: string; voice_name: string;
  voice_rate: number; wake_word: string; timezone: string; briefing_hour_local: number;
};
export type Situation = {
  generated_at: string;
  subsidiaries: (CoreSubsidiary & { has_database_ref: boolean })[];
  alerts: CoreAlert[];
  approvals_pending: { id: string; summary: string; authority_level: number; created_at: string }[];
  open_tasks: { total: number; blocked: number; waiting_for_approval: number; overdue: number };
  meetings_next_7_days: { id: string; title: string; starts_at: string }[];
  agents: { executives: number; executives_configured: number; operating_agents: number; operating_configured: number };
  opportunities: { id: string; title: string; updated_at: string }[];
  finance_connected: boolean;
};
export type CoreThread = { id: string; title: string; focus: Record<string, unknown>; created_at: string; updated_at: string };
export type CoreMessage = {
  id: string; thread_id: string; role: "founder" | "core"; content: string; spoken: string; channel: "text" | "voice"; intent: string;
  subsidiary_codes: string[]; routed_roles: string[]; answered_from: "records" | "model" | "refused" | "failed";
  evidence: Evidence[]; proposed_actions: ProposedAction[]; uncertainties: string[]; model_run_id: string | null; created_at: string;
};
export type MemoryItem = {
  id: string; portfolio_id: string; subsidiary_id: string | null; kind: string; title: string; body: string;
  sensitivity: "internal" | "confidential" | "restricted"; source_type: string; source_ref: string; status: string;
  retain_until: string | null; version: number; created_at: string; updated_at: string;
};
export type Briefing = { id: string; kind: "daily" | "weekly" | "monthly"; period_start: string; markdown: string; spoken: string; generated_by: string; created_at: string; updated_at: string };
export type HealthCheck = { id: string; subsidiary_id: string; checked_at: string; outcome: string; http_status: number | null; latency_ms: number | null; error: string };

export const MEMORY_KINDS = ["fact", "strategy", "decision", "project", "procedure", "investigation", "outcome", "relationship", "opportunity"] as const;

export const installCore = (pid: string) => rpc<number>("core_install", { p_portfolio_id: pid });
export const getSituation = (pid: string) => rpc<Situation>("core_situation", { p_portfolio_id: pid });
export async function getSettings(pid: string): Promise<CoreSettings | null> {
  const { data, error } = await client().from("core_settings").select("*").eq("portfolio_id", pid).maybeSingle();
  if (error) throw error;
  return data as CoreSettings | null;
}
export async function updateSettings(pid: string, patch: Partial<Omit<CoreSettings, "portfolio_id">>) {
  const { error } = await client().from("core_settings").update(patch).eq("portfolio_id", pid);
  if (error) throw error;
}
export async function setMonitoring(subsidiaryId: string, enabled: boolean) {
  const { error } = await client().from("group_subsidiaries").update({ monitoring_enabled: enabled }).eq("id", subsidiaryId);
  if (error) throw error;
}
export const listHealthChecks = (subsidiaryId: string) =>
  rows<HealthCheck>(client().from("subsidiary_health_checks").select("*").eq("subsidiary_id", subsidiaryId).order("checked_at", { ascending: false }).limit(20));
export async function setAlertStatus(alertId: string, status: "acknowledged" | "resolved" | "dismissed", note = "") {
  const { error } = await client().from("core_alerts").update({ status, resolution_note: note }).eq("id", alertId);
  if (error) throw error;
}

export const listThreads = (pid: string) =>
  rows<CoreThread>(client().from("core_threads").select("id, title, focus, created_at, updated_at").eq("portfolio_id", pid).order("updated_at", { ascending: false }).limit(30));
export const listMessages = (threadId: string) =>
  rows<CoreMessage>(client().from("core_messages").select("*").eq("thread_id", threadId).order("created_at").limit(200));

export type SendResult = { thread_id: string; message: CoreMessage | null; duplicate?: boolean; model_gateway?: string };
export async function sendToCore(input: { portfolioId: string; threadId: string | null; message: string; channel: "text" | "voice"; clientMessageId: string }): Promise<InvokeResult> {
  return invokeBoardroom({
    action: "core_message", portfolio_id: input.portfolioId, thread_id: input.threadId ?? undefined,
    message: input.message, channel: input.channel, client_message_id: input.clientMessageId,
  });
}
export const createTaskFromProposal = (pid: string, messageId: string, index: number) =>
  invokeBoardroom({ action: "core_create_task", portfolio_id: pid, message_id: messageId, index });
export const suspendAllAgents = (pid: string) => invokeBoardroom({ action: "core_suspend_agents", portfolio_id: pid });
export const probeNow = (pid: string) => invokeBoardroom({ action: "core_probe", portfolio_id: pid });

export const listBriefings = (pid: string) =>
  rows<Briefing>(client().from("core_briefings").select("*").eq("portfolio_id", pid).order("period_start", { ascending: false }).limit(30));
export const generateBriefing = (pid: string, kind: Briefing["kind"]) => rpc<Briefing>("core_generate_briefing", { p_portfolio_id: pid, p_kind: kind });

export const listMemory = (pid: string) =>
  rows<MemoryItem>(client().from("corporate_memory").select("*").eq("portfolio_id", pid).order("updated_at", { ascending: false }).limit(200));
export async function saveMemory(item: { id?: string; portfolio_id: string; subsidiary_id: string | null; kind: string; title: string; body: string; sensitivity: string; retain_until: string | null }) {
  const { id, ...fields } = item;
  const q = id
    ? client().from("corporate_memory").update({ subsidiary_id: fields.subsidiary_id, kind: fields.kind, title: fields.title, body: fields.body, sensitivity: fields.sensitivity, retain_until: fields.retain_until }).eq("id", id)
    : client().from("corporate_memory").insert(fields);
  const { error } = await q;
  if (error) throw error;
}
export async function archiveMemory(id: string) {
  const { error } = await client().from("corporate_memory").update({ status: "archived" }).eq("id", id);
  if (error) throw error;
}
export async function deleteMemory(id: string) {
  const { error } = await client().from("corporate_memory").delete().eq("id", id);
  if (error) throw error;
}

export function newClientId(): string {
  return globalThis.crypto?.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
}
